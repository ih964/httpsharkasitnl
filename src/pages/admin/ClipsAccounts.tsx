import { useLayoutEffect, useRef, useState } from "react";
import {
  CheckCircle2, ExternalLink, Facebook, Instagram, Layers3, Link2, Music2,
  Settings2, X, Youtube,
} from "lucide-react";
import "./ClipsAccounts.css";

const atlas = "http://127.0.0.1:8787";
const networks = [
  { key: "instagram", name: "Instagram", Icon: Instagram },
  { key: "facebook", name: "Facebook", Icon: Facebook },
  { key: "youtube", name: "YouTube", Icon: Youtube },
  { key: "tiktok", name: "TikTok", Icon: Music2 },
] as const;
const zernio = { key: "zernio", name: "Zernio", Icon: Layers3 } as const;
type Network = (typeof networks)[number] | typeof zernio;
type Props = {
  channels: Record<string, boolean | undefined>;
  localChannels: Record<string, boolean>;
  onStatus: (channel: string, connected: boolean) => void;
};

export default function ClipsAccounts({ channels, localChannels, onStatus }: Props) {
  const production = ["https://www.harkasit.nl", "https://harkasit.nl"].includes(window.location.origin);
  const [selected, setSelected] = useState<Network>();
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<"opening" | "ready" | "timeout">("opening");
  const [height, setHeight] = useState(360);
  const frame = useRef<HTMLIFrameElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const channel = selected?.key;
  const url = atlas + "/studio-assets/harkas-accounts.html#" + channel;

  function close() {
    setSelected(undefined);
    opener.current?.focus();
  }

  useLayoutEffect(() => {
    if (!production || !channel) return;
    setPhase("opening");
    panel.current?.focus();
    const timer = window.setTimeout(() => setPhase("timeout"), 6000);
    function receive(event: MessageEvent) {
      if (event.origin !== atlas || !frame.current || event.source !== frame.current.contentWindow) return;
      if (event.data?.channel !== channel) return;
      const { type, connected, height } = event.data;
      if (type === "harkas:close") return close();
      if (type !== "harkas:ready" && type !== "harkas:status") return;
      if (typeof connected !== "boolean" || !Number.isFinite(height)) return;
      window.clearTimeout(timer);
      setHeight(Math.max(200, Math.min(1400, Math.ceil(height))));
      setPhase("ready");
      onStatus(channel, connected);
    }
    window.addEventListener("message", receive);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("message", receive);
    };
  }, [production, channel, attempt, onStatus]);

  function card(network: Network) {
    const { key, name, Icon } = network;
    const connected = localChannels[key] ?? channels[key];
    const active = channel === key;
    const action = connected ? "Beheren" : "Koppelen";
    return (
      <article key={key} className="ac-channel" data-channel={key} data-active={active}>
        <div className="ac-channel-icon"><Icon size={22} aria-hidden /></div>
        <div>
          <strong>{name}{key === "zernio" && " · projectclips"}</strong>
          <span className="ac-channel-status" data-linked={connected} aria-live="polite">
            {connected && <CheckCircle2 size={14} aria-hidden />}
            {connected == null ? "Status onbekend" : connected ? "Gekoppeld" : "Niet gekoppeld"}
          </span>
        </div>
        <button
          type="button"
          disabled={!production}
          aria-expanded={active}
          aria-label={name + " " + action.toLowerCase()}
          onClick={(event) => {
            if (!production) return;
            if (active) return close();
            opener.current = event.currentTarget;
            setSelected(network);
          }}
        >
          {connected ? <Settings2 size={16} aria-hidden /> : <Link2 size={16} aria-hidden />}
          {action}
        </button>
      </article>
    );
  }

  return (
    <section className="ac-accounts" aria-label="Social media">
      <h2>Social media</h2>
      {production ? (
        <p>Start op de 7200 eerst <strong>Harkas-Accounts.cmd</strong>. Houd het venster open tijdens het koppelen.</p>
      ) : (
        <p>Beheer je accounts alleen op de officiële website.
          <a href="https://www.harkasit.nl/admin/ai-clips#publicatie">Open Harkas Admin <ExternalLink size={15} aria-hidden /></a>
        </p>
      )}
      <div className="ac-channel-grid">{networks.map(card)}</div>
      {card(zernio)}
      {Object.keys(localChannels).some((key) => localChannels[key] !== channels[key]) && (
        <p role="status">De lokale status is bijgewerkt. Wacht voor het inplannen op bevestiging van de 3500.</p>
      )}
      {production && selected && (
        <div className="ac-accounts-panel" ref={panel} tabIndex={-1}>
          <div className="ac-accounts-title">
            <strong>{selected.name} in Atlas</strong>
            <button type="button" onClick={close}><X size={16} aria-hidden /> Sluiten</button>
          </div>
          {phase === "opening" && <p role="status">Verbinding maken met Atlas…</p>}
          {phase === "timeout" && (
            <div role="alert">
              <p>Atlas reageert niet. Controleer of Harkas-Accounts.cmd draait en of je browser lokale toegang toestaat.</p>
              <button type="button" onClick={() => setAttempt((n) => n + 1)}>Opnieuw proberen</button>
              <a href={url} target="_blank" rel="noopener noreferrer">
                Open {selected.name} in een nieuw tabblad <ExternalLink size={15} aria-hidden />
              </a>
            </div>
          )}
          <iframe
            key={channel + "-" + attempt}
            ref={frame}
            src={url}
            title={selected.name + " koppelen of beheren in Atlas"}
            height={phase === "ready" ? height : 0}
            style={{ visibility: phase === "ready" ? "visible" : "hidden" }}
            sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
            allow="local-network-access; loopback-network"
            referrerPolicy="no-referrer"
            onLoad={(event) => event.currentTarget.contentWindow?.postMessage({ type: "harkas:open", channel }, atlas)}
          />
        </div>
      )}
    </section>
  );
}
