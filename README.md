# GrundScout 7.0

Privates Recherchewerkzeug für deutschlandweite Grundstücksangebote. **Markdown ist die Standardausgabe für LLMs und Downloads.** Bauland-Hinweise und mögliche Solarflächen bleiben getrennt; 20.000 € sind Gesamtbudget. Preise, Flurstücke, Baurecht und Rentabilität bleiben prüfbedürftig.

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

`scripts/audit-full.mjs` prüft sämtliche MCP-Werkzeuge und LLM-Aktionen gegen eine ausdrücklich isolierte `functions.sqlite` mit eigenem lokalen Testlauf. `scripts/audit-validate.mjs` kontrolliert Funktionsabdeckung und vorhandene Ausgabeschemas, `scripts/audit-replay.mjs` jeden exportierten Datensatz samt Zitaten. Hypothetische Rechenbeispiele sind markiert. Alle 270 Regressionstests einschließlich Preis-, WFS- und Zugriffsgrenzen laufen über `npm test`; die Fixtures benötigen keine Internetverbindung. Die Liveprüfung benötigt öffentlich erreichbare Quellen. Dieser lokale Prüfweg ersetzt keinen authentifizierten Aufruf der veröffentlichten Site.

Produktive Nutzeridentität und Zugangsschutz kommen von Sites. Private Daten liegen in D1; lokale `.sites-runtime/`-Daten gehören nicht ins Deployment. Version 4 nutzt dieselben Tabellen und bewahrt vorhandene Projekte, Nachweise und Bestände. HTTPS-/DNS-Zielprüfung, Zugriffsschutz, Originprüfung, Eingabegrenzen und vorbereitete SQL-Abfragen bleiben aktiv. Kein Kontakt, Gebot oder Kauf wird automatisch ausgelöst.

[Recherche](docs/recherche.md) · [Verwertung](docs/grundstueck-verwertung.md) · [LLM-Formate](docs/llm-recherche.md) · [Quellen und Verifikation](docs/quellenausbau.md) · [Historische kritische Bewertung](docs/kritische-bewertung.md)

## Version 5 · Marktgedächtnis und bedingte Chancen

Laufübergreifende kanonische Anzeigen mit Ereignissen, gezielter Refresh und idempotenter Übernahme bestehender Jobs. Adaptive Quellen-/Rollenwahl statt Verzeichnisdominanz. GovData-Katalog erschließt reale WFS-/GeoJSON-/GML-Verkaufsdaten; Einheiten, Vermarktungsstatus und Objektstand bleiben sichtbar. `groundscout` ergänzt inventory/events/backfill/refresh/opportunities/underwrite. Die inverse Prüfung begrenzt Zielgewinn, Stressverlust und Gesamtkapital gemeinsam; ohne explizite Eingaben keine Zahlen. Recherche: [verbesserungen-v5.md](docs/verbesserungen-v5.md), [neue-suchansaetze.md](docs/neue-suchansaetze.md).
