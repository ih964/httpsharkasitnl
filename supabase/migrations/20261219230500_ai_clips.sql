create schema clips_private;
revoke all on schema clips_private from public, anon, authenticated;
create table clips_private.device(id int primary key check(id=1), token_hash text not null, seen timestamptz, snapshot jsonb);
create table clips_private.jobs(id uuid primary key default gen_random_uuid(), actor uuid not null, action text not null, args jsonb not null, state text default 'wacht', created timestamptz default now(), started timestamptz, result jsonb);
create table clips_private.parts(job uuid references clips_private.jobs on delete cascade, idx integer check(idx between 0 and 255), data text check(length(data)<=524288), primary key(job,idx));
alter table clips_private.device enable row level security;
alter table clips_private.jobs enable row level security;
alter table clips_private.parts enable row level security;
-- Provision the device separately. Never put its secret in the client or a migration.
create function public.clips_admin(op text, p jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); j clips_private.jobs; a text:=p->>'action'; b jsonb:=p->'args';
begin
 if uid is null or not exists(select 1 from public.user_roles where user_id=uid and role='admin') then raise exception 'Geen beheerrechten' using errcode='42501'; end if;
 if op='status' then
 return jsonb_build_object('seen',d.seen,'online',coalesce(d.seen>now()-interval '75 seconds',false),'data',d.snapshot,
 'jobs',(select coalesce(jsonb_agg(x),'[]') from (select id,action,state,created,result from clips_private.jobs where actor=uid order by created desc limit 30)x)) from clips_private.device d;
 elsif op='part' then
 return (select to_jsonb(t.data) from clips_private.parts t join clips_private.jobs q on q.id=t.job where q.actor=uid and q.id=(p->>'id')::uuid and q.created>now()-interval '30 minutes' and t.idx=(p->>'idx')::int);
 elsif op='cancel' then
 update clips_private.jobs set state='gestopt' where actor=uid and id=(p->>'id')::uuid and state='wacht';return to_jsonb(found);
 elsif op='submit' then
 if a is null or a not in ('status','preview','create','brief','confirm','destinations','source','generate','pauze','hervat','stop','opnieuw_mislukt','edit','check','caption','approve','schedule','metrics','backup','mode','archive','plan') or jsonb_typeof(b) is distinct from 'object' or length(p::text)>32000 then raise exception 'Ongeldige opdracht'; end if;
 perform pg_advisory_xact_lock(7135050);
 if not exists(select 1 from clips_private.device where seen>now()-interval '75 seconds') then raise exception '3500 offline'; end if;
 if (select count(*) from clips_private.jobs where created>now()-interval '1 minute')>=25 then raise exception 'Probeer over een minuut opnieuw';end if;
 select * into j from clips_private.jobs where actor=uid and action=a and args=b and (state in ('wacht','bezig') or created>now()-interval '5 seconds') order by created desc limit 1;
 if not found then insert into clips_private.jobs(actor,action,args) values(uid,a,b) returning * into j;end if;
 return to_jsonb(j.id);
 end if;
 raise exception 'Ongeldige actie';
end $$;
revoke all on function public.clips_admin(text,jsonb) from public, anon, authenticated;
grant execute on function public.clips_admin(text,jsonb) to authenticated;
create function public.clips_device(secret text, op text, p jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare j clips_private.jobs;
begin
 if not exists(select 1 from clips_private.device where token_hash=encode(sha256(convert_to(secret,'UTF8')),'hex')) then raise exception 'Geen toegang' using errcode='42501';end if;
 if op='poll' then
 update clips_private.device set seen=now(),snapshot=coalesce(p->'data',snapshot);
 delete from clips_private.parts where job in(select id from clips_private.jobs where created<now()-interval '30 minutes');
 delete from clips_private.jobs where created<now()-interval '14 days';
 update clips_private.jobs set state='verlopen' where state='wacht' and created<now()-interval '3 minutes';
 update clips_private.jobs set state='onzeker' where state='bezig' and started<now()-interval '10 minutes';
 select * into j from clips_private.jobs q where state='wacht' and exists(select 1 from public.user_roles r where r.user_id=q.actor and r.role='admin') order by created limit 1 for update skip locked;
 if found then update clips_private.jobs set state='bezig',started=now() where id=j.id; return jsonb_build_object('id',j.id,'action',j.action,'args',j.args); end if;
 return '{}'::jsonb;
 elsif op='finish' then
 update clips_private.jobs set state=case when p->>'ok'='true' then 'klaar' else 'fout' end,result=p->'result' where id=(p->>'id')::uuid and state='bezig';return to_jsonb(found);
 elsif op='part' and exists(select 1 from clips_private.jobs where id=(p->>'id')::uuid and state='bezig' and action='preview') then
 insert into clips_private.parts values((p->>'id')::uuid,(p->>'idx')::int,p->>'data');return 'true';
 end if;
 raise exception 'Ongeldige actie';
end $$;
revoke all on function public.clips_device(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.clips_device(text,text,jsonb) to anon;