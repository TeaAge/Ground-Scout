import { monetaryObservations } from './prices.mjs';

const nonObject =
  /ratgeber|lexikon|rechts(?:grundlage|beratung)|gesetz(?:estext|gebung|buch)?|grundstücksverkehrsgesetz|häufige fragen|\bfaq\b|datenschutz|impressum|cookie|newsletter|karriere|pressemitteilung|photovoltaik.{0,30}(?:beratung|wissen|grundlagen)|(?:tipps|leitfaden|informationen)\s+(?:zum|zur|für|über)\s+(?:grundstück|kauf|verkauf|photovoltaik|zwangsversteiger)/i;
export function objectPageURL(raw) {
  try {
    const u = new URL(raw);
    return (
      /\/s-anzeige\/|\/objekt\/|\/objekte\/(?!page(?:\/|$))[^/?#]+|\/expose\/|\/(?:detailseite|grundstueckdetailseite)\/|_G\d+|\/auktion\/produkt\//i.test(
        u.pathname,
      ) ||
      u.searchParams.get('button') === 'showZvg' ||
      u.searchParams.has('loadObjectId') ||
      u.searchParams.has('SHOW_AUS')
    );
  } catch {
    return false;
  }
}
export function pageRole(title = '', url = '', text = '', { objectEvidence = false } = {}) {
  let path = '';
  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    // Undecodable path: fall back to the empty path.
  }
  if (
    nonObject.test(title) ||
    /(?:^|\/)(?:ratgeber|lexikon|faq|impressum|datenschutz|newsletter|karriere|gesetze)(?:\/|$)/i.test(
      path,
    )
  )
    return 'information';
  if (
    !objectPageURL(url) &&
    (/\/(?:gegend|gegend-new)\//i.test(path) ||
      (/^(?:Baugrundstücke|Grundstücke|Bauplätze|Immobilien)\s+(?:kaufen|zum Kauf|in|zu verkaufen)\b/i.test(
        title,
      ) &&
        /Suchauftrag|Suche anpassen|Ergebnisse|Anzeigen/i.test(text)))
  )
    return 'index';
  if (/\b(?:gesucht|gesuch)\b|^(?:suche|wir suchen|ich suche)\b/i.test(title)) return 'wanted';
  if (
    (/^(?:Grundstücke|Baugrundstücke|Immobilienangebote|Immobilien|Zwangsversteigerungen|Versteigerungstermine|Unsere Angebote)(?:\s*[–|-].*)?$/i.test(
      title,
    ) &&
      !objectEvidence) ||
    /^(?:Baugrundstücke\s*(?:&|und)\s*Baugebiete|Grundstücksangebote\s*(?:im|in|der|für)|Übersicht\s+(?:der|aller)\s+(?:Grundstücke|Angebote))\b/i.test(
      title,
    )
  )
    return 'index';
  if (objectEvidence) return 'object';
  const land =
    /grundst[üu]ck|grundstueck|bauplatz|bauland|acker|wiese|flurstück|wald|freifläche/i.test(title);
  const offer =
    /verkauf|kaufpreis|mindestgebot|bieterverfahren|verkehrswert|zwangsversteiger|(?:zum|zu)\s+(?:kauf|verkauf)|angebot|objektnummer|objektbeschreibung/i.test(
      text,
    );
  const concrete =
    /\d[\d., ]*\s*(?:m²|m2|qm|ha|\bAr\b|Ari\b)|\b\d{5}\s+[\p{L}]+|flurstück\s*\d|aktenzeichen\s*[:\w]|(?:Kaufpreis|Mindestgebot|Verkehrswert)\s*:?\s*\d/i.test(
      text,
    );
  return land && offer && concrete ? 'object' : 'unclassified';
}
const BORDER_COUNTRIES = new Set(['AT', 'CH', 'FR', 'NL', 'PL', 'CZ', 'DK', 'BE', 'LU']);
const FOREIGN = [
  ['XK', /\b(?:Kosovo|Gjakov[aeë]|Prizren|Prishtin[aeë])\b/gi],
  ['AL', /\b(?:Albanien|Shkoder|Tirana)\b/gi],
  ['TR', /\b(?:Türkei|Türkiye|Antalya|Alanya)\b/gi],
  ['ES', /\b(?:Spanien|Mallorca|Teneriffa)\b/gi],
  ['PT', /\b(?:Portugal|Algarve)\b/gi],
  ['IT', /\b(?:Italien|Sizilien|Sardinien)\b/gi],
  ['GR', /\b(?:Griechenland|Kreta)\b/gi],
  ['BG', /\bBulgarien\b/gi],
  ['RO', /\bRumänien\b/gi],
  ['HR', /\bKroatien\b/gi],
  ['HU', /\bUngarn\b/gi],
  ['SE', /\bSchweden\b/gi],
  ['NO', /\bNorwegen\b/gi],
  ['CY', /\bZypern\b/gi],
  ['AT', /\bÖsterreich\b/gi],
  ['CH', /\bSchweiz\b/gi],
  ['FR', /\bFrankreich\b/gi],
  ['NL', /\b(?:Niederlande[n]?|Holland)\b/gi],
  ['PL', /\bPolen\b/gi],
  ['CZ', /\bTschechien\b/gi],
  ['DK', /\bDänemark\b/gi],
  ['BE', /\bBelgien\b/gi],
  ['LU', /\bLuxemburg\b/gi],
  ['US', /\b(?:USA|Florida)\b/gi],
];
const ISO_PAREN_RE =
  /\(\s*(DK|AT|CH|NL|PL|CZ|FR|BE|LU|ES|PT|IT|GR|HR|HU|SE|NO|TR|BG|RO|AL|XK)\s*\)/gi;
