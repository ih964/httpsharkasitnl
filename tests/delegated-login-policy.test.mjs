import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateDelegatedLogin as evaluate } from "../browser-extension/delegated-login-policy.mjs";
const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12,"0");
const now = 1796730000000;
const origin = "https://panel.example.test:8443";
const agentId = "a".repeat(32);
function fixture() {
  const ownerGrant = {id:id(1), ownerId:id(2),accountId:id(3),deviceId:id(4),profileId:id(5),
    agentId,origin,scope:"fill-only",approvalMethod:"owner-step-up",accountRevision:"revision-1",
    approvedAt:now-60000,expiresAt:now+86400000,revokedAt:null};
  const authenticated = {ownerId:id(2),deviceId:id(4),profileId:id(5),agentId,sessionId:"session-A",
    active:true,vaultAccess:true};
  const account = {id:id(3),origin,revision:"revision-1"};
  const request = {grantId:id(1),accountId:id(3),deviceId:id(4),profileId:id(5),agentId,origin,
    accountRevision:"revision-1",sessionId:"session-A",documentId:"document-A",nonce:"x".repeat(32),
    issuedAt:now-1000,expiresAt:now+60000,state:"claimed",operation:"fill",
    userTaskAuthorized:true,topFrame:true,privateWindow:false,formValidated:true};
  return {ownerGrant,authenticated,account,request,now};
}
test("exact, explicitly granted account may fill only",()=>{
  const result=evaluate(fixture());
  assert.equal(result.allowed,true);
  assert.equal(result.code,"scoped-fill-only");
  assert.equal(result.origin,origin);
  assert.equal(result.documentId,"document-A");
  assert.equal("password" in result,false);
});
const cases=[
 ["missing grant",x=>delete x.ownerGrant],
 ["revoked grant",x=>x.ownerGrant.revokedAt=now-1],
 ["expired grant",x=>x.ownerGrant.expiresAt=now],
 ["future grant",x=>x.ownerGrant.approvedAt=now+1],
 ["excessive grant duration",x=>x.ownerGrant.expiresAt=now+100*86400000],
 ["no owner step-up",x=>x.ownerGrant.approvalMethod="agent"],
 ["wildcard account",x=>x.ownerGrant.accountId="*"],
 ["wildcard origin",x=>x.ownerGrant.origin="https://*.example.test"],
 ["consistent wildcard origin",x=>{x.ownerGrant.origin=x.account.origin=x.request.origin="https://*.example.test"}],
 ["wrong port",x=>x.request.origin="https://panel.example.test:9443"],
 ["wrong host",x=>x.request.origin="https://panel.example.test.evil.test:8443"],
 ["http",x=>{x.ownerGrant.origin=x.account.origin=x.request.origin="http://panel.example.test"}],
 ["path instead of origin",x=>x.request.origin=origin+"/login"],
 ["credentials in URL",x=>x.request.origin="https://user:pass@panel.example.test:8443"],
 ["other user",x=>x.authenticated.ownerId=id(20)],
 ["other account",x=>x.account.id=id(21)],
 ["other laptop",x=>x.authenticated.deviceId=id(22)],
 ["other browser profile",x=>x.request.profileId=id(23)],
 ["other agent",x=>x.request.agentId="b".repeat(32)],
 ["changed vault account",x=>x.account.revision="revision-2"],
 ["stale auth session",x=>x.request.sessionId="session-B"],
 ["signed out",x=>x.authenticated.active=false],
 ["vault permission removed",x=>x.authenticated.vaultAccess=false],
 ["no user task",x=>x.request.userTaskAuthorized=false],
 ["unvalidated form",x=>x.request.formValidated=false],
 ["iframe",x=>x.request.topFrame=false],
 ["private window",x=>x.request.privateWindow=true],
 ["no document binding",x=>x.request.documentId=""],
 ["unclaimed request",x=>x.request.state="pending"],
 ["consumed request",x=>x.request.state="consumed"],
 ["expired nonce",x=>x.request.expiresAt=now],
 ["unbounded request TTL",x=>x.request.expiresAt=now+300000],
 ["request before grant",x=>x.request.issuedAt=x.ownerGrant.approvedAt-1],
 ["bad nonce",x=>x.request.nonce="1"],
 ["decrypt/export operation",x=>x.request.operation="export"],
 ["grant for export",x=>x.ownerGrant.scope="export"],
 ["different grant",x=>x.request.grantId=id(99)],
];
for(const [label,mutate] of cases) test("denies "+label,()=>{const x=fixture();mutate(x);assert.equal(evaluate(x).allowed,false);});
