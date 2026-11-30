-- MGW data lifecycle: owner reset, safe catalog removal and admin deletion requests.
-- Reset is transactional and preserves account, billing, shop identity, menu branding and memberships.

create table if not exists public.tenant_data_reset_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete set null,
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
    'tenant_data_reset_logs','tenant_deletion_requests','platform_payments','mp_webhook_events',
    'support_tickets','platform_audit_logs','tenant_audit_logs',
    'mgw_partner_commissions','mgw_partner_referrals','digital_menu_promo_banners',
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


create or replace function public.admin_get_tenant_deletion_request(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_request public.tenant_deletion_requests%rowtype;
begin
  perform public.assert_platform_admin(array['super_admin'],false);
  select * into v_request from public.tenant_deletion_requests
   where tenant_id=p_tenant_id order by requested_at desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object(
    'id',v_request.id,'status',v_request.status,'reason',v_request.reason,
    'requestedAt',v_request.requested_at,'retentionUntil',v_request.retention_until,
    'cancelledAt',v_request.cancelled_at,'purgedAt',v_request.purged_at
  );
end;
$$;

revoke all on function public.admin_get_tenant_deletion_request(uuid) from public,anon;
grant execute on function public.admin_get_tenant_deletion_request(uuid) to authenticated;

revoke all on function public.tenant_reset_all_operational_data(uuid,text) from public, anon;
grant execute on function public.tenant_reset_all_operational_data(uuid,text) to authenticated;
revoke all on function public.tenant_delete_catalog_item(uuid,text,uuid) from public, anon;
grant execute on function public.tenant_delete_catalog_item(uuid,text,uuid) to authenticated;

comment on function public.tenant_reset_all_operational_data(uuid,text) is
'Limpa dados operacionais do tenant em transacao, preservando conta, assinatura, membros, configuracoes, identidade visual e trilha de auditoria.';
comment on function public.tenant_delete_catalog_item(uuid,text,uuid) is
'Exclui produto/combo sem historico ou arquiva quando existem referencias historicas.';


-- Super Admin controlled deletion request: suspend immediately, retain for the
-- configured period, and permit final purge only after retention has elapsed.
create table if not exists public.tenant_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete set null,
  requested_by uuid not null,
  requested_by_email text,
  reason text not null,
  status text not null default 'retention'
    check (status in ('retention','cancelled','purged')),
  requested_at timestamptz not null default now(),
  retention_until timestamptz not null,
  cancelled_at timestamptz,
  purged_at timestamptz
);
create unique index if not exists tenant_deletion_requests_one_open_per_tenant
  on public.tenant_deletion_requests(tenant_id) where status='retention';
alter table public.tenant_deletion_requests enable row level security;

-- Keep financial, partner and audit evidence after the tenant record is purged.

alter table public.subscriptions alter column tenant_id drop not null;
alter table public.subscriptions drop constraint if exists subscriptions_tenant_id_fkey;
alter table public.subscriptions add constraint subscriptions_tenant_id_fkey
  foreign key (tenant_id) references public.tenants(id) on delete set null;

alter table public.platform_payments alter column tenant_id drop not null;
alter table public.platform_payments drop constraint if exists platform_payments_tenant_id_fkey;
alter table public.platform_payments add constraint platform_payments_tenant_id_fkey
  foreign key (tenant_id) references public.tenants(id) on delete set null;

alter table public.mgw_partner_commissions alter column tenant_id drop not null;
alter table public.mgw_partner_commissions drop constraint if exists mgw_partner_commissions_tenant_id_fkey;
alter table public.mgw_partner_commissions add constraint mgw_partner_commissions_tenant_id_fkey
  foreign key (tenant_id) references public.tenants(id) on delete set null;

alter table public.mgw_partner_referrals alter column tenant_id drop not null;
alter table public.mgw_partner_referrals drop constraint if exists mgw_partner_referrals_tenant_id_fkey;
alter table public.mgw_partner_referrals add constraint mgw_partner_referrals_tenant_id_fkey
  foreign key (tenant_id) references public.tenants(id) on delete set null;



