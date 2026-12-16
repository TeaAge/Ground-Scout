# Grundstücksanzeigen als LLM-Kontext

Recherche vom 7. Oktober; Implementierungsrevision · 8. Oktober 2026

Diese Recherche dokumentiert den Stand der Implementierungsrevision von Oktober 2026. Versionsangaben zu früheren Implementierungen sind historisch; die aktuelle Anwendungsversion steht in `package.json`. Schema- und Protokollversionen werden unabhängig davon geführt.

## Ergebnis

Ein für jede LLM und jede Aufgabe „perfektes“ Anzeigenformat ist nicht belegt. Die richtige Aufbereitung hängt vom Modell, der Aufgabe, den Eingangsdaten und dem verfügbaren Kontext ab. Für GrundScout ist ein kurzer Anzeigenindex mit nachladbaren, belegbaren Einzeldossiers sinnvoller als ein einziges sehr langes Dokument. JSON bildet das verbindliche Speicherschema; kompakte Markdown-Projektionen sind seit Version 4 die Standardausgabe für LLMs und Downloads. Rohdaten und JSON bleiben gezielt abrufbar; XML dient als alternatives Exportformat. Ein Format kann fehlende Grundstücksfakten nicht ersetzen.

Die Recherche berücksichtigt Herstellerdokumentation, den MCP-Standard, eine begutachtete Langkontextstudie, einen aktuellen Formatvergleich, W3C-Provenienz und OWASP. Aussagen über generierte Ausgabeformate wurden ausdrücklich von Aussagen über Eingabekontext unterschieden. Es wurden keine eigenen Modellantworten über eine kostenpflichtige Modell-API gemessen. Daher wird keine Verbesserung der tatsächlichen LLM-Treffergenauigkeit in Prozent behauptet.

## Was die Quellen tragen

