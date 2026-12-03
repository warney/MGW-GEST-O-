-- ============================================================================
-- MGW ADMIN — ETAPA 03: CADASTRO E CONFIGURACAO DOS DADOS DA LOJA
-- Migration: 20261202200000_mgw_admin_store_implementations_stage3_store_data.sql
--
-- Regras obrigatorias:
--   * 100% ADITIVA e idempotente sobre o schema existente do MGW Gestao SaaS.
--   * Atualiza exclusivamente o registro original do estabelecimento vinculado
--     a store_implementations (tenants, shop_settings, digital_menu_settings,
--     user_profiles), preservando tenant_id, owner_user_id, slug, assinatura,
--     produtos, vendas, pedidos, logotipo, banner e ordem de secoes.
--   * Nao cria segunda loja, conta paralela ou cadastro independente.
--   * Toda leitura e escrita exige assert_platform_admin ativo e verificado e
--     grava trilha imutavel em store_implementation_history e platform_audit_logs.
--   * NAO executar automaticamente em producao sem revisao previa.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. PROGRESSO DA CONFIGURACAO DOS DADOS DA LOJA EM STORE_IMPLEMENTATIONS
-- ----------------------------------------------------------------------------

ALTER TABLE public.store_implementations
  ADD COLUMN IF NOT EXISTS store_data_status text NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS store_data_review_note text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS store_data_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS store_data_updated_by uuid REFERENCES public.platform_admins(id) ON DELETE SET NULL;

ALTER TABLE public.store_implementations
  DROP CONSTRAINT IF EXISTS chk_store_impl_store_data_status,
  DROP CONSTRAINT IF EXISTS chk_store_impl_store_data_review_note_len;

ALTER TABLE public.store_implementations
  ADD CONSTRAINT chk_store_impl_store_data_status CHECK (
    store_data_status IN ('not_started', 'in_progress', 'configured', 'pending_review')
  ),
  ADD CONSTRAINT chk_store_impl_store_data_review_note_len CHECK (
    char_length(store_data_review_note) <= 500
  );

COMMENT ON COLUMN public.store_implementations.store_data_status IS
  'Progresso da configuracao comercial e operacional da loja: not_started, in_progress, configured ou pending_review.';

-- Expande eventos imutaveis permitidos no historico da implantacao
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
      'store_data_review_requested'
    )
  );

