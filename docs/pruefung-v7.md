# GrundScout 7 · Reparaturen und abschließende Prüfung

Stand: 9. Oktober 2026. Sieben Funktions- und Reparaturrunden wurden durchgeführt. Die letzte vollständige Funktionsprüfung, sämtliche Regressionstests und die anschließende Prüfung aller exportierten Datensätze bestehen. Der erneute Live-Quellenlauf brachte keine weitere reproduzierte interne Fehlfunktion hervor. Nicht erreichbare oder nicht auswertbare Quellen bleiben ausdrücklich offen.

## Tatsächlicher Prüfstand

| Prüfung | Ergebnis |
|---|---:|
| Automatisierte Regressionstests | 270 bestanden, 0 fehlgeschlagen, 0 übersprungen |
| Registrierte Werkzeuge tatsächlich erfolgreich ausgeführt | 71 von 71 |
| LLM-Arbeitsplatzaktionen tatsächlich erfolgreich ausgeführt | 33 von 33 |
| Aufrufe im letzten vollständigen Funktionslauf | 357 |
| Fehlerantworten im letzten Funktionslauf | 0 |
| Aufrufe mit vorhandenem Ausgabeschema geprüft | 136, keine Abweichung |
| Vollständig erneut normalisierte und als LLM-Paket geprüfte Datensätze | 2.916 |
| Zitate mit exakter Position im gespeicherten Quelltext geprüft | 8.735 |
| Fehlgeschlagene Paket-/Zitat-/Idempotenzprüfungen | 0 |
| Anzeigen-IDs im Markdown-Export | 2.916, jeweils genau einmal |

Die Funktionsprüfung führt den tatsächlichen lokalen Worker über JSON-RPC aus. Öffentliche Quellen werden tatsächlich per HTTP gelesen. Rechenbeispiele mit ausdrücklich eingegebenen Annahmen sind gesondert markiert. Der lokale Prüfbenutzer dient ausschließlich der isolierten Testdatenbank. Das ist keine nachgeahmte Anmeldung am produktiven Nutzerkonto. Veröffentlichung und eine mögliche autorisierte HTTP-Stichprobe der privaten Site werden separat protokolliert; eine MCP-Plugin-OAuth-Verbindung wird dadurch nicht installiert oder getestet.

Die 270 Tests enthalten unter anderem Zugriffstrennung zwischen Nutzern, SSRF-/DNS- und Redirectgrenzen, SQL-/Prototyp-/Eingabegrenzen, untrusted Quelltext, Kontext- und Cursorgrenzen, Gebühren, konservative Finanzmodelle, WFS/GML/GeoJSON-Pagination, parallele SQLite-Zugriffe, Laufsperren, Reparaturen ohne Veränderung historischer Quellenereignisse und echte bereits gelesene Anzeigen als Regression-Fixtures. Die zusätzlichen 28 Preis- und 31 Quellen-Grenztests wurden in die dauerhaft ausführbare Testsuite übernommen.

## Behobene Schwachstellen

