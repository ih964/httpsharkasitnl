# Accounts beheren in AI Clips

Open **Admin → AI Clips → Publicatie** op de beheerlaptop. Start de privéverbinding met `Harkas-Accounts.cmd` en houd het venster open. Het startbestand opent dezelfde formulieren ook in een eigen tabblad. Sluit na afloop het accountbeheer en druk op Enter in het opdrachtvenster.

De beheerder kiest per kanaal **Koppelen** of **Beheren**. Bij de eerste keer kan de browser toestemming vragen om de lokale verbinding te gebruiken. Bij een blokkade kun je het losse tabblad gebruiken. De live status van het hoofdaccount verschijnt in het formulier. De server bevestigt een wijziging bij de volgende synchronisatie, doorgaans binnen een halve minuut. Pas na die bevestiging kan een goedgekeurde campagneclip worden ingepland.

| Kanaal | Benodigd |
| --- | --- |
| Instagram | Professioneel account en token met publicatierechten. Alleen bij Meta Unified Login is ook het numerieke account-ID nodig. |
| Facebook | Numeriek pagina-ID en paginatoegangstoken met rechten voor die pagina. |
| YouTube | OAuth-client voor een desktop-app met YouTube Data API v3. Laad het JSON-bestand en kies **Inloggen met Google**. |
| TikTok | Client key, client secret, Content Posting API en het exacte geregistreerde terugkeeradres. Kies daarna **Inloggen met TikTok**. |
| Zernio | Sleutel voor één actief TikTok-account bij de eerste koppeling. Extra profielen zijn daarna te kiezen. Deze route is voor projectclips. |

Rond Google of TikTok af in het geopende tabblad. Ga terug naar het formulier en kies zo nodig **Status vernieuwen**. Een opgeslagen app is nog geen gekoppeld account. Controleer bestaande planningen voordat je een koppeling vervangt of verwijdert. Ontkoppelen verwijdert de lokale koppeling. Toegang bij de aanbieder trek je afzonderlijk in.

## Installatie

- Plaats de drie `dashboard/harkas-accounts.*` bestanden naast `index.html` in de Atlas-dashboardmap. Atlas serveert ze op `/studio-assets/`. Er is geen nieuwe netwerkdienst nodig.
- Neem de functie `channel_status`, de aanroep in `snapshot` en de laatste controle bij `schedule` over in de geïnstalleerde bridge. Behoud eventuele andere lokale wijzigingen. Laad alleen de bridge opnieuw als deze vrij is.
- De privéverbinding vereist een geverifieerde SSH-host en een lokale poortdoorschakeling van `127.0.0.1:8787` naar `127.0.0.1:8787` op de Atlas-machine. Laat de poort uitsluitend op loopback luisteren. De persoonlijke launcher en sleutels blijven buiten Git.
- Google gebruikt `http://127.0.0.1:8787/api/social/youtube/callback`. Het standaardadres voor TikTok is `http://localhost:8787/api/social/tiktok/callback`. Bij een geregistreerd eigen HTTPS-adres kan de volledige terugkeerlink in het lokale formulier worden ingevuld.
- Alleen de productie-omgeving van Harkas kan het ingesloten formulier openen. Een preview toont alleen de status en een verwijzing. De lokale Atlas-API behoudt haar eigen host- en herkomstcontroles. De pagina geeft via `postMessage` alleen kanaal, verbindingsstatus, berichtsoort en hoogte door. De bridge deelt alleen de verbindingsstatus per kanaal. Er is geen nieuwe databaseopdracht voor authenticatiegegevens.

## Tests

Voer vanuit de projectmap `python3 -B ops/atlas/tests/check_accounts.py` uit met Python Playwright, Chromium en de npm-afhankelijkheden geïnstalleerd. De test onderschept alle netwerkverzoeken en gebruikt fictieve accounts. Draai daarnaast `python3 -B -m unittest discover -s tests` vanuit `ops/atlas`.
