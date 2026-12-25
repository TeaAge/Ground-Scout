// Shipping containers let by the month, set up at the customer's place or on a small leased yard.
// Containers cost the same everywhere, their rent does not: cheap ground is paired with what
// containers earn nearby.
import { parseHTML } from 'linkedom';
import { clean, deNumber } from './core.mjs';
import { calculateIRR } from './investment-models.mjs';
import { classifiedCards, distanceKm, quantile } from './live-offers.mjs';
import { fetchPublic } from './network.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

// Fixed before the first result was known.
export const YARD = {
  // A 20-foot container covers 15 m²; the other half is the lane in front of it.
  m2_per_container: 30,
  first: 4,
  most: 16,
  months: 60,
  // A lease of ground usually binds for two years.
  leave_after: 24,
  base: {
    container: 1900,
    resale: 0.5,
    land_resale: 0.9,
    setup: 3500,
    running: 60,
    price: 1,
    filled: 0.8,
    tenant_every: 1.5,
    setup_hours: 120,
  },
  stress: {
    container: 2200,
    resale: 0.35,
    land_resale: 0.6,
    setup: 6000,
    running: 90,
    price: 0.85,
    filled: 0.5,
    tenant_every: 4,
    setup_hours: 160,
  },
  hours: { month: 3, tenant: 1.5, container: 0.1 },
};

/** The yard month by month. More containers are bought only when three quarters are let. */
export function yardCase(
  { ground_eur_month = 0, area_m2, rent_eur, land = null },
  scene,
  { budget_eur = 20000 } = {},
  rule = BUSINESS_RULE,
) {
  const s = YARD[scene];
  const room = Math.min(YARD.most, Math.floor(area_m2 / YARD.m2_per_container));
  const rate = rule.hourly_rate_eur;
  const run = (months) => {
    // Bought ground leaves less money for the first containers.
    const land_eur = land ? land.price_eur + land.costs_eur + (land.repair_eur ?? 0) : 0;
    const affordable = Math.floor((budget_eur - land_eur - s.setup) / s.container);
    let owned = Math.max(0, Math.min(YARD.first, room, land ? affordable : YARD.first));
    let bought = owned;
    // Three months' rent as a deposit, returned at the end.
    const deposit = 3 * ground_eur_month;
    let cash = -s.setup - owned * s.container - deposit - land_eur;
    let lowest = cash;
    let let_out = 0;
    let hours = s.setup_hours;
    let settled = 0;
    let settled_hours = 0;
    const flows = [{ t: 0, amount: cash - s.setup_hours * rate }];
    for (let m = 1; m <= months; m++) {
      let_out = Math.min(owned * s.filled, let_out + 1 / s.tenant_every);
      const h =
        YARD.hours.month + owned * YARD.hours.container + YARD.hours.tenant / s.tenant_every;
      hours += h;
      const surplus = let_out * rent_eur * s.price - ground_eur_month - s.running;
      let spent = 0;
      // Nothing is bought in the last two years: it would not come back in time.
      if (
        let_out >= owned * 0.75 &&
        owned < room &&
        m <= months - 24 &&
        cash + surplus - s.container >= -budget_eur
      ) {
        spent = s.container;
        owned++;
        bought++;
      }
      const wear = (bought * s.container * (1 - s.resale)) / YARD.months;
      const tax = Math.max(0, surplus - wear - h * rate) * (rule.tax_pct / 100);
      cash += surplus - spent;
      lowest = Math.min(lowest, cash);
      settled = surplus;
      settled_hours = h;
      flows.push({ t: m / 12, amount: surplus - spent - tax - h * rate });
    }
    const back =
      owned * s.container * s.resale + deposit + (land ? land.price_eur * s.land_resale : 0);
    cash += back;
    flows.at(-1).amount += back;
    const left = flows.reduce((sum, f) => sum + f.amount, 0);
    const irr = calculateIRR(flows);
    return {
      months,
      containers: owned,
      let_out: Math.round(let_out * 10) / 10,
      settled_eur_month: Math.round(settled),
      hours_month: Math.round(settled_hours * 10) / 10,
      hours: Math.round(hours),
      profit_before_tax_eur: Math.round(cash),
      earned_per_hour_eur: Math.round((cash / hours) * 10) / 10,
      capital_eur: Math.round(-lowest),
      surplus_after_own_pay_eur: Math.round(left),
      irr_after_own_pay_pct: irr == null || left < 0 ? null : Math.round(irr * 10) / 10,
    };
  };
  const whole = run(YARD.months);
  if (whole.settled_eur_month >= 0) return whole;
  return run(YARD.leave_after);
}

