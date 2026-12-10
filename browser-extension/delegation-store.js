// Trusted extension-local permission store. No password, token or ciphertext is persisted.
// A browser-owned settings page, not an external web page or agent message, confirms proposals.
import { originOf } from "./security.js";
export const GRANTS_KEY="delegatedLoginGrantsV1";
export const PROPOSALS_KEY="delegatedLoginProposalsV1";
export const MAX_GRANTS=200;
export const MAX_GRANT_MS=90*24*60*60*1000;
export const PROPOSAL_MS=120000;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXT=/^[a-p]{32}$/;
const uuid=x=>typeof x==="string"&&UUID.test(x);
const text=(x,max)=>typeof x==="string"&&x.length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
export function grantAccount(value){
  if(!value||!uuid(value.accountId)||!uuid(value.ownerId)||!text(value.title,200)||
    !text(value.revision,128)||!text(value.origin,512)||originOf(value.origin)!==value.origin||
    new URL(value.origin).hostname.includes("*")||["www.harkasit.nl","harkasit.nl"].includes(new URL(value.origin).hostname))
    return null;
  return {accountId:value.accountId,ownerId:value.ownerId,title:value.title,origin:value.origin,revision:value.revision};
}
export function createProposal(value,agentId,now=Date.now(),id=crypto.randomUUID()){
  const account=grantAccount(value);
  if(!account||!EXT.test(agentId||"")||!uuid(id))return null;
  return {...account,id,agentId,createdAt:now,expiresAt:now+PROPOSAL_MS};
}
export function confirmProposal(p,agentId,now=Date.now(),id=crypto.randomUUID()){
  const account=grantAccount(p);
  if(!account||!uuid(p.id)||!uuid(id)||!EXT.test(agentId||"")||p.agentId!==agentId||
    !Number.isSafeInteger(p.createdAt)||!Number.isSafeInteger(p.expiresAt)||
    p.expiresAt-p.createdAt!==PROPOSAL_MS||now<p.createdAt||now>=p.expiresAt)return null;
  return {...account,id,agentId,scope:"fill-only",approvedAt:now,expiresAt:now+MAX_GRANT_MS};
}
export function activeGrant(g,agentId,now=Date.now()){
  return !!grantAccount(g)&&uuid(g.id)&&EXT.test(agentId||"")&&g.agentId===agentId&&g.scope==="fill-only"&&
    Number.isSafeInteger(g.approvedAt)&&Number.isSafeInteger(g.expiresAt)&&
    g.expiresAt-g.approvedAt<=MAX_GRANT_MS&&now>=g.approvedAt&&now<g.expiresAt;
}
export function selectGrant(grants,origin,agentId,now=Date.now()){
  if(!Array.isArray(grants)||originOf(origin)!==origin)return null;
  const matches=grants.filter(g=>g.origin===origin&&activeGrant(g,agentId,now));
  return matches.length===1&&!matches[0].requiresAccountChoice?matches[0]:null;
}
export function matchesGrant(grants,bound,agentId,now=Date.now()){
  if(!bound||!Array.isArray(grants))return false;
  const g=selectGrant(grants,bound.origin,agentId,now);
  return !!g&&["id","accountId","ownerId","origin","revision","agentId","approvedAt","expiresAt"].every(k=>g[k]===bound[k]);
}
// Remember ambiguity on every affected grant. Removing one account must not
// silently select another account on a formerly ambiguous website.
export function markAmbiguousGrants(grants){
  const counts=new Map();
  for(const g of grants)counts.set(g.origin,(counts.get(g.origin)||0)+1);
  return grants.map(g=>counts.get(g.origin)>1?{...g,requiresAccountChoice:true}:g);
}
export function putGrant(grants,g,now=Date.now()){
  const active=(Array.isArray(grants)?grants:[]).filter(x=>activeGrant(x,x.agentId,now));
  // Replace only the explicitly re-approved account, not other accounts at the origin.
  const next=active.filter(x=>x.accountId!==g.accountId||x.ownerId!==g.ownerId);
  if(next.length>=MAX_GRANTS)throw Error("Te veel machtigingen.");
  return markAmbiguousGrants([...next,g]);
}
export function grantMetadata(g){
  return {id:g.id,title:g.title,origin:g.origin,accountId:g.accountId,ownerId:g.ownerId,revision:g.revision,
    approvedAt:g.approvedAt,expiresAt:g.expiresAt,lastUsedAt:g.lastUsedAt||null,profileId:g.profileId||null,centralRegistered:g.centralRegistered===true,requiresAccountChoice:g.requiresAccountChoice===true};
}
