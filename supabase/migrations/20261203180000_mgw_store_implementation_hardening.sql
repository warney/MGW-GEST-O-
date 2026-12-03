-- MGW ADMIN — HARDENING DA IMPLANTACAO DE LOJAS
-- Additive safety fixes: server-side completion gate, commercial-name consistency,
-- category integrity for new category assignments, and public Lanchonete descriptions.

BEGIN;

-- 1) Server-side completion gate. This protects every caller, not only the Admin UI.
CREATE OR REPLACE FUNCTION public.guard_store_implementation_completion_homologation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF NEW.homologation_status IS DISTINCT FROM 'approved'
       OR NEW.homologation_approved_at IS NULL
    THEN
      RAISE EXCEPTION 'A implantacao so pode ser concluida depois da homologacao aprovada.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_store_implementation_completion_homologation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_store_implementation_completion_homologation ON public.store_implementations;
CREATE TRIGGER trg_store_implementation_completion_homologation
  BEFORE UPDATE OF status ON public.store_implementations
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_store_implementation_completion_homologation();

-- 2) Keep the three public/commercial names synchronized when branding changes
-- the canonical digital-menu name in the Stage 06 RPC.
CREATE OR REPLACE FUNCTION public.sync_store_implementation_commercial_name()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_name text := nullif(btrim(NEW.store_name), '');
BEGIN
  IF v_name IS NULL OR OLD.store_name IS NOT DISTINCT FROM NEW.store_name THEN
    RETURN NEW;
  END IF;

  UPDATE public.tenants
  SET name = v_name
  WHERE id = NEW.tenant_id
    AND name IS DISTINCT FROM v_name;

  UPDATE public.shop_settings
  SET establishment_name = v_name
  WHERE tenant_id = NEW.tenant_id
    AND establishment_name IS DISTINCT FROM v_name;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_store_implementation_commercial_name() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_store_implementation_commercial_name ON public.digital_menu_settings;
CREATE TRIGGER trg_sync_store_implementation_commercial_name
  AFTER UPDATE OF store_name ON public.digital_menu_settings
  FOR EACH ROW
  WHEN (OLD.store_name IS DISTINCT FROM NEW.store_name)
  EXECUTE FUNCTION public.sync_store_implementation_commercial_name();

-- 3) Prevent assigning a new product to a missing/inactive category.
-- Existing legacy rows are preserved and can still be corrected by assigning
-- a valid active category. This avoids a destructive mass migration.
CREATE OR REPLACE FUNCTION public.guard_product_active_category_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- Do not block unrelated edits or updates that merely include the legacy
  -- category value without changing it. Validate inserts and actual reassignment.
  IF TG_OP = 'UPDATE'
     AND NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id
     AND NEW.category IS NOT DISTINCT FROM OLD.category
  THEN
    RETURN NEW;
  END IF;

  IF nullif(btrim(NEW.category), '') IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.product_categories pc
    WHERE pc.tenant_id = NEW.tenant_id
      AND pc.active = true
      AND lower(btrim(pc.name)) = lower(btrim(NEW.category))
  ) THEN
    RAISE EXCEPTION 'A categoria informada nao existe ou esta inativa para este estabelecimento.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_product_active_category_assignment() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_product_active_category_assignment ON public.products;
CREATE TRIGGER trg_guard_product_active_category_assignment
  BEFORE INSERT OR UPDATE OF category, tenant_id ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_product_active_category_assignment();

-- 4) Preserve the complete current public-menu payload and add description
-- to the Lanchonete product branch (Adega already exposes it).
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
      'homeSectionsOrder', coalesce(
        d.home_sections_order,
        '["best_sellers","combos","products","reorder"]'::jsonb
      ),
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
              'trackStock', coalesce(p.track_stock, true),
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
              'description', coalesce(p.description, ''),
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
                        coalesce(p1.track_stock, true) = true
                        AND NOT coalesce(ib1.allow_negative_stock, false)
                        AND coalesce(ib1.available_qty, 0) < cc1.base_quantity
                      )
                    )
                )
              ),
              'maxAvailableQty', (
                SELECT min(greatest(0, floor(coalesce(ib2.available_qty, 0) / cc2.base_quantity)::integer))
                FROM public.combo_components cc2
                JOIN public.products p2
                  ON p2.id = cc2.product_id AND p2.tenant_id = cc2.tenant_id
                LEFT JOIN public.inventory_balances ib2
                  ON ib2.tenant_id = cc2.tenant_id AND ib2.product_id = cc2.product_id
                WHERE cc2.tenant_id = d.tenant_id
                  AND cc2.combo_id = c.id
                  AND coalesce(p2.track_stock, true) = true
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

COMMIT;