| Befund | Korrektur |
|---|---|
| Jährlicher Erbbauzins erscheint als billiger Kaufpreis | Wiederkehrende Zahlungen und Erwerb des Erbbaurechts werden getrennt erfasst; keine Grundstückseigentums- oder Kaufbudgetfreigabe. |
| Deutsche Anbieteradresse verdeckt eine Auslandslage | Grundstücks- und Anbieterort sind getrennte Behauptungen. Ausdrücklich erkannte Auslandslagen werden aus deutschen Kaufansichten genommen; Geografie bleibt unverifiziert. |
| Herkunft eines Käufers erzeugt eine falsche Auslandslage | Auslandsnamen benötigen einen Bezug zur Lage des angebotenen Objekts. Alte reproduzierbare Fehlableitungen können zurückgenommen werden. |
| „Keine Baugrundstücke“ wird positiv gelesen | Negation und Einschränkungen werden ausgewertet; FFH-/Biotop-, Außenbereichs-, Hang- und Erschließungshinweise bleiben sichtbar. |
| Portalrubrik „Baugrundstück“ bestätigt scheinbar Bauland | Rubrik und konkrete Nutzungsbehauptung sind getrennt. Eine Rubrik allein erzeugt keinen positiven Baulandhinweis. |
| Maklerrolle fehlt bei provisionsfreiem Angebot | Verkäuferrolle, Vermittlungsrolle, Provisionsfreiheit und konkrete Gebühren erhalten getrennte Felder. Maklerangebote bleiben enthalten. |
| Feste oder widersprüchliche Provisionen fehlen im Budget | Feste Gebühren gehen in das Kostenmodell ein. Unaufgelöste Gebührenkombinationen oder Widersprüche verhindern eine positive Budgetfreigabe. |
| Unterschiedliche Abrufwege liefern unterschiedliche Objektfakten | Gemeinsamer Parser-Router für Suche, Inspektion, Dokumentlesen und eingereichte HTML-Seiten; insbesondere Kleinanzeigen, ZVG, KIP, DIIA und Bahn. |
| Empfehlungen landen im Hauptobjekt | Hauptanzeige, Anbieterinformationen, Karussells und empfohlene Anzeigen werden getrennt. Auch leere Sprunganker verbergen den Hauptinhalt nicht mehr. |
| Beratungs-/Rechtsseiten und regionale Suchlisten erscheinen als Grundstücke | Seitenrollen und Quarantäne vor wirtschaftlichen Ansichten. Historische Rohdaten bleiben erhalten. |
| Mapio-Regionen werden zu einem vermischten Grundstück | Eigener Kartenparser: 50 eindeutige Objektkarten aus der geprüften Liste; doppelte Darstellung derselben URL wird nicht doppelt gezählt. |
| Amtliche ZVG-Verweise werden entdeckt, aber nicht gelesen | Amtliche Detailverweise werden weiter eingeplant und mit dem ZVG-Parser gelesen. Verkehrswert bleibt vom erreichbaren Gebot getrennt. |
| LGSA-Ausschreibung mit ungewohnter Preisformulierung wird übersehen | Eigener Detailparser; Orientierungspreis, verbale Gebotsuntergrenze, Frist und tatsächliche Lagebeschreibung werden getrennt erfasst. Überlappende Teil-/Planflächen werden nicht als Gesamtfläche ausgegeben. |
| m²/ha/Ar/Ari, Gesamtpreis und Erschließungskosten werden verwechselt | Gemeinsame Einheiten- und Betragsauswertung; explizite Gesamtkaufpreise werden durch gleich hohe Nebenkosten pro m² nicht überschrieben. |
| Verkehrswert und anderer Preis erzeugen künstliche Widersprüche | Unterschiedliche Preisarten bleiben getrennt. Widersprüche innerhalb derselben maßgeblichen Preisart bleiben offen. |
| Doppelangebote erzeugen scheinbar unabhängige Vergleichspreise | Gleiche Angebotsbehauptungen werden beim Vergleich konservativ zusammengefasst. Eine Angebotsfamilie beweist keine Flurstücksidentität. |
| Große Verzeichnisfrontier verdrängt Objektdetails | Faire Aufgabenrollen und getrennte SQL-Auswahl; ausdrückliche Dokumentaufträge haben Vorrang. Quellengewinn und tatsächlicher Detailgewinn bleiben sichtbar. |
| SQLite sperrt bei paralleler lokaler Nutzung | WAL, Busy-Timeout, atomare Migrationen/Batches und unabhängige gebundene Statements; echte getrennte Schreib-/Leseprozesse getestet. |
| Fehler bei Abschlusslesung hinterlassen eine eigene Laufsperre | Eigene Lease wird auch bei fehlgeschlagener Abschlusslesung freigegeben; fremde laufende Lease bleibt geschützt. |
| Wirkungslose Wiederholungen zählen als erledigte Schritte | Busy- und Nullfortschritt werden ausdrücklich behandelt. Tatsächliche Unterbrechung und Wiederaufnahme wurden zusätzlich geprüft. |
| Kaufpreisgrenze klingt wie tatsächlicher Stressverlust | Eindeutige Felder für maximale Kaufpreise, tatsächliches Kapital sowie Basis-/Stressgewinn. Der eingegebene Preis bestimmt den obersten Szenariostatus. |
| Ältere Schnellabfrage umgeht neue Schutzregeln | Auch dieser Einstieg normalisiert Miet-/Erbpacht-, Auslands- und Seitenrollen vor den Kaufansichten. |
| Kontakt- und Rechtslinks verbrauchen Sucharbeit | Automatische Linkentdeckung filtert eindeutige Kontakt-/Gesetzespfade. Eine Weiterleitung vom früheren Angebot auf einen Behördenkontakt wird als Nichtangebot abgeschlossen. |
| Wiederholungstest erreicht durch hinterlassene Testbestände die Quote | Runner bewahrt vorhandene Bestände und bereinigt ausschließlich nachweislich selbst erzeugte Test-Snapshots. Keine Erhöhung oder Umgehung der Quote. |
| Aktuelle MCP-Protokollerkennung fehlt | `server/discover` und MCP 2026-07-28 ergänzt; alte Protokollverhandlungen und die Authentifizierung privater Werkzeuge bleiben unterstützt. |

