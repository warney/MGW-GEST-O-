-- ============================================================================
-- MGW ADMIN — ETAPA 05: CONFIGURACAO DO ESTOQUE INICIAL PELO MGW ADMIN
-- Migration: 20261203120000_mgw_admin_store_implementations_stage5_initial_stock.sql
--
-- Regras obrigatorias:
--   * 100% ADITIVA e idempotente sobre o schema existente do MGW Gestao SaaS.
--   * Reutiliza exclusivamente as estruturas originais do MGW Gestao:
--     products (track_stock, cost_price, sale_unit, package_type, units_per_package),
--     inventory_balances, inventory_movements e inventory_packaging_conversions.
--   * NUNCA cria segundo sistema de estoque ou tabelas paralelas de saldo.
--   * Respeita integralmente o isolamento de segmento:
--       - Adega: utiliza inventory_balances, inventory_movements e
--         inventory_packaging_conversions (guard_adega_inventory_segment).
--       - Lanchonete: nunca grava em tabelas exclusivas de estoque da Adega;
--         opera apenas disponibilidade de produto (products.active).
--   * Toda escrita exige assert_platform_admin ativo e grava trilha imutavel em
--     store_implementation_history e platform_audit_logs.
--   * NAO executar automaticamente em producao sem revisao previa.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. METADADOS DE PROGRESSO DO ESTOQUE INICIAL EM store_implementations
-- ----------------------------------------------------------------------------

ALTER TABLE public.store_implementations
  ADD COLUMN IF NOT EXISTS stock_status text NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS stock_review_note text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS stock_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS stock_updated_by uuid REFERENCES public.platform_admins(id) ON DELETE SET NULL;

ALTER TABLE public.store_implementations
  DROP CONSTRAINT IF EXISTS chk_store_impl_stock_status;

ALTER TABLE public.store_implementations
  ADD CONSTRAINT chk_store_impl_stock_status CHECK (
    stock_status IN ('not_started', 'in_progress', 'configured', 'pending_review')
  );

ALTER TABLE public.store_implementations
  DROP CONSTRAINT IF EXISTS chk_store_impl_stock_review_note_len;

ALTER TABLE public.store_implementations
  ADD CONSTRAINT chk_store_impl_stock_review_note_len CHECK (
    char_length(stock_review_note) <= 1000
  );

COMMENT ON COLUMN public.store_implementations.stock_status IS
  'Progresso da configuracao de estoque inicial da loja: not_started, in_progress, configured ou pending_review.';

-- Expande eventos imutaveis permitidos no historico da implantacao preservando Etapas 02-04
ALTER TABLE public.store_implementation_history
  DROP CONSTRAINT IF EXISTS chk_store_impl_history_event_type;

ALTER TABLE public.store_implementation_history
  ADD CONSTRAINT chk_store_impl_history_event_type CHECK (
    event_type IN (
      'created',
      'status_changed',
      'assigned_admin',
      'deadline_updated',
      'notes_updated',
      'store_data_updated',
      'store_data_review_requested',
      'catalog_updated',
      'initial_stock_configured',
      'initial_stock_adjusted',
      'stock_product_config_updated',
      'stock_packaging_updated',
      'stock_status_updated'
    )
  );

