// One run: search, evaluate and rank concrete offers for a small budget and own labour.
import {
  cadastreLot,
  centre,
  closedNote,
  lotPoint,
  pictureURL,
  protectedAreas,
} from './cadastre.mjs';
import { STATES, clean } from './core.mjs';
import {
  around,
  bidOutlook,
  courtFlatInput,
  courtLots,
  parseCourtLot,
  townTerm,
} from './court-flats.mjs';
import { appraisalsFor, caseKey } from './appraisals.mjs';
import {
  cheapPlots,
  evaluatePlot,
  notForBuilding,
  officialLandValue,
  parsePlotLot,
  permitNote,
  plotFaults,
  plotPriceLevel,
} from './court-plots.mjs';
import {
  PAID_FARMLAND,
  PERMIT_FREE_M2,
  SOLD_PLOTS,
  brandenburgValue,
  cataloguePages,
  evaluateLand,
  farmlandValue,
  neededValue,
  saxonyValue,
  joinLots,
  landKind,
  landListURL,
  monumentAt,
  parseCatalogue,
  parseLandList,
  premiumPct,
  leaseDeal,
  leaseLines,
} from './auction-land.mjs';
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
  officialGarden,
  leaseLevel,
  paidPrices,
  parseGarden,
  protectionAt,
  sizeFactor,
} from './garden-deals.mjs';
import { nearMissLines } from './near-miss.mjs';
import { plotWarnings, valueJump } from './plot-warnings.mjs';
import { gardenFacts } from './garden-finder.mjs';
import { evaluateHouse, parseHouseOffer, searchHouses } from './house-deals.mjs';
import { feeOf, lessFee } from './commission.mjs';
import { evaluateOwnSolar, searchParts } from './own-solar.mjs';
import {
  BANK_SOURCES,
  INSURED_RULE,
  confirmOffers,
  parseBonusCheck,
  parseBonuses,
  parseFixed,
  parseSavings,
  parseSavingsCheck,
  planBankYear,
} from './bank-offers.mjs';
import {
  PASSIVE_RULE,
  PENSION_LAW,
  PENSION_PROVIDERS,
  evaluatePension,
  pensionProviders,
} from './pension-depot.mjs';
import { evaluateRooftopSupply } from './rooftop-supply.mjs';
import { auctions } from './sources.mjs';

