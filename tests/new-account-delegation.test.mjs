import assert from "node:assert/strict";
import { test } from "node:test";
import { accountForEnrollment,matchingNewGrant,matchesCentralGrant,prepareNewAccount,activateNewAccount,newAccountPreferenceKey } from "../src/lib/new-account-delegation.js";
const ownerId=crypto.randomUUID(),accountId=crypto.randomUUID(),grantId=crypto.randomUUID(),profileId=crypto.randomUUID();
const now=Date.now(),origin="https://new.example.test:8443",revision="2026-12-08T12:00:00+00:00";
const row={id:accountId,title:"Synthetic new account",website_url:origin+"/login",updated_at:revision};
const account=accountForEnrollment(row,ownerId);
const local={id:grantId,ownerId,accountId,profileId,origin,revision,approvedAt:now,expiresAt:now+3600000,centralRegistered:false};
const db={id:grantId,owner_id:ownerId,account_id:accountId,profile_id:profileId,origin,revision,expires_at_ms:now+3600000,revoked_at:null};
const proof={op:"register",grantId,ownerId,accountId,profileId,origin,revision};
function fixture({grants=[],server=[],currentOwner=ownerId,paired=true,bulk=true,multi=false,proofOverride={},registerError=null}={}){
 const state={grants,server,owner:currentOwner,actions:[],proof:{...proof,...proofOverride}};
 const send=async message=>{
  state.actions.push(["extension",message.type]);
  if(message.type==="adminDelegationList")return {ok:true,paired,bulkDelegations:bulk,multiAccountDelegations:multi,grants:state.grants};
  if(message.type==="adminSync"){assert.ok(message.origins.includes(origin));return {ok:true}}
  if(message.type==="adminProposeDelegationGroup"){assert.deepEqual(message.accounts,[account]);assert.equal(message.autoActivate,true);return {ok:true,approvalRequired:true}}
  if(message.type==="adminRegistrationProof"){assert.equal(message.grantId,grantId);return {ok:true,proof:state.proof}}
  if(message.type==="adminMarkRegistered"){assert.equal(message.grantId,grantId);assert.equal(message.profileId,profileId);assert.ok(state.server.some(x=>x.id===grantId&&!x.revoked_at));return {ok:true}}
  throw Error("Unexpected extension action");
 };
 const central=async message=>{
  state.actions.push(["server",message.action]);
  if(message.action==="list")return {grants:state.server.slice()};
  if(message.action==="register"||message.action==="register_account"){
   if(registerError)throw registerError;
   assert.deepEqual(message.proof,state.proof);state.server=[...state.server,db];
   return {ok:true,grantId,profileId};
  }
  throw Error("Unexpected central action");
 };
 const options={account,send,central,sessionOwner:async()=>state.owner,notBefore:now-1,now:()=>now,origins:[origin,"https://other.example.test"]};
 return {state,options};
}
test("only exact, verified HTTPS account metadata becomes an enrollment request",()=>{
 assert.ok(account);assert.equal(account.origin,origin);assert.equal(account.accountId,accountId);
 for(const bad of [{...row,id:""},{...row,website_url:"http://example.test"},{...row,website_url:"https://www.harkasit.nl/admin"},{...row,website_url:"https://*.example.test"},{...row,updated_at:null}])
  assert.equal(accountForEnrollment(bad,ownerId),null);
 assert.notEqual(newAccountPreferenceKey(ownerId),newAccountPreferenceKey(crypto.randomUUID()));
});
test("new-account preparation only requests explicit owner confirmation, no registration",async()=>{
 const {options,state}=fixture();
 const r=await prepareNewAccount(options);
 assert.equal(r.notBefore,now);assert.ok(r.deadline>now);
 assert.deepEqual(state.actions,[["extension","adminDelegationList"],["extension","adminSync"],["extension","adminProposeDelegationGroup"]]);
 assert.equal(state.server.length,0);
});
test("existing same-origin grant, unknown browser, invalid session and stale origins block proposal",async()=>{
 for(const setup of [{grants:[{...local,accountId:crypto.randomUUID()}]},{paired:false},{bulk:false},{currentOwner:crypto.randomUUID()}]){
  const {options,state}=fixture(setup);
  await assert.rejects(prepareNewAccount(options));
  assert.ok(!state.actions.some(x=>x[1]==="adminProposeDelegationGroup"));
 }
 const {options,state}=fixture();await assert.rejects(prepareNewAccount({...options,origins:[]}));
 assert.ok(!state.actions.some(x=>x[1]==="adminProposeDelegationGroup"));
});
test("without an explicit matching approval no central calls are made",async()=>{
 for(const grants of [[],[{...local,accountId:crypto.randomUUID()}],[{...local,ownerId:crypto.randomUUID()}],[{...local,origin:"https://other.example.test"}],[{...local,revision:"old"}],[{...local,approvedAt:now-2}],[{...local,expiresAt:now}],[local,{...local,id:crypto.randomUUID()}]]){
  const {state,options}=fixture({grants});
  assert.deepEqual(await activateNewAccount(options),{state:"waiting"});
  assert.ok(!state.actions.some(x=>x[0]==="server"));
 }
});
test("explicitly confirmed account registers, reads back central status, then activates locally",async()=>{
 const {state,options}=fixture({grants:[local]});
 assert.deepEqual(await activateNewAccount(options),{state:"active",grantId});
 assert.deepEqual(state.actions,[["extension","adminDelegationList"],["server","list"],["extension","adminRegistrationProof"],["server","register"],["server","list"],["extension","adminMarkRegistered"]]);
});
test("recovery never re-registers an existing verified server grant",async()=>{
 const {state,options}=fixture({grants:[local],server:[db]});
 assert.equal((await activateNewAccount(options)).state,"active");
 assert.ok(!state.actions.some(x=>x[1]==="register"||x[1]==="adminRegistrationProof"));
});
test("changed or revoked registration, invalid proof and step-up failure never mark active",async()=>{
 for(const setup of [{grants:[local],server:[{...db,revoked_at:"2026-12-08"}]},{grants:[local],server:[{...db,profile_id:crypto.randomUUID()}]},{grants:[local],proofOverride:{accountId:crypto.randomUUID()}},{grants:[local],registerError:Error("fresh_owner_auth_required")},{grants:[{...local,centralRegistered:true}]}]){
  const {options,state}=fixture(setup);
  await assert.rejects(activateNewAccount(options));
  assert.ok(!state.actions.some(x=>x[1]==="adminMarkRegistered"));
 }
});
test("session changes and cancellation block subsequent proof/registration",async()=>{
 const {options,state}=fixture({grants:[local]});
 state.owner=crypto.randomUUID();
 await assert.rejects(activateNewAccount(options));assert.deepEqual(state.actions,[]);
 const ac=new AbortController();ac.abort();
 await assert.rejects(activateNewAccount({...options,signal:ac.signal}));assert.deepEqual(state.actions,[]);
 const next=fixture({grants:[local]});const send=next.options.send;
 await assert.rejects(activateNewAccount({...next.options,send:async m=>{const r=await send(m);if(m.type==="adminRegistrationProof")next.state.owner=crypto.randomUUID();return r}}));
 assert.ok(!next.state.actions.some(x=>x[1]==="register"));
});
test("failed read-back cannot mark local registration active",async()=>{
 const {options,state}=fixture({grants:[local]});
 const central=options.central;
 await assert.rejects(activateNewAccount({...options,central:async m=>{const r=await central(m);if(m.action==="register")state.server=[];return r}}));
 assert.ok(!state.actions.some(x=>x[1]==="adminMarkRegistered"));
});

test("new account can request distinct same-origin grant only with multi-account capability",async()=>{
 const {options,state}=fixture({multi:true,grants:[{...local,accountId:crypto.randomUUID()}]});
 await prepareNewAccount(options);
 assert.ok(state.actions.some(x=>x[1]==="adminProposeDelegationGroup"));
 const {options:blocked}=fixture({multi:true,grants:[local]});
 await assert.rejects(prepareNewAccount(blocked));
});
test("new signed account-level registration uses matching operation",async()=>{
 const {options,state}=fixture({grants:[local],multi:true,proofOverride:{op:"register_account"}});
 assert.equal((await activateNewAccount(options)).state,"active");
 assert.ok(state.actions.some(x=>x[1]==="register_account"));
});
