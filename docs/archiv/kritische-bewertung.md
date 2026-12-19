# GrundScout 2: kritische Prüfung und Änderungen in Version 2.1

> Historische Bewertung der damaligen Version. GrundScout 3.0 ergänzt eine dauerhafte Suchwarteschlange, weitere Quellen, BImA-JSON, Detail-/PDF-Fortsetzung und Maklerhinweise; aktuelle Funktionen und Grenzen stehen in [Quellenausbau](../quellenausbau.md) und [Langsuche](../langsuche.md). Die frühere Markt- und PDF-Abdeckung beschreibt nicht den aktuellen Stand.

> Versionshinweis: Dieser Leitfaden beschreibt teilweise den Stand 2.1. GrundScout 2.2 ergänzt öffentliche Direktquellen, frei registrierbare Quellen, PDF-Textabruf und konfigurierbare robots-Strategien. Aktueller Funktionsumfang und tatsächliche Quellentests: [Quellenausbau](../quellenausbau.md).

Stand: 6. Oktober 2026. Grundlage: tatsächlich vorhandener Quellcode von Version 2, die vorgelegte Analyse, aktuelle Primärquellen und Tests der überarbeiteten Implementierung. Deutschlandweit, 20.000 € Gesamtbudget, kein vorhandenes Dach. Diese Bewertung beschreibt das Werkzeug und seine Datenlage; sie bewertet kein konkretes Grundstück.

## Urteil zur vorgelegten Analyse

Die Analyse trifft die wichtigsten technischen Schwächen. Insbesondere waren eingetragene Unterlagennamen keine nachgewiesenen Dokumente, beliebige Gebotsanteile konnten die Auktionsvorauswahl verändern und ein Punktescore konnte dünne Daten zu überzeugend darstellen. Das waren konkrete Fehler in der Vertrauens- und Auswahlmechanik. Warntexte allein reichen dafür nicht: Die strukturierten Ergebnisse müssen dieselben Grenzen durchsetzen.

Die Schlussfolgerung „strukturell ungeeignet“ ist zu pauschal. Kandidatensuche, Herkunftsdokumentation, Vergleichsrechnung und Vollkostenmodelle sind brauchbare Bestandteile einer Vorprüfung. Aus ihnen folgt aber weder bestätigte Unterbewertung noch ein vorhersehbarer Verkaufsgewinn. Das frühere Werkzeug enthielt bereits solche Einschränkungen. Der Maßstab „LLM findet sicher profitable Grundstücke“ wird in der Analyse teilweise vorausgesetzt, war jedoch keine zugesicherte Fähigkeit des Werkzeugs und ist mit öffentlichen Inseraten nicht belastbar erreichbar.

Drei weitere Aussagen müssen eingeschränkt werden:

- Mehr Seiten und Quellen erhöhen potenziell die Trefferquote, liefern aber noch keine gesicherte Nutzbarkeit, keinen tatsächlichen Kaufpreis und keinen zahlungsbereiten Käufer. Ohne bekannte Grundgesamtheit lässt sich Recall nicht seriös beziffern.
- Die Negativselektion bei sehr billigen Flächen ist ein plausibles Risiko. Wie häufig Restflächen, fehlende Zufahrten oder Illiquidität unter 20.000 € tatsächlich auftreten, wurde durch die Analyse nicht empirisch nachgewiesen. Einzelne günstige Angebote können trotzdem interessant sein.
- Das Fehlen eines Wohnbau-Entwicklungsmodells begrenzte diese spezielle Strategie. Die ursprüngliche Aufgabe umfasste Solarflächen und später Wiederverkauf oder wirtschaftliche Nutzung; ein vollständiger Wohnbau-Entwickler war nicht schon durch diese Beschreibung vorhanden. Ein zusätzlicher Szenariorechner ist dennoch sinnvoll.

## Prüfung der zwölf Hauptpunkte

