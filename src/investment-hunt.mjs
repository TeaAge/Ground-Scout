// One run: search, evaluate and rank concrete offers for a small budget and own labour.
import { STATES } from './core.mjs';
import {
  around,
  bidOutlook,
  courtFlatInput,
  courtLots,
  parseCourtLot,
  townTerm,
} from './court-flats.mjs';
import { evaluateAuctionGarage, garageRentLevel, groupAuctionGarages } from './auction-garages.mjs';
import { validate } from './finance.mjs';
import {
  evaluateFlat,
  parseFlatOffer,
  placeSearchURL,
  rentLevel,
  saleLevel,
} from './flat-deals.mjs';
import { postalLocation } from './geography.mjs';
import { DECISION_RULE } from './investment-models.mjs';
import {
  classifiedCards,
  classifiedOffer,
  classifiedURL,
  distanceKm,
  readPages,
} from './live-offers.mjs';
import { fetchPublic } from './network.mjs';
import {
  evaluateGarden,
  gardenLevel,
  leaseLevel,
  paidPrices,
  parseGarden,
  protectionAt,
  sizeFactor,
} from './garden-deals.mjs';
import { evaluateHouse, parseHouseOffer, searchHouses } from './house-deals.mjs';
import { evaluateOwnSolar, searchParts } from './own-solar.mjs';
import { evaluateRooftopSupply } from './rooftop-supply.mjs';
import { auctions } from './sources.mjs';

const STATE_CODES = Object.keys(STATES).filter((s) => s !== 'all');
export const HUNT_STRATEGIES = [
  'court_flats',
  'garden_land',
  'houses',
  'own_solar',
  'auction_garages',
  'flats',
  'rooftop_supply',
];
export const HUNT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    budget_eur: { type: 'number', minimum: 3000, maximum: 250000, default: 50000 },
    income_tax_percent: { type: 'number', minimum: 0, maximum: 60, default: 35 },
    strategies: {
      type: 'array',
      items: { type: 'string', enum: HUNT_STRATEGIES },
      default: HUNT_STRATEGIES,
    },
    states: {
      type: 'array',
      items: { type: 'string', enum: STATE_CODES },
      default: STATE_CODES,
      description: 'Bundesländer für Versteigerungen.',
    },
    own_consumption_kwh: {
      type: 'number',
      minimum: 0,
      maximum: 60000,
      default: 0,
      description: 'Haushaltsstrom ohne Wärmepumpe und E-Auto; 0 = vier typische Haushalte zeigen.',
    },
    heat_pump_kwh: { type: 'number', minimum: 0, maximum: 30000, default: 0 },
    car_kwh: { type: 'number', minimum: 0, maximum: 30000, default: 0 },
    eeg_approved: {
      type: 'boolean',
      default: false,
      description: 'EU-Genehmigung des EEG 2027 liegt vor.',
    },
    power_price_ct: {
      type: 'number',
      minimum: 5,
      maximum: 60,
      default: 30,
      description: 'Arbeitspreis des eigenen Stromtarifs ohne Grundpreis.',
    },
    garden_regions: {
      type: 'array',
      minItems: 1,
      maxItems: 5,
      items: {
        type: 'string',
        enum: ['stuttgart', 'karlsruhe', 'frankfurt', 'nuernberg', 'dresden'],
      },
      default: ['stuttgart'],
      description: 'Regionen für Garten- und Freizeitgrundstücke.',
    },
    house_terms: {
      type: 'array',
      minItems: 1,
      maxItems: 30,
      items: { type: 'string', minLength: 2, maxLength: 60 },
      default: [
        'handwerkerhaus',
        'renovierungsbedürftig',
        'fachwerkhaus',
        'reihenmittelhaus',
        'kleines-haus',
        'stadthaus',
        'haus-provisionsfrei',
        'charmantes-einfamilienhaus',
      ],
      description: 'Suchwörter für kleine Häuser.',
    },
    flat_terms: {
      type: 'array',
      items: { type: 'string', pattern: '^[a-z0-9-]{3,40}$' },
      maxItems: 12,
      default: ['kapitalanlage', 'vermietet', 'renovierungsbeduerftig', 'sanierungsbeduerftig'],
    },
    max_places: { type: 'integer', minimum: 1, maximum: 60, default: 24 },
    limit: { type: 'integer', minimum: 1, maximum: 50, default: 12 },
  },
};

