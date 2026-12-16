# GrundScout


Privates Recherchewerkzeug für deutschlandweite Grundstücksangebote. **Markdown ist die Standardausgabe für LLMs und Downloads.** Bauland-Hinweise und mögliche Solarflächen bleiben getrennt; 20.000 € sind Gesamtbudget. Preise, Flurstücke, Baurecht und Rentabilität bleiben prüfbedürftig.

## Lokal starten

Du brauchst Node.js 24 und npm. Im Projektordner ausführen

```bash
npm ci
npm run dev
```

Öffne http://127.0.0.1:4173/market, lege eine Suche an und kontrolliere zuerst die Abdeckung. Prüfe bei günstigen Treffern, ob der Betrag für das ganze Grundstück gilt. Quadratmeterpreise, laufende Zahlungen, Mindestgebote und Verkehrswerte haben unterschiedliche Bedeutung. Unter `/llm` lassen sich Quellen und Preisbelege als Markdown abrufen.

Der lokale Server bindet nur an die Loopback-Adresse und benutzt eine feste Entwickleridentität. Er legt die Daten in `.sites-runtime/grundscout.sqlite` ab. Verwende ihn nur lokal. Der gebaute Worker akzeptiert standardmäßig keinen Identitätsheader als Anmeldung. Setze die Laufzeitvariable `AUTH_MODE=trusted-sites-proxy` nur hinter einem vertrauenswürdigen Proxy, der eingehende Identitätsheader entfernt und `oai-authenticated-user-id` selbst aus der Anmeldung setzt. Der Worker darf dann ausschließlich über diesen Proxy erreichbar sein. Andere Umgebungen können mit `createWorker(getUser)` eine eigene serverseitige Identitätsprüfung einbinden.

## Architektur und Änderungen

| Aufgabe | Ausgangspunkt |
| --- | --- |
| HTTP, MCP und Aktionen | `src/worker.mjs`, `src/tools.mjs`, `src/scout.mjs` |
| Warteschlange und Abrufe | `src/search-jobs.mjs`, `src/crawler.mjs`, `src/network.mjs` |
| Angebotsdaten und Preisauswertung | `src/adapters.mjs`, `src/prices.mjs`, `src/offer-policy.mjs` |
| Wirtschaftlichkeit und offene Nachweise | `src/finance.mjs`, `src/diligence.mjs`, `src/exploitation-finance.mjs` |
| Bestände und Ausgabe | `src/market-inventory.mjs`, `src/llm-context.mjs`, `src/markdown-context.mjs` |
| Datenbank und Migrationen | `db/schema.ts`, `drizzle/`, `scripts/local-db.mjs` |

`npm run check` prüft Syntax, ESLint, Formatierung, Tests und Build. Mit `npm run format` formatierst du den JavaScript-Code. GitHub Actions führt die Prüfungen bei jedem Push und Pull Request aus. Die Quelldokumente liegen in `docs/`. Node liest sie direkt. Der Build bündelt sie im Worker unter `dist/server/` und schreibt die aktuellen Werkzeugkataloge nach `dist/docs/`. Verändere dafür die Quellmodule und die Dokumentation. Veröffentliche den Code mit Git, damit Zeichenfolgen und Testdaten unverändert bleiben.

Die App-Version stammt aus `package.json`. Die Normalisierung der Preisangaben hat einen eigenen Zähler. Prüfe bei älteren Beständen `requires_normalization` und verwende die Aktionen `repair` für Suchaufträge und `repair_inventory` für Bestandsdaten. Eingefrorene Auszüge bleiben historisch.

## Quellenzugriff

Prüfe vor automatisierten Abrufen, welche Nutzung der jeweilige Anbieter gestattet. Für Kleinanzeigen, ImmoScout24 und immowelt beachtet der Abruf auch bei älteren Suchaufträgen robots.txt und stoppt bei fehlender Freigabe. Die Datei allein gibt keine vertragliche Erlaubnis. Bei eingeschränkten Portalen bleiben manuelle Quellenprüfung und erlaubte Datenimporte möglich. Eine gesperrte Quelle zählt nicht als durchsuchter Markt.

## Korrekturen nach dem Ausführungsaudit

- Gemeinsame Parser für Suche, Detailinspektion, Dokumentabruf und eingereichte HTML-Seiten. Hauptobjekt, Empfehlungen und Anbieterangaben werden getrennt.
- Jahres-/Monatszahlungen, Erbbaurecht, Auslandslage, negiertes Bauland, Maklerrolle und feste Provisionen erhalten eigene Felder und konservative Budgetregeln. Die Portalkategorie allein bestätigt keine Bebaubarkeit.
- Amtliche ZVG-Verweise werden tatsächlich weitergelesen. Die Landgesellschaft Sachsen-Anhalt erhält eine eigene Detailauswertung für Orientierungspreis, Gebotsuntergrenze, Teilflächen und Fristen.
- Faire Bearbeitung verschiedener Aufgabenrollen, sichere SQLite-Transaktionen und zuverlässige Freigabe eigener Laufsperren. Grenzen und wirkungslose Fortsetzungen bleiben sichtbar.
- Eindeutige Kaufpreisgrenzen und tatsächliche Szenarioergebnisse; überhöhte eingegebene Kaufpreise erhalten keine positive Szenariofreigabe.
- Wiederholbare vollständige Funktionsprüfung, Schema- und Zitatprüfung des gesamten Bestands, Grenztests und gezielte Bereinigung selbst erzeugter Testbestände. [Version-7-Prüfbericht](docs/pruefung-v7.md).

