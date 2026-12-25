// Structured extracts of court appraisals: defects, encumbrances, deductions, land value.
// Source: zvnow.de, whose robots.txt allows every path. The extracts are partly made by AI there,
// so the appraisal itself stays the authority.
import { singlePlots } from './court-split.mjs';
import { fetchPublic } from './network.mjs';
import { readPages } from './live-offers.mjs';

export const APPRAISAL_INDEX = 'https://www.zvnow.de/sitemap.xml';
const digits = (s) => String(s || '').replace(/\D/g, '');
// "0003 K 0120/ 2025" and "3 K 120/2025" are the same case.
export const caseKey = (s) => {
  const m = /(\d+)?\s*[a-z]*\s*K\s*0*(\d+)\s*\/\s*(\d{4})/i.exec(String(s || ''));
  return m ? `${Number(m[1] || 0)}-${Number(m[2])}-${m[3]}` : null;
};
const amount = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);

// The page carries its data as one flat list in which objects refer to each other by index.
export function parseAppraisalPage(html) {
  for (const m of String(html || '').matchAll(
    /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g,
  )) {
    if (!m[1].includes('"case_number"')) continue;
    let list;
    try {
      list = JSON.parse(m[1]);
    } catch {
      continue;
    }
    if (!Array.isArray(list)) continue;
    const read = (i, depth = 0) => {
      if (!Number.isInteger(i) || i < 0 || depth > 10) return null;
      const v = list[i];
      if (Array.isArray(v))
        return typeof v[0] === 'string' ? read(v[1], depth + 1) : v.map((x) => read(x, depth + 1));
      if (v && typeof v === 'object')
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, read(x, depth + 1)]));
      return v;
    };
    const root = list.findIndex((v) => v && typeof v === 'object' && 'case_number' in v);
    if (root < 0) continue;
    const page = read(root);
    const d = page.details || {};
    const units = d.nutzungseinheiten || [];
    return {
      case_number: page.case_number,
      // The court's own notice; the page shows only its first lines.
      court_text: typeof page.description === 'string' ? page.description : '',
      postcode: page.property?.zip_code || null,
      cancelled: Boolean(page.cancelled_at),
      market_value_eur: amount(page.market_value) || null,
      singles: page.cancelled_at ? null : singlePlots(d, page.market_value, page.description),
      land_area_m2: amount(d.grundstuecksflaeche) || null,
      land_value_eur_m2: amount(d.bodenrichtwert) || null,
      use: d.nutzungsstatus || null,
      inspected: d.innenbesichtigung === true,
      listed: d.denkmalschutz === true,
      permit_problem: d.baugenehmigung?.probleme === true,
      permit: d.baugenehmigung?.beschreibung || null,
      condition: d.zustandsbeschreibung?.beschreibung || null,
      service_charge_eur_month: amount(d.hausgeld) || null,
      reserve_eur: amount(d['instandhaltungs_rücklage']) || null,
      usable_m2: units.reduce((s, u) => s + amount(u.flaeche), 0) || null,
      market_rent_eur_year: units.reduce((s, u) => s + amount(u.nettokaltmiete_markt), 0) || null,
      deductions: (d['abschläge_verkehrswert'] || []).map((x) => ({
        eur: amount(x.betrag),
        note: x.beschreibung || '',
      })),
      defects: (d['mängelliste'] || []).map((x) => ({
        severity: x.schwere || null,
        note: x.beschreibung || '',
      })),
      encumbrances: d['grundbuch_lasten_beschränkungen'] || [],
    };
  }
  return null;
}

