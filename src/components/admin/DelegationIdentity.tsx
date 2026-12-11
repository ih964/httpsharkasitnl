import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { validReadiness } from "@/lib/delegation-workflow.js";

async function readiness(ownerId:string){
  const {data:sessionData,error:sessionError}=await supabase.auth.getSession();
  if(sessionError||sessionData.session?.user.id!==ownerId)throw Error("De beheerderssessie is gewijzigd.");
  const r=await supabase.functions.invoke("delegated-login",{body:{action:"registration_readiness"}});
  if(r.error)throw Error("Identiteitscontrole niet beschikbaar. Controleer je sessie.");
  return validReadiness(r.data,ownerId) as "ready"|"password"|"mfa";
}

// A first-party user-operated dialog. No credential lookup, stored password,
// automatic sign-in or new MFA enrollment. Never call the continuation unless
// the same authenticated owner passes the server's original freshness check.
export function useRegistrationIdentity(onMessage:(message:string)=>void){
  const {session,isAdmin}=useAuth();
  const ownerId=session?.user.id;
  const [method,setMethod]=useState<"password"|"mfa"|null>(null);
  const [value,setValue]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const pending=useRef<{ownerId:string;work:()=>Promise<void>}|null>(null);
  const working=useRef(false);
  useEffect(()=>{
    pending.current=null;setMethod(null);setValue("");setError("");
    return ()=>{pending.current=null;};
  },[ownerId,isAdmin]);
  async function ensure(work:()=>Promise<void>){
    if(!isAdmin||!ownerId||working.current)throw Error("Een geldige beheerderssessie is vereist.");
    if(pending.current)throw Error("Rond eerst de openstaande identiteitscontrole af.");
    const state=await readiness(ownerId);
    if(state==="ready"){await work();return;}
    pending.current={ownerId,work};
    setError("");setValue("");setMethod(state);
  }
  function cancel(){
    if(working.current)return;
    pending.current=null;setMethod(null);setValue("");setError("");
    onMessage("Identiteitscontrole geannuleerd. Er is geen nieuwe machtiging verleend.");
  }
  async function verify(trusted:boolean){
    const intent=pending.current;
    if(!trusted||!intent||intent.ownerId!==ownerId||!isAdmin||!method||working.current||!value)return;
    working.current=true;setBusy(true);setError("");
    const entered=value;setValue("");
    try{
      const current=await supabase.auth.getSession();
      if(current.error||current.data.session?.user.id!==intent.ownerId)throw Error("De beheerderssessie is gewijzigd.");
      if(method==="password"){
        const email=current.data.session.user.email;
        if(!email)throw Error("Gebruik de normale Harkas Admin-aanmeldroute voor dit account.");
        const result=await supabase.auth.signInWithPassword({email,password:entered});
        if(result.error||result.data.user?.id!==intent.ownerId)throw Error("Wachtwoordcontrole mislukt.");
      }else{
        const list=await supabase.auth.mfa.listFactors();
        const factors=(list.data?.totp||[]).filter(f=>f.status==="verified");
        if(list.error||factors.length!==1)throw Error("Gebruik je bestaande MFA-aanmeldmethode. Er wordt geen nieuwe MFA ingesteld.");
        if(!/^\d{6}$/.test(entered))throw Error("Voer de code van je bestaande authenticator in.");
        const result=await supabase.auth.mfa.challengeAndVerify({factorId:factors[0].id,code:entered});
        if(result.error)throw Error("Identiteitscontrole mislukt.");
      }
      const state=await readiness(intent.ownerId);
      if(pending.current!==intent)throw Error("Deze aanvraag is niet meer actief.");
      if(state!=="ready"){setMethod(state);throw Error("De server heeft je identiteit nog niet bevestigd.");}
      pending.current=null;setMethod(null);
      // The exact continuation was captured by a real user action.
      try{await intent.work();}catch(e){onMessage(e instanceof Error?e.message:"Actie niet bevestigd.");}
    }catch(e){setError(e instanceof Error?e.message:"Identiteitscontrole mislukt.");}
    finally{working.current=false;setBusy(false);setValue("");}
  }
  const dialog=<Dialog open={method!==null} onOpenChange={open=>{if(!open)cancel();}}>
    <DialogContent className="max-w-md">
      <DialogHeader><DialogTitle>Identiteit bevestigen</DialogTitle><DialogDescription>{method==="mfa"?"Gebruik je reeds ingestelde verificatiemethode.":"Voer je eigen Harkas Admin-wachtwoord in. Je blijft op deze pagina; MFA is niet nodig."}</DialogDescription></DialogHeader>
      {method&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void verify(e.nativeEvent.isTrusted);}}>
        <label className="text-sm font-medium" htmlFor={method==="mfa"?"delegation-verify-code":"delegation-verify-password"}>{method==="mfa"?"Authenticatorcode":"Harkas Admin-wachtwoord"}</label>
        <Input id={method==="mfa"?"delegation-verify-code":"delegation-verify-password"} type="password" autoComplete={method==="mfa"?"one-time-code":"current-password"} inputMode={method==="mfa"?"numeric":"text"} value={value} onChange={e=>setValue(e.target.value)} disabled={busy}/>
        {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={cancel}>Annuleren</Button><Button type="submit" disabled={busy||!value}>{busy?"Controleren…":"Bevestigen en doorgaan"}</Button></DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>;
  return {ensure,dialog};
}