const slug = (town) =>
  town
    .toLowerCase()
    .replaceAll('ä', 'ae')
    .replaceAll('ö', 'oe')
    .replaceAll('ü', 'ue')
    .replaceAll('ß', 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const placeId = (url) => /-(\d+)$/.exec(url || '')?.[1] ?? null;
const garagePage = (id) => `https://www.kleinanzeigen.de/s-garage-lagerraum/c197l${id}`;

// Place ids are only visible in advert links, so any housing advert of the town reveals them.
// Places with too few garage rents get a second round with more neighbouring places.
async function garageCards(groups, options) {
  const towns = new Map(groups.filter((g) => g.postcode && g.town).map((g) => [g.postcode, g]));
  const errors = [];
  const read = async (urls) => {
    const r = await readPages([...new Set(urls)], classifiedCards, options);
    errors.push(...r.errors);
    return r.pages.flatMap((p) => p.value);
  };
  const housing = [];
  const cards = [];
  const seen = new Set();
  const near = (postcode) => {
    const here = postalLocation(postcode);
    const list = [...housing, ...cards]
      .map((c) => ({
        id: placeId(c.url),
        km: c.location?.startsWith(postcode) ? 0 : distanceKm(here, c),
      }))
      .filter((c) => c.id && c.km != null && c.km <= 15)
      .sort((a, b) => a.km - b.km);
    return [...new Set(list.map((c) => c.id))];
  };
  const open = () => [...towns.keys()].filter((postcode) => !near(postcode).length);
  const search = (category, code) => (postcode) =>
    classifiedURL({ category, code, term: slug(towns.get(postcode).town) });
  housing.push(...(await read([...towns.keys()].map(search('wohnung-mieten', 203)))));
  housing.push(...(await read(open().map(search('haus-kaufen', 208)))));

  const readGarages = async (ids) => {
    const fresh = [...new Set(ids)].filter((id) => !seen.has(id));
    fresh.forEach((id) => seen.add(id));
    cards.push(...(await read(fresh.map(garagePage))));
  };
  await readGarages([...towns.keys()].flatMap((postcode) => near(postcode).slice(0, 2)));
  const isThin = (g) =>
    garageRentLevel(cards, { postcode: g.postcode, kind: g.kind }).evidence !== 'good';
  const thin = [...towns.values()].filter(isThin);
  housing.push(
    ...(await read(
      thin.flatMap((g) =>
        near(g.postcode)
          .slice(0, 2)
          .flatMap((id) => [
            `https://www.kleinanzeigen.de/s-wohnung-mieten/c203l${id}`,
            `https://www.kleinanzeigen.de/s-haus-kaufen/c208l${id}`,
          ]),
      ),
    )),
  );
  // Garage adverts name further places, so the circle widens once more where needed.
  await readGarages(thin.flatMap((g) => near(g.postcode).slice(0, 8)));
  await readGarages(thin.filter(isThin).flatMap((g) => near(g.postcode).slice(0, 12)));
  return { cards, errors };
}

async function huntGarages(p, ctx) {
  const settled = await Promise.allSettled(
    p.states.map((state) =>
      ctx.auctions(state, { zvg_obj_types: ['9', '10', '11', '12'], robots_policy: 'respect' }),
    ),
  );
  const errors = settled.flatMap((r, i) =>
    r.status === 'rejected'
      ? [{ url: `ZVG ${p.states[i]}`, error: String(r.reason?.message || r.reason).slice(0, 200) }]
      : [],
  );
  const rows = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value.items : []));
  const groups = groupAuctionGarages(rows, { maxValuationEur: p.budget_eur });
  // Cheap units first: rents hardly differ by a factor of ten, valuations do.
  const chosen = groups.sort((a, b) => a.valuation_eur - b.valuation_eur).slice(0, p.max_places);
  const { cards, errors: readErrors } = await garageCards(chosen, ctx.read);
  const candidates = chosen.map((g) => {
    const rent = garageRentLevel(cards, { postcode: g.postcode, kind: g.kind });
    const common = {
      strategy: 'auction_garages',
      title: `${g.units.length > 1 ? `${g.units.length} × ` : ''}${g.title}`,
      location: g.location,
      url: g.units[0].url,
      units: g.units,
      price_eur: g.valuation_eur,
      price_kind: 'Verkehrswert je Einheit, kein Kaufpreis',
      evidence: {
        rent,
        // Commercial auction services advertise the same unit at the court valuation.
        adverts: cards
          .filter(
            (c) =>
              c.price_eur === g.valuation_eur && g.postcode && c.location?.startsWith(g.postcode),
          )
          .map((c) => c.url)
          .slice(0, 3),
      },
    };
    if (!rent.planning_rent_eur)
      return {
        ...common,
        verdict: 'UNKNOWN',
        reasons: ['Keine vergleichbare Miete im Umkreis von 15 km.'],
      };
    const affordable = Math.max(
      1,
      Math.min(g.units.length, Math.floor(p.budget_eur / (g.valuation_eur * 1.15 + 600))),
    );
    const model = evaluateAuctionGarage({
      valuation_eur: g.valuation_eur,
      units: affordable,
      state: g.state,
      rent_eur_month: rent.planning_rent_eur,
      income_tax_percent: p.income_tax_percent,
      budget_eur: p.budget_eur,
    });
    const ratio = model.max_bid_pct_of_valuation;
    // Below half the valuation the court refuses the bid at the first date (§ 85a ZVG), and
    // below seven tenths a creditor may ask for refusal (§ 74a ZVG).
    const verdict = model.verdict === 'PASS' ? 'PASS' : ratio >= 50 ? 'BID_LIMIT' : 'REJECT';
    const reasons = model.reasons.map((x) => `Zum Verkehrswert: ${x}`);
    if (verdict === 'BID_LIMIT')
      reasons.push(
        `Nur bis ${model.max_bid_eur} € je Einheit bieten (${ratio} % des Verkehrswerts).`,
      );
    if (verdict === 'BID_LIMIT' && model.assumptions.units > 1)
      reasons.push(
        `Höchstgebot nach Zahl der Zuschläge: ${Object.entries(model.max_bid_by_units_eur)
          .map(([units, bid]) => `${units} → ${bid ? `${bid} €` : 'keines'}`)
          .join(', ')}.`,
      );
    if (verdict === 'BID_LIMIT' && ratio < 70)
      reasons.push(
        'Unter 70 % kann ein Gläubiger beim ersten Termin die Versagung beantragen (§ 74a ZVG).',
      );
    const need = model.required_rent_eur;
    if (need.at_valuation)
      reasons.push(
        `Zum vollen Verkehrswert sind ${need.at_valuation} € Miete nötig, bei 70 % noch ${need.at_70_pct} €; niedrigstes Angebot im Umkreis ${rent.lowest} €, dazu ${rent.wanted_ads} Gesuche.`,
      );
    const started = Number(/\/(\d{4})$/.exec(g.units[0].case_number || '')?.[1]);
    if (started && new Date().getFullYear() - started >= 4)
      reasons.push(
        `Verfahren seit ${started}: nach dem Grund fragen. Wurde früher schon ein Zuschlag wegen zu niedrigen Gebots versagt, gelten die Wertgrenzen nicht mehr.`,
      );
    if (rent.evidence !== 'good')
      reasons.push(`Mietbeleg schwach: ${rent.offers} Vergleichsangebote.`);
    return {
      ...common,
      verdict,
      reasons,
      max_price_eur: model.max_bid_eur,
      units_in_budget: affordable,
      model,
      checks: [
        'Verfahrensart klären: Bei einer Teilungsversteigerung können Rechte bestehen bleiben (§ 182 ZVG) und das Sonderkündigungsrecht entfällt (§ 183 ZVG).',
        'Gutachten und Teilungserklärung im Browser oder beim Gericht einsehen (robots.txt sperrt den automatischen Abruf).',
        'Zustand, Nutzung und Mietverträge; Hausgeld, Rücklage und beschlossene Sonderumlagen bei der Verwaltung erfragen.',
        'Testanzeige für die Garage schalten oder drei Vermieter am Ort anrufen: Die Miete entscheidet.',
      ],
    };
  });
  return { candidates, found: groups.length, errors: [...errors, ...readErrors] };
}