Die Reparaturen stärken Recherche und Vorprüfung. Sie erzeugen keine fehlenden Grundbuch-, Baulasten-, Genehmigungs- oder Transaktionsdaten. Kein vom Modell eingetragenes Urteil wird dadurch zu einer unabhängigen Rechtstatsache.

## Die Prüfrunden blieben nachvollziehbar

| Runde | Funktionsprüfung | Zusätzliches Ergebnis |
|---|---|---|
| 1 | 323 Aufrufe; 68 Werkzeuge erfolgreich; eine fehlerhafte Runner-Aktion | Parser-, Seitenrollen-, Empfehlungs- und Preisprobleme korrigiert; drei vom Runner übersehene Funktionen ergänzt. |
| 2 | 344 Aufrufe; 71 Werkzeuge, 33 Aktionen; keine Fehlerantwort | Zwölf tatsächliche Anzeigen nochmals gelesen. Ein zusätzlicher Preis-Grenztest zeigte einen Nebenkosten-/Gesamtpreisfehler. |
| 3 | 344 Aufrufe; vollständig, fehlerfrei | Käuferherkunft, ältere Schnellabfrage, Rubrik-Bauland und Gebührenbereinigung geprüft; Live-LGSA-Lücke entdeckt. |
| 4 | 228 Aufrufe; vier erwartete Quotenabweisen verhinderten vollständige Abdeckung | Ursache waren zurückgelassene Test-Snapshots. Fehler im Runner behoben; Schutzgrenze der Anwendung beibehalten. |
| 5 | 362 Aufrufe; vollständig, fehlerfrei | Testbestände gezielt bereinigt; anschließende Datenprüfung deckte die Mapio-Sammelseiten auf. |
| 6 | 354 Aufrufe; vollständig, fehlerfrei | Mapio-Karten, Nichtangebot-Weiterleitungen, 269 Tests, vollständige Daten-/Zitat-/Exportprüfung und Wiederaufnahme nach Umgebungsneustart bestanden. |
| 7 | 357 Aufrufe; vollständig, fehlerfrei | MCP 2026 und ältere Protokolle, 270 Tests, erneute Live-Stichprobe sowie gesamte Daten-/Zitatprüfung bestanden. |

Fehlgeschlagene frühere Läufe wurden weder entfernt noch nachträglich als fehlerfrei dargestellt. Die erste automatisierte Prüfrunde enthielt ebenfalls fehlgeschlagene Tests; die tatsächlichen Ursachen und die notwendigen Änderungen an Vergleichs- und Parserannahmen wurden vor der Wiederholung bearbeitet.

## Was die Live-Daten ergeben

Der fortgesetzte lokale Recherchebestand enthält **2.916 Datensätze**. Darunter stehen 39 Miet-/Erbbaurechts-, Auslands-, Gesuch-, Informations- oder Sammelseiten in Quarantäne. Die Datenbank zählt 2.792 aktive Verkaufs-Recherchekandidaten und 1.362 mit kohärenter Preisbehauptung. 438 erfüllen das eingeschränkte Kapital-Szenario anhand der bekannten Angebotsangaben; 189 davon besitzen gelesene Detailfelder. Diese Zahlen sind keine geprüften Kaufgelegenheiten.

Im gesamten fortgesetzten Testjob sind **1.708 logische Abrufaufgaben** versucht worden. Sie verteilen sich auf 291 tatsächlich angefragte Hosts; 582 Hosts wurden im Arbeitsvorrat entdeckt. Alle Katalogquellen, Kleinanzeigen, amtliche Auktionen, offene Geodaten und Discovery waren aktiviert. „Logische Abrufaufgabe“ ist keine Zählung sämtlicher physischer HTTP-Anfragen: DNS, robots.txt, Cache und andere Inspektionsaufrufe zählen anders.

