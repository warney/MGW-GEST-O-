-- ============================================================================
-- ETAPA 7 — CARDAPIO DIGITAL MULTISSEGMENTO (ADEGA)
-- MGW Gestao + MGW Cardapio Digital
--
-- Objetivos:
--   1. Estender online_order_items e online_orders de forma aditiva para suportar
--      apresentacoes de venda (unidade/embalagem), idempotencia publica e registro
--      de confirmacao de maioridade (18+) para Adegas.
--   2. Atualizar get_public_digital_menu(p_slug) mantendo 100% intacto o retorno
--      de Lanchonetes e enriquecendo Adegas com unidades, embalagens, saldos reais
--      de estoque e composicao detalhada de combos.
--   3. Atualizar create_public_online_order(...) mantendo Lanchonetes intactas e
--      validando para Adegas: maioridade 18+, embalagens ativas, estoque real
--      agregado por produto (com respeito a allow_negative_stock) e preco autoritativo.
--   4. Atualizar transition_online_order_status(...) para baixar estoque usando
--      conversion_factor / conversion_source / packaging_conversion_id salvos no item.
--   5. Atualizar get_public_order_by_token(...) para expor unitLabel/conversionFactor/baseQuantity.
--
-- Nota: NAO executar em producao automaticamente neste ambiente.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1) Extensoes aditivas de schema em online_order_items e online_orders
-- ----------------------------------------------------------------------------
ALTER TABLE public.online_order_items
  ADD COLUMN IF NOT EXISTS unit_label text NOT NULL DEFAULT 'unidade',
  ADD COLUMN IF NOT EXISTS conversion_factor numeric(12, 3) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS conversion_source text NOT NULL DEFAULT 'base',
  ADD COLUMN IF NOT EXISTS packaging_conversion_id uuid REFERENCES public.inventory_packaging_conversions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS base_quantity numeric(14, 3);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_online_order_items_conversion_factor'
  ) THEN
    ALTER TABLE public.online_order_items
      ADD CONSTRAINT chk_online_order_items_conversion_factor
      CHECK (conversion_factor > 0 AND conversion_factor <= 10000);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_online_order_items_conversion_source'
  ) THEN
    ALTER TABLE public.online_order_items
      ADD CONSTRAINT chk_online_order_items_conversion_source
      CHECK (conversion_source IN ('base', 'product_package', 'custom'));
  END IF;
END
$$;

ALTER TABLE public.online_orders
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS age_verified_acknowledged boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS uq_online_orders_tenant_idempotency
  ON public.online_orders (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2) Cardapio Digital Publico Multissegmento (get_public_digital_menu)
