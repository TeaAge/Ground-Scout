# Änderungen

Neueste Änderungen zuerst. Ältere Prüfberichte liegen in [docs/archiv](docs/archiv/README.md).

## Unveröffentlicht

- **Hintergrundfortsetzung:** Suchläufe können ohne geöffnete Seite weiterlaufen. Schalter beim Anlegen und am Lauf unter `/market`, für LLMs `background: true` bei `start` sowie `control` mit `background_on`/`background_off`. Der Worker hat dafür einen Cron-Trigger (alle 10 Minuten) und einen `scheduled`-Handler; Grenzen, Pausen und Laufsperren gelten weiter. Abschaltbar mit `BACKGROUND_SEARCH=off`.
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
