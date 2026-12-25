// Small old houses that can be lived in, bought cheaply, refreshed by hand and let.
// No owners' association: the owner decides, and carries the whole building's upkeep.
import { feeOf } from './commission.mjs';
import { clean, deNumber } from './core.mjs';
import { evaluateFlat, placeSearchURL } from './flat-deals.mjs';
import { classifiedCards, distanceKm, quantile, readPages } from './live-offers.mjs';

const HEAVY =
  /stark (?:sanierungs|renovierungs)bedürftig|ruine|entkernt|abriss|rohbau|schieflage|einsturz|unbewohnbar|nicht bewohnbar|vollständig sanierungs|kernsanier|komplettsanier|komplett (?:zu )?sanier|grundlegend|umfangreich\w* sanier|umfassend\w* sanier|hausschwamm|schwammbefall|wasserschaden|brandschaden|ausbauhaus|innenausbau|komplett neu ausgebaut|vollständig neu ausgebaut/i;
const WORK =
  /sanierungsbedürftig|renovierungsbedürftig|modernisierungsbedürftig|sanierungsobjekt|handwerkerhaus|sanierungsstau|renovierungsstau|sanierungsbedarf|renovierungsbedarf|unsaniert|renovierung ist (?:zwingend )?erforderlich|muss\w* erneu/i;
const READY =
  /bezugsfertig|sofort (?:bewohnbar|bezugsfrei|beziehbar)|gepflegt|bewohnt|modernisiert|teilsaniert|renoviert/i;
const NOT_COMPARABLE =
  /penthouse|neubau|erstbezug|möbliert|modernes|exklusiv|stadtvilla|bauträger|projektiert|baugrundstück|kfw|zwischenmiete|auf zeit|wg-|gesuch|\bsuche\b/i;

// A gutted bathroom is work, not a shell.
const OPEN_BATH = /\bbad(?:ezimmer)?\b[^.]{0,60}rohbau\w*/i;
// Tenants accept neither chopping wood nor single glazing at a normal rent.
const LOG_BOILER = /scheitholz|holzvergaser|festbrennstoff/i;
const OLD_WINDOWS = /kastenfenster|einfachverglas|einfach verglas/i;

export function parseHouseOffer(offer) {
  const text = clean(`${offer.title}. ${offer.text}`);
  const detail = (re) => {
    const m = re.exec(offer.details || '');
    return m ? deNumber(m[1]) : null;
  };
  const year =
    Number(/Baujahr\s*(?:ca\.?\s*)?(\d{4})/i.exec(`${offer.details} ${text}`)?.[1]) || null;
  const noCentral =
    (LOG_BOILER.test(text) && !/gasheiz|gaszentral|gastherme|erdgas|ölheiz/i.test(text)) ||
    /(?:zentralheizung|heizungsanlage|heizung)[^.]{0,30}(?:nicht vorhanden|fehlt)|(?:keine|ohne) (?:zentral)?heizung|elektroheizung/i.test(
      text,
    );
  const central =
    !noCentral &&
    /zentralheizung|gasheizung|ölheizung|gastherme|brennwert|fernwärme|wärmepumpe|heizungsanlage/i.test(
      text,
    );
  const stoves =
    /kachelofen|kaminofen|holzofen|öl-?öfen|ölofen|ofenheizung|öfen|nachtspeicher/i.test(text);
  const heating = central ? 'central' : noCentral || stoves ? 'stoves' : 'unknown';
  const isLet =
    /\bvermietet\b/i.test(text) &&
    !/unvermietet|nicht vermietet|war vermietet|bis \S+ vermietet/i.test(text);
  const rent =
    /(?:kaltmiete|nettomiete|mieteinnahmen?|miete)[^.€]{0,50}?(\d{3}(?:,\d\d)?)\s*(?:€|euro|eur)/i.exec(
      text,
    );
  const broker = /([\d.]{4,6})(?:,\d\d)?\s*(?:EUR|€)\s*inkl\. (?:gesetzl|der gesetzl|\d\d)/i.exec(
    text,
  );
  const blockers = [];
  if (HEAVY.test(text.replace(OPEN_BATH, ''))) blockers.push('Kernsanierung nötig.');
  if (/erbbaurecht|erbpacht/i.test(text)) blockers.push('Erbbaurecht.');
  if (/höchstgebot|mindestgebot|startpreis|auktion|zuschlag/i.test(text))
    blockers.push('Kein Festpreis.');
  return {
    ...offer,
    area_m2: detail(/Wohnfläche\s*([\d.,]+)/),
    plot_m2: detail(/Grundstücksfläche\s*([\d.,]+)/),
    year,
    heating,
    condition:
      WORK.test(text) || OPEN_BATH.test(text) || OLD_WINDOWS.test(text)
        ? 'work'
        : READY.test(text)
          ? 'ready'
          : 'unknown',
    rent_eur_month: isLet && rent ? deNumber(rent[1]) : 0,
    is_let: isLet,
    listed: /denkmal/i.test(text),
    broker_eur: broker
      ? deNumber(broker[1])
      : Math.max(
          /Mit Provision/.test(offer.details || '') ? Math.max(3000, offer.price_eur * 0.0357) : 0,
          feeOf(offer)?.eur ?? 0,
        ),
    blockers,
  };
}