const DANISH_RESORT_RE =
  /\b(?:Henne[-\s]Strand|Blåvand|Blaavand|Fanø|Fanoe|Rømø|Roemoe|Løkken|Loekken|Søndervig|Soendervig|Klitmøller|Klitmoeller)\b/giu;

export function propertyGeography(r, text) {
  // Publisher addresses are not parcel coordinates. Foreign names need an object-location context.
  const rawText = String(text || '');
  const titleAndLoc = [r?.title, r?.location].filter(Boolean).join(' ');
  const combined = [r?.title, r?.location, rawText].filter(Boolean).join(' ');

  for (const sourceStr of [titleAndLoc, rawText]) {
    for (const m of sourceStr.matchAll(ISO_PAREN_RE)) {
      const before = sourceStr.slice(Math.max(0, m.index - 60), m.index);
      if (
        /(?:nahe|Nähe|Grenze|Richtung)\s*(?:zu|zur|der|den|an|nach)?\s*[\p{L}\s]{0,20}$/iu.test(
          before,
        )
      )
        continue;
      const country = m[1].toUpperCase();
      return {
        property_country_claim: country,
        property_location_claim: m[0],
        publisher_location_claim: r.publisher_location_claim || r.location || null,
        property_location_basis: 'listing_location_statement',
        germany_scope_status: 'outside_germany_claim',
        property_location_verified: false,
      };
    }
  }
  const resortMatch = combined.match(DANISH_RESORT_RE);
  if (resortMatch) {
    return {
      property_country_claim: 'DK',
      property_location_claim: resortMatch[0],
      publisher_location_claim: r.publisher_location_claim || r.location || null,
      property_location_basis: 'listing_location_statement',
      germany_scope_status: 'outside_germany_claim',
      property_location_verified: false,
    };
  }

  for (const [country, re] of FOREIGN) {
    const bordering = BORDER_COUNTRIES.has(country);
    const noun = '(?:Grundstück(?:e|s)?|Grundstueck|Land|Fläche(?:n)?|Parzelle(?:n)?|Objekt)',
      place = bordering ? '(?:in(?:\\s+der|\\s+den)?)' : '(?:in|bei|nahe|Nähe(?:\\s+von)?|von)';
    for (const m of rawText.matchAll(re)) {
      const before = rawText.slice(Math.max(0, m.index - 140), m.index);
      if (
        bordering &&
        /(?:nahe|Nähe(?:\s+(?:zu|zur|der|von))?|Grenze(?:\s+(?:zu|nach|an))?|grenznah|Richtung)\s*(?:der|den|die)?\s*$/i.test(
          before,
        )
      )
        continue;
      const locationMatch = new RegExp(
          noun +
            '\\s+(?:(?:liegt|liegen|befindet\\s+sich|befinden\\s+sich|ist\\s+gelegen|sind\\s+gelegen)\\s+[^.!?]{0,65})?' +
            place +
            '\\s*$',
          'i',
        ).exec(before),
        located =
          !!locationMatch &&
          !/Käufer|Kunden|Besucher|Anbieter|Eigentümer|Verkäufer|Sprache/i.test(locationMatch[0]);
      const labelled =
          /(?:Lage|Standort|Objektadresse)\s*[:-]\s*(?:[^.!?]{0,50},\s*)?(?:in\s+(?:der\s+|den\s+)?)?$/i.test(
            before,
          ) && !/(?:nahe|Nähe|Grenze|bei)\s*$/i.test(before),
        selling = new RegExp(
          '\\b(?:verkaufen|verkauft|Verkauf|kaufen|Kauf)\\s+' +
            (bordering ? 'in(?:\\s+der|\\s+den)?' : '(?:in|bei)') +
            '\\s*$',
          'i',
        ).test(before);
      if (located || labelled || selling)
        return {
          property_country_claim: country,
          property_location_claim: m[0],
          publisher_location_claim: r.publisher_location_claim || r.location || null,
          property_location_basis: 'listing_location_statement',
          germany_scope_status: 'outside_germany_claim',
          property_location_verified: false,
        };
    }
  }
  const derived = r.property_location_basis === 'listing_location_statement',
    country = derived ? null : r.property_country_claim || null;
  return {
    property_country_claim: country,
    property_location_claim: derived ? null : r.property_location_claim || null,
    publisher_location_claim: r.publisher_location_claim || null,
    property_location_basis: derived
      ? 'publisher_or_listing_location_unverified'
      : r.property_location_basis || 'publisher_or_listing_location_unverified',
    germany_scope_status:
      country && country !== 'DE' ? 'outside_germany_claim' : 'not_independently_verified',
    property_location_verified: false,
  };
}