--    - Preserva exatamente o payload e comportamento de Lanchonete.
--    - Para Adega, expoe unidade/embalagem, volume, marca, saldo real e
--      composicao detalhada dos combos sem vazar custos ou dados internos.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_digital_menu(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT jsonb_build_object(
    'found', true,
    'store', jsonb_build_object(
      'slug', d.slug,
      'isActive', d.is_active,
      'isOpen', d.is_open,
      'storeName', d.store_name,
      'description', d.description,
      'phoneWhatsapp', d.phone_whatsapp,
      'address', d.address,
      'openingHours', d.opening_hours,
      'pixKey', d.pix_key,
      'logoUrl', d.logo_url,
      'bannerUrl', d.banner_url,
      'deliveryFee', d.delivery_fee,
      'minimumOrderAmount', d.minimum_order_amount,
      'acceptsDelivery', d.accepts_delivery,
      'acceptsPickup', d.accepts_pickup,
      'timezone', coalesce(nullif(btrim(ss.timezone), ''), 'America/Manaus'),
      'businessSegment', coalesce(nullif(btrim(t.business_segment), ''), 'lanchonete')
    ),
    'deliveryPricing', coalesce((
      SELECT jsonb_build_object(
        'pricingMode', dps.pricing_mode,
        'defaultFeeEnabled', dps.default_fee_enabled,
        'defaultDeliveryFee', dps.default_delivery_fee,
        'defaultMinimumOrderAmount', dps.default_minimum_order_amount,
        'defaultEstimatedTime', dps.default_estimated_time,
        'freeDeliveryEnabled', dps.free_delivery_enabled,
        'freeDeliveryMinAmount', dps.free_delivery_min_amount
      )
      FROM public.delivery_pricing_settings dps
      WHERE dps.tenant_id = d.tenant_id
    ), jsonb_build_object(
      'pricingMode', 'by_neighborhood',
      'defaultFeeEnabled', true,
      'defaultDeliveryFee', d.delivery_fee,
      'defaultMinimumOrderAmount', d.minimum_order_amount,
      'defaultEstimatedTime', '',
      'freeDeliveryEnabled', false,
      'freeDeliveryMinAmount', 0
    )),
    'deliveryRegions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', dr.id,
        'name', dr.name,
        'city', dr.city,
        'neighborhoods', to_jsonb(dr.neighborhoods),
        'description', dr.description,
        'deliveryFee', dr.delivery_fee,
        'minimumOrderAmount', dr.minimum_order_amount,
        'estimatedTime', dr.estimated_time,
        'status', dr.status,
        'isTemporarilySuspended', dr.is_temporarily_suspended,
        'suspensionReason', dr.suspension_reason,
        'scheduleEnabled', dr.schedule_enabled,
        'scheduleDays', to_jsonb(dr.schedule_days),
        'scheduleStart', dr.schedule_start,
        'scheduleEnd', dr.schedule_end
      ) ORDER BY dr.city ASC, dr.name ASC)
      FROM public.delivery_regions dr
      WHERE dr.tenant_id = d.tenant_id
    ), '[]'::jsonb),
    'categories', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pc.id,
        'name', pc.name,
        'sortOrder', pc.sort_order,
        'active', pc.active
      ) ORDER BY pc.sort_order ASC, pc.name ASC)
      FROM public.product_categories pc
      WHERE pc.tenant_id = d.tenant_id
        AND pc.active = true
    ), '[]'::jsonb),
    'products', coalesce((
      SELECT jsonb_agg(
        CASE
          WHEN coalesce(nullif(btrim(t.business_segment), ''), 'lanchonete') = 'adega' THEN
            jsonb_build_object(
              'id', p.id,
              'name', p.name,
              'category', p.category,
              'unitPrice', p.unit_price,
              'countsAsXSalada', false,
              'imageUrl', coalesce(p.image_url, ''),
              'description', coalesce(p.description, ''),
              'brand', coalesce(p.brand, ''),
              'barcode', p.barcode,
              'volumeValue', p.volume_value,
              'volumeUnit', p.volume_unit,
              'saleUnit', coalesce(nullif(btrim(p.sale_unit), ''), 'unidade'),
              'packageType', coalesce(nullif(btrim(p.package_type), ''), 'individual'),
              'unitsPerPackage', greatest(1, coalesce(p.units_per_package, 1)),
              'availableQty', coalesce(ib.available_qty, 0),
              'allowNegativeStock', coalesce(ib.allow_negative_stock, false),
              'packagingOptions', coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                  'id', ipc.id,
                  'packageLabel', ipc.package_label,
                  'packageType', ipc.package_type,
                  'factorToBase', ipc.factor_to_base,
                  'active', ipc.active
                ) ORDER BY ipc.factor_to_base ASC, ipc.package_label ASC)
                FROM public.inventory_packaging_conversions ipc
                WHERE ipc.tenant_id = d.tenant_id
                  AND ipc.product_id = p.id
                  AND ipc.active = true
              ), '[]'::jsonb),
              'addonGroups', coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                  'id', g.id,
                  'name', g.name,
                  'isRequired', g.is_required,
                  'minSelect', g.min_select,
                  'maxSelect', g.max_select,
                  'active', g.active,
                  'sortOrder', g.sort_order,
                  'options', coalesce((
                    SELECT jsonb_agg(jsonb_build_object(
                      'id', ao.id,
                      'groupId', ao.group_id,
                      'name', ao.name,
                      'price', ao.price,
                      'active', ao.active,
                      'sortOrder', ao.sort_order
                    ) ORDER BY ao.sort_order ASC, ao.name ASC)
                    FROM public.addon_options ao
                    WHERE ao.tenant_id = d.tenant_id
                      AND ao.group_id = g.id
                      AND ao.active = true
                  ), '[]'::jsonb)
                ) ORDER BY pag.sort_order ASC, g.sort_order ASC, g.name ASC)
                FROM public.product_addon_groups pag
                JOIN public.addon_groups g
                  ON g.id = pag.group_id
                 AND g.tenant_id = d.tenant_id
                WHERE pag.tenant_id = d.tenant_id
                  AND pag.product_id = p.id
                  AND g.active = true
                  AND EXISTS (
                    SELECT 1
                    FROM public.addon_options ao2
                    WHERE ao2.tenant_id = d.tenant_id
                      AND ao2.group_id = g.id
                      AND ao2.active = true
                  )
              ), '[]'::jsonb)
            )
          ELSE
            jsonb_build_object(
              'id', p.id,
              'name', p.name,
              'category', p.category,
              'unitPrice', p.unit_price,
              'countsAsXSalada', p.counts_as_x_salada,
              'imageUrl', coalesce(p.image_url, ''),
              'addonGroups', coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                  'id', g.id,
                  'name', g.name,
                  'isRequired', g.is_required,
                  'minSelect', g.min_select,
                  'maxSelect', g.max_select,
                  'active', g.active,
                  'sortOrder', g.sort_order,
                  'options', coalesce((
                    SELECT jsonb_agg(jsonb_build_object(
                      'id', ao.id,
                      'groupId', ao.group_id,
                      'name', ao.name,
                      'price', ao.price,
                      'active', ao.active,
                      'sortOrder', ao.sort_order
                    ) ORDER BY ao.sort_order ASC, ao.name ASC)
                    FROM public.addon_options ao
                    WHERE ao.tenant_id = d.tenant_id
                      AND ao.group_id = g.id
                      AND ao.active = true
                  ), '[]'::jsonb)
                ) ORDER BY pag.sort_order ASC, g.sort_order ASC, g.name ASC)
                FROM public.product_addon_groups pag
                JOIN public.addon_groups g
                  ON g.id = pag.group_id
                 AND g.tenant_id = d.tenant_id
                WHERE pag.tenant_id = d.tenant_id
                  AND pag.product_id = p.id
                  AND g.active = true
                  AND EXISTS (
                    SELECT 1
                    FROM public.addon_options ao2
                    WHERE ao2.tenant_id = d.tenant_id
                      AND ao2.group_id = g.id
                      AND ao2.active = true
                  )
              ), '[]'::jsonb)
            )
        END
        ORDER BY coalesce(pc.sort_order, 999999) ASC, p.name ASC
      )
      FROM public.products p
      LEFT JOIN public.product_categories pc
        ON pc.tenant_id = d.tenant_id
       AND lower(btrim(pc.name)) = lower(btrim(p.category))
      LEFT JOIN public.inventory_balances ib
        ON ib.tenant_id = d.tenant_id
       AND ib.product_id = p.id
      WHERE p.tenant_id = d.tenant_id
        AND p.active = true
        AND (pc.id IS NULL OR pc.active = true)
    ), '[]'::jsonb),
    'combos', coalesce((
      SELECT jsonb_agg(
        CASE
          WHEN coalesce(nullif(btrim(t.business_segment), ''), 'lanchonete') = 'adega' THEN
            jsonb_build_object(
              'id', c.id,
              'name', c.name,
              'description', c.description,
              'category', coalesce(c.category, ''),
              'items', c.items,
              'salePrice', c.sale_price,
              'imageUrl', coalesce(c.image_url, ''),
              'components', coalesce((
                SELECT jsonb_agg(jsonb_build_object(
                  'id', cc.id,
                  'productId', cc.product_id,
                  'productName', p_comp.name,
                  'unitLabel', coalesce(nullif(btrim(cc.unit_label), ''), nullif(btrim(p_comp.sale_unit), ''), 'unidade'),
                  'quantity', cc.quantity,
                  'conversionFactor', cc.conversion_factor,
                  'baseQuantity', cc.base_quantity
                ) ORDER BY cc.sort_order ASC, p_comp.name ASC)
                FROM public.combo_components cc
                JOIN public.products p_comp
                  ON p_comp.id = cc.product_id
                 AND p_comp.tenant_id = cc.tenant_id
                WHERE cc.tenant_id = d.tenant_id
                  AND cc.combo_id = c.id
              ), '[]'::jsonb),
              'isAvailable', (
                EXISTS (
                  SELECT 1 FROM public.combo_components cc0
                  WHERE cc0.tenant_id = d.tenant_id AND cc0.combo_id = c.id
                )
                AND NOT EXISTS (
                  SELECT 1
                  FROM public.combo_components cc1
                  JOIN public.products p1
                    ON p1.id = cc1.product_id AND p1.tenant_id = cc1.tenant_id
                  LEFT JOIN public.inventory_balances ib1
                    ON ib1.tenant_id = cc1.tenant_id AND ib1.product_id = cc1.product_id
                  WHERE cc1.tenant_id = d.tenant_id
                    AND cc1.combo_id = c.id
                    AND (
                      p1.active IS DISTINCT FROM true
                      OR (
                        NOT coalesce(ib1.allow_negative_stock, false)
                        AND coalesce(ib1.available_qty, 0) < cc1.base_quantity
                      )
                    )
                )
              ),
              'maxAvailableQty', (
                SELECT min(greatest(0, floor(coalesce(ib2.available_qty, 0) / cc2.base_quantity)::integer))
                FROM public.combo_components cc2
                LEFT JOIN public.inventory_balances ib2
                  ON ib2.tenant_id = cc2.tenant_id AND ib2.product_id = cc2.product_id
                WHERE cc2.tenant_id = d.tenant_id
                  AND cc2.combo_id = c.id
                  AND NOT coalesce(ib2.allow_negative_stock, false)
              )
            )
          ELSE
            jsonb_build_object(
              'id', c.id,
              'name', c.name,
              'description', c.description,
              'items', c.items,
              'salePrice', c.sale_price,
              'imageUrl', coalesce(c.image_url, '')
            )
        END
        ORDER BY c.name ASC
      )
      FROM public.combos c
      WHERE c.tenant_id = d.tenant_id
        AND c.active = true
    ), '[]'::jsonb)
  )
  FROM public.digital_menu_settings d
  JOIN public.tenants t ON t.id = d.tenant_id
  LEFT JOIN public.shop_settings ss ON ss.tenant_id = d.tenant_id
  WHERE d.slug = lower(btrim(coalesce(p_slug, '')))
    AND d.is_active = true
    AND public.is_tenant_billing_active(d.tenant_id)
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_digital_menu(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_digital_menu(text) TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3) Criacao autoritativa de pedido online multissegmento (create_public_online_order)
--    - Remove overload antigo de 13 parametros para evitar ambiguidade PostgREST.
--    - Lanchonete mantida 100% intacta.
--    - Adega: valida 18+, embalagens ativas, estoque agregado real e idempotencia.
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_public_online_order(
  text, text, text, text, text, text, text, numeric, text, jsonb, text, text, uuid
);

