# GrundScout 6 · Korrekturen und unabhängige Prüfung

Stand: 9. Oktober 2026. Der frühere zwölfstufige Lauf war eine begrenzte lokale Quellenprüfung. Er hatte weder die bekannte Warteschlange noch alle Funktionen oder den deutschlandweiten Markt abgearbeitet. Seine wirtschaftlichen Treffer enthielten falsche Preis-/Flächenbindungen. Dieser Bericht beschreibt die Korrekturen und benennt den tatsächlichen Testumfang.

## Was korrigiert wurde

| Fehler | Verhalten in Version 6 |
|---|---|
| Deutsche `,-`-/`.–`-Preise, Euro-Schreibweisen, m²- und ha-Einheiten | Gemeinsamer Betragsparser; Einheit bleibt bei Detail, Normalisierung, Inventar und Dossier erhalten. Ein Gesamtpreis wird nicht durch eine andere m²-Angabe multipliziert. |
| Mindestflächen, Spannen, mehrere Bauplätze und 1-m²-Platzhalter | Konkrete Fläche und Gesamtpreis bleiben offen, bis der Kaufgegenstand zugeordnet ist; erkennbare Preisuntergrenzen werden separat angegeben. |
| Billiger Teilpreis mit Gesamtfläche mehrerer Flurstücke | `object_selection_required` verhindert Gesamtkaufpreis-, Quadratmeterpreis- und Budgetmodellfreigabe. Ein untersagter Teilkauf wird nicht als positive Teilkaufoption gelesen. |
| Verpachtung als billiger Kauf | Aktives Miet-/Pachtangebot wird quarantänisiert. Bereits verpachtetes Land mit Kaufangebot bleibt in der Kaufrecherche. |
| Falsche Wald-/Maklermarkierungen | Sammelkategorie Land-/Forstwirtschaft beweist keinen Wald. Verkäuferrolle, Provision, Negation und widersprüchliche Provisionsangaben werden getrennt dargestellt. Frische Details können alte Fehlmarkierungen berichtigen. |
| Amtliche Angebote unter falscher Kommune | CKAN-Ressource und vollständiger WFS-QName verbinden den Layer mit dem passenden Profil. Unbekannte Zuordnungen bleiben unbekannt. Alte ungeprüfte Zuordnungen werden ausdrücklich zurückgenommen. |
| WFS-Ausgabeformat und Pagination | GetFeature- und Layerformate, Versionen, GML `featureMembers`, fehlende/negative Gesamtzahlen, Punktdezimalwerte und wiederholte Seiten werden behandelt. Volle Seiten erhalten eine kontrollierte Folgeprüfung, weil echte Dienste page-lokale `numberMatched`-Werte liefern können. |
| Beworbenes GeoJSON liefert tatsächlich einen Fehler | Ein begrenzter GML-Ausweichabruf behält den Originalfehler und die Identität. Ein erfolgreicher Ausweichabruf löst die vorherige Format-Reviewaufgabe auf. |
| Falsche Erledigtmeldung | Abruf-, Speicher-, Agenten-, Fehler-, Review- und gehaltene Aufgaben bleiben offen. Aufgeschobene Dokumente sind separat sichtbar. Eine abgearbeitete bekannte Suche ist kein vollständiger Markt. |
| Schlechte Parameterhilfe | `describe` liefert gezielt das passende Schema; API-/MCP-Fehler enthalten Schema und ausführbaren Folgeaufruf. Vollständige Finanzfelder sind explizit sichtbar. |
| Nicht zusammenpassende Live-/Snapshot-Schlüssel | `freeze_listing` gibt die eindeutige Überführung und einen ausführbaren `plan`-Aufruf zurück. `plan`, `step`, `guide`, `model`, `cashflows` sind direkt in der Fassade verfügbar. |
| Doppelt transportierter Text oder verlorene Cursor | MCP liefert Markdown/Text einmal und behält Fortsetzungscursor sowie kleine Metadaten. Die veröffentlichten Ausgabeschemas passen dazu. |
| Alte falsche SQL-Budgettreffer | Wirtschaftliche Altfilter und Funnel liefern `needs_repair`, bis die Projektion normalisiert ist. `repair_inventory` funktioniert unabhängig von noch vorhandenen Suchläufen. Wiederholte Reparatur ändert weder Payload noch Quellenereignisse. |
| Verzeichnisse als vermeintlich bekannte Angebote | `queued_by_role` zeigt die Rollen. Gemeinsame amtliche Feed-URLs sind keine bewiesenen Grundstücksdubletten. |

## Prüfungen und Nachweise

