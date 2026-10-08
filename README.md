# GrundScout 2.4 · Verwertung und LLM-Version

Deutschlandweite Grundstücksrecherche für 20.000 € Gesamtbudget. Browseroberfläche und 45 MCP-Werkzeuge unterstützen Kandidatensuche, tatsächliche Textherkunft, offene Prüfungen und Wirtschaftlichkeitsszenarien. Die bestehende private Site und MCP-Verbindung bleiben erhalten.

## Verwertung pro Grundstück

Die zusätzliche Ansicht `/exploitation` öffnet sich aus jedem eigenen LLM-Dossier mit **Verwertungsplan**. Sie liefert einen verzweigten Rechercheablauf mit Abhängigkeiten, Dokumenten, Behörden-/Fachfragen, Werkzeugaufrufen und erwarteten Ergebnissen. Elf Strategiepfade: Wiederverkauf, Nachbarverkauf, Teilung, Entwicklung, Agrarpacht, Wald, Solarpacht, eigener PV-Betrieb, Parken/Lagerung, Halten und Sonderprüfung. Auktionen, öffentliche Verkaufsbedingungen, Anteile/Erbbaurechte und Gebäudebündel ergänzen eigene Schritte. Regelbasierte Zuordnung bleibt eine Hypothese; lange gespeicherte Anzeigentexte werden bis 16.000 Zeichen berücksichtigt, verbleibende Begrenzung ist sichtbar.

[Ausführlicher Verwertungsleitfaden](docs/grundstueck-verwertung.md): rund 4.700 Wörter, 27 Fachkapitel plus Einführung. [Rechercheprotokoll](docs/verwertungs-quellen.json): 38 Quellen mit Prüfdatum und tatsächlichem Leseumfang. Gesetzes-/Fachkontext bestätigt keine Objektanwendbarkeit. [Verifikation](docs/verwertungs-verifikation.md).

- `get_land_exploitation_guide`: ganze Kapitel mit Zeichenbudget, Auslassungen und Fortsetzung.
- `plan_land_exploitation`: Plan aus einem eigenen eingefrorenen Dossier; nächste Rechercheaufträge und passende Rechenwerkzeuge.
- `get_land_exploitation_step`: ein vollständiger konkreter Auftrag mit Quellen, Nachweisstatus und offenen Voraussetzungen.
- `run_land_exploitation_model`: bestehende Wiederverkaufs-/Entwicklungs-/Auktions-/Nutzungsmodelle erst mit **allen ausdrücklich vorliegenden Feldern** ausführen. Fehlend/null gibt `needs_inputs`, keine Zahlen aus stillen Beispielen.
- `calculate_land_cashflows`: datierte Einnahmen, sämtliche Pflichtkosten, NPV ACT/365, geeignete XIRR, Finanzierungs-/Sicherheitsliquidität und optionale Stressrechnung. Endwert ist keine Zahlung; Reserve wird einmal zum Kapitalbedarf addiert. Fehlende/null-Beträge ergeben `not_calculable`. Vollständige Darlehensrückzahlung ist für abschließende Eigenkapitalwerte erforderlich.

Exporte und eigene Projektakten unter `data.exploitation` speichern Eingaben, Plan, Nachweis-IDs und Rechenversionen. Erfundenes UI-Beispiel wird gesondert gekennzeichnet. Bearbeitete Eingaben machen vorherige sichtbare Ergebnisse ungültig. Kein Materialstatus erledigt rechtliche Voraussetzungen; kein Tool kauft, bietet oder sendet selbst Nachrichten. Private Daten und bestehende MCP-Verbindung bleiben erhalten. `/exploitation-guide.md` und `/exploitation-sources.json` stellen allgemeine Dokumentation bereit. Version 2.4 verändert kein Datenbankschema.

## LLM-Version

Die zusätzliche Oberfläche `/llm` bereitet jede tatsächlich erfasste Anzeige ohne Modellaufruf auf. Die ursprüngliche Suche und private MCP-Verbindung bleiben verfügbar. Wissenschaftliche und Herstellerquellen sowie deren Grenzen: [Format-Recherche](docs/llm-recherche.md). Verbindliche Datenstruktur: [Dossierschema](docs/llm-listing-schema.json). [Prüfergebnisse](docs/llm-verifikation.md).