- Gemeinsamer Zahlen-/Einheitenparser; keine Budgetfreigabe für ungeklärte m²-/ha-Preise, Flächenspannen, Teilkaufbindungen oder 1-m²-Platzhalter. Pachtangebote und bereits verpachtete Kaufgrundstücke werden getrennt.
- QName-bezogene kommunale Profile, WFS-Formate je Layer, kompatible Versionen, GML-Fallback, Pagination mit Fortschrittskontrolle. Fehlende Gesamtzahlen bleiben unbekannt.
- `describe`, genaue Fehlerschemas und ausführbare Folgeaufrufe; `freeze_listing` verbindet Markt- und Snapshot-Schlüssel. `repair_inventory` aktualisiert alte Projektionen ohne neue historische Ereignisse.
- Offene Agenten-, Fehler-, Review- und gehaltene Aufgaben verhindern einen erledigten Suchstatus. Markdown wird über MCP einmal übertragen; Cursor bleiben erhalten.
- Geprüfte Grenzen und Testergebnisse: [Version-6-Bericht](docs/ausfuehrung-v6.md).

## Bisheriger Quellenausbau

- Kleinanzeigen wird über die tatsächliche Verkaufskategorie ohne verpflichtendes Stichwort gesucht: nationale Liste, 16 Bundesländer, Preisfilter als erste Suchwelle und zusätzlich die ungefilterte nationale Verkaufsliste. Alle gefundenen Folgeseiten bleiben im Arbeitsvorrat. Die irreführende Überschrift „zur Miete/Pacht“ des Portals ist kein Beweis für den Transaktionstyp; Filterlinks und konkrete Anzeigenfelder sind maßgeblich.
- Eigene Parser für KIP-Regionen, einzelne KIP-Karten und Detailfelder, laufende DIIA-Auktionen sowie Bahnliegenschaften. KIP-Länder-Einstiege führen über tatsächliche Landkreis-/Gemeindeverzeichnisse zu Angebotslisten. BImA unterscheidet strukturierte Grundstückstypen von Häusern und Mietobjekten. ZVG berücksichtigt auch gewerblich genutzte Grundstücke.
- Einstiegsquellen werden vor tiefen Detailketten gelesen. Makler bleiben enthalten und werden vorsichtig annotiert.
- Kanonische Anzeigen-IDs vereinigen wechselnde Titel/Slugs. PDF-URL-Aliase und mehrfach verlinkte Eltern erzeugen nicht mehrere Abrufe desselben Seitenfensters. Verschiedene Flurstücke mit ähnlichen Titeln werden nicht allein deshalb vereinigt.
- PDFs werden **standardmäßig nicht automatisch geladen**. Objektunterlagen bleiben gezielt nachladbar; allgemeine Merkblätter werden nicht an jedes Dossier angehängt. Gelesene PDF-Texte werden als Markdown mit Originalseitenbezug bereitgestellt. Originaldateien bleiben Quellen, keine künstlich erzeugten MD-Beweise.
- Kompakte Markdown-Indizes und Dossiers ersetzen Markdown mit eingebettetem Voll-JSON. Regeln einmal pro Kontextblock; Risiken, Preisarten, Quellen und offene Prüfungen bleiben sichtbar. JSON/XML/JSONL und Rohtext bleiben gezielt abrufbar.
- `/mcp` zeigt 12 zentrale Werkzeuge, einschließlich `groundscout` als kontrolliertem Arbeitsplatz. `/mcp/advanced` zeigt alle 71 Werkzeuge. Bestehende Funktionen bleiben über MCP und API aufrufbar.
- Die LLM erhält persistente Websuchanfragen und kann ihre verfügbaren Webwerkzeuge nutzen. Links werden übernommen und vom Server anschließend tatsächlich gelesen; eine Modellangabe wird kein Nachweis. Ohne konfigurierten Such-API-Schlüssel werden standardmäßig keine 192 potenziell gesperrten Suchmaschinenabrufe versucht.
- Alte Suchbestände lassen sich in begrenzten Schritten bereinigen: Dubletten, Miet-/Gesuchquarantäne, symbolische Preise und aufgeschobene PDF-Arbeit. Originalhistorie und eingefrorene Bestände bleiben erhalten.

## LLM-Start

```json
{"name":"groundscout","arguments":{"action":"start","parameters":{"filters":{"state":"all","budget_eur":20000,"reserve_eur":3000}}}}
```

