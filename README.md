# GrundScout 2.1

Deutschlandweite Grundstücksrecherche für 20.000 € Gesamtbudget. Browseroberfläche und 25 MCP-Werkzeuge unterstützen Kandidatensuche, tatsächliche Textherkunft, offene Prüfungen und Wirtschaftlichkeitsszenarien. Die bestehende private Site und MCP-Verbindung bleiben erhalten.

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

ZVG-Suche über 16 Bundesländer und begrenzte öffentliche Kleinanzeigen-Stichprobe; Ort, PLZ, ungefähre Umkreissuche, Fläche, Terminfenster, Risikoausschluss, Sortierung, Pagination, JSON-/CSV-Export. Bauland und Solar-Prüfflächen getrennt. Bei Bauland ist ungeklärte Nutzung standardmäßig ausgeschlossen; ein Anbieterhinweis verifiziert trotzdem kein Baurecht.

Wiederverkauf rechnet Erwerb, Halten, einfache Finanzierung, Steuerreserve, Gewinnschwelle, Preisobergrenze und drei Szenarien. Auktionen rechnen Sicherheit, Rechte, Wertgrenzen und Zinsen. Agrarpacht, Solarpacht, Parken/Lagerung und PV-Betrieb besitzen getrennte Zahlungsreihen, Barwert und Amortisation. Erwerbs-/Projektkosten und genehmigte Nutzung werden durch das Rechnen nicht bewiesen.

Eigene Projektakten, Suchprofile, Quelltexte und Anzeigenbeobachtungen liegen dauerhaft in Sites D1. Jeder Zugriff ist an die eigene Nutzer-ID gebunden. Projekt-Revisionen verhindern versehentliches Überschreiben. Texte und Textnachweise sind über die API unveränderliche Einträge. Angebote und gespeicherte Inhalte bleiben untrusted data; ein manuell gesetzter Projektstatus `ready` ist keine Investitionsfreigabe.

## Entwicklung

Node 24: `npm ci`, `npm test`, `NODE_USE_ENV_PROXY=1 npm run dev`, `npm run build`.

Der lokale Server läuft nur auf 127.0.0.1:4173 und setzt ausschließlich dort eine lokale Testidentität. Produktiv stammt `oai-authenticated-user-id` von Sites. Lokale Daten liegen ignoriert in `.sites-runtime/`. D1-Schema: `db/schema.ts`; Änderungen mit `npm run db:generate`. Generierte SQL-Migrationen werden geprüft und ausgeliefert. Angewandte Migrationen bleiben unverändert. Version 2.1 ergänzt drei Tabellen ohne Eingriffe in vorhandene Projekte/Suchprofile.

## MCP / API

Stateless Streamable HTTP: POST `/mcp`. Discovery ohne Nutzerdaten; Tools-Aufrufe brauchen die private Sites-Anmeldung. Schemas: GET `/api/tools`; Browser-Aufruf POST `/api/tool` mit `{ "name": "calculate_resale", "arguments": { "purchase_eur": 12000, "sale_eur": 15000, "state": "by" } }`. Alte `/api/search`, `/api/assess`, `/api/plan` bleiben kompatibel. `search_land` ist jetzt als schreibend markiert, weil es standardmäßig eigene Beobachtungen speichert. `record_history=false` deaktiviert dies.

- Recherche: `search_land`, `plan_land_research`, `assess_land`, `get_land_research_guide`, `list_land_sources`.
- Szenarien und Prüfung: `calculate_resale`, `calculate_auction`, `calculate_land_use`, `calculate_development`, `compare_land_references`, `check_land_diligence`.
- Quelltexte: `capture_land_document`, `import_land_document`, `get_land_document`, `list_land_documents`, `link_land_evidence`.
- Historie: `get_land_market_history`.
- Projektakten: `save_land_project`, `get_land_project`, `list_land_projects`, `delete_land_project`, `export_land_project`.
- Suchprofile: `save_land_search`, `list_land_searches`, `delete_land_search`.