// Flats in forced sales: the court pays for the appraisal, the local offers test it.
async function huntCourtFlats(p, ctx) {
  const feed = await courtLots({ fetcher: ctx.read.fetcher, pauseMs: ctx.read.pauseMs });
  const soon = new Date(ctx.now + 14 * 86400000).toISOString().slice(0, 10);
  const all = feed.items.map(parseCourtLot);
  const lots = all
    .filter(
      (x) =>
        x.is_flat &&
        !x.blocked &&
        x.town &&
        p.states.includes(x.state) &&
        x.area_m2 >= 25 &&
        x.area_m2 <= 130 &&
        x.valuation_eur >= 10000 &&
        // At half the valuation the flat has to fit the budget.
        x.valuation_eur <= p.budget_eur * 1.9 &&
        x.auction_date >= soon,
    )
    .sort((a, b) => a.valuation_eur / a.area_m2 - b.valuation_eur / b.area_m2)
    .slice(0, p.max_places * 4);
  const rentURL = (x) =>
    classifiedURL({ category: 'wohnung-mieten', code: 203, term: townTerm(x.town) });
  const saleURL = (x) =>
    classifiedURL({ category: 'wohnung-kaufen', code: 196, term: townTerm(x.town) });
  const local = await readPages(
    [...new Set(lots.flatMap((x) => [rentURL(x), saleURL(x)]))],
    classifiedCards,
    ctx.read,
  );
  const page = new Map(local.pages.map((x) => [x.url, x.value]));
  const candidates = lots.map((x) => {
    const rent = rentLevel(around(page.get(rentURL(x)) || [], x), x.area_m2);
    const sale = saleLevel(around(page.get(saleURL(x)) || [], x), x.area_m2, {
      postcode: x.postcode,
    });
    const common = {
      strategy: 'court_flats',
      title: `${x.title}, ${x.area_m2} m², ${x.let_now ? 'vermietet' : 'nicht vermietet'}, Termin ${x.auction_date}`,
      location: x.location,
      url: x.url,
      price_eur: x.valuation_eur,
      price_kind: 'Verkehrswert',
      evidence: { local_rent: rent, local_sale: sale },
      offer: x,
    };
    if (!rent.reliable)
      return {
        ...common,
        verdict: 'UNKNOWN',
        reasons: ['Weniger als sechs vergleichbare Mietangebote am Ort.'],
      };
    const input = courtFlatInput(x, rent, sale, p);
    const model = evaluateFlat(input);
    const max = model.max_purchase_price_eur;
    const outlook = bidOutlook(x, max);
    const verdict = model.verdict === 'PASS' ? 'PASS' : outlook.realistic ? 'BID_LIMIT' : 'REJECT';
    if (max && verdict === 'BID_LIMIT') {
      const at = evaluateFlat({ ...input, price_eur: max });
      model.at_max_bid = { base: at.base, stress: at.stress };
    }
    const court = Math.round(x.valuation_eur / x.area_m2);
    return {
      ...common,
      verdict,
      max_price_eur: max,
      model,
      reasons: [
        ...(max
          ? [`Höchstgebot ${max} € = ${outlook.pct} % des Verkehrswerts. ${outlook.note}`]
          : [outlook.note]),
        ...model.reasons.map((r) => `Zum Verkehrswert: ${r}`),
        `Verkehrswert ${court} €/m²; Angebote am Ort: unteres Viertel ${sale.q25 ?? '–'} €/m² (${sale.offers}), Kaltmiete ${rent.q25} €/m² (${rent.offers}).`,
        ...(x.let_now
          ? [`Vertragsmiete laut Gutachten ${x.rent_eur_month ?? 'nicht genannt'} €.`]
          : [
              `Eingeplant: ${input.renovation_eur_m2} €/m² Renovierung und ${model.diy_hours} Stunden Eigenarbeit bis zum Ende der Haltedauer.`,
            ]),
        ...(x.inspected ? [] : ['Der Gutachter war laut Datenquelle nicht in der Wohnung.']),
        ...(sale.reliable && sale.q25 > court * 2.5
          ? ['Angebote liegen weit über dem Verkehrswert: nach dem Grund für den Abschlag suchen.']
          : []),
        ...x.hazards.map((h) => h.note),
      ],
      checks: [
        `Gutachten zu ${x.case_number} (${x.court}) auf der Objektseite im Browser öffnen: Mängel, Rechte in Abteilung II, bestehen bleibende Rechte, Nutzung.`,
        'Hausgeld, Rücklage, beschlossene Sonderumlagen und Rückstände bei der Hausverwaltung erfragen.',
        'Haus von außen, Treppenhaus und Keller ansehen; mit einem Bewohner sprechen.',
        'Bewohnt? Räumung kostet Zeit und Geld; der Zuschlag ist ein Räumungstitel, nicht gegen Mieter.',
        'Sicherheitsleistung (10 %) vorab überweisen; Termin am Vortag beim Gericht bestätigen lassen.',
      ],
    };
  });
  return {
    candidates,
    found: all.filter((x) => x.is_flat).length,
    errors: [...feed.errors, ...local.errors],
  };
}

