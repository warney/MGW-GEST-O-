-- MGW data lifecycle: owner reset, safe catalog removal and admin deletion requests.
-- Reset is transactional and preserves account, billing, shop identity, menu branding and memberships.

create table if not exists public.tenant_data_reset_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  actor_user_id uuid not null,
  actor_email text,
  deleted_tables jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.tenant_data_reset_logs enable row level security;

create or replace function public.tenant_reset_all_operational_data(
  p_tenant_id uuid,
  p_confirmation text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_table record;
  v_rows bigint;
  v_deleted jsonb := '{}'::jsonb;
  v_log_id uuid;
  v_protected constant text[] := array[
    'tenants','tenant_members','tenant_invitations','subscriptions',
    'shop_settings','digital_menu_settings','tenant_push_subscriptions',
    'tenant_data_reset_logs','platform_payments','mp_webhook_events',
    'support_tickets','platform_audit_logs','tenant_audit_logs',
    'mgw_partner_commissions','mgw_partner_referrals',
    'delivery_customer_classification_settings','delivery_pricing_settings',
    'review_moderation_logs'
  ];
begin
  if v_uid is null then raise exception 'Autenticacao obrigatoria.'; end if;
  if upper(btrim(coalesce(p_confirmation,''))) <> 'RESETAR' then
    raise exception 'Digite RESETAR para confirmar a limpeza.';
  end if;
  if not public.is_tenant_owner(p_tenant_id) then
    raise exception 'Somente o proprietario ativo do estabelecimento pode resetar os dados.';
  end if;
  select lower(email) into v_email from auth.users where id = v_uid;

  insert into public.tenant_data_reset_logs(tenant_id, actor_user_id, actor_email)
  values (p_tenant_id, v_uid, v_email) returning id into v_log_id;

  -- Child tables are processed before their referenced parent tables.
  for v_table in
    with recursive tenant_tables as (
      select c.oid, c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join information_schema.columns col
        on col.table_schema = n.nspname and col.table_name = c.relname
       and col.column_name = 'tenant_id'
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relname <> all(v_protected)
    ),
    edges as (
      select child.relname as child_name, parent.relname as parent_name
      from pg_constraint fk
      join tenant_tables child on child.oid = fk.conrelid
      join tenant_tables parent on parent.oid = fk.confrelid
      where fk.contype = 'f'
    ),
    walk(child_name, parent_name, path, depth) as (
      select child_name, parent_name, array[child_name, parent_name]::text[], 1
      from edges
      union all
      select w.child_name, e.parent_name, w.path || e.parent_name, w.depth + 1
      from walk w join edges e on e.child_name = w.parent_name
      where not e.parent_name = any(w.path)
    ),
    rank_depth as (
      select child_name, max(depth) as depth from walk group by child_name
    )
    select t.relname,
           coalesce(r.depth, 0) as dependency_depth
    from tenant_tables t
    left join rank_depth r on r.child_name = t.relname
    order by dependency_depth desc, t.relname
  loop
    execute format('delete from public.%I where tenant_id = $1', v_table.relname)
      using p_tenant_id;
    get diagnostics v_rows = row_count;
    if v_rows > 0 then
      v_deleted := v_deleted || jsonb_build_object(v_table.relname, v_rows);
    end if;
  end loop;

  update public.tenant_data_reset_logs
     set deleted_tables = v_deleted
   where id = v_log_id;

  return jsonb_build_object(
    'ok', true,
    'logId', v_log_id,
    'deletedTables', v_deleted,
    'preserved', jsonb_build_array(
      'conta e estabelecimento','membros e convites','assinatura e pagamentos da plataforma',
      'configurações e identidade visual do cardápio','inscrições de notificações','registros de auditoria'
    )
  );
end;
$$;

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
  v_archived boolean := false;
  v_name text;
  v_fk record;
  v_has_reference boolean := false;
begin
  if auth.uid() is null then raise exception 'Autenticacao obrigatoria.'; end if;
  if not public.has_tenant_role(p_tenant_id, array['owner','admin']) then
    raise exception 'Permissao insuficiente para gerenciar o catalogo.';
  end if;

  if p_item_type = 'product' then
    select name into v_name from public.products
     where id = p_item_id and tenant_id = p_tenant_id for update;
    if not found then raise exception 'Produto nao encontrado.'; end if;

    v_archived := false;
    -- Inspect every FK that points to products, including future modules.
    for v_fk in
      select ns.nspname as schema_name, cls.relname as table_name, att.attname as column_name
      from pg_constraint con
      join pg_class cls on cls.oid = con.conrelid
      join pg_namespace ns on ns.oid = cls.relnamespace
      join pg_attribute att on att.attrelid = cls.oid and att.attnum = con.conkey[1]
      where con.contype = 'f'
        and con.confrelid = 'public.products'::regclass
        and cardinality(con.conkey) = 1
    loop
      execute format('select exists(select 1 from %I.%I where %I = $1)',
        v_fk.schema_name, v_fk.table_name, v_fk.column_name)
        into v_has_reference using p_item_id;
      if v_has_reference then v_archived := true; exit; end if;
    end loop;

    if v_archived then
      update public.products set active=false, updated_at=now()
       where id=p_item_id and tenant_id=p_tenant_id;
    else
      delete from public.products where id=p_item_id and tenant_id=p_tenant_id;
    end if;
  elsif p_item_type = 'combo' then
    select name into v_name from public.combos
     where id = p_item_id and tenant_id = p_tenant_id for update;
    if not found then raise exception 'Combo nao encontrado.'; end if;

    v_archived := false;
    -- Preserve combos referenced by any historical or operational table.
    for v_fk in
      select ns.nspname as schema_name, cls.relname as table_name, att.attname as column_name
      from pg_constraint con
      join pg_class cls on cls.oid = con.conrelid
      join pg_namespace ns on ns.oid = cls.relnamespace
      join pg_attribute att on att.attrelid = cls.oid and att.attnum = con.conkey[1]
      where con.contype = 'f'
        and con.confrelid = 'public.combos'::regclass
        and cardinality(con.conkey) = 1
    loop
      execute format('select exists(select 1 from %I.%I where %I = $1)',
        v_fk.schema_name, v_fk.table_name, v_fk.column_name)
        into v_has_reference using p_item_id;
      if v_has_reference then v_archived := true; exit; end if;
    end loop;
    if v_archived then
      update public.combos set active=false, updated_at=now()
       where id=p_item_id and tenant_id=p_tenant_id;
    else
      delete from public.combos where id=p_item_id and tenant_id=p_tenant_id;
    end if;
  else
    raise exception 'Tipo de item invalido.';
  end if;

  return jsonb_build_object(
    'ok', true,
    'action', case when v_archived then 'archived' else 'deleted' end,
    'name', v_name,
    'itemType', p_item_type
  );
end;
$$;

revoke all on function public.tenant_reset_all_operational_data(uuid,text) from public, anon;
grant execute on function public.tenant_reset_all_operational_data(uuid,text) to authenticated;
revoke all on function public.tenant_delete_catalog_item(uuid,text,uuid) from public, anon;
grant execute on function public.tenant_delete_catalog_item(uuid,text,uuid) to authenticated;

comment on function public.tenant_reset_all_operational_data(uuid,text) is
'Limpa dados operacionais do tenant em transacao, preservando conta, assinatura, membros, configuracoes, identidade visual e trilha de auditoria.';
comment on function public.tenant_delete_catalog_item(uuid,text,uuid) is
'Exclui produto/combo sem historico ou arquiva quando existem referencias historicas.';
