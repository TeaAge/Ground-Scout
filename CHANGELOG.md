# Änderungen

Neueste Änderungen zuerst. Ältere Prüfberichte liegen in [docs/archiv](docs/archiv/README.md).

## Investitionssuche für kleine Budgets

- Neuer Befehl `npm run plots` (`src/plot-finder.mjs`): sucht billige Bauplätze in acht Ländern, findet über Straße und genaue Fläche das Flurstück (auch zwei nebeneinander), fragt den amtlichen Richtwert ab, misst Breite, Hang und Hochwasser und nennt den Höchstpreis. In Nord-Rheinland-Pfalz prüft er zusätzlich, ob der Flächennutzungsplan dort Baufläche zeigt. Warnt vor schmalem Zuschnitt, vor Nachbarhäusern auf der Grenze (Nordrhein-Westfalen) und vor früheren, höheren Preisen, die niemand zahlte. Kataster jetzt auch für Hessen, Niedersachsen, Nordrhein-Westfalen und Rheinland-Pfalz.
- Neuer Befehl `npm run contracts` (`src/public-contracts.mjs`): liest die amtlichen Vergabedaten, zählt Bieter je Arbeit, listet Lose ohne Gebot und offene Ausschreibungen mit Frist und Hürden und nennt für Schulfahrten mit einem Fahrzeug das Mindestgebot.
- Neuer Befehl `npm run credits` (`src/eco-credits.mjs`): zählt im amtlichen Ökokontoverzeichnis von Mecklenburg-Vorpommern, wie schnell Ökopunkte wirklich verkauft werden, sucht dazu magere Äcker in den Ausschreibungen der BVVG und nennt das Höchstgebot. Rechnet auch eine kleine Firma durch, die Ökokonten auf fremdem Land entwickelt.
- Ausschreibungen: „Ackerfläche“ galt als Grünland und bekam den falschen Richtwert. Behoben; Bodenpunkte und Ackeranteil werden jetzt mitgelesen.
- Neuer Befehl `npm run rental` (`src/rental-assets.mjs`): zählt Mieten in öffentlichen Buchungskalendern von Verleihern und rechnet damit Saunen und Kühlanhänger durch. Beide fallen durch.
- Neuer Befehl `npm run tenders` (`src/state-tenders.mjs`): liest die offenen Ausschreibungen der BVVG, sucht das Flurstück im Kataster, prüft Zufahrt und Bauland-Zone und nennt das höchste Gebot, das die Entscheidungsregel noch erfüllt.
- Kleine Firmen (`npm run business`): acht Ideen mit Eigenarbeit im Vergleich, mit bezahlter Arbeitszeit, Bürostunden, Anlaufzeit und Verlust bei Abbruch (`src/service-business.mjs`). Mit `--offers` zusätzlich Firmen aus der öffentlichen Nachfolgebörse nexxt-change mit Höchstpreis aus Gewinn und Arbeitszeit (`src/firm-offers.mjs`).
- Neuer Befehl `npm run option` (`src/building-option.mjs`): sucht billige Gärten und Wiesen neben Bauplätzen und nennt die Chance auf Baurecht, ab der sich eine Bauvoranfrage vor dem Kauf lohnt.
- Auktionsgrundstücke: amtlicher Bodenrichtwert jetzt auch für Sachsen. Wo er fehlt, nennt der Bericht den Richtwert, ab dem sich ein Agrarlos zum Limit lohnt.
- Kataster in Thüringen: Straßen, Flurstücksnummern, Gehölz und Luftbild werden richtig gelesen; bisher galt dort jedes Grundstück als ohne Zufahrt.
- Neuer Befehl `npm run sublet`: sucht große Lagerräume, vergleicht sie mit kleinen in der Nähe und rechnet raumweise Weitervermietung mit fester Miete und mit Umsatzmiete.
- Firmenrechnung: Rauchwarnmelder erneuern als neue Idee, dazu Umsatzsteuer nach Überschreiten der Kleinunternehmergrenze und Zusatzkosten für eine zweite Leistung.
- Waldstücke messen (`npm run forest`, `src/forest.mjs`): findet das Flurstück im Kataster, liest Baumhöhe, Holzmasse und Baumarten aus den freien Satellitenkarten des DLR und nennt den Höchstpreis. Kataster und Luftbild jetzt auch für Sachsen und Thüringen.
- Neuer Suchlauf `scripts/find-investments.mjs` und MCP-Aktion `investment_hunt`: suchen, bewerten, in eine Rangfolge bringen. Ausgabe als Markdown oder JSON.
- Unverkaufte Auktionsgrundstücke (`auction_land`, `src/auction-land.mjs`): Grundstücke von fünf Auktionshäusern, die kein Gebot bekamen und im Nachverkauf zum festen Limit zu haben sind. Liest Liste und Kataloge, trennt Bauplätze und Äcker, fragt in Brandenburg und Mecklenburg-Vorpommern den amtlichen Bodenrichtwert ab und rechnet Aufgeld, Steuer, Notar, Pacht und drei Verkaufsszenarien. Bauplätze in eingetragenen Bodendenkmalen fallen in Brandenburg heraus; bei Äckern nennt es einen Angebotspreis unter dem Limit, wenn der höchstens 15 % darunter liegt. In Brandenburg und Mecklenburg-Vorpommern findet die Suche das Flurstück im Kataster und meldet fehlende Zufahrt, Waldanteil und (Brandenburg) Schutzgebiete. `npm run invest` startet alles mit einem Befehl und legt ein Luftbild mit Grundstücksgrenze ab; `AGENTS.md` beschreibt Ablauf und Gegenprüfung für Agenten.
- Zins- und Prämienplan (`src/bank-offers.mjs`): Festgeld oder wechselnde Neukundenzinsen (die bessere Variante gewinnt) und Kontoprämien für ein Jahr, mit Steuergrenze von 256 €, bezahlter Arbeitszeit, Ausfall der Prämien und dem besten Dauerzins als Vergleich. Eigene Regel, weil das Kapital gesichert ist.
- Altersvorsorgedepot (`src/pension-depot.mjs`): Zulagen und Steuererstattung nach dem Gesetz ab 2027, Vergleich mit denselben Fonds im normalen Depot, Börsenabsturz vor der Rente und vorzeitiger Ausstieg. Lohnt sich nach dieser Rechnung vor allem mit Kindern und kleinem Beitrag.
- Geprüft und nicht aufgenommen: Vermietung von Kühl-, Toiletten- und Autotransportanhängern, Hüpfburgen, Containern und Lagerflächen sowie Aktien mit garantierter Ausgleichszahlung. Für die Vermietung fehlten damals belegte Buchungszahlen (jetzt `npm run rental`); bei den Aktien überwiegt das Risiko nach Vertragsende.
- Bauplätze aus Zwangsversteigerungen (`src/court-plots.mjs`): kaufen unter Gerichtswert, freischneiden, Bauvoranfrage, verkaufen. Geplant wird mit höchstens 85 % des Gerichtswerts und 30 Monaten bis zum Verkauf; schlechter Fall 20 % weniger, harter Fall 40 % weniger Erlös, beide nach fünf Jahren. In Niedersachsen wird der amtliche Bodenrichtwert abgefragt.
- Inserierte Bauplätze (`plot_offers`): höchstens 65 % des unteren Viertels der Nachbarplätze, Kaufpreis mit Notar, höchstens 25 % Verhandlung. Nie besser als „knapp“, weil der Grund für den niedrigen Preis unbekannt ist.
- Hat ein früherer Termin nicht einmal die Hälfte des Gerichtswerts gebracht, plant das Tool den Verkauf mit 60 % statt 85 % des Gerichtswerts.
- Gutachtenauszüge (`src/appraisals.mjs`): Mängel, Abzüge, Bodenrichtwert, Baurecht, Grundbuchlasten, Hausgeld und Marktmiete von zvnow.de. Mit diesen Angaben trägt sich derzeit keine der versteigerten Wohnungen zu einem erreichbaren Gebot.
- Wohnungen aus Zwangsversteigerungen (`src/court-flats.mjs`): alle laufenden Verfahren aus dem offenen Datenabruf von zvg-pilot.de, Miet- und Preisvergleich am Ort, Höchstgebot samt gesetzlicher Wertgrenzen, Verkaufserlös durch den Gutachterwert gedeckelt. Ausgeschlossen sind Bruchteile, Erbbaurechte, Hochhäuser in Sanierungsgebieten, Kernsanierungen und behördliche Verfahren.
- Garten- und Freizeitgrundstücke (`src/garden-deals.mjs`): für Stuttgart Vergleich mit tatsächlich gezahlten Preisen aus dem Marktbericht des Gutachterausschusses, sonst nur mit Angeboten und dann höchstens „knapp“. Wiesen zählen als Grünland, große Flächen mit Abschlag, Schutzgebiete am genannten Punkt, zwei Höchstpreise mit und ohne genehmigte Hütten.
- Garagen und Stellplätze aus Zwangsversteigerungen mit Mietvergleich im Umkreis von 15 km, Höchstgebot und nötiger Mindestmiete (`src/auction-garages.mjs`).
- Wohnungen mit Miet- und Kaufvergleich am Ort, Renovierungsstufe und Höchstpreis (`src/flat-deals.mjs`).
- Solaranlage in Eigenleistung für das eigene Haus mit Teilepreisen aus aktuellen Anzeigen, Wärmepumpen- und E-Auto-Last (`src/own-solar.mjs`).
- Kleine alte Häuser als eigene Strategie mit Heizungs- und Zustandserkennung, örtlichen Mieten und Vergleichspreisen ohne Neubauwerbung (`src/house-deals.mjs`).
- Stromverkauf an Betriebe: Kundenausfall fließt in das Urteil ein. Eigene Solaranlage: nötiger Strompreis, Laden am Abend, Urteil erst nach EU-Genehmigung.
- Wohnungsmodell mit Bankdarlehen, Garagenmodell mit Pachtland und Maklerkosten.
- `calculateIRR` fand bei späten Kosten (Rückbau, Ersatzgeräte) trotz Gewinn keine Rendite; behoben.
- Dachanlage mit Stromverkauf an den Gebäudenutzer, standardmäßig ohne EEG-Vergütung gerechnet (`src/rooftop-supply.mjs`).
- Einheitliche Regel `DECISION_RULE`: mindestens 9 % Basis-IRR nach Steuern und bezahlter Eigenarbeit, mindestens 2 % im Stressfall, Kapital im Budget.
- Stromverkauf an Betriebe: Lastprofile für Restaurant und Bäckerei, Ersparnis des Kunden als Bedingung, schlechter Fall zusammen mit Kundenausfall.
- Geprüft und verworfen: Brennholzhandel, Wald kaufen und in kleinen Stücken verkaufen, Containerhof, Lagerhof, versetzte Altanlagen, Gerätevermietung, vermietete Wohnungen und Garagen zum Angebotspreis, Hundewiese im Außenbereich, Erbbaugrundstücke und verpachtete Kleingärten.

