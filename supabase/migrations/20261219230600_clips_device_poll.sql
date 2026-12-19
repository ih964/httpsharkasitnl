create or replace function public.clips_device(secret text, op text, p jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare j clips_private.jobs;
begin
 if not exists(select 1 from clips_private.device where token_hash=encode(sha256(convert_to(secret,'UTF8')),'hex')) then raise exception 'Geen toegang' using errcode='42501';end if;
 if op='poll' then
 update clips_private.device set seen=now(),snapshot=coalesce(p->'data',snapshot) where id=1;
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