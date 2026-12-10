import { b64, proofBytes, openCredentials, uuid, isRegistration } from "./central-protocol.mjs";
// Private keys are non-extractable CryptoKeys persisted in extension-origin IndexedDB.
// They are never exposed via runtime messages, chrome.storage, an external page, or the agent.
let loading;
function dbOpen(){return new Promise((resolve,reject)=>{
  const req=indexedDB.open("harkas-delegated-profile-v1",1);
  req.onupgradeneeded=()=>req.result.createObjectStore("identity");
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(Error("Beveiligde profielopslag niet beschikbaar."));
})}
async function load(){
  const db=await dbOpen();
  try{
    const read=()=>new Promise((resolve,reject)=>{const q=db.transaction("identity").objectStore("identity").get("profile");q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
    const saved=await read();
    if(saved){
      if(!uuid(saved.profileId)||saved.sign?.privateKey?.extractable!==false||saved.encrypt?.privateKey?.extractable!==false)throw Error("Profielsleutel ongeldig.");
      return saved;
    }
    const sign=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
    const encrypt=await crypto.subtle.generateKey({name:"RSA-OAEP",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},false,["encrypt","decrypt"]);
    const value={profileId:crypto.randomUUID(),sign,encrypt};
    await new Promise((resolve,reject)=>{const tx=db.transaction("identity","readwrite");tx.objectStore("identity").add(value,"profile");tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)});
    return value;
  }finally{db.close()}
}
export async function identity(){if(!loading)loading=load().catch(e=>{loading=null;throw e});return loading;}
export async function signedProof(g,op,request={}){
  const id=await identity();
  if(g.profileId&&g.profileId!==id.profileId)throw Error("Machtiging hoort bij een ander browserprofiel.");
  const p={op,grantId:g.id,ownerId:g.ownerId,accountId:g.accountId,profileId:id.profileId,agentId:g.agentId,origin:g.origin,revision:g.revision,
    approvedAt:g.approvedAt,expiresAt:g.expiresAt,issuedAt:Date.now(),nonce:isRegistration(op)?g.id:request.nonce,
    documentId:isRegistration(op)?"":request.documentId,targetUrl:isRegistration(op)?"":request.targetUrl,
    signKey:isRegistration(op)?b64(await crypto.subtle.exportKey("spki",id.sign.publicKey)):"",
    encryptKey:isRegistration(op)?b64(await crypto.subtle.exportKey("spki",id.encrypt.publicKey)):""};
  p.signature=b64(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},id.sign.privateKey,proofBytes(p)));
  return p;
}
export async function decryptEnvelope(proof,envelope){
  const id=await identity();
  if(proof.profileId!==id.profileId)throw Error("Ander browserprofiel.");
  return openCredentials(proof,id.encrypt.privateKey,envelope);
}