## Unveröffentlicht

- **Sicherheits- & Budget-Härtung (Phase 2 Audit-Fixes C1–C16, B1–B6, N1–N12):**
  - SSRF-Schutz in `src/network.mjs` auf vollständige IPv6-Normalisierung (inkl. 6to4 `2002::/16`, Teredo `2001::/32`, `2001:db8::/32`), parallele `A`+`AAAA`-DoH-Auflösung, fail-closed 3xx-Redirects ohne `Location`, gehashte Cache-Header-Keys, sichere `robots.txt`-Wildcard-Kollapsierung und begrenzte Caches gehärtet.
  - KIP-Adapter und einheitliche Cross-Portal-Preisnormalisierung (`src/portal-adapters.mjs`, `src/offer-policy.mjs`): `€/m²`-Preise und fixe Euro-Provisionen werden niemals als Gesamtkaufpreis oder Prozentwert fehlinterpretiert; `mergeListing` zerstört re-beobachtete Nicht-Kaufpreis-Details nicht mehr; `selection: 'budget'` und `acquisitionSQL` schließen reservierte, mehrdeutige und ungeprüfte Angebote mit `ceil()`-Parität aus.
  - `groundscout`-Fassade wahrt Standard-Sortierung (`price`), Detailstufen (`dossier`), explizite Format-Overrides und `background`-Status; `repairInventory` repariert auch geänderte Legacy-`listing_key`s sicher; `requestDocument` reaktiviert aufgeschobene PDFs explizit; `robots.txt`-Ausschlüsse zählen als `blocked`; Markdown-URLs bleiben ohne `\_`-Escaping intakt; deutsche Grenzgrundstücke („nahe Schweiz/Österreich/Frankreich“) werden nicht mehr fälschlich als Ausland blockiert; `search_land({ source: 'sale' })` trennt Auktionen sauber; `saveRecords` schreibt normalisierte Datensätze in `market_observations`; `waiting_agent` verhindert falschen `exhausted`-Status; frische `market_inventory`-Details hydrieren neue Suchläufe.
  - `.gitattributes` erzwingt LF-Zeilenenden; kompakte `src/postal-regions.json` und originale Test-Fixtures wiederhergestellt; `drizzle-orm` aus Runtime-`dependencies` in `devDependencies` verschoben (`npm audit --omit=dev`: 0 Schwachstellen); `scripts/audit-full.mjs --offline` ermöglicht reproduzierbare Offline-Vollprüfungen; DB-Migration `0006` ergänzt Index `(owner_id, observed_at)`.
  - `/market`- und Haupt-UI ergänzt um dynamische Version/Werkzeuganzahl, deutsche Status-/Enum-Labels sowie Schaltflächen für `repair_inventory`, `retry` und `delete`.