const STATE_CODES = Object.keys(STATES).filter((s) => s !== 'all');
export const HUNT_STRATEGIES = [
  'auction_land',
  'bank_offers',
  'pension_depot',
  'court_plots',
  'plot_offers',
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
    insured_eur: {
      type: 'number',
      minimum: 1000,
      maximum: 100000,
      default: 20000,
      description: 'Betrag für den gesicherten Zins- und Prämienplan, höchstens das Budget.',
    },
    saver_allowance_eur: {
      type: 'number',
      minimum: 0,
      maximum: 2000,
      default: 1000,
      description: 'Noch freier Sparerpauschbetrag.',
    },
    pension_age: {
      type: 'integer',
      minimum: 0,
      maximum: 63,
      default: 0,
      description: 'Alter für das geförderte Altersvorsorgedepot; 0 = typische Fälle zeigen.',
    },
    pension_children: {
      type: 'integer',
      minimum: 0,
      maximum: 8,
      default: 0,
      description: 'Kinder mit Kindergeld auf den eigenen Namen.',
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

const STATE_PAGES = {
  bw: ['baden-wuerttemberg', 7970],
  by: ['bayern', 5510],
  be: ['berlin', 3331],
  br: ['brandenburg', 7711],
  he: ['hessen', 4279],
  mv: ['mecklenburg-vorpommern', 61],
  ni: ['niedersachsen', 2428],
  nw: ['nordrhein-westfalen', 928],
  rp: ['rheinland-pfalz', 4938],
  sl: ['saarland', 285],
  sn: ['sachsen', 3799],
  st: ['sachsen-anhalt', 2165],
  sh: ['schleswig-holstein', 408],
  th: ['thueringen', 3548],
};
// Plots near a border find their neighbours in the next state.
const NEIGHBOURS = {
  nw: ['rp', 'ni', 'he'],
  rp: ['nw', 'he', 'sl'],
  he: ['by', 'rp', 'th'],
  bw: ['by', 'rp', 'he'],
  by: ['bw', 'th', 'he'],
  ni: ['nw', 'st', 'sh'],
};
const plotPages = (states) =>
  states
    .filter((s) => STATE_PAGES[s])
    .flatMap((s) =>
      ['baugrundstueck', 'bauplatz', 'bauland'].flatMap((term) =>
        [1, 2, 3, 4, 5].map(
          (n) =>
            `https://www.kleinanzeigen.de/s-grundstuecke-garten/${STATE_PAGES[s][0]}/${n > 1 ? `seite:${n}/` : ''}${term}/k0c207l${STATE_PAGES[s][1]}`,
        ),
      ),
    );

// Plots on the open market asking clearly less than their neighbours.
async function huntPlotOffers(p, ctx) {
  const list = await readPages(plotPages(p.states), classifiedCards, ctx.read);
  const cards = [...new Map(list.pages.flatMap((x) => x.value.map((c) => [c.url, c]))).values()];
  // A quarter off the asking price is the most a buyer can hope to negotiate.
  const cheap = cheapPlots(cards, { max_price_eur: p.budget_eur * 1.2 });
  const details = await readPages(
    cheap.map(({ card }) => card.url),
    classifiedOffer,
    ctx.read,
  );
  const byURL = new Map(details.pages.map((x) => [x.url, x.value]));
  const candidates = cheap.map(({ card, level }) => {
    const offer = byURL.get(card.url);
    const text = `${card.title} ${offer?.text || card.text}`;
    const common = {
      strategy: 'plot_offers',
      title: card.title,
      location: card.location,
      url: card.url,
      price_eur: card.price_eur,
      price_kind: 'Angebotspreis',
      evidence: { plots: level },
      offer: { ...card, ...offer },
    };
    const faults = plotFaults(text);
    if (notForBuilding(text)) faults.push('Laut Anzeige kein sicherer Bauplatz in Deutschland.');
    // Some sellers advertise a village plot under the next big town.
    const named = /\b(\d{5})\s+\p{Lu}/u.exec(offer?.text || '')?.[1];
    const real = named && !String(card.location).startsWith(named) && postalLocation(named);
    if (real && distanceKm(card, real) > 8)
      faults.push(`Anzeige steht unter ${card.location}, der Platz liegt aber in ${named}.`);
    if (level.q25 > (card.price_eur / card.area_m2) * 3)
      faults.push(
        'Die Nachbarplätze sind über dreimal so teuer: anderer Markt oder verschwiegener Mangel.',
      );
    if (!offer) faults.push('Anzeige nicht mehr lesbar.');
    if (faults.length) return { ...common, verdict: 'REJECT', reasons: faults };
    // The seller knows the place: more than half on top of the asking price is not believed.
    const resale = Math.round(Math.min(level.q25 * 0.85 * card.area_m2, card.price_eur * 1.5));
    const extras = [
      [
        /(?:zwei|2|drei|3) (?:separate )?(?:flurstücke|parzellen|bauplätze)|teilbar/i,
        'Laut Anzeige getrennt verkäufliche Teile: der erste Verkauf holt einen Teil des Geldes zurück.',
      ],
      [
        /bauvor(?:bescheid|antrag|anfrage)|baugenehmigung|bebauungsplan/i,
        'Die Anzeige nennt Bauvorantrag, Bescheid, Genehmigung oder Bebauungsplan. Ein Antrag ist noch keine Zusage: den Bescheid schriftlich zeigen lassen.',
      ],
    ]
      .filter(([re]) => re.test(text))
      .map(([, note]) => note);
    // The commission of the advert is part of what the plot costs.
    const fee = feeOf({ ...common, details: offer.details, text });
    const model = evaluatePlot({
      price_eur: card.price_eur + (fee?.eur ?? 0),
      resale_eur: resale,
      state: offer.state || card.state || undefined,
      purchase_fee_pct: 2,
      income_tax_percent: p.income_tax_percent,
      budget_eur: p.budget_eur,
    });
    const max = lessFee(model.max_purchase_price_eur, fee);
    const verdict = max >= card.price_eur * 0.75 ? 'MARGINAL' : 'REJECT';
    return {
      ...common,
      verdict,
      max_price_eur: max,
      model,
      reasons: [
        `Gefordert ${Math.round(card.price_eur / card.area_m2)} €/m², ${level.offers} Bauplätze ${level.scope}: unteres Viertel ${level.q25} €/m², Mitte ${level.median} €/m².`,
        max ? `Höchstens ${max} € zahlen.` : 'Kein Preis erfüllt die Regel.',
        ...(fee?.eur ? [`Käuferprovision ${fee.label} eingerechnet.`] : []),
        ...extras,
        `Geplanter Verkauf für ${resale} € nach ${model.base.months} Monaten, schlechter Fall 20 % weniger nach ${model.stress.months} Monaten.`,
        'Der Preis liegt weit unter der Nachbarschaft. Der Grund dafür ist unbekannt, deshalb nie besser als „knapp“.',
        ...level.comparables
          .slice(0, 4)
          .map(
            (c) => `Vergleich in ${Math.round(c.km)} km: ${c.eur_m2} €/m², ${c.location}: ${c.url}`,
          ),
      ],
      checks: [
        'Verkäufer fragen, warum der Platz so günstig ist und wie lange er schon angeboten wird; Maklergebühr klären.',
        'Hochwasserkarte des Landes ansehen (HQ100) und nach einem Gewässerrandstreifen fragen.',
        'Beim Bauamt schriftlich fragen: bebaubar nach § 30 oder § 34 BauGB, Waldabstand, Baulasten, offene Erschließungsbeiträge.',
        'Grundstück ansehen; Hang, Zufahrt und Erdarbeiten von einem Tiefbauer schätzen lassen.',
        'Grundbuchauszug lesen und amtlichen Bodenrichtwert der genauen Zone abfragen.',
        'Kaufvertrag nur mit Rücktrittsrecht, falls die Bauvoranfrage abgelehnt wird.',
      ],
    };
  });
  return { candidates, found: cards.length, errors: [...list.errors, ...details.errors] };
}

// Lots that found no bidder in five auction houses: on sale at the reserve price for two months.
function cadastreNotes(land, evidence, state) {
  if (!land && evidence.closed) return [evidence.closed];
  if (!land)
    return [
      'Flurstück nicht automatisch im Kataster gefunden: Zufahrt, Wald und Zuschnitt selbst prüfen.',
    ];
  const list = (parcels) => parcels.map((p) => p.number).join(', ');
  return [
    `Kataster: Gemarkung ${land.parcels[0].district}, Flur ${land.parcels[0].section}, Flurstück ${list(land.parcels)}. ${
      land.road_access == null
        ? 'Zufahrt und Nutzung nennt der Dienst nicht: selbst prüfen.'
        : land.road_access
          ? 'Straße oder Weg grenzt an; ob die Zufahrt erlaubt ist, bleibt zu klären.'
          : `Kein Weg grenzt an, erreichbar nur über fremde Flurstücke. Käufer sind praktisch die Nachbarn (${list(land.neighbours)}) und der Pächter.`
    }`,
    ...(land.forest_pct >= 10
      ? [`${land.forest_pct} % der Fläche sind im Kataster Wald oder Gehölz und weniger wert.`]
      : []),
    ...(evidence.protected?.length
      ? [`Liegt im Schutzgebiet: ${evidence.protected.join(', ')}. Das drückt den Preis.`]
      : []),
    ...(state === 'br' && !evidence.protected ? ['Schutzgebiete nicht geprüft.'] : []),
  ];
}

// Forest, leisure and waterside lots have no model, but must not vanish from the report.
// Without a catalogue entry only a title that names forest, leisure or water counts.
export const keepByHand = (lot) =>
  (lot.described
    ? /wald|forst|erholung|gewässer|wiese|garten|teich/i
    : /wald|forst|erholung|gewässer/i
  ).test(lot.title) &&
  !/Wohnfläche|Wohn-\/Nutzfläche|Miteigentum|Erbbau|Bungalow|Ruine|Eigentumswohnung/i.test(
    `${lot.title} ${lot.description ?? ''}`,
  );
const byHand = (lot, state, catalogue) => ({
  strategy: 'auction_land',
  title: lot.title.split(lot.postcode)[0].trim().slice(0, 90) || lot.title.slice(0, 90),
  location: `${lot.postcode} ${STATES[state]}`,
  url: lot.url,
  price_eur: lot.limit_eur,
  price_kind: 'Nachverkauf',
  evidence: { land_value: null, sources: { lot: lot.url, ...(catalogue ? { catalogue } : {}) } },
  offer: lot,
  verdict: 'UNKNOWN',
  // Listed beyond the report limit: one line each, no work was spent on them.
  by_hand: true,
  reasons: [`Wald, Erholung oder Gewässer: keine Rechnung, Katalogseite ${lot.page ?? '?'} lesen.`],
});

// Judged by its rent alone; land value and cadastre play no part in this approximation.
function leasedLand(lot, state, lease, catalogue) {
  const max = lease.max_bid_eur;
  return {
    ...byHand(lot, state, catalogue),
    by_hand: false,
    evidence: {
      land_value: null,
      leased: lease,
      sources: { lot: lot.url, ...(catalogue ? { catalogue } : {}) },
    },
    verdict:
      max >= lot.limit_eur ? 'BID_LIMIT' : max >= 0.85 * lot.limit_eur ? 'MARGINAL' : 'REJECT',
    max_price_eur: max,
    reasons: leaseLines(lease),
  };
}

async function huntAuctionLand(p, { read }) {
  const errors = [];
  const load = async (url, options) => {
    try {
      return await read.fetcher(url, options);
    } catch (e) {
      errors.push({ url, error: String(e.message || e) });
      return null;
    }
  };
  const list = parseLandList((await load(landListURL('nachverkauf')))?.text);
  const cheap = list.filter(
    (l) =>
      l.limit_eur &&
      l.limit_eur <= p.budget_eur &&
      l.page &&
      // The place after the postcode may contain such a word (Waidhaus).
      !/(?<!c|auto)haus|wohnung|gebäude|hof\b|laden|rohling/i.test(
        l.postcode ? l.title.split(l.postcode)[0] : l.title,
      ),
  );
  // Each lot page names its catalogue; one file serves all lots of an auction.
  const files = new Map();
  for (const l of cheap) {
    const key = l.id.slice(0, 6);
    if (files.has(key)) continue;
    const page = await load(l.url);
    const path = /href="([^"]+\.pdf)#page=/.exec(page?.text ?? '')?.[1];
    if (path) files.set(key, new URL(path, l.url).href);
  }
  const catalogues = {};
  await Promise.all(
    [...files].map(async ([key, url]) => {
      const file = await load(url, { max_bytes: 45000000, timeout_ms: 60000 });
      if (!file?.bytes) return;
      const wanted = [...new Set(cheap.filter((l) => l.id.startsWith(key)).map((l) => l.page))];
      catalogues[key] = parseCatalogue(await cataloguePages(file.bytes, wanted));
    }),
  );
  const candidates = [];
  for (const lot of joinLots(cheap, catalogues)) {
    const kind = lot.described ? landKind(lot) : 'other';
    const state = postalLocation(lot.postcode)?.state;
    const lease =
      lot.described &&
      kind !== 'farmland' &&
      leaseDeal({ text: `${lot.title} ${lot.description}`, limit_eur: lot.limit_eur, state });
    if (lease && state) {
      candidates.push(leasedLand(lot, state, lease, files.get(lot.id.slice(0, 6))));
      continue;
    }
    if (kind === 'other' && state && keepByHand(lot)) {
      candidates.push(byHand(lot, state, files.get(lot.id.slice(0, 6))));
      continue;
    }
    if (kind === 'other' || !lot.area_m2 || lot.lat == null || !state) continue;
    const evidence = {
      land_value: null,
      sources: { lot: lot.url, catalogue: files.get(lot.id.slice(0, 6)) },
    };
    const common = {
      strategy: 'auction_land',
      title: `${lot.title.split(lot.postcode)[0].trim().slice(0, 90) || 'Grundstück'}, ${Math.round(lot.area_m2)} m²`,
      location: `${lot.postcode} ${STATES[state]}`,
      url: lot.url,
      price_eur: lot.limit_eur,
      price_kind: 'Nachverkauf',
      evidence,
      offer: lot,
    };
    let value = null;
    let land = null;
    try {
      land = await cadastreLot(lot, state, read.fetcher);
    } catch (e) {
      evidence.closed = closedNote(e, 'Kataster/Richtwert', state);
      if (!evidence.closed)
        errors.push({ url: lot.url, error: `Kataster: ${String(e.message || e)}` });
    }
    const spot = land ? lotPoint(land.parcels, state) : lot;
    if (land) {
      evidence.cadastre = {
        parcels: land.parcels.map(({ rings, ...p }) => p),
        neighbours: land.neighbours.map(({ rings, ...p }) => p),
        road_access: land.road_access,
        forest_pct: land.forest_pct,
        picture: pictureURL(state, land.parcels),
      };
      if (state === 'br')
        evidence.protected = await protectedAreas(centre(land.parcels), read.fetcher).catch((e) => {
          errors.push({ url: lot.url, error: String(e.message || e) });
          return null;
        });
    }
    try {
      if (state === 'br') value = await brandenburgValue(spot, read.fetcher, kind);
      if (state === 'sn') value = await saxonyValue(spot, read.fetcher, kind);
      if (kind === 'farmland' && state === 'mv') value = await farmlandValue(spot, read.fetcher);
    } catch (e) {
      errors.push({ url: lot.url, error: `Bodenrichtwert: ${String(e.message || e)}` });
    }
    if (!value) {
      const needed =
        kind === 'farmland' &&
        neededValue({
          price_eur: lot.limit_eur,
          area_m2: lot.area_m2,
          rent_eur_year: lot.rent_eur_year ?? 0,
          state,
          income_tax_percent: p.income_tax_percent,
          budget_eur: p.budget_eur,
        });
      candidates.push({
        ...common,
        verdict: 'UNKNOWN',
        reasons: [
          `${(lot.limit_eur / lot.area_m2).toFixed(2).replace('.', ',')} €/m²; amtlicher Bodenrichtwert nicht automatisch abrufbar, im Portal des Landes nachsehen.`,
          ...(needed
            ? [
                `Lohnt zu diesem Preis erst ab einem Richtwert von ${needed.toFixed(2).replace('.', ',')} €/m².`,
              ]
            : []),
          ...cadastreNotes(land, evidence, state),
        ],
      });
      continue;
    }
    evidence.land_value = value;
    const before =
      state === 'br' && kind === 'building'
        ? await brandenburgValue(spot, read.fetcher, kind, 2021).catch((e) => {
            errors.push({ url: lot.url, error: `Richtwert 2021: ${String(e.message || e)}` });
            return null;
          })
        : null;
    const warnings =
      kind === 'building'
        ? [
            valueJump(value.eur_m2, before),
            ...plotWarnings({
              text: `${lot.title} ${lot.description}`,
              neighbours: land?.neighbours,
            }),
          ].filter(Boolean)
        : [];
    if (state === 'br')
      evidence.monument = await monumentAt(spot, read.fetcher).catch((e) => {
        errors.push({ url: lot.url, error: String(e.message || e) });
        return null;
      });
    const monument = kind === 'building' && evidence.monument;
    const premium = (lot.limit_eur * premiumPct(lot.limit_eur)) / 100;
    const paid = PAID_FARMLAND[state]?.eur_m2 ?? Infinity;
    const model =
      kind === 'building'
        ? evaluatePlot({
            price_eur: lot.limit_eur,
            // Nobody bid the reserve price, so the plan stays well below the official value.
            resale_eur: Math.round(value.eur_m2 * lot.area_m2 * 0.75),
            preparation_eur: Math.round(3000 + premium),
            state,
            income_tax_percent: p.income_tax_percent,
            budget_eur: p.budget_eur,
          })
        : evaluateLand({
            price_eur: lot.limit_eur,
            area_m2: lot.area_m2,
            value_eur_m2: Math.min(value.eur_m2, paid),
            rent_eur_year: lot.rent_eur_year ?? 0,
            state,
            income_tax_percent: p.income_tax_percent,
            budget_eur: p.budget_eur,
          });
    // The same plan sold at the lowest share of the land value seen for a usable plot at auction.
    const quick =
      kind === 'building'
        ? evaluatePlot({
            price_eur: lot.limit_eur,
            resale_eur: Math.round(value.eur_m2 * lot.area_m2 * SOLD_PLOTS.low),
            preparation_eur: Math.round(3000 + premium),
            state,
            income_tax_percent: p.income_tax_percent,
            budget_eur: p.budget_eur,
          })
        : null;
    const mixed =
      kind === 'building' && /Landwirtschaftsfläche|Teilfläche|teilweise/.test(lot.description);
    const good =
      !monument &&
      model.base.irr_after_labour_pct >= 9 &&
      model.base.capital_eur <= p.budget_eur &&
      model.severe.profit_after_tax_eur > -0.25 * model.base.capital_eur;
    // The seller may accept less than the failed reserve price. Only a small gap is realistic.
    const offer = model.max_purchase_price_eur;
    const below =
      kind === 'farmland' && model.verdict !== 'PASS' && offer >= 0.85 * lot.limit_eur
        ? evaluateLand({ ...model.assumptions, price_eur: offer })
        : null;
    const free = state in PERMIT_FREE_M2 && lot.area_m2 < PERMIT_FREE_M2[state];
    candidates.push({
      ...common,
      verdict: monument
        ? 'REJECT'
        : below
          ? 'BID_LIMIT'
          : model.verdict === 'REJECT' && good
            ? 'MARGINAL'
            : model.verdict,
      max_price_eur: model.max_purchase_price_eur,
      model,
      reasons: [
        `In der Auktion ohne Gebot geblieben, jetzt zum Limit von ${lot.limit_eur} € zu kaufen, solange die Nachverkaufsfrist läuft (in der Regel zwei Monate).`,
        `Preis ${(lot.limit_eur / lot.area_m2).toFixed(2).replace('.', ',')} €/m², amtlicher Bodenrichtwert ${String(value.eur_m2).replace('.', ',')} €/m² (Stand ${value.date}${value.use ? `, ${value.use}` : ''}).`,
        `Kapital mit Aufgeld, Steuer, Notar und Vorbereitung ${model.base.capital_eur} €; geplanter Verkauf ${model.base.sale_eur} € nach ${model.base.months} Monaten, nach Steuern ${model.base.profit_after_tax_eur} € Gewinn.`,
        `Schlechter Fall nach ${model.stress.months} Monaten: ${model.stress.profit_after_tax_eur} €. Harter Fall: ${model.severe.profit_after_tax_eur} €.`,
        ...(below
          ? [
              `Angebot von höchstens ${offer} € abgeben: dann ${below.base.capital_eur} € Kapital, ${below.base.profit_after_tax_eur} € Gewinn im Planfall, ${below.stress.profit_after_tax_eur} € im schlechten Fall. Der Verkäufer muss einem Preis unter dem Limit zustimmen.`,
            ]
          : []),
        ...cadastreNotes(land, evidence, state),
        ...warnings,
        ...(evidence.monument
          ? [
              'Bodendenkmal am Grundstück eingetragen: Erdarbeiten brauchen eine Erlaubnis, Grabungskosten trägt der Bauherr.',
            ]
          : []),
        ...(quick
          ? [
              `Zum Vergleich: ${SOLD_PLOTS.br} Bei ${SOLD_PLOTS.low * 100} % blieben ${quick.base.profit_after_tax_eur} € nach Steuern.`,
            ]
          : []),
        ...(mixed
          ? [
              'Achtung: Laut Katalog ist nicht die ganze Fläche Bauland. Die Rechnung nimmt die ganze Fläche an; bebaubaren Teil beim Bauamt klären.',
            ]
          : []),
        ...(kind === 'farmland'
          ? [
              `Pacht ${lot.rent_eur_year ?? 0} € im Jahr${lot.soil_points ? `, ${lot.soil_points} Bodenpunkte` : ''}. ${free ? 'Unter der Freigrenze: Verkauf ohne Genehmigung nach dem Grundstückverkehrsgesetz.' : 'Verkauf braucht eine Genehmigung; ein Landwirt kann vorgehen.'}`,
            ]
          : []),
        lot.description
          .slice(Math.max(0, lot.description.search(/Objekt(?:beschreibung)?:/)))
          .slice(0, 700),
      ],
      checks: [
        'Objektunterlagen des Auktionshauses anfordern: Grundbuch Abteilung II, Baulasten, Leitungen, Altlasten, Verträge.',
        'Beim Auktionshaus fragen, warum niemand geboten hat, ob es Interessenten gibt und wann die Frist endet.',
        ...(kind === 'building'
          ? [
              'Beim Bauamt schriftlich fragen: bebaubar nach § 34 BauGB, Abstand zu Tierhaltung, Zufahrt, offene Beiträge und Anschlüsse.',
              'Vor Ort ansehen: Zufahrt, Überbau durch Nachbarn, Geruch, Bodenverhältnisse.',
              'Nach dem Kauf Bauvoranfrage stellen und mit positivem Bescheid verkaufen.',
            ]
          : [
              'Pachtvertrag lesen: Laufzeit, Kündigung, Pächter und Zahlungseingang.',
              'Den Pächter und die Eigentümer der Nachbarflächen im selben Feld fragen, was sie zahlen würden.',
              'Bodenrichtwert und Lage im Kataster des Landes nachsehen.',
            ]),
      ],
    });
  }
  return { candidates, found: list.length, errors };
}