// Same postcode first; the region only when the place itself has too few offers.
export function houseLevel(cards, house, [lo, hi], minimum = 4) {
  const seen = new Set();
  const all = cards.flatMap((c) => {
    if (!c.price_eur || !c.area_m2 || house.url.includes(c.id) || NOT_COMPARABLE.test(c.text))
      return [];
    if (c.area_m2 < house.area_m2 * 0.55 || c.area_m2 > house.area_m2 * 1.6) return [];
    // Builders advertise planned houses at prices such as 362,578 €; private sellers round.
    if (
      c.price_eur > 60000 &&
      c.price_eur % 500 !== 0 &&
      !/(?:99|95|90|50)\d?$/.test(String(c.price_eur))
    )
      return [];
    const perM2 = c.price_eur / c.area_m2;
    // Agents repeat the same house under several titles.
    const key = `${c.price_eur}|${c.area_m2}`;
    if (perM2 < lo || perM2 > hi || seen.has(key)) return [];
    seen.add(key);
    return [{ ...c, per_m2: Math.round(perM2 * 100) / 100, km: distanceKm(house, c) }];
  });
  const own = all.filter((c) => c.location?.slice(0, 5) === house.location?.slice(0, 5));
  const near = all.filter((c) => c.km != null && c.km <= 15);
  const used = own.length >= minimum ? own : near;
  const values = used.map((c) => c.per_m2);
  return {
    offers: used.length,
    scope: used === own ? 'postcode' : 'region',
    reliable: used.length >= minimum,
    q25: quantile(values, 0.25),
    median: quantile(values, 0.5),
    comparables: used.slice(0, 6).map(({ title, url, location, price_eur, area_m2, per_m2 }) => ({
      title,
      url,
      location,
      price_eur,
      area_m2,
      per_m2,
    })),
  };
}

export const housePages = (url) => ({
  rent_flat: placeSearchURL(url, { category: 'wohnung-mieten', code: 203 }),
  rent_house: placeSearchURL(url, { category: 'haus-mieten', code: 205 }),
  sale: placeSearchURL(url, { category: 'haus-kaufen', code: 208 }),
});

export function evaluateHouse(house, rent, sale, options = {}) {
  // Material and trades; a missing central heating is bought in addition.
  const work = { ready: 120, unknown: 200, work: 350 }[house.condition];
  const heating = house.heating === 'central' ? 0 : house.heating === 'stoves' ? 14000 : 7000;
  return evaluateFlat({
    price_eur: house.price_eur,
    area_m2: house.area_m2,
    state: house.state || 'unknown',
    market_rent_eur_m2: Math.round(rent.q25 * 95) / 100,
    current_rent_eur_month: house.rent_eur_month,
    sale_comp_eur_m2: sale.reliable ? sale.q25 : 0,
    broker_eur: house.broker_eur,
    // § 28 II. BV from 2026 for buildings of 32 years and more: 18.62 € per m² and year.
    owner_cost_eur_month: 1.55 * house.area_m2,
    unit_repairs_eur_m2_year: 0,
    renovation_eur_m2: work + heating / house.area_m2,
    renovation_months: house.condition === 'work' ? 8 : 4,
    diy_hours_m2: house.condition === 'work' ? 6 : 2.5,
    building_share_pct: 80,
    // § 7 Abs. 4 EStG: 2.5 % for buildings finished before 1925.
    depreciation_pct: house.year && house.year < 1925 ? 2.5 : 2,
    exit_rent_multiple: house.rent_eur_month ? 20 : 8.5,
    ...options,
  });
}

export async function searchHouses(offers, options) {
  const wanted = offers.map((o) => ({ offer: o, pages: housePages(o.url) }));
  const urls = [...new Set(wanted.flatMap((w) => Object.values(w.pages)).filter(Boolean))];
  const { pages, errors } = await readPages(urls, classifiedCards, options);
  const page = new Map(pages.map((p) => [p.url, p.value]));
  return {
    errors,
    levels: wanted.map(({ offer, pages: p }) => ({
      offer,
      rent: houseLevel(
        [...(page.get(p.rent_flat) || []), ...(page.get(p.rent_house) || [])],
        offer,
        [2.5, 20],
      ),
      sale: houseLevel(page.get(p.sale) || [], offer, [150, 4000]),
    })),
  };
}
