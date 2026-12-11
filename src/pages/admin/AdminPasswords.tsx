import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { accountForEnrollment, prepareNewAccount, activateNewAccount, newAccountPreferenceKey } from "@/lib/new-account-delegation.js";
import { inspectDelegationEntry, reviewedWebsite } from "@/lib/delegation-diagnostics.js";
import { collectVaultOrigins, syncVaultOrigins, createOriginSyncQueue } from "@/lib/vault-origin-sync.js";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { toast } from "@/hooks/use-toast";
import { Search, Plus, Eye, EyeOff, Copy, Pencil, Trash2, ShieldAlert, Wand2, ExternalLink } from "lucide-react";


import { originOf } from "../../../browser-extension/security.js";
import AdminDelegations from "./AdminDelegations";
import { useRegistrationIdentity } from "@/components/admin/DelegationIdentity";

type EnrollmentAccount = {accountId:string;ownerId:string;title:string;origin:string;revision:string};
type EnrollmentIntent = {account:EnrollmentAccount;notBefore:number;deadline:number};
const EXTENSION="gfklpaehpogdijpdbgfpbgeoaghkbdki";
function enrollmentMessage(message:Record<string,unknown>):Promise<any>{
  const runtime=(window as any).chrome?.runtime;
  if(location.origin!=="https://www.harkasit.nl"||location.pathname!=="/admin/wachtwoorden"||window.top!==window||!runtime?.sendMessage)
    return Promise.reject(Error("Open Harkas Admin in de gekoppelde browser."));
  return new Promise((resolve,reject)=>{
    const timer=window.setTimeout(()=>reject(Error("Password Manager reageert niet. Herlaad de extensie.")),15000);
    try{runtime.sendMessage(EXTENSION,message,(r:any)=>{
      window.clearTimeout(timer);
      if(runtime.lastError||!r?.ok)reject(Error(r?.message||"Password Manager niet beschikbaar."));
      else resolve(r);
    });}catch(e){window.clearTimeout(timer);reject(e);}
  });
}
async function enrollmentCentral(body:Record<string,unknown>){
  const r=await supabase.functions.invoke("delegated-login",{body});
  if(r.error){
    let code="";
    try{code=(await (r.error as any).context?.json())?.error||"";}catch{}
    if(code==="fresh_owner_auth_required"||code==="mfa_required")throw Error("Bevestig je identiteit in het centrale machtigingenbeheer. Het opgeslagen account hoeft niet opnieuw aangemaakt te worden.");
    throw Error("Centrale registratie geweigerd of niet beschikbaar. Controleer het machtigingenbeheer.");
  }
  if(!r.data)throw Error("Centrale registratie niet beschikbaar.");
  return r.data;
}
async function sessionOwner(){
  const {data,error}=await supabase.auth.getSession();
  return error?null:data.session?.user.id||null;
}
async function currentOrigins(){
  return collectVaultOrigins(async (start:number,end:number)=>{
    const {data,error}=await supabase.from("password_vault").select("id,website_url").order("id").range(start,end);
    if(error)throw Error("Websites konden niet worden gesynchroniseerd.");
    return data;
  });
}
interface VaultItem {
  id: string;
  title: string;
  category: string | null;
  website_url: string | null;
  username: string | null;
  encrypted_password: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

const emptyForm = {
  title: "",
  category: "",
  website_url: "",
  username: "",
  password: "",
  notes: "",
};

function generatePassword(length = 20) {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()-_=+[]{}";
  const arr = new Uint32Array(length);
  crypto.getRandomValues(arr);
  let out = "";
  for (let i = 0; i < length; i++) out += chars[arr[i] % chars.length];
  return out;
}

// Route the user's copy through the browser's native selection and clipboard event.
function copyVaultText(value: string) {
  if (!document.hasFocus()) return false;
  const previous = document.activeElement;
  const selection = document.getSelection();
  const ranges = selection
    ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange())
    : [];
  const buffer = document.createElement("textarea");
  buffer.readOnly = true;
  buffer.tabIndex = -1;
  buffer.value = " ";
  buffer.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
  let handled = false;
  buffer.addEventListener("copy", (event) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", value);
    event.preventDefault();
    handled = true;
  }, { once: true });
  const container = previous?.closest('[role="dialog"]') ?? document.body;
  container.appendChild(buffer);
  try {
    buffer.focus({ preventScroll: true });
    buffer.select();
    return document.execCommand("copy") && handled;
  } catch {
    return false;
  } finally {
    buffer.remove();
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    if (selection) {
      selection.removeAllRanges();
      ranges.forEach((range) => selection.addRange(range));
    }
  }
}

