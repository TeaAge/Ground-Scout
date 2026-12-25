import { unitPriceIndicated, germanAmount, areaUnitDivisor, sumParcelAreas } from './prices.mjs';
import { parseHTML } from 'linkedom';
import { postalLocation, postalCenter, distanceKm } from './geography.mjs';
import { withMediation } from './intermediation.mjs';
import { SOURCE_CATALOG } from './source-catalog.mjs';
import {
  developerPackageEvidence,
  ddrOwnershipTrapEvidence,
  DDR_TRAP_ISSUE,
} from './offer-semantics.mjs';
export { sumParcelAreas } from './prices.mjs';

export const STATES = {
  bw: 'Baden-Württemberg',
  by: 'Bayern',
  be: 'Berlin',
  br: 'Brandenburg',
  hb: 'Bremen',
  hh: 'Hamburg',
  he: 'Hessen',
  mv: 'Mecklenburg-Vorpommern',
  ni: 'Niedersachsen',
  nw: 'Nordrhein-Westfalen',
  rp: 'Rheinland-Pfalz',
  sl: 'Saarland',
  sn: 'Sachsen',
  st: 'Sachsen-Anhalt',
  sh: 'Schleswig-Holstein',
  th: 'Thüringen',
};
export const TAX = {
  bw: 0.05,
  by: 0.035,
  be: 0.06,
  br: 0.065,
  hb: 0.055,
  hh: 0.055,
  he: 0.06,
  mv: 0.06,
  ni: 0.05,
  nw: 0.065,
  rp: 0.05,
  sl: 0.065,
  sn: 0.055,
  st: 0.05,
  sh: 0.065,
  th: 0.05,
};
export const SEARCH_SCHEMA = {
  type: 'object',
  properties: {
    state: { type: 'string', enum: ['all', ...Object.keys(STATES)], default: 'all' },
    use: { type: 'string', enum: ['all', 'building', 'solar'], default: 'all' },
    source: { type: 'string', enum: ['all', 'auction', 'sale'], default: 'all' },
    budget_eur: {
      type: 'number',
      minimum: 100,
      maximum: 100000000,
      default: 20000,
      description: 'Gesamtbudget einschließlich modellierter Erwerbsnebenkosten und Reserve.',
    },
    reserve_eur: { type: 'number', minimum: 0, maximum: 100000000, default: 0 },
    auction_bid_fraction: {
      type: 'number',
      minimum: 0.1,
      maximum: 1,
      default: 1,
      description:
        'Nur illustrative Rechnung. Dieser Anteil beeinflusst nicht die Auktions-Budgetvorauswahl; diese verwendet 100 % des Verkehrswerts als Screeningbasis.',
    },
    include_unknown: { type: 'boolean', default: false },
    min_area_m2: { type: 'number', minimum: 0, maximum: 100000000, default: 0 },
    max_results: { type: 'integer', minimum: 1, maximum: 100, default: 40 },
  },
  additionalProperties: false,
};
Object.assign(SEARCH_SCHEMA.properties, {
  center_postal_code: {
    type: 'string',
    pattern: '^(?:|\\d{5})$',
    default: '',
    description: 'Vollständige PLZ für ungefähre Umkreissuche.',
  },
  radius_km: { type: 'number', minimum: 0, maximum: 1000, default: 0 },
  locality: {
    type: 'string',
    maxLength: 100,
    default: '',
    description: 'Textfilter für Ort/Lage, keine Radiusberechnung.',
  },
  postal_prefix: {
    type: 'string',
    pattern: '^\\d{0,5}$',
    default: '',
    description: 'PLZ oder PLZ-Anfang, nur bei belegter PLZ.',
  },
  max_area_m2: { type: 'number', minimum: 0, maximum: 100000000, default: 0 },
  auction_before: { type: 'string', pattern: '^(?:|\\d{4}-\\d{2}-\\d{2})$', default: '' },
  auction_after: { type: 'string', pattern: '^(?:|\\d{4}-\\d{2}-\\d{2})$', default: '' },
  sort: {
    type: 'string',
    enum: ['research', 'total_cost', 'unit_price', 'auction_date', 'discount'],
    default: 'research',
  },
  excluded_risks: {
    type: 'array',
    items: {
      type: 'string',
      enum: ['partial', 'forest', 'access', 'leasehold', 'contamination', 'building_duty'],
    },
    maxItems: 6,
    default: [],
  },
  purchase_fee_min_eur: { type: 'number', minimum: 0, maximum: 1000000, default: 750 },
  purchase_broker_percent: { type: 'number', minimum: 0, maximum: 30, default: 0 },
  sale_pages: { type: 'integer', minimum: 1, maximum: 5, default: 2 },
  sale_request_budget: { type: 'integer', minimum: 1, maximum: 30, default: 12 },
  sale_terms: {
    type: 'array',
    items: {
      type: 'string',
      enum: [
        'baugrundstueck',
        'bauplatz',
        'bauland',
        'restgrundstueck',
        'teilflaeche',
        'abrissgrundstueck',
        'grundstueck',
        'acker',
        'gruenland',
        'freiflaeche',
        'solar',
      ],
    },
    maxItems: 11,
    default: [],
  },
  record_history: { type: 'boolean', default: true },
  offset: { type: 'integer', minimum: 0, maximum: 10000, default: 0 },
  include_unverified_regions: { type: 'boolean', default: false },
  include_public_sources: { type: 'boolean', default: true },
  public_source_ids: {
    type: 'array',
    items: { type: 'string', enum: SOURCE_CATALOG.map((s) => s.id) },
    maxItems: SOURCE_CATALOG.length,
    default: SOURCE_CATALOG.filter((s) => s.default_enabled).map((s) => s.id),
  },
  public_page_budget: { type: 'integer', minimum: 1, maximum: 40, default: 16 },
  include_registered_sources: { type: 'boolean', default: true },
  include_classifieds: {
    type: 'boolean',
    default: true,
    description: 'Kleinanzeigen zusätzlich abfragen; Maklerangebote bleiben mit Hinweis enthalten.',
  },
  robots_policy: {
    type: 'string',
    enum: ['observe', 'respect'],
    default: 'observe',
    description:
      'Durchläufe beachten robots.txt immer; observe gilt nur für eine einzeln angefragte Seite. Zugangssperren bleiben bestehen.',
  },
  refresh: {
    type: 'boolean',
    default: false,
    description: 'Quellen neu laden; technische Abrufgrenzen bleiben bestehen.',
  },
});
export function validateSearch(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Suchparameter müssen ein Objekt sein.');
  for (const k of Object.keys(input))
    if (!Object.hasOwn(SEARCH_SCHEMA.properties, k))
      throw new Error('Unbekannter Suchparameter: ' + k);
  const o = {
    ...Object.fromEntries(Object.entries(SEARCH_SCHEMA.properties).map(([k, v]) => [k, v.default])),
    ...input,
  };
  for (const [key, s] of Object.entries(SEARCH_SCHEMA.properties)) {
    const v = o[key];
    if (
      s.type === 'string' &&
      (typeof v !== 'string' ||
        v.length > (s.maxLength ?? 1000) ||
        (s.pattern && !new RegExp(s.pattern).test(v)))
    )
      throw new Error('Ungültiger Text: ' + key);
    if (
      s.type === 'array' &&
      (!Array.isArray(v) || v.length > s.maxItems || v.some((x) => !s.items.enum.includes(x)))
    )
      throw new Error('Ungültige Liste: ' + key);
    if (s.enum && !s.enum.includes(v)) throw new Error('Ungültiger Wert für ' + key);
    if (s.type === 'number' || s.type === 'integer')
      if (
        typeof v !== 'number' ||
        !Number.isFinite(v) ||
        v < s.minimum ||
        v > s.maximum ||
        (s.type === 'integer' && !Number.isInteger(v))
      )
        throw new Error('Ungültige Zahl für ' + key);
    if (s.type === 'boolean' && typeof v !== 'boolean')
      throw new Error('Ungültiger Wert für ' + key);
  }
  if (o.radius_km && (!o.center_postal_code || !postalCenter(o.center_postal_code)))
    throw new Error('Für Umkreissuche eine eindeutig bekannte deutsche PLZ angeben.');
  if (o.max_area_m2 && o.max_area_m2 < o.min_area_m2)
    throw new Error('Maximalfläche ist kleiner als Mindestfläche.');
  for (const k of ['auction_before', 'auction_after'])
    if (
      o[k] &&
      (!Number.isFinite(Date.parse(o[k])) || new Date(o[k]).toISOString().slice(0, 10) !== o[k])
    )
      throw new Error('Ungültiges Termindatum.');
  if (o.auction_before && o.auction_after && o.auction_before < o.auction_after)
    throw new Error('Terminfenster ist umgekehrt.');
  if (o.reserve_eur >= o.budget_eur)
    throw new Error('Die Reserve muss kleiner als das Gesamtbudget sein.');
  return o;
}
export const clean = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
// A German whole number, also "1 200"; after "Flurstück" or "Nr." a space parts two numbers.
export const AMOUNT = String.raw`(?:(?<!(?:Nr\.?|Nummer|Flur|Flurstück|str\.|straße)\s*)\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)|\d{1,3}(?:\.\d{3})+|\d+)`;
export const wholeNumber = (s) => Number(String(s).replace(/[.\s]/g, ''));