Zwischen dem erhaltenen Ausgangsbestand und dem Abschluss stiegen die gespeicherten Datensätze von 2.192 auf 2.916. Die 40 abgeschlossenen Live-Schritte der fünf Quellenrunden sind begrenzte Adapterprüfungen. Ein zusätzlich angefangener Schritt wurde durch den Umgebungsneustart unterbrochen. Seine bereits gespeicherten Daten blieben erhalten; er wurde nicht als vollständig gezählt.

Konkrete Kontrollfälle:

- **Wallenfels:** 12.500 € und 813 m² werden als Angebotsbehauptung gelesen; Hanglage bleibt sichtbar. Das provisionsfreie Angebot erhält trotzdem den Maklerhinweis. Bebaubarkeit, tatsächliche Erschließungskosten und Exitwert sind nicht bewiesen.
- **Bruchsal:** 3.288 € jährlich bleiben Erbbauzins; der Betrag erscheint nicht als günstiger Kauf von Grundstückseigentum.
- **Gjakova:** Eine deutsche Anbieteradresse macht die genannte Auslandslage nicht zu einem deutschen Grundstück.
- **Bergwiese im Schutzgebiet:** Das ausdrücklich fehlende Bauland wird nicht positiv klassifiziert.
- **Bremen-Parzelle:** Die Portalrubrik bestätigt keine Bebaubarkeit; der Status bleibt offen.
- **Mapio/Pankow:** Die gelesene Liste liefert unter anderem getrennte Karten für 11.500 €/5.300 m² landwirtschaftliche Fläche und 10.000 €/200 m². Die Karten sind Hinweise für Detailrecherche, keine Rentabilitätsnachweise.
- **LGSA/Magdeburg:** 77.000 € Orientierungspreis und 53.900 € Untergrenze für grundsätzlich zuschlagsfähige Gebote, Frist 11. November 2026 um 12 Uhr. Unter-20.000-€-Ankauf wird daraus nicht konstruiert.
- **Amtliche Unterlage:** Eine Bekanntmachung des ZVG-Portals wurde gezielt gelesen: drei PDF-Seiten, vollständig extrahierter Text, Markdown-Ausgabe mit Originalbezug; kein automatisch verifizierter Rechtsstatus.

Die kompakte Markdown-Darstellung aller Pakete enthält rund **77 % weniger Zeichen** als die ausführliche JSON-Darstellung derselben Pakete. Das ist eine Zeichenmessung; keine gemessene Tokenersparnis oder Qualitätsstudie mit einer LLM. Alle 8.735 überprüften Zitate stimmen exakt mit den angegebenen Positionen im gespeicherten Quelltext überein. Zitatkonsistenz beweist nicht die Wahrheit der Anzeigenbehauptung.

## Tatsächliche Wiederaufnahme und verbleibende Grenzen

Während des letzten Quellenschritts startete die Arbeitsumgebung neu. Elf vollständige Schritte waren dokumentiert, weitere einzelne Aufgaben bereits gespeichert. Der Runner wartete regulär auf das Ende der bestehenden Lease: **40 Busy-Aufrufe erzeugten keinen behaupteten Fortschritt**. Danach wurde ein vollständiger zusätzlicher Schritt ausgeführt und der gesamte Bestand exportiert. Am Ende: kein laufender Worker, keine gehaltene Lease, keine verwaiste Working-Aufgabe. Elf ursprüngliche Testbestände blieben erhalten.

Die Quellenprüfung hat trotzdem **keinen vollständigen deutschen Markt abgearbeitet**:

- 20.282 bekannte Aufgaben bleiben in der Warteschlange, zusätzlich 192 LLM-Websuchaufgaben.
- 68 Aufgaben sind blockiert, 46 haben einen Abruffehler und 102 benötigen Review. Das sind Aufgabenstände, keine 216 nachgewiesenen verlorenen Angebote.
- Im letzten Lauf fehlten mehrere Sitemap-Dateien mit HTTP 404; weitere Quellen antworteten mit 500/503 oder 403. Einzelne Verwaltungs-, PV-Informations- und Geokatalogseiten lieferten kein auswertbares Verkaufsobjekt. Für die nachgeprüften fehlenden Sitemaps waren auch keine alternativen Sitemap-Angaben in robots.txt verfügbar.
- Drei Bestände haben noch offene Preisaktualisierungshinweise, ein Datensatz einen offenen Flächenkonflikt. Diese erhalten keine erfundene Auflösung.
- JavaScript, Zugangssperren, Scans, fehlende Flurstücksgeometrien und private bzw. nicht veröffentlichte Rechts-/Transaktionsdaten begrenzen die automatisierte Auswertung.