| Punkt | Bewertung | Änderung / verbleibende Grenze |
|---|---|---|
| 1. Kleine Suchstichprobe | Zutreffend. Die Suche kann viele geeignete Inserate verpassen. | Mehr Suchbegriffe, quer über Begriffe verteilte Seiten, explizites Abrufbudget und Abdeckung pro Begriff/Seite. Kein Vollmarkt. |
| 2. Lokale und besondere Verkaufsquellen fehlen | Zutreffend für echte Suchadapter. Recherchelinks sind keine Integration. | Begriffe für Rest-, Teil- und Abrissflächen ergänzt; öffentliche Texte bestimmter Quellen können gesichert werden. BImA, Zoll und Kommunen bleiben ohne vollständigen Suchadapter. |
| 3. Keyword-Bauland ist kein Baurecht | Zutreffend. Auch Werbung mit „Baugrundstück“ bleibt eine Anbieterangabe. | Eine bloße Erwähnung von Bebauungsplan/§ 34 zählt nicht mehr positiv. Ungeklärte Nutzung wird in der Baulandsuche standardmäßig ausgeschlossen. `permission_verified=false` bleibt ausdrücklich bestehen. |
| 4. Angebotspreis-Median ist kein Marktwert | Zutreffend. Gleiche PLZ und ähnliche Fläche reichen nicht zur individuellen Bewertung. | Ergebnis als Abweichung von einer Angebotsstichprobe bezeichnet, keine bestätigte Unterbewertung. Der strengere Vergleich trennt Preisarten; eingegebene Merkmale und Preise bleiben unverifiziert. |
| 5. Ein BORIS-Wert kann einen Discount erzeugen | Zutreffend und besonders problematisch. | BORIS nur als eigene Gruppe `boris_context`; kein individueller Discount, auch nicht bei mehreren BORIS-Einträgen. Gutachten werden separat behandelt. |
| 6. LLM kann eigene Behauptungen zu Nachweisen hochstufen | Zutreffend. Ein Name oder Link genügte bisher zu leicht. | Gespeicherte Textdokumente, Herkunft durch Server gesetzt, Hash, Datum, exakte Textstelle und kontoabhängige Nachweis-ID. Kein LLM-Parameter kann fachliche Verifikation vergeben. |
| 7. 90/100 vermittelt zu starke Qualität | Zutreffend als Fehlinterpretationsrisiko; die tatsächliche Wirkung auf alle LLMs wurde nicht gemessen. | Numerischen `research_score` entfernt. Sichtbare Risiken, bekannte Felder und offene Prüfungen ersetzen ihn. Sortierung bleibt eine Suchhilfe. |
| 8. Niedriges Fantasiegebot erzeugt Budgetpassung | Zutreffend. Das Gebot war nur eine Annahme. | Discovery prüft 100 % Verkehrswert plus Modellkosten und Sicherheitsliquidität. Niedrige Gebotsanteile ändern die Aufnahme nicht. Auktions-Budgetstatus bleibt unbekannt. |
| 9. Kein echtes Bebauungsmodell | Zutreffend für ein Bau-/Entwicklungsprojekt. | Neuer Gebäude-/Tiny-House-/Garagen-/Teilungsrechner mit Herstellung, Planung, Anschlüssen, Abriss, Puffer, Finanzierung, Halten, Verkauf und Stress. Keine Kostenangebote, Genehmigungsprüfung oder Bankzusage. |
| 10. Kritische Risiken fehlen bei Discovery | Zutreffend. Eine ausgefüllte Checkliste ersetzt keine Auskunft. | Alle kritischen rechtlichen/fachlichen Prüfungen bleiben unabhängig offen. Herkunftsnachweise werden gezählt, keine Gesamtfreigabe zum Kauf erzeugt. |
| 11. Billiges Segment besonders problematisch | Plausibel, aber nicht mit einer repräsentativen Stichprobe belegt. | Risiken bleiben sichtbar; keine automatische Behauptung, dass ein Abschlag die Probleme kompensiert. Kosten unbekannter Risiken müssen vor Kauf konkret geklärt werden. |
| 12. LLM schließt fehlende Tatsachen nicht | Zutreffend. Steuerliche Einordnung und Exit sind ebenfalls keine Recheneingaben mit Wahrheitsgarantie. | Strukturierte Ergebnisse kennzeichnen Szenarien, unverifizierte Werte und Herkunft. LLM eignet sich für Auswertung und nächste Fragen; Entscheidung braucht reale Unterlagen und Nachfrage. |

## Weshalb „einfach tief und nach Preis sortiert scrapen“ nicht genügt

