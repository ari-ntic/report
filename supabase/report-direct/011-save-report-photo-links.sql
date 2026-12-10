begin;

-- The browser supplies file IDs. Only GAS-validated claims can supply URLs.
create or replace function ntic_report_private.save_report_with_photos(
  p_token text, p_urgency text, p_name text, p_company text, p_category text,
  p_note text, p_event_date text, p_request_id text, p_photo_ids text[]
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actor ntic_report_private.direct_grants;
  journal ntic_report_private.journal_store;
  saved_row jsonb;
  existing_author text;
  now_at timestamptz := clock_timestamp();
  today date := (now_at at time zone 'Asia/Tokyo')::date;
  event_day date;
  fingerprint text;
  event_key text;
  photo_urls text[];
  report_status text;
  recorded_at text;
begin
  actor := ntic_report_private.require_direct_grant(p_token);
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9_-]{8,100}$' then
    return jsonb_build_object('success',false,'code','INVALID_REQUEST','message','送信IDが無効です。 / Invalid submission ID.');
  end if;
  if p_name is null or btrim(p_name) in ('','(未検出)','(Not Detected)') then
    return jsonb_build_object('success',false,'code','INVALID_NAME','message','氏名または会社名を確認してください。 / Check the person or company name.');
  end if;
  if p_company is null or btrim(p_company) = '' then
    return jsonb_build_object('success',false,'code','INVALID_COMPANY','message','所属企業を確認してください。 / Please check the company.');
  end if;
  if p_urgency is null or p_category is null or p_note is null or btrim(p_note) = '' then
    return jsonb_build_object('success',false,'code','INVALID_CONTENT','message','報告内容を入力してください。 / Enter report details.');
  end if;

  select * into strict journal from ntic_report_private.journal_store for update;
  if exists (
    select 1 from jsonb_array_elements(journal.sheets->'Jurnal_Trash') as trash(row_data)
    where row_data->>1 = 'report' and row_data->>2 = p_request_id and row_data->>4 <> 'RESTORED'
  ) then
    return jsonb_build_object('success',false,'code','SUBMISSION_CONFLICT','message','This report has been removed.');
  end if;
  select row_data into saved_row
  from jsonb_array_elements(journal.sheets->'Jurnal') as entries(row_data)
  where row_data->>13 = p_request_id;

  if saved_row is not null then
    select actor_email into existing_author from ntic_report_private.direct_report_authors
    where report_id = p_request_id;
    if existing_author is distinct from actor.actor_email then
      return jsonb_build_object('success',false,'code','SUBMISSION_CONFLICT','message','This submission ID already belongs to an existing report.');
    end if;
  end if;

  event_key := coalesce(nullif(p_event_date,''), saved_row->>1, to_char(today,'YYYY-MM-DD'));
  begin
    if event_key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise invalid_datetime_format;
    end if;
    event_day := event_key::date;
    if event_day > today or to_char(event_day,'YYYY-MM-DD') <> event_key then
      raise invalid_datetime_format;
    end if;
  exception when invalid_datetime_format or datetime_field_overflow then
    return jsonb_build_object('success',false,'code','INVALID_DATE','message','発生日は今日以前の日付を選択してください。 / Select a valid event date no later than today.');
  end;

  photo_urls := ntic_report_private.claim_photo_urls(
    coalesce(p_photo_ids,'{}'::text[]),p_request_id,actor.actor_email,
    ntic_report_private.report_photo_urls(saved_row)
  );
  -- Identical to the original submission format, using canonical Drive URLs.
  fingerprint := translate(encode(sha256(convert_to(
    concat('[',to_json(p_urgency),',',to_json(p_name),',',to_json(p_company),',',
           to_json(p_category),',',to_json(p_note),',',array_to_json(photo_urls),',',to_json(event_key),']'),
    'UTF8')), 'base64'), '+/', '-_');

  if saved_row is not null then
    if saved_row->>15 is distinct from fingerprint then
      return jsonb_build_object('success',false,'code','SUBMISSION_CONFLICT','message','This submission ID already belongs to different content.');
    end if;
    recorded_at := to_char(to_timestamp((saved_row->14->>'dateMillis')::double precision / 1000)
                           at time zone 'Asia/Tokyo', 'YYYY-MM-DD HH24:MI:SS');
  else
    report_status := case when strpos(p_urgency,'緊急') > 0 or strpos(p_urgency,'注意') > 0 then '未対応' else '完了' end;
    update ntic_report_private.journal_store
    set sheets = jsonb_set(journal.sheets,'{Jurnal}',(journal.sheets->'Jurnal') || jsonb_build_array(
          jsonb_build_array(p_urgency,event_key,p_name,p_company,p_category,p_note,'',report_status,
            coalesce(photo_urls[1],''),coalesce(photo_urls[2],''),coalesce(photo_urls[3],''),
            coalesce(photo_urls[4],''),coalesce(photo_urls[5],''),p_request_id,jsonb_build_object('dateMillis',floor(extract(epoch from now_at)*1000)::bigint),fingerprint))),
        revision = gen_random_uuid(),
        updated_at = now_at
    where singleton = journal.singleton;
    insert into ntic_report_private.direct_report_authors(report_id, actor_email)
    values (p_request_id, actor.actor_email);
    update ntic_report_private.direct_photo_links
    set attached=true where file_id=any(p_photo_ids) and report_id=p_request_id and actor_email=actor.actor_email;
    recorded_at := to_char(now_at at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI:SS');
  end if;
  return jsonb_build_object('success',true,'alreadySaved',saved_row is not null,'entryId',p_request_id,
                            'fotoUrls',to_jsonb(photo_urls),'requestedPhotoCount',cardinality(photo_urls),'eventDate',event_key,'recordedAt',recorded_at);
end;
$$;

revoke all on function ntic_report_private.save_report_with_photos(text,text,text,text,text,text,text,text,text[]) from public, anon, authenticated;
commit;
