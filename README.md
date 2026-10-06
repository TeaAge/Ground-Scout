# GrundScout 2

Deutschlandweite Grundstücksrecherche für ein Ausgangsbudget von 20.000 €. Browseroberfläche und 18 MCP-Werkzeuge verbinden Suche, belastbare Vorprüfung und Wirtschaftlichkeitsmodelle. Die bestehende private Site bleibt erhalten.

## Funktionen

- Amtliche ZVG-Suche über 16 Bundesländer und begrenzte öffentliche Kleinanzeigen-Stichprobe; Quellenstatus, Abrufzeit, Cache und ehrliche Abdeckung.
- Bauland und Solar-Prüfflächen getrennt; Preisart Angebot / Verkehrswert / Gebotsszenario bleibt erhalten.
- Ort, PLZ, ungefähre Umkreissuche, Fläche, Terminfenster, Risikoausschluss, Sortierung, Pagination, JSON- und CSV-Export.
- Erwerbsmodell mit Steuer, Gebührenmindestbetrag, angegebener Provision und Reserve; keine Vollkostengarantie.
- Wiederverkauf: Vollkosten, Halten, einfaches Darlehen, Steuerreserve, Gewinnschwelle, Preisobergrenze und drei Szenarien.
- ZVG: 10-%-Sicherheitsliquidität auf Verkehrswert, Bargebot, Rechte, Wertgrenzen und Zinsen. Sicherheit wird nicht doppelt als Kaufaufwand gezählt.
- Agrarpacht, Solarpacht, Parken/Lagerung, PV-Betrieb: Zahlungsreihe, Barwert, Betriebsamortisation, Verzögerung und Restwert.
- Strenger Wertvergleich: getrennte Angebote / Transaktionen / Gutachten bzw. BORIS; gleiche PLZ, Nutzung, Entwicklung und Erschließung; Alter, ähnliche Fläche, unabhängige Objekte und begründete Anpassungen.
- Strategieabhängige Prüfung: fehlende, behauptete, dokumentierte und blockierte Nachweise. Kritische Lücken werden nicht durch einen Durchschnitt verdeckt.
- Dauerhafte eigene Projektakten und Suchprofile in Sites D1; Eigentumsprüfung bei jedem Zugriff, Revisionen gegen versehentliches Überschreiben.
- Ausführlicher Quellenleitfaden mit 18 Themen; [vollständige Recherche](docs/recherche.md), [Schemas](docs/tool-schemas.json), [Rechenbeispiele](docs/rechenbeispiele.json).

## Entwicklung

Node 24, `npm ci`, `npm test`, `NODE_USE_ENV_PROXY=1 npm run dev`, `npm run build`.

Der lokale HTTP-Server läuft ausschließlich auf 127.0.0.1:4173. Nur diese Entwicklungsbrücke setzt die lokale Testidentität. Der produktive Worker verlangt die von Sites gesetzte `oai-authenticated-user-id`. Lokal wird dieselbe generierte SQL-Struktur mit Node SQLite genutzt; lokale Daten liegen ignoriert in `.sites-runtime/`.

D1-Schema in `db/schema.ts`; Änderungen mit `npm run db:generate`. Generierte Dateien unter `drizzle/` werden geprüft, versioniert und mit dem Worker ausgeliefert. Produktiv findet keine Laufzeit-Tabellenerzeugung statt. Bereits angewandte Migrationen bleiben unverändert.

## MCP / API

Stateless Streamable HTTP: POST `/mcp`. Discovery ohne Nutzerdaten; Tools-Aufrufe brauchen die private Sites-Anmeldung. Werkzeugdefinitionen: GET `/api/tools`. Einheitliche Browser-API: POST `/api/tool` mit `{ "name": "calculate_resale", "arguments": { "purchase_eur": 12000, "sale_eur": 20000, "state": "by" } }`. Die alten Routen `/api/search`, `/api/assess` und `/api/plan` bleiben kompatibel.

Recherche: `search_land`, `plan_land_research`, `assess_land`, `get_land_research_guide`, `list_land_sources`.

Berechnung und Prüfung: `calculate_resale`, `calculate_auction`, `calculate_land_use`, `compare_land_references`, `check_land_diligence`.

Ablage: `save_land_project`, `get_land_project`, `list_land_projects`, `delete_land_project`, `export_land_project`, `save_land_search`, `list_land_searches`, `delete_land_search`.

Die bestehende GrundScout-Verbindung bleibt derselbe private MCP-Endpunkt. Eine persönliche Plugin-Verbindung muss vom Nutzer verfügbar gemacht werden; sie wird nicht durch Quellcodeinstallation automatisch eingerichtet. Externe MCP-Clients müssen die Sites-Anmeldung unterstützen. Optionale `document.modelContext`-Registrierung erfolgt nur bei Browserunterstützung.

## Quellen und Grenzen

Live-Angebote sind nicht der gesamte Markt. Amtliche Termine können fehlen oder sich ändern. BORIS, BImA, Zoll und örtliche Quellen sind Recherchelinks, keine eingebauten vollständigen Suchadapter. ZVG-Detailseiten und Dokumente werden verlinkt; robots.txt und Weiterleitungs-/Hostgrenzen werden eingehalten. Es gibt kein CAPTCHA- oder Login-Umgehen. Maximal drei gleichzeitige Netzabrufe, 15-Minuten-Cache, gebündelte identische Anfragen, begrenzte Seitentiefe und Reaktionsgröße.

[GeoNames](https://www.geonames.org/) liefert eine bearbeitete Referenz von 8.161 eindeutigen Siedlungs-PLZ; Attribution und Bearbeitung in [geodata-attribution.md](docs/geodata-attribution.md). Bundesland und Distanzen sind abgeleitete Referenzen, keine amtlichen Flurstücksdaten. Mehrdeutige PLZ bleiben ungeklärt. Snapshot 06.10.2026.

Unterbewertung, Baurecht, Netzanschluss, Quelleninhalt und vorgelegte Unterlagen werden nicht automatisch rechtlich bestätigt. 0 % Steuerreserve bedeutet keine Steuerfreiheit. Darlehen werden ohne Tilgungsverlauf modelliert. Der PV-Beispielsatz 6,19 ct/kWh gilt nur bei passenden Voraussetzungen und Inbetriebnahmestichtag August–Dezember 2026; spätere Projekte brauchen aktuelle Werte. Pachtmittelwert 357 €/ha/Jahr stammt aus der Landwirtschaftsstatistik 2023, nicht aus einem aktuellen örtlichen Angebot. Keine automatischen Käufe, Gebote, Kontaktaufnahmen oder unbeaufsichtigten Suchläufe.

Nutzerakten sind private Kontodaten. Sie können vollständig exportiert und ausdrücklich gelöscht werden. Schreib-/Löschwerkzeuge sind entsprechend gekennzeichnet; API/MCP-Originprüfung, begrenzte Anfragen, vorbereitete SQL-Anweisungen und escaped UI-Texte schützen den Zugriff. CSV-Export schützt gegen Formelausführung durch Angebotstext.
