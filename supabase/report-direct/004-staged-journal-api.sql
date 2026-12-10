begin;

-- Server-only during integration. Only explicitly implemented operations are
-- routed here. Expand the transport only when the compatibility tests pass.
create or replace function public.ntic_report_direct_journal(
  p_token text, p_method text, p_args jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if jsonb_typeof(p_args) is distinct from 'array' then
    raise sqlstate 'PT400' using message = 'Invalid report arguments.';
  end if;
  case p_method
  when 'getJurnalPage' then
    if jsonb_array_length(p_args) > 1 then
      raise sqlstate 'PT400' using message = 'Invalid search filters.';
    end if;
    return ntic_report_private.read_report_page(p_token, p_args->0);
  when 'submitJurnalEntry' then
    if jsonb_array_length(p_args) <> 8 or p_args->5 is distinct from '[]'::jsonb then
      raise sqlstate 'PT400' using message = 'Use the Drive-backed route for photo attachments.';
    end if;
    return ntic_report_private.save_text_report(
      p_token, p_args->>0, p_args->>1, p_args->>2,
      p_args->>3, p_args->>4, p_args->>6, p_args->>7
    );
  else
    raise sqlstate 'PT400' using message = 'Unsupported direct report operation.';
  end case;
end;
$$;

revoke all on function public.ntic_report_direct_journal(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.ntic_report_direct_journal(text,text,jsonb) to service_role;
commit;
