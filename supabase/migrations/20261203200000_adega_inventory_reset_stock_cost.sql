-- Zera somente a valorizacao financeira do estoque de um produto de Adega.
-- Quantidades, reservas e historico de movimentacoes permanecem intactos.
BEGIN;

CREATE OR REPLACE FUNCTION public.inventory_reset_product_stock_cost(
  p_tenant_id uuid,
  p_product_id uuid,
  p_reason text DEFAULT 'Correcao manual do custo do estoque.'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := '';
  v_product public.products%ROWTYPE;
  v_balance public.inventory_balances%ROWTYPE;
  v_old_cost numeric(12,4) := 0;
  v_qty numeric(14,3) := 0;
  v_now timestamptz := now();
  v_id uuid;
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Autenticacao obrigatoria.'; END IF;
  IF NOT public.has_active_tenant_access(p_tenant_id)
     OR NOT public.has_tenant_role(p_tenant_id, ARRAY['owner', 'admin', 'manager']) THEN
    RAISE EXCEPTION 'Permissao insuficiente para zerar o custo do estoque.';
  END IF;
  IF NOT public.is_adega_tenant(p_tenant_id) THEN
    RAISE EXCEPTION 'Acao disponivel apenas para Adegas.';
  END IF;
  IF char_length(v_reason) < 5 THEN RAISE EXCEPTION 'Informe uma justificativa com pelo menos 5 caracteres.'; END IF;

  SELECT * INTO v_product FROM public.products
  WHERE id = p_product_id AND tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Produto nao encontrado neste estabelecimento.'; END IF;
  IF NOT coalesce(v_product.track_stock, false) THEN RAISE EXCEPTION 'Produto sem controle de estoque.'; END IF;

  SELECT * INTO v_balance FROM public.inventory_balances
  WHERE tenant_id = p_tenant_id AND product_id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Saldo de estoque nao encontrado para este produto.'; END IF;

  v_old_cost := coalesce(v_balance.average_unit_cost, 0);
  v_qty := coalesce(v_balance.available_qty, 0);

  UPDATE public.products SET cost_price = 0, updated_at = v_now
  WHERE id = p_product_id AND tenant_id = p_tenant_id;
  UPDATE public.inventory_balances
  SET average_unit_cost = 0, last_cost_price = 0, updated_at = v_now
  WHERE id = v_balance.id;

  SELECT coalesce(email, '') INTO v_email FROM auth.users WHERE id = v_uid;
  INSERT INTO public.inventory_cost_revaluations (
    tenant_id, product_id, previous_unit_cost, new_unit_cost,
    available_qty_snapshot, previous_stock_value, new_stock_value,
    source, reason, actor_user_id, actor_email, created_at
  ) VALUES (
    p_tenant_id, p_product_id, v_old_cost, 0, v_qty,
    round(v_qty * v_old_cost, 2), 0, 'tenant', v_reason, v_uid, left(v_email, 160), v_now
  ) RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'revaluationId', v_id, 'productId', p_product_id,
    'availableQty', v_qty, 'previousUnitCost', v_old_cost,
    'newUnitCost', 0, 'previousStockValue', round(v_qty * v_old_cost, 2),
    'newStockValue', 0, 'quantityChanged', false
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_reset_store_implementation_product_cost(
  p_implementation_id uuid,
  p_product_id uuid,
  p_reason text DEFAULT 'Correcao manual do custo do estoque pelo painel Admin.'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_admin public.platform_admins%ROWTYPE;
  v_impl public.store_implementations%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_result jsonb;
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);
  IF char_length(v_reason) < 5 THEN RAISE EXCEPTION 'Informe uma justificativa com pelo menos 5 caracteres.'; END IF;
  SELECT * INTO v_impl FROM public.store_implementations WHERE id = p_implementation_id FOR UPDATE;
  IF NOT FOUND OR v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacao inexistente ou finalizada.';
  END IF;
  SELECT * INTO v_tenant FROM public.tenants WHERE id = v_impl.tenant_id FOR UPDATE;
  IF NOT FOUND OR public.normalize_tenant_segment(v_tenant.business_segment) <> 'adega' THEN
    RAISE EXCEPTION 'Acao disponivel apenas para Adegas.';
  END IF;
  SELECT * INTO v_product FROM public.products
  WHERE id = p_product_id AND tenant_id = v_tenant.id FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(v_product.track_stock, false) THEN
    RAISE EXCEPTION 'Produto nao encontrado ou sem controle de estoque.';
  END IF;

  UPDATE public.products SET cost_price = 0, updated_at = now()
  WHERE id = p_product_id AND tenant_id = v_tenant.id;

  v_result := public.admin_revalue_store_implementation_product_cost(
    p_implementation_id, p_product_id, v_reason
  );

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_tenant.id, 'stock_cost_reset', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email,
    coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason, jsonb_build_object('productId', p_product_id, 'result', v_result), now()
  );

  RETURN v_result;
END;
$function$;

-- Ao editar nome/preco de venda/custo cadastrado, nao sobrescreve o custo medio
-- de um saldo existente. O custo do estoque so muda por entradas ou reavaliacao explicita.
DO $migration$
DECLARE
  v_def text;
  v_old text := E'            average_unit_cost = CASE WHEN coalesce(average_unit_cost, 0) = 0 AND v_cost_price > 0 THEN v_cost_price ELSE average_unit_cost END,\n            last_cost_price = CASE WHEN coalesce(last_cost_price, 0) = 0 AND v_cost_price > 0 THEN v_cost_price ELSE last_cost_price END,\n';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'adega_upsert_integrated_product';
  IF v_def IS NULL OR position(v_old in v_def) = 0 THEN
    RAISE EXCEPTION 'Nao foi possivel localizar o trecho esperado de custo em adega_upsert_integrated_product.';
  END IF;
  v_def := replace(v_def, v_old, '');
  EXECUTE v_def;
END;
$migration$;

REVOKE ALL ON FUNCTION public.inventory_reset_product_stock_cost(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_reset_product_stock_cost(uuid, uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_reset_store_implementation_product_cost(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reset_store_implementation_product_cost(uuid, uuid, text) TO authenticated, service_role;

COMMIT;