async function huntCourtPlots(p, ctx) {
  const feed = await courtLots({ fetcher: ctx.read.fetcher, pauseMs: ctx.read.pauseMs });
  const soon = new Date(ctx.now + 14 * 86400000).toISOString().slice(0, 10);
  const plots = feed.items.map((x) => parsePlotLot(parseCourtLot(x))).filter((x) => x.is_plot);
  // The feed lists some cases twice: once from the portal, once from the court's own page.
  const cases = new Map();
  for (const x of plots) {
    const key = `${x.postcode}:${caseKey(x.case_number)}`;
    if (!cases.has(key) || (!cases.get(key).land_m2 && x.land_m2)) cases.set(key, x);
  }
  const early = [...cases.values()].filter(
    (x) =>
      p.states.includes(x.state) &&
      x.valuation_eur >= 12000 &&
      x.valuation_eur <= p.budget_eur * (x.limits_lapsed ? 3 : 1.8) &&
      x.auction_date >= soon,
  );
  const expert = await appraisalsFor(early, ctx.read);
  const lots = early
    .map((x) => {
      const a = expert.found.get(x.id) || null;
      return { ...parsePlotLot(x, a), appraisal: a };
    })
    .filter((x) => x.land_m2 >= 250 && x.land_m2 <= 2500 && !x.appraisal?.cancelled);
  const open = lots.filter((x) => !x.faults.length);
  const officialErrors = [];
  for (const x of open) {
    try {
      x.official = await officialLandValue(x, ctx.read.fetcher);
      x.land_value_eur_m2 ??= x.official?.eur_m2 ?? null;
    } catch (e) {
      officialErrors.push({
        url: x.url,
        error: closedNote(e, 'Kataster/Richtwert', x.state) ?? `Bodenrichtwert: ${e.message || e}`,
      });
    }
  }
  const states = [...new Set(open.flatMap((x) => [x.state, ...(NEIGHBOURS[x.state] || [])]))];
  const urls = plotPages(states);
  const local = open.length
    ? await readPages(urls, classifiedCards, ctx.read)
    : { pages: [], errors: [] };
  const cards = [...new Map(local.pages.flatMap((x) => x.value.map((c) => [c.url, c]))).values()];
  const candidates = lots.map((x) => {
    const perM2 = x.valuation_eur / x.land_m2;
    const level = plotPriceLevel(cards, x);
    const deducted = (x.appraisal?.deductions || []).reduce((s, d) => s + d.eur, 0);
    const common = {
      strategy: 'court_plots',
      title: `${x.title}, ${Math.round(x.land_m2)} m², Termin ${x.auction_date}`,
      location: clean(`${x.address ? `${x.address}, ` : ''}${x.location}`),
      url: x.url,
      price_eur: x.valuation_eur,
      price_kind: 'Verkehrswert',
      evidence: {
        plots: level,
        appraisal_url: x.appraisal?.url || null,
        land_value_eur_m2: x.land_value_eur_m2,
      },
      offer: x,
    };
    if (x.faults.length) return { ...common, verdict: 'REJECT', reasons: x.faults };
    // Never plan with more than the court value, and with less when the neighbourhood asks less.
    const resale = Math.min(
      // Where nobody bid half the value, the market has already answered the expert.
      x.valuation_eur * (x.limits_lapsed ? 0.6 : 0.85),
      level.reliable ? level.q25 * 0.9 * x.land_m2 - deducted : Infinity,
      x.land_value_eur_m2 ? x.land_value_eur_m2 * x.land_m2 : Infinity,
    );
    if (resale < 5000)
      return { ...common, verdict: 'REJECT', reasons: ['Angebote am Ort tragen den Wert nicht.'] };
    const model = evaluatePlot({
      price_eur: x.valuation_eur,
      resale_eur: Math.round(resale),
      state: x.state,
      income_tax_percent: p.income_tax_percent,
      budget_eur: p.budget_eur,
    });
    const max = model.max_purchase_price_eur;
    const outlook = bidOutlook(x, max);
    // Without neighbours to compare, the court value stands alone: never better than "knapp".
    const backed =
      level.reliable && level.q25 >= perM2 && (x.land_value_eur_m2 ?? perM2) >= perM2 * 0.9;
    const verdict =
      model.verdict === 'PASS' && backed
        ? 'PASS'
        : outlook.realistic
          ? backed
            ? 'BID_LIMIT'
            : 'MARGINAL'
          : outlook.second_date && backed
            ? 'MARGINAL'
            : 'REJECT';
    return {
      ...common,
      verdict,
      max_price_eur: max,
      model,
      reasons: [
        max
          ? `Höchstgebot ${max} € = ${outlook.pct} % des Verkehrswerts, ${Math.round(max / x.land_m2)} €/m². ${outlook.note}`
          : outlook.note,
        `Verkehrswert ${Math.round(perM2)} €/m²; amtlicher Bodenrichtwert ${x.land_value_eur_m2 ? `${x.land_value_eur_m2} €/m²${x.official ? ` (Stand ${x.official.date})` : ' laut Gutachten'}` : 'nicht gefunden'}; Bauplätze ${level.scope}: unteres Viertel ${level.q25 ?? '–'} €/m², Mitte ${level.median ?? '–'} €/m² (${level.offers} Angebote).`,
        ...level.comparables
          .slice(0, 4)
          .map(
            (c) =>
              `Vergleich in ${Math.round(c.km)} km: ${c.eur_m2} €/m², ${Math.round(c.area_m2)} m², ${c.price_eur} €, ${c.location}: ${c.url}`,
          ),
        `Geplanter Verkauf für ${Math.round(resale)} € nach ${model.base.months} Monaten, schlechter Fall 20 % weniger nach ${model.stress.months} Monaten.`,
        ...(model.at_max_bid
          ? [
              `Zum Höchstgebot bleiben nach Steuern ${model.at_max_bid.base.profit_after_tax_eur} € (schlechter Fall ${model.at_max_bid.stress.profit_after_tax_eur} €). Harter Fall mit 40 % weniger Erlös: ${model.at_max_bid.severe.profit_after_tax_eur} €.`,
            ]
          : []),
        ...(x.appraisal?.deductions || []).map((d) => `Abzug im Gutachten: ${d.eur} € – ${d.note}`),
        ...(x.appraisal?.defects || []).map((d) => d.note),
        ...(x.appraisal?.permit ? [`Baurecht: ${x.appraisal.permit}`] : []),
        ...[permitNote(x.appraisal?.permit, ctx.now)].filter(Boolean),
        ...(x.appraisal?.encumbrances || []).map((d) => `Grundbuch: ${d}`),
        ...(x.partition_sale
          ? [
              'Teilungsversteigerung: Miteigentümer bieten oft selbst mit, und Rechte im Grundbuch können bestehen bleiben (§ 182 ZVG).',
            ]
          : []),
        ...(backed ? [] : ['Marktbeleg schwach: zu wenige oder günstigere Angebote in der Nähe.']),
        ...(x.appraisal ? [] : ['Kein Gutachtenauszug gefunden; Lasten und Baurecht ungeprüft.']),
      ],
      checks: [
        `Gutachten zu ${x.case_number} (${x.court}) auf der Objektseite im Browser lesen: Lageplan, Baurecht, Abteilung II, bestehen bleibende Rechte.`,
        'Hochwasserkarte des Landes ansehen (HQ100) und nach einem Gewässerrandstreifen fragen.',
        'Beim Bauamt schriftlich fragen: bebaubar nach § 30 oder § 34 BauGB, Baulasten, offene Erschließungs- und Anschlussbeiträge.',
        'Grundstück ansehen: Gefälle, Zufahrt, Zuschnitt, Bewuchs; Kosten für Erdarbeiten von einem Tiefbauer schätzen lassen.',
        `Zwei örtliche Makler und den Gutachterausschuss nach erzielten Preisen fragen: unter ${Math.round((resale / x.land_m2) * 0.95)} €/m² nicht bieten.`,
        'Freie Plätze in Neubaugebieten der Gemeinde zählen und fragen, wie lange sie schon angeboten werden.',
        'Sicherheitsleistung (10 % des Verkehrswerts) rechtzeitig überweisen und das Höchstgebot nie überschreiten.',
        'Nach dem Zuschlag: freischneiden, Bauvoranfrage stellen, mit positivem Bescheid verkaufen.',
      ],
    };
  });
  return {
    candidates,
    found: plots.length,
    errors: [...feed.errors, ...expert.errors, ...officialErrors, ...local.errors],
  };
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
  const expert = await appraisalsFor(lots, ctx.read);
  for (const x of lots) {
    const a = expert.found.get(x.id);
    if (!a) continue;
    x.appraisal = a;
    x.inspected ||= a.inspected;
    x.service_charge_eur_month ||= a.service_charge_eur_month;
    x.expert_rent_eur_m2 = a.market_rent_eur_year ? a.market_rent_eur_year / 12 / x.area_m2 : null;
    const grave = [a.condition, ...a.defects.map((d) => d.note)].filter(Boolean).join('. ');
    if (/schwamm|kernsanierung|einsturz|unbewohnbar|statiker/i.test(grave))
      x.hazards.push({ note: 'Gutachten nennt schwere Bauschäden.', blocks: true });
    for (const d of a.defects.filter((q) => q.severity !== 'niedrig').slice(0, 4))
      x.hazards.push({ note: d.note, blocks: false });
  }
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
    if (x.hazards.some((h) => h.blocks))
      return { ...common, verdict: 'REJECT', reasons: x.hazards.map((h) => h.note) };
    // The expert knows the building; asking rents never outrank that figure.
    const expertRent = x.expert_rent_eur_m2 >= 3 && x.expert_rent_eur_m2 <= 16;
    const input = courtFlatInput(
      x,
      expertRent ? { ...rent, q25: Math.min(rent.q25, x.expert_rent_eur_m2) } : rent,
      sale,
      p,
    );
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
    errors: [...feed.errors, ...expert.errors, ...local.errors],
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
      // A commission the parser did not find as a sum or share is read here, never twice.
      broker_eur: x.broker_eur || (feeOf(x)?.eur ?? 0),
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
    for (const advert of offers) {
      let facts = null;
      if (region.path === 'baden-wuerttemberg' && advert.latitude != null)
        try {
          facts = await gardenFacts(advert, ctx.read.fetcher, protectionAt);
        } catch (error) {
          errors.push({ url: advert.url, error: error.message });
        }
      const x = officialGarden(advert, facts);
      const value = gardenLevel(gardens, x);
      const lease = leaseLevel(gardens, x);
      const paid = paidPrices(x.location, {
        meadow: x.meadow,
        hut_right: x.hut_confirmed || (x.hut_allowed && !x.hut_forbidden),
      });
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
        broker_eur: feeOf({ ...x, price_kind: 'fest' })?.eur ?? 0,
        area_m2: x.area_m2,
        plain_value_m2: plain,
        paid_q25_m2: paid ? paid.q25 * size : 0,
        value_is_paid: Boolean(paid),
        structures: x.structures,
        improved_value_m2: improvable && value.improved.reliable ? value.improved.q25 : 0,
        rent_eur_year:
          (improvable || x.hut_confirmed) && lease.hut.reliable
            ? lease.hut.q25 * 0.9 * x.let_in_parts
            : 0,
        rent_plain_eur_year: lease.plain.reliable ? lease.plain.q25 * 0.9 : 0,
        income_tax_percent: p.income_tax_percent,
        budget_eur: p.budget_eur,
      });
      const protectedAreas = facts?.protected ?? null;
      // Without an official trace of the hut there is no price "with approved huts".
      if (!x.hut_confirmed) model.if_huts_confirmed = null;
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
      reasons.push(...doubts, ...x.official_notes);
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
        evidence: { paid, value, lease, protected_areas: protectedAreas, official: facts },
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