async function huntFlats(p, ctx) {
  const lists = await readPages(
    p.flat_terms.flatMap((term) =>
      [1, 2].map((page) => classifiedURL({ category: 'wohnung-kaufen', code: 196, term, page })),
    ),
    classifiedCards,
    ctx.read,
  );
  const cards = [...new Map(lists.pages.flatMap((x) => x.value).map((c) => [c.id, c])).values()]
    .filter((c) => c.price_eur >= 5000 && c.price_eur <= p.budget_eur)
    .filter((c) => !/gesuch|\bsuche\b|ankauf|versteiger|salon|ablöse|inventar/i.test(c.text))
    .sort((a, b) => a.price_eur / (a.area_m2 || 40) - b.price_eur / (b.area_m2 || 40))
    .slice(0, p.max_places * 2);
  const details = await readPages(
    cards.map((c) => c.url),
    classifiedOffer,
    ctx.read,
  );
  const offers = details.pages
    .flatMap((x) => (x.value ? [parseFlatOffer(x.value)] : []))
    .filter((x) => x.area_m2 >= 18 && !x.blockers.length && !x.unavailable && x.use !== 'unknown')
    .slice(0, p.max_places);
  const buyPage = (url) => placeSearchURL(url, { category: 'wohnung-kaufen', code: 196 });
  const local = await readPages(
    [
      ...new Set(
        offers.flatMap((x) => [
          placeSearchURL(x.url),
          ...(x.use === 'vacant' ? [buyPage(x.url)] : []),
        ]),
      ),
    ].filter(Boolean),
    classifiedCards,
    ctx.read,
  );
  const page = new Map(local.pages.map((x) => [x.url, x.value]));
  const candidates = offers.map((x) => {
    const rent = rentLevel(page.get(placeSearchURL(x.url)) || [], x.area_m2);
    const sale = saleLevel(page.get(buyPage(x.url)) || [], x.area_m2, {
      exclude: x.url,
      postcode: x.location?.slice(0, 5),
    });
    const common = {
      strategy: 'flats',
      title: x.title,
      location: x.location,
      url: x.url,
      price_eur: x.price_eur,
      price_kind: 'Angebotspreis',
      evidence: { rent, sale },
      offer: x,
    };
    if (!rent.reliable)
      return {
        ...common,
        verdict: 'UNKNOWN',
        reasons: ['Weniger als sechs vergleichbare Mietangebote am Ort.'],
      };
    const heavy = x.renovation_level === 'heavy';
    const model = evaluateFlat({
      price_eur: x.price_eur,
      area_m2: x.area_m2,
      state: x.state || 'unknown',
      market_rent_eur_m2: Math.round(rent.q25 * 95) / 100,
      current_rent_eur_month: x.rent_eur_month || 0,
      sale_comp_eur_m2: sale.reliable ? sale.q25 : 0,
      broker_eur: x.broker_eur,
      income_tax_percent: p.income_tax_percent,
      budget_eur: p.budget_eur,
      ...(heavy ? { renovation_eur_m2: 250, diy_hours_m2: 6, renovation_months: 8 } : {}),
      ...(x.owner_cost_eur_month ? { owner_cost_eur_month: x.owner_cost_eur_month } : {}),
    });
    return {
      ...common,
      verdict: model.verdict,
      reasons: [...model.reasons, ...x.issues],
      max_price_eur: model.max_purchase_price_eur,
      model,
      checks: [
        'Drei Jahresabrechnungen, Wirtschaftsplan, Rücklage und Protokolle der Eigentümerversammlung.',
        'Mietvertrag und Zahlungseingänge; Besichtigung mit Fotos des Gemeinschaftseigentums.',
      ],
    };
  });
  return {
    candidates,
    found: cards.length,
    errors: [...lists.errors, ...details.errors, ...local.errors],
  };
}

// Regions where garden plots have a real market; the code is the state's place code.
export const GARDEN_REGIONS = {
  stuttgart: {
    path: 'baden-wuerttemberg',
    code: 7970,
    latitude: 48.79,
    longitude: 9.24,
    places: [
      'stuttgart',
      ...['uhlbach', 'rohracker', 'hedelfingen', 'wangen', 'untertürkheim', 'bad-cannstatt'],
      ...['feuerbach', 'weilimdorf', 'stammheim', 'zuffenhausen', 'gablenberg', 'botnang'],
      ...['degerloch', 'plieningen', 'möhringen', 'vaihingen'],
      ...['esslingen', 'fellbach', 'remstal', 'ludwigsburg'],
    ],
  },
  karlsruhe: {
    path: 'baden-wuerttemberg',
    code: 7970,
    latitude: 48.95,
    longitude: 8.55,
    places: ['karlsruhe', 'pforzheim', 'ettlingen', 'bruchsal'],
  },
  frankfurt: {
    path: 'hessen',
    code: 4279,
    latitude: 50.11,
    longitude: 8.6,
    places: ['frankfurt', 'wiesbaden', 'hofheim', 'hanau', 'bad-vilbel'],
  },
  nuernberg: {
    path: 'bayern',
    code: 5510,
    latitude: 49.47,
    longitude: 11.05,
    places: ['nürnberg', 'fürth', 'erlangen', 'schwabach'],
  },
  dresden: {
    path: 'sachsen',
    code: 3799,
    latitude: 51.05,
    longitude: 13.72,
    places: ['dresden', 'radebeul', 'pirna', 'freital'],
  },
};
const GARDEN_TERMS = [
  'gartengrundstück',
  'freizeitgrundstück',
  'streuobstwiese',
  'baumwiese',
  'garten-pacht',
  'garten-verpachten',
];

