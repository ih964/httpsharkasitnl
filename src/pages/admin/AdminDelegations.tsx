import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { originOf } from "../../../browser-extension/security.js";
type Entry = { id: string; title: string; website_url: string | null; updated_at: string };
type LocalGrant = { id:string; accountId:string; title:string; origin:string; revision:string; approvedAt:number; expiresAt:number; profileId:string|null; centralRegistered:boolean };
type CentralGrant = {id:string;account_id:string;origin:string;revision:string;profile_id:string;expires_at_ms:number;revoked_at:string|null};
const EXTENSION="gfklpaehpogdijpdbgfpbgeoaghkbdki";
function send(message:Record<string,unknown>):Promise<any>{
  const runtime=(window as any).chrome?.runtime;
  if(location.origin!=="https://www.harkasit.nl"||location.pathname!=="/admin/wachtwoorden"||window.top!==window||!runtime?.sendMessage)
    return Promise.reject(Error("Open Harkas Admin in de gekoppelde browser."));
  return new Promise((resolve,reject)=>runtime.sendMessage(EXTENSION,message,(r:any)=>{
    if(runtime.lastError||!r?.ok)reject(Error(r?.message||"Werk Harkas Password Manager bij naar versie 1.5."));
    else resolve(r);
  }));
}
async function central(body:Record<string,unknown>){
  const r=await supabase.functions.invoke("delegated-login",{body});
  if(r.error){
    let code="";
    try{code=(await (r.error as any).context?.json())?.error||"";}catch{}
    if(code==="fresh_owner_auth_required")throw Error("Herbevestig je Harkas Admin-login (MFA of opnieuw aanmelden) en activeer daarna de machtiging.");
    if(code==="mfa_required")throw Error("Bevestig je MFA voordat je centrale machtigingen beheert.");
    if(code==="admin_session_required"||code==="auth_required")throw Error("Een geldige beheerderssessie is vereist.");
    throw Error("Centrale machtiging geweigerd of niet beschikbaar. Er is geen inlogtoegang verleend.");
  }
  if(!r.data)throw Error("Centrale beveiliging niet beschikbaar.");
  return r.data;
}
export default function AdminDelegations({items}:{items:Entry[]}){
  const {session,isAdmin,isLoading,signOut}=useAuth();
  const ownerId=session?.user.id;
  const [local,setLocal]=useState<LocalGrant[]>([]),[server,setServer]=useState<CentralGrant[]>([]);
  const [paired,setPaired]=useState(false),[selected,setSelected]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const [ready,setReady]=useState(false);
  const [factor,setFactor]=useState(""),[code,setCode]=useState("");
  const candidates=useMemo(()=>items.filter(x=>!!originOf(x.website_url)&&x.updated_at&&!["www.harkasit.nl","harkasit.nl"].includes(new URL(originOf(x.website_url)!).hostname)),[items]);
  async function refresh(){
    if(!ownerId||!isAdmin)return;
    const r=await Promise.allSettled([central({action:"list"}),send({type:"adminDelegationList",ownerId})]);
    if(r[0].status==="fulfilled"){setServer(Array.isArray(r[0].value.grants)?r[0].value.grants:[]);setReady(true);}
    else{setServer([]);setReady(false);setMessage("Centrale beveiliging niet beschikbaar; nieuwe machtigingen zijn geblokkeerd.");}
    if(r[1].status==="fulfilled"){setLocal(Array.isArray(r[1].value.grants)?r[1].value.grants:[]);setPaired(r[1].value.paired===true);}
    else{setLocal([]);setPaired(false);}
  }
  useEffect(()=>{
    if(isLoading||!ownerId||!isAdmin){setServer([]);setLocal([]);setReady(false);setPaired(false);return;}
    void refresh();
    const listener=()=>{if(document.visibilityState==="visible")void refresh()};
    document.addEventListener("visibilitychange",listener);
    return ()=>document.removeEventListener("visibilitychange",listener);
  },[ownerId,isAdmin,isLoading]);
  async function run(work:()=>Promise<void>){
    if(busy||!ownerId||!isAdmin)return;
    setBusy(true);setMessage("");
    try{await work();}catch(e){setMessage(e instanceof Error?e.message:"Actie geweigerd.");}
    finally{setBusy(false);}
  }
  async function propose(){
    if(!ready||!paired)return;
    const entry=candidates.find(x=>x.id===selected),origin=entry&&originOf(entry.website_url);
    if(!entry||!origin)return;
    await send({type:"adminProposeDelegation",account:{accountId:entry.id,ownerId,title:entry.title,origin,revision:entry.updated_at}});
    setMessage("Bevestig het account in het geopende Password Manager-tabblad en activeer de machtiging daarna centraal.");
  }
  async function activate(g:LocalGrant){
    if(!ready||!paired)return;
    const existing=server.find(x=>x.id===g.id&&!x.revoked_at&&Number(x.expires_at_ms)>Date.now()&&x.profile_id===g.profileId&&x.account_id===g.accountId&&x.revision===g.revision&&x.origin===g.origin);
    if(!existing){
      const proof=await send({type:"adminRegistrationProof",grantId:g.id,ownerId});
      const result=await central({action:"register",proof:proof.proof});
      if(!result.ok||result.grantId!==g.id||result.profileId!==g.profileId)throw Error("Registratie niet bevestigd.");
    }
    await send({type:"adminMarkRegistered",grantId:g.id,ownerId,profileId:g.profileId});
    await refresh();setMessage("Centrale machtiging geactiveerd voor dit browserprofiel.");
  }
  async function revoke(g:CentralGrant){
    const r=await central({action:"revoke",grantId:g.id});
    if(!r.ok)throw Error("Intrekking niet bevestigd.");
    try{await send({type:"adminRevokeDelegation",grantId:g.id,ownerId});}catch{/* remote grant is already revoked */}
    await refresh();setMessage("Centrale machtiging ingetrokken. Nieuwe invulaanvragen worden geweigerd.");
  }
  async function prepareStepUp(){
    const r=await supabase.auth.mfa.listFactors();
    if(r.error)throw Error("Authenticatiecontrole niet beschikbaar.");
    const f=r.data?.totp?.find(x=>x.status==="verified");
    if(f){setFactor(f.id);setMessage("Voer zelf de code uit je authenticator in.");}
    else setMessage("Meld je eenmalig opnieuw aan bij Harkas Admin en keer terug naar deze pagina. Bij andere MFA-methoden blijft de normale beveiligingscontrole vereist.");
  }
  async function verifyStepUp(){
    if(!factor||!/^\d{6}$/.test(code))return;
    const entered=code;setCode("");
    const r=await supabase.auth.mfa.challengeAndVerify({factorId:factor,code:entered});
    if(r.error)throw Error("Verificatie mislukt.");
    setFactor("");setMessage("Identiteit opnieuw bevestigd. Activeer de gekozen machtiging.");
  }
  if(!isAdmin||!ownerId)return null;
  const active=server.filter(g=>!g.revoked_at&&Number(g.expires_at_ms)>Date.now());
  const pending=local.filter(g=>!g.centralRegistered||!active.some(x=>x.id===g.id));
  return <Card className="mb-4"><CardHeader><CardTitle>Work Agent – centrale inlogmachtigingen</CardTitle></CardHeader><CardContent className="space-y-3">
    <p className="text-sm text-muted-foreground">Eenmalige accountmachtiging voor dit browserprofiel, maximaal 90 dagen. De server controleert iedere aanvraag; de Password Manager ontvangt alleen versleutelde gegevens. Geen wachtwoordexport. Intrekken kan ook vanaf een andere browser.</p>
    <p className="text-sm">{ready?"Centrale controle beschikbaar":"Centrale controle niet beschikbaar"} · {paired?"Work Agent gekoppeld":"Extensie bijwerken of koppelen"}</p>
    <label htmlFor="delegation-account" className="text-sm font-medium">Account machtigen</label>
    <select id="delegation-account" value={selected} onChange={e=>setSelected(e.target.value)} className="w-full rounded-md border bg-background p-2" disabled={!ready||!paired||busy}>
      <option value="">Kies een account</option>{candidates.map(x=><option key={x.id} value={x.id}>{x.title} – {originOf(x.website_url)}</option>)}
    </select>
    <div className="flex flex-wrap gap-2"><Button disabled={!ready||!paired||!selected||busy} onClick={e=>{if(e.nativeEvent.isTrusted)void run(propose);}}>Machtiging aanvragen</Button><Button variant="outline" disabled={!paired||busy} onClick={e=>{if(e.nativeEvent.isTrusted)void run(async()=>{await send({type:"adminOpenDelegations"});});}}>Lokaal beheren</Button><Button variant="ghost" onClick={()=>void refresh()}>Vernieuwen</Button></div>
    {pending.map(g=><div key={g.id} className="rounded border p-3 space-y-2"><p className="font-medium">{g.title}</p><p className="text-sm break-all">{g.origin} — centrale activering nodig</p><Button disabled={!ready||busy||Date.now()-g.approvedAt>=600000&&!active.some(x=>x.id===g.id)} onClick={e=>{if(e.nativeEvent.isTrusted)void run(()=>activate(g));}}>Centraal activeren</Button></div>)}
    {(pending.length>0||!ready)&&<div className="space-y-2 rounded border p-3"><p className="text-sm">Bij een verlopen identiteitscontrole moet je je eenmalig opnieuw aanmelden of MFA bevestigen. Een lokale bevestiging is geen centrale machtiging.</p><div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={e=>{if(e.nativeEvent.isTrusted)void run(prepareStepUp);}}>Identiteit herbevestigen</Button><Button variant="outline" disabled={busy} onClick={e=>{if(e.nativeEvent.isTrusted&&window.confirm("Harkas Admin afmelden om opnieuw aan te melden?"))void signOut();}}>Opnieuw aanmelden</Button></div>{factor&&<div className="flex gap-2"><Input type="password" autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={code} onChange={e=>setCode(e.target.value)} aria-label="Authenticatorcode"/><Button disabled={busy||!/^\d{6}$/.test(code)} onClick={e=>{if(e.nativeEvent.isTrusted)void run(verifyStepUp);}}>Verifieer</Button></div>}</div>}
    {message&&<p role="status" className="text-sm">{message}</p>}
    <h3 className="font-medium">Centrale machtigingen</h3>
    {active.length?active.map(g=><div key={g.id} className="rounded border p-3 space-y-1"><p className="font-medium">{items.find(x=>x.id===g.account_id)?.title||"Account niet beschikbaar"}</p><p className="break-all text-sm">{g.origin} — geldig tot {new Date(Number(g.expires_at_ms)).toLocaleDateString("nl-NL")}</p><p className="text-sm text-muted-foreground">{local.some(x=>x.id===g.id)?"Dit profiel":"Ander profiel"}</p><Button variant="outline" disabled={busy} onClick={e=>{if(e.nativeEvent.isTrusted&&window.confirm("Deze centrale machtiging intrekken?"))void run(()=>revoke(g));}}>Intrekken</Button></div>):<p className="text-sm text-muted-foreground">Geen actieve centrale machtigingen.</p>}
  </CardContent></Card>;
}
