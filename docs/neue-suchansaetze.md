# Neue Sucharchitektur: recherchierte Optionen und belastbare Beobachtungen

Stand: 9. Oktober 2026. Recherche und Liveabrufe von öffentlichen Quellen; kein Verkäuferkontakt, keine Kaufhandlung. Der Quellcode wurde nur gelesen.

## 1. Kataloge erschließen Datenquellen statt nur weitere HTML-Startseiten

GovData dokumentiert öffentlich maschinellen Zugriff über CKAN und SPARQL: https://data.gov.de/sparql-assistent . Live getestet: `https://www.govdata.de/ckan/api/3/action/package_search?q=Verkaufsgrundst%C3%BCcke&rows=100` (HTTP 200, 4 Datensätze), `q=Immobilienangebote` (HTTP 200, 3 Datensatzbeschreibungen derselben Gemeinde Kloster Lehnin), `q=kommunale%20Baugrundst%C3%BCcke` (HTTP 200, 5, davon ein sachlich irrelevantes statistisches Jahrbuch). `https://ckan.govdata.de/api/3/action/package_search` ebenfalls erreichbar. SPARQL `https://www.govdata.de/sparql` ebenfalls HTTP 200 für begrenzte Testabfrage.

**Implementierung:** Kuratierte Katalog-Connectoren mit JSON-Schema, Pagination `start/rows`, exakter Dataset-ID, Metadatenänderung und Ressourcenlinks; ausschließlich Titel/Description mit Angebots-/Verkaufsbezug als Angebotsfeed weiterverarbeiten. Statistische historische Grundstücksverkäufe sind Bewertungsdaten, keine Angebote. Ressourcenformate sind häufig EU-URI-Suffixe `GEOJSON`, `WFS_SRVC`, `WMS_SRVC`; nicht nur ein Vergleich mit dem Literal geojson. Dataset-Zahlen sind keine Anzahl verfügbarer Grundstücke. Relevante WFS-Ressourcen zunächst GetCapabilities lesen: verfügbare Layer, unterstützte Formate, CRS, Pagination, anschließend Geometrie-/Eigenschaftsdaten. Keine proprietären Suchformulare oder anonymen PDF-Sammlungen nötig.

**Tatsächlich abrufbarer Feed:** https://geoservices.krzn.de/security-proxy/services/wfs_kkle_verkaufsgrund?REQUEST=getfeature&SERVICE=WFS&VERSION=1.1.0&TYPENAME=gis:stra_verkaufsgrundstuecke&outputformat=application/geo%2bjson . 6 GeoJSON-Features. Enthält FLURSTUECKS_ID, STATUS, BEZEICHNUNG, GRUNDSTUECKSGROESSE, KAUFPREIS, WEBSITE und Polygon. Beispiel Straelen: Bauland DHH, 247 m², 220,00 €/m² zzgl. Anschlussbeiträge → 54.340 € Angebotsgrundpreis, nicht 220 €. Keine 20.000-€-Chance. Metadatenquelle: https://data.gov.de/suche/daten/kommunale-verkaufsgrundstucke-straelenea086 .

