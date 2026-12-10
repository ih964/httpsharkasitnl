// Isolated UI checks for the real AdminLayout/AdminSidebar, with synthetic auth
// and stub content pages. No business APIs, real accounts, or live writes are used.
// Run: node tests/admin-navigation-browser.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import react from "@vitejs/plugin-react-swc";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const localRequire = createRequire(import.meta.url);
let playwright;
try {
  playwright = localRequire("playwright");
} catch {
  assert.ok(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, "Install Playwright or provide CODEX_PRIMARY_RUNTIME_NODE_MODULES");
  playwright = createRequire(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, "playwright/package.json"))("playwright");
}
let chromiumRuntime;
if (process.env.HARKAS_CHROMIUM_PACKAGE_ROOT) {
  const runtime = createRequire(path.join(process.env.HARKAS_CHROMIUM_PACKAGE_ROOT, "package.json"))("@sparticuz/chromium");
  chromiumRuntime = runtime.default || runtime;
}
const executablePath = process.env.HARKAS_CHROMIUM_PATH || (chromiumRuntime ? await chromiumRuntime.executablePath() : existsSync("/usr/lib/chromium/chromium") ? "/usr/bin/chromium" : undefined);
const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "harkas-navigation-ui-"));
const screenshotRoot = path.join(root, "test-results", "admin-navigation");
const authFile = path.join(fixtureRoot, "auth.tsx");
const entryFile = path.join(fixtureRoot, "entry.tsx");
const adminA = "11111111-1111-4111-8111-111111111111";
const adminB = "22222222-2222-4222-8222-222222222222";
const expectedRoutes = [
  ["Dashboard", "/admin"],
  ["Documenten", "/admin/documenten"],
  ["Word-editor", "/admin/word-editor"],
  ["PDF-editor", "/admin/pdf-editor"],
  ["Demo’s", "/admin/demos"],
  ["Facturen", "/admin/invoices"],
  ["Offertes", "/admin/offertes"],
  ["Factuur Maker", "/admin/factuur-maker"],
  ["Klanten", "/admin/customers"],
  ["Supporttickets", "/admin/tickets"],
  ["Mail & Hosting", "/admin/snelle-toegang"],
  ["Domeinen", "/admin/domeinen"],
  ["Uren", "/admin/uren"],
  ["Wachtwoorden", "/admin/wachtwoorden"],
  ["Tankprijzen", "/admin/tankprijzen"],
  ["Parkeren", "/admin/parkeren"],
  ["BTW overzicht", "/admin/btw-overzicht"],
  ["Gebruikers", "/admin/gebruikers"],
  ["Instellingen", "/admin/settings"],
];
const groups = ["Administratie", "Klanten & support", "Documenten", "Websites & IT", "Onderweg"];
const pageErrors = [];
const externalRequests = [];
const failedChecks = [];
let server, browser, context, page, origin;

await writeFile(authFile, `
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
const FixtureAuth = createContext(null);
export function FixtureAuthProvider({ children }) {
  const [mode, setMode] = useState(() => sessionStorage.getItem("navigation-fixture-mode") || "admin-a");
  const id = mode === "admin-b" ? ${JSON.stringify(adminB)} : ${JSON.stringify(adminA)};
  const isAdmin = mode !== "restricted-a";
  const modules = useMemo(() => isAdmin ? [] : ["invoices", "customers"], [isAdmin]);
  const user = useMemo(() => ({ id, email: "navigation-fixture@example.invalid", user_metadata: { full_name: "Testgebruiker" } }), [id]);
  const canAccess = useCallback((module) => isAdmin || modules.includes(module), [isAdmin, modules]);
  const signOut = useCallback(async () => {}, []);
  useEffect(() => {
    window.__navigationFixtureUser = mode;
    window.__switchNavigationFixtureUser = (next) => {
      sessionStorage.setItem("navigation-fixture-mode", next);
      setMode(next);
    };
  }, [mode]);
  const value = useMemo(() => ({ user, session: { user, access_token: "synthetic-test-token" }, isAdmin, modules, hasAccess: true, isLoading: false, canAccess, signOut }), [user, isAdmin, modules, canAccess, signOut]);
  return <FixtureAuth.Provider value={value}>{children}</FixtureAuth.Provider>;
}
export const useAuth = () => useContext(FixtureAuth);
`);

