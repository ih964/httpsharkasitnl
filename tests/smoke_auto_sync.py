"""Disposable browser profile. No actual accounts, credentials or Admin session."""
import argparse, asyncio, json, os, shutil, tempfile
from pathlib import Path
from playwright.async_api import async_playwright
ADMIN="https://admin.example.test"
ID="gfklpaehpogdijpdbgfpbgeoaghkbdki"
OWNER="10000000-0000-4000-8000-000000000001"
OLD="https://old.example.test"
NEW="https://new.example.test:8443"
BRIDGE="""<!doctype html><title>Synthetic sync bridge</title><script>
(async()=>{const p=new URLSearchParams(location.hash.slice(1));const send=m=>chrome.runtime.sendMessage(p.get('extension'),{...m,nonce:p.get('nonce')});
const r=await send({type:'hello'});
if(r?.ok&&r.autoSync&&r.ownerId==='10000000-0000-4000-8000-000000000001'){
 await send({type:'autoSyncResult',ownerId:r.ownerId,origins:['https://new.example.test:8443'],snapshotAt:Date.now()});
}})().catch(()=>{});
</script>"""
EXES={"opera":Path(os.environ["LOCALAPPDATA"])/"Programs/Opera/opera.exe","msedge":Path(os.environ["ProgramFiles(x86)"])/"Microsoft/Edge/Application/msedge.exe","chrome":Path(os.environ["ProgramFiles"])/"Google/Chrome/Application/chrome.exe"}
async def main(name):
  source=Path(__file__).resolve().parents[1]/"browser-extension"
  with tempfile.TemporaryDirectory(prefix="harkas-auto-sync-fixture-") as tmp:
    tmp=Path(tmp);pm=tmp/"pm";shutil.copytree(source,pm)
    m=json.loads((pm/"manifest.json").read_text(encoding="utf-8"))
    m["host_permissions"]=[ADMIN+"/*",OLD+"/*","https://new.example.test/*"]
    m["externally_connectable"]["matches"]=[ADMIN+"/*"]
    (pm/"manifest.json").write_text(json.dumps(m),encoding="utf-8")
    f=pm/"security.js";f.write_text(f.read_text(encoding="utf-8").replace("https://www.harkasit.nl",ADMIN),encoding="utf-8")
    async with async_playwright() as pw:
      args=["--headless=new","--no-first-run","--no-default-browser-check","--disable-background-networking","--disable-gpu","--renderer-process-limit=3"]
      if name=="chrome":args+=["--enable-unsafe-extension-debugging","--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"]
      else:args += [f"--disable-extensions-except={pm}",f"--load-extension={pm}"]
      ctx=await pw.chromium.launch_persistent_context(str(tmp/"profile"),executable_path=str(EXES[name]),headless=True,args=args,ignore_default_args=["--disable-extensions"],timeout=25000)
      try:
        if name=="chrome":
          cdp=await ctx.browser.new_browser_cdp_session();await cdp.send("Extensions.loadUnpacked",{"path":str(pm)});await cdp.detach()
        await ctx.route(ADMIN+"/**",lambda r:r.fulfill(status=200,content_type="text/html",body=BRIDGE if "/admin/password-extension" in r.request.url else "<html><title>Synthetic vault</title></html>"))
        await ctx.route(OLD+"/**",lambda r:r.fulfill(status=200,content_type="text/html",body="<html><title>Fixture site</title></html>"))
        page=ctx.pages[0] if ctx.pages else await ctx.new_page();await page.goto(OLD)
        vault=await ctx.new_page();await vault.goto(ADMIN+"/admin/wachtwoorden")
        for _ in range(75):
          workers=ctx.service_workers
          if any(w.url.endswith("/worker.js") for w in workers):break
          await asyncio.sleep(.2)
        worker=next(w for w in workers if w.url.endswith("/worker.js"))
        await worker.evaluate("async origin=>await chrome.storage.local.set({recognizedOrigins:[origin],recognitionEnabled:true,approvedWorkAgentId:'a'.repeat(32)})",OLD)
        # Exact trusted first-party route, fake owner and non-secret synthetic metadata.
        result=await vault.evaluate("""async ({id,owner,origin})=>await chrome.runtime.sendMessage(id,{type:'adminSync',ownerId:owner,origins:[origin],snapshotAt:Date.now()})""",{"id":ID,"owner":OWNER,"origin":OLD})
        assert result["ok"],result
        assert await worker.evaluate("async()=>!!await chrome.alarms.get('harkas-vault-metadata-sync')")
        await vault.close();await page.bring_to_front()
        before=await worker.evaluate("async()=> (await chrome.tabs.query({active:true})).map(t=>t.id).sort()")
        # Accelerate only the fixture's existing alarm; no real browser/profile is modified.
        await worker.evaluate("""async()=>{const s=(await chrome.storage.local.get('vaultSyncInfoV1')).vaultSyncInfoV1;await chrome.storage.local.set({vaultSyncInfoV1:{...s,lastAttemptAt:0,lastSuccessAt:0}});await chrome.alarms.create('harkas-vault-metadata-sync',{when:Date.now()+1000,periodInMinutes:5});}""")
        outcome=None
        for _ in range(90):
          outcome=await worker.evaluate("""async()=>{const l=await chrome.storage.local.get(['recognizedOrigins','vaultSyncInfoV1','delegatedLoginGrantsV1']);return {origins:l.recognizedOrigins,state:l.vaultSyncInfoV1?.state,grants:(l.delegatedLoginGrantsV1||[]).length,job:!!(await chrome.storage.session.get('vaultSyncJobV1')).vaultSyncJobV1}}""")
          if outcome["origins"]==[NEW] and not outcome["job"]:break
          await asyncio.sleep(.5)
        assert outcome["origins"]==[NEW] and not outcome["job"],outcome
        assert outcome["grants"]==0
        after=await worker.evaluate("async()=> (await chrome.tabs.query({active:true})).map(t=>t.id).sort()")
        assert before==after,"Focus changed"
        print(json.dumps({"browser":name,"periodic_sync":True,"removed_stale_origin":True,"added_new_origin":True,"temporary_tab_closed":True,"no_grants_created":True,"no_focus_change":True,"synthetic_only":True}),flush=True)
      finally:await ctx.close()
if __name__=="__main__":
  p=argparse.ArgumentParser();p.add_argument("browser",choices=EXES);a=p.parse_args();asyncio.run(main(a.browser))