- **Neue Features (F1–F8):**
  - **F1 Watchlist (`get_land_watchlist` / `watchlist` + `/market`):** Beobachtete Kaufpreissenkungen (ohne mehrdeutige/unbestätigte Preise), Langläufer (30/60/90+ Tage) und Neuzugänge (`sale_confirmed: false`, `undervaluation_verified: false`).
  - **F2 OParl-Ratsinformations-Adapter (`search_oparl_leads` / `oparl_leads`):** Öffentliche OParl-JSON-APIs als Frühindikatoren (`lead_type: 'municipal_agenda_lead'`, `not_an_offer: true`, `price_eur: null`), strikt getrennt nach Bauland vs. Solar und getrennt von Kaufbeständen.
  - **F3 Cross-Portal-Duplikat- & Cluster-Erkennung (`src/duplicates.mjs`):** Deterministische Hinweise (`possible_duplicate_keys`, `identity_verified: false`, kein Auto-Merge) inkl. Erkennung möglicher Direktangebote neben Maklerinseraten in Dossiers, Markdown und `/market`.
  - **F4 Flurstück-/Gemarkungs-Extraktor & Amtliche Geoportal-Deeplinks (`src/parcels.mjs`):** Strukturierte zitierte Flurstücksangaben (`status: 'source_claim'`, `parcel_identity_verified: false`) und bundeslandspezifische amtliche Read-Only-Geoportal-Links in Dossiers und Verwertungsplänen.
  - **F5 Deutscher Steuer- & Haltedauer-Szenariohelfer (`src/tax-scenario.mjs`):** Optionale explizite Eingaben für § 23 EStG (1.000-€-Freigrenze, kein Freibetrag!) und 3-Objekt-Grenze in `calculate_resale`, `underwrite_land_scenario`, `calculate_land_cashflows` und UI (`tax_advice: false`, `tax_verified: false`).
  - **F6 Quellen-/Adapter-Gesundheitsmonitor (`get_land_source_health` / `source_health` + `tests/adapter-contracts.test.mjs`):** Aggregierte Erfolgs-, Sperr-, Fehler-, Prüf- und 0-Treffer-Quoten pro Host/Adapter sowie Offline-Vertragstests für alle 9 Adapter.
  - **F7 Markdown-Due-Diligence-Checkliste & Anfrageentwürfe (`export_land_diligence_brief` / `diligence_brief`):** Offline-Prüfliste und kopierbare Anfrageentwürfe für Gemeinde, Bauamt und Verkäufer (`manual_human_action_only: true`, keinerlei automatisierter Versand).
  - **F8 Direkte Übergabe `/market` → Rechner & `/exploitation`:** Ein-Klick-Übergabe beobachteter Eckdaten (Verkehrswert niemals als Kaufpreis) sowie direkter Sprung in eingefrorene Verwertungspläne (`investment_ready: false`).
