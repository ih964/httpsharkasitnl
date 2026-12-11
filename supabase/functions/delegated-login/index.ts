import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { exactOrigin, vaultOrigin, validProof, verifyProof, sameGrant, recentOwnerAuth, sealCredentials, unb64, uuid, isRegistration } from "./central-protocol.mjs";
const ADMIN="https://www.harkasit.nl";
const headers={"Access-Control-Allow-Origin":ADMIN,"Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin"};
const res=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const error=(status:number,code:string)=>res({error:code},status);
const publicColumns="id,owner_id,account_id,profile_id,agent_id,origin,revision,approved_at_ms,expires_at_ms,revoked_at";
async function decrypt(ciphertext:string){
  const secret=Deno.env.get("VAULT_ENCRYPTION_KEY");
  if(!secret)throw Error("Unavailable");
  const parts=ciphertext.split(":");
  if(parts.length!==3||parts[0]!=="v1")throw Error("Invalid vault data");
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(secret));
  const key=await crypto.subtle.importKey("raw",hash,{name:"AES-GCM"},false,["decrypt"]);
  const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(parts[1],32)},key,unb64(parts[2],32768));
  try{return new TextDecoder().decode(plain)}finally{new Uint8Array(plain).fill(0)}
}
Deno.serve(async(req:Request)=>{
  if(req.headers.get("Origin")!==ADMIN)return error(403,"origin_denied");
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return error(405,"method_denied");
  try{
    const auth=req.headers.get("Authorization");
    if(!auth?.startsWith("Bearer "))return error(401,"auth_required");
    const token=auth.slice(7);
    const client=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
    const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
    const [claimsRes,userRes]=await Promise.all([client.auth.getClaims(token),client.auth.getUser(token)]);
    const claims=claimsRes.data?.claims,owner=claims?.sub,session=claims?.session_id;
    if(claimsRes.error||userRes.error||!uuid(owner)||!uuid(session)||userRes.data?.user?.id!==owner||claims?.is_anonymous===true)return error(401,"auth_required");
    const check=await admin.rpc("harkas_delegation_session",{p_owner:owner,p_session:session});
    if(check.error||check.data?.valid!==true)return error(403,"admin_session_required");
    const raw=await req.text();if(raw.length>16000)return error(413,"request_too_large");
    const body=JSON.parse(raw);
    // Readiness only; the verified session and admin role above are mandatory.
    // This does not register, renew or release anything.
    if(body.action==="registration_readiness"){
      const hasMfa=check.data.hasMfa===true;
      const ready=recentOwnerAuth(claims,hasMfa);
      return res({ownerId:owner,ready,method:ready?"ready":hasMfa?"mfa":"password"});
    }
    if(check.data.hasMfa===true&&claims?.aal!=="aal2")return error(403,"mfa_required");
    if(body.action==="list"){
      const result=await admin.from("harkas_login_delegations").select(publicColumns).eq("owner_id",owner).order("created_at",{ascending:false}).limit(1000);
      if(result.error)return error(503,"unavailable");
      return res({grants:result.data||[],multiAccountDelegations:true});
    }
    // Exact read-back does not rely on the bounded account list.
    if(body.action==="status"){
      if(!uuid(body.grantId))return error(400,"invalid_grant");
      const result=await admin.from("harkas_login_delegations").select(publicColumns).eq("owner_id",owner).eq("id",body.grantId).maybeSingle();
      if(result.error)return error(503,"unavailable");
      return res({grant:result.data||null});
    }
    if(body.action==="revoke"){
      if(!uuid(body.grantId))return error(400,"invalid_grant");
      const result=await admin.from("harkas_login_delegations").update({revoked_at:new Date().toISOString()}).eq("owner_id",owner).eq("id",body.grantId).is("revoked_at",null).select("id").maybeSingle();
      if(result.error)return error(503,"unavailable");
      if(!result.data)return error(404,"grant_not_active");
      return res({ok:true});
    }
    const p=body.proof;
    if(!validProof(p)||p.ownerId!==owner||body.action!==p.op)return error(403,"invalid_proof");
    if(isRegistration(p.op)){
      if(!recentOwnerAuth(claims,check.data.hasMfa===true))return error(403,"fresh_owner_auth_required");
      if(!await verifyProof(p,p.signKey))return error(403,"invalid_signature");
      const enc=await crypto.subtle.importKey("spki",unb64(p.encryptKey,512),{name:"RSA-OAEP",hash:"SHA-256"},false,["encrypt"]);
      if((enc.algorithm as RsaHashedKeyAlgorithm).modulusLength!==2048)return error(400,"invalid_profile_key");
      const row=await admin.from("password_vault").select("id,website_url,updated_at").eq("id",p.accountId).maybeSingle();
      if(row.error||!row.data||row.data.updated_at!==p.revision||vaultOrigin(row.data.website_url)!==p.origin)return error(403,"account_changed");
      const reg=await admin.rpc(p.op==="register_account"?"harkas_register_delegation_account":"harkas_register_delegation",{p_owner:owner,p_session:session,p_proof:p,p_website:row.data.website_url});
      if(reg.error||reg.data!==true)return error(409,"registration_denied");
      return res({ok:true,grantId:p.grantId,profileId:p.profileId});
    }
    const grant=await admin.from("harkas_login_delegations").select(publicColumns+",sign_key,encrypt_key").eq("owner_id",owner).eq("id",p.grantId).maybeSingle();
    if(grant.error||!sameGrant(p,grant.data)||grant.data.revoked_at||Number(grant.data.expires_at_ms)<=Date.now()||!await verifyProof(p,grant.data.sign_key))return error(403,"grant_denied");
    const claim=await admin.rpc("harkas_consume_delegation",{p_owner:owner,p_session:session,p_proof:p});
    if(claim.error||!claim.data||vaultOrigin(claim.data.website_url)!==p.origin||claim.data.encrypt_key!==grant.data.encrypt_key)return error(403,"request_denied");
    const password=await decrypt(claim.data.encrypted_password);
    if(!password||password.length>16384||String(claim.data.username).length>4096)return error(403,"invalid_account");
    // Only the paired extension's private key can decrypt the envelope.
    const envelope=await sealCredentials(p,grant.data.encrypt_key,{grantId:p.grantId,nonce:p.nonce,accountId:p.accountId,ownerId:p.ownerId,revision:p.revision,origin:p.origin,username:claim.data.username,password});
    return res({envelope});
  }catch{ return error(503,"delegation_unavailable"); }
});
