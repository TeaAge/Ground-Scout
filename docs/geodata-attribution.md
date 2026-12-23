# GeoNames PLZ-Referenzdaten

GrundScout verwendet eine bearbeitete Teilmenge von [GeoNames Postal Codes](https://www.geonames.org/), abgerufen am 6. Oktober 2026 aus [DE.zip](https://download.geonames.org/export/zip/DE.zip).

Die [Dataset-README](https://download.geonames.org/export/zip/readme.txt) nennt Creative Commons Attribution 4.0. Attribution: GeoNames; siehe [Lizenz CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Bearbeitung: Nur deutsche Siedlungseinträge mit Bundesland, plausiblen Koordinaten und numerischem Genauigkeitsfeld; Durchschnittskoordinate je PLZ. 8.161 eindeutig zuordenbare PLZ wurden übernommen, 11 bundeslandübergreifende PLZ ausgeschlossen. Besondere Firmenpostleitzahlen ohne Genauigkeitsfeld und unbekannte Einträge werden nicht genutzt.

Die Zuordnung ist eine geografische Referenz, keine amtliche Flurstücksauskunft. Entfernungen verwenden PLZ-Mittelpunkte. Fehler, nicht erfasste PLZ und örtliche Abweichungen sind möglich. Es werden keine Grundstückskoordinaten behauptet.

# Baumkarten

`npm run forest` liest zur Laufzeit Baumhöhe, Biomasse und Baumarten aus dem [EOC Geoservice](https://geoservice.dlr.de/) des Deutschen Zentrums für Luft- und Raumfahrt (DLR), Lizenz CC BY 4.0. Es werden keine Kartendaten im Repo gespeichert.

# Bodenrichtwerte Sachsen

`npm run invest` fragt zur Laufzeit den Kartendienst BORIS.Sachsen des Landesamts für Geobasisinformation Sachsen ([GeoSN](https://www.landesvermessung.sachsen.de/)) ab. Es werden keine Werte im Repo gespeichert.
