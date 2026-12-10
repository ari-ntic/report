begin;

create or replace function ntic_report_private.direct_report_dashboard(p_token text)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  recent jsonb := ntic_report_private.read_report_page(p_token,'{"order":"input"}')->'entries';
  completed jsonb := ntic_report_private.read_report_page(p_token,'{"order":"input","status":"完了"}')->'entries';
  attention jsonb := ntic_report_private.read_report_page(p_token,'{"status":"未対応"}')->'entries';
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
language plpgsql security invoker set search_path = ''
as $$
declare
  data jsonb;
  entries jsonb;
begin
  perform ntic_report_private.require_direct_grant(p_token);
  select sheets into strict data from ntic_report_private.journal_store;
  with visible_reports as (
    select j.cell->>13 as id,j.cell as report,j.pos
    from jsonb_array_elements(data->'Jurnal') with ordinality j(cell,pos)
    where j.pos>1 and coalesce(j.cell->>13,'')<>''
      and not ntic_report_private.report_is_removed(data,'report',j.cell->>13)
  ), marks as (
    select r.id,r.report,r.pos,f.idx,f.item->>0 as follow_id,
           f.item->>4 as note,ntic_report_private.report_cell_time(f.item->3,'YYYY-MM-DD') as follow_date,
           ntic_report_private.report_cell_time(f.item->2,'YYYY-MM-DD HH24:MI:SS') as recorded_at,
           f.item->>6 as status,lower(btrim(coalesce(f.item->>5,''))) as actor,
           strpos(f.item->>0,'legacy-')=1 as is_legacy
    from visible_reports r cross join lateral ntic_report_private.report_followups(data,r.id,true) f
    where btrim(coalesce(f.item->>4,'')) <> ''
  ), events as (
    select * from marks
    union all
    select r.id,r.report,r.pos,r.pos,'legacy-'||r.id,r.report->>6,'','','','',true
    from visible_reports r
    where btrim(coalesce(r.report->>6,''))<>'' and not exists(select 1 from marks where id=r.id)
  ), ranked as (
    select events.*,row_number() over (order by
      coalesce(nullif(follow_date,''),ntic_report_private.report_cell_time(report->1,'YYYY-MM-DD')) collate "C" desc,
      recorded_at collate "C" desc,idx,pos) as latest
    from events
  ), first_per_report as (
    select distinct on (id) * from ranked order by id,latest
  ), latest_rows as (
    select * from first_per_report order by latest limit 8
  )
  select coalesce(jsonb_agg(
    (ntic_report_private.read_report_page(p_token,jsonb_build_object('reportId',e.id))->'entries'->0)
    || jsonb_build_object('followUpId',e.follow_id,'followNote',e.note,'followDate',e.follow_date,
       'followRecordedAt',e.recorded_at,'followStatus',e.status,'followLegacy',e.is_legacy,'followOrder',e.idx,
       'followAuthorName',coalesce(profile.display_name,''))
    order by e.latest),'[]'::jsonb)
  into entries
  from latest_rows e
  left join ntic_report_private.direct_report_authors authors on authors.report_id=e.id
  left join ntic_report_private.direct_profiles profile on profile.email=coalesce(nullif(e.actor,''),authors.actor_email,
    (select owner_email from ntic_report_private.direct_preferences where singleton));
  return jsonb_build_object('entries',entries);
end;
$$;
revoke all on function ntic_report_private.direct_report_dashboard(text) from public,anon,authenticated;
revoke all on function ntic_report_private.direct_recent_followups(text) from public,anon,authenticated;
commit;