const DEVELOPER_STRONG_RE =
  /\b(?:projektiert(?:e[rns]?)?|inkl\.?\s*grundst(?:ück|ueck)|hauspaket|ausbauhaus|bausatzhaus|traumhaus\s+(?:auf|inkl)|in\s+kommission)\b/gi;
const DEVELOPER_CONTEXT_RE = /\b(?:hausbau|fertighaus|massivhaus|schlüsselfertig(?:e[rns]?)?)\b/gi;

export function developerPackageEvidence(title = '', text = '') {
  const combined = [title, text].filter(Boolean).join(' ');
  if (!combined) return false;
  for (const m of combined.matchAll(DEVELOPER_STRONG_RE)) {
    const before = combined.slice(Math.max(0, m.index - 25), m.index);
    if (/(?:kein(?:e[rns]?)?|nicht|ohne)\s*$/i.test(before)) continue;
    return true;
  }
  const hasIsolatedLandPrice =
    /\b(?:grundstückspreis|grundstück\s+(?:allein|separat|ohne\s+haus)|nur\s+(?:das\s+)?grundstück|kein\s+bauträger(?:zwang|bindung)?)\b/i.test(
      combined,
    );
  for (const m of combined.matchAll(DEVELOPER_CONTEXT_RE)) {
    const before = combined.slice(Math.max(0, m.index - 45), m.index);
    if (
      /(?:ideal|geeignet|perfekt|optimal|passend|bebaubar|platz)\s+(?:für|fuer|mit)\s*(?:ein(?:em)?\s+)?$/i.test(
        before,
      ) ||
      /(?:kein(?:e[rns]?)?|nicht|ohne)\s*(?:bauträger\w*\s+|ein(?:em)?\s+)?$/i.test(before)
    )
      continue;
    if (!hasIsolatedLandPrice) return true;
  }
  return false;
}

