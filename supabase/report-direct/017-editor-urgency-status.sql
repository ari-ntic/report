begin;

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
    -- Raising a normal report opens follow-up just like a new flagged report.
    -- Preserve explicit status and the disposition of already flagged reports.
    if nullif(p_target_status,'') is null and original_status='完了'
      and coalesce(report_row->>0,'') not like '%注意%'
      and coalesce(report_row->>0,'') not like '%緊急%'
      and p_edit->>'urgency' in ('🟡 注意','🔴 緊急') then
      next_status := '未対応';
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

commit;