// Containers set up at the customer's own place: no ground, no permit for a yard, and a container
// is bought only when an order is there. Fixed before the first result was known.
// Rent asked in Germany in November 2026: 72 to 150 € net a month, middle 95 €, delivery extra
// (containereu.com). The American market leader reports to the stock exchange supervisor that a
// storage container stays let for over 45 months and that 51 to 60 % of its fleet is let
// (WillScot, form 10-K for 2025); the plan counts on twelve months only.
export const ROAMING = {
  months: 60,
  leave_after: 18,
  most: 20,
  base: {
    rent: 85,
    container: 1900,
    resale: 0.5,
    setup: 1200,
    running: 90,
    order_every: 1.5,
    stay: 12,
    paid: 0.85,
    trip: 0,
    setup_hours: 80,
  },
  stress: {
    rent: 72,
    container: 2200,
    resale: 0.35,
    setup: 1800,
    running: 120,
    order_every: 4,
    stay: 6,
    paid: 0.75,
    trip: 150,
    setup_hours: 100,
  },
  hours: { month: 2, order: 4 },
};

/** Containers at customers' places month by month; `change` replaces single assumptions. */
export function roamingCase(scene, { budget_eur = 20000, change = {} } = {}, rule = BUSINESS_RULE) {
  const s = { ...ROAMING[scene], ...change };
  const rate = rule.hourly_rate_eur;
  // Nothing is bought in the last two years, and nothing after a year when it is given up early.
  const run = (months, last_buy) => {
    let owned = 0;
    let out = 0;
    let cash = -s.setup;
    let lowest = cash;
    let hours = s.setup_hours;
    let settled = 0;
    const h = ROAMING.hours.month + ROAMING.hours.order / s.order_every;
    const flows = [{ t: 0, amount: cash - s.setup_hours * rate }];
    for (let m = 1; m <= months; m++) {
      const wanted = out + 1 / s.order_every - out / s.stay;
      let spent = 0;
      if (
        wanted > owned &&
        owned < ROAMING.most &&
        m <= last_buy &&
        cash - s.container >= -budget_eur
      ) {
        spent = s.container;
        owned++;
      }
      out = Math.min(owned, wanted);
      const surplus = out * s.rent * s.paid - s.running - s.trip / s.order_every;
      const wear = (owned * s.container * (1 - s.resale)) / ROAMING.months;
      const tax = Math.max(0, surplus - wear - h * rate) * (rule.tax_pct / 100);
      cash += surplus - spent;
      lowest = Math.min(lowest, cash);
      hours += h;
      settled = surplus;
      flows.push({ t: m / 12, amount: surplus - spent - tax - h * rate });
    }
    const back = owned * s.container * s.resale;
    cash += back;
    flows.at(-1).amount += back;
    const left = flows.reduce((sum, f) => sum + f.amount, 0);
    const irr = calculateIRR(flows);
    return {
      months,
      containers: owned,
      let_out: Math.round(out * 10) / 10,
      settled_eur_month: Math.round(settled),
      hours_month: Math.round(h * 10) / 10,
      hours: Math.round(hours),
      profit_before_tax_eur: Math.round(cash),
      earned_per_hour_eur: Math.round((cash / hours) * 10) / 10,
      capital_eur: Math.round(-lowest),
      surplus_after_own_pay_eur: Math.round(left),
      irr_after_own_pay_pct: irr == null || left < 0 ? null : Math.round(irr * 10) / 10,
    };
  };
  const whole = run(ROAMING.months, ROAMING.months - 24);
  return whole.settled_eur_month >= 0 ? whole : run(ROAMING.leave_after, 12);
}

