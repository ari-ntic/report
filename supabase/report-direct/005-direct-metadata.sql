begin;

-- Called only by the authenticated Apps Script maintenance path. No data is
-- returned to the browser and no existing direct author can be overwritten.
create or replace function public.ntic_report_direct_sync_metadata(
  p_owner text, p_authors jsonb, p_profiles jsonb, p_nationalities jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into ntic_report_private.direct_report_authors(report_id, actor_email)
  select substring(key from 8), lower(btrim(value))
  from jsonb_each_text(p_authors)
  where left(key,7) = 'report|' and substring(key from 8) <> '' and btrim(value) <> ''
  on conflict (report_id) do nothing;

  insert into ntic_report_private.direct_profiles(email,display_name,initials)
  select lower(btrim(key)), coalesce(value->>'displayName',''), coalesce(value->>'initials','')
  from jsonb_each(p_profiles)
  where btrim(key) <> ''
  on conflict (email) do update set display_name = excluded.display_name, initials = excluded.initials;

  if p_nationalities is not null then
    insert into ntic_report_private.direct_nationalities(name_key,value)
    select distinct on (lower(btrim(key))) lower(btrim(key)), value
    from jsonb_each_text(p_nationalities)
    where btrim(key) <> ''
    order by lower(btrim(key)), key
    on conflict (name_key) do update set value = excluded.value;
  end if;

  insert into ntic_report_private.direct_preferences(singleton,owner_email) values (true,lower(btrim(p_owner)))
  on conflict (singleton) do update set owner_email = excluded.owner_email;
  return true;
end;
$$;

create or replace function public.ntic_report_direct_sync_profile(
  p_email text, p_display_name text, p_initials text
) returns boolean
language sql
security definer
set search_path = ''
as $$
  insert into ntic_report_private.direct_profiles(email,display_name,initials)
  values (lower(btrim(p_email)),coalesce(p_display_name,''),coalesce(p_initials,''))
  on conflict (email) do update set display_name=excluded.display_name, initials=excluded.initials
  returning true;
$$;

create or replace function public.ntic_report_direct_sync_author(p_report_id text, p_email text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into ntic_report_private.direct_report_authors(report_id,actor_email)
  values (p_report_id,lower(btrim(p_email))) on conflict (report_id) do nothing;
  return true;
end;
$$;

revoke all on function public.ntic_report_direct_sync_metadata(text,jsonb,jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.ntic_report_direct_sync_profile(text,text,text) from public, anon, authenticated;
revoke all on function public.ntic_report_direct_sync_author(text,text) from public, anon, authenticated;
grant execute on function public.ntic_report_direct_sync_metadata(text,jsonb,jsonb,jsonb) to service_role;
grant execute on function public.ntic_report_direct_sync_profile(text,text,text) to service_role;
grant execute on function public.ntic_report_direct_sync_author(text,text) to service_role;

create or replace function public.ntic_report_direct_authors()
returns jsonb language sql stable security definer set search_path=''
as $$ select coalesce(jsonb_object_agg('report|'||report_id,actor_email),'{}'::jsonb)
       from ntic_report_private.direct_report_authors; $$;
create or replace function public.ntic_report_direct_revision()
returns text language sql stable security definer set search_path=''
as $$ select revision::text from ntic_report_private.journal_store; $$;
revoke all on function public.ntic_report_direct_authors() from public,anon,authenticated;
revoke all on function public.ntic_report_direct_revision() from public,anon,authenticated;
grant execute on function public.ntic_report_direct_authors() to service_role;
grant execute on function public.ntic_report_direct_revision() to service_role;

commit;