async function huntGardens(p, ctx) {
  const errors = [];
  const candidates = [];
  let found = 0;
  for (const name of p.garden_regions) {
    const region = GARDEN_REGIONS[name];
    const base = 'https://www.kleinanzeigen.de/s-grundstuecke-garten/';
    const urls = [
      ...GARDEN_TERMS.flatMap((t) =>
        [1, 2, 3].map(
          (page) =>
            `${base}${region.path}/${page > 1 ? `seite:${page}/` : ''}${encodeURIComponent(t)}/k0c207l${region.code}`,
        ),
      ),
      ...region.places.flatMap((place) =>
        ['garten', 'gartengrundstück'].map(
          (t) => `${base}${encodeURIComponent(`${place}-${t}`)}/k0c207`,
        ),
      ),
    ];
    const lists = await readPages(urls, classifiedCards, ctx.read);
    const cards = [...new Map(lists.pages.flatMap((x) => x.value).map((c) => [c.id, c])).values()]
      .filter((c) => c.latitude != null && distanceKm(region, c) <= 32)
      .sort((a, b) => distanceKm(region, a) - distanceKm(region, b))
      .slice(0, 260);
    const details = await readPages(
      cards.map((c) => c.url),
      classifiedOffer,
      ctx.read,
    );
    errors.push(...lists.errors, ...details.errors);
    const byUrl = new Map(cards.map((c) => [c.url, c]));
    const gardens = details.pages.flatMap(({ url, value }) => {
      const card = byUrl.get(url);
      return value && !value.unavailable
        ? [
            parseGarden({
              ...value,
              id: card.id,
              area_m2: card.area_m2,
              location: card.location,
              latitude: card.latitude,
              longitude: card.longitude,
            }),
          ]
        : [];
    });
    const offers = gardens.filter(
      (g) =>
        g.kind === 'sale' &&
        g.is_land &&
        !g.per_unit_price &&
        !g.blockers.length &&
        g.price_eur >= 2500 &&
        g.price_eur <= p.budget_eur * 0.9 &&
        g.area_m2 >= 500,
    );
    found += offers.length;
    for (const x of offers) {
      const value = gardenLevel(gardens, x);
      const lease = leaseLevel(gardens, x);
      const paid = paidPrices(x.location, { meadow: x.meadow });
      if (!paid && !value.plain.reliable) continue;
      const improvable = x.hut_allowed && !x.hut_forbidden;
      // Paid prices beat asking prices. The official value of the plot itself comes first,
      // but never above the median, and the comparables may only lower the result.
      const size = sizeFactor(x.area_m2);
      const plain = paid
        ? Math.min(
            paid.q25 * size,
            x.official_value_m2 ?? Infinity,
            value.plain.reliable ? value.plain.median : Infinity,
          )
        : Math.min(value.plain.q25, x.official_value_m2 ?? Infinity);
      const model = evaluateGarden({
        price_eur: x.price_eur,
        area_m2: x.area_m2,
        plain_value_m2: plain,
        paid_q25_m2: paid ? paid.q25 * size : 0,
        value_is_paid: Boolean(paid),
        structures: x.structures,
        improved_value_m2: improvable && value.improved.reliable ? value.improved.q25 : 0,
        rent_eur_year:
          (improvable || x.structures) && lease.hut.reliable
            ? lease.hut.q25 * 0.9 * x.let_in_parts
            : 0,
        rent_plain_eur_year: lease.plain.reliable ? lease.plain.q25 * 0.9 : 0,
        income_tax_percent: p.income_tax_percent,
        budget_eur: p.budget_eur,
      });
      let protectedAreas = null;
      if (x.exact && region.path === 'baden-wuerttemberg')
        try {
          protectedAreas = await protectionAt(x.exact);
        } catch (error) {
          errors.push({ url: x.url, error: error.message });
        }
      const reasons = [...model.reasons];
      const doubts = [
        x.hut_forbidden && 'Hütte oder Zaun verboten: kleiner Käuferkreis.',
        x.protected && 'Schutzgebiet in der Anzeige genannt.',
        protectedAreas?.length && `Schutzgebiet am Punkt: ${protectedAreas.join(', ')}.`,
        !paid &&
          !x.official_value_m2 &&
          'Nur mit Angebotspreisen verglichen, tatsächliche Kaufpreise fehlen.',
      ].filter(Boolean);
      const cleared = model.if_huts_confirmed;
      const ceiling = cleared?.max_purchase_price_eur ?? model.max_purchase_price_eur;
      let verdict = model.verdict;
      if (verdict === 'PASS' && !paid) verdict = 'MARGINAL';
      if (paid && verdict !== 'PASS') {
        if (cleared?.verdict === 'PASS') verdict = 'AFTER_APPROVAL';
        else if (x.negotiable && ceiling >= x.price_eur * 0.85) verdict = 'BID_LIMIT';
      }
      if (verdict === 'BID_LIMIT') {
        const at = evaluateGarden({
          ...model.assumptions,
          price_eur: ceiling,
          ...(cleared ? { structures: 0, huts_confirmed: true } : {}),
        });
        model.at_max_bid = { base: at.base, stress: at.stress, best_plan: at.best_plan };
        reasons.length = 0;
        reasons.push(
          `Lohnt nur bis ${ceiling} €: dann Basis-IRR ${at.base.irr_after_labour_pct} %, im schlechten Fall ${at.stress.irr_after_labour_pct} %, Kapital ${at.base.capital_eur} €.`,
        );
      }
      if (cleared)
        reasons.push(
          `Hütten laut Bauakte zulässig: höchstens ${cleared.max_purchase_price_eur ?? 0} €. Ohne Nachweis höchstens ${model.max_purchase_price_eur ?? 0} €.`,
        );
      reasons.push(...doubts);
      const own = Math.round((x.price_eur / x.area_m2) * 10) / 10;
      reasons.push(
        paid
          ? `${own} €/m² gegen ${paid.q25}/${paid.median}/${paid.q75} €/m² tatsächlich gezahlt (${paid.use}, ${paid.sales ? `${paid.sales} Verkäufe ` : ''}${paid.year}, ${paid.area}).`
          : `${own} €/m² gegen ${Math.round(value.plain.q25 * 10) / 10} €/m² im unteren Viertel von ${value.plain.offers} Angeboten im Umkreis von ${value.plain.radius_km} km.`,
      );
      candidates.push({
        strategy: 'garden_land',
        title: x.title,
        location: x.location,
        url: x.url,
        price_eur: x.price_eur,
        price_kind: 'Angebotspreis',
        verdict,
        reasons,
        max_price_eur: ceiling,
        evidence: { paid, value, lease, protected_areas: protectedAreas },
        offer: x,
        model,
        checks: [
          'Vor Ort: Zufahrt, Hang, Grenzen, Bewuchs, Müll, Nachbarn. Vorher keine Zusage.',
          x.structures
            ? 'Baurechtsamt: Bauakte zu jeder Hütte einsehen. Ohne Genehmigung oder nachgewiesenen Bestandsschutz nur zum Preis ohne Hütten abzüglich Abbruch kaufen.'
            : 'Baurechtsamt schriftlich fragen, ob Hütte und Zaun erlaubt sind.',
          'Untere Naturschutzbehörde: Schutzgebiet, Biotop, Streuobst. Gemeinde: Vorkaufsrecht.',
          'Bodenrichtwert im amtlichen Portal BORIS nachsehen.',
          'Grundbuch: Wegerecht, Leitungen, Pachtvertrag, Alleineigentum.',
          'Vor dem Kauf eine Pacht-Testanzeige schalten und ernsthafte Anfragen zählen.',
        ],
      });
    }
  }
  const order = { PASS: 0, AFTER_APPROVAL: 1, BID_LIMIT: 2, MARGINAL: 3, REJECT: 4 };
  candidates.sort(
    (a, b) =>
      order[a.verdict] - order[b.verdict] ||
      Number(b.evidence.paid != null) - Number(a.evidence.paid != null) ||
      b.model.safety_margin_pct - a.model.safety_margin_pct,
  );
  return { candidates: candidates.slice(0, p.max_places), found, errors };
}

