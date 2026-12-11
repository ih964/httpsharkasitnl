import assert from "node:assert/strict";
import {test} from "node:test";
import {validReadiness,confirmedGroup} from "../src/lib/delegation-workflow.js";
const ownerId=crypto.randomUUID(),profileId=crypto.randomUUID(),now=Date.now();
const a={ownerId,accountId:crypto.randomUUID(),title:"Fixture A",origin:"https://site.example.test",revision:"revision-a"};
const b={...a,accountId:crypto.randomUUID(),title:"Fixture B"};
const grant=(account,patch={})=>({...account,id:crypto.randomUUID(),profileId,approvedAt:now-1000,expiresAt:now+60000,centralRegistered:false,...patch});
test("server readiness must belong to the same owner and cannot convert stale login into ready",()=>{
 assert.equal(validReadiness({ownerId,ready:true,method:"ready"},ownerId),"ready");
 assert.equal(validReadiness({ownerId,ready:false,method:"password"},ownerId),"password");
 assert.equal(validReadiness({ownerId,ready:false,method:"mfa"},ownerId),"mfa");
 for(const bad of [{ownerId,ready:false,method:"ready"},{ownerId,ready:true,method:"password"},{ownerId:crypto.randomUUID(),ready:true,method:"ready"},null])assert.throws(()=>validReadiness(bad,ownerId));
});
test("automatic registration is scoped to the exact newly confirmed group only",()=>{
 const ga=grant(a),gb=grant(b),extra=grant({...a,accountId:crypto.randomUUID()});
 assert.deepEqual(confirmedGroup([ga,gb,extra],[a,b],now-2000,now),[ga,gb]);
 for(const rows of [[ga],[ga,{...gb,ownerId:crypto.randomUUID()}],[ga,{...gb,profileId:crypto.randomUUID()}],[ga,{...gb,approvedAt:now-3000}],[ga,{...gb,revision:"different"}],[ga,{...gb,expiresAt:now-1}],[ga,gb,grant(b)]])assert.equal(confirmedGroup(rows,[a,b],now-2000,now),null);
 assert.equal(confirmedGroup([ga],[a,a],now-2000,now),null);
});
