// Read-only diagnosis of vault metadata. Never infers a credential's destination.
import { originOf } from "../../browser-extension/security.js";
import { grantAccount } from "../../browser-extension/delegation-store.js";
export function inspectDelegationEntry(entry,ownerId){
  const value=typeof entry?.website_url==="string"?entry.website_url.trim():"";
  if(!value)return {reason:"missing",message:"Websiteadres ontbreekt",canReview:true};
  const origin=originOf(value);
  if(!origin)return {reason:"invalid",message:"Geen geldig HTTPS-websiteadres met domeinnaam",canReview:true};
  const host=new URL(origin).hostname;
  if(["www.harkasit.nl","harkasit.nl"].includes(host))return {reason:"protected",message:"Harkas Admin is beschermd tegen agenttoegang",canReview:false};
  const account=grantAccount({accountId:entry.id,ownerId,title:entry.title,origin,revision:entry.updated_at});
  if(!account)return {reason:"metadata",message:"Accountgegevens zijn onvolledig of niet geschikt voor machtiging",canReview:false};
  return {reason:null,origin,account,canReview:false};
}
export function delegationOverview(items,ownerId){
  const eligible=[],excluded=[];
  const counts={missing:0,invalid:0,protected:0,metadata:0};
  for(const entry of items){
    const status=inspectDelegationEntry(entry,ownerId);
    if(status.reason){excluded.push({entry,...status});counts[status.reason]++;}
    else eligible.push(entry);
  }
  return {total:items.length,eligible,excluded,counts};
}
// Accept only a deliberately entered HTTPS login destination. No guesses from
// service names, email domains or API/database credentials, and no secret-bearing
// URL userinfo, query or fragment. This validates syntax, not account ownership.
export function reviewedWebsite(raw,entry,ownerId){
  if(typeof raw!=="string"||!raw.trim().startsWith("https://")||raw.length>2048)return null;
  try{
    const url=new URL(raw.trim());
    if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash)return null;
    const value=url.href;
    const info=inspectDelegationEntry({...entry,website_url:value},ownerId);
    return info.reason===null?{value,origin:info.origin}:null;
  }catch{return null;}
}