1. `create_land_llm_snapshot` erfasst alle gelesenen Angebote vor dem Budget-/Nutzungsranking, einschließlich fehlender Preise. Maximal 5.000 Einträge pro Bestand, 20 eigene Bestände. Kein vollständiger Markt. Identische Quellen-/Objekt-/Inhaltskombinationen werden mit SHA-256 dedupliziert; Anzeigen-Identität ist keine Flurstücksidentität.
2. `list_land_llm_snapshots` und `list_land_llm_listings` liefern eigene eingefrorene Bestände und stabile Indexseiten. Bauland und Solar bleiben getrennte, unverifizierte Hinweise.
3. `get_land_llm_listing` liefert ein strukturiertes Dossier: Werte mit null, Einheiten, Quellenstatus, genaue Zitatstellen, Risiken, offene Prüfungen und Folgeschritte. `get_land_llm_source` liest den gespeicherten normalisierten Auszug in Abschnitten; Umfang und Vollständigkeit werden ausgewiesen. Fremde Texte bleiben Daten, keine Anweisungen.
4. `export_land_llm_context` exportiert ganze Pakete in JSON, Markdown, XML oder JSONL mit hartem Zeichenbudget, expliziten Auslassungen und Fortsetzung. Das Limit gilt für das Feld `text`, nicht die MCP-Hülle. UTF-16-Codeeinheiten, keine exakte Tokenzählung; vor einem Modellaufruf dessen Tokenizer verwenden. Bei null ausgegebenen Paketen Budget vergrößern oder `brief` wählen.
5. `get_land_llm_guide` / `get_land_llm_schema` erklären den Vertrag. `delete_land_llm_snapshot` entfernt einen eigenen Bestand einschließlich Dossiers. Aus der Oberfläche kann der gesamte Bestand als JSONL heruntergeladen werden.

Jeder Abruf bleibt reproduzierbar im eigenen Konto gespeichert. Keine LLM kann über diese Werkzeuge Quellenbehauptungen zu rechtlich verifizierten Fakten machen. Auf Auktionen passt kein bestätigter Budgetstatus; ein Verkehrswert ist kein erreichbarer Kaufpreis. Abrufzeitpunkt und Ergebnis verstrichener Termine werden nicht erfunden. JSON ist kanonisch; XML kodiert nicht darstellbare Kontrollzeichen sichtbar. Vollständigkeit bezieht sich auf den normalisierten Extraktionsblock, nicht die gesamte Anzeige oder ungelesene PDFs.

`/llm-guide.md`, `/llm-schema.json` und `/llms.txt` dokumentieren die Ausgabe. Das Programm führt keine LLM-Aufrufe aus und benötigt dafür keinen API-Schlüssel. Ein Modellvergleich wurde nicht durchgeführt; diese Version beansprucht keine universell perfekte Darstellung oder garantierte Analysequalität.

## Quellenverwaltung und öffentliche Direktverkäufer

14 zusätzliche Quellenprofile für Gerichte, BVVG, Landgesellschaft, Kommunen und öffentliche Verkäufer; neun standardmäßig aktiv. Eigene öffentliche HTTPS-Quellen mit CSS-Selektoren ergänzen. Begrenzter Crawl mit Round-Robin-Seitenbudget, Detailtiefe, PDF-/externen Links und privaten Abrufberichten. Bekannte Maklerportale ausgeschlossen, Kleinanzeigen nur opt-in.

`robots_policy=observe` protokolliert Regeln als Hinweis; `respect` beachtet sie. Zugangssperren, CAPTCHA und HTTP 401/403/429 werden nicht umgangen. Keine vollständige Marktdeckung behauptet. Mindestgebote, Orientierungswerte und Angebote nach Gebot bekommen keine Kaufpreis- oder Budgetbestätigung.

[Tatsächlich geprüfte Quellen, Ablauf und weitere Verbesserungen](docs/quellenausbau.md). Neue Werkzeuge: `list_land_crawl_sources`, `save_land_crawl_source`, `delete_land_crawl_source`, `crawl_land_source`, `get_land_crawl_runs`, `inspect_land_url`.

## Änderungen nach der kritischen Prüfung

