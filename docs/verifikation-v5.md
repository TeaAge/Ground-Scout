# GrundScout 5 · Umsetzung und öffentliche Verifikation

Stand: 9. Oktober 2026. Die bestehende private Website und MCP-Anbindung werden mit dieser Version aktualisiert. Bauland/Solar bleiben getrennt, Makler enthalten, Markdown ist Standard.

## Umgesetzt

- Kanonisches Marktgedächtnis über neue Suchläufe mit unveränderlichen Quellenereignissen, Herkunft, Aktualität und idempotenter Übernahme alter Läufe.
- Gezielte Aktualisierung und Wiederverwendung unveränderter kürzlich gelesener Details; neue Preisabweichung erzeugt Klärbedarf statt verstecktem alten Preis.
- Adaptive Quellen-/Rollenwahl mit Exploration, beobachtetem Rechercheertrag und Priorität für ungeklärte Baulandpreise; Verzeichnisaufgaben bleiben erhalten.
- GovData-Katalogadapter mit WFS-Capabilities, GeoJSON und GML. Explizite Einheiten, Vermarktungs-/Reservierungsstatus, Flurstücksangaben und publizierte GeoJSON-Geometrien. GML-Geometrie bleibt wegen Achsenunsicherheit ungeprüft.
- Preis-/Flächenkonflikte korrigiert: „60 EUR/m² ab 3.000 m²“ gegen Portalfläche 1 m² ergibt keinen 60-EUR-Budgettreffer, sondern offene konkrete Fläche und mindestens 180.000 EUR textliche Preisuntergrenze.
- Bedingte Kaufpreisgrenze aus Zielgewinn, akzeptiertem Stressverlust und Kapital vor Exit, ohne stille Modelldefaults. Unmöglicher Fall liefert null. Sensitivität und konkrete notwendige Bedingungen; Finanzierung/Auktionen bleiben im gesonderten datierten Modell.
- Priorisierte Rechercheaufgaben je Anzeige und Abdeckungsfunnel. PDFs nur gezielt; Dossiers und Kaufpreisprüfungen als .md. Der LLM-Facade vermeidet doppelte Volltextausgabe in MCP-Text und strukturiertem Kontext.

## Tatsächlicher kleiner Live-Audit

Der Audit untersucht eine Auswahl öffentlicher Quellen, nicht alle verfügbaren Seiten. 12 fortsetzbare Schritte, Standardbudget 20.000 EUR inklusive 3.000 EUR Reserve. Keine Verkäuferkontaktnachrichten, Gebote oder Käufe.

- 136 logische Abrufaufgaben; DNS-/robots-/Cachevorgänge sind damit nicht als HTTP-Gesamtzahl gezählt.
- 787 kanonische Datensätze, 16 Hosts tatsächlich bearbeitet; alle 16 amtlichen ZVG-Länderabfragen.
- 715 nicht als beendet/quarantänisiert erkannte Kandidaten; das ist keine unabhängig bestätigte Verfügbarkeit.
- 185 kohärente Gesamtpreisbehauptungen, 120 im unvollständigen Erwerbskostenmodell.
- 11 mit gelesenen Details und modelliert passendem Erwerbskapital; im letzten Audit darunter **kein belegtes rentables Baulandgeschäft**.
- 3 ausdrücklich veraltete Objektstände erkannt.
- 12.402 Aufgaben noch offen, 8 Fehler und 4 Reviewaufgaben; **keine vollständige Marktbehauptung**.
- 0 automatisch geladene PDF-Fenster.

Die Fehler enthalten unter anderem echte WFS-HTTP-500-Antworten, Features ohne lesbare Liste und widersprüchliche Dienstmetadaten. GeoJSON-Ausnahmen können per GML weitergelesen werden; die ursprüngliche Ausnahme bleibt dokumentiert. Eine im Audit versehentlich verfolgte WhatsApp-Share-URL sowie ein als „view“ deklarierter Kartenlink wurden anschließend aus der Angebotssuche ausgeschlossen. Der letzte kleine Ertragsscheduler-Fix zählt gespeicherte Restblöcke zum Quellertrag, ohne sie als zusätzliche Netzabrufe zu zählen. Die Statistik oben bleibt der tatsächlich gespeicherte Auditstand vor diesen kleinen letzten Korrekturen.

Mehr Rohanzeigen als in Version 4 werden nicht behauptet: dessen 967 Einträge waren vorwiegend Übersichten. Version 5 liest innerhalb dieses begrenzten Tests mehr konkrete Details und misst deren Grenzen. Eine einzelne Stichprobe ist kein kausaler Leistungsbenchmark und keine verifizierte Gewinnerwartung.

## Tests und Oberfläche

Die bisherige gesamte Suite bestand mit 144 Tests. Drei zusätzliche Regressionen prüfen inzwischen ungeklärte Baulandpreise, tatsächlichen Index→Detail-Qualitätsgewinn und Wiederverwendung frischer Details; die 21 Version-5-Tests bestanden. Die letzten Änderungen wurden zusätzlich zusammen mit Such-/Version4-Regressionen geprüft. Keine erfundenen Rendite- oder vollständigen Internetbenchmarks.

Lokaler Chromium-Test: Prüfprioritäten, Marktgedächtnis, Qualitätsfunnel, LLM-Dossier und inverse Kaufpreisprüfung funktionieren. Downloads sind .md, kein Javascript-Fehler, kein horizontaler Überlauf bei 390 px. Produktionsbereitschaft wird über den nativen Sites-Deploymentstatus geprüft.

## Recherche und Nutzung

Die ausführliche Primärrecherche und umgesetzte Grenzen sind in der Website abrufbar:

- [Neue Architektur, ökonomische Mechanismen und Grenzen](https://grundscout.juriii.chatgpt.site/verbesserungen.md)
- [Recherche alternativer Quellen-/Suchansätze](https://grundscout.juriii.chatgpt.site/neue-suchansaetze.md)
- [Exakte LLM-Arbeitsanleitung](https://grundscout.juriii.chatgpt.site/workflow.md)

Neue LLM-Aktionen: inventory, events, backfill, refresh, opportunities, underwrite. Bestehende Spezialwerkzeuge bleiben erhalten: 71 gesamt, 12 im kompakten Standardkatalog.

Speicherverpachtung, ökologische Kompensation, OParl-Leads und objektspezifisch angepasste Richtwerte sind zusätzlich recherchierte Folgeansätze. Sie sind ausdrücklich keine automatisiert bestätigten Standorte oder Einnahmen. Hohe Gewinne, bestimmte Käufer und vollständige Internetabdeckung bleiben unbelegt. Die Version hilft beim nachvollziehbaren Finden, Klären und wirtschaftlichen Eingrenzen einzelner Fälle.
