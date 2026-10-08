# Gespeicherte deutschlandweite Suche · GrundScout 3.0

Stand: 8. Oktober 2026. Der Fortschritt gehört dem angemeldeten Nutzer. Die neue Suche ersetzt die kleine Stichprobe als bevorzugten Einstieg; `search_land` bleibt eine begrenzte Schnellabfrage.

## Anlage und Fortsetzung

```json
{"name":"create_land_search_job","arguments":{"title":"Deutschland · bis 20.000 € Gesamtbudget","filters":{"state":"all","budget_eur":20000,"reserve_eur":3000},"max_requests":20000,"max_pages_per_host":5000,"max_depth":6}}
```

Die zurückgegebene `job_id` exakt verwenden. `run_land_search_job` arbeitet einen kurzen Schritt, speichert jede bereits verarbeitete Seite und plant Folgen. Kein einzelner Aufruf liest unbegrenzt weiter. Standard 12 Aufgaben / 25 Sekunden; bis 30 / 45 Sekunden. Eine Lease verhindert zwei konkurrierende Schritte; nach Ablauf einer abgebrochenen Lease werden unvollständige Aufgaben wieder aufgenommen. Bereits geparste große Listen werden als `record_batch` fertig gespeichert, auch wenn das HTTP-Budget ausgeschöpft ist.

```json
{"name":"run_land_search_job","arguments":{"job_id":"EXAKTE_JOB_ID","request_budget":12,"time_budget_ms":25000}}
```

Ergebnis prüfen: `frontier.queued`, `step`, `limits`, `status`, `run_active`, `requests_attempted`, `records`, `task_breakdown`. Ein leerer Schritt mit `another_step_running` bedeutet einen aktiven anderen Aufruf. Kein schneller Retry-Loop. `paused` zuerst ausdrücklich fortsetzen. Bei `budget_paused` Grenzen mit `control_land_search_job` / `increase_limits` erhöhen, wenn weiterer Arbeitsumfang gewünscht ist. Offene Aufgaben werden nicht verworfen.

`requests_attempted` zählt logische Abrufaufgaben, nicht jedes Netzwerkpaket. DNS, robots und PDF-Cache können hiervon abweichen. `source_hosts_discovered` zählt Hosts geplanter Quellen, nicht nachgewiesene vollständige Datenbanken. Gespeicherte Anzeigen sind nicht gleich eindeutig identifizierten Flurstücken.

## Abdeckung aktiv nachbearbeiten

`get_land_search_tasks` für jeden Status paginieren:

- `blocked`: HTTP 401/403/429 oder CAPTCHA; Host wird nicht automatisch weiter angefragt. Kein Umgehen von Zugangsschutz. `retry_land_search_job` nimmt blockierte Aufgaben nur mit ausdrücklich gesetztem `include_blocked` auf.
- `error`: Netzwerk-/Formatfehler. Originalmeldung prüfen; gezielt erneut versuchen oder einen anderen öffentlichen Einstiegslink ergänzen.
- `held`: Host- oder Tiefengrenze. Limits erhöhen oder die gewollte Begrenzung im Abschlussbericht nennen.
- `review`: JavaScript, leere/unerkannte Objektstruktur, übergangene Angebotsblöcke, Textgrenze, Suchanbieter-Ergebnisgrenze oder OCR-Fall. Kein stillschweigendes „dort existiert nichts“.

Bei leerer Warteschlange zusätzliche amtliche Verkäufe und regionale Quellen recherchieren. Webseiten- und Suchmaschinen-URLs sind zunächst Hinweise. `import_land_search_urls` nimmt bis 200 konkrete öffentliche URLs pro Aufruf auf, mit `page`, `pdf` oder `sitemap`. Die Folgeaufrufe lesen ihren tatsächlichen Inhalt. Eine eingetragene Kategorie oder angeblich amtliche URL verifiziert keine Behörde und keinen Angebotstext.

`market_complete=false` bleibt auch bei `known_frontier_exhausted=true`. Nicht indexierte, unzugängliche, falsch klassifizierte, neue oder nur über Formulare verfügbare Angebote können fehlen. Ein leerer bekannter Arbeitsvorrat beweist keinen vollständigen Markt und keine beste verfügbare Investition.

## Anzeigen lesen und günstigere Fälle auswählen

`list_land_search_results` nutzt SQL-Pagination (`offset`, `limit`, `next_offset`). `use=building` zeigt positive Bauland-Hinweise, `solar` mögliche Solar-Prüfflächen; das ist keine Genehmigung. `selection=budget` verwendet bekannte Verkaufspreise plus Landessteuer, Gebührenmindestbetrag, angegebene/erkannte Provision und Reserve. Auktionen, offene und mehrdeutige Preise bekommen daraus keine Budgetbestätigung. `all`, `unpriced` und `review` bleiben separat lesbar. Die konfigurierten Landes-, Quellen-, Flächen-, Orts-/PLZ-, groben Radius-, Termin- und Risiko-Einschränkungen gelten für diese Ergebnisansichten; sämtliche Rohbeobachtungen bleiben gespeichert und lassen sich über einen Snapshot des Suchlaufs erfassen. Nutzungswahl und Sortierung stammen aus der Ergebnisabfrage. Die Schnellabfrage-spezifischen Seiten-/Ergebnisbudgets begrenzen keinen Langsuchlauf.