await writeFile(entryFile, `
import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { FixtureAuthProvider } from ${JSON.stringify(authFile)};
import AdminLayout from ${JSON.stringify(path.join(root, "src/components/admin/AdminLayout.tsx"))};
import { getNavigationStorageKey } from ${JSON.stringify(path.join(root, "src/components/admin/admin-navigation.ts"))};
import ${JSON.stringify(path.join(root, "src/index.css"))};
window.__navigationFixtureStorageKey = getNavigationStorageKey;
function FixturePage() {
  const location = useLocation();
  return <section className="space-y-3 p-4" data-testid="fixture-page"><h1 className="text-2xl font-semibold">Navigatieproef</h1><p>Alleen synthetische testinhoud.</p><output data-testid="fixture-route">{location.pathname + location.search}</output></section>;
}
createRoot(document.getElementById("root")).render(<React.StrictMode><FixtureAuthProvider><BrowserRouter><Routes><Route path="/admin" element={<AdminLayout />}><Route index element={<FixturePage />} /><Route path="*" element={<FixturePage />} /></Route></Routes></BrowserRouter></FixtureAuthProvider></React.StrictMode>);
`);

const html = `<!doctype html><html lang="nl"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>Harkas navigatieproef</title></head><body><div id="root"></div><script type="module" src="/@fs/${entryFile}"></script></body></html>`;

const search = () => page.getByRole("textbox", { name: "Zoeken in menu", exact: true });
const sidebar = () => page.locator('[data-sidebar="sidebar"]').filter({ visible: true });
const navigation = () => sidebar().getByRole("navigation", { name: "Hoofdnavigatie", exact: true });
const groupButton = (name) => sidebar().getByRole("button", { name, exact: true });
const waitForRoute = async (route) => {
  await page.waitForFunction((expected) => document.querySelector('[data-testid="fixture-route"]')?.textContent === expected, route);
};
const getPrefs = async (id = adminA) => page.evaluate((userId) => JSON.parse(localStorage.getItem(window.__navigationFixtureStorageKey(userId)) || "null"), id);
const waitForPrefs = async (condition, arg = null) => page.waitForFunction(({ source, id, arg }) => {
  const value = JSON.parse(localStorage.getItem(window.__navigationFixtureStorageKey(id)) || "null");
  return value && new Function("prefs", "arg", `return (${source})(prefs, arg)`)(value, arg);
}, { source: condition.toString(), id: adminA, arg });

async function check(name, run) {
  try {
    await run();
    console.log(`PASS ${name}`);
  } catch (error) {
    failedChecks.push(name);
    try { await page.screenshot({ path: path.join(screenshotRoot, "failure.png"), fullPage: true }); } catch {}
    throw new Error(`${name}: ${error.message}`, { cause: error });
  }
}

async function clearSearch() {
  if (await search().count()) await search().fill("");
}

async function findLink(title, route) {
  await search().fill(title);
  const link = navigation().getByRole("region", { name: "Zoekresultaten", exact: true }).locator(`a[href="${route}"]`).first();
  await link.waitFor({ state: "visible" });
  return link;
}

async function switchUser(mode) {
  await page.evaluate((next) => window.__switchNavigationFixtureUser(next), mode);
  await page.waitForFunction((expected) => window.__navigationFixtureUser === expected, mode);
}

