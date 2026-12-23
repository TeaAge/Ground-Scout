# GrundScout

Privates Recherchewerkzeug für deutschlandweite Grundstücksangebote. **Markdown ist die Standardausgabe für LLMs und Downloads.** Bauland-Hinweise und mögliche Solarflächen bleiben getrennt; 20.000 € sind Gesamtbudget. Preise, Flurstücke, Baurecht und Rentabilität bleiben prüfbedürftig.

## Investitionssuche

Agenten beginnen mit [AGENTS.md](AGENTS.md). Kurzform: `npm ci && npm run invest`. Kleine Firmen statt Grundstücke: `npm run business -- --offers`.

```bash
node scripts/find-investments.mjs --budget 50000 --only auction_garages --states he,nw --out ergebnis.md
```

Der Lauf sucht konkrete Angebote, vergleicht sie mit Mieten und Preisen am Ort und nennt je Angebot ein Urteil und einen Höchstpreis. Strategien: `auction_land` (Bauplätze und Äcker, die in der Auktion kein Gebot bekamen und jetzt zum festen Limit verkauft werden, mit Vergleich zum amtlichen Bodenrichtwert; Fristende meist zwei Monate nach der Auktion), `bank_offers` (gesicherter Zins- und Prämienplan für zwölf Monate; geplant wird nur mit Angeboten, die zwei Vergleichsseiten übereinstimmend nennen, Betrag mit `--insured 20000`), `pension_depot` (gefördertes Altersvorsorgedepot ab 2027 im Vergleich zum normalen Depot, `--age 45 --children 1`), `court_plots` (Bauplätze aus Zwangsversteigerungen: Höchstgebot, Vergleich mit Bauplätzen in der Nähe, Mängel und Lasten aus dem Gutachten; Termine ohne gesetzliche Untergrenze stehen vorn), `plot_offers` (inserierte Bauplätze weit unter dem Preis der Nachbarplätze, mit Verhandlungsziel), `court_flats` (Wohnungen aus Zwangsversteigerungen mit Gerichtsgutachten, Höchstgebot und Vergleich mit Mieten und Preisen am Ort), `garden_land` (Garten- und Freizeitgrundstücke unter dem örtlichen Preisniveau, `--regions stuttgart`), `houses` (kleine bewohnbare Häuser zum Vermieten), `own_solar`, `auction_garages`, `flats`, `rooftop_supply`. Für das eigene Haus: `--only own_solar --consumption 4500 --heat-pump 5000 --car 2500 --price 30`; nach der EU-Genehmigung des EEG 2027 zusätzlich `--eeg-approved`. Die eigene Anlage wird mit abendlichem Laden und 350 € Betriebskosten gerechnet, der Stromverkauf an einen Betrieb mit 5 % Kundenausfall im Jahr. Das Wohnungsmodell kann ein Darlehen rechnen (`loan_pct`). Hinter einem Proxy `NODE_USE_ENV_PROXY=1` setzen. Ein Lauf über alle Bundesländer dauert ein bis zwei Minuten, mit `plot_offers` drei bis vier. `plot_offers` liest rund 200 Übersichtsseiten: höchstens einmal am Tag starten, sonst sperrt die Anzeigenseite einzelne Abrufe.

- `besteht`: erfüllt die Regel zum genannten Preis.
- `nur bis Höchstgebot`: lohnt nur, wenn der Zuschlag darunter liegt.
- Gutachten auf dem ZVG-Portal sind per robots.txt gesperrt. Der Suchlauf ruft sie nicht ab, sie müssen im Browser gelesen werden.
- Alle Ergebnisse sind Szenarien mit Annahmen, keine Anlage- oder Steuerberatung.

## Lokal starten

Du brauchst Node.js 24 und npm. Im Projektordner ausführen

```bash
npm ci
npm run dev
```

Öffne http://127.0.0.1:4173/market, lege eine Suche an und kontrolliere zuerst die Abdeckung. Prüfe bei günstigen Treffern, ob der Betrag für das ganze Grundstück gilt. Quadratmeterpreise, laufende Zahlungen, Mindestgebote und Verkehrswerte haben unterschiedliche Bedeutung. Unter `/llm` lassen sich Quellen und Preisbelege als Markdown abrufen. Beträge ohne Preisbeschriftung erscheinen als „Preis-Hinweis“: Sie zählen nie als Kaufpreis und nicht für das Budget, bleiben aber sichtbar, damit günstige Angebote nicht untergehen.

Der lokale Server bindet nur an die Loopback-Adresse und benutzt eine feste Entwickleridentität. Er legt die Daten in `.sites-runtime/grundscout.sqlite` ab. Verwende ihn nur lokal. Der gebaute Worker akzeptiert standardmäßig keinen Identitätsheader als Anmeldung. Setze die Laufzeitvariable `AUTH_MODE=trusted-sites-proxy` nur hinter einem vertrauenswürdigen Proxy, der eingehende Identitätsheader entfernt und `oai-authenticated-user-id` selbst aus der Anmeldung setzt. Der Worker darf dann ausschließlich über diesen Proxy erreichbar sein. Andere Umgebungen können mit `createWorker(getUser)` eine eigene serverseitige Identitätsprüfung einbinden.

