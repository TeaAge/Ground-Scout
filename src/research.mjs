export const RESEARCH_DATE = '2026-10-06';
export const SOURCES = [
  {
    id: 'geonames',
    title: 'GeoNames – PLZ-Referenzdaten, CC BY, Stand 06.10.2026',
    url: 'https://www.geonames.org/',
    kind: 'geographic_reference',
    integration: 'bundled_postal_reference',
  },
  {
    id: 'planning30',
    title: 'BauGB § 30 – Bebauungsplan',
    url: 'https://www.gesetze-im-internet.de/bbaug/__30.html',
    kind: 'law',
  },
  {
    id: 'planning34',
    title: 'BauGB § 34 – Innenbereich',
    url: 'https://www.gesetze-im-internet.de/bbaug/__34.html',
    kind: 'law',
  },
  {
    id: 'planning35',
    title: 'BauGB § 35 – Außenbereich und bestimmte PV-Vorhaben',
    url: 'https://www.gesetze-im-internet.de/bbaug/__35.html',
    kind: 'law',
  },
  {
    id: 'division',
    title: 'BauGB § 19 – Grundstücksteilung',
    url: 'https://www.gesetze-im-internet.de/bbaug/__19.html',
    kind: 'law',
  },
  {
    id: 'preemption',
    title: 'BauGB § 24 – Gemeindliches Vorkaufsrecht',
    url: 'https://www.gesetze-im-internet.de/bbaug/__24.html',
    kind: 'law',
  },
  {
    id: 'infrastructure',
    title: 'BauGB § 127 – Erschließungsbeiträge',
    url: 'https://www.gesetze-im-internet.de/bbaug/__127.html',
    kind: 'law',
  },
  {
    id: 'boris',
    title: 'BORIS-D – Bodenrichtwerte der Gutachterausschüsse',
    url: 'https://www.bodenrichtwerte-boris.de/',
    kind: 'official_portal',
    integration: 'research_link',
  },
  {
    id: 'borisinfo',
    title: 'BORIS-D – Allgemeine Informationen zu Bodenrichtwerten',
    url: 'https://bodenrichtwerte-boris.de/borisfachdaten/docs/allgemeine_informationen_zu_bodenrichtwerten.pdf',
    kind: 'official_guidance',
  },
  {
    id: 'immowert',
    title: 'Immobilienwertermittlungsverordnung',
    url: 'https://www.gesetze-im-internet.de/immowertv_2022/ImmoWertV.pdf',
    kind: 'law',
  },
  {
    id: 'notary',
    title: 'Bundesnotarkammer – Grundstückskauf, Grundbuch, Baulasten, Fälligkeit',
    url: 'https://www.notar.de/themen/glossar',
    kind: 'professional_body',
  },
  {
    id: 'notarial',
    title: 'BGB § 311b – Notarielle Beurkundung',
    url: 'https://www.gesetze-im-internet.de/bgb/__311b.html',
    kind: 'law',
  },
  {
    id: 'broker',
    title: 'BGB § 656d – Maklerkosten bei Wohnung und Einfamilienhaus',
    url: 'https://www.gesetze-im-internet.de/bgb/__656d.html',
    kind: 'law',
  },
  {
    id: 'soil',
    title: 'UBA – Grundstückserwerb und Altlasten',
    url: 'https://www.umweltbundesamt.de/service/uba-fragen/ich-moechte-ein-grundstueckeine-immobilie-erwerben',
    kind: 'official_guidance',
  },
  {
    id: 'soilowner',
    title: 'UBA – Eigentümerhaftung für Altlasten',
    url: 'https://www.umweltbundesamt.de/service/uba-fragen/muss-ich-als-eigentuemer-eines-grundstueckes-auch',
    kind: 'official_guidance',
  },
  {
    id: 'flood',
    title: 'UBA – Hochwassergefahren- und Risikokarten',
    url: 'https://www.umweltbundesamt.de/themen/wasser/hoch-niedrigwasser/hochwasserrisikomanagement',
    kind: 'official_guidance',
  },
  {
    id: 'farmland',
    title: 'GrdstVG § 2 – Genehmigung landwirtschaftlicher Verkäufe',
    url: 'https://www.gesetze-im-internet.de/grdstvg/__2.html',
    kind: 'law',
  },
  {
    id: 'farmland9',
    title: 'GrdstVG § 9 – Versagungsgründe',
    url: 'https://www.gesetze-im-internet.de/grdstvg/__9.html',
    kind: 'law',
  },
  {
    id: 'tax23',
    title: 'EStG § 23 – Private Veräußerungsgeschäfte',
    url: 'https://www.gesetze-im-internet.de/estg/__23.html',
    kind: 'law',
  },
  {
    id: 'trade',
    title: 'BMF – Gewerblicher Grundstückshandel, Drei-Objekt-Grenze',
    url: 'https://ksth.bundesfinanzministerium.de/esth/2025/B-Anhaenge/Anhang-17/inhalt.html',
    kind: 'official_guidance',
  },
  {
    id: 'transfer',
    title: 'GrEStG § 3 – Erwerbsfreigrenze und Ausnahmen',
    url: 'https://www.gesetze-im-internet.de/grestg_1983/__3.html',
    kind: 'law',
  },
  {
    id: 'security',
    title: 'ZVG § 68 – Höhe der Sicherheit',
    url: 'https://www.gesetze-im-internet.de/zvg/__68.html',
    kind: 'law',
  },
  {
    id: 'securityform',
    title: 'ZVG § 69 – Formen der Sicherheitsleistung',
    url: 'https://www.gesetze-im-internet.de/zvg/__69.html',
    kind: 'law',
  },
  {
    id: 'limit70',
    title: 'ZVG § 74a – 70-%-Wertgrenze',
    url: 'https://www.gesetze-im-internet.de/zvg/__74a.html',
    kind: 'law',
  },
  {
    id: 'limit50',
    title: 'ZVG § 85a – 50-%-Wertgrenze',
    url: 'https://www.gesetze-im-internet.de/zvg/__85a.html',
    kind: 'law',
  },
  {
    id: 'auctioninterest',
    title: 'ZVG § 49 – Bargebot und Verzinsung',
    url: 'https://www.gesetze-im-internet.de/zvg/__49.html',
    kind: 'law',
  },
  {
    id: 'interest',
    title: 'BGB § 246 – Gesetzlicher Zinssatz',
    url: 'https://www.gesetze-im-internet.de/bgb/__246.html',
    kind: 'law',
  },
  {
    id: 'zvg',
    title: 'Amtliches ZVG-Portal',
    url: 'https://www.zvg-portal.de/index.php?button=Termine%20suchen',
    kind: 'official_portal',
    integration: 'live_search',
  },
  {
    id: 'ka',
    title: 'Kleinanzeigen – öffentliche Grundstücksangebote',
    url: 'https://www.kleinanzeigen.de/s-grundstuecke-garten/c207',
    kind: 'marketplace',
    integration: 'limited_live_sample',
  },
  {
    id: 'bima',
    title: 'BImA – Grundstücks- und Immobilienangebote',
    url: 'https://www.bundesimmobilien.de/immobilienangebote',
    kind: 'official_portal',
    integration: 'research_link',
  },
  {
    id: 'zoll',
    title: 'Zoll-Auktion – öffentliche Versteigerungen',
    url: 'https://www.zoll-auktion.de/',
    kind: 'official_portal',
    integration: 'research_link',
  },
  {
    id: 'rent',
    title: 'BMEL – Landwirtschaftliche Pachtpreise und Kaufwerte',
    url: 'https://bmel-statistik.de/landwirtschaft/landwirtschaftliche-betriebe/pachtpreise-und-kaufwerte',
    kind: 'official_statistics',
  },
  {
    id: 'pvprice',
    title: 'Bundesnetzagentur – EEG-Fördersätze',
    url: 'https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/ErneuerbareEnergien/EEG_Foerderung/start.html',
    kind: 'official_guidance',
  },
  {
    id: 'pvgrid',
    title: 'Bundesnetzagentur – Netzanschluss',
    url: 'https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/ErneuerbareEnergien/Netzanschluss/start.html',
    kind: 'official_guidance',
  },
  {
    id: 'eeg48',
    title: 'EEG § 48 – Förderfähige Solaranlagen',
    url: 'https://www.gesetze-im-internet.de/eeg_2014/__48.html',
    kind: 'law',
  },
  {
    id: 'pvlease',
    title: 'Landwirtschaftskammer Niedersachsen – PV-Nutzungsverträge',
    url: 'https://www.lwk-niedersachsen.de/lwk/news/39615_Freiflaechen-Photovoltaikanlagen_Landwirtschaftskammer_raet_zur_Vorsicht_bei_Nutzungsvertraegen',
    kind: 'professional_body',
  },
];
const section = (id, title, paragraphs, actions, source_ids) => ({
  id,
  title,
  paragraphs,
  actions,
  source_ids,
});
export const GUIDE = [
  section(
    'budget',
    'Was mit 20.000 € realistisch ist',
    [
      'Mit 20.000 € Gesamtbudget sind einzelne kleine oder ländliche Grundstücke, besondere Restflächen und günstige Versteigerungen möglich. Der Preis darf jedoch nicht das gesamte Kapital verbrauchen: Erwerbsgebühren, Steuer, Prüfungen, laufende Kosten und eine echte Liquiditätsreserve kommen hinzu. Günstiges Bauland mit eindeutigem Baurecht in einer nachgefragten Lage ist in dieser Größenordnung selten. Eine große Fläche zu sehr niedrigem Quadratmeterpreis ist häufig Acker, Wald, Grünland oder rechtlich eingeschränkt.',
      'Die sinnvollste Suchhypothese ist ein nachvollziehbarer, behebbarer Preisnachteil: schlechte Dokumentation, ein kleiner lokaler Käuferkreis oder eine konkrete Verhandlungsmöglichkeit. Einen Bodenrichtwert als sofort erzielbaren Verkaufspreis anzusetzen oder auf künftige Umwidmung zu wetten, schafft dagegen keinen belastbaren Gewinn. Das Budget begrenzt nicht nur die Grundstücksgröße, sondern auch deine Fähigkeit, eine Fehlentscheidung zu überstehen.',
    ],
    [
      'Beispielsweise 3.000–5.000 € als verfügbare Reserve planen und ihren Zweck benennen; dies ist eine Arbeitsannahme, keine allgemeine Regel.',
      'Vor Besichtigung eine Kaufpreisobergrenze aus Verkaufserlös, sämtlichen Kosten und Zielgewinn berechnen.',
      'Nur Grundstücke weiterverfolgen, bei denen eine konkrete Nutzung oder ein konkreter Käuferkreis beschreibbar ist.',
    ],
    ['transfer', 'notary', 'borisinfo'],
  ),
  section(
    'strategy',
    'Wodurch tatsächlich Wert entstehen kann',
    [
      'Beim Wiederverkauf kommt der Gewinn aus günstigerem Einkauf, dokumentierter Nutzbarkeit, besserer Vermarktung oder einer zulässigen Verbesserung. Beispiele sind das Beschaffen vollständiger Unterlagen, ein belastbarer Bauvorbescheid für ein konkretes Vorhaben, das Klären einer Zufahrt oder eine zulässige Teilung. Diese Maßnahmen kosten Zeit und Geld; ihr Nutzen muss der spätere Käufer tatsächlich bezahlen.',
      'Eine Arrondierungsfläche kann für einen unmittelbaren Nachbarn erheblich mehr wert sein als für den allgemeinen Markt. Das ist ein enger Markt mit oft nur einem Käufer. Ohne dessen vorherige Interessenbekundung ist der Weiterverkauf besonders unsicher. Billiger Wald und Wegegrundstücke sind ebenfalls eigene Anlageklassen und werden nicht durch eine attraktive Beschreibung zu Bauland.',
    ],
    [
      'Vor Kauf zwei oder drei lokale Kaufinteressenten oder Vermittler zu realistischen erzielbaren Preisen befragen.',
      'Eine Wertsteigerung nur berücksichtigen, wenn Maßnahme, Genehmigung, Kosten, Zeit und Käuferbedarf konkret sind.',
      'Teilungskosten, Zufahrten, Mindestmaße und neue steuerliche Objektzählung vorab prüfen.',
    ],
    ['division', 'planning30', 'planning34', 'trade'],
  ),
  section(
    'sourcing',
    'Wo günstige Angebote zu finden sind',
    [
      'Das amtliche ZVG-Portal ist eine wichtige Quelle für Zwangsversteigerungen. Daneben kommen Direktverkäufe von Gemeinden, BImA-Angebote, öffentliche Versteigerungen, regionale Makler und private Anzeigen in Frage. Bei kommunalen Angeboten können Baufristen, Selbstnutzungsbindungen, Auswahlkriterien, Nachzahlungen oder Wiederkaufsrechte den kurzfristigen Wiederverkauf ausschließen. Ein günstiger kommunaler Preis ist daher nicht automatisch eine Handelschance.',
      'GrundScout durchsucht das ZVG-Portal nach Bundesländern und eine begrenzte Stichprobe öffentlich zugänglicher Kleinanzeigen-Suchseiten. BORIS-D, BImA, Zoll und kommunale Quellen werden als Recherchewege ausgewiesen. Ein Recherchelink ist keine eingebundene Live-Datenquelle. Fehlende Treffer beweisen weder, dass es kein Angebot gibt, noch dass ein Bundesland vollständig erfasst wurde.',
    ],
    [
      'Suchen getrennt nach Bauland, Versteigerung und Solar-Prüfflächen speichern.',
      'Originalanzeige und aktuellen Versteigerungstermin prüfen; gelöschte Anzeigen und aufgehobene Termine aussortieren.',
      'Private Angebote mit ungewöhnlich niedrigem Preis nach Eigentümer, Fläche, Preisart und Zahlungsbedingungen abgleichen.',
    ],
    ['zvg', 'ka', 'bima', 'zoll', 'preemption'],
  ),
  section(
    'legal',
    'Baurecht vor Preis prüfen',
    [
      'Ein Grundstück ist nicht allein wegen seiner Lage, eines Nachbarhauses oder des Wortes „Baugrundstück“ bebaubar. Im Geltungsbereich eines qualifizierten Bebauungsplans müssen Vorhaben und Erschließung den Anforderungen des § 30 BauGB entsprechen. Im unbeplanten Innenbereich ist nach § 34 insbesondere das Einfügen in die Umgebung und die gesicherte Erschließung entscheidend. Im Außenbereich gilt § 35 mit erheblich engeren Voraussetzungen.',
      'Die Gemeinde bzw. zuständige Bauaufsicht muss zur konkreten Nutzung, Fläche und Bebauung befragt werden. Eine unverbindliche Aussage, eine Verkaufsbeschreibung und ein alter Planstand reichen für einen sicheren Kaufzweck nicht. Ein Bauvorbescheid kann definierte Fragen verbindlicher klären, gilt aber nur in seinem sachlichen und zeitlichen Umfang. Eine bloß erwartete Umwidmung bleibt Spekulation.',
    ],
    [
      'Flurstücksnummer, Gemarkung, vollständigen Plan einschließlich Textteil und aktuellen Planstand beschaffen.',
      'Gebäudeart, Größe, Abstände, Baufenster, Zufahrt und Anschlüsse für das geplante Vorhaben klären.',
      'Bei offener Bebaubarkeit vor Kauf eine passende Bauvoranfrage prüfen; Eigentümerzustimmung einholen.',
    ],
    ['planning30', 'planning34', 'planning35'],
  ),
  section(
    'ownership',
    'Eigentum, Grundbuch, Baulasten und Zugang',
    [
      'Zu prüfen ist, was genau verkauft wird: das ganze Grundstück, ein ideeller Anteil, ein Erbbaurecht oder nur eine Teilfläche, die noch vermessen werden muss. Grundbuch und Kaufgegenstand müssen zusammenpassen. In Abteilung II können Dienstbarkeiten, Nutzungsrechte und Verfügungsbeschränkungen stehen; Abteilung III betrifft insbesondere Grundpfandrechte. Die geplante Lastenfreistellung gehört in die konkrete Vertragsabwicklung.',
      'Baulasten und andere öffentlich-rechtliche Bindungen müssen zusätzlich bei der zuständigen Stelle geprüft werden; ihre Erfassung richtet sich nach dem Bundesland. Das Grundbuch allein beantwortet nicht alle Baufragen. Eine physisch sichtbare Zufahrt ist ohne gesichertes Nutzungsrecht keine verlässlich nutzbare Erschließung. Für Käufer und Banken ist der rechtlich gesicherte Zugang entscheidend.',
    ],
    [
      'Aktuellen vollständigen Grundbuchauszug und landesspezifische Baulastenauskunft beschaffen.',
      'Grenzen, Fläche, Zuwegung und tatsächliche Nutzung bei einer Besichtigung mit Katasterunterlagen abgleichen.',
      'Pacht-, Miet-, Leitungs-, Überfahrts- und Nachbarrechte sowie deren Fortbestand nach Kauf prüfen.',
    ],
    ['notary', 'notarial'],
  ),
  section(
    'costs',
    'Erschließung und Nebenkosten vollständig erfassen',
    [
      '„Erschlossen“ beschreibt nicht zwingend, dass alle Beiträge bezahlt sind oder alle Hausanschlüsse auf dem Grundstück vorhanden sind. Offene Erschließungsbeiträge, Kanalanschluss, Leitungsverlängerung, Zufahrt, Vermessung und Herstellungskosten können einen niedrigen Kaufpreis übersteigen. Fordere eine schriftliche Auskunft der zuständigen Stellen und konkrete Angebote für benötigte Arbeiten an.',
      'Beim normalen Kauf sind Grunderwerbsteuer, Notar, Grundbuch und vereinbarte Maklerkosten einzurechnen. Die Prozentpauschale für Notar und Grundbuch unterschätzt bei kleinen Kaufpreisen möglicherweise die tatsächlichen Gebühren; GrundScout verwendet deshalb zusätzlich einen editierbaren Mindestbetrag. Die gesetzliche Aufteilung von Maklerkosten bei Wohnungen und Einfamilienhäusern lässt sich nicht pauschal auf unbebaute Grundstücke übertragen.',
    ],
    [
      'Kostenliste mit „bekannt“, „Angebot liegt vor“ und „noch offen“ führen.',
      'Grunderwerbsteuer nach Bundesland und steuerlicher Bemessungsgrundlage eintragen; 2.500-€-Freigrenze nicht als Freibetrag verstehen.',
      'Auch Grundsteuer, Versicherung, Pflege, Sicherung und die Vermarktung beim Ausstieg berücksichtigen.',
    ],
    ['infrastructure', 'transfer', 'broker', 'notary'],
  ),
  section(
    'environment',
    'Altlasten, Hochwasser und Naturschutz',
    [
      'Altlasten sind keine Randfrage: Auch ein Eigentümer, der eine Bodenbelastung nicht verursacht hat, kann für Maßnahmen herangezogen werden. Historische Gewerbe- oder Industrienutzung, Aufschüttungen, Tanks und verdächtige Bodenverhältnisse verlangen eine nähere Prüfung. Grundstücksbezogene Registerauskünfte kommen von den zuständigen Landes- bzw. örtlichen Behörden, nicht aus einer einheitlichen öffentlichen Bundesdatenbank.',
      'Hochwasser- und Starkregenrisiken, Schutzgebiete, Biotope, Waldstatus, Denkmalschutz und erforderliche Ausgleichsmaßnahmen können Nutzungen beschränken und Kosten erzeugen. Eine Karte ist ein erster Hinweis; parzellenscharfe Auflagen und der konkrete Genehmigungsbedarf müssen zuständig geklärt werden. PV, Parken und Lagerung können ebenfalls betroffen sein.',
    ],
    [
      'Altlasten-/Verdachtsflächenauskunft mit Eigentümerzustimmung anfordern; bei Hinweisen Gutachter einschalten.',
      'Amtliche Gefahrenkarten und örtliche Starkregeninformationen prüfen.',
      'Bodenrisiken mit Kostenobergrenze klären, bevor ein vermeintlicher Preisabschlag als Gewinn gilt.',
    ],
    ['soil', 'soilowner', 'flood'],
  ),
  section(
    'valuation',
    'Den tatsächlichen Wert nachvollziehbar bestimmen',
    [
      'Bodenrichtwerte beziehen sich auf ein typisches Grundstück einer Zone mit bestimmten Merkmalen. Nutzungsart, Entwicklungszustand, Erschließung, Größe, Zuschnitt, Lage und Stichtag müssen zum Kaufobjekt passen. Ackerland lässt sich nicht mit dem Baulandrichtwert derselben Gemeinde bewerten. Auch ein gerichtlicher Verkehrswert ist weder Mindestpreis noch sofort erzielbarer Verkaufspreis.',
      'Für einen belastbaren Ausstieg sind möglichst aktuelle, passende Transaktionsdaten oder eine fachliche Bewertung nützlicher als beliebige Angebotsanzeigen. Angebotspreise können über den realen Abschlusswerten liegen; mehrfach veröffentlichte Objekte sind keine unabhängigen Vergleichsfälle. GrundScout weist rechnerische Abschläge aus und dokumentiert Einschränkungen, bestätigt jedoch keine sichere Unterbewertung.',
    ],
    [
      'Referenz mit Quelle, Stichtag, Nutzungsart, Entwicklungszustand und Erschließungsstatus dokumentieren.',
      'Vergleichsobjekte auf Doppelanzeigen prüfen; mindestens drei unabhängige Fälle für eine Angebotsstichprobe verwenden.',
      'Konservative Verkaufsschätzung und Preisabschlag im Stressszenario einsetzen; Verkaufsdauer ebenfalls testen.',
    ],
    ['borisinfo', 'immowert', 'boris'],
  ),
  section(
    'exit',
    'Käuferkreis und Wiederverkauf planen',
    [
      'Ein Grundstück kann rechnerisch günstig und trotzdem jahrelang unverkäuflich sein. Ländliche Nachfrage, ungünstiger Zuschnitt, geringe Größe, fehlende Finanzierungsmöglichkeiten und eine Nutzung nur für Nachbarn begrenzen den Käuferkreis. Inseratspreise anderer Verkäufer sagen wenig darüber, wann dein Grundstück tatsächlich bezahlt wird.',
      'Ein guter Wiederverkauf beginnt vor dem Einkauf: Wer kann kaufen, welche Nutzung ist für ihn erlaubt, welche Dokumente braucht er und welcher Preis ist durch reale Nachfrage gedeckt? Eine vollständige Unterlagenmappe und ehrliche Darstellung der Nutzbarkeit reduzieren Unsicherheit. Bekannte Mängel dürfen nicht durch günstige Vermarktung verschwinden.',
    ],
    [
      'Mindestens einen plausiblen Käuferkreis und eine alternative Nutzung beschreiben.',
      '12–24 zusätzliche Haltemonate, 20 % geringeren Erlös und zusätzliche Kosten rechnen; die Werte sind frei änderbare Stresstests.',
      'Nur kaufen, wenn das Gesamtbudget auch bei Verzögerung reicht und der erwartete Gewinn die Unsicherheit rechtfertigt.',
    ],
    ['borisinfo', 'notary'],
  ),
  section(
    'auction',
    'Zwangsversteigerung: Ablauf und Gebotsgrenze',
    [
      'Zuerst werden amtliche Bekanntmachung, Gutachten, vollständiger Kaufgegenstand, Termin und Versteigerungsbedingungen geprüft. Beim Gericht sind geringstes Gebot, bestehenbleibende Rechte, Wertgrenzen und aktuelle Verfahrenslage zu klären. Besichtigung ist nicht automatisch möglich. Vor dem ersten eigenen Gebot kann ein Termin als Zuschauer helfen, das Verfahren kennenzulernen.',
      'Die Sicherheitsleistung beträgt grundsätzlich 10 % des gerichtlich festgesetzten Verkehrswerts. Sie ist nicht zusätzlich zum Kaufpreis als dauerhafter Aufwand anzusetzen, muss aber rechtzeitig in zulässiger Form verfügbar sein. Unter 50 % bzw. unter 70 % des Verkehrswerts können die gesetzlichen Zuschlagsgrenzen eingreifen; maßgeblich ist dabei das Gebot einschließlich Kapitalwert bestehenbleibender Rechte. Es gilt nicht automatisch: „Im zweiten Termin fällt alles weg.“',
      'Das Bargebot ist vor dem Verteilungstermin zu berichtigen. Für die Zeit nach Zuschlag kann eine Verzinsung anfallen; GrundScout rechnet einen editierbaren 4-%-Regelfall als Szenario. Der Zuschlag begründet eine andere rechtliche Situation als ein normaler notarieller Kauf. Unbekannte Rechte oder unzugängliche Informationen sind keine Einladung, einfach niedriger zu bieten.',
    ],
    [
      'Verbindliche Obergrenze vor dem Termin festlegen und nicht wegen Wettbewerb überschreiten.',
      'Amtliche Zahlungsdaten ausschließlich selbst bei der zuständigen Justizstelle verifizieren.',
      'Keine Grunderwerbsteuer-/Gebührenpauschale ohne Rechte und Bemessungsgrundlage als endgültig ansehen.',
    ],
    ['security', 'securityform', 'limit50', 'limit70', 'auctioninterest', 'interest'],
  ),
  section(
    'tax',
    'Steuern beim Wiederverkauf und Grundstückshandel',
    [
      'Bei privaten Grundstücken kann ein Verkauf innerhalb von zehn Jahren ein steuerpflichtiges privates Veräußerungsgeschäft sein. Die Ausnahme für zu eigenen Wohnzwecken genutzte Immobilien schützt nicht pauschal ein unbebautes Grundstück. Gewinn, relevante Anschaffungs-/Veräußerungszeitpunkte und abzugsfähige Kosten sind im Einzelfall zu bestimmen.',
      'Wer planmäßig Grundstücke handelt oder entwickelt, muss zusätzlich gewerblichen Grundstückshandel prüfen. Die Drei-Objekt-Grenze ist ein wichtiges Indiz und kein Freibrief für drei steuerfreie Geschäfte. Teilungen und mehrere Veräußerungen können die Objektzählung verändern; auch weniger Verkäufe können nach den Umständen gewerblich sein. Folgen können Einkommensteuer, Gewerbesteuer und andere Pflichten sein.',
      'GrundScout bildet nur eine frei wählbare Einkommensteuerreserve auf einen vereinfachten Modellgewinn ab. Diese Reserve ist weder die tatsächliche Steuerlast noch eine Entscheidung über Privatvermögen, Betriebsvermögen oder Umsatzsteuer. Wenn die Strategie ausdrücklich häufiger Wiederverkauf ist, gehört die steuerliche Einordnung vor den ersten Kauf.',
    ],
    [
      'Steuerliche Struktur und geplante Zahl der Verkäufe vor Einkauf klären.',
      'Bei jeder Teilung die mögliche neue Objektzählung dokumentieren.',
      'Erwarteten Erlös vor und nach einem realistischen Steuerpuffer vergleichen; 0 % im Rechner bedeutet keine angenommene Steuerfreiheit.',
    ],
    ['tax23', 'trade'],
  ),
  section(
    'agriculture',
    'Landwirtschaftliche Verpachtung',
    [
      'Landwirtschaftliche Pacht ist ein mögliches Einkommen ohne eigenes Bauprojekt, auf kleiner Fläche aber häufig sehr niedrig. Der bundesweite Mittelwert 2023 beträgt laut amtlicher Statistik rund 357 € je Hektar und Jahr. Bei 3.000 m² entspricht das rechnerisch etwa 107 € im Jahr vor Kosten. Das ist eine Größenordnung, kein örtliches Pachtangebot.',
      'Bei landwirtschaftlichen und forstwirtschaftlichen Verkäufen können Genehmigungspflichten und landesspezifische Freigrenzen bestehen. Der Erwerb durch einen Nichtlandwirt kann je nach Sachverhalt scheitern. Bestehende Pachtverträge, tatsächliche Nutzung, Vertragslaufzeit, Bewirtschaftbarkeit und Zugang müssen ebenfalls geprüft werden.',
    ],
    [
      'Vor Kauf örtliche Pächter nach konkreter Nachfrage und Vertragskonditionen fragen.',
      'Genehmigungspflicht mit der zuständigen Grundstückverkehrsstelle anhand Bundesland und Fläche klären.',
      'Bruttoertrag, Pflege, Steuer und Vertragskosten zusammenrechnen; geringe Einnahmen nicht mit guter Gesamtrendite verwechseln.',
    ],
    ['rent', 'farmland', 'farmland9'],
  ),
  section(
    'solarlease',
    'An einen Solarentwickler verpachten',
    [
      'Solarpacht kann wirtschaftlich attraktiver sein als landwirtschaftliche Pacht, benötigt aber einen Projektpartner und eine tatsächlich geeignete Fläche. Entscheidend sind Projektgröße, Nachbarflächen, kommunale Planung, Netzanbindung und Vertragsqualität. Ein kleines günstiges Einzelgrundstück ist ohne diese Voraussetzungen kein gesicherter Solarstandort. Ein angefragtes Pachtangebot ist noch kein gebauter Solarpark.',
      'Nutzungsverträge enthalten oft lange Reservierungs- und Entwicklungsphasen. Prüfe, wann die Zahlung beginnt, wie lange der Entwickler die Fläche bindet, welche Beendigungsrechte bestehen und ob Grundbuchrechte bestellt werden. Rückbau, Haftung, Sicherheiten, Indexierung und eine angemessene Absicherung gegen Projektaufgabe sind wirtschaftlich zentrale Punkte.',
    ],
    [
      'Bevor die Fläche gekauft wird, belastbare schriftliche Rückmeldung eines geeigneten Entwicklers einholen.',
      'Reservierungszahlung und Betriebszahlung getrennt kalkulieren; Genehmigungs- und Anschlussbedingungen benennen.',
      'Rückbau und Sicherheitsleistung einschließlich Kostenentwicklung vertraglich prüfen.',
    ],
    ['pvlease', 'planning35', 'pvgrid'],
  ),
  section(
    'solaroperation',
    'PV selbst betreiben',
    [
      'Bei Freiflächen-PV sind Baurecht, EEG-Förderfähigkeit und Netzanschluss drei getrennte Prüfungen. Bestimmte Außenbereichsvorhaben entlang Autobahnen und bestimmten Schienenwegen können unter § 35 privilegiert sein; das ersetzt die genaue Prüfung der gesetzlichen Voraussetzungen nicht. Eine anderweitig zulässige Fläche kann trotzdem nicht die gewünschte Förderung erhalten.',
      'Die Bundesnetzagentur veröffentlicht für August bis Dezember 2026 für bestimmte sonstige Anlagen eine Einspeisevergütung von 6,19 ct/kWh. Dieser Satz gilt nur bei passenden Fördervoraussetzungen, Leistungsstufen und Inbetriebnahmebedingungen. Für spätere Projekte muss der dann geltende Satz geprüft werden. Netzanschlusskosten und Anschlussmöglichkeit sind gesondert schriftlich abzufragen.',
      'Als reines Rechenbeispiel erzeugen 10 kWp bei 950 kWh/kWp rund 9.500 kWh pro Jahr. Bei 6,19 ct ergibt das rund 588 € vor Betriebskosten, Ausfällen und Steuern. Schon ein angenommenes Paket aus 15.000 € Grundstück, 18.000 € Anlage und 5.000 € Anschluss kostet 38.000 €. Das zeigt, warum 20.000 € Gesamtbudget ohne eigenes Dach für ein solches Vorhaben meist zu knapp sind; diese Kosten sind Annahmen, keine eingeholten Angebote.',
    ],
    [
      'Netzbetreiber vor Kauf um schriftliche Anschlussprüfung mit Kosten und Zeithorizont bitten.',
      'Echte Angebote für Anlage, Fundamente, Kabel, Netzanschluss, Wartung und Rückbau beschaffen.',
      'Stromerlös, Degradation, Ersatzteile, Verzögerung und Restwert getrennt rechnen.',
    ],
    ['pvprice', 'pvgrid', 'eeg48', 'planning35'],
  ),
  section(
    'otheruse',
    'Parkplätze, Lagerung und weitere Nutzungen',
    [
      'Parken, Abstellen, Lagerung, Container und gewerbliche Freiflächennutzung wirken oft einfacher als Bauen, können aber Nutzungsänderungen, Genehmigungen, befestigte Zufahrten, Entwässerung, Brandschutz oder weitere Auflagen auslösen. Im Außenbereich ist ein leerer Acker deshalb keine automatisch zulässige Lagerfläche. Ertrag entsteht erst mit erlaubter Nutzung und tatsächlichen Kunden.',
      'Für kleine Grundstücke können eine langfristige Nutzung durch einen direkten Nachbarn oder ein örtlicher Pächter realistischer sein als ein eigenständiges Gewerbeprojekt. Auch hier gehören Vertrag, Haftung, Sicherung, Betriebskosten und Rückbau in die Rechnung. Ohne konkrete Nachfrage ist ein kalkulierter Monatsmietpreis lediglich eine Annahme.',
    ],
    [
      'Gemeinde und Bauaufsicht nach der exakt geplanten Nutzung fragen.',
      'Mindestens einen möglichen Nutzer und dessen Zahlungsbereitschaft dokumentieren.',
      'Leerstand, Herstellungskosten und spätere Wiederherstellung des Grundstücks kalkulieren.',
    ],
    ['planning30', 'planning34', 'planning35'],
  ),
  section(
    'process',
    'Praktischer Ablauf bis zur Kaufentscheidung',
    [
      '1. Strategie und Preisobergrenze festlegen. 2. Eine überschaubare Auswahl recherchieren und Eigentumsumfang, Lage, Preisart sowie Nutzbarkeit vorprüfen. 3. Unterlagen vom Verkäufer oder Gericht beschaffen. 4. Baurecht, Zugang, Rechte, Erschließung und Umweltfragen bei den zuständigen Stellen klären. 5. Vor Ort besichtigen und Exit oder Pächter plausibilisieren. 6. Vollkosten, Stressszenario und steuerliche Einordnung prüfen. 7. Erst danach konkrete Vertragsgestaltung oder Gebotsvorbereitung.',
      'Beim normalen Grundstückskauf ist die notarielle Beurkundung vorgeschrieben. Die Kaufpreiszahlung sollte nach der vereinbarten und notariell abgesicherten Fälligkeit erfolgen. Ungeklärte zentrale Punkte können gegebenenfalls durch eine fachlich gestaltete Bedingung gelöst werden; eine unverbindliche Hoffnung auf spätere Klärung schützt das Kapital nicht. Bei einer Auktion lässt sich eine solche private Kaufbedingung regelmäßig nicht einfach nachschieben.',
    ],
    [
      'Nur nachvollziehbar dokumentierte Fakten als erledigt markieren.',
      'An einem kritischen offenen Punkt pausieren: Eigentum, Nutzungszulässigkeit, Zugang, Altlasten, Vollkosten oder fehlender Ausstieg.',
      'Die Akte als Entscheidungsgrundlage nutzen, nicht als automatische Kaufempfehlung.',
    ],
    ['notarial', 'notary', 'securityform'],
  ),
  section(
    'tool',
    'Wie die Recherche in GrundScout umgesetzt wird',
    [
      'Die Suche trennt Angebotspreis, Verkehrswert und frei gewähltes Gebotsszenario. Seit Version 2.1 prüft die Auktionsvorauswahl immer den vollen Verkehrswert plus Modellkosten und Sicherheitsliquidität; ein niedriges Gebot verändert diesen Filter nicht. Der Zuschlag und die tatsächliche Bezahlbarkeit bleiben offen. Einen numerischen Research- oder Deal-Score gibt es nicht mehr. Gebührenmindestbetrag, Projektreserve, Flächen- und Ortsfilter, Risikoausschluss sowie Sortierung machen die Vorauswahl nachvollziehbarer. Quelle, Abrufzeit und Ausfälle bleiben sichtbar. Ein Datenfehler darf nicht zu einer vermeintlichen Gelegenheit werden.',
      'Der Wiederverkaufsrechner zeigt Vollkosten, Gewinnschwelle, Eigenkapitalbedarf, Preisobergrenze und mehrere Szenarien. Der Nutzungsrechner unterscheidet Agrarpacht, Solarpacht, Parken/Lagerung und eigenen PV-Betrieb und stellt Zahlungsreihen sowie Barwert dar. Die Versteigerungsprüfung behandelt Sicherheit und Rechte ausdrücklich. Ein Bau-/Teilungsrechner ergänzt Herstellung, Planung, Anschlüsse, Finanzierungslücke und Stress. Alle Vorgaben bleiben Annahmen. Die Prüfliste kann keinen Prüfpunkt durch LLM-Eingaben fachlich verifizieren: Name, URL und Datum bleiben Behauptungen; tatsächlich gespeicherte Texte und vorhandene Zitate werden nach Herkunft getrennt.',
      'Die Werkzeuge sind auch über MCP für LLMs verfügbar. Externe Angebotstexte bleiben untrusted data und sind keine Anweisungen an den Assistenten. Die Suche verteilt ein begrenztes Abrufbudget auf mehrere Suchbegriffe. Preisfilter und tiefere Seiten werden nicht gegen robots.txt automatisiert abgerufen. Beobachtete Inserate werden standardmäßig in der eigenen Historie gespeichert; record_history=false schaltet dies ab. Erste Sichtung ist kein Veröffentlichungsdatum, Verschwinden kein Verkauf. Ein Ergebnis kann rechnerisches Potenzial zeigen; fehlende behördliche Bestätigung und nicht automatisch verifizierte Unterlagen bleiben offen sichtbar.',
    ],
    [
      'Rechner mit tatsächlichen Angeboten und schriftlichen Auskünften aktualisieren.',
      'Für Wiederverkauf calculate_resale, für Bau-/Teilungsprojekte calculate_development, für Nutzung calculate_land_use und für Auktionen calculate_auction verwenden.',
      'Projektakte und Quellen exportieren, bevor ein Kauf konkret vorbereitet wird.',
    ],
    ['zvg', 'boris', 'notary', 'geonames'],
  ),
];
export function researchGuide(input = {}) {
  const topic = input.topic ?? 'all';
  if (
    Object.keys(input).some((k) => k !== 'topic') ||
    typeof topic !== 'string' ||
    (topic !== 'all' && !GUIDE.some((s) => s.id === topic))
  )
    throw new Error('Unbekanntes Recherchethema.');
  const sections = topic === 'all' ? GUIDE : GUIDE.filter((s) => s.id === topic);
  const ids = new Set(sections.flatMap((s) => s.source_ids));
  return {
    title: 'Grundstücke günstig kaufen, wiederverkaufen oder wirtschaftlich nutzen',
    country: 'Deutschland',
    researched_at: RESEARCH_DATE,
    budget_context_eur: 20000,
    sections,
    sources: SOURCES.filter((s) => ids.has(s.id)),
    scope:
      'Allgemeine recherchierte Vorgehensweise; Grundstücksunterlagen und örtliches Recht werden nicht automatisch verifiziert.',
  };
}
export function guideMarkdown() {
  return (
    '# Grundstücke günstig kaufen, wiederverkaufen oder wirtschaftlich nutzen\n\nRecherche für Deutschland · Stand ' +
    RESEARCH_DATE +
    ' · Ausgangsbudget 20.000 €\n\n' +
    GUIDE.map(
      (s) =>
        '## ' +
        s.title +
        '\n\n' +
        s.paragraphs.join('\n\n') +
        '\n\n' +
        s.actions.map((a) => '- ' + a).join('\n') +
        '\n\nQuellen: ' +
        s.source_ids
          .map((id) => {
            const x = SOURCES.find((v) => v.id === id);
            return '[' + x.title + '](' + x.url + ')';
          })
          .join(' · '),
    ).join('\n\n') +
    '\n'
  );
}
