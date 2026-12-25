// Garden and leisure land below the local price of comparable plots: buy, tidy up by hand,
// then sell or lease. No building, no tenants in a home, hardly any running costs.
import { feeOf, lessFee } from './commission.mjs';
import { fetchData } from './network.mjs';
import { clean } from './core.mjs';
import { validate } from './finance.mjs';
import { DECISION_RULE, calculateIRR } from './investment-models.mjs';
import { distanceKm, quantile } from './live-offers.mjs';

const round2 = (n) => Math.round(n * 100) / 100;
const HUT =
  /hütte|gartenhaus|gartenhäus|laube|geräteschuppen|geschirrh|bauwagen|scheune|scheuer|häuschen/i;
const FENCE = /\bzaun|(?:ein|um)gezäunt|umzäun/i;
const UTILITY =
  /wasseranschluss|stromanschluss|brunnen|solar|photovolt|strom und wasser|wasser und strom/i;
const COMFORT = /terrasse|sauna|kamin|holzherd|pavillon|gemauert|wohnraum|zimmer/i;
const NEGATED =
  /(?:kein|ohne|nicht|darf|weder|möglich|umgebung|nachbar|umkreis)[^.;!]{0,70}?(?:hütte\w*|zaun\w*|\w*gezäunt|strom\w*|wasser\w*|gartenhaus|gartenhäus\w*|umzäunung)|(?:hütte\w*|gartenhaus|einzäunung|wasser\w*|strom\w*)[^.;!]{0,130}(?:möglich|erlaubt|errichtet|nicht vorhanden|nachbar)/gi;
const NOT_LAND =
  /baugrundstück|bauplatz|bauland\b(?!.{0,12}(?:kein|nicht))|einfamilienhaus|wohnhaus|wochenendhaus|ferienhaus|mobilheim|garage|stellplatz|gewerbegrund|kleingartenverein|ablöse|gesuch/i;

// Prices actually paid for garden land, from the report of the Stuttgart valuation board for 2025
// (figure 5.27; quartiles read off the chart, so rounded). They include huts and planting.
// The report does not list which district belongs to which area; the grouping follows from the
// number of sales per district in table 4.7.
const STUTTGART_REPORT =
  'https://gis7.stuttgart.de/static/downloads/2026/2026_BRWK_Grundstuecksmarktbericht_Internet.pdf';
export const PAID_GARDEN_PRICES = [
  {
    area: 'Stuttgart Mitte/Ost/Süd/West/Nord/Botnang',
    postcodes: /^701\d\d/,
    q25: 35,
    median: 50,
    q75: 79,
    sales: 20,
  },
  {
    area: 'Stuttgart Neckar',
    grassland: [6, 11, 14],
    postcodes: /^70(?:327|329|37\d)/,
    q25: 18,
    median: 28,
    q75: 44,
    sales: 144,
  },
  {
    area: 'Stuttgart Filder',
    grassland: [6, 13, 15],
    postcodes: /^70(?:56\d|59\d|619)/,
    q25: 23,
    median: 37,
    q75: 56,
    sales: 39,
  },
  {
    area: 'Stuttgart Nord',
    postcodes: /^70(?:4\d\d)/,
    q25: 24,
    median: 35,
    q75: 50,
    sales: 57,
  },
].map((x) => ({ ...x, year: 2025, source: STUTTGART_REPORT }));

// Middle Rems valley, report for 2024 (quartiles read off the chart). Here a garden means a plot on
// which a hut may stand; the same slope without that right sold as orchard meadow for a tenth.
// `grassland` is the median of the orchard meadows.
const REMS_REPORT = 'https://www.schorndorf.de/ceasy/resource/?id=26566&download=1';
PAID_GARDEN_PRICES.push(
  ...[
    ['Schorndorf', /^73614/, 11.5, 13.9, 18, 16, 1.4],
    ['Winterbach', /^73650/, 16, 19.5, 28.5, 24, 1.2],
    ['Remshalden', /^73630/, 14.5, 30.2, 36, 37, 1.9],
  ].map(([area, postcodes, q25, median, q75, sales, meadow]) => ({
    area,
    postcodes,
    q25,
    median,
    q75,
    sales,
    grassland: [meadow, meadow, meadow],
    hut_right_needed: true,
    year: 2024,
    source: REMS_REPORT,
  })),
);

