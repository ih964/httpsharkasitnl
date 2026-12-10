import assert from "node:assert/strict";
import { test } from "node:test";
import { b64, validProof, proofBytes, verifyProof, sameGrant, recentOwnerAuth, sealCredentials, openCredentials, vaultOrigin } from "../browser-extension/central-protocol.mjs";
const now=Date.now(),id=()=>crypto.randomUUID();
const sig=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
const enc=await crypto.subtle.generateKey({name:"RSA-OAEP",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},false,["encrypt","decrypt"]);
const signKey=b64(await crypto.subtle.exportKey("spki",sig.publicKey)),encryptKey=b64(await crypto.subtle.exportKey("spki",enc.publicKey));
const base={grantId:id(),ownerId:id(),accountId:id(),profileId:id(),agentId:"a".repeat(32),origin:"https://panel.example.test:8443",revision:"2026-12-01T10:00:00+00:00",approvedAt:now-10000,expiresAt:now+3600000,issuedAt:now};
async function signed(p){p.signature=b64(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},sig.privateKey,proofBytes(p)));return p;}
const reg=await signed({...base,op:"register",nonce:base.grantId,documentId:"",targetUrl:"",signKey,encryptKey});
const fill=await signed({...base,op:"fill",nonce:id(),documentId:"document-A",targetUrl:base.origin+"/login",signKey:"",encryptKey:""});
const dbGrant={id:base.grantId,owner_id:base.ownerId,account_id:base.accountId,profile_id:base.profileId,agent_id:base.agentId,origin:base.origin,revision:base.revision,approved_at_ms:base.approvedAt,expires_at_ms:base.expiresAt};
test("registration and fill proof signatures",async()=>{
 assert.ok(validProof(reg,now));assert.ok(validProof(fill,now));assert.ok(await verifyProof(reg,signKey));assert.ok(await verifyProof(fill,signKey));assert.ok(sameGrant(fill,dbGrant));
 assert.equal(sig.privateKey.extractable,false);assert.equal(enc.privateKey.extractable,false);
 await assert.rejects(crypto.subtle.exportKey("pkcs8",sig.privateKey));await assert.rejects(crypto.subtle.exportKey("pkcs8",enc.privateKey));
});
test("reject modified account, owner, profile, origin, revision, nonce and document binding",async()=>{
 for(const patch of [{accountId:id()},{ownerId:id()},{profileId:id()},{agentId:"b".repeat(32)},{origin:"https://panel.example.test:9443"},{revision:"changed"},{nonce:id()},{documentId:"document-B"},{targetUrl:fill.targetUrl+"/changed"},{issuedAt:now+1}]){
  assert.equal(await verifyProof({...fill,...patch},signKey),false);
 }
});
test("reject invalid proof and grant scope",()=>{
 for(const p of [{...fill,issuedAt:now-120001},{...fill,expiresAt:now},{...fill,origin:"https://*.example.test"},{...fill,origin:"http://panel.example.test"},{...fill,targetUrl:"https://panel.example.test:9443/login"},{...fill,origin:"https://www.harkasit.nl",targetUrl:"https://www.harkasit.nl/admin/wachtwoorden"},{...fill,documentId:""},{...fill,signature:"x"},{...fill,approvedAt:now+10},{...reg,approvedAt:now-700000}])assert.equal(validProof(p,now),false);
 assert.equal(sameGrant(fill,{...dbGrant,profile_id:id()}),false);assert.equal(sameGrant(fill,{...dbGrant,revision:"changed"}),false);
 assert.equal(vaultOrigin("panel.example.test:8443/login"),base.origin);assert.equal(vaultOrigin("https://panel.example.test@evil.example.test"),null);
});
test("server verified fresh authentication, enrolled MFA, no refresh as reauth",()=>{
 const c={session_id:id(),aal:"aal1",amr:[{method:"password",timestamp:Math.floor(now/1000)-10}]};
 assert.ok(recentOwnerAuth(c,false,now));assert.equal(recentOwnerAuth(c,true,now),false);
 assert.equal(recentOwnerAuth({...c,amr:[{method:"password",timestamp:Math.floor(now/1000)-301}]},false,now),false);
 assert.equal(recentOwnerAuth({...c,amr:[{method:"token_refresh",timestamp:Math.floor(now/1000)}]},false,now),false);
 assert.ok(recentOwnerAuth({...c,aal:"aal2",amr:[{method:"totp",timestamp:Math.floor(now/1000)-1}]},true,now));
});
test("credential envelope only opens in the intended profile and exact request",async()=>{
 const payload={username:"fixture",password:"synthetic-only-not-real",nonce:fill.nonce};
 const envelope=await sealCredentials(fill,encryptKey,payload);
 assert.equal(JSON.stringify(envelope).includes(payload.password),false);
 assert.deepEqual(await openCredentials(fill,enc.privateKey,envelope),payload);
 await assert.rejects(openCredentials({...fill,nonce:id()},enc.privateKey,envelope));
 const wrong=await crypto.subtle.generateKey({name:"RSA-OAEP",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},false,["encrypt","decrypt"]);
 await assert.rejects(openCredentials(fill,wrong.privateKey,envelope));
 await assert.rejects(openCredentials(fill,enc.privateKey,{...envelope,data:envelope.data.slice(0,-8)+"AAAAAAAA"}));
});

test("new registration op is signed independently from legacy registration",async()=>{
 const multi=await signed({...reg,op:"register_account"});
 assert.ok(validProof(multi,now));assert.ok(await verifyProof(multi,signKey));
 assert.equal(await verifyProof({...multi,op:"register"},signKey),false);
 assert.equal(await verifyProof({...reg,op:"register_account"},signKey),false);
});
