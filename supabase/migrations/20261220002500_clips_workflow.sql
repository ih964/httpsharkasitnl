create or replace function public.clips_admin(op text, p jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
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
 if a is null or a not in ('status','preview','create','brief','confirm','destinations','source','generate','pauze','hervat','stop','opnieuw_mislukt','edit','check','caption','approve','schedule','metrics','backup','mode','archive','plan','intake','manual','submission') or jsonb_typeof(b) is distinct from 'object' or length(p::text)>32000 then raise exception 'Ongeldige opdracht'; end if;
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

