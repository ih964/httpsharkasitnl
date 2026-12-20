"""Run from the repository root with Python Playwright, Chromium and npm ci.
All network requests are intercepted. No real accounts, SSH or login required.
"""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect

ADMIN = "https://www.harkasit.nl"
ATLAS = "http://127.0.0.1:8787"
ASSETS = Path("ops/atlas/dashboard")
NAMES = ["instagram", "facebook", "tiktok", "youtube", "zernio"]
SECRET = "dummy-private-credential"
BUNDLE = """
const esbuild = require("esbuild")
esbuild.buildSync({
  stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
    import {createRoot} from "react-dom/client"
    import AdminClips from "./src/pages/admin/AdminClips"
    createRoot(document.querySelector("main")).render(<AdminClips/>)
  ` },
  alias: { "@/integrations/supabase/client": process.argv[1] + "/mock.js" },
  bundle: true, jsx: "automatic", outfile: process.argv[1] + "/ui.js"
})
"""
MOCK = """
export const portalSupabase = {rpc: async (_, {op}) => {
  if (op !== "status") throw Error("Unexpected RPC")
  return {data:{online:true, jobs:[], data:{channels:window.flags, campaigns:[]}}}
}}
"""
PAGE = """
<link rel="stylesheet" href="/ui.css">
<style>* { box-sizing:border-box } body { margin:0; font:14px system-ui }</style>
<main></main><script>window.flags={instagram:false,facebook:false,youtube:false,tiktok:true}</script>
<script src="/ui.js"></script>
"""


