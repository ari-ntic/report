begin;

create or replace function ntic_report_private.trash_manifest(raw text)
returns jsonb language plpgsql immutable set search_path=''
as $$
begin
  return coalesce(raw::jsonb,'{}'::jsonb);
exception when invalid_text_representation then
  return '{}'::jsonb;
end;
$$;

create or replace function ntic_report_private.read_journal_trash(p_token text)
returns jsonb language plpgsql security invoker set search_path=''
as $$
declare journal jsonb; result jsonb;
begin
  perform ntic_report_private.require_direct_grant(p_token);
  select sheets into strict journal from ntic_report_private.journal_store;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',row_data->>0,'kind',row_data->>1,'entryId',row_data->>2,'targetId',row_data->>3,'state',row_data->>4,
    'name',coalesce(payload->>'name',''),'date',coalesce(payload->>'date',''),'note',coalesce(payload->>'note',''),
    'deletedAt',ntic_report_private.report_cell_time(row_data->5,'YYYY-MM-DD HH24:MI'),
    'parentInTrash',row_data->>1<>'report' and ntic_report_private.report_is_removed(journal,'report',row_data->>2)
  ) order by pos desc),'[]'::jsonb) into result
  from jsonb_array_elements(journal->'Jurnal_Trash') with ordinality trash(row_data,pos)
  cross join lateral (select ntic_report_private.trash_manifest(row_data->>7) as payload) details
  where pos>1 and row_data->>4 in ('TRASH','PURGING');
  return jsonb_build_object('success',true,'items',result);
end;
$$;

create or replace function ntic_report_private.change_journal_trash(
  p_token text,p_mode text,p_kind text,p_report_id text,p_target text,p_operation text
) returns jsonb language plpgsql security invoker set search_path=''
as $$
declare
  actor ntic_report_private.direct_grants;
  journal ntic_report_private.journal_store;
  item jsonb;
  item_idx bigint;
  report_row jsonb;
  report_idx bigint;
  item_id text;
  payload jsonb := '{}'::jsonb;
  request_ids jsonb := '[]'::jsonb;
  existing_photos text[];
  photo_url text;
  follow_note text;
  sheet_data jsonb;
  kind text := p_kind;
  entry_id text := p_report_id;
  target_id text := p_target;