async function huntHouses(p, ctx) {
  const lists = await readPages(
    p.house_terms.flatMap((term) =>
      [1, 2, 3].map((page) =>
        classifiedURL({ category: 'haus-kaufen', code: 208, term: encodeURIComponent(term), page }),
      ),
    ),
    classifiedCards,
    ctx.read,
  );
  // Above this price even a half financed house does not fit the budget.
  const limit = p.budget_eur * 1.3;
  const cards = [...new Map(lists.pages.flatMap((x) => x.value).map((c) => [c.id, c])).values()]
    .filter(
      (c) => c.price_eur >= 12000 && c.price_eur <= limit && c.area_m2 >= 45 && c.area_m2 <= 200,
    )
    .filter(
      (c) =>
        !/gesuch|\bsuche\b|ankauf|versteiger|mobilheim|tiny|container|bausatz|fertighaus|ferienhaus|wochenend|camping|gartenhaus|laube|ausbauhaus|erbbau|erbpacht/i.test(
          c.text,
        ),
    )
    .sort((a, b) => a.price_eur / a.area_m2 - b.price_eur / b.area_m2)
    .slice(0, p.max_places * 2);
  const details = await readPages(
    cards.map((c) => c.url),
    classifiedOffer,
    ctx.read,
  );
  const houses = details.pages
    .flatMap((x) => (x.value?.price_eur ? [parseHouseOffer(x.value)] : []))
    .filter((x) => x.area_m2 >= 45 && !x.unavailable && !x.blockers.length)
    .slice(0, p.max_places);
  const { levels, errors } = await searchHouses(houses, ctx.read);
  const candidates = levels.map(({ offer: x, rent, sale }) => {
    const common = {
      strategy: 'houses',
      title: x.title,
      location: x.location,
      url: x.url,
      price_eur: x.price_eur,
      price_kind: 'Angebotspreis',
      evidence: { rent, sale },
      offer: x,
    };
    if (!rent.reliable || (x.is_let && !x.rent_eur_month))
      return {
        ...common,
        verdict: 'UNKNOWN',
        reasons: [
          rent.reliable
            ? 'Vermietet, aber die Miete steht nicht in der Anzeige.'
            : 'Zu wenige Vergleichsmieten.',
        ],
      };
    const options = { income_tax_percent: p.income_tax_percent, budget_eur: p.budget_eur };
    const cash = evaluateHouse(x, rent, sale, options);
    // A loan may close a gap in the budget, but never hides a weak bad case.
    const financed =
      cash.stress.capital_eur > p.budget_eur && cash.stress.irr_after_labour_pct >= 2
        ? evaluateHouse(x, rent, sale, {
            ...options,
            loan_pct: 50,
            interest_pct: 5,
            repayment_pct: 4,
            reserve_eur: 3000,
          })
        : null;
    const model = financed && financed.stress.irr_after_labour_pct >= 0 ? financed : cash;
    return {
      ...common,
      verdict: model.verdict,
      reasons: [
        ...model.reasons,
        `Miete ${Math.round(rent.q25 * 0.95 * x.area_m2)} € im Monat angesetzt (${rent.offers} Vergleiche${rent.scope === 'region' ? ' aus dem Umkreis' : ' im Ort'}).`,
        ...(model === financed
          ? [
              `Mit 50 % Darlehen gerechnet; bar wären es ${cash.base.irr_after_labour_pct} % und ${cash.stress.irr_after_labour_pct} % im schlechten Fall bei ${Math.round(cash.base.capital_eur)} €.`,
            ]
          : []),
        ...(x.heating === 'central'
          ? []
          : ['Keine Zentralheizung erkennbar: Einbau ist eingerechnet.']),
        ...(x.listed ? ['Denkmalschutz: Arbeiten brauchen eine Genehmigung.'] : []),
      ],
      max_price_eur: model.max_purchase_price_eur,
      model,
      checks: [
        'Besichtigung mit Bausachverständigem: Dach, Balken, Feuchte, Leitungen, Heizung. Vorher kein Gebot.',
        'Grundbuch, Baulasten, genehmigte Wohnfläche und bei Denkmälern die Auflagen der Behörde.',
        'Frühere Miete durch Vertrag oder Kontoauszug belegen lassen; Testanzeige zur Miete schalten.',
        'Wohngebäude- und Elementarversicherung vor dem Notartermin anfragen.',
      ],
    };
  });
  return {
    candidates,
    found: cards.length,
    errors: [...lists.errors, ...details.errors, ...errors],
  };
}

