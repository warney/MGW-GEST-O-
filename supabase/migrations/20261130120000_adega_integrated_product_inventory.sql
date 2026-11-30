-- ============================================================================
-- CADASTRO INTEGRADO DE PRODUTOS (CARDAPIO DIGITAL + ESTOQUE PROFISSIONAL)
-- SEGMENTO ADEGA — MGW GESTAO
--
-- Objetivos:
--   1. Adicionar track_stock (default true) e expiry_date em public.products
--      sem impactar Lanchonetes nem dados existentes.
--   2. Ampliar sale_unit e package_type para suportar unidades de adega
--      (carteira, long_neck, maco, pacote_gelo, etc. e unidade personalizada).
--   3. Ampliar movement_type e origin_type de inventory_movements para incluir
--      'initial_stock' (estoque inicial no cadastro sem gerar despesa/compra).
--   4. Criar RPC atomica adega_upsert_integrated_product(...) e
--      adega_reorder_product_categories(...) exclusivas para Adegas.
--   5. Atualizar RPCs de combos, vendas PDV, cardapio digital e pedidos online
--      para respeitar track_stock = false ("Nao controlar estoque") sem bloquear
--      vendas nem gerar baixas artificiais, preservando 100% Lanchonetes e Cigarros.
--
-- Nota: NAO executar automaticamente no Supabase de producao neste ambiente.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1) Evolucao aditiva em public.products
-- ----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS track_stock boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS expiry_date date;

COMMENT ON COLUMN public.products.track_stock IS
  'Indica se o produto possui controle de saldo em estoque (true por padrao; quando false em Adegas, vende normalmente sem baixar saldo).';

COMMENT ON COLUMN public.products.expiry_date IS
  'Data de validade opcional do lote/produto (util para cervejas, destilados, gelos e tabacaria em Adegas).';

-- Ampliar chk_products_sale_unit para permitir unidades de adega + personalizada (<= 40 chars)
ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS chk_products_sale_unit;

ALTER TABLE public.products
  ADD CONSTRAINT chk_products_sale_unit
  CHECK (char_length(btrim(sale_unit)) BETWEEN 1 AND 40);

-- Atualizar trigger validate_product_universal_fields() preservando Lanchonetes
CREATE OR REPLACE FUNCTION public.validate_product_universal_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_segment text;
BEGIN
  SELECT coalesce(nullif(btrim(t.business_segment), ''), 'lanchonete')
  INTO v_segment
  FROM public.tenants t
  WHERE t.id = NEW.tenant_id;

  IF v_segment IS NULL THEN
    RAISE EXCEPTION 'Estabelecimento nao encontrado para este produto.';
  END IF;

  IF v_segment NOT IN ('lanchonete', 'adega') THEN
    RAISE EXCEPTION 'Segmento comercial do estabelecimento invalido.';
  END IF;

  NEW.name := left(btrim(coalesce(NEW.name, '')), 80);
  IF char_length(NEW.name) = 0 THEN
    RAISE EXCEPTION 'Informe o nome do produto.';
  END IF;

  NEW.category := left(btrim(coalesce(NEW.category, '')), 60);
  IF char_length(NEW.category) = 0 THEN
    RAISE EXCEPTION 'Informe a categoria do produto.';
  END IF;

  IF NEW.unit_price IS NULL OR NEW.unit_price < 0 OR NEW.unit_price > 100000 THEN
    RAISE EXCEPTION 'Preco de venda invalido. Deve estar entre 0 e 100000.';
  END IF;

  NEW.cost_price := coalesce(NEW.cost_price, 0);
  IF NEW.cost_price < 0 OR NEW.cost_price > 100000 THEN
    RAISE EXCEPTION 'Custo de aquisicao invalido. Deve estar entre 0 e 100000.';
  END IF;

  NEW.description := left(btrim(coalesce(NEW.description, '')), 400);
  NEW.internal_code := nullif(left(btrim(coalesce(NEW.internal_code, '')), 40), '');
  NEW.brand := left(btrim(coalesce(NEW.brand, '')), 80);
  NEW.notes := left(btrim(coalesce(NEW.notes, '')), 400);
  NEW.barcode := nullif(regexp_replace(btrim(coalesce(NEW.barcode, '')), '\s+', '', 'g'), '');

  IF NEW.barcode IS NOT NULL AND NEW.barcode !~ '^[0-9]{8,14}$' THEN
    RAISE EXCEPTION 'Codigo de barras invalido. Informe de 8 a 14 digitos numericos.';
  END IF;

  NEW.volume_unit := nullif(lower(btrim(coalesce(NEW.volume_unit, ''))), '');

  IF NEW.volume_value IS NOT NULL AND NEW.volume_value <= 0 THEN
    RAISE EXCEPTION 'Volume ou quantidade deve ser maior que zero.';
  END IF;

  IF (NEW.volume_value IS NULL) <> (NEW.volume_unit IS NULL) THEN
    RAISE EXCEPTION 'Informe valor e unidade de medida juntos para o volume.';
  END IF;

  IF NEW.volume_unit IS NOT NULL AND NEW.volume_unit NOT IN ('ml', 'l', 'g', 'kg', 'un') THEN
    RAISE EXCEPTION 'Unidade de volume invalida.';
  END IF;

  NEW.sale_unit := coalesce(nullif(left(lower(btrim(coalesce(NEW.sale_unit, ''))), 40), ''), 'unidade');
  IF v_segment = 'lanchonete' THEN
    IF NEW.sale_unit NOT IN ('unidade', 'garrafa', 'lata', 'pacote', 'caixa', 'fardo') THEN
      NEW.sale_unit := 'unidade';
    END IF;
  ELSIF char_length(btrim(NEW.sale_unit)) < 1 OR char_length(NEW.sale_unit) > 40 THEN
    RAISE EXCEPTION 'Unidade de venda invalida.';
  END IF;

  NEW.package_type := coalesce(nullif(lower(btrim(coalesce(NEW.package_type, ''))), ''), 'individual');
  IF NEW.package_type NOT IN ('individual', 'pacote', 'caixa', 'fardo') THEN
    RAISE EXCEPTION 'Tipo de embalagem invalido.';
  END IF;

  NEW.units_per_package := coalesce(NEW.units_per_package, 1);
  IF NEW.units_per_package < 1 OR NEW.units_per_package > 1000 THEN
    RAISE EXCEPTION 'Unidades por embalagem deve estar entre 1 e 1000.';
  END IF;

  NEW.track_stock := coalesce(NEW.track_stock, true);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_product_universal_fields() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2) Ampliar package_type em inventory_packaging_conversions e movimentacoes
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT con.conname
    FROM pg_constraint con
    WHERE con.conrelid = 'public.inventory_packaging_conversions'::regclass
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%package_type%'
  LOOP
    EXECUTE format(
      'ALTER TABLE public.inventory_packaging_conversions DROP CONSTRAINT IF EXISTS %I',
      v_conname
    );
  END LOOP;

  ALTER TABLE public.inventory_packaging_conversions
    ADD CONSTRAINT chk_inventory_packaging_conversions_package_type
    CHECK (char_length(btrim(package_type)) BETWEEN 1 AND 40);
END
$$;

ALTER TABLE public.inventory_movements
  DROP CONSTRAINT IF EXISTS chk_inventory_movements_movement_type,
  DROP CONSTRAINT IF EXISTS chk_inventory_movements_origin_type;

