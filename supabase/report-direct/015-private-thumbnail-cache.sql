begin;
create table if not exists ntic_report_private.report_thumbnail_cache (
  file_id text primary key check (file_id ~ '^[A-Za-z0-9_-]{10,150}$'),
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp','image/gif')),
  thumbnail bytea not null check (octet_length(thumbnail) between 1 and 75000),
  refreshed_at timestamptz not null default clock_timestamp()
);
create table if not exists ntic_report_private.report_photo_home_cache (
  singleton boolean primary key default true check(singleton),
  revision uuid not null,
  dashboard jsonb not null,
  refreshed_at timestamptz not null default clock_timestamp()
);
alter table ntic_report_private.report_thumbnail_cache enable row level security;
alter table ntic_report_private.report_photo_home_cache enable row level security;
revoke all on ntic_report_private.report_thumbnail_cache,ntic_report_private.report_photo_home_cache from public,anon,authenticated;

create or replace function public.ntic_report_cache_thumbnails(p_thumbnails jsonb,p_revision uuid,p_home jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if jsonb_typeof(p_thumbnails) is distinct from 'object' or
    (select count(*) from jsonb_object_keys(p_thumbnails))>18 or octet_length(p_thumbnails::text)>1805000 then
    raise sqlstate 'PT400' using message='Invalid thumbnail batch.';
  end if;
  if p_thumbnails<>'{}'::jsonb then
    -- Serialize fills to keep the thumbnail count bounded even under simultaneous misses.
    perform pg_advisory_xact_lock(1804415703);
    insert into ntic_report_private.report_thumbnail_cache(file_id,mime_type,thumbnail)
    select key,value->>'mimeType',decode(value->>'base64','base64')
    from jsonb_each(p_thumbnails)
    where key ~ '^[A-Za-z0-9_-]{10,150}$'
      and value->>'mimeType' in ('image/jpeg','image/png','image/webp','image/gif')
      and value->>'base64' ~ '^[A-Za-z0-9+/]+={0,2}$'
      and length(value->>'base64') between 4 and 100000
      and length(value->>'base64')%4=0
    on conflict(file_id) do update set mime_type=excluded.mime_type,thumbnail=excluded.thumbnail,refreshed_at=clock_timestamp();
    delete from ntic_report_private.report_thumbnail_cache c using (
      select file_id from ntic_report_private.report_thumbnail_cache order by refreshed_at desc,file_id offset 240
    ) old where old.file_id=c.file_id;
  end if;
  if p_revision is not null and jsonb_typeof(p_home->'latestPhotos')='array'
     and jsonb_array_length(p_home->'latestPhotos')<=50 and octet_length(p_home::text)<=500000 then
    insert into ntic_report_private.report_photo_home_cache as cache(revision,dashboard)
    select p_revision,p_home from ntic_report_private.journal_store j where j.revision=p_revision
    on conflict(singleton) do update set revision=excluded.revision,dashboard=excluded.dashboard,refreshed_at=clock_timestamp();
  end if;
  return true;
end;
$$;
revoke all on function public.ntic_report_cache_thumbnails(jsonb,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ntic_report_cache_thumbnails(jsonb,uuid,jsonb) to service_role;

create or replace function public.ntic_report_cached_thumbnails(p_token text,p_ids text[],p_home boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  stored ntic_report_private.journal_store;
  requested text[];
  dashboard jsonb;
  items jsonb;
begin
  perform ntic_report_private.require_direct_grant(p_token);
  if cardinality(p_ids)>12 or exists(select 1 from unnest(p_ids) f(id) where id !~ '^[A-Za-z0-9_-]{10,150}$') then
    raise sqlstate 'PT400' using message='Invalid thumbnail IDs.';
  end if;
  select * into strict stored from ntic_report_private.journal_store;
  requested := coalesce(p_ids,'{}');
  if p_home then
    select h.dashboard into dashboard from ntic_report_private.report_photo_home_cache h
      where h.revision=stored.revision and h.refreshed_at>clock_timestamp()-interval '24 hours';
    requested:=array(select ntic_report_private.drive_id(value->>'fotoUrl')
      from jsonb_array_elements(coalesce(dashboard->'latestPhotos','[]')) limit 12);
  end if;
  if cardinality(requested)=0 then return jsonb_build_object('dashboard',dashboard,'thumbnailPreviews','{}'::jsonb);end if;
  with active as (
    select distinct id
    from jsonb_array_elements(stored.sheets->'Jurnal') with ordinality as j(row_data,pos)
    cross join lateral unnest(ntic_report_private.report_photo_urls(j.row_data)) as u(url)
    cross join lateral (select ntic_report_private.drive_id(u.url) id) as f
    where pos>1 and id=any(requested)
      and not ntic_report_private.report_is_removed(stored.sheets,'report',j.row_data->>13)
      and not ntic_report_private.report_is_removed(stored.sheets,'photo',j.row_data->>13,id)
  )
  select coalesce(jsonb_object_agg(c.file_id,jsonb_build_object('mimeType',c.mime_type,'base64',replace(encode(c.thumbnail,'base64'),chr(10),''))),'{}')
    into items from ntic_report_private.report_thumbnail_cache c join active a on a.id=c.file_id
    where c.refreshed_at>clock_timestamp()-interval '7 days';
  return jsonb_build_object('dashboard',dashboard,'thumbnailPreviews',items);
end;
$$;
revoke all on function public.ntic_report_cached_thumbnails(text,text[],boolean) from public,authenticated;
grant execute on function public.ntic_report_cached_thumbnails(text,text[],boolean) to anon,service_role;
commit;
