// UI orchestration only. The server independently verifies fresh identity and
// the extension's existing trusted, explicitly approved per-account proof.
import { matchingNewGrant } from "./new-account-delegation.js";
export function validReadiness(value,ownerId){
  if(!value||value.ownerId!==ownerId||typeof value.ready!=="boolean")throw Error("Identiteitscontrole niet beschikbaar.");
  if(value.ready&&value.method==="ready")return "ready";
  if(!value.ready&&["password","mfa"].includes(value.method))return value.method;
  throw Error("Identiteitscontrole niet beschikbaar.");
}
export function confirmedGroup(grants,accounts,notBefore,now=Date.now()){
  if(!Array.isArray(accounts)||!accounts.length||accounts.length>200||
    new Set(accounts.map(x=>x.accountId)).size!==accounts.length||
    new Set(accounts.map(x=>x.ownerId)).size!==1)return null;
  const found=accounts.map(a=>matchingNewGrant(grants,a,notBefore,now));
  if(found.some(g=>!g)||new Set(found.map(g=>g.id)).size!==found.length||
    new Set(found.map(g=>g.profileId)).size!==1)return null;
  return found;
}
