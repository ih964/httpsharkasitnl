// Shared protocol v1. Neither module stores nor logs credentials.
export const TTL=120000;
export const MAX_GRANT_MS=90*86400000;
export const ENROLL_MS=10*60000;
export const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const txt=(x,n)=>typeof x==="string"&&x.length>0&&x.length<=n&&!/[\u0000-\u001f\u007f]/.test(x);
export const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)));
export function unb64(s,max=65536){
  if(typeof s!=="string"||!s.length||s.length>Math.ceil(max*4/3)+4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))throw Error("Invalid binary encoding");
  const out=Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  if(out.length>max||b64(out)!==s)throw Error("Invalid binary encoding");
  return out;
}
export function exactOrigin(s){
  if(!txt(s,512))return null;
  try{const u=new URL(s);return u.protocol==="https:"&&u.origin===s&&!u.username&&!u.password&&u.hostname.includes(".")&&!u.hostname.includes("*")&&!["harkasit.nl","www.harkasit.nl"].includes(u.hostname)?u.origin:null;}
  catch{return null}
}
export function vaultOrigin(s){
  if(typeof s!=="string"||!s.trim())return null;
  try{const u=new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s.trim())?s.trim():"https://"+s.trim());return u.username||u.password?null:exactOrigin(u.origin);}
  catch{return null}
}
const time=x=>Number.isSafeInteger(x)&&x>0;
const bounded=(x,n)=>txt(x,n)&&/^[A-Za-z0-9+/]+={0,2}$/.test(x);
export const isRegistration=op=>op==="register"||op==="register_account";
export function validProof(p,now=Date.now()){
  if(!p||!["register","register_account","fill"].includes(p.op)||!time(now)||![p.grantId,p.ownerId,p.accountId,p.profileId,p.nonce].every(uuid)||
    typeof p.agentId!=="string"||!/^[a-p]{32}$/.test(p.agentId)||!exactOrigin(p.origin)||!txt(p.revision,128)||
    !time(p.approvedAt)||!time(p.expiresAt)||!time(p.issuedAt)||p.approvedAt>p.issuedAt||
    p.expiresAt-p.approvedAt>MAX_GRANT_MS||p.expiresAt<=now||p.issuedAt>now+5000||now-p.issuedAt>=TTL||
    !bounded(p.signature,128)||p.signature.length!==88)return false;
  if(isRegistration(p.op))return now-p.approvedAt<ENROLL_MS&&p.nonce===p.grantId&&bounded(p.signKey,512)&&bounded(p.encryptKey,1024)&&p.documentId===""&&p.targetUrl==="";
  try{const u=new URL(p.targetUrl);return txt(p.documentId,256)&&txt(p.targetUrl,2048)&&u.origin===p.origin&&!u.username&&!u.password&&p.signKey===""&&p.encryptKey==="";}
  catch{return false}
}
export const proofBytes=p=>new TextEncoder().encode(JSON.stringify(["harkas-delegated-login-v1",p.op,p.grantId,p.ownerId,p.accountId,p.profileId,p.agentId,p.origin,p.revision,p.approvedAt,p.expiresAt,p.issuedAt,p.nonce,p.documentId,p.targetUrl,p.signKey,p.encryptKey]));
export async function verifyProof(p,key){
  const k=await crypto.subtle.importKey("spki",unb64(key,256),{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
  const sig=unb64(p.signature,64);
  return sig.length===64&&await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},k,sig,proofBytes(p));
}
export function sameGrant(p,g){
  return !!g&&p.grantId===g.id&&p.ownerId===g.owner_id&&p.accountId===g.account_id&&p.profileId===g.profile_id&&
    p.agentId===g.agent_id&&p.origin===g.origin&&p.revision===g.revision&&p.approvedAt===Number(g.approved_at_ms)&&p.expiresAt===Number(g.expires_at_ms);
}
export function recentOwnerAuth(claims,hasMfa,now=Date.now()){
  if(!claims||!Array.isArray(claims.amr)||!uuid(claims.session_id)||claims.is_anonymous===true)return false;
  if(hasMfa&&claims.aal!=="aal2")return false;
  const methods=hasMfa?["totp","mfa/totp","mfa/phone","mfa/webauthn"]:["password","otp","totp","mfa/totp","mfa/phone","mfa/webauthn"];
  return claims.amr.some(m=>methods.includes(m?.method)&&Number.isSafeInteger(m.timestamp)&&m.timestamp*1000<=now+5000&&now-m.timestamp*1000<5*60000);
}
export async function sealCredentials(p,publicKey,credentials){
  const pub=await crypto.subtle.importKey("spki",unb64(publicKey,512),{name:"RSA-OAEP",hash:"SHA-256"},false,["encrypt"]);
  if(pub.algorithm.modulusLength!==2048)throw Error("Invalid encryption key");
  const aes=await crypto.subtle.generateKey({name:"AES-GCM",length:256},true,["encrypt"]);
  const raw=await crypto.subtle.exportKey("raw",aes),iv=crypto.getRandomValues(new Uint8Array(12));
  try{
    const wrapped=await crypto.subtle.encrypt({name:"RSA-OAEP"},pub,raw);
    const plain=new TextEncoder().encode(JSON.stringify(credentials));
    try{
      const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:proofBytes(p)},aes,plain);
      return {version:1,wrapped:b64(wrapped),iv:b64(iv),data:b64(data)};
    }finally{plain.fill(0)}
  }finally{new Uint8Array(raw).fill(0)}
}
export async function openCredentials(p,privateKey,envelope){
  if(envelope?.version!==1)throw Error("Invalid envelope");
  const iv=unb64(envelope.iv,12),wrapped=unb64(envelope.wrapped,256),data=unb64(envelope.data,32768);
  if(iv.length!==12||wrapped.length!==256||data.length<17)throw Error("Invalid envelope");
  const key=await crypto.subtle.decrypt({name:"RSA-OAEP"},privateKey,wrapped);
  try{
    const aes=await crypto.subtle.importKey("raw",key,{name:"AES-GCM"},false,["decrypt"]);
    const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData:proofBytes(p)},aes,data);
    try{return JSON.parse(new TextDecoder().decode(plain));}finally{new Uint8Array(plain).fill(0)}
  }finally{new Uint8Array(key).fill(0)}
}