Die am 6. Oktober 2026 tatsächlich abgerufene [Kleinanzeigen-robots.txt](https://www.kleinanzeigen.de/robots.txt) untersagt für den verwendeten Bot unter anderem URL-Muster mit `/preis:`, `/sortierung:` und Seiten ab `/seite:6`. Die bisherige Grenze von fünf Seiten ist deshalb nicht nur ein beliebiger Implementierungsfehler. Der Vorschlag eines serverseitigen Preisfilters und beliebig tiefer Seiten lässt sich mit diesem erlaubten öffentlichen Abrufweg nicht einfach umsetzen.

Version 2.1 verteilt stattdessen die zulässigen Abrufe zuerst über Suchbegriffe und anschließend über weitere Seiten. Für Bauland sind standardmäßig Baugrundstück, Bauplatz, Bauland, Restgrundstück, Teilfläche und Abrissgrundstück vorgesehen. Für mögliche Solarflächen gelten andere Begriffe. Eigene Begriffe aus einer freigegebenen Liste, Seitenzahl und ein Gesamtbudget von höchstens 30 Verkaufsseiten sind einstellbar; Standard sind zwölf Seiten. Pro Begriff und Seite werden Erfolg, Einträge und Fehler zurückgegeben. Diese Begrenzung ist transparent, aber die Suchabdeckung bleibt eine Stichprobe.

Eine spätere echte Erweiterung erfordert vereinbarte Datenzugänge oder geprüfte quellenspezifische Adapter. Eine weitere Domain freizugeben oder einen Recherchelink hinzuzufügen wäre kein Beleg für Marktdeckung. Kommunale Verkäufe können zudem Baupflichten, Käuferbedingungen oder Wiederkaufsrechte enthalten; niedrige kommunale Preise sind deshalb nicht automatisch zum kurzfristigen Weiterverkauf geeignet.

## Herkunft von Nachweisen: neue technische Regeln

Die neue Dokumentablage speichert tatsächlichen Text in der privaten Datenbank. Ein Dateiname ohne Text kann kein Dokument anlegen. Jeder Eintrag erhält eine serverseitige ID, einen SHA-256-Hash des normalisierten Texts und ein Erstellungsdatum. Es gibt zwei getrennte Herkünfte:

1. `user_submitted`: Text wurde eingegeben oder aus einem Dokument übernommen. Auch eine amtlich aussehende URL erhöht diesen Status nicht.
2. `server_retrieved`: Der Server hat eine freigegebene öffentliche HTTPS-Textseite tatsächlich abgerufen und den Text gespeichert. Redirects, nicht erlaubte Hosts, robots-Sperren und automatisch nicht lesbare Inhalte werden nicht als erfolgreicher Abruf ausgegeben.

`link_land_evidence` verknüpft einen Prüfpunkt, eine zu prüfende Aussage und ein Zitat mit einer tatsächlich gespeicherten eigenen Unterlage. Das mindestens 20 Zeichen lange Zitat muss nach Whitespace-Normalisierung im gespeicherten Text vorkommen. Fremde Dokument-IDs, erfundene IDs und nicht vorhandene Zitate werden abgewiesen. Bei der Prüfliste wird die Nachweis-ID aus der eigenen Datenbank aufgelöst; Text und Hash werden erneut abgeglichen.

Diese Prüfung bestätigt das Vorkommen des Zitats. Sie bestätigt weder die Interpretation noch Aktualität, Zuständigkeit, vollständige Unterlagen, Echtheit eines eingereichten Dokuments oder Anwendung auf das betreffende Flurstück. Deshalb bleiben `statement_verified=false`, `property_applicability_verified=false` und `verified_check_count=0`. Die Prüfliste kann `blocked` oder `needs_independent_review` ausgeben. Ein Modell kann aus eigener Eingabe keinen Kauf- oder Rechtsfreigabestatus erhalten. Der alte Eingabewert `documented` bleibt für gespeicherte Akten kompatibel, wird jedoch als behauptete Unterlage behandelt.

PDF-Dateien werden in dieser Version nicht automatisch geparst oder als Originaldateien gespeichert. Ihr tatsächlicher Text kann hinterlegt werden, bleibt dann aber eingereicht. Ein hashgebundener Text ist kein Archiv der ursprünglichen PDF-Bytes. Es gibt auch keinen universellen automatischen Behördenzugang: Grundbuch, Baulasten und konkrete Auskünfte erfordern weiterhin den vorgesehenen Zugangsweg.

## Bewertung, Auktion und Budget

[BORIS-D erläutert](https://bodenrichtwerte-boris.de/borisfachdaten/docs/allgemeine_informationen_zu_bodenrichtwerten.pdf), dass ein Bodenrichtwert den durchschnittlichen Lagewert für ein fiktives Referenzgrundstück einer Zone beschreibt. Abweichende Nutzung, Entwicklungszustand, Erschließung, Größe und weitere Merkmale können den individuellen Wert verändern; eine bindende Wirkung besteht nicht. Die Kritik trifft deshalb zu: 8.000 € Kaufpreis gegenüber 25.000 € hochgerechnetem Zonenwert belegt keine 17.000 € realisierbare Wertlücke.

Angebotsvergleiche und manuell eingegebene Transaktions-/Gutachtenwerte dürfen weiter Rechenergebnisse liefern. Ihre Herkunft und Grundstücksmerkmale werden dadurch nicht unabhängig bewiesen. Preise werden nach Arten getrennt. `confirmed_undervaluation` bleibt immer falsch. Für individuelle Bewertungen fehlen insbesondere verlässliche Mikrolage, konkrete Rechte, Zustandskorrekturen, tatsächliche Transaktionsdaten und die Verkaufsfähigkeit der Fläche.

Bei Auktionen verändern 10 %, 50 % oder 100 % hypothetischer Gebotsanteil jetzt nicht mehr die Vorauswahl. Ein Verkehrswert von 100.000 € wird nicht durch ein frei eingegebenes 10.000-€-Gebot zu einem 20.000-€-Kandidaten. Der separate Auktionsrechner unterscheidet die modellierte wirtschaftliche Verpflichtung von ungeklärter tatsächlicher Bezahlbarkeit und von Sicherheitsliquidität. Die Sicherheit richtet sich grundsätzlich nach [§ 68 ZVG](https://www.gesetze-im-internet.de/zvg/__68.html), nicht nach einem beliebigen Gebotswunsch. Weitere Verfahrensbedingungen und mögliche Besonderheiten sind mit dem Gericht zu klären.

Die konservative Vorauswahl kann echte spätere Niedrigpreis-Zuschläge oberhalb des Budget-Verkehrswerts verpassen. Das ist eine bewusste Grenze ohne vorliegende Versteigerungsbedingungen. Auch ein Kandidat unter dem Screeningbetrag ist kein zugesicherter Kauf innerhalb des Budgets: Rechte und offene Kosten können hinzukommen.

## Das Gewinnbeispiel der Analyse stimmt

Das vorhandene Wiederverkaufsmodell reproduziert bei Kauf 12.000 €, Verkauf 15.000 €, Bayern, zwölf Monaten, 750 € Erwerbsgebühren, 25 € monatlichen Haltekosten und 500 € Verkaufskosten:

| Modell | Gewinn vor Einkommensteuerreserve |
|---|---:|
| Basis | 1.030 € |
| Verkauf −20 %, zwölf Monate zusätzlich, 1.500 € Zusatzkosten | −3.770 € |

Reserve ist gebundene Liquidität, keine verbrauchte Projektkostenposition. Fehlende Kosten bleiben trotzdem relevant: Vermessung, Erschließung, Bodenprobleme, Rechte oder Vermittlung können das Ergebnis kippen. Der eingeblendete Gewinn ist eine Konsequenz der Eingaben und keine Prognose. Steuerreserve 0 % bedeutet keine Steuerfreiheit. [§ 23 EStG](https://www.gesetze-im-internet.de/estg/__23.html) und die im Leitfaden verlinkten Regeln zum gewerblichen Grundstückshandel müssen für die tatsächliche Strategie gesondert beurteilt werden.

Der neue Bau-/Teilungsrechner macht zusätzliche Kosten und fehlendes Kapital sichtbar. Baufläche und €/m² beziehen sich auf die eingegebene Kalkulationsfläche; enthaltene Leistungen müssen mit echten Angeboten abgeglichen werden. Ein Darlehen senkt im Szenario den Eigenkapitalbedarf, schafft aber keine Finanzierungszusage. Es darf die modellierten Projektkosten vor Zinsen nicht überschreiten. Basis und Stress berücksichtigen Verkaufsabschlag, Bau-/Planungsmehrkosten und Verzögerung. Die Beispieldaten sind keine Aussage, dass ein Neubau mit 20.000 € Gesamtbudget realisierbar wäre.

## Anzeigenhistorie und ihre Aussagegrenzen

Die Suche speichert standardmäßig bis zu 250 verschiedene tatsächlich abgerufene Einträge pro Suche für das eigene Konto, mit Vorrang für die gefundenen Kandidaten. Ausgelassene Einträge wegen dieser Grenze werden gezählt. `record_history=false` deaktiviert dies. Gecachte identische Beobachtungen werden nicht doppelt geschrieben. Je nach Beobachtungszeitpunkt werden Angebotspreis-/Verkehrswertänderungen, Quellenlink und erste eigene Sichtung nachvollziehbar. Historie wird dauerhaft serverseitig gespeichert, nicht nur im Browser.

Diese Historie beginnt mit eigenen Beobachtungen. Sie ist keine flächendeckende historische Angebotsdatenbank, misst keine abgeschlossenen Transaktionen und besitzt keine gesicherte Inseratsdauer. Ein nicht erneut gesehenes Angebot kann gelöscht, pausiert, umgestellt oder außerhalb der Stichprobe liegen; es wird nicht als verkauft markiert. Dublettenerkennung erfolgt anhand der Anzeigen-ID und identischer Beobachtungen. Eine durchgängige Identität auf Flurstücksebene über mehrere Anbieter ist weiterhin nicht vorhanden.

## Was für eine belastbarere Investment-Vorprüfung noch fehlt

Die nächsten größeren Arbeiten sollten von überprüfbarem Datenzugang abhängen:

- Quellenspezifische Adapter oder lizenzierte Feeds mit bekannter Abdeckung, Aktualisierung, Nutzungsrechten und vollständigen Detaildaten.
- Tatsächliche Flurstücksidentität und Geometrie mit anwendbaren amtlichen Planungs-, Hochwasser- und Schutzdaten. Ein räumlicher Treffer allein beweist weder Nutzungszulässigkeit noch Abwesenheit von Belastungen.
- Objektbezogene behördliche Auskünfte, Gutachten und konkrete Rechte statt frei eingegebener Zustandsfelder. Ein dokumentierter Satz braucht einen zutreffenden Grundstücksbezug.
- Regionale Transaktions-/Marktberichte und konkrete Käufer-/Pächterkontakte für Preise und Exit. Ein fehlender Treffer ist kein Nachweis mangelnder Nachfrage; ein hoher Nachbarpreis kein Käufer.
- Reale Herstellungs-/Anschlussangebote und Ablauf-/Finanzierungspläne, bevor die Entwicklungskalkulation Grundlage einer Entscheidung wird.
- Qualitätsmessung an manuell geprüften Fällen: falsch positive Baulandhinweise, Datenverluste, Quellenabdeckung und Preisänderungen. Kein Rendite-Score ohne belastbare und überprüfte Eingaben.

Version 2.1 schließt diese offenen Datenzugänge nicht durch zusätzliche Formulare. Sie macht die wichtigsten Vertrauensfehler technisch kleiner und erweitert den überprüfbaren Arbeitsablauf: tatsächliche Kandidaten finden, Herkunft sichern, Aussagen prüfen lassen, Kosten und Stress rechnen, offene Entscheidungen dokumentieren.

## Nachprüfung der Umsetzung

Die automatisierten Tests prüfen unter anderem: kein Nachweis allein aus Dateinamen/URLs; keine Hochstufung durch eingeschleuste Verifikationsfelder; Kontoisolation; tatsächliches Textvorkommen; Erkennung eines nachträglich veränderten Texts; blockierte Hosts, Weiterleitungen und PDFs; BORIS ohne Discount; keine Budgetpassung durch Fantasiegebote; restriktive Baulandvorauswahl; begrenzte rotierende Suchjobs; Historie und Preisänderungen; Baukosten-/Darlehensrechnung sowie das Gewinnbeispiel oben. Zusätzlich werden Browserabläufe und reale öffentliche Suchabrufe geprüft. Erfolgreiche Tests belegen diese Softwareeigenschaften, keine tatsächliche Grundstücksrendite.
