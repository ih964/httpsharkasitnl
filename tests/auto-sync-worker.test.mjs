import assert from "node:assert/strict";
import { GRANTS_KEY } from "../browser-extension/delegation-store.js";
const owner="10000000-0000-4000-8000-000000000001",other="10000000-0000-4000-8000-000000000002";
const id="gfklpaehpogdijpdbgfpbgeoaghkbdki",agent="a".repeat(32);
const oldOrigin="https://old.example.test",newOrigin="https://new.example.test:8443",later="https://later.example.test";
function storage(data={}){
 return {data,async get(keys){if(keys===null)return structuredClone(data);if(typeof keys==="string")keys=[keys];return Object.fromEntries(keys.filter(k=>Object.hasOwn(data,k)).map(k=>[k,structuredClone(data[k])]))},async set(o){Object.assign(data,structuredClone(o))},async remove(keys){for(const k of Array.isArray(keys)?keys:[keys])delete data[k]},async setAccessLevel(){}};
}
const local=storage({recognizedOrigins:[oldOrigin],recognitionEnabled:true,approvedWorkAgentId:agent,[GRANTS_KEY]:[]}),session=storage();
let internal,external,alarm,startup,installed,created=0,permission=true,requested=0;
let registered=[];const alarms=new Map(),tabs=new Map();
const no=()=>({addListener(){}});
globalThis.chrome={
 storage:{local,session},runtime:{id,getManifest:()=>({}),getURL:f=>"chrome-extension://"+id+"/"+f,onMessage:{addListener:f=>internal=f},onMessageExternal:{addListener:f=>external=f},onInstalled:{addListener:f=>installed=f},onStartup:{addListener:f=>startup=f}},
 permissions:{async contains(){return permission},async getAll(){return {origins:permission?["https://*/*"]:[]}},async request(){requested++;throw Error("Never request new access in sync")},async remove(){},onAdded:no(),onRemoved:no()},
 alarms:{async get(n){return alarms.get(n)},async create(n,v){alarms.set(n,v)},async clear(n){return alarms.delete(n)},onAlarm:{addListener:f=>alarm=f}},
 windows:{async getAll(){return [{id:1,state:"normal",type:"normal",incognito:false}]},async get(){return {id:1,state:"normal",type:"normal",incognito:false}},async update(){throw Error("No focus change")}},
 tabs:{async query(){return []},async get(i){if(!tabs.has(i))throw Error("Missing tab");return {...tabs.get(i)}},async create(args){assert.equal(args.active,false);const t={id:100+(++created),url:args.url,windowId:args.windowId,active:false,incognito:false};tabs.set(t.id,t);return {...t}},async remove(i){tabs.delete(i)}},
 scripting:{async getRegisteredContentScripts(){return registered},async registerContentScripts(items){registered=items},async unregisterContentScripts(){registered=[]},async executeScript(){throw Error("No filling during metadata sync")}}
};
await import("../browser-extension/worker.js");
const send=(listener,msg,sender)=>new Promise(resolve=>listener(msg,sender,resolve));
const vault={url:"https://www.harkasit.nl/admin/wachtwoorden",origin:"https://www.harkasit.nl",tab:{id:20,incognito:false},frameId:0};
const companion={id:agent,url:"chrome-extension://"+agent+"/background.js"};
const popup={id,url:"chrome-extension://"+id+"/popup.html"};
const msg=(origins,ownerId=owner,snapshotAt=Date.now())=>({type:"adminSync",origins,ownerId,snapshotAt});
assert.equal((await send(external,msg([newOrigin]),companion)).ok,false);
assert.equal((await send(external,msg([newOrigin]),{...vault,tab:{id:20,incognito:true}})).ok,false);
const at=Date.now();
assert.equal((await send(external,msg([newOrigin],owner,at),vault)).ok,true);
assert.deepEqual(local.data.recognizedOrigins,[newOrigin]);
assert.equal(local.data.vaultSyncOwnerV1,owner);
assert.equal(alarms.size,1);
assert.equal((await send(external,msg(["https://*.example.test"]),vault)).ok,false);
alarms.clear();startup();
for(let i=0;i<50&&!alarms.size;i++)await new Promise(r=>setTimeout(r,5));
assert.equal(alarms.size,1,"restart restores the alarm without asking for permissions");
assert.equal((await send(external,msg([oldOrigin],other),vault)).ok,false);
assert.equal((await send(external,msg([oldOrigin],owner,at-1),vault)).superseded,true);
assert.deepEqual(local.data.recognizedOrigins,[newOrigin]);
assert.equal(local.data[GRANTS_KEY].length,0);
const run=async()=>{alarm({name:"harkas-vault-metadata-sync"});for(let n=0;n<100;n++){await new Promise(r=>setTimeout(r,5));if(session.data.vaultSyncJobV1?.bridgeTab)return session.data.vaultSyncJobV1}return null};
local.data.vaultSyncInfoV1.lastSuccessAt=0;local.data.vaultSyncInfoV1.lastAttemptAt=0;
let job=await run();assert.ok(job?.bridgeTab);
const request=()=>session.data["request:"+job.nonce];
const bridge={url:"https://www.harkasit.nl/admin/password-extension",origin:"https://www.harkasit.nl",tab:{id:job.bridgeTab,incognito:false},frameId:0};
const msg2=(type,extra={})=>({type,nonce:job.nonce,...extra});
assert.equal((await send(external,msg2("hello"),{...bridge,tab:{id:999,incognito:false}})).ok,false);
const hello=await send(external,msg2("hello"),bridge);assert.equal(hello.mode,"sync");assert.equal(hello.autoSync,true);
assert.equal((await send(external,msg2("fillResult",{username:"fixture",password:"synthetic"}),bridge)).ok,false);
assert.equal((await send(external,msg2("autoSyncResult",{ownerId:other,origins:[later],snapshotAt:Date.now()}),bridge)).ok,false);
assert.equal((await send(external,msg2("autoSyncResult",{ownerId:owner,origins:[later,newOrigin],snapshotAt:Date.now()}),bridge)).ok,true);
assert.deepEqual(local.data.recognizedOrigins,[later,newOrigin].sort());
assert.equal(tabs.size,0);assert.equal(session.data.vaultSyncJobV1,undefined);
assert.equal(local.data[GRANTS_KEY].length,0);assert.equal(requested,0);
// Missing session leaves old metadata unchanged; no repeated/foreground login.
local.data.vaultSyncInfoV1.lastSuccessAt=0;local.data.vaultSyncInfoV1.lastAttemptAt=0;
job=await run();assert.ok(job);
const b={...bridge,tab:{id:job.bridgeTab,incognito:false}};
assert.equal((await send(external,msg2("autoSyncFailure"),b)).ok,true);
assert.deepEqual(local.data.recognizedOrigins,[later,newOrigin].sort());
assert.equal(tabs.size,0);assert.equal(local.data.vaultSyncInfoV1.state,"session_required");
assert.equal((await send(internal,{type:"pauseAutoSync"},popup)).ok,true);assert.equal(alarms.size,0);
const before=created;
alarm({name:"harkas-vault-metadata-sync"});await new Promise(r=>setTimeout(r,20));assert.equal(created,before);
assert.equal((await send(internal,{type:"resumeAutoSync"},popup)).ok,true);assert.equal(alarms.size,1);
permission=false;
local.data.vaultSyncInfoV1.lastAttemptAt=0;
alarm({name:"harkas-vault-metadata-sync"});await new Promise(r=>setTimeout(r,20));assert.equal(created,before);
assert.equal(requested,0);assert.equal(local.data[GRANTS_KEY].length,0);
console.log("Metadata-only worker synchronization passed: authenticated profile binding, exact bridge, stale snapshot denial, no credential release, no grants, pause, revoked permission, no focus change.");
