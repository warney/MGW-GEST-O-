-- Permanent catalog deletion: remove dependent combos and directly related
-- operational/history records in one transaction, scoped to the active tenant.
create or replace function public.tenant_delete_catalog_item(
  p_tenant_id uuid,
  p_item_type text,
  p_item_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_name text;
  v_combo_ids uuid[] := '{}'::uuid[];
  v_order_ids uuid[] := '{}'::uuid[];
  v_sale_ids uuid[] := '{}'::uuid[];
  v_deleted jsonb := '{}'::jsonb;
  v_rows bigint := 0;
  v_total bigint := 0;
begin
  if auth.uid() is null then
    raise exception 'Autenticacao obrigatoria.';
  end if;
  if not public.has_tenant_role(p_tenant_id, array['owner','admin']) then
    raise exception 'Permissao insuficiente para gerenciar o catalogo.';
  end if;
  if p_item_type not in ('product','combo') then
    raise exception 'Tipo de item invalido.';
  end if;

  if p_item_type = 'product' then
    select name into v_name
      from public.products
     where id = p_item_id and tenant_id = p_tenant_id
     for update;
    if not found then raise exception 'Produto nao encontrado.'; end if;

    select coalesce(array_agg(distinct c.id), '{}'::uuid[])
      into v_combo_ids
      from public.combos c
      join public.combo_components cc on cc.combo_id = c.id
     where c.tenant_id = p_tenant_id
       and cc.tenant_id = p_tenant_id
       and cc.product_id = p_item_id;
  else
    select name into v_name
      from public.combos
     where id = p_item_id and tenant_id = p_tenant_id
     for update;
    if not found then raise exception 'Combo nao encontrado.'; end if;
    v_combo_ids := array[p_item_id];
  end if;

  -- Identify complete online orders that contain the product or one of its
  -- dependent combos. Their delivery, status, review and finance children
  -- are removed by the existing ON DELETE CASCADE relationships.
  select coalesce(array_agg(distinct oi.order_id), '{}'::uuid[])
    into v_order_ids
    from public.online_order_items oi
   where oi.tenant_id = p_tenant_id
     and (
       (p_item_type = 'product' and oi.item_kind = 'product' and oi.ref_id = p_item_id)
       or (oi.item_kind = 'combo' and oi.ref_id = any(v_combo_ids))
     );

  -- Include the sales generated from those online orders and any POS sale
  -- whose JSON snapshot contains the deleted product/combo or its components.
  select coalesce(array_agg(distinct s.id), '{}'::uuid[])
    into v_sale_ids
    from public.sales s
   where s.tenant_id = p_tenant_id
     and (
       s.online_order_id = any(v_order_ids)
       or exists (
         select 1
           from jsonb_array_elements(
             case when jsonb_typeof(s.items) = 'array' then s.items else '[]'::jsonb end
           ) as line(value)
          where
            (p_item_type = 'product' and line.value->>'kind' = 'product' and line.value->>'refId' = p_item_id::text)
            or (line.value->>'kind' = 'combo' and line.value->>'refId' = any(
              select unnest(v_combo_ids)::text
            ))
            or (
              p_item_type = 'product'
              and jsonb_typeof(line.value->'components') = 'array'
              and exists (
                select 1
                  from jsonb_array_elements(line.value->'components') as component(value)
                 where component.value->>'productId' = p_item_id::text
              )
            )
       )
     );

  -- Delete only purchase history lines for this product. Keep the
  -- purchase/receipt documents if they still contain unrelated products.
  delete from public.purchase_receipt_items pri
   where pri.tenant_id = p_tenant_id
     and pri.product_id = p_item_id;
  get diagnostics v_rows = row_count;
  v_deleted := v_deleted || jsonb_build_object('purchase_receipt_items', v_rows);

  delete from public.purchase_order_items poi
   where poi.tenant_id = p_tenant_id
     and poi.product_id = p_item_id;
  get diagnostics v_rows = row_count;
  v_deleted := v_deleted || jsonb_build_object('purchase_order_items', v_rows);

  delete from public.purchase_receipts pr
   where pr.tenant_id = p_tenant_id
     and not exists (
       select 1 from public.purchase_receipt_items pri
        where pri.receipt_id = pr.id and pri.tenant_id = p_tenant_id
     );
  get diagnostics v_rows = row_count;
  v_deleted := v_deleted || jsonb_build_object('empty_purchase_receipts', v_rows);

  delete from public.purchase_orders po
   where po.tenant_id = p_tenant_id
     and not exists (
       select 1 from public.purchase_order_items poi
        where poi.purchase_order_id = po.id and poi.tenant_id = p_tenant_id
     );
  get diagnostics v_rows = row_count;
  v_deleted := v_deleted || jsonb_build_object('empty_purchase_orders', v_rows);

  -- Remove online orders before sales; existing FKs cascade delivery records
  -- and detach sale links safely.
  if cardinality(v_order_ids) > 0 then
    delete from public.online_orders
     where tenant_id = p_tenant_id and id = any(v_order_ids);
    get diagnostics v_rows = row_count;
    v_deleted := v_deleted || jsonb_build_object('online_orders', v_rows);
  end if;

  if cardinality(v_sale_ids) > 0 then
    delete from public.sales
     where tenant_id = p_tenant_id and id = any(v_sale_ids);
    get diagnostics v_rows = row_count;
    v_deleted := v_deleted || jsonb_build_object('sales', v_rows);
  end if;

  -- Remove consumption snapshots before inventory movements (movement_id is
  -- RESTRICT), and remove allocation rows before product deletion.
  delete from public.combo_consumptions cc
   where cc.tenant_id = p_tenant_id
     and (
       cc.combo_id = any(v_combo_ids)
       or (
         p_item_type = 'product'
         and exists (
           select 1 from public.combo_consumption_items cci
            where cci.consumption_id = cc.id
              and cci.tenant_id = p_tenant_id
              and cci.product_id = p_item_id
         )
       )
     );
  get diagnostics v_rows = row_count;
  v_deleted := v_deleted || jsonb_build_object('combo_consumptions', v_rows);

  delete from public.sale_inventory_allocations sia
   where sia.tenant_id = p_tenant_id
     and (
       (p_item_type = 'product' and sia.product_id = p_item_id)
       or sia.combo_id = any(v_combo_ids)
     );
  get diagnostics v_rows = row_count;
  v_deleted := v_deleted || jsonb_build_object('sale_inventory_allocations', v_rows);

  if p_item_type = 'product' then
    delete from public.inventory_count_items
     where tenant_id = p_tenant_id and product_id = p_item_id;
    get diagnostics v_rows = row_count;
    v_deleted := v_deleted || jsonb_build_object('inventory_count_items', v_rows);

    -- combo_components is RESTRICT on product_id; deleting dependent combos
    -- cascades their component rows.
    if cardinality(v_combo_ids) > 0 then
      delete from public.combos
       where tenant_id = p_tenant_id and id = any(v_combo_ids);
      get diagnostics v_rows = row_count;
      v_deleted := v_deleted || jsonb_build_object('dependent_combos', v_rows);
    end if;

    -- Product-linked stock, movement, conversion, supplier and add-on records
    -- cascade from products. Historical references above have been cleared.
    delete from public.products
     where id = p_item_id and tenant_id = p_tenant_id;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then raise exception 'Nao foi possivel excluir o produto.'; end if;
    v_deleted := v_deleted || jsonb_build_object('products', v_rows);
  else
    delete from public.combos
     where id = p_item_id and tenant_id = p_tenant_id;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then raise exception 'Nao foi possivel excluir o combo.'; end if;
    v_deleted := v_deleted || jsonb_build_object('combos', v_rows);
  end if;

  select coalesce(sum((value)::bigint),0) into v_total
    from jsonb_each_text(v_deleted);

  return jsonb_build_object(
    'ok', true,
    'action', 'deleted',
    'name', v_name,
    'itemType', p_item_type,
    'deletedRecords', v_deleted,
    'deletedCount', v_total
  );
end;
$$;

revoke all on function public.tenant_delete_catalog_item(uuid,text,uuid) from public, anon;
grant execute on function public.tenant_delete_catalog_item(uuid,text,uuid) to authenticated;

comment on function public.tenant_delete_catalog_item(uuid,text,uuid) is
'Exclusao definitiva e transacional de produto/combo, removendo combos dependentes e historicos operacionais diretamente relacionados, restrita ao tenant e a owner/admin.';
