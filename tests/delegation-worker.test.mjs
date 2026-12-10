// Real candidate service worker; all accounts, permissions, tabs and secrets below are synthetic.
import assert from "node:assert/strict";
import { GRANTS_KEY, PROPOSALS_KEY } from "../browser-extension/delegation-store.js";
import { validProof,verifyProof,sealCredentials } from "../browser-extension/central-protocol.mjs";
// Disposable IndexedDB stub for non-extractable CryptoKey structured cloning.
let profileValue;
globalThis.indexedDB={open(){const req={};queueMicrotask(()=>{
 const db={createObjectStore(){},close(){},transaction(){const tx={objectStore(){return {get(){const q={};queueMicrotask(()=>{q.result=structuredClone(profileValue);q.onsuccess?.()});return q},add(value){profileValue=structuredClone(value);queueMicrotask(()=>tx.oncomplete?.())}}}};return tx}};
 req.result=db;req.onsuccess?.();
});return req}};
let registeredProof;

const id="gfklpaehpogdijpdbgfpbgeoaghkbdki",agent="a".repeat(32),other="b".repeat(32);
const owner="10000000-0000-4000-8000-000000000001",accountId="20000000-0000-4000-8000-000000000002";
const origin="https://panel.example.test:8443",login=origin+"/login",revision="2026-12-01T10:00:00+00:00";
const account={accountId,ownerId:owner,title:"Synthetic Plesk",origin,revision};
function storage(data={}){
  return {data,async get(keys){if(keys===null)return structuredClone(data);if(typeof keys==="string")keys=[keys];return Object.fromEntries(keys.filter(k=>Object.hasOwn(data,k)).map(k=>[k,structuredClone(data[k])]));},
    async set(o){Object.assign(data,structuredClone(o))},async remove(keys){for(const k of Array.isArray(keys)?keys:[keys])delete data[k]},async setAccessLevel(){}};
}
let internal,external,created=0,fills=0,focus=0,permission=true,formOK=true;
const local=storage({recognizedOrigins:[origin],recognitionEnabled:true,approvedWorkAgentId:agent}),session=storage();
const tabs=new Map([[10,{id:10,url:login,windowId:1,incognito:false}],[20,{id:20,url:"https://www.harkasit.nl/admin/wachtwoorden",windowId:1,incognito:false}]]);
const no=()=>({addListener(){}});
globalThis.chrome={
 storage:{local,session},runtime:{id,getManifest:()=>({}),getURL:f=>"chrome-extension://"+id+"/"+f,onMessage:{addListener:f=>internal=f},onMessageExternal:{addListener:f=>external=f},onInstalled:no(),onStartup:no()},
 permissions:{async contains(){return permission},async getAll(){return {origins:["https://*/*"]}},async remove(){permission=false},onAdded:no(),onRemoved:no()},
 windows:{async get(){return {id:1,state:"normal",type:"normal",incognito:false}},async update(){focus++}},
 tabs:{async query(){return []},async get(i){if(!tabs.has(i))throw Error("Missing tab");return {...tabs.get(i)}},async create(args){if(args.active)focus++;const t={id:100+(++created),url:args.url,windowId:1,incognito:false};tabs.set(t.id,t);return {...t}},async update(i,args){if(args.active)focus++;Object.assign(tabs.get(i),args);return {...tabs.get(i)}}},
 scripting:{async getRegisteredContentScripts(){return []},async registerContentScripts(){},async unregisterContentScripts(){},
   async executeScript({target,args}){assert.equal(target.tabId,10);assert.equal(args[0],origin);if(args.length===2){fills++;assert.deepEqual(target.documentIds,["doc-A"]);assert.equal(args[1].password,"synthetic-not-real");assert.equal(args[1].username,"fixture");}return [{result:formOK,documentId:"doc-A"}]}}
};
await import("../browser-extension/worker.js");
const send=(listener,msg,sender)=>new Promise(resolve=>listener(msg,sender,resolve));
const companion={id:agent,url:"chrome-extension://"+agent+"/background.js"};
const vault={url:"https://www.harkasit.nl/admin/wachtwoorden",origin:"https://www.harkasit.nl",tab:{id:20,incognito:false},frameId:0};
const request={type:"harkasAgentRequestFill",tabId:10,expectedUrl:login};
const status=q=>send(external,{type:"harkasAgentFillStatus",tabId:10,expectedUrl:login,requestId:q.requestId},companion);
const bridge=q=>({tab:{id:session.data["request:"+q.requestId].bridgeTab},frameId:0,origin:"https://www.harkasit.nl",url:"https://www.harkasit.nl/admin/password-extension"});
const plain=q=>({type:"fillResult",nonce:q.requestId,origin,username:"fixture",password:"synthetic-not-real",accountId,ownerId:owner,revision});
async function reply(q,patch={}){
 const b=bridge(q),hello=await send(external,{type:"hello",nonce:q.requestId},b);
 assert.equal(hello.ok,true);const p=hello.proof;assert.ok(validProof(p));assert.ok(await verifyProof(p,registeredProof.signKey));
 const envelope=await sealCredentials(p,registeredProof.encryptKey,{grantId:p.grantId,nonce:p.nonce,accountId,ownerId:owner,origin,revision,username:"fixture",password:"synthetic-not-real",...patch});
 return {type:"delegatedSealedResult",nonce:q.requestId,envelope};
}
const manage={id,url:"chrome-extension://"+id+"/permissions.html",tab:{id:990,incognito:false},frameId:0};
async function propose(){
  const p=await send(external,{type:"adminProposeDelegation",account},vault);
  assert.deepEqual(p,{ok:true,approvalRequired:true});
  const proposal=Object.values(session.data[PROPOSALS_KEY])[0];
  const ui={id,url:"chrome-extension://"+id+"/permissions.html#proposal="+proposal.id,tab:{id:proposal.tabId,incognito:false},frameId:0};
  return {proposal,ui};
}
async function activate(){
 const g=local.data[GRANTS_KEY][0];assert.equal(g.centralRegistered,false);
 const r=await send(external,{type:"adminRegistrationProof",grantId:g.id,ownerId:owner},vault);assert.ok(r.ok);registeredProof=r.proof;
 assert.ok(validProof(registeredProof));assert.ok(await verifyProof(registeredProof,registeredProof.signKey));
 assert.equal((await send(external,{type:"adminMarkRegistered",grantId:g.id,ownerId:owner,profileId:g.profileId},vault)).ok,true);
}
async function allow(){
  const {proposal,ui}=await propose();
  assert.equal((await send(internal,{type:"approveDelegation",proposalId:proposal.id},ui)).ok,true);
  await activate();
  return local.data[GRANTS_KEY][0];
}
assert.equal((await send(external,{type:"adminProposeDelegation",account},companion)).ok,false);
let q=await send(external,request,companion);
assert.equal(q.ok,true);assert.equal(q.approvalRequired,true);assert.equal(fills,0);
assert.equal((await status(q)).state,"approval_required");
assert.equal((await send(external,{type:"hello",nonce:q.requestId},bridge(q))).delegation,null);
await send(external,{type:"cancel",nonce:q.requestId},bridge(q));
const {proposal,ui}=await propose();
assert.equal(local.data[GRANTS_KEY]?.length||0,0,"proposal alone never grants");
assert.equal((await send(external,{type:"approveDelegation",proposalId:proposal.id},companion)).ok,false);
assert.equal((await send(internal,{type:"approveDelegation",proposalId:proposal.id},manage)).ok,false,"wrong tab");
assert.equal((await send(internal,{type:"approveDelegation",proposalId:proposal.id},ui)).ok,true);
assert.equal(local.data[GRANTS_KEY].length,1);
assert.equal(local.data[GRANTS_KEY][0].centralRegistered,false);
let beforeCentral=await send(external,request,companion);assert.equal(beforeCentral.approvalRequired,true);await send(external,{type:"cancel",nonce:beforeCentral.requestId},bridge(beforeCentral));
await activate();
assert.equal(JSON.stringify(local.data[GRANTS_KEY]).includes("synthetic-not-real"),false);
assert.equal((await send(internal,{type:"approveDelegation",proposalId:proposal.id},ui)).ok,false,"proposal replay");
const listed=await send(external,{type:"adminDelegationList",ownerId:owner},vault);
assert.equal(listed.grants.length,1);assert.equal(listed.grants[0].accountId,accountId);
assert.equal((await send(external,{type:"adminDelegationList",ownerId:"30000000-0000-4000-8000-000000000003"},vault)).grants.length,0);
const before=focus;
q=await send(external,request,companion);
assert.equal(q.approvalRequired,false);
assert.equal((await status(q)).state,"pending");
assert.equal(focus,before,"agent request never activates tab");
assert.equal(JSON.stringify(q).includes("synthetic-not-real"),false);
let b=bridge(q);
const hello=await send(external,{type:"hello",nonce:q.requestId},b);
assert.equal(hello.delegation.accountId,accountId);
assert.equal(hello.delegation.revision,revision);
assert.equal((await send(external,plain(q),b)).ok,false,"legacy plaintext prohibited");
const sealed=await reply(q);
assert.equal((await send(external,sealed,companion)).ok,false);
assert.equal(fills,0);
assert.equal((await send(external,sealed,b)).ok,true);
assert.equal(fills,1);
assert.equal((await status(q)).state,"filled");
assert.equal(JSON.stringify(await status(q)).includes("synthetic-not-real"),false);
assert.equal((await send(external,sealed,b)).ok,false,"nonce replay");
assert.equal((await send(external,{type:"harkasAgentFillStatus",tabId:10,expectedUrl:login+"/changed",requestId:q.requestId},companion)).ok,false);
assert.equal((await send(external,{type:"harkasAgentFillStatus",tabId:10,expectedUrl:login,requestId:q.requestId},{id:other})).ok,false);
q=await send(external,request,companion);b=bridge(q);
const revokedEnvelope=await reply(q);
assert.equal((await send(internal,{type:"revokeDelegation",grantId:local.data[GRANTS_KEY][0].id},manage)).ok,true);
assert.equal((await status(q)).state,"revoked");
assert.equal((await send(external,revokedEnvelope,b)).ok,false);
assert.equal(fills,1);
q=await send(external,request,companion);assert.equal(q.approvalRequired,true);await send(external,{type:"cancel",nonce:q.requestId},bridge(q));
await allow();
q=await send(external,request,companion);b=bridge(q);
const deniedEnvelope=await reply(q);
permission=false;
assert.equal((await send(external,deniedEnvelope,b)).ok,false,"permission removed");
assert.equal(fills,1);permission=true;await send(external,{type:"cancel",nonce:q.requestId},b);
assert.equal((await send(internal,{type:"revokeAllDelegations"},manage)).ok,true);
assert.equal(local.data[GRANTS_KEY].length,0);
await allow();
const popup={id,url:"chrome-extension://"+id+"/popup.html"};
assert.equal((await send(internal,{type:"unpairAgent"},popup)).ok,true);
assert.equal(local.data[GRANTS_KEY].length,0);
assert.equal((await send(external,request,companion)).ok,false);
console.log("Integrated synthetic extension flow: owner proposal/confirmation, no self-approval, grant, independent fill, exact account, status, revocation, replay, permission and unpair passed.");


