// Bulk is a convenience for individually scoped grants, never a wildcard.
import { grantAccount, activeGrant, confirmProposal, MAX_GRANTS, PROPOSAL_MS, markAmbiguousGrants } from "./delegation-store.js";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXT=/^[a-p]{32}$/;
export function validateAccounts(input){
  if(!Array.isArray(input)||input.length<1||input.length>MAX_GRANTS)return null;
  const normalized=input.map(grantAccount);
  if(normalized.some(x=>!x))return null;
  if(new Set(normalized.map(x=>x.ownerId)).size!==1||
    new Set(normalized.map(x=>x.accountId)).size!==normalized.length)return null;
  return normalized;
}
export function createGroupProposal(input,agentId,now=Date.now(),id=crypto.randomUUID()){
  const accounts=validateAccounts(input);
  if(!accounts||!EXT.test(agentId||"")||!UUID.test(id)||!Number.isSafeInteger(now))return null;
  return {kind:"group",id,accounts,agentId,createdAt:now,expiresAt:now+PROPOSAL_MS};
}
export function confirmGroupProposal(p,agentId,now=Date.now(),newId=()=>crypto.randomUUID()){
  if(!p||p.kind!=="group"||!UUID.test(p.id||""))return null;
  const accounts=validateAccounts(p.accounts);
  if(!accounts)return null;
  const confirmed=accounts.map(a=>confirmProposal({...a,id:p.id,agentId:p.agentId,createdAt:p.createdAt,expiresAt:p.expiresAt},agentId,now,newId()));
  if(confirmed.some(x=>!x)||new Set(confirmed.map(x=>x.id)).size!==confirmed.length)return null;
  return confirmed;
}
// Expired, never locally activated approvals may be explicitly re-approved in
// a new group. A registered grant is never replaced by bulk selection.
export const renewablePending=(g,now=Date.now())=>g.centralRegistered!==true&&now-g.approvedAt>=600000;
function retainedForGroup(existing,accounts,now){
  const byId=new Map(accounts.map(a=>[a.accountId,a.ownerId]));
  return existing.filter(g=>activeGrant(g,g.agentId,now)&&
    !(byId.get(g.accountId)===g.ownerId&&renewablePending(g,now)));
}
export function groupFits(existing,accounts,now=Date.now()){
  const normalized=validateAccounts(accounts);
  if(!normalized||!Array.isArray(existing))return false;
  const retained=retainedForGroup(existing,normalized,now);
  const accountIds=new Set(retained.map(g=>g.accountId));
  return retained.length+normalized.length<=MAX_GRANTS&&!normalized.some(a=>accountIds.has(a.accountId));
}
export function appendGroup(existing,confirmed,profileId,now=Date.now()){
  if(!UUID.test(profileId||"")||!groupFits(existing,confirmed,now)||
    !confirmed.every(g=>activeGrant(g,g.agentId,now)))return null;
  const retained=retainedForGroup(existing,confirmed,now);
  if(new Set([...retained,...confirmed].map(g=>g.id)).size!==retained.length+confirmed.length)return null;
  return markAmbiguousGrants([...retained,...confirmed.map(g=>({...g,profileId,centralRegistered:false}))]);
}
// All individually identified accounts are eligible, including shared origins.
// Older clients continue to use the previous unambiguous selector.
export function selectUnambiguous(accounts,limit=MAX_GRANTS){
  const counts=new Map();
  for(const a of accounts)counts.set(a.origin,(counts.get(a.origin)||0)+1);
  return accounts.filter(a=>counts.get(a.origin)===1).slice(0,Math.max(0,limit)).map(a=>a.accountId);
}
export function selectAllAccounts(accounts,limit=MAX_GRANTS){
  const selected=[],seen=new Set();let free=Math.max(0,limit);
  for(const a of accounts){
    if(seen.has(a.accountId))continue;
    seen.add(a.accountId);
    if(!a.renewable&&free<=0)continue;
    if(!a.renewable)free--;
    selected.push(a.accountId);
    if(selected.length>=MAX_GRANTS)break;
  }
  return selected;
}
export function toggleAccount(selected,account,accounts,limit=MAX_GRANTS,multi=false){
  if(selected.includes(account.accountId))return selected.filter(x=>x!==account.accountId);
  const next=multi?selected:selected.filter(id=>!accounts.some(a=>a.accountId===id&&a.origin===account.origin));
  if(multi?next.length>=MAX_GRANTS||(!account.renewable&&next.filter(id=>!accounts.some(a=>a.accountId===id&&a.renewable)).length>=limit):next.length>=limit)return selected;
  return [...next,account.accountId];
}
// Reuse the normal signed individual activation route, with bounded parallelism.
// Stop taking new work at the first failure; report every confirmed result and unfinished item.
export async function activateGroup(items,activate,onProgress=()=>{},limit=3){
  if(!Array.isArray(items)||items.length<1||items.length>MAX_GRANTS||
    new Set(items.map(x=>x.id)).size!==items.length)throw Error("Ongeldige activeringsgroep.");
  const queue=items.slice(),completed=[],failed=[];
  const concurrency=Math.max(1,Math.min(3,Number.isSafeInteger(limit)?limit:1,items.length));
  let halted=false;
  async function worker(){
    while(!halted&&queue.length){
      const item=queue.shift();
      try{await activate(item);completed.push(item.id);}
      catch(error){failed.push({id:item.id,message:error instanceof Error?error.message:"Activering geweigerd."});halted=true;}
      onProgress({completed:completed.length,failed:failed.length,total:items.length});
    }
  }
  await Promise.all(Array.from({length:concurrency},worker));
  return {completed,failed,remaining:queue.map(x=>x.id)};
}