// Meadows without a hut were sold as grassland, for far less than gardens. Areas with too few
// grassland sales use the Neckar figures.
const GRASSLAND = PAID_GARDEN_PRICES.find((x) => x.grassland).grassland;
// Asking prices per square metre fall steeply with size (exponent about -0.6), the paid totals of
// the report do not show it. Half of the effect is used.
// Around Stuttgart an orchard meadow without its own figure is measured against this one.
const REGION_MEADOW = {
  postcodes: /^7[013]\d{3}/,
  area: 'Raum Stuttgart, Streuobstwiesen (Zahlen Neckar)',
  q25: GRASSLAND[0],
  median: GRASSLAND[1],
  q75: GRASSLAND[2],
  sales: null,
  year: 2025,
  source: STUTTGART_REPORT,
};
export const sizeFactor = (area) => Math.min(1, (area / 850) ** -0.3);

export function paidPrices(location, { meadow = false, hut_right = true } = {}) {
  const text = String(location || '');
  const postcode = /^\d{5}/.exec(text)?.[0] || '';
  const hit = PAID_GARDEN_PRICES.find((x) => x.postcodes.test(postcode));
  if (!hit) {
    if (!meadow || !REGION_MEADOW.postcodes.test(postcode)) return null;
    const { postcodes: _region, ...facts } = REGION_MEADOW;
    return { ...facts, use: 'Grünland' };
  }
  // 70327 covers Wangen and Untertürkheim even if the advert says Stuttgart-Ost.
  const { postcodes: _codes, grassland, hut_right_needed, ...facts } = hit;
  if (!meadow && (hut_right || !hut_right_needed)) return { ...facts, use: 'Gartenland' };
  const [q25, median, q75] = grassland || GRASSLAND;
  return { ...facts, q25, median, q75, sales: null, use: 'Grünland' };
}

// Abbreviations would otherwise end the sentence too early.
const unabbreviate = (text) => text.replace(/\b(max|ca|bzw|evtl|inkl|ggf|min|incl|nr)\./gi, '$1');

const STRUCTURE =
  /steinhaus|holz-gartenhaus|gartenhaus|gartenhäusle|geschirrhütte|gerätehütte|geräteschuppen|wc-häuschen|hütte\b|schuppen/g;
