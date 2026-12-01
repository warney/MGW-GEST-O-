-- Immediate deletion of disposable/test accounts from MGW Admin.
-- Real customers still use the existing six-month retention workflow.

create table if not exists public.admin_test_account_storage_cleanup (
  id uuid primary key default gen_random_uuid(),
  target_user_id uuid not null,
  tenant_id uuid not null,
  storage_prefix text not null,
  storage_cleaned_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (target_user_id, tenant_id)
);

alter table public.admin_test_account_storage_cleanup enable row level security;
revoke all on public.admin_test_account_storage_cleanup from public, anon, authenticated;


create table if not exists public.admin_test_account_flags (
  user_id uuid primary key references auth.users(id) on delete cascade,
  marked_by uuid not null,
  marked_at timestamptz not null default now(),
  reason text not null,
  active boolean not null default true
);
alter table public.admin_test_account_flags enable row level security;
revoke all on public.admin_test_account_flags from public, anon, authenticated;

create or replace function public.admin_set_test_account_flag(
  p_user_id uuid,
  p_active boolean,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_admin public.platform_admins%rowtype;
  v_email text;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
begin
  v_admin := public.assert_platform_admin(array['super_admin'], true);
  if p_user_id is null or p_user_id = v_admin.user_id then
    raise exception 'Selecione uma conta válida.';
  end if;
  if char_length(v_reason) < 3 then raise exception 'Informe o motivo da classificação.'; end if;
  select lower(email) into v_email from auth.users where id = p_user_id;
  if not found then raise exception 'Conta não encontrada.'; end if;

  if p_active then
    if exists(select 1 from public.platform_admins where user_id = p_user_id) then
      raise exception 'Contas administrativas não podem ser classificadas como teste.';
    end if;
    if exists(select 1 from public.mgw_partners where user_id = p_user_id) then
      raise exception 'Contas MGW Parceiros não podem ser classificadas como teste por este recurso.';
    end if;
    insert into public.admin_test_account_flags(user_id, marked_by, reason, active, marked_at)
    values (p_user_id, v_admin.user_id, v_reason, true, now())
    on conflict (user_id) do update
      set marked_by = excluded.marked_by,
          reason = excluded.reason,
          active = true,
          marked_at = now();
  else
    update public.admin_test_account_flags set active = false, reason = v_reason, marked_by = v_admin.user_id
    where user_id = p_user_id;
  end if;

  perform public.write_platform_audit_log(
    v_admin,
    case when p_active then 'test_account_marked' else 'test_account_unmarked' end,
    'auth_user',
    p_user_id::text,
    jsonb_build_object('email', coalesce(v_email, ''), 'testAccount', not p_active),
    jsonb_build_object('email', coalesce(v_email, ''), 'testAccount', p_active),
    v_reason,
    jsonb_build_object('source', 'mgw_admin_clients')
  );
  return jsonb_build_object('ok', true, 'userId', p_user_id, 'testAccount', p_active);
end;
$$;

create or replace function public.admin_list_test_account_flags()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_admin public.platform_admins%rowtype;
  v_items jsonb;
begin
  v_admin := public.assert_platform_admin(array['super_admin'], false);
  select coalesce(jsonb_agg(jsonb_build_object(
    'userId', f.user_id,
    'email', lower(u.email),
    'markedAt', f.marked_at,
    'reason', f.reason
  ) order by f.marked_at desc), '[]'::jsonb)
  into v_items
  from public.admin_test_account_flags f
  join auth.users u on u.id = f.user_id
  where f.active = true;
  return v_items;
end;
$$;

create or replace function public.admin_get_test_account_deletion_scope(
  p_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_admin public.platform_admins%rowtype;
  v_email text;
  v_name text;
  v_tenant_ids uuid[];
begin
  v_admin := public.assert_platform_admin(array['super_admin'], true);
  if p_user_id is null or p_user_id = v_admin.user_id then
    raise exception 'Selecione uma conta de cliente válida.';
  end if;

  select lower(email), coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name', '')
    into v_email, v_name
  from auth.users where id = p_user_id for update;
  if not found then raise exception 'Conta não encontrada no Supabase Auth.'; end if;

  if not exists(select 1 from public.admin_test_account_flags where user_id = p_user_id and active = true) then
    raise exception 'Esta conta ainda não foi marcada explicitamente como conta de teste no MGW ADMIN.';
  end if;

  if exists(select 1 from public.platform_admins where user_id = p_user_id) then
    raise exception 'Contas administrativas da MGW são protegidas e não podem ser excluídas por este recurso.';
  end if;
  if exists(select 1 from public.mgw_partners where user_id = p_user_id) then
    raise exception 'Contas MGW Parceiros devem ser gerenciadas no módulo de parceiros.';
  end if;
  if exists(select 1 from public.mgw_partner_referrals where referred_user_id = p_user_id) then
    raise exception 'Esta conta possui vínculo de indicação financeira e não pode ser removida por exclusão de teste.';
  end if;

  if exists(
    select 1 from public.tenant_members
    where user_id = p_user_id and role <> 'owner'
  ) then
    raise exception 'Esta conta também participa de estabelecimento de terceiros. Remova ou transfira os vínculos antes de excluir.';
  end if;

  if exists(
    select 1 from public.tenant_members tm
    join public.tenants t on t.id = tm.tenant_id
    where tm.user_id = p_user_id and t.is_founder_account = true
  ) then
    raise exception 'A conta fundadora da MGW é protegida e não pode ser excluída.';
  end if;

  if exists(
    select 1
    from public.tenant_members own
    join public.tenant_members other on other.tenant_id = own.tenant_id
    where own.user_id = p_user_id
      and own.role = 'owner'
      and other.user_id <> p_user_id
      and other.role = 'owner'
  ) then
    raise exception 'Um ou mais estabelecimentos possuem outro proprietário. A exclusão foi bloqueada para proteger a titularidade.';
  end if;

  if exists(
    select 1 from public.review_replies rr
    where rr.created_by = p_user_id
      and not exists (
        select 1 from public.tenant_members tm
        where tm.user_id = p_user_id and tm.tenant_id = rr.tenant_id and tm.role = 'owner'
      )
  ) then
    raise exception 'Esta conta possui respostas de avaliações fora dos estabelecimentos que seriam excluídos.';
  end if;

  select array_agg(distinct tenant_id order by tenant_id)
    into v_tenant_ids
  from (
    select tenant_id from public.tenant_members where user_id = p_user_id
    union
    select tenant_id from public.admin_test_account_storage_cleanup
      where target_user_id = p_user_id and storage_cleaned_at is null
  ) scoped;

  return jsonb_build_object(
    'userId', p_user_id,
    'email', coalesce(v_email, ''),
    'fullName', coalesce(v_name, ''),
    'tenantIds', to_jsonb(coalesce(v_tenant_ids, array[]::uuid[])),
    'tenantCount', coalesce(cardinality(v_tenant_ids), 0),
    'eligible', true
  );
end;
$$;

create or replace function public.admin_delete_test_account(
  p_user_id uuid,
  p_confirmation text,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_admin public.platform_admins%rowtype;
  v_scope jsonb;
  v_tenant_id uuid;
  v_request_id uuid;
  v_email text;
  v_deleted_tenants uuid[] := array[]::uuid[];
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
begin
  v_admin := public.assert_platform_admin(array['super_admin'], true);
  if upper(btrim(coalesce(p_confirmation, ''))) <> 'EXCLUIR CONTA DE TESTE' then
    raise exception 'Digite EXCLUIR CONTA DE TESTE para confirmar.';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'Informe o motivo da exclusão.';
  end if;

  v_scope := public.admin_get_test_account_deletion_scope(p_user_id);
  select lower(email) into v_email from auth.users where id = p_user_id;

  -- Scope was validated before the first mutation. Process only tenant IDs
  -- returned by the guarded scope RPC; never accept tenant IDs from the browser.
  for v_tenant_id in
    select value::uuid
    from jsonb_array_elements_text(coalesce(v_scope->'tenantIds', '[]'::jsonb)) as tenant_ids(value)
  loop
    if exists(select 1 from public.tenants where id = v_tenant_id) then
      insert into public.tenant_deletion_requests(
        tenant_id, requested_by, requested_by_email, reason, retention_until
      ) values (
        v_tenant_id,
        v_admin.user_id,
        v_admin.email,
        left('Immediate test-account deletion ' || p_user_id::text || ': ' || v_reason, 500),
        now()
      ) returning id into v_request_id;

      perform public.admin_purge_tenant_after_retention(
        v_request_id,
        'EXCLUIR DEFINITIVAMENTE',
        v_reason
      );

      -- This queue deliberately has no FK to tenants: it survives the purge
      -- and enables safe retry of Storage deletion after the DB transaction.
      insert into public.admin_test_account_storage_cleanup(
        target_user_id, tenant_id, storage_prefix, created_by
      ) values (
        p_user_id, v_tenant_id, 'tenants/' || v_tenant_id::text, v_admin.user_id
      )
      on conflict (target_user_id, tenant_id) do nothing;

      v_deleted_tenants := array_append(v_deleted_tenants, v_tenant_id);
    end if;
  end loop;

  perform public.write_platform_audit_log(
    v_admin,
    'test_account_data_deleted',
    'auth_user',
    p_user_id::text,
    jsonb_build_object('userId', p_user_id, 'email', coalesce(v_email, ''), 'tenantIds', to_jsonb(v_deleted_tenants)),
    jsonb_build_object('databaseDataDeleted', true, 'storageCleanupPending', true),
    v_reason,
    jsonb_build_object('source', 'mgw_admin_clients', 'irreversible', true)
  );

  return jsonb_build_object(
    'ok', true,
    'userId', p_user_id,
    'email', coalesce(v_email, ''),
    'tenantIds', to_jsonb(v_deleted_tenants),
    'databaseDataDeleted', true
  );
end;
$$;

create or replace function public.admin_mark_test_account_storage_cleaned(
  p_user_id uuid,
  p_tenant_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_admin public.platform_admins%rowtype;
  v_rows integer;
begin
  v_admin := public.assert_platform_admin(array['super_admin'], true);
  update public.admin_test_account_storage_cleanup
  set storage_cleaned_at = coalesce(storage_cleaned_at, now())
  where target_user_id = p_user_id and tenant_id = p_tenant_id;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'Registro de limpeza de arquivos não encontrado.';
  end if;
  return jsonb_build_object('ok', true, 'tenantId', p_tenant_id);
end;
$$;

revoke all on function public.admin_set_test_account_flag(uuid,boolean,text) from public, anon;
revoke all on function public.admin_list_test_account_flags() from public, anon;
grant execute on function public.admin_set_test_account_flag(uuid,boolean,text) to authenticated;
grant execute on function public.admin_list_test_account_flags() to authenticated;
revoke all on function public.admin_get_test_account_deletion_scope(uuid) from public, anon;
revoke all on function public.admin_delete_test_account(uuid, text, text) from public, anon;
revoke all on function public.admin_mark_test_account_storage_cleaned(uuid, uuid) from public, anon;
grant execute on function public.admin_get_test_account_deletion_scope(uuid) to authenticated;
grant execute on function public.admin_delete_test_account(uuid, text, text) to authenticated;
grant execute on function public.admin_mark_test_account_storage_cleaned(uuid, uuid) to authenticated;
