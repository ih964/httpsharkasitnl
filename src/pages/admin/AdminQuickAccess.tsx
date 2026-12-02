import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AdminMailbox from "@/components/admin/AdminMailbox";
import { isAccount } from "@/lib/mail-accounts";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  Headphones,
  Inbox,
  Loader2,
  Mail,
  Server,
} from "lucide-react";
import { toast } from "sonner";

const PLESK_ORIGIN = "https://shared70.cloud86-host.nl:8443";
const cloud86Sso = (path: string) =>
  "https://my.cloud86.io/clientarea.php?action=productdetails&id=16509&dosinglesignon=1&success_redirect_url=" + encodeURIComponent(path);
const PLESK_HOME = cloud86Sso("/smb/web/view");

const mailboxes = [
  {
    id: "info",
    label: "Algemene mailbox",
    email: "info@harkasit.nl",
    description: "Klantvragen, aanvragen en algemene correspondentie.",
    url: "https://webmail.harkasit.nl/roundcube/index.php?_user=info%40harkasit.nl",
    icon: Inbox,
  },
  {
    id: "administratie",
    label: "Administratie",
    email: "administratie@harkasit.nl",
    description: "Facturen, betalingen, leveranciers en boekhouding.",
    url: "https://webmail.harkasit.nl/roundcube/index.php?_user=administratie%40harkasit.nl",
    icon: FileText,
  },
  {
    id: "support",
    label: "Servicedesk",
    email: "support@harkasit.nl",
    description: "Binnenkomende meldingen en reacties op supporttickets.",
    url: "https://webmail.harkasit.nl/roundcube/index.php?_user=support%40harkasit.nl",
    icon: Headphones,
  },
  {
    id: "webbuilder_info",
    label: "Harkas Webbuilder · Info",
    email: "info@harkaswebbuilder.nl",
    description: "Aanvragen en algemene correspondentie voor Harkas Webbuilder.",
    url: "https://webmail.harkaswebbuilder.nl/roundcube/index.php?_user=info%40harkaswebbuilder.nl",
    icon: Inbox,
  },
  {
    id: "webbuilder_admin",
    label: "Harkas Webbuilder · Admin",
    email: "admin@harkaswebbuilder.nl",
    description: "Beheer en zakelijke correspondentie voor Harkas Webbuilder.",
    url: "https://webmail.harkaswebbuilder.nl/roundcube/index.php?_user=admin%40harkaswebbuilder.nl",
    icon: Mail,
  },
  {
    id: "altijdaanbiedingen",
    label: "Altijdaanbiedingen · Info",
    email: "info@altijdaanbiedingen.nl",
    description: "Klantvragen en bestellingen voor Altijdaanbiedingen.",
    url: "https://webmail.harkasit.nl/roundcube/index.php?_user=info%40altijdaanbiedingen.nl",
    icon: Inbox,
  },
] as const;

const pleskLinks = [
  {
    label: "Mailadressen beheren",
    description: "Mailboxen, aliassen en mailinstellingen",
    url: cloud86Sso("/smb/email-address/list"),
    icon: Mail,
  },
  {
    label: "Websites & domeinen",
    description: "Hosting en domeininstellingen",
    url: PLESK_HOME,
    icon: Globe,
  },
  {
    label: "Bestandsbeheer",
    description: "Bestanden op de hostingomgeving",
    url: cloud86Sso("/smb/file-manager/list"),
    icon: FolderOpen,
  },
  {
    label: "WordPress",
    description: "WordPress Toolkit van Plesk",
    url: cloud86Sso("/modules/wp-toolkit/index.php/domain/list"),
    icon: Server,
  },
] as const;

type SsoStatus = "loading" | "configured" | "not-configured" | "unavailable";