// Group flow: synthetic independent accounts, a single trusted owner approval,
// per-account central proof, no implicit site access or replacement.
local.data.approvedWorkAgentId=agent;
const secondOrigin="https://second.example.test:8443";
const second={...account,accountId:crypto.randomUUID(),title:"Synthetic second",origin:secondOrigin};
const unknown={...second,accountId:crypto.randomUUID(),origin:"https://unknown.example.test"};
local.data.recognizedOrigins=[origin,secondOrigin];
const groupMessage={type:"adminProposeDelegationGroup",accounts:[account,second]};
assert.equal((await send(external,groupMessage,companion)).ok,false);
assert.equal((await send(external,{...groupMessage,accounts:[account,unknown]},vault)).ok,false);
assert.equal((await send(external,{...groupMessage,accounts:[account,account]},vault)).ok,false);
assert.equal(local.data[GRANTS_KEY].length,0);
const requested=await send(external,groupMessage,vault);
assert.ok(requested.ok&&requested.approvalRequired);
let batch=Object.values(session.data[PROPOSALS_KEY]).find(x=>x.kind==="group");
let batchUi={id,url:"chrome-extension://"+id+"/permissions.html#proposal="+batch.id,tab:{id:batch.tabId,incognito:false},frameId:0};
assert.equal(batch.accounts.length,2);
assert.equal((await send(internal,{type:"approveDelegationGroup",proposalId:batch.id},manage)).ok,false);
assert.equal((await send(external,{type:"approveDelegationGroup",proposalId:batch.id},companion)).ok,false);
assert.equal((await send(internal,{type:"approveDelegation",proposalId:batch.id},batchUi)).ok,false);
assert.equal(local.data[GRANTS_KEY].length,0);
permission=false;
assert.equal((await send(internal,{type:"approveDelegationGroup",proposalId:batch.id},batchUi)).ok,false);
assert.equal(local.data[GRANTS_KEY].length,0,"group permission failure is atomic");
permission=true;
assert.deepEqual(await send(internal,{type:"approveDelegationGroup",proposalId:batch.id},batchUi),{ok:true,count:2});
assert.equal(local.data[GRANTS_KEY].length,2);
assert.ok(local.data[GRANTS_KEY].every(g=>!g.centralRegistered));
assert.equal((await send(internal,{type:"approveDelegationGroup",proposalId:batch.id},batchUi)).ok,false,"group replay");
assert.equal((await send(external,groupMessage,vault)).ok,false,"bulk must not overwrite");
for(const g of local.data[GRANTS_KEY]){
 const result=await send(external,{type:"adminRegistrationProof",grantId:g.id,ownerId:owner},vault);
 assert.ok(result.ok&&validProof(result.proof));
 assert.equal(result.proof.accountId,g.accountId);
 assert.equal(result.proof.origin,g.origin);
 assert.ok(await verifyProof(result.proof,result.proof.signKey));
 assert.equal((await send(external,{type:"adminMarkRegistered",grantId:g.id,ownerId:owner,profileId:g.profileId},vault)).ok,true);
}
assert.ok(local.data[GRANTS_KEY].every(g=>g.centralRegistered));
const firstId=local.data[GRANTS_KEY][0].id;
assert.equal((await send(internal,{type:"revokeDelegation",grantId:firstId},manage)).ok,true);
assert.equal(local.data[GRANTS_KEY].length,1);
assert.equal(local.data[GRANTS_KEY][0].origin,secondOrigin);
console.log("Bulk worker integration: trusted one-time group confirmation, denial, atomic permission check, replay protection, signed individual activation and selective revocation passed.");

