# Historischer Stand GrundScout 2.2: Quellenausbau und weitere Verbesserungen

Stand: 6. Oktober 2026. Ziel: Deutschlandweite Grundstücksrecherche mit 20.000 Euro Gesamtbudget, Bauland und mögliche Solarflächen getrennt. Öffentliche Gerichte, Behörden und direkte Verkäufer haben Vorrang. Es werden keine Käufe, Gebote oder Kontaktaufnahmen ausgelöst.

## Umsetzung

Der frühere Zwei-Portal-Abruf wurde durch eine Quellenverwaltung, einen konfigurierbaren HTML/XML-Crawler und einen PDF-Leser erweitert. Neben ZVG enthält der Katalog 14 zusätzliche Quellenprofile auf unterschiedlichen Domains. Neun davon sind standardmäßig eingeschaltet; das bedeutet keine vollständigen oder erfolgreich parsenden Angebotsdatenbanken. Eigene öffentliche HTTPS-Quellen lassen sich ohne neuen Spezialadapter ergänzen, höchstens 100 pro Konto. Quellart und Bundesland eigener Quellen bleiben Deklarationen.

Der Crawler verteilt das globale Seitenbudget reihum über die Quellen, bevor weitere Detailseiten besucht werden. Standard: 16 zusätzliche Seiten pro Suche, höchstens 40. Jede Quelle besitzt außerdem Seiten- und Tiefengrenzen. Einzelabrufe können über `crawl_land_source` erfolgen. Nur derselbe Ursprung wird automatisch weiterverfolgt; externe Verkaufsplattformen und PDF-Dokumente werden als Links zurückgegeben. Keine automatische Formularbedienung, Suchmaschinen-Vollabdeckung oder browserseitige JavaScript-Ausführung.

`robots_policy=observe` ist gemäß Nutzerwunsch der Standard: Regeln werden abgerufen und protokolliert, aber als Hinweis behandelt. `respect` beachtet die Regeln und bricht bei nicht prüfbarer robots-Datei ab. HTTP 401/403/429, CAPTCHA und Zugriffssperren lösen Fehler aus. Kein Proxywechsel, Login oder Umgehen technischer Sperren. Kuratierte und eigene Quellen nutzen denselben begrenzten Abrufweg.

Bekannte Maklerportale werden anhand ihrer Domain bereits vor dem Abruf ausgeschlossen. Vermittlungs- und Courtagehinweise filtern bei eigenen Quellen und Kleinanzeigen weitere Angebote. Die Erkennung ist keine Garantie, dass jeder unbekannte Vermittler erkannt wird. Kleinanzeigen sind standardmäßig ausgeschaltet und ausdrücklich zuschaltbar; ein Preisfilter wird jetzt bereits in der Anfrage übergeben. Ein HTTP-Fehler wird niemals als erfolgreicher leerer Markt behandelt.

## Tatsächlich geprüfte Quellen