CREATE OR REPLACE FUNCTION public.create_public_online_order(
  p_slug text,
  p_customer_name text,
  p_customer_phone text,
  p_fulfillment_type text,
  p_delivery_address text,
  p_delivery_reference text,
  p_payment_method text,
  p_change_for numeric,
  p_customer_note text,
  p_items jsonb,
  p_delivery_neighborhood text DEFAULT '',
  p_delivery_city text DEFAULT '',
  p_delivery_region_id uuid DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL,
  p_age_confirmed boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_menu public.digital_menu_settings%ROWTYPE;
  v_existing_order public.online_orders%ROWTYPE;
  v_is_adega boolean := false;
  v_clean_idempotency text := nullif(left(btrim(coalesce(p_idempotency_key, '')), 80), '');
  v_pricing public.delivery_pricing_settings%ROWTYPE;
  v_has_pricing boolean := false;
  v_has_regions boolean := false;
  v_region public.delivery_regions%ROWTYPE;
  v_has_region boolean := false;
  v_tz text := 'America/Manaus';
  v_configured_tz text;
  v_norm_neighborhood text := public.normalize_delivery_geo_text(p_delivery_neighborhood);
  v_norm_city text := public.normalize_delivery_geo_text(p_delivery_city);
  v_norm_address text := public.normalize_delivery_geo_text(p_delivery_address);
  v_clean_neighborhood text := left(btrim(coalesce(p_delivery_neighborhood, '')), 100);
  v_clean_city text := left(btrim(coalesce(p_delivery_city, '')), 100);
  v_order_id uuid := gen_random_uuid();
  v_customer_id uuid;
  v_order_number bigint;
  v_token text := encode(gen_random_bytes(24), 'hex');
  v_token_hash text;
  v_order_code text;
  v_item jsonb;
  v_kind text;
  v_ref uuid;
  v_qty integer;
  v_note text;
  v_name text;
  v_prod public.products%ROWTYPE;
  v_pkg public.inventory_packaging_conversions%ROWTYPE;
  v_conv_source text := 'base';
  v_pkg_id uuid := NULL;
  v_factor numeric(12, 3) := 1;
  v_unit_label text := 'unidade';
  v_base_qty numeric(14, 3) := 1;
  v_unit_price numeric(12,2);
  v_addon_unit_total numeric(12,2);
  v_unit_cost numeric(12,2) := 0;
  v_xsaladas integer;
  v_components jsonb;
  v_comp_rec RECORD;
  v_demand_map jsonb := '{}'::jsonb;
  v_demand_entry RECORD;
  v_bal public.inventory_balances%ROWTYPE;
  v_raw_addons jsonb;
  v_selected_addons_snapshot jsonb;
  v_sel jsonb;
  v_sel_group_id uuid;
  v_seen_group_ids uuid[];
  v_group_rec record;
  v_matched_sel jsonb;
  v_raw_option_ids jsonb;
  v_opt_el jsonb;
  v_opt_id uuid;
  v_group_opt_ids uuid[];
  v_selected_count integer;
  v_group_options_snapshot jsonb;
  v_group_addon_sum numeric(12,2);
  v_pending_items jsonb := '[]'::jsonb;
  v_subtotal numeric(12,2) := 0;
  v_base_fee numeric(12,2) := 0;
  v_delivery_fee numeric(12,2) := 0;
  v_minimum_order numeric(12,2) := 0;
  v_free_enabled boolean := false;
  v_free_threshold numeric(12,2) := 0;
  v_free_applied boolean := false;
  v_fee_rule text := 'store_default';
  v_region_id_snapshot uuid := NULL;
  v_region_name_snapshot text := '';
  v_total numeric(12,2);
  v_item_count integer := 0;
  v_order_item_id uuid;
  v_change_for numeric(12,2);
BEGIN
  IF p_slug IS NULL OR length(btrim(p_slug)) < 2 OR length(p_slug) > 63 THEN
    RAISE EXCEPTION 'Cardapio digital invalido.';
  END IF;

  SELECT * INTO v_menu
  FROM public.digital_menu_settings
  WHERE slug = lower(btrim(p_slug))
    AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cardapio digital nao encontrado ou indisponivel.';
  END IF;

  IF NOT public.is_tenant_billing_active(v_menu.tenant_id) THEN
    RAISE EXCEPTION 'Estabelecimento temporariamente indisponivel.';
  END IF;

  v_is_adega := public.is_adega_tenant(v_menu.tenant_id);

  -- Idempotencia para evitar duplicacao em reenvios/retentativas de rede
  IF v_clean_idempotency IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('online_order:' || v_menu.tenant_id::text || ':' || v_clean_idempotency));
    SELECT *
    INTO v_existing_order
    FROM public.online_orders o
    WHERE o.tenant_id = v_menu.tenant_id
      AND o.idempotency_key = v_clean_idempotency
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'duplicate', true,
        'orderId', v_existing_order.id,
        'customerId', v_existing_order.customer_id,
        'orderNumber', v_existing_order.order_number,
        'orderCode', v_existing_order.order_code,
        'trackingToken', '',
        'status', v_existing_order.status,
        'subtotalAmount', v_existing_order.subtotal_amount,
        'deliveryFee', v_existing_order.delivery_fee,
        'totalAmount', v_existing_order.total_amount,
        'deliveryRegionName', coalesce(v_existing_order.delivery_region_name, ''),
        'deliveryNeighborhood', coalesce(v_existing_order.delivery_neighborhood, ''),
        'deliveryCity', coalesce(v_existing_order.delivery_city, ''),
        'deliveryFeeRule', coalesce(v_existing_order.delivery_fee_rule, 'store_default'),
        'deliveryFreeApplied', coalesce(v_existing_order.delivery_free_applied, false)
      );
    END IF;
  END IF;

  IF NOT v_menu.is_open THEN RAISE EXCEPTION 'A loja esta fechada para novos pedidos.'; END IF;
  IF p_fulfillment_type NOT IN ('delivery','pickup') THEN RAISE EXCEPTION 'Escolha entrega ou retirada.'; END IF;
  IF p_fulfillment_type = 'delivery' AND NOT v_menu.accepts_delivery THEN RAISE EXCEPTION 'Esta loja nao aceita pedidos para entrega.'; END IF;
  IF p_fulfillment_type = 'pickup' AND NOT v_menu.accepts_pickup THEN RAISE EXCEPTION 'Esta loja nao aceita retirada.'; END IF;
  IF p_payment_method NOT IN ('Pix','Dinheiro','Cartão') THEN RAISE EXCEPTION 'Forma de pagamento invalida.'; END IF;
  IF length(btrim(coalesce(p_customer_name,''))) < 2 OR length(coalesce(p_customer_name,'')) > 120 THEN RAISE EXCEPTION 'Informe seu nome.'; END IF;
  IF length(regexp_replace(coalesce(p_customer_phone,''),'[^0-9]','','g')) < 10 THEN RAISE EXCEPTION 'Informe um telefone valido.'; END IF;
  IF p_fulfillment_type = 'delivery' AND length(btrim(coalesce(p_delivery_address,''))) < 5 THEN RAISE EXCEPTION 'Informe o endereco de entrega.'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > 40 THEN
    RAISE EXCEPTION 'O carrinho esta vazio ou possui itens demais.';
  END IF;

  IF v_is_adega AND NOT coalesce(p_age_confirmed, false) THEN
    RAISE EXCEPTION 'Venda proibida a menores de 18 anos. Confirme ser maior de 18 anos para concluir o pedido.';
  END IF;

  SELECT ss.timezone INTO v_configured_tz
  FROM public.shop_settings ss
  WHERE ss.tenant_id = v_menu.tenant_id;
  IF v_configured_tz IS NOT NULL AND EXISTS (
    SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = btrim(v_configured_tz)
  ) THEN
    v_tz := btrim(v_configured_tz);
  END IF;

  SELECT * INTO v_pricing
  FROM public.delivery_pricing_settings dps
  WHERE dps.tenant_id = v_menu.tenant_id;
  v_has_pricing := FOUND;

  SELECT EXISTS (
    SELECT 1 FROM public.delivery_regions dr WHERE dr.tenant_id = v_menu.tenant_id
  ) INTO v_has_regions;

  -- Calculo dos itens do carrinho (100% autoritativo no servidor)
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_kind := coalesce(v_item->>'kind','');
    v_qty := greatest(0, least(99, coalesce((v_item->>'quantity')::integer,0)));
    v_note := left(btrim(coalesce(v_item->>'note','')),160);
    v_selected_addons_snapshot := '[]'::jsonb;
    v_addon_unit_total := 0;
    v_unit_cost := 0;
    v_conv_source := 'base';
    v_pkg_id := NULL;
    v_factor := 1;
    v_unit_label := 'unidade';
    v_base_qty := v_qty;

    IF v_qty < 1 THEN RAISE EXCEPTION 'Quantidade de item invalida.'; END IF;
    BEGIN v_ref := (v_item->>'id')::uuid;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Item do carrinho invalido.'; END;

    IF v_kind = 'product' THEN
      SELECT *
      INTO v_prod
      FROM public.products
      WHERE id = v_ref AND tenant_id = v_menu.tenant_id AND active = true;
      IF NOT FOUND THEN RAISE EXCEPTION 'Um produto do carrinho nao esta mais disponivel.'; END IF;

      v_name := v_prod.name;
      v_unit_price := v_prod.unit_price;

      IF EXISTS (
        SELECT 1
        FROM public.product_categories pc
        WHERE pc.tenant_id = v_menu.tenant_id
          AND lower(btrim(pc.name)) = lower(btrim(v_prod.category))
          AND pc.active = false
      ) THEN
        RAISE EXCEPTION 'A categoria do produto "%" esta temporariamente indisponivel.', v_name;
      END IF;

      -- Adicionais (preservados para Lanchonetes e opcionais para qualquer segmento)
      v_raw_addons := coalesce(v_item->'selectedAddons', '[]'::jsonb);
      IF jsonb_typeof(v_raw_addons) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Selecao de adicionais invalida para "%".', v_name;
      END IF;

      v_seen_group_ids := ARRAY[]::uuid[];
      FOR v_sel IN SELECT value FROM jsonb_array_elements(v_raw_addons) LOOP
        IF jsonb_typeof(v_sel) IS DISTINCT FROM 'object' THEN
          RAISE EXCEPTION 'Formato de adicional invalido para "%".', v_name;
        END IF;

        BEGIN
          v_sel_group_id := (v_sel->>'groupId')::uuid;
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'Grupo de adicionais invalido para "%".', v_name;
        END;

        IF v_sel_group_id = ANY(v_seen_group_ids) THEN
          RAISE EXCEPTION 'Grupo de adicionais duplicado em "%".', v_name;
        END IF;
        v_seen_group_ids := array_append(v_seen_group_ids, v_sel_group_id);

        IF jsonb_typeof(coalesce(v_sel->'optionIds', '[]'::jsonb)) IS DISTINCT FROM 'array' THEN
          RAISE EXCEPTION 'Lista de opcoes invalida para "%".', v_name;
        END IF;

        IF NOT EXISTS (
          SELECT 1
          FROM public.product_addon_groups pag
          JOIN public.addon_groups g
            ON g.id = pag.group_id
           AND g.tenant_id = v_menu.tenant_id
          WHERE pag.tenant_id = v_menu.tenant_id
            AND pag.product_id = v_ref
            AND pag.group_id = v_sel_group_id
            AND g.active = true
            AND EXISTS (
              SELECT 1 FROM public.addon_options ao
              WHERE ao.tenant_id = v_menu.tenant_id
                AND ao.group_id = g.id
                AND ao.active = true
            )
        ) THEN
          RAISE EXCEPTION 'Adicional nao vinculado ou indisponivel para "%".', v_name;
        END IF;
      END LOOP;

      FOR v_group_rec IN
        SELECT g.id, g.name, g.is_required, g.min_select, g.max_select
        FROM public.product_addon_groups pag
        JOIN public.addon_groups g
          ON g.id = pag.group_id
         AND g.tenant_id = v_menu.tenant_id
        WHERE pag.tenant_id = v_menu.tenant_id
          AND pag.product_id = v_ref
          AND g.active = true
          AND EXISTS (
            SELECT 1 FROM public.addon_options ao
            WHERE ao.tenant_id = v_menu.tenant_id
              AND ao.group_id = g.id
              AND ao.active = true
          )
        ORDER BY pag.sort_order ASC, g.sort_order ASC, g.name ASC
      LOOP
        v_matched_sel := NULL;
        FOR v_sel IN SELECT value FROM jsonb_array_elements(v_raw_addons) LOOP
          IF (v_sel->>'groupId')::uuid = v_group_rec.id THEN
            v_matched_sel := v_sel;
            EXIT;
          END IF;
        END LOOP;

        v_raw_option_ids := CASE
          WHEN v_matched_sel IS NULL THEN '[]'::jsonb
          ELSE coalesce(v_matched_sel->'optionIds', '[]'::jsonb)
        END;

        IF jsonb_typeof(v_raw_option_ids) IS DISTINCT FROM 'array' THEN
          RAISE EXCEPTION 'Opcoes invalidas para "%".', v_group_rec.name;
        END IF;

        v_group_opt_ids := ARRAY[]::uuid[];
        FOR v_opt_el IN SELECT value FROM jsonb_array_elements(v_raw_option_ids) LOOP
          IF jsonb_typeof(v_opt_el) IS DISTINCT FROM 'string' THEN
            RAISE EXCEPTION 'Opcao de adicional invalida em "%".', v_group_rec.name;
          END IF;
          BEGIN
            v_opt_id := (v_opt_el #>> '{}')::uuid;
          EXCEPTION WHEN OTHERS THEN
            RAISE EXCEPTION 'Identificador de adicional invalido em "%".', v_group_rec.name;
          END;
          IF v_opt_id = ANY(v_group_opt_ids) THEN
            RAISE EXCEPTION 'Opcao repetida em "%".', v_group_rec.name;
          END IF;
          IF NOT EXISTS (
            SELECT 1
            FROM public.addon_options ao
            WHERE ao.id = v_opt_id
              AND ao.tenant_id = v_menu.tenant_id
              AND ao.group_id = v_group_rec.id
              AND ao.active = true
          ) THEN
            RAISE EXCEPTION 'Uma opcao selecionada em "%" nao esta mais disponivel.', v_group_rec.name;
          END IF;
          v_group_opt_ids := array_append(v_group_opt_ids, v_opt_id);
        END LOOP;

        v_selected_count := coalesce(array_length(v_group_opt_ids, 1), 0);
        IF v_selected_count > v_group_rec.max_select THEN
          RAISE EXCEPTION 'Escolha no maximo % opcoes em "%".', v_group_rec.max_select, v_group_rec.name;
        END IF;
        IF v_group_rec.is_required AND v_selected_count < greatest(1, v_group_rec.min_select) THEN
          RAISE EXCEPTION 'Selecione ao menos % opcoes em "%".', greatest(1, v_group_rec.min_select), v_group_rec.name;
        END IF;
        IF NOT v_group_rec.is_required AND v_selected_count > 0 AND v_selected_count < v_group_rec.min_select THEN
          RAISE EXCEPTION 'Selecione ao menos % opcoes em "%".', v_group_rec.min_select, v_group_rec.name;
        END IF;

        IF v_selected_count > 0 THEN
          SELECT
            coalesce(sum(ao.price), 0)::numeric(12,2),
            coalesce(jsonb_agg(jsonb_build_object(
              'id', ao.id,
              'name', ao.name,
              'price', ao.price
            ) ORDER BY ao.sort_order ASC, ao.name ASC), '[]'::jsonb)
          INTO v_group_addon_sum, v_group_options_snapshot
          FROM public.addon_options ao
          WHERE ao.tenant_id = v_menu.tenant_id
            AND ao.group_id = v_group_rec.id
            AND ao.active = true
            AND ao.id = ANY(v_group_opt_ids);

          v_addon_unit_total := v_addon_unit_total + v_group_addon_sum;
          v_selected_addons_snapshot := v_selected_addons_snapshot || jsonb_build_array(
            jsonb_build_object(
              'groupId', v_group_rec.id,
              'groupName', v_group_rec.name,
              'options', v_group_options_snapshot
            )
          );
        END IF;
      END LOOP;

      IF v_is_adega THEN
        v_conv_source := lower(btrim(coalesce(v_item->>'conversionSource', '')));
        v_pkg_id := NULL;
        IF nullif(btrim(coalesce(v_item->>'packagingConversionId', '')), '') IS NOT NULL THEN
          BEGIN
            v_pkg_id := (v_item->>'packagingConversionId')::uuid;
          EXCEPTION WHEN OTHERS THEN
            RAISE EXCEPTION 'Identificador de embalagem invalido para "%".', v_name;
          END;
          v_conv_source := 'custom';
        END IF;

        IF v_conv_source = 'custom' OR v_pkg_id IS NOT NULL THEN
          SELECT *
          INTO v_pkg
          FROM public.inventory_packaging_conversions ipc
          WHERE ipc.id = v_pkg_id
            AND ipc.tenant_id = v_menu.tenant_id
            AND ipc.product_id = v_prod.id;

          IF NOT FOUND OR v_pkg.active IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'A embalagem selecionada para "%" esta inativa ou indisponivel.', v_name;
          END IF;

          v_factor := round(v_pkg.factor_to_base, 3);
          v_unit_label := v_pkg.package_label;
          v_conv_source := 'custom';
        ELSIF v_conv_source = 'product_package' THEN
          IF coalesce(v_prod.package_type, 'individual') = 'individual'
             OR coalesce(v_prod.units_per_package, 1) <= 1
          THEN
            RAISE EXCEPTION 'O produto "%" nao possui embalagem padrao configurada.', v_name;
          END IF;
          v_factor := round(v_prod.units_per_package::numeric, 3);
          v_unit_label := initcap(v_prod.package_type) || ' c/ ' || v_prod.units_per_package::text;
        ELSE
          v_conv_source := 'base';
          v_factor := 1;
          v_unit_label := coalesce(nullif(btrim(v_prod.sale_unit), ''), 'unidade');
        END IF;

        v_base_qty := round(v_qty * v_factor, 3);
        v_unit_price := round((v_prod.unit_price * v_factor) + v_addon_unit_total, 2);
        v_xsaladas := 0;

        SELECT round(coalesce(
          CASE WHEN coalesce(ib.average_unit_cost, 0) > 0 THEN ib.average_unit_cost
               ELSE v_prod.cost_price END, 0
        ), 2)
        INTO v_unit_cost
        FROM public.inventory_balances ib
        WHERE ib.tenant_id = v_menu.tenant_id AND ib.product_id = v_prod.id;
        v_unit_cost := round(coalesce(v_unit_cost, v_prod.cost_price, 0) * v_factor, 2);

        v_components := jsonb_build_array(jsonb_build_object(
          'productId', v_ref::text,
          'productName', v_name,
          'quantityPerUnit', v_factor,
          'totalQuantity', v_base_qty,
          'baseQuantity', v_base_qty,
          'unitLabel', v_unit_label,
          'conversionFactor', v_factor,
          'packagingConversionId', v_pkg_id,
          'countsAsXSalada', false
        ));

        v_demand_map := jsonb_set(
          v_demand_map,
          ARRAY[v_prod.id::text],
          to_jsonb(
            coalesce((v_demand_map->>v_prod.id::text)::numeric, 0) + v_base_qty
          ),
          true
        );
      ELSE
        -- Fluxo 100% preservado para Lanchonetes
        v_unit_price := round(v_unit_price + v_addon_unit_total, 2);
        v_xsaladas := CASE WHEN v_prod.counts_as_x_salada THEN 1 ELSE 0 END;
        v_components := jsonb_build_array(jsonb_build_object(
          'productId',v_ref::text,'productName',v_name,'quantityPerUnit',1,
          'totalQuantity',v_qty,'countsAsXSalada',(v_xsaladas > 0)
        ));
      END IF;
    ELSIF v_kind = 'combo' THEN
      SELECT name, sale_price, estimated_cost, items
      INTO v_name, v_unit_price, v_unit_cost, v_components
      FROM public.combos
      WHERE id = v_ref AND tenant_id = v_menu.tenant_id AND active = true;
      IF NOT FOUND THEN RAISE EXCEPTION 'Um combo do carrinho nao esta mais disponivel.'; END IF;

      IF v_is_adega THEN
        v_xsaladas := 0;
        v_unit_label := 'combo';
        v_factor := 1;
        v_base_qty := v_qty;
        v_components := '[]'::jsonb;

        FOR v_comp_rec IN
          SELECT
            cc.product_id,
            p.name AS product_name,
            p.active AS product_active,
            p.sale_unit,
            cc.quantity,
            cc.unit_label,
            cc.conversion_factor,
            cc.packaging_conversion_id,
            cc.base_quantity
          FROM public.combo_components cc
          JOIN public.products p
            ON p.id = cc.product_id AND p.tenant_id = cc.tenant_id
          WHERE cc.tenant_id = v_menu.tenant_id
            AND cc.combo_id = v_ref
          ORDER BY cc.sort_order ASC, p.name ASC
        LOOP
          IF v_comp_rec.product_active IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'Um item do combo "%" nao esta mais ativo.', v_name;
          END IF;

          v_demand_map := jsonb_set(
            v_demand_map,
            ARRAY[v_comp_rec.product_id::text],
            to_jsonb(
              coalesce((v_demand_map->>v_comp_rec.product_id::text)::numeric, 0)
              + round(v_comp_rec.base_quantity * v_qty, 3)
            ),
            true
          );

          v_components := v_components || jsonb_build_array(jsonb_build_object(
            'productId', v_comp_rec.product_id,
            'productName', v_comp_rec.product_name,
            'quantityPerUnit', v_comp_rec.quantity,
            'totalQuantity', round(v_comp_rec.base_quantity * v_qty, 3),
            'baseQuantity', round(v_comp_rec.base_quantity * v_qty, 3),
            'unitLabel', coalesce(nullif(btrim(v_comp_rec.unit_label), ''), v_comp_rec.sale_unit, 'unidade'),
            'conversionFactor', v_comp_rec.conversion_factor,
            'packagingConversionId', v_comp_rec.packaging_conversion_id,
            'countsAsXSalada', false
          ));
        END LOOP;

        IF jsonb_array_length(v_components) = 0 THEN
          RAISE EXCEPTION 'O combo "%" esta temporariamente indisponivel.', v_name;
        END IF;
      ELSE
        -- Fluxo 100% preservado para Lanchonetes
        SELECT coalesce(sum(CASE WHEN coalesce((comp->>'countsAsXSalada')::boolean,false)
                                 THEN greatest(0,(comp->>'quantity')::integer) ELSE 0 END),0)::integer
        INTO v_xsaladas
        FROM jsonb_array_elements(v_components) comp;
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'productId',comp->>'productId',
          'productName',comp->>'productName',
          'quantityPerUnit',greatest(1,(comp->>'quantity')::integer),
          'totalQuantity',greatest(1,(comp->>'quantity')::integer)*v_qty,
          'countsAsXSalada',coalesce((comp->>'countsAsXSalada')::boolean,false)
        )), '[]'::jsonb)
        INTO v_components
        FROM jsonb_array_elements(v_components) comp;
      END IF;
    ELSE
      RAISE EXCEPTION 'Tipo de item invalido.';
    END IF;

    v_subtotal := v_subtotal + (v_unit_price * v_qty);
    v_item_count := v_item_count + v_qty;
    v_order_item_id := gen_random_uuid();
    v_pending_items := v_pending_items || jsonb_build_array(jsonb_build_object(
      'id',v_order_item_id,'kind',v_kind,'refId',v_ref,'name',v_name,
      'quantity',v_qty,'unitPrice',v_unit_price,'lineTotal',round(v_unit_price*v_qty, 2),
      'estimatedUnitCost',coalesce(v_unit_cost, 0),'xSaladasPerUnit',v_xsaladas,
      'unitLabel',v_unit_label,'conversionFactor',v_factor,'conversionSource',v_conv_source,
      'packagingConversionId',v_pkg_id,'baseQuantity',v_base_qty,
      'components',v_components,'selectedAddons',v_selected_addons_snapshot,'note',v_note
    ));
  END LOOP;

  -- Para Adegas: validar demanda agregada contra saldo real com lock deterministico
  IF v_is_adega THEN
    FOR v_demand_entry IN
      SELECT key::uuid AS product_id, value::numeric AS required_qty
      FROM jsonb_each_text(v_demand_map)
      ORDER BY key ASC
    LOOP
      SELECT *
      INTO v_prod
      FROM public.products p
      WHERE p.id = v_demand_entry.product_id
        AND p.tenant_id = v_menu.tenant_id;

      SELECT *
      INTO v_bal
      FROM public.inventory_balances ib
      WHERE ib.tenant_id = v_menu.tenant_id
        AND ib.product_id = v_demand_entry.product_id
      FOR UPDATE;

      IF NOT FOUND OR (
        coalesce(v_bal.allow_negative_stock, false) = false
        AND coalesce(v_bal.available_qty, 0) < v_demand_entry.required_qty
      ) THEN
        RAISE EXCEPTION 'Estoque insuficiente para "%" (disponivel: %, necessario: %).',
          coalesce(v_prod.name, 'item selecionado'),
          coalesce(v_bal.available_qty, 0),
          v_demand_entry.required_qty;
      END IF;
    END LOOP;
  END IF;

  v_free_enabled := CASE WHEN v_has_pricing THEN v_pricing.free_delivery_enabled ELSE false END;
  v_free_threshold := CASE WHEN v_has_pricing THEN v_pricing.free_delivery_min_amount ELSE 0 END;

  -- Resolucao autoritativa de taxa, cobertura, horario, pedido minimo e frete gratis
  IF p_fulfillment_type = 'pickup' THEN
    v_base_fee := 0;
    v_delivery_fee := 0;
    v_fee_rule := 'pickup';
    v_minimum_order := greatest(
      coalesce(v_menu.minimum_order_amount, 0),
      CASE WHEN v_has_pricing THEN coalesce(v_pricing.default_minimum_order_amount, 0) ELSE 0 END
    );
    v_clean_neighborhood := '';
    v_clean_city := '';
  ELSE
    IF v_has_regions AND (NOT v_has_pricing OR v_pricing.pricing_mode <> 'default_only') THEN
      IF v_norm_neighborhood <> '' THEN
        SELECT dr.* INTO v_region
        FROM public.delivery_regions dr
        WHERE dr.tenant_id = v_menu.tenant_id
          AND v_norm_neighborhood = ANY(dr.normalized_neighborhoods)
          AND (v_norm_city = '' OR dr.normalized_city = v_norm_city)
        ORDER BY CASE WHEN dr.status = 'active' THEN 0 ELSE 1 END, dr.created_at ASC
        LIMIT 1;
        v_has_region := FOUND;
      END IF;

      IF NOT v_has_region AND p_delivery_region_id IS NOT NULL THEN
        SELECT dr.* INTO v_region
        FROM public.delivery_regions dr
        WHERE dr.tenant_id = v_menu.tenant_id
          AND dr.id = p_delivery_region_id
          AND (v_norm_neighborhood = '' OR v_norm_neighborhood = ANY(dr.normalized_neighborhoods))
        LIMIT 1;
        v_has_region := FOUND;
      END IF;

      IF NOT v_has_region AND v_norm_address <> '' THEN
        SELECT dr.* INTO v_region
        FROM public.delivery_regions dr,
             unnest(dr.normalized_neighborhoods) WITH ORDINALITY AS n(val, ord)
        WHERE dr.tenant_id = v_menu.tenant_id
          AND (v_norm_city = '' OR dr.normalized_city = v_norm_city)
          AND position(n.val IN v_norm_address) > 0
        ORDER BY length(n.val) DESC, CASE WHEN dr.status = 'active' THEN 0 ELSE 1 END
        LIMIT 1;
        v_has_region := FOUND;
      END IF;

      IF v_has_region THEN
        IF v_region.status <> 'active' THEN
          RAISE EXCEPTION 'Atendimento temporariamente indisponivel para a regiao "%".', v_region.name;
        END IF;
        IF v_region.is_temporarily_suspended THEN
          RAISE EXCEPTION 'Entregas temporariamente suspensas para "%": %',
            v_region.name,
            coalesce(nullif(v_region.suspension_reason, ''), 'tente retirada no balcao.');
        END IF;
        IF NOT public.is_delivery_region_open_now(
          v_region.schedule_enabled,
          v_region.schedule_days,
          v_region.schedule_start,
          v_region.schedule_end,
          v_tz
        ) THEN
          RAISE EXCEPTION 'Entregas para "%" funcionam somente entre % e %.',
            v_region.name, v_region.schedule_start, v_region.schedule_end;
        END IF;

        v_region_id_snapshot := v_region.id;
        v_region_name_snapshot := v_region.name;
        IF v_clean_city = '' THEN v_clean_city := v_region.city; END IF;
        IF v_clean_neighborhood = '' AND coalesce(array_length(v_region.neighborhoods, 1), 0) = 1 THEN
          v_clean_neighborhood := v_region.neighborhoods[1];
        END IF;

        v_base_fee := v_region.delivery_fee;
        v_minimum_order := CASE
          WHEN v_region.minimum_order_amount > 0 THEN v_region.minimum_order_amount
          WHEN v_has_pricing AND v_pricing.default_minimum_order_amount > 0 THEN v_pricing.default_minimum_order_amount
          ELSE coalesce(v_menu.minimum_order_amount, 0)
        END;
        v_fee_rule := CASE
          WHEN v_has_pricing AND v_pricing.pricing_mode = 'by_region' THEN 'region'
          ELSE 'neighborhood'
        END;
      ELSE
        IF v_has_pricing AND v_pricing.default_fee_enabled THEN
          v_base_fee := v_pricing.default_delivery_fee;
          v_minimum_order := CASE
            WHEN v_pricing.default_minimum_order_amount > 0 THEN v_pricing.default_minimum_order_amount
            ELSE coalesce(v_menu.minimum_order_amount, 0)
          END;
          v_fee_rule := 'default_fallback';
          v_region_name_snapshot := CASE WHEN v_clean_neighborhood <> '' THEN v_clean_neighborhood ELSE 'Taxa padrão' END;
        ELSE
          RAISE EXCEPTION 'Nao realizamos entregas para o bairro ou endereco informado. Selecione um bairro atendido ou escolha retirada no local.';
        END IF;
      END IF;
    ELSE
      IF v_has_pricing THEN
        v_base_fee := v_pricing.default_delivery_fee;
        v_minimum_order := CASE
          WHEN v_pricing.default_minimum_order_amount > 0 THEN v_pricing.default_minimum_order_amount
          ELSE coalesce(v_menu.minimum_order_amount, 0)
        END;
        v_fee_rule := 'store_default';
      ELSE
        v_base_fee := coalesce(v_menu.delivery_fee, 0);
        v_minimum_order := coalesce(v_menu.minimum_order_amount, 0);
        v_fee_rule := 'store_default';
      END IF;
    END IF;

    IF v_free_enabled AND v_free_threshold > 0 AND v_subtotal >= v_free_threshold THEN
      v_delivery_fee := 0;
      v_free_applied := true;
    ELSE
      v_delivery_fee := v_base_fee;
      v_free_applied := false;
    END IF;
  END IF;

  IF v_subtotal < v_minimum_order THEN
    RAISE EXCEPTION 'Pedido minimo de R$ % nao atingido para esta entrega.', to_char(v_minimum_order,'FM999999990D00');
  END IF;

  v_total := round(v_subtotal + v_delivery_fee, 2);
  v_change_for := CASE WHEN p_payment_method = 'Dinheiro' AND coalesce(p_change_for,0) > 0 THEN p_change_for ELSE NULL END;
  IF v_change_for IS NOT NULL AND v_change_for < v_total THEN RAISE EXCEPTION 'O troco precisa ser maior ou igual ao total do pedido.'; END IF;

  v_customer_id := public.upsert_delivery_customer_from_order(
    v_menu.tenant_id,
    p_customer_name,
    p_customer_phone,
    p_fulfillment_type,
    p_delivery_address,
    p_delivery_reference
  );

  INSERT INTO public.online_order_counters(tenant_id,last_number)
  VALUES (v_menu.tenant_id,1)
  ON CONFLICT (tenant_id) DO UPDATE SET last_number = public.online_order_counters.last_number + 1
  RETURNING last_number INTO v_order_number;

  v_order_code := lpad((v_order_number % 100000)::text,5,'0');
  v_token_hash := encode(digest(v_token,'sha256'),'hex');

  INSERT INTO public.online_orders (
    id,tenant_id,customer_id,order_number,order_code,tracking_token_hash,menu_slug,status,
    fulfillment_type,customer_name,customer_phone,delivery_address,delivery_reference,
    payment_method,change_for,customer_note,subtotal_amount,delivery_fee,total_amount,
    delivery_region_id,delivery_region_name,delivery_neighborhood,delivery_city,
    delivery_base_fee,delivery_fee_rule,delivery_minimum_order_applied,
    delivery_free_applied,delivery_free_threshold_applied,
    idempotency_key,age_verified_acknowledged
  ) VALUES (
    v_order_id,v_menu.tenant_id,v_customer_id,v_order_number,v_order_code,v_token_hash,v_menu.slug,'received',
    p_fulfillment_type,left(btrim(p_customer_name),120),
    left(regexp_replace(p_customer_phone,'[^0-9+]','','g'),32),
    CASE WHEN p_fulfillment_type='delivery' THEN left(btrim(p_delivery_address),280) ELSE '' END,
    CASE WHEN p_fulfillment_type='delivery' THEN left(btrim(coalesce(p_delivery_reference,'')),160) ELSE '' END,
    p_payment_method,v_change_for,left(btrim(coalesce(p_customer_note,'')),300),
    v_subtotal,v_delivery_fee,v_total,
    v_region_id_snapshot,
    left(v_region_name_snapshot, 100),
    left(v_clean_neighborhood, 100),
    left(v_clean_city, 100),
    v_base_fee,
    v_fee_rule,
    v_minimum_order,
    v_free_applied,
    v_free_threshold,
    v_clean_idempotency,
    (v_is_adega AND coalesce(p_age_confirmed, false))
  );

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_pending_items) LOOP
    INSERT INTO public.online_order_items (
      id,order_id,tenant_id,item_kind,ref_id,item_name,quantity,unit_price,
      line_total,estimated_unit_cost,x_saladas_per_unit,
      unit_label,conversion_factor,conversion_source,packaging_conversion_id,base_quantity,
      components,selected_addons,item_note
    ) VALUES (
      (v_item->>'id')::uuid,v_order_id,v_menu.tenant_id,v_item->>'kind',
      (v_item->>'refId')::uuid,v_item->>'name',(v_item->>'quantity')::integer,
      (v_item->>'unitPrice')::numeric,(v_item->>'lineTotal')::numeric,
      (v_item->>'estimatedUnitCost')::numeric,(v_item->>'xSaladasPerUnit')::integer,
      coalesce(nullif(btrim(v_item->>'unitLabel'), ''), 'unidade'),
      greatest(0.001, coalesce((v_item->>'conversionFactor')::numeric, 1)),
      CASE
        WHEN coalesce(v_item->>'conversionSource', 'base') IN ('base', 'product_package', 'custom')
          THEN coalesce(v_item->>'conversionSource', 'base')
        ELSE 'base'
      END,
      CASE
        WHEN nullif(btrim(coalesce(v_item->>'packagingConversionId', '')), '') IS NOT NULL
          THEN (v_item->>'packagingConversionId')::uuid
        ELSE NULL
      END,
      (v_item->>'baseQuantity')::numeric,
      v_item->'components',coalesce(v_item->'selectedAddons','[]'::jsonb),v_item->>'note'
    );
  END LOOP;

  INSERT INTO public.online_order_status_history(order_id,tenant_id,from_status,to_status,reason,actor_type)
  VALUES (v_order_id,v_menu.tenant_id,NULL,'received','Pedido enviado pelo cardapio digital.','customer');

  RETURN jsonb_build_object(
    'orderId', v_order_id,
    'customerId', v_customer_id,
    'orderNumber', v_order_number,
    'orderCode', v_order_code,
    'trackingToken', v_token,
    'status', 'received',
    'subtotalAmount', v_subtotal,
    'deliveryFee', v_delivery_fee,
    'totalAmount', v_total,
    'deliveryRegionName', v_region_name_snapshot,
    'deliveryNeighborhood', v_clean_neighborhood,
    'deliveryCity', v_clean_city,
    'deliveryFeeRule', v_fee_rule,
    'deliveryFreeApplied', v_free_applied
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_public_online_order(
  text,text,text,text,text,text,text,numeric,text,jsonb,text,text,uuid,text,boolean
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_online_order(
  text,text,text,text,text,text,text,numeric,text,jsonb,text,text,uuid,text,boolean
) TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4) Correcao em transition_online_order_status para respeitar embalagens salvas
--    no item ao concluir pedidos de Adega (unidade/fardo/caixa/embalagem)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transition_online_order_status(
  p_order_id uuid,
  p_next_status text,
  p_reason text DEFAULT ''
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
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
        sale_mode, x_salada_count, combos_count, items, sale_origin, online_order_id, delivery_fee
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
        v_delivery_fee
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
$$;

REVOKE ALL ON FUNCTION public.transition_online_order_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_online_order_status(uuid, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5) Acompanhamento publico de pedido com detalhes de apresentacao (get_public_order_by_token)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_order_by_token(p_tracking_token text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
  SELECT jsonb_build_object(
    'found', true,
    'order', jsonb_build_object(
      'orderId', o.id,
      'orderNumber', o.order_number,
      'orderCode', o.order_code,
      'status', o.status,
      'fulfillmentType', o.fulfillment_type,
      'customerName', o.customer_name,
      'deliveryAddress', o.delivery_address,
      'deliveryReference', o.delivery_reference,
      'deliveryRegionName', coalesce(o.delivery_region_name, ''),
      'deliveryNeighborhood', coalesce(o.delivery_neighborhood, ''),
      'deliveryCity', coalesce(o.delivery_city, ''),
      'deliveryBaseFee', coalesce(o.delivery_base_fee, o.delivery_fee),
      'deliveryFeeRule', coalesce(o.delivery_fee_rule, 'store_default'),
      'deliveryMinimumOrderApplied', coalesce(o.delivery_minimum_order_applied, 0),
      'deliveryFreeApplied', coalesce(o.delivery_free_applied, false),
      'deliveryFreeThresholdApplied', coalesce(o.delivery_free_threshold_applied, 0),
      'paymentMethod', o.payment_method,
      'changeFor', o.change_for,
      'customerNote', o.customer_note,
      'subtotalAmount', o.subtotal_amount,
      'deliveryFee', o.delivery_fee,
      'totalAmount', o.total_amount,
      'rejectionReason', o.rejection_reason,
      'storeName', d.store_name,
      'storeSlug', d.slug,
      'storeWhatsapp', d.phone_whatsapp,
      'storeAddress', d.address,
      'storePixKey', d.pix_key,
      'createdAt', o.created_at,
      'updatedAt', o.updated_at,
      'items', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', i.id,
          'itemKind', i.item_kind,
          'refId', i.ref_id,
          'itemName', i.item_name,
          'quantity', i.quantity,
          'unitPrice', i.unit_price,
          'lineTotal', i.line_total,
          'unitLabel', coalesce(i.unit_label, 'unidade'),
          'conversionFactor', coalesce(i.conversion_factor, 1),
          'baseQuantity', coalesce(i.base_quantity, i.quantity),
          'selectedAddons', coalesce(i.selected_addons, '[]'::jsonb),
          'itemNote', i.item_note
        ) ORDER BY i.created_at)
        FROM public.online_order_items i
        WHERE i.order_id = o.id
      ), '[]'::jsonb),
      'statusHistory', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', h.id,
          'fromStatus', h.from_status,
          'toStatus', h.to_status,
          'reason', h.reason,
          'createdAt', h.created_at
        ) ORDER BY h.created_at)
        FROM public.online_order_status_history h
        WHERE h.order_id = o.id
      ), '[]'::jsonb)
    )
  )
  FROM public.online_orders o
  JOIN public.digital_menu_settings d ON d.tenant_id = o.tenant_id
  WHERE o.tracking_token_hash = encode(digest(coalesce(p_tracking_token, ''), 'sha256'), 'hex')
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_order_by_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_order_by_token(text) TO anon, authenticated, service_role;

COMMIT;

-- ============================================================================
-- ROLLBACK MANUAL (NAO EXECUTADO AUTOMATICAMENTE)
-- BEGIN;
--   DROP INDEX IF EXISTS public.uq_online_orders_tenant_idempotency;
--   ALTER TABLE public.online_orders
--     DROP COLUMN IF EXISTS age_verified_acknowledged,
--     DROP COLUMN IF EXISTS idempotency_key;
--   ALTER TABLE public.online_order_items
--     DROP CONSTRAINT IF EXISTS chk_online_order_items_conversion_source,
--     DROP CONSTRAINT IF EXISTS chk_online_order_items_conversion_factor,
--     DROP COLUMN IF EXISTS base_quantity,
--     DROP COLUMN IF EXISTS packaging_conversion_id,
--     DROP COLUMN IF EXISTS conversion_source,
--     DROP COLUMN IF EXISTS conversion_factor,
--     DROP COLUMN IF EXISTS unit_label;
-- COMMIT;
-- ============================================================================