async function huntBankOffers(p, { read, now }) {
  const errors = [];
  const names = Object.keys(BANK_SOURCES);
  const pages = Object.fromEntries(
    await Promise.all(
      names.map(async (name) => {
        try {
          return [name, (await read.fetcher(BANK_SOURCES[name])).text];
        } catch (e) {
          errors.push({ url: BANK_SOURCES[name], error: e.message });
          return [name, ''];
        }
      }),
    ),
  );
  const savings = parseSavings(pages.savings, now);
  const bonuses = parseBonuses(pages.bonuses);
  const confirmed = confirmOffers({
    savings,
    savingsCheck: parseSavingsCheck(pages.savings_check),
    bonuses,
    bonusCheck: parseBonusCheck(pages.bonuses_check),
  });
  const amount = Math.min(p.insured_eur, p.budget_eur);
  const plan = planBankYear({
    savings,
    fixed: parseFixed(pages.fixed),
    ...confirmed,
    budget_eur: amount,
    tax_pct: p.income_tax_percent,
    allowance_eur: p.saver_allowance_eur,
  });
  const found = savings.length + bonuses.length;
  if (!plan) return { found, candidates: [], errors };
  const { base, stress, baseline, alternative } = plan;
  const deposit = plan.type === 'fixed_deposit';
  const candidate = {
    strategy: 'bank_offers',
    verdict: plan.verdict,
    title: `Zins- und Prämienplan, ${eur(amount)} für 12 Monate`,
    url: deposit ? BANK_SOURCES.fixed : BANK_SOURCES.savings,
    location: 'bundesweit, online',
    price_eur: amount,
    price_kind: 'Anlagebetrag',
    max_price_eur: 100000,
    reasons: [
      INSURED_RULE.text,
      ...plan.legs.map(
        (l, i) =>
          `Zins ${i + 1}: ${l.bank} ${pct(l.rate_pct)} für ${l.used_months} Monate, ${l.insurance} Einlagensicherung${l.fixed ? ' (Festgeld, Zins fest, Geld gebunden)' : l.months ? '' : ' (Dauerzins)'}.`,
      ),
      ...plan.bonuses.map(
        (b) =>
          `Prämie${b.needs_salary ? ' (nur mit Gehalts- oder Renteneingang)' : ''}: ${b.bank} ${b.kind} ${eur(b.bonus_eur)}${b.deadline ? `, bis ${b.deadline}` : ''}, ${eur(b.monthly_fee_eur)} im Monat. Bedingungen: ${b.terms}`,
      ),
      `Ertrag im Jahr ${eur(base.net_before_labour_eur)} nach Steuern, ${eur(base.net_after_labour_eur)} nach ${base.hours.toLocaleString('de-DE')} bezahlten Stunden.`,
      `Ohne Aufwand brächte der beste Dauerzins (${baseline.bank}, ${pct(baseline.rate_pct)}) ${eur((amount * baseline.after_tax_pct) / 100)}.`,
      ...(alternative
        ? [
            `${deposit ? 'Täglich verfügbar, mit Wechsel' : 'Ohne Wechsel, als Festgeld'}: ${alternative.legs.map((l) => `${l.bank} ${pct(l.rate_pct)}`).join(', ')}; ${eur(alternative.base.net_before_labour_eur)} vor und ${eur(alternative.base.net_after_labour_eur)} nach bezahlter Arbeit.`,
          ]
        : []),
      `Fällt die größere Hälfte der Prämien aus${deposit ? '' : ' und gibt es keine neuen Aktionszinsen'}, bleiben ${eur(stress.net_after_labour_eur)}; das Kapital bleibt gesichert.`,
    ],
    evidence: { sources: BANK_SOURCES, confirmed },
    model: plan,
    checks: [
      'Zins, Dauer, Höchstbetrag und Neukundenbedingung auf der Seite der Bank lesen, nicht nur im Vergleich.',
      'Je Bank höchstens 100.000 € anlegen und das Ende der Zinsgarantie im Kalender eintragen.',
      'Prämienbedingungen abspeichern, Buchungen fristgerecht ausführen, Konto erst nach der Mindestdauer kündigen.',
      'Prämien eines Jahres zusammenzählen: Ab 256 € sind sie voll steuerpflichtig.',
      'Widersprechen sich die Bedingungen zweier Quellen oder ist die Seite der Bank nicht lesbar, die Prämie nicht einplanen.',
      ...(deposit
        ? [
            'Nur Geld fest anlegen, das zwölf Monate nicht gebraucht wird; Weiterleitung am Laufzeitende klären.',
            'Festgeldzinsen fließen erst am Laufzeitende und zählen für den Sparerpauschbetrag dieses Jahres.',
          ]
        : []),
      'Kontogebühr ohne monatlichen Geldeingang prüfen.',
      'Freistellungsauftrag bei jeder deutschen Bank stellen; ausländische Zinsen selbst erklären.',
    ],
  };
  return { found, candidates: [candidate], errors };
}