- **Hintergrundfortsetzung:** Suchläufe können ohne geöffnete Seite weiterlaufen. Schalter beim Anlegen und am Lauf unter `/market`, für LLMs `background: true` bei `start` sowie `control` mit `background_on`/`background_off`. Der Worker hat dafür einen Cron-Trigger (alle 10 Minuten) und einen `scheduled`-Handler; Grenzen, Pausen, Gesamt-Zeitbudget (`BACKGROUND_TOTAL_TIME_BUDGET_MS`) und Laufsperren gelten weiter. Abschaltbar mit `BACKGROUND_SEARCH=off`.
- Beträge ohne Preisbeschriftung, etwa „1.200 qm für 18.500,- €“, erscheinen als **Preis-Hinweis**, solange keine andere Preisangabe bekannt ist: in Ergebnislisten, Karten unter `/market`, LLM-Dossiers (`price.unlabeled_amount_hints` mit Zitat) und Markdown. Ein Hinweis ist nie ein Kaufpreis und geht nicht in das Budgetmodell ein. Kosten, Gebühren, Miete/Pacht, verneinte und symbolische Beträge sowie Bieterverfahren werden nicht als Hinweis übernommen.
- Zahlungszeiträume vor dem Betrag werden erkannt: „Erbbauzins jährlich 1.200 €“, „Jahrespacht 250 €“, „monatliche Miete 80 €“.
- Normalisierungsversion 9: Bestehende Bestände mit `repair` bzw. `repair_inventory` aktualisieren; Ergebnislisten zeigen Hinweise bereits beim Lesen.
- `src/search-jobs.mjs` ist in Module unter `src/search-jobs/` aufgeteilt; die bisherigen Importe bleiben gültig.
- ESLint prüft die empfohlenen Regeln; absichtlich ignorierte Fehler sind kommentiert. Abhängigkeiten mit Sicherheitshinweisen aktualisiert (drizzle-orm, linkedom, ajv, drizzle-kit).
- Testdateien nach Themen statt Versionen benannt, historische Berichte nach `docs/archiv/` verschoben.

