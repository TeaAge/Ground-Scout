// Structured extracts of court appraisals: defects, encumbrances, deductions, land value.
// Source: zvnow.de, whose robots.txt allows every path. The extracts are partly made by AI there,
// so the appraisal itself stays the authority.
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
      postcode: page.property?.zip_code || null,
      cancelled: Boolean(page.cancelled_at),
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
