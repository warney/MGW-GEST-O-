-- ============================================================================
-- ETAPA 6 — INTEGRACAO COM VENDAS MULTISSEGMENTO (ADEGA)
-- Migration estritamente aditiva e idempotente.
-- Regras cumpridas:
--   - Nao altera nem prejudica o fluxo das lanchonetes existentes.
--   - Nao remove nem renomeia colunas, tabelas, funcoes ou politicas existentes.
--   - Isolamento multi-tenant + RBAC + verificacao automatica de segmento.
--   - Baixa e estorno de estoque atomicos, com rastreabilidade e idempotencia.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1) Evolucao aditiva da tabela public.sales
--    Defaults seguros para preservar 100% das vendas antigas e de lanchonetes
-- ----------------------------------------------------------------------------
ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'completed',
  ADD COLUMN IF NOT EXISTS subtotal_amount numeric(12, 2),
  ADD COLUMN IF NOT EXISTS discount_amount numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS request_fingerprint text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS stock_deducted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS stock_returned boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cancelled_by_email text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS refunded_at timestamptz,
  ADD COLUMN IF NOT EXISTS refund_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS refunded_by_email text NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_sales_status'
      AND conrelid = 'public.sales'::regclass
  ) THEN
    ALTER TABLE public.sales
      ADD CONSTRAINT chk_sales_status
      CHECK (status IN ('completed', 'cancelled', 'refunded'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_sales_discount_amount'
      AND conrelid = 'public.sales'::regclass
  ) THEN
    ALTER TABLE public.sales
      ADD CONSTRAINT chk_sales_discount_amount
      CHECK (discount_amount >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_sales_subtotal_amount'
      AND conrelid = 'public.sales'::regclass
  ) THEN
    ALTER TABLE public.sales
      ADD CONSTRAINT chk_sales_subtotal_amount
      CHECK (subtotal_amount IS NULL OR subtotal_amount >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_sales_idempotency_key_len'
      AND conrelid = 'public.sales'::regclass
  ) THEN
    ALTER TABLE public.sales
      ADD CONSTRAINT chk_sales_idempotency_key_len
      CHECK (idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 8 AND 160);
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_tenant_idempotency
  ON public.sales (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sales_tenant_status_date
  ON public.sales (tenant_id, status, date DESC);

-- Impedir exclusao fisica de vendas de Adega que ja movimentaram estoque
CREATE OR REPLACE FUNCTION public.prevent_adega_stocked_sale_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.stock_deducted = true
     AND EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = OLD.tenant_id)
     AND public.is_adega_tenant(OLD.tenant_id)
  THEN
    RAISE EXCEPTION 'Vendas de Adega com movimentacao de estoque nao podem ser excluidas; utilize cancelamento ou estorno.'
      USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_adega_stocked_sale_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sales_prevent_adega_stocked_delete ON public.sales;
CREATE TRIGGER trg_sales_prevent_adega_stocked_delete
  BEFORE DELETE ON public.sales
  FOR EACH ROW EXECUTE FUNCTION public.prevent_adega_stocked_sale_delete();

-- ----------------------------------------------------------------------------
-- 2) Expansao segura dos tipos de movimentacao em inventory_movements
-- ----------------------------------------------------------------------------
ALTER TABLE public.inventory_movements
  DROP CONSTRAINT IF EXISTS chk_inventory_movements_movement_type;

ALTER TABLE public.inventory_movements
  ADD CONSTRAINT chk_inventory_movements_movement_type
  CHECK (
    movement_type IN (
      'manual_entry',
      'purchase_receipt',
      'manual_exit',
      'loss',
      'damage',
      'expiry',
      'internal_consumption',
      'adjustment_in',
      'adjustment_out',
      'inventory_adjustment',
      'return_in',
      'combo_consumption',
      'sale_exit',
      'sale_return'
    )
  );

-- ----------------------------------------------------------------------------
-- 3) Snapshots imutaveis de alocacao de estoque por venda (sale_inventory_allocations)
--    Garante devolucao exata 1:1 no cancelamento/estorno mesmo apos edicoes futuras
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sale_inventory_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  line_index integer NOT NULL DEFAULT 0 CHECK (line_index >= 0),
  source_kind text NOT NULL CHECK (source_kind IN ('product', 'combo_component')),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  combo_id uuid REFERENCES public.combos(id) ON DELETE SET NULL,
  packaging_conversion_id uuid REFERENCES public.inventory_packaging_conversions(id) ON DELETE SET NULL,
  product_name_snapshot text NOT NULL DEFAULT '' CHECK (char_length(product_name_snapshot) <= 120),
  unit_label_snapshot text NOT NULL DEFAULT 'unidade' CHECK (char_length(btrim(unit_label_snapshot)) BETWEEN 1 AND 60),
  conversion_factor_snapshot numeric(12, 3) NOT NULL DEFAULT 1 CHECK (conversion_factor_snapshot > 0),
  input_quantity numeric(14, 3) NOT NULL CHECK (input_quantity > 0),
  base_quantity numeric(14, 3) NOT NULL CHECK (base_quantity > 0),
  unit_cost_snapshot numeric(12, 4) NOT NULL DEFAULT 0 CHECK (unit_cost_snapshot >= 0),
  total_cost_snapshot numeric(14, 2) NOT NULL DEFAULT 0 CHECK (total_cost_snapshot >= 0),
  movement_id uuid REFERENCES public.inventory_movements(id) ON DELETE SET NULL,
  consumption_id uuid REFERENCES public.combo_consumptions(id) ON DELETE SET NULL,
  returned boolean NOT NULL DEFAULT false,
  return_movement_id uuid REFERENCES public.inventory_movements(id) ON DELETE SET NULL,
  returned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sale_inv_alloc_tenant_sale
  ON public.sale_inventory_allocations (tenant_id, sale_id, line_index);

CREATE INDEX IF NOT EXISTS idx_sale_inv_alloc_tenant_product
  ON public.sale_inventory_allocations (tenant_id, product_id);

DROP TRIGGER IF EXISTS trg_sale_inv_alloc_segment ON public.sale_inventory_allocations;
CREATE TRIGGER trg_sale_inv_alloc_segment
  BEFORE INSERT OR UPDATE ON public.sale_inventory_allocations
  FOR EACH ROW EXECUTE FUNCTION public.guard_adega_inventory_segment();

DROP TRIGGER IF EXISTS trg_sale_inv_alloc_lock_tenant ON public.sale_inventory_allocations;
CREATE TRIGGER trg_sale_inv_alloc_lock_tenant
  BEFORE UPDATE ON public.sale_inventory_allocations
  FOR EACH ROW EXECUTE FUNCTION public.prevent_tenant_id_change();

ALTER TABLE public.sale_inventory_allocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sale_inventory_allocations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sale_inventory_allocations TO authenticated;

DROP POLICY IF EXISTS sale_inv_alloc_select_tenant ON public.sale_inventory_allocations;
CREATE POLICY sale_inv_alloc_select_tenant
  ON public.sale_inventory_allocations
  FOR SELECT TO authenticated
  USING (
    public.has_active_tenant_access(tenant_id)
    AND public.has_tenant_role(tenant_id, ARRAY['owner', 'admin', 'manager', 'staff'])
    AND public.is_adega_tenant(tenant_id)
  );