## Version 7 · Korrekturen nach dem Ausführungsaudit

- Gemeinsame Parser für Suche, Detailinspektion, Dokumentabruf und eingereichte HTML-Seiten. Hauptobjekt, Empfehlungen und Anbieterangaben werden getrennt.
- Jahres-/Monatszahlungen, Erbbaurecht, Auslandslage, negiertes Bauland, Maklerrolle und feste Provisionen erhalten eigene Felder und konservative Budgetregeln. Die Portalkategorie allein bestätigt keine Bebaubarkeit.
- Amtliche ZVG-Verweise werden tatsächlich weitergelesen. Die Landgesellschaft Sachsen-Anhalt erhält eine eigene Detailauswertung für Orientierungspreis, Gebotsuntergrenze, Teilflächen und Fristen.
- Faire Bearbeitung verschiedener Aufgabenrollen, sichere SQLite-Transaktionen und zuverlässige Freigabe eigener Laufsperren. Grenzen und wirkungslose Fortsetzungen bleiben sichtbar.
- Eindeutige Kaufpreisgrenzen und tatsächliche Szenarioergebnisse; überhöhte eingegebene Kaufpreise erhalten keine positive Szenariofreigabe.
- Wiederholbare vollständige Funktionsprüfung, Schema- und Zitatprüfung des gesamten Bestands, Grenztests und gezielte Bereinigung selbst erzeugter Testbestände. [Version-7-Prüfbericht](docs/archiv/pruefung-v7.md).

## Version 6

- Gemeinsamer Zahlen-/Einheitenparser; keine Budgetfreigabe für ungeklärte m²-/ha-Preise, Flächenspannen, Teilkaufbindungen oder 1-m²-Platzhalter. Pachtangebote und bereits verpachtete Kaufgrundstücke werden getrennt.
- QName-bezogene kommunale Profile, WFS-Formate je Layer, kompatible Versionen, GML-Fallback, Pagination mit Fortschrittskontrolle. Fehlende Gesamtzahlen bleiben unbekannt.
- `describe`, genaue Fehlerschemas und ausführbare Folgeaufrufe; `freeze_listing` verbindet Markt- und Snapshot-Schlüssel. `repair_inventory` aktualisiert alte Projektionen ohne neue historische Ereignisse.
- Offene Agenten-, Fehler-, Review- und gehaltene Aufgaben verhindern einen erledigten Suchstatus. Markdown wird über MCP einmal übertragen; Cursor bleiben erhalten.
- Geprüfte Grenzen und Testergebnisse: [Version-6-Bericht](docs/archiv/ausfuehrung-v6.md).

