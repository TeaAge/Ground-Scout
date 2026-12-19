# GrundScout 3.0: deutschlandweiter Quellenausbau

Stand: 8. Oktober 2026. 62 MCP-Werkzeuge. [Vollständige LLM-Anleitung](../langsuche.md). [Historische Abrufstichproben aus 2.2](quellenausbau-v22.md) sind keine aktuelle Marktstatistik.

## Was sich geändert hat

Die frühere kleine, pro Aufruf begrenzte Stichprobe bleibt nur als kompatible Schnellabfrage. Eine neue D1-gestützte Suche verfolgt alle entdeckten öffentlichen Folgeseiten, Detailseiten, externe Quellen, Sitemaps und PDF-Fenster in einer fortsetzbaren Warteschlange. Limits werfen keine offenen Aufgaben weg. Große Ergebnislisten werden in Speicherblöcken verarbeitet. Auftrag, Daten, Dokumente und Fortschritt sind an die Nutzer-ID gebunden; eine Lease verhindert gleichzeitig konkurrierende Schritte.

36 Quellenprofile und 77 zusätzliche, über Websuche recherchierte Einstiegslinks. Dazu 192 regionale Websuchanfragen bei deutschlandweiter Anlage, elf Kleinanzeigen-Suchbegriffe und 16 amtliche ZVG-Länderabfragen. Eine neue URL gilt zunächst als Hinweis, kein nachgewiesenes Verkaufsangebot. Ein Quellenprofil beweist weder vollständige Auslesbarkeit noch amtliche Zuständigkeit.

Maklerportale und Vermittler sind zugelassen. Erkennbare Vermittlung wird angemerkt; breitere Vermarktung kann die Chance auf einen unentdeckten Preisvorteil verringern. Es wird keine statistisch belegte Renditewahrscheinlichkeit erfunden. Erkannte Provisionsangaben werden im Budgetmodell berücksichtigt, bleiben aber ungeprüft.

## Aktive Adapter

| Adapter | Tatsächliche Verarbeitung | Grenze |
|---|---|---|
| Amtliches ZVG-Portal | 16 Länder, Objekt- und Detailtabellen, normale Referer-Angabe, Gutachtenlinks | Verkehrswert ist kein Gebot/Zuschlag, vollständige Verfahrensbedingungen bleiben offen |
| BImA | Öffentliche anonyme JSON:API-Suche; echte Pagination, Attribute, Flächenarten und Dokumentbeziehungen | Alle Immobilienarten im Feed; Gebäudeanteile und Preiseinheit objektbezogen abgrenzen, Angebot nach Gebot kein Kaufpreis |
| Kleinanzeigen | Kauf-Kategorie, elf Begriffe, tatsächliche Folgeseiten und einzelne Detailfelder | Gesuche/Miete aussortiert; symbolische/mehrdeutige Preise bleiben offen, keine Umgehung von Sperren |
| Öffentliche HTML-Seiten | Angebotsteaser, begrenzte Einzelblöcke, JSON-LD-Angebote, reale Links und eigene CSS-Profile | Unbekannte Strukturen brauchen Nacharbeit; ausgelassene Blöcke und leere unerkannte Seiten werden Review |
| Sitemaps | Index-Sitemaps und relevante Objekt-URLs | Sitemap ist kein vollständiges Angebotsinventar |
| PDF | Tatsächlicher Text, Originalbyte-Hash und Folgefenster zu je zehn Seiten | 6 MB, Textgrenze sichtbar; Scans brauchen OCR, keine automatische OCR behauptet |
| Quellensuche | DuckDuckGo-HTML, optional Brave-Such-API | Öffentliche Suche kann blockiert sein; API-Schlüssel optional, Ergebnisgrenze kein Vollmarkt |
| Browser-DOM | Optionaler lokaler Chromium-/Puppeteer-Begleiter mit Importfunktion | Eingereichter DOM bleibt unverifiziert; keine Produktions-Renderfarm |

## Konkrete Quellenprofile

Die URLs wurden als Einstiege recherchiert. Die folgende Liste ist die Konfiguration, keine Behauptung, jede Quelle sei vollständig durchsucht worden. Zugangssperren, JavaScript, Suchmasken und Parserausbeute sind aus dem jeweiligen Aufgabenbericht zu lesen.

