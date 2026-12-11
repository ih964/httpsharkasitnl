import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { originOf } from "../../../browser-extension/security.js";
import { delegationOverview } from "@/lib/delegation-diagnostics.js";
import { useRegistrationIdentity } from "@/components/admin/DelegationIdentity";
import { confirmedGroup } from "@/lib/delegation-workflow.js";
import { selectUnambiguous, selectAllAccounts, renewablePending, toggleAccount, activateGroup } from "../../../browser-extension/bulk-delegations.js";
type Entry = { id: string; title: string; username?: string | null; website_url: string | null; updated_at: string };
type LocalGrant = { id:string; accountId:string; title:string; origin:string; revision:string; approvedAt:number; expiresAt:number; profileId:string|null; centralRegistered:boolean; requiresAccountChoice?:boolean };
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
export default function AdminDelegations({items,refreshKey=0,itemsLoading=false,onReviewWebsite}:{items:Entry[];refreshKey?:number;itemsLoading?:boolean;onReviewWebsite?:(id:string)=>void}){
  const {session,isAdmin,isLoading}=useAuth();
  const ownerId=session?.user.id;
  const [local,setLocal]=useState<LocalGrant[]>([]),[server,setServer]=useState<CentralGrant[]>([]);
  const [paired,setPaired]=useState(false),[selected,setSelected]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const [ready,setReady]=useState(false);
  const [extensionMulti,setExtensionMulti]=useState(false),[serverMulti,setServerMulti]=useState(false);
  const multi=extensionMulti&&serverMulti;
  const [bulk,setBulk]=useState(false),[selectedIds,setSelectedIds]=useState<string[]>([]),[query,setQuery]=useState("");
  const busyRef=useRef(false);
  type AccountRequest={accountId:string;ownerId:string;title:string;origin:string;revision:string};
  const [groupIntent,setGroupIntent]=useState<{accounts:AccountRequest[];notBefore:number;deadline:number}|null>(null);
  const identity=useRegistrationIdentity(setMessage);
  const overview=useMemo(()=>delegationOverview(items,ownerId),[items,ownerId]);
  const candidates:Entry[]=overview.eligible;
  const capacity=Math.max(0,200-local.length);
  const available=useMemo(()=>candidates.flatMap(x=>{
    const origin=originOf(x.website_url);
    const existing=local.find(g=>multi?g.accountId===x.id:g.origin===origin);
    const renewable=!!(multi&&existing&&renewablePending(existing));
    return origin&&(!existing||renewable)?[{...x,accountId:x.id,origin,renewable}]:[];
  }),[candidates,local,multi]);
  const chosen=available.filter(x=>selectedIds.includes(x.id));
  const unavailable=candidates.filter(x=>!available.some(a=>a.id===x.id));
  const chosenNew=chosen.filter(x=>!x.renewable).length;
  const canSelect=capacity>0||(multi&&available.some(x=>x.renewable));
  const visible=available.filter(x=>(x.title+" "+x.origin+" "+(x.username||"")).toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(()=>{setSelectedIds(ids=>multi?selectAllAccounts(available.filter(x=>ids.includes(x.id)),capacity):ids.filter(id=>available.some(x=>x.id===id)).slice(0,capacity));},[available,capacity,multi]);
  async function refresh(){
    if(!ownerId||!isAdmin)return;
    const r=await Promise.allSettled([central({action:"list"}),send({type:"adminDelegationList",ownerId})]);
    if(r[0].status==="fulfilled"){setServer(Array.isArray(r[0].value.grants)?r[0].value.grants:[]);setReady(true);setServerMulti(r[0].value.multiAccountDelegations===true);}
    else{setServer([]);setReady(false);setServerMulti(false);setMessage("Centrale beveiliging niet beschikbaar; nieuwe machtigingen zijn geblokkeerd.");}
    if(r[1].status==="fulfilled"){setLocal(Array.isArray(r[1].value.grants)?r[1].value.grants:[]);setPaired(r[1].value.paired===true);setBulk(r[1].value.bulkDelegations===true);setExtensionMulti(r[1].value.multiAccountDelegations===true);}
    else{setLocal([]);setPaired(false);setBulk(false);setExtensionMulti(false);}
  }
  useEffect(()=>{
    if(isLoading||!ownerId||!isAdmin){setServer([]);setLocal([]);setReady(false);setPaired(false);setBulk(false);setServerMulti(false);setExtensionMulti(false);setSelectedIds([]);setGroupIntent(null);return;}
    void refresh();
    const listener=()=>{if(document.visibilityState==="visible")void refresh()};
    document.addEventListener("visibilitychange",listener);
    return ()=>document.removeEventListener("visibilitychange",listener);
  },[ownerId,isAdmin,isLoading,refreshKey]);
  async function run(work:()=>Promise<void>){
    if(busyRef.current||!ownerId||!isAdmin)return;
    busyRef.current=true;setBusy(true);setMessage("");
    try{await work();}catch(e){setMessage(e instanceof Error?e.message:"Actie geweigerd.");}
    finally{busyRef.current=false;setBusy(false);}
  }
  async function beginGroup(accounts:AccountRequest[],individual=false){
    if(!ownerId||!ready||!paired||groupIntent)throw Error("Rond de openstaande aanvraag eerst af.");
    await identity.ensure(async()=>{
      const notBefore=Date.now();
      const result=await send(individual?{type:"adminProposeDelegation",account:accounts[0]}:{type:"adminProposeDelegationGroup",accounts});
      if(!result.approvalRequired)throw Error("Bevestiging niet geopend.");
      setGroupIntent({accounts,notBefore,deadline:notBefore+150000});
      setMessage("Bevestig de gekozen "+accounts.length+" account(s) in Password Manager. Daarna worden de bevestigde accounts automatisch geregistreerd.");
    });
  }
  async function propose(){
    if(!ready||!paired||!ownerId)return;
    const entry=candidates.find(x=>x.id===selected),origin=entry&&originOf(entry.website_url);
    if(!entry||!origin)return;
    await beginGroup([{accountId:entry.id,ownerId,title:entry.title,origin,revision:entry.updated_at}],true);
  }
  async function proposeGroup(){
    if(!ready||!paired||!bulk||!ownerId||!chosen.length||chosenNew>capacity||chosen.length>200)throw Error("Maak eerst een geldige selectie.");
    await beginGroup(chosen.map(x=>({accountId:x.id,ownerId,title:x.title,origin:x.origin,revision:x.updated_at})));
  }
  // Watch only the exact, user-requested batch, never unrelated stored accounts.
  useEffect(()=>{
    if(!groupIntent||!ownerId||!isAdmin||groupIntent.accounts.some(a=>a.ownerId!==ownerId))return;
    let stopped=false,running=false,timer:number|undefined;
    async function check(){
      if(stopped||running)return;
      if(busyRef.current){timer=window.setTimeout(check,1200);return;}
      if(Date.now()>groupIntent!.deadline){
        setGroupIntent(null);setMessage("Geen tijdige bevestiging ontvangen. Reeds bevestigde accounts staan onder Activering herstellen.");return;
      }
      running=true;
      try{
        const result=await send({type:"adminDelegationList",ownerId});
        if(stopped)return;
        if(!result.paired)throw Error("Work Agent is ontkoppeld.");
        const group=confirmedGroup(result.grants,groupIntent!.accounts,groupIntent!.notBefore);
        if(!group)return;
        setGroupIntent(null);setLocal(result.grants);
        await run(()=>identity.ensure(()=>activateMany(group.filter((g:LocalGrant)=>!g.centralRegistered))));
      }catch(e){if(!stopped){setGroupIntent(null);setMessage(e instanceof Error?e.message:"Activering niet bevestigd.");}}
      finally{running=false;if(!stopped)timer=window.setTimeout(check,1200);}
    }
    const resume=()=>{if(document.visibilityState==="visible"){window.clearTimeout(timer);void check();}};
    document.addEventListener("visibilitychange",resume);
    timer=window.setTimeout(check,1200);
    return ()=>{stopped=true;window.clearTimeout(timer);document.removeEventListener("visibilitychange",resume);};
  },[groupIntent,ownerId,isAdmin]);
  async function activateOne(g:LocalGrant){
    if(!ready||!paired)throw Error("Centrale beveiliging of de extensie is niet beschikbaar.");
    if(g.centralRegistered)throw Error("Deze lokale machtiging is al geregistreerd. Controleer de centrale status.");
    const existing=server.find(x=>x.id===g.id&&!x.revoked_at&&Number(x.expires_at_ms)>Date.now()&&x.profile_id===g.profileId&&x.account_id===g.accountId&&x.revision===g.revision&&x.origin===g.origin);
    if(!existing){
      const proof=await send({type:"adminRegistrationProof",grantId:g.id,ownerId});
      const p=proof.proof;
      if(!p||!["register","register_account"].includes(p.op)||p.grantId!==g.id||p.accountId!==g.accountId||p.ownerId!==ownerId||p.profileId!==g.profileId||p.origin!==g.origin||p.revision!==g.revision)throw Error("Machtigingsbewijs komt niet overeen.");
      const result=await central({action:p.op,proof:p});
      if(!result.ok||result.grantId!==g.id||result.profileId!==g.profileId)throw Error("Registratie niet bevestigd.");
    }
    if(serverMulti){
      const verified=await central({action:"status",grantId:g.id});
      const row=verified.grant;
      if(!row||row.id!==g.id||row.owner_id!==ownerId||row.account_id!==g.accountId||row.profile_id!==g.profileId||row.origin!==g.origin||row.revision!==g.revision||row.revoked_at||Number(row.expires_at_ms)<=Date.now())throw Error("Centrale registratie niet bevestigd.");
    }
    await send({type:"adminMarkRegistered",grantId:g.id,ownerId,profileId:g.profileId});
  }
  async function activate(g:LocalGrant){
    try{await activateOne(g);setMessage("Centrale machtiging geactiveerd voor dit browserprofiel.");}
    finally{await refresh();}
  }
  async function activateMany(group:LocalGrant[]){
    if(!group.length)return;
    const r=await activateGroup(group,activateOne,(p:{completed:number;failed:number;total:number})=>{
      setMessage(p.completed+" van "+p.total+" centraal geactiveerd; "+p.failed+" geweigerd.");
    });
    await refresh();
    setMessage(r.completed.length+" van "+group.length+" centraal geactiveerd."+ (r.failed.length?" "+r.failed.length+" geweigerd; "+r.remaining.length+" niet gestart. "+r.failed[0].message:" De machtigingen zijn geregistreerd. Bij meerdere accounts op dezelfde website blijft een expliciete accountkeuze nodig."));
  }
  async function revoke(g:CentralGrant){
    const r=await central({action:"revoke",grantId:g.id});
    if(!r.ok)throw Error("Intrekking niet bevestigd.");
    try{await send({type:"adminRevokeDelegation",grantId:g.id,ownerId});}catch{/* remote grant is already revoked */}
    await refresh();setMessage("Centrale machtiging ingetrokken. Nieuwe invulaanvragen worden geweigerd.");
  }
  if(!isAdmin||!ownerId)return null;
  const active=server.filter(g=>!g.revoked_at&&Number(g.expires_at_ms)>Date.now());
  const pending=local.filter(g=>!g.centralRegistered||!active.some(x=>x.id===g.id));
  const activatable=pending.filter(g=>!g.centralRegistered&&(
    active.some(x=>x.id===g.id&&x.profile_id===g.profileId&&x.revision===g.revision&&x.account_id===g.accountId&&x.origin===g.origin)||
    (!server.some(x=>x.id===g.id)&&Date.now()-g.approvedAt<600000)
  ));
  return <Card className="mb-4"><CardHeader><CardTitle>Work Agent – centrale inlogmachtigingen</CardTitle></CardHeader><CardContent className="space-y-3">
    <p className="text-sm text-muted-foreground">Eenmalige accountmachtiging voor dit browserprofiel, maximaal 90 dagen. De server controleert iedere aanvraag; de Password Manager ontvangt alleen versleutelde gegevens. Geen wachtwoordexport. Intrekken kan ook vanaf een andere browser.</p>
    <p className="text-sm">{ready?"Centrale controle beschikbaar":"Centrale controle niet beschikbaar"} · {paired?"Work Agent gekoppeld":"Extensie bijwerken of koppelen"}</p>
    {identity.dialog}
    {!ready&&<Button variant="outline" disabled={busy} onClick={e=>{if(e.nativeEvent.isTrusted)void run(()=>identity.ensure(async()=>{await refresh();setMessage("Identiteit bevestigd. Controleer de beschikbare accounts.");}));}}>Identiteit controleren</Button>}
    {message&&<p role="status" className="rounded border bg-muted/40 p-3 text-sm">{message}</p>}
    {groupIntent&&<div className="rounded border p-3 space-y-2"><p className="text-sm">Bevestiging van {groupIntent.accounts.length} accounts wordt verwerkt. De centrale activering volgt vanzelf na jouw bevestiging.</p><Button variant="outline" size="sm" onClick={()=>{setGroupIntent(null);setMessage("Automatische registratie gestopt. Reeds verleende machtigingen kun je hieronder beheren.");}}>Stoppen</Button></div>}
    {activatable.length>0&&<div className="rounded border p-3 space-y-2"><p className="font-medium">Activering herstellen · {activatable.length} bevestigde accounts</p><p className="text-sm text-muted-foreground">Je hoeft deze accounts niet opnieuw te selecteren zolang de lokale bevestiging geldig is. Indien nodig bevestig je je identiteit direct in deze pagina.</p><Button disabled={!ready||!paired||busy||!!groupIntent} onClick={e=>{if(e.nativeEvent.isTrusted)void run(()=>identity.ensure(()=>activateMany(activatable)));}}>Bevestigde accounts activeren</Button></div>}
    {pending.length>activatable.length&&<p className="text-sm text-muted-foreground">{pending.length-activatable.length} lokale machtigingen zijn verlopen of niet meer centraal geldig. Alleen daarvoor is zo nodig een nieuwe accountbevestiging nodig.</p>}
    {!itemsLoading&&<div className="grid gap-2 sm:grid-cols-3 text-sm">
      <div className="rounded border p-3"><strong className="block text-lg">{overview.total}</strong>Accounts in de kluis</div>
      <div className="rounded border p-3"><strong className="block text-lg">{candidates.length}</strong>Geschikt voor webmachtiging</div>
      <div className="rounded border p-3"><strong className="block text-lg">{overview.excluded.length}</strong>Niet geschikt / gegevens ontbreken</div>
    </div>}
    {bulk ? <div className="space-y-3 rounded border p-3">
      <h3 className="font-medium">Meerdere accounts in één keer machtigen</h3>
      <p className="text-sm text-muted-foreground">Selecteer alleen accounts die de Work Agent voor je opdrachten mag gebruiken. {multi?"Meerdere accounts per website zijn toegestaan. Bij een onduidelijke accountkeuze vraagt Password Manager om jouw keuze.":"Deze browserversie ondersteunt één account per website; herlaad Password Manager 1.6.0 voor meerdere accounts."} Al gemachtigde accounts worden niet vervangen. Nieuwe accounts worden niet automatisch toegevoegd.</p>
      <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!ready||!paired||busy||!canSelect} onClick={e=>{if(e.nativeEvent.isTrusted)setSelectedIds(multi?selectAllAccounts(available,capacity):selectUnambiguous(available,capacity));}}>{multi?"Alle accounts selecteren":"Alle eenduidige accounts selecteren"}</Button><Button variant="ghost" disabled={busy||!chosen.length} onClick={()=>setSelectedIds([])}>Selectie wissen</Button></div>
      <Input aria-label="Zoek te machtigen accounts" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Zoek op account of website" disabled={busy}/>
      <div className="max-h-72 overflow-auto divide-y rounded border" aria-label="Beschikbare accounts">
        {visible.length?visible.map(x=><label key={x.id} className="flex items-start gap-3 p-2 text-sm"><input type="checkbox" className="mt-1" checked={selectedIds.includes(x.id)} disabled={!ready||!paired||busy} onChange={()=>setSelectedIds(ids=>toggleAccount(ids,x,available,capacity,multi))}/><span className="min-w-0 break-all"><strong>{x.title}</strong><br/>{x.origin}{x.username?" · "+x.username:""}{x.renewable&&<span className="block text-muted-foreground">Eerdere aanvraag verlopen; opnieuw bevestigen.</span>}{available.filter(a=>a.origin===x.origin).length>1&&<span className="block text-muted-foreground">{multi?"Meerdere accounts op deze website; inlogkeuze vereist.":"Meerdere accounts: kies er één."}</span>}</span></label>):<p className="p-3 text-sm text-muted-foreground">Geen beschikbare accounts in deze selectie.</p>}
      </div>
      <div className="space-y-1 text-sm" role="status">
        <p className="font-medium">{chosen.length} van {overview.total} kluisaccounts geselecteerd · {available.length} selecteerbaar</p>
        <p className="text-muted-foreground">{overview.excluded.length} niet geschikt · {unavailable.length} geschikt, maar niet opnieuw selecteerbaar</p>
        <p className="text-muted-foreground">Capaciteit browserprofiel: {local.length} van 200 plekken bezet, {capacity} vrij. Dit is geen telling van je kluisaccounts.{available.filter(x=>!x.renewable).length>capacity?" De profielgrens beperkt het aantal nieuwe machtigingen.":""}</p>
      </div>
      <Button disabled={!ready||!paired||busy||!!groupIntent||!chosen.length||chosenNew>capacity||chosen.length>200} onClick={e=>{if(e.nativeEvent.isTrusted)void run(proposeGroup);}}>Machtig {chosen.length} geselecteerde accounts</Button>
    </div>:<p className="text-sm text-muted-foreground">Herlaad Harkas Password Manager 1.5.1 voor groepsmachtigingen. Individuele machtigingen blijven beschikbaar.</p>}
    {!itemsLoading&&overview.excluded.length>0&&<details className="rounded border p-3">
      <summary className="cursor-pointer font-medium">Waarom zijn {overview.excluded.length} accounts uitgesloten?</summary>
      <div className="mt-3 space-y-3">
        <p className="text-sm text-muted-foreground">{overview.counts.missing} zonder websiteadres · {overview.counts.invalid} ongeldig adres{overview.counts.protected? " · "+overview.counts.protected+" beschermde website":""}{overview.counts.metadata?" · "+overview.counts.metadata+" onvolledige accountgegevens":""}. Een API-sleutel, databasewachtwoord of wifi-code heeft niet altijd een browserlogin. Vul alleen een aantoonbaar bij dit account horend adres in.</p>
        <div className="max-h-96 overflow-auto divide-y rounded border">
          {overview.excluded.map((x:{entry:Entry;message:string;canReview:boolean})=><div key={x.entry.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div className="min-w-0"><p className="break-all text-sm font-medium">{x.entry.title}</p><p className="text-sm text-muted-foreground">{x.message}</p></div>
            {x.canReview&&onReviewWebsite&&<Button size="sm" variant="outline" disabled={busy} onClick={e=>{if(e.nativeEvent.isTrusted)onReviewWebsite(x.entry.id);}}>Websiteadres corrigeren</Button>}
          </div>)}
        </div>
      </div>
    </details>}
    {!itemsLoading&&unavailable.length>0&&<details className="rounded border p-3">
      <summary className="cursor-pointer text-sm font-medium">{unavailable.length} geschikte accounts niet opnieuw selecteerbaar</summary>
      <div className="mt-2 max-h-80 overflow-auto divide-y">
        {unavailable.map(x=>{
          const g=local.find(g=>g.accountId===x.id);
          const registered=g&&g.centralRegistered&&server.some(a=>a.id===g.id&&a.account_id===x.id&&a.origin===g.origin&&a.profile_id===g.profileId&&a.revision===x.updated_at&&!a.revoked_at&&Number(a.expires_at_ms)>Date.now());
          const reason=registered?"Al centraal geactiveerd in dit profiel":g?.centralRegistered?"Bestaande registratie niet bevestigd; controleer de machtiging hieronder":g?"Lokaal bevestigd; centrale activering nodig":"Oudere extensie beperkt meerdere accounts op dezelfde website";
          return <div key={x.id} className="p-2 text-sm"><strong>{x.title}</strong><p className="text-muted-foreground">{reason}</p></div>;
        })}
      </div>
    </details>}
    <details className="rounded border p-3"><summary className="cursor-pointer text-sm font-medium">Eén account machtigen of opnieuw bevestigen</summary><div className="mt-3 space-y-2">
      <label htmlFor="delegation-account" className="text-sm font-medium">Account machtigen</label>
      <select id="delegation-account" value={selected} onChange={e=>setSelected(e.target.value)} className="w-full rounded-md border bg-background p-2" disabled={!ready||!paired||busy}>
        <option value="">Kies een account</option>{candidates.map(x=><option key={x.id} value={x.id}>{x.title} – {originOf(x.website_url)}</option>)}
      </select>
      <Button disabled={!ready||!paired||!selected||busy||!!groupIntent} onClick={e=>{if(e.nativeEvent.isTrusted)void run(propose);}}>Individuele machtiging aanvragen</Button>
    </div></details>
    <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!paired||busy} onClick={e=>{if(e.nativeEvent.isTrusted)void run(async()=>{await send({type:"adminOpenDelegations"});});}}>Lokaal beheren</Button><Button variant="ghost" disabled={busy} onClick={()=>void refresh()}>Vernieuwen</Button></div>
    {pending.length>0&&<details className="rounded border p-3"><summary className="cursor-pointer font-medium">Lokale aanvragen ({pending.length})</summary><div className="mt-2 max-h-96 overflow-auto space-y-2">{pending.map(g=><div key={g.id} className="rounded border p-3 space-y-2"><p className="font-medium">{g.title}</p><p className="text-sm break-all">{g.origin} — {activatable.some(x=>x.id===g.id)?"centrale activering nodig":"verlopen, ingetrokken of gewijzigd"}</p><Button variant="outline" disabled={!ready||!paired||busy||!!groupIntent||!activatable.some(x=>x.id===g.id)} onClick={e=>{if(e.nativeEvent.isTrusted)void run(()=>identity.ensure(()=>activate(g)));}}>Activeren</Button></div>)}</div></details>}
    <h3 className="font-medium">Centrale machtigingen</h3>
    {active.length?active.map(g=><div key={g.id} className="rounded border p-3 space-y-1"><p className="font-medium">{items.find(x=>x.id===g.account_id)?.title||"Account niet beschikbaar"}</p><p className="break-all text-sm">{g.origin} — geldig tot {new Date(Number(g.expires_at_ms)).toLocaleDateString("nl-NL")}</p><p className="text-sm text-muted-foreground">{local.some(x=>x.id===g.id)?"Dit profiel":"Ander profiel"}</p><Button variant="outline" disabled={busy} onClick={e=>{if(e.nativeEvent.isTrusted&&window.confirm("Deze centrale machtiging intrekken?"))void run(()=>revoke(g));}}>Intrekken</Button></div>):<p className="text-sm text-muted-foreground">Geen actieve centrale machtigingen.</p>}
  </CardContent></Card>;
}
