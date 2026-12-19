# Version 5 · neue Architektur

Stand 9. Oktober 2026: GovData als tatsächlicher Katalogadapter, WFS-Capabilities mit GeoJSON/GML, verfügbare/reservierte/vermarktete Flächen getrennt, adaptive Quellenwahl, neue kanonische Marktbeobachtungen und Qualitätsfunnel. Die alten Abschnitte darunter dokumentieren frühere Arbeiten und keine aktuelle Vollabdeckung. Aktuell umgesetzte Funktionen und Grenzen: [Verbesserungen](archiv/verbesserungen-v5.md), [Primärrecherche](neue-suchansaetze.md).

# GrundScout 4.0 · Quellen, Änderungen und tatsächliche Prüfung

Stand: 8. Oktober 2026. 37 Quellenprofile, 77 recherchierte zusätzliche Einstiege, 192 regionale LLM-Suchanfragen. Diese Zahlen sind Arbeitsvorrat, keine nachgewiesenen Angebotsbestände. Zwölf zentrale MCP-Werkzeuge; 66 Funktionen im erweiterten Katalog. [LLM-Arbeitsanleitung](langsuche.md). Die [Auswertung von Version 3](archiv/quellenausbau-v3.md) ist historisch und enthält Dubletten sowie unbrauchbare Miet-/PDF-Beobachtungen.

## Wesentliche tatsächliche Korrekturen

Die bisherige Ausgabe zählte 2.384 Datensätze bei nur 1.656 unterschiedlichen URLs. Rund 80 % stammten von Kleinanzeigen. Über 1.400 Dokumentaufgaben waren geplant, darunter allgemeine Bieter-/Steuer-/Datenschutzhinweise und mehrfach verlinkte identische Dokumente. Diese Zählung war kein brauchbarer Nachweis großer Grundstücksabdeckung.

Version 4 verwendet konkrete Kategorien, regionale Partitionen, echte Angebotskarten, kanonische Objektidentitäten, zuerst gelesene Einstiegsquellen und gezielte Unterlagen. Markdown ersetzt das vorherige Voll-JSON in einem Codeblock. Die öffentliche Kleinanzeigen-Überschrift kann „zur Miete/Pacht“ lauten, obwohl der aktuelle Filter `art_s:kaufen` verwendet wird; maßgeblich sind beobachtete Filterlinks und die konkreten Angebotsfelder, nicht der Seitentitel allein.