try {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: path.join(fixtureRoot, ".vite"),
    clearScreen: false,
    logLevel: "warn",
    plugins: [
      react(),
      { name: "navigation-fixture-html", configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (!req.headers.accept?.includes("text/html")) return next();
          try {
            const transformed = await vite.transformIndexHtml(req.url || "/admin", html);
            res.setHeader("Content-Type", "text/html");
            res.end(transformed);
          } catch (error) { next(error); }
        });
      } },
    ],
    resolve: {
      alias: [{ find: "@/contexts/AuthContext", replacement: authFile }, { find: "@", replacement: path.join(root, "src") }],
      dedupe: ["react", "react-dom", "react-router-dom", "framer-motion"],
    },
    optimizeDeps: { entries: [entryFile] },
    server: { host: "127.0.0.1", port: 5179, strictPort: true, fs: { allow: [root, fixtureRoot] } },
  });
  await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  await mkdir(screenshotRoot, { recursive: true });
  browser = await playwright.chromium.launch({ headless: true, executablePath, args: chromiumRuntime?.args });
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith("/api/")) {
      externalRequests.push({ url: url.origin + url.pathname, method: route.request().method() });
      return route.abort();
    }
    return route.continue();
  });
  page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(origin + "/admin");
  await search().waitFor({ state: "visible" });

  await check("all 19 original destinations remain searchable", async () => {
    for (const [title, route] of expectedRoutes) {
      const link = await findLink(title, route);
      assert.equal(await link.getAttribute("href"), route);
    }
    await clearSearch();
  });

  await check("five accessible groups toggle by keyboard and mouse", async () => {
    for (const name of groups) {
      const button = groupButton(name);
      await button.waitFor({ state: "visible" });
      const initial = await button.getAttribute("aria-expanded");
      assert.ok(["true", "false"].includes(initial), `${name}: missing aria-expanded`);
      await button.focus();
      await page.keyboard.press("Enter");
      await button.and(page.locator(`[aria-expanded="${initial === "true" ? "false" : "true"}"]`)).waitFor();
      await button.click();
      assert.equal(await button.getAttribute("aria-expanded"), initial);
    }
  });

  await check("search supports mixed case, no results and clear", async () => {
    await search().fill("pDf");
    await sidebar().getByRole("link", { name: "PDF-editor", exact: true }).waitFor({ state: "visible" });
    await search().fill("zzzx-no-such-menu-item");
    assert.equal(await navigation().locator('a[href^="/admin/"]').count(), 0, "search hides unmatched destinations");
    await page.getByText(/Geen (resultaten|onderdelen|menu-items)/i).first().waitFor();
    await clearSearch();
    await groupButton("Administratie").waitFor();
  });

  await check("favorite changes persist without navigation and stay per user", async () => {
    await findLink("Offertes", "/admin/offertes");
    await page.getByRole("button", { name: "Offertes vastzetten", exact: true }).first().click();
    await waitForPrefs((prefs) => prefs.favorites.includes("quotes"));
    await waitForRoute("/admin");
    await page.reload();
    await findLink("Offertes", "/admin/offertes");
    await page.getByRole("button", { name: "Offertes losmaken", exact: true }).first().waitFor();
    await clearSearch();
    await switchUser("admin-b");
    await findLink("Offertes", "/admin/offertes");
    await page.getByRole("button", { name: "Offertes vastzetten", exact: true }).first().waitFor();
    const bPrefs = await getPrefs(adminB);
    assert.ok(!bPrefs || !bPrefs.favorites.includes("quotes"));
    await clearSearch();
    await switchUser("admin-a");
    await findLink("Offertes", "/admin/offertes");
    await page.getByRole("button", { name: "Offertes losmaken", exact: true }).first().waitFor();
    await clearSearch();
  });

  await check("deep links reveal active group and recent entries deduplicate", async () => {
    await page.goto(origin + "/admin/snelle-toegang?mailbox=info");
    await search().waitFor();
    assert.equal(await groupButton("Websites & IT").getAttribute("aria-expanded"), "true");
    await sidebar().locator('a[href="/admin/snelle-toegang"][aria-current="page"]').first().waitFor();
    for (const [title, route] of [["Facturen", "/admin/invoices"], ["Klanten", "/admin/customers"], ["Facturen", "/admin/invoices"]]) {
      await (await findLink(title, route)).click();
      await waitForRoute(route);
      await clearSearch();
    }
    await waitForPrefs((prefs) => prefs.recent[0] === "invoices");
    const prefs = await getPrefs();
    assert.equal(prefs.recent.filter((id) => id === "invoices").length, 1);
    assert.ok(prefs.recent.length <= 4);
    assert.equal(await groupButton("Administratie").getAttribute("aria-expanded"), "true");
  });

  await check("category order changes by controls and drag, then survives reload", async () => {
    await clearSearch();
    await page.getByRole("button", { name: "Menu aanpassen", exact: true }).click();
    await page.getByRole("button", { name: "Onderweg omhoog", exact: true }).click();
    await waitForPrefs((prefs) => prefs.groupOrder.indexOf("onderweg") === 3);
    await page.getByRole("button", { name: "Onderweg omlaag", exact: true }).click();
    await waitForPrefs((prefs) => prefs.groupOrder.indexOf("onderweg") === 4);
    await sidebar().locator('[data-navigation-group="onderweg"]').dragTo(sidebar().locator('[data-navigation-group="administratie"]'));
    await waitForPrefs((prefs) => prefs.groupOrder[0] === "onderweg");
    await page.getByRole("button", { name: "Menu aanpassen afronden", exact: true }).click();
    await page.reload();
    await search().waitFor();
    assert.equal(await sidebar().locator("[data-navigation-group]").first().getAttribute("data-navigation-group"), "onderweg");
  });

  await check("keyboard shortcut focuses search and Enter opens a unique result", async () => {
    await page.getByTestId("fixture-page").click();
    await page.keyboard.press("Control+k");
    assert.ok(await search().evaluate((element) => element === document.activeElement));
    await search().fill("Word-editor");
    await search().press("Enter");
    await waitForRoute("/admin/word-editor");
    await search().fill("unfinished search");
    await search().press("Escape");
    assert.equal(await search().inputValue(), "");
  });

  await check("desktop compact state persists and group icon expands it", async () => {
    await page.getByRole("button", { name: "Menu aanpassen", exact: true }).click();
    await page.getByRole("button", { name: "Menu inklappen", exact: true }).first().click();
    assert.equal(await groupButton("Documenten").isDisabled(), false, "compact group must remain usable after customization");
    await waitForPrefs((prefs) => prefs.collapsed === true);
    await page.reload();
    await page.getByRole("button", { name: "Menu uitklappen", exact: true }).first().waitFor();
    await groupButton("Documenten").click();
    await search().waitFor({ state: "visible" });
    assert.equal(await groupButton("Documenten").getAttribute("aria-expanded"), "true");
    await waitForPrefs((prefs) => prefs.collapsed === false);
  });

  await check("mobile uses full labels even after desktop collapse and closes on selection", async () => {
    await page.getByRole("button", { name: "Menu inklappen", exact: true }).first().click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu openen", exact: true }).click();
    await search().waitFor({ state: "visible" });
    await groupButton("Administratie").waitFor({ state: "visible" });
    await clearSearch();
    await page.screenshot({ path: path.join(screenshotRoot, "mobile.png"), fullPage: true, animations: "disabled" });
    await (await findLink("Klanten", "/admin/customers")).click();
    await waitForRoute("/admin/customers");
    await search().waitFor({ state: "hidden" });
    assert.ok(await page.getByRole("button", { name: "Menu openen", exact: true }).evaluate((element) => element === document.activeElement), "route selection restores focus to menu trigger");
    await page.getByRole("button", { name: "Menu openen", exact: true }).click();
    await search().waitFor();
    await search().fill("factuur");
    await search().press("Escape");
    assert.ok(await search().isVisible(), "first Escape clears search without closing mobile drawer");
    assert.equal(await search().inputValue(), "");
    await page.keyboard.press("Escape");
    await search().waitFor({ state: "hidden" });
    assert.ok(await page.getByRole("button", { name: "Menu openen", exact: true }).evaluate((element) => element === document.activeElement), "Escape restores focus to menu trigger");
    await page.getByRole("button", { name: "Menu openen", exact: true }).click();
    await page.getByRole("button", { name: "Menu sluiten", exact: true }).click();
    await search().waitFor({ state: "hidden" });
    assert.ok(await page.getByRole("button", { name: "Menu openen", exact: true }).evaluate((element) => element === document.activeElement), "close button restores focus to menu trigger");
    for (const width of [360, 390, 767]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `horizontal overflow at ${width}px`);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: "Menu uitklappen", exact: true }).first().click();
    await search().waitFor();
  });

  await check("saved shortcuts and search never expose unauthorized modules", async () => {
    await findLink("Documenten", "/admin/documenten");
    const pin = page.getByRole("button", { name: "Documenten vastzetten", exact: true }).first();
    if (await pin.count()) await pin.click();
    await clearSearch();
    await switchUser("restricted-a");
    await search().waitFor();
    for (const forbidden of ["Documenten", "Wachtwoorden", "Instellingen", "Gebruikers"]) {
      await search().fill(forbidden);
      assert.equal(await navigation().locator('a[href^="/admin/"]').count(), 0, `${forbidden} must not appear through search or shortcuts`);
    }
    await clearSearch();
    for (const name of ["Documenten", "Websites & IT", "Onderweg"]) assert.equal(await groupButton(name).count(), 0, `empty restricted group ${name}`);
    await findLink("Facturen", "/admin/invoices");
    await findLink("Klanten", "/admin/customers");
    await clearSearch();
    for (const href of await sidebar().locator("a[href]").evaluateAll((els) => els.map((el) => el.getAttribute("href")))) {
      assert.ok(["/admin/invoices", "/admin/customers"].includes(href), `unauthorized destination ${href}`);
    }
    await switchUser("admin-a");
    await search().waitFor();
  });

  await check("malformed stored preferences recover safely", async () => {
    await page.evaluate((id) => localStorage.setItem(window.__navigationFixtureStorageKey(id), "{invalid-json"), adminA);
    await page.reload();
    await search().waitFor({ state: "visible" });
    for (const name of groups) await groupButton(name).waitFor();
    await waitForPrefs((prefs) => prefs.version === 1 && Array.isArray(prefs.favorites));
    assert.deepEqual((await getPrefs()).favorites, ["mail", "passwords", "tickets"]);
  });

  await check("a seventh favorite is refused with visible feedback", async () => {
    for (const [title, route] of [["Facturen", "/admin/invoices"], ["Offertes", "/admin/offertes"], ["Documenten", "/admin/documenten"]]) {
      await findLink(title, route);
      await page.getByRole("button", { name: `${title} vastzetten`, exact: true }).first().click();
    }
    await waitForPrefs((prefs) => prefs.favorites.length === 6);
    await findLink("Domeinen", "/admin/domeinen");
    await page.getByRole("button", { name: "Domeinen vastzetten", exact: true }).first().click();
    await page.getByRole("status").filter({ hasText: /maximaal zes favorieten/i }).filter({ visible: true }).waitFor();
    assert.equal((await getPrefs()).favorites.length, 6);
    assert.ok(!(await getPrefs()).favorites.includes("domains"));
    await clearSearch();
  });

  await check("two tabs converge without storage write loops or cross-user changes", async () => {
    const second = await context.newPage();
    second.on("pageerror", (error) => pageErrors.push(error.message));
    await second.goto(page.url());
    await second.getByRole("textbox", { name: "Zoeken in menu", exact: true }).waitFor();
    for (const current of [page, second]) await current.evaluate(() => {
      window.__navigationStorageEvents = 0;
      window.addEventListener("storage", () => { window.__navigationStorageEvents++; });
    });
    await Promise.all([
      groupButton("Administratie").click(),
      second.getByRole("navigation", { name: "Hoofdnavigatie", exact: true }).getByRole("button", { name: "Documenten", exact: true }).click(),
    ]);
    await page.waitForTimeout(300);
    const initialCounts = await Promise.all([page, second].map((current) => current.evaluate(() => window.__navigationStorageEvents)));
    await page.waitForTimeout(300);
    const finalCounts = await Promise.all([page, second].map((current) => current.evaluate(() => window.__navigationStorageEvents)));
    assert.deepEqual(finalCounts, initialCounts, "storage events settle without repeated echo writes");
    assert.ok(finalCounts.every((count) => count < 10));
    for (const name of groups) {
      assert.equal(await groupButton(name).getAttribute("aria-expanded"), await second.getByRole("navigation", { name: "Hoofdnavigatie", exact: true }).getByRole("button", { name, exact: true }).getAttribute("aria-expanded"), `${name}: tabs converge to the same current preferences`);
    }
    const favoriteText = await navigation().getByRole("region", { name: "Favorieten", exact: true }).innerText();
    await second.evaluate((id) => localStorage.setItem(window.__navigationFixtureStorageKey(id), JSON.stringify({ version: 1, favorites: [] })), adminB);
    await page.waitForTimeout(100);
    assert.equal(await navigation().getByRole("region", { name: "Favorieten", exact: true }).innerText(), favoriteText, "another account's storage event does not change current shortcuts");
    await second.close();
  });

  await check("sidebar remains scrollable at short heights and fits dark mode", async () => {
    await page.setViewportSize({ width: 1280, height: 500 });
    for (const name of groups) {
      const button = groupButton(name);
      if (await button.getAttribute("aria-expanded") !== "true") await button.click();
    }
    await sidebar().getByRole("link", { name: "Instellingen", exact: true }).scrollIntoViewIfNeeded();
    await sidebar().getByRole("button", { name: /Uitloggen/i }).scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: "Menu aanpassen", exact: true }).click();
    await page.getByRole("button", { name: "Standaard herstellen", exact: true }).click();
    assert.equal(await page.getByText(/Je kunt maximaal zes favorieten vastzetten/).count(), 0, "restoring defaults clears stale favorite-limit feedback");
    await groupButton("Klanten & support").click();
    await sidebar().locator('[data-sidebar="content"]').evaluate((element) => { element.scrollTop = 0; });
    await page.screenshot({ path: path.join(screenshotRoot, "desktop.png"), fullPage: true, animations: "disabled" });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.screenshot({ path: path.join(screenshotRoot, "desktop-dark.png"), fullPage: true, animations: "disabled" });
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu openen", exact: true }).click();
    await search().waitFor();
    await page.screenshot({ path: path.join(screenshotRoot, "mobile.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "Menu sluiten", exact: true }).click();
    await page.setViewportSize({ width: 1440, height: 1000 });
  });

  await check("unavailable localStorage keeps session navigation usable", async () => {
    await page.addInitScript(() => {
      const originalSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === window.localStorage) throw new DOMException("Synthetic storage quota failure", "QuotaExceededError");
        return originalSet.call(this, key, value);
      };
    });
    await page.reload();
    await search().waitFor();
    await page.getByText("Menuvoorkeuren zijn alleen voor deze sessie beschikbaar.", { exact: true }).waitFor();
    await findLink("Mail & Hosting", "/admin/snelle-toegang");
    await page.getByRole("button", { name: "Mail & Hosting losmaken", exact: true }).first().click();
    await page.getByRole("button", { name: "Mail & Hosting vastzetten", exact: true }).first().waitFor();
    await (await findLink("Klanten", "/admin/customers")).click();
    await waitForRoute("/admin/customers");
  });

  assert.deepEqual(pageErrors, [], "no runtime JavaScript exceptions");
  assert.equal(externalRequests.filter((request) => request.method !== "GET").length, 0, "no attempted external/API writes");
  console.log("ALL ADMIN NAVIGATION CHECKS PASSED. Real UI components; synthetic auth and pages; no live data or writes.");
} finally {
  await browser?.close();
  await server?.close();
  await rm(fixtureRoot, { recursive: true, force: true });
}
