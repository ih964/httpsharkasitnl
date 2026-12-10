import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectDelegationEntry,delegationOverview,reviewedWebsite } from "../src/lib/delegation-diagnostics.js";
import { selectAllAccounts } from "../browser-extension/bulk-delegations.js";
const owner=crypto.randomUUID();
const row=(url,title="Fictief account")=>({id:crypto.randomUUID(),title,website_url:url,updated_at:"2026-12-10T12:00:00+00:00"});
test("vault total, eligible and excluded counts are independent of free browser capacity",()=>{
 const items=[...Array.from({length:42},()=>row(null)),row("invalidhost"),row(""),...Array.from({length:55},()=>row("https://shared.example.test/login"))];
 // Use two invalid addresses and 42 missing, matching the reported count shape.
 items[43].website_url="https://invalidhost";
 const result=delegationOverview(items,owner);
 assert.equal(result.total,99);assert.equal(result.eligible.length,55);assert.equal(result.excluded.length,44);
 assert.equal(result.counts.missing,42);assert.equal(result.counts.invalid,2);
 assert.equal(selectAllAccounts(result.eligible.map(x=>({accountId:x.id})),162).length,55);
 assert.equal(result.eligible.length+result.excluded.length,result.total);
});
test("missing and invalid addresses have clear reasons; protected addresses stay protected",()=>{
 for(const url of [null,"","  "]){const r=inspectDelegationEntry(row(url),owner);assert.equal(r.reason,"missing");assert.equal(r.canReview,true);}
 for(const url of ["https://localhost","http://example.test","https://name:secret@example.test","not a URL"]){
  const r=inspectDelegationEntry(row(url),owner);assert.equal(r.reason,"invalid");assert.equal(r.canReview,true);
 }
 for(const url of ["https://www.harkasit.nl/admin","https://harkasit.nl"]){
  const r=inspectDelegationEntry(row(url),owner);assert.equal(r.reason,"protected");assert.equal(r.canReview,false);
 }
});
test("diagnostics agree with existing grant metadata validation",()=>{
 const valid=row("https://panel.example.test:8443/login");
 assert.equal(inspectDelegationEntry(valid,owner).origin,"https://panel.example.test:8443");
 assert.equal(inspectDelegationEntry({...valid,id:"bad"},owner).reason,"metadata");
 assert.equal(inspectDelegationEntry({...valid,updated_at:""},owner).reason,"metadata");
 assert.equal(inspectDelegationEntry({...valid,title:"a".repeat(201)},owner).reason,"metadata");
 assert.equal(inspectDelegationEntry(row("https://*.example.test"),owner).reason,"metadata");
 assert.equal(inspectDelegationEntry(valid,null).reason,"metadata");
});
test("website review requires an explicit valid HTTPS address, never guesses from title",()=>{
 const item=row(null,"A service name is not an address");
 assert.equal(reviewedWebsite("",item,owner),null);
 assert.equal(reviewedWebsite("example.test",item,owner),null);
 assert.deepEqual(reviewedWebsite("https://panel.example.test:8443/login",item,owner),{value:"https://panel.example.test:8443/login",origin:"https://panel.example.test:8443"});
 assert.equal(item.website_url,null);
});
test("refuse unsafe or protected review destinations",()=>{
 const item=row(null);
 for(const input of ["http://example.test","javascript:alert(1)","https://localhost","https://*.example.test","https://u:p@example.test","https://example.test/login?token=fixture","https://example.test/#fixture","https://www.harkasit.nl/admin","https://harkasit.nl"]){
  assert.equal(reviewedWebsite(input,item,owner),null,input);
 }
});
