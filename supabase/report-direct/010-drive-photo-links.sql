begin;

create table if not exists ntic_report_private.direct_photo_links (
  file_id text primary key check (file_id ~ '^[A-Za-z0-9_-]{10,150}$'),
  drive_url text not null,
  actor_email text not null,
  report_id text not null check (length(report_id) between 1 and 100),
  expires_at timestamptz not null,
  attached boolean not null default false
);
alter table ntic_report_private.direct_photo_links enable row level security;
revoke all on table ntic_report_private.direct_photo_links from public,anon,authenticated;

create or replace function ntic_report_private.drive_id(url text)
returns text language sql immutable set search_path=''
as $$
  select case when btrim(url) ~ '^[A-Za-z0-9_-]{10,150}$' then btrim(url)
  else coalesce(substring(url from '[?&]id=([A-Za-z0-9_-]+)'),substring(url from '/d/([A-Za-z0-9_-]+)')) end;
$$;

create or replace function ntic_report_private.report_photo_urls(report_row jsonb)
returns text[] language sql immutable set search_path=''
as $$
  select coalesce(array_agg(url order by col,part),'{}'::text[])
  from (select distinct on (url) url,col,part from (
    select btrim(piece) as url,col,part from generate_series(8,12) gs(col)
    cross join lateral unnest(string_to_array(report_row->>col,'|')) with ordinality as p(piece,part)
  ) source where url<>'' order by url,col,part) dedup;
$$;

-- Only GAS can issue a lease after checking Drive and its upload owner ledger.
create or replace function public.ntic_report_prepare_photo_links(p_report_id text,p_email text,p_photos jsonb)
returns boolean
language plpgsql security definer set search_path=''
as $$
declare
  photo jsonb;
  row_id text;
  url text;
begin
  if jsonb_typeof(p_photos) is distinct from 'array' or jsonb_array_length(p_photos)>5
    or p_report_id is null or length(p_report_id) not between 1 and 100 or coalesce(p_email,'')='' then
    raise sqlstate 'PT400' using message='Invalid photo links.';
  end if;
  for photo in select value from jsonb_array_elements(p_photos) order by value->>'fileId' loop
    row_id:=photo->>'fileId'; url:=photo->>'url';
    if url !~ '^https://(drive|docs)[.]google[.]com/' or ntic_report_private.drive_id(url) is distinct from row_id then
      raise sqlstate 'PT400' using message='Invalid Drive photo.';
    end if;
    insert into ntic_report_private.direct_photo_links as link(file_id,drive_url,actor_email,report_id,expires_at)
    values (row_id,url,lower(p_email),p_report_id,clock_timestamp()+interval '5 minutes')
    on conflict(file_id) do update set expires_at=excluded.expires_at,report_id=excluded.report_id
    where link.actor_email=excluded.actor_email and link.drive_url=excluded.drive_url
      and (link.report_id=excluded.report_id or (not link.attached and link.expires_at<=clock_timestamp()));
    if not found then raise sqlstate 'PT409' using message='Photo is reserved for another report.'; end if;
  end loop;
  return true;
end;
$$;

-- GAS must include this set before trashing any pending/orphan Drive file.
-- Lock rows while checking so an in-flight attachment cannot be missed.
create or replace function public.ntic_report_protected_photo_links()
returns text[]
language plpgsql security definer set search_path=''
as $$
declare ids text[];
begin
  with locked as materialized (
    select * from ntic_report_private.direct_photo_links order by file_id for share
  )
  select coalesce(array_agg(file_id),'{}'::text[]) into ids from locked
  where attached or expires_at > clock_timestamp();
  return ids;
end;
$$;

create or replace function ntic_report_private.claim_photo_urls(
  file_ids text[], report_id text, email text, previous_urls text[]
) returns text[]
language plpgsql security invoker set search_path=''
as $$
declare
  wanted_id text;
  url text;
  from_upload ntic_report_private.direct_photo_links;
  urls text[]:='{}';
begin
  if cardinality(file_ids)>5 or cardinality(file_ids)<>(select count(distinct id) from unnest(file_ids) q(id)) then
    raise sqlstate 'PT400' using message='A report can have up to 5 distinct photos.';
  end if;
  -- Stable lock order across requests, before reading or changing any claim.
  perform 1 from ntic_report_private.direct_photo_links l
  where l.file_id=any(file_ids) order by l.file_id for update;
  foreach wanted_id in array file_ids loop
    if wanted_id is null or wanted_id !~ '^[A-Za-z0-9_-]{10,150}$' then
      raise sqlstate 'PT400' using message='Invalid photo ID.';
    end if;
    select prior into url from unnest(previous_urls) p(prior)
    where ntic_report_private.drive_id(prior)=wanted_id limit 1;
    if url is null then
      select * into from_upload from ntic_report_private.direct_photo_links l where l.file_id=wanted_id;
      if not found or from_upload.report_id<>report_id or from_upload.actor_email<>email
         or from_upload.expires_at<=clock_timestamp() then
        raise sqlstate 'PT409' using message='写真を確認し、再度添付してください。 / Please check the uploaded photo.';
      end if;
      url:=from_upload.drive_url;
    end if;
    urls:=array_append(urls,url);
  end loop;
  return urls;
end;
$$;

revoke all on function ntic_report_private.drive_id(text) from public,anon,authenticated;
revoke all on function ntic_report_private.report_photo_urls(jsonb) from public,anon,authenticated;
revoke all on function ntic_report_private.claim_photo_urls(text[],text,text,text[]) from public,anon,authenticated;
revoke all on function public.ntic_report_prepare_photo_links(text,text,jsonb) from public,anon,authenticated;
revoke all on function public.ntic_report_protected_photo_links() from public,anon,authenticated;
grant execute on function public.ntic_report_prepare_photo_links(text,text,jsonb) to service_role;
grant execute on function public.ntic_report_protected_photo_links() to service_role;
commit;
