// Real Edge handler with synthetic auth, vault, and atomic-store mock. No production access.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { b64, proofBytes, openCredentials } from "../browser-extension/central-protocol.mjs";
const owner=crypto.randomUUID(),session=crypto.randomUUID(),account=crypto.randomUUID(),profile=crypto.randomUUID(),grant=crypto.randomUUID(),origin="https://panel.example.test:8443",revision="2026-12-01T10:00:00+00:00",now=Date.now();
const sign=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
const enc=await crypto.subtle.generateKey({name:"RSA-OAEP",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},false,["encrypt","decrypt"]);
const signKey=b64(await crypto.subtle.exportKey("spki",sign.publicKey)),encryptKey=b64(await crypto.subtle.exportKey("spki",enc.publicKey));
const base={grantId:grant,ownerId:owner,accountId:account,profileId:profile,agentId:"a".repeat(32),origin,revision,approvedAt:now-10000,expiresAt:now+3600000,issuedAt:now};
async function proof(op,patch={}){const p={...base,op,nonce:op!=="fill"?grant:crypto.randomUUID(),documentId:op!=="fill"?"":"doc-1",targetUrl:op!=="fill"?"":origin+"/login",signKey:op!=="fill"?signKey:"",encryptKey:op!=="fill"?encryptKey:"",...patch};p.signature=b64(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},sign.privateKey,proofBytes(p)));return p;}
const syntheticPassword="synthetic-only-not-real",secret="fixture-key-not-production";
const key=await crypto.subtle.importKey("raw",await crypto.subtle.digest("SHA-256",new TextEncoder().encode(secret)),{name:"AES-GCM"},false,["encrypt"]);
const iv=crypto.getRandomValues(new Uint8Array(12));
const encrypted="v1:"+b64(iv)+":"+b64(await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(syntheticPassword)));
let handler,state;
globalThis.Deno={env:{get:n=>({VAULT_ENCRYPTION_KEY:secret,SUPABASE_URL:"https://fixture.invalid",SUPABASE_ANON_KEY:"fixture-anon",SUPABASE_SERVICE_ROLE_KEY:"fixture-role"})[n]},serve:f=>{handler=f}};
function reset(){state={claims:{sub:owner,session_id:session,aal:"aal1",amr:[{method:"password",timestamp:Math.floor(Date.now()/1000)-10}]},valid:true,hasMfa:false,grant:null,used:new Set(),revision,website:origin+"/login",consumeCalls:0,registerCalls:0};}
globalThis.makeClient=(_url,key)=>({
 auth:{getClaims:async t=>t==="fixture-token"?{data:{claims:state.claims}}:{error:true},getUser:async t=>t==="fixture-token"?{data:{user:{id:state.claims.sub}}}:{error:true}},
 from(table){
  assert.equal(key,"fixture-role");
  let operation="select",columns="",filters={},patch={};
  const q={select(c){columns=c;return q},eq(k,v){filters[k]=v;return q},is(k,v){filters[k]=v;return q},update(v){operation="update";patch=v;return q},order(){return q},
   async limit(){assert.equal(table,"harkas_login_delegations");assert.equal(filters.owner_id,owner);assert.ok(!columns.includes("sign_key")&&!columns.includes("encrypt_key"));return {data:state.grant?[Object.fromEntries(Object.entries(state.grant).filter(([k])=>!["sign_key","encrypt_key"].includes(k)))]:[]}},
   async maybeSingle(){
    if(table==="password_vault"){assert.equal(filters.id,account);assert.ok(!columns.includes("encrypted_password"));return {data:{id:account,website_url:state.website,updated_at:state.revision}}}
    assert.equal(table,"harkas_login_delegations");
    if(filters.owner_id!==state.grant?.owner_id||filters.id!==state.grant?.id)return {data:null};
    if(operation==="update"){if(state.grant.revoked_at)return {data:null};Object.assign(state.grant,patch);return {data:{id:grant}}}
    return {data:state.grant};
   }};return q;
 },
 async rpc(name,args){
  assert.equal(key,"fixture-role");
  if(name==="harkas_delegation_session")return {data:{valid:state.valid&&args.p_owner===owner&&args.p_session===session,hasMfa:state.hasMfa}};
  assert.equal(args.p_owner,owner);assert.equal(args.p_session,session);
  const p=args.p_proof;
  if(name==="harkas_register_delegation"||name==="harkas_register_delegation_account"){state.lastRegister=name;state.registerCalls++;if(state.grant||p.revision!==state.revision||args.p_website!==state.website)return {data:false};state.grant={id:p.grantId,owner_id:p.ownerId,account_id:p.accountId,profile_id:p.profileId,agent_id:p.agentId,origin:p.origin,revision:p.revision,approved_at_ms:p.approvedAt,expires_at_ms:p.expiresAt,sign_key:p.signKey,encrypt_key:p.encryptKey,revoked_at:null};return {data:true};}
  assert.equal(name,"harkas_consume_delegation");state.consumeCalls++;
  if(!state.grant||state.grant.revoked_at||state.grant.revision!==state.revision||state.used.has(p.nonce))return {data:null};
  state.used.add(p.nonce);return {data:{encrypted_password:encrypted,username:"fixture",website_url:state.website,encrypt_key:encryptKey}};
 }
});
const raw=await readFile(new URL("../supabase/functions/delegated-login/index.ts",import.meta.url),"utf8");
const source=stripTypeScriptTypes(raw.replace(/^import .*?;\s*/,"const createClient=globalThis.makeClient;\n").replace('"./central-protocol.mjs"',JSON.stringify(new URL("../supabase/functions/delegated-login/central-protocol.mjs",import.meta.url).href)),{mode:"strip"});
await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
async function request(body,token="fixture-token",from="https://www.harkasit.nl"){
 const r=await handler(new Request("https://fixture.invalid/functions/v1/delegated-login",{method:"POST",headers:{Origin:from,"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body)}));
 return {status:r.status,body:await r.json(),cache:r.headers.get("cache-control")};
}
async function enroll(){const p=await proof("register");const r=await request({action:"register",proof:p});assert.equal(r.status,200,JSON.stringify(r.body));return p;}
test("unauthenticated, foreign origin and invalid live session denied",async()=>{reset();assert.equal((await request({action:"list"},null)).status,401);assert.equal((await request({action:"list"},"fixture-token","https://evil.example.test")).status,403);state.valid=false;assert.equal((await request({action:"list"})).status,403);});
test("registration requires fresh owner authentication and enrolled MFA",async()=>{reset();const p=await proof("register");state.claims.amr=[{method:"token_refresh",timestamp:Math.floor(now/1000)}];assert.equal((await request({action:"register",proof:p})).status,403);state.claims.amr=[{method:"password",timestamp:Math.floor(now/1000)}];state.hasMfa=true;assert.equal((await request({action:"register",proof:p})).status,403);state.claims.aal="aal2";state.claims.amr.push({method:"totp",timestamp:Math.floor(now/1000)});assert.equal((await request({action:"register",proof:p})).status,200);assert.equal(state.registerCalls,1);});
test("central store required; signed proof, one-time nonce and encrypted envelope",async()=>{reset();let p=await proof("fill");assert.equal((await request({action:"fill",proof:p})).status,403);await enroll();let r=await request({action:"fill",proof:p});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.cache,"no-store");assert.equal("password" in r.body,false);assert.equal(JSON.stringify(r.body).includes(syntheticPassword),false);const plain=await openCredentials(p,enc.privateKey,r.body.envelope);assert.equal(plain.password,syntheticPassword);assert.equal(plain.accountId,account);assert.equal((await request({action:"fill",proof:p})).status,403);});
test("cross-profile, tampered, stale and revoked requests deny before release",async()=>{reset();await enroll();for(const p of [await proof("fill",{profileId:crypto.randomUUID()}),await proof("fill",{origin:"https://panel.example.test:9443",targetUrl:"https://panel.example.test:9443/login"}),await proof("fill",{issuedAt:now-121000}),{...await proof("fill"),documentId:"changed"}]){assert.equal((await request({action:"fill",proof:p})).status,403);}assert.equal(state.consumeCalls,0);state.revision="changed";assert.equal((await request({action:"fill",proof:await proof("fill")})).status,403);state.revision=revision;assert.equal((await request({action:"revoke",grantId:grant})).status,200);assert.equal((await request({action:"fill",proof:await proof("fill")})).status,403);});
test("listing does not expose keys or credentials",async()=>{reset();await enroll();const r=await request({action:"list"});assert.equal(r.status,200);assert.equal(r.body.grants.length,1);assert.equal("encrypt_key" in r.body.grants[0],false);assert.equal("sign_key" in r.body.grants[0],false);assert.equal(JSON.stringify(r.body).includes(syntheticPassword),false);});

test("account-specific registration uses new service-only RPC; old signed op cannot be substituted",async()=>{
 reset();
 const p=await proof("register_account");
 const mismatch=await request({action:"register",proof:p});assert.equal(mismatch.status,403);
 assert.equal(state.registerCalls,0);
 const accepted=await request({action:"register_account",proof:p});
 assert.equal(accepted.status,200,JSON.stringify(accepted.body));
 assert.equal(state.lastRegister,"harkas_register_delegation_account");
 const verified=await request({action:"status",grantId:grant});
 assert.equal(verified.status,200);assert.equal(verified.body.grant.account_id,account);
 const bad=await request({action:"register_account",proof:{...p,accountId:crypto.randomUUID()}});
 assert.equal(bad.status,403);
});

test("readiness requires real admin session and reports password versus configured MFA without granting anything",async()=>{
 reset();
 assert.equal((await request({action:"registration_readiness"},null)).status,401);
 state.valid=false;assert.equal((await request({action:"registration_readiness"})).status,403);
 state.valid=true;state.claims.amr=[{method:"password",timestamp:Math.floor(now/1000)-301}];
 let r=await request({action:"registration_readiness"});assert.equal(r.status,200);assert.equal(r.body.ready,false);assert.equal(r.body.method,"password");assert.equal(r.body.ownerId,owner);
 state.claims.amr=[{method:"password",timestamp:Math.floor(now/1000)}];
 r=await request({action:"registration_readiness"});assert.equal(r.body.ready,true);assert.equal(r.body.method,"ready");
 state.hasMfa=true;state.claims.aal="aal1";
 r=await request({action:"registration_readiness"});assert.equal(r.status,200);assert.equal(r.body.ready,false);assert.equal(r.body.method,"mfa");
 assert.equal((await request({action:"list"})).status,403,"MFA requirement remains for actual protected operations");
 state.claims.aal="aal2";state.claims.amr.push({method:"totp",timestamp:Math.floor(now/1000)});
 r=await request({action:"registration_readiness"});assert.equal(r.body.ready,true);
 assert.equal(state.registerCalls,0);assert.equal(state.consumeCalls,0);
});