-- ----------------------------------------------------------------------------
-- 2. HELPER INTERNO PARA RECALCULAR PROGRESSO DO ESTOQUE DO ESTABELECIMENTO
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._compute_store_implementation_stock_status(
  p_tenant_id uuid,
  p_current_stock_status text DEFAULT 'not_started'
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_segment text := 'lanchonete';
  v_total_products integer := 0;
  v_tracked_products integer := 0;
  v_configured_tracked integer := 0;
BEGIN
  SELECT public.normalize_tenant_segment(t.business_segment)
  INTO v_segment
  FROM public.tenants t
  WHERE t.id = p_tenant_id;

  SELECT
    count(*)::int,
    count(*) FILTER (WHERE coalesce(p.track_stock, true) = true)::int
  INTO v_total_products, v_tracked_products
  FROM public.products p
  WHERE p.tenant_id = p_tenant_id;

  IF v_total_products = 0 THEN
    RETURN 'not_started';
  END IF;

  -- Lanchonetes nao possuem saldo quantitativo de estoque; preservam pending_review ou configured quando validado
  IF v_segment <> 'adega' THEN
    IF p_current_stock_status IN ('configured', 'pending_review') THEN
      RETURN p_current_stock_status;
    END IF;
    RETURN 'in_progress';
  END IF;

  -- Adega: se todos os produtos foram explicitamente marcados para nao controlar estoque
  IF v_tracked_products = 0 THEN
    RETURN 'configured';
  END IF;

  SELECT count(*)::int
  INTO v_configured_tracked
  FROM public.products p
  WHERE p.tenant_id = p_tenant_id
    AND coalesce(p.track_stock, true) = true
    AND (
      EXISTS (
        SELECT 1 FROM public.inventory_balances ib
        WHERE ib.tenant_id = p_tenant_id AND ib.product_id = p.id
      )
      OR EXISTS (
        SELECT 1 FROM public.inventory_movements im
        WHERE im.tenant_id = p_tenant_id AND im.product_id = p.id
      )
    );

  IF v_configured_tracked = 0 THEN
    RETURN CASE
      WHEN p_current_stock_status = 'pending_review' THEN 'pending_review'
      ELSE 'not_started'
    END;
  END IF;

  IF v_configured_tracked >= v_tracked_products THEN
    RETURN 'configured';
  END IF;

  RETURN 'in_progress';
END;
$$;

REVOKE ALL ON FUNCTION public._compute_store_implementation_stock_status(uuid, text) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. ATUALIZACAO DAS CONSULTAS DE FILA E DETALHES (METADADOS DE ESTOQUE)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_list_store_implementations(
  p_status text DEFAULT 'all',
  p_search text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_status text := coalesce(nullif(lower(btrim(p_status)), ''), 'all');
  v_search text := '%' || lower(btrim(coalesce(p_search, ''))) || '%';
  v_items jsonb;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  SELECT coalesce(jsonb_agg(row_to_json(row_item)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      si.id,
      si.tenant_id,
      si.owner_user_id,
      t.name AS establishment_name,
      t.slug AS tenant_slug,
      public.normalize_tenant_segment(t.business_segment) AS business_segment,
      t.status AS tenant_status,
      t.created_at AS tenant_created_at,
      si.responsible_name,
      si.registered_email,
      si.requested_at,
      si.started_at,
      si.delivery_deadline_at,
      si.completed_at,
      si.cancelled_at,
      si.status,
      si.store_data_status,
      si.store_data_review_note,
      si.store_data_updated_at,
      si.catalog_status,
      si.catalog_updated_at,
      (SELECT count(*)::int FROM public.product_categories pc WHERE pc.tenant_id = si.tenant_id) AS catalog_categories_count,
      (SELECT count(*)::int FROM public.products pr WHERE pr.tenant_id = si.tenant_id) AS catalog_products_count,
      (SELECT count(*)::int FROM public.products pr WHERE pr.tenant_id = si.tenant_id AND pr.active = true) AS catalog_active_products_count,
      (SELECT count(*)::int FROM public.addon_groups ag WHERE ag.tenant_id = si.tenant_id) AS catalog_addon_groups_count,
      (SELECT count(*)::int FROM public.combos cb WHERE cb.tenant_id = si.tenant_id) AS catalog_combos_count,
      si.stock_status,
      si.stock_review_note,
      si.stock_updated_at,
      CASE
        WHEN public.normalize_tenant_segment(t.business_segment) = 'adega' THEN
          (SELECT count(*)::int FROM public.products pr WHERE pr.tenant_id = si.tenant_id AND coalesce(pr.track_stock, true) = true)
        ELSE 0
      END AS stock_tracked_products_count,
      CASE
        WHEN public.normalize_tenant_segment(t.business_segment) = 'adega' THEN
          (
            SELECT count(*)::int
            FROM public.products pr
            WHERE pr.tenant_id = si.tenant_id
              AND coalesce(pr.track_stock, true) = true
              AND (
                EXISTS (SELECT 1 FROM public.inventory_balances ib WHERE ib.tenant_id = si.tenant_id AND ib.product_id = pr.id)
                OR EXISTS (SELECT 1 FROM public.inventory_movements im WHERE im.tenant_id = si.tenant_id AND im.product_id = pr.id)
              )
          )
        ELSE 0
      END AS stock_configured_products_count,
      si.assigned_admin_id,
      coalesce(nullif(btrim(pa.email), ''), si.assigned_admin_email) AS assigned_admin_email,
      coalesce(nullif(btrim(pa.full_name), ''), nullif(btrim(si.assigned_admin_name), ''), pa.email, '') AS assigned_admin_name,
      si.admin_notes,
      si.last_status_reason,
      s.status AS subscription_status,
      s.plan_code,
      t.is_founder_account,
      t.billing_exempt,
      (
        si.delivery_deadline_at IS NOT NULL
        AND si.status NOT IN ('completed', 'cancelled')
        AND now() > si.delivery_deadline_at
      ) AS is_overdue,
      si.updated_at
    FROM public.store_implementations si
    JOIN public.tenants t ON t.id = si.tenant_id
    LEFT JOIN public.subscriptions s ON s.tenant_id = si.tenant_id
    LEFT JOIN public.platform_admins pa ON pa.id = si.assigned_admin_id
    WHERE (v_status = 'all' OR si.status = v_status)
      AND (
        v_search = '%%'
        OR lower(t.name) LIKE v_search
        OR lower(t.slug) LIKE v_search
        OR lower(si.registered_email) LIKE v_search
        OR lower(si.responsible_name) LIKE v_search
      )
    ORDER BY
      CASE WHEN si.status = 'awaiting_setup' THEN 0 ELSE 1 END ASC,
      si.requested_at ASC,
      si.created_at ASC
    LIMIT 300
  ) row_item;

  RETURN v_items;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_store_implementation_detail(
  p_implementation_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_item jsonb;
  v_history jsonb;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador da solicitacao de implantacao.';
  END IF;

  SELECT row_to_json(d)::jsonb
  INTO v_item
  FROM (
    SELECT
      si.id,
      si.tenant_id,
      si.owner_user_id,
      t.name AS establishment_name,
      t.slug AS tenant_slug,
      public.normalize_tenant_segment(t.business_segment) AS business_segment,
      t.status AS tenant_status,
      t.is_founder_account,
      t.billing_exempt,
      t.onboarding_completed,
      t.created_at AS tenant_created_at,
      ss.timezone AS shop_timezone,
      dm.phone_whatsapp AS shop_whatsapp,
      dm.address AS shop_address,
      dm.opening_hours AS shop_opening_hours,
      dm.slug AS digital_menu_slug,
      coalesce(dm.is_active, false) AS digital_menu_active,
      coalesce(dm.is_open, true) AS digital_menu_open,
      coalesce(dm.accepts_delivery, true) AS accepts_delivery,
      coalesce(dm.accepts_pickup, true) AS accepts_pickup,
      si.responsible_name,
      si.registered_email,
      si.requested_at,
      si.started_at,
      si.delivery_deadline_at,
      si.completed_at,
      si.cancelled_at,
      si.status,
      si.store_data_status,
      si.store_data_review_note,
      si.store_data_updated_at,
      si.catalog_status,
      si.catalog_updated_at,
      (SELECT count(*)::int FROM public.product_categories pc WHERE pc.tenant_id = si.tenant_id) AS catalog_categories_count,
      (SELECT count(*)::int FROM public.products pr WHERE pr.tenant_id = si.tenant_id) AS catalog_products_count,
      (SELECT count(*)::int FROM public.products pr WHERE pr.tenant_id = si.tenant_id AND pr.active = true) AS catalog_active_products_count,
      (SELECT count(*)::int FROM public.addon_groups ag WHERE ag.tenant_id = si.tenant_id) AS catalog_addon_groups_count,
      (SELECT count(*)::int FROM public.combos cb WHERE cb.tenant_id = si.tenant_id) AS catalog_combos_count,
      si.stock_status,
      si.stock_review_note,
      si.stock_updated_at,
      CASE
        WHEN public.normalize_tenant_segment(t.business_segment) = 'adega' THEN
          (SELECT count(*)::int FROM public.products pr WHERE pr.tenant_id = si.tenant_id AND coalesce(pr.track_stock, true) = true)
        ELSE 0
      END AS stock_tracked_products_count,
      CASE
        WHEN public.normalize_tenant_segment(t.business_segment) = 'adega' THEN
          (
            SELECT count(*)::int
            FROM public.products pr
            WHERE pr.tenant_id = si.tenant_id
              AND coalesce(pr.track_stock, true) = true
              AND (
                EXISTS (SELECT 1 FROM public.inventory_balances ib WHERE ib.tenant_id = si.tenant_id AND ib.product_id = pr.id)
                OR EXISTS (SELECT 1 FROM public.inventory_movements im WHERE im.tenant_id = si.tenant_id AND im.product_id = pr.id)
              )
          )
        ELSE 0
      END AS stock_configured_products_count,
      si.assigned_admin_id,
      coalesce(nullif(btrim(pa.email), ''), si.assigned_admin_email) AS assigned_admin_email,
      coalesce(nullif(btrim(pa.full_name), ''), nullif(btrim(si.assigned_admin_name), ''), pa.email, '') AS assigned_admin_name,
      si.admin_notes,
      si.last_status_reason,
      s.status AS subscription_status,
      s.plan_code,
      s.plan_amount_cents,
      s.trial_ends_at,
      s.current_period_end,
      (
        si.delivery_deadline_at IS NOT NULL
        AND si.status NOT IN ('completed', 'cancelled')
        AND now() > si.delivery_deadline_at
      ) AS is_overdue,
      si.created_at,
      si.updated_at
    FROM public.store_implementations si
    JOIN public.tenants t ON t.id = si.tenant_id
    LEFT JOIN public.shop_settings ss ON ss.tenant_id = t.id
    LEFT JOIN public.digital_menu_settings dm ON dm.tenant_id = t.id
    LEFT JOIN public.subscriptions s ON s.tenant_id = t.id
    LEFT JOIN public.platform_admins pa ON pa.id = si.assigned_admin_id
    WHERE si.id = p_implementation_id
  ) d;

  IF v_item IS NULL THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(h) ORDER BY h.created_at ASC), '[]'::jsonb)
  INTO v_history
  FROM (
    SELECT
      ih.id,
      ih.implementation_id,
      ih.tenant_id,
      ih.event_type,
      ih.from_status,
      ih.to_status,
      ih.actor_admin_id,
      ih.actor_admin_email,
      ih.actor_admin_name,
      ih.reason,
      ih.notes_snapshot,
      ih.previous_deadline_at,
      ih.new_deadline_at,
      ih.metadata,
      ih.created_at
    FROM public.store_implementation_history ih
    WHERE ih.implementation_id = p_implementation_id
  ) h;

  RETURN jsonb_build_object(
    'request', v_item,
    'history', v_history
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. LEITURA DO ESTOQUE INICIAL REAL DO ESTABELECIMENTO VINCULADO
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_get_store_implementation_initial_stock(
  p_implementation_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_impl public.store_implementations%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_segment text;
  v_owner_email text;
  v_categories jsonb;
  v_products jsonb;
  v_movements jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL THEN
    RAISE EXCEPTION 'Informe a solicitacao de implantacao.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_impl.tenant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Estabelecimento original vinculado a implantacao nao foi encontrado.';
  END IF;

  v_segment := public.normalize_tenant_segment(v_tenant.business_segment);

  SELECT coalesce(nullif(btrim(ss.owner_email), ''), v_impl.registered_email, '')
  INTO v_owner_email
  FROM public.shop_settings ss
  WHERE ss.tenant_id = v_tenant.id;
  v_owner_email := coalesce(v_owner_email, v_impl.registered_email, '');

  SELECT coalesce(jsonb_agg(pc.name ORDER BY pc.sort_order ASC, pc.name ASC), '[]'::jsonb)
  INTO v_categories
  FROM public.product_categories pc
  WHERE pc.tenant_id = v_tenant.id;

  IF v_segment = 'adega' THEN
    SELECT coalesce(jsonb_agg(row_to_json(p_row)), '[]'::jsonb)
    INTO v_products
    FROM (
      SELECT
        p.id,
        p.tenant_id,
        p.name,
        p.category,
        p.unit_price,
        p.cost_price,
        p.active,
        coalesce(p.track_stock, true) AS track_stock,
        p.expiry_date::text AS expiry_date,
        coalesce(p.brand, '') AS brand,
        p.barcode,
        p.internal_code,
        coalesce(p.sale_unit, 'unidade') AS sale_unit,
        coalesce(p.package_type, 'individual') AS package_type,
        greatest(1, coalesce(p.units_per_package, 1)) AS units_per_package,
        CASE
          WHEN ib.id IS NOT NULL THEN jsonb_build_object(
            'id', ib.id,
            'available_qty', ib.available_qty,
            'reserved_qty', ib.reserved_qty,
            'min_stock_qty', ib.min_stock_qty,
            'average_unit_cost', ib.average_unit_cost,
            'last_cost_price', ib.last_cost_price,
            'allow_negative_stock', ib.allow_negative_stock,
            'updated_at', ib.updated_at
          )
          ELSE NULL
        END AS balance,
        coalesce(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', ipc.id,
                'product_id', ipc.product_id,
                'package_label', ipc.package_label,
                'package_type', ipc.package_type,
                'factor_to_base', ipc.factor_to_base,
                'sale_price', ipc.sale_price,
                'is_default_purchase', ipc.is_default_purchase,
                'active', ipc.active
              )
              ORDER BY ipc.is_default_purchase DESC, ipc.factor_to_base ASC, ipc.package_label ASC
            )
            FROM public.inventory_packaging_conversions ipc
            WHERE ipc.tenant_id = v_tenant.id
              AND ipc.product_id = p.id
              AND ipc.active = true
          ),
          '[]'::jsonb
        ) AS conversions,
        EXISTS (
          SELECT 1
          FROM public.inventory_movements im
          WHERE im.tenant_id = v_tenant.id
            AND im.product_id = p.id
            AND im.movement_type = 'initial_stock'
        ) AS has_initial_stock_movement,
        (
          SELECT count(*)::int
          FROM public.inventory_movements im
          WHERE im.tenant_id = v_tenant.id
            AND im.product_id = p.id
        ) AS movements_count,
        (
          SELECT jsonb_build_object(
            'id', lm.id,
            'movement_type', lm.movement_type,
            'direction', lm.direction,
            'input_quantity', lm.input_quantity,
            'input_unit', lm.input_unit,
            'conversion_factor_used', lm.conversion_factor_used,
            'base_quantity', lm.base_quantity,
            'previous_balance', lm.previous_balance,
            'new_balance', lm.new_balance,
            'reason', lm.reason,
            'actor_email', lm.actor_email,
            'created_at', lm.created_at
          )
          FROM public.inventory_movements lm
          WHERE lm.tenant_id = v_tenant.id
            AND lm.product_id = p.id
          ORDER BY lm.created_at DESC
          LIMIT 1
        ) AS last_movement
      FROM public.products p
      LEFT JOIN public.inventory_balances ib
        ON ib.tenant_id = p.tenant_id
        AND ib.product_id = p.id
      WHERE p.tenant_id = v_tenant.id
      ORDER BY p.active DESC, p.category ASC, p.name ASC
    ) p_row;

    SELECT coalesce(jsonb_agg(row_to_json(m_row)), '[]'::jsonb)
    INTO v_movements
    FROM (
      SELECT
        im.id,
        im.product_id,
        coalesce(p.name, '') AS product_name,
        coalesce(p.sale_unit, 'unidade') AS sale_unit,
        im.movement_type,
        im.direction,
        im.input_quantity,
        im.input_unit,
        im.conversion_factor_used,
        im.base_quantity,
        im.previous_balance,
        im.new_balance,
        im.unit_cost,
        im.total_cost,
        im.reason,
        im.notes,
        im.origin_type,
        im.actor_email,
        im.created_at
      FROM public.inventory_movements im
      LEFT JOIN public.products p
        ON p.id = im.product_id
        AND p.tenant_id = im.tenant_id
      WHERE im.tenant_id = v_tenant.id
      ORDER BY im.created_at DESC
      LIMIT 60
    ) m_row;
  ELSE
    -- Lanchonete: nao possui modulo nem tabelas de saldo de estoque; retorna apenas disponibilidade do catalogo
    SELECT coalesce(jsonb_agg(row_to_json(p_row)), '[]'::jsonb)
    INTO v_products
    FROM (
      SELECT
        p.id,
        p.tenant_id,
        p.name,
        p.category,
        p.unit_price,
        p.cost_price,
        p.active,
        coalesce(p.track_stock, false) AS track_stock,
        p.expiry_date::text AS expiry_date,
        coalesce(p.brand, '') AS brand,
        p.barcode,
        p.internal_code,
        coalesce(p.sale_unit, 'unidade') AS sale_unit,
        coalesce(p.package_type, 'individual') AS package_type,
        greatest(1, coalesce(p.units_per_package, 1)) AS units_per_package,
        NULL::jsonb AS balance,
        '[]'::jsonb AS conversions,
        false AS has_initial_stock_movement,
        0 AS movements_count,
        NULL::jsonb AS last_movement
      FROM public.products p
      WHERE p.tenant_id = v_tenant.id
      ORDER BY p.active DESC, p.category ASC, p.name ASC
    ) p_row;
  END IF;

  RETURN jsonb_build_object(
    'implementation', jsonb_build_object(
      'id', v_impl.id,
      'tenant_id', v_impl.tenant_id,
      'owner_user_id', v_impl.owner_user_id,
      'status', v_impl.status,
      'stock_status', coalesce(v_impl.stock_status, public._compute_store_implementation_stock_status(v_tenant.id, v_impl.stock_status)),
      'stock_review_note', coalesce(v_impl.stock_review_note, ''),
      'stock_updated_at', v_impl.stock_updated_at
    ),
    'identity', jsonb_build_object(
      'tenant_id', v_tenant.id,
      'tenant_slug', v_tenant.slug,
      'establishment_name', v_tenant.name,
      'business_segment', v_segment,
      'tenant_status', v_tenant.status,
      'owner_email', v_owner_email
    ),
    'categories', v_categories,
    'products', v_products,
    'recentMovements', v_movements
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. APLICACAO DE ESTOQUE INICIAL E AJUSTE CONTROLADO (EXCLUSIVO ADEGA)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_apply_store_implementation_initial_stock(
  p_implementation_id uuid,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_segment text;
  v_now timestamptz := now();

  v_entries jsonb;
  v_entry jsonb;
  v_applied_count integer := 0;
  v_initial_count integer := 0;
  v_adjusted_count integer := 0;
  v_results jsonb := '[]'::jsonb;

  v_product_id uuid;
  v_prod public.products%ROWTYPE;
  v_mode text;
  v_qty numeric(14, 3);
  v_factor numeric(12, 3);
  v_pkg_id uuid;
  v_pkg public.inventory_packaging_conversions%ROWTYPE;
  v_input_unit text;
  v_base_qty numeric(14, 3);

  v_has_unit_cost boolean;
  v_unit_cost numeric(12, 4);
  v_has_min_stock boolean;
  v_min_stock numeric(14, 3);
  v_has_allow_neg boolean;
  v_allow_neg boolean;
  v_reason text;
  v_notes text;
  v_idem_key text;

  v_existing_mov public.inventory_movements%ROWTYPE;
  v_bal public.inventory_balances%ROWTYPE;
  v_bal_existed boolean := false;
  v_has_initial_mov boolean := false;
  v_has_any_mov boolean := false;

  v_prev_qty numeric(14, 3);
  v_prev_avg numeric(12, 4);
  v_new_qty numeric(14, 3);
  v_new_avg numeric(12, 4);
  v_delta numeric(14, 3);
  v_total_cost numeric(14, 2);
  v_mov_id uuid;
  v_mov_type text;
  v_direction text;
  v_origin_type text;

  v_next_stock_status text;
  v_history_event text;
  v_audit_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Informe a solicitacao e os itens validos de estoque inicial.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem alterar o estoque.', v_impl.status;
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Estabelecimento original vinculado a implantacao nao foi encontrado.';
  END IF;

  v_segment := public.normalize_tenant_segment(v_tenant.business_segment);
  IF v_segment <> 'adega' THEN
    RAISE EXCEPTION 'Saldo quantitativo de estoque disponivel apenas para estabelecimentos do segmento Adega.';
  END IF;

  IF jsonb_typeof(p_payload -> 'entries') = 'array' THEN
    v_entries := p_payload -> 'entries';
  ELSE
    v_entries := jsonb_build_array(p_payload);
  END IF;

  IF jsonb_array_length(v_entries) = 0 THEN
    RAISE EXCEPTION 'Selecione ao menos um produto para configurar o estoque.';
  END IF;

  IF jsonb_array_length(v_entries) > 200 THEN
    RAISE EXCEPTION 'Envie no maximo 200 itens por lote de estoque inicial.';
  END IF;

  FOR v_entry IN SELECT value FROM jsonb_array_elements(v_entries) LOOP
    v_product_id := NULLIF(btrim(coalesce(v_entry ->> 'product_id', '')), '')::uuid;
    IF v_product_id IS NULL THEN
      RAISE EXCEPTION 'Produto invalido informado no lote de estoque.';
    END IF;

    v_mode := lower(btrim(coalesce(nullif(v_entry ->> 'mode', ''), 'initial')));
    IF v_mode NOT IN ('initial', 'adjustment') THEN
      RAISE EXCEPTION 'Modo de operacao de estoque invalido: %.', v_mode;
    END IF;

    SELECT * INTO v_prod
    FROM public.products p
    WHERE p.id = v_product_id AND p.tenant_id = v_tenant.id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto % nao encontrado neste estabelecimento.', v_product_id;
    END IF;

    IF NOT coalesce(v_prod.track_stock, true) THEN
      RAISE EXCEPTION 'O produto "%" esta configurado como "Nao controlar estoque". Ative o controle de estoque antes de lancar saldo.', v_prod.name;
    END IF;

    BEGIN
      v_qty := round((v_entry ->> 'quantity')::numeric, 3);
    EXCEPTION
      WHEN invalid_text_representation OR numeric_value_out_of_range THEN
        RAISE EXCEPTION 'Quantidade informada invalida para "%".', v_prod.name;
    END;

    IF v_qty IS NULL OR v_qty < 0 OR v_qty > 1000000 THEN
      RAISE EXCEPTION 'Quantidade deve estar entre 0 e 1.000.000 para "%".', v_prod.name;
    END IF;

    v_pkg_id := NULLIF(btrim(coalesce(v_entry ->> 'packaging_conversion_id', '')), '')::uuid;
    IF v_pkg_id IS NOT NULL THEN
      SELECT * INTO v_pkg
      FROM public.inventory_packaging_conversions c
      WHERE c.id = v_pkg_id
        AND c.tenant_id = v_tenant.id
        AND c.product_id = v_prod.id
        AND c.active = true;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Conversao de embalagem nao encontrada ou inativa para "%".', v_prod.name;
      END IF;
      v_factor := v_pkg.factor_to_base;
      v_input_unit := left(btrim(v_pkg.package_label), 60);
    ELSE
      BEGIN
        v_factor := round(coalesce(NULLIF((v_entry ->> 'conversion_factor')::numeric, 0), 1), 3);
      EXCEPTION
        WHEN invalid_text_representation OR numeric_value_out_of_range THEN
          RAISE EXCEPTION 'Fator de conversao invalido para "%".', v_prod.name;
      END;
      IF v_factor <= 0 OR v_factor > 10000 THEN
        RAISE EXCEPTION 'Fator de conversao deve ser maior que zero para "%".', v_prod.name;
      END IF;
      v_input_unit := left(
        coalesce(nullif(btrim(coalesce(v_entry ->> 'input_unit', '')), ''), coalesce(v_prod.sale_unit, 'unidade')),
        60
      );
    END IF;

    v_base_qty := round(v_qty * v_factor, 3);
    IF v_base_qty > 10000000 THEN
      RAISE EXCEPTION 'Quantidade convertida excede o limite permitido para "%".', v_prod.name;
    END IF;

    v_has_unit_cost := (v_entry ? 'unit_cost') AND NULLIF(btrim(coalesce(v_entry ->> 'unit_cost', '')), '') IS NOT NULL;
    IF v_has_unit_cost THEN
      BEGIN
        v_unit_cost := round((v_entry ->> 'unit_cost')::numeric, 4);
      EXCEPTION
        WHEN invalid_text_representation OR numeric_value_out_of_range THEN
          RAISE EXCEPTION 'Custo unitario invalido para "%".', v_prod.name;
      END;
      IF v_unit_cost < 0 OR v_unit_cost > 1000000 THEN
        RAISE EXCEPTION 'Custo unitario deve estar entre 0 e 1.000.000 para "%".', v_prod.name;
      END IF;
    ELSE
      v_unit_cost := round(greatest(0, coalesce(v_prod.cost_price, 0)), 4);
    END IF;

    v_has_min_stock := (v_entry ? 'min_stock_qty') AND NULLIF(btrim(coalesce(v_entry ->> 'min_stock_qty', '')), '') IS NOT NULL;
    IF v_has_min_stock THEN
      BEGIN
        v_min_stock := round((v_entry ->> 'min_stock_qty')::numeric, 3);
      EXCEPTION
        WHEN invalid_text_representation OR numeric_value_out_of_range THEN
          RAISE EXCEPTION 'Estoque minimo invalido para "%".', v_prod.name;
      END;
      IF v_min_stock < 0 OR v_min_stock > 1000000 THEN
        RAISE EXCEPTION 'Estoque minimo invalido para "%".', v_prod.name;
      END IF;
    ELSE
      v_min_stock := 0;
    END IF;

    v_has_allow_neg := (v_entry ? 'allow_negative_stock') AND (v_entry -> 'allow_negative_stock') IS NOT NULL;
    v_allow_neg := coalesce((v_entry ->> 'allow_negative_stock')::boolean, false);

    v_reason := left(btrim(coalesce(v_entry ->> 'reason', '')), 300);
    v_notes := left(btrim(coalesce(v_entry ->> 'notes', '')), 600);
    v_idem_key := NULLIF(left(btrim(coalesce(v_entry ->> 'idempotency_key', '')), 160), '');
    IF v_idem_key IS NULL OR char_length(v_idem_key) < 8 THEN
      v_idem_key := 'impl_' || v_mode || '_' || replace(gen_random_uuid()::text, '-', '');
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
      hashtext(v_tenant.id::text || ':impl_stock:' || v_idem_key)
    );

    SELECT * INTO v_existing_mov
    FROM public.inventory_movements im
    WHERE im.tenant_id = v_tenant.id
      AND im.idempotency_key = v_idem_key
    LIMIT 1;

    IF FOUND THEN
      v_results := v_results || jsonb_build_object(
        'productId', v_prod.id,
        'duplicate', true,
        'movementId', v_existing_mov.id,
        'previousBalance', v_existing_mov.previous_balance,
        'newBalance', v_existing_mov.new_balance
      );
      v_applied_count := v_applied_count + 1;
      CONTINUE;
    END IF;

    SELECT * INTO v_bal
    FROM public.inventory_balances ib
    WHERE ib.tenant_id = v_tenant.id
      AND ib.product_id = v_prod.id
    FOR UPDATE;

    v_bal_existed := FOUND;

    SELECT EXISTS (
      SELECT 1 FROM public.inventory_movements im
      WHERE im.tenant_id = v_tenant.id AND im.product_id = v_prod.id AND im.movement_type = 'initial_stock'
    ) INTO v_has_initial_mov;

    SELECT EXISTS (
      SELECT 1 FROM public.inventory_movements im
      WHERE im.tenant_id = v_tenant.id AND im.product_id = v_prod.id
    ) INTO v_has_any_mov;

    IF v_mode = 'initial' THEN
      -- Impede duplicidade de lancamento de estoque inicial sobre produto ja inicializado ou movimentado
      IF v_has_initial_mov
         OR v_has_any_mov
         OR (v_bal_existed AND coalesce(v_bal.available_qty, 0) <> 0)
      THEN
        RAISE EXCEPTION 'O produto "%" ja possui estoque inicial ou movimentacoes registradas. Utilize o Ajuste Controlado com justificativa.', v_prod.name;
      END IF;

      IF NOT v_bal_existed THEN
        INSERT INTO public.inventory_balances (
          tenant_id,
          product_id,
          available_qty,
          reserved_qty,
          min_stock_qty,
          average_unit_cost,
          last_cost_price,
          allow_negative_stock
        ) VALUES (
          v_tenant.id,
          v_prod.id,
          v_base_qty,
          0,
          v_min_stock,
          v_unit_cost,
          v_unit_cost,
          v_allow_neg
        )
        RETURNING * INTO v_bal;
      ELSE
        UPDATE public.inventory_balances
        SET
          available_qty = v_base_qty,
          min_stock_qty = CASE WHEN v_has_min_stock THEN v_min_stock ELSE min_stock_qty END,
          allow_negative_stock = CASE WHEN v_has_allow_neg THEN v_allow_neg ELSE allow_negative_stock END,
          average_unit_cost = CASE WHEN v_unit_cost > 0 THEN v_unit_cost ELSE average_unit_cost END,
          last_cost_price = CASE WHEN v_unit_cost > 0 THEN v_unit_cost ELSE last_cost_price END,
          updated_at = v_now
        WHERE id = v_bal.id
        RETURNING * INTO v_bal;
      END IF;

      -- Atualiza cost_price do produto se informado custo unitario na implantacao e produto estava sem custo
      IF v_has_unit_cost AND v_unit_cost > 0 AND coalesce(v_prod.cost_price, 0) = 0 THEN
        UPDATE public.products
        SET cost_price = round(v_unit_cost, 2), updated_at = v_now
        WHERE id = v_prod.id AND tenant_id = v_tenant.id;
      END IF;

      v_mov_id := NULL;
      IF v_base_qty > 0 THEN
        v_total_cost := round(v_base_qty * v_unit_cost, 2);
        INSERT INTO public.inventory_movements (
          tenant_id,
          product_id,
          movement_type,
          direction,
          input_quantity,
          input_unit,
          conversion_factor_used,
          base_quantity,
          previous_balance,
          new_balance,
          unit_cost,
          total_cost,
          previous_avg_cost,
          new_avg_cost,
          reason,
          notes,
          origin_type,
          origin_id,
          supplier_id,
          packaging_conversion_id,
          idempotency_key,
          actor_user_id,
          actor_email
        ) VALUES (
          v_tenant.id,
          v_prod.id,
          'initial_stock',
          'in',
          v_qty,
          v_input_unit,
          v_factor,
          v_base_qty,
          0,
          v_base_qty,
          v_unit_cost,
          v_total_cost,
          v_unit_cost,
          v_unit_cost,
          coalesce(nullif(v_reason, ''), left('Estoque inicial configurado pela implantacao MGW: ' || v_prod.name, 300)),
          coalesce(nullif(v_notes, ''), 'Lancamento inicial via MGW Admin (Implantacao de Lojas).'),
          'initial_stock',
          p_implementation_id,
          NULL,
          v_pkg_id,
          v_idem_key,
          v_admin.user_id,
          left(v_admin.email, 160)
        )
        RETURNING id INTO v_mov_id;
      END IF;

      v_initial_count := v_initial_count + 1;
      v_applied_count := v_applied_count + 1;
      v_results := v_results || jsonb_build_object(
        'productId', v_prod.id,
        'mode', 'initial',
        'movementId', v_mov_id,
        'previousBalance', 0,
        'newBalance', v_base_qty
      );
    ELSE
      -- Modo adjustment: altera saldo existente apenas com justificativa e gera adjustment_in / adjustment_out
      IF char_length(v_reason) < 5 THEN
        RAISE EXCEPTION 'Informe uma justificativa obrigatoria (minimo 5 caracteres) para ajustar o estoque de "%".', v_prod.name;
      END IF;

      IF NOT v_bal_existed THEN
        INSERT INTO public.inventory_balances (
          tenant_id, product_id, available_qty, reserved_qty, min_stock_qty,
          average_unit_cost, last_cost_price, allow_negative_stock
        ) VALUES (
          v_tenant.id, v_prod.id, 0, 0,
          CASE WHEN v_has_min_stock THEN v_min_stock ELSE 0 END,
          v_unit_cost, v_unit_cost,
          CASE WHEN v_has_allow_neg THEN v_allow_neg ELSE false END
        )
        RETURNING * INTO v_bal;
      END IF;

      v_prev_qty := coalesce(v_bal.available_qty, 0);
      v_prev_avg := coalesce(v_bal.average_unit_cost, 0);
      v_new_qty := v_base_qty;
      v_delta := round(v_new_qty - v_prev_qty, 3);

      IF v_delta = 0 THEN
        UPDATE public.inventory_balances
        SET
          min_stock_qty = CASE WHEN v_has_min_stock THEN v_min_stock ELSE min_stock_qty END,
          allow_negative_stock = CASE WHEN v_has_allow_neg THEN v_allow_neg ELSE allow_negative_stock END,
          updated_at = v_now
        WHERE id = v_bal.id;

        v_mov_id := NULL;
      ELSE
        IF v_delta > 0 THEN
          v_mov_type := 'adjustment_in';
          v_direction := 'in';
          v_origin_type := 'adjustment';

          IF v_has_unit_cost AND v_unit_cost >= 0 THEN
            v_total_cost := round(abs(v_delta) * v_unit_cost, 2);
            IF v_prev_qty <= 0 THEN
              v_new_avg := v_unit_cost;
            ELSE
              v_new_avg := round(((v_prev_qty * v_prev_avg) + v_total_cost) / (v_prev_qty + abs(v_delta)), 4);
            END IF;
          ELSE
            v_unit_cost := v_prev_avg;
            v_total_cost := round(abs(v_delta) * v_unit_cost, 2);
            v_new_avg := v_prev_avg;
          END IF;

          UPDATE public.inventory_balances
          SET
            available_qty = v_new_qty,
            min_stock_qty = CASE WHEN v_has_min_stock THEN v_min_stock ELSE min_stock_qty END,
            allow_negative_stock = CASE WHEN v_has_allow_neg THEN v_allow_neg ELSE allow_negative_stock END,
            average_unit_cost = v_new_avg,
            last_cost_price = CASE WHEN v_has_unit_cost THEN v_unit_cost ELSE last_cost_price END,
            updated_at = v_now
          WHERE id = v_bal.id;
        ELSE
          v_mov_type := 'adjustment_out';
          v_direction := 'out';
          v_origin_type := 'adjustment';

          IF v_new_qty < 0 AND NOT (CASE WHEN v_has_allow_neg THEN v_allow_neg ELSE v_bal.allow_negative_stock END) THEN
            RAISE EXCEPTION 'O saldo ajustado de "%" nao pode ficar negativo sem permissao explicita.', v_prod.name;
          END IF;

          v_unit_cost := v_prev_avg;
          v_total_cost := round(abs(v_delta) * v_unit_cost, 2);
          v_new_avg := v_prev_avg;

          UPDATE public.inventory_balances
          SET
            available_qty = v_new_qty,
            min_stock_qty = CASE WHEN v_has_min_stock THEN v_min_stock ELSE min_stock_qty END,
            allow_negative_stock = CASE WHEN v_has_allow_neg THEN v_allow_neg ELSE allow_negative_stock END,
            updated_at = v_now
          WHERE id = v_bal.id;
        END IF;

        IF round(abs(v_delta) / v_factor, 3) > 0 THEN
          INSERT INTO public.inventory_movements (
            tenant_id,
            product_id,
            movement_type,
            direction,
            input_quantity,
            input_unit,
            conversion_factor_used,
            base_quantity,
            previous_balance,
            new_balance,
            unit_cost,
            total_cost,
            previous_avg_cost,
            new_avg_cost,
            reason,
            notes,
            origin_type,
            origin_id,
            supplier_id,
            packaging_conversion_id,
            idempotency_key,
            actor_user_id,
            actor_email
          ) VALUES (
            v_tenant.id,
            v_prod.id,
            v_mov_type,
            v_direction,
            round(abs(v_delta) / v_factor, 3),
            v_input_unit,
            v_factor,
            abs(v_delta),
            v_prev_qty,
            v_new_qty,
            v_unit_cost,
            v_total_cost,
            v_prev_avg,
            v_new_avg,
            v_reason,
            coalesce(nullif(v_notes, ''), left('Ajuste controlado via MGW Admin (saldo informado: ' || v_qty::text || ' ' || v_input_unit || ').', 600)),
            v_origin_type,
            p_implementation_id,
            NULL,
            v_pkg_id,
            v_idem_key,
            v_admin.user_id,
            left(v_admin.email, 160)
          )
          RETURNING id INTO v_mov_id;
        ELSE
          INSERT INTO public.inventory_movements (
            tenant_id,
            product_id,
            movement_type,
            direction,
            input_quantity,
            input_unit,
            conversion_factor_used,
            base_quantity,
            previous_balance,
            new_balance,
            unit_cost,
            total_cost,
            previous_avg_cost,
            new_avg_cost,
            reason,
            notes,
            origin_type,
            origin_id,
            supplier_id,
            packaging_conversion_id,
            idempotency_key,
            actor_user_id,
            actor_email
          ) VALUES (
            v_tenant.id,
            v_prod.id,
            v_mov_type,
            v_direction,
            abs(v_delta),
            left(coalesce(nullif(btrim(v_prod.sale_unit), ''), 'unidade'), 60),
            1,
            abs(v_delta),
            v_prev_qty,
            v_new_qty,
            v_unit_cost,
            v_total_cost,
            v_prev_avg,
            v_new_avg,
            v_reason,
            coalesce(nullif(v_notes, ''), left('Ajuste controlado via MGW Admin (saldo informado: ' || v_qty::text || ' ' || v_input_unit || ').', 600)),
            v_origin_type,
            p_implementation_id,
            NULL,
            NULL,
            v_idem_key,
            v_admin.user_id,
            left(v_admin.email, 160)
          )
          RETURNING id INTO v_mov_id;
        END IF;
      END IF;

      v_adjusted_count := v_adjusted_count + 1;
      v_applied_count := v_applied_count + 1;
      v_results := v_results || jsonb_build_object(
        'productId', v_prod.id,
        'mode', 'adjustment',
        'movementId', v_mov_id,
        'previousBalance', v_prev_qty,
        'newBalance', v_new_qty
      );
    END IF;
  END LOOP;

  v_next_stock_status := public._compute_store_implementation_stock_status(v_tenant.id, 'in_progress');
  v_history_event := CASE
    WHEN v_adjusted_count > 0 AND v_initial_count = 0 THEN 'initial_stock_adjusted'
    ELSE 'initial_stock_configured'
  END;
  v_audit_reason := format(
    'Estoque atualizado na implantacao (%s item(ns): %s inicial, %s ajuste(s))',
    v_applied_count,
    v_initial_count,
    v_adjusted_count
  );

  UPDATE public.store_implementations
  SET
    stock_status = v_next_stock_status,
    stock_review_note = '',
    stock_updated_at = v_now,
    stock_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_tenant.id, v_history_event, v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_audit_reason,
    jsonb_build_object(
      'appliedCount', v_applied_count,
      'initialCount', v_initial_count,
      'adjustedCount', v_adjusted_count,
      'stockStatus', v_next_stock_status,
      'results', v_results
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_stock_updated',
    'tenant',
    v_tenant.id::text,
    NULL,
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'eventType', v_history_event,
      'appliedCount', v_applied_count,
      'initialCount', v_initial_count,
      'adjustedCount', v_adjusted_count,
      'stockStatus', v_next_stock_status
    ),
    v_audit_reason
  );

  RETURN jsonb_build_object(
    'appliedCount', v_applied_count,
    'initialCount', v_initial_count,
    'adjustedCount', v_adjusted_count,
    'stockStatus', v_next_stock_status,
    'results', v_results
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. CONFIGURACAO POR PRODUTO (CONTROLE, ESTOQUE MINIMO, NEGATIVO / ATIVO)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_update_store_implementation_product_stock_config(
  p_implementation_id uuid,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_segment text;
  v_prod public.products%ROWTYPE;
  v_product_id uuid;
  v_now timestamptz := now();

  v_active boolean;
  v_track_stock boolean;
  v_min_stock numeric(14, 3);
  v_allow_negative boolean;
  v_cost_price numeric(12, 2);
  v_has_cost boolean;
  v_next_stock_status text;
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Informe a solicitacao e a configuracao valida do produto.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem alterar configuracoes do produto.', v_impl.status;
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Estabelecimento original vinculado a implantacao nao foi encontrado.';
  END IF;

  v_segment := public.normalize_tenant_segment(v_tenant.business_segment);
  v_product_id := NULLIF(btrim(coalesce(p_payload ->> 'product_id', '')), '')::uuid;

  IF v_product_id IS NULL THEN
    RAISE EXCEPTION 'Informe o produto a ser configurado.';
  END IF;

  SELECT * INTO v_prod
  FROM public.products p
  WHERE p.id = v_product_id AND p.tenant_id = v_tenant.id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produto nao encontrado neste estabelecimento.';
  END IF;

  v_active := CASE
    WHEN p_payload ? 'active' THEN coalesce((p_payload ->> 'active')::boolean, v_prod.active)
    ELSE v_prod.active
  END;

  IF v_segment <> 'adega' THEN
    -- Lanchonete: apenas disponibilidade no cardapio (nunca escreve em tabelas de estoque da Adega)
    UPDATE public.products
    SET active = v_active, updated_at = v_now
    WHERE id = v_prod.id AND tenant_id = v_tenant.id;

    v_reason := format('Disponibilidade atualizada (%s: %s)', v_prod.name, CASE WHEN v_active THEN 'Disponivel' ELSE 'Pausado' END);
    v_next_stock_status := public._compute_store_implementation_stock_status(v_tenant.id, v_impl.stock_status);
  ELSE
    v_track_stock := CASE
      WHEN p_payload ? 'track_stock' THEN coalesce((p_payload ->> 'track_stock')::boolean, v_prod.track_stock)
      ELSE coalesce(v_prod.track_stock, true)
    END;

    v_has_cost := (p_payload ? 'cost_price') AND NULLIF(btrim(coalesce(p_payload ->> 'cost_price', '')), '') IS NOT NULL;
    IF v_has_cost THEN
      v_cost_price := round((p_payload ->> 'cost_price')::numeric, 2);
      IF v_cost_price < 0 OR v_cost_price > 100000 THEN
        RAISE EXCEPTION 'Custo de aquisicao deve estar entre R$ 0,00 e R$ 100.000,00.';
      END IF;
    ELSE
      v_cost_price := coalesce(v_prod.cost_price, 0);
    END IF;

    UPDATE public.products
    SET
      active = v_active,
      track_stock = v_track_stock,
      cost_price = v_cost_price,
      updated_at = v_now
    WHERE id = v_prod.id AND tenant_id = v_tenant.id;

    IF v_track_stock THEN
      v_min_stock := round(coalesce((p_payload ->> 'min_stock_qty')::numeric, 0), 3);
      IF v_min_stock < 0 OR v_min_stock > 1000000 THEN
        RAISE EXCEPTION 'Estoque minimo invalido.';
      END IF;
      v_allow_negative := coalesce((p_payload ->> 'allow_negative_stock')::boolean, false);

      INSERT INTO public.inventory_balances (
        tenant_id, product_id, available_qty, reserved_qty, min_stock_qty,
        average_unit_cost, last_cost_price, allow_negative_stock
      ) VALUES (
        v_tenant.id, v_prod.id, 0, 0, v_min_stock,
        v_cost_price, v_cost_price, v_allow_negative
      )
      ON CONFLICT (tenant_id, product_id)
      DO UPDATE SET
        min_stock_qty = CASE WHEN p_payload ? 'min_stock_qty' THEN EXCLUDED.min_stock_qty ELSE public.inventory_balances.min_stock_qty END,
        allow_negative_stock = CASE WHEN p_payload ? 'allow_negative_stock' THEN EXCLUDED.allow_negative_stock ELSE public.inventory_balances.allow_negative_stock END,
        average_unit_cost = CASE WHEN coalesce(public.inventory_balances.average_unit_cost, 0) = 0 AND v_cost_price > 0 THEN v_cost_price ELSE public.inventory_balances.average_unit_cost END,
        last_cost_price = CASE WHEN coalesce(public.inventory_balances.last_cost_price, 0) = 0 AND v_cost_price > 0 THEN v_cost_price ELSE public.inventory_balances.last_cost_price END,
        updated_at = v_now;
    END IF;

    v_reason := format(
      'Configuracao de estoque atualizada para "%s" (controlar: %s)',
      v_prod.name,
      CASE WHEN v_track_stock THEN 'sim' ELSE 'nao' END
    );
    v_next_stock_status := public._compute_store_implementation_stock_status(v_tenant.id, 'in_progress');
  END IF;

  UPDATE public.store_implementations
  SET
    stock_status = v_next_stock_status,
    stock_updated_at = v_now,
    stock_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_tenant.id, 'stock_product_config_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'productId', v_prod.id,
      'productName', v_prod.name,
      'active', v_active,
      'trackStock', coalesce(v_track_stock, v_prod.track_stock),
      'stockStatus', v_next_stock_status
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_stock_updated',
    'tenant',
    v_tenant.id::text,
    NULL,
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'productId', v_prod.id,
      'productName', v_prod.name,
      'stockStatus', v_next_stock_status
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'productId', v_prod.id,
    'stockStatus', v_next_stock_status
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. CONVERSOES DE EMBALAGEM (EXCLUSIVO ADEGA)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_upsert_store_implementation_packaging_conversion(
  p_implementation_id uuid,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_segment text;
  v_prod public.products%ROWTYPE;
  v_now timestamptz := now();

  v_conversion_id uuid := NULLIF(btrim(coalesce(p_payload ->> 'id', '')), '')::uuid;
  v_product_id uuid := NULLIF(btrim(coalesce(p_payload ->> 'product_id', '')), '')::uuid;
  v_label text := left(btrim(regexp_replace(coalesce(p_payload ->> 'package_label', ''), '\s+', ' ', 'g')), 60);
  v_package_type text := coalesce(nullif(lower(btrim(coalesce(p_payload ->> 'package_type', ''))), ''), 'pacote');
  v_factor numeric(12, 3);
  v_sale_price numeric(12, 2) := NULL;
  v_is_default boolean := coalesce((p_payload ->> 'is_default_purchase')::boolean, false);
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem alterar embalagens.', v_impl.status;
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_impl.tenant_id;

  v_segment := public.normalize_tenant_segment(v_tenant.business_segment);
  IF v_segment <> 'adega' THEN
    RAISE EXCEPTION 'Conversoes de embalagem disponiveis apenas para estabelecimentos do segmento Adega.';
  END IF;

  SELECT * INTO v_prod
  FROM public.products p
  WHERE p.id = v_product_id AND p.tenant_id = v_tenant.id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produto nao encontrado neste estabelecimento.';
  END IF;

  IF char_length(v_label) < 2 THEN
    RAISE EXCEPTION 'Informe o nome da embalagem (ex: Caixa c/ 12, Fardo c/ 6).';
  END IF;

  IF char_length(v_package_type) < 1 OR char_length(v_package_type) > 40 THEN
    RAISE EXCEPTION 'Tipo de embalagem invalido.';
  END IF;

  v_factor := round((p_payload ->> 'factor_to_base')::numeric, 3);
  IF v_factor IS NULL OR v_factor <= 0 OR v_factor > 10000 THEN
    RAISE EXCEPTION 'O fator de conversao deve ser maior que zero e ate 10.000.';
  END IF;

  IF p_payload ? 'sale_price' AND NULLIF(btrim(coalesce(p_payload ->> 'sale_price', '')), '') IS NOT NULL THEN
    v_sale_price := round((p_payload ->> 'sale_price')::numeric, 2);
    IF v_sale_price < 0 OR v_sale_price > 100000 THEN
      RAISE EXCEPTION 'Preco de venda da embalagem deve estar entre R$ 0,00 e R$ 100.000,00.';
    END IF;
  END IF;

  IF v_conversion_id IS NULL THEN
    INSERT INTO public.inventory_packaging_conversions (
      tenant_id, product_id, package_label, package_type, factor_to_base,
      sale_price, is_default_purchase, active
    ) VALUES (
      v_tenant.id, v_prod.id, v_label, v_package_type, v_factor,
      v_sale_price, v_is_default, true
    )
    ON CONFLICT (tenant_id, product_id, lower(btrim(package_label)))
    DO UPDATE SET
      package_type = EXCLUDED.package_type,
      factor_to_base = EXCLUDED.factor_to_base,
      sale_price = EXCLUDED.sale_price,
      is_default_purchase = EXCLUDED.is_default_purchase,
      active = true,
      updated_at = v_now
    RETURNING id INTO v_conversion_id;
  ELSE
    UPDATE public.inventory_packaging_conversions
    SET
      package_label = v_label,
      package_type = v_package_type,
      factor_to_base = v_factor,
      sale_price = v_sale_price,
      is_default_purchase = v_is_default,
      active = true,
      updated_at = v_now
    WHERE id = v_conversion_id
      AND tenant_id = v_tenant.id
      AND product_id = v_prod.id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Conversao de embalagem nao encontrada para este produto.';
    END IF;
  END IF;

  v_reason := format('Embalagem "%s" (x%s) configurada para "%s"', v_label, v_factor::text, v_prod.name);

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_tenant.id, 'stock_packaging_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'conversionId', v_conversion_id,
      'productId', v_prod.id,
      'packageLabel', v_label,
      'factorToBase', v_factor
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_stock_updated',
    'tenant',
    v_tenant.id::text,
    NULL,
    jsonb_build_object('conversionId', v_conversion_id, 'productId', v_prod.id, 'packageLabel', v_label),
    v_reason
  );

  RETURN jsonb_build_object('conversionId', v_conversion_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_store_implementation_packaging_conversion(
  p_implementation_id uuid,
  p_conversion_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_conv public.inventory_packaging_conversions%ROWTYPE;
  v_now timestamptz := now();
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem remover embalagens.', v_impl.status;
  END IF;

  SELECT * INTO v_conv
  FROM public.inventory_packaging_conversions
  WHERE id = p_conversion_id AND tenant_id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversao de embalagem nao encontrada neste estabelecimento.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.inventory_movements im
    WHERE im.tenant_id = v_impl.tenant_id AND im.packaging_conversion_id = v_conv.id
  ) OR EXISTS (
    SELECT 1 FROM public.combo_components cc
    WHERE cc.tenant_id = v_impl.tenant_id AND cc.packaging_conversion_id = v_conv.id
  ) THEN
    UPDATE public.inventory_packaging_conversions
    SET active = false, updated_at = v_now
    WHERE id = v_conv.id AND tenant_id = v_impl.tenant_id;
  ELSE
    DELETE FROM public.inventory_packaging_conversions
    WHERE id = v_conv.id AND tenant_id = v_impl.tenant_id;
  END IF;

  v_reason := 'Conversao de embalagem removida/inativada: ' || v_conv.package_label;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_impl.tenant_id, 'stock_packaging_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object('conversionId', v_conv.id, 'packageLabel', v_conv.package_label),
    v_now
  );

  RETURN jsonb_build_object('deleted', true, 'conversionId', v_conv.id);
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. ATUALIZACAO CONTROLADA DO STATUS DA ETAPA DE ESTOQUE (REVISAO / CONFIRMACAO)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_update_store_implementation_stock_status(
  p_implementation_id uuid,
  p_status text,
  p_review_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_segment text;
  v_target text := lower(btrim(coalesce(p_status, '')));
  v_note text := left(btrim(coalesce(p_review_note, '')), 1000);
  v_now timestamptz := now();
  v_tracked_count integer := 0;
  v_configured_count integer := 0;
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem alterar o status do estoque.', v_impl.status;
  END IF;

  IF v_target NOT IN ('in_progress', 'configured', 'pending_review') THEN
    RAISE EXCEPTION 'Status de estoque invalido: %.', v_target;
  END IF;

  IF v_target = 'pending_review' AND char_length(v_note) < 3 THEN
    RAISE EXCEPTION 'Informe o motivo da pendencia de revisao de estoque (minimo 3 caracteres).';
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_impl.tenant_id;

  v_segment := public.normalize_tenant_segment(v_tenant.business_segment);

  IF v_target = 'configured' AND v_segment = 'adega' THEN
    SELECT
      count(*) FILTER (WHERE coalesce(p.track_stock, true) = true)::int,
      count(*) FILTER (
        WHERE coalesce(p.track_stock, true) = true
          AND (
            EXISTS (SELECT 1 FROM public.inventory_balances ib WHERE ib.tenant_id = v_tenant.id AND ib.product_id = p.id)
            OR EXISTS (SELECT 1 FROM public.inventory_movements im WHERE im.tenant_id = v_tenant.id AND im.product_id = p.id)
          )
      )::int
    INTO v_tracked_count, v_configured_count
    FROM public.products p
    WHERE p.tenant_id = v_tenant.id;

    IF v_tracked_count > 0 AND v_configured_count < v_tracked_count THEN
      RAISE EXCEPTION 'Ainda existem % produto(s) com controle de estoque sem configuracao inicial na Adega.', (v_tracked_count - v_configured_count);
    END IF;
  END IF;

  UPDATE public.store_implementations
  SET
    stock_status = v_target,
    stock_review_note = CASE WHEN v_target = 'pending_review' THEN v_note ELSE '' END,
    stock_updated_at = v_now,
    stock_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  v_reason := CASE
    WHEN v_target = 'pending_review' THEN 'Pendencia no estoque registrada: ' || v_note
    WHEN v_target = 'configured' THEN
      CASE
        WHEN v_segment = 'adega' THEN 'Estoque inicial da Adega validado como configurado'
        ELSE 'Disponibilidade do cardapio (Lanchonete) conferida sem modulo quantitativo de estoque'
      END
    ELSE 'Configuracao de estoque marcada em preenchimento'
  END;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_tenant.id, 'stock_status_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object('stockStatus', v_target, 'reviewNote', v_note, 'segment', v_segment),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_stock_updated',
    'tenant',
    v_tenant.id::text,
    NULL,
    jsonb_build_object('implementationId', p_implementation_id, 'stockStatus', v_target, 'reviewNote', v_note),
    v_reason
  );

  RETURN jsonb_build_object(
    'stockStatus', v_target,
    'stockReviewNote', CASE WHEN v_target = 'pending_review' THEN v_note ELSE '' END,
    'updatedAt', v_now
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. PERMISSOES ESTRITAS NOS NOVOS RPCS DA ETAPA 05
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.admin_get_store_implementation_initial_stock(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_store_implementation_initial_stock(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_apply_store_implementation_initial_stock(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_apply_store_implementation_initial_stock(uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_update_store_implementation_product_stock_config(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_store_implementation_product_stock_config(uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_upsert_store_implementation_packaging_conversion(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_store_implementation_packaging_conversion(uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_delete_store_implementation_packaging_conversion(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_store_implementation_packaging_conversion(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_update_store_implementation_stock_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_store_implementation_stock_status(uuid, text, text) TO authenticated, service_role;

COMMIT;