## Architektur und Änderungen

| Aufgabe                                 | Ausgangspunkt                                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP, MCP und Aktionen                  | `src/worker.mjs`, `src/tools.mjs`, `src/scout.mjs`                                                                                          |
| Warteschlange und Abrufe                | `src/search-jobs/` (Fassade `src/search-jobs.mjs`), `src/crawler.mjs`, `src/network.mjs`, `src/source-health.mjs`                           |
| Angebotsdaten und Preisauswertung       | `src/adapters.mjs`, `src/portal-adapters.mjs`, `src/prices.mjs`, `src/offer-policy.mjs`, `src/oparl.mjs`                                    |
| Wirtschaftlichkeit und offene Nachweise | `src/finance.mjs`, `src/tax-scenario.mjs`, `src/diligence.mjs`, `src/diligence-brief.mjs`, `src/exploitation-finance.mjs`                   |
| Bestände, Cluster, Geoportale & Ausgabe | `src/market-inventory.mjs`, `src/watchlist.mjs`, `src/duplicates.mjs`, `src/parcels.mjs`, `src/llm-context.mjs`, `src/markdown-context.mjs` |
| Datenbank und Migrationen               | `db/schema.ts`, `drizzle/`, `scripts/local-db.mjs`                                                                                          |

`npm run check` prüft Syntax, ESLint, Formatierung, Tests und Build. Die Tests in `tests/` sind nach Themen benannt (inkl. Offline-Adapter-Vertragstests in `tests/adapter-contracts.test.mjs`); ihre Fixtures in `tests/fixtures/` brauchen keine Internetverbindung. Mit `npm run format` formatierst du den JavaScript-Code. GitHub Actions führt die Prüfungen bei jedem Push und Pull Request aus. Die Quelldokumente liegen in `docs/`. Node liest sie direkt. Der Build bündelt sie im Worker unter `dist/server/` und schreibt die aktuellen Werkzeugkataloge nach `dist/docs/`. Verändere dafür die Quellmodule und die Dokumentation. Veröffentliche den Code mit Git, damit Zeichenfolgen und Testdaten unverändert bleiben (`.gitattributes` erzwingt LF-Zeilenenden plattformübergreifend).

Die App-Version stammt aus `package.json`. Die Normalisierung der Preisangaben hat einen eigenen Zähler. Prüfe bei älteren Beständen `requires_normalization` und verwende die Aktionen `repair` für Suchaufträge und `repair_inventory` für Bestandsdaten. Eingefrorene Auszüge bleiben historisch.

## Quellenzugriff

Prüfe vor automatisierten Abrufen, welche Nutzung der jeweilige Anbieter gestattet. Für Kleinanzeigen, ImmoScout24 und immowelt beachtet der Abruf auch bei älteren Suchaufträgen robots.txt und stoppt bei fehlender Freigabe. Die Datei allein gibt keine vertragliche Erlaubnis. Bei eingeschränkten Portalen bleiben manuelle Quellenprüfung und erlaubte Datenimporte möglich. Eine gesperrte Quelle zählt nicht als durchsuchter Markt.

## LLM-Start

```json
{"name":"groundscout","arguments":{"action":"start","parameters":{"filters":{"state":"all","budget_eur":20000,"reserve_eur":3000}}}}
```

Anschließend `continue` mit `job_id`, solange ausführbare Aufgaben offen sind. `index` liefert kurze Markdown-Blöcke mit `next_offset`, `listing` ein Dossier über `listing_key`, `coverage` und `source_health` die tatsächliche Quellenabdeckung und Adaptergesundheit, `watchlist` beobachtete Preisrückgänge, Langläufer und Neuzugänge, `oparl_leads` kommunale Ratsvorlagen getrennt von Kaufangeboten und `diligence_brief` eine Offline-Prüfliste samt kopierbaren Anfrageentwürfen. `discovery` liefert Websuchanfragen; Ergebnisse mit `accept_discovery` und dem zugehörigen `task_key` zurückgeben. Für eine Einzelprüfung `freeze_listing`, anschließend dem ausführbaren `next_call` zu Plan und Einzelschritten folgen; für Ausschnitte `freeze`, dann die Verwertungsanleitung und strengen Modelle nutzen. [Genaue Anleitung und Parameter](docs/langsuche.md).

Die Startseite `/market` setzt Schritte fort, solange die Seite geöffnet ist und die Fortsetzung aktiviert bleibt, bietet direkte Übergaben in die Rechner und `/exploitation` sowie Watchlist-, Quellengesundheits- und Due-Diligence-Ansichten. Fortschritt bleibt gespeichert.

### Hintergrundfortsetzung