async function huntPension(p, { read }) {
  const errors = [];
  let providers = [];
  try {
    providers = pensionProviders((await read.fetcher(PENSION_PROVIDERS)).text);
  } catch (e) {
    errors.push({ url: PENSION_PROVIDERS, error: e.message });
  }
  const certified = providers
    .filter((x) => x.certified && x.cost_pct != null)
    .sort((a, b) => a.cost_pct - b.cost_pct);
  const cases = p.pension_age
    ? [[Math.max(18, p.pension_age), p.pension_children]]
    : [30, 45, 55].flatMap((age) => [0, 1].map((children) => [age, children]));
  const candidates = cases.flatMap(([age, children]) =>
    [360, 1800].map((contribution) => {
      const model = evaluatePension({
        age,
        children,
        contribution_eur: contribution,
        budget_eur: p.budget_eur,
        tax_now_pct: p.income_tax_percent,
      });
      const { base, stress, first_year: first, early_exit: early } = model;
      const kids = children ? `, ${children} ${children > 1 ? 'Kinder' : 'Kind'}` : '';
      return {
        strategy: 'pension_depot',
        verdict: model.verdict,
        title: `Altersvorsorgedepot, ${contribution.toLocaleString('de-DE')} € im Jahr, Alter ${age}${kids}`,
        url: PENSION_LAW,
        location: 'bundesweit ab 1. Januar 2027',
        price_eur: contribution,
        price_kind: 'Jahresbeitrag',
        max_price_eur: 1800,
        reasons: [
          PASSIVE_RULE.text,
          `Der Staat legt im ersten Jahr ${eur(first.subsidy_eur)} auf ${eur(contribution)} (${first.subsidy_pct} %), dazu rund ${eur(first.tax_refund_eur)} Steuererstattung.`,
          `Eigene Einzahlungen ${eur(base.own_payments_eur)} in ${base.paid_years} Jahren, Zulagen ${eur(base.subsidies_eur)}; Gewinn nach Steuern ${eur(base.profit_eur)} statt ${eur(base.plain_profit_eur)} im normalen Depot.`,
          `Rendite nach Steuern ${pct(base.irr_after_labour_pct)} statt ${pct(base.plain_irr_pct)} mit denselben Fonds; bei schwachen Märkten ${pct(stress.irr_after_labour_pct)} statt ${pct(stress.plain_irr_pct)}.`,
          `Ausstieg nach ${early.after_years} Jahren mit Rückzahlung der Förderung: ${pct(early.irr_after_labour_pct)} statt ${pct(early.plain_irr_pct)}.`,
          `Das Geld ist bis 65 gebunden und wird danach über mindestens 20 Jahre ausgezahlt und versteuert.`,
          ...(certified.length
            ? [
                `Günstige zertifizierte Standarddepots: ${certified
                  .slice(0, 4)
                  .map((x) => `${x.name} (${pct(x.cost_pct)})`)
                  .join(', ')}.`,
              ]
            : []),
        ],
        evidence: { law: PENSION_LAW, providers },
        model,
        checks: [
          'Berechtigung klären: rentenversicherungspflichtig beschäftigt, verbeamtet, selbständig oder über den Ehepartner.',
          'Notgroschen und teure Schulden zuerst: Der vorzeitige Ausstieg kostet die Förderung.',
          'Anbieter erst nach Zertifizierung durch das Bundeszentralamt für Steuern wählen, Effektivkosten unter 0,3 %.',
          'Dauerzulageantrag stellen und die Beiträge in der Steuererklärung angeben.',
          'Bestehenden Riester-Vertrag vorher prüfen: Neue Förderung und Altvertrag schließen sich teilweise aus.',
        ],
      };
    }),
  );
  return { found: cases.length, candidates, errors };
}

