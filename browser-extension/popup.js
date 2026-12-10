import { generatePassword } from "./generator.js";
import { hostPattern } from "./security.js";
const $=id=>document.getElementById(id);
let patterns=[], missing=[];
let generation="",syncPaused=false;
function show(text){$("status").textContent=text;}
async function call(type,extra={}){const r=await chrome.runtime.sendMessage({type,...extra});if(!r?.ok) throw new Error(r?.message||"Actie mislukt");return r;}
async function refresh(){const r=await call("status");patterns=[...new Set(r.origins.map(hostPattern).filter(Boolean))];missing=r.missingPatterns||patterns;$("enable").disabled=!patterns.length;
$("always").disabled=r.alwaysPermission&&r.recognitionEnabled;
$("alwaysStatus").textContent=r.alwaysPermission&&r.recognitionEnabled?"Altijd herkennen staat aan, ook na een herstart.":r.recognitionEnabled?"Herkenning actief voor goedgekeurde websites.":"Herkenning nog niet geactiveerd.";$("agentStatus").textContent=r.agentPaired?"Work Agent gekoppeld":"Work Agent niet gekoppeld";
const sync=r.sync||{};syncPaused=sync.paused===true;
$("toggleAutoSync").disabled=!sync.ownerLinked;$("toggleAutoSync").textContent=syncPaused?"Achtergrondsync hervatten":"Achtergrondsync pauzeren";
$("autoSyncStatus").textContent=(syncPaused?"Achtergrondsync gepauzeerd.":sync.backgroundEnabled?"Achtergrondsync actief (elke vijf minuten).":"Achtergrondsync wacht op een gekoppeld profiel met toestemming en geldige sessie.")+(sync.lastSuccessAt?" Laatste sync: "+new Date(sync.lastSuccessAt).toLocaleString("nl-NL")+".":"");
show(r.origins.length+" gekoppelde HTTPS-websites · "+(r.activeCount??0)+" actief");}
async function act(fn){try{await fn()}catch(e){show(e.message||"Actie mislukt");}}
$("fill").onclick=()=>act(async()=>{await call("fill");window.close()});
$("save").onclick=()=>act(async()=>{await call("save");window.close()});
$("generate").onclick=()=>{generation=generatePassword(Number($("length").value));$("generated").value=generation;$("generated").type="password";$("reveal").textContent="Tonen";$("copy").disabled=$("reveal").disabled=false;};
$("reveal").onclick=()=>{const show=$("generated").type==="password";$("generated").type=show?"text":"password";$("reveal").textContent=show?"Verbergen":"Tonen";};
$("copy").onclick=()=>act(async()=>{if(generation){await navigator.clipboard.writeText(generation);show("Gekopieerd. Wis het klembord na gebruik.");}});
window.addEventListener("pagehide",()=>{generation="";$("generated").value="";});
$("sync").onclick=()=>act(async()=>{await call("sync");window.close()});
$("toggleAutoSync").onclick=()=>act(async()=>{await call(syncPaused?"resumeAutoSync":"pauseAutoSync");await refresh();});
$("enable").onclick=()=>act(async()=>{
  if(!patterns.length)return;
  const granted=!missing.length||await chrome.permissions.request({origins:missing});
  if(!granted){show("Geen toestemming verleend.");return}
  const r=await call("enable");show("Herkenning actief voor "+r.count+" websites. Herlaad de inlogpagina.");
});
$("always").onclick=()=>act(async()=>{
  // The actual browser permission prompt must originate from this user click.
  const granted=await chrome.permissions.request({origins:["https://*/*"]});
  if(!granted){show("Geen toestemming verleend. Herkenning per website blijft mogelijk.");return;}
  await call("enableAlways");
  await refresh();
});
$("forget").onclick=()=>act(async()=>{await call("forget");await refresh()});
$("pairAgent").onclick=()=>act(async()=>{const id=$("agentId").value.trim();if(!/^[a-p]{32}$/.test(id))throw Error("Ongeldig extensie-ID.");await call("pairAgent",{id});$("agentId").value="";await refresh();});
$("unpairAgent").onclick=()=>act(async()=>{await call("unpairAgent");await refresh();});
 $("manageDelegations").onclick=()=>act(async()=>{await call("openDelegations");window.close()});
refresh().catch(()=>show("Extensie niet beschikbaar."));
