-- Preço independente de venda por embalagem para produtos da categoria Cigarros (Adega).
-- Lanchonetes e demais categorias mantêm o cálculo anterior.
BEGIN;

ALTER TABLE public.inventory_packaging_conversions
  ADD COLUMN IF NOT EXISTS sale_price numeric(12,2);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_inventory_packaging_conversions_sale_price') THEN
    ALTER TABLE public.inventory_packaging_conversions
      ADD CONSTRAINT chk_inventory_packaging_conversions_sale_price
      CHECK (sale_price IS NULL OR (sale_price >= 0 AND sale_price <= 100000));
  END IF;
END
$$;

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
                  'salePrice', ipc.sale_price,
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

CREATE OR REPLACE FUNCTION public.adega_create_sale(
  p_tenant_id uuid,
  p_date date,
  p_payment_method text,
  p_discount_amount numeric DEFAULT 0,
  p_note text DEFAULT '',
  p_items jsonb DEFAULT '[]'::jsonb,
  p_customer jsonb DEFAULT '{}'::jsonb,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_actor_email text := '';
  v_idem_key text := NULLIF(left(btrim(coalesce(p_idempotency_key, '')), 160), '');
  v_fingerprint text;
  v_existing public.sales%ROWTYPE;
  v_payment text;
  v_note text := left(btrim(coalesce(p_note, '')), 240);
  v_discount numeric(12, 2) := round(greatest(0, coalesce(p_discount_amount, 0)), 2);
  v_tz text := 'America/Manaus';
  v_configured_tz text;
  v_sale_date date;
  v_raw_item jsonb;
  v_kind text;
  v_ref_id uuid;
  v_qty numeric(14, 3);
  v_conv_source text;
  v_pkg_id uuid;
  v_prod public.products%ROWTYPE;
  v_pkg public.inventory_packaging_conversions%ROWTYPE;
  v_combo public.combos%ROWTYPE;
  v_factor numeric(12, 3);
  v_unit_label text;
  v_unit_price numeric(12, 2);
  v_line_total numeric(12, 2);
  v_base_qty numeric(14, 3);
  v_unit_cost numeric(12, 4);
  v_line_cost_unit numeric(12, 4);
  v_resolved_lines jsonb := '[]'::jsonb;
  v_combo_comps jsonb;
  v_comp_rec RECORD;
  v_subtotal numeric(12, 2) := 0;
  v_net_total numeric(12, 2);
  v_total_qty_int integer := 0;
  v_combos_count integer := 0;
  v_has_combo boolean := false;
  v_has_product boolean := false;
  v_sale_mode text;
  v_sale_id uuid := gen_random_uuid();
  v_inserted public.sales%ROWTYPE;
  v_cust_id uuid := NULL;
  v_cust_name text := '';
  v_cust_address text := '';
  v_cust_number text := '';
  v_cust_neighborhood text := '';
  v_cust_complement text := '';
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Autenticacao obrigatoria para registrar venda.';
  END IF;

  IF NOT public.has_active_tenant_access(p_tenant_id)
     OR NOT public.has_tenant_role(p_tenant_id, ARRAY['owner', 'admin', 'manager', 'staff'])
  THEN
    RAISE EXCEPTION 'Permissao insuficiente para registrar venda neste estabelecimento.';
  END IF;

  IF NOT public.is_adega_tenant(p_tenant_id) THEN
    RAISE EXCEPTION 'Fluxo adega_create_sale disponivel apenas para estabelecimentos do segmento Adega.';
  END IF;

  SELECT coalesce(tm.email, '')
  INTO v_actor_email
  FROM public.tenant_members tm
  WHERE tm.tenant_id = p_tenant_id
    AND tm.user_id = v_user_id
    AND tm.active = true
  LIMIT 1;

  v_payment := btrim(coalesce(p_payment_method, ''));
  IF v_payment = 'Cartão' THEN v_payment := 'Cartão de crédito'; END IF;
  IF v_payment NOT IN ('Pix', 'Dinheiro', 'Cartão de débito', 'Cartão de crédito', 'Vale/Outros') THEN
    RAISE EXCEPTION 'Forma de pagamento invalida.';
  END IF;

  IF v_idem_key IS NOT NULL AND char_length(v_idem_key) < 8 THEN
    RAISE EXCEPTION 'Chave de idempotencia invalida (minimo 8 caracteres).';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Adicione ao menos 1 produto ou combo na venda.';
  END IF;

  IF jsonb_array_length(p_items) > 50 THEN
    RAISE EXCEPTION 'Limite maximo de 50 linhas por venda excedido.';
  END IF;

  SELECT ss.timezone INTO v_configured_tz
  FROM public.shop_settings ss
  WHERE ss.tenant_id = p_tenant_id;

  IF v_configured_tz IS NOT NULL AND EXISTS (
    SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = btrim(v_configured_tz)
  ) THEN
    v_tz := btrim(v_configured_tz);
  END IF;
  v_sale_date := coalesce(p_date, (now() AT TIME ZONE v_tz)::date);

  IF v_idem_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(p_tenant_id::text || ':adega_sale:' || v_idem_key));
    v_fingerprint := md5(
      coalesce(v_sale_date::text, '') || '|' ||
      v_payment || '|' ||
      v_discount::text || '|' ||
      coalesce(p_items::text, '[]')
    );

    SELECT *
    INTO v_existing
    FROM public.sales s
    WHERE s.tenant_id = p_tenant_id
      AND s.idempotency_key = v_idem_key
    LIMIT 1;

    IF FOUND THEN
      IF v_existing.request_fingerprint <> '' AND v_existing.request_fingerprint <> v_fingerprint THEN
        RAISE EXCEPTION 'Chave de idempotencia ja utilizada para uma venda diferente.';
      END IF;
      RETURN jsonb_build_object(
        'duplicate', true,
        'sale', to_jsonb(v_existing)
      );
    END IF;
  ELSE
    v_idem_key := 'adega_sale_' || replace(v_sale_id::text, '-', '');
    v_fingerprint := '';
  END IF;

  -- Validar dados opcionais do cliente
  IF p_customer IS NOT NULL AND jsonb_typeof(p_customer) = 'object' THEN
    IF nullif(btrim(coalesce(p_customer->>'customerId', '')), '') IS NOT NULL THEN
      BEGIN
        v_cust_id := (p_customer->>'customerId')::uuid;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Identificador de cliente invalido.';
      END;
      IF NOT EXISTS (
        SELECT 1 FROM public.delivery_customers dc
        WHERE dc.id = v_cust_id AND dc.tenant_id = p_tenant_id
      ) THEN
        RAISE EXCEPTION 'Cliente informado nao pertence a este estabelecimento.';
      END IF;
    END IF;
    v_cust_name := left(btrim(coalesce(p_customer->>'customerName', '')), 120);
    v_cust_address := left(btrim(coalesce(p_customer->>'customerAddress', '')), 200);
    v_cust_number := left(btrim(coalesce(p_customer->>'customerNumber', '')), 40);
    v_cust_neighborhood := left(btrim(coalesce(p_customer->>'customerNeighborhood', '')), 120);
    v_cust_complement := left(btrim(coalesce(p_customer->>'customerComplement', '')), 160);
  END IF;

  -- Resolver cada linha autoritativamente a partir do catalogo do tenant
  FOR v_raw_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_raw_item) <> 'object' THEN
      RAISE EXCEPTION 'Item de venda em formato invalido.';
    END IF;

    v_kind := lower(btrim(coalesce(v_raw_item->>'kind', 'product')));
    BEGIN
      v_ref_id := (v_raw_item->>'refId')::uuid;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Referencia de item invalida na venda.';
    END;

    BEGIN
      v_qty := round((v_raw_item->>'quantity')::numeric, 3);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Quantidade invalida na venda.';
    END;

    IF v_qty IS NULL OR v_qty <= 0 OR v_qty > 10000 THEN
      RAISE EXCEPTION 'A quantidade de cada item deve ser maior que zero e menor ou igual a 10.000.';
    END IF;

    IF v_kind = 'product' THEN
      v_has_product := true;
      SELECT *
      INTO v_prod
      FROM public.products p
      WHERE p.id = v_ref_id
        AND p.tenant_id = p_tenant_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Produto nao encontrado neste estabelecimento.';
      END IF;
      IF v_prod.active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'O produto "%" esta inativo e nao pode ser vendido.', v_prod.name;
      END IF;

      v_conv_source := lower(btrim(coalesce(v_raw_item->>'conversionSource', '')));
      v_pkg_id := NULL;
      IF nullif(btrim(coalesce(v_raw_item->>'packagingConversionId', '')), '') IS NOT NULL THEN
        BEGIN
          v_pkg_id := (v_raw_item->>'packagingConversionId')::uuid;
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'Identificador de embalagem invalido para "%".', v_prod.name;
        END;
        v_conv_source := 'custom';
      END IF;

      IF v_conv_source = 'custom' OR v_pkg_id IS NOT NULL THEN
        SELECT *
        INTO v_pkg
        FROM public.inventory_packaging_conversions pc
        WHERE pc.id = v_pkg_id
          AND pc.tenant_id = p_tenant_id
          AND pc.product_id = v_prod.id;

        IF NOT FOUND OR v_pkg.active IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'A embalagem selecionada para "%" esta inativa ou nao pertence ao produto.', v_prod.name;
        END IF;

        v_factor := round(v_pkg.factor_to_base, 3);
        v_unit_label := v_pkg.package_label;
        v_conv_source := 'custom';
      ELSIF v_conv_source = 'product_package' THEN
        IF coalesce(v_prod.package_type, 'individual') = 'individual'
           OR coalesce(v_prod.units_per_package, 1) <= 1
        THEN
          RAISE EXCEPTION 'O produto "%" nao possui embalagem padrao configurada.', v_prod.name;
        END IF;
        v_factor := round(v_prod.units_per_package::numeric, 3);
        v_unit_label := initcap(v_prod.package_type) || ' c/ ' || v_prod.units_per_package::text;
      ELSE
        v_conv_source := 'base';
        v_factor := 1;
        v_unit_label := coalesce(nullif(btrim(v_prod.sale_unit), ''), 'unidade');
      END IF;

      v_base_qty := round(v_qty * v_factor, 3);
      IF regexp_replace(lower(coalesce(v_prod.category, '')), '[^a-z]', '', 'g') = 'cigarros' THEN
        IF v_conv_source = 'custom' THEN
          IF v_pkg.sale_price IS NULL THEN
            RAISE EXCEPTION 'Configure o preço de venda da embalagem "%" para o produto "%".', v_pkg.package_label, v_prod.name;
          END IF;
          v_unit_price := round(v_pkg.sale_price, 2);
        ELSE
          v_unit_price := round(coalesce(v_prod.unit_price, 0), 2);
        END IF;
      ELSE
        v_unit_price := round(coalesce(v_prod.unit_price, 0) * v_factor, 2);
      END IF;
      v_line_total := round(v_unit_price * v_qty, 2);

      SELECT round(coalesce(
        CASE WHEN coalesce(ib.average_unit_cost, 0) > 0 THEN ib.average_unit_cost
             ELSE v_prod.cost_price END, 0
      ), 4)
      INTO v_unit_cost
      FROM public.inventory_balances ib
      WHERE ib.tenant_id = p_tenant_id AND ib.product_id = v_prod.id;

      v_unit_cost := coalesce(v_unit_cost, round(coalesce(v_prod.cost_price, 0), 4), 0);
      v_line_cost_unit := round(v_unit_cost * v_factor, 4);

      v_subtotal := round(v_subtotal + v_line_total, 2);
      v_total_qty_int := v_total_qty_int + greatest(1, ceil(v_qty)::integer);

      v_resolved_lines := v_resolved_lines || jsonb_build_array(jsonb_build_object(
        'kind', 'product',
        'refId', v_prod.id,
        'name', v_prod.name,
        'quantity', v_qty,
        'unitPrice', v_unit_price,
        'lineTotal', v_line_total,
        'estimatedUnitCost', v_line_cost_unit,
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
          'countsAsXSalada', false
        ))
      ));

    ELSIF v_kind = 'combo' THEN
      v_has_combo := true;
      IF v_qty <> trunc(v_qty) THEN
        RAISE EXCEPTION 'Quantidade de combo deve ser um numero inteiro.';
      END IF;

      SELECT *
      INTO v_combo
      FROM public.combos c
      WHERE c.id = v_ref_id
        AND c.tenant_id = p_tenant_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Combo nao encontrado neste estabelecimento.';
      END IF;
      IF v_combo.active IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'O combo "%" esta inativo e nao pode ser vendido.', v_combo.name;
      END IF;

      v_combo_comps := '[]'::jsonb;
      v_line_cost_unit := 0;

      FOR v_comp_rec IN
        SELECT
          cc.product_id,
          p.name AS product_name,
          p.sale_unit,
          p.cost_price,
          ib.average_unit_cost,
          cc.quantity,
          cc.unit_label,
          cc.conversion_factor,
          cc.packaging_conversion_id,
          cc.base_quantity
        FROM public.combo_components cc
        JOIN public.products p
          ON p.id = cc.product_id
         AND p.tenant_id = cc.tenant_id
        LEFT JOIN public.inventory_balances ib
          ON ib.tenant_id = cc.tenant_id
         AND ib.product_id = cc.product_id
        WHERE cc.tenant_id = p_tenant_id
          AND cc.combo_id = v_combo.id
        ORDER BY cc.sort_order ASC, p.name ASC
      LOOP
        v_unit_cost := round(coalesce(
          CASE WHEN coalesce(v_comp_rec.average_unit_cost, 0) > 0 THEN v_comp_rec.average_unit_cost
               ELSE v_comp_rec.cost_price END, 0
        ), 4);
        v_line_cost_unit := round(v_line_cost_unit + (v_comp_rec.base_quantity * v_unit_cost), 4);

        v_combo_comps := v_combo_comps || jsonb_build_array(jsonb_build_object(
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

      IF jsonb_array_length(v_combo_comps) = 0 THEN
        RAISE EXCEPTION 'O combo "%" nao possui componentes configurados para baixa de estoque.', v_combo.name;
      END IF;

      v_unit_price := round(coalesce(v_combo.sale_price, 0), 2);
      v_line_total := round(v_unit_price * v_qty, 2);
      v_subtotal := round(v_subtotal + v_line_total, 2);
      v_total_qty_int := v_total_qty_int + v_qty::integer;
      v_combos_count := v_combos_count + v_qty::integer;

      v_resolved_lines := v_resolved_lines || jsonb_build_array(jsonb_build_object(
        'kind', 'combo',
        'refId', v_combo.id,
        'name', v_combo.name,
        'quantity', v_qty,
        'unitPrice', v_unit_price,
        'lineTotal', v_line_total,
        'estimatedUnitCost', v_line_cost_unit,
        'xSaladasPerUnit', 0,
        'unitLabel', 'combo',
        'conversionFactor', 1,
        'baseQuantity', v_qty,
        'components', v_combo_comps
      ));
    ELSE
      RAISE EXCEPTION 'Tipo de item invalido (%). Utilize product ou combo.', v_kind;
    END IF;
  END LOOP;

  IF v_discount >= v_subtotal THEN
    RAISE EXCEPTION 'O desconto (%) deve ser menor que o subtotal da venda (%).', v_discount, v_subtotal;
  END IF;

  v_net_total := round(v_subtotal - v_discount, 2);
  IF v_net_total <= 0 THEN
    RAISE EXCEPTION 'O valor liquido da venda deve ser maior que zero.';
  END IF;

  v_sale_mode := CASE
    WHEN v_has_combo AND v_has_product THEN 'mixed'
    WHEN v_has_combo THEN 'combo'
    ELSE 'individual'
  END;

  INSERT INTO public.sales (
    id, tenant_id, owner_email, date, quantity, unit_price, total_amount,
    subtotal_amount, discount_amount, payment_method, note,
    sale_mode, x_salada_count, combos_count, items,
    sale_origin, online_order_id, delivery_fee,
    customer_id, customer_name, customer_address, customer_number,
    customer_neighborhood, customer_complement,
    status, idempotency_key, request_fingerprint,
    stock_deducted, stock_returned
  ) VALUES (
    v_sale_id, p_tenant_id, v_actor_email, v_sale_date,
    greatest(1, v_total_qty_int),
    round(v_net_total / greatest(1, v_total_qty_int), 2),
    v_net_total,
    v_subtotal, v_discount, v_payment, v_note,
    v_sale_mode, 0, v_combos_count, v_resolved_lines,
    'manual', NULL, 0,
    v_cust_id, v_cust_name, v_cust_address, v_cust_number,
    v_cust_neighborhood, v_cust_complement,
    'completed', v_idem_key, coalesce(v_fingerprint, ''),
    true, false
  )
  RETURNING * INTO v_inserted;

  PERFORM public._adega_deduct_sale_inventory(
    p_tenant_id,
    v_sale_id,
    v_resolved_lines,
    'sale',
    v_user_id,
    v_actor_email,
    'adega_sale:' || v_sale_id::text
  );

  RETURN jsonb_build_object(
    'duplicate', false,
    'sale', to_jsonb(v_inserted)
  );
END;
$$;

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
          IF regexp_replace(lower(coalesce(v_prod.category, '')), '[^a-z]', '', 'g') = 'cigarros' THEN
            RAISE EXCEPTION 'Configure a carteira como conversão de embalagem com preço próprio para "%".', v_prod.name;
          END IF;
          v_factor := round(v_prod.units_per_package::numeric, 3);
          v_unit_label := initcap(v_prod.package_type) || ' c/ ' || v_prod.units_per_package::text;
        ELSE
          v_conv_source := 'base';
          v_factor := 1;
          v_unit_label := coalesce(nullif(btrim(v_prod.sale_unit), ''), 'unidade');
        END IF;

        v_base_qty := round(v_qty * v_factor, 3);
        IF regexp_replace(lower(coalesce(v_prod.category, '')), '[^a-z]', '', 'g') = 'cigarros' THEN
          IF v_conv_source = 'custom' THEN
            IF v_pkg.sale_price IS NULL THEN
              RAISE EXCEPTION 'Configure o preço de venda da embalagem "%" para o produto "%".', v_pkg.package_label, v_prod.name;
            END IF;
            v_unit_price := round(v_pkg.sale_price + v_addon_unit_total, 2);
          ELSE
            v_unit_price := round(v_prod.unit_price + v_addon_unit_total, 2);
          END IF;
        ELSE
          v_unit_price := round((v_prod.unit_price * v_factor) + v_addon_unit_total, 2);
        END IF;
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

COMMIT;