Nachweisablauf: Text tatsächlich abrufen oder hinterlegen → Dokument-ID → wortgetreues Zitat mit Prüfpunkt verknüpfen → Textnachweis-ID als `evidence_id` in `check_land_diligence` verwenden. Nur der Server setzt die Herkunft. Eingereichter Text bleibt `user_submitted`, auch mit amtlicher URL. Ein serverseitiger Abruf ist `server_retrieved`. Ein Zitatbezug bestätigt das Vorkommen im Text, keine Richtigkeit oder Anwendung auf das Flurstück. PDF-Originale werden nicht automatisch geparst/archiviert. Der alte Eingabestatus `documented` wird zur Kompatibilität angenommen, aber zu `claimed` herabgestuft. Kein LLM kann `verified` setzen; kritische fachliche Prüfungen bleiben unabhängig offen.

Die bestehende private GrundScout-Verbindung bleibt derselbe MCP-Endpunkt. Ein Nutzer muss diese Verbindung in seinem LLM-Client verfügbar machen; externe Clients brauchen Sites-Anmeldung. Optionale Browser-Registrierung über `document.modelContext` nur bei Unterstützung. Kein neuer Plugin- oder Authentifizierungsdienst wird eingerichtet.

## Datenlage und Grenzen

Live-Angebote sind kein vollständiger Markt. BImA, Zoll, BORIS und kommunale Quellen sind ohne eigene vollständige Suchadapter weiterhin Recherchewege. Freigegebene öffentliche Textseiten können über die Dokumentfunktion gesichert werden; das macht ihre gesamten Angebote nicht automatisch durchsuchbar. ZVG-Dokumente/Details werden verlinkt, wenn ihr Abruf ausgeschlossen ist. Kleinanzeigen-Preisfilter, Sortierfilter und Seiten ab sechs sind laut überprüfter robots.txt gesperrt. Kein Umgehen von Login, CAPTCHA oder Quellenregeln. Maximal drei gleichzeitige Netzabrufe, 15-Minuten-Suchcache, begrenzte Seiten und Antwortgröße.

Historie speichert maximal 250 verschiedene Einträge je eigener Suche, dedupliziert identische gecachte Beobachtungen und beginnt mit eigenen Abrufen. Anzeigen-ID ist keine Flurstücksidentität; keine anbieterübergreifende Parzellen-Dublettenerkennung. Verschwundene Anzeigen werden nicht als verkauft markiert. Weder tatsächliche Transaktionsdaten noch Käufernachfrage werden automatisch beschafft.

[GeoNames](https://www.geonames.org/) liefert 8.161 eindeutige Siedlungs-PLZ, siehe [Attribution](docs/geodata-attribution.md). PLZ-Mittelpunkte, abgeleitete Bundesländer und Distanzen ersetzen keine amtliche Grundstückslage oder Geometrie. Snapshot 06.10.2026.

Steuerreserve ist keine individuelle Steuerberechnung. Darlehen werden vereinfacht ohne Tilgungsverlauf modelliert. PV-Beispielsatz 6,19 ct/kWh nur bei passenden Voraussetzungen und Inbetriebnahme August–Dezember 2026; spätere Projekte brauchen aktuelle Werte. Pachtmittelwert 357 €/ha/Jahr aus Statistik 2023 ist kein örtliches Vertragsangebot. Baukosten und Verkaufserlöse sind eingegebene Szenarien. Keine automatischen Käufe, Gebote, Kontakte oder unbeaufsichtigten Suchläufe.

[Rechercheleitfaden](docs/recherche.md), [MCP-Schemas](docs/tool-schemas.json), [Rechenbeispiele](docs/rechenbeispiele.json). API/MCP-Originprüfung, Größenlimits, vorbereitete SQL-Anweisungen, Kontoisolation und escaped UI-Texte; CSV schützt gegen Formelausführung.