const verdictOf = (base, stress, budget, rule) => {
  const ok =
    base.surplus_after_own_pay_eur > 0 &&
    (base.irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct &&
    Math.max(base.capital_eur, stress.capital_eur) <= budget &&
    -stress.profit_before_tax_eur <= (budget * rule.max_loss_share_of_budget_pct) / 100;
  if (!ok) return 'REJECT';
  return stress.profit_before_tax_eur >= rule.stress_profit_min_eur ? 'PASS' : 'MARGINAL';
};

export function judgeRoaming(options = {}, rule = BUSINESS_RULE) {
  const base = roamingCase('base', options, rule);
  const stress = roamingCase('stress', options, rule);
  return { verdict: verdictOf(base, stress, options.budget_eur ?? 20000, rule), base, stress };
}

/** Longest wait between two orders, in months, with which the plan still meets the rule. */
export function slowestOrders(options = {}, rule = BUSINESS_RULE) {
  let best = null;
  for (let n = 5; n <= 80; n += 5) {
    const change = { ...options.change, order_every: n / 10 };
    const base = roamingCase('base', { ...options, change }, rule);
    if (!((base.irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct)) break;
    best = n / 10;
  }
  return best;
}

export function judgeYard(input, options = {}, rule = BUSINESS_RULE) {
  const base = yardCase(input, 'base', options, rule);
  const stress = yardCase(input, 'stress', options, rule);
  return { verdict: verdictOf(base, stress, options.budget_eur ?? 20000, rule), base, stress };
}

/** Highest rent for the ground in steps of 10 €; null when even free ground fails. */
export function highestGroundRent(input, options, wanted = ['PASS', 'MARGINAL']) {
  let best = null;
  for (let ground_eur_month = 0; ground_eur_month <= 4000; ground_eur_month += 10) {
    if (!wanted.includes(judgeYard({ ...input, ground_eur_month }, options).verdict)) break;
    best = ground_eur_month;
  }
  return best;
}

/** Highest price for ground that is bought, in steps of 250 €; null when no price works. */
export function highestLandPrice(input, options, wanted = ['PASS', 'MARGINAL']) {
  let best = null;
  for (let price_eur = 0; price_eur <= 60000; price_eur += 250) {
    // Transfer tax and court fees; a court sale needs no notary.
    const land = { ...input.land, price_eur, costs_eur: Math.round(price_eur * 0.075) + 100 };
    if (wanted.includes(judgeYard({ ...input, land }, options).verdict)) best = price_eur;
  }
  return best;
}

export const YARD_SEARCHES = {
  box: [
    'lagercontainer-mieten',
    'seecontainer-mieten',
    'container-selfstorage',
    'selfstorage-container',
    'lagercontainer-zu-vermieten',
  ],
  ground: [
    'freifläche-mieten',
    'lagerplatz-mieten',
    'lagerfläche-außen',
    'freifläche-gewerbe',
    'stellfläche-container',
    'gewerbegrundstück-mieten',
    'lagerplatz-zu-vermieten',
    'freifläche-zu-verpachten',
  ],
};

const NOT_FOR_LET =
  /\bsuchen?\b|gesucht|gesuch|kaufen|verkauf|anhänger|wohncontainer|bürocontainer|toilet|absetz|abroll|müll|kühl|10 ?fu(?:ß|ss)|\b[1-9] ?(?:qm|m²|m2)/i;
const SOLD = /verkauf|kaufpreis|\bsuchen?\b|gesucht|gesuch|anhänger/i;
const ROOFED = /halle|büro|wohnwagen|wohnmobil|haus|hotel|wohnung|keller|raum|garage|scheune/i;

/** Monthly rent of one container, or null. */
export function readBox(card) {
  const fits =
    card.latitude != null &&
    card.price_eur >= 45 &&
    card.price_eur <= 260 &&
    /container/i.test(card.title) &&
    !NOT_FOR_LET.test(card.title);
  return fits ? { ...card, rent_eur: card.price_eur } : null;
}

/** Open ground for storage with its size and monthly rent, or null. */
export function readGround(card) {
  if (card.latitude == null || SOLD.test(`${card.title} ${card.text}`)) return null;
  if (ROOFED.test(card.title)) return null;
  if (
    !/freifl|lagerplatz|abstellfl|außenfl|stellfläche|gewerbegrund|hoffläche|lagerfläche/i.test(
      card.title,
    )
  )
    return null;
  const each =
    /(\d+(?:[.,]\d+)?)\s*(?:€|euro)\s*(?:\/|pro|je)\s*(?:m²|qm|m2)/i.exec(
      `${card.title} ${card.text}`,
    )?.[1] ?? null;
  const area = card.area_m2;
  if (!area || area < YARD.first * YARD.m2_per_container) return null;
  const said = each ? Number(each.replace(',', '.')) : null;
  // The price field holds either the whole rent or the rent for one square metre.
  const whole = card.price_eur > 15 ? card.price_eur : null;
  const eur_m2 = whole ? whole / area : (card.price_eur ?? said);
  if (!eur_m2 || eur_m2 > 8 || eur_m2 < 0.05) return null;
  return { ...card, area_m2: area, eur_m2: Math.round(eur_m2 * 100) / 100 };
}

const listURL = (term, page) =>
  `https://www.kleinanzeigen.de/s-${page > 1 ? `seite:${page}/` : ''}${encodeURIComponent(term)}/k0`;

/** Rents nearby; one seller with ten adverts in one place counts once per price. */
export function rentsNear(boxes, spot, km = 30) {
  const seen = new Map();
  for (const b of boxes) {
    const d = distanceKm(b, spot);
    if (d != null && d <= km) seen.set(`${b.location}:${b.rent_eur}`, b);
  }
  const list = [...seen.values()];
  return {
    offers: list.length,
    places: new Set(list.map((b) => b.location)).size,
    q25: list.length
      ? Math.round(
          quantile(
            list.map((b) => b.rent_eur),
            0.25,
          ),
        )
      : null,
    median: list.length
      ? Math.round(
          quantile(
            list.map((b) => b.rent_eur),
            0.5,
          ),
        )
      : null,
  };
}

const HINTS = [
  [/teilfl|auch teil|ab \d+ ?(?:m²|qm|m2)|teilbar/i, 'Teilfläche möglich'],
  [/container/i, 'Container erwähnt'],
  [/gewerbegebiet|industriegebiet/i, 'Gewerbe- oder Industriegebiet'],
  [/eingezäunt|umzäunt|zaun/i, 'Zaun'],
  [/befestigt|geschottert|schotter|asphalt|gepflastert|beton/i, 'befestigt'],
  [/keine (?:unter|weiter)vermiet|nicht unterverm/i, 'Untervermietung verboten'],
  [/befristet|übergangsweise|zwischennutz/i, 'nur befristet'],
];

export async function findYards({
  searches = YARD_SEARCHES,
  pages = 3,
  max_details = 20,
  pause_ms = 700,
  fetchImpl = fetchPublic,
  budget_eur = 20000,
} = {}) {
  const errors = [];
  const cards = new Map();
  const rest = () => new Promise((done) => setTimeout(done, pause_ms));
  const blocked = (error) => /HTTP 4(01|03|29)/.test(error.message);
  let stop = false;
  for (const term of [...searches.box, ...searches.ground])
    for (let page = 1; page <= pages && !stop; page++) {
      const url = listURL(term, page);
      try {
        const list = classifiedCards((await fetchImpl(url)).text);
        for (const c of list) cards.set(c.id, c);
        if (list.length < 20) page = pages;
      } catch (error) {
        errors.push({ source: url, error: error.message });
        stop = blocked(error);
      }
      await rest();
    }
  const all = [...cards.values()];
  const boxes = all.map(readBox).filter(Boolean);
  const options = { budget_eur };
  const yards = all
    .map(readGround)
    .filter(Boolean)
    .map((g) => {
      const near = rentsNear(boxes, g);
      const whole = Math.round(g.eur_m2 * g.area_m2);
      // Only as much ground as sixteen containers need, if the owner lets a part.
      const part_m2 = Math.min(g.area_m2, YARD.most * YARD.m2_per_container);
      const input = { area_m2: g.area_m2, rent_eur: near.q25 };
      const known = near.places >= 2;
      return {
        id: g.id,
        url: g.url,
        title: g.title,
        location: g.location,
        area_m2: g.area_m2,
        eur_m2: g.eur_m2,
        ground_eur_month: whole,
        near,
        part_m2,
        highest_ground_eur: known ? highestGroundRent(input, options) : null,
        ...(known
          ? judgeYard({ ...input, ground_eur_month: whole }, options)
          : { verdict: 'UNKNOWN' }),
        part: known
          ? judgeYard(
              {
                ...input,
                area_m2: part_m2,
                ground_eur_month: Math.round(part_m2 * g.eur_m2),
              },
              options,
            )
          : null,
      };
    });
  const rank = { PASS: 0, MARGINAL: 1, REJECT: 2, UNKNOWN: 3 };
  const best = (y) => Math.min(rank[y.verdict], y.part ? rank[y.part.verdict] + 0.5 : 9);
  yards.sort(
    (a, b) =>
      best(a) - best(b) ||
      (b.highest_ground_eur ?? -1) / b.area_m2 - (a.highest_ground_eur ?? -1) / a.area_m2,
  );
  for (const y of yards.slice(0, max_details)) {
    if (stop) break;
    try {
      const { document } = parseHTML((await fetchImpl(y.url)).text);
      const text = clean(document.querySelector('#viewad-description-text')?.textContent ?? '');
      y.notes = HINTS.filter(([re]) => re.test(`${y.title} ${text}`)).map(([, note]) => note);
      y.other_eur_m2 = [
        ...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:€|euro)\s*(?:\/|pro|je)\s*(?:m²|qm|m2)/gi),
      ].map((m) => deNumber(m[1]));
    } catch (error) {
      errors.push({ source: y.url, error: error.message });
      stop = blocked(error);
    }
    await rest();
  }
  return { boxes, yards, errors };
}

