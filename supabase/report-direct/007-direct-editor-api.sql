begin;

create or replace function public.ntic_report_direct_journal(p_token text,p_method text,p_args jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  note_args jsonb := '[]'::jsonb;
  status_arg text;
  note_text text;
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
    if jsonb_array_length(p_args)<>8 or p_args->5 is distinct from '[]'::jsonb then
      raise sqlstate 'PT400' using message='Use the Drive-backed route for photo attachments.';
    end if;
    return ntic_report_private.save_text_report(p_token,p_args->>0,p_args->>1,p_args->>2,p_args->>3,p_args->>4,p_args->>6,p_args->>7);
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
    return ntic_report_private.direct_change_report(p_token,p_args->0->>'entryId',p_args->0,null,p_args->0->'added');
  else
    raise sqlstate 'PT400' using message='Unsupported direct report operation.';
  end case;
end;
$$;
revoke all on function public.ntic_report_direct_journal(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.ntic_report_direct_journal(text,text,jsonb) to service_role;
commit;
