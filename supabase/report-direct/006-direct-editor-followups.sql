begin;

create or replace function ntic_report_private.report_is_removed(
  data jsonb, kind text, report_id text, target text default null
) returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from jsonb_array_elements(data->'Jurnal_Trash') with ordinality t(row_data,pos)
    where pos > 1 and row_data->>1 = kind and row_data->>2 = report_id
      and (target is null or row_data->>3 = target) and row_data->>4 is distinct from 'RESTORED'
  );
$$;

create or replace function ntic_report_private.report_followups(
  data jsonb, report_id text, applied_only boolean default false
) returns table (idx bigint, item jsonb)
language sql stable set search_path = ''
as $$
  select pos-1, row_data
  from jsonb_array_elements(data->'TindakLanjut') with ordinality f(row_data,pos)
  where pos > 1 and row_data->>1 = report_id
    and (not applied_only or row_data->7 = 'true'::jsonb)
    and not ntic_report_private.report_is_removed(data,'follow',report_id,row_data->>0)
  order by pos;
$$;

create or replace function ntic_report_private.report_today()
returns text
language sql stable set search_path = ''
as $$ select to_char(now() at time zone 'Asia/Tokyo','YYYY-MM-DD'); $$;

create or replace function ntic_report_private.report_event_date_valid(input text)
returns boolean
language plpgsql stable set search_path = ''
as $$
begin
  return coalesce(input ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and to_char(input::date,'YYYY-MM-DD')=input and input <= ntic_report_private.report_today(),false);
exception when invalid_datetime_format or datetime_field_overflow then
  return false;
end;
$$;

