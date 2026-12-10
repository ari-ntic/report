begin;

-- Every browser request will use a short-lived grant issued by the existing
-- Google login gateway. Store only hashes, and keep these tables server-only.
create table if not exists ntic_report_private.direct_grants (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  session_hash text not null check (session_hash ~ '^[0-9a-f]{64}$'),
  actor_email text not null check (actor_email = lower(btrim(actor_email)) and actor_email <> ''),
  role text not null check (role in ('admin', 'member')),
  expires_at timestamptz not null
);
create index if not exists direct_grants_session_idx on ntic_report_private.direct_grants (session_hash);
create index if not exists direct_grants_email_idx on ntic_report_private.direct_grants (actor_email);
create index if not exists direct_grants_expiration_idx on ntic_report_private.direct_grants (expires_at);
alter table ntic_report_private.direct_grants enable row level security;
revoke all on table ntic_report_private.direct_grants from public, anon, authenticated;

-- Keep report authorship in the same database transaction as direct writes.
-- Existing report/photo attribution will be backfilled from its authoritative
-- source before the public transport is enabled.
create table if not exists ntic_report_private.direct_report_authors (
  report_id text primary key,
  actor_email text not null check (actor_email = lower(btrim(actor_email)) and actor_email <> '')
);
alter table ntic_report_private.direct_report_authors enable row level security;
revoke all on table ntic_report_private.direct_report_authors from public, anon, authenticated;

create or replace function public.ntic_report_direct_issue_grant(
  p_token_hash text, p_session_hash text, p_actor_email text, p_role text, p_session_expires_ms bigint
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  expiry timestamptz;
begin
  expiry := least(clock_timestamp() + interval '2 minutes',
                  to_timestamp(p_session_expires_ms::double precision / 1000));
  if p_session_expires_ms is null or expiry <= clock_timestamp() then
    raise exception 'AUTH_EXPIRED: session expired';
  end if;
  delete from ntic_report_private.direct_grants where expires_at <= clock_timestamp();
  insert into ntic_report_private.direct_grants (token_hash, session_hash, actor_email, role, expires_at)
  values (p_token_hash, p_session_hash, p_actor_email, p_role, expiry);
  return floor(extract(epoch from expiry) * 1000)::bigint;
end;
$$;

create or replace function public.ntic_report_direct_revoke_grants(p_session_hash text, p_actor_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (p_session_hash is null) = (p_actor_email is null) then
    raise exception 'Specify one revocation scope';
  end if;
  if p_session_hash is not null then
    delete from ntic_report_private.direct_grants where session_hash = p_session_hash;
  else
    delete from ntic_report_private.direct_grants where actor_email = p_actor_email;
  end if;
end;
$$;

create or replace function ntic_report_private.require_direct_grant(p_token text)
returns ntic_report_private.direct_grants
language plpgsql
security invoker
set search_path = ''
as $$
declare
  grants ntic_report_private.direct_grants;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise sqlstate 'PT401' using message = 'AUTH_REQUIRED: Report session required.';
  end if;
  select * into grants from ntic_report_private.direct_grants
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for share;
  if not found or grants.expires_at <= clock_timestamp() then
    raise sqlstate 'PT401' using message = 'AUTH_EXPIRED: Report session expired.';
  end if;
  return grants;
end;
$$;

revoke all on function public.ntic_report_direct_issue_grant(text,text,text,text,bigint) from public, anon, authenticated;
revoke all on function public.ntic_report_direct_revoke_grants(text,text) from public, anon, authenticated;
revoke all on function ntic_report_private.require_direct_grant(text) from public, anon, authenticated;
grant execute on function public.ntic_report_direct_issue_grant(text,text,text,text,bigint) to service_role;
grant execute on function public.ntic_report_direct_revoke_grants(text,text) to service_role;

commit;
