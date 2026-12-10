import assert from "node:assert/strict";
import { test } from "node:test";
import { createGroupProposal,confirmGroupProposal,validateAccounts,groupFits,appendGroup,selectUnambiguous,selectAllAccounts,renewablePending,toggleAccount,activateGroup } from "../browser-extension/bulk-delegations.js";
import { selectGrant,matchesGrant } from "../browser-extension/delegation-store.js";
const ownerId=crypto.randomUUID(),agent="a".repeat(32),profile=crypto.randomUUID(),now=Date.now();
const account=(n,origin="https://site"+n+".example.test")=>({accountId:crypto.randomUUID(),ownerId,title:"Synthetic "+n,origin,revision:"2026-12-01T10:00:00+00:00"});
const a=account(1),b=account(2),c=account(3,a.origin);
test("group contains only explicit accounts; one confirmation, independent scoped grants",()=>{
 const p=createGroupProposal([a,b],agent,now);
 assert.equal(p.kind,"group");assert.deepEqual(p.accounts,[a,b]);
 const g=confirmGroupProposal(p,agent,now+1);
 assert.equal(g.length,2);assert.notEqual(g[0].id,g[1].id);
 assert.deepEqual(g.map(x=>x.accountId),[a.accountId,b.accountId]);
 const next=appendGroup([],g,profile,now+1);
 assert.equal(next.length,2);assert.ok(next.every(x=>x.profileId===profile&&!x.centralRegistered&&x.scope==="fill-only"));
 assert.equal("password" in next[0],false);
});
test("reject empty, excessive, duplicates, mixed owners, protected origins and wildcard",()=>{
 for(const bad of [[],[a,a],[a,{...b,accountId:a.accountId}],[a,{...b,ownerId:crypto.randomUUID()}],[{...a,origin:"https://*.example.test"}],[{...a,origin:"https://www.harkasit.nl"}],[{...a,origin:"http://example.test"}],Array.from({length:201},(_,i)=>account(i))]){
  assert.equal(validateAccounts(bad),null);
  assert.equal(createGroupProposal(bad,agent,now),null);
 }
});
test("group rejects expired proposals, wrong pairing and malformed grant ids",()=>{
 const p=createGroupProposal([a,b],agent,now);
 assert.equal(confirmGroupProposal(p,"b".repeat(32),now+1),null);
 assert.equal(confirmGroupProposal(p,agent,now+120000),null);
 assert.equal(confirmGroupProposal({...p,accounts:[a,a]},agent,now+1),null);
 assert.equal(confirmGroupProposal(p,agent,now+1,()=>p.id),null);
});
test("bulk does not overwrite existing grant or exceed profile cap",()=>{
 const p=createGroupProposal([a],agent,now),g=confirmGroupProposal(p,agent,now+1);
 const current=appendGroup([],g,profile,now+1);
 assert.equal(groupFits(current,[a,b],now+1),false);
 assert.equal(appendGroup(current,g,profile,now+1),null);
 const many=Array.from({length:200},(_,i)=>account(i+10));
 const all=confirmGroupProposal(createGroupProposal(many,agent,now),agent,now+1);
 assert.equal(groupFits(all,[b],now+1),false);
 assert.ok(groupFits(current,[b],now+1));
});
test("select-all skips ambiguous accounts; manual toggle chooses one per origin",()=>{
 assert.deepEqual(selectUnambiguous([a,b,c]),[b.accountId]);
 assert.deepEqual(selectUnambiguous([a,b],1),[a.accountId]);
 assert.deepEqual(toggleAccount([a.accountId],c,[a,b,c],1),[c.accountId]);
 assert.deepEqual(toggleAccount([a.accountId],b,[a,b,c],1),[a.accountId]);
 assert.deepEqual(toggleAccount([a.accountId],a,[a,b,c]),[]);
});
test("activation reuses individual proof route with bounded concurrency",async()=>{
 const items=Array.from({length:9},(_,i)=>({id:String(i)}));let running=0,peak=0,calls=[];
 const r=await activateGroup(items,async x=>{calls.push(x.id);running++;peak=Math.max(peak,running);await Promise.resolve();running--;},()=>{},3);
 assert.equal(r.completed.length,9);assert.equal(r.failed.length,0);assert.equal(r.remaining.length,0);assert.equal(peak,3);assert.equal(new Set(calls).size,9);
});
test("partial failure stops new registrations; no hidden retries",async()=>{
 const items=Array.from({length:7},(_,i)=>({id:String(i)}));const calls=[];
 const r=await activateGroup(items,async x=>{calls.push(x.id);if(x.id==="1")throw Error("Fresh owner authentication required");},()=>{},1);
 assert.deepEqual(r.completed,["0"]);assert.deepEqual(r.failed.map(x=>x.id),["1"]);
 assert.deepEqual(r.remaining,["2","3","4","5","6"]);assert.deepEqual(calls,["0","1"]);
});

test("select all includes distinct accounts on the same origin; no automatic choice on ambiguity",()=>{
 assert.deepEqual(selectAllAccounts([a,b,c]),[a.accountId,b.accountId,c.accountId]);
 assert.deepEqual(toggleAccount([a.accountId],c,[a,b,c],2,true),[a.accountId,c.accountId]);
 const group=confirmGroupProposal(createGroupProposal([a,b,c],agent,now),agent,now+1);
 const records=appendGroup([],group,profile,now+1);
 assert.equal(records.length,3);
 assert.ok(records.filter(x=>x.origin===a.origin).every(x=>x.requiresAccountChoice));
 assert.equal(selectGrant(records,a.origin,agent,now+1),null);
 assert.equal(selectGrant(records,b.origin,agent,now+1)?.accountId,b.accountId);
 const after=records.filter(x=>x.accountId!==c.accountId);
 assert.equal(selectGrant(after,a.origin,agent,now+1),null,"do not silently switch accounts after revocation");
});
test("additional same-origin approval invalidates an already-bound automatic request",()=>{
 const one=appendGroup([],confirmGroupProposal(createGroupProposal([a],agent,now),agent,now+1),profile,now+1);
 const bound=one[0];
 assert.ok(matchesGrant(one,bound,agent,now+1));
 const all=appendGroup(one,confirmGroupProposal(createGroupProposal([c],agent,now),agent,now+2),profile,now+2);
 assert.equal(all.length,2);
 assert.equal(matchesGrant(all,bound,agent,now+2),false);
});
test("stale unregistered approvals can be explicitly renewed without removing other accounts",()=>{
 const prior=appendGroup([],confirmGroupProposal(createGroupProposal([a,b],agent,now-700001),agent,now-700000),profile,now-700000);
 assert.ok(renewablePending(prior[0],now));assert.equal(renewablePending({...prior[0],centralRegistered:true},now),false);
 assert.deepEqual(selectAllAccounts([{...a,renewable:true},b,c],1),[a.accountId,b.accountId]);
 assert.deepEqual(toggleAccount([], {...a,renewable:true},[{...a,renewable:true},b],0,true),[a.accountId]);
 assert.ok(groupFits(prior,[a,c],now));
 const renewed=appendGroup(prior,confirmGroupProposal(createGroupProposal([a,c],agent,now),agent,now+1),profile,now+1);
 assert.equal(renewed.length,3);assert.equal(renewed.filter(g=>g.accountId===a.accountId).length,1);
 assert.equal(renewed.find(g=>g.accountId===b.accountId)?.id,prior[1].id);
 assert.equal(groupFits([{...prior[0],centralRegistered:true}],[a],now),false);
});