create or replace function ntic_report_private.direct_report_detail(
  p_token text, p_report_id text, p_history_only boolean
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  data jsonb;
  report jsonb;
  history jsonb;
begin
  -- The page converter applies the same report and photo visibility rules.
  report := ntic_report_private.read_report_page(p_token,jsonb_build_object('reportId',p_report_id))->'entries'->0;
  if report is null then
    return jsonb_build_object('success',false,'history','[]'::jsonb,'message','Report not available');
  end if;
  select sheets into strict data from ntic_report_private.journal_store;
  select jsonb_agg(jsonb_build_object(
    'id',item->>0,'recordedAt',ntic_report_private.report_cell_time(item->2,'YYYY-MM-DD HH24:MI:SS'),
    'eventDate',ntic_report_private.report_cell_time(item->3,'YYYY-MM-DD'),
    'note',coalesce(item->>4,''),'status',coalesce(item->>6,''),'legacy',strpos(item->>0,'legacy-')=1,
    'entryId',p_report_id,'rowNumber',idx+1,'applied',item->7 = 'true'::jsonb)
    || case when profile.email is null then '{}'::jsonb else jsonb_build_object(
      'authorName',profile.display_name,'authorInitials',profile.initials) end order by idx)
  into history
  from ntic_report_private.report_followups(data,p_report_id) f
  left join ntic_report_private.direct_profiles profile on profile.email=lower(btrim(f.item->>5));
  if history is null then
    history := case when btrim(report->>'catatanFollowUp') <> '' then jsonb_build_array(
      jsonb_build_object('id','legacy-'||p_report_id,'recordedAt','','eventDate','','note',report->>'catatanFollowUp',
        'status','','legacy',true)) else '[]'::jsonb end;
  end if;
  if p_history_only then
    return jsonb_build_object('success',true,'history',history,'recordedAt',report->>'recordedAt',
      'today',ntic_report_private.report_today());
  end if;
  return jsonb_build_object('success',true,'report',report-'followHistory','history',history,'photos',(
    select coalesce(jsonb_agg(jsonb_build_object('url',url,'id',
      coalesce(substring(url from '(?:/d/|[?&]id=)([A-Za-z0-9_-]+)'),url)) order by pos),'[]'::jsonb)
    from jsonb_array_elements_text(report->'fotoUrls') with ordinality photos(url,pos)
  ));
end;
$$;

-- Update one report and its follow-up table under the existing journal row
-- lock. Old GAS writes use an expected revision and cannot overwrite this one.
create or replace function ntic_report_private.direct_change_report(
  p_token text, p_report_id text, p_edit jsonb, p_target_status text, p_new_notes jsonb
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  actor ntic_report_private.direct_grants;
  journal ntic_report_private.journal_store;
  report_row jsonb;
  report_idx bigint;
  notes jsonb;
  note_action jsonb;
  target_id text;
  note_idx bigint;
  receipt jsonb;
  original_status text;
  next_status text;
  latest_note text;
  added_at timestamptz := clock_timestamp();
  edit_mode boolean := p_edit is not null;
  duplicate boolean := false;
  history_count integer;
begin
  actor := ntic_report_private.require_direct_grant(p_token);
  select * into strict journal from ntic_report_private.journal_store for update;
  select row_data,pos-1 into report_row,report_idx
  from jsonb_array_elements(journal.sheets->'Jurnal') with ordinality r(row_data,pos)
  where pos > 1 and row_data->>13 = p_report_id;
  if not found or ntic_report_private.report_is_removed(journal.sheets,'report',p_report_id) then
    return jsonb_build_object('success',false,'message','報告が見つかりません。 / Report not found.');
  end if;
  original_status := report_row->>7;
  next_status := coalesce(nullif(p_target_status,''),case
    when edit_mode then original_status when original_status='未対応' then '完了' else '未対応' end);
  if next_status not in ('未対応','完了') or next_status is null then
    return jsonb_build_object('success',false,'message','無効な状態です。 / Invalid status.');
  end if;
  notes := journal.sheets->'TindakLanjut';
  select count(*) into history_count from ntic_report_private.report_followups(journal.sheets,p_report_id);

  if edit_mode then
    if p_edit->'newPhotoIds' is distinct from '[]'::jsonb
      or p_edit->'removedPhotos' is distinct from '[]'::jsonb
      or p_edit->'removedActions' is distinct from '[]'::jsonb
      or jsonb_typeof(p_edit->'actions') is distinct from 'array'
      or jsonb_typeof(p_new_notes) is distinct from 'array'
      or jsonb_array_length(p_edit->'actions') > 100 or jsonb_array_length(p_new_notes) > 20 then
      raise sqlstate 'PT400' using message = 'Unsupported editor payload.';
    end if;
    if not coalesce(p_edit->>'urgency' in ('🟢 通常','🟡 注意','🔴 緊急'),false)
      or btrim(coalesce(p_edit->>'category','')) = '' or btrim(coalesce(p_edit->>'note','')) = ''
      or not ntic_report_private.report_event_date_valid(p_edit->>'date') then
      return jsonb_build_object('success',false,'message','入力内容と発生日を確認してください。 / Please check report fields and date.');
    end if;
    report_row := jsonb_set(jsonb_set(jsonb_set(jsonb_set(report_row,'{0}',p_edit->'urgency'),'{1}',p_edit->'date'),
      '{4}',to_jsonb(btrim(p_edit->>'category'))),'{5}',to_jsonb(btrim(p_edit->>'note')));
    for note_action in select value from jsonb_array_elements(p_edit->'actions') loop
      target_id := note_action->>'id';
      if target_id is null or btrim(coalesce(note_action->>'note','')) = '' then
        return jsonb_build_object('success',false,'message','対応内容を確認してください。 / Please check follow-up notes.');
      end if;
      select idx into note_idx from ntic_report_private.report_followups(journal.sheets,p_report_id) where item->>0=target_id;
      if found then
        notes := jsonb_set(notes,array[note_idx::text,'4'],to_jsonb(btrim(note_action->>'note')));
      elsif target_id = 'legacy-'||p_report_id and history_count=0 and btrim(coalesce(report_row->>6,''))<>'' then
        report_row := jsonb_set(report_row,'{6}',to_jsonb(btrim(note_action->>'note')));
      else
        return jsonb_build_object('success',false,'message','Follow-up not available');
      end if;
    end loop;
  end if;

  for note_action in select value from jsonb_array_elements(coalesce(p_new_notes,'[]'::jsonb)) loop
    target_id := coalesce(nullif(note_action->>'id',''),gen_random_uuid()::text);
    if btrim(coalesce(note_action->>'note','')) = '' or length(target_id) > 100
      or (edit_mode and coalesce(note_action->>'id','') = '')
      or not ntic_report_private.report_event_date_valid(coalesce(nullif(note_action->>'date',''),ntic_report_private.report_today()))
      or ntic_report_private.report_is_removed(journal.sheets,'follow',p_report_id,target_id) then
      return jsonb_build_object('success',false,'message','対応内容と対応日を確認してください。 / Please check follow-up notes and dates.');
    end if;
    select idx,item into note_idx,receipt
    from ntic_report_private.report_followups(jsonb_set(journal.sheets,'{TindakLanjut}',notes),p_report_id)
    where item->>0=target_id;
    if found then
      duplicate := true;
      if not edit_mode then
        next_status := case when receipt->7='true'::jsonb then original_status else receipt->>6 end;
      end if;
      if receipt->7 is distinct from 'true'::jsonb then
        notes := jsonb_set(notes,array[note_idx::text,'7'],'true'::jsonb);
      end if;
    else
      if history_count=0 and btrim(coalesce(report_row->>6,''))<>'' and not
        ntic_report_private.report_is_removed(journal.sheets,'follow',p_report_id,'legacy-'||p_report_id) then
        notes := notes||jsonb_build_array(jsonb_build_array('legacy-'||p_report_id,p_report_id,'','',report_row->>6,'','',true));
      end if;
      notes := notes||jsonb_build_array(jsonb_build_array(target_id,p_report_id,
        jsonb_build_object('dateMillis',floor(extract(epoch from added_at)*1000)::bigint),
        coalesce(nullif(note_action->>'date',''),ntic_report_private.report_today()),btrim(note_action->>'note'),
        actor.actor_email,next_status,true));
      history_count := history_count+1;
    end if;
  end loop;
  if history_count>0 then
    select item->>4 into latest_note
    from ntic_report_private.report_followups(jsonb_set(journal.sheets,'{TindakLanjut}',notes),p_report_id)
    order by idx desc limit 1;
    report_row := jsonb_set(report_row,'{6}',to_jsonb(coalesce(latest_note,'')));
  end if;
  report_row := jsonb_set(report_row,'{7}',to_jsonb(next_status));
  update ntic_report_private.journal_store
  set sheets=jsonb_set(jsonb_set(journal.sheets,array['Jurnal',report_idx::text],report_row),'{TindakLanjut}',notes),
    revision=gen_random_uuid(),updated_at=added_at
  where singleton=journal.singleton;
  if edit_mode then
    return jsonb_build_object('success',true,'partial',false,'photoFileIds','[]'::jsonb,'message','');
  end if;
  return jsonb_build_object('success',true,'newStatus',next_status,'alreadySaved',duplicate);
end;
$$;

revoke all on function ntic_report_private.report_is_removed(jsonb,text,text,text) from public,anon,authenticated;
revoke all on function ntic_report_private.report_followups(jsonb,text,boolean) from public,anon,authenticated;
revoke all on function ntic_report_private.report_today() from public,anon,authenticated;
revoke all on function ntic_report_private.report_event_date_valid(text) from public,anon,authenticated;
revoke all on function ntic_report_private.direct_report_detail(text,text,boolean) from public,anon,authenticated;
revoke all on function ntic_report_private.direct_change_report(text,text,jsonb,text,jsonb) from public,anon,authenticated;
commit;