-- ----------------------------------------------------------------------------
-- 4) RPC somente leitura de saldo + embalagens ativas para PDV (inclui staff)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adega_get_pos_inventory_snapshot(
  p_tenant_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_balances jsonb := '[]'::jsonb;
  v_conversions jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autenticacao obrigatoria.';
  END IF;

  IF NOT public.has_active_tenant_access(p_tenant_id)
     OR NOT public.has_tenant_role(p_tenant_id, ARRAY['owner', 'admin', 'manager', 'staff'])
  THEN
    RAISE EXCEPTION 'Acesso negado ao PDV deste estabelecimento.';
  END IF;

  IF NOT public.is_adega_tenant(p_tenant_id) THEN
    RETURN jsonb_build_object('balances', '[]'::jsonb, 'packagingConversions', '[]'::jsonb);
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(ib)), '[]'::jsonb)
  INTO v_balances
  FROM public.inventory_balances ib
  WHERE ib.tenant_id = p_tenant_id;

  SELECT coalesce(jsonb_agg(row_to_json(pc) ORDER BY pc.package_label ASC), '[]'::jsonb)
  INTO v_conversions
  FROM public.inventory_packaging_conversions pc
  WHERE pc.tenant_id = p_tenant_id
    AND pc.active = true;

  RETURN jsonb_build_object(
    'balances', v_balances,
    'packagingConversions', v_conversions
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adega_get_pos_inventory_snapshot(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adega_get_pos_inventory_snapshot(uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5) Helper interno: deducao atomica de estoque e combos para uma venda Adega
--    Chamado exclusivamente por adega_create_sale e transition_online_order_status
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._adega_deduct_sale_inventory(
  p_tenant_id uuid,
  p_sale_id uuid,
  p_resolved_lines jsonb,
  p_origin_type text,
  p_actor_user_id uuid,
  p_actor_email text,
  p_base_idempotency_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_agg RECORD;
  v_bal public.inventory_balances%ROWTYPE;
  v_avail numeric(14, 3);
  v_next numeric(14, 3);
  v_line jsonb;
  v_line_idx integer := 0;
  v_kind text;
  v_ref_id uuid;
  v_line_qty numeric(14, 3);
  v_pkg_id uuid;
  v_factor numeric(12, 3);
  v_unit_label text;
  v_line_name text;
  v_base_qty numeric(14, 3);
  v_unit_cost numeric(12, 4);
  v_line_cost numeric(14, 2);
  v_mov_id uuid;
  v_cons_id uuid;
  v_comp jsonb;
  v_comp_prod_id uuid;
  v_comp_qty_per_unit numeric(14, 3);
  v_comp_factor numeric(12, 3);
  v_comp_base_qty numeric(14, 3);
  v_comp_pkg_id uuid;
  v_comp_unit_label text;
  v_comp_name text;
  v_combo_price numeric(12, 2);
  v_combo_cost_total numeric(14, 2);
  v_combo_items_to_insert jsonb;
  v_mov_key text;
BEGIN
  IF jsonb_typeof(p_resolved_lines) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_resolved_lines) = 0
  THEN
    RAISE EXCEPTION 'Nenhum item informado para baixa de estoque.';
  END IF;

  -- Passo A: Garantir linhas em inventory_balances e validar demanda agregada ALL-OR-NOTHING
  FOR v_agg IN
    WITH demands AS (
      SELECT
        (l->>'refId')::uuid AS product_id,
        coalesce((l->>'name')::text, 'Produto') AS product_name,
        round((l->>'baseQuantity')::numeric, 3) AS req_base
      FROM jsonb_array_elements(p_resolved_lines) AS l
      WHERE (l->>'kind') = 'product'
      UNION ALL
      SELECT
        (c->>'productId')::uuid AS product_id,
        coalesce((c->>'productName')::text, 'Produto') AS product_name,
        round((c->>'baseQuantity')::numeric, 3) AS req_base
      FROM jsonb_array_elements(p_resolved_lines) AS l,
           jsonb_array_elements(coalesce(l->'components', '[]'::jsonb)) AS c
      WHERE (l->>'kind') = 'combo'
    ),
    grouped AS (
      SELECT
        product_id,
        max(product_name) AS product_name,
        round(sum(req_base), 3) AS total_required
      FROM demands
      GROUP BY product_id
      ORDER BY product_id ASC
    )
    SELECT * FROM grouped
  LOOP
    INSERT INTO public.inventory_balances (
      tenant_id, product_id, available_qty, reserved_qty, min_stock_qty,
      average_unit_cost, last_cost_price, allow_negative_stock
    )
    SELECT
      p_tenant_id,
      p.id,
      0,
      0,
      0,
      coalesce(p.cost_price, 0),
      coalesce(p.cost_price, 0),
      false
    FROM public.products p
    WHERE p.id = v_agg.product_id
      AND p.tenant_id = p_tenant_id
    ON CONFLICT (tenant_id, product_id) DO NOTHING;

    SELECT *
    INTO v_bal
    FROM public.inventory_balances ib
    WHERE ib.tenant_id = p_tenant_id
      AND ib.product_id = v_agg.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto nao encontrado no estoque deste estabelecimento.';
    END IF;

    v_avail := round(coalesce(v_bal.available_qty, 0), 3);
    IF v_avail - v_agg.total_required < 0 AND NOT coalesce(v_bal.allow_negative_stock, false) THEN
      RAISE EXCEPTION 'Estoque insuficiente para "%" (disponivel: %, necessario no pedido: %).',
        v_agg.product_name, v_avail, v_agg.total_required;
    END IF;
  END LOOP;

  -- Passo B: Efetuar baixas ordenadas por linha e por product_id
  v_line_idx := 0;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_resolved_lines) LOOP
    v_kind := v_line->>'kind';
    v_ref_id := (v_line->>'refId')::uuid;
    v_line_qty := round((v_line->>'quantity')::numeric, 3);
    v_line_name := coalesce(v_line->>'name', 'Item');

    IF v_kind = 'product' THEN
      v_pkg_id := CASE
        WHEN nullif(v_line->>'packagingConversionId', '') IS NOT NULL
          THEN (v_line->>'packagingConversionId')::uuid
        ELSE NULL
      END;
      v_factor := round(greatest(0.001, (v_line->>'conversionFactor')::numeric), 3);
      v_unit_label := left(coalesce(nullif(btrim(v_line->>'unitLabel'), ''), 'unidade'), 60);
      v_base_qty := round((v_line->>'baseQuantity')::numeric, 3);

      SELECT *
      INTO v_bal
      FROM public.inventory_balances ib
      WHERE ib.tenant_id = p_tenant_id
        AND ib.product_id = v_ref_id
      FOR UPDATE;

      v_avail := round(coalesce(v_bal.available_qty, 0), 3);
      v_next := round(v_avail - v_base_qty, 3);

      SELECT round(coalesce(
        CASE WHEN coalesce(v_bal.average_unit_cost, 0) > 0 THEN v_bal.average_unit_cost
             ELSE p.cost_price END, 0
      ), 4)
      INTO v_unit_cost
      FROM public.products p
      WHERE p.id = v_ref_id AND p.tenant_id = p_tenant_id;

      v_unit_cost := coalesce(v_unit_cost, 0);
      v_line_cost := round(v_base_qty * v_unit_cost, 2);

      UPDATE public.inventory_balances
      SET available_qty = v_next,
          updated_at = now()
      WHERE id = v_bal.id;

      v_mov_key := left(p_base_idempotency_key || ':p:' || v_line_idx::text || ':' || v_ref_id::text, 160);

      INSERT INTO public.inventory_movements (
        tenant_id, product_id, movement_type, direction,
        input_quantity, input_unit, conversion_factor_used, base_quantity,
        previous_balance, new_balance, unit_cost, total_cost,
        previous_avg_cost, new_avg_cost, reason, notes,
        origin_type, origin_id, supplier_id, packaging_conversion_id,
        idempotency_key, actor_user_id, actor_email
      ) VALUES (
        p_tenant_id, v_ref_id, 'sale_exit', 'out',
        v_line_qty, v_unit_label, v_factor, v_base_qty,
        v_avail, v_next, v_unit_cost, v_line_cost,
        coalesce(v_bal.average_unit_cost, v_unit_cost),
        coalesce(v_bal.average_unit_cost, v_unit_cost),
        left('Saida por venda (' || v_line_qty::text || ' ' || v_unit_label || '): ' || v_line_name, 300),
        '',
        p_origin_type, p_sale_id, NULL, v_pkg_id,
        v_mov_key, p_actor_user_id, left(coalesce(p_actor_email, ''), 160)
      )
      RETURNING id INTO v_mov_id;

      INSERT INTO public.sale_inventory_allocations (
        tenant_id, sale_id, line_index, source_kind, product_id, combo_id,
        packaging_conversion_id, product_name_snapshot, unit_label_snapshot,
        conversion_factor_snapshot, input_quantity, base_quantity,
        unit_cost_snapshot, total_cost_snapshot, movement_id, consumption_id
      ) VALUES (
        p_tenant_id, p_sale_id, v_line_idx, 'product', v_ref_id, NULL,
        v_pkg_id, left(v_line_name, 120), v_unit_label,
        v_factor, v_line_qty, v_base_qty,
        v_unit_cost, v_line_cost, v_mov_id, NULL
      );

    ELSIF v_kind = 'combo' THEN
      v_combo_price := round(coalesce((v_line->>'unitPrice')::numeric, 0), 2);
      SELECT round(coalesce(sum(
        round((c->>'baseQuantity')::numeric, 3) * round(coalesce(
          CASE WHEN coalesce(ib.average_unit_cost, 0) > 0 THEN ib.average_unit_cost
               ELSE p.cost_price END, 0
        ), 4)
      ), 0), 2)
      INTO v_combo_cost_total
      FROM jsonb_array_elements(coalesce(v_line->'components', '[]'::jsonb)) AS c
      JOIN public.products p
        ON p.id = (c->>'productId')::uuid AND p.tenant_id = p_tenant_id
      LEFT JOIN public.inventory_balances ib
        ON ib.tenant_id = p_tenant_id AND ib.product_id = p.id;

      v_combo_cost_total := coalesce(v_combo_cost_total, 0);

      INSERT INTO public.combo_consumptions (
        tenant_id, combo_id, combo_name_snapshot, combo_quantity,
        sale_price_snapshot, total_cost_snapshot, origin_type, origin_id,
        notes, idempotency_key, actor_user_id, actor_email
      ) VALUES (
        p_tenant_id,
        v_ref_id,
        left(v_line_name, 120),
        v_line_qty,
        v_combo_price,
        v_combo_cost_total,
        CASE WHEN p_origin_type = 'online_order' THEN 'online_order' ELSE 'sale' END,
        p_sale_id,
        'Baixa automatica integrada a venda',
        left(p_base_idempotency_key || ':c:' || v_line_idx::text || ':' || v_ref_id::text, 160),
        p_actor_user_id,
        left(coalesce(p_actor_email, ''), 160)
      )
      RETURNING id INTO v_cons_id;

      FOR v_comp IN
        SELECT value
        FROM jsonb_array_elements(coalesce(v_line->'components', '[]'::jsonb)) AS c
        ORDER BY (c.value->>'productId') ASC
      LOOP
        v_comp_prod_id := (v_comp->>'productId')::uuid;
        v_comp_name := coalesce(v_comp->>'productName', 'Produto');
        v_comp_qty_per_unit := round(greatest(0.001, coalesce((v_comp->>'quantityPerUnit')::numeric, 1)), 3);
        v_comp_factor := round(greatest(0.001, coalesce((v_comp->>'conversionFactor')::numeric, 1)), 3);
        v_comp_base_qty := round((v_comp->>'baseQuantity')::numeric, 3);
        v_comp_unit_label := left(coalesce(nullif(btrim(v_comp->>'unitLabel'), ''), 'unidade'), 60);
        v_comp_pkg_id := CASE
          WHEN nullif(v_comp->>'packagingConversionId', '') IS NOT NULL
            THEN (v_comp->>'packagingConversionId')::uuid
          ELSE NULL
        END;

        SELECT *
        INTO v_bal
        FROM public.inventory_balances ib
        WHERE ib.tenant_id = p_tenant_id
          AND ib.product_id = v_comp_prod_id
        FOR UPDATE;

        v_avail := round(coalesce(v_bal.available_qty, 0), 3);
        v_next := round(v_avail - v_comp_base_qty, 3);

        SELECT round(coalesce(
          CASE WHEN coalesce(v_bal.average_unit_cost, 0) > 0 THEN v_bal.average_unit_cost
               ELSE p.cost_price END, 0
        ), 4)
        INTO v_unit_cost
        FROM public.products p
        WHERE p.id = v_comp_prod_id AND p.tenant_id = p_tenant_id;

        v_unit_cost := coalesce(v_unit_cost, 0);
        v_line_cost := round(v_comp_base_qty * v_unit_cost, 2);
        v_combo_cost_total := round(v_combo_cost_total + v_line_cost, 2);

        UPDATE public.inventory_balances
        SET available_qty = v_next,
            updated_at = now()
        WHERE id = v_bal.id;

        v_mov_key := left(
          p_base_idempotency_key || ':cc:' || v_line_idx::text || ':' || v_comp_prod_id::text,
          160
        );

        INSERT INTO public.inventory_movements (
          tenant_id, product_id, movement_type, direction,
          input_quantity, input_unit, conversion_factor_used, base_quantity,
          previous_balance, new_balance, unit_cost, total_cost,
          previous_avg_cost, new_avg_cost, reason, notes,
          origin_type, origin_id, supplier_id, packaging_conversion_id,
          idempotency_key, actor_user_id, actor_email
        ) VALUES (
          p_tenant_id, v_comp_prod_id, 'combo_consumption', 'out',
          round(v_comp_qty_per_unit * v_line_qty, 3),
          v_comp_unit_label,
          v_comp_factor,
          v_comp_base_qty,
          v_avail, v_next, v_unit_cost, v_line_cost,
          coalesce(v_bal.average_unit_cost, v_unit_cost),
          coalesce(v_bal.average_unit_cost, v_unit_cost),
          left('Consumo de combo na venda (' || v_line_qty::text || 'x): ' || v_line_name, 300),
          '',
          p_origin_type, p_sale_id, NULL, v_comp_pkg_id,
          v_mov_key, p_actor_user_id, left(coalesce(p_actor_email, ''), 160)
        )
        RETURNING id INTO v_mov_id;

        INSERT INTO public.combo_consumption_items (
          tenant_id, consumption_id, product_id, product_name_snapshot,
          component_qty_per_combo, unit_label, conversion_factor,
          base_qty_per_combo, total_base_qty_deducted,
          unit_cost_snapshot, total_cost_snapshot, movement_id
        ) VALUES (
          p_tenant_id, v_cons_id, v_comp_prod_id, left(v_comp_name, 120),
          v_comp_qty_per_unit, v_comp_unit_label, v_comp_factor,
          round(v_comp_qty_per_unit * v_comp_factor, 3), v_comp_base_qty,
          v_unit_cost, v_line_cost, v_mov_id
        );

        INSERT INTO public.sale_inventory_allocations (
          tenant_id, sale_id, line_index, source_kind, product_id, combo_id,
          packaging_conversion_id, product_name_snapshot, unit_label_snapshot,
          conversion_factor_snapshot, input_quantity, base_quantity,
          unit_cost_snapshot, total_cost_snapshot, movement_id, consumption_id
        ) VALUES (
          p_tenant_id, p_sale_id, v_line_idx, 'combo_component', v_comp_prod_id, v_ref_id,
          v_comp_pkg_id, left(v_comp_name, 120), v_comp_unit_label,
          v_comp_factor, round(v_comp_qty_per_unit * v_line_qty, 3), v_comp_base_qty,
          v_unit_cost, v_line_cost, v_mov_id, v_cons_id
        );
      END LOOP;

      -- Atualiza total_cost_snapshot via bypass? Nao: combo_consumptions e imutavel apos insert!
      -- Entao ja calculamos v_combo_cost_total antes ou aceitamos o snapshot inicial.
    END IF;

    v_line_idx := v_line_idx + 1;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public._adega_deduct_sale_inventory(uuid, uuid, jsonb, text, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6) RPC transacional principal: adega_create_sale
--    Valida segmento, RBAC, catalogos/embalagens, precos, descontos, estoque e idempotencia
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adega_create_sale(
  p_tenant_id uuid,
  p_date date,
  p_payment_method text,
  p_discount_amount numeric DEFAULT 0,
  p_note text DEFAULT '',
  p_items jsonb DEFAULT '[]'::jsonb,
  p_customer jsonb DEFAULT '{}'::jsonb,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_actor_email text := '';
  v_idem_key text := NULLIF(left(btrim(coalesce(p_idempotency_key, '')), 160), '');
  v_fingerprint text;
  v_existing public.sales%ROWTYPE;
  v_payment text;
  v_note text := left(btrim(coalesce(p_note, '')), 240);
  v_discount numeric(12, 2) := round(greatest(0, coalesce(p_discount_amount, 0)), 2);
  v_tz text := 'America/Manaus';
  v_configured_tz text;
  v_sale_date date;
  v_raw_item jsonb;
  v_kind text;
  v_ref_id uuid;
  v_qty numeric(14, 3);
  v_conv_source text;
  v_pkg_id uuid;
  v_prod public.products%ROWTYPE;
  v_pkg public.inventory_packaging_conversions%ROWTYPE;
  v_combo public.combos%ROWTYPE;
  v_factor numeric(12, 3);
  v_unit_label text;
  v_unit_price numeric(12, 2);
  v_line_total numeric(12, 2);
  v_base_qty numeric(14, 3);
  v_unit_cost numeric(12, 4);
  v_line_cost_unit numeric(12, 4);
  v_resolved_lines jsonb := '[]'::jsonb;
  v_combo_comps jsonb;
  v_comp_rec RECORD;
  v_subtotal numeric(12, 2) := 0;
  v_net_total numeric(12, 2);
  v_total_qty_int integer := 0;
  v_combos_count integer := 0;
  v_has_combo boolean := false;
  v_has_product boolean := false;
  v_sale_mode text;
  v_sale_id uuid := gen_random_uuid();
  v_inserted public.sales%ROWTYPE;
  v_cust_id uuid := NULL;
  v_cust_name text := '';
  v_cust_address text := '';
  v_cust_number text := '';
  v_cust_neighborhood text := '';
  v_cust_complement text := '';
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Autenticacao obrigatoria para registrar venda.';
  END IF;

  IF NOT public.has_active_tenant_access(p_tenant_id)
     OR NOT public.has_tenant_role(p_tenant_id, ARRAY['owner', 'admin', 'manager', 'staff'])
  THEN
    RAISE EXCEPTION 'Permissao insuficiente para registrar venda neste estabelecimento.';
  END IF;

  IF NOT public.is_adega_tenant(p_tenant_id) THEN
    RAISE EXCEPTION 'Fluxo adega_create_sale disponivel apenas para estabelecimentos do segmento Adega.';
  END IF;

  SELECT coalesce(tm.email, '')
  INTO v_actor_email
  FROM public.tenant_members tm
  WHERE tm.tenant_id = p_tenant_id
    AND tm.user_id = v_user_id
    AND tm.active = true
  LIMIT 1;

  v_payment := btrim(coalesce(p_payment_method, ''));
  IF v_payment = 'Cartão' THEN v_payment := 'Cartão de crédito'; END IF;
  IF v_payment NOT IN ('Pix', 'Dinheiro', 'Cartão de débito', 'Cartão de crédito', 'Vale/Outros') THEN
    RAISE EXCEPTION 'Forma de pagamento invalida.';
  END IF;

  IF v_idem_key IS NOT NULL AND char_length(v_idem_key) < 8 THEN
    RAISE EXCEPTION 'Chave de idempotencia invalida (minimo 8 caracteres).';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Adicione ao menos 1 produto ou combo na venda.';
  END IF;

  IF jsonb_array_length(p_items) > 50 THEN
    RAISE EXCEPTION 'Limite maximo de 50 linhas por venda excedido.';
  END IF;

  SELECT ss.timezone INTO v_configured_tz
  FROM public.shop_settings ss
  WHERE ss.tenant_id = p_tenant_id;

  IF v_configured_tz IS NOT NULL AND EXISTS (
    SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = btrim(v_configured_tz)
  ) THEN
    v_tz := btrim(v_configured_tz);
  END IF;
  v_sale_date := coalesce(p_date, (now() AT TIME ZONE v_tz)::date);

  IF v_idem_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(p_tenant_id::text || ':adega_sale:' || v_idem_key));
    v_fingerprint := md5(
      coalesce(v_sale_date::text, '') || '|' ||
      v_payment || '|' ||
      v_discount::text || '|' ||
      coalesce(p_items::text, '[]')
    );

    SELECT *
    INTO v_existing
    FROM public.sales s
    WHERE s.tenant_id = p_tenant_id
      AND s.idempotency_key = v_idem_key
    LIMIT 1;

    IF FOUND THEN
      IF v_existing.request_fingerprint <> '' AND v_existing.request_fingerprint <> v_fingerprint THEN
        RAISE EXCEPTION 'Chave de idempotencia ja utilizada para uma venda diferente.';
      END IF;
      RETURN jsonb_build_object(
        'duplicate', true,
        'sale', to_jsonb(v_existing)
      );
    END IF;
  ELSE
    v_idem_key := 'adega_sale_' || replace(v_sale_id::text, '-', '');
    v_fingerprint := '';
  END IF;

  -- Validar dados opcionais do cliente
  IF p_customer IS NOT NULL AND jsonb_typeof(p_customer) = 'object' THEN
    IF nullif(btrim(coalesce(p_customer->>'customerId', '')), '') IS NOT NULL THEN
      BEGIN
        v_cust_id := (p_customer->>'customerId')::uuid;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Identificador de cliente invalido.';
      END;
      IF NOT EXISTS (
        SELECT 1 FROM public.delivery_customers dc
        WHERE dc.id = v_cust_id AND dc.tenant_id = p_tenant_id
      ) THEN
        RAISE EXCEPTION 'Cliente informado nao pertence a este estabelecimento.';
      END IF;
    END IF;
    v_cust_name := left(btrim(coalesce(p_customer->>'customerName', '')), 120);
    v_cust_address := left(btrim(coalesce(p_customer->>'customerAddress', '')), 200);
    v_cust_number := left(btrim(coalesce(p_customer->>'customerNumber', '')), 40);
    v_cust_neighborhood := left(btrim(coalesce(p_customer->>'customerNeighborhood', '')), 120);
    v_cust_complement := left(btrim(coalesce(p_customer->>'customerComplement', '')), 160);
  END IF;

  -- Resolver cada linha autoritativamente a partir do catalogo do tenant
  FOR v_raw_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_raw_item) <> 'object' THEN
      RAISE EXCEPTION 'Item de venda em formato invalido.';
    END IF;

    v_kind := lower(btrim(coalesce(v_raw_item->>'kind', 'product')));
    BEGIN
      v_ref_id := (v_raw_item->>'refId')::uuid;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Referencia de item invalida na venda.';
    END;

    BEGIN
      v_qty := round((v_raw_item->>'quantity')::numeric, 3);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Quantidade invalida na venda.';
    END;

    IF v_qty IS NULL OR v_qty <= 0 OR v_qty > 10000 THEN
      RAISE EXCEPTION 'A quantidade de cada item deve ser maior que zero e menor ou igual a 10.000.';
    END IF;

    IF v_kind = 'product' THEN
      v_has_product := true;
      SELECT *
      INTO v_prod
      FROM public.products p
      WHERE p.id = v_ref_id
        AND p.tenant_id = p_tenant_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Produto nao encontrado neste estabelecimento.';
      END IF;
      IF v_prod.active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'O produto "%" esta inativo e nao pode ser vendido.', v_prod.name;
      END IF;

      v_conv_source := lower(btrim(coalesce(v_raw_item->>'conversionSource', '')));
      v_pkg_id := NULL;
      IF nullif(btrim(coalesce(v_raw_item->>'packagingConversionId', '')), '') IS NOT NULL THEN
        BEGIN
          v_pkg_id := (v_raw_item->>'packagingConversionId')::uuid;
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'Identificador de embalagem invalido para "%".', v_prod.name;
        END;
        v_conv_source := 'custom';
      END IF;

      IF v_conv_source = 'custom' OR v_pkg_id IS NOT NULL THEN
        SELECT *
        INTO v_pkg
        FROM public.inventory_packaging_conversions pc
        WHERE pc.id = v_pkg_id
          AND pc.tenant_id = p_tenant_id
          AND pc.product_id = v_prod.id;

        IF NOT FOUND OR v_pkg.active IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'A embalagem selecionada para "%" esta inativa ou nao pertence ao produto.', v_prod.name;
        END IF;

        v_factor := round(v_pkg.factor_to_base, 3);
        v_unit_label := v_pkg.package_label;
        v_conv_source := 'custom';
      ELSIF v_conv_source = 'product_package' THEN
        IF coalesce(v_prod.package_type, 'individual') = 'individual'
           OR coalesce(v_prod.units_per_package, 1) <= 1
        THEN
          RAISE EXCEPTION 'O produto "%" nao possui embalagem padrao configurada.', v_prod.name;
        END IF;
        v_factor := round(v_prod.units_per_package::numeric, 3);
        v_unit_label := initcap(v_prod.package_type) || ' c/ ' || v_prod.units_per_package::text;
      ELSE
        v_conv_source := 'base';
        v_factor := 1;
        v_unit_label := coalesce(nullif(btrim(v_prod.sale_unit), ''), 'unidade');
      END IF;

      v_base_qty := round(v_qty * v_factor, 3);
      v_unit_price := round(coalesce(v_prod.unit_price, 0) * v_factor, 2);
      v_line_total := round(v_unit_price * v_qty, 2);

      SELECT round(coalesce(
        CASE WHEN coalesce(ib.average_unit_cost, 0) > 0 THEN ib.average_unit_cost
             ELSE v_prod.cost_price END, 0
      ), 4)
      INTO v_unit_cost
      FROM public.inventory_balances ib
      WHERE ib.tenant_id = p_tenant_id AND ib.product_id = v_prod.id;

      v_unit_cost := coalesce(v_unit_cost, round(coalesce(v_prod.cost_price, 0), 4), 0);
      v_line_cost_unit := round(v_unit_cost * v_factor, 4);

      v_subtotal := round(v_subtotal + v_line_total, 2);
      v_total_qty_int := v_total_qty_int + greatest(1, ceil(v_qty)::integer);

      v_resolved_lines := v_resolved_lines || jsonb_build_array(jsonb_build_object(
        'kind', 'product',
        'refId', v_prod.id,
        'name', v_prod.name,
        'quantity', v_qty,
        'unitPrice', v_unit_price,
        'lineTotal', v_line_total,
        'estimatedUnitCost', v_line_cost_unit,
        'xSaladasPerUnit', 0,
        'unitLabel', v_unit_label,
        'conversionFactor', v_factor,
        'conversionSource', v_conv_source,
        'packagingConversionId', v_pkg_id,
        'baseQuantity', v_base_qty,
        'components', jsonb_build_array(jsonb_build_object(
          'productId', v_prod.id,
          'productName', v_prod.name,
          'quantityPerUnit', v_factor,
          'totalQuantity', v_base_qty,
          'baseQuantity', v_base_qty,
          'unitLabel', v_unit_label,
          'conversionFactor', v_factor,
          'countsAsXSalada', false
        ))
      ));

    ELSIF v_kind = 'combo' THEN
      v_has_combo := true;
      IF v_qty <> trunc(v_qty) THEN
        RAISE EXCEPTION 'Quantidade de combo deve ser um numero inteiro.';
      END IF;

      SELECT *
      INTO v_combo
      FROM public.combos c
      WHERE c.id = v_ref_id
        AND c.tenant_id = p_tenant_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Combo nao encontrado neste estabelecimento.';
      END IF;
      IF v_combo.active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'O combo "%" esta inativo e nao pode ser vendido.', v_combo.name;
      END IF;

      v_combo_comps := '[]'::jsonb;
      v_line_cost_unit := 0;

      FOR v_comp_rec IN
        SELECT
          cc.product_id,
          p.name AS product_name,
          p.sale_unit,
          p.cost_price,
          ib.average_unit_cost,
          cc.quantity,
          cc.unit_label,
          cc.conversion_factor,
          cc.packaging_conversion_id,
          cc.base_quantity
        FROM public.combo_components cc
        JOIN public.products p
          ON p.id = cc.product_id
         AND p.tenant_id = cc.tenant_id
        LEFT JOIN public.inventory_balances ib
          ON ib.tenant_id = cc.tenant_id
         AND ib.product_id = cc.product_id
        WHERE cc.tenant_id = p_tenant_id
          AND cc.combo_id = v_combo.id
        ORDER BY cc.sort_order ASC, p.name ASC
      LOOP
        v_unit_cost := round(coalesce(
          CASE WHEN coalesce(v_comp_rec.average_unit_cost, 0) > 0 THEN v_comp_rec.average_unit_cost
               ELSE v_comp_rec.cost_price END, 0
        ), 4);
        v_line_cost_unit := round(v_line_cost_unit + (v_comp_rec.base_quantity * v_unit_cost), 4);

        v_combo_comps := v_combo_comps || jsonb_build_array(jsonb_build_object(
          'productId', v_comp_rec.product_id,
          'productName', v_comp_rec.product_name,
          'quantityPerUnit', v_comp_rec.quantity,
          'totalQuantity', round(v_comp_rec.base_quantity * v_qty, 3),
          'baseQuantity', round(v_comp_rec.base_quantity * v_qty, 3),
          'unitLabel', coalesce(nullif(btrim(v_comp_rec.unit_label), ''), v_comp_rec.sale_unit, 'unidade'),
          'conversionFactor', v_comp_rec.conversion_factor,
          'packagingConversionId', v_comp_rec.packaging_conversion_id,
          'countsAsXSalada', false
        ));
      END LOOP;

      IF jsonb_array_length(v_combo_comps) = 0 THEN
        RAISE EXCEPTION 'O combo "%" nao possui componentes configurados para baixa de estoque.', v_combo.name;
      END IF;

      v_unit_price := round(coalesce(v_combo.sale_price, 0), 2);
      v_line_total := round(v_unit_price * v_qty, 2);
      v_subtotal := round(v_subtotal + v_line_total, 2);
      v_total_qty_int := v_total_qty_int + v_qty::integer;
      v_combos_count := v_combos_count + v_qty::integer;

      v_resolved_lines := v_resolved_lines || jsonb_build_array(jsonb_build_object(
        'kind', 'combo',
        'refId', v_combo.id,
        'name', v_combo.name,
        'quantity', v_qty,
        'unitPrice', v_unit_price,
        'lineTotal', v_line_total,
        'estimatedUnitCost', v_line_cost_unit,
        'xSaladasPerUnit', 0,
        'unitLabel', 'combo',
        'conversionFactor', 1,
        'baseQuantity', v_qty,
        'components', v_combo_comps
      ));
    ELSE
      RAISE EXCEPTION 'Tipo de item invalido (%). Utilize product ou combo.', v_kind;
    END IF;
  END LOOP;

  IF v_discount >= v_subtotal THEN
    RAISE EXCEPTION 'O desconto (%) deve ser menor que o subtotal da venda (%).', v_discount, v_subtotal;
  END IF;

  v_net_total := round(v_subtotal - v_discount, 2);
  IF v_net_total <= 0 THEN
    RAISE EXCEPTION 'O valor liquido da venda deve ser maior que zero.';
  END IF;

  v_sale_mode := CASE
    WHEN v_has_combo AND v_has_product THEN 'mixed'
    WHEN v_has_combo THEN 'combo'
    ELSE 'individual'
  END;

  INSERT INTO public.sales (
    id, tenant_id, owner_email, date, quantity, unit_price, total_amount,
    subtotal_amount, discount_amount, payment_method, note,
    sale_mode, x_salada_count, combos_count, items,
    sale_origin, online_order_id, delivery_fee,
    customer_id, customer_name, customer_address, customer_number,
    customer_neighborhood, customer_complement,
    status, idempotency_key, request_fingerprint,
    stock_deducted, stock_returned
  ) VALUES (
    v_sale_id, p_tenant_id, v_actor_email, v_sale_date,
    greatest(1, v_total_qty_int),
    round(v_net_total / greatest(1, v_total_qty_int), 2),
    v_net_total,
    v_subtotal, v_discount, v_payment, v_note,
    v_sale_mode, 0, v_combos_count, v_resolved_lines,
    'manual', NULL, 0,
    v_cust_id, v_cust_name, v_cust_address, v_cust_number,
    v_cust_neighborhood, v_cust_complement,
    'completed', v_idem_key, coalesce(v_fingerprint, ''),
    true, false
  )
  RETURNING * INTO v_inserted;

  PERFORM public._adega_deduct_sale_inventory(
    p_tenant_id,
    v_sale_id,
    v_resolved_lines,
    'sale',
    v_user_id,
    v_actor_email,
    'adega_sale:' || v_sale_id::text
  );

  RETURN jsonb_build_object(
    'duplicate', false,
    'sale', to_jsonb(v_inserted)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adega_create_sale(uuid, date, text, numeric, text, jsonb, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adega_create_sale(uuid, date, text, numeric, text, jsonb, jsonb, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 7) RPC transacional de cancelamento / estorno de venda de Adega
--    Devolve exatamente o que foi baixado, preserva registro historico e impede devolucao dupla
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adega_reverse_sale(
  p_tenant_id uuid,
  p_sale_id uuid,
  p_action text,
  p_reason text DEFAULT '',
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_actor_email text := '';
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  v_sale public.sales%ROWTYPE;
  v_now timestamptz := now();
  v_alloc RECORD;
  v_bal public.inventory_balances%ROWTYPE;
  v_avail numeric(14, 3);
  v_next numeric(14, 3);
  v_mov_id uuid;
  v_ret_key text;
  v_updated public.sales%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Autenticacao obrigatoria.';
  END IF;

  IF NOT public.has_active_tenant_access(p_tenant_id)
     OR NOT public.has_tenant_role(p_tenant_id, ARRAY['owner', 'admin', 'manager'])
  THEN
    RAISE EXCEPTION 'Apenas proprietarios, administradores ou gerentes podem cancelar ou estornar vendas.';
  END IF;

  IF NOT public.is_adega_tenant(p_tenant_id) THEN
    RAISE EXCEPTION 'Operacao disponivel apenas para estabelecimentos do segmento Adega.';
  END IF;

  IF v_action NOT IN ('cancelled', 'refunded') THEN
    RAISE EXCEPTION 'Acao de reversao invalida. Utilize cancelled ou refunded.';
  END IF;

  IF char_length(v_reason) < 3 THEN
    RAISE EXCEPTION 'Informe o motivo do cancelamento/estorno (minimo 3 caracteres).';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_tenant_id::text || ':adega_reverse:' || p_sale_id::text));

  SELECT *
  INTO v_sale
  FROM public.sales s
  WHERE s.id = p_sale_id
    AND s.tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Venda nao encontrada neste estabelecimento.';
  END IF;

  IF v_sale.status <> 'completed' THEN
    IF v_sale.status = v_action AND v_sale.stock_returned = true THEN
      RETURN jsonb_build_object(
        'duplicate', true,
        'sale', to_jsonb(v_sale)
      );
    END IF;
    RAISE EXCEPTION 'Esta venda ja foi encerrada com status "%" e nao pode ter o estoque estornado novamente.', v_sale.status;
  END IF;

  IF v_sale.stock_returned = true THEN
    RAISE EXCEPTION 'O estoque desta venda ja foi devolvido anteriormente.';
  END IF;

  SELECT coalesce(tm.email, '')
  INTO v_actor_email
  FROM public.tenant_members tm
  WHERE tm.tenant_id = p_tenant_id
    AND tm.user_id = v_user_id
    AND tm.active = true
  LIMIT 1;

  -- Devolve exatamente cada alocacao em ordem deterministica por product_id ASC
  IF v_sale.stock_deducted = true THEN
    FOR v_alloc IN
      SELECT a.*
      FROM public.sale_inventory_allocations a
      WHERE a.tenant_id = p_tenant_id
        AND a.sale_id = p_sale_id
        AND a.returned = false
      ORDER BY a.product_id ASC, a.line_index ASC, a.id ASC
    LOOP
      INSERT INTO public.inventory_balances (
        tenant_id, product_id, available_qty, reserved_qty, min_stock_qty,
        average_unit_cost, last_cost_price, allow_negative_stock
      )
      SELECT
        p_tenant_id,
        p.id,
        0,
        0,
        0,
        coalesce(p.cost_price, 0),
        coalesce(p.cost_price, 0),
        false
      FROM public.products p
      WHERE p.id = v_alloc.product_id AND p.tenant_id = p_tenant_id
      ON CONFLICT (tenant_id, product_id) DO NOTHING;

      SELECT *
      INTO v_bal
      FROM public.inventory_balances ib
      WHERE ib.tenant_id = p_tenant_id
        AND ib.product_id = v_alloc.product_id
      FOR UPDATE;

      v_avail := round(coalesce(v_bal.available_qty, 0), 3);
      v_next := round(v_avail + v_alloc.base_quantity, 3);

      UPDATE public.inventory_balances
      SET available_qty = v_next,
          updated_at = v_now
      WHERE id = v_bal.id;

      v_ret_key := left('sale_ret:' || p_sale_id::text || ':' || v_alloc.id::text, 160);

      INSERT INTO public.inventory_movements (
        tenant_id, product_id, movement_type, direction,
        input_quantity, input_unit, conversion_factor_used, base_quantity,
        previous_balance, new_balance, unit_cost, total_cost,
        previous_avg_cost, new_avg_cost, reason, notes,
        origin_type, origin_id, supplier_id, packaging_conversion_id,
        idempotency_key, actor_user_id, actor_email
      ) VALUES (
        p_tenant_id,
        v_alloc.product_id,
        'sale_return',
        'in',
        v_alloc.input_quantity,
        v_alloc.unit_label_snapshot,
        v_alloc.conversion_factor_snapshot,
        v_alloc.base_quantity,
        v_avail,
        v_next,
        v_alloc.unit_cost_snapshot,
        v_alloc.total_cost_snapshot,
        coalesce(v_bal.average_unit_cost, v_alloc.unit_cost_snapshot),
        coalesce(v_bal.average_unit_cost, v_alloc.unit_cost_snapshot),
        left(
          CASE WHEN v_action = 'refunded' THEN 'Estorno de venda: ' ELSE 'Cancelamento de venda: ' END
          || v_alloc.product_name_snapshot || ' · ' || v_reason,
          300
        ),
        left(v_reason, 600),
        'return',
        p_sale_id,
        NULL,
        v_alloc.packaging_conversion_id,
        v_ret_key,
        v_user_id,
        left(coalesce(v_actor_email, ''), 160)
      )
      RETURNING id INTO v_mov_id;

      UPDATE public.sale_inventory_allocations
      SET returned = true,
          return_movement_id = v_mov_id,
          returned_at = v_now
      WHERE id = v_alloc.id;
    END LOOP;
  END IF;

  UPDATE public.sales
  SET status = v_action,
      stock_returned = CASE WHEN stock_deducted THEN true ELSE false END,
      cancelled_at = CASE WHEN v_action = 'cancelled' THEN coalesce(cancelled_at, v_now) ELSE cancelled_at END,
      cancelled_reason = CASE WHEN v_action = 'cancelled' THEN v_reason ELSE cancelled_reason END,
      cancelled_by_email = CASE WHEN v_action = 'cancelled' THEN left(coalesce(v_actor_email, ''), 160) ELSE cancelled_by_email END,
      refunded_at = CASE WHEN v_action = 'refunded' THEN coalesce(refunded_at, v_now) ELSE refunded_at END,
      refund_reason = CASE WHEN v_action = 'refunded' THEN v_reason ELSE refund_reason END,
      refunded_by_email = CASE WHEN v_action = 'refunded' THEN left(coalesce(v_actor_email, ''), 160) ELSE refunded_by_email END,
      updated_at = v_now
  WHERE id = p_sale_id
  RETURNING * INTO v_updated;

  RETURN jsonb_build_object(
    'duplicate', false,
    'sale', to_jsonb(v_updated)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adega_reverse_sale(uuid, uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adega_reverse_sale(uuid, uuid, text, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 8) Integracao de pedidos online (transition_online_order_status)
--    - Para Lanchonete: mantem 100% do comportamento atual intacto.
--    - Para Adega ao concluir: valida estoque atomico, gera venda + baixa estoque sem duplicar.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transition_online_order_status(
  p_order_id uuid,
  p_next_status text,
  p_reason text DEFAULT ''
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order public.online_orders%ROWTYPE;
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  v_now timestamptz := now();
  v_sale_id uuid;
  v_xsalada_count integer;
  v_total_units integer;
  v_quantity integer;
  v_has_combo boolean;
  v_has_product boolean;
  v_sale_items jsonb;
  v_sale_mode text;
  v_payment text;
  v_note text;
  v_configured_tz text;
  v_tz text := 'America/Manaus';
  v_sale_date date;
  v_delivery_fee numeric(12,2);
  v_sale_total numeric(12,2);
  v_actor_email text;
  v_user_id uuid := auth.uid();
  v_is_adega boolean := false;
  v_adega_lines jsonb := '[]'::jsonb;
  v_oi RECORD;
  v_prod public.products%ROWTYPE;
  v_combo public.combos%ROWTYPE;
  v_combo_comps jsonb;
  v_comp_rec RECORD;
  v_unit_label text;
BEGIN
  SELECT * INTO v_order FROM public.online_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT public.has_tenant_role(v_order.tenant_id, ARRAY['owner', 'admin', 'manager']) THEN
    RAISE EXCEPTION 'Pedido nao encontrado ou acesso negado.';
  END IF;
  IF v_order.status IN ('completed', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'Pedido ja finalizado nao permite alteracao.';
  END IF;
  IF p_next_status IN ('rejected', 'cancelled') AND length(v_reason) < 3 THEN
    RAISE EXCEPTION 'Informe o motivo (minimo 3 caracteres).';
  END IF;
  IF NOT (
    (v_order.status = 'received' AND p_next_status IN ('accepted', 'rejected', 'cancelled')) OR
    (v_order.status = 'accepted' AND p_next_status IN ('preparing', 'cancelled')) OR
    (v_order.status = 'preparing' AND p_next_status IN ('ready', 'cancelled')) OR
    (v_order.status = 'ready' AND p_next_status IN (CASE WHEN v_order.fulfillment_type = 'delivery' THEN 'out_for_delivery' ELSE 'ready_for_pickup' END, 'cancelled')) OR
    (v_order.status IN ('out_for_delivery', 'ready_for_pickup') AND p_next_status IN ('completed', 'cancelled'))
  ) THEN
    RAISE EXCEPTION 'Transicao de status invalida.';
  END IF;

  v_is_adega := public.is_adega_tenant(v_order.tenant_id);

  UPDATE public.online_orders SET
    status = p_next_status,
    viewed_at = coalesce(viewed_at, v_now),
    accepted_at = CASE WHEN p_next_status = 'accepted' THEN coalesce(accepted_at, v_now) ELSE accepted_at END,
    preparing_at = CASE WHEN p_next_status = 'preparing' THEN coalesce(preparing_at, v_now) ELSE preparing_at END,
    ready_at = CASE WHEN p_next_status = 'ready' THEN coalesce(ready_at, v_now) ELSE ready_at END,
    dispatched_at = CASE WHEN p_next_status IN ('out_for_delivery', 'ready_for_pickup') THEN coalesce(dispatched_at, v_now) ELSE dispatched_at END,
    completed_at = CASE WHEN p_next_status = 'completed' THEN coalesce(completed_at, v_now) ELSE completed_at END,
    cancelled_at = CASE WHEN p_next_status IN ('rejected', 'cancelled') THEN coalesce(cancelled_at, v_now) ELSE cancelled_at END,
    rejection_reason = CASE WHEN p_next_status IN ('rejected', 'cancelled') THEN v_reason ELSE rejection_reason END,
    updated_at = v_now
  WHERE id = p_order_id;

  INSERT INTO public.online_order_status_history(order_id, tenant_id, from_status, to_status, reason, actor_type)
  VALUES (
    p_order_id,
    v_order.tenant_id,
    v_order.status,
    p_next_status,
    CASE WHEN p_next_status IN ('rejected', 'cancelled') THEN v_reason ELSE p_next_status END,
    'admin'
  );

  IF p_next_status = 'completed' AND v_order.sale_id IS NULL THEN
    SELECT ss.timezone INTO v_configured_tz
    FROM public.shop_settings ss
    WHERE ss.tenant_id = v_order.tenant_id;

    IF v_configured_tz IS NOT NULL AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = btrim(v_configured_tz)
    ) THEN
      v_tz := btrim(v_configured_tz);
    END IF;
    v_sale_date := (v_now AT TIME ZONE v_tz)::date;

    SELECT
      coalesce(sum(i.x_saladas_per_unit * i.quantity), 0)::integer,
      coalesce(sum(i.quantity), 0)::integer,
      bool_or(i.item_kind = 'combo'),
      bool_or(i.item_kind = 'product'),
      coalesce(jsonb_agg(jsonb_build_object(
        'kind', i.item_kind,
        'refId', i.ref_id,
        'name', i.item_name,
        'quantity', i.quantity,
        'unitPrice', i.unit_price,
        'lineTotal', i.line_total,
        'selectedAddons', coalesce(i.selected_addons, '[]'::jsonb),
        'estimatedUnitCost', i.estimated_unit_cost,
        'xSaladasPerUnit', i.x_saladas_per_unit,
        'components', i.components
      ) ORDER BY i.created_at), '[]'::jsonb)
    INTO v_xsalada_count, v_total_units, v_has_combo, v_has_product, v_sale_items
    FROM public.online_order_items i
    WHERE i.order_id = p_order_id;

    v_quantity := greatest(1, CASE WHEN v_xsalada_count > 0 THEN v_xsalada_count ELSE v_total_units END);
    v_sale_mode := CASE
      WHEN coalesce(v_has_combo, false) AND coalesce(v_has_product, false) THEN 'mixed'
      WHEN coalesce(v_has_combo, false) THEN 'combo'
      ELSE 'individual'
    END;
    v_payment := CASE WHEN v_order.payment_method = 'Cartão' THEN 'Cartão de crédito' ELSE v_order.payment_method END;
    v_note := left(
      v_order.order_code || ' · ' || v_order.customer_name ||
      CASE WHEN v_order.customer_note <> '' THEN ' · ' || v_order.customer_note ELSE '' END,
      240
    );
    v_delivery_fee := greatest(0, coalesce(v_order.delivery_fee, 0));
    v_sale_total := greatest(
      0,
      round(
        greatest(
          coalesce(v_order.total_amount, 0),
          coalesce(v_order.subtotal_amount, 0) + v_delivery_fee
        ),
        2
      )
    );

    SELECT tm.email INTO v_actor_email
    FROM public.tenant_members tm
    WHERE tm.tenant_id = v_order.tenant_id
      AND tm.user_id = v_user_id
      AND tm.active = true
    LIMIT 1;

    IF NOT v_is_adega THEN
      -- Fluxo 100% preservado para Lanchonetes
      INSERT INTO public.sales (
        tenant_id, owner_email, date, quantity, unit_price, total_amount, payment_method, note,
        sale_mode, x_salada_count, combos_count, items, sale_origin, online_order_id, delivery_fee
      ) VALUES (
        v_order.tenant_id,
        coalesce(v_actor_email, ''),
        v_sale_date,
        v_quantity,
        round(v_sale_total / nullif(v_quantity, 0), 2),
        v_sale_total,
        v_payment,
        v_note,
        v_sale_mode,
        v_xsalada_count,
        (SELECT coalesce(sum(quantity), 0)::integer FROM public.online_order_items WHERE order_id = p_order_id AND item_kind = 'combo'),
        v_sale_items,
        'online',
        p_order_id,
        v_delivery_fee
      )
      RETURNING id INTO v_sale_id;
    ELSE
      -- Fluxo Adega: resolve componentes/unidades, valida e deduz estoque atomicamente
      FOR v_oi IN
        SELECT *
        FROM public.online_order_items i
        WHERE i.order_id = p_order_id
        ORDER BY i.created_at ASC
      LOOP
        IF v_oi.item_kind = 'product' THEN
          SELECT * INTO v_prod
          FROM public.products p
          WHERE p.id = v_oi.ref_id AND p.tenant_id = v_order.tenant_id;

          IF NOT FOUND THEN
            RAISE EXCEPTION 'Produto "%" do pedido nao foi encontrado no catalogo.', v_oi.item_name;
          END IF;

          v_unit_label := coalesce(nullif(btrim(v_prod.sale_unit), ''), 'unidade');
          v_adega_lines := v_adega_lines || jsonb_build_array(jsonb_build_object(
            'kind', 'product',
            'refId', v_prod.id,
            'name', v_oi.item_name,
            'quantity', greatest(1, v_oi.quantity),
            'unitPrice', v_oi.unit_price,
            'lineTotal', v_oi.line_total,
            'selectedAddons', coalesce(v_oi.selected_addons, '[]'::jsonb),
            'estimatedUnitCost', v_oi.estimated_unit_cost,
            'xSaladasPerUnit', 0,
            'unitLabel', v_unit_label,
            'conversionFactor', 1,
            'conversionSource', 'base',
            'packagingConversionId', NULL,
            'baseQuantity', greatest(1, v_oi.quantity)::numeric(14, 3),
            'components', jsonb_build_array(jsonb_build_object(
              'productId', v_prod.id,
              'productName', v_prod.name,
              'quantityPerUnit', 1,
              'totalQuantity', greatest(1, v_oi.quantity),
              'baseQuantity', greatest(1, v_oi.quantity),
              'unitLabel', v_unit_label,
              'conversionFactor', 1,
              'countsAsXSalada', false
            ))
          ));
        ELSE
          v_combo_comps := '[]'::jsonb;
          FOR v_comp_rec IN
            SELECT
              cc.product_id,
              p.name AS product_name,
              p.sale_unit,
              cc.quantity,
              cc.unit_label,
              cc.conversion_factor,
              cc.packaging_conversion_id,
              cc.base_quantity
            FROM public.combo_components cc
            JOIN public.products p
              ON p.id = cc.product_id AND p.tenant_id = cc.tenant_id
            WHERE cc.tenant_id = v_order.tenant_id
              AND cc.combo_id = v_oi.ref_id
            ORDER BY cc.sort_order ASC, p.name ASC
          LOOP
            v_combo_comps := v_combo_comps || jsonb_build_array(jsonb_build_object(
              'productId', v_comp_rec.product_id,
              'productName', v_comp_rec.product_name,
              'quantityPerUnit', v_comp_rec.quantity,
              'totalQuantity', round(v_comp_rec.base_quantity * greatest(1, v_oi.quantity), 3),
              'baseQuantity', round(v_comp_rec.base_quantity * greatest(1, v_oi.quantity), 3),
              'unitLabel', coalesce(nullif(btrim(v_comp_rec.unit_label), ''), v_comp_rec.sale_unit, 'unidade'),
              'conversionFactor', v_comp_rec.conversion_factor,
              'packagingConversionId', v_comp_rec.packaging_conversion_id,
              'countsAsXSalada', false
            ));
          END LOOP;

          IF jsonb_array_length(v_combo_comps) = 0 THEN
            RAISE EXCEPTION 'O combo "%" do pedido nao possui componentes configurados para baixa de estoque.', v_oi.item_name;
          END IF;

          v_adega_lines := v_adega_lines || jsonb_build_array(jsonb_build_object(
            'kind', 'combo',
            'refId', v_oi.ref_id,
            'name', v_oi.item_name,
            'quantity', greatest(1, v_oi.quantity),
            'unitPrice', v_oi.unit_price,
            'lineTotal', v_oi.line_total,
            'selectedAddons', coalesce(v_oi.selected_addons, '[]'::jsonb),
            'estimatedUnitCost', v_oi.estimated_unit_cost,
            'xSaladasPerUnit', 0,
            'unitLabel', 'combo',
            'conversionFactor', 1,
            'baseQuantity', greatest(1, v_oi.quantity),
            'components', v_combo_comps
          ));
        END IF;
      END LOOP;

      INSERT INTO public.sales (
        tenant_id, owner_email, date, quantity, unit_price, total_amount,
        subtotal_amount, discount_amount, payment_method, note,
        sale_mode, x_salada_count, combos_count, items,
        sale_origin, online_order_id, delivery_fee,
        status, idempotency_key, stock_deducted, stock_returned
      ) VALUES (
        v_order.tenant_id,
        coalesce(v_actor_email, ''),
        v_sale_date,
        v_quantity,
        round(v_sale_total / nullif(v_quantity, 0), 2),
        v_sale_total,
        coalesce(v_order.subtotal_amount, v_sale_total),
        0,
        v_payment,
        v_note,
        v_sale_mode,
        0,
        (SELECT coalesce(sum(quantity), 0)::integer FROM public.online_order_items WHERE order_id = p_order_id AND item_kind = 'combo'),
        v_adega_lines,
        'online',
        p_order_id,
        v_delivery_fee,
        'completed',
        'online_order:' || p_order_id::text,
        true,
        false
      )
      RETURNING id INTO v_sale_id;

      PERFORM public._adega_deduct_sale_inventory(
        v_order.tenant_id,
        v_sale_id,
        v_adega_lines,
        'online_order',
        v_user_id,
        coalesce(v_actor_email, ''),
        'adega_online:' || p_order_id::text
      );
    END IF;

    UPDATE public.online_orders SET sale_id = v_sale_id WHERE id = p_order_id;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.transition_online_order_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_online_order_status(uuid, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 9) Publicacao Realtime para sale_inventory_allocations (se supabase_realtime existir)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'sale_inventory_allocations'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.sale_inventory_allocations;
    END IF;
  END IF;
END
$$;

COMMIT;
