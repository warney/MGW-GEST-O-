-- ============================================================================
-- MGW ADMIN — ETAPA 06: IDENTIDADE VISUAL E PERSONALIZACAO DO CARDAPIO
-- Migration: 20261203150000_mgw_admin_store_implementations_stage6_branding.sql
--
-- Regras obrigatorias:
--   * 100% ADITIVA e idempotente sobre o schema existente do MGW Gestao SaaS.
--   * Reutiliza exclusivamente as estruturas reais do MGW Gestao e Cardapio Digital:
--       - public.digital_menu_settings (store_name, description, slug, is_active,
--         is_open, logo_url, logo_path, banner_url, banner_path, home_sections_order)
--       - public.digital_menu_promo_banners (sort_order 1..3, image_url, image_path,
--         is_active, click_action, target_id, zoom, position_x, position_y,
--         display_interval_seconds)
--   * NUNCA cria segunda tabela de identidade visual, tema ou segundo cardapio.
--   * Preserva integralmente etapas 01-05 (dados comerciais, catalogo e estoque)
--     e todos os dados/imagens de estabelecimentos ja existentes.
--   * Toda escrita exige assert_platform_admin ativo e grava trilha imutavel em
--     store_implementation_history e platform_audit_logs.
--   * NAO executar automaticamente em producao sem revisao previa.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. METADADOS DE PROGRESSO DE IDENTIDADE VISUAL EM store_implementations
-- ----------------------------------------------------------------------------

ALTER TABLE public.store_implementations
  ADD COLUMN IF NOT EXISTS branding_status text NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS branding_review_note text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS branding_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS branding_updated_by uuid REFERENCES public.platform_admins(id) ON DELETE SET NULL;

ALTER TABLE public.store_implementations
  DROP CONSTRAINT IF EXISTS chk_store_impl_branding_status;

ALTER TABLE public.store_implementations
  ADD CONSTRAINT chk_store_impl_branding_status CHECK (
    branding_status IN ('not_started', 'in_progress', 'configured', 'pending_review')
  );

ALTER TABLE public.store_implementations
  DROP CONSTRAINT IF EXISTS chk_store_impl_branding_review_note_len;

ALTER TABLE public.store_implementations
  ADD CONSTRAINT chk_store_impl_branding_review_note_len CHECK (
    char_length(branding_review_note) <= 1000
  );

COMMENT ON COLUMN public.store_implementations.branding_status IS
  'Progresso da configuracao de identidade visual e apresentacao do cardapio: not_started, in_progress, configured ou pending_review.';

-- Expande eventos imutaveis permitidos preservando integralmente Etapas 02-05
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
      'stock_status_updated',
      'branding_updated',
      'branding_promo_banner_updated',
      'branding_status_updated'
    )
  );