type CopyLabel = "Gebruikersnaam" | "Wachtwoord";
type ManualCopy = { label: CopyLabel; value: string; visible: boolean };

const AdminPasswords = () => {
  const {session,isAdmin,canAccess,isLoading:authLoading}=useAuth();
  const ownerId=session?.user.id;
  const syncAllowed=!!session&&canAccess("passwords");
  const syncNow=useRef<()=>void>(()=>{});
  const [originSyncText,setOriginSyncText]=useState("");
  const [section,setSection]=useState<"vault"|"agent">("vault");
  const [preferAgent,setPreferAgent]=useState(false),[requestAgent,setRequestAgent]=useState(false);
  const [enrollment,setEnrollment]=useState<EnrollmentIntent|null>(null),[enrollmentMessageText,setEnrollmentMessageText]=useState("");
  const [enrollmentError,setEnrollmentError]=useState(false),[delegationRefresh,setDelegationRefresh]=useState(0);
  const enrollmentIdentity=useRegistrationIdentity(message=>{setEnrollmentError(true);setEnrollmentMessageText("Account opgeslagen. "+message);});
  const saveRef=useRef(false),enrollmentController=useRef<AbortController|null>(null);
  const [items, setItems] = useState<VaultItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [manualCopy, setManualCopy] = useState<ManualCopy | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  type WebsiteReview = Pick<VaultItem,"id"|"title"|"website_url"|"updated_at"> & {ownerId:string};
  const [websiteReview,setWebsiteReview]=useState<WebsiteReview|null>(null);
  const [websiteDraft,setWebsiteDraft]=useState("");
  const [websiteConfirmed,setWebsiteConfirmed]=useState(false);
  const [websiteSaving,setWebsiteSaving]=useState(false);
  const websiteSaveRef=useRef(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<VaultItem | null>(null);
  const [form, setForm] = useState({ ...emptyForm });
  const [showPwInForm, setShowPwInForm] = useState(false);
  const [saving, setSaving] = useState(false);

  const [deleteId, setDeleteId] = useState<string | null>(null);

  const load = async (sync=true) => {
    setLoading(true);
    const { data, error } = await supabase
      .from("password_vault")
      .select("*")
      .order("title", { ascending: true });
    if (error) {
      toast({ title: "Fout bij laden", description: error.message, variant: "destructive" });
    } else {
      setItems((data ?? []) as VaultItem[]);
      if(sync)syncNow.current();
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);
  // Changes saved on this page synchronize immediately. Changes made in other
  // tabs/devices are picked up while the authenticated page is in use.
  useEffect(()=>{
    setOriginSyncText("");
    if(authLoading||!syncAllowed||!ownerId||
       location.origin!=="https://www.harkasit.nl"||location.pathname!=="/admin/wachtwoorden"||window.top!==window)return;
    const controller=new AbortController();
    const queue=createOriginSyncQueue(async()=>{
      const result=await syncVaultOrigins({ownerId,currentOwner:sessionOwner,readOrigins:currentOrigins,send:enrollmentMessage,signal:controller.signal});
      if(!controller.signal.aborted&&result.state!=="stopped")setOriginSyncText("Websiteherkenning automatisch bijgewerkt · "+result.count+" HTTPS-websites");
    },()=>{
      if(!controller.signal.aborted)setOriginSyncText("Automatische websiteherkenning wacht op een gekoppelde Password Manager of netwerkverbinding.");
    });
    const run=()=>{void queue.request();};
    const visible=()=>{if(document.visibilityState==="visible")run();};
    syncNow.current=run;
    window.addEventListener("focus",visible);
    window.addEventListener("online",run);
    document.addEventListener("visibilitychange",visible);
    const interval=window.setInterval(visible,60000);
    run();
    return ()=>{controller.abort();queue.stop();syncNow.current=()=>{};window.clearInterval(interval);window.removeEventListener("focus",visible);window.removeEventListener("online",run);document.removeEventListener("visibilitychange",visible);};
  },[ownerId,syncAllowed,authLoading]);
  useEffect(()=>{
    setPreferAgent(false);setRequestAgent(false);setEnrollment(null);setEnrollmentMessageText("");
    setWebsiteReview(null);setWebsiteDraft("");setWebsiteConfirmed(false);
    if(ownerId&&isAdmin){try{setPreferAgent(localStorage.getItem(newAccountPreferenceKey(ownerId))==="true");}catch{}}
    return ()=>{enrollmentController.current?.abort();};
  },[ownerId,isAdmin]);
  useEffect(()=>{
    if(!enrollment||!isAdmin||ownerId!==enrollment.account.ownerId)return;
    const controller=new AbortController();
    enrollmentController.current=controller;
    let timer:number|undefined,running=false,finished=false;
    const stop=(message:string,error=false)=>{
      if(controller.signal.aborted)return;
      finished=true;setEnrollmentMessageText(message);setEnrollmentError(error);
      setEnrollment(null);setDelegationRefresh(x=>x+1);
    };
    async function check(){
      if(controller.signal.aborted||running||finished)return;
      if(Date.now()>enrollment!.deadline){stop("Account opgeslagen. Geen tijdige machtigingsbevestiging ontvangen. Je kunt dit account later machtigen.",true);return;}
      running=true;
      try{
        const result=await activateNewAccount({account:enrollment!.account,send:enrollmentMessage,central:enrollmentCentral,
          sessionOwner,notBefore:enrollment!.notBefore,signal:controller.signal});
        if(result.state==="active")stop("Account opgeslagen en centraal gemachtigd. De Work Agent kan zelfstandig inloggen.");
      }catch(e){stop(e instanceof Error?e.message:"Account opgeslagen; centrale activering niet bevestigd.",true);}
      finally{
        running=false;
        if(!controller.signal.aborted&&!finished)timer=window.setTimeout(check,1200);
      }
    }
    const resume=()=>{if(document.visibilityState==="visible"){window.clearTimeout(timer);void check();}};
    document.addEventListener("visibilitychange",resume);
    void check();
    return ()=>{controller.abort();window.clearTimeout(timer);document.removeEventListener("visibilitychange",resume);};
  },[enrollment,ownerId,isAdmin]);
  function rememberNewAccountRequests(checked:boolean){
    if(!ownerId||!isAdmin)return;
    setPreferAgent(checked);setRequestAgent(checked);
    try{localStorage.setItem(newAccountPreferenceKey(ownerId),checked?"true":"false");}catch{}
  }

  const categories = useMemo(() => {
    const set = new Set<string>();
    items.forEach((i) => i.category && set.add(i.category));
    return Array.from(set).sort();
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (categoryFilter !== "all" && (i.category ?? "") !== categoryFilter) return false;
      if (!q) return true;
      return [i.title, i.category, i.website_url, i.username, i.notes]
        .some((v) => (v ?? "").toLowerCase().includes(q));
    });
  }, [items, search, categoryFilter]);

  const openNew = () => {
    setEditing(null);
    setRequestAgent(!!isAdmin&&preferAgent);
    setForm({ ...emptyForm });
    setShowPwInForm(false);
    setDialogOpen(true);
  };

  const openEdit = async (item: VaultItem) => {
    setEditing(item);
    setRequestAgent(false);
    setShowPwInForm(false);
    setForm({
      title: item.title,
      category: item.category ?? "",
      website_url: item.website_url ?? "",
      username: item.username ?? "",
      password: "",
      notes: item.notes ?? "",
    });
    setDialogOpen(true);
  };

  function openWebsiteReview(id:string){
    if(!isAdmin||!ownerId||websiteSaveRef.current)return;
    const item=items.find(x=>x.id===id);
    if(!item||!inspectDelegationEntry(item,ownerId).canReview)return;
    setWebsiteReview({id:item.id,title:item.title,website_url:item.website_url,updated_at:item.updated_at,ownerId});
    setWebsiteDraft("");setWebsiteConfirmed(false);
  }
  function closeWebsiteReview(){
    if(websiteSaveRef.current)return;
    setWebsiteReview(null);setWebsiteDraft("");setWebsiteConfirmed(false);
  }
  async function saveWebsiteReview(trusted:boolean){
    const review=websiteReview;
    if(!trusted||!review||!websiteConfirmed||!isAdmin||ownerId!==review.ownerId||websiteSaveRef.current)return;
    const validated=reviewedWebsite(websiteDraft,review,review.ownerId);
    if(!validated){toast({title:"Geef een geldig, geverifieerd HTTPS-inlogadres op",variant:"destructive"});return;}
    websiteSaveRef.current=true;setWebsiteSaving(true);
    let committed=false;
    try{
      if(await sessionOwner()!==review.ownerId)throw Error("De beheerderssessie is gewijzigd.");
      let query=supabase.from("password_vault").update({website_url:validated.value}).eq("id",review.id).eq("updated_at",review.updated_at);
      query=review.website_url===null?query.is("website_url",null):query.eq("website_url",review.website_url);
      const {data,error}=await query.select("id,website_url,updated_at").maybeSingle();
      if(error||data?.id!==review.id||data.website_url!==validated.value)throw Error("Wijziging niet bevestigd. Vernieuw de kluis en controleer het account.");
      committed=true;
      setWebsiteReview(null);setWebsiteDraft("");setWebsiteConfirmed(false);
      toast({title:"Websiteadres bijgewerkt",description:"Er is geen inlogmachtiging verleend."});
      await load();
      setDelegationRefresh(x=>x+1);
    }catch(e){toast({title:committed?"Adres opgeslagen; vernieuw de kluis":"Websiteadres niet bevestigd",description:committed?undefined:e instanceof Error?e.message:"Controleer het account.",variant:committed?"default":"destructive"});}
    finally{websiteSaveRef.current=false;setWebsiteSaving(false);}
  }
  const encryptPassword = async (plain: string) => {
    const { data, error } = await supabase.functions.invoke("encrypt-password", {
      body: { password: plain },
    });
    if (error) throw error;
    if (!data?.encrypted) throw new Error("Versleuteling gaf geen resultaat.");
    return data.encrypted as string;
  };

  const decryptPassword = async (id: string) => {
    const { data, error } = await supabase.functions.invoke("decrypt-password", {
      body: { id },
    });
    if (error) throw error;
    if (!data?.password) throw new Error("Wachtwoord kon niet worden ontsleuteld.");
    return data.password as string;
  };

  const handleReveal = async (id: string) => {
    if (revealed[id]) {
      const next = { ...revealed }; delete next[id]; setRevealed(next); return;
    }
    setBusyId(id);
    try {
      const pw = await decryptPassword(id);
      setRevealed((r) => ({ ...r, [id]: pw }));
    } catch (e: any) {
      toast({ title: "Decryptie mislukt", description: e.message, variant: "destructive" });
    } finally { setBusyId(null); }
  };

  const handleCopy = (value: string, label: CopyLabel) => {
    if (copyVaultText(value)) {
      setManualCopy(null);
      toast({ title: `${label} gekopieerd` });
      return;
    }
    setManualCopy((current) => current?.value === value && current.label === label
      ? current
      : { label, value, visible: label === "Gebruikersnaam" });
  };

  const handleCopyPassword = async (id: string) => {
    setBusyId(id);
    try {
      const password = await decryptPassword(id);
      handleCopy(password, "Wachtwoord");
    } catch (e: unknown) {
      toast({ title: "Wachtwoord ophalen mislukt", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally { setBusyId(null); }
  };

  const handleSave = async (trusted:boolean) => {
    if(saveRef.current)return;
    if (!form.title.trim()) {
      toast({ title: "Titel verplicht", variant: "destructive" }); return;
    }
    const enroll=!!(!editing&&requestAgent&&isAdmin&&ownerId);
    if(enroll&&!trusted){toast({title:"Bevestig deze aanvraag zelf",variant:"destructive"});return;}
    if(enroll&&enrollment){toast({title:"Er staat al een machtigingsaanvraag open",description:"Rond deze af of stop de automatische registratie.",variant:"destructive"});return;}
    if(enroll&&!accountForEnrollment({id:"00000000-0000-4000-8000-000000000001",title:form.title.trim(),website_url:form.website_url.trim(),updated_at:"validation"},ownerId)){
      toast({title:"Geef een geldige, toegestane HTTPS-website op of schakel de machtigingsaanvraag uit.",variant:"destructive"});return;
    }
    saveRef.current=true;setSaving(true);
    let saved: {id:string;title:string;website_url:string|null;updated_at:string}|null=null;
    try {
      const payload: any = {
        title: form.title.trim(),
        category: form.category.trim() || null,
        website_url: form.website_url.trim() || null,
        username: form.username.trim() || null,
        notes: form.notes.trim() || null,
      };

      if (editing) {
        if (form.password) {
          payload.encrypted_password = await encryptPassword(form.password);
        }
        const { error } = await supabase.from("password_vault").update(payload).eq("id", editing.id);
        if (error) throw error;
        if (form.password) {
          setRevealed((previous) => {
            const next = { ...previous };
            delete next[editing.id];
            return next;
          });
        }
        toast({ title: "Bijgewerkt" });
      } else {
        if (!form.password) {
          toast({ title: "Wachtwoord verplicht", variant: "destructive" });
          return;
        }
        payload.encrypted_password = await encryptPassword(form.password);
        if(enroll){
          const id=crypto.randomUUID();
          const {error}=await supabase.from("password_vault").insert({...payload,id});
          if(error)throw error;
          // The insert is already confirmed. A read-back or enrollment failure
          // must never encourage the user to create a duplicate vault account.
          try{
            const row=await supabase.from("password_vault").select("id,title,website_url,updated_at").eq("id",id).maybeSingle();
            if(!row.error&&row.data?.id===id)saved=row.data;
          }catch{}
        }else{
          const {error}=await supabase.from("password_vault").insert(payload);
          if(error)throw error;
        }
        toast({ title: "Opgeslagen" });
      }
      setDialogOpen(false);setForm({...emptyForm});setShowPwInForm(false);
      if(enroll){
        setEnrollmentError(false);
        setEnrollmentMessageText("Account opgeslagen. Beveiligde machtigingsaanvraag voorbereiden…");
        const account=accountForEnrollment(saved,ownerId);
        if(!account){setEnrollmentError(true);setEnrollmentMessageText("Account opgeslagen. De machtigingsgegevens konden niet worden geverifieerd. Gebruik het machtigingenbeheer.");}
        else{
          const controller=new AbortController();enrollmentController.current=controller;
          try{
            await enrollmentIdentity.ensure(async()=>{
              const origins=await currentOrigins();
              const timing=await prepareNewAccount({account,origins,send:enrollmentMessage,sessionOwner,signal:controller.signal});
              if(!controller.signal.aborted){
                setEnrollment({account,...timing});
                setEnrollmentMessageText("Bevestig dit nieuwe account één keer in Password Manager. De centrale activering volgt automatisch.");
              }
            });
          }catch(e){if(!controller.signal.aborted){setEnrollmentError(true);setEnrollmentMessageText("Account opgeslagen. "+(e instanceof Error?e.message:"Machtiging niet aangevraagd."));}}
        }
      }
      // Even if optional enrollment was cancelled or failed, refresh recognition metadata.
      try{await load();}catch{toast({title:"Account opgeslagen",description:"Vernieuw de pagina om de kluis bij te werken."});}
    } catch (e: any) {
      toast({ title: "Opslaan mislukt", description: e.message, variant: "destructive" });
    } finally {saveRef.current=false;setSaving(false);}
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    const { error } = await supabase.from("password_vault").delete().eq("id", deleteId);
    if (error) {
      toast({ title: "Verwijderen mislukt", description: error.message, variant: "destructive" });
    } else {
      toast({ title: "Verwijderd" });
      await load();
    }
    setDeleteId(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 border-b pb-3" role="tablist" aria-label="Wachtwoordbeheer">
        <Button id="vault-tab" role="tab" aria-selected={section==="vault"} aria-controls="vault-panel" variant={section==="vault"?"default":"outline"} onClick={()=>{setSection("vault");}}>Wachtwoorden</Button>
        {isAdmin&&<Button id="agent-tab" role="tab" aria-selected={section==="agent"} aria-controls="agent-panel" variant={section==="agent"?"default":"outline"} onClick={()=>{setRevealed({});setManualCopy(null);setSection("agent");}}>Work Agent</Button>}
      </div>
      {enrollmentIdentity.dialog}
      {enrollmentMessageText&&<Alert variant={enrollmentError?"destructive":"default"}>
        <AlertTitle>Nieuw account – Work Agent</AlertTitle>
        <AlertDescription className="space-y-2"><p role="status">{enrollmentMessageText}</p>
          {enrollment&&<Button size="sm" variant="outline" onClick={()=>{enrollmentController.current?.abort();setEnrollment(null);setEnrollmentError(false);setEnrollmentMessageText("Automatische registratie gestopt. Een reeds verleende machtiging kan in het machtigingenbeheer worden ingetrokken.");setDelegationRefresh(x=>x+1);}}>Automatische registratie stoppen</Button>}
        </AlertDescription>
      </Alert>}
      {originSyncText&&<p className="text-sm text-muted-foreground" role="status">{originSyncText}. Accountmachtigingen worden apart gecontroleerd.</p>}
      {isAdmin&&<section id="agent-panel" role="tabpanel" aria-labelledby="agent-tab" hidden={section!=="agent"}>
        <AdminDelegations items={items} refreshKey={delegationRefresh} itemsLoading={loading} onReviewWebsite={openWebsiteReview} />
      </section>}
      <section id="vault-panel" role="tabpanel" aria-labelledby="vault-tab" hidden={isAdmin&&section!=="vault"} className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-heading font-bold">Wachtwoorden</h1>
          <p className="text-muted-foreground">Veilige kluis voor credentials.</p>
        </div>
        <Button onClick={openNew}><Plus className="h-4 w-4" /> Nieuw wachtwoord</Button>
      </div>

      <Alert>
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>Beveiligde wachtwoordkluis</AlertTitle>
        <AlertDescription>
          Wachtwoorden worden server-side versleuteld. Alleen beheerders en gebruikers met de module Wachtwoorden kunnen ze bekijken of ontsleutelen.
        </AlertDescription>
      </Alert>

      <Card>
        <CardContent className="pt-6 space-y-4">
          <div className="flex gap-3 flex-wrap">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Zoek op titel, categorie, website, username, notities..."
                className="pl-9"
              />
            </div>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-[200px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Alle categorieën</SelectItem>
                {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          {loading ? (
            <p className="text-muted-foreground text-sm">Laden...</p>
          ) : filtered.length === 0 ? (
            <p className="text-muted-foreground text-sm">Geen wachtwoorden gevonden.</p>
          ) : (
            <div className="grid gap-3">
              {filtered.map((item) => (
                <Card key={item.id} className="border-border/60">
                  <CardContent className="pt-4 pb-4">
                    <div className="flex items-start justify-between gap-4 flex-wrap">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-semibold">{item.title}</h3>
                          {item.category && <Badge variant="secondary">{item.category}</Badge>}
                        </div>
                        {item.website_url && (
                          <a href={item.website_url.startsWith("http") ? item.website_url : `https://${item.website_url}`}
                             target="_blank" rel="noreferrer"
                             className="text-xs text-primary hover:underline inline-flex items-center gap-1">
                            {item.website_url} <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {item.username && (
                          <div className="flex items-center gap-2 text-sm">
                            <span className="text-muted-foreground">Gebruiker:</span>
                            <span className="font-mono">{item.username}</span>
                            <Button size="icon" variant="ghost" className="h-6 w-6" aria-label="Gebruikersnaam kopiëren" title="Gebruikersnaam kopiëren" onClick={() => handleCopy(item.username!, "Gebruikersnaam")}>
                              <Copy className="h-3 w-3" />
                            </Button>
                          </div>
                        )}
                        <div className="flex items-center gap-2 text-sm">
                          <span className="text-muted-foreground">Wachtwoord:</span>
                          <span className="font-mono">{revealed[item.id] ?? "••••••••••"}</span>
                        </div>
                        {item.notes && <p className="text-xs text-muted-foreground whitespace-pre-wrap">{item.notes}</p>}
                      </div>
                      <div className="flex gap-2 flex-wrap">
                        <Button size="sm" variant="outline" disabled={busyId === item.id} onClick={() => handleReveal(item.id)}>
                          {revealed[item.id] ? <><EyeOff className="h-4 w-4" /> Verbergen</> : <><Eye className="h-4 w-4" /> Tonen</>}
                        </Button>
                        <Button size="sm" variant="outline" aria-label="Wachtwoord kopiëren" disabled={busyId === item.id} onClick={() => handleCopyPassword(item.id)}>
                          <Copy className="h-4 w-4" /> Kopiëren
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => openEdit(item)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setDeleteId(item.id)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      </section>

      <Dialog open={manualCopy !== null} onOpenChange={(open) => { if (!open) setManualCopy(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{manualCopy?.label} kopiëren</DialogTitle>
            <DialogDescription>Het klembord is niet bijgewerkt. Probeer het opnieuw of kopieer de tekst handmatig.</DialogDescription>
          </DialogHeader>
          {manualCopy && (
            <>
              {manualCopy.visible ? (
                <div className="space-y-2">
                  <Input aria-label={manualCopy.label} readOnly autoComplete="off" spellCheck={false}
                    value={manualCopy.value} onFocus={(event) => event.currentTarget.select()}
                    onClick={(event) => event.currentTarget.select()} />
                  <p className="text-sm text-muted-foreground">Klik in het veld en druk op Ctrl+C of ⌘C. Op je telefoon kun je de selectie ingedrukt houden.</p>
                </div>
              ) : (
                <Button variant="outline" onClick={() => setManualCopy({ ...manualCopy, visible: true })}>
                  Wachtwoord tonen voor handmatig kopiëren
                </Button>
              )}
              <DialogFooter>
                <Button variant="ghost" onClick={() => setManualCopy(null)}>Sluiten</Button>
                <Button onClick={() => handleCopy(manualCopy.value, manualCopy.label)}>Opnieuw kopiëren</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={websiteReview!==null} onOpenChange={open=>{if(!open)closeWebsiteReview();}}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Websiteadres corrigeren</DialogTitle><DialogDescription>Wijzig alleen het inlogadres van dit account. Je wachtwoord, gebruikersnaam en notities blijven ongewijzigd. Machtigingen worden niet automatisch verleend.</DialogDescription></DialogHeader>
          {websiteReview&&<div className="space-y-3">
            <p className="font-medium break-all">{websiteReview.title}</p>
            <Label htmlFor="review-website-url">Geverifieerd HTTPS-inlogadres</Label>
            <Input id="review-website-url" type="url" autoComplete="off" placeholder="https://voorbeeld.nl/login" value={websiteDraft} disabled={websiteSaving} onChange={e=>{setWebsiteDraft(e.target.value);setWebsiteConfirmed(false);}} />
            <p className="text-sm text-muted-foreground">Gebruik geen adres met een token, wachtwoord, query of fragment. Laat records zonder browserlogin ongemoeid.</p>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={websiteConfirmed} disabled={websiteSaving||!reviewedWebsite(websiteDraft,websiteReview,websiteReview.ownerId)} onChange={e=>{if(e.nativeEvent.isTrusted)setWebsiteConfirmed(e.target.checked);}}/><span>Ik heb gecontroleerd dat dit inlogadres bij dit specifieke account hoort.</span></label>
          </div>}
          <DialogFooter><Button variant="ghost" disabled={websiteSaving} onClick={closeWebsiteReview}>Annuleren</Button><Button disabled={websiteSaving||!websiteReview||!websiteConfirmed||!reviewedWebsite(websiteDraft,websiteReview,websiteReview.ownerId)} onClick={e=>void saveWebsiteReview(e.nativeEvent.isTrusted)}>{websiteSaving?"Opslaan...":"Alleen websiteadres opslaan"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? "Wachtwoord bewerken" : "Nieuw wachtwoord"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Titel *</Label>
              <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Categorie</Label>
                <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="bv. Hosting" />
              </div>
              <div>
                <Label>Website URL</Label>
                <Input value={form.website_url} onChange={(e) => setForm({ ...form, website_url: e.target.value })} placeholder="https://..." />
              </div>
            </div>
            <div>
              <Label>Gebruikersnaam</Label>
              <Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
            </div>
            <div>
              <Label>Wachtwoord {editing && <span className="text-muted-foreground text-xs">(leeg laten = ongewijzigd)</span>}</Label>
              <div className="flex gap-2">
                <Input
                  type={showPwInForm ? "text" : "password"}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                />
                <Button type="button" variant="outline" size="icon" onClick={() => setShowPwInForm((v) => !v)}>
                  {showPwInForm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
                <Button type="button" variant="outline" onClick={() => { setForm((f) => ({ ...f, password: generatePassword() })); setShowPwInForm(true); }}>
                  <Wand2 className="h-4 w-4" /> Genereer
                </Button>
              </div>
            </div>
            <div>
              <Label>Notities</Label>
              <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={3} />
            </div>
            {!editing&&isAdmin&&<div className="space-y-2 rounded border p-3 text-sm">
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={requestAgent} disabled={saving} onChange={e=>setRequestAgent(e.target.checked)}/><span><strong>Work Agent – zelfstandig inloggen aanvragen</strong><br/>Na opslaan bevestig je het exacte account in Password Manager. Centrale registratie gebeurt vervolgens automatisch, mits je identiteit geldig is.</span></label>
              <label className="flex items-start gap-2 text-muted-foreground"><input type="checkbox" className="mt-1" checked={preferAgent} disabled={saving} onChange={e=>{if(e.nativeEvent.isTrusted)rememberNewAccountRequests(e.target.checked);}}/><span>Bij nieuwe accounts voortaan standaard aanvragen in deze browser. Dit geeft nog geen inlogmachtiging; elk nieuw account blijft jouw keuze.</span></label>
            </div>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>Annuleren</Button>
            <Button onClick={e=>void handleSave(e.nativeEvent.isTrusted)} disabled={saving}>{saving ? "Opslaan..." : !editing&&requestAgent&&isAdmin ? "Opslaan en machtiging aanvragen" : "Opslaan"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteId} onOpenChange={(o) => !o && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Wachtwoord verwijderen?</AlertDialogTitle>
            <AlertDialogDescription>Deze actie kan niet ongedaan worden gemaakt.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuleren</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>Verwijderen</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default AdminPasswords;
