// Served only by Atlas on the SSH loopback. Account data stays in this origin.
(() => {
  "use strict";
  if (location.origin !== "http://127.0.0.1:8787" || parent !== top) return;
  const labels = {
    instagram: "Instagram", facebook: "Facebook", youtube: "YouTube",
    tiktok: "TikTok", zernio: "Zernio",
  };
  const framed = self !== top;
  const channel = location.hash.slice(1) || (framed ? "" : "instagram");
  if (!Object.hasOwn(labels, channel)) return;

  const $ = (selector) => document.querySelector(selector);
  const localCallback = "http://localhost:8787/api/social/tiktok/callback";
  const main = $("main");
  const controls = $("#controls");
  const accounts = $("#accounts");
  const message = $('[role="status"]');
  let initialized = false, owner, connected = false, busy = false, waiting, lastHeight;

  function report(type) {
    if (!owner || !initialized) return;
    const height = Math.ceil(main.getBoundingClientRect().height);
    if (type === "resize" && height === lastHeight) return;
    lastHeight = height;
    parent.postMessage({ type: "harkas:" + (type === "resize" ? "status" : type),
      channel, height, connected }, owner);
  }

  function show(text, error = false) {
    message.textContent = text;
    message.classList.toggle("error", error);
  }

  // Never reflect raw API errors: provider messages can include credentials.
  async function api(path = "", method = "GET", data) {
    const response = await fetch("/api/social" + path, {
      method, cache: "no-store", credentials: "omit", redirect: "error", mode: "same-origin",
      signal: AbortSignal.timeout(30000),
      ...(data && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
    });
    if (!response.ok) throw new Error();
    return response.json();
  }

  async function run(action, failure) {
    if (busy) return;
    busy = true;
    main.inert = true;
    main.setAttribute("aria-busy", "true");
    show("Bezig…");
    try {
      await action();
    } catch {
      show(failure, true);
    } finally {
      main.inert = false;
      main.removeAttribute("aria-busy");
      busy = false;
    }
  }

  function add(host, tag, text, style) {
    const element = document.createElement(tag);
    if (style) element.className = style;
    element.textContent = text;
    host.append(element);
    return element;
  }

  function button(host, label, action, style) {
    const el = add(host, "button", label, style);
    el.type = "button";
    el.onclick = action;
  }

  function form(id, title, action, failure) {
    const holder = title ? add(controls, "details", "") : controls;
    if (title) add(holder, "summary", title);
    const el = document.getElementById(id).content.firstElementChild.cloneNode(true);
    holder.append(el);
    el.onsubmit = (event) => {
      event.preventDefault();
      const values = new FormData(el);
      run(async () => {
        if (await action(values) === false) return show("Wijziging geannuleerd.");
        el.reset();
        await refresh();
      }, failure);
    };
    return el;
  }

  const checkStatus = () => run(() => refresh(), "Atlas is niet bereikbaar. Controleer of Harkas-Accounts.cmd nog openstaat.");

  function confirmChange(question) {
    return new Promise((resolve) => {
      const dialog = add(document.body, "dialog", "");
      dialog.setAttribute("aria-labelledby", "question");
      add(dialog, "p", question).id = "question";
      button(dialog, "Annuleren", () => dialog.close());
      button(dialog, "Bevestigen", () => dialog.close("ok"), "primary");
      dialog.onclose = () => {
        dialog.remove();
        resolve(dialog.returnValue === "ok");
      };
      dialog.showModal();
    });
  }

  function account(id, name, error, platform = channel) {
    const row = add(accounts, "div", "", "row");
    const isMain = id === "main";
    add(row, "strong", (name || labels[channel]) + (isMain ? " · Hoofdaccount" : " · Extra account"));
    if (error) add(row, "span", "Controle nodig", "error");
    if (channel === "facebook" || channel === "youtube") {
      button(row, "Controleren", () => run(async () => {
        await api("/" + channel + "/verify?account=" + id, "POST");
        await refresh("Atlas heeft toegang tot dit account bevestigd.");
      }, "Controle mislukt. Vernieuw de status en controleer de toegangsrechten."));
    }
    button(row, "Ontkoppelen", async () => {
      if (!await confirmChange((name || labels[channel]) + " ontkoppelen van Atlas? Controleer eerst of er nog publicaties voor dit account gepland staan.")) return;
      run(async () => {
        await api("/" + platform + (isMain ? "" : "/accounts/" + id), "DELETE");
        await refresh("Account ontkoppeld.");
      }, "Ontkoppelen niet bevestigd. Vernieuw eerst de status.");
    }, "error");
  }

  function tokenForm() {
    const ig = channel === "instagram";
    const title = connected ? (ig ? "Account toevoegen of token vervangen" : "Pagina of token vervangen") : "";
    const el = form(channel, title, async (values) => {
      const extra = ig && connected && values.has("extra");
      if (connected && !extra && !await confirmChange("De huidige hoofdkoppeling vervangen?")) return false;
      const token = values.get("token").trim();
      await api("/" + channel, "PUT", ig
        ? { token, account_id: values.get("account_id").trim(), new: extra }
        : { token, page_id: values.get("page_id").trim() });
    }, "Koppeling niet bevestigd. Controleer het token, het ID en de publicatierechten.");
    if (ig) el.elements.extra.parentElement.hidden = !connected;
  }

  function awaitLogin() {
    show("Rond de aanmelding af in het andere tabblad. Kom daarna hier terug en vernieuw zo nodig de status.");
    const until = Date.now() + 5 * 60 * 1000;
    clearInterval(waiting);
    if (connected) return;
    let checking = false;
    waiting = setInterval(async () => {
      if (Date.now() > until) return clearInterval(waiting);
      if (busy || checking || document.hidden) return;
      checking = true;
      try {
        const status = await api();
        if (!busy && !connected && linked(status)) await refresh(undefined, status);
      } catch {
        clearInterval(waiting);
        show("Automatisch controleren is gestopt. Vernieuw de status als je klaar bent.", true);
      } finally {
        checking = false;
      }
    }, 5000);
  }

  function googleLogin(extra) {
    // Open synchronously on the click; never give the OAuth page an opener.
    const tab = window.open("about:blank", "_blank");
    if (!tab) return show("Sta pop-ups toe voor deze pagina en probeer het opnieuw.", true);
    tab.opener = null;
    run(async () => {
      try {
        const result = await api("/youtube/login" + (extra ? "?account=new" : ""), "POST");
        const url = new URL(result.url);
        if (url.origin !== "https://accounts.google.com" || url.pathname !== "/o/oauth2/v2/auth" ||
            url.searchParams.get("redirect_uri") !== location.origin + "/api/social/youtube/callback") throw new Error();
        tab.location.replace(url.href);
        awaitLogin();
      } catch {
        tab.close();
        throw new Error();
      }
    }, "Google-aanmelding niet gestart. Controleer de desktop-app en de verbinding.");
  }

  function youtubeForm(info) {
    if (info.app) {
      button(controls, connected ? "Extra kanaal koppelen" : "Inloggen met Google", () => googleLogin(connected), "primary");
      if (connected) button(controls, "Opnieuw inloggen", () => googleLogin(false));
    }
    form(channel, info.app ? "Google-app wijzigen" : "", async (values) => {
      const file = values.get("file");
      if (file.size > 65536) throw new Error();
      const raw = await file.text();
      const app = JSON.parse(raw)?.installed;
      if (!app?.client_id?.endsWith(".apps.googleusercontent.com") || !app.client_secret) throw new Error();
      if (info.app && !await confirmChange("De ingestelde Google-app bijwerken?")) return false;
      await api("/youtube/app", "PUT", { credentials_json: raw });
    }, "Controleer het Google OAuth-bestand voor een desktop-app. Een gekoppeld kanaal kan niet van app wisselen.");
  }

  function tiktokForm(info) {
    const callback = info.redirect_uri || localCallback;
    if (info.app) {
      const login = add(controls, "a", connected ? "Opnieuw inloggen" : "Inloggen met TikTok", "primary link");
      login.href = "/api/social/tiktok/login";
      login.target = "_blank";
      login.rel = "noopener noreferrer";
      login.onclick = awaitLogin;
      if (callback !== localCallback) {
        form("return", "Aanmelding via eigen terugkeeradres afronden", async (values) => {
          const url = new URL(values.get("url").trim());
          const expected = new URL(callback);
          if (url.origin !== expected.origin || url.pathname !== expected.pathname ||
              !url.searchParams.get("code") || !url.searchParams.get("state")) throw new Error();
          await api("/tiktok/code", "POST", { url: url.href });
        }, "Controleer de volledige terugkeerlink of log opnieuw in.");
      }
    }
    const el = form(channel, info.app ? "TikTok-app wijzigen" : "", async (values) => {
      const redirect_uri = values.get("redirect_uri").trim();
      const uri = new URL(redirect_uri);
      if ((redirect_uri !== localCallback && uri.protocol !== "https:") ||
          uri.username || uri.password || uri.hash) throw new Error();
      if (info.app && !await confirmChange("De ingestelde TikTok-app bijwerken?")) return false;
      await api("/tiktok/app", "PUT", {
        client_key: values.get("client_key").trim(), client_secret: values.get("client_secret").trim(), redirect_uri,
      });
    }, "Controleer de TikTok-appgegevens. Gebruik het lokale terugkeeradres of een geregistreerd HTTPS-adres.");
    el.elements.redirect_uri.value = callback;
  }

  function zernioForm() {
    form(channel, connected ? "API-sleutel vervangen" : "", async (values) => {
      if (connected && !await confirmChange("De huidige Zernio-koppeling vervangen?")) return false;
      await api("/zernio", "PUT", { key: values.get("key").trim() });
    }, "Controleer de sleutel en of er precies één actief TikTok-account aan gekoppeld is.");
    if (!connected) return;
    button(controls, "Extra TikTok-accounts zoeken", () => run(async () => {
      const result = await api("/tiktok/zernio-accounts");
      const choices = result.accounts.filter((a) => !a.linked);
      const list = $("#choices") || add(controls, "div", "");
      list.id = "choices";
      list.replaceChildren();
      for (const item of choices) {
        button(list, "@" + item.username + " toevoegen", () => run(async () => {
          await api("/tiktok/zernio-accounts", "POST", { id: item.id });
          await refresh("Extra TikTok-account gekoppeld.");
        }, "Toevoegen mislukt. Controleer het account in Zernio."));
      }
      show(choices.length ? "Kies een extra account." : "Geen extra accounts gevonden.");
    }, "Kan de accounts in Zernio niet ophalen."));
  }

  function linked(status) {
    return (channel === "tiktok" ? status.tiktok.native_connected : status[channel].connected) === true;
  }

  async function refresh(note, data) {
    const status = data || await api();
    const info = status[channel];
    if (typeof info?.connected !== "boolean") throw new Error();
    clearInterval(waiting);
    connected = linked(status);
    controls.replaceChildren();
    accounts.replaceChildren();
    if (connected) account("main", info.name || info.username, info.error);
    const group = channel === "zernio" ? "tiktok" : channel;
    for (const item of status.accounts?.[group] || []) {
      if (item.connected && /^a[0-9a-f]{8}$/.test(item.id)) {
        account(item.id, item.name || item.handle, item.error, group);
      }
    }
    if (channel === "youtube") youtubeForm(info);
    else if (channel === "tiktok") tiktokForm(info);
    else if (channel === "zernio") zernioForm();
    else tokenForm();
    const state = connected ? "Gekoppeld" : "Geen hoofdaccount gekoppeld";
    show(note || (info.app ? state + " · App ingesteld" : state));
    const first = !initialized;
    initialized = true;
    report(first ? "ready" : "status");
  }

  function begin() {
    main.hidden = false;
    $("h2").textContent = labels[channel];
    $("#refresh").onclick = checkStatus;
    checkStatus();
    new ResizeObserver(() => report("resize")).observe(main);
  }

  if (framed) {
    const origins = new Set(["https://www.harkasit.nl", "https://harkasit.nl"]);
    addEventListener("message", (event) => {
      if (owner || event.source !== parent || !origins.has(event.origin)) return;
      if (event.data?.type !== "harkas:open" || event.data.channel !== channel) return;
      owner = event.origin;
      begin();
    });
  } else {
    document.body.className = "standalone";
    $("header").hidden = false;
    for (const [key, name] of Object.entries(labels)) {
      const link = add($("nav"), "a", name);
      link.href = "#" + key;
      if (key === channel) link.setAttribute("aria-current", "page");
    }
    addEventListener("hashchange", () => location.reload());
    begin();
  }
})();