**Wichtige negative Fälle aus tatsächlichen Abrufen:**
- Kevelaer: 2 GeoJSON-Features, KAUFPREIS 210,00 oder 180,00 ohne Einheit. Grundstücksgröße 418 bzw. unbekannte Einheit im String. Kein automatischer Gesamtpreis; Preis unklar erhalten. Ein Objekt reserviert. Dataset/Quelle ist amtlich, individuelle rechtliche Nutzbarkeit dadurch nicht bewiesen.
- Uedem: GeoJSON-Serialisierung liefert HTTP 200 mit XML ExceptionReport (non-linear segments). GML-Abruf mit GetFeature ohne JSON-Outputparameter liefert 79 Parzellen: 53 bereits vermarktet, 26 in der Vermarktung. 79 ist keine verfügbare Angebotszahl. GML-Properties sauber ohne Regex-Blindannahmen extrahierbar; GeoJSON-Fallback oder review statt leere Quelle melden.
- Kloster Lehnin: WFS GetCapabilities unterstützt nur GML. GetFeature liefert 6 Features, teils explicit Preis_EUR, Nutzungs-, Erschließungs- und Planungsangaben. Einzelne Objektaktualisierungen von 2014/2016 trotz 2026er Katalogänderung. Abrufzeit, Dataset-Änderung und Objektaktualisierung getrennt führen.
- KRZN-Capabilities enthalten 6 Layer, zusätzlich Bedburg-Hau/Wachtendonk gegenüber den 4 CKAN-Treffern. Beide weitere JSON-Abrufe liefern FeatureCollection ohne features; nicht als verifiziert leer darstellen. Capabilities sind nur Schema/Verfügbarkeit, keine Angebotsabdeckung.
- GML-Achsenreihenfolge unterscheidet sich sichtbar: Lehnin URN EPSG::4326 liefert 52,34 12,54 (lat/lon), KRZN EPSG:4326 6,27 51,66 (lon/lat). Koordinaten nicht blind übernehmen. In einer ersten Implementierung GML-Eigenschaften ohne behauptete normalisierte Grundstücksgeometrie ausgeben.

**Fixture-Dateien außerhalb Checkout:** catalogue-0.json, catalogue-1.json, catalogue-4.json; stra-verkaufsgrundstuecke.geojson; keve-verkaufsgrundstuecke.geojson; uede_features.gml; lehn_features.gml; krzn_capabilities.xml; lehn_capabilities.xml. Alle unter /tmp/gs5-research. Original Fehlerantworten ebenfalls vorhanden. Quellenbeleg soll Dataset-ID, Ressource-URL, Feature-ID, JSON-Pointer/Elementpfad, Abrufzeit und Rohdatenhash verbinden. Amtlicher Ursprung ist kein automatischer Rechtsnachweis.

## 2. Ein kanonischer Marktbestand mit Beobachtungen über Suchläufe hinweg

Bestehendes `history.mjs` schreibt Beobachtungen, aber Suchlaufdaten bleiben die primäre Welt. Listing-ID kann aus derselben Anzeige in anderer Darstellung variieren. Neue Läufe lesen viel Bekanntes erneut. Historie ist nicht gleich zugänglicher, konsistenter Marktbestand.

**Implementierung:** ownergebundener Marktbestand mit stabiler Source-Offer-ID, canonical URL, beobachtetem Preis mit Preisart/Einheit, Hash des materiellen Inhalts, first_observed, last_observed, last_checked, source_object_updated und Verfügbarkeitsstatus. Inhaltliche Ereignisse nur bei Änderung; unabhängige sightings/refresh metadata aktualisieren auch bei gleichem Inhalt. Getrennte Zustände aktivlautQuelle, reserviertlautQuelle, vermarktetzustandQuelle, Abruffehlgeschlagen, nichtmehrbeobachtet, unbekannt. Fehlender Suchtreffer bedeutet keinen Verkauf. Änderungen an Preisart/Einheit sind keine Preisreduktion.

Über jobübergreifende Identität prüfen, ob neue/mehrfach gefundenes Angebot oder nur neue URL. Bima-ID, Kleinanzeigen-ID, KIP-GID und ZVG-Termin-ID sind Kandidaten; Flurstücksidentität separat halten. Ein ZVG-Termin kann mehrere Lose/Parzellen und ein neues Aktenzeichen/Termin dieselbe Immobilie betreffen. Nicht blind alle Parzellen/Anteile zu einem ganzen Grundstück vereinigen.

**Inkrementeller Refresh:** wiederholbare Refresh-Jobs nur für bekannte aktive/unklare Angebotsdetailseiten, Quellenindices und relevante neue Suchpartitionen, ETag/Last-Modified nur wenn Quelle korrekt unterstützt, feste Rückblicküberlappung für neu eingestellte Anzeigen. Preisänderung/Ereignis ohne erfundene Motivation; lange beobachtete Dauer ist nicht gleich ursprüngliche Inseratsdauer. Scheduler muss auch Quellenindizes lesen, sonst keine neuen Angebote.

