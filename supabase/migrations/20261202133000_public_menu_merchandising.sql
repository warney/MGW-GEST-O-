-- MGW Cardápio Digital: recomendações compactas por histórico e vendas reais.
-- "Peça de novo" consulta somente itens comprados pelo telefone informado no próprio dispositivo.
-- Retorna apenas dados mínimos de produto (sem endereços, nome ou dados pessoais do cliente).
-- "Destaques" usa snapshots de vendas concluídas nos últimos 30 dias, por estabelecimento.

CREATE OR REPLACE FUNCTION public.get_public_menu_merchandising(
  p_slug text,
  p_tracking_token text DEFAULT NULL,
  p_customer_phone text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_tenant_id uuid;
  v_customer_phone text;
  v_customer_items jsonb := '[]'::jsonb;
  v_best_sellers jsonb := '[]'::jsonb;
BEGIN
  IF p_slug IS NULL OR length(btrim(p_slug)) < 2 OR length(p_slug) > 63 THEN
    RETURN jsonb_build_object('customerItems', v_customer_items, 'bestSellers', v_best_sellers);
  END IF;

  SELECT d.tenant_id
    INTO v_tenant_id
  FROM public.digital_menu_settings d
  WHERE d.slug = lower(btrim(p_slug))
    AND d.is_active = true
    AND public.is_tenant_billing_active(d.tenant_id)
  LIMIT 1;

  IF v_tenant_id IS NULL THEN
    RETURN jsonb_build_object('customerItems', v_customer_items, 'bestSellers', v_best_sellers);
  END IF;

  v_customer_phone := public.normalize_br_phone(p_customer_phone);

  -- O telefone identifica o cadastro, mas não autentica sozinho.
  -- Exigimos também um token de acompanhamento emitido pela MGW e armazenado no dispositivo.
  IF v_customer_phone IS NOT NULL
     AND length(v_customer_phone) >= 10
     AND nullif(btrim(coalesce(p_tracking_token, '')), '') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.online_orders auth_order
       WHERE auth_order.tenant_id = v_tenant_id
         AND auth_order.tracking_token_hash = encode(
           digest(btrim(p_tracking_token), 'sha256'),
           'hex'
         )
         AND public.normalize_br_phone(auth_order.customer_phone) = v_customer_phone
     )
  THEN
    WITH customer_orders AS (
      SELECT o.id, o.completed_at
      FROM public.online_orders o
      WHERE o.tenant_id = v_tenant_id
        AND o.status = 'completed'
        AND o.customer_phone IS NOT NULL
        AND public.normalize_br_phone(o.customer_phone) = v_customer_phone
      ORDER BY o.completed_at DESC NULLS LAST
      LIMIT 30
    ),
    latest_items AS (
      SELECT DISTINCT ON (i.item_kind, i.ref_id)
        i.item_kind,
        i.ref_id,
        i.quantity,
        i.selected_addons,
        i.conversion_source,
        i.packaging_conversion_id,
        co.completed_at
      FROM customer_orders co
      JOIN public.online_order_items i
        ON i.order_id = co.id
       AND i.tenant_id = v_tenant_id
      WHERE i.item_kind IN ('product', 'combo')
      ORDER BY i.item_kind, i.ref_id, co.completed_at DESC NULLS LAST
    )
    SELECT coalesce(jsonb_agg(
      jsonb_build_object(
        'kind', li.item_kind,
        'refId', li.ref_id,
        'quantity', li.quantity,
        'lastPurchasedAt', li.completed_at,
        'selectedAddons', CASE WHEN li.item_kind = 'product' THEN coalesce(li.selected_addons, '[]'::jsonb) ELSE '[]'::jsonb END,
        'conversionSource', coalesce(li.conversion_source, 'base'),
        'packagingConversionId', li.packaging_conversion_id
      )
      ORDER BY li.completed_at DESC NULLS LAST
    ), '[]'::jsonb)
    INTO v_customer_items
    FROM (
      SELECT li.*
      FROM latest_items li
      WHERE (li.item_kind = 'product' AND EXISTS (
        SELECT 1 FROM public.products p
        WHERE p.id = li.ref_id AND p.tenant_id = v_tenant_id AND p.active = true
      ))
      OR (li.item_kind = 'combo' AND EXISTS (
        SELECT 1 FROM public.combos c
        WHERE c.id = li.ref_id AND c.tenant_id = v_tenant_id AND c.active = true
      ))
      ORDER BY li.completed_at DESC NULLS LAST
      LIMIT 5
    ) li;
  END IF;

  WITH sold AS (
    SELECT
      item->>'kind' AS item_kind,
      item->>'refId' AS ref_id,
      sum(greatest(0, coalesce((item->>'quantity')::numeric, 0))) AS units_sold
    FROM public.sales s
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(s.items) = 'array' THEN s.items ELSE '[]'::jsonb END
    ) item
    WHERE s.tenant_id = v_tenant_id
      AND s.status = 'completed'
      AND s.cancelled_at IS NULL
      AND s.refunded_at IS NULL
      AND s.date >= (current_date - 30)
      AND item->>'kind' IN ('product', 'combo')
      AND nullif(item->>'refId', '') IS NOT NULL
    GROUP BY item->>'kind', item->>'refId'
  ),
  eligible AS (
    SELECT
      sold.item_kind,
      sold.ref_id,
      sold.units_sold
    FROM sold
    WHERE (sold.item_kind = 'product' AND EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id::text = sold.ref_id AND p.tenant_id = v_tenant_id AND p.active = true
    ))
    OR (sold.item_kind = 'combo' AND EXISTS (
      SELECT 1 FROM public.combos c
      WHERE c.id::text = sold.ref_id AND c.tenant_id = v_tenant_id AND c.active = true
    ))
  )
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'kind', e.item_kind,
      'refId', e.ref_id,
      'quantity', 1,
      'unitsSold', e.units_sold
    )
    ORDER BY e.units_sold DESC, e.item_kind, e.ref_id
  ), '[]'::jsonb)
  INTO v_best_sellers
  FROM (
    SELECT * FROM eligible
    ORDER BY units_sold DESC, item_kind, ref_id
    LIMIT 5
  ) e;

  RETURN jsonb_build_object(
    'customerItems', v_customer_items,
    'bestSellers', v_best_sellers
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_public_menu_merchandising(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_menu_merchandising(text, text, text) TO anon, authenticated, service_role;
