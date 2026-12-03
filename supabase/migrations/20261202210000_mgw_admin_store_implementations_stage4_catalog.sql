-- ============================================================================
-- MGW ADMIN — ETAPA 04: CADASTRO DE CATEGORIAS, PRODUTOS, ADICIONAIS E COMBOS
-- Migration: 20261202210000_mgw_admin_store_implementations_stage4_catalog.sql
--
-- Regras obrigatorias:
--   * 100% ADITIVA e idempotente sobre o schema existente do MGW Gestao SaaS.
--   * Opera exclusivamente nas tabelas originais do estabelecimento vinculado
--     a store_implementations (product_categories, products, addon_groups,
--     addon_options, product_addon_groups, combos, combo_components).
--   * Nao cria segundo sistema de catalogo nem tabela paralela de produtos.
--   * Nao registra quantidade inicial ou movimentacoes de estoque (Etapa 05).
--   * Toda leitura e escrita exige assert_platform_admin ativo e grava trilha
--     imutavel em store_implementation_history e platform_audit_logs.
--   * NAO executar automaticamente em producao sem revisao previa.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. METADADOS DE PROGRESSO DO CATALOGO NA SOLICITACAO DE IMPLANTACAO
-- ----------------------------------------------------------------------------

ALTER TABLE public.store_implementations
  ADD COLUMN IF NOT EXISTS catalog_status text NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS catalog_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS catalog_updated_by uuid REFERENCES public.platform_admins(id) ON DELETE SET NULL;

ALTER TABLE public.store_implementations
  DROP CONSTRAINT IF EXISTS chk_store_impl_catalog_status;

ALTER TABLE public.store_implementations
  ADD CONSTRAINT chk_store_impl_catalog_status CHECK (
    catalog_status IN ('not_started', 'in_progress', 'configured', 'pending_review')
  );

COMMENT ON COLUMN public.store_implementations.catalog_status IS
  'Progresso da montagem de categorias, produtos, adicionais e combos da loja: not_started, in_progress, configured ou pending_review.';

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
      'store_data_review_requested',
      'catalog_updated'
    )
  );

