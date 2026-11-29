-- ============================================================================
-- ETAPA 9 — SUPER ADMIN MULTISSEGMENTO (LANCHONETE + ADEGA + EXTENSIBILIDADE)
-- Migration: 20261129130000_etapa9_super_admin_multisegment.sql
--
-- Regras obrigatorias:
--   * 100% ADITIVA e idempotente sobre o schema existente.
--   * Nao altera dados ou configuracoes existentes dos estabelecimentos.
--   * Preserva RLS, RBAC, MFA AAL2, trilha imutavel em platform_audit_logs
--     e todas as funcoes administrativas existentes.
--   * Estabelecimentos antigos ou sem business_segment definido sao tratados
--     como 'lanchonete' de forma consistente.
--   * Receita da plataforma considera exclusivamente assinaturas e cobrancas
--     reais (subscriptions / platform_payments), nunca faturamento dos tenants.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. NORMALIZACAO E INDICE MULTISSEGMENTO EM TENANTS
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.normalize_tenant_segment(p_segment text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(nullif(lower(btrim(p_segment)), ''), 'lanchonete');
$$;

REVOKE ALL ON FUNCTION public.normalize_tenant_segment(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.normalize_tenant_segment(text) TO authenticated, service_role;

CREATE INDEX IF NOT EXISTS idx_tenants_business_segment_status
  ON public.tenants (business_segment, status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. OVERVIEW EXECUTIVO MULTISSEGMENTO + COMPARATIVO POR SEGMENTO
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.admin_get_platform_overview();
DROP FUNCTION IF EXISTS public.admin_get_platform_overview(text);

CREATE OR REPLACE FUNCTION public.admin_get_platform_overview(
  p_segment text DEFAULT 'all'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_now timestamptz := now();
  v_7d timestamptz := now() - interval '7 days';
  v_30d timestamptz := now() - interval '30 days';
  v_month_start timestamptz := date_trunc('month', now());
  v_prev_month_start timestamptz := date_trunc('month', now()) - interval '1 month';
  v_segment_filter text := lower(btrim(coalesce(nullif(p_segment, ''), 'all')));

  v_total_clients integer;
  v_total_tenants integer;
  v_active_tenants integer;
  v_suspended_tenants integer;
  v_founder_tenants integer;
  v_lanchonete_tenants integer;
  v_adega_tenants integer;

  v_new_tenants_7d integer;
  v_new_tenants_30d integer;
  v_new_tenants_month integer;

  v_trial_active integer;
  v_paid_active integer;
  v_past_due integer;
  v_cancelled_or_expired integer;
  v_expired_subscriptions integer;
  v_cancelled_subscriptions integer;
  v_retention_active integer;
  v_mrr_cents bigint;

  v_approved_payments_cents bigint;
  v_approved_month_cents bigint;
  v_pending_payments_count integer;
  v_failed_payments_count integer;
  v_open_tickets_count integer;
  v_webhook_failed_count integer;
  v_total_sales_30d integer;
  v_total_online_orders_30d integer;

  v_monthly_series jsonb;
  v_recent_tenants jsonb;
  v_segment_breakdown jsonb;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support', 'finance'], false);

  IF v_segment_filter = 'all' THEN
    SELECT count(DISTINCT u.id)::integer INTO v_total_clients
    FROM auth.users u
    WHERE u.deleted_at IS NULL;
  ELSE
    SELECT count(DISTINCT tm.user_id)::integer INTO v_total_clients
    FROM public.tenant_members tm
    JOIN public.tenants t ON t.id = tm.tenant_id
    JOIN auth.users u ON u.id = tm.user_id
    WHERE u.deleted_at IS NULL
      AND public.normalize_tenant_segment(t.business_segment) = v_segment_filter;
  END IF;

  -- Totais globais por segmento conhecidos (sempre calculados na visao geral)
  SELECT
    count(*) FILTER (WHERE public.normalize_tenant_segment(t.business_segment) = 'lanchonete')::integer,
    count(*) FILTER (WHERE public.normalize_tenant_segment(t.business_segment) = 'adega')::integer
  INTO v_lanchonete_tenants, v_adega_tenants
  FROM public.tenants t;

  -- Indicadores do recorte ativo (todos ou segmento filtrado)
  SELECT
    count(*)::integer,
    count(*) FILTER (WHERE t.status = 'active')::integer,
    count(*) FILTER (WHERE t.status = 'suspended')::integer,
    count(*) FILTER (WHERE t.is_founder_account = true)::integer,
    count(*) FILTER (WHERE t.created_at >= v_7d)::integer,
    count(*) FILTER (WHERE t.created_at >= v_30d)::integer,
    count(*) FILTER (WHERE t.created_at >= v_month_start)::integer
  INTO
    v_total_tenants,
    v_active_tenants,
    v_suspended_tenants,
    v_founder_tenants,
    v_new_tenants_7d,
    v_new_tenants_30d,
    v_new_tenants_month
  FROM public.tenants t
  WHERE (
    v_segment_filter = 'all'
    OR public.normalize_tenant_segment(t.business_segment) = v_segment_filter
  );

  SELECT
    count(*) FILTER (
      WHERE s.status = 'trialing'
        AND (s.trial_ends_at IS NULL OR s.trial_ends_at > v_now)
    )::integer,
    count(*) FILTER (WHERE s.status IN ('authorized', 'active'))::integer,
    count(*) FILTER (WHERE s.status IN ('past_due', 'paused'))::integer,
    count(*) FILTER (WHERE s.status IN ('cancelled', 'expired', 'suspended'))::integer,
    count(*) FILTER (
      WHERE s.status = 'expired'
         OR (s.status = 'trialing' AND s.trial_ends_at IS NOT NULL AND s.trial_ends_at <= v_now)
    )::integer,
    count(*) FILTER (WHERE s.status = 'cancelled')::integer,
    count(*) FILTER (WHERE s.retention_status = 'active_retention')::integer,
    coalesce(
      sum(s.plan_amount_cents) FILTER (
        WHERE s.status IN ('authorized', 'active') AND t.billing_exempt = false
      ),
      0
    )::bigint
  INTO
    v_trial_active,
    v_paid_active,
    v_past_due,
    v_cancelled_or_expired,
    v_expired_subscriptions,
    v_cancelled_subscriptions,
    v_retention_active,
    v_mrr_cents
  FROM public.subscriptions s
  JOIN public.tenants t ON t.id = s.tenant_id
  WHERE (
    v_segment_filter = 'all'
    OR public.normalize_tenant_segment(t.business_segment) = v_segment_filter
  );

  SELECT
    coalesce(sum(pay.amount_cents) FILTER (WHERE pay.status = 'approved'), 0)::bigint,
    coalesce(
      sum(pay.amount_cents) FILTER (
        WHERE pay.status = 'approved'
          AND date_trunc('month', coalesce(pay.paid_at, pay.created_at)) = v_month_start
      ),
      0
    )::bigint,
    count(*) FILTER (WHERE pay.status IN ('pending', 'in_process'))::integer,
    count(*) FILTER (WHERE pay.status = 'rejected')::integer
  INTO
    v_approved_payments_cents,
    v_approved_month_cents,
    v_pending_payments_count,
    v_failed_payments_count
  FROM public.platform_payments pay
  JOIN public.tenants t ON t.id = pay.tenant_id
  WHERE (
    v_segment_filter = 'all'
    OR public.normalize_tenant_segment(t.business_segment) = v_segment_filter
  );

  SELECT count(*) FILTER (WHERE st.status IN ('open', 'in_progress', 'waiting_client'))::integer
  INTO v_open_tickets_count
  FROM public.support_tickets st
  LEFT JOIN public.tenants t ON t.id = st.tenant_id
  WHERE (
    v_segment_filter = 'all'
    OR (st.tenant_id IS NOT NULL AND public.normalize_tenant_segment(t.business_segment) = v_segment_filter)
  );

  SELECT count(*) FILTER (WHERE ev.processing_status = 'failed')::integer
  INTO v_webhook_failed_count
  FROM public.mp_webhook_events ev
  LEFT JOIN public.tenants t ON t.id = ev.tenant_id
  WHERE (
    v_segment_filter = 'all'
    OR (ev.tenant_id IS NOT NULL AND public.normalize_tenant_segment(t.business_segment) = v_segment_filter)
  );

  SELECT count(*)::integer INTO v_total_sales_30d
  FROM public.sales sa
  JOIN public.tenants t ON t.id = sa.tenant_id
  WHERE sa.created_at >= v_30d
    AND (
      v_segment_filter = 'all'
      OR public.normalize_tenant_segment(t.business_segment) = v_segment_filter
    );

  SELECT count(*)::integer INTO v_total_online_orders_30d
  FROM public.online_orders oo
  JOIN public.tenants t ON t.id = oo.tenant_id
  WHERE oo.created_at >= v_30d
    AND (
      v_segment_filter = 'all'
      OR public.normalize_tenant_segment(t.business_segment) = v_segment_filter
    );

  SELECT coalesce(jsonb_agg(row_to_json(m) ORDER BY m.month_key), '[]'::jsonb)
  INTO v_monthly_series
  FROM (
    SELECT
      to_char(gs.month_start, 'YYYY-MM') AS month_key,
      to_char(gs.month_start, 'Mon/YY') AS label,
      (
        SELECT count(*)::integer
        FROM public.tenants t
        WHERE date_trunc('month', t.created_at) = gs.month_start
          AND (
            v_segment_filter = 'all'
            OR public.normalize_tenant_segment(t.business_segment) = v_segment_filter
          )
      ) AS new_tenants,
      (
        SELECT count(*)::integer
        FROM public.tenants t
        WHERE date_trunc('month', t.created_at) = gs.month_start
          AND public.normalize_tenant_segment(t.business_segment) = 'lanchonete'
      ) AS new_lanchonete,
      (
        SELECT count(*)::integer
        FROM public.tenants t
        WHERE date_trunc('month', t.created_at) = gs.month_start
          AND public.normalize_tenant_segment(t.business_segment) = 'adega'
      ) AS new_adega,
      (
        SELECT count(*)::integer
        FROM public.subscriptions s
        JOIN public.tenants t ON t.id = s.tenant_id
        WHERE date_trunc('month', coalesce(s.current_period_start, s.created_at)) = gs.month_start
          AND s.status IN ('authorized', 'active')
          AND (
            v_segment_filter = 'all'
            OR public.normalize_tenant_segment(t.business_segment) = v_segment_filter
          )
      ) AS new_paid,
      (
        SELECT count(*)::integer
        FROM public.subscriptions s
        JOIN public.tenants t ON t.id = s.tenant_id
        WHERE date_trunc('month', coalesce(s.cancelled_at, s.ended_at, s.updated_at)) = gs.month_start
          AND s.status IN ('cancelled', 'expired')
          AND (
            v_segment_filter = 'all'
            OR public.normalize_tenant_segment(t.business_segment) = v_segment_filter
          )
      ) AS cancellations_count,
      (
        SELECT count(*)::integer
        FROM public.sales sa
        JOIN public.tenants t ON t.id = sa.tenant_id
        WHERE date_trunc('month', sa.created_at) = gs.month_start
          AND (
            v_segment_filter = 'all'
            OR public.normalize_tenant_segment(t.business_segment) = v_segment_filter
          )
      ) AS sales_count,
      (
        SELECT coalesce(sum(pay.amount_cents), 0)::bigint
        FROM public.platform_payments pay
        JOIN public.tenants t ON t.id = pay.tenant_id
        WHERE pay.status = 'approved'
          AND date_trunc('month', coalesce(pay.paid_at, pay.created_at)) = gs.month_start
          AND (
            v_segment_filter = 'all'
            OR public.normalize_tenant_segment(t.business_segment) = v_segment_filter
          )
      ) AS subscription_revenue_cents,
      (
        SELECT coalesce(sum(pay.amount_cents), 0)::bigint
        FROM public.platform_payments pay
        JOIN public.tenants t ON t.id = pay.tenant_id
        WHERE pay.status = 'approved'
          AND date_trunc('month', coalesce(pay.paid_at, pay.created_at)) = gs.month_start
          AND public.normalize_tenant_segment(t.business_segment) = 'lanchonete'
      ) AS revenue_lanchonete_cents,
      (
        SELECT coalesce(sum(pay.amount_cents), 0)::bigint
        FROM public.platform_payments pay
        JOIN public.tenants t ON t.id = pay.tenant_id
        WHERE pay.status = 'approved'
          AND date_trunc('month', coalesce(pay.paid_at, pay.created_at)) = gs.month_start
          AND public.normalize_tenant_segment(t.business_segment) = 'adega'
      ) AS revenue_adega_cents
    FROM generate_series(
      date_trunc('month', v_now) - interval '5 months',
      date_trunc('month', v_now),
      interval '1 month'
    ) AS gs(month_start)
  ) m;

  SELECT coalesce(jsonb_agg(row_to_json(rt)), '[]'::jsonb)
  INTO v_recent_tenants
  FROM (
    SELECT
      t.id,
      t.slug,
      t.name,
      public.normalize_tenant_segment(t.business_segment) AS business_segment,
      t.status,
      t.is_founder_account AS is_founder,
      t.billing_exempt,
      t.onboarding_completed,
      t.created_at,
      ss.owner_email,
      coalesce((
        SELECT coalesce(nullif(btrim(up.full_name), ''), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(btrim(u.raw_user_meta_data ->> 'name'), ''), '')
        FROM public.tenant_members tm
        LEFT JOIN auth.users u ON u.id = tm.user_id
        LEFT JOIN public.user_profiles up ON up.user_id = tm.user_id
        WHERE tm.tenant_id = t.id
        ORDER BY CASE tm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, tm.created_at ASC
        LIMIT 1
      ), '') AS owner_name,
      s.status AS subscription_status,
      s.plan_code,
      s.plan_amount_cents,
      CASE
        WHEN s.plan_code = 'trial' OR s.trial_ends_at IS NOT NULL
          THEN coalesce(s.current_period_start, s.created_at, t.created_at)
        ELSE NULL
      END AS trial_starts_at,
      s.trial_ends_at,
      s.current_period_end
    FROM public.tenants t
    LEFT JOIN public.shop_settings ss ON ss.tenant_id = t.id
    LEFT JOIN public.subscriptions s ON s.tenant_id = t.id
    WHERE (
      v_segment_filter = 'all'
      OR public.normalize_tenant_segment(t.business_segment) = v_segment_filter
    )
    ORDER BY t.created_at DESC
    LIMIT 8
  ) rt;

  -- Comparativo consolidado entre segmentos (extensivel automaticamente a novos segmentos)
  WITH known_segments AS (
    SELECT 'lanchonete'::text AS segment_id
    UNION
    SELECT 'adega'::text AS segment_id
    UNION
    SELECT DISTINCT public.normalize_tenant_segment(business_segment) AS segment_id
    FROM public.tenants
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'segment', ks.segment_id,
        'totalTenants', (
          SELECT count(*)::integer
          FROM public.tenants t
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
        ),
        'activeTenants', (
          SELECT count(*)::integer
          FROM public.tenants t
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND t.status = 'active'
        ),
        'suspendedTenants', (
          SELECT count(*)::integer
          FROM public.tenants t
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND t.status = 'suspended'
        ),
        'archivedTenants', (
          SELECT count(*)::integer
          FROM public.tenants t
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND t.status = 'archived'
        ),
        'trialActive', (
          SELECT count(*)::integer
          FROM public.subscriptions s
          JOIN public.tenants t ON t.id = s.tenant_id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND s.status = 'trialing'
            AND (s.trial_ends_at IS NULL OR s.trial_ends_at > v_now)
        ),
        'paidActive', (
          SELECT count(*)::integer
          FROM public.subscriptions s
          JOIN public.tenants t ON t.id = s.tenant_id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND s.status IN ('authorized', 'active')
        ),
        'expiredSubscriptions', (
          SELECT count(*)::integer
          FROM public.subscriptions s
          JOIN public.tenants t ON t.id = s.tenant_id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND (
              s.status = 'expired'
              OR (s.status = 'trialing' AND s.trial_ends_at IS NOT NULL AND s.trial_ends_at <= v_now)
            )
        ),
        'cancelledSubscriptions', (
          SELECT count(*)::integer
          FROM public.subscriptions s
          JOIN public.tenants t ON t.id = s.tenant_id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND s.status = 'cancelled'
        ),
        'exemptTenants', (
          SELECT count(*)::integer
          FROM public.tenants t
          LEFT JOIN public.subscriptions s ON s.tenant_id = t.id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND (t.billing_exempt = true OR s.status = 'exempt')
        ),
        'newTenantsMonth', (
          SELECT count(*)::integer
          FROM public.tenants t
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND t.created_at >= v_month_start
        ),
        'newTenantsPrevMonth', (
          SELECT count(*)::integer
          FROM public.tenants t
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND t.created_at >= v_prev_month_start
            AND t.created_at < v_month_start
        ),
        'newTenants30d', (
          SELECT count(*)::integer
          FROM public.tenants t
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND t.created_at >= v_30d
        ),
        'mrrCents', (
          SELECT coalesce(sum(s.plan_amount_cents), 0)::bigint
          FROM public.subscriptions s
          JOIN public.tenants t ON t.id = s.tenant_id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND s.status IN ('authorized', 'active')
            AND t.billing_exempt = false
        ),
        'approvedMonthCents', (
          SELECT coalesce(sum(pay.amount_cents), 0)::bigint
          FROM public.platform_payments pay
          JOIN public.tenants t ON t.id = pay.tenant_id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND pay.status = 'approved'
            AND date_trunc('month', coalesce(pay.paid_at, pay.created_at)) = v_month_start
        ),
        'approvedTotalCents', (
          SELECT coalesce(sum(pay.amount_cents), 0)::bigint
          FROM public.platform_payments pay
          JOIN public.tenants t ON t.id = pay.tenant_id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND pay.status = 'approved'
        )
      )
      ORDER BY CASE ks.segment_id WHEN 'lanchonete' THEN 0 WHEN 'adega' THEN 1 ELSE 2 END, ks.segment_id ASC
    ),
    '[]'::jsonb
  )
  INTO v_segment_breakdown
  FROM known_segments ks;

  RETURN jsonb_build_object(
    'appliedSegment', v_segment_filter,
    'totalClients', v_total_clients,
    'totalTenants', v_total_tenants,
    'lanchoneteTenants', v_lanchonete_tenants,
    'adegaTenants', v_adega_tenants,
    'activeTenants', v_active_tenants,
    'suspendedTenants', v_suspended_tenants,
    'founderTenants', v_founder_tenants,
    'newTenants7d', v_new_tenants_7d,
    'newTenants30d', v_new_tenants_30d,
    'newTenantsMonth', v_new_tenants_month,
    'trialActive', v_trial_active,
    'paidActive', v_paid_active,
    'pastDue', v_past_due,
    'cancelledOrExpired', v_cancelled_or_expired,
    'expiredSubscriptions', v_expired_subscriptions,
    'cancelledSubscriptions', v_cancelled_subscriptions,
    'retentionActive', v_retention_active,
    'mrrCents', v_mrr_cents,
    'approvedPaymentsCents', v_approved_payments_cents,
    'approvedMonthCents', v_approved_month_cents,
    'pendingPaymentsCount', v_pending_payments_count,
    'failedPaymentsCount', v_failed_payments_count,
    'openTicketsCount', v_open_tickets_count,
    'webhookFailedCount', v_webhook_failed_count,
    'salesCount30d', v_total_sales_30d,
    'onlineOrdersCount30d', v_total_online_orders_30d,
    'monthlySeries', v_monthly_series,
    'recentTenants', v_recent_tenants,
    'segmentBreakdown', v_segment_breakdown
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. LISTAGEM DE CLIENTES COM SEGMENTO NOS VINCULOS
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_list_clients(
  p_search text DEFAULT '',
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_search text := '%' || lower(btrim(coalesce(p_search, ''))) || '%';
  v_limit integer := greatest(1, least(200, coalesce(p_limit, 50)));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_items jsonb;
  v_total integer;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support', 'finance'], false);

  SELECT count(*)::integer INTO v_total
  FROM auth.users u
  LEFT JOIN public.user_profiles up ON up.user_id = u.id
  WHERE u.deleted_at IS NULL
    AND (
      v_search = '%%'
      OR lower(coalesce(u.email, '')) LIKE v_search
      OR lower(coalesce(up.full_name, '')) LIKE v_search
    );

  SELECT coalesce(jsonb_agg(row_to_json(c)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      u.id AS user_id,
      lower(btrim(coalesce(u.email, ''))) AS email,
      coalesce(
        nullif(up.full_name, ''),
        coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')
      ) AS full_name,
      u.email_confirmed_at,
      u.last_sign_in_at,
      u.created_at,
      u.banned_until,
      up.default_tenant_id,
      coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'memberId', tm.id,
          'tenantId', t.id,
          'tenantName', t.name,
          'tenantSlug', t.slug,
          'tenantStatus', t.status,
          'businessSegment', public.normalize_tenant_segment(t.business_segment),
          'role', tm.role,
          'memberActive', tm.active,
          'isFounder', tm.is_founder,
          'subscriptionStatus', s.status,
          'planCode', s.plan_code
        ) ORDER BY tm.created_at ASC)
        FROM public.tenant_members tm
        JOIN public.tenants t ON t.id = tm.tenant_id
        LEFT JOIN public.subscriptions s ON s.tenant_id = t.id
        WHERE tm.user_id = u.id
      ), '[]'::jsonb) AS memberships,
      EXISTS (
        SELECT 1 FROM public.platform_admins pa
        WHERE pa.user_id = u.id AND pa.active = true
      ) AS is_platform_admin
    FROM auth.users u
    LEFT JOIN public.user_profiles up ON up.user_id = u.id
    WHERE u.deleted_at IS NULL
      AND (
        v_search = '%%'
        OR lower(coalesce(u.email, '')) LIKE v_search
        OR lower(coalesce(up.full_name, '')) LIKE v_search
      )
    ORDER BY u.created_at DESC
    LIMIT v_limit OFFSET v_offset
  ) c;

  RETURN jsonb_build_object(
    'total', v_total,
    'items', v_items
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. LISTAGEM DE ESTABELECIMENTOS MULTISSEGMENTO E FILTROS AVANCADOS
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.admin_list_establishments(text, text, integer, integer);
DROP FUNCTION IF EXISTS public.admin_list_establishments(text, text, integer, integer, text, text, timestamptz, timestamptz);

CREATE OR REPLACE FUNCTION public.admin_list_establishments(
  p_search text DEFAULT '',
  p_status text DEFAULT 'all',
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0,
  p_segment text DEFAULT 'all',
  p_subscription_status text DEFAULT 'all',
  p_created_from timestamptz DEFAULT NULL,
  p_created_to timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_search text := '%' || lower(btrim(coalesce(p_search, ''))) || '%';
  v_status text := coalesce(nullif(lower(btrim(p_status)), ''), 'all');
  v_segment text := coalesce(nullif(lower(btrim(p_segment)), ''), 'all');
  v_sub_status text := coalesce(nullif(lower(btrim(p_subscription_status)), ''), 'all');
  v_limit integer := greatest(1, least(200, coalesce(p_limit, 50)));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_items jsonb;
  v_total integer;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support', 'finance'], false);

  SELECT count(*)::integer INTO v_total
  FROM public.tenants t
  LEFT JOIN public.shop_settings ss ON ss.tenant_id = t.id
  LEFT JOIN public.subscriptions s ON s.tenant_id = t.id
  WHERE (v_status = 'all' OR t.status = v_status)
    AND (v_segment = 'all' OR public.normalize_tenant_segment(t.business_segment) = v_segment)
    AND (
      v_sub_status = 'all'
      OR (v_sub_status = 'paid' AND s.status IN ('authorized', 'active'))
      OR (v_sub_status = 'exempt' AND (t.billing_exempt = true OR t.is_founder_account = true OR s.status = 'exempt'))
      OR (v_sub_status = 'past_due' AND s.status IN ('past_due', 'paused', 'pending'))
      OR (v_sub_status = 'blocked' AND (s.status IN ('suspended', 'cancelled', 'expired') OR t.status <> 'active'))
      OR s.status = v_sub_status
    )
    AND (p_created_from IS NULL OR t.created_at >= p_created_from)
    AND (p_created_to IS NULL OR t.created_at <= p_created_to)
    AND (
      v_search = '%%'
      OR lower(t.name) LIKE v_search
      OR lower(t.slug) LIKE v_search
      OR lower(coalesce(ss.owner_email, '')) LIKE v_search
      OR EXISTS (
        SELECT 1
        FROM public.tenant_members tm
        LEFT JOIN public.user_profiles up ON up.user_id = tm.user_id
        LEFT JOIN auth.users u ON u.id = tm.user_id
        WHERE tm.tenant_id = t.id
          AND tm.role IN ('owner', 'admin')
          AND (
            lower(coalesce(tm.email, '')) LIKE v_search
            OR lower(coalesce(up.full_name, '')) LIKE v_search
            OR lower(coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')) LIKE v_search
          )
      )
    );

  SELECT coalesce(jsonb_agg(row_to_json(e)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      t.id,
      t.slug,
      t.name,
      public.normalize_tenant_segment(t.business_segment) AS business_segment,
      t.status,
      t.is_founder_account,
      t.billing_exempt,
      t.onboarding_completed,
      t.created_at,
      t.updated_at,
      coalesce(nullif(btrim(ss.owner_email), ''), (
        SELECT lower(btrim(tm.email))
        FROM public.tenant_members tm
        WHERE tm.tenant_id = t.id AND tm.role = 'owner'
        ORDER BY tm.created_at ASC
        LIMIT 1
      )) AS owner_email,
      coalesce((
        SELECT coalesce(
          nullif(btrim(up.full_name), ''),
          nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
          nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
          ''
        )
        FROM public.tenant_members tm
        LEFT JOIN auth.users u ON u.id = tm.user_id
        LEFT JOIN public.user_profiles up ON up.user_id = tm.user_id
        WHERE tm.tenant_id = t.id
        ORDER BY CASE tm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, tm.created_at ASC
        LIMIT 1
      ), '') AS owner_name,
      ss.timezone,
      s.plan_code,
      s.plan_amount_cents,
      s.status AS subscription_status,
      CASE
        WHEN s.plan_code = 'trial' OR s.trial_ends_at IS NOT NULL
          THEN coalesce(s.current_period_start, s.created_at, t.created_at)
        ELSE NULL
      END AS trial_starts_at,
      s.trial_ends_at,
      s.current_period_start AS subscription_started_at,
      s.current_period_end,
      CASE
        WHEN s.status IN ('authorized', 'active') AND t.billing_exempt = false
          THEN s.current_period_end
        ELSE NULL
      END AS next_renewal_at,
      s.grace_until,
      s.retention_status,
      s.retention_ends_at,
      s.cancelled_at,
      s.ended_at,
      coalesce(dm.is_active, false) AS digital_menu_active,
      dm.slug AS digital_menu_slug,
      (SELECT count(*)::integer FROM public.tenant_members tm WHERE tm.tenant_id = t.id AND tm.active = true) AS active_members_count,
      (SELECT count(*)::integer FROM public.products p WHERE p.tenant_id = t.id AND p.active = true) AS products_count,
      (SELECT count(*)::integer FROM public.combos c WHERE c.tenant_id = t.id AND c.active = true) AS combos_count,
      (SELECT count(*)::integer FROM public.sales sa WHERE sa.tenant_id = t.id) AS sales_count,
      (SELECT count(*)::integer FROM public.online_orders oo WHERE oo.tenant_id = t.id) AS online_orders_count,
      (SELECT count(*)::integer FROM public.inventory_balances ib WHERE ib.tenant_id = t.id) AS inventory_items_count,
      (SELECT max(sa.created_at) FROM public.sales sa WHERE sa.tenant_id = t.id) AS last_sale_at
    FROM public.tenants t
    LEFT JOIN public.shop_settings ss ON ss.tenant_id = t.id
    LEFT JOIN public.subscriptions s ON s.tenant_id = t.id
    LEFT JOIN public.digital_menu_settings dm ON dm.tenant_id = t.id
    WHERE (v_status = 'all' OR t.status = v_status)
      AND (v_segment = 'all' OR public.normalize_tenant_segment(t.business_segment) = v_segment)
      AND (
        v_sub_status = 'all'
        OR (v_sub_status = 'paid' AND s.status IN ('authorized', 'active'))
        OR (v_sub_status = 'exempt' AND (t.billing_exempt = true OR t.is_founder_account = true OR s.status = 'exempt'))
        OR (v_sub_status = 'past_due' AND s.status IN ('past_due', 'paused', 'pending'))
        OR (v_sub_status = 'blocked' AND (s.status IN ('suspended', 'cancelled', 'expired') OR t.status <> 'active'))
        OR s.status = v_sub_status
      )
      AND (p_created_from IS NULL OR t.created_at >= p_created_from)
      AND (p_created_to IS NULL OR t.created_at <= p_created_to)
      AND (
        v_search = '%%'
        OR lower(t.name) LIKE v_search
        OR lower(t.slug) LIKE v_search
        OR lower(coalesce(ss.owner_email, '')) LIKE v_search
        OR EXISTS (
          SELECT 1
          FROM public.tenant_members tm
          LEFT JOIN public.user_profiles up ON up.user_id = tm.user_id
          LEFT JOIN auth.users u ON u.id = tm.user_id
          WHERE tm.tenant_id = t.id
            AND tm.role IN ('owner', 'admin')
            AND (
              lower(coalesce(tm.email, '')) LIKE v_search
              OR lower(coalesce(up.full_name, '')) LIKE v_search
              OR lower(coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')) LIKE v_search
            )
        )
      )
    ORDER BY t.created_at DESC
    LIMIT v_limit OFFSET v_offset
  ) e;

  RETURN jsonb_build_object('total', v_total, 'items', v_items);
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. DETALHE COMPLETO DO ESTABELECIMENTO (SEGMENTO SOMENTE LEITURA + USO REAL)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_get_establishment_detail(
  p_tenant_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_tenant jsonb;
  v_recent_payments jsonb;
  v_recent_audit jsonb;
  v_open_tickets integer;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support', 'finance'], false);

  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador do estabelecimento.';
  END IF;

  SELECT row_to_json(e)::jsonb
  INTO v_tenant
  FROM (
    SELECT
      t.id,
      t.slug,
      t.name,
      public.normalize_tenant_segment(t.business_segment) AS business_segment,
      true AS segment_locked,
      'O segmento é definido no cadastro/onboarding. Alteração bloqueada no painel para preservar integridade de catálogo, estoque e histórico.'::text AS segment_lock_reason,
      t.status,
      t.is_founder_account,
      t.billing_exempt,
      t.onboarding_completed,
      t.created_at,
      t.updated_at,
      coalesce(nullif(btrim(ss.owner_email), ''), (
        SELECT lower(btrim(tm.email))
        FROM public.tenant_members tm
        WHERE tm.tenant_id = t.id AND tm.role = 'owner'
        ORDER BY tm.created_at ASC
        LIMIT 1
      )) AS owner_email,
      coalesce((
        SELECT coalesce(
          nullif(btrim(up.full_name), ''),
          nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
          nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
          ''
        )
        FROM public.tenant_members tm
        LEFT JOIN auth.users u ON u.id = tm.user_id
        LEFT JOIN public.user_profiles up ON up.user_id = tm.user_id
        WHERE tm.tenant_id = t.id
        ORDER BY CASE tm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, tm.created_at ASC
        LIMIT 1
      ), '') AS owner_name,
      ss.timezone,
      s.plan_code,
      s.plan_amount_cents,
      s.status AS subscription_status,
      s.mp_preapproval_id,
      s.mp_payer_email,
      CASE
        WHEN s.plan_code = 'trial' OR s.trial_ends_at IS NOT NULL
          THEN coalesce(s.current_period_start, s.created_at, t.created_at)
        ELSE NULL
      END AS trial_starts_at,
      s.trial_ends_at,
      s.current_period_start AS subscription_started_at,
      s.current_period_end,
      CASE
        WHEN s.status IN ('authorized', 'active') AND t.billing_exempt = false
          THEN s.current_period_end
        ELSE NULL
      END AS next_renewal_at,
      s.grace_until,
      s.retention_status,
      s.retention_ends_at,
      s.cancelled_at,
      s.ended_at,
      coalesce(dm.is_active, false) AS digital_menu_active,
      dm.slug AS digital_menu_slug,
      (SELECT count(*)::integer FROM public.tenant_members tm WHERE tm.tenant_id = t.id AND tm.active = true) AS active_members_count,
      (SELECT count(*)::integer FROM public.products p WHERE p.tenant_id = t.id AND p.active = true) AS products_count,
      (SELECT count(*)::integer FROM public.combos c WHERE c.tenant_id = t.id AND c.active = true) AS combos_count,
      (SELECT count(*)::integer FROM public.sales sa WHERE sa.tenant_id = t.id) AS sales_count,
      (SELECT count(*)::integer FROM public.online_orders oo WHERE oo.tenant_id = t.id) AS online_orders_count,
      (SELECT count(*)::integer FROM public.inventory_balances ib WHERE ib.tenant_id = t.id) AS inventory_items_count,
      (SELECT count(*)::integer FROM public.inventory_movements im WHERE im.tenant_id = t.id) AS inventory_movements_count,
      (SELECT max(sa.created_at) FROM public.sales sa WHERE sa.tenant_id = t.id) AS last_sale_at,
      (SELECT max(oo.created_at) FROM public.online_orders oo WHERE oo.tenant_id = t.id) AS last_order_at,
      (SELECT max(im.created_at) FROM public.inventory_movements im WHERE im.tenant_id = t.id) AS last_inventory_movement_at
    FROM public.tenants t
    LEFT JOIN public.shop_settings ss ON ss.tenant_id = t.id
    LEFT JOIN public.subscriptions s ON s.tenant_id = t.id
    LEFT JOIN public.digital_menu_settings dm ON dm.tenant_id = t.id
    WHERE t.id = p_tenant_id
  ) e;

  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Estabelecimento nao encontrado.';
  END IF;

  SELECT count(*)::integer
  INTO v_open_tickets
  FROM public.support_tickets st
  WHERE st.tenant_id = p_tenant_id
    AND st.status IN ('open', 'in_progress', 'waiting_client');

  SELECT coalesce(jsonb_agg(row_to_json(p)), '[]'::jsonb)
  INTO v_recent_payments
  FROM (
    SELECT
      pay.id,
      pay.provider,
      pay.mp_payment_id,
      pay.amount_cents,
      pay.status,
      pay.payment_method,
      pay.payer_email,
      pay.failure_reason,
      pay.paid_at,
      pay.due_at,
      pay.created_at
    FROM public.platform_payments pay
    WHERE pay.tenant_id = p_tenant_id
    ORDER BY pay.created_at DESC
    LIMIT 15
  ) p;

  SELECT coalesce(jsonb_agg(row_to_json(a)), '[]'::jsonb)
  INTO v_recent_audit
  FROM (
    SELECT
      l.id,
      l.admin_email,
      l.admin_role,
      l.action,
      l.target_type,
      l.reason,
      l.before_data,
      l.after_data,
      l.created_at
    FROM public.platform_audit_logs l
    WHERE l.target_id = p_tenant_id::text
       OR (l.target_type = 'payment' AND l.after_data ->> 'tenantId' = p_tenant_id::text)
    ORDER BY l.created_at DESC
    LIMIT 15
  ) a;

  RETURN jsonb_build_object(
    'establishment', v_tenant,
    'openTicketsCount', coalesce(v_open_tickets, 0),
    'recentPayments', v_recent_payments,
    'recentAuditLogs', v_recent_audit
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. PLANOS & ASSINATURAS E FINANCEIRO COM FILTRO/QUEBRA POR SEGMENTO
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.admin_list_plans_and_subscriptions(text, text);
DROP FUNCTION IF EXISTS public.admin_list_plans_and_subscriptions(text, text, text);

CREATE OR REPLACE FUNCTION public.admin_list_plans_and_subscriptions(
  p_status text DEFAULT 'all',
  p_search text DEFAULT '',
  p_segment text DEFAULT 'all'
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
  v_segment text := coalesce(nullif(lower(btrim(p_segment)), ''), 'all');
  v_plans jsonb;
  v_subscriptions jsonb;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'support', 'finance'], false);

  SELECT coalesce(jsonb_agg(row_to_json(p) ORDER BY p.amount_cents ASC, p.code ASC), '[]'::jsonb)
  INTO v_plans
  FROM (
    SELECT code, name, description, amount_cents, currency, billing_interval, max_members, active, updated_at
    FROM public.plans
  ) p;

  SELECT coalesce(jsonb_agg(row_to_json(s)), '[]'::jsonb)
  INTO v_subscriptions
  FROM (
    SELECT
      sub.id,
      sub.tenant_id,
      t.name AS tenant_name,
      t.slug AS tenant_slug,
      public.normalize_tenant_segment(t.business_segment) AS business_segment,
      t.status AS tenant_status,
      t.is_founder_account,
      t.billing_exempt,
      ss.owner_email,
      coalesce((
        SELECT coalesce(
          nullif(btrim(up.full_name), ''),
          nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
          nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
          ''
        )
        FROM public.tenant_members tm
        LEFT JOIN auth.users u ON u.id = tm.user_id
        LEFT JOIN public.user_profiles up ON up.user_id = tm.user_id
        WHERE tm.tenant_id = t.id
        ORDER BY CASE tm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, tm.created_at ASC
        LIMIT 1
      ), '') AS owner_name,
      sub.plan_code,
      sub.plan_amount_cents,
      sub.currency,
      sub.status,
      sub.mp_preapproval_id,
      sub.mp_payer_email,
      CASE
        WHEN sub.plan_code = 'trial' OR sub.trial_ends_at IS NOT NULL
          THEN coalesce(sub.current_period_start, sub.created_at, t.created_at)
        ELSE NULL
      END AS trial_starts_at,
      sub.trial_ends_at,
      sub.current_period_start,
      sub.current_period_end,
      CASE
        WHEN sub.status IN ('authorized', 'active') AND t.billing_exempt = false
          THEN sub.current_period_end
        ELSE NULL
      END AS next_renewal_at,
      sub.grace_until,
      sub.ended_at,
      sub.retention_status,
      sub.retention_started_at,
      sub.retention_ends_at,
      sub.cancelled_at,
      sub.updated_at
    FROM public.subscriptions sub
    JOIN public.tenants t ON t.id = sub.tenant_id
    LEFT JOIN public.shop_settings ss ON ss.tenant_id = t.id
    WHERE (v_status = 'all' OR sub.status = v_status)
      AND (v_segment = 'all' OR public.normalize_tenant_segment(t.business_segment) = v_segment)
      AND (
        v_search = '%%'
        OR lower(t.name) LIKE v_search
        OR lower(t.slug) LIKE v_search
        OR lower(coalesce(sub.mp_payer_email, '')) LIKE v_search
        OR lower(coalesce(ss.owner_email, '')) LIKE v_search
      )
    ORDER BY sub.updated_at DESC
  ) s;

  RETURN jsonb_build_object(
    'plans', v_plans,
    'subscriptions', v_subscriptions
  );
END;
$$;

DROP FUNCTION IF EXISTS public.admin_get_finance_summary();
DROP FUNCTION IF EXISTS public.admin_get_finance_summary(text);

CREATE OR REPLACE FUNCTION public.admin_get_finance_summary(
  p_segment text DEFAULT 'all'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_segment text := coalesce(nullif(lower(btrim(p_segment)), ''), 'all');
  v_mrr_cents bigint;
  v_arr_cents bigint;
  v_approved_month_cents bigint;
  v_approved_total_cents bigint;
  v_pending_cents bigint;
  v_rejected_count integer;
  v_paying_tenants integer;
  v_trial_tenants integer;
  v_exempt_tenants integer;
  v_by_segment jsonb;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'finance'], false);

  SELECT
    coalesce(sum(s.plan_amount_cents) FILTER (WHERE s.status IN ('authorized', 'active') AND t.billing_exempt = false), 0)::bigint,
    count(*) FILTER (WHERE s.status IN ('authorized', 'active') AND t.billing_exempt = false)::integer,
    count(*) FILTER (WHERE s.status = 'trialing')::integer,
    count(*) FILTER (WHERE t.billing_exempt = true OR s.status = 'exempt')::integer
  INTO v_mrr_cents, v_paying_tenants, v_trial_tenants, v_exempt_tenants
  FROM public.subscriptions s
  JOIN public.tenants t ON t.id = s.tenant_id
  WHERE (v_segment = 'all' OR public.normalize_tenant_segment(t.business_segment) = v_segment);

  v_arr_cents := v_mrr_cents * 12;

  SELECT
    coalesce(sum(pay.amount_cents) FILTER (WHERE pay.status = 'approved' AND date_trunc('month', coalesce(pay.paid_at, pay.created_at)) = date_trunc('month', now())), 0)::bigint,
    coalesce(sum(pay.amount_cents) FILTER (WHERE pay.status = 'approved'), 0)::bigint,
    coalesce(sum(pay.amount_cents) FILTER (WHERE pay.status IN ('pending', 'in_process')), 0)::bigint,
    count(*) FILTER (WHERE pay.status = 'rejected')::integer
  INTO v_approved_month_cents, v_approved_total_cents, v_pending_cents, v_rejected_count
  FROM public.platform_payments pay
  JOIN public.tenants t ON t.id = pay.tenant_id
  WHERE (v_segment = 'all' OR public.normalize_tenant_segment(t.business_segment) = v_segment);

  WITH known_segments AS (
    SELECT 'lanchonete'::text AS segment_id
    UNION
    SELECT 'adega'::text AS segment_id
    UNION
    SELECT DISTINCT public.normalize_tenant_segment(business_segment) AS segment_id
    FROM public.tenants
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'segment', ks.segment_id,
        'mrrCents', (
          SELECT coalesce(sum(s.plan_amount_cents), 0)::bigint
          FROM public.subscriptions s
          JOIN public.tenants t ON t.id = s.tenant_id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND s.status IN ('authorized', 'active')
            AND t.billing_exempt = false
        ),
        'payingTenants', (
          SELECT count(*)::integer
          FROM public.subscriptions s
          JOIN public.tenants t ON t.id = s.tenant_id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND s.status IN ('authorized', 'active')
            AND t.billing_exempt = false
        ),
        'approvedMonthCents', (
          SELECT coalesce(sum(pay.amount_cents), 0)::bigint
          FROM public.platform_payments pay
          JOIN public.tenants t ON t.id = pay.tenant_id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND pay.status = 'approved'
            AND date_trunc('month', coalesce(pay.paid_at, pay.created_at)) = date_trunc('month', now())
        ),
        'approvedTotalCents', (
          SELECT coalesce(sum(pay.amount_cents), 0)::bigint
          FROM public.platform_payments pay
          JOIN public.tenants t ON t.id = pay.tenant_id
          WHERE public.normalize_tenant_segment(t.business_segment) = ks.segment_id
            AND pay.status = 'approved'
        )
      )
      ORDER BY CASE ks.segment_id WHEN 'lanchonete' THEN 0 WHEN 'adega' THEN 1 ELSE 2 END, ks.segment_id ASC
    ),
    '[]'::jsonb
  )
  INTO v_by_segment
  FROM known_segments ks;

  RETURN jsonb_build_object(
    'appliedSegment', v_segment,
    'mrrCents', v_mrr_cents,
    'arrCents', v_arr_cents,
    'approvedMonthCents', v_approved_month_cents,
    'approvedTotalCents', v_approved_total_cents,
    'pendingCents', v_pending_cents,
    'rejectedCount', v_rejected_count,
    'payingTenants', v_paying_tenants,
    'trialTenants', v_trial_tenants,
    'exemptTenants', v_exempt_tenants,
    'bySegment', v_by_segment
  );
END;
$$;

DROP FUNCTION IF EXISTS public.admin_list_payments(text, integer);
DROP FUNCTION IF EXISTS public.admin_list_payments(text, integer, text);

CREATE OR REPLACE FUNCTION public.admin_list_payments(
  p_status text DEFAULT 'all',
  p_limit integer DEFAULT 100,
  p_segment text DEFAULT 'all'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_status text := coalesce(nullif(lower(btrim(p_status)), ''), 'all');
  v_segment text := coalesce(nullif(lower(btrim(p_segment)), ''), 'all');
  v_limit integer := greatest(1, least(300, coalesce(p_limit, 100)));
  v_items jsonb;
BEGIN
  PERFORM public.assert_platform_admin(ARRAY['super_admin', 'finance'], false);

  SELECT coalesce(jsonb_agg(row_to_json(p)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      pay.id,
      pay.tenant_id,
      t.name AS tenant_name,
      t.slug AS tenant_slug,
      public.normalize_tenant_segment(t.business_segment) AS business_segment,
      pay.provider,
      pay.mp_payment_id,
      pay.mp_preapproval_id,
      pay.amount_cents,
      pay.currency,
      pay.status,
      pay.payment_method,
      pay.payer_email,
      pay.failure_reason,
      pay.paid_at,
      pay.due_at,
      pay.created_at
    FROM public.platform_payments pay
    JOIN public.tenants t ON t.id = pay.tenant_id
    WHERE (v_status = 'all' OR pay.status = v_status)
      AND (v_segment = 'all' OR public.normalize_tenant_segment(t.business_segment) = v_segment)
    ORDER BY pay.created_at DESC
    LIMIT v_limit
  ) p;

  RETURN v_items;
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. PERMISSOES ESTRITAS (ZERO ANON / ZERO PUBLIC)
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.admin_get_platform_overview(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_platform_overview(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_list_clients(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_clients(text, integer, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_list_establishments(text, text, integer, integer, text, text, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_establishments(text, text, integer, integer, text, text, timestamptz, timestamptz) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_get_establishment_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_establishment_detail(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_list_plans_and_subscriptions(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_plans_and_subscriptions(text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_get_finance_summary(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_finance_summary(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_list_payments(text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_payments(text, integer, text) TO authenticated, service_role;

COMMIT;