Ein Suchlauf kann auch ohne geöffnete Seite weiterlaufen. Schalte dafür beim Anlegen „Im Hintergrund weitersuchen“ ein oder später den gleichnamigen Schalter beim Lauf. Für LLMs: `start` mit `background: true` oder `control` mit `action: "background_on"` bzw. `"background_off"`. Der Server setzt solche Läufe alle 10 Minuten fort (`triggers.crons` in `dist/server/wrangler.json`, Code in `src/background.mjs`). Grenzen, Pausen und Laufsperren gelten weiter; es läuft nie mehr als ein Schritt pro Lauf gleichzeitig. Läufe mit älterer Normalisierung werden erst nach `repair` fortgesetzt. Der Stand steht unter `background.last_run`.

Die Hintergrundfortsetzung braucht eine Laufzeit mit Cron-Triggern, wie Cloudflare Workers. Bietet das Hosting keine Cron-Trigger, bleibt der Schalter wirkungslos und die Suche läuft wie bisher nur bei geöffneter Seite oder durch Werkzeugaufrufe. Laufzeitvariablen: `BACKGROUND_SEARCH=off` schaltet sie ganz ab; `BACKGROUND_MAX_JOBS` (Standard 3), `BACKGROUND_REQUESTS_PER_JOB` (12), `BACKGROUND_TIME_BUDGET_MS` (25000) und `BACKGROUND_TOTAL_TIME_BUDGET_MS` (28000) begrenzen die Arbeit pro Durchgang. Der lokale Entwicklungsserver ersetzt den Cron-Trigger durch einen Durchgang pro Minute; `DEV_BACKGROUND_INTERVAL_MS=0` schaltet das ab. `/llm` bietet stabile eingefrorene Bestände, einzelne Markdown-Dossiers und `.md`-Downloads. PDF-Berichte werden nicht erzeugt.

## Grenzen und Betrieb

100.000 logische Abrufaufgaben, 50.000 pro Host und Tiefe 8 sind veränderbare Standardgrenzen; Budgets und Sperren bleiben sichtbar. Große Listen werden in gespeicherten Teilblöcken verarbeitet. Nicht gelesene Quellen sind keine leeren Märkte. Auch eine leere Warteschlange beweist keine vollständige Internetabdeckung; `market_complete` bleibt falsch. JavaScript-Portale, Scans, Zugangssperren und fehlende Transaktionsdaten bleiben echte Grenzen. Die gehostete Anwendung hat keine eigene LLM-Websuche; dafür dient die Agenten-Schnittstelle. Optional kann eine Brave-API mit Site-Secrets konfiguriert werden. Der Browserbegleiter ist separat und seine Auszüge bleiben eingereichte, unverifizierte Angaben.

Node 24: `npm ci`, `npm test`, `NODE_USE_ENV_PROXY=1 npm run dev`, `npm run build`.

Öffentliche Adapterprüfung ohne Verbindung zur produktiven Site:

```sh
NODE_USE_ENV_PROXY=1 node scripts/audit-live.mjs 12 /tmp/grundscout-audit
```

Dieses Skript erzeugt einen lokalen privaten Recherchebestand, `.md`-Angebotsindex und prüfbare Roh-/Abdeckungsdaten. Die Schrittzahl ist ein Testumfang, kein Vollmarktnachweis.

`scripts/audit-full.mjs` prüft sämtliche MCP-Werkzeuge (75 Werkzeuge inkl. aller `groundscout`-Aktionen) gegen eine ausdrücklich isolierte `functions.sqlite` — wahlweise deterministisch offline (`node scripts/audit-full.mjs /tmp/grundscout-audit --offline`) oder mit einem eigenen lokalen Testlauf. `scripts/audit-validate.mjs` kontrolliert Funktionsabdeckung und vorhandene Ausgabeschemas, `scripts/audit-replay.mjs` jeden exportierten Datensatz samt Zitaten. Hypothetische Rechenbeispiele sind markiert. Die Regressionstests einschließlich Preis-, WFS-, Adapter-Contract- und Zugriffsgrenzen laufen über `npm test`; die Fixtures benötigen keine Internetverbindung. Die Liveprüfung benötigt öffentlich erreichbare Quellen. Dieser lokale Prüfweg ersetzt keinen authentifizierten Aufruf der veröffentlichten Site.

Bei einem Betrieb hinter Sites muss der vertrauenswürdige Zugang wie oben beschrieben eingerichtet sein. Private Daten liegen in D1; lokale `.sites-runtime/`-Daten gehören nicht ins Deployment. HTTPS-/DNS-Zielprüfung (IPv4 + IPv6 A/AAAA), Zugriffsschutz, Originprüfung, Eingabegrenzen und vorbereitete SQL-Abfragen bleiben aktiv. Kein Kontakt, Gebot oder Kauf wird automatisch ausgelöst.

[Recherche](docs/recherche.md) · [Verwertung](docs/grundstueck-verwertung.md) · [LLM-Formate](docs/llm-recherche.md) · [Quellen und Verifikation](docs/quellenausbau.md) · [Änderungen](CHANGELOG.md) · [Archiv früherer Berichte](docs/archiv/README.md)