const DDR_TRAP_RE =
  /\b(?:schuldrechtsanpassungsgesetz|schuldranpg|fremdeigentum|auf\s+pachtland|ddr[-\s]?garage|garagenkomplex.{0,30}(?:pacht|fremd)|eigentum\s+(?:nur\s+)?(?:an\s+der|am)\s+(?:garage|gebäude)|nutzungsvertrag\s+mit\s+der\s+stadt)\b/gi;

export const DDR_TRAP_ISSUE =
  'WARNUNG: Gebäude auf Fremdeigentum / DDR-Pachtland (SchuldRAnpG): Kündigungs-, Abriss- & Pachtsprungrisiko (ab 2027 USt auf Kommunalpacht)!';

export function ddrOwnershipTrapEvidence(text = '') {
  const src = String(text || '');
  if (!src) return false;
  for (const m of src.matchAll(DDR_TRAP_RE)) {
    const before = src.slice(Math.max(0, m.index - 35), m.index);
    if (/(?:kein(?:e[rns]?)?|nicht|ohne)\s*(?:gepachtetes?\s+|auf\s+)?$/i.test(before)) continue;
    if (
      /^ddr[-\s]?garage/i.test(m[0]) &&
      /\b(?:eigentumsland|eigentumsgrundstück|mit\s+grund\s+und\s+boden|inkl\.?\s+grundstück)\b/i.test(
        src,
      ) &&
      /(?:kein(?:e[rns]?)?|nicht)\s+(?:pachtland|fremdeigentum)/i.test(src)
    )
      continue;
    return true;
  }
  return false;
}
export function transactionEvidence(r, text) {
  const observations = monetaryObservations(text),
    periodic = observations.filter((o) => o.period),
    lease = [
      ...text.matchAll(/\b(?:Erbpacht|Erbbau(?:recht|zins|grundstück)|Erbbaurechtsgrundstück)\b/gi),
    ].find(
      (m) =>
        !/(?:kein(?:e[rns]?)?|nicht|ohne)\s*$/i.test(
          text.slice(Math.max(0, m.index - 25), m.index),
        ),
    );
  const lump = /((?:Kaufpreis|Ablöse|Preis)\s+(?:für\s+)?(?:das\s+)?Erbbaurecht)\b/i.test(text);
  const rental =
    r.transaction_type === 'rental' ||
    /\b(?:verpachte|vermiete|zu vermieten|zur miete|zur pacht|zu verpachten|zum anpachten|mietgarten|pachtgarten)\b/i.test(
      r.title || '',
    ) ||
    /(?:Art|Angebotsart|Transaktionsart)\s*:?\s*(?:Mieten|Miete|Pacht)\b|zur\s+(?:Pacht|Miete)\s+(?:steht|stehen)/i.test(
      text,
    );
  return {
    acquisition_subject: lease
      ? 'leasehold'
      : rental
        ? 'rental'
        : r.acquisition_subject || 'unverified_land_purchase',
    periodic_payment_claims: periodic,
    periodic_price_only:
      periodic.some(
        (o) =>
          o.amount === (r.display_price_eur_claim ?? r.periodic_payment_eur_claim ?? r.price_eur),
      ) && !lump,
    leasehold_lump_sum_explicit: lump,
    transaction_type: lease ? 'leasehold' : rental ? 'rental' : r.transaction_type || 'sale_claim',
    transaction_evidence: lease?.[0] || null,
    transaction_verified: false,
  };
}