Daher bleiben `market_complete`, `search_work_complete` und jede Behauptung unabhängig verifizierter Rentabilität in diesem Recherchelauf falsch. Die ausführbaren Fortsetzungsaufrufe und tatsächlichen Lücken werden mit ausgegeben. Eine abgearbeitete Warteschlange wäre ebenfalls kein Vollmarktnachweis.

**Keines der untersuchten Grundstücke ist als rechtlich und wirtschaftlich kaufbereit verifiziert.** Ein sauberer Tool-Lauf ist kein Nachweis für erzielbaren Gewinn. Es wurden keine Verkäufer kontaktiert, Gebote abgegeben oder Käufe ausgelöst.

## Veröffentlichung und tatsächliche Anmeldung

Die erste veröffentlichte Version wurde von Sites als erfolgreich bestätigt, lieferte während der Umschaltung zunächst noch Version 6 aus. Die erneute HTTP-Prüfung las anschließend tatsächlich Version 7 und ihre Markdown-Anleitung. Die native Sites-Testfreigabe erlaubt Dokumentabrufe, stellt aber keine angemeldete Nutzeridentität für private Datenwerkzeuge bereit: Ein privater API-Aufruf wurde korrekt mit 401 abgewiesen, ebenso die unverbundene MCP-Anmeldung. Diese Ablehnung ist eine Zugriffsgrenze, kein leerer Nutzerbestand und kein erfolgreich verifizierter Kontotest.

Die bestehenden GroundScout-Plugin- und Site-IDs werden weiterverwendet. Ein direkter produktiver MCP-Kontoaufruf benötigt die bestätigte Verbindung dieses Plugins. Die lokale vollständige Funktionsprüfung bleibt davon getrennt. Der abschließende HTTPS-Prüfer kontrolliert deshalb veröffentlichte Assets, Werkzeugmetadaten und die Identitätsgrenze; er behauptet keinen nicht erfolgten OAuth-Kontotest. Die abschließende Veröffentlichung und HTTP-Prüfung werden mit ihrem tatsächlichen Status separat protokolliert.

## Wiederholbare Prüfung und Nutzung

- `npm test`: alle 270 dauerhaften Tests, inklusive konservierter echter Quellenausschnitte und adversarialer Finanz-/Quellenfälle.
- `scripts/audit-full.mjs`: vollständige Werkzeuge und Facade-Aktionen in einer ausdrücklich isolierten lokalen Testdatenbank; erzeugt einzelne Aufrufprotokolle und Abdeckungsmatrix.
- `scripts/audit-validate.mjs`: überprüft tatsächliche Abdeckung, Fehlerantworten und vorhandene Ausgabeschemas; Fehler führen zu einem nicht erfolgreichen Prozessstatus.
- `scripts/audit-replay.mjs`: Idempotenz, Erwerbs-/Lage-/Seitenrollengrenzen, LLM-Pakete und exakte Zitate für jeden exportierten Datensatz.
- `scripts/audit-live.mjs`: begrenzte tatsächliche öffentliche Quellenprüfung; Fortschritt und Sperren bleiben gespeichert.
- `scripts/site-smoke.mjs`: getrennte autorisierte HTTPS-Prüfung der veröffentlichten Assets und Identitätsgrenze, ohne erfundenen Nutzerheader oder produktive Schreibaktion. Ein MCP-Kontotest läuft über das bestätigte bestehende Plugin.

Für vorhandene alte Suchläufe zuerst `repair` mit allen zurückgegebenen Cursorn ausführen, danach `repair_inventory`. Historische Snapshots und Quellenereignisse werden nicht zu neuen Beweisen umgeschrieben. Anschließend gezielt Detailanzeigen lesen, offene Prüfpunkte bearbeiten, belastbare Kosten und Exitannahmen recherchieren und bedingte Szenarien rechnen. Die genaue LLM-Anleitung liegt unter `/workflow.md`; der Prüfbericht unter `/audit-v7.md`.

