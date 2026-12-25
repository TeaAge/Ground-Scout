// Open ground let by the month to caravans, motorhomes, trailers and boats: bought, leased, or
// run for an owner who takes a part of the rents. Unlike containers the tenants bring the expensive part along.
import { calculateIRR } from './investment-models.mjs';
import { distanceKm, quantile, classifiedCards } from './live-offers.mjs';
import { fetchPublic } from './network.mjs';
import { withAge } from './offer-age.mjs';
import { BUSINESS_RULE } from './service-business.mjs';
import { YARD_SEARCHES, readGround } from './storage-yard.mjs';

// Fixed before the first result was known.
export const PLACES = {
  months: 72,
  leave_after: 24,
  most: 40,
  // Only these are gravelled at the start, further ones four at a time once all are let. This
  // step-by-step plan was added after the first result; no price or cost was changed with it.
  first: 8,
  step: 4,
  base: {
    // 3.5 x 8.5 m for the vehicle, the rest is the lane.
    m2: 70,
    price: 1,
    filled: 0.8,
    tenant_every: 1,
    permit: 2000,
    ground_m2: 3,
    surfaced_m2: 0.5,
    running: 45,
    land_resale: 0.9,
    setup_hours: 160,
  },
  stress: {
    m2: 90,
    price: 0.8,
    filled: 0.5,
    tenant_every: 2.5,
    permit: 3500,
    ground_m2: 6,
    surfaced_m2: 2,
    running: 75,
    land_resale: 0.6,
    setup_hours: 220,
  },
  // Tenants stay about three years; each change costs an hour and a half.
  hours: { month: 2, tenant: 1.5, place: 4, stay_months: 36 },
};

/** Month by month: buy, wait until the ground is free, prepare it, let one place after another. */
export function parkingCase(
  {
    bid_eur = 0,
    lease_eur_month = 0,
    fees_eur = null,
    area_m2,
    usable_m2 = area_m2,
    rent_eur,
    wait_months = 2,
    repair_eur = {},
    // The owner's part of the rents instead of a fixed lease; surfaced ground needs little work.
    owner_share = 0,
    surfaced = false,
  },
  scene,
  { change = {} } = {},
  rule = BUSINESS_RULE,
) {
  const s = { ...PLACES[scene], ...change };
  const ground = surfaced ? s.surfaced_m2 : s.ground_m2;
  const rate = rule.hourly_rate_eur;
  const places = Math.min(PLACES.most, Math.floor(usable_m2 / s.m2));
  // Three months' lease as a deposit, returned at the end.
  const deposit = 3 * lease_eur_month;
  const land = bid_eur ? bid_eur + (fees_eur ?? Math.round(bid_eur * 0.075) + 100) : 0;
  const run = (months) => {
    const most_let = places * s.filled;
    let ready = Math.min(PLACES.first, places);
    let setup = Math.round(s.permit + ready * s.m2 * ground + (repair_eur[scene] ?? 0));
    let cash = -land - deposit;
    let lowest = cash;
    let let_out = 0;
    let hours = 0;
    let surplus = 0;
    let h = 0;
    const flows = [{ t: 0, amount: cash }];
    for (let m = 1; m <= months; m++) {
      let paid = 0;
      h = m > wait_months ? PLACES.hours.month : 0.5;
      if (m === wait_months + 1) {
        paid = setup;
        h += s.setup_hours;
      }
      if (m > wait_months + 2) {
        const before = let_out;
        if (let_out + 1 / s.tenant_every > ready && ready < most_let) {
          const more = Math.min(PLACES.step, places - ready);
          paid += more * s.m2 * ground;
          setup += more * s.m2 * ground;
          h += more * PLACES.hours.place;
          ready += more;
        }
        let_out = Math.min(most_let, ready, let_out + 1 / s.tenant_every);
        h += (let_out - before + let_out / PLACES.hours.stay_months) * PLACES.hours.tenant;
      }
      surplus = let_out * rent_eur * s.price * (1 - owner_share) - s.running - lease_eur_month;
      const wear = setup / months;
      const tax = Math.max(0, surplus - wear - h * rate) * (rule.tax_pct / 100);
      cash += surplus - paid;
      lowest = Math.min(lowest, cash);
      hours += h;
      flows.push({ t: m / 12, amount: surplus - paid - tax - h * rate });
    }
    const back = Math.round(bid_eur * s.land_resale) + deposit;
    cash += back;
    flows.at(-1).amount += back;
    const left = flows.reduce((sum, f) => sum + f.amount, 0);
    const irr = calculateIRR(flows);
    return {
      months,
      places,
      let_out: Math.round(let_out * 10) / 10,
      setup_eur: Math.round(setup),
      settled_eur_month: Math.round(surplus),
      hours_month: Math.round(h * 10) / 10,
      hours: Math.round(hours),
      profit_before_tax_eur: Math.round(cash),
      earned_per_hour_eur: Math.round((cash / hours) * 10) / 10,
      capital_eur: Math.round(-lowest),
      surplus_after_own_pay_eur: Math.round(left),
      irr_after_own_pay_pct: irr == null || left < 0 ? null : Math.round(irr * 10) / 10,
    };
  };
  const whole = run(PLACES.months);
  // Leased ground that never carries itself is given back after two years.
  return !bid_eur && whole.settled_eur_month < 0 ? run(PLACES.leave_after) : whole;
}