-- ----------------------------------------------------------------------------
-- 2. HELPER INTERNO PARA RECALCULAR PROGRESSO DE IDENTIDADE VISUAL
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._compute_store_implementation_branding_status(
  p_tenant_id uuid,
  p_current_status text DEFAULT 'not_started'
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_dm public.digital_menu_settings%ROWTYPE;
  v_has_dm boolean := false;
  v_has_logo boolean := false;
  v_has_banner boolean := false;
  v_has_promo boolean := false;
  v_has_presentation boolean := false;
BEGIN
  SELECT * INTO v_dm
  FROM public.digital_menu_settings
  WHERE tenant_id = p_tenant_id;

  v_has_dm := FOUND;
  IF NOT v_has_dm THEN
    RETURN CASE
      WHEN p_current_status = 'pending_review' THEN 'pending_review'
      ELSE 'not_started'
    END;
  END IF;

  v_has_logo := coalesce(nullif(btrim(v_dm.logo_url), ''), '') <> '';
  v_has_banner := coalesce(nullif(btrim(v_dm.banner_url), ''), '') <> '';
  v_has_presentation :=
    coalesce(nullif(btrim(v_dm.store_name), ''), '') <> ''
    AND coalesce(nullif(btrim(v_dm.slug), ''), '') <> ''
    AND coalesce(nullif(btrim(v_dm.description), ''), '') <> '';

  SELECT EXISTS (
    SELECT 1
    FROM public.digital_menu_promo_banners pb
    WHERE pb.tenant_id = p_tenant_id
      AND pb.is_active = true
      AND btrim(pb.image_url) <> ''
  )
  INTO v_has_promo;

  IF p_current_status = 'pending_review' THEN
    RETURN 'pending_review';
  END IF;

  IF NOT v_has_logo AND NOT v_has_banner AND NOT v_has_promo AND NOT v_has_presentation THEN
    RETURN 'not_started';
  END IF;

  IF v_has_logo
     AND (v_has_banner OR v_has_promo)
     AND coalesce(nullif(btrim(v_dm.store_name), ''), '') <> ''
     AND coalesce(nullif(btrim(v_dm.slug), ''), '') <> ''
  THEN
    RETURN 'configured';
  END IF;

  RETURN 'in_progress';
END;
$$;

REVOKE ALL ON FUNCTION public._compute_store_implementation_branding_status(uuid, text) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. ATUALIZACAO DAS CONSULTAS DE FILA E DETALHES (METADADOS DE IDENTIDADE VISUAL)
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
      si.branding_status,
      si.branding_review_note,
      si.branding_updated_at,
      dm.slug AS digital_menu_slug,
      coalesce(dm.is_active, false) AS digital_menu_active,
      (coalesce(nullif(btrim(dm.logo_url), ''), '') <> '') AS digital_menu_has_logo,
      (
        coalesce(nullif(btrim(dm.banner_url), ''), '') <> ''
        OR EXISTS (
          SELECT 1
          FROM public.digital_menu_promo_banners pb
          WHERE pb.tenant_id = si.tenant_id
            AND pb.is_active = true
            AND btrim(pb.image_url) <> ''
        )
      ) AS digital_menu_has_banner,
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
    LEFT JOIN public.digital_menu_settings dm ON dm.tenant_id = si.tenant_id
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
      (coalesce(nullif(btrim(dm.logo_url), ''), '') <> '') AS digital_menu_has_logo,
      (
        coalesce(nullif(btrim(dm.banner_url), ''), '') <> ''
        OR EXISTS (
          SELECT 1
          FROM public.digital_menu_promo_banners pb
          WHERE pb.tenant_id = si.tenant_id
            AND pb.is_active = true
            AND btrim(pb.image_url) <> ''
        )
      ) AS digital_menu_has_banner,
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
      si.branding_status,
      si.branding_review_note,
      si.branding_updated_at,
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
-- 4. LEITURA DA IDENTIDADE VISUAL E APRESENTACAO DO CARDAPIO DIGITAL
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_get_store_implementation_branding(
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
  v_dm public.digital_menu_settings%ROWTYPE;
  v_has_dm boolean := false;
  v_promo_banners jsonb;
  v_products jsonb;
  v_combos jsonb;
  v_active_products_count integer := 0;
  v_active_combos_count integer := 0;
  v_default_sections jsonb := '["best_sellers","combos","products","reorder"]'::jsonb;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador da solicitacao de implantacao.';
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
    RAISE EXCEPTION 'Estabelecimento vinculado a implantacao nao foi encontrado.';
  END IF;

  SELECT * INTO v_dm
  FROM public.digital_menu_settings
  WHERE tenant_id = v_tenant.id;
  v_has_dm := FOUND;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'tenant_id', b.tenant_id,
        'sort_order', b.sort_order,
        'image_url', b.image_url,
        'image_path', b.image_path,
        'is_active', b.is_active,
        'click_action', b.click_action,
        'target_id', b.target_id,
        'zoom', b.zoom,
        'position_x', b.position_x,
        'position_y', b.position_y,
        'display_interval_seconds', b.display_interval_seconds,
        'updated_at', b.updated_at
      )
      ORDER BY b.sort_order ASC
    ),
    '[]'::jsonb
  )
  INTO v_promo_banners
  FROM public.digital_menu_promo_banners b
  WHERE b.tenant_id = v_tenant.id;

  SELECT count(*)::int INTO v_active_products_count
  FROM public.products p
  WHERE p.tenant_id = v_tenant.id
    AND p.active = true;

  SELECT count(*)::int INTO v_active_combos_count
  FROM public.combos c
  WHERE c.tenant_id = v_tenant.id
    AND c.active = true;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'category', p.category,
        'unit_price', p.unit_price,
        'image_url', coalesce(p.image_url, ''),
        'active', p.active
      )
      ORDER BY p.active DESC, p.name ASC
    ),
    '[]'::jsonb
  )
  INTO v_products
  FROM public.products p
  WHERE p.tenant_id = v_tenant.id;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'sale_price', c.sale_price,
        'image_url', coalesce(c.image_url, ''),
        'active', c.active
      )
      ORDER BY c.active DESC, c.name ASC
    ),
    '[]'::jsonb
  )
  INTO v_combos
  FROM public.combos c
  WHERE c.tenant_id = v_tenant.id;

  RETURN jsonb_build_object(
    'identity', jsonb_build_object(
      'implementation_id', v_impl.id,
      'tenant_id', v_tenant.id,
      'establishment_name', v_tenant.name,
      'tenant_slug', v_tenant.slug,
      'business_segment', public.normalize_tenant_segment(v_tenant.business_segment),
      'implementation_status', v_impl.status,
      'branding_status', v_impl.branding_status,
      'branding_review_note', v_impl.branding_review_note,
      'branding_updated_at', v_impl.branding_updated_at
    ),
    'settings', jsonb_build_object(
      'tenant_id', v_tenant.id,
      'slug', CASE WHEN v_has_dm AND coalesce(nullif(btrim(v_dm.slug), ''), '') <> '' THEN v_dm.slug ELSE v_tenant.slug END,
      'is_active', CASE WHEN v_has_dm THEN v_dm.is_active ELSE false END,
      'is_open', CASE WHEN v_has_dm THEN v_dm.is_open ELSE true END,
      'store_name', CASE WHEN v_has_dm AND coalesce(nullif(btrim(v_dm.store_name), ''), '') <> '' THEN v_dm.store_name ELSE v_tenant.name END,
      'description', CASE WHEN v_has_dm THEN coalesce(v_dm.description, '') ELSE '' END,
      'phone_whatsapp', CASE WHEN v_has_dm THEN coalesce(v_dm.phone_whatsapp, '') ELSE '' END,
      'address', CASE WHEN v_has_dm THEN coalesce(v_dm.address, '') ELSE '' END,
      'opening_hours', CASE WHEN v_has_dm THEN coalesce(v_dm.opening_hours, '') ELSE '' END,
      'logo_url', CASE WHEN v_has_dm THEN coalesce(v_dm.logo_url, '') ELSE '' END,
      'logo_path', CASE WHEN v_has_dm THEN coalesce(v_dm.logo_path, '') ELSE '' END,
      'banner_url', CASE WHEN v_has_dm THEN coalesce(v_dm.banner_url, '') ELSE '' END,
      'banner_path', CASE WHEN v_has_dm THEN coalesce(v_dm.banner_path, '') ELSE '' END,
      'delivery_fee', CASE WHEN v_has_dm THEN coalesce(v_dm.delivery_fee, 0) ELSE 0 END,
      'minimum_order_amount', CASE WHEN v_has_dm THEN coalesce(v_dm.minimum_order_amount, 0) ELSE 0 END,
      'accepts_delivery', CASE WHEN v_has_dm THEN coalesce(v_dm.accepts_delivery, true) ELSE true END,
      'accepts_pickup', CASE WHEN v_has_dm THEN coalesce(v_dm.accepts_pickup, true) ELSE true END,
      'home_sections_order', CASE
        WHEN v_has_dm AND v_dm.home_sections_order IS NOT NULL AND jsonb_typeof(v_dm.home_sections_order) = 'array'
        THEN v_dm.home_sections_order
        ELSE v_default_sections
      END
    ),
    'promoBanners', v_promo_banners,
    'catalogSummary', jsonb_build_object(
      'activeProductsCount', v_active_products_count,
      'activeCombosCount', v_active_combos_count,
      'products', v_products,
      'combos', v_combos
    )
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. ATUALIZACAO DA IDENTIDADE VISUAL E APRESENTACAO EM digital_menu_settings
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_update_store_implementation_branding(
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
  v_dm public.digital_menu_settings%ROWTYPE;
  v_has_dm boolean := false;
  v_now timestamptz := now();

  v_store_name text;
  v_description text;
  v_slug text;
  v_is_active boolean;
  v_is_open boolean;
  v_logo_url text;
  v_logo_path text;
  v_banner_url text;
  v_banner_path text;

  v_raw_sections jsonb;
  v_section_item text;
  v_clean_sections text[] := ARRAY[]::text[];
  v_default_key text;
  v_home_sections_json jsonb;

  v_prev_logo_path text := '';
  v_prev_banner_path text := '';
  v_retired_logo_path text := NULL;
  v_retired_banner_path text := NULL;
  v_next_branding_status text;
  v_before_snapshot jsonb;
  v_after_snapshot jsonb;
  v_audit_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Informe a solicitacao e os dados de identidade visual.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Implantacao encerrada (%) nao permite alteracoes na identidade visual.', v_impl.status;
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Estabelecimento vinculado a implantacao nao foi encontrado.';
  END IF;

  SELECT * INTO v_dm
  FROM public.digital_menu_settings
  WHERE tenant_id = v_tenant.id
  FOR UPDATE;
  v_has_dm := FOUND;

  v_store_name := btrim(coalesce(p_payload->>'store_name', CASE WHEN v_has_dm THEN v_dm.store_name ELSE v_tenant.name END));
  IF char_length(v_store_name) < 2 OR char_length(v_store_name) > 120 THEN
    RAISE EXCEPTION 'Informe o nome publico da loja no cardapio (entre 2 e 120 caracteres).';
  END IF;

  v_description := btrim(coalesce(p_payload->>'description', CASE WHEN v_has_dm THEN coalesce(v_dm.description, '') ELSE '' END));
  IF char_length(v_description) > 500 THEN
    RAISE EXCEPTION 'A descricao de apresentacao do cardapio deve ter no maximo 500 caracteres.';
  END IF;

  v_slug := lower(btrim(coalesce(p_payload->>'slug', CASE WHEN v_has_dm THEN v_dm.slug ELSE v_tenant.slug END)));
  IF v_slug !~ '^[a-z0-9][a-z0-9_-]{1,62}$' THEN
    RAISE EXCEPTION 'Informe um slug valido para o cardapio (2 a 63 caracteres usando letras minusculas, numeros, hifen ou sublinhado).';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.digital_menu_settings d2
    WHERE lower(d2.slug) = v_slug
      AND d2.tenant_id <> v_tenant.id
  ) THEN
    RAISE EXCEPTION 'O link /cardapio/% ja esta sendo utilizado por outro estabelecimento.', v_slug;
  END IF;

  v_is_active := CASE
    WHEN p_payload ? 'is_active' THEN coalesce((p_payload->>'is_active')::boolean, false)
    WHEN v_has_dm THEN v_dm.is_active
    ELSE false
  END;

  v_is_open := CASE
    WHEN p_payload ? 'is_open' THEN coalesce((p_payload->>'is_open')::boolean, true)
    WHEN v_has_dm THEN v_dm.is_open
    ELSE true
  END;

  v_logo_url := btrim(coalesce(p_payload->>'logo_url', ''));
  v_logo_path := btrim(coalesce(p_payload->>'logo_path', ''));
  v_banner_url := btrim(coalesce(p_payload->>'banner_url', ''));
  v_banner_path := btrim(coalesce(p_payload->>'banner_path', ''));

  IF char_length(v_logo_url) > 1000 OR char_length(v_banner_url) > 1000 THEN
    RAISE EXCEPTION 'A URL da imagem excede o limite de caracteres permitido.';
  END IF;

  IF v_has_dm THEN
    v_prev_logo_path := btrim(coalesce(v_dm.logo_path, ''));
    v_prev_banner_path := btrim(coalesce(v_dm.banner_path, ''));
  END IF;

  -- Validacao estrita de pertencimento ao tenant para logo e banner
  IF v_logo_url <> '' THEN
    IF NOT (
      v_has_dm
      AND v_logo_url = btrim(coalesce(v_dm.logo_url, ''))
      AND v_logo_path = v_prev_logo_path
    ) THEN
      IF v_logo_url !~* '^https?://' THEN
        RAISE EXCEPTION 'A URL do logotipo deve ser um endereco HTTP/HTTPS valido do Storage.';
      END IF;
      IF v_logo_path = '' OR v_logo_path !~ ('^tenants/' || v_tenant.id::text || '/branding/logo/[A-Za-z0-9_.-]{3,160}$') THEN
        RAISE EXCEPTION 'Caminho de logotipo invalido ou pertencente a outro estabelecimento.';
      END IF;
    END IF;
  ELSE
    v_logo_path := '';
  END IF;

  IF v_banner_url <> '' THEN
    IF NOT (
      v_has_dm
      AND v_banner_url = btrim(coalesce(v_dm.banner_url, ''))
      AND v_banner_path = v_prev_banner_path
    ) THEN
      IF v_banner_url !~* '^https?://' THEN
        RAISE EXCEPTION 'A URL do banner deve ser um endereco HTTP/HTTPS valido do Storage.';
      END IF;
      IF v_banner_path = '' OR v_banner_path !~ ('^tenants/' || v_tenant.id::text || '/branding/banner/[A-Za-z0-9_.-]{3,160}$') THEN
        RAISE EXCEPTION 'Caminho de banner invalido ou pertencente a outro estabelecimento.';
      END IF;
    END IF;
  ELSE
    v_banner_path := '';
  END IF;

  -- Normaliza ordem das secoes da home preservando apenas chaves suportadas
  v_raw_sections := CASE
    WHEN p_payload ? 'home_sections_order' AND jsonb_typeof(p_payload->'home_sections_order') = 'array'
      THEN p_payload->'home_sections_order'
    WHEN v_has_dm AND v_dm.home_sections_order IS NOT NULL AND jsonb_typeof(v_dm.home_sections_order) = 'array'
      THEN v_dm.home_sections_order
    ELSE '["best_sellers","combos","products","reorder"]'::jsonb
  END;

  FOR v_section_item IN
    SELECT btrim(value)
    FROM jsonb_array_elements_text(v_raw_sections) AS t(value)
  LOOP
    IF v_section_item IN ('best_sellers', 'combos', 'products', 'reorder')
       AND NOT (v_section_item = ANY(v_clean_sections))
    THEN
      v_clean_sections := array_append(v_clean_sections, v_section_item);
    END IF;
  END LOOP;

  FOREACH v_default_key IN ARRAY ARRAY['best_sellers', 'combos', 'products', 'reorder']::text[]
  LOOP
    IF NOT (v_default_key = ANY(v_clean_sections)) THEN
      v_clean_sections := array_append(v_clean_sections, v_default_key);
    END IF;
  END LOOP;

  v_home_sections_json := to_jsonb(v_clean_sections);

  v_before_snapshot := jsonb_build_object(
    'store_name', CASE WHEN v_has_dm THEN v_dm.store_name ELSE '' END,
    'description', CASE WHEN v_has_dm THEN v_dm.description ELSE '' END,
    'slug', CASE WHEN v_has_dm THEN v_dm.slug ELSE v_tenant.slug END,
    'is_active', CASE WHEN v_has_dm THEN v_dm.is_active ELSE false END,
    'is_open', CASE WHEN v_has_dm THEN v_dm.is_open ELSE true END,
    'has_logo', v_has_dm AND btrim(coalesce(v_dm.logo_url, '')) <> '',
    'has_banner', v_has_dm AND btrim(coalesce(v_dm.banner_url, '')) <> '',
    'home_sections_order', CASE WHEN v_has_dm THEN v_dm.home_sections_order ELSE '["best_sellers","combos","products","reorder"]'::jsonb END
  );

  IF v_has_dm THEN
    UPDATE public.digital_menu_settings
    SET
      slug = v_slug,
      is_active = v_is_active,
      is_open = v_is_open,
      store_name = v_store_name,
      description = v_description,
      logo_url = v_logo_url,
      logo_path = v_logo_path,
      banner_url = v_banner_url,
      banner_path = v_banner_path,
      home_sections_order = v_home_sections_json,
      updated_at = v_now
    WHERE tenant_id = v_tenant.id;
  ELSE
    INSERT INTO public.digital_menu_settings (
      tenant_id,
      slug,
      is_active,
      is_open,
      store_name,
      description,
      logo_url,
      logo_path,
      banner_url,
      banner_path,
      home_sections_order
    ) VALUES (
      v_tenant.id,
      v_slug,
      v_is_active,
      v_is_open,
      v_store_name,
      v_description,
      v_logo_url,
      v_logo_path,
      v_banner_url,
      v_banner_path,
      v_home_sections_json
    );
  END IF;

  IF v_prev_logo_path <> '' AND v_prev_logo_path <> v_logo_path THEN
    v_retired_logo_path := v_prev_logo_path;
  END IF;

  IF v_prev_banner_path <> '' AND v_prev_banner_path <> v_banner_path THEN
    v_retired_banner_path := v_prev_banner_path;
  END IF;

  v_next_branding_status := public._compute_store_implementation_branding_status(
    v_tenant.id,
    CASE WHEN v_impl.branding_status = 'pending_review' THEN 'in_progress' ELSE v_impl.branding_status END
  );

  UPDATE public.store_implementations
  SET
    branding_status = v_next_branding_status,
    branding_review_note = CASE WHEN branding_status = 'pending_review' THEN '' ELSE branding_review_note END,
    branding_updated_at = v_now,
    branding_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  v_after_snapshot := jsonb_build_object(
    'store_name', v_store_name,
    'description', v_description,
    'slug', v_slug,
    'is_active', v_is_active,
    'is_open', v_is_open,
    'has_logo', v_logo_url <> '',
    'has_banner', v_banner_url <> '',
    'home_sections_order', v_home_sections_json,
    'branding_status', v_next_branding_status
  );

  v_audit_reason := format(
    'Identidade visual e apresentacao do cardapio (/cardapio/%s) atualizadas via MGW Admin.',
    v_slug
  );

  INSERT INTO public.store_implementation_history (
    implementation_id,
    tenant_id,
    event_type,
    from_status,
    to_status,
    actor_admin_id,
    actor_admin_email,
    actor_admin_name,
    reason,
    metadata,
    created_at
  ) VALUES (
    p_implementation_id,
    v_tenant.id,
    'branding_updated',
    v_impl.status,
    v_impl.status,
    v_admin.id,
    v_admin.email,
    coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_audit_reason,
    jsonb_build_object(
      'slug', v_slug,
      'brandingStatus', v_next_branding_status,
      'hasLogo', v_logo_url <> '',
      'hasBanner', v_banner_url <> ''
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_branding_updated',
    'tenant',
    v_tenant.id::text,
    v_before_snapshot,
    v_after_snapshot,
    v_audit_reason,
    jsonb_build_object('implementationId', p_implementation_id)
  );

  RETURN jsonb_build_object(
    'tenantId', v_tenant.id,
    'slug', v_slug,
    'brandingStatus', v_next_branding_status,
    'previousLogoPath', v_retired_logo_path,
    'previousBannerPath', v_retired_banner_path,
    'updatedAt', v_now
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. GERENCIAMENTO DE BANNERS PROMOCIONAIS DO CARROSSEL (digital_menu_promo_banners)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_upsert_store_implementation_promo_banner(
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
  v_existing public.digital_menu_promo_banners%ROWTYPE;
  v_has_existing boolean := false;
  v_now timestamptz := now();

  v_sort_order smallint;
  v_image_url text;
  v_image_path text;
  v_is_active boolean;
  v_click_action text;
  v_target_id uuid;
  v_zoom numeric(3,2);
  v_pos_x numeric(5,2);
  v_pos_y numeric(5,2);
  v_interval integer;

  v_banner_id uuid;
  v_prev_image_path text := '';
  v_retired_image_path text := NULL;
  v_next_branding_status text;
  v_audit_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Informe a solicitacao e os dados do banner promocional.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Implantacao encerrada (%) nao permite alteracoes nos banners.', v_impl.status;
  END IF;

  v_sort_order := coalesce((p_payload->>'sort_order')::smallint, 0);
  IF v_sort_order < 1 OR v_sort_order > 3 THEN
    RAISE EXCEPTION 'O slot do banner promocional deve ser entre 1 e 3.';
  END IF;

  SELECT * INTO v_existing
  FROM public.digital_menu_promo_banners
  WHERE tenant_id = v_impl.tenant_id
    AND sort_order = v_sort_order
  FOR UPDATE;
  v_has_existing := FOUND;

  v_image_url := btrim(coalesce(p_payload->>'image_url', ''));
  v_image_path := btrim(coalesce(p_payload->>'image_path', ''));

  IF char_length(v_image_url) > 1000 THEN
    RAISE EXCEPTION 'A URL do banner promocional excede o limite de caracteres.';
  END IF;

  IF v_has_existing THEN
    v_prev_image_path := btrim(coalesce(v_existing.image_path, ''));
  END IF;

  IF v_image_url <> '' THEN
    IF NOT (
      v_has_existing
      AND v_image_url = btrim(coalesce(v_existing.image_url, ''))
      AND v_image_path = v_prev_image_path
    ) THEN
      IF v_image_url !~* '^https?://' THEN
        RAISE EXCEPTION 'A URL do banner promocional deve ser um endereco HTTP/HTTPS valido.';
      END IF;
      IF v_image_path = '' OR v_image_path !~ ('^tenants/' || v_impl.tenant_id::text || '/branding/banner/[A-Za-z0-9_.-]{3,160}$') THEN
        RAISE EXCEPTION 'Caminho do banner promocional invalido ou pertencente a outro estabelecimento.';
      END IF;
    END IF;
  ELSE
    v_image_path := '';
  END IF;

  v_is_active := CASE
    WHEN v_image_url = '' THEN false
    ELSE coalesce((p_payload->>'is_active')::boolean, true)
  END;

  v_click_action := lower(btrim(coalesce(p_payload->>'click_action', 'none')));
  IF v_click_action NOT IN ('none', 'product', 'combo') THEN
    RAISE EXCEPTION 'Acao de clique invalida para o banner promocional.';
  END IF;

  IF v_click_action = 'none' THEN
    v_target_id := NULL;
  ELSE
    IF nullif(btrim(coalesce(p_payload->>'target_id', '')), '') IS NULL THEN
      RAISE EXCEPTION 'Selecione o produto ou combo vinculado ao banner promocional.';
    END IF;
    v_target_id := (p_payload->>'target_id')::uuid;

    IF v_click_action = 'product' AND NOT EXISTS (
      SELECT 1 FROM public.products p WHERE p.id = v_target_id AND p.tenant_id = v_impl.tenant_id
    ) THEN
      RAISE EXCEPTION 'O produto vinculado ao banner nao pertence a este estabelecimento.';
    END IF;

    IF v_click_action = 'combo' AND NOT EXISTS (
      SELECT 1 FROM public.combos c WHERE c.id = v_target_id AND c.tenant_id = v_impl.tenant_id
    ) THEN
      RAISE EXCEPTION 'O combo vinculado ao banner nao pertence a este estabelecimento.';
    END IF;
  END IF;

  v_zoom := least(2.50, greatest(1.00, round(coalesce((p_payload->>'zoom')::numeric, 1.00), 2)));
  v_pos_x := least(100.00, greatest(0.00, round(coalesce((p_payload->>'position_x')::numeric, 50.00), 2)));
  v_pos_y := least(100.00, greatest(0.00, round(coalesce((p_payload->>'position_y')::numeric, 50.00), 2)));
  v_interval := coalesce((p_payload->>'display_interval_seconds')::integer, 5);
  IF v_interval NOT IN (5, 7, 10, 15) THEN
    v_interval := 5;
  END IF;

  INSERT INTO public.digital_menu_promo_banners (
    tenant_id,
    sort_order,
    image_url,
    image_path,
    is_active,
    click_action,
    target_id,
    zoom,
    position_x,
    position_y,
    display_interval_seconds,
    updated_at
  ) VALUES (
    v_impl.tenant_id,
    v_sort_order,
    v_image_url,
    v_image_path,
    v_is_active,
    v_click_action,
    v_target_id,
    v_zoom,
    v_pos_x,
    v_pos_y,
    v_interval,
    v_now
  )
  ON CONFLICT (tenant_id, sort_order) DO UPDATE
  SET
    image_url = EXCLUDED.image_url,
    image_path = EXCLUDED.image_path,
    is_active = EXCLUDED.is_active,
    click_action = EXCLUDED.click_action,
    target_id = EXCLUDED.target_id,
    zoom = EXCLUDED.zoom,
    position_x = EXCLUDED.position_x,
    position_y = EXCLUDED.position_y,
    display_interval_seconds = EXCLUDED.display_interval_seconds,
    updated_at = v_now
  RETURNING id INTO v_banner_id;

  IF v_prev_image_path <> '' AND v_prev_image_path <> v_image_path THEN
    v_retired_image_path := v_prev_image_path;
  END IF;

  v_next_branding_status := public._compute_store_implementation_branding_status(
    v_impl.tenant_id,
    CASE WHEN v_impl.branding_status = 'pending_review' THEN 'in_progress' ELSE v_impl.branding_status END
  );

  UPDATE public.store_implementations
  SET
    branding_status = v_next_branding_status,
    branding_updated_at = v_now,
    branding_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  v_audit_reason := format(
    'Banner promocional (slot %s) %s no cardapio digital.',
    v_sort_order,
    CASE WHEN v_is_active THEN 'ativado/atualizado' ELSE 'atualizado (inativo)' END
  );

  INSERT INTO public.store_implementation_history (
    implementation_id,
    tenant_id,
    event_type,
    from_status,
    to_status,
    actor_admin_id,
    actor_admin_email,
    actor_admin_name,
    reason,
    metadata,
    created_at
  ) VALUES (
    p_implementation_id,
    v_impl.tenant_id,
    'branding_promo_banner_updated',
    v_impl.status,
    v_impl.status,
    v_admin.id,
    v_admin.email,
    coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_audit_reason,
    jsonb_build_object(
      'bannerId', v_banner_id,
      'sortOrder', v_sort_order,
      'isActive', v_is_active,
      'clickAction', v_click_action
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_branding_updated',
    'tenant',
    v_impl.tenant_id::text,
    NULL,
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'bannerId', v_banner_id,
      'sortOrder', v_sort_order,
      'isActive', v_is_active
    ),
    v_audit_reason
  );

  RETURN jsonb_build_object(
    'bannerId', v_banner_id,
    'sortOrder', v_sort_order,
    'previousImagePath', v_retired_image_path,
    'brandingStatus', v_next_branding_status,
    'updatedAt', v_now
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_store_implementation_promo_banner(
  p_implementation_id uuid,
  p_banner_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_banner public.digital_menu_promo_banners%ROWTYPE;
  v_now timestamptz := now();
  v_next_branding_status text;
  v_audit_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR p_banner_id IS NULL THEN
    RAISE EXCEPTION 'Informe a solicitacao e o banner promocional.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Implantacao encerrada (%) nao permite remocao de banners.', v_impl.status;
  END IF;

  SELECT * INTO v_banner
  FROM public.digital_menu_promo_banners
  WHERE id = p_banner_id
    AND tenant_id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Banner promocional nao encontrado neste estabelecimento.';
  END IF;

  DELETE FROM public.digital_menu_promo_banners
  WHERE id = v_banner.id
    AND tenant_id = v_impl.tenant_id;

  v_next_branding_status := public._compute_store_implementation_branding_status(
    v_impl.tenant_id,
    v_impl.branding_status
  );

  UPDATE public.store_implementations
  SET
    branding_status = v_next_branding_status,
    branding_updated_at = v_now,
    branding_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  v_audit_reason := format('Banner promocional (slot %s) removido do cardapio.', v_banner.sort_order);

  INSERT INTO public.store_implementation_history (
    implementation_id,
    tenant_id,
    event_type,
    from_status,
    to_status,
    actor_admin_id,
    actor_admin_email,
    actor_admin_name,
    reason,
    metadata,
    created_at
  ) VALUES (
    p_implementation_id,
    v_impl.tenant_id,
    'branding_promo_banner_updated',
    v_impl.status,
    v_impl.status,
    v_admin.id,
    v_admin.email,
    coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_audit_reason,
    jsonb_build_object('deletedBannerId', v_banner.id, 'sortOrder', v_banner.sort_order),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_branding_updated',
    'tenant',
    v_impl.tenant_id::text,
    NULL,
    jsonb_build_object('implementationId', p_implementation_id, 'deletedBannerId', v_banner.id),
    v_audit_reason
  );

  RETURN jsonb_build_object(
    'deleted', true,
    'bannerId', v_banner.id,
    'imagePath', nullif(btrim(coalesce(v_banner.image_path, '')), ''),
    'brandingStatus', v_next_branding_status,
    'updatedAt', v_now
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. CONFIRMACAO OU REGISTRO DE PENDENCIA DA IDENTIDADE VISUAL
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_update_store_implementation_branding_status(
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
  v_dm public.digital_menu_settings%ROWTYPE;
  v_has_dm boolean := false;
  v_has_promo boolean := false;
  v_target text := lower(btrim(coalesce(p_status, '')));
  v_note text := btrim(coalesce(p_review_note, ''));
  v_now timestamptz := now();
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador da solicitacao de implantacao.';
  END IF;

  IF v_target NOT IN ('in_progress', 'configured', 'pending_review') THEN
    RAISE EXCEPTION 'Status de identidade visual invalido: %.', v_target;
  END IF;

  IF v_target = 'pending_review' AND char_length(v_note) < 3 THEN
    RAISE EXCEPTION 'Informe o motivo da pendencia de identidade visual (minimo 3 caracteres).';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Implantacao encerrada (%) nao permite alterar status de identidade visual.', v_impl.status;
  END IF;

  SELECT * INTO v_dm
  FROM public.digital_menu_settings
  WHERE tenant_id = v_impl.tenant_id;
  v_has_dm := FOUND;

  SELECT EXISTS (
    SELECT 1
    FROM public.digital_menu_promo_banners pb
    WHERE pb.tenant_id = v_impl.tenant_id
      AND pb.is_active = true
      AND btrim(pb.image_url) <> ''
  )
  INTO v_has_promo;

  IF v_target = 'configured' THEN
    IF NOT v_has_dm
       OR coalesce(nullif(btrim(v_dm.store_name), ''), '') = ''
       OR coalesce(nullif(btrim(v_dm.slug), ''), '') = ''
    THEN
      RAISE EXCEPTION 'Salve o nome publico e o link (/cardapio/slug) antes de confirmar a identidade visual.';
    END IF;

    IF coalesce(nullif(btrim(v_dm.logo_url), ''), '') = ''
       AND coalesce(nullif(btrim(v_dm.banner_url), ''), '') = ''
       AND NOT v_has_promo
    THEN
      RAISE EXCEPTION 'Envie pelo menos o logotipo ou um banner antes de confirmar a identidade visual como concluida.';
    END IF;
  END IF;

  UPDATE public.store_implementations
  SET
    branding_status = v_target,
    branding_review_note = CASE WHEN v_target = 'pending_review' THEN v_note ELSE '' END,
    branding_updated_at = v_now,
    branding_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  v_reason := CASE
    WHEN v_target = 'pending_review' THEN 'Pendencia de identidade visual registrada: ' || v_note
    WHEN v_target = 'configured' THEN 'Identidade visual e apresentacao do cardapio validadas como configuradas'
    ELSE 'Identidade visual marcada em configuracao'
  END;

  INSERT INTO public.store_implementation_history (
    implementation_id,
    tenant_id,
    event_type,
    from_status,
    to_status,
    actor_admin_id,
    actor_admin_email,
    actor_admin_name,
    reason,
    metadata,
    created_at
  ) VALUES (
    p_implementation_id,
    v_impl.tenant_id,
    'branding_status_updated',
    v_impl.status,
    v_impl.status,
    v_admin.id,
    v_admin.email,
    coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object('brandingStatus', v_target, 'reviewNote', CASE WHEN v_target = 'pending_review' THEN v_note ELSE '' END),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_branding_updated',
    'tenant',
    v_impl.tenant_id::text,
    NULL,
    jsonb_build_object('implementationId', p_implementation_id, 'brandingStatus', v_target, 'reviewNote', v_note),
    v_reason
  );

  RETURN jsonb_build_object(
    'brandingStatus', v_target,
    'brandingReviewNote', CASE WHEN v_target = 'pending_review' THEN v_note ELSE '' END,
    'updatedAt', v_now
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. PERMISSOES ESTRITAS NOS NOVOS RPCS DA ETAPA 06
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.admin_get_store_implementation_branding(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_store_implementation_branding(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_update_store_implementation_branding(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_store_implementation_branding(uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_upsert_store_implementation_promo_banner(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_store_implementation_promo_banner(uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_delete_store_implementation_promo_banner(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_store_implementation_promo_banner(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_update_store_implementation_branding_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_store_implementation_branding_status(uuid, text, text) TO authenticated, service_role;

COMMIT;