begin
  actor := ntic_report_private.require_direct_grant(p_token);
  if actor.role <> 'admin' then raise sqlstate 'PT403' using message='ACCESS_DENIED: Administrator only.';end if;
  if p_mode='trash' and (not coalesce(p_kind in ('report','photo','follow'),false)
      or coalesce(p_report_id,'')='' or (coalesce(p_operation,'')<>'' and p_operation !~ '^[A-Za-z0-9_-]{8,100}$')) then
    raise sqlstate 'PT400' using message='Invalid trash request.';
  end if;
  item_id := case when p_mode='restore' then p_target
    else concat(p_kind,':',p_report_id,':',case when p_kind='report' then '' else p_target end) end;
  select * into strict journal from ntic_report_private.journal_store for update;
  sheet_data:=journal.sheets;
  select row_data,pos-1 into item,item_idx from jsonb_array_elements(sheet_data->'Jurnal_Trash')
  with ordinality t(row_data,pos) where pos>1 and row_data->>0=item_id;
  if p_mode='restore' then
    if item is null then return jsonb_build_object('success',false,'message','Item not found'); end if;
    if item->>4='RESTORED' then return jsonb_build_object('success',true);end if;
    if item->>4<>'TRASH' then return jsonb_build_object('success',false,'message','Cleanup has started; restore is unavailable.');end if;
    kind:=item->>1;entry_id:=item->>2;target_id:=item->>3;
  end if;
  select row_data,pos-1 into report_row,report_idx from jsonb_array_elements(sheet_data->'Jurnal')
  with ordinality j(row_data,pos) where pos>1 and row_data->>13=entry_id;
  if p_mode='restore' then
    if kind<>'report' and ntic_report_private.report_is_removed(sheet_data,'report',entry_id) then
      return jsonb_build_object('success',false,'message','先に報告を復元してください。 / Restore the report first.');
    end if;
    if report_row is null then return jsonb_build_object('success',false,'message','Original report is missing.');end if;
    sheet_data:=jsonb_set(sheet_data,array['Jurnal_Trash',item_idx::text,'4'],'"RESTORED"'::jsonb);
  else
    if item is not null then
      payload:=coalesce((item->>7)::jsonb,'{}'::jsonb);
      request_ids:=coalesce(payload->'requestIds','[]'::jsonb);
      if coalesce(p_operation,'')<>'' and request_ids ? p_operation then
        return jsonb_build_object('success',true,'alreadyRemoved',true);
      end if;
      if item->>4<>'RESTORED' then
        if coalesce(p_operation,'')<>'' then
          payload:=jsonb_set(payload,'{requestIds}',request_ids||jsonb_build_array(p_operation));
          update ntic_report_private.journal_store set sheets=jsonb_set(sheet_data,
            array['Jurnal_Trash',item_idx::text,'7'],to_jsonb(payload::text)),revision=gen_random_uuid(),updated_at=clock_timestamp()
            where singleton=journal.singleton;
        end if;
        return jsonb_build_object('success',true,'alreadyRemoved',true);
      end if;
    end if;
    if report_row is null then return jsonb_build_object('success',false,'message','Report not found.');end if;
    if kind<>'report' and ntic_report_private.report_is_removed(sheet_data,'report',entry_id) then
      return jsonb_build_object('success',false,'message','報告はごみ箱にあります。 / Report is in trash.');
    end if;
    if coalesce(p_operation,'')<>'' then request_ids:=request_ids||jsonb_build_array(p_operation);end if;
    payload:=jsonb_build_object('name',report_row->>2,'date',ntic_report_private.report_cell_time(report_row->1,'YYYY-MM-DD'),
      'note',report_row->>5,'requestIds',request_ids);
    existing_photos:=ntic_report_private.report_photo_urls(report_row);
    if kind='report' then
      payload:=payload||jsonb_build_object('fileIds',(select coalesce(jsonb_agg(id),'[]'::jsonb)
        from (select ntic_report_private.drive_id(url) as id from unnest(existing_photos) p(url)) ids where id is not null));
    elsif kind='photo' then
      select url into photo_url from unnest(existing_photos) p(url) where coalesce(ntic_report_private.drive_id(url),url)=target_id limit 1;
      if not found then return jsonb_build_object('success',false,'message','写真が見つかりません。 / Photo not found.');end if;
      payload:=payload||jsonb_build_object('url',photo_url,'fileIds',case when ntic_report_private.drive_id(photo_url) is null
        then '[]'::jsonb else jsonb_build_array(ntic_report_private.drive_id(photo_url)) end);
    else
      select f.item->>4 into follow_note from ntic_report_private.report_followups(sheet_data,entry_id) f where f.item->>0=target_id;
      if not found and target_id='legacy-'||entry_id and btrim(coalesce(report_row->>6,''))<>'' then
        follow_note:=report_row->>6;
        sheet_data:=jsonb_set(sheet_data,'{TindakLanjut}',(sheet_data->'TindakLanjut')||
          jsonb_build_array(jsonb_build_array(target_id,entry_id,'','',follow_note,'','',true)));
      end if;
      if follow_note is null then return jsonb_build_object('success',false,'message','対応記録が見つかりません。 / Follow-up not found.');end if;
      payload:=payload||jsonb_build_object('note',follow_note);
    end if;
    item:=jsonb_build_array(item_id,kind,entry_id,case when kind='report' then '' else target_id end,'TRASH',
      jsonb_build_object('dateMillis',floor(extract(epoch from clock_timestamp())*1000)::bigint),actor.actor_email,payload::text);
    if item_idx is null then sheet_data:=jsonb_set(sheet_data,'{Jurnal_Trash}',(sheet_data->'Jurnal_Trash')||jsonb_build_array(item));
    else sheet_data:=jsonb_set(sheet_data,array['Jurnal_Trash',item_idx::text],item);end if;
  end if;
  if kind='follow' then
    select f.item->>4 into follow_note from ntic_report_private.report_followups(sheet_data,entry_id) f order by idx desc limit 1;
    sheet_data:=jsonb_set(sheet_data,array['Jurnal',report_idx::text,'6'],to_jsonb(coalesce(follow_note,'')));
  end if;
  update ntic_report_private.journal_store set sheets=sheet_data,revision=gen_random_uuid(),updated_at=clock_timestamp()
  where singleton=journal.singleton;
  return jsonb_build_object('success',true);
end;
$$;

revoke all on function ntic_report_private.trash_manifest(text) from public,anon,authenticated;
revoke all on function ntic_report_private.read_journal_trash(text) from public,anon,authenticated;
revoke all on function ntic_report_private.change_journal_trash(text,text,text,text,text,text) from public,anon,authenticated;
commit;
