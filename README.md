# GrundScout

Privates, deutschsprachiges Recherchewerkzeug für Grundstücke in Deutschland. Enthält Browseroberfläche, JSON-HTTP-Endpunkte und einen stateless Streamable-HTTP-MCP-Server. Keine LLM-API oder kostenpflichtiger Suchschlüssel erforderlich.

## Start

Node.js 24 oder neuer: `npm ci`, `npm run dev`. Die lokale Entwicklung läuft ausschließlich auf `127.0.0.1:4173` und setzt eine lokale Testidentität. Diese Entwicklungsbrücke wird nicht veröffentlicht. Falls dein Rechner einen Proxy benötigt: `NODE_USE_ENV_PROXY=1 npm run dev`.

`npm test` prüft Preise, Flächen, Budget, Versteigerungsdaten, Ausschlussmerkmale, Vergleichsregeln, robots.txt und MCP-Authentifizierung. `npm run build` erstellt einen Cloudflare-kompatiblen ESM-Worker in `dist/server/index.js`.

## Werkzeuge

- `search_land`: Bundesland, Nutzung (`building`, `solar`, `all`), Quelle, Gesamtbudget, Projektreserve, hypothetische Gebotsquote, Mindestfläche und Ergebnislimit.
- `assess_land`: Bis zu 30 externe Kandidaten. Abschlag nur bei bekanntem Preis bzw. gekennzeichnetem Gebotsszenario und übergebener HTTPS-Wertreferenz. Referenzen werden nicht automatisch inhaltlich verifiziert.
- `plan_land_research`: Zielgerichtete Suchanfragen, amtliche Quellen und Prüfschritte.

MCP: `POST /mcp` mit JSON-RPC `initialize`, `tools/list`, `tools/call`, `ping` und Notifications. Protokollversionen 2024-11-05, 2025-03-26 und 2025-06-18. JSON-Antworten, kein SSE-Dauerstream und keine Sessions. `GET` antwortet mit 405. Werkzeuge sind lesend. Ihre Ergebnisse enthalten fremde, nicht vertrauenswürdige Angebotstexte.

Weitere Schnittstellen: `POST /api/search`, `/api/assess`, `/api/plan`, `GET /api/tools`, `/health`. Browser und MCP verwenden dieselbe Suchlogik. Optionale WebMCP-Registrierung erfolgt nur bei Unterstützung von `document.modelContext`.

## Quellen und Effizienz

Die ZVG-Suche fragt die zugänglichen amtlichen Suchübersichten mit den Grundstückskategorien 15, 16 und 17 über alle 16 Bundesländer ab. Geschützte Detail- und Anhangseiten werden nur verlinkt. Kleinanzeigen liefert eine begrenzte Stichprobe der ersten zwei erlaubten Suchseiten pro Suchbegriff, mit lokaler Budgetfilterung. Robots-Regeln werden vor Abrufen berücksichtigt. Keine Anmeldung, CAPTCHA-Umgehung oder gesperrten internen APIs der Quellen.

Maximal drei gleichzeitige Abrufe; Verkaufsseiten maximal zwei. Quellen haben Größen- und Zeitlimits. Resultate werden je Worker-Isolat 15 Minuten zwischengespeichert und gleichzeitige identische Abrufe zusammengeführt. Der Cache ist flüchtig und garantiert keinen überregionalen gemeinsamen Cache. Fehler einer Quelle bleiben sichtbar; kein Ersatz durch erfundene Datensätze. Abrufzeit bedeutet nicht Publikationszeit oder erneut bestätigte Objektverfügbarkeit.

## Bewertungsgrenzen

- „Unbebaut“ bestätigt weder Baurecht noch PV-Zulässigkeit. Bauland- und PV-Indizien stammen aus öffentlichen Beschreibungen.
- Verkehrswert ist kein Angebotspreis. Ein Gebotsszenario verspricht keinen Zuschlag; Wertgrenzen und bestehenbleibende Rechte werden nicht automatisch bewertet.
- Mehrere Wertangaben bleiben unaufgelöst, statt einen Gesamtwert zu erfinden.
- Der Kostenfilter verwendet bekannte Bundesland-Grunderwerbsteuer bzw. konservativ 6,5 % bei unbekanntem Bundesland, zusätzlich pauschal 1 % sonstige Gebühren bei Auktionen und 2 % bei normalen Käufen. Provision, Erschließung, Rechte und weitere Risiken sind nicht vollständig enthalten. Steuersätze sind Implementierungsannahmen (Stand Oktober 2026), keine verbindliche Beratung. Bremens Satz wurde gegen https://www.service.bremen.de/dienstleistungen/grunderwerbsteuer-9673 geprüft.
- Preisauffälligkeiten aus Verkaufsangeboten benötigen mindestens drei andere Angebote derselben PLZ, ähnlicher Fläche und Baulandkategorie. Der Vergleich verwendet Angebotspreise, keine Verkaufspreise. Duplikate werden anhand der Quell-ID entfernt; Mehrfachanzeigen desselben Grundstücks können trotzdem den Vergleich verzerren.
- BORIS-Werte dürfen nur für passende Nutzungsart, Entwicklungszustand, Stichtag und Lage angepasst verwendet werden. Das Werkzeug importiert nicht automatisch nationale Bodenrichtwertdaten.
- Die lokale Anbieter-Stichprobe ist weder eine vollständige Deutschlandabdeckung noch ein Beweis der Bebaubarkeit oder Unterbewertung. Bundeslandfilter schließen Verkaufsangebote ohne belegtes Bundesland aus.

## Hosting und Verbindung

Die private Site schützt Datenzugriffe am Hosting-Rand. Der Worker verlangt für Datenendpunkte das von Sites bestätigte Header-Feld `oai-authenticated-user-id`. Discovery liefert keine privaten Daten. Für ChatGPT/Codex wird die von Sites bereitgestellte persönliche Plugin-Verbindung verwendet. Andere MCP-Clients benötigen Unterstützung für die entsprechende OAuth-Anmeldung.

Kein Kauf, Gebot oder Kontakt mit Verkäufern wird ausgelöst. Sämtliche Prüfungen sind Recherche.