-- ----------------------------------------------------------------------------
-- 2. HELPER INTERNO PARA RECALCULAR PROGRESSO REAL DO CATALOGO DO TENANT
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._compute_store_implementation_catalog_status(
  p_tenant_id uuid
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_total_categories integer := 0;
  v_active_categories integer := 0;
  v_total_products integer := 0;
  v_active_products integer := 0;
  v_total_addons integer := 0;
  v_total_combos integer := 0;
BEGIN
  SELECT count(*)::int, count(*) FILTER (WHERE active)::int
  INTO v_total_categories, v_active_categories
  FROM public.product_categories
  WHERE tenant_id = p_tenant_id;

  SELECT count(*)::int, count(*) FILTER (WHERE active)::int
  INTO v_total_products, v_active_products
  FROM public.products
  WHERE tenant_id = p_tenant_id;

  SELECT count(*)::int
  INTO v_total_addons
  FROM public.addon_groups
  WHERE tenant_id = p_tenant_id;

  SELECT count(*)::int
  INTO v_total_combos
  FROM public.combos
  WHERE tenant_id = p_tenant_id;

  IF v_total_categories = 0 AND v_total_products = 0 AND v_total_addons = 0 AND v_total_combos = 0 THEN
    RETURN 'not_started';
  END IF;

  IF v_active_categories > 0 AND v_active_products > 0 THEN
    RETURN 'configured';
  END IF;

  RETURN 'in_progress';
END;
$$;

REVOKE ALL ON FUNCTION public._compute_store_implementation_catalog_status(uuid) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. ATUALIZACAO DAS CONSULTAS DE FILA E DETALHES (CONTADORES REAIS DE CATALOGO)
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
-- 4. LEITURA COMPLETA DO CATALOGO REAL DO ESTABELECIMENTO VINCULADO
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_get_store_implementation_catalog(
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
  v_owner_email text;
  v_categories jsonb;
  v_unregistered_categories jsonb;
  v_products jsonb;
  v_addon_groups jsonb;
  v_combos jsonb;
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

  SELECT coalesce(nullif(btrim(ss.owner_email), ''), v_impl.registered_email, '')
  INTO v_owner_email
  FROM public.shop_settings ss
  WHERE ss.tenant_id = v_tenant.id;
  v_owner_email := coalesce(v_owner_email, v_impl.registered_email, '');

  SELECT coalesce(jsonb_agg(row_to_json(c_row)), '[]'::jsonb)
  INTO v_categories
  FROM (
    SELECT
      pc.id,
      pc.tenant_id,
      pc.name,
      pc.sort_order,
      pc.active,
      pc.created_at,
      pc.updated_at,
      (
        SELECT count(*)::int
        FROM public.products p
        WHERE p.tenant_id = v_tenant.id
          AND lower(btrim(p.category)) = lower(btrim(pc.name))
      ) AS product_count,
      (
        SELECT count(*)::int
        FROM public.products p
        WHERE p.tenant_id = v_tenant.id
          AND p.active = true
          AND lower(btrim(p.category)) = lower(btrim(pc.name))
      ) AS active_product_count
    FROM public.product_categories pc
    WHERE pc.tenant_id = v_tenant.id
    ORDER BY pc.sort_order ASC, pc.name ASC
  ) c_row;

  SELECT coalesce(jsonb_agg(distinct_cat.cat_name ORDER BY distinct_cat.cat_name), '[]'::jsonb)
  INTO v_unregistered_categories
  FROM (
    SELECT DISTINCT btrim(p.category) AS cat_name
    FROM public.products p
    WHERE p.tenant_id = v_tenant.id
      AND nullif(btrim(p.category), '') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.product_categories pc
        WHERE pc.tenant_id = v_tenant.id
          AND lower(btrim(pc.name)) = lower(btrim(p.category))
      )
  ) distinct_cat;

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
      p.counts_as_x_salada,
      p.active,
      coalesce(p.track_stock, true) AS track_stock,
      p.expiry_date::text AS expiry_date,
      coalesce(p.image_url, '') AS image_url,
      coalesce(p.image_path, '') AS image_path,
      coalesce(p.description, '') AS description,
      p.internal_code,
      coalesce(p.brand, '') AS brand,
      coalesce(p.notes, '') AS notes,
      p.barcode,
      p.volume_value,
      p.volume_unit,
      coalesce(p.sale_unit, 'unidade') AS sale_unit,
      coalesce(p.package_type, 'individual') AS package_type,
      coalesce(p.units_per_package, 1) AS units_per_package,
      p.created_at,
      p.updated_at,
      coalesce(
        (
          SELECT jsonb_agg(pag.group_id ORDER BY pag.sort_order ASC, pag.created_at ASC)
          FROM public.product_addon_groups pag
          WHERE pag.tenant_id = v_tenant.id
            AND pag.product_id = p.id
        ),
        '[]'::jsonb
      ) AS addon_group_ids
    FROM public.products p
    WHERE p.tenant_id = v_tenant.id
    ORDER BY p.active DESC, p.category ASC, p.name ASC
  ) p_row;

  SELECT coalesce(jsonb_agg(row_to_json(g_row)), '[]'::jsonb)
  INTO v_addon_groups
  FROM (
    SELECT
      ag.id,
      ag.tenant_id,
      ag.name,
      ag.is_required,
      ag.min_select,
      ag.max_select,
      ag.active,
      ag.sort_order,
      ag.created_at,
      ag.updated_at,
      coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', ao.id,
              'tenant_id', ao.tenant_id,
              'group_id', ao.group_id,
              'name', ao.name,
              'price', ao.price,
              'active', ao.active,
              'sort_order', ao.sort_order,
              'created_at', ao.created_at,
              'updated_at', ao.updated_at
            )
            ORDER BY ao.sort_order ASC, ao.name ASC
          )
          FROM public.addon_options ao
          WHERE ao.tenant_id = v_tenant.id
            AND ao.group_id = ag.id
        ),
        '[]'::jsonb
      ) AS options,
      coalesce(
        (
          SELECT jsonb_agg(pag.product_id ORDER BY pag.sort_order ASC)
          FROM public.product_addon_groups pag
          WHERE pag.tenant_id = v_tenant.id
            AND pag.group_id = ag.id
        ),
        '[]'::jsonb
      ) AS linked_product_ids
    FROM public.addon_groups ag
    WHERE ag.tenant_id = v_tenant.id
    ORDER BY ag.sort_order ASC, ag.name ASC
  ) g_row;

  SELECT coalesce(jsonb_agg(row_to_json(cb_row)), '[]'::jsonb)
  INTO v_combos
  FROM (
    SELECT
      cb.id,
      cb.tenant_id,
      cb.name,
      coalesce(cb.description, '') AS description,
      coalesce(cb.category, '') AS category,
      coalesce(cb.notes, '') AS notes,
      cb.items,
      cb.sale_price,
      cb.estimated_cost,
      cb.active,
      coalesce(cb.image_url, '') AS image_url,
      coalesce(cb.image_path, '') AS image_path,
      cb.created_at,
      cb.updated_at,
      coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', cc.id,
              'product_id', cc.product_id,
              'product_name', coalesce(pr.name, ''),
              'quantity', cc.quantity,
              'unit_label', cc.unit_label,
              'conversion_factor', cc.conversion_factor,
              'packaging_conversion_id', cc.packaging_conversion_id,
              'base_quantity', cc.base_quantity,
              'unit_cost_snapshot', cc.unit_cost_snapshot,
              'total_cost_snapshot', cc.total_cost_snapshot,
              'sort_order', cc.sort_order
            )
            ORDER BY cc.sort_order ASC
          )
          FROM public.combo_components cc
          LEFT JOIN public.products pr
            ON pr.id = cc.product_id
            AND pr.tenant_id = v_tenant.id
          WHERE cc.tenant_id = v_tenant.id
            AND cc.combo_id = cb.id
        ),
        '[]'::jsonb
      ) AS components
    FROM public.combos cb
    WHERE cb.tenant_id = v_tenant.id
    ORDER BY cb.active DESC, cb.name ASC
  ) cb_row;

  RETURN jsonb_build_object(
    'implementation', jsonb_build_object(
      'id', v_impl.id,
      'tenant_id', v_impl.tenant_id,
      'owner_user_id', v_impl.owner_user_id,
      'status', v_impl.status,
      'catalog_status', coalesce(v_impl.catalog_status, public._compute_store_implementation_catalog_status(v_tenant.id)),
      'catalog_updated_at', v_impl.catalog_updated_at
    ),
    'identity', jsonb_build_object(
      'tenant_id', v_tenant.id,
      'tenant_slug', v_tenant.slug,
      'establishment_name', v_tenant.name,
      'business_segment', public.normalize_tenant_segment(v_tenant.business_segment),
      'tenant_status', v_tenant.status,
      'owner_email', v_owner_email
    ),
    'categories', v_categories,
    'unregisteredCategories', v_unregistered_categories,
    'products', v_products,
    'addonGroups', v_addon_groups,
    'combos', v_combos
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. CATEGORIAS: CRIAR / EDITAR / REORDENAR / EXCLUIR COM SEGURANCA
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_upsert_store_implementation_category(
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
  v_now timestamptz := now();
  v_cat_id uuid := NULLIF(btrim(coalesce(p_payload ->> 'id', '')), '')::uuid;
  v_name text := left(btrim(regexp_replace(coalesce(p_payload ->> 'name', ''), '\s+', ' ', 'g')), 60);
  v_active boolean := coalesce((p_payload ->> 'active')::boolean, true);
  v_existing public.product_categories%ROWTYPE;
  v_next_sort integer := 0;
  v_renamed_products integer := 0;
  v_next_catalog_status text;
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Informe a solicitacao e os dados validos da categoria.';
  END IF;

  IF char_length(v_name) = 0 THEN
    RAISE EXCEPTION 'Informe o nome da categoria (entre 1 e 60 caracteres).';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem alteracoes no catalogo.', v_impl.status;
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Estabelecimento original vinculado a implantacao nao foi encontrado.';
  END IF;

  IF v_cat_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.product_categories
    WHERE id = v_cat_id
      AND tenant_id = v_tenant.id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Categoria nao encontrada neste estabelecimento.';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.product_categories pc
    WHERE pc.tenant_id = v_tenant.id
      AND lower(btrim(pc.name)) = lower(v_name)
      AND (v_cat_id IS NULL OR pc.id <> v_cat_id)
  ) THEN
    RAISE EXCEPTION 'Ja existe uma categoria com o nome "%" neste estabelecimento.', v_name;
  END IF;

  IF v_cat_id IS NULL THEN
    SELECT coalesce(max(pc.sort_order), -1) + 1
    INTO v_next_sort
    FROM public.product_categories pc
    WHERE pc.tenant_id = v_tenant.id;

    INSERT INTO public.product_categories (
      tenant_id, name, sort_order, active, created_at, updated_at
    ) VALUES (
      v_tenant.id, v_name, v_next_sort, v_active, v_now, v_now
    )
    RETURNING * INTO v_existing;

    v_reason := 'Categoria criada no catalogo da loja: ' || v_name;
  ELSE
    UPDATE public.product_categories
    SET
      name = v_name,
      active = v_active,
      updated_at = v_now
    WHERE id = v_cat_id
      AND tenant_id = v_tenant.id;

    IF lower(btrim(v_existing.name)) IS DISTINCT FROM lower(v_name)
       OR btrim(v_existing.name) IS DISTINCT FROM v_name THEN
      UPDATE public.products
      SET category = v_name, updated_at = v_now
      WHERE tenant_id = v_tenant.id
        AND lower(btrim(category)) = lower(btrim(v_existing.name));
      GET DIAGNOSTICS v_renamed_products = ROW_COUNT;

      UPDATE public.combos
      SET category = v_name, updated_at = v_now
      WHERE tenant_id = v_tenant.id
        AND lower(btrim(category)) = lower(btrim(v_existing.name));
    END IF;

    v_existing.name := v_name;
    v_existing.active := v_active;
    v_reason := 'Categoria atualizada no catalogo da loja: ' || v_name;
  END IF;

  v_next_catalog_status := public._compute_store_implementation_catalog_status(v_tenant.id);

  UPDATE public.store_implementations
  SET
    catalog_status = v_next_catalog_status,
    catalog_updated_at = v_now,
    catalog_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_tenant.id, 'catalog_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'entityType', 'category',
      'categoryId', v_existing.id,
      'categoryName', v_existing.name,
      'active', v_existing.active,
      'renamedProductsCount', v_renamed_products,
      'catalogStatus', v_next_catalog_status
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_catalog_updated',
    'tenant',
    v_tenant.id::text,
    NULL,
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'entityType', 'category',
      'categoryId', v_existing.id,
      'categoryName', v_existing.name,
      'active', v_existing.active
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'categoryId', v_existing.id,
    'name', v_existing.name,
    'active', v_existing.active,
    'sortOrder', v_existing.sort_order,
    'renamedProductsCount', v_renamed_products,
    'catalogStatus', v_next_catalog_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reorder_store_implementation_categories(
  p_implementation_id uuid,
  p_ordered_ids uuid[]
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
  v_now timestamptz := now();
  v_cat_id uuid;
  v_pos integer := 0;
  v_next_catalog_status text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR p_ordered_ids IS NULL OR coalesce(array_length(p_ordered_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Informe a solicitacao e a ordem das categorias.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem reordenar categorias.', v_impl.status;
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_impl.tenant_id
  FOR UPDATE;

  FOREACH v_cat_id IN ARRAY p_ordered_ids LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.product_categories pc
      WHERE pc.id = v_cat_id AND pc.tenant_id = v_tenant.id
    ) THEN
      RAISE EXCEPTION 'Uma das categorias informadas nao pertence a este estabelecimento.';
    END IF;
  END LOOP;

  FOREACH v_cat_id IN ARRAY p_ordered_ids LOOP
    UPDATE public.product_categories
    SET sort_order = v_pos, updated_at = v_now
    WHERE id = v_cat_id AND tenant_id = v_tenant.id;
    v_pos := v_pos + 1;
  END LOOP;

  v_next_catalog_status := public._compute_store_implementation_catalog_status(v_tenant.id);

  UPDATE public.store_implementations
  SET
    catalog_status = v_next_catalog_status,
    catalog_updated_at = v_now,
    catalog_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_tenant.id, 'catalog_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    'Ordem de exibicao das categorias do cardapio atualizada.',
    jsonb_build_object(
      'entityType', 'category_order',
      'orderedIds', to_jsonb(p_ordered_ids),
      'catalogStatus', v_next_catalog_status
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_catalog_updated',
    'tenant',
    v_tenant.id::text,
    NULL,
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'entityType', 'category_order',
      'orderedCount', array_length(p_ordered_ids, 1)
    ),
    'Ordem das categorias atualizada na implantacao.'
  );

  RETURN jsonb_build_object('ok', true, 'catalogStatus', v_next_catalog_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_store_implementation_category(
  p_implementation_id uuid,
  p_category_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_cat public.product_categories%ROWTYPE;
  v_now timestamptz := now();
  v_next_catalog_status text;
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
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem excluir categorias.', v_impl.status;
  END IF;

  SELECT * INTO v_cat
  FROM public.product_categories
  WHERE id = p_category_id
    AND tenant_id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Categoria nao encontrada neste estabelecimento.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.products p
    WHERE p.tenant_id = v_impl.tenant_id
      AND lower(btrim(p.category)) = lower(btrim(v_cat.name))
  ) THEN
    RAISE EXCEPTION 'Existem produtos vinculados a categoria "%". Mova os produtos para outra categoria ou desative-a em vez de excluir.', v_cat.name;
  END IF;

  DELETE FROM public.product_categories
  WHERE id = v_cat.id
    AND tenant_id = v_impl.tenant_id;

  v_next_catalog_status := public._compute_store_implementation_catalog_status(v_impl.tenant_id);
  v_reason := 'Categoria removida do catalogo: ' || v_cat.name;

  UPDATE public.store_implementations
  SET
    catalog_status = v_next_catalog_status,
    catalog_updated_at = v_now,
    catalog_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_impl.tenant_id, 'catalog_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'entityType', 'category_deleted',
      'categoryId', v_cat.id,
      'categoryName', v_cat.name,
      'catalogStatus', v_next_catalog_status
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_catalog_updated',
    'tenant',
    v_impl.tenant_id::text,
    jsonb_build_object('categoryId', v_cat.id, 'categoryName', v_cat.name),
    NULL,
    v_reason
  );

  RETURN jsonb_build_object('deleted', true, 'categoryId', v_cat.id, 'catalogStatus', v_next_catalog_status);
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. GRUPOS DE ADICIONAIS E OPCOES
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_upsert_store_implementation_addon_group(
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
  v_now timestamptz := now();
  v_group_id uuid := NULLIF(btrim(coalesce(p_payload ->> 'id', '')), '')::uuid;
  v_name text := left(btrim(regexp_replace(coalesce(p_payload ->> 'name', ''), '\s+', ' ', 'g')), 80);
  v_is_required boolean := coalesce((p_payload ->> 'is_required')::boolean, false);
  v_min_select integer := greatest(0, coalesce((p_payload ->> 'min_select')::integer, CASE WHEN v_is_required THEN 1 ELSE 0 END));
  v_max_select integer := greatest(1, least(30, coalesce((p_payload ->> 'max_select')::integer, 1)));
  v_active boolean := coalesce((p_payload ->> 'active')::boolean, true);
  v_next_sort integer := 0;
  v_existing public.addon_groups%ROWTYPE;
  v_has_linked boolean := p_payload ? 'linked_product_ids';
  v_linked_id uuid;
  v_linked_order integer := 0;
  v_next_catalog_status text;
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Informe a solicitacao e os dados validos do grupo de adicionais.';
  END IF;

  IF char_length(v_name) = 0 THEN
    RAISE EXCEPTION 'Informe o nome do grupo de adicionais.';
  END IF;

  IF v_is_required AND v_min_select < 1 THEN
    v_min_select := 1;
  END IF;
  IF v_min_select > v_max_select THEN
    RAISE EXCEPTION 'A selecao minima (%) nao pode ser maior que a maxima (%).', v_min_select, v_max_select;
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem alterar adicionais.', v_impl.status;
  END IF;

  IF v_group_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.addon_groups
    WHERE id = v_group_id AND tenant_id = v_impl.tenant_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Grupo de adicionais nao encontrado neste estabelecimento.';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.addon_groups ag
    WHERE ag.tenant_id = v_impl.tenant_id
      AND lower(btrim(ag.name)) = lower(v_name)
      AND (v_group_id IS NULL OR ag.id <> v_group_id)
  ) THEN
    RAISE EXCEPTION 'Ja existe um grupo de adicionais chamado "%".', v_name;
  END IF;

  IF v_group_id IS NULL THEN
    SELECT coalesce(max(ag.sort_order), -1) + 1
    INTO v_next_sort
    FROM public.addon_groups ag
    WHERE ag.tenant_id = v_impl.tenant_id;

    INSERT INTO public.addon_groups (
      tenant_id, name, is_required, min_select, max_select, active, sort_order, created_at, updated_at
    ) VALUES (
      v_impl.tenant_id, v_name, v_is_required, v_min_select, v_max_select, v_active, v_next_sort, v_now, v_now
    )
    RETURNING * INTO v_existing;

    v_reason := 'Grupo de adicionais criado: ' || v_name;
  ELSE
    UPDATE public.addon_groups
    SET
      name = v_name,
      is_required = v_is_required,
      min_select = v_min_select,
      max_select = v_max_select,
      active = v_active,
      updated_at = v_now
    WHERE id = v_group_id AND tenant_id = v_impl.tenant_id;
    v_existing.name := v_name;
    v_reason := 'Grupo de adicionais atualizado: ' || v_name;
  END IF;

  IF v_has_linked AND jsonb_typeof(p_payload -> 'linked_product_ids') = 'array' THEN
    DELETE FROM public.product_addon_groups
    WHERE tenant_id = v_impl.tenant_id AND group_id = v_existing.id;

    v_linked_order := 0;
    FOR v_linked_id IN
      SELECT DISTINCT (elem)::uuid
      FROM jsonb_array_elements_text(p_payload -> 'linked_product_ids') AS t(elem)
      WHERE nullif(btrim(elem), '') IS NOT NULL
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM public.products p
        WHERE p.id = v_linked_id AND p.tenant_id = v_impl.tenant_id
      ) THEN
        RAISE EXCEPTION 'Um dos produtos vinculados nao pertence a este estabelecimento.';
      END IF;

      INSERT INTO public.product_addon_groups (tenant_id, product_id, group_id, sort_order, created_at)
      VALUES (v_impl.tenant_id, v_linked_id, v_existing.id, v_linked_order, v_now)
      ON CONFLICT (tenant_id, product_id, group_id) DO NOTHING;

      v_linked_order := v_linked_order + 1;
    END LOOP;
  END IF;

  v_next_catalog_status := public._compute_store_implementation_catalog_status(v_impl.tenant_id);

  UPDATE public.store_implementations
  SET
    catalog_status = v_next_catalog_status,
    catalog_updated_at = v_now,
    catalog_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_impl.tenant_id, 'catalog_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'entityType', 'addon_group',
      'groupId', v_existing.id,
      'groupName', v_existing.name,
      'catalogStatus', v_next_catalog_status
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_catalog_updated',
    'tenant',
    v_impl.tenant_id::text,
    NULL,
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'entityType', 'addon_group',
      'groupId', v_existing.id,
      'groupName', v_existing.name
    ),
    v_reason
  );

  RETURN jsonb_build_object('groupId', v_existing.id, 'catalogStatus', v_next_catalog_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_store_implementation_addon_group(
  p_implementation_id uuid,
  p_group_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_group public.addon_groups%ROWTYPE;
  v_now timestamptz := now();
  v_next_catalog_status text;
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
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem excluir adicionais.', v_impl.status;
  END IF;

  SELECT * INTO v_group
  FROM public.addon_groups
  WHERE id = p_group_id AND tenant_id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Grupo de adicionais nao encontrado neste estabelecimento.';
  END IF;

  DELETE FROM public.addon_groups
  WHERE id = v_group.id AND tenant_id = v_impl.tenant_id;

  v_next_catalog_status := public._compute_store_implementation_catalog_status(v_impl.tenant_id);
  v_reason := 'Grupo de adicionais excluido: ' || v_group.name;

  UPDATE public.store_implementations
  SET
    catalog_status = v_next_catalog_status,
    catalog_updated_at = v_now,
    catalog_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_impl.tenant_id, 'catalog_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'entityType', 'addon_group_deleted',
      'groupId', v_group.id,
      'groupName', v_group.name,
      'catalogStatus', v_next_catalog_status
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_catalog_updated',
    'tenant',
    v_impl.tenant_id::text,
    jsonb_build_object('groupId', v_group.id, 'groupName', v_group.name),
    NULL,
    v_reason
  );

  RETURN jsonb_build_object('deleted', true, 'groupId', v_group.id, 'catalogStatus', v_next_catalog_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_upsert_store_implementation_addon_option(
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
  v_now timestamptz := now();
  v_option_id uuid := NULLIF(btrim(coalesce(p_payload ->> 'id', '')), '')::uuid;
  v_group_id uuid := NULLIF(btrim(coalesce(p_payload ->> 'group_id', '')), '')::uuid;
  v_name text := left(btrim(regexp_replace(coalesce(p_payload ->> 'name', ''), '\s+', ' ', 'g')), 80);
  v_price numeric(12, 2) := round(coalesce((p_payload ->> 'price')::numeric, 0), 2);
  v_active boolean := coalesce((p_payload ->> 'active')::boolean, true);
  v_next_sort integer := 0;
  v_existing public.addon_options%ROWTYPE;
  v_next_catalog_status text;
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR v_group_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Informe a solicitacao, o grupo e os dados validos do adicional.';
  END IF;

  IF char_length(v_name) = 0 THEN
    RAISE EXCEPTION 'Informe o nome do item adicional.';
  END IF;

  IF v_price < 0 OR v_price > 10000 THEN
    RAISE EXCEPTION 'O valor do adicional deve estar entre R$ 0,00 e R$ 10.000,00.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem alterar adicionais.', v_impl.status;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.addon_groups ag
    WHERE ag.id = v_group_id AND ag.tenant_id = v_impl.tenant_id
  ) THEN
    RAISE EXCEPTION 'Grupo de adicionais nao encontrado neste estabelecimento.';
  END IF;

  IF v_option_id IS NULL THEN
    SELECT coalesce(max(ao.sort_order), -1) + 1
    INTO v_next_sort
    FROM public.addon_options ao
    WHERE ao.tenant_id = v_impl.tenant_id AND ao.group_id = v_group_id;

    INSERT INTO public.addon_options (
      tenant_id, group_id, name, price, active, sort_order, created_at, updated_at
    ) VALUES (
      v_impl.tenant_id, v_group_id, v_name, v_price, v_active, v_next_sort, v_now, v_now
    )
    RETURNING * INTO v_existing;

    v_reason := 'Item adicional criado: ' || v_name;
  ELSE
    SELECT * INTO v_existing
    FROM public.addon_options
    WHERE id = v_option_id AND tenant_id = v_impl.tenant_id AND group_id = v_group_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Opcao adicional nao encontrada neste grupo.';
    END IF;

    UPDATE public.addon_options
    SET
      name = v_name,
      price = v_price,
      active = v_active,
      updated_at = v_now
    WHERE id = v_option_id AND tenant_id = v_impl.tenant_id;
    v_existing.name := v_name;
    v_reason := 'Item adicional atualizado: ' || v_name;
  END IF;

  v_next_catalog_status := public._compute_store_implementation_catalog_status(v_impl.tenant_id);

  UPDATE public.store_implementations
  SET
    catalog_status = v_next_catalog_status,
    catalog_updated_at = v_now,
    catalog_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_impl.tenant_id, 'catalog_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'entityType', 'addon_option',
      'groupId', v_group_id,
      'optionId', v_existing.id,
      'optionName', v_existing.name,
      'price', v_price
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_catalog_updated',
    'tenant',
    v_impl.tenant_id::text,
    NULL,
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'entityType', 'addon_option',
      'groupId', v_group_id,
      'optionId', v_existing.id,
      'optionName', v_existing.name
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'optionId', v_existing.id,
    'groupId', v_group_id,
    'catalogStatus', v_next_catalog_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_store_implementation_addon_option(
  p_implementation_id uuid,
  p_option_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_opt public.addon_options%ROWTYPE;
  v_now timestamptz := now();
  v_next_catalog_status text;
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
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem excluir adicionais.', v_impl.status;
  END IF;

  SELECT * INTO v_opt
  FROM public.addon_options
  WHERE id = p_option_id AND tenant_id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item adicional nao encontrado neste estabelecimento.';
  END IF;

  DELETE FROM public.addon_options
  WHERE id = v_opt.id AND tenant_id = v_impl.tenant_id;

  v_next_catalog_status := public._compute_store_implementation_catalog_status(v_impl.tenant_id);
  v_reason := 'Item adicional excluido: ' || v_opt.name;

  UPDATE public.store_implementations
  SET
    catalog_status = v_next_catalog_status,
    catalog_updated_at = v_now,
    catalog_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_impl.tenant_id, 'catalog_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'entityType', 'addon_option_deleted',
      'optionId', v_opt.id,
      'optionName', v_opt.name
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_catalog_updated',
    'tenant',
    v_impl.tenant_id::text,
    jsonb_build_object('optionId', v_opt.id, 'optionName', v_opt.name),
    NULL,
    v_reason
  );

  RETURN jsonb_build_object('deleted', true, 'optionId', v_opt.id, 'catalogStatus', v_next_catalog_status);
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. PRODUTOS: CRIAR / EDITAR / ALTERNAR ATIVO / EXCLUIR COM SEGURANCA
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_upsert_store_implementation_product(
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
  v_owner_email text;
  v_now timestamptz := now();

  v_product_id uuid := NULLIF(btrim(coalesce(p_payload ->> 'id', '')), '')::uuid;
  v_existing public.products%ROWTYPE;
  v_previous_image_path text := '';

  v_name text := left(btrim(regexp_replace(coalesce(p_payload ->> 'name', ''), '\s+', ' ', 'g')), 80);
  v_category_raw text := left(btrim(coalesce(p_payload ->> 'category', '')), 60);
  v_category_canonical text;
  v_next_sort integer := 0;

  v_unit_price numeric(12, 2);
  v_cost_price numeric(12, 2);
  v_counts_as_x_salada boolean := false;
  v_active boolean := coalesce((p_payload ->> 'active')::boolean, true);
  v_track_stock boolean := true;
  v_expiry_raw text := btrim(coalesce(p_payload ->> 'expiry_date', ''));
  v_expiry_date date := NULL;

  v_description text := left(btrim(coalesce(p_payload ->> 'description', '')), 400);
  v_internal_code text := NULLIF(left(btrim(coalesce(p_payload ->> 'internal_code', '')), 40), '');
  v_brand text := left(btrim(coalesce(p_payload ->> 'brand', '')), 80);
  v_notes text := left(btrim(coalesce(p_payload ->> 'notes', '')), 400);
  v_barcode text := NULLIF(regexp_replace(btrim(coalesce(p_payload ->> 'barcode', '')), '\s+', '', 'g'), '');

  v_volume_value numeric(10, 3) := NULL;
  v_volume_unit text := NULLIF(lower(btrim(coalesce(p_payload ->> 'volume_unit', ''))), '');
  v_sale_unit text := coalesce(NULLIF(left(lower(btrim(coalesce(p_payload ->> 'sale_unit', ''))), 40), ''), 'unidade');
  v_package_type text := coalesce(NULLIF(lower(btrim(coalesce(p_payload ->> 'package_type', ''))), ''), 'individual');
  v_units_per_package integer := coalesce((p_payload ->> 'units_per_package')::integer, 1);

  v_image_url text := left(btrim(coalesce(p_payload ->> 'image_url', '')), 600);
  v_image_path text := left(btrim(coalesce(p_payload ->> 'image_path', '')), 400);

  v_has_addon_groups boolean := p_payload ? 'addon_group_ids';
  v_group_id uuid;
  v_group_order integer := 0;
  v_next_catalog_status text;
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Informe a solicitacao e os dados validos do produto.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem alterar produtos.', v_impl.status;
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Estabelecimento original vinculado a implantacao nao foi encontrado.';
  END IF;

  v_segment := public.normalize_tenant_segment(v_tenant.business_segment);

  SELECT coalesce(nullif(btrim(ss.owner_email), ''), v_impl.registered_email, '')
  INTO v_owner_email
  FROM public.shop_settings ss
  WHERE ss.tenant_id = v_tenant.id;
  v_owner_email := coalesce(nullif(v_owner_email, ''), v_impl.registered_email, '');

  IF char_length(v_name) = 0 THEN
    RAISE EXCEPTION 'Informe o nome do produto.';
  END IF;

  IF char_length(v_category_raw) = 0 THEN
    RAISE EXCEPTION 'Selecione ou informe a categoria do produto.';
  END IF;

  BEGIN
    v_unit_price := round(coalesce((p_payload ->> 'unit_price')::numeric, -1), 2);
    v_cost_price := round(coalesce((p_payload ->> 'cost_price')::numeric, 0), 2);
    IF p_payload ? 'volume_value' AND NULLIF(btrim(coalesce(p_payload ->> 'volume_value', '')), '') IS NOT NULL THEN
      v_volume_value := round((p_payload ->> 'volume_value')::numeric, 3);
    END IF;
  EXCEPTION
    WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Verifique os valores numericos informados (preco, custo ou volume).';
  END;

  IF v_unit_price < 0 OR v_unit_price > 100000 THEN
    RAISE EXCEPTION 'O preco de venda deve estar entre R$ 0,00 e R$ 100.000,00.';
  END IF;

  IF v_cost_price < 0 OR v_cost_price > 100000 THEN
    RAISE EXCEPTION 'O custo de aquisicao deve estar entre R$ 0,00 e R$ 100.000,00.';
  END IF;

  IF v_barcode IS NOT NULL THEN
    IF v_barcode !~ '^[0-9]{8,14}$' THEN
      RAISE EXCEPTION 'Codigo de barras invalido. Informe de 8 a 14 digitos numericos.';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.tenant_id = v_tenant.id
        AND p.barcode = v_barcode
        AND (v_product_id IS NULL OR p.id <> v_product_id)
    ) THEN
      RAISE EXCEPTION 'Ja existe outro produto com o codigo de barras % neste estabelecimento.', v_barcode;
    END IF;
  END IF;

  IF (v_volume_value IS NULL) <> (v_volume_unit IS NULL) THEN
    RAISE EXCEPTION 'Informe valor e unidade de medida juntos para o volume.';
  END IF;
  IF v_volume_value IS NOT NULL AND (v_volume_value <= 0 OR v_volume_value > 100000) THEN
    RAISE EXCEPTION 'O volume ou quantidade deve ser maior que zero e ate 100.000.';
  END IF;
  IF v_volume_unit IS NOT NULL AND v_volume_unit NOT IN ('ml', 'l', 'g', 'kg', 'un') THEN
    RAISE EXCEPTION 'Unidade de volume invalida. Use ml, l, g, kg ou un.';
  END IF;

  IF v_package_type NOT IN ('individual', 'pacote', 'caixa', 'fardo') THEN
    RAISE EXCEPTION 'Tipo de embalagem invalido.';
  END IF;
  IF v_units_per_package < 1 OR v_units_per_package > 1000 THEN
    RAISE EXCEPTION 'Unidades por embalagem deve estar entre 1 e 1000.';
  END IF;

  IF v_expiry_raw <> '' THEN
    IF v_expiry_raw !~ '^\d{4}-\d{2}-\d{2}$' THEN
      RAISE EXCEPTION 'Informe a validade no formato AAAA-MM-DD.';
    END IF;
    v_expiry_date := v_expiry_raw::date;
  END IF;

  IF v_image_path <> '' AND v_image_path !~ ('^tenants/' || v_tenant.id::text || '/products/') THEN
    RAISE EXCEPTION 'Caminho de imagem invalido para este estabelecimento.';
  END IF;

  v_counts_as_x_salada := CASE
    WHEN v_segment = 'adega' THEN false
    ELSE coalesce((p_payload ->> 'counts_as_x_salada')::boolean, false)
  END;

  IF v_product_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.products
    WHERE id = v_product_id AND tenant_id = v_tenant.id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto nao encontrado neste estabelecimento.';
    END IF;

    v_previous_image_path := coalesce(v_existing.image_path, '');
    v_track_stock := CASE
      WHEN p_payload ? 'track_stock' THEN coalesce((p_payload ->> 'track_stock')::boolean, true)
      ELSE coalesce(v_existing.track_stock, true)
    END;
  ELSE
    v_track_stock := coalesce((p_payload ->> 'track_stock')::boolean, true);
  END IF;

  -- Garante categoria real em product_categories preservando capitalizacao existente
  SELECT pc.name
  INTO v_category_canonical
  FROM public.product_categories pc
  WHERE pc.tenant_id = v_tenant.id
    AND lower(btrim(pc.name)) = lower(v_category_raw)
  LIMIT 1;

  IF v_category_canonical IS NULL THEN
    SELECT coalesce(max(pc.sort_order), -1) + 1
    INTO v_next_sort
    FROM public.product_categories pc
    WHERE pc.tenant_id = v_tenant.id;

    INSERT INTO public.product_categories (
      tenant_id, name, sort_order, active, created_at, updated_at
    ) VALUES (
      v_tenant.id, v_category_raw, v_next_sort, true, v_now, v_now
    )
    ON CONFLICT DO NOTHING;

    v_category_canonical := v_category_raw;
  END IF;

  IF v_product_id IS NULL THEN
    INSERT INTO public.products (
      tenant_id,
      owner_email,
      name,
      category,
      unit_price,
      cost_price,
      counts_as_x_salada,
      active,
      track_stock,
      expiry_date,
      image_url,
      image_path,
      description,
      internal_code,
      brand,
      notes,
      barcode,
      volume_value,
      volume_unit,
      sale_unit,
      package_type,
      units_per_package,
      created_at,
      updated_at
    ) VALUES (
      v_tenant.id,
      nullif(v_owner_email, ''),
      v_name,
      v_category_canonical,
      v_unit_price,
      v_cost_price,
      v_counts_as_x_salada,
      v_active,
      v_track_stock,
      v_expiry_date,
      v_image_url,
      v_image_path,
      v_description,
      v_internal_code,
      v_brand,
      v_notes,
      v_barcode,
      v_volume_value,
      v_volume_unit,
      v_sale_unit,
      v_package_type,
      v_units_per_package,
      v_now,
      v_now
    )
    RETURNING id INTO v_product_id;

    v_reason := 'Produto cadastrado no catalogo: ' || v_name;
  ELSE
    UPDATE public.products
    SET
      name = v_name,
      category = v_category_canonical,
      unit_price = v_unit_price,
      cost_price = v_cost_price,
      counts_as_x_salada = v_counts_as_x_salada,
      active = v_active,
      track_stock = v_track_stock,
      expiry_date = v_expiry_date,
      image_url = v_image_url,
      image_path = v_image_path,
      description = v_description,
      internal_code = v_internal_code,
      brand = v_brand,
      notes = v_notes,
      barcode = v_barcode,
      volume_value = v_volume_value,
      volume_unit = v_volume_unit,
      sale_unit = v_sale_unit,
      package_type = v_package_type,
      units_per_package = v_units_per_package,
      updated_at = v_now
    WHERE id = v_product_id
      AND tenant_id = v_tenant.id;

    v_reason := 'Produto atualizado no catalogo: ' || v_name;
  END IF;

  IF v_has_addon_groups AND jsonb_typeof(p_payload -> 'addon_group_ids') = 'array' THEN
    DELETE FROM public.product_addon_groups
    WHERE tenant_id = v_tenant.id AND product_id = v_product_id;

    v_group_order := 0;
    FOR v_group_id IN
      SELECT DISTINCT (elem)::uuid
      FROM jsonb_array_elements_text(p_payload -> 'addon_group_ids') AS t(elem)
      WHERE nullif(btrim(elem), '') IS NOT NULL
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM public.addon_groups ag
        WHERE ag.id = v_group_id AND ag.tenant_id = v_tenant.id
      ) THEN
        RAISE EXCEPTION 'Um dos grupos de adicionais selecionados nao pertence a este estabelecimento.';
      END IF;

      INSERT INTO public.product_addon_groups (tenant_id, product_id, group_id, sort_order, created_at)
      VALUES (v_tenant.id, v_product_id, v_group_id, v_group_order, v_now)
      ON CONFLICT (tenant_id, product_id, group_id) DO NOTHING;

      v_group_order := v_group_order + 1;
    END LOOP;
  END IF;

  v_next_catalog_status := public._compute_store_implementation_catalog_status(v_tenant.id);

  UPDATE public.store_implementations
  SET
    catalog_status = v_next_catalog_status,
    catalog_updated_at = v_now,
    catalog_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_tenant.id, 'catalog_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'entityType', 'product',
      'productId', v_product_id,
      'productName', v_name,
      'category', v_category_canonical,
      'unitPrice', v_unit_price,
      'active', v_active,
      'catalogStatus', v_next_catalog_status
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_catalog_updated',
    'tenant',
    v_tenant.id::text,
    NULL,
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'entityType', 'product',
      'productId', v_product_id,
      'productName', v_name,
      'category', v_category_canonical,
      'unitPrice', v_unit_price
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'productId', v_product_id,
    'previousImagePath', CASE
      WHEN v_previous_image_path <> '' AND v_previous_image_path IS DISTINCT FROM v_image_path THEN v_previous_image_path
      ELSE NULL
    END,
    'catalogStatus', v_next_catalog_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_store_implementation_product(
  p_implementation_id uuid,
  p_product_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_prod public.products%ROWTYPE;
  v_now timestamptz := now();
  v_next_catalog_status text;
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
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem excluir produtos.', v_impl.status;
  END IF;

  SELECT * INTO v_prod
  FROM public.products
  WHERE id = p_product_id AND tenant_id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produto nao encontrado neste estabelecimento.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.combo_components cc
    WHERE cc.tenant_id = v_impl.tenant_id AND cc.product_id = p_product_id
  ) OR EXISTS (
    SELECT 1
    FROM public.combos c,
         jsonb_array_elements(CASE WHEN jsonb_typeof(c.items) = 'array' THEN c.items ELSE '[]'::jsonb END) AS item(val)
    WHERE c.tenant_id = v_impl.tenant_id
      AND item.val ->> 'productId' = p_product_id::text
  ) OR EXISTS (
    SELECT 1 FROM public.online_order_items oi
    WHERE oi.tenant_id = v_impl.tenant_id AND oi.item_kind = 'product' AND oi.ref_id = p_product_id
  ) OR EXISTS (
    SELECT 1
    FROM public.sales s,
         jsonb_array_elements(CASE WHEN jsonb_typeof(s.items) = 'array' THEN s.items ELSE '[]'::jsonb END) AS line(val)
    WHERE s.tenant_id = v_impl.tenant_id
      AND (
        (line.val ->> 'kind' = 'product' AND line.val ->> 'refId' = p_product_id::text)
        OR (
          jsonb_typeof(line.val -> 'components') = 'array'
          AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(line.val -> 'components') AS comp(val)
            WHERE comp.val ->> 'productId' = p_product_id::text
          )
        )
      )
  ) OR EXISTS (
    SELECT 1 FROM public.purchase_order_items poi
    WHERE poi.tenant_id = v_impl.tenant_id AND poi.product_id = p_product_id
  ) OR EXISTS (
    SELECT 1 FROM public.purchase_receipt_items pri
    WHERE pri.tenant_id = v_impl.tenant_id AND pri.product_id = p_product_id
  ) OR EXISTS (
    SELECT 1 FROM public.inventory_movements im
    WHERE im.tenant_id = v_impl.tenant_id AND im.product_id = p_product_id
  ) OR EXISTS (
    SELECT 1 FROM public.inventory_count_items ici
    WHERE ici.tenant_id = v_impl.tenant_id AND ici.product_id = p_product_id
  ) OR EXISTS (
    SELECT 1 FROM public.sale_inventory_allocations sia
    WHERE sia.tenant_id = v_impl.tenant_id AND sia.product_id = p_product_id
  ) THEN
    RAISE EXCEPTION 'Este produto ja possui vinculo com combos, pedidos, compras ou estoque. Desative o produto em vez de exclui-lo para preservar o historico da loja.';
  END IF;

  DELETE FROM public.products
  WHERE id = p_product_id AND tenant_id = v_impl.tenant_id;

  v_next_catalog_status := public._compute_store_implementation_catalog_status(v_impl.tenant_id);
  v_reason := 'Produto removido do catalogo: ' || v_prod.name;

  UPDATE public.store_implementations
  SET
    catalog_status = v_next_catalog_status,
    catalog_updated_at = v_now,
    catalog_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_impl.tenant_id, 'catalog_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'entityType', 'product_deleted',
      'productId', v_prod.id,
      'productName', v_prod.name,
      'catalogStatus', v_next_catalog_status
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_catalog_updated',
    'tenant',
    v_impl.tenant_id::text,
    jsonb_build_object('productId', v_prod.id, 'productName', v_prod.name),
    NULL,
    v_reason
  );

  RETURN jsonb_build_object(
    'deleted', true,
    'productId', v_prod.id,
    'imagePath', nullif(btrim(coalesce(v_prod.image_path, '')), ''),
    'catalogStatus', v_next_catalog_status
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. COMBOS: CRIAR / EDITAR / ALTERNAR ATIVO / EXCLUIR (LANCHONETE & ADEGA)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_upsert_store_implementation_combo(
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
  v_owner_email text;
  v_now timestamptz := now();

  v_combo_id uuid := NULLIF(btrim(coalesce(p_payload ->> 'id', '')), '')::uuid;
  v_existing public.combos%ROWTYPE;
  v_previous_image_path text := '';

  v_name text := left(btrim(regexp_replace(coalesce(p_payload ->> 'name', ''), '\s+', ' ', 'g')), 80);
  v_description text := left(btrim(coalesce(p_payload ->> 'description', '')), 240);
  v_category text := left(btrim(coalesce(p_payload ->> 'category', '')), 60);
  v_notes text := left(btrim(coalesce(p_payload ->> 'notes', '')), 600);
  v_sale_price numeric(12, 2);
  v_estimated_cost numeric(12, 2) := 0;
  v_active boolean := coalesce((p_payload ->> 'active')::boolean, true);
  v_image_url text := left(btrim(coalesce(p_payload ->> 'image_url', '')), 600);
  v_image_path text := left(btrim(coalesce(p_payload ->> 'image_path', '')), 400);

  v_entries jsonb;
  v_elem jsonb;
  v_product_id uuid;
  v_product record;
  v_seen_products uuid[] := ARRAY[]::uuid[];
  v_qty numeric(14, 3);
  v_factor numeric(12, 3);
  v_unit_label text;
  v_base_qty numeric(14, 3);
  v_unit_cost numeric(12, 4);
  v_line_cost numeric(14, 2);
  v_computed_cost numeric(12, 2) := 0;
  v_legacy_items jsonb := '[]'::jsonb;
  v_auto_desc text := '';
  v_sort_order integer := 0;
  v_next_catalog_status text;
  v_reason text;
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);

  IF p_implementation_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Informe a solicitacao e os dados validos do combo.';
  END IF;

  SELECT * INTO v_impl
  FROM public.store_implementations
  WHERE id = p_implementation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;

  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem alterar combos.', v_impl.status;
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Estabelecimento original vinculado a implantacao nao foi encontrado.';
  END IF;

  v_segment := public.normalize_tenant_segment(v_tenant.business_segment);

  SELECT coalesce(nullif(btrim(ss.owner_email), ''), v_impl.registered_email, '')
  INTO v_owner_email
  FROM public.shop_settings ss
  WHERE ss.tenant_id = v_tenant.id;
  v_owner_email := coalesce(nullif(v_owner_email, ''), v_impl.registered_email, '');

  IF char_length(v_name) = 0 THEN
    RAISE EXCEPTION 'Informe o nome do combo.';
  END IF;

  BEGIN
    v_sale_price := round(coalesce((p_payload ->> 'sale_price')::numeric, 0), 2);
  EXCEPTION
    WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Informe um preco de venda valido para o combo.';
  END;

  IF v_sale_price <= 0 OR v_sale_price > 100000 THEN
    RAISE EXCEPTION 'O preco de venda do combo deve ser maior que zero e ate R$ 100.000,00.';
  END IF;

  IF v_image_path <> '' AND v_image_path !~ ('^tenants/' || v_tenant.id::text || '/combos/') THEN
    RAISE EXCEPTION 'Caminho de imagem invalido para este combo.';
  END IF;

  IF v_combo_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.combos
    WHERE id = v_combo_id AND tenant_id = v_tenant.id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Combo nao encontrado neste estabelecimento.';
    END IF;
    v_previous_image_path := coalesce(v_existing.image_path, '');
  END IF;

  IF v_segment = 'adega' THEN
    v_entries := CASE
      WHEN jsonb_typeof(p_payload -> 'components') = 'array' THEN p_payload -> 'components'
      ELSE p_payload -> 'items'
    END;
  ELSE
    v_entries := CASE
      WHEN jsonb_typeof(p_payload -> 'items') = 'array' THEN p_payload -> 'items'
      ELSE p_payload -> 'components'
    END;
  END IF;

  IF v_entries IS NULL OR jsonb_typeof(v_entries) <> 'array' OR jsonb_array_length(v_entries) = 0 THEN
    RAISE EXCEPTION 'Adicione pelo menos um produto existente na composicao do combo.';
  END IF;

  IF jsonb_array_length(v_entries) > 40 THEN
    RAISE EXCEPTION 'Limite maximo de 40 itens por combo.';
  END IF;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(v_entries) LOOP
    v_product_id := NULLIF(btrim(coalesce(v_elem ->> 'productId', '')), '')::uuid;
    IF v_product_id IS NULL THEN
      RAISE EXCEPTION 'Cada item do combo precisa referenciar um produto valido da loja.';
    END IF;

    IF v_product_id = ANY(v_seen_products) THEN
      RAISE EXCEPTION 'Produto duplicado no combo. Ajuste a quantidade na mesma linha.';
    END IF;
    v_seen_products := array_append(v_seen_products, v_product_id);

    SELECT
      p.*,
      coalesce(nullif(ib.average_unit_cost, 0), p.cost_price, 0) AS effective_unit_cost
    INTO v_product
    FROM public.products p
    LEFT JOIN public.inventory_balances ib
      ON ib.tenant_id = p.tenant_id AND ib.product_id = p.id
    WHERE p.id = v_product_id AND p.tenant_id = v_tenant.id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Um dos produtos selecionados no combo nao pertence a este estabelecimento.';
    END IF;

    v_qty := round(coalesce((v_elem ->> 'quantity')::numeric, 0), 3);
    IF v_qty <= 0 OR v_qty > 10000 THEN
      RAISE EXCEPTION 'A quantidade de "%" deve ser maior que zero.', v_product.name;
    END IF;

    IF v_segment = 'adega' THEN
      v_factor := round(coalesce(NULLIF((v_elem ->> 'conversionFactor')::numeric, 0), 1), 3);
      IF v_factor <= 0 OR v_factor > 10000 THEN
        RAISE EXCEPTION 'Fator de conversao invalido para "%".', v_product.name;
      END IF;
      v_base_qty := round(v_qty * v_factor, 3);
    ELSE
      IF v_qty <> trunc(v_qty) OR v_qty < 1 THEN
        RAISE EXCEPTION 'A quantidade de "%" deve ser inteira maior ou igual a 1.', v_product.name;
      END IF;
      v_factor := 1;
      v_base_qty := v_qty;
    END IF;

    v_unit_cost := round(greatest(0, coalesce(v_product.effective_unit_cost, 0)), 4);
    v_line_cost := round(v_base_qty * v_unit_cost, 2);
    v_computed_cost := round(v_computed_cost + v_line_cost, 2);

    v_legacy_items := v_legacy_items || jsonb_build_array(
      jsonb_build_object(
        'productId', v_product.id,
        'productName', v_product.name,
        'quantity', v_base_qty,
        'countsAsXSalada', CASE WHEN v_segment = 'adega' THEN false ELSE coalesce(v_product.counts_as_x_salada, false) END
      )
    );

    IF v_auto_desc <> '' THEN
      v_auto_desc := v_auto_desc || ' + ';
    END IF;
    v_auto_desc := v_auto_desc || trim(to_char(v_qty, 'FM999999990.###')) || 'x ' || v_product.name;
  END LOOP;

  IF v_description = '' THEN
    v_description := left(v_auto_desc, 240);
  END IF;

  IF v_segment = 'adega' THEN
    v_estimated_cost := v_computed_cost;
  ELSE
    IF p_payload ? 'estimated_cost' AND NULLIF(btrim(coalesce(p_payload ->> 'estimated_cost', '')), '') IS NOT NULL THEN
      v_estimated_cost := round(greatest(0, least(100000, coalesce((p_payload ->> 'estimated_cost')::numeric, v_computed_cost))), 2);
    ELSE
      v_estimated_cost := v_computed_cost;
    END IF;
  END IF;

  IF v_combo_id IS NULL THEN
    INSERT INTO public.combos (
      tenant_id, owner_email, name, description, category, notes, items,
      sale_price, estimated_cost, active, image_url, image_path, created_at, updated_at
    ) VALUES (
      v_tenant.id, nullif(v_owner_email, ''), v_name, v_description, v_category, v_notes,
      v_legacy_items, v_sale_price, v_estimated_cost, v_active, v_image_url, v_image_path, v_now, v_now
    )
    RETURNING id INTO v_combo_id;

    v_reason := 'Combo criado no catalogo: ' || v_name;
  ELSE
    UPDATE public.combos
    SET
      name = v_name,
      description = v_description,
      category = v_category,
      notes = v_notes,
      items = v_legacy_items,
      sale_price = v_sale_price,
      estimated_cost = v_estimated_cost,
      active = v_active,
      image_url = v_image_url,
      image_path = v_image_path,
      updated_at = v_now
    WHERE id = v_combo_id AND tenant_id = v_tenant.id;

    v_reason := 'Combo atualizado no catalogo: ' || v_name;
  END IF;

  IF v_segment = 'adega' THEN
    DELETE FROM public.combo_components
    WHERE tenant_id = v_tenant.id AND combo_id = v_combo_id;

    v_sort_order := 0;
    FOR v_elem IN SELECT value FROM jsonb_array_elements(v_entries) LOOP
      v_product_id := (v_elem ->> 'productId')::uuid;
      SELECT
        p.*,
        coalesce(nullif(ib.average_unit_cost, 0), p.cost_price, 0) AS effective_unit_cost
      INTO v_product
      FROM public.products p
      LEFT JOIN public.inventory_balances ib
        ON ib.tenant_id = p.tenant_id AND ib.product_id = p.id
      WHERE p.id = v_product_id AND p.tenant_id = v_tenant.id;

      v_qty := round((v_elem ->> 'quantity')::numeric, 3);
      v_factor := round(coalesce(NULLIF((v_elem ->> 'conversionFactor')::numeric, 0), 1), 3);
      v_unit_label := left(btrim(coalesce(nullif(v_elem ->> 'unitLabel', ''), coalesce(v_product.sale_unit, 'unidade'))), 60);
      v_base_qty := round(v_qty * v_factor, 3);
      v_unit_cost := round(greatest(0, coalesce(v_product.effective_unit_cost, 0)), 4);
      v_line_cost := round(v_base_qty * v_unit_cost, 2);

      INSERT INTO public.combo_components (
        tenant_id, combo_id, product_id, quantity, unit_label, conversion_factor,
        packaging_conversion_id, base_quantity, unit_cost_snapshot, total_cost_snapshot, sort_order
      ) VALUES (
        v_tenant.id, v_combo_id, v_product_id, v_qty, v_unit_label, v_factor,
        NULL, v_base_qty, v_unit_cost, v_line_cost, v_sort_order
      );
      v_sort_order := v_sort_order + 1;
    END LOOP;
  END IF;

  v_next_catalog_status := public._compute_store_implementation_catalog_status(v_tenant.id);

  UPDATE public.store_implementations
  SET
    catalog_status = v_next_catalog_status,
    catalog_updated_at = v_now,
    catalog_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_tenant.id, 'catalog_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'entityType', 'combo',
      'comboId', v_combo_id,
      'comboName', v_name,
      'salePrice', v_sale_price,
      'estimatedCost', v_estimated_cost,
      'catalogStatus', v_next_catalog_status
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_catalog_updated',
    'tenant',
    v_tenant.id::text,
    NULL,
    jsonb_build_object(
      'implementationId', p_implementation_id,
      'entityType', 'combo',
      'comboId', v_combo_id,
      'comboName', v_name,
      'salePrice', v_sale_price
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'comboId', v_combo_id,
    'estimatedCost', v_estimated_cost,
    'previousImagePath', CASE
      WHEN v_previous_image_path <> '' AND v_previous_image_path IS DISTINCT FROM v_image_path THEN v_previous_image_path
      ELSE NULL
    END,
    'catalogStatus', v_next_catalog_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_store_implementation_combo(
  p_implementation_id uuid,
  p_combo_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_combo public.combos%ROWTYPE;
  v_now timestamptz := now();
  v_next_catalog_status text;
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
    RAISE EXCEPTION 'Solicitacoes no estado % nao permitem excluir combos.', v_impl.status;
  END IF;

  SELECT * INTO v_combo
  FROM public.combos
  WHERE id = p_combo_id AND tenant_id = v_impl.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Combo nao encontrado neste estabelecimento.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.online_order_items oi
    WHERE oi.tenant_id = v_impl.tenant_id AND oi.item_kind = 'combo' AND oi.ref_id = p_combo_id
  ) OR EXISTS (
    SELECT 1
    FROM public.sales s,
         jsonb_array_elements(CASE WHEN jsonb_typeof(s.items) = 'array' THEN s.items ELSE '[]'::jsonb END) AS line(val)
    WHERE s.tenant_id = v_impl.tenant_id
      AND line.val ->> 'kind' = 'combo'
      AND line.val ->> 'refId' = p_combo_id::text
  ) OR EXISTS (
    SELECT 1 FROM public.combo_consumptions cc
    WHERE cc.tenant_id = v_impl.tenant_id AND cc.combo_id = p_combo_id
  ) OR EXISTS (
    SELECT 1 FROM public.sale_inventory_allocations sia
    WHERE sia.tenant_id = v_impl.tenant_id AND sia.combo_id = p_combo_id
  ) THEN
    RAISE EXCEPTION 'Este combo ja possui registros de vendas ou pedidos. Desative o combo em vez de exclui-lo para preservar o historico da loja.';
  END IF;

  DELETE FROM public.combos
  WHERE id = p_combo_id AND tenant_id = v_impl.tenant_id;

  v_next_catalog_status := public._compute_store_implementation_catalog_status(v_impl.tenant_id);
  v_reason := 'Combo removido do catalogo: ' || v_combo.name;

  UPDATE public.store_implementations
  SET
    catalog_status = v_next_catalog_status,
    catalog_updated_at = v_now,
    catalog_updated_by = v_admin.id,
    updated_at = v_now
  WHERE id = p_implementation_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_impl.tenant_id, 'catalog_updated', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email, coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'entityType', 'combo_deleted',
      'comboId', v_combo.id,
      'comboName', v_combo.name,
      'catalogStatus', v_next_catalog_status
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin,
    'store_implementation_catalog_updated',
    'tenant',
    v_impl.tenant_id::text,
    jsonb_build_object('comboId', v_combo.id, 'comboName', v_combo.name),
    NULL,
    v_reason
  );

  RETURN jsonb_build_object(
    'deleted', true,
    'comboId', v_combo.id,
    'imagePath', nullif(btrim(coalesce(v_combo.image_path, '')), ''),
    'catalogStatus', v_next_catalog_status
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. PERMISSOES ESTRITAS NOS NOVOS RPCS DA ETAPA 04
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.admin_get_store_implementation_catalog(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_store_implementation_catalog(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_upsert_store_implementation_category(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_store_implementation_category(uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_reorder_store_implementation_categories(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reorder_store_implementation_categories(uuid, uuid[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_delete_store_implementation_category(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_store_implementation_category(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_upsert_store_implementation_addon_group(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_store_implementation_addon_group(uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_delete_store_implementation_addon_group(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_store_implementation_addon_group(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_upsert_store_implementation_addon_option(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_store_implementation_addon_option(uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_delete_store_implementation_addon_option(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_store_implementation_addon_option(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_upsert_store_implementation_product(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_store_implementation_product(uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_delete_store_implementation_product(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_store_implementation_product(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_upsert_store_implementation_combo(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_store_implementation_combo(uuid, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_delete_store_implementation_combo(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_store_implementation_combo(uuid, uuid) TO authenticated, service_role;

COMMIT;
