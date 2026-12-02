-- MGW: vincula vendas online ao cadastro do cliente e preserva dados do checkout.
-- Backfill seguro: apenas vendas originadas de pedidos online, no mesmo tenant e sem cliente vinculado.

BEGIN;

UPDATE public.sales s
SET
  customer_id = o.customer_id,
  customer_name = left(btrim(coalesce(o.customer_name, s.customer_name, '')), 120),
  customer_address = left(btrim(coalesce(o.delivery_address, s.customer_address, '')), 200),
  customer_neighborhood = left(btrim(coalesce(o.delivery_neighborhood, s.customer_neighborhood, '')), 120),
  customer_complement = left(btrim(coalesce(o.delivery_reference, s.customer_complement, '')), 160)
FROM public.online_orders o
WHERE s.sale_origin = 'online'
  AND s.online_order_id = o.id
  AND s.tenant_id = o.tenant_id
  AND s.customer_id IS NULL
  AND o.customer_id IS NOT NULL;

-- Atualiza a função de conclusão sem alterar transições, valores, estoque ou idempotência.
CREATE OR REPLACE FUNCTION public.transition_online_order_status(p_order_id uuid, p_next_status text, p_reason text DEFAULT ''::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_order public.online_orders%ROWTYPE;
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  v_now timestamptz := now();
  v_sale_id uuid;
  v_xsalada_count integer;
  v_total_units integer;
  v_quantity integer;
  v_has_combo boolean;
  v_has_product boolean;
  v_sale_items jsonb;
  v_sale_mode text;
  v_payment text;
  v_note text;
  v_configured_tz text;
  v_tz text := 'America/Manaus';
  v_sale_date date;
  v_delivery_fee numeric(12,2);
  v_sale_total numeric(12,2);
  v_actor_email text;
  v_user_id uuid := auth.uid();
  v_is_adega boolean := false;
  v_adega_lines jsonb := '[]'::jsonb;
  v_oi RECORD;
  v_prod public.products%ROWTYPE;
  v_combo public.combos%ROWTYPE;
  v_combo_comps jsonb;
  v_comp_rec RECORD;
  v_unit_label text;
  v_factor numeric(12,3);
  v_conv_source text;
  v_pkg_id uuid;
  v_base_qty numeric(14,3);
BEGIN
  SELECT * INTO v_order FROM public.online_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT public.has_tenant_role(v_order.tenant_id, ARRAY['owner', 'admin', 'manager']) THEN
    RAISE EXCEPTION 'Pedido nao encontrado ou acesso negado.';
  END IF;
  IF v_order.status IN ('completed', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'Pedido ja finalizado nao permite alteracao.';
  END IF;
  IF p_next_status IN ('rejected', 'cancelled') AND length(v_reason) < 3 THEN
    RAISE EXCEPTION 'Informe o motivo (minimo 3 caracteres).';
  END IF;
  IF NOT (
    (v_order.status = 'received' AND p_next_status IN ('accepted', 'rejected', 'cancelled')) OR
    (v_order.status = 'accepted' AND p_next_status IN ('preparing', 'cancelled')) OR
    (v_order.status = 'preparing' AND p_next_status IN ('ready', 'cancelled')) OR
    (v_order.status = 'ready' AND p_next_status IN (CASE WHEN v_order.fulfillment_type = 'delivery' THEN 'out_for_delivery' ELSE 'ready_for_pickup' END, 'cancelled')) OR
    (v_order.status IN ('out_for_delivery', 'ready_for_pickup') AND p_next_status IN ('completed', 'cancelled'))
  ) THEN
    RAISE EXCEPTION 'Transicao de status invalida.';
  END IF;

  v_is_adega := public.is_adega_tenant(v_order.tenant_id);

  UPDATE public.online_orders SET
    status = p_next_status,
    viewed_at = coalesce(viewed_at, v_now),
    accepted_at = CASE WHEN p_next_status = 'accepted' THEN coalesce(accepted_at, v_now) ELSE accepted_at END,
    preparing_at = CASE WHEN p_next_status = 'preparing' THEN coalesce(preparing_at, v_now) ELSE preparing_at END,
    ready_at = CASE WHEN p_next_status = 'ready' THEN coalesce(ready_at, v_now) ELSE ready_at END,
    dispatched_at = CASE WHEN p_next_status IN ('out_for_delivery', 'ready_for_pickup') THEN coalesce(dispatched_at, v_now) ELSE dispatched_at END,
    completed_at = CASE WHEN p_next_status = 'completed' THEN coalesce(completed_at, v_now) ELSE completed_at END,
    cancelled_at = CASE WHEN p_next_status IN ('rejected', 'cancelled') THEN coalesce(cancelled_at, v_now) ELSE cancelled_at END,
    rejection_reason = CASE WHEN p_next_status IN ('rejected', 'cancelled') THEN v_reason ELSE rejection_reason END,
    updated_at = v_now
  WHERE id = p_order_id;

  INSERT INTO public.online_order_status_history(order_id, tenant_id, from_status, to_status, reason, actor_type)
  VALUES (
    p_order_id,
    v_order.tenant_id,
    v_order.status,
    p_next_status,
    CASE WHEN p_next_status IN ('rejected', 'cancelled') THEN v_reason ELSE p_next_status END,
    'admin'
  );

  IF p_next_status = 'completed' AND v_order.sale_id IS NULL THEN
    SELECT ss.timezone INTO v_configured_tz
    FROM public.shop_settings ss
    WHERE ss.tenant_id = v_order.tenant_id;

    IF v_configured_tz IS NOT NULL AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = btrim(v_configured_tz)
    ) THEN
      v_tz := btrim(v_configured_tz);
    END IF;
    v_sale_date := (v_now AT TIME ZONE v_tz)::date;

    SELECT
      coalesce(sum(i.x_saladas_per_unit * i.quantity), 0)::integer,
      coalesce(sum(i.quantity), 0)::integer,
      bool_or(i.item_kind = 'combo'),
      bool_or(i.item_kind = 'product'),
      coalesce(jsonb_agg(jsonb_build_object(
        'kind', i.item_kind,
        'refId', i.ref_id,
        'name', i.item_name,
        'quantity', i.quantity,
        'unitPrice', i.unit_price,
        'lineTotal', i.line_total,
        'selectedAddons', coalesce(i.selected_addons, '[]'::jsonb),
        'estimatedUnitCost', i.estimated_unit_cost,
        'xSaladasPerUnit', i.x_saladas_per_unit,
        'components', i.components
      ) ORDER BY i.created_at), '[]'::jsonb)
    INTO v_xsalada_count, v_total_units, v_has_combo, v_has_product, v_sale_items
    FROM public.online_order_items i
    WHERE i.order_id = p_order_id;

    v_quantity := greatest(1, CASE WHEN v_xsalada_count > 0 THEN v_xsalada_count ELSE v_total_units END);
    v_sale_mode := CASE
      WHEN coalesce(v_has_combo, false) AND coalesce(v_has_product, false) THEN 'mixed'
      WHEN coalesce(v_has_combo, false) THEN 'combo'
      ELSE 'individual'
    END;
    v_payment := CASE WHEN v_order.payment_method = 'Cartão' THEN 'Cartão de crédito' ELSE v_order.payment_method END;
    v_note := left(
      v_order.order_code || ' · ' || v_order.customer_name ||
      CASE WHEN v_order.customer_note <> '' THEN ' · ' || v_order.customer_note ELSE '' END,
      240
    );
    v_delivery_fee := greatest(0, coalesce(v_order.delivery_fee, 0));
    v_sale_total := greatest(
      0,
      round(
        greatest(
          coalesce(v_order.total_amount, 0),
          coalesce(v_order.subtotal_amount, 0) + v_delivery_fee
        ),
        2
      )
    );

    SELECT tm.email INTO v_actor_email
    FROM public.tenant_members tm
    WHERE tm.tenant_id = v_order.tenant_id
      AND tm.user_id = v_user_id
      AND tm.active = true
    LIMIT 1;

    IF NOT v_is_adega THEN
      -- Fluxo 100% preservado para Lanchonetes
      INSERT INTO public.sales (
        tenant_id, owner_email, date, quantity, unit_price, total_amount, payment_method, note,
        sale_mode, x_salada_count, combos_count, items, sale_origin, online_order_id, delivery_fee,
        customer_id, customer_name, customer_address, customer_number, customer_neighborhood, customer_complement
      ) VALUES (
        v_order.tenant_id,
        coalesce(v_actor_email, ''),
        v_sale_date,
        v_quantity,
        round(v_sale_total / nullif(v_quantity, 0), 2),
        v_sale_total,
        v_payment,
        v_note,
        v_sale_mode,
        v_xsalada_count,
        (SELECT coalesce(sum(quantity), 0)::integer FROM public.online_order_items WHERE order_id = p_order_id AND item_kind = 'combo'),
        v_sale_items,
        'online',
        p_order_id,
        v_delivery_fee,
        v_order.customer_id,
        left(btrim(coalesce(v_order.customer_name, '')), 120),
        left(btrim(coalesce(v_order.delivery_address, '')), 200),
        '',
        left(btrim(coalesce(v_order.delivery_neighborhood, '')), 120),
        left(btrim(coalesce(v_order.delivery_reference, '')), 160)
      )
      RETURNING id INTO v_sale_id;
    ELSE
      -- Fluxo Adega: resolve apresentacao (unidade/embalagem) + componentes e deduz estoque atomicamente
      FOR v_oi IN
        SELECT *
        FROM public.online_order_items i
        WHERE i.order_id = p_order_id
        ORDER BY i.created_at ASC
      LOOP
        IF v_oi.item_kind = 'product' THEN
          SELECT * INTO v_prod
          FROM public.products p
          WHERE p.id = v_oi.ref_id AND p.tenant_id = v_order.tenant_id;

          IF NOT FOUND THEN
            RAISE EXCEPTION 'Produto "%" do pedido nao foi encontrado no catalogo.', v_oi.item_name;
          END IF;

          v_factor := greatest(0.001, round(coalesce(v_oi.conversion_factor, 1), 3));
          v_conv_source := CASE
            WHEN v_oi.conversion_source IN ('base', 'product_package', 'custom') THEN v_oi.conversion_source
            ELSE 'base'
          END;
          v_pkg_id := v_oi.packaging_conversion_id;
          v_unit_label := coalesce(
            nullif(btrim(v_oi.unit_label), ''),
            nullif(btrim(v_prod.sale_unit), ''),
            'unidade'
          );
          v_base_qty := coalesce(
            v_oi.base_quantity,
            round(greatest(1, v_oi.quantity)::numeric * v_factor, 3)
          );

          v_adega_lines := v_adega_lines || jsonb_build_array(jsonb_build_object(
            'kind', 'product',
            'refId', v_prod.id,
            'name', v_oi.item_name,
            'quantity', greatest(1, v_oi.quantity),
            'unitPrice', v_oi.unit_price,
            'lineTotal', v_oi.line_total,
            'selectedAddons', coalesce(v_oi.selected_addons, '[]'::jsonb),
            'estimatedUnitCost', v_oi.estimated_unit_cost,
            'xSaladasPerUnit', 0,
            'unitLabel', v_unit_label,
            'conversionFactor', v_factor,
            'conversionSource', v_conv_source,
            'packagingConversionId', v_pkg_id,
            'baseQuantity', v_base_qty,
            'components', jsonb_build_array(jsonb_build_object(
              'productId', v_prod.id,
              'productName', v_prod.name,
              'quantityPerUnit', v_factor,
              'totalQuantity', v_base_qty,
              'baseQuantity', v_base_qty,
              'unitLabel', v_unit_label,
              'conversionFactor', v_factor,
              'packagingConversionId', v_pkg_id,
              'countsAsXSalada', false
            ))
          ));
        ELSE
          v_combo_comps := '[]'::jsonb;
          FOR v_comp_rec IN
            SELECT
              cc.product_id,
              p.name AS product_name,
              p.sale_unit,
              cc.quantity,
              cc.unit_label,
              cc.conversion_factor,
              cc.packaging_conversion_id,
              cc.base_quantity
            FROM public.combo_components cc
            JOIN public.products p
              ON p.id = cc.product_id AND p.tenant_id = cc.tenant_id
            WHERE cc.tenant_id = v_order.tenant_id
              AND cc.combo_id = v_oi.ref_id
            ORDER BY cc.sort_order ASC, p.name ASC
          LOOP
            v_combo_comps := v_combo_comps || jsonb_build_array(jsonb_build_object(
              'productId', v_comp_rec.product_id,
              'productName', v_comp_rec.product_name,
              'quantityPerUnit', v_comp_rec.quantity,
              'totalQuantity', round(v_comp_rec.base_quantity * greatest(1, v_oi.quantity), 3),
              'baseQuantity', round(v_comp_rec.base_quantity * greatest(1, v_oi.quantity), 3),
              'unitLabel', coalesce(nullif(btrim(v_comp_rec.unit_label), ''), v_comp_rec.sale_unit, 'unidade'),
              'conversionFactor', v_comp_rec.conversion_factor,
              'packagingConversionId', v_comp_rec.packaging_conversion_id,
              'countsAsXSalada', false
            ));
          END LOOP;

          IF jsonb_array_length(v_combo_comps) = 0 THEN
            RAISE EXCEPTION 'O combo "%" do pedido nao possui componentes configurados para baixa de estoque.', v_oi.item_name;
          END IF;

          v_adega_lines := v_adega_lines || jsonb_build_array(jsonb_build_object(
            'kind', 'combo',
            'refId', v_oi.ref_id,
            'name', v_oi.item_name,
            'quantity', greatest(1, v_oi.quantity),
            'unitPrice', v_oi.unit_price,
            'lineTotal', v_oi.line_total,
            'selectedAddons', coalesce(v_oi.selected_addons, '[]'::jsonb),
            'estimatedUnitCost', v_oi.estimated_unit_cost,
            'xSaladasPerUnit', 0,
            'unitLabel', 'combo',
            'conversionFactor', 1,
            'baseQuantity', greatest(1, v_oi.quantity),
            'components', v_combo_comps
          ));
        END IF;
      END LOOP;

      INSERT INTO public.sales (
        tenant_id, owner_email, date, quantity, unit_price, total_amount,
        subtotal_amount, discount_amount, payment_method, note,
        sale_mode, x_salada_count, combos_count, items,
        sale_origin, online_order_id, delivery_fee,
        customer_id, customer_name, customer_address, customer_number, customer_neighborhood, customer_complement,
        status, idempotency_key, stock_deducted, stock_returned
      ) VALUES (
        v_order.tenant_id,
        coalesce(v_actor_email, ''),
        v_sale_date,
        v_quantity,
        round(v_sale_total / nullif(v_quantity, 0), 2),
        v_sale_total,
        coalesce(v_order.subtotal_amount, v_sale_total),
        0,
        v_payment,
        v_note,
        v_sale_mode,
        0,
        (SELECT coalesce(sum(quantity), 0)::integer FROM public.online_order_items WHERE order_id = p_order_id AND item_kind = 'combo'),
        v_adega_lines,
        'online',
        p_order_id,
        v_delivery_fee,
        v_order.customer_id,
        left(btrim(coalesce(v_order.customer_name, '')), 120),
        left(btrim(coalesce(v_order.delivery_address, '')), 200),
        '',
        left(btrim(coalesce(v_order.delivery_neighborhood, '')), 120),
        left(btrim(coalesce(v_order.delivery_reference, '')), 160),
        'completed',
        'online_order:' || p_order_id::text,
        true,
        false
      )
      RETURNING id INTO v_sale_id;

      PERFORM public._adega_deduct_sale_inventory(
        v_order.tenant_id,
        v_sale_id,
        v_adega_lines,
        'online_order',
        v_user_id,
        coalesce(v_actor_email, ''),
        'adega_online:' || p_order_id::text
      );
    END IF;

    UPDATE public.online_orders SET sale_id = v_sale_id WHERE id = p_order_id;
  END IF;

  RETURN true;
END;
$function$


-- Clientes com os critérios padrão antigos passam a ser recorrentes a partir da 2ª compra.
-- Configurações personalizadas não são alteradas.
UPDATE public.delivery_customer_classification_settings
SET recurring_min_orders = 2,
    updated_at = now()
WHERE recurring_min_orders = 3
  AND vip_min_orders = 6
  AND vip_min_spent = 300
  AND inactive_days = 45;

COMMIT;