def test_ui(browser, bundle):
    state = {key: {"connected": False} for key in NAMES}
    state["tiktok"].update(native_connected=False, connected=True)
    state["zernio"]["connected"] = True
    state["accounts"] = {}
    actions, unexpected, errors = [], [], []

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        path = url.path
        if req.url.startswith(ADMIN + "/") or req.url.startswith("https://unrelated.invalid/"):
            if path in ("/ui.js", "/ui.css"):
                return route.fulfill(path=bundle / path[1:])
            if path == "/embed":
                return route.fulfill(content_type="text/html", body=f"""
                  <iframe src="{ATLAS}/studio-assets/harkas-accounts.html#facebook"
                  onload="this.contentWindow.postMessage({{type:'harkas:open',channel:'facebook'}},'{ATLAS}')"></iframe>""")
            if path == "/admin/ai-clips":
                return route.fulfill(content_type="text/html", body=PAGE)
        if req.url.startswith(ATLAS + "/"):
            if path.startswith("/studio-assets/harkas-accounts.") and path.split(".")[-1] in ("html", "js", "css"):
                return route.fulfill(path=ASSETS / Path(path).name)
            if path == "/api/social" and req.method == "GET":
                return route.fulfill(json=state)
            if path.startswith("/api/social/"):
                key = path.split("/")[3]
                if key not in NAMES or SECRET in req.url:
                    unexpected.append(path)
                    return route.abort()
                data = req.post_data_json if req.post_data else None
                actions.append((req.method, path, data))
                if req.method in ("PUT", "DELETE", "POST") and req.headers.get("origin", ATLAS) != ATLAS:
                    errors.append("Unexpected origin " + req.headers["origin"])
                if req.method == "DELETE":
                    state[key]["connected"] = False
                elif path.endswith("/app"):
                    state[key]["app"] = True
                elif path.endswith("/login"):
                    return route.fulfill(json={"url": "https://unrelated.invalid/forbidden"})
                elif req.method == "PUT":
                    if data.get("page_id") == "12345":
                        return route.fulfill(status=400, json={"detail": SECRET})
                    state[key].update(connected=True, name="Test <script>")
                return route.fulfill(json={"ok": True})
        unexpected.append(path)
        route.abort()

    ctx = browser.new_context(viewport={"width": 1180, "height": 900}, service_workers="block")
    ctx.route("**/*", intercept)
    page = ctx.new_page()
    page.set_default_timeout(4000)
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.add_init_script("""window.messages=[];addEventListener('message',e=>messages.push(e.data))""")
    page.goto(ADMIN + "/admin/ai-clips#publicatie")
    card = lambda k: page.locator(f'[data-channel="{k}"]')
    expect(card("tiktok")).to_contain_text("Status onbekend")
    frame = page.frame_locator("iframe")

    def select(key):
        card(key).locator("button").click()
        expect(frame.locator("main")).to_be_visible()
        expect(frame.locator("h2")).to_have_text(key, ignore_case=True)

    select("instagram")
    frame.locator("[name=token]").fill(SECRET)
    frame.get_by_text("Instagram koppelen", exact=True).click()
    expect(card("instagram")).to_contain_text("Gekoppeld")
    assert actions[-1] == ("PUT", "/api/social/instagram", {"token": SECRET, "account_id": "", "new": False})
    expect(frame.locator("#accounts")).to_contain_text("Test <script>")
    frame.get_by_text("Ontkoppelen", exact=True).click()
    frame.get_by_text("Annuleren", exact=True).click()
    assert len(actions) == 1
    frame.get_by_text("Ontkoppelen", exact=True).click()
    frame.get_by_text("Bevestigen", exact=True).click()
    expect(card("instagram")).to_contain_text("Niet gekoppeld")
    assert actions[-1] == ("DELETE", "/api/social/instagram", None)

    select("facebook")
    frame.locator("[name=page_id]").fill("12345")
    frame.locator("[name=token]").fill(SECRET)
    frame.get_by_text("Facebook koppelen", exact=True).click()
    expect(frame.locator('[role=status]')).to_contain_text("niet bevestigd")
    expect(frame.locator("body")).not_to_contain_text(SECRET)
    frame.locator("[name=page_id]").fill("67890")
    frame.get_by_text("Facebook koppelen", exact=True).click()
    frame.get_by_text("Controleren", exact=True).click()
    expect(frame.locator('[role=status]')).to_contain_text("toegang")
    assert actions[-1][1] == "/api/social/facebook/verify"

    select("youtube")
    file = {"installed": {"client_id": "test.apps.googleusercontent.com", "client_secret": SECRET}}
    frame.locator("input").set_input_files({
        "name": "desktop.json", "mimeType": "application/json", "buffer": json.dumps(file).encode()
    })
    frame.get_by_text("Google-app opslaan").click()
    frame.get_by_text("Inloggen met Google").click()
    expect(frame.locator('[role=status]')).to_contain_text("niet gestart")
    assert actions[-1][1] == "/api/social/youtube/login"

    page.set_viewport_size({"width": 360, "height": 780})
    select("tiktok")
    frame.locator("[name=client_key]").fill("key")
    frame.locator("[name=client_secret]").fill(SECRET)
    frame.get_by_text("TikTok-app opslaan").click()
    expect(frame.get_by_text("Inloggen met TikTok")).to_have_attribute("href", "/api/social/tiktok/login")
    expect(card("tiktok")).to_contain_text("Niet gekoppeld")
    assert actions[-1][2]["redirect_uri"] == "http://localhost:8787/api/social/tiktok/callback"
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    select("zernio")
    expect(card("zernio")).to_contain_text("Gekoppeld")
    messages = page.evaluate("messages")
    assert messages and all(set(m) == {"type", "channel", "height", "connected"} for m in messages)
    assert SECRET not in json.dumps(messages)
    page.goto("https://unrelated.invalid/embed")
    expect(frame.locator("main")).to_be_hidden()
    page.goto(ATLAS + "/studio-assets/harkas-accounts.html#facebook")
    expect(page.locator("main")).to_be_visible()
    expect(page.locator("h2")).to_have_text("Facebook")
    assert not errors, errors
    assert not unexpected, unexpected
    ctx.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        directory = Path(tmp)
        (directory / "mock.js").write_text(MOCK)
        subprocess.run(["node", "-e", BUNDLE, tmp], check=True)
        chromium = pw.chromium.launch(executable_path=shutil.which("chromium"))
        test_ui(chromium, directory)
        chromium.close()
        print("Accountbeheer geslaagd met gesimuleerde Atlas en Harkas Admin.")