ALTER TABLE public.inventory_movements
  ADD CONSTRAINT chk_inventory_movements_movement_type
  CHECK (
    movement_type IN (
      'manual_entry',
      'purchase_receipt',
      'manual_exit',
      'loss',
      'damage',
      'expiry',
      'internal_consumption',
      'adjustment_in',
      'adjustment_out',
      'inventory_adjustment',
      'return_in',
      'combo_consumption',
      'sale_exit',
      'sale_return',
      'initial_stock'
    )
  );

ALTER TABLE public.inventory_movements
  ADD CONSTRAINT chk_inventory_movements_origin_type
  CHECK (
    origin_type IN (
      'manual',
      'purchase_receipt',
      'inventory_count',
      'adjustment',
      'return',
      'combo_consumption',
      'sale',
      'online_order',
      'initial_stock'
    )
  );

-- ----------------------------------------------------------------------------
-- 3) RPC atomica de cadastro/edicao integrado para Adega
--    Alimenta simultaneamente: products + product_categories + cardapio + estoque
--    (NUNCA cria despesa nem pedido de compra artificial para estoque inicial;
--     NUNCA reseta estoque existente durante edicao de produto).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adega_upsert_integrated_product(
  p_tenant_id uuid,
  p_product_id uuid DEFAULT NULL,
  p_name text DEFAULT '',
  p_category text DEFAULT '',
  p_unit_price numeric DEFAULT 0,
  p_cost_price numeric DEFAULT 0,
  p_sale_unit text DEFAULT 'unidade',
  p_package_type text DEFAULT 'individual',
  p_units_per_package integer DEFAULT 1,
  p_active boolean DEFAULT true,
  p_track_stock boolean DEFAULT true,
  p_description text DEFAULT '',
  p_brand text DEFAULT '',
  p_barcode text DEFAULT NULL,
  p_internal_code text DEFAULT NULL,
  p_volume_value numeric DEFAULT NULL,
  p_volume_unit text DEFAULT NULL,
  p_expiry_date date DEFAULT NULL,
  p_notes text DEFAULT '',
  p_image_url text DEFAULT '',
  p_image_path text DEFAULT '',
  p_initial_stock numeric DEFAULT NULL,
  p_initial_stock_unit_factor numeric DEFAULT 1,
  p_initial_stock_unit_label text DEFAULT NULL,
  p_min_stock_qty numeric DEFAULT 0,
  p_allow_negative_stock boolean DEFAULT false,
  p_packaging_label text DEFAULT NULL,
  p_packaging_type text DEFAULT 'pacote',
  p_packaging_factor numeric DEFAULT NULL,
  p_packaging_sale_price numeric DEFAULT NULL,
  p_packaging_is_default_purchase boolean DEFAULT true,
  p_supplier_id uuid DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := '';
  v_idem text := NULLIF(left(btrim(coalesce(p_idempotency_key, '')), 120), '');
  v_prod public.products%ROWTYPE;
  v_prod_id uuid;
  v_cat_name text := left(btrim(coalesce(p_category, '')), 60);
  v_cat_id uuid;
  v_next_sort integer := 0;
  v_clean_sale_unit text := coalesce(nullif(left(lower(btrim(coalesce(p_sale_unit, ''))), 40), ''), 'unidade');
  v_clean_pkg_type text := coalesce(nullif(lower(btrim(coalesce(p_package_type, ''))), ''), 'individual');
  v_units_per_pkg integer := greatest(1, least(1000, coalesce(p_units_per_package, 1)));
  v_unit_price numeric(12, 2) := round(greatest(0, coalesce(p_unit_price, 0)), 2);
  v_cost_price numeric(12, 2) := round(greatest(0, coalesce(p_cost_price, 0)), 2);
  v_track_stock boolean := coalesce(p_track_stock, true);
  v_min_stock numeric(14, 3) := round(greatest(0, coalesce(p_min_stock_qty, 0)), 3);
  v_allow_neg boolean := coalesce(p_allow_negative_stock, false);
  v_created boolean := false;
  v_bal public.inventory_balances%ROWTYPE;
  v_init_input numeric(14, 3);
  v_init_factor numeric(12, 3);
  v_init_base numeric(14, 3) := 0;
  v_init_unit_label text;
  v_mov_id uuid := NULL;
  v_mov_key text;
  v_pkg_label text := NULLIF(left(btrim(coalesce(p_packaging_label, '')), 60), '');
  v_pkg_factor numeric(12, 3);
  v_pkg_conv_type text := coalesce(nullif(left(lower(btrim(coalesce(p_packaging_type, ''))), 40), ''), 'pacote');
  v_pkg_sale_price numeric(12, 2);
  v_existing_mov public.inventory_movements%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sessao autenticada obrigatoria.';
  END IF;

  IF NOT public.has_active_tenant_access(p_tenant_id)
     OR NOT public.has_tenant_role(p_tenant_id, ARRAY['owner', 'admin', 'manager'])
  THEN
    RAISE EXCEPTION 'Permissao insuficiente para gerenciar produtos neste estabelecimento.';
  END IF;

  IF NOT public.is_adega_tenant(p_tenant_id) THEN
    RAISE EXCEPTION 'Fluxo integrado de cadastro disponivel apenas para estabelecimentos do segmento Adega.';
  END IF;

  IF char_length(btrim(coalesce(p_name, ''))) = 0 THEN
    RAISE EXCEPTION 'Informe o nome do produto.';
  END IF;

  IF char_length(v_cat_name) = 0 THEN
    RAISE EXCEPTION 'Informe ou selecione uma categoria para o produto.';
  END IF;

  IF v_idem IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      hashtext('adega_upsert_prod:' || p_tenant_id::text || ':' || v_idem)
    );
  END IF;

  SELECT coalesce(tm.email, '')
  INTO v_email
  FROM public.tenant_members tm
  WHERE tm.tenant_id = p_tenant_id
    AND tm.user_id = v_uid
    AND tm.active = true
  LIMIT 1;

  -- Garantir existencia da categoria no catalogo para aparecer no Cardapio Digital
  SELECT pc.id
  INTO v_cat_id
  FROM public.product_categories pc
  WHERE pc.tenant_id = p_tenant_id
    AND lower(btrim(pc.name)) = lower(btrim(v_cat_name))
  LIMIT 1;

  IF v_cat_id IS NULL THEN
    SELECT coalesce(max(pc.sort_order), -1) + 1
    INTO v_next_sort
    FROM public.product_categories pc
    WHERE pc.tenant_id = p_tenant_id;

    INSERT INTO public.product_categories (tenant_id, name, sort_order, active)
    VALUES (p_tenant_id, v_cat_name, v_next_sort, true)
    RETURNING id INTO v_cat_id;
  ELSE
    UPDATE public.product_categories
    SET active = true,
        updated_at = now()
    WHERE id = v_cat_id
      AND tenant_id = p_tenant_id
      AND active = false;
  END IF;

  IF p_product_id IS NULL THEN
    v_created := true;
    INSERT INTO public.products (
      tenant_id,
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
      units_per_package
    ) VALUES (
      p_tenant_id,
      left(btrim(p_name), 80),
      v_cat_name,
      v_unit_price,
      v_cost_price,
      false,
      coalesce(p_active, true),
      v_track_stock,
      p_expiry_date,
      coalesce(p_image_url, ''),
      coalesce(p_image_path, ''),
      left(btrim(coalesce(p_description, '')), 400),
      NULLIF(left(btrim(coalesce(p_internal_code, '')), 40), ''),
      left(btrim(coalesce(p_brand, '')), 80),
      left(btrim(coalesce(p_notes, '')), 400),
      NULLIF(regexp_replace(btrim(coalesce(p_barcode, '')), '\s+', '', 'g'), ''),
      p_volume_value,
      NULLIF(lower(btrim(coalesce(p_volume_unit, ''))), ''),
      v_clean_sale_unit,
      v_clean_pkg_type,
      v_units_per_pkg
    )
    RETURNING * INTO v_prod;

    v_prod_id := v_prod.id;

    -- Estoque inicial somente na criacao quando track_stock = true
    IF v_track_stock THEN
      v_init_input := round(greatest(0, coalesce(p_initial_stock, 0)), 3);
      v_init_factor := round(greatest(0.001, coalesce(p_initial_stock_unit_factor, 1)), 3);
      v_init_base := round(v_init_input * v_init_factor, 3);
      v_init_unit_label := left(
        coalesce(nullif(btrim(coalesce(p_initial_stock_unit_label, '')), ''), v_clean_sale_unit, 'unidade'),
        60
      );

      INSERT INTO public.inventory_balances (
        tenant_id,
        product_id,
        available_qty,
        reserved_qty,
        min_stock_qty,
        average_unit_cost,
        last_cost_price,
        allow_negative_stock
      ) VALUES (
        p_tenant_id,
        v_prod_id,
        v_init_base,
        0,
        v_min_stock,
        v_cost_price,
        v_cost_price,
        v_allow_neg
      )
      ON CONFLICT (tenant_id, product_id) DO NOTHING;

      IF v_init_base > 0 THEN
        v_mov_key := left('init:' || v_prod_id::text || ':' || coalesce(v_idem, 'create'), 160);
        SELECT * INTO v_existing_mov
        FROM public.inventory_movements im
        WHERE im.tenant_id = p_tenant_id
          AND im.idempotency_key = v_mov_key
        LIMIT 1;

        IF NOT FOUND THEN
          INSERT INTO public.inventory_movements (
            tenant_id,
            product_id,
            movement_type,
            direction,
            input_quantity,
            input_unit,
            conversion_factor_used,
            base_quantity,
            previous_balance,
            new_balance,
            unit_cost,
            total_cost,
            previous_avg_cost,
            new_avg_cost,
            reason,
            notes,
            origin_type,
            origin_id,
            supplier_id,
            packaging_conversion_id,
            idempotency_key,
            actor_user_id,
            actor_email
          ) VALUES (
            p_tenant_id,
            v_prod_id,
            'initial_stock',
            'in',
            v_init_input,
            v_init_unit_label,
            v_init_factor,
            v_init_base,
            0,
            v_init_base,
            v_cost_price,
            round(v_init_base * v_cost_price, 2),
            v_cost_price,
            v_cost_price,
            left('Estoque inicial no cadastro integrado: ' || v_prod.name, 300),
            '',
            'initial_stock',
            v_prod_id,
            NULL,
            NULL,
            v_mov_key,
            v_uid,
            left(v_email, 160)
          )
          RETURNING id INTO v_mov_id;
        ELSE
          v_mov_id := v_existing_mov.id;
        END IF;
      END IF;
    END IF;
  ELSE
    -- Modo Edicao: NUNCA reseta ou sobrescreve inventory_balances.available_qty
    SELECT * INTO v_prod
    FROM public.products p
    WHERE p.id = p_product_id
      AND p.tenant_id = p_tenant_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto nao encontrado neste estabelecimento.';
    END IF;

    UPDATE public.products
    SET name = left(btrim(p_name), 80),
        category = v_cat_name,
        unit_price = v_unit_price,
        cost_price = v_cost_price,
        active = coalesce(p_active, active),
        track_stock = v_track_stock,
        expiry_date = p_expiry_date,
        image_url = coalesce(p_image_url, image_url),
        image_path = coalesce(p_image_path, image_path),
        description = left(btrim(coalesce(p_description, '')), 400),
        internal_code = NULLIF(left(btrim(coalesce(p_internal_code, '')), 40), ''),
        brand = left(btrim(coalesce(p_brand, '')), 80),
        notes = left(btrim(coalesce(p_notes, '')), 400),
        barcode = NULLIF(regexp_replace(btrim(coalesce(p_barcode, '')), '\s+', '', 'g'), ''),
        volume_value = p_volume_value,
        volume_unit = NULLIF(lower(btrim(coalesce(p_volume_unit, ''))), ''),
        sale_unit = v_clean_sale_unit,
        package_type = v_clean_pkg_type,
        units_per_package = v_units_per_pkg,
        updated_at = now()
    WHERE id = p_product_id
      AND tenant_id = p_tenant_id
    RETURNING * INTO v_prod;

    v_prod_id := v_prod.id;

    IF v_track_stock THEN
      SELECT * INTO v_bal
      FROM public.inventory_balances ib
      WHERE ib.tenant_id = p_tenant_id
        AND ib.product_id = v_prod_id
      FOR UPDATE;

      IF NOT FOUND THEN
        INSERT INTO public.inventory_balances (
          tenant_id, product_id, available_qty, reserved_qty,
          min_stock_qty, average_unit_cost, last_cost_price, allow_negative_stock
        ) VALUES (
          p_tenant_id, v_prod_id, 0, 0,
          v_min_stock, v_cost_price, v_cost_price, v_allow_neg
        );
      ELSE
        UPDATE public.inventory_balances
        SET min_stock_qty = CASE WHEN p_min_stock_qty IS NOT NULL THEN v_min_stock ELSE min_stock_qty END,
            allow_negative_stock = CASE WHEN p_allow_negative_stock IS NOT NULL THEN v_allow_neg ELSE allow_negative_stock END,
            average_unit_cost = CASE WHEN coalesce(average_unit_cost, 0) = 0 AND v_cost_price > 0 THEN v_cost_price ELSE average_unit_cost END,
            last_cost_price = CASE WHEN coalesce(last_cost_price, 0) = 0 AND v_cost_price > 0 THEN v_cost_price ELSE last_cost_price END,
            updated_at = now()
        WHERE id = v_bal.id;
      END IF;
    END IF;
  END IF;

  -- Conversao de embalagem opcional (ex: Caixa c/ 12, Carteira c/ 20)
  IF v_pkg_label IS NOT NULL AND p_packaging_factor IS NOT NULL AND p_packaging_factor > 0 THEN
    v_pkg_factor := round(least(10000, greatest(0.001, p_packaging_factor)), 3);
    v_pkg_sale_price := CASE
      WHEN p_packaging_sale_price IS NOT NULL AND p_packaging_sale_price >= 0
        THEN round(least(100000, p_packaging_sale_price), 2)
      ELSE NULL
    END;

    INSERT INTO public.inventory_packaging_conversions (
      tenant_id,
      product_id,
      package_label,
      package_type,
      factor_to_base,
      sale_price,
      is_default_purchase,
      active
    ) VALUES (
      p_tenant_id,
      v_prod_id,
      v_pkg_label,
      v_pkg_conv_type,
      v_pkg_factor,
      v_pkg_sale_price,
      coalesce(p_packaging_is_default_purchase, true),
      true
    )
    ON CONFLICT (tenant_id, product_id, lower(btrim(package_label)))
    DO UPDATE SET
      package_type = EXCLUDED.package_type,
      factor_to_base = EXCLUDED.factor_to_base,
      sale_price = coalesce(EXCLUDED.sale_price, public.inventory_packaging_conversions.sale_price),
      is_default_purchase = EXCLUDED.is_default_purchase,
      active = true,
      updated_at = now();
  END IF;

  -- Vinculo opcional com fornecedor do mesmo tenant
  IF p_supplier_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.suppliers s
      WHERE s.id = p_supplier_id AND s.tenant_id = p_tenant_id
    ) THEN
      RAISE EXCEPTION 'Fornecedor selecionado nao pertence a este estabelecimento.';
    END IF;

    INSERT INTO public.product_suppliers (
      tenant_id, product_id, supplier_id, last_cost_price, is_preferred
    ) VALUES (
      p_tenant_id, v_prod_id, p_supplier_id, v_cost_price, true
    )
    ON CONFLICT (tenant_id, product_id, supplier_id)
    DO UPDATE SET
      last_cost_price = CASE WHEN EXCLUDED.last_cost_price > 0 THEN EXCLUDED.last_cost_price ELSE public.product_suppliers.last_cost_price END,
      is_preferred = true,
      updated_at = now();
  END IF;

  RETURN jsonb_build_object(
    'productId', v_prod_id,
    'categoryId', v_cat_id,
    'created', v_created,
    'trackStock', v_track_stock,
    'initialStockApplied', v_init_base,
    'movementId', v_mov_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adega_upsert_integrated_product(
  uuid, uuid, text, text, numeric, numeric, text, text, integer, boolean, boolean,
  text, text, text, text, numeric, text, date, text, text, text,
  numeric, numeric, text, numeric, boolean,
  text, text, numeric, numeric, boolean, uuid, text
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.adega_upsert_integrated_product(
  uuid, uuid, text, text, numeric, numeric, text, text, integer, boolean, boolean,
  text, text, text, text, numeric, text, date, text, text, text,
  numeric, numeric, text, numeric, boolean,
  text, text, numeric, numeric, boolean, uuid, text
) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4) Reordenacao de categorias no Cardapio Digital (Adega)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adega_reorder_product_categories(
  p_tenant_id uuid,
  p_ordered_ids uuid[]
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_item RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sessao autenticada obrigatoria.';
  END IF;

  IF NOT public.has_active_tenant_access(p_tenant_id)
     OR NOT public.has_tenant_role(p_tenant_id, ARRAY['owner', 'admin', 'manager'])
  THEN
    RAISE EXCEPTION 'Permissao insuficiente para reordenar categorias.';
  END IF;

  IF NOT public.is_adega_tenant(p_tenant_id) THEN
    RAISE EXCEPTION 'Reordenacao via RPC disponivel apenas para o segmento Adega.';
  END IF;

  IF p_ordered_ids IS NULL OR coalesce(array_length(p_ordered_ids, 1), 0) = 0 THEN
    RETURN true;
  END IF;

  FOR v_item IN
    SELECT cat_id, ord::integer - 1 AS new_sort
    FROM unnest(p_ordered_ids) WITH ORDINALITY AS t(cat_id, ord)
  LOOP
    UPDATE public.product_categories
    SET sort_order = v_item.new_sort,
        updated_at = now()
    WHERE id = v_item.cat_id
      AND tenant_id = p_tenant_id;
  END LOOP;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.adega_reorder_product_categories(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adega_reorder_product_categories(uuid, uuid[]) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5) Atualizar get_public_digital_menu para expor trackStock e respeitar
--    produtos sem controle de estoque (inclusive em combos) + Cigarros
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

-- ----------------------------------------------------------------------------
-- 6) Atualizar combo_check_availability e combo_consume_components para
--    suportar componentes com track_stock = false ("Nao controlar estoque")
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.combo_check_availability(
  p_tenant_id uuid,
  p_combo_id uuid,
  p_combo_quantity numeric DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_qty numeric(14, 3) := round(coalesce(p_combo_quantity, 1), 3);
  v_combo record;
  v_comp record;
  v_available_qty numeric(14, 3);
  v_required_base numeric(14, 3);
  v_allow_negative boolean;
  v_track_stock boolean;
  v_possible_for_item integer;
  v_max_producible integer := NULL;
  v_all_available boolean := true;
  v_limiting_id uuid := NULL;
  v_limiting_name text := NULL;
  v_details jsonb := '[]'::jsonb;
  v_comp_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sessao autenticada obrigatoria.';
  END IF;
  IF NOT public.has_active_tenant_access(p_tenant_id) THEN
    RAISE EXCEPTION 'Acesso negado para este estabelecimento.';
  END IF;
  IF NOT public.is_adega_tenant(p_tenant_id) THEN
    RAISE EXCEPTION 'Verificacao de estoque para combos disponivel apenas no segmento Adega.';
  END IF;
  IF v_qty <= 0 OR v_qty > 10000 THEN
    RAISE EXCEPTION 'Quantidade de combos para verificacao deve ser maior que zero.';
  END IF;

  SELECT * INTO v_combo
  FROM public.combos c
  WHERE c.id = p_combo_id AND c.tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Combo nao encontrado neste estabelecimento.';
  END IF;

  FOR v_comp IN
    SELECT
      cc.product_id,
      p.name AS product_name,
      coalesce(p.track_stock, true) AS track_stock,
      cc.base_quantity,
      cc.unit_label,
      coalesce(ib.available_qty, 0) AS current_available,
      coalesce(ib.allow_negative_stock, false) AS allow_negative
    FROM public.combo_components cc
    JOIN public.products p
      ON p.id = cc.product_id AND p.tenant_id = cc.tenant_id
    LEFT JOIN public.inventory_balances ib
      ON ib.tenant_id = cc.tenant_id AND ib.product_id = cc.product_id
    WHERE cc.tenant_id = p_tenant_id
      AND cc.combo_id = p_combo_id
    ORDER BY cc.sort_order ASC, p.name ASC
  LOOP
    v_comp_count := v_comp_count + 1;
    v_track_stock := coalesce(v_comp.track_stock, true);
    v_available_qty := round(v_comp.current_available, 3);
    v_required_base := round(v_comp.base_quantity * v_qty, 3);
    v_allow_negative := coalesce(v_comp.allow_negative, false);

    IF v_track_stock AND NOT v_allow_negative THEN
      v_possible_for_item := greatest(0, floor(v_available_qty / v_comp.base_quantity)::integer);
      IF v_max_producible IS NULL OR v_possible_for_item < v_max_producible THEN
        v_max_producible := v_possible_for_item;
        v_limiting_id := v_comp.product_id;
        v_limiting_name := v_comp.product_name;
      END IF;
      IF v_available_qty < v_required_base THEN
        v_all_available := false;
      END IF;
    END IF;

    v_details := v_details || jsonb_build_array(
      jsonb_build_object(
        'productId', v_comp.product_id,
        'productName', v_comp.product_name,
        'trackStock', v_track_stock,
        'requiredPerComboBase', v_comp.base_quantity,
        'requiredTotalBase', v_required_base,
        'availableQty', v_available_qty,
        'allowNegativeStock', v_allow_negative,
        'sufficient', (NOT v_track_stock OR v_allow_negative OR v_available_qty >= v_required_base),
        'maxCombosFromComponent', CASE WHEN (NOT v_track_stock OR v_allow_negative) THEN NULL ELSE greatest(0, floor(v_available_qty / v_comp.base_quantity)::integer) END
      )
    );
  END LOOP;

  IF v_comp_count = 0 THEN
    v_all_available := false;
    v_max_producible := 0;
  END IF;

  RETURN jsonb_build_object(
    'comboId', v_combo.id,
    'comboName', v_combo.name,
    'requestedQuantity', v_qty,
    'available', v_all_available,
    'maxProducibleQty', v_max_producible,
    'limitingProductId', v_limiting_id,
    'limitingProductName', v_limiting_name,
    'components', v_details
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.combo_consume_components(
  p_tenant_id uuid,
  p_combo_id uuid,
  p_combo_quantity numeric DEFAULT 1,
  p_origin_type text DEFAULT 'combo_consumption',
  p_origin_id uuid DEFAULT NULL,
  p_notes text DEFAULT '',
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt()->>'email', ''));
  v_qty numeric(14, 3) := round(coalesce(p_combo_quantity, 1), 3);
  v_origin text := lower(btrim(coalesce(p_origin_type, 'combo_consumption')));
  v_clean_notes text := left(btrim(coalesce(p_notes, '')), 600);
  v_key text := left(btrim(coalesce(p_idempotency_key, '')), 120);
  v_combo record;
  v_existing record;
  v_comp record;
  v_bal record;
  v_comp_count integer := 0;
  v_deduct_base numeric(14, 3);
  v_deduct_input numeric(14, 3);
  v_prev_qty numeric(14, 3);
  v_next_qty numeric(14, 3);
  v_unit_cost numeric(12, 4);
  v_line_cost numeric(14, 2);
  v_total_cost numeric(14, 2) := 0;
  v_consumption_id uuid;
  v_mov_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sessao autenticada obrigatoria.';
  END IF;
  IF NOT public.has_active_tenant_access(p_tenant_id) THEN
    RAISE EXCEPTION 'Acesso negado ou assinatura inativa para este estabelecimento.';
  END IF;
  IF NOT public.has_tenant_role(p_tenant_id, ARRAY['owner', 'admin', 'manager', 'staff']) THEN
    RAISE EXCEPTION 'Permissao insuficiente para baixar estoque de combos.';
  END IF;
  IF NOT public.is_adega_tenant(p_tenant_id) THEN
    RAISE EXCEPTION 'Baixa integrada de combos disponivel apenas para estabelecimentos do segmento Adega.';
  END IF;
  IF v_qty <= 0 OR v_qty > 10000 THEN
    RAISE EXCEPTION 'Quantidade de combos para consumo deve ser maior que zero.';
  END IF;
  IF v_origin NOT IN ('combo_consumption', 'sale', 'online_order') THEN
    RAISE EXCEPTION 'Origem invalida para consumo de combo.';
  END IF;

  IF char_length(v_key) < 8 THEN
    RAISE EXCEPTION 'Chave de idempotencia obrigatoria (minimo de 8 caracteres) para consumir combo.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    hashtext('combo_consume:' || p_tenant_id::text || ':' || v_key)
  );

  SELECT * INTO v_existing
  FROM public.combo_consumptions cc
  WHERE cc.tenant_id = p_tenant_id
    AND cc.idempotency_key = v_key;

  IF FOUND THEN
    IF v_existing.combo_id IS DISTINCT FROM p_combo_id
       OR v_existing.combo_quantity IS DISTINCT FROM v_qty
       OR v_existing.origin_type IS DISTINCT FROM v_origin
       OR v_existing.origin_id IS DISTINCT FROM p_origin_id THEN
      RAISE EXCEPTION 'Chave de idempotencia ja utilizada com dados diferentes. Gere uma nova chave para esta operacao.';
    END IF;
    RETURN jsonb_build_object(
      'consumptionId', v_existing.id,
      'comboId', v_existing.combo_id,
      'comboQuantity', v_existing.combo_quantity,
      'totalCost', v_existing.total_cost_snapshot,
      'idempotentReplay', true
    );
  END IF;

  SELECT * INTO v_combo
  FROM public.combos c
  WHERE c.id = p_combo_id AND c.tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Combo nao encontrado neste estabelecimento.';
  END IF;

  -- Fase 1: Validar componentes com track_stock = true em ordem deterministica
  FOR v_comp IN
    SELECT
      cc.*,
      p.name AS product_name,
      p.cost_price AS product_cost_price,
      coalesce(p.track_stock, true) AS track_stock
    FROM public.combo_components cc
    JOIN public.products p
      ON p.id = cc.product_id AND p.tenant_id = cc.tenant_id
    WHERE cc.tenant_id = p_tenant_id
      AND cc.combo_id = p_combo_id
    ORDER BY cc.product_id ASC
  LOOP
    v_comp_count := v_comp_count + 1;
    v_deduct_base := round(v_comp.base_quantity * v_qty, 3);

    IF NOT v_comp.track_stock THEN
      v_unit_cost := round(greatest(0, coalesce(v_comp.unit_cost_snapshot, v_comp.product_cost_price, 0)), 4);
      v_total_cost := round(v_total_cost + round(v_deduct_base * v_unit_cost, 2), 2);
      CONTINUE;
    END IF;

    INSERT INTO public.inventory_balances (
      tenant_id, product_id, available_qty, average_unit_cost, last_cost_price
    ) VALUES (
      p_tenant_id, v_comp.product_id, 0, coalesce(v_comp.product_cost_price, 0), coalesce(v_comp.product_cost_price, 0)
    )
    ON CONFLICT (tenant_id, product_id) DO NOTHING;

    SELECT * INTO v_bal
    FROM public.inventory_balances ib
    WHERE ib.tenant_id = p_tenant_id
      AND ib.product_id = v_comp.product_id
    FOR UPDATE;

    v_prev_qty := round(v_bal.available_qty, 3);
    v_next_qty := round(v_prev_qty - v_deduct_base, 3);

    IF v_next_qty < 0 AND NOT coalesce(v_bal.allow_negative_stock, false) THEN
      RAISE EXCEPTION 'Estoque insuficiente para "%" ao consumir o combo "%" (disponivel: %, necessario: %).',
        v_comp.product_name, v_combo.name, v_prev_qty, v_deduct_base;
    END IF;

    v_unit_cost := round(greatest(0, coalesce(NULLIF(v_bal.average_unit_cost, 0), v_comp.unit_cost_snapshot, v_comp.product_cost_price, 0)), 4);
    v_total_cost := round(v_total_cost + round(v_deduct_base * v_unit_cost, 2), 2);
  END LOOP;

  IF v_comp_count = 0 THEN
    RAISE EXCEPTION 'Este combo nao possui componentes configurados para baixa de estoque.';
  END IF;

  INSERT INTO public.combo_consumptions (
    tenant_id, combo_id, combo_name_snapshot, combo_quantity,
    sale_price_snapshot, total_cost_snapshot, origin_type, origin_id,
    notes, idempotency_key, actor_user_id, actor_email
  ) VALUES (
    p_tenant_id, v_combo.id, left(v_combo.name, 120), v_qty,
    round(coalesce(v_combo.sale_price, 0), 2), v_total_cost, v_origin, p_origin_id,
    v_clean_notes, v_key, v_uid, left(v_email, 160)
  )
  RETURNING id INTO v_consumption_id;

  -- Fase 2: Deduz somente componentes com track_stock = true
  FOR v_comp IN
    SELECT
      cc.*,
      p.name AS product_name,
      p.cost_price AS product_cost_price,
      coalesce(p.track_stock, true) AS track_stock
    FROM public.combo_components cc
    JOIN public.products p
      ON p.id = cc.product_id AND p.tenant_id = cc.tenant_id
    WHERE cc.tenant_id = p_tenant_id
      AND cc.combo_id = p_combo_id
      AND coalesce(p.track_stock, true) = true
    ORDER BY cc.product_id ASC
  LOOP
    SELECT * INTO v_bal
    FROM public.inventory_balances ib
    WHERE ib.tenant_id = p_tenant_id
      AND ib.product_id = v_comp.product_id
    FOR UPDATE;

    v_deduct_input := round(v_comp.quantity * v_qty, 3);
    v_deduct_base := round(v_comp.base_quantity * v_qty, 3);
    v_prev_qty := round(v_bal.available_qty, 3);
    v_next_qty := round(v_prev_qty - v_deduct_base, 3);
    v_unit_cost := round(greatest(0, coalesce(NULLIF(v_bal.average_unit_cost, 0), v_comp.unit_cost_snapshot, v_comp.product_cost_price, 0)), 4);
    v_line_cost := round(v_deduct_base * v_unit_cost, 2);

    UPDATE public.inventory_balances
    SET available_qty = v_next_qty,
        updated_at = now()
    WHERE id = v_bal.id;

    INSERT INTO public.inventory_movements (
      tenant_id, product_id, movement_type, direction,
      input_quantity, input_unit, conversion_factor_used, base_quantity,
      previous_balance, new_balance, unit_cost, total_cost,
      previous_avg_cost, new_avg_cost, reason, notes,
      origin_type, origin_id, packaging_conversion_id,
      idempotency_key, actor_user_id, actor_email
    ) VALUES (
      p_tenant_id, v_comp.product_id, 'combo_consumption', 'out',
      v_deduct_input, v_comp.unit_label, v_comp.conversion_factor, v_deduct_base,
      v_prev_qty, v_next_qty, v_unit_cost, v_line_cost,
      v_bal.average_unit_cost, v_bal.average_unit_cost,
      left('Consumo de combo: ' || v_combo.name || ' (' || trim(to_char(v_qty, 'FM999999990.###')) || 'x)', 300),
      v_clean_notes, v_origin, coalesce(p_origin_id, v_consumption_id), v_comp.packaging_conversion_id,
      left(v_key || ':' || v_comp.product_id::text, 160), v_uid, left(v_email, 160)
    )
    RETURNING id INTO v_mov_id;

    INSERT INTO public.combo_consumption_items (
      tenant_id, consumption_id, product_id, product_name_snapshot,
      component_qty_per_combo, unit_label, conversion_factor,
      base_qty_per_combo, total_base_qty_deducted,
      unit_cost_snapshot, total_cost_snapshot, movement_id
    ) VALUES (
      p_tenant_id, v_consumption_id, v_comp.product_id, left(v_comp.product_name, 120),
      v_comp.quantity, v_comp.unit_label, v_comp.conversion_factor,
      v_comp.base_quantity, v_deduct_base,
      v_unit_cost, v_line_cost, v_mov_id
    );
  END LOOP;

  RETURN jsonb_build_object(
    'consumptionId', v_consumption_id,
    'comboId', v_combo.id,
    'comboQuantity', v_qty,
    'totalCost', v_total_cost,
    'idempotentReplay', false
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7) Atualizar _adega_deduct_sale_inventory, adega_create_sale,
--    create_public_online_order e transition_online_order_status para
--    ignorar movimentacao/validacao quando product.track_stock = false
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._adega_deduct_sale_inventory(
  p_tenant_id uuid,
  p_sale_id uuid,
  p_resolved_lines jsonb,
  p_origin_type text,
  p_actor_user_id uuid,
  p_actor_email text,
  p_base_idempotency_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_agg RECORD;
  v_bal public.inventory_balances%ROWTYPE;
  v_prod_track boolean := true;
  v_avail numeric(14, 3);
  v_next numeric(14, 3);
  v_line jsonb;
  v_line_idx integer := 0;
  v_kind text;
  v_ref_id uuid;
  v_line_qty numeric(14, 3);
  v_pkg_id uuid;
  v_factor numeric(12, 3);
  v_unit_label text;
  v_line_name text;
  v_base_qty numeric(14, 3);
  v_unit_cost numeric(12, 4);
  v_line_cost numeric(14, 2);
  v_mov_id uuid;
  v_cons_id uuid;
  v_comp jsonb;
  v_comp_prod_id uuid;
  v_comp_qty_per_unit numeric(14, 3);
  v_comp_factor numeric(12, 3);
  v_comp_base_qty numeric(14, 3);
  v_comp_pkg_id uuid;
  v_comp_unit_label text;
  v_comp_name text;
  v_combo_price numeric(12, 2);
  v_combo_cost_total numeric(14, 2);
  v_combo_has_tracked boolean;
  v_mov_key text;
  v_any_deducted boolean := false;
BEGIN
  IF jsonb_typeof(p_resolved_lines) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_resolved_lines) = 0
  THEN
    RAISE EXCEPTION 'Nenhum item informado para baixa de estoque.';
  END IF;

  -- Passo A: Validar demanda agregada somente dos produtos com track_stock = true
  FOR v_agg IN
    WITH demands AS (
      SELECT
        (l->>'refId')::uuid AS product_id,
        coalesce((l->>'name')::text, 'Produto') AS product_name,
        round((l->>'baseQuantity')::numeric, 3) AS req_base
      FROM jsonb_array_elements(p_resolved_lines) AS l
      WHERE (l->>'kind') = 'product'
      UNION ALL
      SELECT
        (c->>'productId')::uuid AS product_id,
        coalesce((c->>'productName')::text, 'Produto') AS product_name,
        round((c->>'baseQuantity')::numeric, 3) AS req_base
      FROM jsonb_array_elements(p_resolved_lines) AS l,
           jsonb_array_elements(coalesce(l->'components', '[]'::jsonb)) AS c
      WHERE (l->>'kind') = 'combo'
    ),
    grouped AS (
      SELECT
        d.product_id,
        max(d.product_name) AS product_name,
        round(sum(d.req_base), 3) AS total_required
      FROM demands d
      JOIN public.products p
        ON p.id = d.product_id
       AND p.tenant_id = p_tenant_id
      WHERE coalesce(p.track_stock, true) = true
      GROUP BY d.product_id
      ORDER BY d.product_id ASC
    )
    SELECT * FROM grouped
  LOOP
    INSERT INTO public.inventory_balances (
      tenant_id, product_id, available_qty, reserved_qty, min_stock_qty,
      average_unit_cost, last_cost_price, allow_negative_stock
    )
    SELECT
      p_tenant_id, p.id, 0, 0, 0,
      coalesce(p.cost_price, 0), coalesce(p.cost_price, 0), false
    FROM public.products p
    WHERE p.id = v_agg.product_id
      AND p.tenant_id = p_tenant_id
    ON CONFLICT (tenant_id, product_id) DO NOTHING;

    SELECT *
    INTO v_bal
    FROM public.inventory_balances ib
    WHERE ib.tenant_id = p_tenant_id
      AND ib.product_id = v_agg.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto nao encontrado no estoque deste estabelecimento.';
    END IF;

    v_avail := round(coalesce(v_bal.available_qty, 0), 3);
    IF v_avail - v_agg.total_required < 0 AND NOT coalesce(v_bal.allow_negative_stock, false) THEN
      RAISE EXCEPTION 'Estoque insuficiente para "%" (disponivel: %, necessario no pedido: %).',
        v_agg.product_name, v_avail, v_agg.total_required;
    END IF;
  END LOOP;

  -- Passo B: Efetuar baixas apenas para itens/componentes com track_stock = true
  v_line_idx := 0;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_resolved_lines) LOOP
    v_kind := v_line->>'kind';
    v_ref_id := (v_line->>'refId')::uuid;
    v_line_qty := round((v_line->>'quantity')::numeric, 3);
    v_line_name := coalesce(v_line->>'name', 'Item');

    IF v_kind = 'product' THEN
      SELECT coalesce(p.track_stock, true)
      INTO v_prod_track
      FROM public.products p
      WHERE p.id = v_ref_id AND p.tenant_id = p_tenant_id;

      IF coalesce(v_prod_track, true) = true THEN
        v_pkg_id := CASE
          WHEN nullif(v_line->>'packagingConversionId', '') IS NOT NULL
            THEN (v_line->>'packagingConversionId')::uuid
          ELSE NULL
        END;
        v_factor := round(greatest(0.001, (v_line->>'conversionFactor')::numeric), 3);
        v_unit_label := left(coalesce(nullif(btrim(v_line->>'unitLabel'), ''), 'unidade'), 60);
        v_base_qty := round((v_line->>'baseQuantity')::numeric, 3);

        SELECT *
        INTO v_bal
        FROM public.inventory_balances ib
        WHERE ib.tenant_id = p_tenant_id
          AND ib.product_id = v_ref_id
        FOR UPDATE;

        v_avail := round(coalesce(v_bal.available_qty, 0), 3);
        v_next := round(v_avail - v_base_qty, 3);

        SELECT round(coalesce(
          CASE WHEN coalesce(v_bal.average_unit_cost, 0) > 0 THEN v_bal.average_unit_cost
               ELSE p.cost_price END, 0
        ), 4)
        INTO v_unit_cost
        FROM public.products p
        WHERE p.id = v_ref_id AND p.tenant_id = p_tenant_id;

        v_unit_cost := coalesce(v_unit_cost, 0);
        v_line_cost := round(v_base_qty * v_unit_cost, 2);

        UPDATE public.inventory_balances
        SET available_qty = v_next,
            updated_at = now()
        WHERE id = v_bal.id;

        v_mov_key := left(p_base_idempotency_key || ':p:' || v_line_idx::text || ':' || v_ref_id::text, 160);

        INSERT INTO public.inventory_movements (
          tenant_id, product_id, movement_type, direction,
          input_quantity, input_unit, conversion_factor_used, base_quantity,
          previous_balance, new_balance, unit_cost, total_cost,
          previous_avg_cost, new_avg_cost, reason, notes,
          origin_type, origin_id, supplier_id, packaging_conversion_id,
          idempotency_key, actor_user_id, actor_email
        ) VALUES (
          p_tenant_id, v_ref_id, 'sale_exit', 'out',
          v_line_qty, v_unit_label, v_factor, v_base_qty,
          v_avail, v_next, v_unit_cost, v_line_cost,
          coalesce(v_bal.average_unit_cost, v_unit_cost),
          coalesce(v_bal.average_unit_cost, v_unit_cost),
          left('Saida por venda (' || v_line_qty::text || ' ' || v_unit_label || '): ' || v_line_name, 300),
          '',
          p_origin_type, p_sale_id, NULL, v_pkg_id,
          v_mov_key, p_actor_user_id, left(coalesce(p_actor_email, ''), 160)
        )
        RETURNING id INTO v_mov_id;

        INSERT INTO public.sale_inventory_allocations (
          tenant_id, sale_id, line_index, source_kind, product_id, combo_id,
          packaging_conversion_id, product_name_snapshot, unit_label_snapshot,
          conversion_factor_snapshot, input_quantity, base_quantity,
          unit_cost_snapshot, total_cost_snapshot, movement_id, consumption_id
        ) VALUES (
          p_tenant_id, p_sale_id, v_line_idx, 'product', v_ref_id, NULL,
          v_pkg_id, left(v_line_name, 120), v_unit_label,
          v_factor, v_line_qty, v_base_qty,
          v_unit_cost, v_line_cost, v_mov_id, NULL
        );

        v_any_deducted := true;
      END IF;

    ELSIF v_kind = 'combo' THEN
      SELECT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(coalesce(v_line->'components', '[]'::jsonb)) AS c
        JOIN public.products p
          ON p.id = (c->>'productId')::uuid AND p.tenant_id = p_tenant_id
        WHERE coalesce(p.track_stock, true) = true
      ) INTO v_combo_has_tracked;

      IF v_combo_has_tracked THEN
        v_combo_price := round(coalesce((v_line->>'unitPrice')::numeric, 0), 2);
        SELECT round(coalesce(sum(
          round((c->>'baseQuantity')::numeric, 3) * round(coalesce(
            CASE WHEN coalesce(ib.average_unit_cost, 0) > 0 THEN ib.average_unit_cost
                 ELSE p.cost_price END, 0
          ), 4)
        ), 0), 2)
        INTO v_combo_cost_total
        FROM jsonb_array_elements(coalesce(v_line->'components', '[]'::jsonb)) AS c
        JOIN public.products p
          ON p.id = (c->>'productId')::uuid AND p.tenant_id = p_tenant_id
        LEFT JOIN public.inventory_balances ib
          ON ib.tenant_id = p_tenant_id AND ib.product_id = p.id
        WHERE coalesce(p.track_stock, true) = true;

        v_combo_cost_total := coalesce(v_combo_cost_total, 0);

        INSERT INTO public.combo_consumptions (
          tenant_id, combo_id, combo_name_snapshot, combo_quantity,
          sale_price_snapshot, total_cost_snapshot, origin_type, origin_id,
          notes, idempotency_key, actor_user_id, actor_email
        ) VALUES (
          p_tenant_id, v_ref_id, left(v_line_name, 120), v_line_qty,
          v_combo_price, v_combo_cost_total,
          CASE WHEN p_origin_type = 'online_order' THEN 'online_order' ELSE 'sale' END,
          p_sale_id, 'Baixa automatica integrada a venda',
          left(p_base_idempotency_key || ':c:' || v_line_idx::text || ':' || v_ref_id::text, 160),
          p_actor_user_id, left(coalesce(p_actor_email, ''), 160)
        )
        RETURNING id INTO v_cons_id;

        FOR v_comp IN
          SELECT c.value
          FROM jsonb_array_elements(coalesce(v_line->'components', '[]'::jsonb)) AS c
          JOIN public.products p
            ON p.id = (c.value->>'productId')::uuid AND p.tenant_id = p_tenant_id
          WHERE coalesce(p.track_stock, true) = true
          ORDER BY (c.value->>'productId') ASC
        LOOP
          v_comp_prod_id := (v_comp->>'productId')::uuid;
          v_comp_name := coalesce(v_comp->>'productName', 'Produto');
          v_comp_qty_per_unit := round(greatest(0.001, coalesce((v_comp->>'quantityPerUnit')::numeric, 1)), 3);
          v_comp_factor := round(greatest(0.001, coalesce((v_comp->>'conversionFactor')::numeric, 1)), 3);
          v_comp_base_qty := round((v_comp->>'baseQuantity')::numeric, 3);
          v_comp_unit_label := left(coalesce(nullif(btrim(v_comp->>'unitLabel'), ''), 'unidade'), 60);
          v_comp_pkg_id := CASE
            WHEN nullif(v_comp->>'packagingConversionId', '') IS NOT NULL
              THEN (v_comp->>'packagingConversionId')::uuid
            ELSE NULL
          END;

          SELECT *
          INTO v_bal
          FROM public.inventory_balances ib
          WHERE ib.tenant_id = p_tenant_id
            AND ib.product_id = v_comp_prod_id
          FOR UPDATE;

          v_avail := round(coalesce(v_bal.available_qty, 0), 3);
          v_next := round(v_avail - v_comp_base_qty, 3);

          SELECT round(coalesce(
            CASE WHEN coalesce(v_bal.average_unit_cost, 0) > 0 THEN v_bal.average_unit_cost
                 ELSE p.cost_price END, 0
          ), 4)
          INTO v_unit_cost
          FROM public.products p
          WHERE p.id = v_comp_prod_id AND p.tenant_id = p_tenant_id;

          v_unit_cost := coalesce(v_unit_cost, 0);
          v_line_cost := round(v_comp_base_qty * v_unit_cost, 2);

          UPDATE public.inventory_balances
          SET available_qty = v_next,
              updated_at = now()
          WHERE id = v_bal.id;

          v_mov_key := left(
            p_base_idempotency_key || ':cc:' || v_line_idx::text || ':' || v_comp_prod_id::text,
            160
          );

          INSERT INTO public.inventory_movements (
            tenant_id, product_id, movement_type, direction,
            input_quantity, input_unit, conversion_factor_used, base_quantity,
            previous_balance, new_balance, unit_cost, total_cost,
            previous_avg_cost, new_avg_cost, reason, notes,
            origin_type, origin_id, supplier_id, packaging_conversion_id,
            idempotency_key, actor_user_id, actor_email
          ) VALUES (
            p_tenant_id, v_comp_prod_id, 'combo_consumption', 'out',
            round(v_comp_qty_per_unit * v_line_qty, 3),
            v_comp_unit_label, v_comp_factor, v_comp_base_qty,
            v_avail, v_next, v_unit_cost, v_line_cost,
            coalesce(v_bal.average_unit_cost, v_unit_cost),
            coalesce(v_bal.average_unit_cost, v_unit_cost),
            left('Consumo de combo na venda (' || v_line_qty::text || 'x): ' || v_line_name, 300),
            '', p_origin_type, p_sale_id, NULL, v_comp_pkg_id,
            v_mov_key, p_actor_user_id, left(coalesce(p_actor_email, ''), 160)
          )
          RETURNING id INTO v_mov_id;

          INSERT INTO public.combo_consumption_items (
            tenant_id, consumption_id, product_id, product_name_snapshot,
            component_qty_per_combo, unit_label, conversion_factor,
            base_qty_per_combo, total_base_qty_deducted,
            unit_cost_snapshot, total_cost_snapshot, movement_id
          ) VALUES (
            p_tenant_id, v_cons_id, v_comp_prod_id, left(v_comp_name, 120),
            v_comp_qty_per_unit, v_comp_unit_label, v_comp_factor,
            round(v_comp_qty_per_unit * v_comp_factor, 3), v_comp_base_qty,
            v_unit_cost, v_line_cost, v_mov_id
          );

          INSERT INTO public.sale_inventory_allocations (
            tenant_id, sale_id, line_index, source_kind, product_id, combo_id,
            packaging_conversion_id, product_name_snapshot, unit_label_snapshot,
            conversion_factor_snapshot, input_quantity, base_quantity,
            unit_cost_snapshot, total_cost_snapshot, movement_id, consumption_id
          ) VALUES (
            p_tenant_id, p_sale_id, v_line_idx, 'combo_component', v_comp_prod_id, v_ref_id,
            v_comp_pkg_id, left(v_comp_name, 120), v_comp_unit_label,
            v_comp_factor, round(v_comp_qty_per_unit * v_line_qty, 3), v_comp_base_qty,
            v_unit_cost, v_line_cost, v_mov_id, v_cons_id
          );

          v_any_deducted := true;
        END LOOP;
      END IF;
    END IF;

    v_line_idx := v_line_idx + 1;
  END LOOP;

  -- Sincroniza flag stock_deducted exatamente com o que movimentou estoque
  UPDATE public.sales
  SET stock_deducted = v_any_deducted
  WHERE id = p_sale_id
    AND tenant_id = p_tenant_id;