| Quelle | Tatsächliche Implementierung | Materielle Grenze |
|---|---|---|
| [Amtliches ZVG-Portal](https://www.zvg-portal.de/) | 16 Länderabfragen, Baugrundstücke, unbebaute, land-/forstwirtschaftliche und gewerblich genutzte Grundstücke; echte Detailfelder und gezielte Anhänge | Ein Verkehrswert ist kein Kaufpreis; Rechte, geringstes Gebot, Bedingungen und Liquidität bleiben zu klären. |
| [Kleinanzeigen-Verkaufskategorie](https://www.kleinanzeigen.de/s-grundstuecke-garten/anzeige:angebote/preis:0:20000/c207+grundstuecke_garten.art_s:kaufen) | Nationale Verkaufsliste, 16 tatsächliche Länder-IDs, frühe Preisfilter, zusätzlich vollständige nationale Kategorie, entdeckte Folgeseiten und Detailfelder | Falsche Kategorien, Preis-/Flächenoptionen, symbolische Preise und Portalgrenzen bleiben möglich. Keine Annahme vollständiger Portalabdeckung aus einer leeren Queue. |
| [KIP](https://www.kip.net/) | Länder-/Gemeinde-/Landkreis-Verzeichnisse über echte Links; einzelne Objektkarten und Detailfelder mit Fläche, Preis und Provision | Nicht jedes regionale Portal hat Angebote; keine erfundenen aggregierten Länder-Angebotsrouten. Objektidentität ersetzt keine amtliche Flurstücksidentität. |
| [BImA](https://immobilienportal.bundesimmobilien.de/) | Öffentliche JSON-Schnittstelle, echte Pagination und strukturierte Grundstückstypen `buy_site`/`business_site` | Der Feed enthält auch andere Immobilientypen. Kaufpreisvorstellungen und Gebotsverfahren bleiben getrennt von Kaufpreisen. |
| [DIIA: laufende Auktionen](https://www.diia.de/?page=objectListRunning&thema=auctions) | Einzeln gebundene Auktionstitel, Startpreis, Fläche, Ort und Detailabruf | Freiwillige Auktion, keine amtliche ZVG. Startpreis ist nicht erreichbar garantiert; Aufgeld, aktuelle Gebote und Bedingungen offen. Kein Abruf von Biet-/Websocket-Aktionen. |
| [DB Bahnliegenschaften](https://www.bahnliegenschaften.de/immobilien/) | Einzelne Karten-/Map-Objekte mit tatsächlichen Detail-URLs; Grundstücke statt synthetischem Sammelobjekt | Viele Preise erst auf Anfrage; kein automatisch verifizierter Erwerbsvorteil. |
| Gemeinden, BVVG, Landgesellschaften | Bekannte Quellen, HTML-Objekte, JSON-LD, passende Querverweise und fortsetzbare Seiten | Stark unterschiedliche Seitentechnik, Archive und fragmentierte Veröffentlichung. Generische Parser benötigen Review bei unlesbarer Objektstruktur. |
| Weitere Websuche | Persistente Suchaufgaben für die aufrufende LLM, Rückgabe tatsächlicher Links, unabhängiger Folgeseitenabruf; optional konfigurierte Brave-API | Ohne externe Websuchfähigkeit/Schlüssel ist kein automatischer serverseitiger Suchmaschinen-Vollscan vorhanden. Agentensnippets bleiben Angaben. |
| Dokumente | Standardmäßig URL-/Zweckverweise; gezielte PDF-Textfenster als `.md` mit Originalseitenbezug | 6 MB, Textgrenzen, OCR-Bedarf und unklare Grundstückszuordnung bleiben sichtbar. Hash und Zitatvorkommen verifizieren keine Rechtstatsache. |

## Prüfbericht dieser Revision

Ein begrenzter öffentlicher Entwicklungslauf las 133 logische Abrufaufgaben: alle 16 amtlichen ZVG-Länderlisten, alle 16 KIP-Länderverzeichnisse, 32 Kleinanzeigen-Listenseiten sowie weitere öffentliche Quellen und Objektseiten. Er speicherte 967 Kandidaten mit **null identischen Anzeigen-URLs**. Das ist keine unabhängige Prüfung von 967 Flurstücken oder deren Verkaufsstatus. Im Arbeitsvorrat blieben 12.657 Folgeseiten; diese dürfen nicht als bereits gelesene Angebote gezählt werden. Im Test wurden null PDF-Textfenster automatisch geladen.

Bei denselben 50 gespeicherten Datensätzen wurde die Zeichenlänge von Markdown-Dossiers mit Voll-JSON verglichen: etwa 75 % weniger Zeichen. Der kompakte Werkzeugkatalog benötigt etwa ein Viertel der Zeichen des erweiterten Katalogs. Das sind Kontext-/Übertragungsmaße, keine exakt gemessenen Tokens oder Belege besserer LLM-Antworten.

Kontrollierte Tests prüfen echte DOM-Ausschnitte von KIP/DIIA/DB/Kleinanzeigen, Preisarten, Teilflächen-/Einheitspreise, negative Transaktionsfelder, Objekt-ID-Dedup, PDF-Aliase, gezielte Dokumentpolitik, alte Datenbereinigung, ganze Markdown-Blöcke, Besitzerisolation, Agenten-Websuche und beide MCP-Kataloge. Die vorherigen Finanz-, Nachweis-, Workflow- und Zugriffstests bleiben erhalten. Lokale Browserprüfung: Markdown als Standard, einzelne Dossiers, komplette `.md`-Downloads und Kontextblöcke; keine Browserfehler.

## Bewusst offene Fähigkeiten

Ein öffentlich lesbarer Einstieg ist kein Nachweis, jede Seite einer Quelle vollständig auszulesen. JavaScript-Portale, Schutzmaßnahmen, Scans, private Inserate, schwach indexierte Bekanntmachungen und neue Angebote können fehlen. Amtliche Flurstücksgeometrien, Grundbuch/Baulasten, individuelle Verkehrswerte, Kaufpreissammlungen und tatsächliche Käufernachfrage werden nicht durch Inseratsscraping ersetzt. Makler bleiben mit Hinweis enthalten. Kein Deal-Score, keine erfundenen Genehmigungen, kein behaupteter Vollmarkt und keine automatische Kaufentscheidung.