// Explicitly confirm two distinct accounts on the same HTTPS origin.
await send(internal,{type:"revokeAllDelegations"},manage);
const sameSite={...account,accountId:crypto.randomUUID(),title:"Synthetic alternate same site"};
const shared=await send(external,{type:"adminProposeDelegationGroup",accounts:[account,sameSite]},vault);
assert.equal(shared.ok,true);
const sharedProposal=Object.values(session.data[PROPOSALS_KEY]).find(x=>x.kind==="group");
const sharedUi={id,url:"chrome-extension://"+id+"/permissions.html#proposal="+sharedProposal.id,tab:{id:sharedProposal.tabId,incognito:false},frameId:0};
assert.deepEqual(await send(internal,{type:"approveDelegationGroup",proposalId:sharedProposal.id},sharedUi),{ok:true,count:2});
assert.equal(local.data[GRANTS_KEY].length,2);
assert.ok(local.data[GRANTS_KEY].every(g=>g.requiresAccountChoice));
for(const [index,g] of local.data[GRANTS_KEY].entries()){
 const result=await send(external,{type:"adminRegistrationProof",grantId:g.id,ownerId:owner},vault);
 assert.ok(result.ok&&validProof(result.proof));assert.equal(result.proof.op,"register_account");
 assert.equal(result.proof.accountId,g.accountId);assert.ok(await verifyProof(result.proof,result.proof.signKey));
 assert.equal((await send(external,{type:"adminMarkRegistered",grantId:g.id,ownerId:owner,profileId:g.profileId},vault)).ok,true);
 const ambiguous=await send(external,request,companion);
 assert.equal(ambiguous.approvalRequired,true,"even one registered and one pending must not auto-fill");
 assert.equal((await send(external,{type:"hello",nonce:ambiguous.requestId},bridge(ambiguous))).delegation,null);
 await send(external,{type:"cancel",nonce:ambiguous.requestId},bridge(ambiguous));
}
assert.equal((await send(internal,{type:"revokeDelegation",grantId:local.data[GRANTS_KEY][0].id},manage)).ok,true);
const remaining=await send(external,request,companion);
assert.equal(remaining.approvalRequired,true,"revocation must not silently choose another account");
await send(external,{type:"cancel",nonce:remaining.requestId},bridge(remaining));
console.log("Shared-origin group: both accounts registered individually; automatic selection denied, including partial activation and selective revocation.");