async function huntOwnSolar(p, ctx) {
  const { parts, errors } = await searchParts(ctx.read);
  const prices = {
    ...(parts.module.reliable ? { module_eur_kwp: parts.module.median_eur } : {}),
    ...(parts.inverter.reliable ? { inverter_eur_kw: parts.inverter.median_eur } : {}),
    ...(parts.battery.reliable ? { battery_eur_kwh: parts.battery.median_eur } : {}),
  };
  const own = p.own_consumption_kwh;
  const homes = own
    ? [['eigener Verbrauch', own + p.heat_pump_kwh + p.car_kwh, p.heat_pump_kwh, p.car_kwh]]
    : [
        ['Haushalt', 4500, 0, 0],
        ['Haushalt mit E-Auto', 7000, 0, 2500],
        ['Haushalt mit Wärmepumpe', 9500, 5000, 0],
        ['Haushalt mit Wärmepumpe und E-Auto', 12000, 5000, 2500],
      ];
  const candidates = homes.map(([label, consumption, heatPump, car]) => {
    const model = evaluateOwnSolar({
      consumption_kwh: consumption,
      heat_pump_kwh: heatPump,
      car_kwh: car,
      price_ct: p.power_price_ct,
      eeg_approved: p.eeg_approved,
      budget_eur: p.budget_eur,
      ...prices,
    });
    return {
      strategy: 'own_solar',
      title: `Solaranlage in Eigenleistung: ${label}, ${consumption} kWh`,
      location: 'eigenes Dach',
      url: parts.module.examples[0]?.url ?? 'https://www.kleinanzeigen.de/s-solarmodule/k0',
      price_eur: model.base.capital_eur,
      price_kind: 'Gesamtkosten in Eigenleistung',
      verdict: model.verdict,
      reasons: [
        ...model.reasons,
        `Beste Größe: ${model.kwp} kWp mit ${model.battery_kwh} kWh Speicher, ${p.power_price_ct} ct Arbeitspreis.`,
        model.required_price_ct
          ? `Besteht die Regel ab ${model.required_price_ct} ct Arbeitspreis (nur der Preis je kWh, ohne Grundpreis).`
          : 'Besteht die Regel bei keinem realistischen Strompreis.',
        `Ohne jede Einspeisevergütung: ${model.without_feed_in.profit_eur} € Ergebnis über 20 Jahre.`,
      ],
      model,
      evidence: { parts },
      checks: [
        'Stromrechnung: Jahresverbrauch und Arbeitspreis eintragen (--consumption, --heat-pump, --car, --price).',
        'Vor dem Teilekauf: Elektrofachbetrieb finden, der eine selbst montierte Anlage anschließt und anmeldet; Zählerschrank prüfen lassen.',
        'EU-Genehmigung des EEG 2027 abwarten; vorher ist die Vergütung nicht gesichert.',
        'Dach: Tragfähigkeit, Alter der Eindeckung, kein Asbest, Verschattung; Zusage des Netzbetreibers.',
      ],
    };
  });
  return {
    candidates,
    found: parts.module.offers + parts.inverter.offers + parts.battery.offers,
    errors,
  };
}

// No advert states the occupier's consumption, so this strategy yields a threshold, not an offer.
function rooftopThresholds(p) {
  return [20000, 30000, 45000, 60000].flatMap((consumption) =>
    [19, 22, 25].map((price) => {
      const [m] = [19.8, 29.9]
        .map((kwp) =>
          evaluateRooftopSupply({
            kwp,
            battery_kwh: 14,
            inverter_eur: kwp * 130,
            electrician_eur: kwp > 20 ? 6000 : 4500,
            opex_eur_year: 500,
            consumption_kwh: consumption,
            profile: 'commerce',
            supply_price_ct: price,
            feed_in_ct: 0,
            budget_eur: p.budget_eur,
          }),
        )
        .sort(
          (a, b) =>
            RANK[a.verdict] - RANK[b.verdict] ||
            (b.stress.irr_after_labour_pct ?? -99) - (a.stress.irr_after_labour_pct ?? -99),
        );
      return {
        consumption_kwh: consumption,
        supply_price_ct: price,
        kwp: m.assumptions.kwp,
        verdict: m.verdict,
        base_irr_pct: m.base.irr_after_labour_pct,
        stress_irr_pct: m.stress.irr_after_labour_pct,
        expected_irr_pct: m.expected_with_customer_exit.irr_after_labour_pct,
        customer_leaves_profit_eur: m.customer_leaves_after_5_years.profit_eur,
        capital_eur: m.base.capital_eur,
      };
    }),
  );
}

const RANK = { PASS: 0, AFTER_APPROVAL: 0.5, BID_LIMIT: 1, MARGINAL: 2, REJECT: 3, UNKNOWN: 4 };
export async function huntInvestments(
  input = {},
  {
    fetcher = fetchPublic,
    auctionSearch = auctions,
    pauseMs = 250,
    workers = 4,
    now = Date.now(),
  } = {},
) {
  const p = validate(HUNT_SCHEMA, input);
  const ctx = { now, auctions: auctionSearch, read: { fetcher, workers, pauseMs } };
  const jobs = {
    court_flats: huntCourtFlats,
    garden_land: huntGardens,
    houses: huntHouses,
    own_solar: huntOwnSolar,
    auction_garages: huntGarages,
    flats: huntFlats,
  };
  const names = Object.keys(jobs).filter((s) => p.strategies.includes(s));
  const results = await Promise.all(names.map((s) => jobs[s](p, ctx)));
  const candidates = results
    .flatMap((r) => r.candidates)
    .sort(
      (a, b) =>
        RANK[a.verdict] - RANK[b.verdict] ||
        (b.model?.base.irr_after_labour_pct ?? -99) - (a.model?.base.irr_after_labour_pct ?? -99),
    );
  const count = (v) => candidates.filter((c) => c.verdict === v).length;
  return {
    status: 'ok',
    investment_ready: false,
    decision_rule: DECISION_RULE.text,
    summary: {
      pass: count('PASS'),
      after_approval: count('AFTER_APPROVAL'),
      bid_limit: count('BID_LIMIT'),
      marginal: count('MARGINAL'),
      reject: count('REJECT'),
      unknown: count('UNKNOWN'),
    },
    searched: Object.fromEntries(
      names.map((s, i) => [
        s,
        {
          found: results[i].found,
          evaluated: results[i].candidates.length,
          errors: results[i].errors.length,
        },
      ]),
    ),
    candidates: candidates.slice(0, p.limit),
    ...(p.strategies.includes('rooftop_supply')
      ? { rooftop_thresholds: rooftopThresholds(p) }
      : {}),
    errors: results.flatMap((r) => r.errors).slice(0, 20),
    limits: [
      'Szenariorechnung mit Annahmen, keine Anlage- oder Steuerberatung.',
      'Angebotsmieten und Angebotspreise sind keine Abschlüsse.',
      'Bei Versteigerungen ist der Zuschlagspreis offen; maßgeblich ist das Höchstgebot.',
    ],
  };
}

