begin;

create or replace function ntic_report_private.report_company_key(input text)
returns text language sql immutable set search_path = ''
as $$
  with formatted as (
    select btrim(regexp_replace(normalize(coalesce(input,''),NFKC),U&'[[:space:]\FEFF]+',' ','g')) as display
  ), names as (
    select display, btrim(regexp_replace(display,'株式会社|[(]株[)]','','g')) as company
    from formatted
  )
  select lower(replace(coalesce(nullif(company,''),display),' ','')) from names;
$$;

commit;
