-- This is the only browser-callable journal function. The browser has no
-- access to the schema, grant issuer, raw journal, or writes without a grant.
begin;
grant execute on function public.ntic_report_direct_journal(text,text,jsonb) to anon;
commit;