// The best candidate of every strategy stays on the list, however many another strategy finds.
function shortlist(candidates, limit) {
  const ranked = candidates.filter((c) => !c.by_hand);
  const first = ranked.filter((c, i) => ranked.findIndex((x) => x.strategy === c.strategy) === i);
  const kept = new Set([...first, ...ranked].slice(0, Math.max(limit, first.length)));
  return candidates.filter((c) => c.by_hand || kept.has(c));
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
    auction_land: huntAuctionLand,
    bank_offers: huntBankOffers,
    pension_depot: huntPension,
    court_plots: huntCourtPlots,
    plot_offers: huntPlotOffers,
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
        // A limited bid is worth more where the court may accept any bid.
        (a.verdict === 'BID_LIMIT'
          ? Number(Boolean(b.offer?.limits_lapsed)) - Number(Boolean(a.offer?.limits_lapsed))
          : 0) ||
        (b.model?.base.irr_after_labour_pct ?? -99) - (a.model?.base.irr_after_labour_pct ?? -99),
    );
  const count = (v) => candidates.filter((c) => c.verdict === v).length;
  return {
    status: 'ok',
    investment_ready: false,
    decision_rule: DECISION_RULE.text,
    own_rules: {
      ...(names.includes('bank_offers') ? { bank_offers: INSURED_RULE.text } : {}),
      ...(names.includes('pension_depot') ? { pension_depot: PASSIVE_RULE.text } : {}),
    },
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
    candidates: shortlist(candidates, p.limit),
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
    ...Object.entries(r.own_rules || {}).map(([name, text]) => `Regel für ${name}: ${text}`),
    '',
    '| Urteil | Objekt | Ort | Preis oder Verkehrswert | Höchstpreis oder nötiger Strompreis | Basis-IRR | Stress-IRR | Kapital | gerechnet zum |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const c of r.candidates) {
    // A limited bid is shown at that bid; the figures at the valuation would mislead.
    const limited =
      (c.verdict === 'BID_LIMIT' ||
        (c.verdict === 'MARGINAL' && ['court_plots', 'plot_offers'].includes(c.strategy))) &&
      c.model?.at_max_bid;
    const m = limited || c.model;
    lines.push(
      `| ${labelOf(c)} | [${cell(c.title).replace(/[[\]]/g, '').slice(0, 75)}](${c.url}) | ${cell(c.location)} | ${eur(c.price_eur)} | ${c.model?.required_price_ct ? `ab ${c.model.required_price_ct.toLocaleString('de-DE')} ct` : eur(c.max_price_eur)} | ${pct(m?.base.irr_after_labour_pct)} | ${m ? loss(m.stress.irr_after_labour_pct) : '–'} | ${eur(m?.base.capital_eur)} | ${limited ? 'Höchstpreis' : c.price_kind.split(' ')[0]} |`,
    );
  }
  const passed = r.candidates.filter((c) => RANK[c.verdict] <= 1);
  // Near misses of these two are shown with their steps: the plan cannot lose capital, and land
  // on sale at a fixed price can be checked and bought without a contest.
  const best = r.candidates.filter(
    (c) =>
      passed.includes(c) ||
      (['bank_offers', 'auction_land'].includes(c.strategy) && c.verdict === 'MARGINAL'),
  );
  // Nothing found and nothing read are different results.
  const unread = Object.entries(r.searched ?? {}).filter(([, s]) => !s.found && s.errors);
  if (unread.length)
    lines.push(
      '',
      `Nicht geprüft, weil die Quelle nicht lesbar war: ${unread.map(([name]) => name).join(', ')}.`,
    );
  if (!passed.length && unread.length < Object.keys(r.searched ?? {}).length)
    lines.push('', 'Kein Angebot besteht die Regel oder lohnt ein begrenztes Gebot.');
  for (const c of best) {
    lines.push('', `## ${cell(c.title)}, ${cell(c.location)}`, '');
    for (const x of c.reasons) lines.push(`- ${cell(x)}`);
    if (c.evidence.sources)
      lines.push(`- Quellen: ${Object.values(c.evidence.sources).join(' , ')}`);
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
  const near = nearMissLines(r.candidates);
  if (near.length)
    lines.push('', '## Fast bestanden', '', 'Scheitern knapp; das Urteil bleibt.', '', ...near);
  const open = r.candidates.filter((c) => c.strategy === 'auction_land' && c.verdict === 'UNKNOWN');
  if (open.length)
    lines.push(
      '',
      '## Bodenrichtwert von Hand nachsehen',
      '',
      ...open.map(
        (c) =>
          `- [${cell(c.title).replace(/[[\]]/g, '')}](${c.url}), ${cell(c.location)}: ${c.reasons.map(cell).join(' ')}`,
      ),
    );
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
  if (r.errors.length)
    lines.push(
      `- ${r.errors.length} Quellen waren nicht lesbar, dort können Angebote fehlen:`,
      ...r.errors.slice(0, 5).map((e) => `  - ${e.url}: ${e.error}`),
    );
  return `${lines.join('\n')}\n`;
}
