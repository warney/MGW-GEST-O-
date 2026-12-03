-- ============================================================================
-- MGW ADMIN — ETAPA 02: SOLICITACOES DE IMPLANTACAO DE LOJAS E GERENCIAMENTO
-- Migration: 20261202190000_mgw_admin_store_implementations_stage2.sql
--
-- Regras obrigatorias:
--   * 100% ADITIVA e idempotente sobre o schema existente do MGW Gestao SaaS.
--   * NAO altera dados existentes, NAO altera policies RLS de vendas/cardapio
--     e NAO armazena senhas, tokens ou credenciais de clientes.
--   * Toda escrita passa exclusivamente por RPCs SECURITY DEFINER com
--     assert_platform_admin(...) e grava trilha imutavel em
--     public.store_implementation_history e public.platform_audit_logs.
--   * NAO executar automaticamente em producao sem revisao previa.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. TABELAS: SOLICITACOES DE IMPLANTACAO E HISTORICO IMUTAVEL
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.store_implementations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  responsible_name text NOT NULL DEFAULT ''
    CONSTRAINT chk_store_impl_responsible_len CHECK (char_length(responsible_name) <= 160),
  registered_email text NOT NULL DEFAULT ''
    CONSTRAINT chk_store_impl_email_format CHECK (
      registered_email = lower(btrim(registered_email))
      AND position('@' IN registered_email) > 1
    ),
  status text NOT NULL DEFAULT 'awaiting_setup'
    CONSTRAINT chk_store_impl_status CHECK (
      status IN (
        'awaiting_setup',
        'in_setup',
        'waiting_client_info',
        'in_review',
        'completed',
        'cancelled'
      )
    ),
  requested_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  delivery_deadline_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  assigned_admin_id uuid REFERENCES public.platform_admins(id) ON DELETE SET NULL,
  assigned_admin_email text NOT NULL DEFAULT '',
  assigned_admin_name text NOT NULL DEFAULT '',
  admin_notes text NOT NULL DEFAULT ''
    CONSTRAINT chk_store_impl_admin_notes_len CHECK (char_length(admin_notes) <= 4000),
  last_status_reason text NOT NULL DEFAULT ''
    CONSTRAINT chk_store_impl_reason_len CHECK (char_length(last_status_reason) <= 1000),
  created_by_admin_id uuid REFERENCES public.platform_admins(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_store_impl_completed_requires_started CHECK (
    status <> 'completed' OR (started_at IS NOT NULL AND completed_at IS NOT NULL)
  ),
  CONSTRAINT chk_store_impl_cancelled_requires_timestamp CHECK (
    status <> 'cancelled' OR cancelled_at IS NOT NULL
  ),
  CONSTRAINT chk_store_impl_deadline_after_start CHECK (
    delivery_deadline_at IS NULL OR started_at IS NULL OR delivery_deadline_at >= started_at
  )
);

COMMENT ON TABLE public.store_implementations IS
  'Solicitacoes do servico "MGW — Montamos sua loja em ate 24 horas" vinculadas a estabelecimento e proprietario reais.';

-- Impede mais de uma solicitacao em aberto por estabelecimento
CREATE UNIQUE INDEX IF NOT EXISTS uq_store_implementations_active_tenant
  ON public.store_implementations (tenant_id)
  WHERE status IN ('awaiting_setup', 'in_setup', 'waiting_client_info', 'in_review');

CREATE INDEX IF NOT EXISTS idx_store_implementations_queue
  ON public.store_implementations (status, requested_at ASC);

CREATE INDEX IF NOT EXISTS idx_store_implementations_deadline
  ON public.store_implementations (delivery_deadline_at ASC)
  WHERE delivery_deadline_at IS NOT NULL
    AND status IN ('in_setup', 'waiting_client_info', 'in_review');

CREATE INDEX IF NOT EXISTS idx_store_implementations_assigned
  ON public.store_implementations (assigned_admin_id, status);

