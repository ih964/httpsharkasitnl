-- Staged migration. Service-role-only API; no browser can read/write grants directly.
-- New grants are intentionally not implicitly recovered on standby; absence fails closed.
begin;
create table public.harkas_login_delegations (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null references public.password_vault(id) on delete cascade,
  profile_id uuid not null,
  agent_id text not null check(agent_id ~ '^[a-p]{32}$'),
  origin text not null check(length(origin) between 9 and 512 and origin like 'https://%' and position('*' in origin)=0),
  revision text not null check(length(revision) between 1 and 128),
  approved_at_ms bigint not null,
  expires_at_ms bigint not null,
  sign_key text not null check(length(sign_key) between 1 and 512),
  encrypt_key text not null check(length(encrypt_key) between 1 and 1024),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  check(expires_at_ms>approved_at_ms and expires_at_ms-approved_at_ms<=7776000000)
);
create index harkas_login_delegations_owner_idx on public.harkas_login_delegations(owner_id, profile_id);
create table public.harkas_login_delegation_uses (
  nonce uuid primary key,
  grant_id uuid not null references public.harkas_login_delegations(id) on delete cascade,
  session_id uuid not null,
  issued_at_ms bigint not null,
  authorized_at timestamptz not null default now()
);
create index harkas_login_delegation_uses_grant_idx on public.harkas_login_delegation_uses(grant_id,authorized_at);
alter table public.harkas_login_delegations enable row level security;
alter table public.harkas_login_delegation_uses enable row level security;
revoke all on public.harkas_login_delegations,public.harkas_login_delegation_uses from public,anon,authenticated;
grant select,insert,update on public.harkas_login_delegations to service_role;
grant select,insert on public.harkas_login_delegation_uses to service_role;

-- SECURITY DEFINER is necessary solely to inspect protected auth session metadata.
-- It is executable only by service_role and cannot read or return any credentials.
create function public.harkas_delegation_session(p_owner uuid,p_session uuid)
returns jsonb language sql stable security definer set search_path=''
as $$
  select jsonb_build_object(
    'valid',exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id
      where s.id=p_session and s.user_id=p_owner and (s.not_after is null or s.not_after>now())
      and (u.banned_until is null or u.banned_until<now())
      and exists(select 1 from public.user_roles r where r.user_id=p_owner and r.role='admin')),
    'hasMfa',exists(select 1 from auth.mfa_factors f where f.user_id=p_owner and f.status::text='verified')
  );
$$;
revoke all on function public.harkas_delegation_session(uuid,uuid) from public,anon,authenticated;
grant execute on function public.harkas_delegation_session(uuid,uuid) to service_role;

create function public.harkas_register_delegation(p_owner uuid,p_session uuid,p_proof jsonb,p_website text)
returns boolean language plpgsql security invoker set search_path=''
as $$
declare now_ms bigint := floor(extract(epoch from clock_timestamp())*1000);
  aid uuid := (p_proof->>'accountId')::uuid;
  gid uuid := (p_proof->>'grantId')::uuid;
  pid uuid := (p_proof->>'profileId')::uuid;
  approval bigint := (p_proof->>'approvedAt')::bigint;
  expiry bigint := (p_proof->>'expiresAt')::bigint;
begin
  if not coalesce((public.harkas_delegation_session(p_owner,p_session)->>'valid')::boolean,false)
    or p_owner is distinct from (p_proof->>'ownerId')::uuid
    or approval is null or expiry is null or approval>now_ms+5000 or now_ms-approval>=600000 or expiry<=now_ms
    or expiry-approval>7776000000 then return false; end if;
  -- Serialize grant replacement for this owner/profile/origin.
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text||':'||pid::text||':'||(p_proof->>'origin'),0));
  perform 1 from public.password_vault v where v.id=aid and v.website_url is not distinct from p_website and v.updated_at=(p_proof->>'revision')::timestamptz for share;
  if not found or exists(select 1 from public.harkas_login_delegations g where g.id=gid) then return false; end if;
  update public.harkas_login_delegations set revoked_at=clock_timestamp()
    where owner_id=p_owner and profile_id=pid and origin=p_proof->>'origin' and revoked_at is null;
  insert into public.harkas_login_delegations(id,owner_id,account_id,profile_id,agent_id,origin,revision,approved_at_ms,expires_at_ms,sign_key,encrypt_key)
  values(gid,p_owner,aid,pid,p_proof->>'agentId',p_proof->>'origin',p_proof->>'revision',approval,expiry,p_proof->>'signKey',p_proof->>'encryptKey');
  return true;
end;
$$;
revoke all on function public.harkas_register_delegation(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.harkas_register_delegation(uuid,uuid,jsonb,text) to service_role;

-- Service-only, atomic nonce consumption and row locks. A revoke committed
-- before this transaction obtains the grant lock denies the release.
-- A grant is never a direct credential lookup for an authenticated browser.
create function public.harkas_consume_delegation(p_owner uuid,p_session uuid,p_proof jsonb)
returns jsonb language plpgsql security invoker set search_path=''
as $$
declare
  g public.harkas_login_delegations%rowtype;
  v public.password_vault%rowtype;
  now_ms bigint := floor(extract(epoch from clock_timestamp())*1000);
  nonce_id uuid := (p_proof->>'nonce')::uuid;
  issue_ms bigint := (p_proof->>'issuedAt')::bigint;
  consumed uuid;
begin
  if not coalesce((public.harkas_delegation_session(p_owner,p_session)->>'valid')::boolean,false)
    or issue_ms is null or issue_ms>now_ms+5000 or now_ms-issue_ms>=120000 then return null; end if;
  select * into g from public.harkas_login_delegations where id=(p_proof->>'grantId')::uuid and owner_id=p_owner for update;
  now_ms := floor(extract(epoch from clock_timestamp())*1000);
  if g.id is null or g.revoked_at is not null or g.expires_at_ms<=now_ms or now_ms-issue_ms>=120000
    or g.owner_id is distinct from (p_proof->>'ownerId')::uuid or g.account_id is distinct from (p_proof->>'accountId')::uuid
    or g.profile_id is distinct from (p_proof->>'profileId')::uuid or g.agent_id is distinct from p_proof->>'agentId'
    or g.origin is distinct from p_proof->>'origin' or g.revision is distinct from p_proof->>'revision'
    or g.approved_at_ms is distinct from (p_proof->>'approvedAt')::bigint or g.expires_at_ms is distinct from (p_proof->>'expiresAt')::bigint
    or issue_ms<g.approved_at_ms then return null; end if;
  select * into v from public.password_vault where id=g.account_id for share;
  if not found or v.updated_at is distinct from g.revision::timestamptz then return null; end if;
  if (select count(*) from public.harkas_login_delegation_uses where grant_id=g.id and authorized_at>clock_timestamp()-interval '5 minutes')>=10 then return null; end if;
  insert into public.harkas_login_delegation_uses(nonce,grant_id,session_id,issued_at_ms) values(nonce_id,g.id,p_session,issue_ms)
    on conflict(nonce) do nothing returning nonce into consumed;
  if consumed is null then return null; end if;
  return jsonb_build_object('encrypted_password',v.encrypted_password,'username',coalesce(v.username,''),'website_url',v.website_url,'encrypt_key',g.encrypt_key);
end;
$$;
revoke all on function public.harkas_consume_delegation(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.harkas_consume_delegation(uuid,uuid,jsonb) to service_role;
commit;