const LABEL = { PASS: 'besteht', MARGINAL: 'knapp', REJECT: 'abgelehnt', UNKNOWN: 'nicht prüfbar' };
const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);

export function yardMarkdown({ boxes, yards, errors }, { budget_eur = 20000 } = {}) {
  const rents = boxes.map((b) => b.rent_eur);
  const { base, stress } = YARD;
  const example = [70, 100, 130, 160].map((rent_eur) => {
    const input = { area_m2: 480, rent_eur };
    const top = highestGroundRent(input, { budget_eur });
    const r = judgeYard({ ...input, ground_eur_month: top ?? 0 }, { budget_eur });
    return `| ${rent_eur} € | ${top == null ? 'keine' : `${eur(top)} (${(top / 480).toFixed(2).replace('.', ',')} €/m²)`} | ${r.base.containers} | ${eur(r.base.settled_eur_month)} | ${String(r.base.hours_month).replace('.', ',')} | ${eur(r.stress.profit_before_tax_eur)} |`;
  });
  const row = (y) => {
    const use = y.part && y.verdict === 'REJECT' && y.part.verdict !== 'REJECT' ? y.part : y;
    return `| [${y.location}](${y.url}) | ${y.area_m2} m² | ${String(y.eur_m2).replace('.', ',')} € | ${y.near.q25 ?? '–'} / ${y.near.median ?? '–'} € (${y.near.offers}) | ${LABEL[y.verdict]} | ${y.part ? `${LABEL[y.part.verdict]} (${y.part_m2} m²)` : '–'} | ${use.base ? `${eur(use.base.settled_eur_month)}, ${use.base.containers} Container` : '–'} | ${use.stress ? eur(use.stress.profit_before_tax_eur) : '–'} | ${(y.notes ?? []).join(', ') || '–'} |`;
  };
  const roam = judgeRoaming({ budget_eur });
  const roamRow = (name, r) =>
    `| ${name} | ${r.containers} | ${eur(r.settled_eur_month)} | ${String(r.hours_month).replace('.', ',')} | ${eur(r.capital_eur)} | ${eur(r.profit_before_tax_eur)} in ${r.months} Monaten | ${r.irr_after_own_pay_pct == null ? 'unter 0' : String(r.irr_after_own_pay_pct).replace('.', ',')} % |`;
  return `${[
    '# Lagercontainer vermieten',
    '',
    `Gelesen: ${boxes.length} Angebote für Mietcontainer, Miete im Monat: unteres Viertel ${rents.length ? eur(quantile(rents, 0.25)) : '–'}, Mitte ${rents.length ? eur(quantile(rents, 0.5)) : '–'}, oberes Viertel ${rents.length ? eur(quantile(rents, 0.75)) : '–'}. Das sind verlangte, keine bezahlten Mieten.`,
    '',
    `## Weg 1: Container beim Kunden aufstellen – ${LABEL[roam.verdict]}`,
    '',
    `Gekauft wird erst auf Bestellung, die Lieferung zahlt der Kunde. Plan: ${eur(ROAMING.base.rent)} Miete, alle ${String(ROAMING.base.order_every).replace('.', ',')} Monate eine Bestellung für ${ROAMING.base.stay} Monate. Schlechter Fall: ${eur(ROAMING.stress.rent)}, alle ${ROAMING.stress.order_every} Monate eine Bestellung für ${ROAMING.stress.stay} Monate, Abbruch nach ${ROAMING.leave_after} Monaten.`,
    '',
    '| Fall | Container | Überschuss im Monat vor Steuern | Stunden im Monat | Geldeinsatz | Gewinn oder Verlust vor Steuern | Rendite nach bezahlter Eigenarbeit und Steuern |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    roamRow('Plan', roam.base),
    roamRow('Schlecht', roam.stress),
    '',
    'Belegt ist nur die Trägheit der Kunden beim Marktführer in den USA (über 45 Monate Mietdauer, 51 bis 60 % der Flotte vermietet, Jahresbericht 2025 von WillScot). Wie viele Bestellungen ein Neuling in Deutschland bekommt, ist unbelegt: zuerst inserieren, dann kaufen.',
    '',
    '## Weg 2: Eigener kleiner Lagerplatz auf gepachteter Fläche',
    '',
    'Vier Container aufstellen, monatlich vermieten und erst dann weitere kaufen, wenn drei Viertel belegt sind.',
    '',
    '### Welche Pacht trägt der Platz?',
    '',
    `Gerechnet mit 480 m². Plan: Container ${eur(base.container)}, Einrichtung samt Genehmigung ${eur(base.setup)}, höchstens ${base.filled * 100} % belegt, alle ${String(base.tenant_every).replace('.', ',')} Monate ein neuer Mieter. Schlechter Fall: Container ${eur(stress.container)}, Einrichtung ${eur(stress.setup)}, 15 % weniger Miete, höchstens ${stress.filled * 100} % belegt, nur alle ${stress.tenant_every} Monate ein Mieter.`,
    '',
    '| Miete je Container | höchste Pacht im Monat | Container nach fünf Jahren | Überschuss im Monat vor Steuern | Stunden im Monat | Schlechter Fall gesamt |',
    '| ---: | ---: | ---: | ---: | ---: | ---: |',
    ...example,
    '',
    '### Angebotene Flächen',
    '',
    'Gerechnet mit dem unteren Viertel der Containermieten im Umkreis von 30 km; dafür braucht es Angebote aus mindestens zwei Orten.',
    '',
    '| Ort | Fläche | Pacht je m² | Containermiete (Angebote) | ganze Fläche | nur ein Teil | Überschuss im Monat | Schlechter Fall gesamt | Hinweise |',
    '| --- | ---: | ---: | ---: | --- | --- | ---: | ---: | --- |',
    ...(yards.length ? yards.map(row) : ['| keine | | | | | | | | |']),
    '',
    'Angenommen, nicht belegt: wie schnell Mieter kommen, Belegung, Stunden und Kosten der Genehmigung.',
    '',
    '- [ ] Pachtvertrag nur unter der Bedingung, dass die Baugenehmigung für vermietete Lagercontainer kommt. Container zum Vermieten brauchen eine.',
    '- [ ] Untervermietung und freie Zufahrt rund um die Uhr schriftlich erlaubt, Kündigung nach höchstens zwei Jahren möglich.',
    '- [ ] Zehn Betriebe und Privatleute in der Nähe fragen; Vormerkungen sammeln, bevor Container gekauft werden.',
    '- [ ] Bei Mitbewerbern anrufen: Gibt es Wartelisten oder leere Container?',
    ...(errors.length
      ? ['', '## Fehler', '', ...errors.map((e) => `- ${e.source}: ${e.error}`)]
      : []),
  ].join('\n')}\n`;
}