export function judgeParking(input, options = {}, rule = BUSINESS_RULE) {
  const budget = options.budget_eur ?? 20000;
  const base = parkingCase(input, 'base', options, rule);
  const stress = parkingCase(input, 'stress', options, rule);
  const ok =
    base.surplus_after_own_pay_eur > 0 &&
    (base.irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct &&
    Math.max(base.capital_eur, stress.capital_eur) <= budget &&
    -stress.profit_before_tax_eur <= (budget * rule.max_loss_share_of_budget_pct) / 100;
  const safe = stress.profit_before_tax_eur >= rule.stress_profit_min_eur;
  return { verdict: !ok ? 'REJECT' : safe ? 'PASS' : 'MARGINAL', base, stress };
}

/** Highest bid in steps of 250 €; null when no price works. */
export function highestBid(input, options, wanted = ['PASS', 'MARGINAL']) {
  let best = null;
  for (let bid_eur = 250; bid_eur <= 60000; bid_eur += 250)
    if (wanted.includes(judgeParking({ ...input, bid_eur }, options).verdict)) best = bid_eur;
  return best;
}

/** Highest monthly lease for the whole ground in steps of 10 €; null when even free ground fails. */
export function highestLease(input, options, wanted = ['PASS', 'MARGINAL']) {
  let best = null;
  for (let lease_eur_month = 0; lease_eur_month <= 3000; lease_eur_month += 10) {
    if (!wanted.includes(judgeParking({ ...input, lease_eur_month }, options).verdict)) break;
    best = lease_eur_month;
  }
  return best;
}

export const PARKING_SEARCHES = {
  rent: [
    'stellplatz-wohnwagen',
    'stellplatz-wohnmobil',
    'außenstellplatz-wohnwagen',
    'abstellplatz-wohnwagen',
    'stellplatz-boot',
    'stellplatz-anhänger',
    'dauerstellplatz-wohnmobil',
    'stellplatz-wohnwagen-wohnmobil-boot',
  ],
  ground: YARD_SEARCHES.ground,
};

const ROOF =
  /halle|überdacht|scheune|carport|garage|innen(?:stell|platz)|dach|schuppen|unterstell/i;
const NO_PLACE = /\bsuchen?\b|gesucht|gesuch|verkauf|campingplatz|dauercamp|saisonplatz|tausch/i;

/** Monthly price of one open place for a caravan or motorhome, or null. */
export function readPlace(card) {
  const fits =
    card.latitude != null &&
    card.price_eur >= 15 &&
    card.price_eur <= 150 &&
    /stellpl|abstell|parkpl|stellfl/i.test(card.title) &&
    /wohn(?:wagen|mobil)|caravan|camper|boot/i.test(`${card.title} ${card.text}`) &&
    !NO_PLACE.test(card.title) &&
    !ROOF.test(card.title);
  return fits ? { ...card, rent_eur: card.price_eur } : null;
}

/** Open places offered nearby; a seller with ten adverts in one place counts once per price. */
export function placesNear(places, spot, km = 30) {
  const seen = new Map();
  for (const p of places) {
    const d = distanceKm(p, spot);
    if (d != null && d <= km) seen.set(`${p.location}:${p.rent_eur}`, p);
  }
  const list = [...seen.values()];
  const at = (share) =>
    list.length
      ? Math.round(
          quantile(
            list.map((p) => p.rent_eur),
            share,
          ),
        )
      : null;
  return {
    offers: list.length,
    places: new Set(list.map((p) => p.location)).size,
    q25: at(0.25),
    median: at(0.5),
  };
}

const listURL = (term, page) =>
  `https://www.kleinanzeigen.de/s-${page > 1 ? `seite:${page}/` : ''}${encodeURIComponent(term)}/k0`;

/** Reads what open places cost and which ground stands empty, and pairs both. */
export async function findParking({
  searches = PARKING_SEARCHES,
  pages = 3,
  min_m2 = 1000,
  owner_share = 0.5,
  pause_ms = 700,
  fetchImpl = fetchPublic,
  budget_eur = 20000,
} = {}) {
  const errors = [];
  const cards = new Map();
  let stop = false;
  for (const term of [...searches.rent, ...searches.ground])
    for (let page = 1; page <= pages && !stop; page++) {
      const url = listURL(term, page);
      try {
        const list = classifiedCards((await fetchImpl(url)).text);
        for (const c of list) cards.set(c.id, c);
        if (list.length < 20) page = pages;
      } catch (error) {
        errors.push({ source: url, error: error.message });
        stop = /HTTP 4(01|03|29)/.test(error.message);
      }
      await new Promise((done) => setTimeout(done, pause_ms));
    }
  const all = withAge([...cards.values()]);
  const places = all.map(readPlace).filter(Boolean);
  const options = { budget_eur };
  const grounds = all
    .map(readGround)
    .filter((g) => g && g.area_m2 >= min_m2)
    .map((g) => {
      const near = placesNear(places, g);
      // The lower quarter: a newcomer without a fence or a camera asks less than the others.
      const input = { area_m2: g.area_m2, rent_eur: near.q25, surfaced: SURFACED.test(said(g)) };
      const known = near.places >= 2;
      const shared = known ? judgeParking({ ...input, owner_share }, options) : null;
      return {
        id: g.id,
        url: g.url,
        title: g.title,
        location: g.location,
        area_m2: g.area_m2,
        eur_m2: g.eur_m2,
        age_days: g.age_days ?? null,
        surfaced: input.surfaced,
        near,
        verdict: shared?.verdict ?? 'UNKNOWN',
        base: shared?.base ?? null,
        stress: shared?.stress ?? null,
        highest_lease_eur_m2: known
          ? Math.round(((highestLease(input, options) ?? 0) / g.area_m2) * 100) / 100
          : null,
      };
    });
  const rank = { PASS: 0, MARGINAL: 1, REJECT: 2, UNKNOWN: 3 };
  grounds.sort(
    (a, b) => rank[a.verdict] - rank[b.verdict] || (b.age_days ?? -1) - (a.age_days ?? -1),
  );
  return { places, grounds, owner_share, errors };
}

const SURFACED = /befestigt|schotter|asphalt|gepflastert|pflaster|beton/i;
const said = (card) => `${card.title} ${card.text}`;
const LABEL = { PASS: 'besteht', MARGINAL: 'knapp', REJECT: 'abgelehnt', UNKNOWN: 'nicht prüfbar' };
const eur = (n) => (n == null ? '–' : `${Math.round(n).toLocaleString('de-DE')} €`);
const de = (n) => (n == null ? '–' : String(n).replace('.', ','));

export function parkingMarkdown(
  { places, grounds, owner_share, errors },
  { budget_eur = 20000 } = {},
) {
  const rents = places.map((p) => p.rent_eur);
  const at = (share) => (rents.length ? eur(quantile(rents, share)) : '–');
  const options = { budget_eur };
  const example = [1200, 2000, 3000].flatMap((area_m2) =>
    [40, 50, 60].map((rent_eur) => {
      const input = { area_m2, rent_eur, surfaced: true };
      const r = judgeParking({ ...input, owner_share }, options);
      const lease = highestLease(input, options);
      return `| ${area_m2.toLocaleString('de-DE')} m² | ${rent_eur} € | ${LABEL[r.verdict]} | ${eur(r.base.settled_eur_month)} | ${de(r.base.hours_month)} | ${eur(r.base.capital_eur)} | ${eur(r.stress.profit_before_tax_eur)} | ${lease == null ? 'keine' : `${de(Math.round((lease / area_m2) * 100) / 100)} €/m²`} | ${eur(highestBid({ area_m2, rent_eur }, options))} |`;
    }),
  );
  const row = (g) =>
    `| [${g.location}](${g.url}) | ${g.area_m2.toLocaleString('de-DE')} m² | ${g.age_days ?? '–'} | ${de(g.eur_m2)} € | ${g.highest_lease_eur_m2 == null ? '–' : `${de(g.highest_lease_eur_m2)} €`} | ${g.near.q25 ?? '–'} / ${g.near.median ?? '–'} € (${g.near.offers}) | ${LABEL[g.verdict]} | ${eur(g.base?.settled_eur_month)} | ${eur(g.stress?.profit_before_tax_eur)} | ${g.surfaced ? 'befestigt' : ''} |`;
  return `${[
    '# Stellplätze für Wohnwagen und Wohnmobile',
    '',
    `Gelesen: ${places.length} Angebote für offene Stellplätze, Miete im Monat: unteres Viertel ${at(0.25)}, Mitte ${at(0.5)}, oberes Viertel ${at(0.75)}. Das sind verlangte, keine bezahlten Mieten.`,
    '',
    '## Was trägt ein Platz?',
    '',
    `Spalten „Urteil“ bis „Schlechter Fall“: Der Eigentümer bekommt ${owner_share * 100} % der Mieten und keine feste Pacht, die Fläche ist befestigt. Plan: ${PLACES.base.m2} m² je Fahrzeug mit Fahrgasse, höchstens ${PLACES.base.filled * 100} % belegt, jeden Monat ein neuer Mieter. Schlechter Fall: ${PLACES.stress.m2} m², 20 % weniger Miete, höchstens ${PLACES.stress.filled * 100} % belegt, alle ${de(PLACES.stress.tenant_every)} Monate ein Mieter. Laufzeit ${PLACES.months / 12} Jahre.`,
    '',
    '| Fläche | Miete je Platz | Urteil | Überschuss im Monat vor Steuern | Stunden im Monat | Geldeinsatz | Schlechter Fall gesamt | höchste feste Pacht | höchster Kaufpreis (unbefestigt) |',
    '| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...example,
    '',
    '## Leere Flächen ab 1.000 m²',
    '',
    'Gerechnet mit dem unteren Viertel der Stellplatzmieten im Umkreis von 30 km aus mindestens zwei Orten. Je länger eine Fläche im Netz steht, desto eher lässt der Eigentümer über eine Umsatzbeteiligung reden.',
    '',
    '| Ort | Fläche | Tage im Netz | verlangte Pacht je m² | tragbare feste Pacht je m² | Stellplatzmiete (Angebote) | mit Umsatzbeteiligung | Überschuss im Monat | Schlechter Fall gesamt | Boden |',
    '| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- |',
    ...(grounds.length ? grounds.map(row) : ['| keine | | | | | | | | | |']),
    '',
    'Angenommen, nicht belegt: wie schnell Mieter kommen, Belegung, Stunden, Kosten der Genehmigung und dass ein Eigentümer überhaupt zustimmt.',
    '',
    '- [ ] Zuerst eine Warteliste sammeln, dann mit Eigentümern reden. Kein Geld ausgeben, bevor beides steht.',
    '- [ ] Bauamt fragen: Gewerbliches Abstellen fremder Fahrzeuge ist meist eine Nutzungsänderung. Im Außenbereich geht es nicht.',
    '- [ ] Vertrag mit fester Laufzeit; sonst kann der Eigentümer den gefüllten Platz selbst übernehmen.',
    '- [ ] Umsatzsteuer: Stellplätze für Fahrzeuge sind steuerpflichtig, die Kleinunternehmergrenze beachten.',
    ...(errors.length
      ? ['', '## Fehler', '', ...errors.map((e) => `- ${e.source}: ${e.error}`)]
      : []),
  ].join('\n')}\n`;
}