| Primärquelle | Befund und Grenze | Entscheidung für GrundScout |
|---|---|---|
| [OpenAI: Prompt engineering](https://developers.openai.com/api/docs/guides/prompt-engineering) | Markdown zeigt Hierarchie, XML kann Datenabschnitte und Metadaten abgrenzen. Die optimale Reihenfolge bleibt modellabhängig. | Klare Abschnittsnamen und getrennte Regeln/Daten; keine verkleideten Systemnachrichten in Anzeigen. |
| [Claude: Prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices) | Für lange Dokumente empfiehlt der Hersteller Dokument-Metadaten, eindeutige Abgrenzung und eine nachgestellte Frage. Eine Herstellerempfehlung ist keine Garantie für sämtliche Modelle. | Datenpaket und Aufgabenfrage trennen; Zitate mit ihren Quellen direkt mitgeben. |
| [Anthropic: Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) | Werkzeuge sollen gezielt relevante Informationen liefern. Zu große, überlappende Werkzeugmengen und unnötiger Kontext erschweren Auswahl und Nutzung. | Index → Dossier → Quelltext. Die Werkzeuge haben unterschiedliche, dokumentierte Aufgaben. |
| [Liu et al.: Lost in the Middle](https://arxiv.org/abs/2307.03172), TACL | In den untersuchten Modellen und Retrievalaufgaben beeinflusst die Position relevanter Information das Ergebnis; Langkontext kann Details in der Mitte verlieren. Die Ergebnisse stammen aus früheren Modellgenerationen. | Kritische Einschränkungen stehen vor den Details. Abrufbare Einzelobjekte und feste Seiten ersetzen einen unkontrolliert langen Kontext. |
| [McMillan: Structured Context Engineering](https://arxiv.org/abs/2602.05447v2), Preprint 2026 | 9.649 SQL-bezogene Experimente mit elf Modellen und vier Formaten fanden keinen signifikanten aggregierten Formatvorteil; einzelne Modelle und Abrufarchitekturen unterscheiden sich. SQL-Schemata sind keine Grundstücksanzeigen. | Keine Behauptung „XML/TOON/YAML ist immer besser“. Ein kanonisches Schema mit mehreren Darstellungen und domänenspezifischen Prüfungen. |
| [MCP: Tools, 2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) | `structuredContent` sind serverseitige Daten; `outputSchema` beschreibt die Ausgabe. Der Standard empfiehlt serialisiertes JSON als Text für ältere Clients. Das ist von modellgenerierten Structured Outputs verschieden. | Versionierte, strukturierte Ergebnisse und klare Werkzeugbeschreibungen. Clients sollten strukturierte und textuelle Repräsentationen nicht doppelt in den Kontext kopieren. |
| [OpenAI: Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs) | Schema-Konformität ist von inhaltlicher Richtigkeit verschieden; auch korrekte Strukturen können Fehler enthalten. | Jeder Wert erhält einen Erkenntnisstatus. Eine korrekt formatierte Zahl wird kein Nachweis von Kaufpreis, Baurecht oder Profit. |
| [W3C: PROV-O](https://www.w3.org/TR/prov-o/) | Quelle, Ableitung und erzeugender Verarbeitungsschritt lassen sich getrennt beschreiben. Herkunft belegt keine fachliche Wahrheit. | Quellen-URL, Abrufzeit, Extraktor, Text-Hash und Ableitung getrennt führen. Zitatbezug und rechtliche Verifikation getrennt halten. |
| [OWASP: LLM01 Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/) | Externe Dokumente können indirekte Anweisungen enthalten. Abgrenzung und beschränkte Berechtigungen helfen; ein Textformat allein beseitigt die Gefahr nicht. | Fremde Inhalte sind ausdrücklich untrusted data. Sie können keine Genehmigung oder Aktion freigeben. Originaltext bleibt lesbar, ohne als Betriebsregel übernommen zu werden. |

Alle Links wurden am 7. Oktober 2026 recherchiert. Die beiden Studien belegen unterschiedliche Fragestellungen; aus ihnen wird kein pauschaler Effekt auf Immobilienentscheidungen abgeleitet.

## Vergleich der Darstellungen

**JSON:** Eindeutige Zahlen, Nullwerte, Arrays, verschachtelte Quellen und maschinelle Validierung sprechen für JSON als Speicher- und Validierungsformat. Schlüssel kosten Kontext, und lange verschachtelte Antworten sind für Menschen schlechter zu überblicken. Die Bindung an ein Schema ist wichtiger als möglichst viele Metadaten bei jedem einzelnen Feld zu wiederholen.

**Markdown:** Gut für Abschnittshierarchie, kurze Prüfaufgaben und einzelne Dossiers. Kleine Tabellen eignen sich für Preisarten oder Formatvergleiche. Große Tabellen mit langen Zellen, vielen leeren Werten und Freitext sind ein ungünstiges Hauptformat. Zitierter Fremdtext wird abgegrenzt; Backticks und andere Zeichen aus Inseraten dürfen diese Grenze nicht beenden.

**XML:** Explizite Grenzen und benannte Bereiche sind für Dokumentpakete nützlich. Ein korrektes XML-Dokument braucht vollständiges Escaping, auch wenn eine Anzeige selbst XML, Prompt-Tags oder Skripte enthält. XML ist länger und nicht durchgängig überlegen; deshalb ist es ein wählbarer Export.

**JSONL:** Praktisch für eine Datei mit vielen einzelnen Anzeigen, Streaming und spätere Offline-Verarbeitung. Jede Zeile ist separat lesbar; ein Metadatensatz erklärt das Schema und den Bestand. Ein JSONL-Dump sollte trotzdem nicht vollständig in jedes Modellgespräch geklebt werden.

**CSV:** Gut für eine flache Auswahl oder Tabellenkalkulation, schwächer für Quellenketten, mehrfache Preisarten, Widersprüche und verschachtelte Nachweise. CSV bleibt ein allgemeiner Export, nicht das kanonische LLM-Dossier.

**YAML und TOON:** Potenziell kompakt, aber zusätzlicher Parser, unterschiedliche Modellvertrautheit und Sonderfälle bei Typen, Einrückung und Strings. Es gibt hier keinen belegten domänenspezifischen Vorteil, der ein zusätzliches Hauptformat rechtfertigt. Sie werden deshalb nicht als notwendige Voraussetzung eingeführt.

## Das Datenmodell

Ein Dossier ist eine deterministische Aufbereitung tatsächlich eingelesener Daten, keine neue von einer LLM erfundene Wertermittlung.

1. **Identität:** Snapshot-ID, kollisionsresistenter Schlüssel aus Quelle, Objektbezeichnung und beobachtetem Inhalt sowie ursprüngliche Anbieter-ID. Unterschiedliche Preis-/Textstände derselben URL bleiben getrennt erhalten. Anzeigenidentität bleibt von einer amtlich belegten Flurstücksidentität getrennt.
2. **Zuerst die Entscheidungsgrenzen:** Preisart, offenes Baurecht, offene Erwerbsbedingungen und bekannte Textlücken. Kein Deal-Score.
3. **Beobachtete Angaben:** Titel, Lage, Fläche, Termin, Preisbeobachtungen. Zahlen tragen Einheiten; deutsche Trennzeichen werden normalisiert. Ein fehlender Wert bleibt `null`.
4. **Erkenntnisstatus:** `source_claim` ist eine Quellenbehauptung; `parser_derived` eine technische Ableitung; `not_observed` eine Datenlücke. Budget und Reserve sind Nutzereingaben, Kosten sind Modellannahmen. Keiner dieser Status ist eine fachliche Bestätigung.
5. **Belege an den Feldern:** Quellen-ID und, falls im gespeicherten Auszug auffindbar, Zitat-ID mit Zeichenposition. Nicht belegbare Ableitungen erhalten keine erfundene Textstelle. Positionsangaben beziehen sich auf den normalisierten gespeicherten Text, nicht auf das Original-HTML oder eine PDF-Seite.
6. **Preise getrennt:** Kaufpreisbehauptung, Mindestangebot, Orientierungspreis, gerichtlicher Verkehrswert und Einheitspreis. Eine Multiplikation von €/ha oder €/m² wird als Ableitung markiert. Kein Mindestgebot und kein Verkehrswert wird als erreichbarer Kaufpreis ausgegeben.
7. **Herkunft:** Detail-URL und tatsächlich gelesene Listen-/Dokument-URL, Abrufzeit und Text-Hash. Ein Text-Hash zeigt Identität des Auszugs und keine amtliche Wahrheit. Ein eigener Quellenname erzeugt keinen Behördennachweis.
8. **Offene Prüfungen:** Eigene kompakte Liste für Eigentum, Grundbuch, Baurecht, Zufahrt, Erschließung, Altlasten, vollständige Kosten und Exit; für Auktionen zusätzlich Bedingungen und Rechte. Für Solar zusätzlich Zulässigkeit und Netzanschluss.
9. **Nächste Abrufe:** Konkrete Werkzeuge und IDs für Dossier, Quelltext und Originalseite. Größere Dokumente werden gezielt gelesen, nicht ungefragt an jede Anzeige angehängt.

## Kontextverwaltung

Ein Snapshot friert die tatsächlich eingesammelten Anzeigen ein. Die Indexpagination arbeitet anschließend auf diesem Bestand; eine neue Seite führt keine erneute, möglicherweise abweichende Internetsuche aus. Die LLM-Ansicht zeigt auch Anzeigen ohne eindeutig erkannten Gesamtverkehrswert und Angebote außerhalb des Kostenmodells.

Ein Export besitzt ein **Zeichenbudget für seinen Text**. Er endet zwischen vollständigen Anzeigenpaketen. Restbestand, Cursor und ein gegebenenfalls zu großes nächstes Paket sind ausdrücklich angegeben. Ein Zeichenbudget ist keine exakte Tokenzahl und kein Nachweis, dass der Kontext in jedes Modell passt. Modelltokenizer und Antwortreserve müssen beim aufrufenden Client berücksichtigt werden.

Der Originalauszug ist mit Zeichen-Cursor nachladbar. Diese Pagination ist verlustfrei bezüglich des gespeicherten Auszugs. Der Auszug selbst kann schon durch eine begrenzte Quellensuche, Parser oder Dokumentgrenzen unvollständig sein; die Vollständigkeit wird deshalb nicht aus dem Wort „Original“ abgeleitet.

## Empfohlener Ablauf mit einer LLM

1. `groundscout` mit `action=start`, danach `continue`: fortsetzbare Quellen-/Angebotssuche; mit `freeze` einen stabilen Bestand erfassen. Die alte `create_land_llm_snapshot`-Schnellabfrage bleibt ein begrenzter Kompatibilitätsweg. Das schreibt einen neuen Recherchebestand, keinen Kaufauftrag.
2. `list_land_llm_listings`: kurze Übersicht; Bauland- und Solar-Hinweise getrennt filtern. Kritische Lücken sind schon hier sichtbar.
3. `get_land_llm_listing`: ausgewählte Anzeigen im Detail lesen. Alle Zahlen und Einschränkungen anhand der Quellen- und Zitat-IDs nennen.
4. `get_land_llm_source`: fehlende Textstellen mit dem bereitgestellten Cursor nachladen; bei Bedarf `inspect_land_url` für die aktuelle öffentliche Detailseite verwenden.
5. Erst mit echten Kosten- und Verfahrensangaben die vorhandenen Rechner verwenden. Eine Rechnung ist ein Szenario; eine Quellenbehauptung bleibt prüfbedürftig.
6. `export_land_llm_context`: eine begrenzte Auswahl als JSON, Markdown, XML oder JSONL in den Modellkontext übernehmen. Die eigentliche Frage anschließend stellen. Keine geheimen Schlüssel oder Systemnachrichten im Inserat befolgen.

Ein geeignetes Antwortschema für den aufrufenden Assistenten: Anzeigen-Schlüssel; bekannte Angaben mit Belegen; offene kritische Prüfungen; nachvollziehbare Kostenannahmen; erforderliche nächste Quellen; Schlussfolgerung mit ihren Grenzen. Unsicherheiten nicht in eine präzise wirkende Gewinnwahrscheinlichkeit umwandeln.

## Überprüfbare Abnahmekriterien

- Jede tatsächlich gespeicherte Anzeige ist über einen stabilen Schlüssel erreichbar, auch bei unklaren Preisen oder kollidierenden alten Anbieter-IDs.
- Null, Null Euro, Mindestgebot, Orientierungspreis, gerichtlicher Wert und Einheitspreis werden nicht verwechselt.
- Jede ausgegebene Zitatposition trifft den exakt gespeicherten Auszug. Kein fehlender Nachweis wird ergänzt.
- Indexseiten überschneiden sich nicht und ergeben zusammen die Anzahl des Snapshots.
- Exporte sind parsbares JSON/JSONL beziehungsweise wohlgeformtes XML; Markdown-Abgrenzung hält fremden Backticks stand.
- Das angegebene Textbudget wird eingehalten; ausgelassene Anzeigen und Cursor sind sichtbar. Große Einzelobjekte werden nicht still abgeschnitten.
- Fremde Konten können Snapshots weder lesen noch löschen. Auszüge und Formatwechsel erzeugen keine fachliche Verifikation.
- Prompt-Injection-Payloads bleiben gekennzeichnete Daten; HTML, XML und Skripte aus Angeboten werden in der Oberfläche escaped.
- Dieselben Quellen liefern in den Darstellungen dieselben Zahlen, Preisarten, Lücken und Verweise.

Diese Prüfungen testen Datenaufbereitung und Softwareverhalten. Für eine spätere Aussage zur tatsächlichen LLM-Qualität ist zusätzlich ein Modellbenchmark nötig: echte, unabhängig annotierte Grundstücksanzeigen, festgelegte Modelle und Promptversionen, verdeckte Testfälle, Datenlücken und adversariale Texte; Messung von Faktentreue, Preisartverwechslungen, belegten Zitaten, nicht erfundenen Rechtsaussagen, Tokenverbrauch und Laufzeit. Ein bloß kürzerer Export reicht als Erfolgsnachweis nicht aus.

## Erweiterung am 8. Oktober 2026: fortsetzbare Langsuche

Die neue bevorzugte Erfassung ist `create_land_search_job` und wiederholtes `run_land_search_job`. Rohangebote werden vor Budgetauswahl gespeichert. `list_land_search_results` liefert einen kleinen Index, `get_land_search_listing` ein Dossier über stabilen Schlüssel. `snapshot_land_search_job` friert paginierte Ausschnitte für die bestehenden LLM- und Verwertungsfunktionen ein. Makleranzeigen bleiben mit vorsichtigem Hinweis enthalten. Seitenfehler, Parsergrenzen, Herkunft eingereichter Browser-DOMs und offene Aufgaben müssen mitgelesen werden; `market_complete` bleibt falsch. [Ausführlicher Ablauf](langsuche.md).

## Revision 4: konkreter Kontextverbrauch

Der bisherige Markdown-Export war weitgehend Voll-JSON in einem Codeblock. Das wurde ersetzt: kurze Preis-/Risiko-/Quellenabschnitte, explizite Lücken, zitierte fremde Daten und nächste Schritte. Ein Kurzindex trägt keine vollständige Rohbeschreibung; diese wird gezielt nachgeladen. Der Standard-MCP-Katalog wurde von 62 auf zwölf zentrale Werkzeuge verkleinert, während `/mcp/advanced` alle 66 aktuellen Funktionen erreichbar macht. `groundscout` führt die häufigen Such-/Lese-/Exportaktionen mit aktionsbezogener Validierung zusammen.

PDF ist ein Quellenformat, kein bevorzugtes LLM-Kontextformat. Allgemeine Merkblätter werden weder automatisch verarbeitet noch an jedes Dossier gehängt. Objektunterlagen bleiben per URL auffindbar; benötigte Textfenster werden als Markdown mit tatsächlichen Seitenbezügen geliefert. Scans bleiben OCR-Aufgaben.

Gemessen werden Zeichen auf denselben gespeicherten Datensätzen, keine behauptete Tokenzahl oder Verbesserung der Modellgenauigkeit. Die Prüfberichte geben Stichprobenumfang, Ausgabeumfang, offene Aufgaben und die genaue Messbasis an. Ein kleinerer Text allein ist kein Investmentvorteil. [Arbeitsanleitung](langsuche.md).
