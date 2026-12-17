begin;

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
  report_filter text;
  input_order boolean;
  attention_only boolean;
  completed_only boolean;
  followups_only boolean;
  page_size integer := 50;
  requested_page integer := 1;
  result jsonb;
begin
  perform ntic_report_private.require_direct_grant(p_token);
  select sheets into strict data from ntic_report_private.journal_store;
  needle := lower(btrim(coalesce(p_filters->>'search','')));
  company_filter := lower(btrim(coalesce(p_filters->>'company','')));
  category_filter := lower(btrim(coalesce(p_filters->>'category','')));
  urgency_filter := btrim(coalesce(p_filters->>'urgency',''));
  report_filter := coalesce(p_filters->>'reportId','');
  input_order := coalesce(p_filters->>'order','')='input';
  attention_only := p_filters->>'status' is not distinct from '未対応';
  completed_only := p_filters->>'status' is not distinct from '完了';
  followups_only := p_filters->>'feed' is not distinct from 'followups';
  if p_filters->'preview' = 'true'::jsonb and (attention_only or followups_only) then
    page_size := 10;
  end if;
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
  ), latest_followups as (
    select distinct on (f.cell->>1) f.cell->>1 as report_id,
           coalesce(nullif(ntic_report_private.report_cell_time(f.cell->2,'YYYY-MM-DD HH24:MI:SS'),''),
                    ntic_report_private.report_cell_time(f.cell->3,'YYYY-MM-DD')) as followed_at,
           f.cell->>6 as follow_status
    from jsonb_array_elements(case when followups_only then data->'TindakLanjut' else '[]'::jsonb end)
      with ordinality as f(cell,pos)
    where f.pos > 1 and f.cell->7 = 'true'::jsonb and btrim(coalesce(f.cell->>4,'')) <> ''
      and not exists(select 1 from removed where kind='follow' and report_id=f.cell->>1 and target_id=f.cell->>0)
order by f.cell->>1, 2 desc, f.pos desc
  ), filtered as (
    select cell, pos, cell->>13 as id,
           btrim(ntic_report_private.report_cell_time(cell->1,'YYYY-MM-DD')) as event_date,
           ntic_report_private.report_cell_time(cell->14,'YYYY-MM-DD HH24:MI:SS') as recorded_at,
           coalesce(nullif(followed.followed_at,''),ntic_report_private.report_cell_time(cell->1,'YYYY-MM-DD')) as followed_at,
           coalesce(nullif(followed.follow_status,''),cell->>7) as follow_status
    from jsonb_array_elements(data->'Jurnal') with ordinality as r(cell,pos)
    left join latest_followups followed on followed.report_id = cell->>13
    where pos > 1 and coalesce(cell->>13,'') <> ''
      and (report_filter = '' or cell->>13 = report_filter)
      and (not attention_only or btrim(cell->>7)='未対応')
      and (not completed_only or btrim(cell->>7)='完了')
      and (not followups_only or followed.report_id is not null or (
        btrim(coalesce(cell->>6,'')) <> ''
        and not exists(select 1 from removed where kind='follow' and report_id=cell->>13 and target_id='legacy-'||(cell->>13))
      ))
      and not exists(select 1 from removed where kind = 'report' and report_id = cell->>13)
      and (company_filter in ('','all','undefined') or lower(btrim(cell->>3)) = company_filter)
      and (category_filter in ('','all','undefined') or lower(btrim(cell->>4)) = category_filter)
      and (urgency_filter in ('','ALL','undefined') or strpos(cell->>0,urgency_filter) > 0)
      and (needle in ('','undefined') or exists (
        select 1 from generate_series(2,6) as field(idx)
        where strpos(lower(cell->>idx),needle) > 0
      ))
  ), totals as (
    select count(*)::integer as item_count, greatest(1,ceil(count(*) / page_size::numeric))::integer as page_count
    from filtered
  ), page_meta as (
    select item_count, page_count, least(page_count,requested_page) as current_page from totals
  ), page_rows as (
    select filtered.*, row_number() over (order by
      case when attention_only then strpos(cell->>0,'緊急')>0 else false end desc,
      (case when followups_only then followed_at when input_order then '' else event_date end) collate "C" desc,
      recorded_at collate "C" desc, pos) as view_rank
    from filtered
    order by view_rank
    limit page_size offset (select (current_page-1)*page_size from page_meta)
  ), rendered as (
    select row.view_rank,
      jsonb_build_object(
        'id',row.id,'recordedAt',row.recorded_at,'tanggal',row.event_date,
        'urgensi',btrim(coalesce(row.cell->>0,'')),'nama',btrim(coalesce(row.cell->>2,'')),
        'perusahaan',btrim(coalesce(row.cell->>3,'')),'kategori',btrim(coalesce(row.cell->>4,'')),
        'nationality',coalesce(nationality.value,''),
        'catatan',coalesce(row.cell->>5,''),'catatanFollowUp',coalesce(row.cell->>6,''),
        'status',btrim(coalesce(row.cell->>7,'')),'fotoUrls',photos.urls,
        'fotoUrl',coalesce(photos.urls->>0,''),'followHistory',
        coalesce(history.items,case when btrim(coalesce(row.cell->>6,'')) <> '' then
          jsonb_build_array(jsonb_build_object('id','legacy-'||row.id,'note',row.cell->>6,'eventDate','','legacy',true))
        else '[]'::jsonb end),
        'authorName',coalesce(profile.display_name,''),'authorInitials',coalesce(profile.initials,'')
      ) || case when followups_only then jsonb_build_object('followStatus',row.follow_status)
           else '{}'::jsonb end as entry
    from page_rows row
    left join ntic_report_private.direct_report_authors authors on authors.report_id = row.id
    left join ntic_report_private.direct_profiles profile on profile.email = coalesce(authors.actor_email,
      (select owner_email from ntic_report_private.direct_preferences where singleton))
    left join ntic_report_private.direct_nationalities nationality
      on nationality.name_key = lower(regexp_replace(upper(normalize(row.cell->>2,NFKC)), '[[:space:]・･.,''’`-]', '', 'g'))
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
    'entries',coalesce((select jsonb_agg(entry order by view_rank) from rendered),'[]'::jsonb),
    'totalEntries', item_count, 'totalPages',page_count,'currentPage',current_page,'pageSize',page_size)
    || case when followups_only then '{"feed":"followups"}'::jsonb
            when attention_only then '{"status":"未対応"}'::jsonb else '{}'::jsonb end
    into result from page_meta;
  return result;
end;
$$;

create or replace function ntic_report_private.direct_report_dashboard(p_token text)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  recent jsonb := ntic_report_private.read_report_page(p_token,'{"order":"input"}')->'entries';
  completed jsonb := ntic_report_private.read_report_page(p_token,'{"order":"input","status":"完了"}')->'entries';
  attention jsonb := ntic_report_private.read_report_page(p_token,'{"status":"未対応","preview":true}')->'entries';
begin
  if jsonb_array_length(completed)=0 then completed:=recent; end if;
  return jsonb_build_object(
    'latestReports',jsonb_path_query_array(recent,'$[0 to 4]'),
    'latestActivity',jsonb_path_query_array(completed,'$[0 to 7]'),
    'attentionList',attention,'latestPhotos','[]'::jsonb,'totalPhotos',0
  );
end;
$$;

create or replace function ntic_report_private.direct_recent_followups(p_token text)
returns jsonb
language sql security invoker set search_path = ''
as $$
  select ntic_report_private.read_report_page(p_token,'{"feed":"followups","preview":true}');
$$;

commit;
