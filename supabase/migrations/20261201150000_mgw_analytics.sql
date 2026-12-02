-- MGW Analytics: coleta agregada de pageviews sem dados pessoais.
create table if not exists public.mgw_analytics_pageviews (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('institutional', 'digital_menu')),
  session_id uuid not null,
  path text not null check (char_length(path) between 1 and 500),
  page_title text,
  referrer_host text,
  utm_source text,
  device_type text not null check (device_type in ('mobile', 'tablet', 'desktop')),
  created_at timestamptz not null default now()
);

create index if not exists mgw_analytics_pageviews_source_created_idx
  on public.mgw_analytics_pageviews (source, created_at desc);
create index if not exists mgw_analytics_pageviews_session_idx
  on public.mgw_analytics_pageviews (session_id, created_at desc);

alter table public.mgw_analytics_pageviews enable row level security;

revoke all on public.mgw_analytics_pageviews from public;
grant insert on public.mgw_analytics_pageviews to anon, authenticated;
grant select on public.mgw_analytics_pageviews to authenticated;

drop policy if exists "Public can record anonymous MGW pageviews" on public.mgw_analytics_pageviews;
create policy "Public can record anonymous MGW pageviews"
  on public.mgw_analytics_pageviews
  for insert
  to anon, authenticated
  with check (
    source in ('institutional', 'digital_menu')
    and char_length(path) between 1 and 500
    and char_length(coalesce(page_title, '')) <= 180
    and char_length(coalesce(referrer_host, '')) <= 180
    and char_length(coalesce(utm_source, '')) <= 120
  );

drop policy if exists "Only super admins can read MGW analytics" on public.mgw_analytics_pageviews;
create policy "Only super admins can read MGW analytics"
  on public.mgw_analytics_pageviews
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.platform_admins pa
      where pa.user_id = (select auth.uid())
        and pa.active = true
        and pa.role = 'super_admin'
    )
  );
