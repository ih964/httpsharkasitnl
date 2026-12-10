
\set ON_ERROR_STOP on
-- Disposable, network-isolated database. All accounts and ciphertext are synthetic.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users(id uuid primary key,banned_until timestamptz);
create table auth.sessions(id uuid primary key,user_id uuid not null,not_after timestamptz);
create table auth.mfa_factors(user_id uuid,status text);
create table public.user_roles(user_id uuid,role text);
create table public.password_vault(id uuid primary key,website_url text,updated_at timestamptz,username text,encrypted_password text);
grant select,update on public.password_vault to service_role;
insert into auth.users(id) values ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
insert into auth.sessions values ('10000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001',now()+interval '1 hour');
insert into public.user_roles values ('10000000-0000-4000-8000-000000000001','admin');
insert into public.password_vault values
 ('20000000-0000-4000-8000-000000000001','https://fixture.example.test/login','2026-12-01T10:00:00+00:00','fixture-one','SYNTHETIC_ONLY_1'),
 ('20000000-0000-4000-8000-000000000002','https://fixture.example.test/login','2026-12-01T10:00:00+00:00','fixture-two','SYNTHETIC_ONLY_2');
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

-- Additive, service-only account-level registration. Legacy registration remains unchanged.
begin;
create function public.harkas_register_delegation_account(p_owner uuid,p_session uuid,p_proof jsonb,p_website text)
returns boolean language plpgsql security invoker set search_path=''
as $$
declare now_ms bigint := floor(extract(epoch from clock_timestamp())*1000);
  aid uuid := (p_proof->>'accountId')::uuid;
  gid uuid := (p_proof->>'grantId')::uuid;
  pid uuid := (p_proof->>'profileId')::uuid;
  approval bigint := (p_proof->>'approvedAt')::bigint;
  expiry bigint := (p_proof->>'expiresAt')::bigint;
begin
  if p_proof->>'op' is distinct from 'register_account'
    or not coalesce((public.harkas_delegation_session(p_owner,p_session)->>'valid')::boolean,false)
    or p_owner is distinct from (p_proof->>'ownerId')::uuid
    or approval is null or expiry is null or approval>now_ms+5000 or now_ms-approval>=600000 or expiry<=now_ms
    or expiry-approval>7776000000 then return false; end if;
  -- Preserve the origin lock shared with the legacy registration routine.
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text||':'||pid::text||':'||(p_proof->>'origin'),0));
  perform 1 from public.password_vault v where v.id=aid and v.website_url is not distinct from p_website and v.updated_at=(p_proof->>'revision')::timestamptz for share;
  if not found or exists(select 1 from public.harkas_login_delegations g where g.id=gid) then return false; end if;
  update public.harkas_login_delegations set revoked_at=clock_timestamp()
    where owner_id=p_owner and profile_id=pid and account_id=aid and revoked_at is null;
  insert into public.harkas_login_delegations(id,owner_id,account_id,profile_id,agent_id,origin,revision,approved_at_ms,expires_at_ms,sign_key,encrypt_key)
  values(gid,p_owner,aid,pid,p_proof->>'agentId',p_proof->>'origin',p_proof->>'revision',approval,expiry,p_proof->>'signKey',p_proof->>'encryptKey');
  return true;
