// Synthetic metadata-only synchronization. No production credentials.
import assert from "node:assert/strict";
import { test } from "node:test";
import { collectVaultOrigins,syncVaultOrigins,createOriginSyncQueue } from "../src/lib/vault-origin-sync.js";
const owner=crypto.randomUUID();
test("read only canonical HTTPS metadata, paginate and deduplicate",async()=>{
 const rows=Array.from({length:252},(_,i)=>({website_url:i<250?"https://fixture.example.test/login":i===250?"https://other.example.test:8443/login":"http://unsafe.example.test"}));
 const calls=[];
 const result=await collectVaultOrigins(async(a,b)=>{calls.push([a,b]);return rows.slice(a,b+1)});
 assert.deepEqual(result,["https://fixture.example.test","https://other.example.test:8443"]);
 assert.deepEqual(calls,[[0,249],[250,499]]);
 assert.deepEqual(await collectVaultOrigins(async()=>[{website_url:"https://*.example.test"},{website_url:null},{website_url:"https://user:secret@example.test"}]),[]);
});
test("partial or excessive snapshots are never published",async()=>{
 await assert.rejects(collectVaultOrigins(async()=>null));
 await assert.rejects(collectVaultOrigins(async()=>Array(251).fill({website_url:null})));
 await assert.rejects(collectVaultOrigins(async(a)=>Array.from({length:250},(_,i)=>({website_url:"https://site"+(a+i)+".example.test"}))));
});
test("sync emits only origins, owner and timestamp",async()=>{
 const messages=[];
 const r=await syncVaultOrigins({ownerId:owner,currentOwner:async()=>owner,readOrigins:async()=>["https://fixture.example.test"],send:async m=>{messages.push(m);return {ok:true}},now:()=>123});
 assert.equal(r.state,"synced");
 assert.deepEqual(messages,[{type:"adminSync",ownerId:owner,origins:["https://fixture.example.test"],snapshotAt:123}]);
});
test("changed session and cancellation block outbound snapshot",async()=>{
 let current=owner,calls=0;
 const r=await syncVaultOrigins({ownerId:owner,currentOwner:async()=>current,readOrigins:async()=>{current=crypto.randomUUID();return []},send:async()=>{calls++;return {ok:true}}});
 assert.equal(r.state,"stopped");assert.equal(calls,0);
 const ac=new AbortController();ac.abort();
 assert.equal((await syncVaultOrigins({ownerId:owner,currentOwner:async()=>owner,readOrigins:async()=>[],send:async()=>{calls++;return {ok:true}},signal:ac.signal})).state,"stopped");
 assert.equal(calls,0);
});
test("concurrent save triggers coalesce but preserve the later change",async()=>{
 let count=0,release;
 const gate=new Promise(r=>release=r);
 const q=createOriginSyncQueue(async()=>{count++;if(count===1)await gate;});
 const first=q.request();await q.request();await q.request();release();await first;
 assert.equal(count,2);q.stop();await q.request();assert.equal(count,2);
});
test("failed sync can recover on next trigger",async()=>{
 let tries=0,errors=0;
 const q=createOriginSyncQueue(async()=>{if(++tries===1)throw Error("offline")},()=>errors++);
 await q.request();await q.request();assert.equal(tries,2);assert.equal(errors,1);
});
