# GrundScout 3.0

Privates Werkzeug für deutschlandweite Grundstücksrecherche mit 62 MCP-Funktionen. Die neue Startseite `/market` sammelt Anzeigen in gespeicherten, fortsetzbaren Suchläufen. Bauland-Hinweise und mögliche Solarflächen bleiben getrennt. 20.000 € sind Gesamtbudget; ein günstiger Anzeigenpreis beweist weder Baurecht noch Rentabilität.

## Langsuche statt kleiner Stichprobe

36 Quellenprofile, 77 zusätzlich recherchierte Einstiegslinks und 192 regionale Suchanfragen bei deutschlandweiter Suche. Amtliches ZVG-Portal für alle 16 Länder und tatsächliche Detailseiten, Gemeinden, Landgesellschaften, öffentliche Verkäufer, Auktionsanbieter, Portale und Makler. BImA besitzt einen eigenen Adapter für die öffentliche JSON-Schnittstelle mit Pagination. Eigene Quellen und zusätzliche Links aus einer LLM-Websuche können jederzeit ergänzt werden.

Folgeseiten, externe Quellen, Objektseiten, Sitemaps und PDF-Seitenfenster werden in einer dauerhaften Warteschlange verfolgt. Ein abgebrochener Aufruf verliert den Suchfortschritt nicht. Die Standardgrenzen betragen 20.000 logische Abrufe, 5.000 Seiten pro Host und Tiefe 6; sie können erhöht werden. Gespeicherte Daten aus großen Listen werden ohne weitere Netzabrufe in kleinen Blöcken vervollständigt. Rohangebote bleiben vor der Budgetauswahl gespeichert, auch oberhalb des Budgets oder ohne Preis.

**Maklerfilter deaktiviert.** Angebote mit erkennbarer Vermittlung erhalten einen Hinweis: Breitere Vermarktung kann die Chance auf einen unentdeckten Preisvorteil verringern. Das ist keine statistisch belegte Gewinnprognose und kein Ausschlussgrund. Ein Portal allein beweist keine Maklervermittlung. Beobachtete Provisionsangaben fließen als unverifizierte Annahme in das Kostenmodell ein.

Kein seriöser Crawler kann nachweisen, alle Grundstücksangebote des Internets zu erfassen. GrundScout meldet deshalb offene Aufgaben, Fehler, Sperren, Parsergrenzen und fehlende Daten. `market_complete` bleibt falsch. Ein abgearbeiteter bekannter Arbeitsvorrat ist keine Vollmarktdeckung. JavaScript-Portale und Scans benötigen teilweise zusätzliche Bearbeitung; CAPTCHA, Login und technische Zugangssperren werden nicht umgangen. `robots_policy=observe` protokolliert Regeln, `respect` beachtet sie.

## Empfohlener LLM-Ablauf

1. `get_land_search_capabilities` liest tatsächliche Adapter und Suchmaschinenkonfiguration.
2. `create_land_search_job` legt einen privaten Lauf an. `run_land_search_job` wiederholen, solange offene Aufgaben vorhanden sind; Daten- und Seitenlimits mitprüfen.
3. `get_land_search_tasks` mit `error`, `blocked`, `held` und `review` lesen. Quellen, die nicht ausgelesen wurden, sind keine leeren Märkte. Nachrecherchierte Links mit `import_land_search_urls` ergänzen.
4. `list_land_search_results` paginiert Anzeigen und Kostenmodelle. `get_land_search_listing` lädt eine einzelne Anzeige über einen stabilen Schlüssel. `export_land_search_context` exportiert ganze Anzeigen innerhalb eines Zeichenbudgets.
5. `snapshot_land_search_job` friert Ausschnitte ein; `next_offset` für weitere Ausschnitte verfolgen. Danach `plan_land_exploitation` und `get_land_exploitation_step` für jeden interessanten Fall nutzen.
6. Tatsächliche Dokumente und Zitate prüfen. `run_land_exploitation_model` und `calculate_land_cashflows` rechnen nur ausdrücklich eingetragene Annahmen. Unbekannte Kosten sind nicht null. Grundbuch, Baurecht, Erschließung, Rechte, Exit und vollständige Projektkosten bleiben zu klären.

Die Website setzt Schritte automatisch fort, solange sie geöffnet ist und die Fortsetzung aktiviert bleibt. Eine LLM kann Schritte über mehrere Sitzungen ausführen. Es gibt keinen behaupteten unbeaufsichtigten Dauerlauf nach dem Schließen. `control_land_search_job` pausiert, setzt fort oder erhöht Grenzen; `retry_land_search_job` wiederholt Fehler ausdrücklich. Nutzerbezogene Daten bleiben privat.

