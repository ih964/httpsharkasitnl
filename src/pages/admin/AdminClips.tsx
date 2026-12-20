import { useCallback, useEffect, useRef, useState } from "react";
import { portalSupabase } from "@/integrations/supabase/client";
import ClipsAccounts from "./ClipsAccounts";
import "./AdminClips.css";

const tabs = [
  "Overzicht",
  "Campagnes",
  "Studio",
  "Publicatie",
  "Inkomsten",
  "Opdrachten",
  "Server",
];
const money = (n: number) =>
  new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" }).format(
    (n || 0) / 100,
  );
const date = (v: string) =>
  v ? new Date(v).toLocaleString("nl-NL") : "Nog geen contact";
const atTime = (seconds: number) => seconds ? date(new Date(seconds*1000).toISOString()) : "Nog niet gemeten";
const providerName: Record<string,string> = {cliparmy:"Clip Army", cliphub:"ClipHub", clippers:"Clippers.nl"};
const names: Record<string, string> = {
  status: "Verbinding testen",
  preview: "Video ophalen",
  intake: "Campagnecontrole",
  manual: "Registratie van plaatsing",
  submission: "Inzendstatus",
  create: "Nieuwe campagne",
  brief: "Briefing inlezen",
  confirm: "Regels bevestigen",
  destinations: "Kanalen kiezen",
  source: "Bron ophalen",
  generate: "Monteren",
  pauze: "Pauzeren",
  hervat: "Hervatten",
  stop: "Stoppen",
  opnieuw_mislukt: "Opnieuw proberen",
  edit: "Montage aanpassen",
  check: "Controleren",
  caption: "Beschrijving opslaan",
  approve: "Goedkeuren",
  schedule: "Inplannen",
  metrics: "Views opslaan",
  backup: "Databaseback-up",
  plan: "AI-advies",
  mode: "Automatisering",
};
async function rpc(op: string, p: object = {}) {
  const { data, error } = await portalSupabase.rpc("clips_admin", { op, p });
  if (error) throw new Error(error.message);
  return data;
}
function nativeChannels(channels: Record<string, boolean> = {}) {
  // Een oudere bridge telt ook Zernio mee bij TikTok.
  if (channels.tiktok && typeof channels.zernio !== "boolean") {
    return { ...channels, tiktok: undefined };
  }
  return channels;
}
function Stats({ items }: { items: [string, string | number][] }) {
  return (
    <div className="ac-stats">
      {items.map(([name, value]) => (
        <div key={name}>
          <small>{name}</small>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}
function StudioVideo({clip,cid,online,jobs}:{clip:any,cid:string,online:boolean,jobs:any[]}) {
  const box=useRef<HTMLDivElement>(null);
  const [visible,show]=useState(false),[url,setUrl]=useState(""),[error,fail]=useState(""),[attempt,retry]=useState(0);
  const [waiting,setWaiting]=useState(""),[progress,report]=useState("");
  const id=clip.id, updated=clip.updated;
  const job=jobs.find(j=>j.id===waiting);
  const cached=jobs.find(j=>j.action==="preview" && j.state==="klaar" && j.result?.clip===id && j.result?.cidPreview===cid && j.result?.updated===updated && Date.now()-Date.parse(j.created)<20*60000);
  useEffect(()=>{
    if(typeof IntersectionObserver==="undefined") {show(true);return}
    const obs=new IntersectionObserver(entries=>show(entries.some(x=>x.isIntersecting)));
    if(box.current) obs.observe(box.current);
    return ()=>obs.disconnect();
  },[]);
  useEffect(()=>{
    if(!visible||!online||url||waiting||error) return;
    let alive=true;
    const timer=setTimeout(async()=>{
      try{
        const key=(!attempt && cached?.id) || await rpc("submit",{action:"preview",args:{cid,id,updated}});
        if(alive)setWaiting(key);
      }catch(e:any){if(alive)fail(e.message)}
    },160);
    return ()=>{alive=false;clearTimeout(timer)};
  },[visible,online,url,waiting,error,attempt,cid,id,updated,cached?.id]);
  useEffect(()=>{
    if(!waiting||url||error)return;
    let alive=true;
    const timer=setTimeout(()=>{if(alive)fail("Laden duurt te lang.")},300000);
    async function read(){
      if(!job || ["wacht","bezig"].includes(job.state))return;
      try{
        if(job.state!=="klaar")throw new Error(job.result?.message||job.state);
        const chunks:ArrayBuffer[]=[];
        for(let i=0;i<job.result.parts;i++){
          const part=await rpc("part",{id:waiting,idx:i});
          if(!alive)return;
          if(!part)throw new Error("Voorbeeld verlopen.");
          chunks.push(Uint8Array.from(atob(part),x=>x.charCodeAt(0)).buffer as ArrayBuffer);
          report(Math.round((i+1)*100/job.result.parts)+"%");
        }
        const blob=new Blob(chunks,{type:"video/mp4"});
        if(blob.size!==job.result.size)throw new Error("Onvolledige video");
        if(alive)setUrl(URL.createObjectURL(blob));
      }catch(e:any){if(alive)fail(e.message)}
    }
    void read();
    return ()=>{alive=false;clearTimeout(timer)};
  },[waiting,job?.state,url,error]);
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url)},[url]);
  return <div ref={box} className="ac-player">{error ? <><p role="alert">{error}</p><button type="button" onClick={()=>{fail("");setUrl("");setWaiting("");report("");retry(x=>x+1)}}>Opnieuw laden</button></> :
    url ? <><video controls playsInline preload="auto" src={url} onError={()=>fail("Video kan niet afspelen.")}/><a href={url} download={"Atlas-"+id+".mp4"}>Download MP4</a></> :
    <div role="status" className="ac-loading">{online?"Video laden… "+progress:"Wachten op de 3500"}</div>}</div>
}

export default function AdminClips() {
  const [tab, T] = useState(() => window.location.hash === "#publicatie" ? 3 : 0),
    [s, S] = useState<any>(),
    [cid, C] = useState(""),
    [error, E] = useState(""),
    [msg, M] = useState(""),
    [busy, B] = useState(false);
  const [importPlan,setReview]=useState<any>();
  const [waiting,W]=useState<any>();
  const [localChannels, setLocalChannels] = useState<Record<string, boolean>>({});
  const onAccountStatus = useCallback((channel: string, connected: boolean) => {
    setLocalChannels((prev) => prev[channel] === connected ? prev : { ...prev, [channel]: connected });
  }, []);
  const lock = useRef(false);
  async function reload() {
    if (lock.current) return;
    lock.current = true;
    try {
      const a = await rpc("status");
      S(a);
      // De 3500 meldt zich ook zonder nieuwe momentopname. Wacht op dezelfde kanaalstatus.
      const channels = nativeChannels(a?.data?.channels);
      setLocalChannels((prev) => Object.fromEntries(
        Object.entries(prev).filter(([key, connected]) => channels[key] !== connected),
      ));
      E("");
    } catch (e: any) {
      E(e.message);
    } finally {
      lock.current = false;
    }
  }
  useEffect(() => {
    reload();
    const i = setInterval(() => {
      if (!document.hidden) reload();
    }, 6000);
    return () => clearInterval(i);
  }, []);
  const data = s?.data || {},
    list: any[] = data.campaigns || [],
    jobs: any[] = s?.jobs || [],
    c = list.find((x) => x.id === cid) || (!cid ? list[0] : undefined);
  const edits = list.flatMap((k) => k.edits),
    tasks = list.flatMap((k) =>
      k.tasks.map((t: any) => ({ ...t, cid: k.id, name: k.name })),
    );
  const active = tasks.filter((t) =>
    ["bezig", "wacht", "gepauzeerd"].includes(t.status),
  );
  const queue=data.aiQueue, obs=data.observation;
  const stale=!s?.online || !obs?.last || Date.now()/1000-obs.last>360;
  const job = jobs.find((j) => j.id === waiting?.id);
  useEffect(() => {
    if (!job || ["wacht", "bezig"].includes(job.state)) return;
    let alive = true;
    async function finish() {
      try {
        if (job.state !== "klaar")
          throw new Error(job.result?.message || job.state);
        if (job.result?.rows) setReview({...waiting.intake, rows:job.result.rows});
        if (job.result?.cid) {
          setReview(undefined);
          C(job.result.cid);
          T(1);
        }
        M(job.result?.message || "Klaar");
      } catch (e: any) {
        if (alive) M(e.message);
      } finally {
        if (alive) W(undefined);
      }
    }
    finish();
    return () => {
      alive = false;
    };
  }, [job?.id, job?.state]);
  async function send(action: string, args: any = {}, confirm?: string) {
    if (busy || !s?.online || (confirm && !window.confirm(confirm))) return;
    B(true);
    try {
      const id = await rpc("submit", { action, args: { cid: c?.id, ...args } });
      W({ id, intake:action==="intake"?args:undefined, key: args.id + "-" + args.updated });
      M(names[action] + " aangevraagd");
      await reload();
    } catch (e: any) {
      M(e.message);
    } finally {
      B(false);
    }
  }
  function opdracht(input: string) {
    const q = input.trim().toLowerCase().replace(/[.!?]+$/, "").replace(/\s+/g," ");
    if (/^(toon |open )?(de |mijn )?(studio|clips)$/.test(q)) return T(2);
    if (/^(test de verbinding|serverstatus|status|controleer de server)$/.test(q)) return send("status");
    if (/^(maak een |maak )?back-?up$/.test(q)) return send("backup", {}, "Databaseback-up maken op de Dell 3500?");
    if (!c) return M("Kies eerst een campagne.");
    const montage = /^(?:maak|monteer) (een|[1-5]) (?:verticale )?clips? van (\d{1,2}) (?:s|sec|seconden)(?: (?:type )?([abc]))?$/.exec(q);
    if (montage) {
      const count = Number(montage[1]) || 1, target = Number(montage[2]), type = (montage[3] || "a").toUpperCase();
      if (!c.confirmed) return M("Bevestig eerst de campagne onder Campagnes.");
      if (target < 5 || target > 90) return M("Kies een duur van 5 tot 90 seconden.");
      return send("generate", {count, target, type}, c.name + " · " + count + " × " + target + " seconden · type " + type + ". Montage starten?");
    }
    const check = /^controleer clip (\d+)$/.exec(q);
    if (check) {
      const clip = c.edits.find((e:any)=>Number(e.idx)===Number(check[1]));
      if (!clip || clip.status !== "klaar") return M("Deze clip is nog niet beschikbaar in de Studio.");
      const matches=c.exports.filter((x:any)=>x.edit_id===clip.id);
      if(matches.length!==1){ T(3); return M("Kies bij Publicatie de export voor deze clip."); }
      return send("check", ref(matches[0]), c.name + " · Clip " + clip.idx + " controleren?");
    }
    const task = /^(pauzeer|hervat|stop)(?: de taak| de montage)?$/.exec(q);
    if (task) {
      const rows = active.filter(t=>t.cid===c.id && (task[1]==="stop" || (task[1]==="hervat") === (t.status==="gepauzeerd")));
      if (rows.length!==1) return M("Er is geen unieke actieve taak. Kies de taak hieronder.");
      const action = task[1]==="pauzeer" ? "pauze" : task[1];
      return send(action, {id:rows[0].id}, c.name + " · " + rows[0].kind + " · " + names[action] + "?");
    }
    if (/^advies: .+/.test(q)) return send("plan",{question:input.trim().slice(7).trim()},"Vraag Qwen om advies voor " + c.name + "?");
    M("Opdracht niet herkend. Gebruik een voorbeeld of begin met ‘Advies: ’ voor een vraag aan Qwen.");
  }
  function review(x: any) {
    const r = jobs.find((j) => j.result?.ref === x.id)?.result;
    if (!r) return null;
    return (
      <div>
        <p>{r.message}</p>
        {Object.keys(r.review || {}).length > 0 && !x.approved && (
          <button
            onClick={() =>
              send(
                "confirm",
                { ...ref(x), review: r.review },
                "Bevestig alleen als je alle punten zelf hebt gecontroleerd.\\n" +
                  Object.values(r.review).join("\\n"),
              )
            }
          >
            Controlepunten bevestigen
          </button>
        )}
      </div>
    );
  }
  const select = (k: any, t: number) => {
    C(k.id);
    T(t);
  };
  const disabled = busy || !s?.online || !!error;
  const channels = nativeChannels(data.channels);
  const canSchedule = (x: { approved: boolean; platform: string }) =>
    !disabled && !c.demo && x.approved && channels[x.platform] === true && localChannels[x.platform] !== false;
  const ref = (x: any) => ({ id: x.id, updated: x.updated });
  const taskRow = (t: any) => (
    <div className="ac-row" key={t.id}>
      <div>
        <b>{t.name}</b> · {t.kind} · {t.status}
        <p>{t.error || t.detail}</p>
        <progress value={Number(t.progress) || 0} max={1} />
      </div>
      <div>
        {(["bezig", "wacht"].includes(t.status)
          ? ["pauze", "stop"]
          : t.status === "gepauzeerd"
            ? ["hervat", "stop"]
            : t.status === "fout"
              ? ["opnieuw_mislukt"]
              : []
        ).map((a) => (
          <button
            key={a}
            onClick={() =>
              send(
                a,
                { cid: t.cid, id: t.id },
                a === "stop" ? "Deze taak stoppen?" : undefined,
              )
            }
          >
            {names[a]}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <main className="ac-panel">
      <header>
        <div>
          <small>HARKAS IT / MEDIA</small>
          <h1>AI Clips</h1>
          <p>Dell 3500 · {date(s?.seen)}</p>
        </div>
        <div>
          <span
            className={
              s?.online && !error && !data.error ? "ac-live" : "ac-off"
            }
          >
            {!s
              ? "Verbinden…"
              : error
                ? "Onbereikbaar"
                : !s.online
                  ? "Offline"
                  : data.error
                    ? "Atlas offline"
                    : "Online"}
          </span>{" "}
          <button onClick={reload}>Vernieuwen</button>
          {document.fullscreenEnabled && <button onClick={async (e)=>{try{if(document.fullscreenElement) await document.exitFullscreen();else await e.currentTarget.closest("main")?.requestFullscreen()}catch{M("Gebruik F11 voor volledig scherm.")}}}>Volledig scherm</button>}
        </div>
      </header>
      <nav>
        {tabs.map((x, i) => (
          <button key={x} aria-pressed={tab === i} onClick={() => T(i)}>
            {x}
          </button>
        ))}
      </nav>
      {(error || data.error || msg) && (
        <p role="status" className="ac-msg">
          {error || data.error || msg}
        </p>
      )}
      {data.guard?.reason && <p role="status" className="ac-msg">{data.guard.reason}</p>}
      {s && !s.online && (
        <p>
          Laatste bekende gegevens. Opdrachten zijn tijdelijk uitgeschakeld.
        </p>
      )}
      {[1, 2, 3, 5].includes(tab) && (
        <div className="ac-row">
          <label>
            Campagne{" "}
            <select value={c?.id || ""} onChange={(e) => C(e.target.value)}>
              <option value="" disabled>
                Kies campagne
              </option>
              {list.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </select>
          </label>
          {c?.demo && <b>Demo · publiceren uitgeschakeld</b>}
        </div>
      )}
      {tab === 3 && (
        <ClipsAccounts channels={channels} localChannels={localChannels} onStatus={onAccountStatus} />
      )}
      <fieldset disabled={disabled}>
        {tab === 0 && (
          <>
            <Stats
              items={[
                ["Actieve campagnes", list.length],
                [
                  "Clips gereed",
                  edits.filter((e) => e.status === "klaar").length,
                ],
                ["Open taken", active.length],
                [
                  "Temperatuur",
                  data.temperature != null ? data.temperature + " °C" : "—",
                ],
              ]}
            />
            <section>
              <h2>Nu op de 3500</h2>
              {active.length ? (
                active.map(taskRow)
              ) : (
                <p>Geen lopende montages.</p>
              )}
            </section>
            <section>
              <h2>Campagnes</h2>
              {list.map((k) => (
                <div className="ac-row" key={k.id}>
                  <div>
                    <small>
                      {k.provider} {k.demo ? "· demo" : ""}
                    </small>
                    <h3>{k.name}</h3>
                    <p>
                      {k.next.label} · {k.edits.length} clips
                    </p>
                  </div>
                  <div>
                    <button onClick={() => select(k, 1)}>Beheren</button>
                    <button className="primary" onClick={() => select(k, 2)}>
                      Open Studio
                    </button>
                  </div>
                </div>
              ))}
              <button onClick={() => T(1)}>+ Campagne toevoegen</button>
            </section>
          </>
        )}
        {tab === 1 && (
          <>
            <section>
              {data.release===4 && <details>
                <summary>Campagnes uit een overzicht inlezen</summary>
                <p>Plak de openbare campagnetekst met detailpagina’s. Laat inloggegevens en privélinks weg. Controleer de selectie voor je importeert.</p>
                <form onChange={()=>setReview(undefined)} onSubmit={ev=>{
                  ev.preventDefault();
                  send("intake",Object.fromEntries(new FormData(ev.currentTarget)));
                }}>
                  <select name="provider" aria-label="Campagneplatform">
                    <option value="cliphub">ClipHub</option><option value="cliparmy">Clip Army</option><option value="clippers">Clippers.nl</option>
                  </select>
                  <textarea name="raw" aria-label="Campagnetekst" placeholder="Titel, link, vergoeding en voorwaarden" required maxLength={12000} rows={5}/>
                  <button disabled={busy}>Overzicht controleren</button>
                </form>
                {importPlan?.rows.map((r:any,i:number)=><p key={i}>
                  <strong>{r.title}</strong> · {r.state}
                  {r.rate!=null && " · "+money(Math.round(100*r.rate))+" per 1.000 weergaven"}
                  {r.deadline && " · tot "+date(new Date(r.deadline*1000).toISOString())}
                  {r.key && <button disabled={busy} onClick={()=>send("intake",{provider:importPlan.provider,raw:importPlan.raw,selection:r.key,confirmed:true},r.title+" als nieuwe campagne toevoegen?")}>Toevoegen</button>}
                </p>)}
              </details>}
              <details open={!list.length}>
                <summary>+ Nieuwe campagne</summary>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    send(
                      "create",
                      Object.fromEntries(new FormData(e.currentTarget)),
                    );
                  }}
                >
                  <input required name="name" placeholder="Campagnenaam" />
                  <select name="provider">
                    <option value="cliphub">ClipHub</option>
                    <option value="cliparmy">Clip Army</option>
                    <option value="clippers">Clippers</option>
                  </select>
                  <button>Aanmaken</button>
                </form>
              </details>
            </section>
            {c && (
              <div key={c.id}>
                <section>
                  <h2>{c.name}</h2>
                  <p>{c.next.hint}</p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      send(
                        "brief",
                        Object.fromEntries(new FormData(e.currentTarget)),
                      );
                    }}
                  >
                    <textarea
                      required
                      name="text"
                      placeholder="Plak de briefing en de voorwaarden van de campagne"
                    />
                    <button>Briefing inlezen</button>
                  </form>
                  {c.rules.map((r: string, i: number) => (
                    <p key={i}>• {r}</p>
                  ))}
                  {c.rules.length > 0 && (
                    <button
                      disabled={c.confirmed}
                      onClick={() =>
                        send(
                          "confirm",
                          { rules: c.rules },
                          "Heb je de actuele regels gecontroleerd?",
                        )
                      }
                    >
                      {c.confirmed ? "Regels bevestigd" : "Regels bevestigen"}
                    </button>
                  )}
                  <form
                    key={c.dest.chosen.join()}
                    onSubmit={(e) => {
                      e.preventDefault();
                      send("destinations", {
                        platforms: new FormData(e.currentTarget).getAll(
                          "channel",
                        ),
                      });
                    }}
                  >
                    {c.dest.allowed.map((x: string) => (
                      <label key={x}>
                        <input
                          type="checkbox"
                          name="channel"
                          value={x}
                          defaultChecked={c.dest.chosen.includes(x)}
                        />
                        {x}
                      </label>
                    ))}
                    <button>Kanalen opslaan</button>
                  </form>
                </section>
                <section>
                  <h2>Bronmateriaal</h2>
                  {c.assets.map((a: any, i: number) => (
                    <p key={i}>
                      {a.name} · {a.missing ? "ontbreekt" : a.rights}
                    </p>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      send("source", {
                        url: new FormData(e.currentTarget).get("url"),
                        rights: true,
                      });
                    }}
                  >
                    <input
                      required
                      type="url"
                      name="url"
                      placeholder="Drive, YouTube, Twitch of Kick"
                    />
                    <label>
                      <input required type="checkbox" />
                      Ik heb de gebruiksrechten
                    </label>
                    <button>Bron ophalen</button>
                  </form>
                </section>
                <section>
                  <h2>Montage starten</h2>
                  <p>
                    Atlas kiest de fragmenten. Kies A voor spraak en
                    ondertiteling.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      send(
                        "generate",
                        Object.fromEntries(new FormData(e.currentTarget)),
                      );
                    }}
                  >
                    <select name="type">
                      <option value="A">A · Spraak</option>
                      <option value="B">B · Beeld</option>
                      <option value="C">C · Beeld</option>
                    </select>
                    <label>
                      Clips{" "}
                      <input
                        name="count"
                        required
                        type="number"
                        defaultValue="1"
                        min="1"
                        max="5"
                      />
                    </label>
                    <label>
                      Seconden{" "}
                      <input
                        name="target"
                        type="number"
                        required
                        min="5"
                        max="90"
                        defaultValue={Math.max(5, Math.min(c.bounds[1], 30))}
                      />
                    </label>
                    <button className="primary" disabled={!c.confirmed}>
                      Start montage
                    </button>
                  </form>
                </section>
                <section>
                  <h2>Automatisering</h2>
                  <p>
                    Per campagne ·{" "}
                    {
                      (
                        {
                          hand: "Handmatig",
                          semi: "Semiautomatisch",
                          auto: "Automatisch tot controle",
                        } as Record<string, string>
                      )[c.mode?.mode || "hand"]
                    }
                  </p>
                  <p>
                    Met bevestigde regels en toegestane beelden start één
                    montage zodra de campagne gereed is. Automatisch controleert
                    ook de exports. Je keurt publicatie altijd zelf goed.
                  </p>
                  <p>{c.mode?.note}</p>
                  <form
                    key={JSON.stringify(c.mode)}
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      const p = Object.fromEntries(
                        new FormData(ev.currentTarget),
                      );
                      send(
                        "mode",
                        p,
                        p.mode === "hand"
                          ? undefined
                          : "Montage automatisch laten starten voor deze campagne?",
                      );
                    }}
                  >
                    <select name="mode" defaultValue={c.mode?.mode || "hand"}>
                      <option value="hand">Handmatig</option>
                      <option value="semi">Semiautomatisch</option>
                      <option value="auto">Automatisch tot controle</option>
                    </select>
                    <select name="type" defaultValue={c.mode?.type || "A"}>
                      <option>A</option>
                      <option>B</option>
                      <option>C</option>
                    </select>
                    <label>
                      Clips{" "}
                      <input
                        required
                        name="count"
                        type="number"
                        min="1"
                        max="5"
                        defaultValue={c.mode?.count || 1}
                      />
                    </label>
                    <label>
                      Seconden{" "}
                      <input
                        required
                        name="target"
                        type="number"
                        min="5"
                        max="90"
                        defaultValue={
                          c.mode?.target ||
                          Math.max(5, Math.min(30, c.bounds[1]))
                        }
                      />
                    </label>
                    <button>Stand opslaan</button>
                  </form>
                </section>
                <section>
                  <h2>Lokale AI-assistent</h2>
                  <p>Vraag om montageadvies. Je start de montage zelf.</p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      send(
                        "plan",
                        Object.fromEntries(new FormData(e.currentTarget)),
                      );
                    }}
                  >
                    <textarea
                      name="question"
                      maxLength={500}
                      placeholder="Hoe open ik deze clip?"
                      required
                    />
                    <button>Vraag aan Qwen</button>
                  </form>
                </section>
              </div>
            )}
          </>
        )}
        {tab === 2 &&
          (c?.edits.length ? (
            c.edits.map((e: any) => (
              <section key={e.id + "-" + e.updated}>
                <h2>
                  Clip {e.idx} · {e.duration} s
                </h2>
                <p>{e.error || e.status}</p>
                {e.status==="klaar" && e.issues && <p>{e.issues.length ? e.issues.join(" · ") : "Teksttiming, beeldverhouding en speelduur gecontroleerd"}</p>}
                {e.status === "klaar" && (
                  <div className="ac-editor">
                    <StudioVideo key={c.id+"-"+e.id+"-"+e.updated} clip={e} cid={c.id} online={!!s?.online && !data.error && !error} jobs={jobs}/>
                    <form
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        send(
                          "edit",
                          {
                            ...ref(e),
                            lines: new FormData(ev.currentTarget).getAll(
                              "line",
                            ),
                          },
                          "Opnieuw renderen? Eerdere goedkeuringen vervallen.",
                        );
                      }}
                    >
                      <h3>Titel en ondertiteling</h3>
                      {e.texts.map((t: any, i: number) => (
                        <label key={i}>
                          {t.t0}s{" "}{t.review && <strong>· Luister dit stuk na</strong>}
                          <input
                            name="line"
                            defaultValue={t.text}
                            required
                            maxLength={200}
                          />
                        </label>
                      ))}
                      {e.texts.length > 0 && (
                        <button>Opslaan en renderen</button>
                      )}
                    </form>
                  </div>
                )}
              </section>
            ))
          ) : (
            <section>Nog geen clips voor deze campagne.</section>
          ))}
        {tab === 3 && (
          <>
            {c?.exports.map((x: any) => (
              <section key={x.id + "-" + x.updated}>
                <h2>
                  {x.platform} · Clip{" "}
                  {c.edits.find((e: any) => e.id === x.edit_id)?.idx}
                </h2>
                <p>{x.approved ? "Goedgekeurd" : x.status}</p>
                {data.release===4 && x.approved && !c.demo && <details>
                  <summary>Al zelf geplaatst?</summary>
                  <form onSubmit={ev=>{
                    ev.preventDefault();
                    const f=new FormData(ev.currentTarget);
                    send("manual",{...ref(x),permalink:f.get("permalink"),posted_local:f.get("posted_local"),sound_confirmed:f.has("sound"),confirmed:true},"Bestaande plaatsing registreren zonder upload?");
                  }}>
                    <input type="url" required name="permalink" placeholder="Link naar de geplaatste video" />
                    <label>Geplaatst op <input type="datetime-local" required name="posted_local"/></label>
                    <label><input type="checkbox" name="sound"/> Vereiste audio toegevoegd</label>
                    <button>Link registreren</button>
                  </form>
                </details>}
                <form
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    send("caption", {
                      ...ref(x),
                      caption: new FormData(ev.currentTarget).get("caption"),
                    });
                  }}
                >
                  <textarea
                    name="caption"
                    required
                    defaultValue={x.caption || ""}
                  />
                  <button>Beschrijving opslaan</button>
                </form>
                <button onClick={() => send("check", ref(x))}>
                  Controleer clip
                </button>
                {review(x)}
                <button
                  disabled={c.demo || x.approved}
                  onClick={() =>
                    send(
                      "approve",
                      { ...ref(x), confirmed: true },
                      "Deze export goedkeuren?",
                    )
                  }
                >
                  Goedkeuren
                </button>
                <form
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    if (!canSchedule(x)) return;
                    send(
                      "schedule",
                      {
                        ...ref(x),
                        when: new FormData(ev.currentTarget).get("when"),
                        confirmed: true,
                      },
                      "Deze clip daadwerkelijk inplannen op " +
                        x.platform +
                        "?",
                    );
                  }}
                >
                  <label>Nederlandse tijd <input name="when" required type="datetime-local" /></label>
                  <button disabled={!canSchedule(x)}>
                    {x.platform === "tiktok"
                      ? "Concept inplannen"
                      : "Publicatie inplannen"}
                  </button>
                </form>
              </section>
            ))}
          </>
        )}
        {tab === 4 && (
          <>
            <section>
              <h2>Inkomsten per platform</h2>
              <Stats items={(data.wallets || []).map((w:any)=>[providerName[w.key]||w.key, w.total==null ? "Onbekend" : money(w.total)])}/>
              {(data.wallets || []).map((w:any)=>
                <p key={w.key}><strong>{providerName[w.key]||w.key}</strong> · {(data.providers?.[providerName[w.key]] ?? data.providers?.[w.key]) ? "Gekoppeld" : "Niet gekoppeld"}
                  {w.checked ? " · "+atTime(w.checked)+(w.stale || Date.now()/1000-w.checked>5*3600 ? " · Verouderd" : "") : " · Nog geen meting"}
                  {w.estimated!=null && " · Geschat "+money(w.estimated)}
                </p>)}
              <h3>Weergaven</h3>
              <p>Elke vier uur bij voldoende capaciteit. De teller van een sociaal kanaal geeft aan hoe vaak een video is bekeken. Het campagneplatform bepaalt hoeveel weergaven meetellen voor de vergoeding.</p>
              {data.metrics?.at ? <p>{atTime(data.metrics.at)} · {data.metrics.saved} bijgewerkt · {data.metrics.unavailable} niet beschikbaar · {data.metrics.skipped} overgeslagen</p> : <p>Nog geen meetronde gemeld.</p>}
            </section>
            {list.map((k) => (
              <section key={k.id}>
                <h2>{k.name}</h2>
                <Stats
                  items={[
                    ["Geschat", money(k.money.estimate_cents)],
                    ["Goedgekeurd", money(k.money.approved_cents)],
                    ["Ontvangen", money(k.money.paid_cents)],
                    ["Openstaand", money(k.money.open_cents)],
                  ]}
                />
                {k.posts.map((x: any) => (
                  <div key={x.id}>
                  {x.views!=null && <p>{x.platform} · {x.views} weergaven · {x.source?.startsWith("api-") ? "Automatisch" : "Ingevoerd"} · {atTime(x.measured)}</p>}
                  {x.valid_views!=null && <p>{x.valid_views} geldige weergaven</p>}
                  {x.submitted && !k.demo && <form key={x.submitted} onSubmit={ev=>{
                    ev.preventDefault();
                    send("submission",{...Object.fromEntries(new FormData(ev.currentTarget)),id:x.id,cid:k.id,previous:x.submitted,confirmed:true},"Inzendstatus bijwerken in Atlas? Dit stuurt niets naar het platform.");
                  }}>
                    <label>Inzendstatus · {x.platform} <select name="status" defaultValue={x.submitted}>
                      {["open","ingediend","goedgekeurd","afgewezen","uitbetaald"].map(v=><option key={v}>{v}</option>)}
                    </select></label>
                    <input name="reason" placeholder="Reden bij afwijzing" maxLength={500} defaultValue={x.reason||""}/>
                    <button>Status opslaan</button>
                  </form>}
                  <form
                    key={x.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      send("metrics", {
                        id: x.id,
                        cid: k.id,
                        views: new FormData(e.currentTarget).get("views"),
                      });
                    }}
                  >
                    {x.platform} · {x.status}
                    <input
                      required
                      type="number"
                      name="views"
                      min="0"
                      placeholder="Views"
                      defaultValue={x.views}
                    />
                    <button>Views opslaan</button>
                  </form>
                  </div>
                ))}
              </section>
            ))}
          </>
        )}
        {tab === 5 && (
          <>
            <section>
              <h2>Geef een opdracht</h2>
              <form onSubmit={e=>{ e.preventDefault(); opdracht(String(new FormData(e.currentTarget).get("instructie")||"")); }}>
                <input name="instructie" aria-label="Opdracht" style={{flex:1,minWidth:0}} required maxLength={500} placeholder="Maak 2 clips van 15 seconden" />
                <button className="primary">Uitvoeren</button>
              </form>
              <p>Maak 2 clips van 15 seconden · Controleer clip 1 · Pauzeer · Hervat · Stop · Serverstatus · Maak een back-up</p>
              <p>Voor een open vraag aan Qwen kun je beginnen met “Advies: hoe verbeter ik de opening?”</p>
            </section>
            <section>
              <h2>Atlas-taken</h2>
              {tasks.map(taskRow)}
            </section>
            <section>
              <h2>Mijn opdrachten</h2>
              {jobs.map((j) => (
                <div key={j.id} className="ac-row">
                  <div>
                    <b>
                      {names[j.action]} · {j.state}
                    </b>
                    <p>
                      {date(j.created)} · {j.result?.message}
                    </p>
                  </div>
                  {j.state === "wacht" && (
                    <button
                      onClick={() =>
                        rpc("cancel", { id: j.id })
                          .then(reload)
                          .catch((e) => M(e.message))
                      }
                    >
                      Annuleer
                    </button>
                  )}
                </div>
              ))}
            </section>
          </>
        )}
        {tab === 6 && (
          <>
            {queue && <section>
              <h2>AI-wachtrij</h2>
              <Stats items={[
                ["Verwerking", s?.online ? queue.running?.kind || "Vrij" : "Onbekend"],
                ["In de wacht", s?.online ? queue.waiting : "—"],
                ["Tegelijk", queue.limit],
                ["Beschikbaar RAM", data.guard?.available!=null ? data.guard.available+" GiB" : "—"]
              ]}/>
              {queue.running && <p>Gestart om {atTime(queue.running.started)}</p>}
              <p>Minimaal beschikbaar per taak · spraak 9 GiB · tekst 11 GiB · beeld 12 GiB. De volgende taak wacht tot het vorige model is vrijgegeven.</p>
            </section>}
            {obs?.last && <section>
              <h2>Stabiliteit over 24 uur</h2>
              <p>{obs.afterBoot==null ? "Nog geen herstart gemeten sinds de bewaking begon." : obs.afterBoot===false ? "Herstart gezien. Nog niet alle diensten zijn bereikbaar." : "Alle acht diensten waren na de herstart actief op "+atTime(obs.afterBoot)+"."}</p>
              <p>{stale ? "Meting verouderd" : obs.covered ? (obs.failures ? "Afwijkingen gemeten" : "24 uur gemeten zonder afwijkingen") : "Meting loopt"} · Iedere vijf minuten · Laatste meting {atTime(obs.last)}</p>
              <Stats items={[
                ["Metingen",obs.count],["Afwijkingen",obs.failures],["Hoogste meting",obs.peak==null ? "—" : obs.peak+" °C"],["Langste interval",obs.gap+" s"]
              ]}/>
            </section>}
            <section>
              <h2>Dell Latitude 3500</h2>
              {data.services && <details>
                <summary>Services · {Object.values(data.services).filter(v=>v==="active").length} van {Object.keys(data.services).length} actief bij laatste meting</summary>
                {Object.entries(data.services).map(([name,value])=><p key={name}>{name} · {String(value)}</p>)}
              </details>}
              {data.backup && <p>{data.backup.verified ? "Lokale Atlas-back-up gecontroleerd op "+date(new Date(data.backup.verified*1000).toISOString())+" · "+data.backup.files+" bestanden" : "Nog geen bevestigde Atlas-back-up"}</p>}
              {data.guard && <p>AI-beveiliging · {data.guard.reason || "Actief"} · Start onder 70 °C · Pauze bij {data.guard.pause_at ?? 95} °C of vanaf 80 °C als de ventilator stilstaat of de meting ontbreekt. Na een temperatuurpauze moet de CPU 60 seconden onder 62 °C blijven. Minimaal 6 GiB vrije schijfruimte en 3 GiB RAM als reserve.</p>}
              <Stats
                items={[
                  ["Werkgeheugen", data.ram + " / " + data.total + " GB"],
                  ["Vrije schijf", data.free + " GB"],
                  ["Systeembelasting", data.load + " / " + data.cpu],
                  [
                    "Ventilator",
                    data.fan?.length
                      ? data.fan.join(", ") + " rpm"
                      : "Onbekend",
                  ],
                ]}
              />
              <p>Modellen · {data.models?.join(", ") || "Geen verbinding"}</p>
              <button onClick={() => send("status")}>Verbinding testen</button>
              <button onClick={() => send("backup")}>
                Campagnedatabase back-uppen
              </button>
            </section>
            <section>
              <h2>Campagneplatforms</h2>
              {Object.entries(data.providers || {}).map(([k, v]) => (
                <p key={k}>
                  {k} · {v ? "verbonden" : "niet gekoppeld"}
                </p>
              ))}
            </section>
          </>
        )}
      </fieldset>
    </main>
  );
}
