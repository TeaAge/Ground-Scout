// Offline Markdown due-diligence checklist and copyable inquiry draft generator.
// Strictly manual human action only (manual_human_action_only: true): NEVER sends emails, messages, or form submissions.

import { validate } from './finance.mjs';
import { evidenceDB } from './evidence.mjs';
import { normalizeOffer } from './offer-policy.mjs';
import { prepareListing } from './llm-context.mjs';
import { buildParcelReferences } from './parcels.mjs';

const object = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export const DILIGENCE_BRIEF_SCHEMA = object(
  {
    job_id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,120}$' },
    listing_key: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    recipient_role: {
      type: 'string',
      enum: ['all', 'municipality', 'building_authority', 'seller'],
      default: 'all',
    },
    sender_placeholder: { type: 'string', maxLength: 160, default: '[Ihr Name / Kontaktdaten]' },
  },
  ['job_id', 'listing_key'],
);

const UNKNOWN_CHECKLIST = {
  ownership: {
    label: 'Eigentum & Verkaufsbefugnis',
    authority: 'Grundbuchamt / Verkäufer / Notariat',
    action:
      'Aktuellen Grundbuchauszug (Bestandsverzeichnis, Abt. I–III) und Veräußerungsbefugnis anfordern.',
    recipient: 'seller',
  },
  rights: {
    label: 'Grundbuchlasten, Dienstbarkeiten & Baulasten',
    authority: 'Grundbuchamt / Bauaufsichtsbehörde',
    action: 'Abteilung II & III im Grundbuch sowie Baulastenverzeichnis prüfen.',
    recipient: 'building_authority',
  },
  building_permission: {
    label: 'Planungs- & Baurecht (B-Plan / § 34 / § 35 BauGB)',
    authority: 'Gemeinde / Bauamt',
    action:
      'Schriftliche Auskunft zu Bebauungsplan, Innen-/Außenbereich, Baufenster und ggf. Bauvoranfrage einholen.',
    recipient: 'building_authority',
  },
  access: {
    label: 'Gesicherte öffentlich-rechtliche Zufahrt',
    authority: 'Gemeinde / Bauamt / Katasteramt',
    action:
      'Direkte Anbindung an öffentliche Straße oder dinglich gesichertes Wegerecht + Baulast bestätigen lassen.',
    recipient: 'municipality',
  },
  servicing: {
    label: 'Erschließung & offene Erschließungs-/Ausbaubeiträge',
    authority: 'Gemeinde / Zweckverbände / Versorger',
    action:
      'Anliegerbescheinigung über abgerechnete/offene Beiträge (BauGB/KAG) und Leitungsauskünfte anfordern.',
    recipient: 'municipality',
  },
  contamination: {
    label: 'Altlasten, Kampfmittel, Hochwasser & Naturschutz',
    authority: 'Untere Bodenschutz-/Naturschutzbehörde / Geoportal',
    action:
      'Altlastenkatasterauskunft, Schutzgebietsstatus (NSG/LSG/FFH) und Hochwassergefahrenkarte prüfen.',
    recipient: 'municipality',
  },
  total_costs: {
    label: 'Vollständige Erwerbs-, Neben- & Projektkosten',
    authority: 'Verkäufer / Notar / Dienstleister',
    action:
      'Verbindliche Preisart, ggf. Maklerprovision, Vermessungs-, Abriss-, Rodungs- und Erschließungskosten schriftlich klären.',
    recipient: 'seller',
  },
  exit_liquidity: {
    label: 'Nachfrage, Vergleichswerte & realistischer Exit',
    authority: 'Gutachterausschuss / BORIS / eigene Recherche',
    action:
      'Bodenrichtwert und mindestens 3 echte Vergleichsfälle mit gleicher Lage, Entwicklung und Erschließung prüfen.',
    recipient: 'municipality',
  },
  minimum_cash_bid: {
    label: 'Geringstes Gebot, Sicherheitsleistung & ZVG-Grenzen',
    authority: 'Vollstreckungsgericht (Amtsgericht)',
    action:
      'Offizielle Terminsbestimmung, Verkehrswertgutachten und 5/10- bzw. 7/10-Grenzen beim Gericht prüfen.',
    recipient: 'seller',
  },
  remaining_rights: {
    label: 'Bestehenbleibende Rechte in der Zwangsversteigerung',
    authority: 'Vollstreckungsgericht / Rechtspfleger',
    action:
      'Verzeichnis der bestehenbleibenden Rechte nach § 52 ZVG vollständig anfordern und kapitalisieren.',
    recipient: 'seller',
  },
  auction_terms: {
    label: 'Versteigerungsbedingungen & Zuschlagskonditionen',
    authority: 'Amtsgericht / Auktionshaus',
    action:
      'Vollständige Versteigerungsbedingungen inkl. Aufgeld, Zahlungsfrist und Zinsen prüfen.',
    recipient: 'seller',
  },
  solar_permission: {
    label: 'Bauplanungsrecht für Freiflächen-PV / Privilegierung',
    authority: 'Gemeinde / Bauamt / Raumordnung',
    action:
      'Flächennutzungsplan, Privilegierung (§ 35 Abs. 1 Nr. 8b BauGB) bzw. Aufstellungsbereitschaft für B-Plan erfragen.',
    recipient: 'building_authority',
  },
  grid_connection: {
    label: 'Netzanschlusskapazität & Einspeisepunkt',
    authority: 'Örtlicher Verteilnetzbetreiber (VNB)',
    action:
      'Netzverknüpfungspunkt, Entfernung und freie Einspeisekapazität beim zuständigen VNB anfragen.',
    recipient: 'municipality',
  },
};