## 3. Quellenrendite adaptiv steuern, geografische Exploration garantieren

Im aktuellen `search-jobs.mjs`: seed zuerst, globale Kindrotation requests%4, sort priority/created. KIP-Landesverzeichnisse erzeugen Tausende Orts-/Landkreislinks; ein riesiger Seitenvorrat kann spätere produktive Aufgaben verdrängen. Mehr Seitenbudget behebt die Selektionsarchitektur nicht.

**Implementierung:** Frontier-Aufgabentypen directory/index/detail/document/catalogue/discovery klar trennen. Pro Quelle, Region und Aufgabentyp messen: echte HTTP-Anfragen, parse failures, Blockaden, neu beobachtete unique Source-Offers, brauchbare Kaufangebote, Preis unklar, innerhalb Gesamtbudget nach bekannten Kosten, direkte Detailtiefe, dokumentierte Aktualität. Technische Yield-Priorisierung ausdrücklich Recherchepriorität, kein Investmentscore. Bekannte Auktion bleibt Budget unklar bis Bedingungen/Bid realistisch dokumentiert.

Explorationquote je Quelle/Region schützen; neue/seltene Quellen bekommen Mindestslots, damit KA-Masseninserate lokale Chancen nicht verdrängen. Bei bewährten indices pagination/new-offer retrieval bevorzugen, Directory-Ketten mit wenigen direkten Angebotslinks niedriger priorisieren. Seltene hilfreiche Quelle nach wenigen leeren Seiten nicht endgültig abschalten. Blockade/403/429/CAPTCHA als sichtbar offen halten, nicht leer. Erfolg pro Request ist novelty+qualifizierte Angebote; bestehende Duplikate reduzieren Yield. Priorität mit transparenter Begründung und Messzeitraum. A/B identisches Startbudget gegen alten Scheduler testen, mehrere Regionen/Quellen, nicht nur Gesamtanzahl Ads.

## 4. Kommunale Quellen systematisch entdecken, behördliche Abdeckung explizit prüfen

Destatis-Anschriftenverzeichnis 2026 enthält AGS/ARS, Verwaltungsanschriften, Fläche, Bevölkerung und E-Mail, ausdrücklich KEINE Internetadressen: https://www.destatis.de/DE/Themen/Laender-Regionen/Regionales/Publikationen/Downloads/anschriftenverzeichnis-5119101.html . Es kann eine Regionensollmenge liefern, aber nicht von allein offizielle Gemeindeseiten. Quelle/Status des Domain-Mappings getrennt halten. Landesregister können Websites enthalten (Sachsen wird im GovData-Katalog beschrieben). Keine erfundenen /bauplaetze-URLs tausender Domains.

**Implementierung:** Gemeinderegister/Domain-Registry mit AGS, amtliche bekannte Domain, mapping provenance, zuletzt geprüft, bekannte Immobilien-/Amtsblattpfade und Discovery-Status. Hierarchische Suchpartitionen Bundesland→Kreis→Gemeinde, nur bei nachweislichem Ergebnislimit/fehlender Deckung aufteilen; Preislose und unbekannte Angebote nicht durch einen starren Preissuchbegriff ausschließen. Provideradapter können native LLM-Suche, konfigurierte APIs und tatsächliche Websiteindices bedienen. Suchprovider-Ergebniscount ist keine Grundstücksanzahl. Connectoren sollten Fehler, unbekannte Coverage und caps ausdrücklich übergeben.

