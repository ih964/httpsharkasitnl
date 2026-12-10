const $=id=>document.getElementById(id);
const proposalId=new URLSearchParams(location.hash.slice(1)).get("proposal")||"";
let current=null;
async function call(type,extra={}){
  const r=await chrome.runtime.sendMessage({type,...extra});
  if(!r?.ok)throw Error(r?.message||"Actie geweigerd.");
  return r;
}
function report(e){$("status").textContent=String(e?.message||e);}
async function refresh(){
  const r=await call("delegationState",{proposalId});
  current=r.proposal||null;
  $("proposal").hidden=!current;
  $("approve").disabled=true;
  $("ack").checked=false;
  const list=$("accountList");list.replaceChildren();
  if(current){
    const accounts=current.kind==="group"?current.accounts:[current];
    $("account").textContent=accounts.length+" account(s) in dit browserprofiel";
    for(const a of accounts){const item=document.createElement("li");item.textContent=a.title+" — "+a.origin+" — account "+a.accountId.slice(-8);list.append(item);}
    $("approve").textContent="Toestaan voor "+accounts.length+" account(s) (90 dagen)";
  }
  const container=$("grants");container.replaceChildren();
  for(const g of r.grants){
    const row=document.createElement("section"),label=document.createElement("p"),button=document.createElement("button");
    label.textContent=g.title+" — "+g.origin+" — "+(g.requiresAccountChoice?"accountkeuze bij inloggen — ":"")+(g.centralRegistered?"geldig tot "+new Date(g.expiresAt).toLocaleDateString("nl-NL"):"wacht op centrale activering in Harkas Admin");
    button.textContent="Intrekken";button.className="secondary";
    button.addEventListener("click",async event=>{
      if(!event.isTrusted)return;
      try{await call("revokeDelegation",{grantId:g.id});await refresh();report("Lokale machtiging ingetrokken. Trek zo nodig ook de centrale machtiging in via Harkas Admin.");}catch(e){report(e);}
    });
    row.append(label,button);container.append(row);
  }
  if(!r.grants.length)container.textContent="Geen actieve machtigingen in dit browserprofiel.";
  $("revokeAll").disabled=!r.grants.length;
}
$("ack").addEventListener("change",()=>{$("approve").disabled=!$("ack").checked||!current;});
$("approve").addEventListener("click",async e=>{
  if(!e.isTrusted||!current||!$("ack").checked)return;
  $("approve").disabled=true;
  try{const automatic=current.autoActivate===true;const r=await call(current.kind==="group"?"approveDelegationGroup":"approveDelegation",{proposalId:current.id});await refresh();report(automatic?"Machtiging bevestigd. Harkas Admin probeert deze automatisch centraal te activeren. Ga terug naar Harkas Admin voor de bevestigde status.":r.count?r.count+" machtigingen opgeslagen. Activeer de groep centraal in Harkas Admin.":"Machtiging opgeslagen. Activeer deze centraal in Harkas Admin.");}catch(e){report(e);}
});
$("cancel").addEventListener("click",async e=>{
  if(!e.isTrusted||!current)return;
  try{await call("cancelDelegation",{proposalId:current.id});await refresh();report("Verzoek geannuleerd.");}catch(e){report(e);}
});
$("revokeAll").addEventListener("click",async e=>{
  if(!e.isTrusted||!confirm("Alle machtigingen voor deze browser intrekken?"))return;
  try{await call("revokeAllDelegations");await refresh();report("Alle lokale machtigingen ingetrokken. Centrale intrekking is beschikbaar in Harkas Admin.");}catch(e){report(e);}
});
refresh().catch(report);