function fmtMoney(v) {
  if (v == null) return 'offen';
  return new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 }).format(v) + ' EUR';
}

function parcelLabel(parcels) {
  if (!parcels?.extracted_parcels?.length)
    return '[Gemarkung / Flur / Flurstück noch aus Quelle/Kataster ergänzen]';
  return parcels.extracted_parcels
    .slice(0, 4)
    .map((p) =>
      [
        p.gemarkung ? 'Gemarkung ' + p.gemarkung : null,
        p.flur ? 'Flur ' + p.flur : null,
        p.flurstueck ? 'Flurstück ' + p.flurstueck : null,
      ]
        .filter(Boolean)
        .join(', '),
    )
    .join('; ');
}

function buildDrafts({
  title,
  location,
  sourceUrl,
  priceSummary,
  parcelText,
  unknowns,
  issues,
  sender,
  role,
}) {
  const drafts = [];
  const wants = (r) => role === 'all' || role === r;

  if (wants('municipality')) {
    const questions = [
      '1. Bestätigung der genauen Flurstücksbezeichnung (Gemarkung, Flur, Flurstück) und der tatsächlichen Größe.',
      '2. Auskunft über erschließungsbeitragsrechtlichen Zustand (Anliegerbescheinigung: offene/künftige Beiträge nach BauGB oder KAG).',
      '3. Ist die öffentlich-rechtliche Zufahrt über eine gewidmete Straße gesichert?',
    ];
    if (unknowns.includes('contamination')) {
      questions.push(
        '4. Liegen Hinweise auf Altlasten, Kampfmittel, Hochwassergefahren oder naturschutzrechtliche Bindungen vor?',
      );
    }
    if (unknowns.includes('grid_connection')) {
      questions.push(
        '5. Bestehen kommunale Rahmenbedingungen oder Planungen für Freiflächen-PV in diesem Bereich?',
      );
    }
    drafts.push({
      recipient_role: 'municipality',
      recipient_label: 'Gemeinde / Stadtverwaltung / Liegenschafts- & Beitragsamt',
      subject: `Anfrage zu Grundstücksdaten & Erschließungsstand: ${title} (${location})`,
      body: [
        'Sehr geehrte Damen und Herren,',
        '',
        `im Rahmen meiner eigenständigen Vorprüfung interessiere ich mich für folgendes Grundstück in ${location}:`,
        `- Angebotsbezeichnung: ${title}`,
        `- Gemarkung/Flur/Flurstück (laut Quelle, ungeprüft): ${parcelText}`,
        `- Referenzlink: ${sourceUrl || '[Link einfügen]'}`,
        '',
        'Könnten Sie mir bitte Auskunft zu folgenden Punkten geben bzw. die zuständige Stelle/Gebühren für eine schriftliche Auskunft nennen?',
        ...questions,
        '',
        'Vielen Dank im Voraus für Ihre Rückmeldung.',
        '',
        'Mit freundlichen Grüßen',
        sender,
      ].join('\n'),
    });
  }

  if (wants('building_authority')) {
    const questions = [
      '1. Liegt das Grundstück im Geltungsbereich eines rechtskräftigen Bebauungsplans, im Innenbereich (§ 34 BauGB) oder im Außenbereich (§ 35 BauGB)?',
      '2. Welche bauliche bzw. sonstige Nutzung ist grundsätzlich zulässig (Art und Maß der baulichen Nutzung, Baufenster)?',
      '3. Sind Einträge im Baulastenverzeichnis, Denkmalschutz-, Sanierungs- oder Veränderungssperren bekannt?',
    ];
    if (unknowns.includes('solar_permission')) {
      questions.push(
        '4. Kommt eine Freiflächen-PV-Nutzung (Privilegierung nach § 35 Abs. 1 Nr. 8b BauGB oder vorhabenbezogener B-Plan) in Betracht?',
      );
    }
    if (issues.length) {
      questions.push(
        `5. Im Angebotstext genannte Risikohinweise zur Klärung: ${issues.slice(0, 5).join('; ')}.`,
      );
    }
    drafts.push({
      recipient_role: 'building_authority',
      recipient_label: 'Zuständiges Bauamt / Untere Bauaufsichtsbehörde',
      subject: `Bauplanungsrechtliche Vorabanfrage: ${location} (${parcelText})`,
      body: [
        'Sehr geehrte Damen und Herren,',
        '',
        `zur sachlichen Prüfung eines möglichen Grundstückserwerbs in ${location} bitte ich um eine erste bauplanungsrechtliche Einschätzung bzw. Auskunft zu folgenden Fragen:`,
        `- Objekt / Lage laut Quelle: ${title} (${location})`,
        `- Flurstücksangabe (ungeprüft): ${parcelText}`,
        '',
        ...questions,
        '',
        'Gerne reiche ich bei Bedarf einen förmlichen Antrag auf Bauvorbescheid oder Baulastenauskunft ein.',
        '',
        'Mit freundlichen Grüßen',
        sender,
      ].join('\n'),
    });
  }

  if (wants('seller')) {
    const questions = [
      `1. Bestätigung der genauen Preisart und Kaufkonditionen (aktuell beobachtet: ${priceSummary}) sowie etwaiger Maklerprovisionen oder Zusatzkosten.`,
      '2. Übersendung der vollständigen Flurstücksangaben (Gemarkung, Flur, Flurstück), Flurkarte und eines aktuellen (ggf. geschwärzten) Grundbuchauszugs (Abt. I–III).',
      '3. Bestehen Pacht-, Miet-, Nutzungs-, Erbbaurechts- oder Vorkaufsrechtsverhältnisse bzw. Bauverpflichtungen?',
      '4. Welche Unterlagen liegen bereits vor (Bodenrichtwert, Gutachten, Erschließungsnachweise, Altlastenauskunft)?',
    ];
    if (issues.length) {
      questions.push(
        `5. Konkrete Rückfragen zu Angaben im Inserat: ${issues.slice(0, 5).join('; ')}.`,
      );
    }
    drafts.push({
      recipient_role: 'seller',
      recipient_label: 'Verkäufer / Eigentümer / Anbieter / Versteigerungsstelle',
      subject: `Rückfrage zu Unterlagen & Eckdaten: ${title}`,
      body: [
        'Sehr geehrte Damen und Herren,',
        '',
        `ich interessiere mich für das von Ihnen veröffentlichte Angebot „${title}“ (${location}).`,
        `Referenz: ${sourceUrl || '[Link einfügen]'}`,
        '',
        'Für eine seriöse Prüfung vor einer Besichtigung wäre ich für folgende Unterlagen bzw. Klarstellungen sehr dankbar:',
        ...questions,
        '',
        'Vielen Dank im Voraus.',
        '',
        'Mit freundlichen Grüßen',
        sender,
      ].join('\n'),
    });
  }

  return drafts;
}

