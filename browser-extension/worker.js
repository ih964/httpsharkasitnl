import { ADMIN, BRIDGE, TTL, originOf, isBridge, canFill, hostPattern } from "./security.js";
import { loginForm } from "./form.js";
import { identity, signedProof, decryptEnvelope } from "./central-identity.js";
import { createGroupProposal, confirmGroupProposal, groupFits, appendGroup } from "./bulk-delegations.js";
import { ENROLL_MS, uuid, validProof } from "./central-protocol.mjs";
import { GRANTS_KEY, PROPOSALS_KEY, createProposal, confirmProposal, activeGrant, selectGrant, matchesGrant, putGrant, grantMetadata } from "./delegation-store.js";
const resultPrefix="delegatedResult:";
async function grants(){const a=(await chrome.storage.local.get(GRANTS_KEY))[GRANTS_KEY];return Array.isArray(a)?a:[];}
async function pairedAgent(){return (await chrome.storage.local.get(agentKey))[agentKey];}
async function setResult(nonce,r,state){
  if(!r.fromAgent)return;
  await chrome.storage.session.set({[resultPrefix+nonce]:{tabId:r.targetTab,origin:r.origin,targetUrl:r.targetUrl,agentId:r.agentId,state,expires:Date.now()+TTL}});
}
// Recover one uncontacted, extension-created background bridge on ordinary browser navigation failure.
async function retryUncontactedBridge(nonce){
  return serialized(async()=>{
    const r=await pending(nonce);
    if(!r?.fromAgent||r.bridgeReached||r.bridgeReloaded||inflight.has(nonce)||!Number.isInteger(r.bridgeTab)||
       r.agentId!==await pairedAgent()||!(await known()).includes(r.origin)||!await hasSite(r.origin))return;
    if(r.grant&&!matchesGrant(await grants(),r.grant,await pairedAgent()))return;
    const t=await chrome.tabs.get(r.bridgeTab);
    const expected=ADMIN+BRIDGE+"#"+new URLSearchParams({extension:chrome.runtime.id,nonce});
    // Never navigate, activate or touch an unrelated tab. The browser's own
    // reload repeats this one bound bridge request only, not a credential fill.
    if(t.active||t.incognito||t.discarded||t.windowId!==r.targetWindow||(t.url!==expected&&t.pendingUrl!==expected))return;
    await chrome.storage.session.set({[pendingPrefix+nonce]:{...r,bridgeReloaded:true}});
    await chrome.tabs.reload(r.bridgeTab);
  });
}
async function readProposal(id){
  const all=(await chrome.storage.session.get(PROPOSALS_KEY))[PROPOSALS_KEY]||{};
  return all[id]||null;
}
async function saveProposal(p){
  const all=(await chrome.storage.session.get(PROPOSALS_KEY))[PROPOSALS_KEY]||{};
  const next=Object.fromEntries(Object.entries(all).filter(([,v])=>v.expiresAt>Date.now()));
  if(Object.keys(next).length>=20)throw Error("Te veel openstaande machtigingsverzoeken.");
  next[p.id]=p;await chrome.storage.session.set({[PROPOSALS_KEY]:next});
}
async function dropProposal(id){
  const all=(await chrome.storage.session.get(PROPOSALS_KEY))[PROPOSALS_KEY]||{};
  delete all[id];await chrome.storage.session.set({[PROPOSALS_KEY]:all});
}
async function revokeGrants(ids){
  await chrome.storage.local.set({[GRANTS_KEY]:(await grants()).filter(g=>!ids.includes(g.id))});
  const all=await chrome.storage.session.get(null);
  for(const [k,r] of Object.entries(all)){
    if(k.startsWith(pendingPrefix)&&r.grant&&ids.includes(r.grant.id)){
      await chrome.storage.session.remove(k);
      await setResult(k.slice(pendingPrefix.length),r,"revoked");
    }
  }
}
function permissionsPage(sender){
  try{const u=new URL(sender.url), expected=new URL(chrome.runtime.getURL("permissions.html"));
    return sender.id===chrome.runtime.id&&u.protocol===expected.protocol&&u.host===expected.host&&u.pathname===expected.pathname&&sender.frameId===0&&Number.isInteger(sender.tab?.id)&&!sender.tab.incognito;
  }catch{return false;}
}
const inflight = new Set();
const pendingPrefix = "request:";
const knownKey = "recognizedOrigins";
const enabledKey = "recognitionEnabled";
const allHttps = "https://*/*";
async function hasAllHttps(){return await chrome.permissions.contains({origins:[allHttps]});}
async function hasSite(origin){
  const pattern=origin&&hostPattern(origin);
  return !!pattern&&(await chrome.permissions.contains({origins:[pattern]})||await hasAllHttps());
}
const agentKey = "approvedWorkAgentId";
const agentIdValid = id => typeof id === "string" && /^[a-p]{32}$/.test(id);
let serial = Promise.resolve();
function serialized(work){const result=serial.then(work);serial=result.catch(()=>{});return result;}
const prefix = "harkas-recognition-";
const fail = message => ({ok:false,message});
async function known() {
  const v = (await chrome.storage.local.get(knownKey))[knownKey];
  return Array.isArray(v) ? v.filter(x => originOf(x) === x) : [];
}
async function pending(nonce) {
  if (typeof nonce !== "string" || !/^[0-9a-f-]{36}$/.test(nonce)) return null;
  const key = pendingPrefix + nonce;
  const r = (await chrome.storage.session.get(key))[key];
  if (!r || Date.now() >= r.expires) { await chrome.storage.session.remove(key); return null; }
  return r;
}
async function prune() {
  const values = await chrome.storage.session.get(null);
  const expired = Object.keys(values).filter(k=>(k.startsWith(pendingPrefix)||k.startsWith(resultPrefix)) && values[k]?.expires <= Date.now());
  if (expired.length) await chrome.storage.session.remove(expired);
}
async function start(mode, target, fromAgent=false) {
  await prune();
  let origin = null, documentId = null;
  if (mode === "fill" || mode === "save") {
    origin = originOf(target?.url);
    if (!origin || !target?.url?.startsWith("https://") || target.id == null) return fail("Open eerst een HTTPS-inlogpagina.");
    if(mode === "fill"){
    const [result] = await chrome.scripting.executeScript({target:{tabId:target.id,frameIds:[0]},func:loginForm,args:[origin]});
    if (!result?.result || !result.documentId) return fail("Geen eenduidig, leeg en veilig inlogformulier gevonden.");
    documentId = result.documentId;
    if (target.documentId && target.documentId !== documentId) return fail("De pagina is veranderd.");
    }
  }
  const nonce = crypto.randomUUID();
  let bridge, compact=false;
  if(fromAgent){
    // No focus stealing. The user must select and confirm the account in Admin.
    const w=await chrome.windows.get(target.windowId);
    if(w.incognito||w.type!=="normal"||!["normal","maximized"].includes(w.state))
      return fail("Open het werkvenster voordat je een inlogverzoek start.");
    const latest=await chrome.tabs.get(target.id);
    if(latest.incognito||latest.windowId!==target.windowId||latest.url!==target.url)
      return fail("Inlogpagina gewijzigd.");
    const all=await chrome.storage.session.get(null);
    if(Object.entries(all).some(([k,r])=>k.startsWith(pendingPrefix)&&r?.targetTab===target.id&&r.expires>Date.now()))
      return fail("Er staat al een inlogverzoek open.");
    // Opera may leave a background about:blank tab permanently unloaded when
    // it is immediately navigated. Create directly at the trusted bridge URL.
    // The pending record is deliberately not usable until its actual tab ID
    // has been bound. Early hello messages wait briefly for that binding.
    const key=pendingPrefix+nonce;
    const agentId=await pairedAgent();
    const candidates=await grants();
    // Pending or multiple accounts cannot be ignored to force automatic selection.
    const selected=selectGrant(candidates,origin,agentId);
    const grant=selected?.centralRegistered===true?selected:null;
    const req={mode,origin,documentId,targetTab:target.id,targetWindow:target.windowId,targetUrl:target.url,compact:false,fromAgent:true,agentId,grant,bridgeTab:null,expires:Date.now()+TTL};
    await setResult(nonce,req,grant?"pending":"approval_required");
    await chrome.storage.session.set({[key]:req});
    try{
      const bridgeURL=ADMIN+BRIDGE+"#"+new URLSearchParams({extension:chrome.runtime.id,nonce});
      bridge=await chrome.tabs.create({windowId:target.windowId,url:bridgeURL,active:false});
      if(!Number.isInteger(bridge?.id))throw Error("Geen bevestigingstab.");
      req.bridgeTab=bridge.id;
      // Do not resurrect a revoked or expired pending request.
      if(!await pending(nonce))return fail("Verzoek ingetrokken.");
      await chrome.storage.session.set({[key]:req});
      if(chrome.tabs?.reload)setTimeout(()=>{void retryUncontactedBridge(nonce).catch(()=>{});},5000);
      return {ok:true,approvalRequired:!req.grant,requestId:nonce};
    }catch(e){await chrome.storage.session.remove(key);throw e;}
  }
  if(mode !== "sync" && chrome.windows?.create){
    let win;
    try{win=await chrome.windows.create({url:"about:blank",type:"popup",width:490,height:720,focused:true});bridge=win.tabs?.[0]||(await chrome.tabs.query({windowId:win.id}))[0];compact=bridge?.id!=null;}catch{}
    if(!compact&&win?.id!=null)await chrome.windows.remove(win.id).catch(()=>{});
  }
  if(bridge?.id==null){if(fromAgent)return fail("Achtergrondtab kon niet worden geopend.");bridge=await chrome.tabs.create({url:"about:blank",active:true});}
  const req = {mode,origin,documentId,targetTab:target?.id??null,targetWindow:target?.windowId??null,compact,fromAgent,bridgeTab:bridge.id,expires:Date.now()+TTL};
  await chrome.storage.session.set({[pendingPrefix+nonce]:req});
  try { await chrome.tabs.update(bridge.id,{url:ADMIN+BRIDGE+"#"+new URLSearchParams({extension:chrome.runtime.id,nonce})}); }
  catch { await chrome.storage.session.remove(pendingPrefix+nonce); throw new Error("Harkas Admin openen mislukt."); }
  return fromAgent?{ok:true,approvalRequired:true}:{ok:true};
}
async function disableRecognition() {
  const scripts = await chrome.scripting.getRegisteredContentScripts();
  const ids = scripts.filter(s=>s.id.startsWith(prefix)).map(s=>s.id);
  if (ids.length) await chrome.scripting.unregisterContentScripts({ids});
  const required = chrome.runtime.getManifest().host_permissions || [];
  const origins = ((await chrome.permissions.getAll()).origins || []).filter(p=>!required.includes(p));
  if (origins.length) await chrome.permissions.remove({origins});
  await chrome.storage.local.remove(enabledKey);
}
async function enableRecognition() {
  const origins = await known();
  const patterns = [...new Set(origins.map(hostPattern).filter(Boolean))];
  const allowed = [];
  const all=await hasAllHttps();
  for (const p of patterns) if (all||await chrome.permissions.contains({origins:[p]})) allowed.push(p);
  const existing = await chrome.scripting.getRegisteredContentScripts();
  const ids = existing.filter(s=>s.id.startsWith(prefix)).map(s=>s.id);
  const current=existing.find(x=>x.id===prefix+"sites");
  const unchanged=ids.length===1 && current && allowed.length===current.matches?.length &&
    allowed.every(p=>current.matches.includes(p));
  if(!unchanged){
    if(ids.length)await chrome.scripting.unregisterContentScripts({ids});
    if(allowed.length)await chrome.scripting.registerContentScripts([{id:prefix+"sites",matches:allowed,js:["hint.js"],runAt:"document_idle",allFrames:false,persistAcrossSessions:true}]);
  }
  await chrome.storage.local.set({[enabledKey]:true});
  // Registered scripts apply to new documents. Also initialize matching
  // already-open documents, without navigation, activation or credential reads.
  if(allowed.length&&chrome.tabs?.query){
    const exact=new Set(origins);
    try{
      const tabs=await chrome.tabs.query({url:allowed});
      for(const tab of tabs){
        if(!Number.isInteger(tab.id)||tab.incognito||tab.discarded||!exact.has(originOf(tab.url)))continue;
        if(originOf(tab.url)===ADMIN&&new URL(tab.url).pathname.startsWith("/admin/"))continue;
        try{await chrome.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},files:["hint.js"]});}catch{}
      }
    }catch{}
  }
  return {ok:true,count:allowed.length,alwaysPermission:all};
}
function validOrigins(origins){return Array.isArray(origins)&&origins.length<=1000&&origins.every(x=>typeof x==="string"&&originOf(x)===x);}
async function updateOrigins(origins){
  if(!validOrigins(origins))return fail("Ongeldige domeinlijst.");
  const previous=await known();
  const scripts=await chrome.scripting.getRegisteredContentScripts();
  const active=!!(await chrome.storage.local.get(enabledKey))[enabledKey]||scripts.some(s=>s.id.startsWith(prefix))||await hasAllHttps();
  const next=[...new Set(origins)];
  const wanted=new Set(next.map(hostPattern).filter(Boolean));
  const required=new Set(chrome.runtime.getManifest().host_permissions||[]);
  const granted=new Set((await chrome.permissions.getAll()).origins||[]);
  const stale=[...new Set(previous.map(hostPattern).filter(Boolean))].filter(p=>!wanted.has(p)&&!required.has(p)&&granted.has(p));
  await chrome.storage.local.set({[knownKey]:next});
  if(stale.length&&!await hasAllHttps())await chrome.permissions.remove({origins:stale});
  if(active)await enableRecognition();
  return {ok:true};
}
async function status(){
  const origins=await known();
  const patterns=[...new Set(origins.map(hostPattern).filter(Boolean))];
  const allowed=[];
  const alwaysPermission=await hasAllHttps();
  for(const p of patterns)if(alwaysPermission||await chrome.permissions.contains({origins:[p]}))allowed.push(p);
  const active=new Set((await chrome.scripting.getRegisteredContentScripts()).filter(s=>s.id.startsWith(prefix)).flatMap(s=>s.matches||[]).filter(p=>allowed.includes(p)));
  return {ok:true,origins,activeCount:active.size,missingPatterns:patterns.filter(p=>!allowed.includes(p)),agentPaired:agentIdValid((await chrome.storage.local.get(agentKey))[agentKey]),alwaysPermission,recognitionEnabled:!!(await chrome.storage.local.get(enabledKey))[enabledKey]};
}
function trustedAdminVault(sender){
  try{const u=new URL(sender.url);return sender.tab?.id!=null&&sender.frameId===0&&sender.origin===ADMIN&&u.origin===ADMIN&&u.pathname==="/admin/wachtwoorden";}catch{return false;}
}
const internalPage = sender => sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL("popup.html");
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  (async()=>{
    if(permissionsPage(sender)){
      return serialized(async()=>{
        const agentId=await pairedAgent();
        if(msg.type==="delegationState"){
          const p=await readProposal(msg.proposalId);
          const proposal=p?.tabId===sender.tab.id&&p.expiresAt>Date.now()?p:null;
          return {ok:true,proposal,grants:(await grants()).filter(g=>activeGrant(g,agentId)).map(grantMetadata)};
        }
        if(msg.type==="approveDelegationGroup"){
          const p=await readProposal(msg.proposalId);
          if(!p||p.tabId!==sender.tab.id||p.kind!=="group")return fail("Open het oorspronkelijke groepsverzoek.");
          const list=confirmGroupProposal(p,agentId);
          if(!list||!(await chrome.storage.local.get(enabledKey))[enabledKey])return fail("Groepsverzoek verlopen of websiteherkenning niet actief.");
          const before=await grants(),domains=new Set(await known());
          if(!groupFits(before,list))return fail("Een account is al gemachtigd of de limiet is bereikt. Maak een nieuwe selectie.");
          for(const g of list)if(!domains.has(g.origin)||!await hasSite(g.origin))return fail("Niet alle gekozen websites zijn toegestaan. Er is niets opgeslagen.");
          const profile=await identity(),next=appendGroup(before,list,profile.profileId);
          if(!next)return fail("Groepsverzoek niet geldig. Er is niets opgeslagen.");
          // One atomic local store write, only after the trusted consent page.
          await chrome.storage.local.set({[GRANTS_KEY]:next});
          await dropProposal(p.id);
          return {ok:true,count:list.length};
        }
        if(msg.type==="approveDelegation"){
          const p=await readProposal(msg.proposalId);
          if(!p||p.tabId!==sender.tab.id)return fail("Open het oorspronkelijke bevestigingstabblad.");
          const g=confirmProposal(p,agentId);
          if(!g||!(await known()).includes(g.origin)||!await hasSite(g.origin)||!(await chrome.storage.local.get(enabledKey))[enabledKey])return fail("Machtiging verlopen of website niet toegestaan.");
          const old=(await grants()).filter(x=>x.accountId===g.accountId&&x.ownerId===g.ownerId);
          await revokeGrants(old.map(x=>x.id));
          const profile=await identity();
          await chrome.storage.local.set({[GRANTS_KEY]:putGrant(await grants(),{...g,profileId:profile.profileId,centralRegistered:false})});
          await dropProposal(p.id);
          return {ok:true};
        }
        if(msg.type==="cancelDelegation"){
          const p=await readProposal(msg.proposalId);
          if(!p||p.tabId!==sender.tab.id)return fail("Onbekend verzoek.");
          await dropProposal(p.id);return {ok:true};
        }
        if(msg.type==="revokeDelegation"){await revokeGrants([msg.grantId]);return {ok:true};}
        if(msg.type==="revokeAllDelegations"){await revokeGrants((await grants()).map(g=>g.id));return {ok:true};}
        return fail("Onbekende machtigingsactie.");
      });
    }
    if (internalPage(sender)) {
      if(msg.type==="openDelegations"){await chrome.tabs.create({url:chrome.runtime.getURL("permissions.html"),active:true});return {ok:true};}
      if (msg.type === "sync") return start("sync",null);
      if (msg.type === "fill" || msg.type === "save") {
        const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
        return start(msg.type,tab);
      }
      if (msg.type === "status") return serialized(status);
      if (msg.type === "pairAgent") {
        if(!agentIdValid(msg.id))return fail("Ongeldig extensie-ID.");
        return serialized(async()=>{if(await pairedAgent()!==msg.id){await revokeGrants((await grants()).map(g=>g.id));await chrome.storage.session.remove(PROPOSALS_KEY);}await chrome.storage.local.set({[agentKey]:msg.id});return {ok:true};});
      }
      if (msg.type === "unpairAgent") {
        return serialized(async()=>{
          await revokeGrants((await grants()).map(g=>g.id));await chrome.storage.session.remove(PROPOSALS_KEY);
          await chrome.storage.local.remove(agentKey);
          const all=await chrome.storage.session.get(null);
          await chrome.storage.session.remove(Object.keys(all).filter(k=>k.startsWith(pendingPrefix)&&all[k]?.fromAgent));
          return {ok:true};
        });
      }
      if (msg.type === "enable") return serialized(enableRecognition);
      if (msg.type === "enableAlways") return serialized(async()=>{
        if(!await hasAllHttps())return fail("Geef eerst de eenmalige browsertoestemming.");
        return enableRecognition();
      });
      if (msg.type === "forget") return serialized(async()=>{
        await revokeGrants((await grants()).map(g=>g.id));await chrome.storage.session.remove(PROPOSALS_KEY);
        await disableRecognition(); await chrome.storage.local.remove([knownKey,agentKey,GRANTS_KEY]);
        const all = await chrome.storage.session.get(null);
        await chrome.storage.session.remove(Object.keys(all).filter(k=>k.startsWith(pendingPrefix)));
        return {ok:true};
      });
    }
    if (sender.id === chrome.runtime.id && sender.tab?.id != null && sender.frameId === 0 && sender.documentId) {
      const origin = originOf(sender.url);
      if (!origin || sender.origin !== origin || !(await known()).includes(origin) ||
        !(await chrome.storage.local.get(enabledKey))[enabledKey] || !await hasSite(origin)) return fail("Herkenning niet actief.");
      if (msg.type === "recognized") return {ok:true};
      if (msg.type === "hintFill") return start("fill",{id:sender.tab.id,url:sender.url,documentId:sender.documentId,windowId:sender.tab.windowId});
    }
    return fail("Onbekend verzoek.");
  })().then(reply,()=>reply(fail("Actie mislukt. Open de extensie opnieuw.")));
  return true;
});
chrome.runtime.onMessageExternal.addListener((msg,sender,reply)=>{
  (async()=>{
    if(msg?.type==="harkasAgentFillStatus"){
      const id=await pairedAgent();
      if(!agentIdValid(id)||sender.id!==id||sender.tab!=null||(sender.url&&sender.url!=="chrome-extension://"+id+"/background.js"))return fail("Work Agent is niet gekoppeld.");
      if(typeof msg.requestId!=="string"||!/^[0-9a-f-]{36}$/.test(msg.requestId))return fail("Ongeldig verzoek.");
      const r=(await chrome.storage.session.get(resultPrefix+msg.requestId))[resultPrefix+msg.requestId];
      if(!r||r.expires<=Date.now()||r.agentId!==id||r.tabId!==msg.tabId||r.targetUrl!==msg.expectedUrl||r.origin!==originOf(msg.expectedUrl))return fail("Inlogstatus niet beschikbaar of verlopen.");
      return {ok:true,state:r.state};
    }
    if(msg?.type==="harkasAgentRequestFill"){
      // Trust comes from the browser-verified extension identity and the
      // user's explicit popup pairing, never from a web page or message field.
      const id=(await chrome.storage.local.get(agentKey))[agentKey];
      if(!agentIdValid(id)||sender.id!==id||sender.tab!=null||
         (sender.url&&sender.url!=="chrome-extension://"+id+"/background.js"))
        return fail("Work Agent is niet gekoppeld.");
      if(!Number.isInteger(msg.tabId)||typeof msg.expectedUrl!=="string")
        return fail("Ongeldig inlogverzoek.");
      return serialized(async()=>{
        if((await chrome.storage.local.get(agentKey))[agentKey]!==sender.id)return fail("Work Agent is ontkoppeld.");
        // Browser withholds tab.url before site permission is granted. Report
        // the missing prerequisite rather than incorrectly claiming navigation.
        const origin=originOf(msg.expectedUrl);
        if(!origin||!msg.expectedUrl.startsWith("https://"))return fail("Alleen HTTPS-inlogpagina's zijn toegestaan.");
        if(!(await known()).includes(origin))return fail("Website ontbreekt in de gesynchroniseerde kluis. Synchroniseer websites in Harkas Password Manager.");
        if(!(await chrome.storage.local.get(enabledKey))[enabledKey]||!await hasSite(origin))
          return fail("Herkenning of browsertoestemming ontbreekt. Schakel Altijd herkennen eenmalig in.");
        const tab=await chrome.tabs.get(msg.tabId);
        if(tab.incognito||tab.discarded)return fail("Inlogtabblad is niet beschikbaar.");
        if(!tab.url)return fail("Browser geeft geen toegang tot deze tab-URL. Controleer de sitetoestemming.");
        if(tab.url!==msg.expectedUrl||originOf(tab.url)!==origin)return fail("Inlogpagina gewijzigd.");
        if(origin===ADMIN&&new URL(tab.url).pathname.startsWith("/admin/"))
          return fail("De kluis zelf kan niet door de agent worden ingevuld.");
        return start("fill",tab,true);
      });
    }
    if(["adminDelegationList","adminProposeDelegation","adminProposeDelegationGroup","adminOpenDelegations","adminRegistrationProof","adminMarkRegistered","adminRevokeDelegation"].includes(msg?.type)){
      if(!trustedAdminVault(sender)||sender.tab.incognito)return fail("Open Harkas Admin zelf.");
      return serialized(async()=>{
        const agentId=await pairedAgent();
        if(msg.type==="adminDelegationList"){
          return {ok:true,grants:(await grants()).filter(g=>g.ownerId===msg.ownerId&&activeGrant(g,agentId)).map(grantMetadata),paired:agentIdValid(agentId),bulkDelegations:true,multiAccountDelegations:true};
        }
        if(msg.type==="adminOpenDelegations"){
          await chrome.tabs.create({url:chrome.runtime.getURL("permissions.html"),active:true});return {ok:true};
        }
        if(msg.type==="adminRegistrationProof"){
          const g=(await grants()).find(g=>g.id===msg.grantId&&g.ownerId===msg.ownerId);
          if(!g||g.centralRegistered||!activeGrant(g,agentId)||Date.now()-g.approvedAt>=ENROLL_MS||!(await known()).includes(g.origin)||!await hasSite(g.origin))return fail("Machtiging ontbreekt of de eenmalige bevestiging is verlopen.");
          const proof=await signedProof(g,"register_account");
          if(!validProof(proof))return fail("Machtigingsbewijs ongeldig.");
          return {ok:true,proof};
        }
        if(msg.type==="adminMarkRegistered"){
          const list=await grants(),g=list.find(g=>g.id===msg.grantId&&g.ownerId===msg.ownerId&&g.profileId===msg.profileId);
          if(!g||!activeGrant(g,agentId))return fail("Machtiging niet meer actief.");
          // Local marker only; the server independently verifies the actual grant
          // and proof on every release. This marker cannot grant server access.
          await chrome.storage.local.set({[GRANTS_KEY]:list.map(x=>x.id===g.id?{...x,centralRegistered:true}:x)});
          return {ok:true};
        }
        if(msg.type==="adminRevokeDelegation"){
          if(!uuid(msg.grantId)||!uuid(msg.ownerId))return fail("Ongeldige machtiging.");
          await revokeGrants((await grants()).filter(g=>g.id===msg.grantId&&g.ownerId===msg.ownerId).map(g=>g.id));
          return {ok:true};
        }
        const group=msg.type==="adminProposeDelegationGroup";
        const proposal=group?createGroupProposal(msg.accounts,agentId):createProposal(msg.account,agentId);
        // Presentation hint only: never grants access or marks the proposal approved.
        const p=proposal&&group&&proposal.accounts.length===1&&msg.autoActivate===true?{...proposal,autoActivate:true}:proposal;
        if(!p||!(await chrome.storage.local.get(enabledKey))[enabledKey])return fail("Koppel de agent en sta de websites toe.");
        const accounts=group?p.accounts:[p];
        if(group&&!groupFits(await grants(),accounts))return fail("De groep bevat al gemachtigde accounts of overschrijdt de limiet. Vernieuw de selectie.");
        const domains=new Set(await known());
        for(const a of accounts)if(!domains.has(a.origin)||!await hasSite(a.origin))return fail("Niet alle geselecteerde websites zijn toegestaan. Synchroniseer en controleer de herkenning.");
        await saveProposal(p);
        try{
          const tab=await chrome.tabs.create({url:chrome.runtime.getURL("permissions.html")+"#"+new URLSearchParams({proposal:p.id}),active:true});
          if(!Number.isInteger(tab?.id))throw Error("Bevestiging niet geopend.");
          await saveProposal({...p,tabId:tab.id});
          return {ok:true,approvalRequired:true};
        }catch(e){await dropProposal(p.id);throw e;}
      });
    }
    if(msg?.type==="adminSync"){
      if(!trustedAdminVault(sender)||!validOrigins(msg.origins))return fail("Ongeldige synchronisatie.");
      return serialized(async()=>{
        if(!Array.isArray((await chrome.storage.local.get(knownKey))[knownKey]))return fail("Koppel de extensie eerst.");
        return updateOrigins(msg.origins);
      });
    }
    let r = await pending(msg?.nonce);
    // Browser navigation can outrun tabs.create resolution. Wait for the
    // exact browser-issued ID, never trust an ID supplied by the page.
    if(r?.fromAgent&&r.bridgeTab==null&&msg.type==="hello"){
      for(let i=0;i<10&&r?.bridgeTab==null;i++){
        await new Promise(resolve=>setTimeout(resolve,50));
        r=await pending(msg.nonce);
      }
    }
    if (!isBridge(sender,r)) return fail("Ongeldige of verlopen koppeling.");
    if (msg.type === "hello"){
      if(r.grant)return serialized(async()=>{
        const live=await pending(msg.nonce);
        if(!live||!isBridge(sender,live)||!matchesGrant(await grants(),live.grant,await pairedAgent()))return fail("Machtiging ingetrokken of verlopen.");
        const proof=live.proof||await signedProof(live.grant,"fill",{nonce:msg.nonce,documentId:live.documentId,targetUrl:live.targetUrl});
        if(!validProof(proof))return fail("Inlogaanvraag verlopen.");
        await chrome.storage.session.set({[pendingPrefix+msg.nonce]:{...live,bridgeReached:true,proof}});
        return {ok:true,mode:live.mode,origin:live.origin,compact:!!live.compact,delegation:grantMetadata(live.grant),proof};
      });
      if(r.fromAgent)return serialized(async()=>{
        const live=await pending(msg.nonce);
        if(!live||!isBridge(sender,live)||live.grant||live.agentId!==await pairedAgent())return fail("Inlogaanvraag ingetrokken of verlopen.");
        await chrome.storage.session.set({[pendingPrefix+msg.nonce]:{...live,bridgeReached:true}});
        return {ok:true,mode:live.mode,origin:live.origin,compact:!!live.compact,delegation:null};
      });
      return {ok:true,mode:r.mode,origin:r.origin,compact:!!r.compact,delegation:null};
    }
    if (msg.type === "cancel" || (msg.type==="delegatedFailure"&&r.grant)) { await chrome.storage.session.remove(pendingPrefix+msg.nonce);await setResult(msg.nonce,r,msg.type==="cancel"?"cancelled":"failed"); return {ok:true}; }
    if (inflight.has(msg.nonce)) return fail("Verzoek al verwerkt.");
    inflight.add(msg.nonce);
    try {
      if (!(await pending(msg.nonce))) return fail("Verzoek verlopen.");
      if (msg.type === "syncResult" && r.mode === "sync") {
        if (!Array.isArray(msg.origins) || msg.origins.length > 1000 || msg.origins.some(x=>originOf(x)!==x)) return fail("Ongeldige domeinlijst.");
        await chrome.storage.session.remove(pendingPrefix+msg.nonce);
        return serialized(()=>updateOrigins(msg.origins));
      }
      if(msg.type==="saveResult"&&r.mode==="save"&&msg.origin===r.origin){
        await chrome.storage.session.remove(pendingPrefix+msg.nonce);
        return serialized(async()=>updateOrigins([...new Set([...(await known()),r.origin])]));
      }
      if(r.grant){
        if(msg.type!=="delegatedSealedResult")return fail("Gebruik uitsluitend de versleutelde centrale inlogroute.");
        return serialized(async()=>{
          const live=await pending(msg.nonce);
          if(!live?.proof||!validProof(live.proof)||!matchesGrant(await grants(),r.grant,await pairedAgent())||!(await known()).includes(r.origin)||!await hasSite(r.origin)||!(await chrome.storage.local.get(enabledKey))[enabledKey])
            return fail("Machtiging ingetrokken of verlopen.");
          const tab=await chrome.tabs.get(r.targetTab);
          if(tab.incognito||tab.discarded||tab.url!==r.targetUrl)return fail("Inlogpagina gewijzigd.");
          // Consume the local request once before opening the envelope.
          await chrome.storage.session.remove(pendingPrefix+msg.nonce);
          try{
            const payload=await decryptEnvelope(live.proof,msg.envelope);
            if(!canFill(r,payload)||payload.grantId!==r.grant.id||payload.nonce!==msg.nonce||payload.accountId!==r.grant.accountId||
              payload.ownerId!==r.grant.ownerId||payload.revision!==r.grant.revision)throw Error("Account binding mismatch");
            if(!matchesGrant(await grants(),r.grant,await pairedAgent())||!await hasSite(r.origin))throw Error("Grant revoked");
            const [result]=await chrome.scripting.executeScript({target:{tabId:r.targetTab,documentIds:[r.documentId]},func:loginForm,args:[r.origin,{username:payload.username,password:payload.password}]});
            if(!result?.result)throw Error("Login form changed");
            const list=await grants();
            await chrome.storage.local.set({[GRANTS_KEY]:list.map(g=>g.id===r.grant.id?{...g,lastUsedAt:Date.now()}:g)});
            await setResult(msg.nonce,r,"filled");
            return {ok:true};
          }catch{await setResult(msg.nonce,r,"failed");return fail("Centrale inlogaanvraag geweigerd of formulier gewijzigd.");}
        });
      }
      if (msg.type !== "fillResult" || !canFill(r,msg)) return fail("Account past niet bij de website.");
      await chrome.storage.session.remove(pendingPrefix+msg.nonce);
      const [result] = await chrome.scripting.executeScript({target:{tabId:r.targetTab,documentIds:[r.documentId]},func:loginForm,args:[r.origin,{username:msg.username,password:msg.password}]});
      if (!result?.result){await setResult(msg.nonce,r,"failed");return fail("Inlogpagina veranderd, formulier niet veilig of al ingevuld.");}
      await setResult(msg.nonce,r,"filled");
      if(!r.fromAgent){
        await chrome.tabs.update(r.targetTab,{active:true});
        if(r.targetWindow!=null)await chrome.windows.update(r.targetWindow,{focused:true}).catch(()=>{});
      }
      return {ok:true};
    } finally { inflight.delete(msg.nonce); }
  })().then(reply,()=>reply(fail("Verzoek gestopt. Open de inlogpagina opnieuw.")));
  return true;
});
chrome.storage.local.setAccessLevel?.({accessLevel:"TRUSTED_CONTEXTS"}).catch(()=>{});
chrome.storage.session.setAccessLevel?.({accessLevel:"TRUSTED_CONTEXTS"}).catch(()=>{});

async function restoreRecognition(){
  const state=await chrome.storage.local.get([knownKey,enabledKey]);
  if(!Array.isArray(state[knownKey]))return;
  // The old extension may not have the explicit enabled flag. Restore only
  // the existing linked origins for which the browser already granted access.
  const patterns=[...new Set((await known()).map(hostPattern).filter(Boolean))];
  let granted=await hasAllHttps();
  for(const p of patterns){if(await chrome.permissions.contains({origins:[p]})){granted=true;break;}}
  if(state[enabledKey]||granted)await enableRecognition();
}
chrome.runtime.onInstalled.addListener(()=>{void serialized(restoreRecognition).catch(()=>{});});
chrome.runtime.onStartup.addListener(()=>{void serialized(restoreRecognition).catch(()=>{});});
// Reconcile after ordinary browser permission changes. Never request a
// permission here. A revocation does not cause a replacement grant.
chrome.permissions.onAdded?.addListener(()=>{void serialized(restoreRecognition).catch(()=>{});});
chrome.permissions.onRemoved?.addListener(()=>{void serialized(restoreRecognition).catch(()=>{});});