| Profil | Kategorie | Einstieg | Rolle / bekannte Einschränkung |
|---|---|---|---|
| Amtsgericht Köln | court | [https://www.ag-koeln.nrw.de/behoerde/zvg_termine/index.php](https://www.ag-koeln.nrw.de/behoerde/zvg_termine/index.php) | court_notices_and_documents |
| Amtsgericht München | court | [https://www.justiz.bayern.de/gerichte-und-behoerden/amtsgerichte/muenchen/verfahren_30.php](https://www.justiz.bayern.de/gerichte-und-behoerden/amtsgerichte/muenchen/verfahren_30.php) | court_reference |
| Amtsgericht Dresden | court | [https://www.justiz.sachsen.de/agdd/zwangsversteigerung-4217.html](https://www.justiz.sachsen.de/agdd/zwangsversteigerung-4217.html) | court_reference |
| Amtsgericht Lörrach | court | [https://amtsgericht-loerrach.justiz-bw.de/pb/,Lde/Startseite/AKTUELLES/Zwangsversteigerungstermine](https://amtsgericht-loerrach.justiz-bw.de/pb/,Lde/Startseite/AKTUELLES/Zwangsversteigerungstermine) | court_reference |
| Amtsgericht Sigmaringen | court | [https://amtsgericht-sigmaringen.justiz-bw.de/pb/,Lde/Startseite/Aktuelles/Zwangsversteigerungstermine](https://amtsgericht-sigmaringen.justiz-bw.de/pb/,Lde/Startseite/Aktuelles/Zwangsversteigerungstermine) | court_notices_and_documents |
| BVVG | public_seller | [https://www.bvvg.de/objekte/](https://www.bvvg.de/objekte/) | direct_offers |
| Landgesellschaft Mecklenburg-Vorpommern | public_seller | [https://www.lgmv.de/flaechenmanagement/immobilien-und-grundstuecke/](https://www.lgmv.de/flaechenmanagement/immobilien-und-grundstuecke/) | direct_offers |
| Stadt Plauen | municipality | [https://www.plauen.de/Stadtentwicklung/Immobilienangebote/](https://www.plauen.de/Stadtentwicklung/Immobilienangebote/) | direct_offers |
| Stadt Halle (Saale) | municipality | [https://halle.de/leben-in-halle/bauen-und-wohnen/immobilienangebote-der-stadt-halle-saale](https://halle.de/leben-in-halle/bauen-und-wohnen/immobilienangebote-der-stadt-halle-saale) | direct_offers |
| Bau- und Liegenschaftsbetrieb NRW | public_seller | [https://www.blb.nrw.de/service/service-fuer-immobilieninteressenten/immobilienangebote](https://www.blb.nrw.de/service/service-fuer-immobilieninteressenten/immobilienangebote) | direct_offers |
| Zentrales Flächenmanagement Sachsen | public_seller | [https://www.immobilien.sachsen.de/suche.html?mksearch%5Bsearchtype%5D=extendedsearch&mksearch%5Bsubmitsearch%5D=Suchen&mksearch%5Bregionsearch%5D%5Bregion%5D=0](https://www.immobilien.sachsen.de/suche.html?mksearch%5Bsearchtype%5D=extendedsearch&mksearch%5Bsubmitsearch%5D=Suchen&mksearch%5Bregionsearch%5D%5Bregion%5D=0) | public_search_form_no_records_extracted |
| Stadt Zeitz – öffentliche Ausschreibung | municipality | [https://www.zeitz.de/Kurzmen%C3%BC/Zekiwa-Nebengeb%C3%A4ude.php?object=tx%2C3429.10858.1](https://www.zeitz.de/Kurzmen%C3%BC/Zekiwa-Nebengeb%C3%A4ude.php?object=tx%2C3429.10858.1) | direct_offer_example |
| BImA Immobilienportal | public_seller | [https://immobilienportal.bundesimmobilien.de/](https://immobilienportal.bundesimmobilien.de/) | javascript_portal |
| Zoll-Auktion | public_auction | [https://www.zoll-auktion.de/auktion/](https://www.zoll-auktion.de/auktion/) | general_auction_no_verified_land_category |
| Landgesellschaft Sachsen-Anhalt | public_seller | [https://www.lgsa.de/de/grundstuecke/bebaute-und-unbebaute-grundstuecke/](https://www.lgsa.de/de/grundstuecke/bebaute-und-unbebaute-grundstuecke/) | direct_offers |
| Landesbetrieb Bau und Immobilien Hessen | public_seller | [https://lbih.hessen.de/service-center/fuer-immobilieninteressenten/unsere-immobilienangebote](https://lbih.hessen.de/service-center/fuer-immobilieninteressenten/unsere-immobilienangebote) | direct_offers |
| LBIH – Fiskalerbschaften und Aneignungsrechte | public_seller | [https://lbih.hessen.de/service-center/fuer-immobilieninteressenten/unsere-immobilien-galerie](https://lbih.hessen.de/service-center/fuer-immobilieninteressenten/unsere-immobilien-galerie) | special_rights_offers |
| Niedersächsische Landgesellschaft | public_seller | [https://www.nlg.de/bauherren/gewerbegrundstuecke](https://www.nlg.de/bauherren/gewerbegrundstuecke) | direct_offers |
| KIP Kommunale Immobilienplattform | marketplace | [https://www.kip.net/](https://www.kip.net/) | municipal_and_private_offers |
| Deutsche Grundstücksauktionen | broker | [https://www.dga-ag.de/](https://www.dga-ag.de/) | voluntary_auctions |
| Deutsche Internet Immobilien Auktionen | broker | [https://www.diia.de/](https://www.diia.de/) | voluntary_auctions |
| land.immo | marketplace | [https://land.immo/](https://land.immo/) | land_marketplace |
| select-smart Immobilienauktionen | marketplace | [https://select-smart.de/immobilien/auktionen/art/grundstueck/](https://select-smart.de/immobilien/auktionen/art/grundstueck/) | voluntary_auction_aggregation |
| ImmoScout24 | marketplace | [https://www.immobilienscout24.de/Suche/de/grundstueck-kaufen](https://www.immobilienscout24.de/Suche/de/grundstueck-kaufen) | javascript_portal |
| immowelt | marketplace | [https://www.immowelt.de/suche/deutschland/grundstuecke/kaufen](https://www.immowelt.de/suche/deutschland/grundstuecke/kaufen) | javascript_portal |
| Verbandsgemeinde Westliche Börde | municipality | [https://www.westlicheboerde.de/Wirtschaft-Bauen/Grundst%C3%BCcke-Immobilien/](https://www.westlicheboerde.de/Wirtschaft-Bauen/Grundst%C3%BCcke-Immobilien/) | direct_offers |
| Verwaltungsgemeinschaft Ebern | municipality | [https://www.vg-ebern.de/nachrichten/artikel/oeffentliche-ausschreibung-verkauf-von-baugrundstuecken](https://www.vg-ebern.de/nachrichten/artikel/oeffentliche-ausschreibung-verkauf-von-baugrundstuecken) | direct_offers |
| Gemeinde Eurasburg | municipality | [https://www.gemeinde-eurasburg.de/unsere-gemeinde/bauen/baulandvergabe-1](https://www.gemeinde-eurasburg.de/unsere-gemeinde/bauen/baulandvergabe-1) | direct_offers |
| Gemeinde Pommersfelden | municipality | [https://www.pommersfelden.de/bauplaetze/](https://www.pommersfelden.de/bauplaetze/) | direct_offers |
| Gemeinde Hirzenhain | municipality | [https://www.hirzenhain.de/news/1/1226414/nachrichten/ausschreibung-verkauf-von-baugrundst%C3%BCcken-zur-wohnbebauung--interessenbekundung.html](https://www.hirzenhain.de/news/1/1226414/nachrichten/ausschreibung-verkauf-von-baugrundst%C3%BCcken-zur-wohnbebauung--interessenbekundung.html) | direct_offers |
| Gemeinde Seck | municipality | [https://gemeinde-seck.de/gemeindeverwaltung-rat/klosterwiese/](https://gemeinde-seck.de/gemeindeverwaltung-rat/klosterwiese/) | direct_offers |
| Stadt Winnenden | municipality | [https://www.winnenden.de/bauen-umwelt-und-verkehr/bauen-und-wohnen/bauplaetze--immobilien](https://www.winnenden.de/bauen-umwelt-und-verkehr/bauen-und-wohnen/bauplaetze--immobilien) | direct_offers |
| Gemeinde Ammerbuch | municipality | [https://www.ammerbuch.de/bauen-umwelt/grundstuecksangelegenheiten/bauplaetze-immobilien](https://www.ammerbuch.de/bauen-umwelt/grundstuecksangelegenheiten/bauplaetze-immobilien) | direct_offers |
| Amt Krakow am See | municipality | [https://www.amt-krakow-am-see.de/de/oeffentliche-bekanntmachungen/ausschreibungen/ausschreibung-grundstuecke/](https://www.amt-krakow-am-see.de/de/oeffentliche-bekanntmachungen/ausschreibungen/ausschreibung-grundstuecke/) | direct_offers |
| Stadt Geseke | municipality | [https://www.geseke.de/leben-wohnen/bauen-in-geseke/baugrundstuecke](https://www.geseke.de/leben-wohnen/bauen-in-geseke/baugrundstuecke) | direct_offers |
| Stadt Wetzlar | municipality | [https://wetzlar.de/leben-in-wetzlar/planenbauenwohnen/wohnbaugrundstuecke.php](https://wetzlar.de/leben-in-wetzlar/planenbauenwohnen/wohnbaugrundstuecke.php) | direct_offers |

Die weiteren 77 Einstiegslinks stehen in `src/discovery-seeds.json`, jeweils mit Rechercheherkunft und `authority_verified=false`. Privat-, Makler-, Auktions- und Behördenangebote bleiben getrennt als Quellenbehauptungen.

## Live-Verifikation und entdeckte Fehler

Ein deutschlandweiter Entwicklungs-Testlauf erfasste 2.384 Anzeigen/Objektkandidaten nach 1.415 logischen Abrufaufgaben, mit 102 entdeckten Quellenhosts und 197 gespeicherten PDF-Textfenstern. 16 ZVG-Abfragen, 334 ZVG-Detailaufgaben und alle vier BImA-Listenseiten wurden verarbeitet; der öffentliche BImA-Feed meldete 349 Immobilien aller Arten. Das ist keine Zahl eindeutiger Grundstücke und keine vollständige aktuelle Marktstatistik.

Zum protokollierten Zeitpunkt standen 4.431 Aufgaben aus; zusätzlich 196 blockierte, elf Fehler- und 28 Review-Aufgaben. DuckDuckGo blockierte den öffentlichen automatisierten Einstieg; dadurch wurden 192 geplante Suchaufgaben als blockiert gehalten. Das ist keine erfolgreiche Webmarktabdeckung. Brave ist implementiert und mit einer kontrollierten Testantwort geprüft, aber kein produktiver API-Schlüssel eingerichtet.

Der Live-Lauf fand Fehler bei Suchgesuchen, mehrdeutigen Baugebiets-Quadratmeterpreisen, Ortsnamen, übergreifenden Empfehlungen und Format-/Preisarten. Diese wurden anschließend korrigiert und mit zusätzlichen Regressionstests geprüft. Alte Entwicklungs-Rohdaten des Laufs enthalten noch vor der Korrektur gelesene Stände. Sie werden nicht als bereinigte Kaufempfehlungen veröffentlicht oder in Produktionskonten übernommen.

Die Live-Beobachtungen prüfen Netzzugang und Adapter. Kontrollierte Tests prüfen zusätzliche Seiten, Persistenz, Budgetfortsetzung, Besitzerisolation, Lease-Konkurrenz, große Listen, Brokerhinweise, Provisionsmodell, Preislücken, Orts-/Flächenfilter, Einzeldossier und unverifizierte Browserimporte. Rechts- und Marktprüfung sind dadurch nicht erledigt.

## Verbleibende Verbesserungen

Weitere individuelle Formular-/JavaScript-Adapter, optionale OCR mit klarer Fehlerkennzeichnung, autorisierte zeitgesteuerte Delta-Suche, quellenspezifische Qualitätsmessung, amtliche Flurstücksgeometrien und anbieterübergreifende Parzellenidentitäten. Belastbare Transaktionsdaten, Rechte, Altlasten, Erschließung und Exit-Liquidität fehlen weiterhin teilweise. Ein breiterer Anzeigenbestand ist die Grundlage für Recherche, kein Nachweis der besten oder profitabelsten Gelegenheit.
