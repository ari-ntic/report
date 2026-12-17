begin;

create or replace function ntic_report_private.report_company_key(input text)
returns text language sql immutable set search_path = ''
as $$
  with formatted as (
    select btrim(regexp_replace(normalize(coalesce(input,''),NFKC),U&'[[:space:]\FEFF]+',' ','g')) as display
  ), names as (
    select display, btrim(regexp_replace(display,'^(株式会社|[(]株[)])[ ]*|[ ]*(株式会社|[(]株[)])(?= |$)','','g')) as company
    from formatted
  )
  select lower(replace(coalesce(nullif(company,''),display),' ','')) from names;
$$;

create or replace function ntic_report_private.report_company_labels(master jsonb, reports jsonb)
returns table (company_key text, label text)
language sql immutable set search_path = ''
as $$
  with candidates as (
    select name, 0 as priority, position
    from jsonb_array_elements_text(case when jsonb_typeof(master)='array' then master else '[]'::jsonb end)
      with ordinality as c(name,position)
    union all
    select row_data->>3, 1, position
    from jsonb_array_elements(case when jsonb_typeof(reports)='array' then reports else '[]'::jsonb end)
      with ordinality as r(row_data,position) where position>1
  ), labels as (
    select ntic_report_private.report_company_key(name) as key,
           btrim(regexp_replace(normalize(coalesce(name,''),NFKC),U&'[[:space:]\FEFF]+',' ','g')) as display,
           priority, position
    from candidates
  )
  select distinct on (key) key,display from labels where key<>'' order by key,priority,position;
$$;

revoke all on function ntic_report_private.report_company_key(text) from public,anon,authenticated;
revoke all on function ntic_report_private.report_company_labels(jsonb,jsonb) from public,anon,authenticated;

create or replace function ntic_report_private.read_report_page(p_token text, p_filters jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  data jsonb;
  needle text;
  company_needle text;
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
  company_filter := ntic_report_private.report_company_key(p_filters->>'company');
  company_needle := ntic_report_private.report_company_key(needle);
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
      and (company_filter in ('','all','undefined') or ntic_report_private.report_company_key(cell->>3) = company_filter)
      and (category_filter in ('','all','undefined') or lower(btrim(cell->>4)) = category_filter)
      and (urgency_filter in ('','ALL','undefined') or strpos(cell->>0,urgency_filter) > 0)
      and (needle in ('','undefined')
        or (company_needle<>'' and strpos(ntic_report_private.report_company_key(cell->>3),company_needle)>0)
        or exists (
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
  ), company_labels as (
    select * from ntic_report_private.report_company_labels(
      (select payload->'companies' from ntic_report_private.read_model where name='master'),data->'Jurnal')
  ), rendered as (
    select row.view_rank,
      jsonb_build_object(
        'id',row.id,'recordedAt',row.recorded_at,'tanggal',row.event_date,
        'urgensi',btrim(coalesce(row.cell->>0,'')),
        'nama',case when company.label is not null and ntic_report_private.report_company_key(row.cell->>2)=company.company_key
          then company.label else btrim(coalesce(row.cell->>2,'')) end,
        'perusahaan',coalesce(company.label,btrim(coalesce(row.cell->>3,''))),'kategori',btrim(coalesce(row.cell->>4,'')),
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
    left join company_labels company on company.company_key=ntic_report_private.report_company_key(row.cell->>3)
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

create or replace function ntic_report_private.save_text_report(
  p_token text, p_urgency text, p_name text, p_company text, p_category text,
  p_note text, p_event_date text, p_request_id text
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
  report_status text;
  canonical_company text;
  stored_name text;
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

  -- Identical to the existing submission fingerprint for an empty photo list.
  fingerprint := translate(encode(sha256(convert_to(
    concat('[',to_json(p_urgency),',',to_json(p_name),',',to_json(p_company),',',
           to_json(p_category),',',to_json(p_note),',[],',to_json(event_key),']'),
    'UTF8')), 'base64'), '+/', '-_');

  if saved_row is not null then
    if saved_row->>15 is distinct from fingerprint then
      return jsonb_build_object('success',false,'code','SUBMISSION_CONFLICT','message','This submission ID already belongs to different content.');
    end if;
    recorded_at := to_char(to_timestamp((saved_row->14->>'dateMillis')::double precision / 1000)
                           at time zone 'Asia/Tokyo', 'YYYY-MM-DD HH24:MI:SS');
  else
    select label into canonical_company
    from ntic_report_private.report_company_labels(
      (select payload->'companies' from ntic_report_private.read_model where name='master'),journal.sheets->'Jurnal')
    where company_key=ntic_report_private.report_company_key(p_company);
    canonical_company := coalesce(canonical_company,
      btrim(regexp_replace(normalize(p_company,NFKC),U&'[[:space:]\FEFF]+',' ','g')));
    stored_name := case when ntic_report_private.report_company_key(p_name)=ntic_report_private.report_company_key(p_company)
      then canonical_company else p_name end;
    report_status := case when strpos(p_urgency,'緊急') > 0 or strpos(p_urgency,'注意') > 0 then '未対応' else '完了' end;
    update ntic_report_private.journal_store
    set sheets = jsonb_set(journal.sheets,'{Jurnal}',(journal.sheets->'Jurnal') || jsonb_build_array(
          jsonb_build_array(p_urgency,event_key,stored_name,canonical_company,p_category,p_note,'',report_status,
            '','','','','',p_request_id,jsonb_build_object('dateMillis',floor(extract(epoch from now_at)*1000)::bigint),fingerprint))),
        revision = gen_random_uuid(),
        updated_at = now_at
    where singleton = journal.singleton;
    insert into ntic_report_private.direct_report_authors(report_id, actor_email)
    values (p_request_id, actor.actor_email);
    recorded_at := to_char(now_at at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI:SS');
  end if;
  return jsonb_build_object('success',true,'alreadySaved',saved_row is not null,'entryId',p_request_id,
                            'fotoUrls','[]'::jsonb,'requestedPhotoCount',0,'eventDate',event_key,'recordedAt',recorded_at);
end;
$$;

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
  canonical_company text;
  stored_name text;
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
    select label into canonical_company
    from ntic_report_private.report_company_labels(
      (select payload->'companies' from ntic_report_private.read_model where name='master'),journal.sheets->'Jurnal')
    where company_key=ntic_report_private.report_company_key(p_company);
    canonical_company := coalesce(canonical_company,
      btrim(regexp_replace(normalize(p_company,NFKC),U&'[[:space:]\FEFF]+',' ','g')));
    stored_name := case when ntic_report_private.report_company_key(p_name)=ntic_report_private.report_company_key(p_company)
      then canonical_company else p_name end;
    report_status := case when strpos(p_urgency,'緊急') > 0 or strpos(p_urgency,'注意') > 0 then '未対応' else '完了' end;
    update ntic_report_private.journal_store
    set sheets = jsonb_set(journal.sheets,'{Jurnal}',(journal.sheets->'Jurnal') || jsonb_build_array(
          jsonb_build_array(p_urgency,event_key,stored_name,canonical_company,p_category,p_note,'',report_status,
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

commit;