export function deNumber(s) {
  const m = clean(s).match(/^-?\d[\d.\s]*(?:,\d{0,2})?/);
  if (!m) return null;
  const t = m[0].replace(/\s/g, '').replace(/\./g, '').replace(/,$/, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}
export function priceFromText(text) {
  const m = clean(text).match(/(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?\s*(?:€|EUR)/i);
  return m ? deNumber(m[0]) : null;
}
export function areaFromText(text) {
  const m = clean(text).match(
    /((?:\d{1,3}(?:[. ]\d{3})+|\d+)(?:,\d{1,6})?)\s*(m²|m2|qm|ha\b|Hektar\b|Ar(?:e|i)?\b)/i,
  );
  return m
    ? germanAmount(m[1]) *
        areaUnitDivisor(/ha|Hektar/i.test(m[2]) ? 'ha' : /^ar/i.test(m[2]) ? 'ar' : 'm2')
    : null;
}
export function classify(text) {
  const original = clean(text).toLowerCase(),
    category = /grundstücksart\s*:?\s*(?:baugrundstück|bauplatz|bauland)\b/.test(original),
    t = original.replace(
      /grundstücksart\s*:?\s*(?:baugrundstück|bauplatz|bauland)\b/g,
      '[portalkategorie]',
    );
  const issues = [];
  if (
    /(?:\b(?:\d+\s*\/\s*\d+)\s*[- ]?anteil|miteigentumsanteil|ideeller anteil|grundstücksanteil)/i.test(
      t,
    )
  )
    issues.push('Nur Grundstücksanteil');
  if (/wegegrundstück|verkehrsfläche|straßenfläche|strassenfläche|arrondierungsfläche/.test(t))
    issues.push('Wege-, Verkehrs- oder Arrondierungsfläche');
  if (
    /\bwald\b|waldgrundstück|waldfläche|forstfläche|forstwirtschaft/.test(
      t.replace(/land(?:wirtschaft)?\s*(?:[-/]\s*[/]?|[-]?\s*und)\s*forstwirtschaft/g, ''),
    )
  )
    issues.push('Wald / Forst');
  const positive = (re) =>
    [...t.matchAll(re)].some(
      (m) =>
        !/(?:kein(?:e[rns]?)?|nicht|ohne)\s*$/i.test(t.slice(Math.max(0, m.index - 25), m.index)),
    );
  if (positive(/erbbaurecht|erbpacht|erbbauzins|erbbaugrundstück/g))
    issues.push('Erbbaurecht / Erbpacht statt Grundstückseigentum');
  if (positive(/altlast|kontaminiert|belasteter boden/g)) issues.push('Hinweis auf Bodenbelastung');
  if (/baupflicht|bauverpflichtung|wiederkaufsrecht|selbstnutzungspflicht/.test(t))
    issues.push('Baupflicht / Wiederverkaufsbindung prüfen');
  if (/unerschlossen|nicht (?:vollständig )?erschlossen|erschließung (?:fehlt|offen)/.test(t))
    issues.push('Erschließung fehlt oder ist offen');
  if (/gemeinsame zufahrt/.test(t))
    issues.push('Gemeinsame Zufahrt: dingliche Sicherung und Nutzungsumfang prüfen');
  if (/kein(?:e)? (?:zufahrt|wegerecht)|ohne (?:zufahrt|wegerecht)/.test(t))
    issues.push('Zufahrt / Wegerecht ungeklärt');
  if (positive(/hanglage|starke[sr]?\s+gefälle|steile[rns]?\s+(?:hang|lage)|steillag|terrassiert/g))
    issues.push('Hang / Gefälle: Nutzbarkeit und Erdarbeiten prüfen');
  if (
    positive(
      /landschaftsschutzgebiet|naturschutzgebiet|\bffh\b|natura\s*2000|biotop|berg[- ]mähwiese/g,
    )
  )
    issues.push('Schutzgebiet / Biotop: Nutzungseinschränkungen prüfen');
  if (positive(/außenbereich|aussenbereich|§\s*35/g))
    issues.push('Außenbereich: vorhabenbezogenes Baurecht ungeklärt');
  if (
    /(?:kein(?:e)?|ohne|fehlend\w*)\s+(?:kanal|abwasseranschluss|kanalanschluss)|abwasser.{0,15}(?:fehlt|nicht\s+vorhanden)/.test(
      t,
    )
  )
    issues.push('Abwasser / Kanalanschluss fehlt oder ist offen');
  if (/weinberg|weinbau|rebfläch|weingart/.test(t))
    issues.push('Weinbaufläche: Kategorie Baugrundstück belegt kein Baurecht');
  const negative =
    /nicht\s+(?:bebaubar|als\s+bauland)|kein(?:e[rns]?)?\s+(?:baugrundst(?:ück|ueck)\w*|baupl(?:atz|ätze)|bauland|bebauung)|bebauung (?:ist )?(?:nicht|ausgeschlossen)|kleingarten|schrebergarten|pachtgarten/.test(
      t,
    );
  const uncertain =
    /bauerwartung|rohbauland|baurecht (?:unklar|offen)|genehmigung (?:steht aus|offen)|kein(?:e|en)? bebauungsplan|keine baugenehmigung/.test(
      t,
    ) || issues.some((i) => /Außenbereich|Schutzgebiet|Weinbau/.test(i));
  const building =
    !negative &&
    !uncertain &&
    !issues.some((x) => /wege|wald|anteil/i.test(x)) &&
    /baugrundstück|baugrundstueck|bauplatz|\bbauland\b|baureifes land|(?:gültige|erteilte) baugenehmigung/.test(
      t,
    );
  if (category && !building && !negative)
    issues.push(
      'Bauland nur als Portalkategorie oder widersprüchliche Beschreibung; Baurecht ungeklärt',
    );
  const solar =
    /solarpark|sondergebiet.{0,25}solar|freiflächen.{0,30}(?:pv|photovoltaik)|photovoltaik.{0,30}freifläche/.test(
      t,
    ) ||
    (/photovoltaik|pv[- ]?anlage/.test(t) &&
      !/doppelhaus|einfamilienhaus|hauspaket|hausbau|dachanlage/.test(t));
  const ddrTrap = ddrOwnershipTrapEvidence(text);
  if (ddrTrap) issues.push(DDR_TRAP_ISSUE);
  const devPackage = developerPackageEvidence('', text);
  if (devPackage)
    issues.push(
      'Bauträger-Lockangebot / Hauspaket (projektiertes Objekt statt reinem Grundstückskauf)',
    );
  const land = /grundstück|grundstueck|bauland|acker|grünland|gruenland|wiese|freifläche/.test(t);
  return {
    permission_verified: false,
    advertised_building_category_claim: category,
    planning_evidence:
      category && !building && !negative
        ? 'portal_category_only_or_conflicting'
        : 'listing_text_only',
    building_status: negative ? 'unsuitable' : building ? 'indicated' : 'unknown',
    solar_status:
      solar && !issues.some((x) => /wege|wald|anteil|Schutzgebiet/i.test(x))
        ? 'indicated'
        : land && !negative && !issues.some((x) => /wege|wald|anteil/i.test(x))
          ? 'needs_review'
          : 'unsuitable',
    ...(ddrTrap ? { land_ownership_trap: true } : {}),
    issues,
    evidence: clean(text).slice(0, 200),
  };
}
export function germanDate(s) {
  const months = [
    'januar',
    'februar',
    'märz',
    'april',
    'mai',
    'juni',
    'juli',
    'august',
    'september',
    'oktober',
    'november',
    'dezember',
  ];
  const validDate = (y, mo, d) => {
    const yy = Number(y),
      mm = Number(mo),
      dd = Number(d);
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
    const dt = new Date(Date.UTC(yy, mm - 1, dd));
    if (dt.getUTCFullYear() !== yy || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd)
      return null;
    return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  };
  const m = clean(s)
    .toLowerCase()
    .match(
      /(\d{1,2})\.\s*(januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)\s+(\d{4})/,
    );
  if (m) return validDate(m[3], months.indexOf(m[2]) + 1, m[1]);
  const n = clean(s).match(/(\d{1,2})[.-](\d{1,2})[.-](\d{4})/);
  return n ? validDate(n[3], n[2], n[1]) : null;
}
export function parseAuctions(html, state, now = new Date()) {
  const normalizedHtml = String(html || '').replace(/&#128;|&#x0*80;|\u0080/gi, '€');
  const blocks = normalizedHtml.split(/<!--Aktenzeichen-+>/i).slice(1);
  const out = [];
  const cellText = (cell) => {
    const copy = cell.cloneNode(true);
    for (const n of copy.querySelectorAll('p,br,div,li'))
      n.appendChild(copy.ownerDocument.createTextNode(' '));
    return clean(copy.textContent);
  };
  const fieldVal = (fields, prefix) =>
    Object.entries(fields).find(([k]) => new RegExp('^' + prefix + '\\s*:*$', 'i').test(k))?.[1] ||
    '';
  for (const b of blocks) {
    const { document } = parseHTML('<html><body><table>' + b + '</table></body></html>');
    const link = [...document.querySelectorAll('a')].find((x) =>
      x.getAttribute('href')?.includes('button=showZvg'),
    );
    if (!link) continue;
    const url = new URL(
      link.getAttribute('href').replace(/&amp;/g, '&'),
      'https://www.zvg-portal.de/',
    );
    const id = url.searchParams.get('zvg_id');
    if (!id || !/^\d+$/.test(id)) continue;
    const fields = {};
    for (const tr of document.querySelectorAll('tr')) {
      const cells = tr.querySelectorAll('td');
      if (cells.length >= 2) fields[cellText(cells[0])] = cellText(cells[1]);
    }
    const location = fieldVal(fields, 'Objekt\\/Lage') || '';
    const grundbuch = fieldVal(fields, 'Grundbuch') || '';
    const beschreibung = fieldVal(fields, 'Beschreibung') || '';
    const title = location.split(':')[0] || 'Grundstück';
    const valueText = Object.entries(fields).find(([k]) => /^Verkehrswert/i.test(k))?.[1] || '';
    const nums = [...valueText.matchAll(/(?:\d{1,3}(?:[. ]\d{3})+|\d+)(?:,\d{1,2}|,-)?/g)]
      .map((x) => deNumber(x[0]))
      .filter(Boolean);
    const value = nums.length === 1 ? nums[0] : null;
    const date = fieldVal(fields, 'Termin') || '';
    const auctionDate = germanDate(date);
    const canceled = /aufgehoben|eingestellt|abgesetzt/i.test(date + ' ' + location);
    const links = [...document.querySelectorAll('a')]
      .filter((x) => x.getAttribute('href')?.includes('showAnhang'))
      .map((x) => ({
        title: clean(x.textContent),
        url: new URL(x.getAttribute('href').trim(), 'https://www.zvg-portal.de/').href,
      }));
    const sourceText = clean(
      Object.entries(fields)
        .map(([k, v]) => k + ': ' + v)
        .join('\n'),
    );
    const areaSource = [grundbuch, beschreibung, location].filter(Boolean).join(' ');
    const parcelAreas = sumParcelAreas(areaSource);
    const area = parcelAreas.area_m2 ?? areaFromText(areaSource);
    out.push({
      id: `zvg:${state}:${id}`,
      title,
      location: clean(location.replace(title + ':', '')),
      state,
      geo: postalLocation(location),
      source: 'auction',
      provider: 'ZVG-Portal · Justiz',
      source_url: url.href,
      price_eur: null,
      valuation_eur: value,
      price_kind: 'court_valuation',
      valuation_raw: valueText,
      area_m2: area,
      ...(parcelAreas.area_observations.length
        ? { area_observations: parcelAreas.area_observations }
        : {}),
      auction_date: auctionDate,
      auction_label: date,
      canceled,
      expired: !!auctionDate && auctionDate < now.toISOString().slice(0, 10),
      case_number: clean(link.textContent.replace('(Detailansicht)', '')),
      documents: links.slice(0, 3),
      source_text: sourceText.slice(0, 64000),
      source_text_complete: sourceText.length <= 64000,
      source_text_basis: 'normalized_zvg_search_fields',
      fetched_at: now.toISOString(),
      ...classify([location, grundbuch, beschreibung].filter(Boolean).join(' ')),
    });
  }
  return out.map(withMediation);
}
export function isWantedOrRental(title) {
  return /^(?:suche|gesucht|gesuch|wir suchen|ich suche)\b|(?:\bgesuch\b|\bgesucht\b|suche.{0,60}(?:grundstück|grundstueck|wiese|weide)|zu vermieten|zur (?:miete|pacht)|zu verpachten|zum anpachten|\bverpachte(?:n)?\b|\bvermiete(?:n)?\b|pachtgrundst(?:ück|ueck)|pachtfl[äa]che|pachtland|pachtwiese|pachteinnahmen|\bpacht\s*\/\s*ha\b|mietgrundst(?:ück|ueck)|mietgarten|pachtgarten|tausche)/i.test(
    title,
  );
}
const SALES_ASSET_RE = {
  land: /grundstück|grundstueck|bauland|bauplatz|bauplätze|baugebiet|acker|grünland|wiese|freifläche|\bwald\b|forst/i,
  garage_parking:
    /garage|stellplatz|tiefgarage|duplex|garagenhof|garagenkomplex|lagerraum|self[-\s]?storage/i,
  commercial: /gewerbe|halle|lager|werkstatt|büro|laden|praxis|objekt/i,
  equipment:
    /anhänger|anhaenger|tieflader|kofferanhänger|autotransporter|kipper|minibagger|radlader|arbeitsbühne|rüttelplatte|seecontainer|bürocontainer|werkstatt/i,
  equipment_rental:
    /anhänger|anhaenger|tieflader|kofferanhänger|autotransporter|kipper|minibagger|radlader|arbeitsbühne|rüttelplatte|seecontainer|bürocontainer|werkstatt/i,
};
export function parseSales(html, now = new Date(), options = {}) {
  const assetClass = options?.asset_class || 'land';
  const subjectRe = SALES_ASSET_RE[assetClass] || SALES_ASSET_RE.land;
  const allowRental = assetClass === 'equipment_rental';
  const { document } = parseHTML(html);
  const out = [];
  for (const el of document.querySelectorAll('article[data-adid]')) {
    const id = el.getAttribute('data-adid'),
      href = el.getAttribute('data-href');
    if (!id || !href?.startsWith('/s-anzeige/')) continue;
    const scripts = el.querySelectorAll('script[type="application/ld+json"]');
    let data = {};
    for (const s of scripts)
      try {
        const x = JSON.parse(s.textContent);
        if (x.title || x.name) data = x;
      } catch {
        // Malformed embedded JSON is ignored; the visible page fields remain the source.
      }
    const heading = el.querySelector('h2,h3');
    const title = clean(heading?.textContent || data.title || data.name);
    for (const n of el.querySelectorAll('script,style,svg')) n.remove();
    const text = clean(el.textContent),
      description = clean(data.description || '');
    const wantedOrSwap =
      /^(?:suche|gesucht|gesuch|wir suchen|ich suche)\b|\b(?:gesuch|gesucht|tausche)\b/i.test(
        title,
      ) || /(?:Angebotsart|Art)\s*:?\s*(?:Gesuch|Tausch)\b/i.test(description + ' ' + text);
    if (wantedOrSwap) continue;
    const isRental =
      isWantedOrRental(title) ||
      (/(?:Angebotsart|Art)\s*:?\s*(?:Mieten|Miete|Pacht)\b|\b(?:zu vermieten|zu verpachten|zur (?:miete|pacht)|zum anpachten|verpachte(?:n)?|vermiete(?:n)?)\b/i.test(
        description + ' ' + text,
      ) &&
        !/\b(?:kauf|verkauf|kaufen|verkaufen|kaufpreis)\b/i.test(
          title + ' ' + description + ' ' + text,
        ));
    if (isRental && !allowRental) continue;
    const priceNodes = [...el.querySelectorAll('p,span')]
      .map((n) => clean(n.textContent))
      .filter((t) => t.length < 55 && /\d.*(?:€|EUR)/i.test(t));
    const priceText = priceNodes[0] || '';
    const price = priceFromText(priceText),
      placeholder = price !== null && price < 100 && /VB|verhandel|Symbol|Platzhalter/i.test(text);
    const c = classify(title + ' ' + description);
    if (!subjectRe.test(title + ' ' + description)) continue;
    const loc = [...el.querySelectorAll('span')]
      .map((n) => clean(n.textContent))
      .find((t) => /^\d{5}\s+/.test(t));
    const areaNode = [...el.querySelectorAll('p,span')]
      .map((n) => clean(n.textContent))
      .find((t) => /^\d[\d., ]*\s*(?:m²|m2|qm)$/.test(t));
    const ambiguousArea = /\b\d{1,3},\d{3}\s*(?:m²|m2|qm)(?![\p{L}\p{N}])/iu.test(areaNode || '');
    const area = ambiguousArea ? null : areaFromText(areaNode || '');
    if (ambiguousArea) {
      c.issues = [
        ...new Set([
          ...c.issues,
          'Mehrdeutiges Zahlenformat bei Flächenangabe (Komma mit drei Nachkommastellen): Fläche ungeklärt',
        ]),
      ];
    }
    const perSq = unitPriceIndicated(priceText, price, description + ' ' + title),
      ambiguousUnit =
        !perSq &&
        /Neubaugebiet|(?:neues?|freie)\s+(?:Baugebiet|Bauplätze)|freie Bauplätze/i.test(title);
    const auctionAd = /zwangsversteiger|verkehrswert/i.test(title + ' ' + description);
    out.push({
      id: `ka:${id}`,
      title,
      location: clean(loc || 'Ort in der Quelle prüfen'),
      state: postalLocation(loc)?.state ?? null,
      state_basis: postalLocation(loc) ? 'postal_reference' : null,
      geo: postalLocation(loc),
      source: auctionAd ? 'auction' : 'sale',
      ...(assetClass !== 'land' ? { asset_class: assetClass } : {}),
      ...(allowRental && isRental ? { transaction_type: 'rental' } : {}),
      provider: auctionAd ? 'Kleinanzeigen · Versteigerungsanzeige' : 'Kleinanzeigen',
      source_url: 'https://www.kleinanzeigen.de' + href,
      price_eur:
        auctionAd || placeholder || ambiguousUnit
          ? null
          : perSq && area
            ? Math.round(price * area)
            : perSq
              ? null
              : price,
      valuation_eur: auctionAd ? price : null,
      price_kind: auctionAd
        ? 'court_valuation'
        : ambiguousUnit
          ? 'unknown'
          : placeholder || !price
            ? 'offer_required'
            : perSq
              ? 'asking_price_per_m2'
              : 'asking_price',
      price_per_m2:
        auctionAd || !price || placeholder || ambiguousUnit
          ? null
          : perSq
            ? price
            : area
              ? Math.round((price / area) * 100) / 100
              : null,
      area_m2: area,
      ...(ambiguousArea ? { area_status: 'ambiguous_numeric_format' } : {}),
      auction_date: auctionAd ? germanDate(description) : null,
      auction_label: auctionAd ? 'Termin in der Originalquelle prüfen' : null,
      documents: [],
      fetched_at: now.toISOString(),
      description: description.slice(0, 700),
      source_text: clean(title + ' ' + text + ' ' + description),
      source_text_complete: true,
      source_text_basis: 'normalized_classified_card',
      price_unit_ambiguous: ambiguousUnit,
      display_price_eur_claim: price,
      ...c,
    });
  }
  return out.map(withMediation);
}
export function acquisitionEstimate(item, options) {
  const auction = item.source === 'auction',
    unbound =
      item.object_selection_required ||
      item.price_unit_ambiguous ||
      item.price_review_required ||
      item.price_refresh_required ||
      item.cost_review_required ||
      item.offer_quality?.excluded_from_sale_views ||
      item.germany_scope_status === 'outside_germany_claim' ||
      ['leasehold', 'rental'].includes(item.acquisition_subject),
    base = unbound
      ? null
      : auction
        ? item.valuation_eur
          ? Math.round(item.valuation_eur * options.auction_bid_fraction)
          : null
        : Number.isFinite(item.price_eur)
          ? item.price_eur
          : null;
  const rate = TAX[item.state] ?? 0.065,
    other = auction ? 0.01 : 0.02,
    brokerPercent = Math.max(
      options.purchase_broker_percent ?? 0,
      item.intermediation?.commission_percent_claim ?? 0,
    );
  const flatCommission = item.intermediation?.commission_fixed_eur_claim ?? 0;
  const estimate = (p) =>
    p === null
      ? null
      : Math.ceil(
          p +
            (p <= 2500 ? 0 : p * rate) +
            Math.max(options.purchase_fee_min_eur ?? 750, p * other) +
            Math.max((p * brokerPercent) / 100, flatCommission) +
            options.reserve_eur,
        );
  const screening = unbound ? null : estimate(auction ? (item.valuation_eur ?? null) : base);
  const security = auction && item.valuation_eur ? Math.ceil(item.valuation_eur * 0.1) : null;
  return {
    basis: auction
      ? 'Illustratives Gebot, kein bekannter Kaufpreis'
      : 'Unverifizierter Angebotspreis',
    purchase_eur: base,
    transfer_tax_rate: rate,
    other_cost_rate: other,
    broker_percent_model: brokerPercent,
    broker_fixed_eur_model: flatCommission,
    broker_cost_basis:
      'Maximum aus Prozent- und Festbetragsbehauptung; bei Kombination genaue Gebührenvereinbarung klären',
    broker_percent_verified: false,
    reserve_eur: options.reserve_eur,
    total_eur: estimate(base),
    screening_total_eur: screening,
    budget_basis: auction ? 'full_valuation_screen_only' : 'asking_price_cost_model',
    budget_status:
      auction || screening === null
        ? 'unknown'
        : screening <= options.budget_eur
          ? 'model_only'
          : 'over_budget',
    security_liquidity_eur: security,
    security_plus_reserve_within_budget:
      security !== null ? security + options.reserve_eur <= options.budget_eur : null,
    auction_terms_verified: false,
    excludes: [
      'Nicht angegebene Maklerprovision',
      'Erschließung',
      'Altlasten / Abriss',
      'Projektkosten außerhalb der Reserve',
      'Bestehenbleibende Rechte und weitere Versteigerungskosten',
    ],
    assumptions: auction
      ? 'Auktionsfilter verwendet 100 % Verkehrswert plus Pauschalkosten, unabhängig vom frei gewählten Gebot. Erreichbarkeit eines Zuschlags und vollständiger Budgetbedarf bleiben unbekannt.'
      : 'Steuer, Gebührenmindestbetrag, angegebene Provision und Reserve modelliert. Offene Grundstücks- und Projektkosten fehlen.',
  };
}
function postal(item) {
  return (
    postalLocation(item.location)?.postal_code ??
    String(item.location ?? '').match(/\b\d{5}\b/)?.[0] ??
    null
  );
}
export function attachComparables(items) {
  return items.map((item) => {
    if (
      item.source !== 'sale' ||
      !item.price_eur ||
      !item.area_m2 ||
      item.building_status !== 'indicated' ||
      !postal(item)
    )
      return { ...item, discount: null };
    const comps = [
      ...new Map(
        items
          .filter(
            (c) =>
              c.id !== item.id &&
              c.source === 'sale' &&
              c.price_eur &&
              c.area_m2 &&
              postal(c) === postal(item) &&
              c.building_status === item.building_status &&
              c.area_m2 >= item.area_m2 * 0.5 &&
              c.area_m2 <= item.area_m2 * 2,
          )
          .map((c) => [
            postal(c) + '|' + c.area_m2 + '|' + c.price_eur + '|' + c.building_status,
            c,
          ]),
      ).values(),
    ];
    if (comps.length < 3) return { ...item, discount: null };
    const a = comps.map((c) => c.price_eur / c.area_m2).sort((a, b) => a - b),
      mid = Math.floor(a.length / 2),
      median = a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
    return {
      ...item,
      discount: {
        status: 'offer_sample_deviation_only',
        market_value_verified: false,
        percent: Math.round((1 - item.price_eur / item.area_m2 / median) * 100),
        reference_eur: Math.round(median * item.area_m2),
        basis:
          'Median von Angebotspreisen gleicher PLZ, ähnlicher Fläche und Kategorie; keine Verkaufspreise oder amtliche Bewertung.',
        confirmed: false,
        comparable_count: comps.length,
        sources: comps.slice(0, 8).map((c) => c.source_url),
      },
    };
  });
}
export function passesLandFilters(x, options) {
  const patterns = {
    partial: /anteil/i,
    forest: /wald|forst/i,
    access: /wege|verkehrs|arrondierung|zufahrt/i,
    leasehold: /erbbaurecht/i,
    contamination: /bodenbelastung/i,
    building_duty: /baupflicht|wiederverkauf/i,
  };
  const distance =
    options.radius_km && x.geo ? distanceKm(postalCenter(options.center_postal_code), x.geo) : null;
  return (
    (!options.source || options.source === 'all' || x.source === options.source) &&
    (!options.radius_km || (distance !== null && distance <= options.radius_km)) &&
    !x.canceled &&
    !x.expired &&
    (!options.min_area_m2 || x.area_m2 >= options.min_area_m2) &&
    (!options.max_area_m2 || (x.area_m2 && x.area_m2 <= options.max_area_m2)) &&
    (!options.locality ||
      clean(x.location).toLowerCase().includes(options.locality.toLowerCase())) &&
    (!options.postal_prefix || postal(x)?.startsWith(options.postal_prefix)) &&
    (!options.auction_after ||
      x.source !== 'auction' ||
      (x.auction_date && x.auction_date >= options.auction_after)) &&
    (!options.auction_before ||
      x.source !== 'auction' ||
      (x.auction_date && x.auction_date <= options.auction_before)) &&
    !options.excluded_risks.some((k) => x.issues.some((i) => patterns[k].test(i))) &&
    (options.use !== 'building' ||
      x.building_status === 'indicated' ||
      (options.include_unknown &&
        x.building_status === 'unknown' &&
        !x.issues.some((i) => /wege|wald|anteil/i.test(i)))) &&
    (options.use !== 'solar' ||
      x.solar_status === 'indicated' ||
      (options.include_unknown && x.solar_status === 'needs_review'))
  );
}
export function rankAndFilter(items, options) {
  const unique = [...new Map(items.map((x) => [x.id, x])).values()];
  const evaluated = attachComparables(unique).map((x) => {
    const costs = acquisitionEstimate(x, options);
    return {
      ...x,
      confirmed_undervaluation: false,
      costs,
      distance_km_approx:
        options.radius_km && x.geo
          ? distanceKm(postalCenter(options.center_postal_code), x.geo)
          : null,
      triage: {
        status: x.issues.length ? 'risks_identified' : 'documents_required',
        known_fields: [
          ...(x.area_m2 ? ['area'] : []),
          ...(x.state ? ['state'] : []),
          ...(x.auction_date ? ['auction_date'] : []),
        ],
        issues: x.issues,
        permission_verified: false,
        profit_assessment: 'not_assessed',
      },
      price_signal: x.discount
        ? 'offer_sample_deviation_only'
        : x.source === 'auction'
          ? 'auction_terms_required'
          : 'unproven',
    };
  });
  const filtered = evaluated.filter(
    (x) =>
      passesLandFilters(x, options) &&
      x.costs.screening_total_eur !== null &&
      x.costs.screening_total_eur <= options.budget_eur &&
      (x.source !== 'auction' || x.costs.security_plus_reserve_within_budget),
  );
  const value = (x, k) =>
    k === 'total_cost'
      ? x.costs.screening_total_eur
      : k === 'unit_price'
        ? x.area_m2
          ? (x.source === 'auction' ? x.valuation_eur : x.price_eur) / x.area_m2
          : Infinity
        : k === 'auction_date'
          ? x.auction_date || '9999'
          : k === 'discount'
            ? -(x.discount?.percent ?? -Infinity)
            : x.issues.length;
  return filtered
    .map((x) => ({
      ...x,
      budget_headroom_eur:
        x.source === 'auction' ? null : options.budget_eur - x.costs.screening_total_eur,
      data_quality: {
        known_area: !!x.area_m2,
        known_state: !!x.state,
        has_primary_auction_source: x.provider === 'ZVG-Portal · Justiz',
        permission_verified: false,
        comparable_reference: !!x.discount,
      },
      ranking_basis: 'Ausgewiesene Sortierregel; kein numerischer Deal- oder Investmentscore.',
    }))
    .sort((a, b) => {
      const av = value(a, options.sort),
        bv = value(b, options.sort);
      return (
        (av < bv ? -1 : av > bv ? 1 : 0) ||
        a.costs.screening_total_eur - b.costs.screening_total_eur
      );
    });
}
export function researchPlan(input = {}) {
  const o = validateSearch(input);
  return {
    filters: o,
    queries: [
      `Baugrundstück kaufen ${o.state === 'all' ? 'Deutschland' : STATES[o.state]} unter ${o.budget_eur} Euro`,
      `Grundstück Zwangsversteigerung Verkehrswert ${o.state === 'all' ? '' : STATES[o.state]}`,
      `Grundstück Direktverkauf Gemeinde ${o.state === 'all' ? '' : STATES[o.state]}`,
      `Solar Freifläche Sondergebiet Photovoltaik Grundstück ${o.state === 'all' ? '' : STATES[o.state]}`,
    ],
    sources: [
      {
        name: 'Amtliche Versteigerungen',
        url: 'https://www.zvg-portal.de/index.php?button=Termine%20suchen',
      },
      { name: 'Bodenrichtwerte', url: 'https://www.bodenrichtwerte-boris.de/' },
      {
        name: 'Bundeseigene Grundstücke',
        url: 'https://www.bundesimmobilien.de/immobilienangebote',
      },
      { name: 'Öffentliche Versteigerungen', url: 'https://www.zoll-auktion.de/' },
    ],
    verification: [
      'Baurecht bei der Gemeinde: Bebauungsplan, § 34 / § 35, Bauvorbescheid und zulässige Nutzung',
      'Eigentumsumfang, Grundbuch, Baulasten, Wegerecht und Erschließung',
      'Bodenrichtwert zum passenden Stichtag und zur gleichen Nutzungsart; objektspezifische Abschläge begründen',
      'Bei Auktionen: Gutachten, aktueller Termin, geringstes Gebot, Wertgrenzen und bestehenbleibende Rechte',
      'Für PV: Gemeindeplanung und EEG-Förderfähigkeit getrennt prüfen; Netzanschluss schriftlich anfragen',
      'Kaufpreis plus Steuer, Gebühren, Provision, Erschließung, Bodenrisiken und Projektkosten',
    ],
    budget_note:
      '20.000 € bleiben ein Gesamtbudget. Ein Verkehrswert oder hypothetisches Gebot ist kein zugesicherter Kaufpreis.',
  };
}
export function assessLand(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    !Array.isArray(input.candidates) ||
    !input.candidates.length ||
    input.candidates.length > 30
  )
    throw new Error('1 bis 30 Kandidaten übergeben.');
  const budget = input.budget_eur ?? 20000;
  if (typeof budget !== 'number' || !Number.isFinite(budget) || budget <= 0)
    throw new Error('Ungültiges Budget.');
  return input.candidates.map((c) => {
    if (!c || typeof c !== 'object') throw new Error('Ungültiger Kandidat.');
    const price = c.price_eur,
      ref = c.reference_value_eur,
      area = c.area_m2;
    for (const [k, v] of Object.entries({
      price_eur: price,
      reference_value_eur: ref,
      area_m2: area,
    }))
      if (v !== undefined && v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v <= 0))
        throw new Error('Ungültiger Wert: ' + k);
    if (!['asking_price', 'bid_scenario', 'court_valuation'].includes(c.price_kind))
      throw new Error(
        'price_kind muss Angebotspreis, Gebotsszenario oder Verkehrswert kennzeichnen.',
      );
    let refUrl = null;
    try {
      const u = new URL(c.reference_url);
      if (u.protocol === 'https:') refUrl = u.href;
    } catch {
      // Invalid reference URL: the reference is kept without a link.
    }
    const date = c.reference_date;
    const parsed =
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? Date.parse(date + 'T00:00:00Z')
        : NaN;
    const dateValid =
      Number.isFinite(parsed) &&
      new Date(parsed).toISOString().slice(0, 10) === date &&
      date <= new Date().toISOString().slice(0, 10);
    const stale = dateValid && Date.now() - parsed > 24 * (365.25 / 12) * 86400000;
    const evidenced =
      !!ref &&
      !!refUrl &&
      dateValid &&
      !stale &&
      ['appraisal', 'boris', 'comparables'].includes(c.reference_type);
    const discount =
      evidenced && price && c.price_kind === 'asking_price' && c.reference_type !== 'boris'
        ? Math.round((1 - price / ref) * 100)
        : null;
    if (
      c.additional_costs_eur !== undefined &&
      c.additional_costs_eur !== null &&
      (typeof c.additional_costs_eur !== 'number' ||
        !Number.isFinite(c.additional_costs_eur) ||
        c.additional_costs_eur < 0)
    )
      throw new Error('Ungültige Nebenkosten.');
    const costs = typeof c.additional_costs_eur === 'number' ? c.additional_costs_eur : null;
    const classification = classify(clean(c.title) + ' ' + clean(c.description));
    return {
      id: clean(c.id).slice(0, 120),
      ...classification,
      price_kind: c.price_kind,
      price_eur: price ?? null,
      price_per_m2: price && area ? Math.round((price / area) * 100) / 100 : null,
      discount_percent: discount,
      scenario_difference_percent:
        evidenced && price && c.price_kind === 'bid_scenario' && c.reference_type !== 'boris'
          ? Math.round((1 - price / ref) * 100)
          : null,
      discount_basis: 'provided_unverified_reference_only',
      reference_url: refUrl,
      reference_type: c.reference_type ?? null,
      reference_date: c.reference_date ?? null,
      reference_content_verified: false,
      reference_is_individual_market_value: c.reference_type === 'boris' ? false : null,
      reference_status: !dateValid
        ? 'missing_or_invalid_date'
        : stale
          ? 'stale'
          : evidenced
            ? 'provided_not_verified'
            : 'incomplete',
      assessment:
        discount >= 20
          ? 'Rechnerische Differenz zu einer eingetragenen, nicht verifizierten Referenz. Erzielbarer Marktwert und Gewinn sind nicht belegt.'
          : 'Unterbewertung nicht belegt.',
      confirmed_undervaluation: false,
      total_eur: price && costs !== null ? price + costs : null,
      budget_status:
        c.price_kind !== 'asking_price' || !price || costs === null
          ? 'unknown'
          : price + costs <= budget
            ? 'within_budget'
            : 'over_budget',
      warnings: [
        ...(c.reference_type === 'boris'
          ? [
              'Bodenrichtwert ist ein Zonenwert. Keine Einstufung als individueller Marktwert oder bestätigter Abschlag.',
            ]
          : []),
        ...(c.price_kind === 'court_valuation' ? ['Verkehrswert ist kein Kaufpreis.'] : []),
        ...(c.price_kind === 'bid_scenario'
          ? ['Gebotsszenario ist kein zugesicherter Zuschlagspreis.']
          : []),
        ...(!evidenced
          ? ['Eine ausreichend aktuelle datierte Wertereferenz mit HTTPS-Quellenlink fehlt.']
          : []),
        ...(!dateValid ? ['Referenzdatum fehlt, ist ungültig oder liegt in der Zukunft.'] : []),
        ...(stale ? ['Wertreferenz ist älter als 24 Monate; aktualisieren.'] : []),
        ...(costs === null ? ['Erwerbs- und Projektnebenkosten fehlen.'] : []),
        'Inhalt und Vergleichbarkeit der angegebenen Referenz sind nicht automatisch verifiziert.',
        'Baurecht und PV-Eignung sind anhand des Angebotstextes nicht rechtsverbindlich bestätigt.',
      ],
    };
  });
}

// "Kein Erbbaurecht" and "erbbaufrei" say the opposite of the word they contain.
const NO_LEASEHOLD =
  /(?:(?<!\p{L})(?:kein(?:e[rsmn]?|erlei)?|ohne)\s+(?:(?:bestehende|eingetragene)[rsn]?\s+)?(?:erbbau|erbpacht)\p{L}*)|(?:erbbau|erbpacht)\p{L}*frei\p{L}*|(?:erbbau|erbpacht)\p{L}*\s+(?:besteht|bestehen|ist|liegt)\s+nicht(?:\s+(?:vor|vorhanden|eingetragen))?/giu;
export const withoutNoLeasehold = (text) => String(text ?? '').replace(NO_LEASEHOLD, ' ');