## Suchmaschinen und JavaScript-Seiten

Standard ist öffentliche DuckDuckGo-HTML-Suche. Sie kann technisch blockiert werden; dann bleiben die konkreten Behörden-/Verkäuferquellen nutzbar, und die Sperre wird angezeigt. Optional: `LAND_SEARCH_PROVIDER=brave` und das Site-Secret `LAND_SEARCH_BRAVE_KEY`. Die API hat eigene Ergebnis- und Tarifgrenzen; Zugangsdaten werden nicht ausgegeben. Es ist kein Schlüssel vorkonfiguriert.

Der optionale lokale Begleiter `scripts/browser-capture.mjs` liest öffentliche Browserdarstellungen mit separat installiertem `puppeteer-core`. Übergabe über `import_land_rendered_page`. Auch ein so eingereichter DOM-Auszug bleibt `user_submitted_browser_html`, kein unabhängiger Behördennachweis. Der gehostete HTTP-Crawler führt kein beliebiges JavaScript aus. [Ablauf und Grenzen](docs/langsuche.md).

## Bestehende Recherche, Nachweise und Modelle

45 bisherige Funktionen bleiben erhalten: begrenzte Schnellabfrage `search_land`, eigene Quellen, Suchprofile und Projektakten, Historie, Dokumente und Textnachweise, LLM-Bestände und Verwertungspläne; Wiederverkauf, Auktion, Entwicklung, Agrar-/Solarpacht, Parken/Lagerung, PV und datierte Zahlungsreihen. [Verwertungsleitfaden](docs/grundstueck-verwertung.md), [Recherche](docs/recherche.md), [LLM-Kontext](docs/llm-recherche.md).

Kein numerischer Investment-Score. BORIS ist Zonenkontext, kein individueller Verkehrswert. Mindestangebote, Orientierungspreise, Angebots- und Verkehrswerte bleiben getrennt. Ein frei gewählter Auktionsgebotsanteil erzeugt keine bestätigte Budgetpassung. Ein Dateiname, eine URL oder eine Modellbehauptung erzeugt keinen verifizierten Prüfpunkt. Serverabruf und Zitatvorkommen belegen Herkunft bzw. Textvorkommen, keine rechtliche Anwendung auf ein Flurstück. [Historische kritische Bewertung](docs/kritische-bewertung.md).

Anzeigenidentitäten, ZVG-IDs und bestimmte kommunale FID-Aliase werden zusammengeführt; widersprüchliche Werte bleiben sichtbar. Das ersetzt keine flurstücksübergreifende Dublettenprüfung. Erste Sichtung ist kein Veröffentlichungsdatum, verschwundene Anzeige kein Verkauf. Transaktionspreise und Käufernachfrage werden nicht automatisch beschafft. PLZ-Mittelpunkte von [GeoNames](docs/geodata-attribution.md) ersetzen keine amtliche Lage oder Grundstücksgeometrie.

## Entwicklung und Betrieb

Node 24: `npm ci`, `npm test`, `NODE_USE_ENV_PROXY=1 npm run dev`, `npm run build`.

Lokal: 127.0.0.1:4173 mit ausschließlicher lokaler Testidentität. Produktiv kommt die Identität von Sites. POST `/api/tool` mit `{ "name": "create_land_search_job", "arguments": {} }`; Schemas unter `/api/tools`, MCP unter `/mcp`. Alte API-Routen bleiben kompatibel. Quelle, Aufgaben, Dokumente, Projekte und Bestände sind an die angemeldete Nutzer-ID gebunden. UI-Texte werden escaped; HTTPS-/DNS-Zielprüfung, Größenlimits, vorbereitete SQL-Anweisungen und Originprüfung bleiben aktiv.

Sites D1 speichert private Daten. `db/schema.ts` und `npm run db:generate`; generierte SQL prüfen, frühere Migrationen unverändert lassen. Version 3.0 ergänzt `search_jobs`, `search_tasks`, `search_listings` und `search_documents`. Lokale `.sites-runtime/`-Daten werden nicht veröffentlicht. Build-Artefakte und Schema-Migrationen gehören in das Sites-Paket. [Quellen und Verifikation](docs/quellenausbau.md), [MCP-Schemas](docs/tool-schemas.json).

Keine automatischen Nachrichten, Käufe oder Gebote. Steuerreserve, Verkaufserlös, Baukosten und Genehmigungen bleiben ungeprüfte Szenarioannahmen.