const eur = (x) => (x == null ? '–' : `${Math.round(x).toLocaleString('de-DE')} €`);
// Without a positive total there is no internal rate of return.
const loss = (x) => (x == null ? 'Verlust' : pct(x));
const pct = (x) => (x == null ? '–' : `${String(x).replace('.', ',')} %`);
const LABEL = {
  PASS: 'besteht',
  AFTER_APPROVAL: 'besteht nach EU-Genehmigung',
  BID_LIMIT: 'nur bis Höchstgebot',
  MARGINAL: 'knapp',
  REJECT: 'abgelehnt',
  UNKNOWN: 'nicht prüfbar',
};
const labelOf = (c) =>
  c.strategy === 'garden_land' && c.model.if_huts_confirmed && RANK[c.verdict] <= 1
    ? `${c.verdict === 'BID_LIMIT' ? 'nur bis Höchstpreis und ' : ''}nur mit genehmigten Hütten`
    : LABEL[c.verdict];
const cell = (x) => String(x ?? '–').replace(/[|\r\n]+/g, ' ');

export function huntMarkdown(r) {
  const lines = [
    '# Investitionssuche',
    '',
    `Regel: ${r.decision_rule}`,
    '',
    '| Urteil | Objekt | Ort | Preis oder Verkehrswert | Höchstpreis oder nötiger Strompreis | Basis-IRR | Stress-IRR | Kapital | gerechnet zum |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const c of r.candidates) {
    // A limited bid is shown at that bid; the figures at the valuation would mislead.
    const limited = c.verdict === 'BID_LIMIT' && c.model.at_max_bid;
    const m = limited || c.model;
    lines.push(
      `| ${labelOf(c)} | [${cell(c.title).replace(/[[\]]/g, '').slice(0, 75)}](${c.url}) | ${cell(c.location)} | ${eur(c.price_eur)} | ${c.model?.required_price_ct ? `ab ${c.model.required_price_ct.toLocaleString('de-DE')} ct` : eur(c.max_price_eur)} | ${pct(m?.base.irr_after_labour_pct)} | ${m ? loss(m.stress.irr_after_labour_pct) : '–'} | ${eur(m?.base.capital_eur)} | ${limited ? 'Höchstpreis' : c.price_kind.split(' ')[0]} |`,
    );
  }
  const best = r.candidates.filter((c) => RANK[c.verdict] <= 1);
  if (!best.length)
    lines.push('', 'Kein Angebot besteht die Regel oder lohnt ein begrenztes Gebot.');
  for (const c of best) {
    lines.push('', `## ${cell(c.title)}, ${cell(c.location)}`, '');
    for (const x of c.reasons) lines.push(`- ${cell(x)}`);
    if (c.evidence.rent?.planning_rent_eur)
      lines.push(
        `- Planmiete ${eur(c.evidence.rent.planning_rent_eur)} im Monat aus ${c.evidence.rent.offers} Angeboten: ${c.evidence.rent.comparables.map((x) => `${eur(x.rent_eur)} (${cell(x.location)}${x.km ? `, rund ${Math.round(x.km)} km` : ', gleiche Postleitzahl'})`).join('; ')}`,
      );
    if (c.evidence.parts)
      for (const [name, part] of Object.entries(c.evidence.parts))
        lines.push(
          `- ${{ module: 'Module', inverter: 'Hybridwechselrichter', battery: 'Speicher' }[name]}: Median ${eur(part.median_eur)} je ${{ module: 'kWp', inverter: 'kW', battery: 'kWh' }[name]} aus ${part.offers} Angeboten, z. B. ${part.examples.map((x) => `[${cell(x.title).replace(/[[\]]/g, '').slice(0, 45)}](${x.url}) ${eur(x.price_eur)}`).join('; ')}`,
        );
    if (c.evidence.adverts?.length)
      lines.push(`- Anzeigen zum Objekt: ${c.evidence.adverts.join(' , ')}`);
    if (c.evidence.paid)
      lines.push(`- Bezahlte Preise aus dem [amtlichen Marktbericht](${c.evidence.paid.source}).`);
    if (c.evidence.protected_areas)
      lines.push(
        `- Schutzgebiete am genannten Punkt: ${c.evidence.protected_areas.join(', ') || 'keine kartiert'}.`,
      );
    if (c.evidence.lease?.hut.offers)
      lines.push(
        `- Pachtangebote mit Hütte im Umkreis: ${c.evidence.lease.hut.comparables.map((x) => `[${eur(x.rent_eur_year)} im Jahr, ${Math.round(x.area_m2)} m²](${x.url})`).join('; ')}`,
      );
    if (c.units)
      lines.push(
        `- Termine: ${c.units.map((u) => `${u.case_number} am ${u.auction_date}`).join('; ')}`,
      );
    lines.push(
      '',
      'Vor dem Gebot oder Kauf prüfen:',
      '',
      ...(c.checks || []).map((x) => `- [ ] ${x}`),
    );
  }
  if (r.rooftop_thresholds) {
    lines.push(
      '',
      '## Dachanlage mit 14 kWh Speicher und Stromverkauf an einen Betrieb, ohne EEG-Vergütung gerechnet',
      '',
      'Kein konkretes Angebot, sondern die Schwelle, ab der sich ein Betrieb mit passendem Dach lohnt.',
      '',
      '| Jahresverbrauch | Preis netto | Anlage | Urteil | Basis-IRR | Stress-IRR | mit 5 % Kundenausfall im Jahr | Ergebnis, wenn der Kunde nach 5 Jahren geht | Kapital |',
      '|---|---|---|---|---|---|---|---|---|',
    );
    for (const x of r.rooftop_thresholds)
      lines.push(
        `| ${x.consumption_kwh.toLocaleString('de-DE')} kWh | ${x.supply_price_ct} ct | ${x.kwp.toLocaleString('de-DE')} kWp | ${LABEL[x.verdict]} | ${pct(x.base_irr_pct)} | ${loss(x.stress_irr_pct)} | ${loss(x.expected_irr_pct)} | ${eur(x.customer_leaves_profit_eur)} | ${eur(x.capital_eur)} |`,
      );
  }
  lines.push('', ...r.limits.map((x) => `- ${x}`));
  if (r.errors.length) lines.push(`- ${r.errors.length} Quellen waren nicht lesbar.`);
  return `${lines.join('\n')}\n`;
}