Gesuche und eindeutige Mietangebote werden nicht als Kaufangebote aufgenommen. Quadratmeterpreise werden nur mit passender Fläche hochgerechnet. Baugebietsanzeigen mit unklarer Preiseinheit und symbolische VB-Preise bleiben offen. Aus Empfehlungen auf einer Detailseite werden keine Objektwerte übernommen. Angebote mit Gebäudeanteil können dennoch im Bestand stehen und müssen vor der Verwendung als unbebautes Land abgegrenzt werden.

`get_land_search_listing` mit `market_listing_key` lädt ein bestimmtes Objekt unabhängig von wechselnder Sortierposition. Mehrere Preis-/Flächenstände können als ungelöste Quellenkonflikte erscheinen. ZVG-ID, Objekt-URL und manche kommunalen FID-Aliase helfen beim Zusammenführen; sie sind keine allgemein zuverlässige Flurstücksidentität.

Maklerhinweise beziehen sich auf beobachteten Text oder bekannte Vermittlerdomains. Ein Marktplatz allein ist kein Vermittlungsnachweis. Ein Hinweis auf breitere Vermarktung ist eine Rechercheheuristik, kein belegter Renditeabschlag. Die Anzeige bleibt enthalten.

## Stabile LLM-Verwertung

Live-Sortierungen können sich durch neue Daten verschieben. Für reproduzierbare Verwertungspläne `snapshot_land_search_job` benutzen. Bis 5.000 Datensätze pro Ausschnitt; `next_offset` verfolgen, maximal 20 eigene LLM-Bestände. `list_land_llm_listings` → `get_land_llm_listing` → `plan_land_exploitation` → `get_land_exploitation_step`. Keine vollständige Liste in einen einzigen Modellkontext kopieren. `export_land_search_context` und der Snapshot-Export geben ganze Anzeigen innerhalb eines Zeichenbudgets mit Fortsetzung zurück; Zeichenbudget ist keine exakte Tokenzahl.

Unterlagen gezielt nachladen: `list_land_search_documents` / `get_land_search_document` geben gespeicherte PDF-Textfenster, Hashes, Seitenumfang und Textfortsetzung aus. Langsuche liest PDF in Fenstern von zehn Seiten und plant weitere Seiten bis zum Dateiende. Das Größenlimit bleibt 6 MB. Scans ohne Text brauchen OCR; OCR wird nicht automatisch behauptet. Nicht jedes PDF ist ein neues Verkaufsangebot; Gutachten und allgemeine Bieterhinweise werden nicht zu synthetischen Grundstücken kombiniert.

Eine LLM darf aus Quelltext oder eigenen Eingaben keinen verifizierten Rechtsstatus herstellen. Gewinn ist erst als Szenario mit vollständig benannten Erwerbs-, Entwicklungs-, Finanzierungs-, Halte-, Verkaufs-, Steuer- und Risikokosten berechenbar. Fehlende Annahmen bleiben offen. Das beste rechnerische Szenario kann wegen Baurecht, Rechten, Eigentumsumfang oder fehlender Nachfrage nicht umsetzbar sein.

## Such-API und optionaler Browser

DuckDuckGo-HTML kann gesperrt sein. `get_land_search_capabilities` nennt den konfigurierten Anbieter. Optional Brave: `LAND_SEARCH_PROVIDER=brave` und `LAND_SEARCH_BRAVE_KEY` als Secret; bestehende Site-Anmeldung bleibt privat. Ohne Schlüssel wird bei ausgewähltem Brave ein sichtbarer Konfigurationsfehler ausgegeben. API-Ergebnisgrenzen werden als Review ausgewiesen. Eine API ergänzt Quellensuche, sie macht daraus keine Vollmarktdeckung.

Für öffentliche JavaScript-Seiten kann der lokale Begleiter einen DOM-Auszug erstellen. Voraussetzung: Chromium und separat installiertes `puppeteer-core`, oder `--module` auf einen bestehenden lokalen Moduleinstieg. Ein URL pro Zeile, anschließend:

```sh
NODE_USE_ENV_PROXY=1 node scripts/browser-capture.mjs --urls urls.txt --out captures.jsonl --job-id EXAKTE_JOB_ID --chromium /usr/bin/chromium
```

Keine angemeldeten Profile, kein CAPTCHA-Löser. Der Begleiter prüft öffentliche HTTPS-Ziele und Größenlimits, entfernt Skripte/Navigation aus der Kopie und meldet Fehler statt stiller Kürzung. Jede JSONL-Zeile ist ein Argumentobjekt für `import_land_rendered_page`. Der importierte Inhalt bleibt `user_submitted_browser_html`; behaupteter Aufnahmezeitpunkt oder `capture_complete=true` erzeugen keine unabhängige Herkunftsprüfung. Ein selbst abrufbarer öffentlicher JSON-Adapter ist deshalb vorzuziehen. Der Browserbegleiter ersetzt keine vollautomatische Produktions-Renderfarm.
