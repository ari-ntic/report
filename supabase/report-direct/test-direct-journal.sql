-- Append before ROLLBACK, after both migrations in the same transaction.
do $test$
<<test_direct>>
declare
  token text := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  token_hash text := encode(sha256(convert_to(token,'UTF8')),'hex');
  session_hash text := encode(sha256(convert_to('fixture-' || token,'UTF8')),'hex');
  report_id text := 'direct-test-' || gen_random_uuid()::text;
  result jsonb;
  initial_count integer;
  actor constant text := 'migration-fixture@example.invalid';
begin
  if has_table_privilege('anon','ntic_report_private.direct_grants','SELECT')
      or has_function_privilege('anon','public.ntic_report_direct_issue_grant(text,text,text,text,bigint)','EXECUTE')
      or has_function_privilege('authenticated','ntic_report_private.save_text_report(text,text,text,text,text,text,text,text)','EXECUTE') then
    raise exception 'An untrusted role can access a private object';
  end if;

  begin
    perform ntic_report_private.save_text_report(token,'通常','Sample','Sample','書類','Fixture','',report_id);
    raise exception 'Unauthenticated write accepted';
  exception when sqlstate 'PT401' then null;
  end;

  perform public.ntic_report_direct_issue_grant(token_hash,session_hash,actor,'member',
    floor(extract(epoch from clock_timestamp() + interval '1 minute')*1000)::bigint);
  initial_count := (select jsonb_array_length(sheets->'Jurnal') from ntic_report_private.journal_store);
  result := ntic_report_private.save_text_report(token,'通常','Sample','Sample','書類','Fixture','',report_id);
  if result->>'success' is distinct from 'true' or result->>'alreadySaved' is distinct from 'false' then
    raise exception 'Test save failed: %', result;
  end if;

  result := ntic_report_private.save_text_report(token,'通常','Sample','Sample','書類','Fixture','',report_id);
  if result->>'success' is distinct from 'true' or result->>'alreadySaved' is distinct from 'true' then
    raise exception 'Retry was not idempotent: %', result;
  end if;
  result := ntic_report_private.save_text_report(token,'通常','Sample','Sample','書類','Changed','',report_id);
  if result->>'code' is distinct from 'SUBMISSION_CONFLICT' then
    raise exception 'A duplicate ID with changed text was accepted';
  end if;
  result := ntic_report_private.save_text_report(token,'通常','Sample','Sample','書類','Fixture','2026-02-30',report_id||'-invalid');
  if result->>'code' is distinct from 'INVALID_DATE' then
    raise exception 'Invalid date was accepted';
  end if;
  if (select jsonb_array_length(sheets->'Jurnal') from ntic_report_private.journal_store) <> initial_count + 1
      or not exists (select 1 from ntic_report_private.direct_report_authors a
                     where a.report_id = test_direct.report_id and a.actor_email = actor) then
    raise exception 'Report and author were not written together';
  end if;

  perform public.ntic_report_direct_revoke_grants(session_hash,null);
  begin
    perform ntic_report_private.require_direct_grant(token);
    raise exception 'Revoked token remains valid';
  exception when sqlstate 'PT401' then null;
  end;
end;
$test$;
select true as migration_checks_passed;
