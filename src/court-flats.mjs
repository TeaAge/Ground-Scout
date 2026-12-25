// Let flats in forced sales, valued by a court-appointed expert.
// The feed is openly offered for reuse (llms.txt and robots.txt of zvg-pilot.de). The court's
// appraisal PDF itself is blocked for robots, so the buyer has to open it by hand.
import { clean } from './core.mjs';
import { postalLocation } from './geography.mjs';
import { distanceKm } from './live-offers.mjs';
import { fetchPublic } from './network.mjs';

const FEED = 'https://www.zvg-pilot.de/api/auctions?limit=100';
const STATE = {
  'baden-wuerttemberg': 'bw',
  bayern: 'by',
  berlin: 'be',
  brandenburg: 'br',
  bremen: 'hb',
  hamburg: 'hh',
  hessen: 'he',
  'mecklenburg-vorpommern': 'mv',
  niedersachsen: 'ni',
  'nordrhein-westfalen': 'nw',
  'rheinland-pfalz': 'rp',
  saarland: 'sl',
  sachsen: 'sn',
  'sachsen-anhalt': 'st',
  'schleswig-holstein': 'sh',
  thueringen: 'th',
};
const round2 = (n) => Math.round(n * 100) / 100;
const cents = (v) => (v ? round2(v / 100) : null);

export async function courtLots({ fetcher = fetchPublic, pauseMs = 250, maxPages = 60 } = {}) {
  const items = [];
  const errors = [];
  let cursor = null;
  let total = null;
  let more = false;
  for (let page = 0; page < maxPages; page++) {
    const url = FEED + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
    try {
      const r = await fetcher(url, { robots_policy: 'respect' });
      const data = JSON.parse(r.text);
      items.push(...(data.items || []));
      total = data.totalCount ?? total;
      if (!data.hasMore || !data.nextCursor || data.nextCursor === cursor) break;
      cursor = data.nextCursor;
      more = page + 1 === maxPages;
    } catch (e) {
      errors.push({ url, error: String(e.message || e).slice(0, 200) });
      break;
    }
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
  }
  if (more)
    errors.push({
      url: FEED,
      limit: true,
      error: `Grenze von ${maxPages} Seiten erreicht: ${items.length} von ${total ?? '?'} gelesen.`,
    });
  return { items: [...new Map(items.map((x) => [x.id, x])).values()], total, errors };
}

const HAZARDS = [
  [/erbbau|erbpacht/i, 'Erbbaurecht: Laufzeit und Erbbauzins fehlen in der Rechnung.', true],
  [
    /kernsanier|grundsanier|ruin|einsturz|abbruch|unbewohnbar|entkern/i,
    'Kernsanierung oder Abbruch genannt.',
    true,
  ],
  [
    /hochheide|sanierungsgebiet|hochhaus|1[5-9]-geschossig|2\d-geschossig/i,
    'Hochhaus oder Sanierungsgebiet: Leerstand, Sonderumlagen oder Rückbau sind wahrscheinlich.',
    true,
  ],
  [
    /dachboden|spitzboden|nicht zu wohnzwecken|keine wohnnutzung|teileigentum im/i,
    'Räume ohne gesicherte Wohnnutzung.',
    true,
  ],
  [
    /nie(?:ß|ss)brauch|wohnungsrecht|wohnrecht|leibgeding|altenteil/i,
    'Wohn- oder Nutzungsrecht genannt.',
    true,
  ],
  [
    /ordnungsbeh(?:ö|oe)rdlich|bauaufsichtlich|nutzungsuntersagung|zwangsverwaltung der weg/i,
    'Behördliches Verfahren gegen das Gebäude.',
    true,
  ],
  [
    /nutzungsbeschr(?:ä|ae)nkung/i,
    'Nutzungsbeschränkung genannt: Inhalt im Gutachten klären.',
    false,
  ],
  [/altlast|schadstoff|asbest|hausschwamm|schimmel/i, 'Schadstoffe oder Schwamm genannt.', false],
  [
    /sanierungsbed|instandhaltungsr(?:ü|ue)ckst|renovierungsbed|reparaturbed|reparaturstau|feuchtigkeitssch/i,
    'Sanierungsstau genannt.',
    false,
  ],
  [
    /nicht (?:von )?innen besicht|innenbesichtigung (?:war )?nicht|kein zutritt/i,
    'Nicht von innen besichtigt.',
    false,
  ],
];

