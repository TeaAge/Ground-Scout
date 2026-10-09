# GrundScout 5 · neue Architektur und wirtschaftlicher Nutzen

Recherche und Umsetzung: 9. Oktober 2026. Deutschlandweit, 20.000 EUR Gesamtkapital, Makler eingeschlossen. Diese Version verbessert einen Rechercheapparat. Sie belegt weder vollständige Marktabdeckung noch erzielbaren Gewinn.

## Was am bisherigen Ergebnis nicht ausreichte

Der letzte gespeicherte Audit enthielt 967 Anzeigen nach 133 logischen Abrufaufgaben. Mit 3.000 EUR Reserve blieben 330 Anzeigen im vereinfachten Erwerbskostenmodell, sämtlich von Kleinanzeigen. 29 besaßen Baulandhinweise. Nur eines hatte geladene Details; diese Anzeige war falsch berechnet: 60 EUR/m² und Mindestfläche 3.000 m² standen einem Portal-Platzhalter von 1 m² gegenüber. Das Werkzeug erfasste 60 EUR statt einer Preisuntergrenze von 180.000 EUR. 18 günstige Baulandhinweise lagen rechnerisch unter 1 EUR/m² und bedurften daher besonders dringender Preisprüfung. Keines dieser Indizien bestätigt ein tatsächliches Geschäft.

Mehr Verzeichnislinks konnten diesen Qualitätsfehler nicht beheben. Die Verbesserung setzt daher an Identität, Aktualität, Kostenbedingungen und marginalem Erkenntnisgewinn an.

## Vier umgesetzte Mechanismen

1. **Laufübergreifendes Marktgedächtnis.** Eine kanonische Anzeige, unveränderliche Quellenbeobachtungen, getrennte Abruf-/Empfangszeiten, beobachtete Änderungen und Herkunft. Karten und Details mit verschiedenen Roh-IDs laufen zusammen. Gleiches Material mehrfach übernehmen erzeugt keine zusätzlichen Ereignisse. Eingereichte Daten dürfen abgerufene Quellenmetadaten nicht verdrängen. Anzeigenidentität ist keine verifizierte Flurstücksidentität. Verschwinden bedeutet keinen bestätigten Verkauf.
2. **Adaptive, rollenbewusste Suche.** Aufgaben unterscheiden Katalog, Feed, Übersicht, regionale Verzeichnisse, Details, Dokumente und bereits abgerufene Speicherblöcke. Ein Explorationstakt berücksichtigt unbesuchte Hosts; weitere Abrufe berücksichtigen beobachteten Ertrag und dringende Detailklärungen. Offen gebliebene Aufgaben werden weder gelöscht noch als durchsucht gezählt. `scheduler=breadth` erlaubt eine Vergleichsstrategie. Kürzlich gelesene, unveränderte Details können wiederverwendet werden; Änderungen oder veraltete Details werden erneut eingeplant. Es läuft keine unbeaufsichtigte Automation nach dem letzten Aufruf.
3. **Amtliche Datensatzsuche über GovData.** Der CKAN-Katalog entdeckt tatsächliche kommunale Verkaufsressourcen; WFS-Capabilities führen zu GeoJSON oder GML. WMS-Karten sind keine ausgelesenen Angebote. Flurstückskennungen, publizierte GeoJSON-Geometrien, Einheiten, Reservierungen und Vermarktungsstatus bleiben Quellenbehauptungen. XML-Dienstausnahmen mit HTTP 200 sind Fehler, keine Nulltreffer. GML-Geometrien werden wegen uneinheitlicher Achsenreihenfolge ausdrücklich nicht blind normalisiert.
4. **Bedingte Kaufpreisgrenze.** `underwrite` verlangt sämtliche Wiederverkaufsfelder ausdrücklich. Gemeinsam begrenzen Zielgewinn, zulässiger Stressverlust und Kapitalbedarf inklusive Reserve den Kaufpreis. Unbekannt bleibt unbekannt; auch ein kostenloses Grundstück kann wirtschaftlich untragfähig sein. In diesem Fall liefert das Werkzeug null statt einer vermeintlichen Null-Euro-Empfehlung. Finanzierte Projekte und Auktionen benötigen das gesonderte datierte Zahlungsmodell. Die Sensitivitätsprüfung nutzt ausdrücklich eingetragene Spannen und zeigt, welche Klärung die Kaufpreisentscheidung umkehren kann. Sie erfindet keine Wahrscheinlichkeiten.

