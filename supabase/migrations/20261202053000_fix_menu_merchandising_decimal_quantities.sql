-- MGW Cardápio Digital: recomendações personalizadas e produtos mais vendidos.
-- O histórico individual exige token de pedido válido + telefone correspondente.
-- O telefone isolado nunca autoriza a leitura do histórico do cliente.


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
  v_customer_id uuid;
  v_phone text;
  v_customer_items jsonb := '[]'::jsonb;
  v_best_sellers jsonb := '[]'::jsonb;
BEGIN
  IF p_slug IS NULL OR length(btrim(p_slug)) < 2 OR length(p_slug) > 63 THEN
    RAISE EXCEPTION 'Cardápio digital inválido.';
  END IF;

  SELECT d.tenant_id INTO v_tenant_id
  FROM public.digital_menu_settings d
  WHERE d.slug = lower(btrim(p_slug))
    AND d.is_active = true;

  IF v_tenant_id IS NULL OR NOT public.is_tenant_billing_active(v_tenant_id) THEN
    RETURN jsonb_build_object('customerItems', '[]'::jsonb, 'bestSellers', '[]'::jsonb);
  END IF;

  v_phone := public.normalize_br_phone(coalesce(p_customer_phone, ''));

  -- Token de rastreamento é prova de posse de um pedido anterior.
  -- O telefone precisa corresponder ao telefone usado naquele pedido.
  IF nullif(btrim(coalesce(p_tracking_token, '')), '') IS NOT NULL
     AND v_phone IS NOT NULL AND v_phone <> '' THEN
    SELECT o.customer_id
      INTO v_customer_id
    FROM public.online_orders o
    WHERE o.tenant_id = v_tenant_id
      AND o.menu_slug = lower(btrim(p_slug))
      AND o.tracking_token_hash = encode(digest(btrim(p_tracking_token), 'sha256'), 'hex')
      AND public.normalize_br_phone(o.customer_phone) = v_phone
      AND o.customer_id IS NOT NULL
    LIMIT 1;

    IF v_customer_id IS NOT NULL THEN
      WITH latest_items AS (
        SELECT DISTINCT ON (
          i.item_kind,
          i.ref_id,
          coalesce(i.conversion_source, 'base'),
          coalesce(i.packaging_conversion_id::text, '')
        )
          jsonb_build_object(
            'kind', i.item_kind,
            'refId', i.ref_id,
            'quantity', i.quantity,
            'lastPurchasedAt', o.completed_at,
            'selectedAddons', coalesce(i.selected_addons, '[]'::jsonb),
            'conversionSource', coalesce(i.conversion_source, 'base'),
            'packagingConversionId', i.packaging_conversion_id
          ) AS item_json,
          o.completed_at AS last_purchased_at
        FROM public.online_orders o
        JOIN public.online_order_items i
          ON i.order_id = o.id AND i.tenant_id = o.tenant_id
        WHERE o.tenant_id = v_tenant_id
          AND o.customer_id = v_customer_id
          AND o.status = 'completed'
          AND o.completed_at IS NOT NULL
          AND (
            (i.item_kind = 'product' AND EXISTS (
              SELECT 1 FROM public.products p
              WHERE p.id = i.ref_id AND p.tenant_id = v_tenant_id AND p.active = true
            ))
            OR
            (i.item_kind = 'combo' AND EXISTS (
              SELECT 1 FROM public.combos c
              WHERE c.id = i.ref_id AND c.tenant_id = v_tenant_id AND c.active = true
            ))
          )
        ORDER BY
          i.item_kind,
          i.ref_id,
          coalesce(i.conversion_source, 'base'),
          coalesce(i.packaging_conversion_id::text, ''),
          o.completed_at DESC,
          i.created_at DESC
      ),
      top_items AS (
        SELECT * FROM latest_items
        ORDER BY last_purchased_at DESC
        LIMIT 5
      )
      SELECT coalesce(
        jsonb_agg(item_json ORDER BY last_purchased_at DESC),
        '[]'::jsonb
      )
      INTO v_customer_items
      FROM top_items;
    END IF;
  END IF;

  -- Ranking global da loja: vendas concluídas e não estornadas,
  -- usando snapshots das linhas para não duplicar pedidos online.
  WITH sold_lines AS (
    SELECT
      item->>'kind' AS item_kind,
      (item->>'refId')::uuid AS ref_id,
      sum(greatest(0::numeric, coalesce(nullif(item->>'quantity', '')::numeric, 0::numeric))) AS units_sold
    FROM public.sales s
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(s.items) = 'array' THEN s.items ELSE '[]'::jsonb END
    ) item
    WHERE s.tenant_id = v_tenant_id
      AND s.status = 'completed'
      AND s.cancelled_at IS NULL
      AND s.refunded_at IS NULL
      AND s.date >= current_date - 29
      AND item->>'kind' IN ('product', 'combo')
      AND coalesce(item->>'refId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    GROUP BY item->>'kind', (item->>'refId')::uuid
  ),
  ranked AS (
    SELECT
      sl.item_kind,
      sl.ref_id,
      sl.units_sold,
      CASE WHEN sl.item_kind = 'product' THEN p.name ELSE c.name END AS item_name
    FROM sold_lines sl
    LEFT JOIN public.products p
      ON sl.item_kind = 'product' AND p.id = sl.ref_id
      AND p.tenant_id = v_tenant_id AND p.active = true
    LEFT JOIN public.combos c
      ON sl.item_kind = 'combo' AND c.id = sl.ref_id
      AND c.tenant_id = v_tenant_id AND c.active = true
    WHERE (sl.item_kind = 'product' AND p.id IS NOT NULL)
       OR (sl.item_kind = 'combo' AND c.id IS NOT NULL)
  )
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'kind', item_kind,
      'refId', ref_id,
      'quantity', 1,
      'unitsSold', units_sold
    ) ORDER BY units_sold DESC, item_name ASC
  ), '[]'::jsonb)
  INTO v_best_sellers
  FROM (SELECT * FROM ranked ORDER BY units_sold DESC, item_name ASC LIMIT 5) top_items;

  RETURN jsonb_build_object(
    'customerItems', coalesce(v_customer_items, '[]'::jsonb),
    'bestSellers', coalesce(v_best_sellers, '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_public_menu_merchandising(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_menu_merchandising(text, text, text) TO anon, authenticated;