const AdminQuickAccess = () => {
  const { session } = useAuth();
  const [searchParams] = useSearchParams();
  const selectedMailbox = searchParams.get("mailbox");
  const [ssoStatus, setSsoStatus] = useState<SsoStatus>("loading");
  const [openingPlesk, setOpeningPlesk] = useState(false);

  const copyEmail = async (email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      toast.success("E-mailadres gekopieerd", { description: email });
    } catch {
      toast.error("Kopiëren is niet gelukt", {
        description: "Selecteer het e-mailadres op de kaart en kopieer het handmatig.",
      });
    }
  };

  useEffect(() => {
    if (!session?.access_token) return;
    const controller = new AbortController();
    fetch("/api/plesk-sso", {
      headers: { Authorization: `Bearer ${session.access_token}` },
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Status niet beschikbaar");
        const body = await response.json();
        setSsoStatus(body.configured ? "configured" : "not-configured");
      })
      .catch(() => {
        if (!controller.signal.aborted) setSsoStatus("unavailable");
      });
    return () => controller.abort();
  }, [session?.access_token]);

  const openPlesk = async () => {
    if (ssoStatus !== "configured" || !session?.access_token) {
      window.open(PLESK_HOME, "_blank", "noopener,noreferrer");
      return;
    }

    // Open on the click before awaiting the network to avoid popup blockers.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    setOpeningPlesk(true);

    try {
      const response = await fetch("/api/plesk-sso", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: "{}",
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || typeof body.url !== "string") {
        throw new Error(body.error || "Plesk-aanmelding niet beschikbaar.");
      }

      const target = new URL(body.url);
      if (
        target.origin !== PLESK_ORIGIN ||
        target.pathname !== "/enterprise/rsession_init.php"
      ) {
        throw new Error("Plesk gaf een ongeldige bestemming terug.");
      }
      if (tab) tab.location.replace(target.toString());
      else window.location.assign(target.toString());
    } catch {
      if (tab) tab.location.replace(PLESK_HOME);
      else window.open(PLESK_HOME, "_blank", "noopener,noreferrer");
      toast.warning("Je wordt via Mijn Cloud86 aangemeld bij Plesk.");
    } finally {
      setOpeningPlesk(false);
    }
  };

  if (isAccount(selectedMailbox)) {
    return <AdminMailbox key={selectedMailbox} account={selectedMailbox} />;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-7">
      <div>
        <h1 className="text-3xl font-heading font-bold">Mail & Hosting</h1>
        <p className="mt-2 text-muted-foreground">
          Direct naar de Harkas IT- en Webbuilder-mailboxen en Cloud86/Plesk, vanuit één beveiligde plek.
        </p>
      </div>

      <section aria-labelledby="mailboxes-title" className="space-y-4">
        <h2 id="mailboxes-title" className="text-xl font-semibold">Mailboxen</h2>
        <p id="mailbox-session-help" className="text-sm text-muted-foreground">
          Open de gewenste mailbox direct in Harkas Admin. Je wordt automatisch
          verbonden met het juiste account, zonder apart mailboxwachtwoord.
        </p>
        <div className="grid gap-4 md:grid-cols-3">
          {mailboxes.map((mailbox) => (
            <Card key={mailbox.email} className="flex flex-col">
              <CardHeader>
                <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <mailbox.icon className="h-5 w-5" />
                </div>
                <CardTitle className="text-lg">{mailbox.label}</CardTitle>
                <CardDescription className="select-all break-all font-medium text-foreground">
                  {mailbox.email}
                </CardDescription>
              </CardHeader>
              <CardContent className="mt-auto space-y-4">
                <p className="min-h-10 text-sm text-muted-foreground">{mailbox.description}</p>
                <Button asChild className="w-full">
                  <Link to={`/admin/snelle-toegang?mailbox=${mailbox.id}`}>
                    <Inbox className="mr-2 h-4 w-4" aria-hidden="true" />
                    Mailbox openen
                  </Link>
                </Button>
                <Button asChild variant="outline" className="w-full">
                  <a
                    href={mailbox.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open webmail (${mailbox.email}, nieuw tabblad)`}
                  >
                    <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
                    Roundcube openen
                  </a>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => void copyEmail(mailbox.email)}
                  aria-label={`Kopieer e-mailadres ${mailbox.email}`}
                >
                  <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
                  E-mailadres kopiëren
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Roundcube is ook beschikbaar voor uitgebreide webmailfuncties en kan om een eigen aanmelding vragen.</p>
      </section>

      <section aria-labelledby="hosting-title" className="space-y-4">
        <h2 id="hosting-title" className="text-xl font-semibold">Hostingbeheer</h2>
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-4">
              <div>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Server className="h-5 w-5 text-primary" /> Plesk — Cloud86
                </CardTitle>
                <CardDescription className="mt-2">
                  shared70.cloud86-host.nl · Websites, e-mail, bestanden en WordPress.
                </CardDescription>
              </div>
              {ssoStatus === "configured" && (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" aria-label="SSO ingesteld" />
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void openPlesk()} disabled={openingPlesk}>
                {openingPlesk
                  ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  : <ExternalLink className="mr-2 h-4 w-4" />}
                Plesk openen met automatische aanmelding
              </Button>
              <Button variant="outline" asChild>
                <a
                  href={PLESK_HOME}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink className="mr-2 h-4 w-4" /> Plesk via Mijn Cloud86
                </a>
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              {ssoStatus === "configured"
                ? "Je opent Plesk met een eenmalige aanmelding. Plesk kan om een verificatiecode vragen."
                : ssoStatus === "loading"
                  ? "Plesk opent via je Mijn Cloud86-aanmelding."
                  : ssoStatus === "not-configured"
                    ? "Je wordt automatisch aangemeld via Mijn Cloud86. Is die sessie verlopen, log dan eerst bij Cloud86 in."
                    : "Je wordt via Mijn Cloud86 aangemeld. Cloud86 kan om inloggen of een verificatiecode vragen."}
            </p>
            <div className="grid gap-3 border-t pt-4 sm:grid-cols-2">
              {pleskLinks.map((item) => (
                <a
                  key={item.url}
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <item.icon className="h-5 w-5 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{item.label}</span>
                    <span className="block text-xs text-muted-foreground">{item.description}</span>
                  </span>
                  <ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" />
                </a>
              ))}
              <a
                href="https://my.cloud86.io/clientarea.php?action=productdetails&id=16509"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Globe className="h-5 w-5 shrink-0 text-primary" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">Mijn Cloud86</span>
                  <span className="block text-xs text-muted-foreground">Harkas IT-hostingpakket en Plesk-aanmelding</span>
                </span>
                <ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" />
              </a>
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  );
};

export default AdminQuickAccess;