create or replace function public.admin_request_tenant_deletion(
  p_tenant_id uuid,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_admin public.platform_admins%rowtype;
  v_tenant public.tenants%rowtype;
  v_months integer;
  v_request public.tenant_deletion_requests%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
begin
  v_admin := public.assert_platform_admin(array['super_admin'], true);
  if char_length(v_reason)<3 then raise exception 'Informe o motivo da exclusao.'; end if;
  select * into v_tenant from public.tenants where id=p_tenant_id for update;
  if not found then raise exception 'Estabelecimento nao encontrado.'; end if;
  if v_tenant.is_founder_account then raise exception 'A conta fundadora nao pode ser excluida.'; end if;
  if exists(select 1 from public.tenant_deletion_requests where tenant_id=p_tenant_id and status='retention') then
    raise exception 'Ja existe uma solicitacao de exclusao em retencao para este estabelecimento.';
  end if;

  select coalesce(retention_months,6) into v_months from public.platform_settings where id=1;
  v_months := greatest(coalesce(v_months,6),6);
  update public.tenants set status='suspended', billing_suspended=false, updated_at=now()
   where id=p_tenant_id;

  insert into public.tenant_deletion_requests(
    tenant_id,requested_by,requested_by_email,reason,retention_until
  ) values (
    p_tenant_id,v_admin.user_id,v_admin.email,v_reason,now()+make_interval(months=>v_months)
  ) returning * into v_request;

  perform public.write_platform_audit_log(
    v_admin,'tenant_deletion_requested','tenant',p_tenant_id::text,
    jsonb_build_object('status',v_tenant.status,'name',v_tenant.name),
    jsonb_build_object('status','suspended','retentionUntil',v_request.retention_until,'requestId',v_request.id),
    v_reason
  );
  return jsonb_build_object('ok',true,'requestId',v_request.id,'retentionUntil',v_request.retention_until);
end;
$$;

create or replace function public.admin_cancel_tenant_deletion(
  p_request_id uuid,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_admin public.platform_admins%rowtype;
  v_req public.tenant_deletion_requests%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
begin
  v_admin := public.assert_platform_admin(array['super_admin'], true);
  if char_length(v_reason)<3 then raise exception 'Informe o motivo do cancelamento.'; end if;
  select * into v_req from public.tenant_deletion_requests where id=p_request_id for update;
  if not found or v_req.status<>'retention' then raise exception 'Solicitacao ativa nao encontrada.'; end if;
  update public.tenant_deletion_requests set status='cancelled',cancelled_at=now() where id=p_request_id;
  perform public.write_platform_audit_log(
    v_admin,'tenant_deletion_cancelled','tenant',v_req.tenant_id::text,
    jsonb_build_object('requestId',p_request_id,'status','retention'),
    jsonb_build_object('requestId',p_request_id,'status','cancelled'),v_reason
  );
  return jsonb_build_object('ok',true,'tenantId',v_req.tenant_id);
end;
$$;

create or replace function public.admin_purge_tenant_after_retention(
  p_request_id uuid,
  p_confirmation text,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_admin public.platform_admins%rowtype;
  v_req public.tenant_deletion_requests%rowtype;
  v_tenant public.tenants%rowtype;
  v_table record;
  v_uid uuid;
  v_rows bigint;
  v_deleted jsonb := '{}'::jsonb;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
  v_protected constant text[] := array[
    'tenants','tenant_members','tenant_invitations','subscriptions',
    'shop_settings','digital_menu_settings','tenant_push_subscriptions',
    'tenant_deletion_requests','tenant_data_reset_logs','platform_payments',
    'mp_webhook_events','support_tickets','platform_audit_logs','tenant_audit_logs',
    'mgw_partner_commissions','mgw_partner_referrals','digital_menu_promo_banners',
    'delivery_customer_classification_settings','delivery_pricing_settings',
    'review_moderation_logs'
  ];
begin
  v_admin := public.assert_platform_admin(array['super_admin'], true);
  if upper(btrim(coalesce(p_confirmation,''))) <> 'EXCLUIR DEFINITIVAMENTE' then
    raise exception 'Digite EXCLUIR DEFINITIVAMENTE para confirmar.';
  end if;
  if char_length(v_reason)<3 then raise exception 'Informe o motivo da exclusao definitiva.'; end if;
  select * into v_req from public.tenant_deletion_requests where id=p_request_id for update;
  if not found or v_req.status<>'retention' then raise exception 'Solicitacao ativa nao encontrada.'; end if;
  if v_req.retention_until>now() then raise exception 'O prazo legal/operacional de retencao ainda nao terminou.'; end if;
  select * into v_tenant from public.tenants where id=v_req.tenant_id for update;
  if not found then raise exception 'Estabelecimento nao encontrado.'; end if;
  if v_tenant.is_founder_account then raise exception 'A conta fundadora nao pode ser excluida.'; end if;

  -- Preserve users who still belong to another active tenant.
  for v_uid in select distinct user_id from public.tenant_members where tenant_id=v_req.tenant_id
  loop
    if not exists(
      select 1 from public.tenant_members tm
      where tm.user_id=v_uid and tm.tenant_id<>v_req.tenant_id and tm.active=true
    ) then
      -- Auth users are intentionally NOT deleted automatically; shared identities,
      -- support, billing and legal retention can outlive a tenant.
      null;
    end if;
  end loop;

  for v_table in
    with tenant_tables as (
      select c.oid,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
      join information_schema.columns col on col.table_schema=n.nspname and col.table_name=c.relname and col.column_name='tenant_id'
      where n.nspname='public' and c.relkind='r' and c.relname <> all(v_protected)
    ), edges as (
      select child.relname child_name,parent.relname parent_name
      from pg_constraint fk join tenant_tables child on child.oid=fk.conrelid
      join tenant_tables parent on parent.oid=fk.confrelid where fk.contype='f'
    ), walk(node,path,depth) as (
      select child_name,array[child_name,parent_name]::text[],1 from edges
      union all
      select w.node,w.path||e.parent_name,w.depth+1 from walk w join edges e on e.child_name=w.path[cardinality(w.path)]
      where not e.parent_name=any(w.path) and w.depth<30
    ), depths as (select node,max(depth) depth from walk group by node)
    select t.relname from tenant_tables t left join depths d on d.node=t.relname
    order by coalesce(d.depth,0) desc,t.relname
  loop
    execute format('delete from public.%I where tenant_id = $1',v_table.relname) using v_req.tenant_id;
    get diagnostics v_rows = row_count;
    if v_rows>0 then v_deleted:=v_deleted||jsonb_build_object(v_table.relname,v_rows); end if;
  end loop;

  update public.subscriptions set tenant_id=null where tenant_id=v_req.tenant_id;
  update public.platform_payments set tenant_id=null where tenant_id=v_req.tenant_id;
  update public.mgw_partner_commissions set tenant_id=null where tenant_id=v_req.tenant_id;
  update public.mgw_partner_referrals set tenant_id=null where tenant_id=v_req.tenant_id;
  update public.tenant_data_reset_logs set tenant_id=null where tenant_id=v_req.tenant_id;
  update public.tenant_deletion_requests set tenant_id=null where tenant_id=v_req.tenant_id and id<>p_request_id;

  update public.tenant_deletion_requests set status='purged',purged_at=now() where id=p_request_id;
  perform public.write_platform_audit_log(
    v_admin,'tenant_purged_after_retention','tenant',v_req.tenant_id::text,
    jsonb_build_object('name',v_tenant.name,'tenantId',v_req.tenant_id),
    jsonb_build_object('purged',true,'deletedTables',v_deleted,'requestId',p_request_id),
    v_reason
  );
  delete from public.tenant_members where tenant_id=v_req.tenant_id;
  delete from public.shop_settings where tenant_id=v_req.tenant_id;
  delete from public.digital_menu_settings where tenant_id=v_req.tenant_id;
  delete from public.tenant_push_subscriptions where tenant_id=v_req.tenant_id;
  delete from public.tenants where id=v_req.tenant_id;

  return jsonb_build_object('ok',true,'requestId',p_request_id,'deletedTables',v_deleted);
end;
$$;

revoke all on function public.admin_request_tenant_deletion(uuid,text) from public,anon;
revoke all on function public.admin_cancel_tenant_deletion(uuid,text) from public,anon;
revoke all on function public.admin_purge_tenant_after_retention(uuid,text,text) from public,anon;
grant execute on function public.admin_request_tenant_deletion(uuid,text) to authenticated;
grant execute on function public.admin_cancel_tenant_deletion(uuid,text) to authenticated;
grant execute on function public.admin_purge_tenant_after_retention(uuid,text,text) to authenticated;