// Degrees, minutes and seconds as copied from a map.
const DMS =
  /(\d{1,2})°\s*(\d{1,2})['′]\s*([\d.]+)["″]\s*N[,;\s]+(\d{1,2})°\s*(\d{1,2})['′]\s*([\d.]+)["″]\s*[EO]/;
function coordinates(text) {
  const d = DMS.exec(text);
  if (d) {
    const degrees = (a, b, c) => Math.round((+a + b / 60 + c / 3600) * 1e6) / 1e6;
    return { latitude: degrees(d[1], d[2], d[3]), longitude: degrees(d[4], d[5], d[6]) };
  }
  const m = /(4[7-9]|5[0-5])[.,](\d{4,})[,;\s]+(1?\d)[.,](\d{4,})/.exec(text);
  return m ? { latitude: Number(`${m[1]}.${m[2]}`), longitude: Number(`${m[3]}.${m[4]}`) } : null;
}
function daysSince(date) {
  const m = /^(\d\d)\.(\d\d)\.(\d{4})/.exec(date || '');
  return m
    ? Math.max(0, Math.round((Date.now() - Date.UTC(+m[3], +m[2] - 1, +m[1])) / 864e5))
    : null;
}

// "Gerätehütte" in the text and "Hütte" in the title are the same building.
function structureCount(text) {
  const names = new Set(text.toLowerCase().match(STRUCTURE));
  if ([...names].some((n) => n !== 'hütte' && /hütte|häusle|haus$/.test(n))) names.delete('hütte');
  return names.size;
}

export function parseGarden(offer) {
  const text = unabbreviate(clean(`${offer.title}. ${offer.text}`));
  const plain = text.replace(NEGATED, ' ');
  const hut = HUT.test(plain);
  const extras = [FENCE, UTILITY, COMFORT].filter((re) => re.test(plain)).length;
  const lease =
    /Angebotsart (?:Mieten|Pacht)/i.test(offer.details || '') ||
    (/(?:zu |zur )(?:verpacht|vermiet|pacht)|verpachte\b|vermiete\b|pachtpreis|jahrespacht|jährliche pacht/i.test(
      text,
    ) &&
      !/zu verkaufen|verkaufe\b|zum verkauf|kaufpreis/i.test(text));
  // Agents advertise large areas with the price of one hectare or square metre.
  const perUnit =
    /(?:€|eur|euro)\s*(?:\/|pro|je)\s*(?:m²|m2|qm|quadratmeter|ha\b|hektar)/i.test(text) &&
    /mindestverkaufspreis|\/\s*(?:ha|hektar)|gesamtkaufpreis/i.test(text);
  const official =
    /bodenrichtwert[^0-9]{0,25}(\d{1,3}(?:[.,]\d+)?)\s*(?:€|euro|eur)/i.exec(text)?.[1] ?? null;
  const parcels = new Set(
    [
      ...text.matchAll(
        /(?:flurstücke?|flst|flurnummern?)[^0-9]{0,12}((?:\d+(?:\/\d+)?[,;&\s]*(?:und\s*)?)+)/gi,
      ),
    ]
      .flatMap((m) => m[1].match(/\d+(?:\/\d+)?/g) || [])
      .filter((x) => x.length <= 8),
  );
  const blockers = [];
  if (/versteiger|zuschlag|höchstgebot|meist\s?bi?ete/i.test(text))
    blockers.push('Kein Festpreis.');
  if (/erbengemeinschaft|miteigentumsanteil|anteil von/i.test(text)) blockers.push('Miteigentum.');
  return {
    ...offer,
    kind: lease ? 'lease' : 'sale',
    level: hut && extras >= 2 ? 'improved' : hut ? 'hut' : 'plain',
    fenced: FENCE.test(plain),
    per_unit_price: perUnit,
    official_value_m2: official ? Number(official.replace(',', '.')) : null,
    parcels: Math.max(1, parcels.size),
    no_access: /kein\w* (?:direkt\w* |direckt\w* )?zufahrt|nur zu fuß/i.test(text),
    hut_allowed:
      /(?:gartenhaus|hütte)[^.]{0,60}(?:darf|erlaubt|genehmigt|gestattet)/i.test(text) &&
      !/(?:hütte|gartenhaus)[^.]{0,40}nicht (?:erlaubt|gestattet|möglich)/i.test(text),
    protected:
      /naturschutzgebiet|wasserschutz|biotop|ffh/i.test(text) && !/kein naturschutz/i.test(text),
    hut_forbidden:
      /(?:kein|nicht|weder|ohne)\w*[^.!]{0,60}(?:hütte|gartenhaus|zaun|zäune|gebäude|bebau|einzäun)[^.!]{0,50}(?:erlaubt|möglich|gestattet|zulässig|!)|(?:hütte|zaun|zäune|einzäunung|gebäude)[^.!]{0,60}nicht (?:hier )?(?:erlaubt|möglich|gestattet|zulässig)|keine? hütte/i.test(
        text,
      ),
    exact: coordinates(text),
    structures: Math.min(6, hut ? Math.max(1, structureCount(plain)) : 0),
    let_in_parts:
      /teilverpacht|(?:zwei|2|mehrere\w*) (?:verschiedenen? )?pächter|teilstück|getrennt genutzt/i.test(
        text,
      )
        ? 2
        : 1,
    // Farmland by its listing or by its name is a meadow, whatever the seller says about a hut.
    meadow:
      /Land-\s*\/\s*Forstwirtschaft/i.test(offer.details || '') ||
      /wiese|streuobst|grünland/i.test(offer.title || '') ||
      (!hut &&
        !/garten/i.test((offer.title || '').replace(/gartengrundstück/i, '')) &&
        /wiese|streuobst|grünland|weide/i.test(text)),
    days_online: daysSince(offer.published),
    is_land:
      !NOT_LAND.test(offer.title || '') && !/weinberg|acker\b|ackerland/i.test(offer.title || ''),
    blockers,
  };
}

// What land register, zoning plan and protection map say overrides the advert. A hut counts only
// if the register shows a building: "Bestandsschutz" in the advert is worth nothing.
export function officialGarden(garden, facts) {
  const zone = facts?.zone ?? null;
  const landscape = (facts?.protected ?? []).some((x) => /landscha(?:ft|tz)s?schutz/i.test(x));
  const garden_zone = !landscape && (zone === 'Gartenhausgebiet' || zone === 'Bauland');
  const hut = (facts?.buildings ?? 0) > 0;
  const notes = [
    landscape && 'Landschaftsschutzgebiet: die Fläche zählt als Wiese, keine neue Hütte.',
    facts?.planned && !garden_zone && 'Flächennutzungsplan ohne Gartenhaus- oder Baufläche.',
    garden.structures && !hut
      ? facts?.buildings === 0
        ? 'Hütte steht nicht im Kataster: sie zählt nichts, ihr Abbruch kann Kosten machen.'
        : 'Hütte nicht amtlich belegt: sie zählt nichts, ihr Abbruch kann Kosten machen.'
      : null,
  ].filter(Boolean);
  return {
    ...garden,
    meadow: garden_zone ? false : garden.meadow || landscape,
    hut_confirmed: hut,
    hut_allowed: landscape ? false : garden.hut_allowed,
    hut_forbidden: garden.hut_forbidden || landscape,
    level: hut ? garden.level : 'plain',
    official_notes: notes,
  };
}

// Yearly rent of a lease advert; adverts state it per month, per year or not at all.
export function yearlyRent(garden) {
  const text = clean(`${garden.title}. ${garden.text}`);
  const price = garden.price_eur;
  if (!price || price < 10 || price > 4000 || /fest\w*|feier|tage\b|saison/i.test(garden.title))
    return null;
  if (
    /(?:pro|im|\/|je)\s*jahr|jährlich|jahrespacht|p\.\s?a|12 monate/i.test(text) &&
    !/monatlich|\/\s*monat|pro monat|im monat/i.test(text)
  )
    return price;
  if (/monatlich|\/\s*monat|pro monat|im monat|euro monat/i.test(text))
    return price <= 350 ? price * 12 : price;
  // Without a period: small sums could be either, so take the lower reading.
  return price;
}

export function gardenLevel(gardens, target, { km = 9, wide = 16, minimum = 4 } = {}) {
  const seen = new Set();
  const usable = gardens.flatMap((g) => {
    if (g.kind !== 'sale' || g.url === target.url || !g.is_land || g.per_unit_price) return [];
    if (!g.price_eur || !g.area_m2 || g.price_eur < 900) return [];
    // Building land in disguise and plots with a real house.
    if (g.price_eur / g.area_m2 > 150) return [];
    // A meadow is worth what meadows cost, not what leisure plots and gardens cost.
    if (target.meadow && !g.meadow) return [];
    if (g.area_m2 < target.area_m2 * 0.35 || g.area_m2 > target.area_m2 * 2.6) return [];
    const key = `${g.price_eur}|${g.area_m2}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const d = distanceKm(target, g);
    return d == null || d > wide ? [] : [{ ...g, km: d, per_m2: round2(g.price_eur / g.area_m2) }];
  });
  const pick = (levels) => {
    // Plots with a hut say nothing about one that has none and no right to one.
    const bare =
      target.hut_forbidden ||
      (target.level === 'plain' && !target.hut_allowed && !target.hut_confirmed);
    const all = usable.filter((g) => levels.includes(g.level) && !(bare && g.level !== 'plain'));
    const near = all.filter((g) => g.km <= km);
    const used = near.length >= minimum ? near : all;
    const values = used.map((g) => g.per_m2);
    return {
      offers: used.length,
      radius_km: used === near ? km : wide,
      reliable: used.length >= minimum,
      q25: quantile(values, 0.25),
      median: quantile(values, 0.5),
      comparables: used
        .sort((a, b) => a.km - b.km)
        .slice(0, 9)
        .map(({ title, url, location, price_eur, area_m2, per_m2, level, km: d }) => ({
          title,
          url,
          location,
          price_eur,
          area_m2,
          per_m2,
          level,
          km: Math.round(d),
        })),
    };
  };
  return { plain: pick(['plain', 'hut']), improved: pick(['improved']) };
}

export function leaseLevel(gardens, target, { km = 16, minimum = 4 } = {}) {
  const all = gardens.flatMap((g) => {
    if (g.kind !== 'lease' || !g.area_m2 || g.area_m2 < 250) return [];
    if (target.meadow && !g.meadow) return [];
    const rent = yearlyRent(g);
    const d = distanceKm(target, g);
    return rent && d != null && d <= km ? [{ ...g, rent, km: d }] : [];
  });
  const level = (list) => ({
    offers: list.length,
    reliable: list.length >= minimum,
    q25: quantile(
      list.map((g) => g.rent),
      0.25,
    ),
    median: quantile(
      list.map((g) => g.rent),
      0.5,
    ),
    comparables: list
      .sort((a, b) => a.km - b.km)
      .slice(0, 9)
      .map(({ title, url, location, area_m2, rent, level: l, km: d }) => ({
        title,
        url,
        location,
        area_m2,
        rent_eur_year: rent,
        level: l,
        km: Math.round(d),
      })),
  });
  return {
    hut: level(all.filter((g) => g.level !== 'plain')),
    plain: level(all.filter((g) => g.level === 'plain')),
  };
}

const n = (minimum, maximum, value, description) => ({
  type: 'number',
  minimum,
  maximum,
  ...(value == null ? {} : { default: value }),
  ...(description ? { description } : {}),
});
export const GARDEN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['price_eur', 'area_m2', 'plain_value_m2'],
  properties: {
    price_eur: n(100, 1000000),
    area_m2: n(100, 100000),
    plain_value_m2: n(0, 1000, null, 'Unteres Viertel vergleichbarer einfacher Gärten.'),
    improved_value_m2: n(0, 1000, 0, 'Unteres Viertel hergerichteter Gärten, 0 = unbekannt.'),
    paid_q25_m2: n(0, 1000, 0, 'Unteres Viertel tatsächlich gezahlter Preise, 0 = unbekannt.'),
    value_is_paid: { type: 'boolean', default: false },
    huts_confirmed: { type: 'boolean', default: false },
    structures: n(0, 20, 0, 'Vorhandene Hütten, deren Genehmigung offen ist.'),
    removal_eur_each: n(0, 50000, 2500, 'Abbruch und Entsorgung einer Hütte in Eigenleistung.'),
    rent_eur_year: n(0, 20000, 0, 'Vorsichtige Jahrespacht, wenn hergerichtet.'),
    rent_plain_eur_year: n(0, 20000, 0),
    transfer_tax_pct: n(0, 10, 5),
    broker_eur: n(0, 50000, 0),
    notary_eur: n(0, 10000, 750),
    ask_discount_pct: n(0, 60, 10, 'Abschlag vom geforderten auf den gezahlten Preis.'),
    selling_eur: n(0, 10000, 400),
    works_eur: n(0, 50000, 3800, 'Hütte bis zur erlaubten Größe, Weg, Regentonnen, Geräte.'),
    tidy_eur: n(0, 20000, 700, 'Nur freischneiden und aufräumen.'),
    diy_hours: n(0, 2000, 90),
    tidy_hours: n(0, 1000, 25),
    hourly_rate_eur: n(0, 500, 25),
    running_eur_year: n(
      0,
      5000,
      260,
      'Grundsteuer, Haftpflicht, Berufsgenossenschaft, Kleinteile.',
    ),
    admin_hours_year: n(0, 200, 4),
    vacancy_pct: n(0, 100, 10),
    sale_months: n(1, 120, 15),
    hold_years: { type: 'integer', minimum: 1, maximum: 30, default: 10 },
    income_tax_percent: n(0, 60, 35),
    budget_eur: n(1000, 1000000, 50000),
  },
};

function resale(o, valueM2, works, hours, { months }) {
  const buy = o.price_eur * (1 + o.transfer_tax_pct / 100) + o.notary_eur + o.broker_eur;
  const cost = buy + works;
  const proceeds = valueM2 * o.area_m2 - o.selling_eur;
  const years = months / 12;
  const holding = o.running_eur_year * years;
  // § 23 EStG: sold within ten years, the profit is taxed in full.
  const tax = (Math.max(0, proceeds - cost - holding) * o.income_tax_percent) / 100;
  const net = proceeds - holding - tax;
  const paid = cost + hours * o.hourly_rate_eur;
  const annual = (start) => (net > 0 ? round2(((net / start) ** (1 / years) - 1) * 100) : -100);
  return {
    capital_eur: Math.round(cost),
    proceeds_eur: Math.round(proceeds),
    profit_after_tax_eur: Math.round(net - cost),
    irr_pct: annual(cost),
    irr_after_labour_pct: annual(paid),
  };
}

function leaseHold(o, { rent, vacancy, exitM2, works, hours, runningMult = 1 }) {
  const buy = o.price_eur * (1 + o.transfer_tax_pct / 100) + o.notary_eur + o.broker_eur;
  const cost = buy + works;
  const cash = [{ t: 0, amount: -cost }];
  const paid = [{ t: 0, amount: -(cost + hours * o.hourly_rate_eur) }];
  for (let y = 1; y <= o.hold_years; y++) {
    const months = y === 1 ? 0.5 : 1;
    const income = rent * months * (1 - vacancy / 100) * 1.01 ** (y - 1);
    const costs = o.running_eur_year * runningMult * 1.02 ** (y - 1);
    const tax = (Math.max(0, income - costs - works / 15) * o.income_tax_percent) / 100;
    // Held for ten years the sale is free of tax.
    const exit = y === o.hold_years ? exitM2 * o.area_m2 - o.selling_eur : 0;
    const net = income - costs - tax + exit;
    cash.push({ t: y, amount: round2(net) });
    paid.push({ t: y, amount: round2(net - o.admin_hours_year * o.hourly_rate_eur) });
  }
  return {
    capital_eur: Math.round(cost),
    irr_pct: calculateIRR(cash),
    irr_after_labour_pct: calculateIRR(paid),
    profit_after_tax_eur: Math.round(cash.reduce((a, c) => a + c.amount, 0)),
    exit_value_eur: Math.round(exitM2 * o.area_m2),
  };
}

function plans(o) {
  // Values from paid prices need no haggling discount, asking prices do.
  const discount = o.value_is_paid ? 0 : o.ask_discount_pct;
  const net = (v) => v * (1 - discount / 100);
  // Stress: every hut has to go at the owner's cost, and the plot is worth a quarter less.
  const removal = o.structures * o.removal_eur_each;
  const low =
    (o.value_is_paid && o.paid_q25_m2
      ? Math.min(o.paid_q25_m2, o.plain_value_m2 * 0.8)
      : net(o.plain_value_m2 * 0.75)) * (o.structures ? 0.75 : 1);
  const slow = o.sale_months * 2;
  const tidyStress = o.tidy_eur * 1.3 + removal;
  const out = {
    // Clear, photograph, offer at the lower quartile of comparable plots.
    tidy_and_sell: {
      base: resale(o, net(o.plain_value_m2), o.tidy_eur, o.tidy_hours, { months: o.sale_months }),
      stress: resale(o, low, tidyStress, o.tidy_hours * 1.3, { months: slow }),
    },
  };
  if (o.improved_value_m2) {
    // A buyer pays the work at most with a fifth on top.
    const improved = Math.min(
      net(o.improved_value_m2),
      net(o.plain_value_m2) + (o.works_eur * 1.2) / o.area_m2,
    );
    out.improve_and_sell = {
      base: resale(o, improved, o.works_eur, o.diy_hours, { months: o.sale_months }),
      stress: resale(o, low, o.works_eur * 1.3 + removal, o.diy_hours * 1.3, { months: slow }),
    };
  }
  const lease = (rent, works, hours, cut) => ({
    base: leaseHold(o, {
      rent,
      vacancy: o.vacancy_pct,
      exitM2: net(o.plain_value_m2),
      works,
      hours,
    }),
    stress: leaseHold(o, {
      rent: rent * cut,
      vacancy: o.vacancy_pct * 2,
      exitM2: low,
      works: works * 1.3 + removal,
      hours: hours * 1.3,
      runningMult: 1.4,
    }),
  });
  if (o.rent_eur_year)
    out.improve_and_lease =
      o.structures || o.huts_confirmed
        ? // Huts exist already: only clearing and repairs.
          lease(o.rent_eur_year, o.tidy_eur + 2500, o.tidy_hours * 2, 0.5)
        : lease(o.rent_eur_year, o.works_eur, o.diy_hours, 0.65);
  if (o.rent_plain_eur_year)
    out.tidy_and_lease = lease(o.rent_plain_eur_year, o.tidy_eur, o.tidy_hours, 0.5);
  return out;
}

function judge(o) {
  const all = plans(o);
  const ok = (p) =>
    p.base.irr_after_labour_pct >= DECISION_RULE.base_irr_min_pct &&
    p.stress.irr_after_labour_pct >= DECISION_RULE.stress_irr_min_pct &&
    p.stress.capital_eur <= o.budget_eur;
  const ranked = Object.entries(all).sort(
    ([, a], [, b]) =>
      ok(b) - ok(a) || (b.base.irr_after_labour_pct ?? -99) - (a.base.irr_after_labour_pct ?? -99),
  );
  return { all, name: ranked[0][0], best: ranked[0][1], pass: ok(ranked[0][1]) };
}

export function evaluateGarden(input) {
  const o = validate(GARDEN_SCHEMA, input);
  const r = judge(o);
  let max = null;
  for (let p = Math.floor((o.price_eur * 1.5) / 100) * 100; p >= 300; p -= 100)
    if (judge({ ...o, price_eur: p }).pass) {
      max = p;
      break;
    }
  const reasons = [];
  const b = r.best.base.irr_after_labour_pct;
  const s = r.best.stress.irr_after_labour_pct;
  if (!(b >= DECISION_RULE.base_irr_min_pct))
    reasons.push(`Basis-IRR ${b ?? 'n/a'} % unter ${DECISION_RULE.base_irr_min_pct} %.`);
  if (!(s >= DECISION_RULE.stress_irr_min_pct))
    reasons.push(`Stress-IRR ${s ?? 'n/a'} % unter ${DECISION_RULE.stress_irr_min_pct} %.`);
  if (r.best.stress.capital_eur > o.budget_eur) reasons.push('Über Budget.');
  const cost = o.price_eur * (1 + o.transfer_tax_pct / 100) + o.notary_eur + o.broker_eur;
  // Whether huts are legal can be read in the building file before buying, free of risk.
  const cleared = o.structures
    ? evaluateGarden({ ...o, structures: 0, huts_confirmed: true })
    : null;
  return {
    status: 'scenario_complete',
    model: 'garden_land',
    scenario_only: true,
    inputs_verified: false,
    verdict: r.pass ? 'PASS' : b >= 6 ? 'MARGINAL' : 'REJECT',
    reasons,
    decision_rule: DECISION_RULE.text,
    best_plan: r.name,
    base: r.best.base,
    stress: r.best.stress,
    plans: r.all,
    // The absolute floor: nobody pays more than the purchase price.
    loss_if_sold_at_cost_eur: Math.round(
      cost + o.tidy_eur - o.price_eur + o.selling_eur + o.running_eur_year * 2,
    ),
    safety_margin_pct: round2(
      ((o.plain_value_m2 * (o.value_is_paid ? 1 : 1 - o.ask_discount_pct / 100) * o.area_m2) /
        cost -
        1) *
        100,
    ),
    max_purchase_price_eur: max,
    if_huts_confirmed: cleared && {
      verdict: cleared.verdict,
      best_plan: cleared.best_plan,
      base: cleared.base,
      stress: cleared.stress,
      max_purchase_price_eur: cleared.max_purchase_price_eur,
    },
    assumptions: o,
  };
}

// A garden measured against one value per square metre from paid prices or an official list;
// steep, overgrown or shaded plots are modelled with three quarters of it.
export function valueModel(offer, value, budget_eur) {
  // The commission of the advert is part of the price paid.
  const fee = feeOf(offer);
  const got = evaluateGarden({
    price_eur: offer.price_eur + (fee?.eur ?? 0),
    area_m2: offer.area_m2,
    plain_value_m2: value,
    paid_q25_m2: value * 0.75,
    value_is_paid: true,
    budget_eur,
  });
  return fee?.eur
    ? { ...got, max_purchase_price_eur: lessFee(got.max_purchase_price_eur, fee) }
    : got;
}

// Nature and water protection areas at the exact point, from the state environment agency
// of Baden-Württemberg. Only useful when the advert gives coordinates.
const LUBW = 'https://rips-gdi.lubw.baden-wuerttemberg.de/arcgis/rest/services/wms/';
export async function protectionAt(point, fetchImpl = fetchData) {
  const { latitude: la, longitude: lo } = point;
  const names = [];
  for (const service of ['GDI_Schutzgebiete_Natur', 'GDI_Schutzgebiete_Wasser']) {
    const query = new URLSearchParams({
      f: 'json',
      geometry: `${lo},${la}`,
      geometryType: 'esriGeometryPoint',
      sr: '4326',
      layers: 'all',
      tolerance: '4',
      mapExtent: `${lo - 0.004},${la - 0.003},${lo + 0.004},${la + 0.003}`,
      imageDisplay: '600,600,96',
      returnGeometry: 'false',
    });
    const response = await fetchImpl(`${LUBW}${service}/MapServer/identify?${query}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error(`Schutzgebiete: HTTP ${response.status}`);
    const body = await response.json();
    if (!Array.isArray(body.results)) throw Error('Schutzgebiete: unerwartete Antwort');
    names.push(...body.results.map((x) => x.layerName));
  }
  return [...new Set(names)];
}