Anschließend `continue` mit `job_id`, solange ausführbare Aufgaben offen sind. `index` liefert kurze Markdown-Blöcke mit `next_offset`, `listing` ein Dossier über `listing_key`, `coverage` die tatsächliche Quellenabdeckung. `discovery` liefert Websuchanfragen; Ergebnisse mit `accept_discovery` und dem zugehörigen `task_key` zurückgeben. Für eine Einzelprüfung `freeze_listing`, anschließend dem ausführbaren `next_call` zu Plan und Einzelschritten folgen; für Ausschnitte `freeze`, dann die Verwertungsanleitung und strengen Modelle nutzen. [Genaue Anleitung und Parameter](docs/langsuche.md).

Die Startseite `/market` setzt Schritte fort, solange die Seite geöffnet ist und die Fortsetzung aktiviert bleibt. Fortschritt bleibt gespeichert. `/llm` bietet stabile eingefrorene Bestände, einzelne Markdown-Dossiers und `.md`-Downloads. PDF-Berichte werden nicht erzeugt.

## Grenzen und Betrieb

100.000 logische Abrufaufgaben, 50.000 pro Host und Tiefe 8 sind veränderbare Standardgrenzen; Budgets und Sperren bleiben sichtbar. Große Listen werden in gespeicherten Teilblöcken verarbeitet. Nicht gelesene Quellen sind keine leeren Märkte. Auch eine leere Warteschlange beweist keine vollständige Internetabdeckung; `market_complete` bleibt falsch. JavaScript-Portale, Scans, Zugangssperren und fehlende Transaktionsdaten bleiben echte Grenzen. Die gehostete Anwendung hat keine eigene LLM-Websuche; dafür dient die Agenten-Schnittstelle. Optional kann eine Brave-API mit Site-Secrets konfiguriert werden. Der Browserbegleiter ist separat und seine Auszüge bleiben eingereichte, unverifizierte Angaben.

Node 24: `npm ci`, `npm test`, `NODE_USE_ENV_PROXY=1 npm run dev`, `npm run build`.

Öffentliche Adapterprüfung ohne Verbindung zur produktiven Site:

```sh
NODE_USE_ENV_PROXY=1 node scripts/audit-live.mjs 12 /tmp/grundscout-audit
```

Dieses Skript erzeugt einen lokalen privaten Recherchebestand, `.md`-Angebotsindex und prüfbare Roh-/Abdeckungsdaten. Die Schrittzahl ist ein Testumfang, kein Vollmarktnachweis.

`scripts/audit-full.mjs` prüft sämtliche MCP-Werkzeuge und LLM-Aktionen gegen eine ausdrücklich isolierte `functions.sqlite` mit eigenem lokalen Testlauf. `scripts/audit-validate.mjs` kontrolliert Funktionsabdeckung und vorhandene Ausgabeschemas, `scripts/audit-replay.mjs` jeden exportierten Datensatz samt Zitaten. Hypothetische Rechenbeispiele sind markiert. Die Regressionstests einschließlich Preis-, WFS- und Zugriffsgrenzen laufen über `npm test`; die Fixtures benötigen keine Internetverbindung. Die Liveprüfung benötigt öffentlich erreichbare Quellen. Dieser lokale Prüfweg ersetzt keinen authentifizierten Aufruf der veröffentlichten Site.

Bei einem Betrieb hinter Sites muss der vertrauenswürdige Zugang wie oben beschrieben eingerichtet sein. Private Daten liegen in D1; lokale `.sites-runtime/`-Daten gehören nicht ins Deployment. HTTPS-/DNS-Zielprüfung, Zugriffsschutz, Originprüfung, Eingabegrenzen und vorbereitete SQL-Abfragen bleiben aktiv. Kein Kontakt, Gebot oder Kauf wird automatisch ausgelöst.

[Recherche](docs/recherche.md) · [Verwertung](docs/grundstueck-verwertung.md) · [LLM-Formate](docs/llm-recherche.md) · [Quellen und Verifikation](docs/quellenausbau.md) · [Historische kritische Bewertung](docs/kritische-bewertung.md)

## Version 5 · Marktgedächtnis und bedingte Chancen

Laufübergreifende kanonische Anzeigen mit Ereignissen, gezielter Refresh und idempotenter Übernahme bestehender Jobs. Adaptive Quellen-/Rollenwahl statt Verzeichnisdominanz. GovData-Katalog erschließt reale WFS-/GeoJSON-/GML-Verkaufsdaten; Einheiten, Vermarktungsstatus und Objektstand bleiben sichtbar. `groundscout` ergänzt inventory/events/backfill/refresh/opportunities/underwrite. Die inverse Prüfung begrenzt Zielgewinn, Stressverlust und Gesamtkapital gemeinsam; ohne explizite Eingaben keine Zahlen. Recherche: [verbesserungen-v5.md](docs/verbesserungen-v5.md), [neue-suchansaetze.md](docs/neue-suchansaetze.md).