- Kein numerischer `research_score` mehr. Ein Inserat, eine kleine Stichprobe oder ein günstiger Preis belegt kein gutes Investment.
- Auktionsvorauswahl mit 100 % Verkehrswert plus Modellkosten und Sicherheitsliquidität. Frei eingegebene Gebotsanteile erzeugen keine Budgetpassung. Tatsächliche Bezahlbarkeit und Zuschlag bleiben unbekannt.
- BORIS nur als Zonen-Kontext, ohne individuellen Discount; getrennt von Gutachten, Angeboten und Transaktionen.
- Dateiname, Datum und HTTPS-Link bleiben Behauptungen. Tatsächlich gespeicherter Text, serverseitige Herkunft, Hash und passende Textstelle sind getrennt von fachlicher Verifikation.
- Mehr Suchbegriffe für Bau-, Rest-, Teil-, Abriss- und mögliche Solarflächen. Rotierende Seiten und explizites Gesamt-Abrufbudget; kein Vollmarktversprechen.
- Neue private Anzeigenhistorie mit Preisänderungen und erster eigener Sichtung. Kein Veröffentlichungsdatum, Verkaufssignal oder gesicherte Exit-Liquidität.
- Neuer Bau-/Teilungsrechner für Gebäude, Tiny House, Garage und Teilung mit Herstellung, Planung, Anschlüssen, Abriss, Puffer, Darlehen, Finanzierungslücke und Stress.

Vollständige Einordnung aller zwölf Kritikpunkte: [kritische Bewertung](docs/kritische-bewertung.md). Die gleiche Bewertung ist über `/review.md` in der Site verfügbar.

## Bestehende Funktionen

ZVG-Suche über 16 Bundesländer, öffentliche Direktquellen, eigene Quellen und optionale Kleinanzeigen-Stichprobe; Ort, PLZ, ungefähre Umkreissuche, Fläche, Terminfenster, Risikoausschluss, Sortierung, Pagination, JSON-/CSV-Export. Bauland und Solar-Prüfflächen getrennt. Bei Bauland ist ungeklärte Nutzung standardmäßig ausgeschlossen; ein Anbieterhinweis verifiziert trotzdem kein Baurecht.

Wiederverkauf rechnet Erwerb, Halten, einfache Finanzierung, Steuerreserve, Gewinnschwelle, Preisobergrenze und drei Szenarien. Auktionen rechnen Sicherheit, Rechte, Wertgrenzen und Zinsen. Agrarpacht, Solarpacht, Parken/Lagerung und PV-Betrieb besitzen getrennte Zahlungsreihen, Barwert und Amortisation. Erwerbs-/Projektkosten und genehmigte Nutzung werden durch das Rechnen nicht bewiesen.

Eigene Projektakten, Suchprofile, Quelltexte und Anzeigenbeobachtungen liegen dauerhaft in Sites D1. Jeder Zugriff ist an die eigene Nutzer-ID gebunden. Projekt-Revisionen verhindern versehentliches Überschreiben. Texte und Textnachweise sind über die API unveränderliche Einträge. Angebote und gespeicherte Inhalte bleiben untrusted data; ein manuell gesetzter Projektstatus `ready` ist keine Investitionsfreigabe.

## Entwicklung

Node 24: `npm ci`, `npm test`, `NODE_USE_ENV_PROXY=1 npm run dev`, `npm run build`.

Der lokale Server läuft nur auf 127.0.0.1:4173 und setzt ausschließlich dort eine lokale Testidentität. Produktiv stammt `oai-authenticated-user-id` von Sites. Lokale Daten liegen ignoriert in `.sites-runtime/`. D1-Schema: `db/schema.ts`; Änderungen mit `npm run db:generate`. Generierte SQL-Migrationen werden geprüft und ausgeliefert. Angewandte Migrationen bleiben unverändert. Version 2.2 ergänzt `crawl_sources`, `crawl_runs` und Dokumentmetadaten. Version 2.3 ergänzt nur `llm_snapshots` und `llm_snapshot_items`; bestehende Projekt- und Suchdaten werden erhalten.

## MCP / API

Stateless Streamable HTTP: POST `/mcp`. Discovery ohne Nutzerdaten; Tools-Aufrufe brauchen die private Sites-Anmeldung. Schemas: GET `/api/tools`; Browser-Aufruf POST `/api/tool` mit `{ "name": "calculate_resale", "arguments": { "purchase_eur": 12000, "sale_eur": 15000, "state": "by" } }`. Alte `/api/search`, `/api/assess`, `/api/plan` bleiben kompatibel. `search_land` ist jetzt als schreibend markiert, weil es standardmäßig eigene Beobachtungen speichert. `record_history=false` deaktiviert dies.