Die neue Prüfprioritätenfunktion nennt pro Anzeige konkrete Hindernisse, Preis-/Flächenklärungen, Quellenalter, Detailumfang und fehlende Exit-/Vollkostendaten. Keine Gewinnsortierung bei fehlenden Erlösdaten. Der Abdeckungsbericht enthält einen Kandidatenfunnel statt nur einer großen Anzeigenzahl.

## Warum die inverse Rechnung einen Unterschied macht

Rechenbeispiel, keine Bewertung eines Grundstücks: Kauf 15.000 EUR, späterer Verkauf angenommen 20.000 EUR, Bayern, Budget 20.000 EUR, Reserve 3.000 EUR; Gebührenminimum 750 EUR, monatlich 25 EUR, zwölf Monate, Verkaufskosten 500 EUR, keine Steuerreserve. Stress: Verkauf minus 20 Prozent, zwölf weitere Monate, zusätzliche 1.500 EUR. Basisgewinn 2.925 EUR, Stressverlust 2.875 EUR. Die reine Basisgrenze für 3.000 EUR Zielgewinn liegt bei 14.927,54 EUR; bei höchstens null Stressverlust begrenzt das neue Modell den Kauf auf 12.222,22 EUR. Fehlende Erschließung oder andere Kosten würden die Grenze weiter senken. Keine dieser Erlösannahmen ist nachgewiesen.

## Neu recherchierte Wertsteigerungs- und Nutzungsansätze

