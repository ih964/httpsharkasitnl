import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { originOf } from "../../../browser-extension/security.js";
type Entry = { id: string; title: string; website_url: string | null; updated_at: string };
type Grant = { id: string; accountId: string; title: string; origin: string; revision: string; approvedAt: number; expiresAt: number; lastUsedAt: number | null };
const EXTENSION = "gfklpaehpogdijpdbgfpbgeoaghkbdki";
function send(message: Record<string, unknown>): Promise<any> {
  const runtime = (window as any).chrome?.runtime;
  if (location.origin !== "https://www.harkasit.nl" || location.pathname !== "/admin/wachtwoorden" || window.top !== window || !runtime?.sendMessage)
    return Promise.reject(new Error("Open Harkas Admin in de gekoppelde browser."));
  return new Promise((resolve,reject)=>{
    runtime.sendMessage(EXTENSION,message,(r:any)=>{
      if(runtime.lastError||!r?.ok)reject(new Error(r?.message||"Werk Harkas Password Manager bij naar versie 1.4 of hoger."));
      else resolve(r);
    });
  });
}
export default function AdminDelegations({items}:{items:Entry[]}) {
  const {session,isAdmin,isLoading}=useAuth();
  const ownerId=session?.user.id;
  const [grants,setGrants]=useState<Grant[]>([]);
  const [paired,setPaired]=useState(false);
  const [selected,setSelected]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const candidates=useMemo(()=>items.filter(x=>!!originOf(x.website_url)&&x.updated_at&&!["www.harkasit.nl","harkasit.nl"].includes(new URL(originOf(x.website_url)!).hostname)),[items]);
  async function refresh(){
    if(!ownerId||!isAdmin)return;
    try{const r=await send({type:"adminDelegationList",ownerId});setGrants(Array.isArray(r.grants)?r.grants:[]);setPaired(r.paired===true);setMessage("");}
    catch(e){setGrants([]);setPaired(false);setMessage(e instanceof Error?e.message:"Machtigingen niet beschikbaar.");}
  }
  useEffect(()=>{
    if(isLoading||!ownerId||!isAdmin){setGrants([]);setPaired(false);return;}
    void refresh();
    const listener=()=>{if(document.visibilityState==="visible")void refresh()};
    document.addEventListener("visibilitychange",listener);
    return ()=>document.removeEventListener("visibilitychange",listener);
  },[ownerId,isAdmin,isLoading]);
  async function propose(){
    if(!ownerId||!isAdmin||!paired||busy)return;
    const entry=candidates.find(x=>x.id===selected),origin=entry&&originOf(entry.website_url);
    if(!entry||!origin)return;
    setBusy(true);
    try{
      await send({type:"adminProposeDelegation",account:{accountId:entry.id,ownerId,title:entry.title,origin,revision:entry.updated_at}});
      setMessage("Bevestig het gekozen account in het geopende Password Manager-tabblad. Zonder die bevestiging wordt niets gemachtigd.");
    }catch(e){setMessage(e instanceof Error?e.message:"Aanvraag geweigerd.");}
    finally{setBusy(false);}
  }
  async function manage(){
    if(!ownerId||!isAdmin||busy)return;
    try{await send({type:"adminOpenDelegations"});}
    catch(e){setMessage(e instanceof Error?e.message:"Beheer niet beschikbaar.");}
  }
  if(!isAdmin||!ownerId)return null;
  return <Card className="mb-4"><CardHeader><CardTitle>Work Agent – inlogmachtigingen</CardTitle></CardHeader><CardContent className="space-y-3">
    <p className="text-sm text-muted-foreground">Machtig een specifiek account eenmalig. De machtiging geldt maximaal 90 dagen in dit browserprofiel, is intrekbaar en geeft geen recht op wachtwoordexport. Bevestig zelf in de Password Manager. Andere apparaten hebben eigen machtigingen.</p>
    <p className="text-sm">{paired?"Work Agent gekoppeld":"Work Agent niet gekoppeld of extensie niet beschikbaar"}</p>
    <label htmlFor="delegation-account" className="text-sm font-medium">Account machtigen</label>
    <select id="delegation-account" value={selected} onChange={e=>setSelected(e.target.value)} className="w-full rounded-md border bg-background p-2" disabled={!paired||busy}>
      <option value="">Kies een account</option>{candidates.map(x=><option key={x.id} value={x.id}>{x.title} – {originOf(x.website_url)}</option>)}
    </select>
    <div className="flex flex-wrap gap-2"><Button disabled={!paired||!selected||busy} onClick={e=>{if(e.nativeEvent.isTrusted)void propose();}}>Machtiging aanvragen</Button><Button variant="outline" onClick={e=>{if(e.nativeEvent.isTrusted)void manage();}}>Machtigingen beheren / intrekken</Button><Button variant="ghost" onClick={()=>void refresh()}>Vernieuwen</Button></div>
    {message&&<p role="status" className="text-sm">{message}</p>}
    {grants.length?grants.map(g=><div key={g.id} className="rounded border p-3"><p className="font-medium">{g.title}</p><p className="break-all text-sm">{g.origin}</p><p className="text-sm text-muted-foreground">Geldig tot {new Date(g.expiresAt).toLocaleDateString("nl-NL")}{items.some(x=>x.id===g.accountId&&x.updated_at===g.revision)?"":" – account gewijzigd of verwijderd, machtiging onbruikbaar"}</p></div>):<p className="text-sm text-muted-foreground">Geen actieve machtigingen in dit browserprofiel.</p>}
  </CardContent></Card>;
}
