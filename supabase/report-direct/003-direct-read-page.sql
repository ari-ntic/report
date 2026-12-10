begin;

create table if not exists ntic_report_private.direct_profiles (
  email text primary key check (email = lower(btrim(email)) and email <> ''),
  display_name text not null default '',
  initials text not null default ''
);
alter table ntic_report_private.direct_profiles enable row level security;
revoke all on table ntic_report_private.direct_profiles from public, anon, authenticated;

create or replace function ntic_report_private.report_cell_time(value jsonb, format text)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when jsonb_typeof(value) = 'object' and (value->>'dateMillis') ~ '^[0-9]+$'
      then to_char(to_timestamp((value->>'dateMillis')::double precision / 1000) at time zone 'Asia/Tokyo', format)
    else coalesce(value #>> '{}','')
  end;
$$;

create or replace function ntic_report_private.read_report_page(p_token text, p_filters jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  data jsonb;
  needle text;
  company_filter text;
  category_filter text;
  urgency_filter text;
  requested_page integer := 1;
  result jsonb;
begin
  perform ntic_report_private.require_direct_grant(p_token);
  select sheets into strict data from ntic_report_private.journal_store;
  needle := lower(btrim(coalesce(p_filters->>'search','')));
  company_filter := lower(btrim(coalesce(p_filters->>'company','')));
  category_filter := lower(btrim(coalesce(p_filters->>'category','')));
  urgency_filter := btrim(coalesce(p_filters->>'urgency',''));
  urgency_filter := case
    when strpos(urgency_filter,'緊急') > 0 then '緊急'
    when strpos(urgency_filter,'注意') > 0 then '注意'
    when strpos(urgency_filter,'通常') > 0 then '通常'
    else urgency_filter end;
  if (p_filters->>'page') ~ '^[0-9]{1,9}$' then
    requested_page := greatest(1,(p_filters->>'page')::integer);
  end if;

  with removed as (
    select cell->>1 as kind, cell->>2 as report_id, cell->>3 as target_id
    from jsonb_array_elements(data->'Jurnal_Trash') with ordinality as r(cell,pos)
    where pos > 1 and cell->>4 <> 'RESTORED'
  ), filtered as (
    select cell, pos, cell->>13 as id,
           btrim(ntic_report_private.report_cell_time(cell->1,'YYYY-MM-DD')) as event_date,
           ntic_report_private.report_cell_time(cell->14,'YYYY-MM-DD HH24:MI:SS') as recorded_at
    from jsonb_array_elements(data->'Jurnal') with ordinality as r(cell,pos)
    where pos > 1 and coalesce(cell->>13,'') <> ''
      and not exists(select 1 from removed where kind = 'report' and report_id = cell->>13)
      and (company_filter in ('','all','undefined') or lower(btrim(cell->>3)) = company_filter)
      and (category_filter in ('','all','undefined') or lower(btrim(cell->>4)) = category_filter)
      and (urgency_filter in ('','ALL','undefined') or strpos(cell->>0,urgency_filter) > 0)
      and (needle in ('','undefined') or exists (
        select 1 from generate_series(2,6) as field(idx)
        where strpos(lower(cell->>idx),needle) > 0
      ))
  ), totals as (
    select count(*)::integer as item_count, greatest(1,ceil(count(*) / 50.0))::integer as page_count
    from filtered
  ), page_meta as (
    select item_count, page_count, least(page_count,requested_page) as current_page from totals
  ), page_rows as (
    select * from filtered
    order by event_date collate "C" desc, recorded_at collate "C" desc, pos
    limit 50 offset (select (current_page-1)*50 from page_meta)
  ), rendered as (
    select row.pos, row.event_date, row.recorded_at,
      jsonb_build_object(
        'id',row.id,'recordedAt',row.recorded_at,'tanggal',row.event_date,
        'urgensi',btrim(coalesce(row.cell->>0,'')),'nama',btrim(coalesce(row.cell->>2,'')),
        'perusahaan',btrim(coalesce(row.cell->>3,'')),'kategori',btrim(coalesce(row.cell->>4,'')),
        'catatan',coalesce(row.cell->>5,''),'catatanFollowUp',coalesce(row.cell->>6,''),
        'status',btrim(coalesce(row.cell->>7,'')),'fotoUrls',photos.urls,
        'fotoUrl',coalesce(photos.urls->>0,''),'followHistory',
        coalesce(history.items,case when btrim(coalesce(row.cell->>6,'')) <> '' then
          jsonb_build_array(jsonb_build_object('id','legacy-'||row.id,'note',row.cell->>6,'eventDate','','legacy',true))
        else '[]'::jsonb end),
        'authorName',coalesce(profile.display_name,''),'authorInitials',coalesce(profile.initials,'')
      ) as entry
    from page_rows row
    left join ntic_report_private.direct_report_authors authors on authors.report_id = row.id
    left join ntic_report_private.direct_profiles profile on profile.email = authors.actor_email
    cross join lateral (
      select coalesce(jsonb_agg(clean.url order by clean.pos, clean.part),'[]'::jsonb) as urls
      from (
        select distinct on (url) url, raw.pos, raw.part
        from (
          select btrim(trimmed) as url, idx as pos, part
          from generate_series(8,12) fields(idx)
          cross join lateral unnest(string_to_array(coalesce(row.cell->>idx,''),'|')) with ordinality pieces(trimmed,part)
        ) raw
        where url <> '' and not exists (
          select 1 from removed where kind = 'photo' and report_id = row.id
            and target_id in (url, substring(url from '(?:/d/|[?&]id=)([A-Za-z0-9_-]+)'))
        )
        order by url, raw.pos, raw.part
      ) clean
    ) photos
    cross join lateral (
      select jsonb_agg(jsonb_build_object(
        'id', note.cell->>0,'note',coalesce(note.cell->>4,''),
        'eventDate',ntic_report_private.report_cell_time(note.cell->3,'YYYY-MM-DD'),
        'recordedAt',ntic_report_private.report_cell_time(note.cell->2,'YYYY-MM-DD HH24:MI:SS'),
        'legacy',strpos(note.cell->>0,'legacy-') = 1)
        || case when follow_profile.email is null then '{}'::jsonb else jsonb_build_object(
          'authorName',follow_profile.display_name,'authorInitials',follow_profile.initials) end
        order by note.pos) as items
      from jsonb_array_elements(data->'TindakLanjut') with ordinality note(cell,pos)
      left join ntic_report_private.direct_profiles follow_profile on follow_profile.email = lower(btrim(note.cell->>5))
      where note.pos > 1 and note.cell->>1 = row.id and note.cell->7 = 'true'::jsonb
        and not exists(select 1 from removed where kind = 'follow' and report_id = row.id and target_id = note.cell->>0)
    ) history
  )
  select jsonb_build_object(
    'entries',coalesce((select jsonb_agg(entry order by event_date collate "C" desc,recorded_at collate "C" desc,pos) from rendered),'[]'::jsonb),
    'totalEntries', item_count, 'totalPages',page_count,'currentPage',current_page,'pageSize',50)
    into result from page_meta;
  return result;
end;
$$;

revoke all on function ntic_report_private.report_cell_time(jsonb,text) from public, anon, authenticated;
revoke all on function ntic_report_private.read_report_page(text,jsonb) from public, anon, authenticated;
commit;