**Nachbarverkauf und Arrondierung:** Besonderer Ergänzungsnutzen kann einen speziellen Käuferpreis rechtfertigen. Das ist kein gewöhnlicher Marktwertnachweis. Erforderlich sind konkret belegter Nutzen, Zustimmungen, Kosten und ein tragfähiger Fallback ohne diesen einzelnen Käufer. Teilung schafft kein neues Baurecht. [§ 194 BauGB](https://www.gesetze-im-internet.de/bbaug/__194.html), [§ 19 BauGB](https://www.gesetze-im-internet.de/bbaug/__19.html).

**Informations-/Rechtsklärung vor dem Erwerb:** Eine konkret vorhabenbezogene Klärung kann Unsicherheit verringern. Der Nutzen entsteht nur, wenn die Maßnahme ausführbar ist und Nachfrage, Fristen, Kosten und Rechtswirkung passen. Verbindliche Grundstückserwerbsoptionen sind nicht bloße LLM-Texte; Formfragen gehören zum Notariat. [§ 311b BGB](https://www.gesetze-im-internet.de/bgb/__311b.html).

**Batteriespeicherfläche an Entwickler verpachten:** Die aktuell abgerufene Fassung von § 35 BauGB enthält Bedingungen für bestimmte Speicheranlagen. Bei eigenständigen Anlagen spielen unter anderem qualifizierte Umspannanlagen/Kraftwerksstandorte, Abstand zur Grundstücksgrenze, Mindestleistung und kommunale Flächengrenzen eine Rolle. Mit diesem Budget kommt eine Flächenstrategie als Forschungsroute in Betracht; der Speicherbau ist nicht damit finanziert. PLZ-Mittelpunkte oder eine nahe Stromleitung beweisen keine Eignung. Netzkapazität, tatsächliche Lage, Entwicklerinteresse, Genehmigung, Rückbau und Vertrag bleiben nötig. **Dies ist eine recherchierte zusätzliche Strategie, kein implementierter automatischer Standortnachweis oder Einnahmenmodell.** [§ 35 BauGB](https://www.gesetze-im-internet.de/bbaug/__35.html), [Bundesnetzagentur: Netzanschluss](https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/ErneuerbareEnergien/Netzanschluss/start.html).

**Ökokonto / ökologische Kompensation:** Vorweggenommene Maßnahmen können unter Voraussetzungen anerkannt werden; Landesrecht und tatsächlicher Ausgangszustand bestimmen das Verfahren. Baden-Württemberg beschreibt behördliche Anerkennung und Weitergabe. Preise werden im Einzelfall verhandelt; Anerkennung und Punkte können nicht frei erfunden werden. Herstellung, Pflege, langfristige Sicherung, Käufer und Erlösrisiko gehören ins Zahlungsmodell. **Recherchehypothese, kein automatisch angerechneter Erlös.** [§ 16 BNatSchG](https://www.gesetze-im-internet.de/bnatschg_2009/__16.html), [Service BW](https://www.service-bw.de/zufi/leistungen/6022051), [LUBW](https://www.lubw.baden-wuerttemberg.de/en/faq-kontakt-okokonto).

**Frühe kommunale Hinweise über OParl:** Das tatsächlich abgerufene öffentliche Register enthält 127 Ratsinformations-Endpunkte. Die Spezifikation beschreibt inkrementelle Aktualisierung. Geplante Verkäufe, Auflagen oder Planungsänderungen können frühe Recherchehinweise liefern. **Nicht als verfügbare Anzeigen implementiert**, weil Ratsvorlagen noch keinen Verkauf und keine individuelle Nutzbarkeit beweisen. Eine nächste Erweiterung müsste diese Kategorie als Leads getrennt führen. [Register](https://dev.oparl.org/api/endpoints), [OParl-Spezifikation](https://oparl.org/spezifikation/).

## Wertdaten und entscheidende Grenzen

BORIS ist kein automatischer Individualwert. Ein objektspezifisch angepasster Bodenrichtwert kann allerdings Bestandteil der gesetzlich beschriebenen Wertermittlung sein. Zone, Stichtag, Entwicklungszustand, Merkmale und begründete Anpassungen müssen passen; erfundene LLM-Faktoren helfen nicht. [§ 40 ImmoWertV](https://www.gesetze-im-internet.de/immowertv_2022/__40.html), [§ 9 ImmoWertV](https://www.gesetze-im-internet.de/immowertv_2022/__9.html).

Echte Vergleichskaufpreise stammen etwa aus Kaufpreissammlungen der Gutachterausschüsse. Zugang und Auskunft richten sich nach Rechtsgrundlage und Landesregeln; keine frei verfügbare deutschlandweite Transaktionsvollbank wird behauptet. [§ 195 BauGB](https://www.gesetze-im-internet.de/bbaug/__195.html), [Service Berlin](https://service.berlin.de/dienstleistung/330797/).

Bei Auktionen sind zehn Prozent des Verkehrswerts der Sicherheitsregelfall, nicht immer die Obergrenze. Das bestehende Modell berücksichtigt jetzt eine ausdrücklich eingetragene höhere Forderung; die tatsächliche Forderung bleibt ungeprüft. Sicherheit wird nicht zusätzlich als Erwerbsaufwand gezählt, aber Einzahlung und Freigabe können Liquidität binden. [§ 68 ZVG](https://www.gesetze-im-internet.de/zvg/__68.html).

Einkommensteuer und möglicher gewerblicher Grundstückshandel bleiben fallbezogen. Eine pauschale Steuerreserve ersetzt keine Berechnung. [§ 23 EStG](https://www.gesetze-im-internet.de/estg/__23.html), [BMF: Grundstückshandel](https://esth.bundesfinanzministerium.de/esth/2024/C-Anhaenge/Anhang-17/inhalt.html).

## Tatsächlich beobachtete neue Quellenfälle

- Straelen: sechs GeoJSON-Features; erstes Grundstück 247 m² zu 220 EUR/m² = 54.340 EUR vor zusätzlichen Anschlussbeiträgen. Kein 220-EUR-Grundstück.
- Kevelaer: zwei Features; Preis „210,00“ ohne Einheit bleibt offen, Reservierung wird erfasst. Bare Flächenwerte werden ohne verlässliche Einheit nicht als exakte m² gesetzt.
- Uedem: GeoJSON-Ausnahme trotz HTTP 200; GML enthält 79 Parzellen, davon 53 als bereits vermarktet und 26 in Vermarktung laut Quelle. Die 53 sind nicht aktuelle verfügbare Kaufangebote.
- Kloster Lehnin: sechs GML-Objekte, davon drei mit über zwei Jahre alten Objektständen. Aktuelle Katalogmetadaten machen Angaben von 2014/2016 nicht aktuell.

Details, öffentliche Originalressourcen und bewusst nicht implementierte Folgeideen stehen in `neue-suchansaetze.md`. Die Regressionsfixtures sind beobachtete Antworten, keine vollständigen Marktbestände.

## Messung und weitere Arbeit

Erfolg heißt: bessere Quellenvielfalt, neue eindeutige Verkaufsangebote je Abruf, nachvollziehbare Änderungen, korrekte Einheiten, geladene Details, modellierter Kapitalbedarf und belegbare Exitbedingungen. Der Live-Auditbericht trennt diese Stufen. Ein vollständig abgearbeiteter bekannter Arbeitsvorrat beweist weder alle Internetseiten noch einen vollständigen Grundstücksmarkt.

Weitere substanzielle Arbeit: echte kommunale Gebiets-/Gerichtsabdeckung, lizenzierte zusätzliche Portalkonnektoren, getrennte OParl-Leads, belegte amtliche Flurstücks-/Planungs-/Gefahrenabfragen, tatsächlich erhaltene Transaktionsreferenzen, robuste identitätsbezogene Verknüpfung verschiedener Portale und langfristige empirische Ergebnisprüfung. Diese Punkte werden nicht als bereits gelöst verkauft.
