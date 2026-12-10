begin;

create or replace function public.ntic_report_direct_journal(p_token text,p_method text,p_args jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  note_args jsonb := '[]'::jsonb;
  status_arg text;
  note_text text;
  journal ntic_report_private.journal_store;
  report_idx bigint;
begin
  perform ntic_report_private.require_direct_grant(p_token);
  if jsonb_typeof(p_args) is distinct from 'array' then
    raise sqlstate 'PT400' using message = 'Invalid report arguments.';
  end if;
  case p_method
  when 'getJurnalBootstrap' then
    return jsonb_build_object('today',ntic_report_private.report_today(),
      'dashboard',ntic_report_private.direct_report_dashboard(p_token),
      'jurnalPage',ntic_report_private.read_report_page(p_token,'{}'));
  when 'getDashboardData' then
    return ntic_report_private.direct_report_dashboard(p_token);
  when 'getRecentFollowUps' then
    return ntic_report_private.direct_recent_followups(p_token);
  when 'getJurnalPage' then
    if jsonb_array_length(p_args)>1 then raise sqlstate 'PT400' using message='Invalid search filters.'; end if;
    return ntic_report_private.read_report_page(p_token,p_args->0);
  when 'submitJurnalEntry' then
    if jsonb_array_length(p_args)<>8 or jsonb_typeof(p_args->5) is distinct from 'array' then
      raise sqlstate 'PT400' using message='Invalid report arguments.';
    end if;
    return ntic_report_private.save_report_with_photos(p_token,p_args->>0,p_args->>1,p_args->>2,p_args->>3,p_args->>4,p_args->>6,p_args->>7,
      array(select jsonb_array_elements_text(p_args->5)));
  when 'getJournalPackage', 'getFollowUpHistory' then
    if coalesce(p_args->>0,'')='' then raise sqlstate 'PT400' using message='Missing report ID.'; end if;
    return ntic_report_private.direct_report_detail(p_token,p_args->>0,p_method='getFollowUpHistory');
  when 'setEntryStatus', 'toggleEntryStatus' then
    status_arg := p_args->>1;
    note_text := p_args->>2;
    if p_method='toggleEntryStatus' and not coalesce(status_arg in ('完了','未対応'),false) then
      note_text := status_arg;
      status_arg := '完了';
    end if;
    if btrim(coalesce(note_text,''))<>'' then
      note_args := jsonb_build_array(jsonb_build_object('note',note_text,'date',p_args->>3,'id',p_args->>4));
    end if;
    return ntic_report_private.direct_change_report(p_token,p_args->>0,null,status_arg,note_args);
  when 'saveJournalEditor' then
    if jsonb_typeof(p_args->0) is distinct from 'object' then
      raise sqlstate 'PT400' using message='Invalid editor payload.';
    end if;
    return ntic_report_private.save_report_editor_package(p_token,p_args->0);
  when 'getJournalTrash' then
    return ntic_report_private.read_journal_trash(p_token);
  when 'updateReportDetail' then
    select * into strict journal from ntic_report_private.journal_store for update;
    select pos-1 into report_idx from jsonb_array_elements(journal.sheets->'Jurnal')
      with ordinality j(row_data,pos) where pos>1 and row_data->>13=p_args->>0;
    if not found or ntic_report_private.report_is_removed(journal.sheets,'report',p_args->>0) then
      return jsonb_build_object('success',false,'message','Report not available');
    end if;
    note_text:=btrim(coalesce(p_args->>1,''));
    update ntic_report_private.journal_store set sheets=jsonb_set(journal.sheets,array['Jurnal',report_idx::text,'5'],to_jsonb(note_text)),
      revision=gen_random_uuid(),updated_at=clock_timestamp() where singleton=journal.singleton;
    return jsonb_build_object('success',true,'catatan',note_text);
  when 'trashJournalItem' then
    return ntic_report_private.change_journal_trash(p_token,'trash',p_args->>0,p_args->>1,p_args->>2,p_args->>3);
  when 'trashJournalReports' then
    return ntic_report_private.change_journal_trash_batch(p_token,'trash',p_args->0,p_args->>1);
  when 'restoreJournalTrash' then
    return ntic_report_private.change_journal_trash(p_token,'restore',null,null,p_args->>0,null);
  when 'mutateJournalTrashBatch' then
    if p_args->>0 is distinct from 'restore' then raise sqlstate 'PT400' using message='Drive purge requires the Drive backend.';end if;
    return ntic_report_private.change_journal_trash_batch(p_token,'restore',p_args->1,null);
  else
    raise sqlstate 'PT400' using message='Unsupported direct report operation.';
  end case;
end;
$$;
revoke all on function public.ntic_report_direct_journal(text,text,jsonb) from public,authenticated;
grant execute on function public.ntic_report_direct_journal(text,text,jsonb) to service_role,anon;
commit;
