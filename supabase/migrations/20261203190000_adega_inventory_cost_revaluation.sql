-- Reavaliacao controlada do custo do estoque das Adegas.
-- Nao altera quantidades nem movimentacoes historicas.
BEGIN;

CREATE TABLE IF NOT EXISTS public.inventory_cost_revaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  previous_unit_cost numeric(12,4) NOT NULL DEFAULT 0,
  new_unit_cost numeric(12,4) NOT NULL,
  available_qty_snapshot numeric(14,3) NOT NULL DEFAULT 0,
  previous_stock_value numeric(14,2) NOT NULL DEFAULT 0,
  new_stock_value numeric(14,2) NOT NULL DEFAULT 0,
  source text NOT NULL CHECK (source IN ('tenant', 'platform_admin')),
  reason text NOT NULL,
  actor_user_id uuid,
  actor_admin_id uuid,
  actor_email text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inventory_cost_revaluations_tenant_product_created
  ON public.inventory_cost_revaluations (tenant_id, product_id, created_at DESC);

ALTER TABLE public.inventory_cost_revaluations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_cost_revaluations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.inventory_cost_revaluations TO service_role;

CREATE OR REPLACE FUNCTION public.inventory_revalue_product_cost(
  p_tenant_id uuid,
  p_product_id uuid,
  p_new_unit_cost numeric,
  p_reason text DEFAULT ''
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
  v_previous_cost numeric(12,4) := 0;
  v_new_cost numeric(12,4);
  v_qty numeric(14,3) := 0;
  v_now timestamptz := now();
  v_id uuid;
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autenticacao obrigatoria.';
  END IF;
  IF NOT public.has_active_tenant_access(p_tenant_id)
     OR NOT public.has_tenant_role(p_tenant_id, ARRAY['owner', 'admin', 'manager']) THEN
    RAISE EXCEPTION 'Permissao insuficiente para reavaliar o estoque.';
  END IF;
  IF NOT public.is_adega_tenant(p_tenant_id) THEN
    RAISE EXCEPTION 'Reavaliacao de custo disponivel apenas para Adegas.';
  END IF;
  IF p_new_unit_cost IS NULL OR p_new_unit_cost < 0 OR p_new_unit_cost > 100000 THEN
    RAISE EXCEPTION 'Informe um custo unitario entre R$ 0,00 e R$ 100.000,00.';
  END IF;
  IF char_length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Informe uma justificativa com pelo menos 5 caracteres.';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id AND tenant_id = p_tenant_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produto nao encontrado neste estabelecimento.';
  END IF;
  IF NOT coalesce(v_product.track_stock, false) THEN
    RAISE EXCEPTION 'Ative o controle de estoque do produto antes de reavaliar o custo.';
  END IF;

  SELECT * INTO v_balance
  FROM public.inventory_balances
  WHERE tenant_id = p_tenant_id AND product_id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.inventory_balances (
      tenant_id, product_id, available_qty, reserved_qty, min_stock_qty,
      average_unit_cost, last_cost_price, allow_negative_stock
    ) VALUES (
      p_tenant_id, p_product_id, 0, 0, 0,
      round(p_new_unit_cost, 4), round(p_new_unit_cost, 4), false
    )
    RETURNING * INTO v_balance;
  END IF;

  v_previous_cost := coalesce(v_balance.average_unit_cost, 0);
  v_qty := coalesce(v_balance.available_qty, 0);
  v_new_cost := round(p_new_unit_cost, 4);

  UPDATE public.products
  SET cost_price = round(v_new_cost, 2), updated_at = v_now
  WHERE id = p_product_id AND tenant_id = p_tenant_id;

  UPDATE public.inventory_balances
  SET average_unit_cost = v_new_cost,
      last_cost_price = v_new_cost,
      updated_at = v_now
  WHERE tenant_id = p_tenant_id AND product_id = p_product_id;

  SELECT coalesce(email, '') INTO v_email FROM auth.users WHERE id = v_uid;

  INSERT INTO public.inventory_cost_revaluations (
    tenant_id, product_id, previous_unit_cost, new_unit_cost,
    available_qty_snapshot, previous_stock_value, new_stock_value,
    source, reason, actor_user_id, actor_email, created_at
  ) VALUES (
    p_tenant_id, p_product_id, v_previous_cost, v_new_cost, v_qty,
    round(v_qty * v_previous_cost, 2), round(v_qty * v_new_cost, 2),
    'tenant', v_reason, v_uid, left(v_email, 160), v_now
  ) RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'revaluationId', v_id,
    'productId', p_product_id,
    'availableQty', v_qty,
    'previousUnitCost', v_previous_cost,
    'newUnitCost', v_new_cost,
    'previousStockValue', round(v_qty * v_previous_cost, 2),
    'newStockValue', round(v_qty * v_new_cost, 2),
    'quantityChanged', false
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_revalue_store_implementation_product_cost(
  p_implementation_id uuid,
  p_product_id uuid,
  p_reason text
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
  v_balance public.inventory_balances%ROWTYPE;
  v_old_cost numeric(12,4) := 0;
  v_new_cost numeric(12,4);
  v_qty numeric(14,3) := 0;
  v_now timestamptz := now();
  v_id uuid;
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
BEGIN
  v_admin := public.assert_platform_admin(ARRAY['super_admin', 'support'], false);
  IF p_implementation_id IS NULL OR p_product_id IS NULL THEN
    RAISE EXCEPTION 'Informe a solicitacao e o produto.';
  END IF;
  IF char_length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Informe uma justificativa com pelo menos 5 caracteres.';
  END IF;

  SELECT * INTO v_impl FROM public.store_implementations
  WHERE id = p_implementation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitacao de implantacao nao encontrada.';
  END IF;
  IF v_impl.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Solicitacoes finalizadas nao permitem reavaliar o estoque.';
  END IF;

  SELECT * INTO v_tenant FROM public.tenants
  WHERE id = v_impl.tenant_id FOR UPDATE;
  IF NOT FOUND OR public.normalize_tenant_segment(v_tenant.business_segment) <> 'adega' THEN
    RAISE EXCEPTION 'Reavaliacao de custo disponivel apenas para Adegas.';
  END IF;

  SELECT * INTO v_product FROM public.products
  WHERE id = p_product_id AND tenant_id = v_tenant.id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produto nao encontrado neste estabelecimento.';
  END IF;
  IF NOT coalesce(v_product.track_stock, false) THEN
    RAISE EXCEPTION 'Produto sem controle de estoque nao pode ser reavaliado.';
  END IF;

  v_new_cost := round(coalesce(v_product.cost_price, 0), 4);
  SELECT * INTO v_balance FROM public.inventory_balances
  WHERE tenant_id = v_tenant.id AND product_id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.inventory_balances (
      tenant_id, product_id, available_qty, reserved_qty, min_stock_qty,
      average_unit_cost, last_cost_price, allow_negative_stock
    ) VALUES (v_tenant.id, p_product_id, 0, 0, 0, v_new_cost, v_new_cost, false)
    RETURNING * INTO v_balance;
  END IF;

  v_old_cost := coalesce(v_balance.average_unit_cost, 0);
  v_qty := coalesce(v_balance.available_qty, 0);

  UPDATE public.inventory_balances
  SET average_unit_cost = v_new_cost, last_cost_price = v_new_cost, updated_at = v_now
  WHERE tenant_id = v_tenant.id AND product_id = p_product_id;

  INSERT INTO public.inventory_cost_revaluations (
    tenant_id, product_id, previous_unit_cost, new_unit_cost,
    available_qty_snapshot, previous_stock_value, new_stock_value,
    source, reason, actor_admin_id, actor_email, created_at
  ) VALUES (
    v_tenant.id, p_product_id, v_old_cost, v_new_cost, v_qty,
    round(v_qty * v_old_cost, 2), round(v_qty * v_new_cost, 2),
    'platform_admin', v_reason, v_admin.id, left(v_admin.email, 160), v_now
  ) RETURNING id INTO v_id;

  INSERT INTO public.store_implementation_history (
    implementation_id, tenant_id, event_type, from_status, to_status,
    actor_admin_id, actor_admin_email, actor_admin_name, reason, metadata, created_at
  ) VALUES (
    p_implementation_id, v_tenant.id, 'stock_cost_revalued', v_impl.status, v_impl.status,
    v_admin.id, v_admin.email,
    coalesce(nullif(btrim(v_admin.full_name), ''), v_admin.email),
    v_reason,
    jsonb_build_object(
      'revaluationId', v_id, 'productId', p_product_id, 'productName', v_product.name,
      'previousUnitCost', v_old_cost, 'newUnitCost', v_new_cost,
      'availableQty', v_qty, 'previousStockValue', round(v_qty * v_old_cost, 2),
      'newStockValue', round(v_qty * v_new_cost, 2)
    ),
    v_now
  );

  PERFORM public.write_platform_audit_log(
    v_admin, 'store_implementation_stock_cost_revalued', 'tenant',
    v_tenant.id::text, NULL,
    jsonb_build_object(
      'implementationId', p_implementation_id, 'revaluationId', v_id,
      'productId', p_product_id, 'previousUnitCost', v_old_cost,
      'newUnitCost', v_new_cost, 'availableQty', v_qty
    ),
    v_reason
  );

  RETURN jsonb_build_object(
    'revaluationId', v_id, 'productId', p_product_id,
    'availableQty', v_qty, 'previousUnitCost', v_old_cost,
    'newUnitCost', v_new_cost, 'previousStockValue', round(v_qty * v_old_cost, 2),
    'newStockValue', round(v_qty * v_new_cost, 2), 'quantityChanged', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_revalue_product_cost(uuid, uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_revalue_product_cost(uuid, uuid, numeric, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_revalue_store_implementation_product_cost(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_revalue_store_implementation_product_cost(uuid, uuid, text) TO authenticated, service_role;

COMMIT;