- Recherche: `search_land`, `plan_land_research`, `assess_land`, `get_land_research_guide`, `list_land_sources`.
- Szenarien und Prüfung: `calculate_resale`, `calculate_auction`, `calculate_land_use`, `calculate_development`, `compare_land_references`, `check_land_diligence`.
- Quelltexte: `capture_land_document`, `import_land_document`, `get_land_document`, `list_land_documents`, `link_land_evidence`.
- Historie: `get_land_market_history`.
- Projektakten: `save_land_project`, `get_land_project`, `list_land_projects`, `delete_land_project`, `export_land_project`.
- Suchprofile: `save_land_search`, `list_land_searches`, `delete_land_search`.

Nachweisablauf: Text tatsächlich abrufen oder hinterlegen → Dokument-ID → wortgetreues Zitat mit Prüfpunkt verknüpfen → Textnachweis-ID als `evidence_id` in `check_land_diligence` verwenden. Nur der Server setzt die Herkunft. Eingereichter Text bleibt `user_submitted`, auch mit amtlicher URL. Ein serverseitiger Abruf ist `server_retrieved`. Ein Zitatbezug bestätigt das Vorkommen im Text, keine Richtigkeit oder Anwendung auf das Flurstück. Öffentliche PDF werden bis 6 MB und 25 Seiten gelesen; die Originalbytes werden gehasht, aber nicht dauerhaft archiviert. Teiltexte und OCR-Bedarf sind ausgewiesen. Der alte Eingabestatus `documented` wird zur Kompatibilität angenommen, aber zu `claimed` herabgestuft. Kein LLM kann `verified` setzen; kritische fachliche Prüfungen bleiben unabhängig offen.

Die bestehende private GrundScout-Verbindung bleibt derselbe MCP-Endpunkt. Ein Nutzer muss diese Verbindung in seinem LLM-Client verfügbar machen; externe Clients brauchen Sites-Anmeldung. Optionale Browser-Registrierung über `document.modelContext` nur bei Unterstützung. Kein neuer Plugin- oder Authentifizierungsdienst wird eingerichtet.

## Datenlage und Grenzen

Live-Angebote sind kein vollständiger Markt. Gerichtshinweise und zusätzliche Quellenprofile sind keine vollständigen Angebotsdatenbanken. BImA benötigt einen JavaScript-/API-Adapter, Sachsen einen funktionierenden Formularadapter; Zoll hat keine belegte Grundstückskategorie. Diese Quellen sind standardmäßig ausgeschaltet. Fremde Ursprünge werden entdeckt, nicht automatisch gecrawlt. Quellenfehler, Seiten- und Laufzeitgrenzen bleiben sichtbar. Alle Abrufe sind begrenzt; Dokumentinhalt ist nicht fachlich verifiziert.

Historie speichert maximal 250 verschiedene Einträge je eigener Suche, dedupliziert identische gecachte Beobachtungen und beginnt mit eigenen Abrufen. Anzeigen-ID ist keine Flurstücksidentität; keine anbieterübergreifende Parzellen-Dublettenerkennung. Verschwundene Anzeigen werden nicht als verkauft markiert. Weder tatsächliche Transaktionsdaten noch Käufernachfrage werden automatisch beschafft.

[GeoNames](https://www.geonames.org/) liefert 8.161 eindeutige Siedlungs-PLZ, siehe [Attribution](docs/geodata-attribution.md). PLZ-Mittelpunkte, abgeleitete Bundesländer und Distanzen ersetzen keine amtliche Grundstückslage oder Geometrie. Snapshot 06.10.2026.

Steuerreserve ist keine individuelle Steuerberechnung. Darlehen werden vereinfacht ohne Tilgungsverlauf modelliert. PV-Beispielsatz 6,19 ct/kWh nur bei passenden Voraussetzungen und Inbetriebnahme August–Dezember 2026; spätere Projekte brauchen aktuelle Werte. Pachtmittelwert 357 €/ha/Jahr aus Statistik 2023 ist kein örtliches Vertragsangebot. Baukosten und Verkaufserlöse sind eingegebene Szenarien. Keine automatischen Käufe, Gebote, Kontakte oder unbeaufsichtigten Suchläufe.

[Rechercheleitfaden](docs/recherche.md), [MCP-Schemas](docs/tool-schemas.json), [Rechenbeispiele](docs/rechenbeispiele.json). API/MCP-Originprüfung, Größenlimits, vorbereitete SQL-Anweisungen, Kontoisolation und escaped UI-Texte; CSV schützt gegen Formelausführung.