export async function exportDiligenceBrief(input, ctx) {
  const o = validate(DILIGENCE_BRIEF_SCHEMA, input || {});
  const db = evidenceDB(ctx);
  const job = await db
    .prepare('SELECT id, config FROM search_jobs WHERE id=? AND owner_id=?')
    .bind(o.job_id, ctx.userId)
    .first();
  if (!job) throw new Error('Eigener Suchlauf nicht gefunden.');

  const row = await db
    .prepare(
      'SELECT payload, first_seen, last_seen FROM search_listings WHERE job_id=? AND owner_id=? AND listing_key=?',
    )
    .bind(o.job_id, ctx.userId, o.listing_key)
    .first();
  if (!row) throw new Error('Anzeige in diesem eigenen Suchlauf nicht gefunden.');

  const raw = normalizeOffer(JSON.parse(row.payload));
  const filters = JSON.parse(job.config).filters || {};
  const { packet } = await prepareListing(raw, { filters });
  const parcelRefs = packet.parcel_references || buildParcelReferences(raw);
  const unknowns = (packet.critical_unknowns || []).map((u) => u.id);
  const issues = packet.risk_signals?.items || [];
  const conflicts = packet.risk_signals?.source_conflicts || [];
  const unreadDocs = (packet.linked_documents || []).filter(
    (d) => d.purpose !== 'general_information' && !d.content_read,
  );

  const title = packet.facts.title.value || 'Grundstücksangebot';
  const location = packet.facts.location.value || 'Ort offen';
  const sourceUrl = packet.sources?.[0]?.listing_url || raw.source_url || null;
  const priceSummary = [
    'Preisart: ' + packet.price.kind,
    packet.facts.asking_price.value != null
      ? 'Angebot: ' + fmtMoney(packet.facts.asking_price.value)
      : null,
    packet.facts.court_valuation.value != null
      ? 'Verkehrswert: ' + fmtMoney(packet.facts.court_valuation.value) + ' (kein Kaufpreis)'
      : null,
    packet.facts.minimum_offer.value != null
      ? 'Mindest-/Startpreis: ' +
        fmtMoney(packet.facts.minimum_offer.value) +
        ' (kein Gesamtkaufpreis)'
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const checklist = unknowns.map((id) => ({
    id,
    status: 'open',
    ...(UNKNOWN_CHECKLIST[id] || {
      label: id,
      authority: 'Zuständige Fachstelle / Verkäufer',
      action: 'Schriftlichen Nachweis beschaffen und Objektbezug prüfen.',
      recipient: 'seller',
    }),
  }));

  const parcelText = parcelLabel(parcelRefs);
  const drafts = buildDrafts({
    title,
    location,
    sourceUrl,
    priceSummary,
    parcelText,
    unknowns,
    issues,
    sender: o.sender_placeholder,
    role: o.recipient_role,
  });

  const mdLines = [
    `# Due-Diligence-Checkliste & Anfrageentwürfe (Offline-Entwurf)`,
    `**Objekt:** ${title}`,
    `**Ort:** ${location} · **Fläche:** ${packet.facts.area.value != null ? packet.facts.area.value + ' m²' : 'offen'}`,
    `**Preisangaben (ungeprüft):** ${priceSummary}`,
    `**Flurstücksangaben (Quelle, ungeprüft):** ${parcelText}`,
    `**Originalquelle:** ${sourceUrl || 'offen'}`,
    '',
    '> **Wichtiger Compliance-Hinweis:** Reiner Offline-Entwurf zur **ausschließlich manuellen Prüfung und Versendung durch den Menschen** (`manual_human_action_only: true`, `message_sent: false`). GrundScout versendet niemals automatisch Nachrichten, Anfragen, Gebote oder Kaufangebote.',
    '',
    `## 1. Offene Pflichtprüfungen (${checklist.length})`,
    ...checklist.map((c) => `- [ ] **${c.label}** (${c.authority}): ${c.action}`),
  ];

  if (issues.length || conflicts.length) {
    mdLines.push('', '## 2. Erkannte Risiken & Widersprüche aus dem Inseratstext');
    for (const i of issues) mdLines.push(`- [ ] Risiko klären: ${i}`);
    for (const c of conflicts)
      mdLines.push(`- [ ] Widerspruch klären (${c.field}): ${c.old_value} vs. ${c.new_value}`);
  }

  if (unreadDocs.length) {
    mdLines.push('', '## 3. Verlinkte ungelesene Anlagen');
    for (const d of unreadDocs) {
      mdLines.push(`- [ ] ${d.title || 'Anlage'} (${d.purpose}): ${d.url}`);
    }
  }

  if (parcelRefs.geoportal_links?.length) {
    mdLines.push('', '## 4. Amtliche Geoportale (nur Lesen, selbst prüfen)');
    for (const g of parcelRefs.geoportal_links) {
      mdLines.push(`- ${g.label}: ${g.url}`);
    }
  }

  mdLines.push('', '## 5. Kopierbare Anfrageentwürfe (vor manuellem Versand prüfen & anpassen)');
  for (const d of drafts) {
    mdLines.push(
      '',
      `### Empfänger: ${d.recipient_label}`,
      `**Betreff:** ${d.subject}`,
      '',
      '```text',
      d.body,
      '```',
    );
  }

  return {
    status: 'ok',
    job_id: o.job_id,
    listing_key: o.listing_key,
    title,
    location,
    manual_human_action_only: true,
    automated_contact_disabled: true,
    message_sent: false,
    investment_ready: false,
    legal_facts_verified: false,
    property_applicability_verified: false,
    checklist,
    unread_documents: unreadDocs,
    parcel_references: parcelRefs,
    drafts,
    format: 'markdown',
    text: mdLines.join('\n') + '\n',
  };
}