END;
$$;

-- Helper interno: nunca deve ser invocavel diretamente pela API/publico.
-- As funcoes SECURITY DEFINER proprietarias continuam podendo chama-lo.
REVOKE ALL ON FUNCTION public._adega_deduct_sale_inventory(
  uuid, uuid, jsonb, text, uuid, text, text
) FROM PUBLIC, anon, authenticated, service_role;

-- Atualizar create_public_online_order para respeitar track_stock = false e manter Cigarros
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
        IF nullif(btrim(coalesce(v_item->>'packagingConversionId', '')), '') IS NOT NULL THEN
          BEGIN
            v_pkg_id := (v_item->>'packagingConversionId')::uuid;
          EXCEPTION WHEN OTHERS THEN
            RAISE EXCEPTION 'Embalagem selecionada invalida para "%".', v_name;
          END;
          v_conv_source := 'custom';
        END IF;

        IF v_conv_source = 'custom' OR v_pkg_id IS NOT NULL THEN
          SELECT *
          INTO v_pkg
          FROM public.inventory_packaging_conversions ipc
          WHERE ipc.id = v_pkg_id
            AND ipc.tenant_id = v_menu.tenant_id
            AND ipc.product_id = v_prod.id
            AND ipc.active = true;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'A embalagem selecionada para "%" nao esta mais disponivel.', v_name;
          END IF;
          v_factor := round(v_pkg.factor_to_base, 3);
          v_unit_label := v_pkg.package_label;
          v_conv_source := 'custom';
        ELSIF v_conv_source = 'product_package' THEN
          IF coalesce(v_prod.package_type, 'individual') = 'individual'
             OR coalesce(v_prod.units_per_package, 1) <= 1
          THEN
            RAISE EXCEPTION 'O produto "%" nao possui embalagem configurada.', v_name;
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

        IF coalesce(v_prod.track_stock, true) = true THEN
          v_demand_map := jsonb_set(
            v_demand_map,
            ARRAY[v_prod.id::text],
            to_jsonb(
              coalesce((v_demand_map->>v_prod.id::text)::numeric, 0) + v_base_qty
            ),
            true
          );
        END IF;
      ELSE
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
            coalesce(p.track_stock, true) AS track_stock,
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

          IF coalesce(v_comp_rec.track_stock, true) = true THEN
            v_demand_map := jsonb_set(
              v_demand_map,
              ARRAY[v_comp_rec.product_id::text],
              to_jsonb(
                coalesce((v_demand_map->>v_comp_rec.product_id::text)::numeric, 0)
                + round(v_comp_rec.base_quantity * v_qty, 3)
              ),
              true
            );
          END IF;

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

  -- Validar demanda agregada somente para itens com track_stock = true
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

      IF coalesce(v_prod.track_stock, true) = false THEN
        CONTINUE;
      END IF;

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