Für ZVG offizielles Portal plus Gerichtsübersicht als Soll/Ist prüfen: https://www.zvg-portal.de/index.php?button=handbuch&sess_clean=1 beschreibt nur teilnehmende Gerichte und variable Zusatzdokumente, ist aber Stand2009 und kein Beleg heutiger Vollständigkeit. Aktuelle NRW-Justizinfo nennt Portal tagesaktuell inkl Terminaufhebungen: https://www.justiz.nrw.de/sites/default/files/2025-09/Zwangsversteigerung_merkblatt_bietinteressenten_1.pdf . Portaltermine ausdrücklich erneut kurz vor Entscheidung prüfen. Gerichtsspezifische Quellen ergänzen, wenn tatsächliche Soll/Ist-Differenz, nicht pauschal alle Gerichtsratgeber-PDFs lesen. Aufhebung, mehrere Flurstücke/Anteile und Auktionsterminvorbehalt getrennt berücksichtigen.

## 5. Frühindikatoren aus OParl: künftige kommunale Angebote und Auflagen

Eigenständiger neuer Ansatz über aktuelle Inserate hinaus: offene Ratsunterlagen können geplante Verkäufe, Ausschreibungsbeschlüsse, Baulandprogramme, Bebauungsplanänderungen und Verkaufsauflagen zeigen. Ein Beschluss ist kein verfügbares Angebot. Private/nichtöffentliche Unterlagen sind nicht verfügbar und dürfen nicht erfunden werden. Keine Personen-/Nachlass-Profile generieren; nur öffentliche Objekt-/Verfahrensinformationen.

Offizielles maschinenlesbares Endpunktregister live getestet: https://dev.oparl.org/api/endpoints . HTTP200, 25 Einträge erste Seite, metadata total127,6 Seiten; lastfetched teils Januar2026, also jeden Endpunkt neu prüfen. Beispiel StadtAachen https://ratsinfo.aachen.de/public/oparl/system HTTP200. Liefert teilweise httpURLs; HTTPS-Alternativen einzeln prüfen statt blind unsichere URLs nachladen. Liste ist nicht Abdeckung aller deutschen Kommunen.

Offizielle Schnittstellenspezifikation https://dev.oparl.org/spezifikation und Update-Erklärung https://oparl.org/2017/09/05/der-oparl-update-mechanismus-schnelles-aktualisieren-eines-lokalen-bestandes/ dokumentieren stabile Pagination, deleted-Objekte und modified_since. So kann ein inkrementeller öffentlicher Vorlagenbestand entstehen, statt wiederkehrend sämtliche PDFs zu laden. Titel/Metadaten nach Grundstücksverkauf, Veräußerung, Ausschreibung, Bauland, Restfläche, Rückkauf/Erbbaurecht filtern; relevante Textquellen gezielt in Markdown mit exaktem Quellenbeleg. Diese Funktion als Recherchelead mit Angebotsstatus unbekannt führen, keine Pseudoads und keine gewonnenen Geschäfte zählen.

## Priorisierte Umsetzung

1. Tatsächlicher GovData→WFS/GeoJSON-Katalogconnector mit status/price/freshness-Regressionen, konservativem GML-Fallback.
2. Kanonischer jobübergreifender Bestand, materielle Ereignisse, ausführbarer inkrementeller Refresh.
3. Yield-basierte Frontier mit garantierter Exploration und getrennten directory/index/detail Budgets; live A/B-Metrik qualifizierte Unique-Angebote pro Request.
4. Danach behördlich nachgewiesenes Gemeinde-/Gerichtscoversoll und adaptive geografische Suchpartitionen.
5. OParl als explizite neue Lead-Kategorie mit incrementeller Überwachung und strengem Angebotsstatus, keine Marktabdeckungsbehauptung.

Es gibt keine reale universelle offene Datenquelle für jedes Inserat, Transaktionspreise und alle Flurstücksrisiken. Ein wertvolles Werkzeug verbindet vorhandene strukturierte Quellen, dokumentiert verbleibende Lücken und leitet aus beobachtbaren Veränderungen die nächsten gezielten Prüfungen ab. Ein numerischer Listing-Zuwachs allein belegt keinen wirtschaftlichen Vorteil.
