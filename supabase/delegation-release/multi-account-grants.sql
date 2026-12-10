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
