-- ============================================================================
-- MGW ADMIN — ETAPA 07: REVISAO, TESTES E HOMOLOGACAO DA IMPLANTACAO
-- Migration: 20261203170000_mgw_admin_store_implementations_stage7_homologation.sql
--
-- Regras obrigatorias:
--   * 100% ADITIVA e idempotente sobre o schema existente do MGW Gestao SaaS.
--   * Consulta diretamente as tabelas originais do estabelecimento vinculado
--     a store_implementations (tenants, shop_settings, digital_menu_settings,
--     digital_menu_promo_banners, product_categories, products, addon_groups,
--     addon_options, product_addon_groups, combos, combo_components,
--     inventory_balances, inventory_movements) sem criar dados paralelos.
--   * NUNCA cria movimentacoes de estoque, vendas ou registros financeiros.
--   * NUNCA libera a loja ao cliente nem marca onboarding_completed / status =
--     'completed' automaticamente (Etapa 08 e exclusiva de entrega final).
--   * Toda leitura e escrita exige assert_platform_admin ativo e grava trilha
--     imutavel em store_implementation_homologation_runs,
--     store_implementation_history e platform_audit_logs.
--   * NAO executar automaticamente em producao sem revisao previa.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. METADADOS DE HOMOLOGACAO EM store_implementations
-- ----------------------------------------------------------------------------