## Version 5 · Marktgedächtnis und bedingte Chancen

Laufübergreifende kanonische Anzeigen mit Ereignissen, gezielter Refresh und idempotenter Übernahme bestehender Jobs. Adaptive Quellen-/Rollenwahl statt Verzeichnisdominanz. GovData-Katalog erschließt reale WFS-/GeoJSON-/GML-Verkaufsdaten; Einheiten, Vermarktungsstatus und Objektstand bleiben sichtbar. `groundscout` ergänzt inventory/events/backfill/refresh/opportunities/underwrite. Die inverse Prüfung begrenzt Zielgewinn, Stressverlust und Gesamtkapital gemeinsam; ohne explizite Eingaben keine Zahlen. Recherche: [verbesserungen-v5.md](docs/archiv/verbesserungen-v5.md), [neue-suchansaetze.md](docs/neue-suchansaetze.md).

## Bisheriger Quellenausbau (Versionen 3 und 4)

- Kleinanzeigen wird über die tatsächliche Verkaufskategorie ohne verpflichtendes Stichwort gesucht: nationale Liste, 16 Bundesländer, Preisfilter als erste Suchwelle und zusätzlich die ungefilterte nationale Verkaufsliste. Alle gefundenen Folgeseiten bleiben im Arbeitsvorrat. Die irreführende Überschrift „zur Miete/Pacht“ des Portals ist kein Beweis für den Transaktionstyp; Filterlinks und konkrete Anzeigenfelder sind maßgeblich.
- Eigene Parser für KIP-Regionen, einzelne KIP-Karten und Detailfelder, laufende DIIA-Auktionen sowie Bahnliegenschaften. KIP-Länder-Einstiege führen über tatsächliche Landkreis-/Gemeindeverzeichnisse zu Angebotslisten. BImA unterscheidet strukturierte Grundstückstypen von Häusern und Mietobjekten. ZVG berücksichtigt auch gewerblich genutzte Grundstücke.
- Einstiegsquellen werden vor tiefen Detailketten gelesen. Makler bleiben enthalten und werden vorsichtig annotiert.
- Kanonische Anzeigen-IDs vereinigen wechselnde Titel/Slugs. PDF-URL-Aliase und mehrfach verlinkte Eltern erzeugen nicht mehrere Abrufe desselben Seitenfensters. Verschiedene Flurstücke mit ähnlichen Titeln werden nicht allein deshalb vereinigt.
- PDFs werden **standardmäßig nicht automatisch geladen**. Objektunterlagen bleiben gezielt nachladbar; allgemeine Merkblätter werden nicht an jedes Dossier angehängt. Gelesene PDF-Texte werden als Markdown mit Originalseitenbezug bereitgestellt. Originaldateien bleiben Quellen, keine künstlich erzeugten MD-Beweise.
- Kompakte Markdown-Indizes und Dossiers ersetzen Markdown mit eingebettetem Voll-JSON. Regeln einmal pro Kontextblock; Risiken, Preisarten, Quellen und offene Prüfungen bleiben sichtbar. JSON/XML/JSONL und Rohtext bleiben gezielt abrufbar.
- `/mcp` zeigt 12 zentrale Werkzeuge, einschließlich `groundscout` als kontrolliertem Arbeitsplatz. `/mcp/advanced` zeigt alle 71 Werkzeuge. Bestehende Funktionen bleiben über MCP und API aufrufbar.
- Die LLM erhält persistente Websuchanfragen und kann ihre verfügbaren Webwerkzeuge nutzen. Links werden übernommen und vom Server anschließend tatsächlich gelesen; eine Modellangabe wird kein Nachweis. Ohne konfigurierten Such-API-Schlüssel werden standardmäßig keine 192 potenziell gesperrten Suchmaschinenabrufe versucht.
- Alte Suchbestände lassen sich in begrenzten Schritten bereinigen: Dubletten, Miet-/Gesuchquarantäne, symbolische Preise und aufgeschobene PDF-Arbeit. Originalhistorie und eingefrorene Bestände bleiben erhalten.