- Repository: **175 Tests bestanden**, einschließlich 28 neuer Regressiontests für die korrigierten Fehler. Die bestehende Sicherheits-, Bewertungs-, Persistenz- und Finanzprüfung bleibt enthalten.
- Unabhängige Preisprüfung: **28 Regressionfälle bestanden**. Alle **840 alten Anzeigen** wurden zweimal normalisiert; sämtliche Ausgaben waren stabil. Dossiers, Preisbindung, Budgetstatus, Quellenzitate und unbelegte Verifikation wurden für diesen Bestand geprüft. Die Reparatur einer eigenen SQLite-Kopie war beim zweiten Durchlauf identisch; Quellenereignisse und Originaldatenbank blieben unverändert.
- Unabhängige Quellenprüfung: **31 Grenzfälle bestanden** und sieben Altbestandsschnittstellen kontrolliert. Tatsächliche öffentliche CKAN-/KRZN-Abrufe ergänzten die gespeicherten Fixtures. Straelen und Kevelaer behielten ihre korrekte Zuordnung und offenen Preis-/Verfügbarkeitsangaben.
- Tatsächlicher Uedem-Lauf: **79 Datensätze in fünf logischen Aufgaben**, davon **53 bereits vermarktet**. Der GeoJSON-Fehler bleibt nachvollziehbar; die GML-Folgefenster und der aufgelöste Fehlerstatus wurden geprüft. Queue, Fehler und Review waren für diesen einzelnen Feed am Ende null.
- Unabhängige lokale Integration: **34 Prüfungen bestanden**, alle **33 Fassade-Aktionen** erfolgreich aufgerufen, **167 HTTP-Aufrufe** an den echten lokalen API-/MCP-Handler. **19 tatsächliche erweiterte MCP-Ausgabemodi** wurden mit Ajv2020 gegen ihre veröffentlichten Ausgabeschemas geprüft. Quelltextrekonstruktion, Dokumentcursor, Eigentümergrenzen und die gesamte Verwertungskette bestanden.
- Breiter öffentlicher Lauf: In den ersten 16 begrenzten Schritten wurden **48 Hosts tatsächlich abgefragt**, **766 Anzeigen gespeichert** und **177 logische Abrufe** ausgeführt. Zwei zusätzliche Schritte setzten genau denselben gespeicherten Lauf fort: **814 Anzeigen und 201 logische Abrufe** insgesamt. Die nun behandelten fehlerhaften GeoJSON-Antworten wurden über GML geklärt. Weitere 1.175 Abruf-/Speicheraufgaben und 192 Agentenanfragen blieben offen; HTTP-Sperren, entfernte Links, ein Suchformular ohne passenden Adapter und andere Quellenfehler wurden separat gemeldet. Diese Zahlen sind ein Testumfang und kein vollständiger deutschlandweiter Scan. Der Erwerbskostenfunnel nennt zwölf Kandidaten mit Detailgrundlage; deren vollständige Kosten, Baurecht, Verfügbarkeit und Gewinn sind weiterhin ungeprüft.
- Chromium: Langsuche, LLM-Anzeigen und Verwertungsansicht wurden lokal geöffnet. Desktop und Mobilansicht hatten keine JavaScript-Seitenfehler oder horizontales Überlaufen; das genaue Finanzschema war über die UI-API abrufbar. Die vorhandene Oberfläche und die privaten Daten wurden erhalten.

Die drei unabhängigen Prüfer verwendeten eigene Scratch-Dateien und Datenbankkopien. Ergebnisse beziehen sich auf ihren dokumentierten Prüfstand; eine erfolgreiche lokale Handlerprüfung beweist keine produktive Account-Anmeldung. Native Sites-Deploymentstatus bestätigt separat die Veröffentlichung der gebauten und gepushten Version.

## Betrieb und verbleibende Grenzen

Die Anleitung unter `/workflow.md` erklärt die ausführbaren Folgeschritte. Alte Läufe zuerst mit `repair` und dessen Cursor vollständig bereinigen; vorhandene alte Marktprojektionen mit `repair_inventory`. Neue Dossiers einfrieren, bevor Verwertungspläne oder Szenarien verglichen werden. Historische Snapshots und Quellenereignisse bleiben erhalten.

Der Crawler läuft während eines Werkzeugaufrufs oder über die Fortsetzung in der geöffneten Website. Er besitzt keinen behaupteten dauerhaften Hintergrundprozess. JavaScript-Portale, Zugriffssperren, schlecht strukturierte Seiten, gescannte Dokumente, nicht veröffentlichte Grundbuchdaten und fehlende Transaktionspreise bleiben echte Datenlücken. Fehlerseiten sind keine leeren Märkte.

Auch gute Quellenabdeckung liefert keine vollständige Grundstücksidentität, Genehmigung, individuellen Verkehrswert oder garantierten Gewinn. Bauland und Solar sind getrennte Recherchehypothesen. Maklerangebote bleiben enthalten. Wirtschaftliche Ergebnisse sind ausdrücklich bedingte Szenarien, die vollständige Fallkosten, belastbare Exitannahmen, Steuerklärung und unabhängige Grundstücksprüfung benötigen. Es wurden keine Verkäufer kontaktiert, Gebote abgegeben oder Käufe ausgelöst.

## Reproduzieren

`npm test` führt die Repositoryprüfung aus. `NODE_USE_ENV_PROXY=1 node scripts/audit-live.mjs 16 /tmp/grundscout-v6-audit` startet einen **begrenzten lokalen** öffentlichen Adaptertest mit allen Katalogquellen, Discovery und Sitemaps. Die Artefakte enthalten Status, Aufgaben, Quellenabdeckung, Rohdatensätze und einen Markdown-Index. Weitere Schritte: gleicher Ordner, zusätzlich `--resume=JOB_ID`. Das ist keine Verbindung zur produktiven Site und keine vollständige Marktausführung. `--selected-sources` begrenzt ausdrücklich auf die früher ausgewählten Quellen.