CREATE TABLE IF NOT EXISTS public.store_implementation_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  implementation_id uuid NOT NULL REFERENCES public.store_implementations(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  event_type text NOT NULL
    CONSTRAINT chk_store_impl_history_event_type CHECK (
      event_type IN (
        'created',
        'status_changed',
        'assigned_admin',
        'deadline_updated',
        'notes_updated'
      )
    ),
  from_status text,
  to_status text,
  actor_admin_id uuid REFERENCES public.platform_admins(id) ON DELETE SET NULL,
  actor_admin_email text NOT NULL DEFAULT '',
  actor_admin_name text NOT NULL DEFAULT '',
  reason text NOT NULL DEFAULT ''
    CONSTRAINT chk_store_impl_history_reason_len CHECK (char_length(reason) <= 1000),
  notes_snapshot text,
  previous_deadline_at timestamptz,
  new_deadline_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT chk_store_impl_history_metadata_object CHECK (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.store_implementation_history IS
  'Trilha cronologica imutavel (append-only) das movimentacoes, atribuicoes e prazos de cada implantacao de loja.';

CREATE INDEX IF NOT EXISTS idx_store_impl_history_impl_created
  ON public.store_implementation_history (implementation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_store_impl_history_tenant_created
  ON public.store_implementation_history (tenant_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. TRIGGERS DE INTEGRIDADE, IMUTABILIDADE E PRESERVACAO DE PRAZO
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.prevent_store_implementation_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Registros em store_implementation_history sao imutaveis e nao podem ser alterados ou excluidos.';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_store_implementation_history_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_store_impl_history_immutable ON public.store_implementation_history;
CREATE TRIGGER trg_store_impl_history_immutable
  BEFORE UPDATE OR DELETE ON public.store_implementation_history
  FOR EACH ROW EXECUTE FUNCTION public.prevent_store_implementation_history_mutation();

CREATE OR REPLACE FUNCTION public.guard_store_implementation_sla_invariants()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- Impede apagar started_at apos inicio efetivo da implantacao
  IF OLD.started_at IS NOT NULL AND NEW.started_at IS NULL THEN
    RAISE EXCEPTION 'started_at nao pode ser removido apos o inicio da implantacao.';
  END IF;

  IF OLD.started_at IS NOT NULL AND NEW.started_at IS DISTINCT FROM OLD.started_at THEN
    RAISE EXCEPTION 'started_at original nao pode ser alterado apos o inicio da implantacao.';
  END IF;

  -- Impede reiniciar ou sobrescrever delivery_deadline_at fora do RPC autorizado de ajuste
  IF OLD.delivery_deadline_at IS NOT NULL
     AND NEW.delivery_deadline_at IS DISTINCT FROM OLD.delivery_deadline_at
     AND coalesce(current_setting('mgw.allow_impl_deadline_adjust', true), '') <> 'true' THEN
    RAISE EXCEPTION 'O prazo de entrega (24h) nao pode ser reiniciado ou alterado em mudancas de status.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_store_implementation_sla_invariants() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_store_implementations_sla_guard ON public.store_implementations;
CREATE TRIGGER trg_store_implementations_sla_guard
  BEFORE UPDATE ON public.store_implementations
  FOR EACH ROW EXECUTE FUNCTION public.guard_store_implementation_sla_invariants();

DROP TRIGGER IF EXISTS trg_store_implementations_updated_at ON public.store_implementations;
CREATE TRIGGER trg_store_implementations_updated_at
  BEFORE UPDATE ON public.store_implementations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY (RLS) E ISOLAMENTO MULTI-TENANT
-- ----------------------------------------------------------------------------

ALTER TABLE public.store_implementations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_implementation_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.store_implementations,
  public.store_implementation_history
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE
  public.store_implementations,
  public.store_implementation_history
TO authenticated;

-- Admins autorizados da plataforma (leitura)
DROP POLICY IF EXISTS store_implementations_admin_select ON public.store_implementations;
CREATE POLICY store_implementations_admin_select
  ON public.store_implementations
  FOR SELECT
  TO authenticated
  USING (public.is_platform_admin(ARRAY['super_admin', 'support', 'finance']));

-- Proprietarios/admins do proprio estabelecimento podem consultar apenas sua solicitacao
DROP POLICY IF EXISTS store_implementations_tenant_owner_select ON public.store_implementations;
CREATE POLICY store_implementations_tenant_owner_select
  ON public.store_implementations
  FOR SELECT
  TO authenticated
  USING (public.has_tenant_role(tenant_id, ARRAY['owner', 'admin']));

-- Historico completo visivel para admins autorizados
DROP POLICY IF EXISTS store_implementation_history_admin_select ON public.store_implementation_history;
CREATE POLICY store_implementation_history_admin_select
  ON public.store_implementation_history
  FOR SELECT
  TO authenticated
  USING (public.is_platform_admin(ARRAY['super_admin', 'support', 'finance']));

-- Clientes do proprio estabelecimento veem apenas movimentacoes publicas (nunca notas internas)
DROP POLICY IF EXISTS store_implementation_history_tenant_owner_select ON public.store_implementation_history;
CREATE POLICY store_implementation_history_tenant_owner_select
  ON public.store_implementation_history
  FOR SELECT
  TO authenticated
  USING (
    event_type <> 'notes_updated'
    AND public.has_tenant_role(tenant_id, ARRAY['owner', 'admin'])
  );

-- ----------------------------------------------------------------------------
-- 4. RPCS ADMINISTRATIVOS AUDITADOS (MODULO IMPLANTACAO DE LOJAS — ETAPA 02)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_list_implementation_assignees()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_items jsonb;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  SELECT coalesce(jsonb_agg(row_to_json(a) ORDER BY a.display_name ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      pa.id,
      pa.user_id,
      pa.email,
      coalesce(nullif(btrim(pa.full_name), ''), pa.email) AS display_name,
      pa.full_name,
      pa.role
    FROM public.platform_admins pa
    WHERE pa.active = true
      AND pa.role IN ('super_admin', 'support')
  ) a;

  RETURN v_items;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_store_implementation_candidates(
  p_search text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_search text := '%' || lower(btrim(coalesce(p_search, ''))) || '%';
  v_items jsonb;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  SELECT coalesce(jsonb_agg(row_to_json(c)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      t.id AS tenant_id,
      t.name AS establishment_name,
      t.slug AS tenant_slug,
      public.normalize_tenant_segment(t.business_segment) AS business_segment,
      t.status AS tenant_status,
      t.is_founder_account,
      t.billing_exempt,
      t.created_at AS tenant_created_at,
      owner_data.owner_user_id,
      owner_data.responsible_name,
      owner_data.registered_email,
      s.status AS subscription_status,
      s.plan_code,
      active_impl.id AS active_implementation_id,
      active_impl.status AS active_implementation_status,
      completed_impl.id AS last_completed_implementation_id,
      completed_impl.completed_at AS last_completed_at
    FROM public.tenants t
    LEFT JOIN public.shop_settings ss ON ss.tenant_id = t.id
    LEFT JOIN public.subscriptions s ON s.tenant_id = t.id
    LEFT JOIN LATERAL (
      SELECT
        tm.user_id AS owner_user_id,
        coalesce(
          nullif(btrim(up.full_name), ''),
          nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
          nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
          coalesce(nullif(btrim(tm.email), ''), lower(btrim(u.email)))
        ) AS responsible_name,
        lower(btrim(coalesce(nullif(btrim(u.email), ''), nullif(btrim(tm.email), ''), ss.owner_email, ''))) AS registered_email
      FROM public.tenant_members tm
      JOIN auth.users u ON u.id = tm.user_id AND u.deleted_at IS NULL
      LEFT JOIN public.user_profiles up ON up.user_id = tm.user_id
      WHERE tm.tenant_id = t.id
        AND tm.active = true
        AND tm.user_id IS NOT NULL
      ORDER BY CASE tm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, tm.created_at ASC
      LIMIT 1
    ) owner_data ON true
    LEFT JOIN LATERAL (
      SELECT si.id, si.status
      FROM public.store_implementations si
      WHERE si.tenant_id = t.id
        AND si.status IN ('awaiting_setup', 'in_setup', 'waiting_client_info', 'in_review')
      LIMIT 1
    ) active_impl ON true
    LEFT JOIN LATERAL (
      SELECT si.id, si.completed_at
      FROM public.store_implementations si
      WHERE si.tenant_id = t.id
        AND si.status = 'completed'
      ORDER BY si.completed_at DESC NULLS LAST
      LIMIT 1
    ) completed_impl ON true
    WHERE t.status <> 'archived'
      AND (
        v_search = '%%'
        OR lower(t.name) LIKE v_search
        OR lower(t.slug) LIKE v_search
        OR lower(coalesce(owner_data.registered_email, ss.owner_email, '')) LIKE v_search
        OR lower(coalesce(owner_data.responsible_name, '')) LIKE v_search
      )
    ORDER BY
      CASE WHEN active_impl.id IS NULL THEN 0 ELSE 1 END,
      t.created_at DESC
    LIMIT 100
  ) c;

  RETURN v_items;
END;
$$;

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
      dm.slug AS digital_menu_slug,
      coalesce(dm.is_active, false) AS digital_menu_active,
      si.responsible_name,
      si.registered_email,
      si.requested_at,
      si.started_at,
      si.delivery_deadline_at,
      si.completed_at,
      si.cancelled_at,
      si.status,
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

CREATE OR REPLACE FUNCTION public.admin_create_store_implementation(
  p_tenant_id uuid,
  p_assigned_admin_id uuid DEFAULT NULL,
  p_notes text DEFAULT '',
  p_allow_reimplementation boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_owner_user_id uuid;
  v_responsible_name text;
  v_registered_email text;
  v_active_impl_id uuid;
  v_completed_impl_id uuid;
  v_assignee public.platform_admins%ROWTYPE;
  v_clean_notes text := left(btrim(coalesce(p_notes, '')), 4000);
  v_now timestamptz := now();
  v_created public.store_implementations%ROWTYPE;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Selecione um estabelecimento valido para criar a solicitacao de implantacao.';
  END IF;

  SELECT * INTO v_tenant FROM public.tenants WHERE id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Estabelecimento nao encontrado.';
  END IF;

  IF v_tenant.status = 'archived' THEN
    RAISE EXCEPTION 'Estabelecimentos arquivados nao podem receber novas solicitacoes de implantacao.';
  END IF;

  -- Impede duplicidade enquanto houver implantacao em andamento
  SELECT id INTO v_active_impl_id
  FROM public.store_implementations
  WHERE tenant_id = p_tenant_id
    AND status IN ('awaiting_setup', 'in_setup', 'waiting_client_info', 'in_review')
  LIMIT 1;

  IF v_active_impl_id IS NOT NULL THEN
    RAISE EXCEPTION 'Ja existe uma solicitacao de implantacao ativa para este estabelecimento.';
  END IF;

  -- Verifica se o estabelecimento ja possui implantacao concluida anterior
  SELECT id INTO v_completed_impl_id
  FROM public.store_implementations
  WHERE tenant_id = p_tenant_id
    AND status = 'completed'
  LIMIT 1;

  IF v_completed_impl_id IS NOT NULL AND NOT coalesce(p_allow_reimplementation, false) THEN
    RAISE EXCEPTION 'Este estabelecimento ja possui uma implantacao concluida registrada. Confirme explicitamente caso deseje abrir uma nova implantacao assistida.';
  END IF;

  -- Localiza o proprietario/responsavel real vinculado ao estabelecimento
  SELECT
    tm.user_id,
    coalesce(
      nullif(btrim(up.full_name), ''),
      nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
      nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
      coalesce(nullif(btrim(tm.email), ''), lower(btrim(u.email)))
    ),
    lower(btrim(coalesce(nullif(btrim(u.email), ''), nullif(btrim(tm.email), ''), '')))
  INTO v_owner_user_id, v_responsible_name, v_registered_email
  FROM public.tenant_members tm
  JOIN auth.users u ON u.id = tm.user_id AND u.deleted_at IS NULL
  LEFT JOIN public.user_profiles up ON up.user_id = tm.user_id
  WHERE tm.tenant_id = p_tenant_id
    AND tm.active = true
    AND tm.user_id IS NOT NULL
  ORDER BY CASE tm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, tm.created_at ASC
  LIMIT 1;

  IF v_owner_user_id IS NULL OR char_length(coalesce(v_registered_email, '')) < 3 THEN
    RAISE EXCEPTION 'Nao e possivel criar solicitacao sem um proprietario/responsavel real com conta ativa vinculada ao estabelecimento.';
  END IF;

  -- Resolve administrador responsavel (padrao: admin logado se omitido)
  IF p_assigned_admin_id IS NOT NULL THEN
    SELECT * INTO v_assignee
    FROM public.platform_admins
    WHERE id = p_assigned_admin_id
      AND active = true
      AND role IN ('super_admin', 'support');
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Administrador responsavel selecionado e invalido ou inativo.';
    END IF;
  ELSE
    v_assignee := v_admin;
  END IF;

  INSERT INTO public.store_implementations (
    tenant_id,
    owner_user_id,
    responsible_name,
    registered_email,
    status,
    requested_at,
    assigned_admin_id,
    assigned_admin_email,
    assigned_admin_name,
    admin_notes,
    created_by_admin_id,
    created_at,
    updated_at
  )
  VALUES (
    p_tenant_id,
    v_owner_user_id,
    left(coalesce(nullif(btrim(v_responsible_name), ''), v_registered_email), 160),
    v_registered_email,
    'awaiting_setup',
    v_now,
    v_assignee.id,
    v_assignee.email,
    coalesce(nullif(btrim(v_assignee.full_name), ''), v_assignee.email),
    v_clean_notes,
    v_admin.id,
    v_now,
    v_now
  )
  RETURNING * INTO v_created;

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
    notes_snapshot,
    metadata,
    created_at
  )
  VALUES (
    v_created.id,
    p_tenant_id,
    'created',
    NULL,
    'awaiting_setup',
    v_admin.id,
    v_admin.email,
    coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    'Solicitacao de implantacao registrada na fila operacional.',
    CASE WHEN char_length(v_clean_notes) > 0 THEN v_clean_notes ELSE NULL END,
    jsonb_build_object(
      'tenantSlug', v_tenant.slug,
      'tenantName', v_tenant.name,
      'assignedAdminEmail', v_assignee.email,
      'ownerUserId', v_owner_user_id
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_created',
    'store_implementation',
    v_created.id::text,
    NULL,
    jsonb_build_object(
      'tenantId', p_tenant_id,
      'tenantName', v_tenant.name,
      'ownerUserId', v_owner_user_id,
      'registeredEmail', v_registered_email,
      'status', v_created.status,
      'assignedAdminEmail', v_assignee.email
    ),
    'Criacao de solicitacao de implantacao de loja'
  );

  RETURN jsonb_build_object(
    'id', v_created.id,
    'tenantId', v_created.tenant_id,
    'status', v_created.status,
    'requestedAt', v_created.requested_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_transition_store_implementation_status(
  p_implementation_id uuid,
  p_next_status text,
  p_reason text DEFAULT '',
  p_assigned_admin_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_row public.store_implementations%ROWTYPE;
  v_next text := lower(btrim(coalesce(p_next_status, '')));
  v_clean_reason text := left(btrim(coalesce(p_reason, '')), 1000);
  v_now timestamptz := now();
  v_new_started_at timestamptz;
  v_new_deadline_at timestamptz;
  v_new_completed_at timestamptz;
  v_new_cancelled_at timestamptz;
  v_assignee public.platform_admins%ROWTYPE;
  v_assigned_changed boolean := false;
  v_updated public.store_implementations%ROWTYPE;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL THEN
    RAISE EXCEPTION 'Informe a solicitacao de implantacao.';
  END IF;

  IF v_next NOT IN ('awaiting_setup', 'in_setup', 'waiting_client_info', 'in_review', 'completed', 'cancelled') THEN
    RAISE EXCEPTION 'Status de implantacao invalido: %', p_next_status;
  END IF;

  SELECT * INTO v_row
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_row.status = v_next THEN
    RAISE EXCEPTION 'A solicitacao ja se encontra no estado informado.';
  END IF;

  IF v_row.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem novas mudancas de status.', v_row.status;
  END IF;

  -- Matriz estrita de transicoes permitidas
  IF v_row.status = 'awaiting_setup' AND v_next NOT IN ('in_setup', 'waiting_client_info', 'cancelled') THEN
    RAISE EXCEPTION 'Transicao invalida: uma solicitacao aguardando implantacao deve ser iniciada antes de ir para revisao ou conclusao.';
  ELSIF v_row.status = 'in_setup' AND v_next NOT IN ('waiting_client_info', 'in_review', 'completed', 'cancelled') THEN
    RAISE EXCEPTION 'Transicao de status nao permitida a partir de Em implantacao.';
  ELSIF v_row.status = 'waiting_client_info' AND v_next NOT IN ('in_setup', 'in_review', 'cancelled') THEN
    RAISE EXCEPTION 'Transicao de status nao permitida a partir de Aguardando informacoes do cliente.';
  ELSIF v_row.status = 'in_review' AND v_next NOT IN ('in_setup', 'waiting_client_info', 'completed', 'cancelled') THEN
    RAISE EXCEPTION 'Transicao de status nao permitida a partir de Em revisao.';
  END IF;

  -- Justificativa obrigatoria para pendencia do cliente ou cancelamento
  IF v_next IN ('waiting_client_info', 'cancelled') AND char_length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Informe uma justificativa clara (minimo 3 caracteres) para este estado.';
  END IF;

  -- Conclusao exige que a implantacao tenha sido efetivamente iniciada
  IF v_next = 'completed' AND v_row.started_at IS NULL THEN
    RAISE EXCEPTION 'Nao e permitido concluir uma solicitacao que nunca teve a implantacao iniciada.';
  END IF;

  -- Se voltar de waiting_client_info para in_review sem nunca ter iniciado, bloqueia
  IF v_next = 'in_review' AND v_row.started_at IS NULL THEN
    RAISE EXCEPTION 'Inicie a implantacao antes de encaminhar a loja para revisao.';
  END IF;

  -- Calculo do prazo de 24h: inicia SOMENTE na primeira entrada em in_setup e nunca e reiniciado
  v_new_started_at := v_row.started_at;
  v_new_deadline_at := v_row.delivery_deadline_at;

  IF v_next = 'in_setup' AND v_row.started_at IS NULL THEN
    v_new_started_at := v_now;
    v_new_deadline_at := v_now + interval '24 hours';
  END IF;

  v_new_completed_at := CASE WHEN v_next = 'completed' THEN v_now ELSE v_row.completed_at END;
  v_new_cancelled_at := CASE WHEN v_next = 'cancelled' THEN v_now ELSE v_row.cancelled_at END;

  -- Atribuicao de admin responsavel opcional durante a transicao (ou assume quem iniciou se estava sem responsavel)
  IF p_assigned_admin_id IS NOT NULL AND p_assigned_admin_id IS DISTINCT FROM v_row.assigned_admin_id THEN
    SELECT * INTO v_assignee
    FROM public.platform_admins
    WHERE id = p_assigned_admin_id AND active = true AND role IN ('super_admin', 'support');
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Administrador responsavel selecionado e invalido ou inativo.';
    END IF;
    v_assigned_changed := true;
  ELSIF v_row.assigned_admin_id IS NULL AND v_next = 'in_setup' THEN
    v_assignee := v_admin;
    v_assigned_changed := true;
  END IF;

  UPDATE public.store_implementations
  SET
    status = v_next,
    started_at = v_new_started_at,
    delivery_deadline_at = v_new_deadline_at,
    completed_at = v_new_completed_at,
    cancelled_at = v_new_cancelled_at,
    last_status_reason = v_clean_reason,
    assigned_admin_id = CASE WHEN v_assigned_changed THEN v_assignee.id ELSE assigned_admin_id END,
    assigned_admin_email = CASE WHEN v_assigned_changed THEN v_assignee.email ELSE assigned_admin_email END,
    assigned_admin_name = CASE
      WHEN v_assigned_changed THEN coalesce(nullif(btrim(v_assignee.full_name), ''), v_assignee.email)
      ELSE assigned_admin_name
    END,
    updated_at = v_now
  WHERE id = p_implementation_id
  RETURNING * INTO v_updated;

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
    v_row.tenant_id,
    'status_changed',
    v_row.status,
    v_next,
    v_admin.id,
    v_admin.email,
    coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    CASE
      WHEN char_length(v_clean_reason) > 0 THEN v_clean_reason
      WHEN v_next = 'in_setup' AND v_row.started_at IS NULL THEN 'Implantacao iniciada; prazo de 24 horas ativado.'
      WHEN v_next = 'completed' THEN 'Implantacao marcada como concluida.'
      ELSE 'Movimentacao de estado registrada.'
    END,
    jsonb_build_object(
      'startedAt', v_updated.started_at,
      'deliveryDeadlineAt', v_updated.delivery_deadline_at,
      'completedAt', v_updated.completed_at,
      'cancelledAt', v_updated.cancelled_at
    ),
    v_now
  );

  IF v_assigned_changed THEN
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
      v_row.tenant_id,
      'assigned_admin',
      v_next,
      v_next,
      v_admin.id,
      v_admin.email,
      coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
      'Administrador responsavel atribuido: ' || coalesce(nullif(btrim(v_assignee.full_name), ''), v_assignee.email),
      jsonb_build_object('assignedAdminId', v_assignee.id, 'assignedAdminEmail', v_assignee.email),
      v_now + interval '1 millisecond'
    );
  END IF;

  PERFORM public.write_platform_audit_log(
    v_admin,
    CASE WHEN v_next = 'cancelled' THEN 'store_implementation_cancelled' ELSE 'store_implementation_status_updated' END,
    'store_implementation',
    p_implementation_id::text,
    jsonb_build_object(
      'status', v_row.status,
      'startedAt', v_row.started_at,
      'deliveryDeadlineAt', v_row.delivery_deadline_at
    ),
    jsonb_build_object(
      'status', v_updated.status,
      'startedAt', v_updated.started_at,
      'deliveryDeadlineAt', v_updated.delivery_deadline_at,
      'completedAt', v_updated.completed_at,
      'cancelledAt', v_updated.cancelled_at
    ),
    coalesce(nullif(v_clean_reason, ''), 'Transicao de status de implantacao')
  );

  RETURN jsonb_build_object(
    'id', v_updated.id,
    'status', v_updated.status,
    'started_at', v_updated.started_at,
    'delivery_deadline_at', v_updated.delivery_deadline_at,
    'completed_at', v_updated.completed_at,
    'cancelled_at', v_updated.cancelled_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_store_implementation_notes(
  p_implementation_id uuid,
  p_admin_notes text,
  p_assigned_admin_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_row public.store_implementations%ROWTYPE;
  v_clean_notes text := left(btrim(coalesce(p_admin_notes, '')), 4000);
  v_assignee public.platform_admins%ROWTYPE;
  v_assigned_changed boolean := false;
  v_notes_changed boolean := false;
  v_now timestamptz := now();
  v_updated public.store_implementations%ROWTYPE;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL THEN
    RAISE EXCEPTION 'Informe a solicitacao de implantacao.';
  END IF;

  SELECT * INTO v_row
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  v_notes_changed := v_clean_notes IS DISTINCT FROM v_row.admin_notes;

  IF p_assigned_admin_id IS NOT NULL AND p_assigned_admin_id IS DISTINCT FROM v_row.assigned_admin_id THEN
    SELECT * INTO v_assignee
    FROM public.platform_admins
    WHERE id = p_assigned_admin_id AND active = true AND role IN ('super_admin', 'support');
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Administrador responsavel selecionado e invalido ou inativo.';
    END IF;
    v_assigned_changed := true;
  END IF;

  IF NOT v_notes_changed AND NOT v_assigned_changed THEN
    RETURN jsonb_build_object('id', v_row.id, 'updated', false);
  END IF;

  UPDATE public.store_implementations
  SET
    admin_notes = v_clean_notes,
    assigned_admin_id = CASE WHEN v_assigned_changed THEN v_assignee.id ELSE assigned_admin_id END,
    assigned_admin_email = CASE WHEN v_assigned_changed THEN v_assignee.email ELSE assigned_admin_email END,
    assigned_admin_name = CASE
      WHEN v_assigned_changed THEN coalesce(nullif(btrim(v_assignee.full_name), ''), v_assignee.email)
      ELSE assigned_admin_name
    END,
    updated_at = v_now
  WHERE id = p_implementation_id
  RETURNING * INTO v_updated;

  IF v_assigned_changed THEN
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
      v_row.tenant_id,
      'assigned_admin',
      v_row.status,
      v_row.status,
      v_admin.id,
      v_admin.email,
      coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
      'Responsavel alterado para ' || coalesce(nullif(btrim(v_assignee.full_name), ''), v_assignee.email),
      jsonb_build_object(
        'previousAdminEmail', v_row.assigned_admin_email,
        'assignedAdminEmail', v_assignee.email
      ),
      v_now
    );

    PERFORM public.write_platform_audit_log(
      v_admin,
      'store_implementation_assigned',
      'store_implementation',
      p_implementation_id::text,
      jsonb_build_object('assignedAdminEmail', v_row.assigned_admin_email),
      jsonb_build_object('assignedAdminEmail', v_assignee.email),
      'Atribuicao de administrador responsavel pela implantacao'
    );
  END IF;

  IF v_notes_changed THEN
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
      notes_snapshot,
      created_at
    )
    VALUES (
      p_implementation_id,
      v_row.tenant_id,
      'notes_updated',
      v_row.status,
      v_row.status,
      v_admin.id,
      v_admin.email,
      coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
      'Observacoes administrativas internas atualizadas.',
      v_clean_notes,
      v_now + interval '1 millisecond'
    );

    PERFORM public.write_platform_audit_log(
      v_admin,
      'store_implementation_notes_updated',
      'store_implementation',
      p_implementation_id::text,
      NULL,
      jsonb_build_object('notesLength', char_length(v_clean_notes)),
      'Atualizacao de observacoes internas da implantacao'
    );
  END IF;

  RETURN jsonb_build_object(
    'id', v_updated.id,
    'updated', true,
    'admin_notes', v_updated.admin_notes,
    'assigned_admin_id', v_updated.assigned_admin_id,
    'assigned_admin_email', v_updated.assigned_admin_email,
    'assigned_admin_name', v_updated.assigned_admin_name
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_store_implementation_deadline(
  p_implementation_id uuid,
  p_new_deadline_at timestamptz,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_row public.store_implementations%ROWTYPE;
  v_clean_reason text := left(btrim(coalesce(p_reason, '')), 1000);
  v_now timestamptz := now();
  v_updated public.store_implementations%ROWTYPE;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin'], true);

  IF p_implementation_id IS NULL OR p_new_deadline_at IS NULL THEN
    RAISE EXCEPTION 'Informe a solicitacao e o novo prazo previsto.';
  END IF;

  IF char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'Informe a justificativa administrativa do ajuste de prazo (minimo 5 caracteres).';
  END IF;

  SELECT * INTO v_row
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_row.started_at IS NULL THEN
    RAISE EXCEPTION 'O prazo de 24 horas so pode ser ajustado apos o inicio da implantacao.';
  END IF;

  IF p_new_deadline_at < v_row.started_at THEN
    RAISE EXCEPTION 'O novo prazo nao pode ser anterior ao inicio da implantacao.';
  END IF;

  PERFORM set_config('mgw.allow_impl_deadline_adjust', 'true', true);

  UPDATE public.store_implementations
  SET
    delivery_deadline_at = p_new_deadline_at,
    updated_at = v_now
  WHERE id = p_implementation_id
  RETURNING * INTO v_updated;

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
    previous_deadline_at,
    new_deadline_at,
    created_at
  )
  VALUES (
    p_implementation_id,
    v_row.tenant_id,
    'deadline_updated',
    v_row.status,
    v_row.status,
    v_admin.id,
    v_admin.email,
    coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_clean_reason,
    v_row.delivery_deadline_at,
    p_new_deadline_at,
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_deadline_updated',
    'store_implementation',
    p_implementation_id::text,
    jsonb_build_object('deliveryDeadlineAt', v_row.delivery_deadline_at),
    jsonb_build_object('deliveryDeadlineAt', p_new_deadline_at),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'id', v_updated.id,
    'delivery_deadline_at', v_updated.delivery_deadline_at
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. PERMISSOES ESTRITAS NOS RPCS
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.admin_list_implementation_assignees() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_implementation_assignees() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_list_store_implementation_candidates(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_store_implementation_candidates(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_list_store_implementations(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_store_implementations(text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_get_store_implementation_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_store_implementation_detail(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_create_store_implementation(uuid, uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_store_implementation(uuid, uuid, text, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_transition_store_implementation_status(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_transition_store_implementation_status(uuid, text, text, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_update_store_implementation_notes(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_store_implementation_notes(uuid, text, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_update_store_implementation_deadline(uuid, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_store_implementation_deadline(uuid, timestamptz, text) TO authenticated, service_role;

COMMIT;