-- ----------------------------------------------------------------------------
-- 2. ATUALIZACAO DAS CONSULTAS DE FILA E DETALHES (INCLUINDO STORE_DATA_STATUS)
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
-- 3. LEITURA E SALVAMENTO DOS DADOS COMERCIAIS E OPERACIONAIS DA LOJA
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_get_store_implementation_store_profile(
  p_implementation_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_result jsonb;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL THEN
    RAISE EXCEPTION 'Informe a solicitacao de implantacao.';
  END IF;

  SELECT jsonb_build_object(
    'implementation', jsonb_build_object(
      'id', si.id,
      'tenant_id', si.tenant_id,
      'owner_user_id', si.owner_user_id,
      'status', si.status,
      'store_data_status', si.store_data_status,
      'store_data_review_note', si.store_data_review_note,
      'store_data_updated_at', si.store_data_updated_at
    ),
    'identity', jsonb_build_object(
      'tenant_id', t.id,
      'tenant_slug', t.slug,
      'tenant_name', t.name,
      'business_segment', public.normalize_tenant_segment(t.business_segment),
      'tenant_status', t.status,
      'is_founder_account', t.is_founder_account,
      'billing_exempt', t.billing_exempt,
      'onboarding_completed', t.onboarding_completed,
      'owner_user_id', si.owner_user_id,
      'registered_email', si.registered_email,
      'owner_email', coalesce(nullif(btrim(ss.owner_email), ''), si.registered_email),
      'subscription_status', s.status,
      'plan_code', s.plan_code
    ),
    'storeProfile', jsonb_build_object(
      'store_name', coalesce(nullif(btrim(dm.store_name), ''), nullif(btrim(ss.establishment_name), ''), t.name),
      'responsible_name', coalesce(nullif(btrim(up.full_name), ''), si.responsible_name, ''),
      'phone_whatsapp', coalesce(dm.phone_whatsapp, ''),
      'address', coalesce(dm.address, ''),
      'description', coalesce(dm.description, ''),
      'opening_hours', coalesce(dm.opening_hours, ''),
      'pix_key', coalesce(dm.pix_key, ''),
      'is_open', coalesce(dm.is_open, true),
      'accepts_delivery', coalesce(dm.accepts_delivery, true),
      'accepts_pickup', coalesce(dm.accepts_pickup, true),
      'delivery_fee', coalesce(dm.delivery_fee, 5.00),
      'minimum_order_amount', coalesce(dm.minimum_order_amount, 15.00),
      'digital_menu_slug', coalesce(nullif(btrim(dm.slug), ''), t.slug),
      'digital_menu_active', coalesce(dm.is_active, false),
      'timezone', coalesce(nullif(btrim(ss.timezone), ''), 'America/Manaus'),
      'start_date', coalesce(ss.start_date::text, (now() AT TIME ZONE 'America/Manaus')::date::text),
      'daily_goal', coalesce(ss.daily_goal, 800.00),
      'monthly_goal', coalesce(ss.monthly_goal, 18000.00),
      'x_salada_price', coalesce(ss.x_salada_price, 22.00)
    )
  )
  INTO v_result
  FROM public.store_implementations si
  JOIN public.tenants t ON t.id = si.tenant_id
  LEFT JOIN public.shop_settings ss ON ss.tenant_id = t.id
  LEFT JOIN public.digital_menu_settings dm ON dm.tenant_id = t.id
  LEFT JOIN public.user_profiles up ON up.user_id = si.owner_user_id
  LEFT JOIN public.subscriptions s ON s.tenant_id = t.id
  WHERE si.id = p_implementation_id;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_store_implementation_store_profile(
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
  v_shop public.shop_settings%ROWTYPE;
  v_dm public.digital_menu_settings%ROWTYPE;
  v_owner_email text;
  v_segment text;
  v_now timestamptz := now();

  v_store_name text;
  v_responsible_name text;
  v_phone_whatsapp text;
  v_phone_digits text;
  v_address text;
  v_description text;
  v_opening_hours text;
  v_pix_key text;
  v_timezone text;
  v_start_date_raw text;
  v_start_date date;
  v_daily_goal numeric(12,2);
  v_monthly_goal numeric(12,2);
  v_x_salada_price numeric(12,2);
  v_is_open boolean;
  v_accepts_delivery boolean;
  v_accepts_pickup boolean;
  v_delivery_fee numeric(12,2);
  v_minimum_order_amount numeric(12,2);

  v_progress_mode text;
  v_review_note text;
  v_all_required_ok boolean;
  v_next_store_data_status text;
  v_fallback_slug text;
  v_changed_fields text[] := ARRAY[]::text[];
  v_event_type text;
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Informe a solicitacao e os dados validos do estabelecimento.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem alteracoes cadastrais por esta tela.', v_impl.status;
  END IF;

  -- Trava estritamente o tenant vinculado a solicitacao (nunca aceita tenant_id externo)
  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Estabelecimento original vinculado a implantacao nao foi encontrado.';
  END IF;

  SELECT * INTO v_shop FROM public.shop_settings WHERE tenant_id = v_tenant.id FOR UPDATE;
  SELECT * INTO v_dm FROM public.digital_menu_settings WHERE tenant_id = v_tenant.id FOR UPDATE;

  v_segment := public.normalize_tenant_segment(v_tenant.business_segment);
  v_owner_email := lower(btrim(coalesce(nullif(v_shop.owner_email, ''), v_impl.registered_email, '')));

  -- Validacao dos campos comerciais e operacionais com os mesmos limites do MGW Gestao
  v_store_name := left(btrim(coalesce(p_payload ->> 'store_name', '')), 80);
  IF char_length(v_store_name) < 2 THEN
    RAISE EXCEPTION 'Informe o nome comercial do estabelecimento (minimo 2 caracteres).';
  END IF;

  v_responsible_name := left(btrim(coalesce(p_payload ->> 'responsible_name', '')), 120);
  IF char_length(v_responsible_name) < 2 THEN
    RAISE EXCEPTION 'Informe o nome do responsavel pela loja (minimo 2 caracteres).';
  END IF;

  v_phone_whatsapp := left(btrim(coalesce(p_payload ->> 'phone_whatsapp', '')), 32);
  v_phone_digits := regexp_replace(v_phone_whatsapp, '[^0-9]', '', 'g');
  IF v_phone_whatsapp <> '' AND char_length(v_phone_digits) < 10 THEN
    RAISE EXCEPTION 'Informe um telefone/WhatsApp valido com DDD (minimo 10 digitos) ou deixe em branco durante rascunho.';
  END IF;

  v_address := left(btrim(coalesce(p_payload ->> 'address', '')), 240);
  v_description := left(btrim(coalesce(p_payload ->> 'description', '')), 300);
  v_opening_hours := left(btrim(coalesce(p_payload ->> 'opening_hours', '')), 160);
  v_pix_key := left(regexp_replace(btrim(coalesce(p_payload ->> 'pix_key', '')), '\s+', ' ', 'g'), 140);

  v_timezone := btrim(coalesce(nullif(p_payload ->> 'timezone', ''), v_shop.timezone, 'America/Manaus'));
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = v_timezone) THEN
    RAISE EXCEPTION 'Fuso horario invalido: %', v_timezone;
  END IF;

  v_start_date_raw := btrim(coalesce(p_payload ->> 'start_date', coalesce(v_shop.start_date::text, '')));
  IF v_start_date_raw !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'Informe uma data de inicio das operacoes valida (AAAA-MM-DD).';
  END IF;
  v_start_date := v_start_date_raw::date;

  BEGIN
    v_daily_goal := round(greatest(0, coalesce((p_payload ->> 'daily_goal')::numeric, coalesce(v_shop.daily_goal, 800.00))), 2);
    v_monthly_goal := round(greatest(0, coalesce((p_payload ->> 'monthly_goal')::numeric, coalesce(v_shop.monthly_goal, 18000.00))), 2);
    v_delivery_fee := round(greatest(0, least(1000, coalesce((p_payload ->> 'delivery_fee')::numeric, coalesce(v_dm.delivery_fee, 5.00)))), 2);
    v_minimum_order_amount := round(greatest(0, least(10000, coalesce((p_payload ->> 'minimum_order_amount')::numeric, coalesce(v_dm.minimum_order_amount, 15.00)))), 2);
    IF v_segment = 'adega' THEN
      v_x_salada_price := coalesce(v_shop.x_salada_price, 22.00);
    ELSE
      v_x_salada_price := round(coalesce((p_payload ->> 'x_salada_price')::numeric, coalesce(v_shop.x_salada_price, 22.00)), 2);
      IF v_x_salada_price <= 0 OR v_x_salada_price > 10000 THEN
        RAISE EXCEPTION 'O preco base do X-Salada deve ser maior que zero e ate R$ 10.000,00.';
      END IF;
    END IF;
  EXCEPTION
    WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Verifique os valores numericos informados (metas, taxa de entrega ou pedido minimo).';
  END;

  v_is_open := coalesce((p_payload ->> 'is_open')::boolean, coalesce(v_dm.is_open, true));
  v_accepts_delivery := coalesce((p_payload ->> 'accepts_delivery')::boolean, coalesce(v_dm.accepts_delivery, true));
  v_accepts_pickup := coalesce((p_payload ->> 'accepts_pickup')::boolean, coalesce(v_dm.accepts_pickup, true));

  IF NOT v_accepts_delivery AND NOT v_accepts_pickup THEN
    RAISE EXCEPTION 'Selecione pelo menos uma modalidade: Entrega ou Retirada no balcao.';
  END IF;

  -- Avalia completude real dos campos obrigatorios
  v_all_required_ok :=
    char_length(v_store_name) >= 2
    AND lower(v_store_name) <> 'meu estabelecimento'
    AND char_length(v_responsible_name) >= 2
    AND char_length(v_phone_digits) >= 10
    AND char_length(v_address) >= 5
    AND char_length(v_opening_hours) >= 4
    AND lower(v_opening_hours) NOT IN (
      'consulte nosso horário de funcionamento',
      'consulte nosso horario de funcionamento'
    )
    AND (v_accepts_delivery OR v_accepts_pickup);

  v_progress_mode := lower(btrim(coalesce(p_payload ->> 'progress_mode', 'auto')));
  v_review_note := left(btrim(coalesce(p_payload ->> 'review_note', '')), 500);

  IF v_progress_mode NOT IN ('auto', 'in_progress', 'configured', 'pending_review') THEN
    RAISE EXCEPTION 'Estado de progresso invalido para dados da loja.';
  END IF;

  IF v_progress_mode = 'configured' AND NOT v_all_required_ok THEN
    RAISE EXCEPTION 'Nao e possivel marcar a loja como Dados configurados enquanto houver informacoes obrigatorias ausentes (nome comercial real, responsavel, WhatsApp valido, endereco completo e dias/horarios de funcionamento).';
  END IF;

  IF v_progress_mode = 'pending_review' AND char_length(v_review_note) < 3 THEN
    RAISE EXCEPTION 'Informe o motivo da pendencia de revisao (minimo 3 caracteres).';
  END IF;

  v_next_store_data_status := CASE
    WHEN v_progress_mode = 'pending_review' THEN 'pending_review'
    WHEN v_progress_mode = 'in_progress' THEN 'in_progress'
    WHEN v_progress_mode = 'configured' THEN 'configured'
    WHEN v_all_required_ok THEN 'configured'
    ELSE 'in_progress'
  END;

  IF v_next_store_data_status <> 'pending_review' AND v_progress_mode <> 'pending_review' THEN
    v_review_note := '';
  END IF;

  -- Registra resumo objetivo dos campos alterados para trilha auditavel
  IF v_store_name IS DISTINCT FROM v_tenant.name THEN
    v_changed_fields := array_append(v_changed_fields, 'nome_comercial');
  END IF;
  IF v_responsible_name IS DISTINCT FROM v_impl.responsible_name THEN
    v_changed_fields := array_append(v_changed_fields, 'responsavel');
  END IF;
  IF v_phone_whatsapp IS DISTINCT FROM coalesce(v_dm.phone_whatsapp, '') THEN
    v_changed_fields := array_append(v_changed_fields, 'whatsapp');
  END IF;
  IF v_address IS DISTINCT FROM coalesce(v_dm.address, '') THEN
    v_changed_fields := array_append(v_changed_fields, 'endereco');
  END IF;
  IF v_opening_hours IS DISTINCT FROM coalesce(v_dm.opening_hours, '') THEN
    v_changed_fields := array_append(v_changed_fields, 'horarios');
  END IF;
  IF v_description IS DISTINCT FROM coalesce(v_dm.description, '') THEN
    v_changed_fields := array_append(v_changed_fields, 'descricao');
  END IF;
  IF v_pix_key IS DISTINCT FROM coalesce(v_dm.pix_key, '') THEN
    v_changed_fields := array_append(v_changed_fields, 'chave_pix');
  END IF;
  IF v_is_open IS DISTINCT FROM coalesce(v_dm.is_open, true)
     OR v_accepts_delivery IS DISTINCT FROM coalesce(v_dm.accepts_delivery, true)
     OR v_accepts_pickup IS DISTINCT FROM coalesce(v_dm.accepts_pickup, true)
     OR v_delivery_fee IS DISTINCT FROM coalesce(v_dm.delivery_fee, 5.00)
     OR v_minimum_order_amount IS DISTINCT FROM coalesce(v_dm.minimum_order_amount, 15.00) THEN
    v_changed_fields := array_append(v_changed_fields, 'operacao_entrega_retirada');
  END IF;
  IF v_timezone IS DISTINCT FROM coalesce(v_shop.timezone, 'America/Manaus')
     OR v_start_date IS DISTINCT FROM coalesce(v_shop.start_date, v_start_date)
     OR v_daily_goal IS DISTINCT FROM coalesce(v_shop.daily_goal, 800.00)
     OR v_monthly_goal IS DISTINCT FROM coalesce(v_shop.monthly_goal, 18000.00)
     OR (v_segment <> 'adega' AND v_x_salada_price IS DISTINCT FROM coalesce(v_shop.x_salada_price, 22.00)) THEN
    v_changed_fields := array_append(v_changed_fields, 'parametros_gestao');
  END IF;

  -- 1) Atualiza nome comercial em tenants (preservando id, slug, segmento e flags)
  UPDATE public.tenants
  SET
    name = v_store_name,
    updated_at = v_now
  WHERE id = v_tenant.id;

  -- 2) Atualiza shop_settings original do estabelecimento (preservando owner_email)
  INSERT INTO public.shop_settings (
    tenant_id,
    owner_email,
    establishment_name,
    x_salada_price,
    daily_goal,
    monthly_goal,
    start_date,
    timezone,
    created_at,
    updated_at
  )
  VALUES (
    v_tenant.id,
    nullif(v_owner_email, ''),
    v_store_name,
    v_x_salada_price,
    v_daily_goal,
    v_monthly_goal,
    v_start_date,
    v_timezone,
    v_now,
    v_now
  )
  ON CONFLICT (tenant_id) DO UPDATE
  SET
    establishment_name = EXCLUDED.establishment_name,
    x_salada_price = EXCLUDED.x_salada_price,
    daily_goal = EXCLUDED.daily_goal,
    monthly_goal = EXCLUDED.monthly_goal,
    start_date = EXCLUDED.start_date,
    timezone = EXCLUDED.timezone,
    updated_at = v_now;

  -- 3) Atualiza digital_menu_settings original (preservando slug, is_active, logos, banners e ordem)
  v_fallback_slug := v_tenant.slug;
  IF v_dm.tenant_id IS NULL AND EXISTS (
    SELECT 1 FROM public.digital_menu_settings existing_dm
    WHERE existing_dm.slug = v_fallback_slug
      AND existing_dm.tenant_id <> v_tenant.id
  ) THEN
    v_fallback_slug := left(v_tenant.slug, 52) || '-' || substr(replace(v_tenant.id::text, '-', ''), 1, 6);
  END IF;

  INSERT INTO public.digital_menu_settings (
    tenant_id,
    slug,
    is_active,
    is_open,
    store_name,
    description,
    phone_whatsapp,
    address,
    opening_hours,
    pix_key,
    delivery_fee,
    minimum_order_amount,
    accepts_delivery,
    accepts_pickup,
    created_at,
    updated_at
  )
  VALUES (
    v_tenant.id,
    v_fallback_slug,
    false,
    v_is_open,
    v_store_name,
    v_description,
    v_phone_whatsapp,
    v_address,
    v_opening_hours,
    v_pix_key,
    v_delivery_fee,
    v_minimum_order_amount,
    v_accepts_delivery,
    v_accepts_pickup,
    v_now,
    v_now
  )
  ON CONFLICT (tenant_id) DO UPDATE
  SET
    store_name = EXCLUDED.store_name,
    description = EXCLUDED.description,
    phone_whatsapp = EXCLUDED.phone_whatsapp,
    address = EXCLUDED.address,
    opening_hours = EXCLUDED.opening_hours,
    pix_key = EXCLUDED.pix_key,
    is_open = EXCLUDED.is_open,
    delivery_fee = EXCLUDED.delivery_fee,
    minimum_order_amount = EXCLUDED.minimum_order_amount,
    accepts_delivery = EXCLUDED.accepts_delivery,
    accepts_pickup = EXCLUDED.accepts_pickup,
    updated_at = v_now;

  -- 4) Sincroniza nome do responsavel no perfil do proprietario sem alterar auth.users ou posse
  IF v_impl.owner_user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM auth.users u WHERE u.id = v_impl.owner_user_id AND u.deleted_at IS NULL
  ) THEN
    INSERT INTO public.user_profiles (
      user_id,
      email,
      full_name,
      default_tenant_id,
      created_at,
      updated_at
    )
    VALUES (
      v_impl.owner_user_id,
      v_impl.registered_email,
      v_responsible_name,
      v_tenant.id,
      v_now,
      v_now
    )
    ON CONFLICT (user_id) DO UPDATE
    SET
      full_name = EXCLUDED.full_name,
      updated_at = v_now;
  END IF;

  -- 5) Atualiza apenas metadados da configuracao na solicitacao (nunca conclui implantacao automaticamente)
  UPDATE public.store_implementations
  SET
    responsible_name = v_responsible_name,
    store_data_status = v_next_store_data_status,
    store_data_review_note = v_review_note,
    store_data_updated_at = v_now,
    store_data_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  -- 6) Grava evento imutavel no historico da implantacao
  v_event_type := CASE
    WHEN v_next_store_data_status = 'pending_review' THEN 'store_data_review_requested'
    ELSE 'store_data_updated'
  END;

  v_reason := CASE
    WHEN v_next_store_data_status = 'pending_review' THEN
      'Dados da loja marcados como Pendente de revisao: ' || v_review_note
    WHEN v_next_store_data_status = 'configured' THEN
      'Dados comerciais e de funcionamento configurados e validados no registro original da loja.'
    ELSE
      'Rascunho dos dados comerciais e operacionais salvo (Em preenchimento).'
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
  )
  VALUES (
    p_implementation_id,
    v_tenant.id,
    v_event_type,
    v_impl.status,
    v_impl.status,
    v_admin.id,
    v_admin.email,
    coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'previousStoreDataStatus', v_impl.store_data_status,
      'newStoreDataStatus', v_next_store_data_status,
      'changedFields', to_jsonb(v_changed_fields),
      'tenantId', v_tenant.id,
      'storeName', v_store_name
    ),
    v_now
  );

  -- 7) Auditoria global da plataforma MGW ADMIN
  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_store_data_updated',
    'tenant',
    v_tenant.id::text,
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'storeDataStatus', v_impl.store_data_status,
      'tenantName', v_tenant.name
    ),
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'storeDataStatus', v_next_store_data_status,
      'tenantName', v_store_name,
      'changedFields', to_jsonb(v_changed_fields)
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'implementationId', p_implementation_id,
    'tenantId', v_tenant.id,
    'storeDataStatus', v_next_store_data_status,
    'storeDataReviewNote', v_review_note,
    'allRequiredOk', v_all_required_ok,
    'updatedAt', v_now
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. PERMISSOES ESTRITAS NOS NOVOS RPCS
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.admin_get_store_implementation_store_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_store_implementation_store_profile(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_save_store_implementation_store_profile(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_store_implementation_store_profile(uuid, jsonb) TO authenticated, service_role;

COMMIT;
