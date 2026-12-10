// Enrollment convenience only: every grant still requires explicit confirmation
// in the Password Manager, a fresh central owner session, and a signed proof.
import { grantAccount } from "../../browser-extension/delegation-store.js";
import { originOf } from "../../browser-extension/security.js";
export const NEW_ACCOUNT_WINDOW_MS=120000;
export function accountForEnrollment(row,ownerId){
  if(!row)return null;
  return grantAccount({accountId:row.id,ownerId,title:row.title,origin:originOf(row.website_url),revision:row.updated_at});
}
export function matchingNewGrant(grants,account,notBefore,now=Date.now()){
  if(!Array.isArray(grants)||!account||!Number.isSafeInteger(notBefore))return null;
  const matches=grants.filter(g=>g.ownerId===account.ownerId&&g.accountId===account.accountId&&
    g.origin===account.origin&&g.revision===account.revision&&g.approvedAt>=notBefore&&g.approvedAt<=now&&
    g.expiresAt>now&&typeof g.id==="string"&&typeof g.profileId==="string");
  return matches.length===1?matches[0]:null;
}
export function matchesCentralGrant(g,row,now=Date.now()){
  return !!g&&!!row&&row.id===g.id&&row.owner_id===g.ownerId&&row.account_id===g.accountId&&
    row.profile_id===g.profileId&&row.origin===g.origin&&row.revision===g.revision&&
    !row.revoked_at&&Number(row.expires_at_ms)>now;
}
export function newAccountPreferenceKey(ownerId){return "harkas-request-new-account-delegation-v1:"+ownerId;}
export async function activateNewAccount({account,send,central,sessionOwner,notBefore,signal,now=Date.now}){
  const assertCurrent=async()=>{
    if(signal?.aborted)throw Error("Automatische registratie gestopt.");
    if(await sessionOwner()!==account.ownerId)throw Error("De beheerderssessie is gewijzigd.");
  };
  await assertCurrent();
  const local=await send({type:"adminDelegationList",ownerId:account.ownerId});
  if(!local.paired)throw Error("Koppel eerst de Work Agent.");
  const g=matchingNewGrant(local.grants,account,notBefore,now());
  if(!g)return {state:"waiting"};
  await assertCurrent();
  const current=await central({action:"list"});
  const existing=(current.grants||[]).find(x=>x.id===g.id);
  if(existing&&!matchesCentralGrant(g,existing,now()))throw Error("De centrale machtiging is ingetrokken, verlopen of gewijzigd.");
  if(!existing){
    if(g.centralRegistered)throw Error("De centrale registratie kan niet worden bevestigd. Vraag zo nodig opnieuw een machtiging aan.");
    const r=await send({type:"adminRegistrationProof",grantId:g.id,ownerId:account.ownerId});
    const p=r.proof;
    // The existing server verifies the signature, exact account, owner, profile
    // and freshness independently. Never accept a different proof from a UI.
    if(!p||!["register","register_account"].includes(p.op)||p.grantId!==g.id||p.accountId!==g.accountId||p.ownerId!==g.ownerId||
      p.profileId!==g.profileId||p.origin!==g.origin||p.revision!==g.revision)
      throw Error("Het machtigingsbewijs komt niet overeen met het nieuwe account.");
    await assertCurrent();
    const enrolled=await central({action:p.op,proof:p});
    if(!enrolled.ok||enrolled.grantId!==g.id||enrolled.profileId!==g.profileId)
      throw Error("De centrale registratie is niet bevestigd.");
  }
  await assertCurrent();
  // Read back the live server registration before marking it usable locally.
  const verified=await central({action:"list"});
  if(!(verified.grants||[]).some(row=>matchesCentralGrant(g,row,now())))
    throw Error("Centrale machtiging niet bevestigd; lokaal niet geactiveerd.");
  await assertCurrent();
  if(!g.centralRegistered)await send({type:"adminMarkRegistered",grantId:g.id,ownerId:account.ownerId,profileId:g.profileId});
  return {state:"active",grantId:g.id};
}
export async function prepareNewAccount({account,origins,send,sessionOwner,signal,now=Date.now}){
  if(signal?.aborted||await sessionOwner()!==account.ownerId)throw Error("De beheerderssessie is gewijzigd.");
  const state=await send({type:"adminDelegationList",ownerId:account.ownerId});
  if(!state.paired||state.bulkDelegations!==true)throw Error("Herlaad Harkas Password Manager 1.5.1 of hoger en koppel de Work Agent.");
  if((state.grants||[]).some(g=>state.multiAccountDelegations===true?g.accountId===account.accountId:g.origin===account.origin))throw Error("Dit account is al gemachtigd of de extensie ondersteunt nog geen meerdere accounts op dezelfde website. Er is niets vervangen.");
  const all=[...new Set(origins)];
  if(!all.includes(account.origin)||all.length>1000)throw Error("De nieuwe website is niet gesynchroniseerd.");
  await send({type:"adminSync",origins:all});
  if(signal?.aborted||await sessionOwner()!==account.ownerId)throw Error("De beheerderssessie is gewijzigd.");
  const notBefore=now();
  const r=await send({type:"adminProposeDelegationGroup",accounts:[account],autoActivate:true});
  if(!r.approvalRequired)throw Error("Er is geen beveiligde bevestiging geopend.");
  return {notBefore,deadline:notBefore+NEW_ACCOUNT_WINDOW_MS+30000};
}
