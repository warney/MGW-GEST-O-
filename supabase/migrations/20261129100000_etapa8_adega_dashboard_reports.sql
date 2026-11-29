-- ============================================================================
-- ETAPA 8 — DASHBOARD E RELATORIOS MULTISSEGMENTO (EXCLUSIVO SEGMENTO ADEGA)
-- Migration estritamente aditiva e idempotente.
--
-- Regras absolutas cumpridas:
--   - Nao modifica, renomeia ou remove tabelas, colunas, triggers ou politicas
--     existentes de Lanchonete, Vendas, Financeiro ou Estoque.
--   - Cria exclusivamente indices analiticos aditivos e RPC server-side
--     isolada por tenant_id, papel RBAC e segmento ('adega').
--   - Todos os calculos respeitam dados reais gravados (vendas, alocacoes de
--     estoque, movimentacoes, consumos de combo e despesas), sem dados ficticios.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1) Indices analiticos aditivos para desempenho multi-tenant no PostgreSQL
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_sales_tenant_date_status
  ON public.sales (tenant_id, date DESC, status);

CREATE INDEX IF NOT EXISTS idx_expenses_tenant_date
  ON public.expenses (tenant_id, date DESC);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_tenant_type_created
  ON public.inventory_movements (tenant_id, movement_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inventory_balances_tenant_qty
  ON public.inventory_balances (tenant_id, available_qty, min_stock_qty);

-- ----------------------------------------------------------------------------
-- 2) RPC server-side de agregacao gerencial para Adega
--    Retorna resumo do dia, mes, periodo selecionado, periodo anterior,
--    series temporais (diaria e mensal), estoque e combos sem expor dados
--    entre tenants ou permitir acesso fora do segmento Adega.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adega_get_reports_bundle(
  p_tenant_id uuid,
  p_start_date date,
  p_end_date date,
  p_prev_start_date date DEFAULT NULL,
  p_prev_end_date date DEFAULT NULL,
  p_today_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user_id uuid;
  v_timezone text;
  v_today date;
  v_start date;
  v_end date;
  v_prev_start date;
  v_prev_end date;
  v_month_start date;
  v_month_end date;
  v_span_days integer;

  v_today_summary jsonb;
  v_month_summary jsonb;
  v_period_summary jsonb;
  v_prev_period_summary jsonb;
  v_daily_series jsonb;
  v_monthly_series jsonb;
  v_stock_overview jsonb;
  v_combo_summary jsonb;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Autenticacao obrigatoria para consultar relatorios gerenciais.'
      USING ERRCODE = '42501';
  END IF;

  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Estabelecimento invalido para consulta de relatorios.'
      USING ERRCODE = '22023';
  END IF;

  IF NOT public.has_active_tenant_access(p_tenant_id) THEN
    RAISE EXCEPTION 'Acesso ao estabelecimento indisponivel ou suspenso.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_tenant_role(p_tenant_id, ARRAY['owner', 'admin', 'manager']) THEN
    RAISE EXCEPTION 'Permissao insuficiente para consultar relatorios gerenciais da Adega.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_adega_tenant(p_tenant_id) THEN
    RAISE EXCEPTION 'Relatorios gerenciais avancados de Adega disponiveis apenas para estabelecimentos do segmento Adega.'
      USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(nullif(btrim(ss.timezone), ''), 'America/Manaus')
  INTO v_timezone
  FROM public.shop_settings ss
  WHERE ss.tenant_id = p_tenant_id
  LIMIT 1;

  v_timezone := coalesce(v_timezone, 'America/Manaus');
  v_today := coalesce(p_today_date, (now() AT TIME ZONE v_timezone)::date);

  IF p_start_date IS NULL OR p_end_date IS NULL THEN
    v_start := date_trunc('month', v_today)::date;
    v_end := v_today;
  ELSE
    v_start := LEAST(p_start_date, p_end_date);
    v_end := GREATEST(p_start_date, p_end_date);
  END IF;

  v_span_days := GREATEST(1, (v_end - v_start) + 1);
  v_prev_start := coalesce(p_prev_start_date, (v_start - v_span_days));
  v_prev_end := coalesce(p_prev_end_date, (v_start - 1));
  v_month_start := date_trunc('month', v_today)::date;
  v_month_end := (date_trunc('month', v_today) + interval '1 month - 1 day')::date;

  -- Resumo de Hoje (no fuso do estabelecimento)
  WITH day_sales AS (
    SELECT
      s.id,
      s.total_amount,
      coalesce(s.discount_amount, 0) AS discount_amount,
      coalesce(s.status, 'completed') AS status,
      coalesce((
        SELECT sum(a.total_cost_snapshot)
        FROM public.sale_inventory_allocations a
        WHERE a.tenant_id = p_tenant_id AND a.sale_id = s.id
      ), (
        SELECT sum(
          coalesce((it->>'estimatedUnitCost')::numeric, 0)
          * greatest(0, coalesce((it->>'quantity')::numeric, 0))
        )
        FROM jsonb_array_elements(coalesce(s.items, '[]'::jsonb)) it
      ), 0) AS resolved_cost
    FROM public.sales s
    WHERE s.tenant_id = p_tenant_id
      AND s.date = v_today
  ),
  day_exp AS (
    SELECT coalesce(sum(e.amount), 0) AS total_expenses
    FROM public.expenses e
    WHERE e.tenant_id = p_tenant_id
      AND e.date = v_today
  )
  SELECT jsonb_build_object(
    'date', v_today,
    'revenue', round(coalesce((SELECT sum(total_amount) FROM day_sales WHERE status = 'completed'), 0), 2),
    'salesCount', coalesce((SELECT count(*) FROM day_sales WHERE status = 'completed'), 0),
    'discounts', round(coalesce((SELECT sum(discount_amount) FROM day_sales WHERE status = 'completed'), 0), 2),
    'estimatedCost', round(coalesce((SELECT sum(resolved_cost) FROM day_sales WHERE status = 'completed'), 0), 2),
    'expenses', round((SELECT total_expenses FROM day_exp), 2),
    'financialResult', round(
      coalesce((SELECT sum(total_amount) FROM day_sales WHERE status = 'completed'), 0)
      - (SELECT total_expenses FROM day_exp),
      2
    )
  ) INTO v_today_summary;

  -- Resumo do Mes Atual (no fuso do estabelecimento)
  WITH month_sales AS (
    SELECT
      s.id,
      s.total_amount,
      coalesce(s.discount_amount, 0) AS discount_amount,
      coalesce(s.status, 'completed') AS status,
      coalesce((
        SELECT sum(a.total_cost_snapshot)
        FROM public.sale_inventory_allocations a
        WHERE a.tenant_id = p_tenant_id AND a.sale_id = s.id
      ), (
        SELECT sum(
          coalesce((it->>'estimatedUnitCost')::numeric, 0)
          * greatest(0, coalesce((it->>'quantity')::numeric, 0))
        )
        FROM jsonb_array_elements(coalesce(s.items, '[]'::jsonb)) it
      ), 0) AS resolved_cost
    FROM public.sales s
    WHERE s.tenant_id = p_tenant_id
      AND s.date BETWEEN v_month_start AND v_month_end
  ),
  month_exp AS (
    SELECT coalesce(sum(e.amount), 0) AS total_expenses
    FROM public.expenses e
    WHERE e.tenant_id = p_tenant_id
      AND e.date BETWEEN v_month_start AND v_month_end
  )
  SELECT jsonb_build_object(
    'monthStart', v_month_start,
    'monthEnd', v_month_end,
    'revenue', round(coalesce((SELECT sum(total_amount) FROM month_sales WHERE status = 'completed'), 0), 2),
    'salesCount', coalesce((SELECT count(*) FROM month_sales WHERE status = 'completed'), 0),
    'discounts', round(coalesce((SELECT sum(discount_amount) FROM month_sales WHERE status = 'completed'), 0), 2),
    'estimatedCost', round(coalesce((SELECT sum(resolved_cost) FROM month_sales WHERE status = 'completed'), 0), 2),
    'expenses', round((SELECT total_expenses FROM month_exp), 2),
    'financialResult', round(
      coalesce((SELECT sum(total_amount) FROM month_sales WHERE status = 'completed'), 0)
      - (SELECT total_expenses FROM month_exp),
      2
    )
  ) INTO v_month_summary;

  -- Resumo do Periodo Selecionado
  WITH period_sales AS (
    SELECT
      s.id,
      s.total_amount,
      coalesce(s.subtotal_amount, s.total_amount + coalesce(s.discount_amount, 0)) AS gross_subtotal,
      coalesce(s.discount_amount, 0) AS discount_amount,
      coalesce(s.status, 'completed') AS status,
      coalesce(s.sale_origin, 'manual') AS sale_origin,
      coalesce((
        SELECT sum(a.total_cost_snapshot)
        FROM public.sale_inventory_allocations a
        WHERE a.tenant_id = p_tenant_id AND a.sale_id = s.id
      ), (
        SELECT sum(
          coalesce((it->>'estimatedUnitCost')::numeric, 0)
          * greatest(0, coalesce((it->>'quantity')::numeric, 0))
        )
        FROM jsonb_array_elements(coalesce(s.items, '[]'::jsonb)) it
      ), 0) AS resolved_cost
    FROM public.sales s
    WHERE s.tenant_id = p_tenant_id
      AND s.date BETWEEN v_start AND v_end
  ),
  period_exp AS (
    SELECT coalesce(sum(e.amount), 0) AS total_expenses
    FROM public.expenses e
    WHERE e.tenant_id = p_tenant_id
      AND e.date BETWEEN v_start AND v_end
  )
  SELECT jsonb_build_object(
    'revenue', round(coalesce((SELECT sum(total_amount) FROM period_sales WHERE status = 'completed'), 0), 2),
    'grossSubtotal', round(coalesce((SELECT sum(gross_subtotal) FROM period_sales WHERE status = 'completed'), 0), 2),
    'discounts', round(coalesce((SELECT sum(discount_amount) FROM period_sales WHERE status = 'completed'), 0), 2),
    'salesCount', coalesce((SELECT count(*) FROM period_sales WHERE status = 'completed'), 0),
    'averageTicket', CASE
      WHEN coalesce((SELECT count(*) FROM period_sales WHERE status = 'completed'), 0) > 0 THEN
        round(
          coalesce((SELECT sum(total_amount) FROM period_sales WHERE status = 'completed'), 0)
          / (SELECT count(*) FROM period_sales WHERE status = 'completed'),
          2
        )
      ELSE 0
    END,
    'estimatedCost', round(coalesce((SELECT sum(resolved_cost) FROM period_sales WHERE status = 'completed'), 0), 2),
    'expenses', round((SELECT total_expenses FROM period_exp), 2),
    'financialResult', round(
      coalesce((SELECT sum(total_amount) FROM period_sales WHERE status = 'completed'), 0)
      - (SELECT total_expenses FROM period_exp),
      2
    ),
    'cancelledCount', coalesce((SELECT count(*) FROM period_sales WHERE status = 'cancelled'), 0),
    'cancelledAmount', round(coalesce((SELECT sum(total_amount) FROM period_sales WHERE status = 'cancelled'), 0), 2),
    'refundedCount', coalesce((SELECT count(*) FROM period_sales WHERE status = 'refunded'), 0),
    'refundedAmount', round(coalesce((SELECT sum(total_amount) FROM period_sales WHERE status = 'refunded'), 0), 2),
    'manualRevenue', round(coalesce((SELECT sum(total_amount) FROM period_sales WHERE status = 'completed' AND sale_origin <> 'online'), 0), 2),
    'onlineRevenue', round(coalesce((SELECT sum(total_amount) FROM period_sales WHERE status = 'completed' AND sale_origin = 'online'), 0), 2)
  ) INTO v_period_summary;

  -- Resumo do Periodo Anterior Equivalente
  WITH prev_sales AS (
    SELECT
      s.id,
      s.total_amount,
      coalesce(s.discount_amount, 0) AS discount_amount,
      coalesce(s.status, 'completed') AS status,
      coalesce((
        SELECT sum(a.total_cost_snapshot)
        FROM public.sale_inventory_allocations a
        WHERE a.tenant_id = p_tenant_id AND a.sale_id = s.id
      ), (
        SELECT sum(
          coalesce((it->>'estimatedUnitCost')::numeric, 0)
          * greatest(0, coalesce((it->>'quantity')::numeric, 0))
        )
        FROM jsonb_array_elements(coalesce(s.items, '[]'::jsonb)) it
      ), 0) AS resolved_cost
    FROM public.sales s
    WHERE s.tenant_id = p_tenant_id
      AND s.date BETWEEN v_prev_start AND v_prev_end
  ),
  prev_exp AS (
    SELECT coalesce(sum(e.amount), 0) AS total_expenses
    FROM public.expenses e
    WHERE e.tenant_id = p_tenant_id
      AND e.date BETWEEN v_prev_start AND v_prev_end
  )
  SELECT jsonb_build_object(
    'startDate', v_prev_start,
    'endDate', v_prev_end,
    'revenue', round(coalesce((SELECT sum(total_amount) FROM prev_sales WHERE status = 'completed'), 0), 2),
    'salesCount', coalesce((SELECT count(*) FROM prev_sales WHERE status = 'completed'), 0),
    'discounts', round(coalesce((SELECT sum(discount_amount) FROM prev_sales WHERE status = 'completed'), 0), 2),
    'estimatedCost', round(coalesce((SELECT sum(resolved_cost) FROM prev_sales WHERE status = 'completed'), 0), 2),
    'expenses', round((SELECT total_expenses FROM prev_exp), 2),
    'financialResult', round(
      coalesce((SELECT sum(total_amount) FROM prev_sales WHERE status = 'completed'), 0)
      - (SELECT total_expenses FROM prev_exp),
      2
    )
  ) INTO v_prev_period_summary;

  -- Serie diaria entre v_start e v_end
  WITH days AS (
    SELECT generate_series(v_start, v_end, interval '1 day')::date AS d
  ),
  day_s AS (
    SELECT
      s.date AS d,
      count(*) FILTER (WHERE coalesce(s.status, 'completed') = 'completed') AS sales_count,
      coalesce(sum(s.total_amount) FILTER (WHERE coalesce(s.status, 'completed') = 'completed'), 0) AS revenue,
      coalesce(sum(coalesce(s.discount_amount, 0)) FILTER (WHERE coalesce(s.status, 'completed') = 'completed'), 0) AS discounts,
      coalesce(sum(coalesce((
        SELECT sum(a.total_cost_snapshot)
        FROM public.sale_inventory_allocations a
        WHERE a.tenant_id = p_tenant_id AND a.sale_id = s.id
      ), (
        SELECT sum(
          coalesce((it->>'estimatedUnitCost')::numeric, 0)
          * greatest(0, coalesce((it->>'quantity')::numeric, 0))
        )
        FROM jsonb_array_elements(coalesce(s.items, '[]'::jsonb)) it
      ), 0)) FILTER (WHERE coalesce(s.status, 'completed') = 'completed'), 0) AS estimated_cost
    FROM public.sales s
    WHERE s.tenant_id = p_tenant_id
      AND s.date BETWEEN v_start AND v_end
    GROUP BY s.date
  ),
  day_e AS (
    SELECT e.date AS d, coalesce(sum(e.amount), 0) AS expenses
    FROM public.expenses e
    WHERE e.tenant_id = p_tenant_id
      AND e.date BETWEEN v_start AND v_end
    GROUP BY e.date
  )
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'date', to_char(days.d, 'YYYY-MM-DD'),
      'salesCount', coalesce(day_s.sales_count, 0),
      'revenue', round(coalesce(day_s.revenue, 0), 2),
      'discounts', round(coalesce(day_s.discounts, 0), 2),
      'estimatedCost', round(coalesce(day_s.estimated_cost, 0), 2),
      'expenses', round(coalesce(day_e.expenses, 0), 2),
      'financialResult', round(coalesce(day_s.revenue, 0) - coalesce(day_e.expenses, 0), 2)
    ) ORDER BY days.d ASC
  ), '[]'::jsonb)
  INTO v_daily_series
  FROM days
  LEFT JOIN day_s ON day_s.d = days.d
  LEFT JOIN day_e ON day_e.d = days.d;

  -- Serie mensal (ultimos 6 meses ate v_end)
  WITH months AS (
    SELECT generate_series(
      date_trunc('month', v_end)::date - interval '5 months',
      date_trunc('month', v_end)::date,
      interval '1 month'
    )::date AS m_start
  ),
  month_s AS (
    SELECT
      date_trunc('month', s.date)::date AS m_start,
      count(*) FILTER (WHERE coalesce(s.status, 'completed') = 'completed') AS sales_count,
      coalesce(sum(s.total_amount) FILTER (WHERE coalesce(s.status, 'completed') = 'completed'), 0) AS revenue,
      coalesce(sum(coalesce((
        SELECT sum(a.total_cost_snapshot)
        FROM public.sale_inventory_allocations a
        WHERE a.tenant_id = p_tenant_id AND a.sale_id = s.id
      ), (
        SELECT sum(
          coalesce((it->>'estimatedUnitCost')::numeric, 0)
          * greatest(0, coalesce((it->>'quantity')::numeric, 0))
        )
        FROM jsonb_array_elements(coalesce(s.items, '[]'::jsonb)) it
      ), 0)) FILTER (WHERE coalesce(s.status, 'completed') = 'completed'), 0) AS estimated_cost
    FROM public.sales s
    WHERE s.tenant_id = p_tenant_id
      AND s.date >= (date_trunc('month', v_end)::date - interval '5 months')::date
      AND s.date <= (date_trunc('month', v_end) + interval '1 month - 1 day')::date
    GROUP BY date_trunc('month', s.date)::date
  ),
  month_e AS (
    SELECT
      date_trunc('month', e.date)::date AS m_start,
      coalesce(sum(e.amount), 0) AS expenses
    FROM public.expenses e
    WHERE e.tenant_id = p_tenant_id
      AND e.date >= (date_trunc('month', v_end)::date - interval '5 months')::date
      AND e.date <= (date_trunc('month', v_end) + interval '1 month - 1 day')::date
    GROUP BY date_trunc('month', e.date)::date
  )
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'monthKey', to_char(months.m_start, 'YYYY-MM'),
      'salesCount', coalesce(month_s.sales_count, 0),
      'revenue', round(coalesce(month_s.revenue, 0), 2),
      'estimatedCost', round(coalesce(month_s.estimated_cost, 0), 2),
      'expenses', round(coalesce(month_e.expenses, 0), 2),
      'financialResult', round(coalesce(month_s.revenue, 0) - coalesce(month_e.expenses, 0), 2)
    ) ORDER BY months.m_start ASC
  ), '[]'::jsonb)
  INTO v_monthly_series
  FROM months
  LEFT JOIN month_s ON month_s.m_start = months.m_start
  LEFT JOIN month_e ON month_e.m_start = months.m_start;

  -- Visao consolidada de Estoque no periodo (no fuso do estabelecimento)
  WITH movs AS (
    SELECT
      im.movement_type,
      im.direction,
      im.base_quantity,
      im.total_cost
    FROM public.inventory_movements im
    WHERE im.tenant_id = p_tenant_id
      AND (im.created_at AT TIME ZONE v_timezone)::date BETWEEN v_start AND v_end
  ),
  bal AS (
    SELECT
      count(*) AS tracked_products,
      count(*) FILTER (WHERE ib.available_qty <= 0) AS out_of_stock_count,
      count(*) FILTER (WHERE ib.available_qty > 0 AND ib.min_stock_qty > 0 AND ib.available_qty <= ib.min_stock_qty) AS low_stock_count,
      round(coalesce(sum(greatest(0, ib.available_qty) * greatest(0, ib.average_unit_cost)), 0), 2) AS stock_valuation_cost
    FROM public.inventory_balances ib
    JOIN public.products p ON p.id = ib.product_id AND p.tenant_id = ib.tenant_id
    WHERE ib.tenant_id = p_tenant_id
      AND p.active = true
  )
  SELECT jsonb_build_object(
    'trackedProductsCount', coalesce((SELECT tracked_products FROM bal), 0),
    'outOfStockCount', coalesce((SELECT out_of_stock_count FROM bal), 0),
    'lowStockCount', coalesce((SELECT low_stock_count FROM bal), 0),
    'stockValuationCost', coalesce((SELECT stock_valuation_cost FROM bal), 0),
    'movementsCount', coalesce((SELECT count(*) FROM movs), 0),
    'entriesCount', coalesce((SELECT count(*) FROM movs WHERE direction = 'in'), 0),
    'exitsCount', coalesce((SELECT count(*) FROM movs WHERE direction = 'out'), 0),
    'purchaseEntriesCost', round(coalesce((SELECT sum(total_cost) FROM movs WHERE movement_type = 'purchase_receipt'), 0), 2),
    'lossesCount', coalesce((SELECT count(*) FROM movs WHERE movement_type IN ('loss', 'damage', 'expiry')), 0),
    'lossesCost', round(coalesce((SELECT sum(total_cost) FROM movs WHERE movement_type IN ('loss', 'damage', 'expiry')), 0), 2),
    'comboConsumptionsCount', coalesce((
      SELECT count(*) FROM public.combo_consumptions cc
      WHERE cc.tenant_id = p_tenant_id
        AND (cc.created_at AT TIME ZONE v_timezone)::date BETWEEN v_start AND v_end
    ), 0)
  ) INTO v_stock_overview;

  -- Resumo de alocacoes de combos no periodo via snapshots imutaveis
  SELECT coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_combo_summary
  FROM (
    SELECT
      a.combo_id AS "comboId",
      coalesce(max(c.name), 'Combo historico') AS "comboName",
      round(sum(a.total_cost_snapshot), 2) AS "allocatedCostTotal"
    FROM public.sale_inventory_allocations a
    JOIN public.sales s ON s.id = a.sale_id AND s.tenant_id = a.tenant_id
    LEFT JOIN public.combos c ON c.id = a.combo_id AND c.tenant_id = a.tenant_id
    WHERE a.tenant_id = p_tenant_id
      AND a.source_kind = 'combo_component'
      AND a.combo_id IS NOT NULL
      AND coalesce(s.status, 'completed') = 'completed'
      AND s.date BETWEEN v_start AND v_end
    GROUP BY a.combo_id
    ORDER BY sum(a.total_cost_snapshot) DESC
  ) t;

  RETURN jsonb_build_object(
    'tenantId', p_tenant_id,
    'timezone', v_timezone,
    'range', jsonb_build_object(
      'start', to_char(v_start, 'YYYY-MM-DD'),
      'end', to_char(v_end, 'YYYY-MM-DD'),
      'prevStart', to_char(v_prev_start, 'YYYY-MM-DD'),
      'prevEnd', to_char(v_prev_end, 'YYYY-MM-DD')
    ),
    'todaySummary', v_today_summary,
    'monthSummary', v_month_summary,
    'periodSummary', v_period_summary,
    'previousPeriodSummary', v_prev_period_summary,
    'dailySeries', v_daily_series,
    'monthlySeries', v_monthly_series,
    'stockOverview', v_stock_overview,
    'comboAllocatedCosts', v_combo_summary
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adega_get_reports_bundle(uuid, date, date, date, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adega_get_reports_bundle(uuid, date, date, date, date, date) TO authenticated, service_role;

COMMIT;
