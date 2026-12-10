// Read and synchronize non-secret website metadata only.
import { originOf } from "../../browser-extension/security.js";
export const ORIGIN_PAGE=250;
export const MAX_ORIGIN_ROWS=10000;
export const MAX_ORIGINS=1000;
export async function collectVaultOrigins(readPage){
  const origins=new Set();
  for(let offset=0;offset<MAX_ORIGIN_ROWS;offset+=ORIGIN_PAGE){
    const rows=await readPage(offset,offset+ORIGIN_PAGE-1);
    if(!Array.isArray(rows)||rows.length>ORIGIN_PAGE)throw Error("Websitegegevens konden niet volledig worden gelezen.");
    for(const row of rows){
      const origin=originOf(row?.website_url);
      if(origin&&!new URL(origin).hostname.includes("*"))origins.add(origin);
    }
    if(origins.size>MAX_ORIGINS)throw Error("Te veel websites voor deze versie.");
    if(rows.length<ORIGIN_PAGE)return [...origins].sort();
  }
  throw Error("Te veel accounts om veilig te synchroniseren.");
}
export async function syncVaultOrigins({ownerId,currentOwner,readOrigins,send,signal,now=Date.now}){
  const matches=async()=>!signal?.aborted&&!!ownerId&&await currentOwner()===ownerId&&!signal?.aborted;
  if(!await matches())return {state:"stopped"};
  const snapshotAt=now();
  const origins=await readOrigins();
  if(!await matches())return {state:"stopped"};
  const r=await send({type:"adminSync",ownerId,origins,snapshotAt});
  if(!r?.ok)throw Error("Synchronisatie niet bevestigd.");
  return {state:r.superseded?"superseded":"synced",count:origins.length};
}
// Coalesce concurrent save/refresh/focus triggers without losing a later change.
export function createOriginSyncQueue(work,onError=()=>{}){
  let closed=false,running=false,queued=false;
  async function drain(){
    if(closed||running)return;
    running=true;
    try{
      while(!closed&&queued){
        queued=false;
        try{await work();}catch(e){if(!closed)onError(e);}
      }
    }finally{running=false;}
  }
  return {request(){if(closed)return Promise.resolve();queued=true;return drain();},
    stop(){closed=true;queued=false;}};
}