// Entries of the land register by kind only: their full words name people.
const BURDENS = [
  [/wohn(?:ungs)?recht|nießbrauch|leibgeding|altenteil/i, 'Wohnrecht oder Nießbrauch'],
  [/erbbau/i, 'Erbbaurecht'],
  [/wege?recht|geh-|fahrt?recht|überfahrt/i, 'Wegerecht'],
  [/leitung|kanal|mast|gashochdruck|trafo|ferngas/i, 'Leitungsrecht'],
  [/nutzungsbeschränkung|bebauungsverbot|unterlassung|baubeschränkung/i, 'Nutzungsbeschränkung'],
  [/vorkaufsrecht/i, 'Vorkaufsrecht'],
  [/reallast|rente/i, 'Reallast'],
  [/sanierung|umlegung|flurbereinigung|entwicklungsvermerk/i, 'Sanierung oder Bodenordnung'],
  [/auflassungsvormerkung|eigentumsvormerkung|rückauflassung/i, 'Vormerkung'],
  [/dienstbarkeit/i, 'Dienstbarkeit'],
];
// Parcels with their sizes from the court's words. Null unless every parcel has exactly one size
// and nothing is said of shares or floor space.
const PARCEL = /(?:Flurstücke?|Flst\.?|Fl\.\s?-?Nr\.?)\s*(?:Nr\.?\s*)?(\d+(?:\/\d+)?)/g;
const SIZE = /(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?\s*(m²|m2|qm|ha\b)/g;
export function noticeParcels(text) {
  const said = String(text ?? '').replace(/\s+/g, ' ');
  if (/anteil|bruchteil|wohnfläche|nutzfläche|teileigentum|sondereigentum/i.test(said)) return null;
  // Several court values: lots of their own, no sum. "23 a 45 m²" and "12 345 m²" are not read.
  const values = new Set(
    [...said.matchAll(/Verkehrswert\D{0,40}?([\d.]+(?:,\d+)?)\s*(?:€|EUR|Euro)/gi)].map(
      (m) => m[1],
    ),
  );
  if (values.size > 1 || /\d\s*a\s+\d+\s*(?:m²|m2|qm)|\d \d{3}\s*(?:m²|m2|qm)/i.test(said))
    return null;
  const heads = [...said.matchAll(PARCEL)];
  if (!heads.length) return null;
  let place = {};
  const parcels = [];
  for (const [i, head] of heads.entries()) {
    const before = said.slice(i ? heads[i - 1].index + heads[i - 1][0].length : 0, head.index);
    const district = /Gemarkung\s+([\p{L}() .-]+?)(?=,|\s+Flur\b|\s*$)/u.exec(before)?.[1];
    const section = /Flur\s*0*(\d+)[\s,]*$/.exec(before)?.[1];
    if (district) place = { district };
    if (section) place = { ...place, section };
    const words = said
      .slice(head.index + head[0].length, heads[i + 1]?.index)
      .split(/Objektbeschreibung|Verkehrswert|Gutachten/)[0];
    const sizes = [...words.matchAll(SIZE)];
    if (sizes.length !== 1) return null;
    const [, whole, part = '', unit] = sizes[0];
    const size = Number(`${whole.replaceAll('.', '')}.${part || 0}`);
    parcels.push({
      number: head[1],
      ...place,
      use: /[\p{L}]+fläche|Wald|Acker(?:land)?|Grünland|Wiese|Gartenland/u.exec(words)?.[0] ?? null,
      area_m2: Math.round(unit === 'ha' ? size * 10_000 : size),
    });
  }
  const names = parcels.map((p) => `${p.district}|${p.section}|${p.number}`);
  return new Set(names).size === names.length ? parcels : null;
}

export const burdenKinds = (entries) => [
  ...new Set(
    (entries ?? [])
      .map((e) => (typeof e === 'string' ? e : JSON.stringify(e ?? '')))
      .map((e) => BURDENS.find(([re]) => re.test(e))?.[1])
      .filter(Boolean),
  ),
];

// Lots need `postcode` and `case_number`; returns a map from lot id to { url, ...appraisal }.
export async function appraisalsFor(lots, { fetcher = fetchPublic, ...read } = {}) {
  const found = new Map();
  if (!lots.length) return { found, errors: [] };
  let index;
  try {
    index = (await fetcher(APPRAISAL_INDEX)).text;
  } catch (e) {
    return { found, errors: [{ url: APPRAISAL_INDEX, error: String(e.message || e) }] };
  }
  const wanted = new Set(lots.map((x) => x.postcode).filter(Boolean));
  const urls = [...index.matchAll(/<loc>(https:\/\/www\.zvnow\.de\/zwangsversteigerungen\/[^<]+)/g)]
    .map((m) => m[1])
    .filter((u) => (u.match(/(?<=-)\d{5}(?=-)/g) || []).some((z) => wanted.has(z)));
  const { pages, errors } = await readPages(urls, parseAppraisalPage, { fetcher, ...read });
  for (const lot of lots) {
    const hit = pages.find(
      (p) =>
        p.value &&
        digits(p.value.postcode) === digits(lot.postcode) &&
        caseKey(p.value.case_number) === caseKey(lot.case_number),
    );
    if (hit) found.set(lot.id, { url: hit.url, ...hit.value });
  }
  return { found, errors };
}