end;
$$;
revoke all on function public.harkas_register_delegation_account(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.harkas_register_delegation_account(uuid,uuid,jsonb,text) to service_role;
commit;


do $$
begin
 if has_function_privilege('anon','public.harkas_register_delegation_account(uuid,uuid,jsonb,text)','execute') or
    has_function_privilege('authenticated','public.harkas_register_delegation_account(uuid,uuid,jsonb,text)','execute') or
    not has_function_privilege('service_role','public.harkas_register_delegation_account(uuid,uuid,jsonb,text)','execute') then
    raise exception 'Unexpected RPC permissions';
 end if;
 if has_table_privilege('authenticated','public.harkas_login_delegations','select') then raise exception 'Exposed grant store'; end if;
end$$;
set role service_role;
do $$
declare
 o uuid := '10000000-0000-4000-8000-000000000001';
 ses uuid := '10000000-0000-4000-8000-000000000010';
 a1 uuid := '20000000-0000-4000-8000-000000000001';
 a2 uuid := '20000000-0000-4000-8000-000000000002';
 profile uuid := '30000000-0000-4000-8000-000000000001';
 g1 uuid := '40000000-0000-4000-8000-000000000001';
 g2 uuid := '40000000-0000-4000-8000-000000000002';
 g3 uuid := '40000000-0000-4000-8000-000000000003';
 ts bigint := floor(extract(epoch from clock_timestamp())*1000);
 p jsonb;
 p2 jsonb;
 p3 jsonb;
 f jsonb;
 row_result jsonb;
 website text := 'https://fixture.example.test/login';
begin
 p:=jsonb_build_object('op','register_account','ownerId',o,'accountId',a1,'grantId',g1,'profileId',profile,'agentId',repeat('a',32),'origin','https://fixture.example.test','revision','2026-12-01T10:00:00+00:00','approvedAt',ts-1000,'expiresAt',ts+3600000,'signKey','fixture-public-key','encryptKey','fixture-public-key');
 p2:=p||jsonb_build_object('grantId',g2,'accountId',a2);
 if not public.harkas_register_delegation_account(o,ses,p,website) then raise exception 'First registration failed';end if;
 if not public.harkas_register_delegation_account(o,ses,p2,website) then raise exception 'Second same-origin registration failed';end if;
 if (select count(*) from public.harkas_login_delegations where owner_id=o and profile_id=profile and revoked_at is null)<>2 then raise exception 'Same origin incorrectly revoked another account';end if;
 if public.harkas_register_delegation_account(o,ses,p,website) then raise exception 'Replay accepted';end if;
 p3:=p||jsonb_build_object('grantId',g3);
 if public.harkas_register_delegation_account(o,ses,p3||jsonb_build_object('op','register'),website) then raise exception 'Wrong signed operation accepted';end if;
 if public.harkas_register_delegation_account('10000000-0000-4000-8000-000000000002',ses,p3,website) then raise exception 'Wrong owner accepted';end if;
 if public.harkas_register_delegation_account(o,ses,p3||jsonb_build_object('revision','2026-01-01T00:00:00+00:00'),website) then raise exception 'Stale account revision accepted';end if;
 if not public.harkas_register_delegation_account(o,ses,p3,website) then raise exception 'Renewal failed';end if;
 if not exists(select 1 from public.harkas_login_delegations where id=g1 and revoked_at is not null) or
    not exists(select 1 from public.harkas_login_delegations where id=g2 and revoked_at is null) or
    not exists(select 1 from public.harkas_login_delegations where id=g3 and revoked_at is null) then raise exception 'Renewal affected wrong account';end if;
 f:=p2||jsonb_build_object('op','fill','nonce','50000000-0000-4000-8000-000000000001','issuedAt',ts);
 row_result:=public.harkas_consume_delegation(o,ses,f);
 if row_result->>'encrypted_password' is distinct from 'SYNTHETIC_ONLY_2' then raise exception 'Wrong account consumed';end if;
 if public.harkas_consume_delegation(o,ses,f) is not null then raise exception 'Nonce replay accepted';end if;
 if public.harkas_consume_delegation(o,ses,f||jsonb_build_object('accountId',a1,'nonce','50000000-0000-4000-8000-000000000002')) is not null then raise exception 'Cross-account request accepted';end if;
 update public.harkas_login_delegations set revoked_at=clock_timestamp() where id=g2;
 if public.harkas_consume_delegation(o,ses,f||jsonb_build_object('nonce','50000000-0000-4000-8000-000000000003')) is not null then raise exception 'Revoked account accepted';end if;
 if not exists(select 1 from public.harkas_login_delegations where id=g3 and revoked_at is null) then raise exception 'Revocation affected unrelated grant';end if;
end$$;
reset role;
select 'PASS: actual PostgreSQL account-specific registration, separate same-origin grants, renewal, isolation, replay and revocation; synthetic data only' as result;