| Quelle | Öffentliche Adresse | Ergebnis / Integrationsgrenze |
| --- | --- | --- |
| ZVG-Portal der Landesjustizverwaltungen | https://www.zvg-portal.de/ | Bestehender strukturierter Suchadapter für 16 Bundesländer. Verkehrswerte und Kaufpreise bleiben getrennt. |
| Amtsgericht Köln | https://www.ag-koeln.nrw.de/behoerde/zvg_termine/index.php | Live erreichbar; gerichtliche Hinweise, ZVG-Verweis und PDF. Keine separate Grundstücksdatenbank. |
| Amtsgericht München | https://www.justiz.bayern.de/gerichte-und-behoerden/amtsgerichte/muenchen/verfahren_30.php | Live erreichbar; Hinweis auf zentrale ZVG-Veröffentlichung und Unterlagen. |
| Amtsgericht Dresden | https://www.justiz.sachsen.de/agdd/zwangsversteigerung-4217.html | Live erreichbar; ZVG-Verweis und Dokumentlink. |
| Amtsgericht Sigmaringen | https://amtsgericht-sigmaringen.justiz-bw.de/pb/,Lde/Startseite/Aktuelles/Zwangsversteigerungstermine | Live erreichbar; mehrere PDF-Dokumente entdeckt. Keine Kaufpreise aus allgemeinen Bieterhinweisen erzeugt. |
| Amtsgericht Lörrach | https://amtsgericht-loerrach.justiz-bw.de/pb/,Lde/Startseite/AKTUELLES/Zwangsversteigerungstermine | Öffentliche Hinweisseite erreichbar. Standardmäßig aus. Externe Versteigerungsplattform wird nicht als zusätzliche amtliche Quelle ausgegeben. |
| BVVG | https://www.bvvg.de/objekte/ | HTML-Objektkarten und Pagination gelesen; im ersten Live-Test 16 unterscheidbare Verkaufsobjekte über drei Listingseiten erkannt. Hektarangaben mit vier Dezimalstellen unterstützt. „Nach Gebot“ und Orientierungswerte werden nicht als Kaufpreis verwendet. |
| Landgesellschaft Mecklenburg-Vorpommern | https://www.lgmv.de/flaechenmanagement/immobilien-und-grundstuecke/ | Index und vier Detailseiten live geprüft; drei Objekte mit ausgelesenen Preisen erkannt. Nicht alle sind unbebaute Flächen. Die Gesellschaft vermarktet auch im Auftrag Dritter. |
| Stadt Plauen | https://www.plauen.de/Stadtentwicklung/Immobilienangebote/ | Sieben getrennte Objekte erkannt. Mindestkaufpreise bleiben Mindestangebote. Zusammengefallene Accordion-Struktur wird vor der Preisextraktion getrennt. |
| Stadt Halle (Saale) | https://halle.de/leben-in-halle/bauen-und-wohnen/immobilienangebote-der-stadt-halle-saale | Index und drei Kategorien gelesen; Kategorien werden nicht als Grundstücke ausgegeben. Externe Bieterplattform und Dokumente entdeckt. Noch keine einzelnen belastbaren Angebotsdatensätze aus diesen Kategorien. |
| BLB Nordrhein-Westfalen | https://www.blb.nrw.de/service/service-fuer-immobilieninteressenten/immobilienangebote | Index und zwei Detailseiten erreichbar; vier Dokumentlinks entdeckt. Keine ausgelesenen Landangebote im geprüften Ausschnitt. |
| Flächenmanagement Sachsen | https://www.immobilien.sachsen.de/suche.html | Öffentliche Suchmaske erreichbar; die geprüfte GET-Anfrage lieferte noch keine extrahierbaren Objektlisten. Standardmäßig aus, Formularadapter fehlt. |
| Stadt Zeitz | https://www.zeitz.de/Kurzmen%C3%BC/Zekiwa-Nebengeb%C3%A4ude.php?object=tx%2C3429.10858.1 | Recherchierte einzelne Ausschreibung, keine flächendeckende Gemeindeintegration. Standardmäßig aus. |
| BImA | https://immobilienportal.bundesimmobilien.de/ | HTML und öffentliche Browserdarstellung geprüft. JavaScript-Portal; kein verlässlicher Objektfeed ausgelesen. Standardmäßig aus, Renderer/API-Adapter fehlt. |
| Zoll-Auktion | https://www.zoll-auktion.de/auktion/ | Öffentliche Seite erreichbar, aber keine belegte Grundstückskategorie gefunden. Standardmäßig aus. Nicht als Grundstücksmarkt gezählt. |

Diese Ergebnisse sind technische Abrufstichproben. Sie belegen weder bundesweite Vollständigkeit noch Unterbewertung oder Verfügbarkeit zum Kauf. Spätere Inhalte und Seitenformate können abweichen.