ALTER TABLE public.store_implementations
  ADD COLUMN IF NOT EXISTS homologation_status text NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS homologation_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS homologation_notes text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS homologation_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS homologation_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS homologation_approved_by uuid REFERENCES public.platform_admins(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS homologation_approved_by_email text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS homologation_approved_by_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS homologation_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS homologation_updated_by uuid REFERENCES public.platform_admins(id) ON DELETE SET NULL;

ALTER TABLE public.store_implementations
  DROP CONSTRAINT IF EXISTS chk_store_impl_homologation_status,
  DROP CONSTRAINT IF EXISTS chk_store_impl_homologation_summary_obj,
  DROP CONSTRAINT IF EXISTS chk_store_impl_homologation_notes_len;

ALTER TABLE public.store_implementations
  ADD CONSTRAINT chk_store_impl_homologation_status CHECK (
    homologation_status IN ('not_started', 'in_progress', 'attention_required', 'approved')
  ),
  ADD CONSTRAINT chk_store_impl_homologation_summary_obj CHECK (
    jsonb_typeof(homologation_summary) = 'object'
  ),
  ADD CONSTRAINT chk_store_impl_homologation_notes_len CHECK (
    char_length(homologation_notes) <= 2000
  );

COMMENT ON COLUMN public.store_implementations.homologation_status IS
  'Estado da revisao e homologacao tecnica antes da entrega final: not_started, in_progress, attention_required ou approved.';

-- ----------------------------------------------------------------------------
-- 2. ANOTACOES POR ITEM DO CHECKLIST E HISTORICO IMUTAVEL DE HOMOLOGACOES
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.store_implementation_homologation_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  implementation_id uuid NOT NULL REFERENCES public.store_implementations(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  check_key text NOT NULL
    CONSTRAINT chk_store_impl_homolog_item_key_len CHECK (char_length(btrim(check_key)) BETWEEN 3 AND 80),
  manual_attention boolean NOT NULL DEFAULT false,
  observation text NOT NULL DEFAULT ''
    CONSTRAINT chk_store_impl_homolog_item_obs_len CHECK (char_length(observation) <= 600),
  updated_by uuid REFERENCES public.platform_admins(id) ON DELETE SET NULL,
  updated_by_email text NOT NULL DEFAULT '',
  updated_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_store_impl_homolog_item UNIQUE (implementation_id, check_key)
);

COMMENT ON TABLE public.store_implementation_homologation_items IS
  'Observacoes e sinalizacoes administrativas de revisao por item do checklist de homologacao.';

CREATE INDEX IF NOT EXISTS idx_store_impl_homolog_items_impl
  ON public.store_implementation_homologation_items (implementation_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.store_implementation_homologation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  implementation_id uuid NOT NULL REFERENCES public.store_implementations(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  action text NOT NULL
    CONSTRAINT chk_store_impl_homolog_run_action CHECK (action IN ('approve', 'request_adjustments')),
  result text NOT NULL
    CONSTRAINT chk_store_impl_homolog_run_result CHECK (result IN ('approved', 'changes_requested')),
  actor_admin_id uuid REFERENCES public.platform_admins(id) ON DELETE SET NULL,
  actor_admin_email text NOT NULL DEFAULT '',
  actor_admin_name text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT ''
    CONSTRAINT chk_store_impl_homolog_run_notes_len CHECK (char_length(notes) <= 2000),
  summary jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT chk_store_impl_homolog_run_summary_obj CHECK (jsonb_typeof(summary) = 'object'),
  items_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb
    CONSTRAINT chk_store_impl_homolog_run_items_arr CHECK (jsonb_typeof(items_snapshot) = 'array'),
  client_asset_report jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT chk_store_impl_homolog_run_asset_obj CHECK (jsonb_typeof(client_asset_report) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.store_implementation_homologation_runs IS
  'Historico append-only e imutavel de todas as homologacoes concluidas e solicitacoes de ajuste.';

CREATE INDEX IF NOT EXISTS idx_store_impl_homolog_runs_impl_created
  ON public.store_implementation_homologation_runs (implementation_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_store_impl_homologation_run_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Registros em store_implementation_homologation_runs sao imutaveis e nao podem ser alterados ou excluidos.';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_store_impl_homologation_run_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_store_impl_homolog_runs_immutable ON public.store_implementation_homologation_runs;
CREATE TRIGGER trg_store_impl_homolog_runs_immutable
  BEFORE UPDATE OR DELETE ON public.store_implementation_homologation_runs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_store_impl_homologation_run_mutation();

-- RLS estrito (acesso somente por admins da plataforma; escrita exclusiva via RPCs SECURITY DEFINER)
ALTER TABLE public.store_implementation_homologation_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_implementation_homologation_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.store_implementation_homologation_items,
  public.store_implementation_homologation_runs
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE
  public.store_implementation_homologation_items,
  public.store_implementation_homologation_runs
TO authenticated;

DROP POLICY IF EXISTS store_impl_homolog_items_admin_select ON public.store_implementation_homologation_items;
CREATE POLICY store_impl_homolog_items_admin_select
  ON public.store_implementation_homologation_items
  FOR SELECT
  TO authenticated
  USING (public.is_platform_admin(ARRAY['super_admin', 'support', 'finance']));

DROP POLICY IF EXISTS store_impl_homolog_runs_admin_select ON public.store_implementation_homologation_runs;
CREATE POLICY store_impl_homolog_runs_admin_select
  ON public.store_implementation_homologation_runs
  FOR SELECT
  TO authenticated
  USING (public.is_platform_admin(ARRAY['super_admin', 'support', 'finance']));

-- Expande eventos imutaveis do historico geral preservando integralmente Etapas 02-06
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
      'branding_status_updated',
      'stock_cost_revalued',
      'homologation_evaluated',
      'homologation_item_updated',
      'homologation_approved',
      'homologation_changes_requested'
    )
  );

-- ----------------------------------------------------------------------------
-- 3. MOTOR DETERMINISTICO DE VERIFICACAO REAL DO CHECKLIST (AREAS A-F)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._evaluate_store_implementation_homologation(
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
  v_shop public.shop_settings%ROWTYPE;
  v_has_shop boolean := false;
  v_dm public.digital_menu_settings%ROWTYPE;
  v_has_dm boolean := false;
  v_segment text := 'lanchonete';
  v_billing_active boolean := false;

  -- Area A vars
  v_store_name text := '';
  v_phone_digits text := '';
  v_opening_lower text := '';
  v_is_default_hours boolean := false;

  -- Area B vars
  v_total_categories integer := 0;
  v_active_categories integer := 0;
  v_total_products integer := 0;
  v_active_products integer := 0;
  v_invalid_price_products integer := 0;
  v_unmapped_or_inactive_cat_products integer := 0;
  v_total_combos integer := 0;
  v_active_combos integer := 0;
  v_invalid_combos integer := 0;
  v_adega_broken_combos integer := 0;
  v_catalog_images_count integer := 0;
  v_invalid_catalog_media integer := 0;

  -- Area C vars
  v_tracked_products integer := 0;
  v_configured_tracked_products integer := 0;
  v_negative_unallowed_balances integer := 0;
  v_lanchonete_stock_rows integer := 0;

  -- Area D vars
  v_logo_url text := '';
  v_logo_path text := '';
  v_banner_url text := '';
  v_banner_path text := '';
  v_active_promo_count integer := 0;
  v_invalid_branding_paths integer := 0;
  v_sections_valid boolean := false;

  -- Area E vars
  v_effective_slug text := '';
  v_slug_collision boolean := false;
  v_renderable_products integer := 0;
  v_renderable_combos integer := 0;
  v_name_mismatch boolean := false;

  -- Area F vars
  v_cross_tenant_issues integer := 0;
  v_bad_storage_paths integer := 0;

  -- Aggregation
  v_raw_checks jsonb := '[]'::jsonb;
  v_merged_checks jsonb := '[]'::jsonb;
  v_total_count integer := 0;
  v_approved_count integer := 0;
  v_pending_count integer := 0;
  v_attention_count integer := 0;
  v_not_applicable_count integer := 0;
  v_applicable_count integer := 0;
  v_percent integer := 0;
  v_ready boolean := false;
  v_blockers jsonb := '[]'::jsonb;
  v_promo_probe_urls jsonb := '[]'::jsonb;
  v_catalog_probe_urls jsonb := '[]'::jsonb;
BEGIN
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

  v_segment := public.normalize_tenant_segment(v_tenant.business_segment);
  v_billing_active := public.is_tenant_billing_active(v_tenant.id);

  SELECT * INTO v_shop FROM public.shop_settings WHERE tenant_id = v_tenant.id;
  v_has_shop := FOUND;

  SELECT * INTO v_dm FROM public.digital_menu_settings WHERE tenant_id = v_tenant.id;
  v_has_dm := FOUND;

  -- ---- Area A computations ----
  v_store_name := btrim(coalesce(
    nullif(btrim(v_dm.store_name), ''),
    nullif(btrim(v_shop.establishment_name), ''),
    v_tenant.name,
    ''
  ));
  v_phone_digits := regexp_replace(coalesce(v_dm.phone_whatsapp, ''), '\D', '', 'g');
  v_opening_lower := lower(btrim(coalesce(v_dm.opening_hours, '')));
  v_is_default_hours := v_opening_lower IN (
    'consulte nosso horario de funcionamento',
    'consulte nosso horário de funcionamento'
  );

  -- ---- Area B computations ----
  SELECT count(*)::int, count(*) FILTER (WHERE active = true)::int
  INTO v_total_categories, v_active_categories
  FROM public.product_categories
  WHERE tenant_id = v_tenant.id;

  SELECT
    count(*)::int,
    count(*) FILTER (WHERE active = true)::int,
    count(*) FILTER (
      WHERE active = true
        AND (coalesce(btrim(name), '') = '' OR unit_price IS NULL OR unit_price <= 0)
    )::int
  INTO v_total_products, v_active_products, v_invalid_price_products
  FROM public.products
  WHERE tenant_id = v_tenant.id;

  SELECT count(*)::int
  INTO v_unmapped_or_inactive_cat_products
  FROM public.products p
  LEFT JOIN public.product_categories pc
    ON pc.tenant_id = v_tenant.id
   AND lower(btrim(pc.name)) = lower(btrim(coalesce(p.category, '')))
  WHERE p.tenant_id = v_tenant.id
    AND p.active = true
    AND (
      btrim(coalesce(p.category, '')) = ''
      OR pc.id IS NULL
      OR pc.active IS DISTINCT FROM true
    );

  SELECT
    count(*)::int,
    count(*) FILTER (WHERE active = true)::int,
    count(*) FILTER (
      WHERE active = true
        AND (
          coalesce(btrim(name), '') = ''
          OR sale_price IS NULL
          OR sale_price <= 0
          OR CASE WHEN jsonb_typeof(items) = 'array' THEN jsonb_array_length(items) = 0 ELSE true END
        )
    )::int
  INTO v_total_combos, v_active_combos, v_invalid_combos
  FROM public.combos
  WHERE tenant_id = v_tenant.id;

  IF v_segment = 'adega' THEN
    SELECT count(*)::int
    INTO v_adega_broken_combos
    FROM public.combos c
    WHERE c.tenant_id = v_tenant.id
      AND c.active = true
      AND (
        NOT EXISTS (
          SELECT 1
          FROM public.combo_components cc
          WHERE cc.tenant_id = v_tenant.id
            AND cc.combo_id = c.id
        )
        OR EXISTS (
          SELECT 1
          FROM public.combo_components cc
          LEFT JOIN public.products p
            ON p.id = cc.product_id
           AND p.tenant_id = v_tenant.id
          WHERE cc.tenant_id = v_tenant.id
            AND cc.combo_id = c.id
            AND (p.id IS NULL OR p.active IS DISTINCT FROM true OR cc.base_quantity <= 0)
        )
      );
  END IF;

  SELECT
    (
      (SELECT count(*)::int FROM public.products p WHERE p.tenant_id = v_tenant.id AND p.active = true AND btrim(coalesce(p.image_url, '')) <> '')
      + (SELECT count(*)::int FROM public.combos c WHERE c.tenant_id = v_tenant.id AND c.active = true AND btrim(coalesce(c.image_url, '')) <> '')
    ),
    (
      (
        SELECT count(*)::int
        FROM public.products p
        WHERE p.tenant_id = v_tenant.id
          AND (
            (btrim(coalesce(p.image_url, '')) <> '' AND btrim(p.image_url) !~* '^https?://')
            OR (btrim(coalesce(p.image_path, '')) <> '' AND btrim(p.image_path) !~ ('^tenants/' || v_tenant.id::text || '/products/'))
          )
      )
      + (
        SELECT count(*)::int
        FROM public.combos c
        WHERE c.tenant_id = v_tenant.id
          AND (
            (btrim(coalesce(c.image_url, '')) <> '' AND btrim(c.image_url) !~* '^https?://')
            OR (btrim(coalesce(c.image_path, '')) <> '' AND btrim(c.image_path) !~ ('^tenants/' || v_tenant.id::text || '/combos/'))
          )
      )
    )
  INTO v_catalog_images_count, v_invalid_catalog_media;

  -- ---- Area C computations ----
  IF v_segment = 'adega' THEN
    SELECT count(*)::int
    INTO v_tracked_products
    FROM public.products p
    WHERE p.tenant_id = v_tenant.id
      AND p.active = true
      AND coalesce(p.track_stock, true) = true;

    SELECT count(*)::int
    INTO v_configured_tracked_products
    FROM public.products p
    WHERE p.tenant_id = v_tenant.id
      AND p.active = true
      AND coalesce(p.track_stock, true) = true
      AND EXISTS (
        SELECT 1 FROM public.inventory_balances ib
        WHERE ib.tenant_id = v_tenant.id AND ib.product_id = p.id
      );

    SELECT count(*)::int
    INTO v_negative_unallowed_balances
    FROM public.inventory_balances ib
    JOIN public.products p ON p.id = ib.product_id AND p.tenant_id = ib.tenant_id
    WHERE ib.tenant_id = v_tenant.id
      AND coalesce(p.track_stock, true) = true
      AND coalesce(ib.allow_negative_stock, false) = false
      AND coalesce(ib.available_qty, 0) < 0;
  ELSE
    SELECT
      (SELECT count(*)::int FROM public.inventory_balances ib WHERE ib.tenant_id = v_tenant.id)
      + (SELECT count(*)::int FROM public.inventory_movements im WHERE im.tenant_id = v_tenant.id)
    INTO v_lanchonete_stock_rows;
  END IF;

  -- ---- Area D computations ----
  v_logo_url := btrim(coalesce(v_dm.logo_url, ''));
  v_logo_path := btrim(coalesce(v_dm.logo_path, ''));
  v_banner_url := btrim(coalesce(v_dm.banner_url, ''));
  v_banner_path := btrim(coalesce(v_dm.banner_path, ''));

  SELECT count(*)::int
  INTO v_active_promo_count
  FROM public.digital_menu_promo_banners pb
  WHERE pb.tenant_id = v_tenant.id
    AND pb.is_active = true
    AND btrim(coalesce(pb.image_url, '')) <> '';

  SELECT count(*)::int
  INTO v_invalid_branding_paths
  FROM public.digital_menu_promo_banners pb
  WHERE pb.tenant_id = v_tenant.id
    AND (
      (btrim(coalesce(pb.image_url, '')) <> '' AND btrim(pb.image_url) !~* '^https?://')
      OR (btrim(coalesce(pb.image_path, '')) <> '' AND btrim(pb.image_path) !~ ('^tenants/' || v_tenant.id::text || '/branding/banner/'))
      OR (pb.click_action = 'product' AND (pb.target_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.products pr WHERE pr.id = pb.target_id AND pr.tenant_id = v_tenant.id)))
      OR (pb.click_action = 'combo' AND (pb.target_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.combos cb WHERE cb.id = pb.target_id AND cb.tenant_id = v_tenant.id)))
    );

  IF v_logo_path <> '' AND v_logo_path !~ ('^tenants/' || v_tenant.id::text || '/branding/logo/') THEN
    v_invalid_branding_paths := v_invalid_branding_paths + 1;
  END IF;
  IF v_banner_path <> '' AND v_banner_path !~ ('^tenants/' || v_tenant.id::text || '/branding/banner/') THEN
    v_invalid_branding_paths := v_invalid_branding_paths + 1;
  END IF;

  v_sections_valid := (
    v_has_dm
    AND v_dm.home_sections_order IS NOT NULL
    AND jsonb_typeof(v_dm.home_sections_order) = 'array'
    AND jsonb_array_length(v_dm.home_sections_order) > 0
  );

  -- ---- Area E computations ----
  v_effective_slug := lower(btrim(coalesce(nullif(btrim(v_dm.slug), ''), v_tenant.slug, '')));

  SELECT EXISTS (
    SELECT 1
    FROM public.digital_menu_settings d2
    WHERE lower(btrim(d2.slug)) = v_effective_slug
      AND d2.tenant_id <> v_tenant.id
  )
  INTO v_slug_collision;

  SELECT count(*)::int
  INTO v_renderable_products
  FROM public.products p
  LEFT JOIN public.product_categories pc
    ON pc.tenant_id = v_tenant.id
   AND lower(btrim(pc.name)) = lower(btrim(p.category))
  WHERE p.tenant_id = v_tenant.id
    AND p.active = true
    AND (pc.id IS NULL OR pc.active = true);

  SELECT count(*)::int
  INTO v_renderable_combos
  FROM public.combos c
  WHERE c.tenant_id = v_tenant.id
    AND c.active = true;

  v_name_mismatch := (
    v_has_dm
    AND coalesce(nullif(btrim(v_dm.store_name), ''), '') <> ''
    AND lower(btrim(v_dm.store_name)) <> lower(btrim(v_tenant.name))
  );

  -- ---- Area F computations ----
  SELECT (
    -- Cross-tenant links em combo_components ou product_addon_groups ou inventory_balances
    (
      SELECT count(*)::int
      FROM public.combo_components cc
      JOIN public.products p ON p.id = cc.product_id
      WHERE cc.tenant_id = v_tenant.id
        AND p.tenant_id <> v_tenant.id
    )
    + (
      SELECT count(*)::int
      FROM public.product_addon_groups pag
      JOIN public.addon_groups ag ON ag.id = pag.group_id
      WHERE pag.tenant_id = v_tenant.id
        AND ag.tenant_id <> v_tenant.id
    )
    + (
      SELECT count(*)::int
      FROM public.inventory_balances ib
      JOIN public.products p ON p.id = ib.product_id
      WHERE ib.tenant_id = v_tenant.id
        AND p.tenant_id <> v_tenant.id
    )
  )
  INTO v_cross_tenant_issues;

  v_bad_storage_paths := v_invalid_catalog_media + v_invalid_branding_paths;

  -- ---- Build 20 checks across Sections A-F ----
  v_raw_checks := jsonb_build_array(
    -- SECTION A: Dados do estabelecimento
    jsonb_build_object(
      'key', 'store_identity_and_contact',
      'section', 'A',
      'sectionTitle', 'Dados do estabelecimento',
      'title', 'Nome comercial, responsável e WhatsApp',
      'description', 'Verifica se o nome real da loja (sem placeholder), responsável, e-mail e WhatsApp com DDD estão preenchidos.',
      'autoStatus', CASE
        WHEN char_length(v_store_name) >= 2
          AND lower(v_store_name) <> 'meu estabelecimento'
          AND char_length(btrim(coalesce(v_impl.responsible_name, ''))) >= 2
          AND position('@' IN coalesce(v_impl.registered_email, '')) > 1
          AND char_length(v_phone_digits) >= 10
        THEN 'approved'
        ELSE 'pending'
      END,
      'evidence', format(
        'Loja: "%s" · Responsável: %s · WhatsApp: %s',
        coalesce(nullif(v_store_name, ''), 'não definido'),
        coalesce(nullif(btrim(v_impl.responsible_name), ''), 'pendente'),
        CASE WHEN char_length(v_phone_digits) >= 10 THEN v_dm.phone_whatsapp ELSE 'incompleto' END
      ),
      'remediationHint', 'Atualize o nome comercial, responsável ou WhatsApp em "Configurar dados da loja" (Etapa 03).'
    ),
    jsonb_build_object(
      'key', 'store_address_and_hours',
      'section', 'A',
      'sectionTitle', 'Dados do estabelecimento',
      'title', 'Endereço e horário de funcionamento',
      'description', 'Confere se o endereço completo e os dias/horários reais de atendimento foram configurados sem texto padrão.',
      'autoStatus', CASE
        WHEN v_has_dm
          AND char_length(btrim(coalesce(v_dm.address, ''))) >= 5
          AND char_length(btrim(coalesce(v_dm.opening_hours, ''))) >= 4
          AND NOT v_is_default_hours
        THEN 'approved'
        ELSE 'pending'
      END,
      'evidence', format(
        'Endereço: %s · Horário: %s',
        CASE WHEN char_length(btrim(coalesce(v_dm.address, ''))) >= 5 THEN left(btrim(v_dm.address), 60) ELSE 'pendente' END,
        CASE WHEN char_length(btrim(coalesce(v_dm.opening_hours, ''))) >= 4 AND NOT v_is_default_hours THEN left(btrim(v_dm.opening_hours), 50) ELSE 'pendente ou padrão' END
      ),
      'remediationHint', 'Preencha endereço completo e horário real de funcionamento na Etapa 03.'
    ),
    jsonb_build_object(
      'key', 'store_fulfillment_and_settings',
      'section', 'A',
      'sectionTitle', 'Dados do estabelecimento',
      'title', 'Modalidade de atendimento e parâmetros do sistema',
      'description', 'Valida registros reais em shop_settings e digital_menu_settings e ao menos uma modalidade (Entrega ou Retirada) ativa.',
      'autoStatus', CASE
        WHEN v_has_shop
          AND v_has_dm
          AND (coalesce(v_dm.accepts_delivery, false) OR coalesce(v_dm.accepts_pickup, false))
          AND coalesce(v_dm.delivery_fee, 0) >= 0
          AND coalesce(v_dm.minimum_order_amount, 0) >= 0
        THEN 'approved'
        ELSE 'pending'
      END,
      'evidence', format(
        'shop_settings: %s · digital_menu_settings: %s · Entrega: %s · Retirada: %s',
        CASE WHEN v_has_shop THEN 'OK' ELSE 'ausente' END,
        CASE WHEN v_has_dm THEN 'OK' ELSE 'ausente' END,
        CASE WHEN coalesce(v_dm.accepts_delivery, false) THEN 'Sim' ELSE 'Não' END,
        CASE WHEN coalesce(v_dm.accepts_pickup, false) THEN 'Sim' ELSE 'Não' END
      ),
      'remediationHint', 'Salve os parâmetros operacionais e ative Entrega ou Retirada na Etapa 03.'
    ),
    jsonb_build_object(
      'key', 'store_data_stage_status',
      'section', 'A',
      'sectionTitle', 'Dados do estabelecimento',
      'title', 'Validação da Etapa 03 (Dados da loja)',
      'description', 'Confirma que o status cadastral da loja foi consolidado como configurado sem pendência aberta.',
      'autoStatus', CASE
        WHEN v_impl.store_data_status = 'configured' THEN 'approved'
        WHEN v_impl.store_data_status = 'pending_review' THEN 'attention'
        ELSE 'pending'
      END,
      'evidence', format(
        'Status Etapa 03: %s%s',
        v_impl.store_data_status,
        CASE WHEN btrim(coalesce(v_impl.store_data_review_note, '')) <> '' THEN ' · Nota: ' || left(v_impl.store_data_review_note, 90) ELSE '' END
      ),
      'remediationHint', 'Finalize e salve os dados da loja como "Dados configurados" na Etapa 03.'
    ),

    -- SECTION B: Catálogo
    jsonb_build_object(
      'key', 'catalog_active_categories',
      'section', 'B',
      'sectionTitle', 'Catálogo',
      'title', 'Categorias ativas cadastradas',
      'description', 'Verifica se existe pelo menos uma categoria ativa em product_categories para organizar o cardápio.',
      'autoStatus', CASE WHEN v_active_categories > 0 THEN 'approved' ELSE 'pending' END,
      'evidence', format('%s categoria(s) ativa(s) de %s total', v_active_categories, v_total_categories),
      'remediationHint', 'Cadastre ou ative ao menos uma categoria em "Produtos e Cardápio" (Etapa 04).'
    ),
    jsonb_build_object(
      'key', 'catalog_active_products',
      'section', 'B',
      'sectionTitle', 'Catálogo',
      'title', 'Produtos ativos com preços válidos',
      'description', 'Verifica se há produtos ativos no estabelecimento e se todos possuem nome e preço de venda maior que zero.',
      'autoStatus', CASE
        WHEN v_active_products = 0 THEN 'pending'
        WHEN v_invalid_price_products > 0 THEN 'attention'
        ELSE 'approved'
      END,
      'evidence', format(
        '%s produto(s) ativo(s) de %s total · %s com preço/nome inválido',
        v_active_products, v_total_products, v_invalid_price_products
      ),
      'remediationHint', 'Cadastre produtos ativos com preço unitário positivo na Etapa 04.'
    ),
    jsonb_build_object(
      'key', 'catalog_category_integrity',
      'section', 'B',
      'sectionTitle', 'Catálogo',
      'title', 'Vínculo consistente entre produtos e categorias',
      'description', 'Garante que todos os produtos ativos pertencem a categorias existentes e ativas (sem itens órfãos ou ocultos no Cardápio Digital).',
      'autoStatus', CASE
        WHEN v_active_products = 0 THEN 'pending'
        WHEN v_unmapped_or_inactive_cat_products > 0 THEN 'attention'
        ELSE 'approved'
      END,
      'evidence', CASE
        WHEN v_active_products = 0 THEN 'Aguardando cadastro de produtos ativos.'
        WHEN v_unmapped_or_inactive_cat_products > 0 THEN format('%s produto(s) ativo(s) com categoria ausente ou inativa.', v_unmapped_or_inactive_cat_products)
        ELSE '100% dos produtos ativos vinculados a categorias ativas.'
      END,
      'remediationHint', 'Associe os produtos com alerta a uma categoria ativa na Etapa 04.'
    ),
    jsonb_build_object(
      'key', 'catalog_combos_integrity',
      'section', 'B',
      'sectionTitle', 'Catálogo',
      'title', 'Combos promocionais e composição',
      'description', 'Valida combos ativos quando o estabelecimento utiliza combos (preço positivo e componentes reais na Adega).',
      'autoStatus', CASE
        WHEN v_total_combos = 0 THEN 'not_applicable'
        WHEN v_active_combos = 0 THEN 'pending'
        WHEN v_invalid_combos > 0 OR v_adega_broken_combos > 0 THEN 'attention'
        ELSE 'approved'
      END,
      'evidence', CASE
        WHEN v_total_combos = 0 THEN 'Loja não utiliza combos no catálogo inicial (opcional).'
        ELSE format(
          '%s combo(s) ativo(s) de %s · %s inválido(s) · %s sem componente válido (Adega)',
          v_active_combos, v_total_combos, v_invalid_combos, v_adega_broken_combos
        )
      END,
      'remediationHint', 'Corrija preço/itens dos combos ativos ou os componentes vinculados na Etapa 04.'
    ),
    jsonb_build_object(
      'key', 'catalog_media_urls',
      'section', 'B',
      'sectionTitle', 'Catálogo',
      'title', 'Imagens e caminhos do catálogo',
      'description', 'Verifica se todas as imagens de produtos e combos usam URLs HTTP/HTTPS válidas e caminhos do próprio estabelecimento.',
      'autoStatus', CASE
        WHEN v_invalid_catalog_media > 0 THEN 'attention'
        ELSE 'approved'
      END,
      'evidence', CASE
        WHEN v_invalid_catalog_media > 0 THEN format('%s imagem(ns) do catálogo com URL ou caminho inválido.', v_invalid_catalog_media)
        WHEN v_catalog_images_count > 0 THEN format('%s imagem(ns) do catálogo com URLs e caminhos íntegros.', v_catalog_images_count)
        ELSE 'Nenhuma foto cadastrada nos itens do catálogo; nenhuma URL quebrada no banco.'
      END,
      'remediationHint', 'Reenvie as imagens com erro pela Etapa 04 para gerar URLs válidas do Storage.'
    ),

    -- SECTION C: Estoque (Isolamento de Segmento)
    jsonb_build_object(
      'key', 'stock_adega_balances',
      'section', 'C',
      'sectionTitle', 'Estoque',
      'title', 'Estoque inicial quantitativo (Adega)',
      'description', 'Para Adega, confirma que todos os produtos com controle de estoque possuem saldo inicial registrado e etapa concluída. Para Lanchonete, não aplicável.',
      'autoStatus', CASE
        WHEN v_segment <> 'adega' THEN 'not_applicable'
        WHEN v_impl.stock_status = 'pending_review' THEN 'attention'
        WHEN v_active_products = 0 THEN 'pending'
        WHEN v_tracked_products = 0 AND v_impl.stock_status = 'configured' THEN 'approved'
        WHEN v_configured_tracked_products >= v_tracked_products AND v_impl.stock_status = 'configured' THEN 'approved'
        ELSE 'pending'
      END,
      'evidence', CASE
        WHEN v_segment <> 'adega' THEN 'Segmento Lanchonete: controle quantitativo em inventory_balances não se aplica.'
        ELSE format(
          'Segmento Adega · %s de %s produto(s) controlados com saldo · Status Etapa 05: %s',
          v_configured_tracked_products, v_tracked_products, v_impl.stock_status
        )
      END,
      'remediationHint', 'Informe os saldos iniciais dos produtos da Adega na Etapa 05.'
    ),
    jsonb_build_object(
      'key', 'stock_catalog_consistency',
      'section', 'C',
      'sectionTitle', 'Estoque',
      'title', 'Consistência entre catálogo e estoque',
      'description', 'Confere ausência de saldos negativos indevidos (Adega) ou pendências de disponibilidade (Lanchonete), sem gravar movimentações.',
      'autoStatus', CASE
        WHEN v_impl.stock_status = 'pending_review' THEN 'attention'
        WHEN v_segment = 'adega' AND v_negative_unallowed_balances > 0 THEN 'attention'
        WHEN v_segment <> 'adega' AND v_lanchonete_stock_rows > 0 THEN 'attention'
        WHEN v_active_products = 0 THEN 'pending'
        WHEN v_segment <> 'adega' AND v_impl.stock_status NOT IN ('configured', 'in_progress') THEN 'approved'
        ELSE 'approved'
      END,
      'evidence', CASE
        WHEN v_impl.stock_status = 'pending_review' THEN format('Pendência de estoque aberta: %s', left(coalesce(v_impl.stock_review_note, ''), 100))
        WHEN v_segment = 'adega' THEN format('Saldos negativos bloqueados: %s · Status estoque: %s', v_negative_unallowed_balances, v_impl.stock_status)
        WHEN v_lanchonete_stock_rows > 0 THEN format('Alerta de isolamento: %s registro(s) quantitativo(s) encontrados em Lanchonete.', v_lanchonete_stock_rows)
        ELSE format('Lanchonete com %s produto(s) ativo(s) por disponibilidade e zero tabelas quantitativas de Adega.', v_active_products)
      END,
      'remediationHint', 'Revise saldos negativos ou pendências registradas na Etapa 05.'
    ),

    -- SECTION D: Identidade visual
    jsonb_build_object(
      'key', 'branding_logo_configured',
      'section', 'D',
      'sectionTitle', 'Identidade visual',
      'title', 'Logotipo do estabelecimento',
      'description', 'Verifica se o logotipo foi enviado e está salvo com URL pública e caminho no bucket mgw-cardapios do tenant.',
      'autoStatus', CASE
        WHEN v_logo_url = '' THEN 'pending'
        WHEN v_logo_url !~* '^https?://' OR (v_logo_path <> '' AND v_logo_path !~ ('^tenants/' || v_tenant.id::text || '/branding/logo/')) THEN 'attention'
        ELSE 'approved'
      END,
      'evidence', CASE
        WHEN v_logo_url = '' THEN 'Logotipo não enviado (exibindo monograma).'
        ELSE format('Logotipo configurado (%s)', coalesce(nullif(v_logo_path, ''), 'URL legada'))
      END,
      'remediationHint', 'Envie o logotipo da loja em "Identidade Visual e Cardápio" (Etapa 06).'
    ),
    jsonb_build_object(
      'key', 'branding_banner_configured',
      'section', 'D',
      'sectionTitle', 'Identidade visual',
      'title', 'Banner principal ou carrossel promocional',
      'description', 'Confirma presença de banner principal (banner_url) ou ao menos um banner promocional ativo no Storage do estabelecimento.',
      'autoStatus', CASE
        WHEN v_invalid_branding_paths > 0 THEN 'attention'
        WHEN v_banner_url = '' AND v_active_promo_count = 0 THEN 'pending'
        WHEN v_banner_url <> '' AND v_banner_url !~* '^https?://' THEN 'attention'
        ELSE 'approved'
      END,
      'evidence', format(
        'Banner principal: %s · Banners promocionais ativos: %s',
        CASE WHEN v_banner_url <> '' THEN 'Configurado' ELSE 'Ausente' END,
        v_active_promo_count
      ),
      'remediationHint', 'Adicione o banner principal ou um banner promocional ativo na Etapa 06.'
    ),
    jsonb_build_object(
      'key', 'branding_presentation_and_status',
      'section', 'D',
      'sectionTitle', 'Identidade visual',
      'title', 'Apresentação visual e validação da Etapa 06',
      'description', 'Verifica ordem das seções da home, descrição/nome de vitrine e confirmação da Etapa 06 como configurada.',
      'autoStatus', CASE
        WHEN v_impl.branding_status = 'pending_review' THEN 'attention'
        WHEN v_impl.branding_status = 'configured' AND v_sections_valid THEN 'approved'
        ELSE 'pending'
      END,
      'evidence', format(
        'Status Etapa 06: %s · Seções da home: %s',
        v_impl.branding_status,
        CASE WHEN v_sections_valid THEN 'válidas' ELSE 'pendentes' END
      ),
      'remediationHint', 'Confirme a identidade visual como "Identidade configurada" na Etapa 06.'
    ),

    -- SECTION E: Cardápio Digital
    jsonb_build_object(
      'key', 'digital_menu_slug_and_uniqueness',
      'section', 'E',
      'sectionTitle', 'Cardápio Digital',
      'title', 'Endereço público (/cardapio/slug) válido e único',
      'description', 'Garante que o slug do Cardápio Digital respeita o padrão de URL e não colide com nenhum outro estabelecimento.',
      'autoStatus', CASE
        WHEN v_slug_collision THEN 'attention'
        WHEN v_has_dm AND v_effective_slug ~ '^[a-z0-9][a-z0-9_-]{1,62}$' THEN 'approved'
        ELSE 'pending'
      END,
      'evidence', CASE
        WHEN v_slug_collision THEN format('Conflito de slug detectado para /cardapio/%s.', v_effective_slug)
        ELSE format('/cardapio/%s', coalesce(nullif(v_effective_slug, ''), 'indefinido'))
      END,
      'remediationHint', 'Defina um slug válido e exclusivo na Etapa 06.'
    ),
    jsonb_build_object(
      'key', 'digital_menu_public_availability',
      'section', 'E',
      'sectionTitle', 'Cardápio Digital',
      'title', 'Disponibilidade pública para clientes finais',
      'description', 'Verifica os pré-requisitos reais da RPC get_public_digital_menu: cardápio ativo, estabelecimento ativo e assinatura/isenção liberada.',
      'autoStatus', CASE
        WHEN v_has_dm AND v_dm.is_active = true AND v_tenant.status = 'active' AND v_billing_active THEN 'approved'
        WHEN v_tenant.status <> 'active' OR NOT v_billing_active THEN 'attention'
        ELSE 'pending'
      END,
      'evidence', format(
        'Cardápio ativo: %s · Tenant: %s · Faturamento ativo: %s',
        CASE WHEN coalesce(v_dm.is_active, false) THEN 'Sim' ELSE 'Não' END,
        v_tenant.status,
        CASE WHEN v_billing_active THEN 'Sim' ELSE 'Bloqueado' END
      ),
      'remediationHint', 'Ative o Cardápio Digital na Etapa 06 e confirme o status/assinatura do estabelecimento.'
    ),
    jsonb_build_object(
      'key', 'digital_menu_renderable_catalog',
      'section', 'E',
      'sectionTitle', 'Cardápio Digital',
      'title', 'Carregamento real de categorias, produtos e combos',
      'description', 'Confere exatamente quantos itens serão exibidos pela consulta pública get_public_digital_menu(slug).',
      'autoStatus', CASE
        WHEN v_active_categories > 0 AND v_renderable_products > 0 THEN 'approved'
        ELSE 'pending'
      END,
      'evidence', format(
        '%s categoria(s) ativa(s) · %s produto(s) visível(is) · %s combo(s) ativo(s)',
        v_active_categories, v_renderable_products, v_renderable_combos
      ),
      'remediationHint', 'Garanta ao menos 1 categoria ativa e 1 produto ativo no catálogo.'
    ),
    jsonb_build_object(
      'key', 'digital_menu_commercial_consistency',
      'section', 'E',
      'sectionTitle', 'Cardápio Digital',
      'title', 'Consistência de nome, contato, endereço e taxas',
      'description', 'Detecta divergências entre o nome comercial do estabelecimento (tenants) e o título público exibido no Cardápio Digital.',
      'autoStatus', CASE
        WHEN NOT v_has_dm THEN 'pending'
        WHEN v_name_mismatch THEN 'attention'
        WHEN char_length(v_phone_digits) < 10 OR char_length(btrim(coalesce(v_dm.address, ''))) < 5 THEN 'pending'
        ELSE 'approved'
      END,
      'evidence', CASE
        WHEN v_name_mismatch THEN format(
          'Divergência de nome: tenants="%s" vs digital_menu="%s".',
          v_tenant.name, v_dm.store_name
        )
        ELSE format(
          'Nome alinhado ("%s") · Taxa entrega: R$ %s · Pedido mínimo: R$ %s',
          coalesce(nullif(v_dm.store_name, ''), v_tenant.name),
          to_char(coalesce(v_dm.delivery_fee, 0), 'FM999990D00'),
          to_char(coalesce(v_dm.minimum_order_amount, 0), 'FM999990D00')
        )
      END,
      'remediationHint', 'Sincronize o nome comercial na Etapa 03 caso tenha editado apenas na Etapa 06.'
    ),

    -- SECTION F: Segurança e isolamento
    jsonb_build_object(
      'key', 'security_tenant_ownership',
      'section', 'F',
      'sectionTitle', 'Segurança e isolamento',
      'title', 'Isolamento multi-tenant e Storage exclusivo',
      'description', 'Valida que categorias, produtos, combos, estoque e arquivos em mgw-cardapios pertencem exclusivamente ao tenant_id desta loja.',
      'autoStatus', CASE
        WHEN v_cross_tenant_issues > 0 OR v_bad_storage_paths > 0 THEN 'attention'
        ELSE 'approved'
      END,
      'evidence', CASE
        WHEN v_cross_tenant_issues > 0 OR v_bad_storage_paths > 0 THEN format(
          'Inconsistência detectada: %s referência(s) cruzada(s) · %s caminho(s) de Storage inválido(s).',
          v_cross_tenant_issues, v_bad_storage_paths
        )
        ELSE format('100%% dos registros e caminhos Storage vinculados exclusivamente ao tenant %s.', v_tenant.id)
      END,
      'remediationHint', 'Remova ou reenvie mídias/itens com referência externa ao estabelecimento.'
    ),
    jsonb_build_object(
      'key', 'security_implementation_lifecycle',
      'section', 'F',
      'sectionTitle', 'Segurança e isolamento',
      'title', 'Fluxo administrativo e bloqueio de entrega prematura',
      'description', 'Verifica que a implantação foi iniciada oficialmente (SLA ativo) e que a homologação não entrega nem conclui a loja automaticamente antes da Etapa 08.',
      'autoStatus', CASE
        WHEN v_impl.status = 'cancelled' THEN 'attention'
        WHEN v_impl.started_at IS NULL THEN 'pending'
        ELSE 'approved'
      END,
      'evidence', format(
        'Status atual: %s · Início SLA: %s · onboarding_completed: %s',
        v_impl.status,
        CASE WHEN v_impl.started_at IS NOT NULL THEN 'registrado' ELSE 'não iniciado' END,
        CASE WHEN v_tenant.onboarding_completed THEN 'true' ELSE 'false' END
      ),
      'remediationHint', 'Inicie a implantação ("Em implantação") antes de concluir a homologação.'
    )
  );

  -- Merge per-item admin observations & manual attention flags (manual cannot force approved!)
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'key', c.elem->>'key',
        'section', c.elem->>'section',
        'sectionTitle', c.elem->>'sectionTitle',
        'title', c.elem->>'title',
        'description', c.elem->>'description',
        'autoStatus', c.elem->>'autoStatus',
        'status', CASE
          WHEN coalesce(hi.manual_attention, false) = true THEN 'attention'
          ELSE c.elem->>'autoStatus'
        END,
        'mandatory', (c.elem->>'autoStatus') <> 'not_applicable',
        'evidence', c.elem->>'evidence',
        'remediationHint', c.elem->>'remediationHint',
        'observation', coalesce(hi.observation, ''),
        'manualAttention', coalesce(hi.manual_attention, false),
        'updatedByEmail', coalesce(hi.updated_by_email, ''),
        'updatedByName', coalesce(hi.updated_by_name, ''),
        'updatedAt', hi.updated_at
      )
      ORDER BY c.ord ASC
    ),
    '[]'::jsonb
  )
  INTO v_merged_checks
  FROM jsonb_array_elements(v_raw_checks) WITH ORDINALITY AS c(elem, ord)
  LEFT JOIN public.store_implementation_homologation_items hi
    ON hi.implementation_id = v_impl.id
   AND hi.check_key = (c.elem->>'key');

  SELECT
    count(*)::int,
    count(*) FILTER (WHERE elem->>'status' = 'approved')::int,
    count(*) FILTER (WHERE elem->>'status' = 'pending')::int,
    count(*) FILTER (WHERE elem->>'status' = 'attention')::int,
    count(*) FILTER (WHERE elem->>'status' = 'not_applicable')::int
  INTO v_total_count, v_approved_count, v_pending_count, v_attention_count, v_not_applicable_count
  FROM jsonb_array_elements(v_merged_checks) AS elem;

  v_applicable_count := greatest(0, v_total_count - v_not_applicable_count);
  v_percent := CASE
    WHEN v_applicable_count > 0 THEN round((v_approved_count::numeric / v_applicable_count::numeric) * 100)::int
    ELSE 100
  END;

  v_ready := (
    v_pending_count = 0
    AND v_attention_count = 0
    AND v_applicable_count > 0
    AND v_impl.started_at IS NOT NULL
    AND v_impl.status NOT IN ('completed', 'cancelled')
  );

  SELECT coalesce(
    jsonb_agg(
      format('[%s] %s', elem->>'section', elem->>'title')
    ),
    '[]'::jsonb
  )
  INTO v_blockers
  FROM jsonb_array_elements(v_merged_checks) AS elem
  WHERE elem->>'status' IN ('pending', 'attention');

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'sortOrder', pb.sort_order,
        'imageUrl', pb.image_url
      )
      ORDER BY pb.sort_order ASC
    ),
    '[]'::jsonb
  )
  INTO v_promo_probe_urls
  FROM public.digital_menu_promo_banners pb
  WHERE pb.tenant_id = v_tenant.id
    AND pb.is_active = true
    AND btrim(coalesce(pb.image_url, '')) <> '';

  SELECT coalesce(
    jsonb_agg(sample_item),
    '[]'::jsonb
  )
  INTO v_catalog_probe_urls
  FROM (
    SELECT jsonb_build_object(
      'kind', 'product',
      'id', p.id,
      'name', p.name,
      'imageUrl', btrim(p.image_url)
    ) AS sample_item
    FROM public.products p
    WHERE p.tenant_id = v_tenant.id
      AND p.active = true
      AND btrim(coalesce(p.image_url, '')) <> ''
    ORDER BY p.name ASC
    LIMIT 8
  ) prod_samples;

  RETURN jsonb_build_object(
    'checks', v_merged_checks,
    'summary', jsonb_build_object(
      'total', v_total_count,
      'approved', v_approved_count,
      'pending', v_pending_count,
      'attention', v_attention_count,
      'notApplicable', v_not_applicable_count,
      'applicableTotal', v_applicable_count,
      'percent', v_percent,
      'readyForApproval', v_ready,
      'blockers', v_blockers
    ),
    'assetProbeTargets', jsonb_build_object(
      'slug', v_effective_slug,
      'isPubliclyActive', (v_has_dm AND v_dm.is_active = true AND v_tenant.status = 'active' AND v_billing_active),
      'logoUrl', v_logo_url,
      'bannerUrl', v_banner_url,
      'promoBannerUrls', v_promo_probe_urls,
      'catalogImageUrls', v_catalog_probe_urls
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public._evaluate_store_implementation_homologation(uuid) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. ATUALIZACAO DE FILA E DETALHES (METADADOS DE HOMOLOGACAO)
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
      si.homologation_status,
      si.homologation_summary,
      si.homologation_notes,
      si.homologation_checked_at,
      si.homologation_approved_at,
      si.homologation_approved_by_email,
      si.homologation_approved_by_name,
      si.homologation_updated_at,
      (SELECT count(*)::int FROM public.store_implementation_homologation_runs hr WHERE hr.implementation_id = si.id) AS homologation_runs_count,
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
      si.homologation_status,
      si.homologation_summary,
      si.homologation_notes,
      si.homologation_checked_at,
      si.homologation_approved_at,
      si.homologation_approved_by_email,
      si.homologation_approved_by_name,
      si.homologation_updated_at,
      (SELECT count(*)::int FROM public.store_implementation_homologation_runs hr WHERE hr.implementation_id = si.id) AS homologation_runs_count,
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
-- 5. RPCS DE LEITURA, OBSERVACAO POR ITEM E SUBMISSAO DA HOMOLOGACAO
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_get_store_implementation_homologation(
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
  v_eval jsonb;
  v_runs jsonb;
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

  v_eval := public._evaluate_store_implementation_homologation(p_implementation_id);

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'implementation_id', r.implementation_id,
        'tenant_id', r.tenant_id,
        'action', r.action,
        'result', r.result,
        'actor_admin_id', r.actor_admin_id,
        'actor_admin_email', r.actor_admin_email,
        'actor_admin_name', r.actor_admin_name,
        'notes', r.notes,
        'summary', r.summary,
        'client_asset_report', r.client_asset_report,
        'created_at', r.created_at
      )
      ORDER BY r.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_runs
  FROM public.store_implementation_homologation_runs r
  WHERE r.implementation_id = p_implementation_id;

  RETURN jsonb_build_object(
    'identity', jsonb_build_object(
      'implementation_id', v_impl.id,
      'tenant_id', v_tenant.id,
      'establishment_name', v_tenant.name,
      'tenant_slug', v_tenant.slug,
      'business_segment', public.normalize_tenant_segment(v_tenant.business_segment),
      'tenant_status', v_tenant.status,
      'onboarding_completed', v_tenant.onboarding_completed,
      'implementation_status', v_impl.status,
      'started_at', v_impl.started_at,
      'homologation_status', v_impl.homologation_status,
      'homologation_notes', v_impl.homologation_notes,
      'homologation_checked_at', v_impl.homologation_checked_at,
      'homologation_approved_at', v_impl.homologation_approved_at,
      'homologation_approved_by_email', v_impl.homologation_approved_by_email,
      'homologation_approved_by_name', v_impl.homologation_approved_by_name,
      'homologation_updated_at', v_impl.homologation_updated_at
    ),
    'checks', v_eval->'checks',
    'summary', v_eval->'summary',
    'assetProbeTargets', v_eval->'assetProbeTargets',
    'runs', v_runs
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_store_implementation_homologation_item(
  p_implementation_id uuid,
  p_check_key text,
  p_observation text DEFAULT '',
  p_manual_attention boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_key text := btrim(coalesce(p_check_key, ''));
  v_obs text := btrim(coalesce(p_observation, ''));
  v_flag boolean := coalesce(p_manual_attention, false);
  v_actor_name text;
  v_now timestamptz := now();
  v_eval jsonb;
  v_summary jsonb;
  v_next_status text;
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);
  v_actor_name := coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email);

  IF p_implementation_id IS NULL OR v_key = '' THEN
    RAISE EXCEPTION 'Informe a solicitacao e o item do checklist.';
  END IF;

  IF v_key NOT IN (
    'store_identity_and_contact',
    'store_address_and_hours',
    'store_fulfillment_and_settings',
    'store_data_stage_status',
    'catalog_active_categories',
    'catalog_active_products',
    'catalog_category_integrity',
    'catalog_combos_integrity',
    'catalog_media_urls',
    'stock_adega_balances',
    'stock_catalog_consistency',
    'branding_logo_configured',
    'branding_banner_configured',
    'branding_presentation_and_status',
    'digital_menu_slug_and_uniqueness',
    'digital_menu_public_availability',
    'digital_menu_renderable_catalog',
    'digital_menu_commercial_consistency',
    'security_tenant_ownership',
    'security_implementation_lifecycle'
  ) THEN
    RAISE EXCEPTION 'Item de checklist desconhecido: %.', v_key;
  END IF;

  IF char_length(v_obs) > 600 THEN
    RAISE EXCEPTION 'A observacao do item deve ter no maximo 600 caracteres.';
  END IF;

  IF v_flag AND char_length(v_obs) < 3 THEN
    RAISE EXCEPTION 'Descreva o motivo na observacao (minimo 3 caracteres) ao sinalizar atencao.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Implantacao encerrada (%) nao permite editar observacoes de homologacao.', v_impl.status;
  END IF;

  INSERT INTO public.store_implementation_homologation_items (
    implementation_id,
    tenant_id,
    check_key,
    manual_attention,
    observation,
    updated_by,
    updated_by_email,
    updated_by_name,
    created_at,
    updated_at
  ) VALUES (
    p_implementation_id,
    v_impl.tenant_id,
    v_key,
    v_flag,
    v_obs,
    v_admin.id,
    v_admin.email,
    v_actor_name,
    v_now,
    v_now
  )
  ON CONFLICT (implementation_id, check_key) DO UPDATE
  SET
    manual_attention = EXCLUDED.manual_attention,
    observation = EXCLUDED.observation,
    updated_by = EXCLUDED.updated_by,
    updated_by_email = EXCLUDED.updated_by_email,
    updated_by_name = EXCLUDED.updated_by_name,
    updated_at = v_now;

  v_eval := public._evaluate_store_implementation_homologation(p_implementation_id);
  v_summary := v_eval->'summary';

  v_next_status := CASE
    WHEN coalesce((v_summary->>'attention')::int, 0) > 0 THEN 'attention_required'
    WHEN v_impl.homologation_status = 'approved' AND coalesce((v_summary->>'readyForApproval')::boolean, false) THEN 'approved'
    ELSE 'in_progress'
  END;

  UPDATE public.store_implementations
  SET
    homologation_status = v_next_status,
    homologation_summary = v_summary,
    homologation_checked_at = v_now,
    homologation_updated_at = v_now,
    homologation_updated_by = v_admin.id,
    homologation_approved_at = CASE WHEN v_next_status = 'approved' THEN homologation_approved_at ELSE NULL END,
    homologation_approved_by = CASE WHEN v_next_status = 'approved' THEN homologation_approved_by ELSE NULL END,
    homologation_approved_by_email = CASE WHEN v_next_status = 'approved' THEN homologation_approved_by_email ELSE '' END,
    homologation_approved_by_name = CASE WHEN v_next_status = 'approved' THEN homologation_approved_by_name ELSE '' END,
    updated_at = v_now
  WHERE id = p_implementation_id;

  v_reason := format(
    'Item "%s" atualizado na homologacao (%s).',
    v_key,
    CASE WHEN v_flag THEN 'atencao sinalizada' ELSE 'observacao registrada' END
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
    'homologation_item_updated',
    v_impl.status,
    v_impl.status,
    v_admin.id,
    v_admin.email,
    v_actor_name,
    v_reason,
    jsonb_build_object(
      'checkKey', v_key,
      'manualAttention', v_flag,
      'homologationStatus', v_next_status
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_homologation_item_updated',
    'tenant',
    v_impl.tenant_id::text,
    NULL,
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'checkKey', v_key,
      'manualAttention', v_flag,
      'homologationStatus', v_next_status
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'checkKey', v_key,
    'homologationStatus', v_next_status,
    'summary', v_summary,
    'updatedAt', v_now
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_submit_store_implementation_homologation(
  p_implementation_id uuid,
  p_action text,
  p_notes text DEFAULT '',
  p_client_asset_report jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_notes text := btrim(coalesce(p_notes, ''));
  v_asset_report jsonb := CASE
    WHEN p_client_asset_report IS NOT NULL AND jsonb_typeof(p_client_asset_report) = 'object'
    THEN p_client_asset_report
    ELSE '{}'::jsonb
  END;
  v_actor_name text;
  v_now timestamptz := now();
  v_eval jsonb;
  v_checks jsonb;
  v_summary jsonb;
  v_ready boolean := false;
  v_client_failed integer := 0;
  v_next_impl_status text;
  v_run_id uuid;
  v_event_type text;
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);
  v_actor_name := coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email);

  IF p_implementation_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador da solicitacao de implantacao.';
  END IF;

  IF v_action NOT IN ('approve', 'request_adjustments') THEN
    RAISE EXCEPTION 'Acao de homologacao invalida: %.', v_action;
  END IF;

  IF char_length(v_notes) > 2000 THEN
    RAISE EXCEPTION 'As observacoes da homologacao devem ter no maximo 2000 caracteres.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Implantacao encerrada (%) nao permite registrar nova homologacao.', v_impl.status;
  END IF;

  v_eval := public._evaluate_store_implementation_homologation(p_implementation_id);
  v_checks := v_eval->'checks';
  v_summary := v_eval->'summary';
  v_ready := coalesce((v_summary->>'readyForApproval')::boolean, false);

  IF v_asset_report ? 'failedCount' THEN
    v_client_failed := greatest(0, coalesce((v_asset_report->>'failedCount')::integer, 0));
  END IF;

  IF v_action = 'approve' THEN
    IF v_impl.started_at IS NULL THEN
      RAISE EXCEPTION 'Inicie a implantacao (status Em implantacao) antes de concluir a homologacao.';
    END IF;

    IF v_client_failed > 0 THEN
      RAISE EXCEPTION 'Foram detectadas % midia(s) com falha de carregamento no teste do navegador. Corrija antes de aprovar.', v_client_failed;
    END IF;

    IF NOT v_ready THEN
      RAISE EXCEPTION 'Homologacao bloqueada: existem % item(ns) pendente(s) e % item(ns) com atencao necessaria.',
        coalesce((v_summary->>'pending')::int, 0),
        coalesce((v_summary->>'attention')::int, 0);
    END IF;

    -- Move para in_review para aguardar entrega final na Etapa 08 (nunca conclui nem libera ao cliente)
    v_next_impl_status := CASE
      WHEN v_impl.status IN ('in_setup', 'waiting_client_info') THEN 'in_review'
      ELSE v_impl.status
    END;

    INSERT INTO public.store_implementation_homologation_runs (
      implementation_id,
      tenant_id,
      action,
      result,
      actor_admin_id,
      actor_admin_email,
      actor_admin_name,
      notes,
      summary,
      items_snapshot,
      client_asset_report,
      created_at
    ) VALUES (
      p_implementation_id,
      v_impl.tenant_id,
      'approve',
      'approved',
      v_admin.id,
      v_admin.email,
      v_actor_name,
      v_notes,
      v_summary,
      v_checks,
      v_asset_report,
      v_now
    )
    RETURNING id INTO v_run_id;

    UPDATE public.store_implementations
    SET
      status = v_next_impl_status,
      homologation_status = 'approved',
      homologation_summary = v_summary,
      homologation_notes = v_notes,
      homologation_checked_at = v_now,
      homologation_approved_at = v_now,
      homologation_approved_by = v_admin.id,
      homologation_approved_by_email = v_admin.email,
      homologation_approved_by_name = v_actor_name,
      homologation_updated_at = v_now,
      homologation_updated_by = v_admin.id,
      updated_at = v_now
    WHERE id = p_implementation_id;

    v_event_type := 'homologation_approved';
    v_reason := format(
      'Homologacao tecnica aprovada (%s/%s itens aplicaveis aprovados).%s',
      v_summary->>'approved',
      v_summary->>'applicableTotal',
      CASE WHEN v_notes <> '' THEN ' Obs: ' || left(v_notes, 300) ELSE '' END
    );
  ELSE
    IF char_length(v_notes) < 3 THEN
      RAISE EXCEPTION 'Informe os ajustes ou pendencias observadas (minimo 3 caracteres).';
    END IF;

    v_next_impl_status := v_impl.status;

    INSERT INTO public.store_implementation_homologation_runs (
      implementation_id,
      tenant_id,
      action,
      result,
      actor_admin_id,
      actor_admin_email,
      actor_admin_name,
      notes,
      summary,
      items_snapshot,
      client_asset_report,
      created_at
    ) VALUES (
      p_implementation_id,
      v_impl.tenant_id,
      'request_adjustments',
      'changes_requested',
      v_admin.id,
      v_admin.email,
      v_actor_name,
      v_notes,
      v_summary,
      v_checks,
      v_asset_report,
      v_now
    )
    RETURNING id INTO v_run_id;

    UPDATE public.store_implementations
    SET
      homologation_status = 'attention_required',
      homologation_summary = v_summary,
      homologation_notes = v_notes,
      homologation_checked_at = v_now,
      homologation_approved_at = NULL,
      homologation_approved_by = NULL,
      homologation_approved_by_email = '',
      homologation_approved_by_name = '',
      homologation_updated_at = v_now,
      homologation_updated_by = v_admin.id,
      updated_at = v_now
    WHERE id = p_implementation_id;

    v_event_type := 'homologation_changes_requested';
    v_reason := 'Ajustes solicitados na homologacao: ' || left(v_notes, 400);
  END IF;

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
    v_event_type,
    v_impl.status,
    v_next_impl_status,
    v_admin.id,
    v_admin.email,
    v_actor_name,
    v_reason,
    jsonb_build_object(
      'runId', v_run_id,
      'action', v_action,
      'summary', v_summary
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    v_event_type,
    'tenant',
    v_impl.tenant_id::text,
    jsonb_build_object(
      'implementationStatus', v_impl.status,
      'homologationStatus', v_impl.homologation_status
    ),
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'runId', v_run_id,
      'implementationStatus', v_next_impl_status,
      'homologationStatus', CASE WHEN v_action = 'approve' THEN 'approved' ELSE 'attention_required' END,
      'summary', v_summary
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'runId', v_run_id,
    'action', v_action,
    'implementationStatus', v_next_impl_status,
    'homologationStatus', CASE WHEN v_action = 'approve' THEN 'approved' ELSE 'attention_required' END,
    'approvedAt', CASE WHEN v_action = 'approve' THEN v_now ELSE NULL END,
    'approvedByEmail', CASE WHEN v_action = 'approve' THEN v_admin.email ELSE '' END,
    'approvedByName', CASE WHEN v_action = 'approve' THEN v_actor_name ELSE '' END,
    'summary', v_summary,
    'updatedAt', v_now
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. PERMISSOES ESTRITAS NOS NOVOS RPCS DA ETAPA 07
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.admin_get_store_implementation_homologation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_store_implementation_homologation(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_save_store_implementation_homologation_item(uuid, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_store_implementation_homologation_item(uuid, text, text, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_submit_store_implementation_homologation(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_submit_store_implementation_homologation(uuid, text, text, jsonb) TO authenticated, service_role;

COMMIT;