const plausibleRent = (rent, area) => {
  const rate = rent && area ? rent / area : 0;
  return rate >= 2.5 && rate <= 16 ? rent : null;
};

const serviceCharge = (text) => {
  const m = /hausgeld.{0,70}?(\d{2,4})(?:,\d\d)?\s*(?:€|euro?)/i.exec(text);
  return m ? Number(m[1]) : null;
};

export function parseCourtLot(x) {
  const area = Number(x.wohnflaecheQm) || null;
  const text = clean(
    `${x.objektart || ''}. ${x.titel || ''}. ${x.beschreibung || ''}. ${x.detaillierteBeschreibung || ''}. ${x.hinweis || ''}`,
  );
  const share = /^(\d+)\s*\/\s*(\d+)$/.exec(clean(x.bruchteil || ''));
  // 285/10.000 belongs to every flat; 1/2 or 3/6 may be a mere share in the flat itself.
  const coOwned =
    (share && Number(share[2]) <= 24) ||
    /\b1\/[2-9]\s*(?:mit(?:eigentums)?)?-?anteil|anteil(?:en)? an (?:einem|einer|dem|der)|ideelle[rn]?/i.test(
      text,
    );
  const hazards = HAZARDS.filter(([re]) => re.test(text)).map(([, note, blocks]) => ({
    note,
    blocks,
  }));
  if (coOwned) hazards.unshift({ note: 'Womöglich nur ein Bruchteil am Objekt.', blocks: true });
  const geo = x.plz ? postalLocation(`${x.plz} ${x.ort || ''}`) : null;
  return {
    id: x.id,
    url: `https://www.zvg-pilot.de/objekt/${x.slug}`,
    title: clean(x.objektart || x.titel || ''),
    text: clean(x.detaillierteBeschreibung || x.beschreibung || ''),
    service_charge_eur_month: serviceCharge(text),
    inspected: x.innenbesichtigung === true,
    remaining_life_years: x.restnutzungsdauerJahre || null,
    is_flat:
      /wohnung|appartement|apartment/i.test(x.objektart || '') &&
      !/haus\b|haus[,/ ]/i.test(x.objektart || ''),
    location: clean([x.plz, x.ort].filter(Boolean).join(' ')),
    address: clean([x.strasse, x.hausnummer].filter(Boolean).join(' ')),
    postcode: x.plz || null,
    town: clean(x.ort || '')
      .split(/[,(/]/)[0]
      .trim(),
    state: STATE[x.bundesland] || 'unknown',
    latitude: x.location?.y ?? geo?.latitude ?? null,
    longitude: x.location?.x ?? geo?.longitude ?? null,
    valuation_eur: cents(x.verkehrswertCent),
    area_m2: area,
    // The feed is read by machine: a yearly rent in the monthly field must not become a yield.
    rent_eur_month: plausibleRent(cents(x.kaltmieteCent), area),
    let_now: x.istVermietet === true,
    limits_lapsed:
      x.wertgrenzenWeggefallen === true || /wertgrenzen\s+(?:sind\s+)?weggefallen/i.test(text),
    // Refused under § 85a: the best bid of the earlier date was below half the valuation.
    earlier_bid_below_half: /85\s*a\s*(?:abs[^.]{0,12})?ZVG\s+versagt/i.test(text),
    auction_date: x.termin ? x.termin.slice(0, 10) : null,
    court: x.gericht,
    case_number: clean(x.aktenzeichen || ''),
    kind: x.versteigerungsart || null,
    partition_sale: /aufhebung/i.test(x.versteigerungsart || ''),
    land_m2: Number(x.grundstueckQm) || null,
    built: x.baujahrNumerisch || null,
    hazards,
    blocked: hazards.some((h) => h.blocks),
  };
}

// Offers for the same use around the flat; the search by town name also returns namesakes.
export function around(cards, lot, maxKm = 8) {
  const own = cards.filter((c) => c.location?.startsWith(lot.postcode));
  const near = cards.filter((c) => {
    const km = distanceKm(lot, c);
    return km != null && km <= maxKm;
  });
  return own.length >= 8 ? own : near;
}

// Asking prices nearby can be new flats. A tidy-up never makes a flat worth more than the court
// value plus twice what was spent on it.
export function resaleCap(lot, sale, renovationM2) {
  const court = lot.valuation_eur / lot.area_m2;
  if (!sale.reliable) return 0;
  // evaluateFlat cuts asking prices by 15 %; the cap itself is not an asking price.
  return round2(Math.min(sale.q25, (court + 2 * renovationM2) / 0.85));
}

export function bidOutlook(lot, maxBid) {
  const pct = maxBid && lot.valuation_eur ? round2((maxBid / lot.valuation_eur) * 100) : 0;
  if (!maxBid) return { pct, realistic: false, note: 'Kein Gebot erfüllt die Regel.' };
  if (pct >= 70) return { pct, realistic: true, note: 'Über der 7/10-Grenze (§ 74a ZVG).' };
  if (lot.limits_lapsed)
    return {
      pct,
      // Any bid may win here, so a low limit costs only the trip; far below that nobody sells.
      realistic: pct >= 30,
      note: `Die Wertgrenzen sind weggefallen; auch ein niedriges Gebot kann den Zuschlag bekommen.${
        lot.earlier_bid_below_half
          ? ` Beim früheren Termin lag das höchste Gebot unter ${Math.round(lot.valuation_eur / 2)} €.`
          : ''
      }`,
    };
  return pct >= 50
    ? {
        pct,
        realistic: true,
        note: 'Unter 70 % kann ein Gläubiger beim ersten Termin die Versagung beantragen (§ 74a ZVG).',
      }
    : {
        pct,
        realistic: false,
        // A refused first date lifts the limits for the next one.
        second_date: pct >= 40,
        note: `Unter 50 % versagt das Gericht den Zuschlag (§ 85a ZVG).${pct >= 40 ? ' Erreichbar erst bei einem Wiederholungstermin ohne Untergrenze.' : ''}`,
      };
}

// Everything the expert did not see inside is planned as a middling renovation.
export function courtFlatInput(
  lot,
  rent,
  sale,
  { budget_eur, income_tax_percent, price_eur } = {},
) {
  const market = round2(Math.max(2, rent.q25 * 0.95));
  const known = lot.inspected && !lot.hazards.length;
  const works = lot.hazards.length
    ? { renovation_eur_m2: 300, diy_hours_m2: 6, renovation_months: 8 }
    : known
      ? { renovation_eur_m2: 150, diy_hours_m2: 3, renovation_months: 4 }
      : { renovation_eur_m2: 220, diy_hours_m2: 4.5, renovation_months: 6 };
  // About a third of a service charge with heating stays with the owner,
  // and a house with a repair backlog will ask its owners for more.
  const owner =
    Math.max(1.45 * lot.area_m2, (lot.service_charge_eur_month || 0) * 0.35) +
    (lot.hazards.length ? 0.8 * lot.area_m2 : 0);
  return {
    price_eur: price_eur ?? lot.valuation_eur,
    area_m2: lot.area_m2,
    state: lot.state,
    market_rent_eur_m2: market,
    // The contract may lie above the market; the next tenant will not pay that.
    current_rent_eur_month:
      lot.let_now && lot.rent_eur_month
        ? round2(Math.min(lot.rent_eur_month, market * 1.1 * lot.area_m2))
        : 0,
    owner_cost_eur_month: round2(owner),
    income_tax_percent,
    budget_eur,
    ...works,
    sale_comp_eur_m2: resaleCap(lot, sale, works.renovation_eur_m2),
  };
}

export const townTerm = (town) =>
  town
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