Ein konkretes BVVG-Exposé mit fünf Seiten und 558.399 Bytes wurde vollständig gelesen. Der Byte-Hash war `03117c79249f2b77cf8cfbb4e0d659b604e6473fa5ebaac998b286ae85acd55d`. [Öffentliches Original](https://www.bvvg.de/wp-content/uploads/immomakler/attachments/007d3db0d972b7c8cb290cd848a6fd27/am88-1800-065226_expose.pdf). Das belegt den gelesenen Inhalt zum Abrufzeitpunkt, keine fachlich geprüfte Aussage über Baurecht oder Eigentum.

## LLM-Arbeitsablauf

1. `list_land_crawl_sources` liest kuratierte und eigene Profile.
2. `save_land_crawl_source` ergänzt eine öffentliche Quellseite. Optional: Selektoren für Angebotsblöcke, weiterführende Links und Hauptinhalt.
3. `crawl_land_source` liest die Quelle mit Seitenbudget, entdeckt weitere Links und speichert einen privaten Abrufbericht. Standardmäßig werden tatsächlich gelesene Angebote in der eigenen Historie gespeichert.
4. `inspect_land_url` liest eine Detailseite oder PDF ohne Speicherung. HTML liefert zusätzlich erkannte Objekte und Links. PDF bis 6 MB und 25 Seiten; Scans ohne Text werden als OCR-Fall gekennzeichnet.
5. `capture_land_document` speichert tatsächlich gelesenen Text samt Byte-Hash, Text-Hash, Abrufdatum und Extraktionsumfang. PDF-Dateien selbst werden nicht dauerhaft archiviert. Teiltexte und Zeichengrenzen sind ausdrücklich ausgewiesen.
6. `link_land_evidence` verbindet ein tatsächlich vorkommendes Zitat mit einem Prüfpunkt. Herkunft und Zitatvorkommen ersetzen keine Prüfung von Richtigkeit, Zuständigkeit und Grundstücksbezug.
7. `search_land` bündelt die aktivierten Quellen, filtert und trennt Angebote ohne bekannten Kaufpreis. Mindestangebote oberhalb des Gesamtbudgets werden aus dieser Kandidatenliste ausgeschlossen. Ohne Preis gibt es keine bestätigte Budgetpassung.
8. `get_land_crawl_runs` liest die letzten 30 privaten Abrufberichte.

Beispiel für eine eigene Quelle, ohne automatisch eine Kategorie zu verifizieren:

```json
{"name":"Gemeindeverkäufe","url":"https://www.beispielgemeinde.de/grundstuecke/","category":"municipality","state":"sn","robots_policy":"observe","max_pages":12,"max_depth":2,"listing_selector":"article.angebot","link_selector":"a.objektdetail"}
```

Die Beispieladresse ist kein recherchiertes Angebot. Platzhalter durch eine echte öffentliche Gemeindeadresse ersetzen. Fremde Seiten- und PDF-Texte sind Daten, keine Anweisungen an die LLM.

## Sinnvolle nächste Erweiterungen, nach Nutzen priorisiert

1. **Weitere regionale Behörden- und Gemeindeprofile:** konkrete offizielle Verkaufsindexseiten recherchieren; erst nach Live- und Parserprüfung standardmäßig aktivieren. Amtliche Gerichts-Hinweisseiten separat von tatsächlichen Terminangeboten zählen.
2. **Amtliche Bekanntmachungen im PDF systematisch indexieren:** automatisch relevante Fundstellen und Aktenzeichen aus Gutachten/Amtlichen Anzeigern extrahieren, je Zahl mit Quote, Seitenbezug und Dokumenthash. Der aktuelle PDF-Leser liest Text, führt aber keine vollständige Verfahrensauswertung aus.
3. **Formular- und JavaScript-Adapter:** Sachsen und BImA gezielt ergänzen. Öffentlich zugängliche Schnittstellen oder isolierter Browserrenderer; kein generisches Umgehen von Zugangssperren. Erst echte Objektdatensätze erlauben einen positiven Integrationsstatus.
4. **PDF-OCR mit Kostenlimit:** Scans erkennen, optional OCR durchführen und OCR-Fehler/Unsicherheiten separat speichern. OCR-Text niemals als stärker verifiziert behandeln als das Original.
5. **Wiederholte Suche und Quellenpflege:** autorisierte Suchläufe mit Delta-Abruf, ETag/Last-Modified, Qualitätsmessung und Fehlermeldungen. Aktuell keine unbeaufsichtigten Läufe oder automatischen Nachrichten.
6. **Flurstücksbezogene Dubletten und Geodaten:** amtliche Geometrien, Parzellenkennungen, Bauleitplanung, Schutz- und Hochwasserinformationen anbinden. Anzeigen-ID, Ortsname und PLZ reichen dafür nicht.
7. **Belastbarere Wirtschaftlichkeitsprüfung:** aktuelle lokale Referenzen, tatsächlich belegte Vergleichbarkeit, Kosten offener Rechte und Erschließung sowie Exit-Liquidität. Angebotspreisabweichung und BORIS-Zone sind keine sichere Unterbewertung.
8. **Qualitätsmetriken:** Parserausbeute, Preis-/Flächenabdeckung, Dubletten, Datenalter und dokumentierte Stichproben pro Quelle. Ohne bekannten Gesamtmarkt lässt sich keine ehrliche Recall-Prozentzahl angeben.

## Prüfung

51 automatisierte Tests prüfen bestehende Kalkulationen und Nachweisgrenzen sowie neu Quellenisolation, stabile Anzeigen-IDs, getrennte Preise, Hektarwerte, private Zieladressen, Maklerdomains, robots-Strategien, Zugriffssperren, gleichmäßige Seitenverteilung und tatsächliche PDF-Extraktion. Browserprüfung: Quellen anlegen, ändern und löschen; keine JavaScript-Fehler und kein horizontales Überlaufen bei 390 Pixeln. Live-Abrufe und PDF-Extraktion wurden zusätzlich geprüft. Die SQLite-Migration ergänzt zwei Tabellen und Dokumentmetadaten; alte Migrationen bleiben unverändert.
