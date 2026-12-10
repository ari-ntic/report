begin;

create or replace function ntic_report_private.save_report_editor_package(p_token text, p_edit jsonb)
returns jsonb language plpgsql security invoker set search_path=''
as $$
declare
  actor ntic_report_private.direct_grants;
  result jsonb;
  removal jsonb;
  ref text;
  target text;
  target_report_id text := p_edit->>'entryId';
  requested_ids text[];
  canonical_urls text[];
  report_row jsonb;
  report_idx bigint;
  journal ntic_report_private.journal_store;
  urls text[];
  photo_url text;
  i integer;
  visible_count integer;
begin
  actor:=ntic_report_private.require_direct_grant(p_token);
  if jsonb_typeof(p_edit->'newPhotoIds') is distinct from 'array'
    or jsonb_typeof(p_edit->'removedActions') is distinct from 'array'
    or jsonb_typeof(p_edit->'removedPhotos') is distinct from 'array'
    or jsonb_array_length(p_edit->'removedActions')>100 or jsonb_array_length(p_edit->'removedPhotos')>5 then
    raise sqlstate 'PT400' using message='Invalid editor package.';
  end if;
  if actor.role<>'admin' and (jsonb_array_length(p_edit->'removedActions')>0 or jsonb_array_length(p_edit->'removedPhotos')>0) then
    raise sqlstate 'PT403' using message='ACCESS_DENIED: Administrator only.';
  end if;
  requested_ids:=array(select jsonb_array_elements_text(p_edit->'newPhotoIds'));
  result:=ntic_report_private.direct_change_report(p_token,target_report_id,
    p_edit||'{"newPhotoIds":[],"removedPhotos":[],"removedActions":[]}'::jsonb,null,p_edit->'added');
  if result->>'success' is distinct from 'true' then return result;end if;

  for removal in
    select jsonb_build_object('kind','follow','id',value) from jsonb_array_elements(p_edit->'removedActions')
    union all select jsonb_build_object('kind','photo','id',value) from jsonb_array_elements(p_edit->'removedPhotos')
  loop
    ref:=removal->>'kind';
    target:=removal->'id'#>>'{}';
    result:=ntic_report_private.change_journal_trash(p_token,'trash',ref,target_report_id,target,p_edit->>'operationId');
    if result->>'success' is distinct from 'true' then
      raise sqlstate 'PT409' using message=coalesce(result->>'message','Unable to move item to trash.');
    end if;
  end loop;

  if cardinality(requested_ids)>0 then
    select * into strict journal from ntic_report_private.journal_store for update;
    select row_data,pos-1 into strict report_row,report_idx from jsonb_array_elements(journal.sheets->'Jurnal')
      with ordinality j(row_data,pos) where pos>1 and row_data->>13=target_report_id;
    urls:=ntic_report_private.report_photo_urls(report_row);
    canonical_urls:=ntic_report_private.claim_photo_urls(requested_ids,target_report_id,actor.actor_email,urls);
    foreach photo_url in array canonical_urls loop
      if not photo_url=any(urls) then urls:=array_append(urls,photo_url);end if;
    end loop;
    select count(*) into visible_count from unnest(urls) p(url)
    where not ntic_report_private.report_is_removed(journal.sheets,'photo',target_report_id,coalesce(ntic_report_private.drive_id(url),url));
    if visible_count>5 then raise sqlstate 'PT409' using message='A report can have up to 5 photos.';end if;
    for i in 1..5 loop
      report_row:=jsonb_set(report_row,array[(7+i)::text],to_jsonb(coalesce(urls[i],'')));
    end loop;
    if cardinality(urls)>5 then
      report_row:=jsonb_set(report_row,'{8}',to_jsonb(urls[1]||'|'||array_to_string(urls[6:cardinality(urls)],'|')));
    end if;
    update ntic_report_private.journal_store set sheets=jsonb_set(journal.sheets,array['Jurnal',report_idx::text],report_row),
      revision=gen_random_uuid(),updated_at=clock_timestamp() where singleton=journal.singleton;
    update ntic_report_private.direct_photo_links l set attached=true where l.file_id=any(requested_ids)
      and l.report_id=target_report_id and l.actor_email=actor.actor_email;
  end if;
  return jsonb_build_object('success',true,'partial',false,'message','','photoFileIds',to_jsonb(requested_ids));
end;
$$;

create or replace function ntic_report_private.change_journal_trash_batch(
  p_token text,p_mode text,p_ids jsonb,p_operation text
) returns jsonb
language plpgsql security invoker set search_path=''
as $$
declare
  actor ntic_report_private.direct_grants;
  item_id text;
  result jsonb;
  results jsonb:='[]';
begin
  actor:=ntic_report_private.require_direct_grant(p_token);
  if actor.role<>'admin' then raise sqlstate 'PT403' using message='ACCESS_DENIED: Administrator only.';end if;
  if jsonb_typeof(p_ids) is distinct from 'array' or jsonb_array_length(p_ids)>(case when p_mode='restore' then 5 else 10 end)
    or (p_mode='trash' and not coalesce(p_operation ~ '^[A-Za-z0-9_-]{8,100}$',false)) then
    raise sqlstate 'PT400' using message='Invalid trash batch.';
  end if;
  for item_id in select id from jsonb_array_elements_text(p_ids) v(id)
    group by id order by (p_mode='restore' and id like 'report:%') desc,id loop
    begin
      if p_mode='restore' then result:=ntic_report_private.change_journal_trash(p_token,'restore',null,null,item_id,null);
      else result:=ntic_report_private.change_journal_trash(p_token,'trash','report',item_id,'',p_operation);end if;
    exception when others then
      result:=jsonb_build_object('success',false,'retryable',true,'message','Could not complete this trash operation.');
    end;
    results:=results||jsonb_build_array(result||jsonb_build_object(case when p_mode='restore' then 'id' else 'entryId' end,item_id));
  end loop;
  return jsonb_build_object('success',true,'results',results);
end;
$$;

revoke all on function ntic_report_private.save_report_editor_package(text,jsonb) from public,anon,authenticated;
revoke all on function ntic_report_private.change_journal_trash_batch(text,text,jsonb,text) from public,anon,authenticated;
commit;
