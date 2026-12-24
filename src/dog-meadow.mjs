// Fenced dog meadows let by the hour. Real bookings are counted in public calendars; places that
// can be leased come from classified ads; demand depends on how many people live nearby.
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { clean, deNumber } from './core.mjs';
import { calculateIRR } from './investment-models.mjs';
import { classifiedCards, distanceKm } from './live-offers.mjs';
import { fetchPublic } from './network.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

// Towns with 20,000 people or more: name, people, latitude, longitude (Wikidata, December 2026).
const TOWNS = JSON.parse(readFileSync(new URL('./german-towns.json', import.meta.url), 'utf8'));

// Operators that show their bookings to everyone. Only times are read, never names.
export const MEADOW_CALENDARS = [
  {
    place: 'Taucha bei Leipzig',
    area_m2: 9000,
    list_price_eur: 9,
    latitude: 51.38,
    longitude: 12.49,
    kind: 'digital',
    id: 'fa4ecbb32468d5c8474b',
    page: 'https://canicross-leipzig.de/hundewiese/',
  },
  {
    place: 'Ampfing',
    area_m2: 2500,
    list_price_eur: 12,
    latitude: 48.26,
    longitude: 12.41,
    kind: 'supersaas',
    id: 'INNsiderAmpfing/Hundewiese_Ampfing',
    page: 'https://www.astrid-sperlich.de/hundewiese/',
  },
  {
    place: 'Eberswalde-Sommerfelde',
    area_m2: 5000,
    list_price_eur: 13,
    latitude: 52.83,
    longitude: 13.88,
    kind: 'supersaas',
    id: 'deine-hundewiese/Buchung',
    page: 'https://www.deine-hundewiese.de/',
  },
];

export const peopleAround = (spot, radius_km = 20) =>
  TOWNS.filter(
    ([, , latitude, longitude]) => distanceKm(spot, { latitude, longitude }) <= radius_km,
  ).reduce((sum, [, people]) => sum + people, 0);

const two = (n) => String(n).padStart(2, '0');

/** The last full months before a day, oldest first, as [year, month]. */
export function fullMonths(now = new Date(), count = 12) {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - count + i, 1));
    return [d.getUTCFullYear(), d.getUTCMonth() + 1];
  });
}

export function monthURL(calendar, [year, month]) {
  if (calendar.kind === 'supersaas')
    return `https://www.supersaas.de/schedule/${calendar.id}?view=month&day=10&month=${month}&year=${year}`;
  const next = month === 12 ? [year + 1, 1] : [year, month + 1];
  return `https://api.kalender.digital/event?timeZone=Europe/Berlin&startDate=${year}-${two(month)}-01%2000:00:00&endDate=${next[0]}-${two(next[1])}-01%2000:00:00&capabilityId=${calendar.id}`;
}

// The operator's own entries are not customers.
const OWN = /canicross|kurs|training|\bCC\b|gesperrt|geschlossen|mähen|scooter/i;

/** Booked times of one month; entries longer than six hours are closures or events. */
export function countBookings(calendar, [year, month], text) {
  let hours;
  if (calendar.kind === 'supersaas') {
    const list = /var app\s*=\s*(\[[^;]*\])/.exec(text)?.[1];
    if (!list) throw new Error('Kalender nicht lesbar.');
    hours = [...list.matchAll(/\[(\d{10}),(\d{10}),/g)]
      .filter((m) => {
        // The month view also shows days of the neighbouring months.
        const d = new Date((Number(m[1]) + 3600) * 1000);
        return d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month;
      })
      .map((m) => (m[2] - m[1]) / 3600);
  } else {
    hours = JSON.parse(text)
      .filter((e) => String(e.start_date).startsWith(`${year}-${two(month)}`))
      .filter((e) => !OWN.test(`${e.title ?? ''} ${e.who ?? ''}`))
      .map((e) => (Date.parse(e.end_date) - Date.parse(e.start_date)) / 3600000);
  }
  return hours.filter((h) => h > 0 && h <= 6).length;
}

export async function countCalendars({
  calendars = MEADOW_CALENDARS,
  now = new Date(),
  months = 12,
  pause_ms = 300,
  fetchImpl = fetchPublic,
} = {}) {
  const errors = [];
  const counted = await Promise.all(
    calendars.map(async (calendar) => {
      const by_month = [];
      for (const month of fullMonths(now, months)) {
        const url = monthURL(calendar, month);
        try {
          by_month.push(countBookings(calendar, month, (await fetchImpl(url)).text));
        } catch (error) {
          errors.push({ source: url, error: error.message });
          break;
        }
        await new Promise((done) => setTimeout(done, pause_ms));
      }
      const whole = by_month.length === months;
      return {
        ...calendar,
        by_month,
        per_month: whole ? Math.round(by_month.reduce((a, b) => a + b, 0) / months) : null,
        people: peopleAround(calendar),
      };
    }),
  );
  return { counted, errors };
}

// Counted on 24 December 2026 for December 2025 to November 2026; a run replaces them.
// Taucha is the exception, not the rule: calendars at the edge of Bremen, Bielefeld and Munich and
// in Cologne, seen only ahead and in winter, held 5 to 15 bookings a month. The plan therefore uses
// the ordinary places, however many people live nearby, and the bad case the upper end of the weak.
export const COUNTED = { best: 189, small: 37 };

export const MEADOW = {
  weak: 15,
  // Taucha asks 9 € and earns about 7.40 € an hour, because regulars buy subscriptions.
  paid_of_list: 0.8,
  base: { price: 15, ramp: 12, other: 110, setup: 1.0, owner: 0.5 },
  stress: { price: 12, ramp: 12, other: 130, setup: 1.25, owner: 0.6 },
  // Booking platforms leave the owner 75 to 85 %, but he then keeps gate, cleaning and calls. An
  // operator who takes all of that over has to offer at least half.
  months: 36,
  // Bookings in Taucha that fall outside usual club hours (Tuesday and Thursday evening, Saturday,
  // Sunday morning).
  beside_club: 0.65,
  // A lease can be ended after a year; a shared ground after three months' notice.
  leave_after: { lease: 12, share: 6 },
  setup: { lease_fenced: 2500, lease_open: 9500, share: 1200 },
  setup_hours: { lease_fenced: 80, lease_open: 200, share: 60 },
  hours: { lease: 9, share: 4, per_booking: 0.05 },
};

/** One place month by month. way: 'lease' (fixed rent) or 'share' (owner gets part of the takings). */
export function meadowCase(
  { rent_eur = 0, way = 'lease', fenced = true },
  scene,
  counts = COUNTED,
  rule = BUSINESS_RULE,
) {
  const s = MEADOW[scene];
  const kind = way === 'share' ? 'share' : fenced ? 'lease_fenced' : 'lease_open';
  const bookings =
    (scene === 'base' ? counts.small : MEADOW.weak) * (way === 'share' ? MEADOW.beside_club : 1);
  const paid = s.price * MEADOW.paid_of_list;
  const setup = MEADOW.setup[kind] * s.setup;
  const rate = rule.hourly_rate_eur;
  const month = (part) => {
    const takings = bookings * part * paid;
    const owner = way === 'share' ? takings * s.owner : rent_eur;
    return takings - owner - (way === 'share' ? s.other * 0.6 : s.other);
  };
  const settled = month(1);
  const months = settled < 0 ? MEADOW.leave_after[way] : MEADOW.months;
  const hours_month = MEADOW.hours[way] + bookings * MEADOW.hours.per_booking;
  const flows = [{ t: 0, amount: -setup - MEADOW.setup_hours[kind] * rate }];
  let cash = -setup;
  let lowest = cash;
  for (let m = 1; m <= months; m++) {
    const surplus = month(Math.min(1, 0.3 + (0.7 * m) / s.ramp));
    const tax = Math.max(0, surplus - hours_month * rate) * (rule.tax_pct / 100);
    cash += surplus;
    lowest = Math.min(lowest, cash);
    flows.push({ t: m / 12, amount: surplus - tax - hours_month * rate });
  }
  const irr = calculateIRR(flows);
  const left = flows.reduce((sum, f) => sum + f.amount, 0);
  return {
    months,
    bookings_month: Math.round(bookings),
    settled_eur_month: Math.round(settled),
    hours_month: Math.round(hours_month),
    earned_per_hour_eur: Math.round((settled / hours_month) * 10) / 10,
    profit_before_tax_eur: Math.round(cash),
    capital_eur: Math.round(-lowest),
    surplus_after_own_pay_eur: Math.round(left),
    irr_after_own_pay_pct: irr == null || left < 0 ? null : Math.round(irr * 10) / 10,
  };
}

export function judgeMeadow(
  input,
  { budget_eur = 20000, counts = COUNTED } = {},
  rule = BUSINESS_RULE,
) {
  const base = meadowCase(input, 'base', counts, rule);
  const stress = meadowCase(input, 'stress', counts, rule);
  const ok =
    base.surplus_after_own_pay_eur > 0 &&
    (base.irr_after_own_pay_pct ?? -100) >= rule.base_irr_min_pct &&
    Math.max(base.capital_eur, stress.capital_eur) <= budget_eur &&
    -stress.profit_before_tax_eur <= (budget_eur * rule.max_loss_share_of_budget_pct) / 100;
  return {
    verdict: !ok
      ? 'REJECT'
      : stress.profit_before_tax_eur >= rule.stress_profit_min_eur
        ? 'PASS'
        : 'MARGINAL',
    base,
    stress,
  };
}

/** Highest monthly rent (steps of 10 €) that is not rejected; null when even free land fails. */
export function highestRent(input, options, wanted = ['PASS', 'MARGINAL']) {
  let best = null;
  for (let rent_eur = 0; rent_eur <= 2000; rent_eur += 10) {
    if (!wanted.includes(judgeMeadow({ ...input, way: 'lease', rent_eur }, options).verdict)) break;
    best = rent_eur;
  }
  return best;
}

export const MEADOW_SEARCHES = [
  'hundeplatz',
  'hundewiese',
  'hundewiese-mieten',
  'eingezäunte-wiese',
  'wiese-zu-verpachten',
  'grundstück-verpachten-eingezäunt',
];
const listURL = (term, page) =>
  `https://www.kleinanzeigen.de/s-${page > 1 ? `seite:${page}/` : ''}${encodeURIComponent(term)}/k0`;

const WANTED = /gesuch|\bsuchen?\b|gesucht/i;
const GOODS =
  /versand|direkt kaufen|playmobil|lego|schleich|hundebox|decke|kissen|bett\b|box\b|autositz|anhänger|zauntor|haus\b|zimmer|buch\b|pferd/i;
const HOURLY = /pro stunde|je stunde|\/\s*(?:std|stunde)|stundenweise|std\.? mieten|einzelvermiet/i;
const GROUND = /hundeplatz|hundewiese|wiese|gelände|grundstück|freilauf|weide/i;
const LET = /pacht|miet|zu vergeben|abzugeben/i;

/** Sorts one advert: someone wants a place, lets one by the hour, or leases a whole place. */
export function readMeadowAd(card) {
  const text = `${card.title} ${card.text}`;
  if (!GROUND.test(card.title) || card.latitude == null) return null;
  if (WANTED.test(text)) return /hund/i.test(text) ? { ...card, kind: 'wanted' } : null;
  if (GOODS.test(text)) return null;
  if (HOURLY.test(text) && /hund/i.test(text)) return { ...card, kind: 'rival' };
  if (!LET.test(text) && !/hundeplatz|hundewiese/i.test(card.title)) return null;
  return { ...card, kind: 'place' };
}

/** Monthly rent and equipment from the full advert. */
export function readTerms(text, card = {}) {
  const t = clean(text);
  const money = '(\\d{1,3}(?:\\.\\d{3})+|\\d+)(?:,\\d{1,2})?\\s*(?:€|euro)?';
  const month =
    new RegExp(
      `(?:monatspacht|monatsmiete|monatliche[rn]? (?:pacht|miete))\\D{0,12}${money}`,
      'i',
    ).exec(t) ??
    new RegExp(
      `${money}\\s*(?:VB\\s*)?(?:im monat|pro monat|\\/\\s*monat|mtl|monatlich)`,
      'i',
    ).exec(t);
  const year =
    new RegExp(`(?:jahrespacht|pacht (?:pro|im) jahr)\\D{0,12}${money}`, 'i').exec(t) ??
    new RegExp(`${money}\\s*(?:VB\\s*)?(?:im jahr|pro jahr|\\/\\s*jahr|jährlich)`, 'i').exec(t);
  const area = /(\d{1,3}(?:\.\d{3})+|\d{3,6})\s*(?:m²|m2|qm|quadratmeter)/i.exec(t);
  const price = card.price_eur >= 20 && card.price_eur <= 2000 ? card.price_eur : null;
  return {
    rent_eur: month ? deNumber(month[1]) : year ? Math.round(deNumber(year[1]) / 12) : price,
    rent_known: Boolean(month || year),
    area_m2: card.area_m2 ?? (area ? deNumber(area[1]) : null),
    fenced: /eingez|umzäun|eingefried|zaun/i.test(t) && !/nicht eingez|ohne zaun/i.test(t),
    dogs: /hund/i.test(t),
    power: /strom/i.test(t),
    water: /wasser/i.test(t),
    free_from: /(?:verfügbar|frei) (?:am|ab)\s*:?\s*([\d.]{6,10})/i.exec(t)?.[1] ?? null,
    hourly: HOURLY.test(t),
  };
}

export async function findMeadows({
  searches = MEADOW_SEARCHES,
  pages = 2,
  max_details = 25,
  pause_ms = 700,
  fetchImpl = fetchPublic,
  budget_eur = 20000,
  counts = COUNTED,
} = {}) {
  const ads = new Map();
  const errors = [];
  const blocked = (error) => /HTTP 4(01|03|29)/.test(error.message);
  const rest = () => new Promise((done) => setTimeout(done, pause_ms));
  let stop = false;
  for (const term of searches)
    for (let page = 1; page <= pages && !stop; page++) {
      const url = listURL(term, page);
      try {
        const cards = classifiedCards((await fetchImpl(url)).text);
        for (const ad of cards.map(readMeadowAd)) if (ad) ads.set(ad.id, ad);
        if (cards.length < 20) page = pages;
      } catch (error) {
        errors.push({ source: url, error: error.message });
        stop = blocked(error);
      }
      await rest();
    }
  const all = [...ads.values()];
  const near = (spot, kind, km) =>
    all.filter((a) => a.kind === kind && a.id !== spot.id && distanceKm(a, spot) <= km).length;
  const places = all
    .filter((a) => a.kind === 'place')
    .map((a) => ({ ...a, people: peopleAround(a) }))
    .sort((a, b) => b.people - a.people);
  const found = [];
  for (const ad of places.slice(0, max_details)) {
    if (stop) break;
    try {
      const { document } = parseHTML((await fetchImpl(ad.url)).text);
      const text = document.querySelector('#viewad-description-text')?.textContent ?? '';
      const terms = readTerms(`${ad.title}. ${text}`, ad);
      // Without a size, a fence or a lease it is a service or a thing, not a place.
      const real = terms.fenced || terms.area_m2 || /pacht/i.test(text);
      if (real && !terms.hourly && !(terms.area_m2 && terms.area_m2 < 800)) {
        const input = { fenced: terms.fenced };
        const options = { budget_eur, counts };
        found.push({
          id: ad.id,
          url: ad.url,
          title: ad.title,
          location: ad.location,
          people: ad.people,
          ...terms,
          wanted_near: near(ad, 'wanted', 40),
          rivals_near: near(ad, 'rival', 20),
          highest_rent_eur: highestRent(input, options),
          safe_rent_eur: highestRent(input, options, ['PASS']),
          ...(terms.rent_eur == null
            ? { verdict: 'UNKNOWN' }
            : judgeMeadow({ ...input, rent_eur: terms.rent_eur }, options)),
        });
      }
    } catch (error) {
      errors.push({ source: ad.url, error: error.message });
      stop = blocked(error);
    }
    await rest();
  }
  const rank = { PASS: 0, MARGINAL: 1, UNKNOWN: 2, REJECT: 3 };
  found.sort(
    (a, b) =>
      Number(b.dogs) - Number(a.dogs) || rank[a.verdict] - rank[b.verdict] || b.people - a.people,
  );
  const count = (kind) => all.filter((a) => a.kind === kind).length;
  return {
    places: found,
    not_read: Math.max(0, places.length - max_details),
    wanted: count('wanted'),
    rivals: count('rival'),
    errors,
  };
}

const LABEL = { PASS: 'besteht', MARGINAL: 'knapp', REJECT: 'abgelehnt', UNKNOWN: 'nicht prüfbar' };
const whole = (n) => Math.round(n).toLocaleString('de-DE');
const eur = (n) => (n == null ? '–' : `${whole(n)} €`);

export function meadowMarkdown({ counted, found, counts, errors, budget_eur = 20000 }) {
  const row = (name, input) => {
    const r = judgeMeadow(input, { budget_eur, counts });
    return `| ${name} | ${LABEL[r.verdict]} | ${r.base.bookings_month} | ${eur(r.base.settled_eur_month)} | ${r.base.hours_month} | ${eur(r.base.capital_eur)} | ${eur(r.stress.profit_before_tax_eur)} |`;
  };
  const top = highestRent({}, { budget_eur, counts });
  const open = found.places.length
    ? found.places.map(
        (p) =>
          `| [${p.location}](${p.url}) | ${p.title.slice(0, 60).replaceAll('|', '/')} | ${p.area_m2 ? `${whole(p.area_m2)} m²` : '?'} | ${p.fenced ? 'ja' : 'nein'} | ${whole(p.people)} | ${eur(p.rent_eur)}${p.rent_eur != null && !p.rent_known ? ' ?' : ''} | ${eur(p.highest_rent_eur)} | ${LABEL[p.verdict]} | ${p.wanted_near} / ${p.rivals_near}${p.free_from ? ` · frei ab ${p.free_from}` : ''} |`,
      )
    : ['| keine | | | | | | | | |'];
  return `${[
    '# Eingezäunte Hundewiese stundenweise vermieten',
    '',
    'Kunden buchen online, das Tor öffnet mit einem Zahlencode. Viel Arbeit am Anfang, danach wenige Stunden im Monat; wachsen heißt: weiterer Platz.',
    '',
    '## Gezählte Buchungen in öffentlichen Kalendern (letzte zwölf volle Monate)',
    '',
    '| Ort | Einwohner im Umkreis von 20 km (Städte ab 20.000) | Listenpreis je Stunde | Buchungen im Monat | schwächster bis stärkster Monat |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...counted.map(
      (c) =>
        `| [${c.place}](${c.page}) | ${whole(c.people)} | ${c.list_price_eur} € | ${c.per_month ?? 'nicht lesbar'} | ${c.by_month.length ? `${Math.min(...c.by_month)} bis ${Math.max(...c.by_month)}` : '–'} |`,
    ),
    '',
    '## Rechnung je Platz',
    '',
    `Plan: so viele Buchungen wie die gewöhnlichen gezählten Plätze, nicht wie der beste. Schlechter Fall: ${MEADOW.weak} Buchungen im Monat, die Obergrenze dessen, was Kalender bei Bremen, Bielefeld, München und Köln im Winter im Voraus zeigten. Listenpreis ${MEADOW.base.price} € (schlecht ${MEADOW.stress.price} €), davon kommen ${MEADOW.paid_of_list * 100} % an. Überschuss im Monat vor Steuern und eigener Arbeit.`,
    '',
    '| Weg | Urteil | Buchungen im Monat | Überschuss im Monat | Stunden im Monat | Geldeinsatz | Schlechter Fall gesamt |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: |',
    row(
      `Freie Stunden eines Vereins- oder Schulplatzes, Eigentümer erhält ${MEADOW.base.owner * 100} %`,
      { way: 'share' },
    ),
    row('Fertiger Platz, 100 € Pacht im Monat', { rent_eur: 100 }),
    row('Offene Wiese, 100 € Pacht im Monat, Zaun selbst gebaut', { rent_eur: 100, fenced: false }),
    '',
    `Höchste tragbare Pacht für einen fertigen Platz: ${top == null ? 'keine, auch geschenkt nicht' : `${eur(top)} im Monat`}.`,
    '',
    '## Plätze und Wiesen zur Pacht',
    '',
    `In denselben Anzeigen: ${found.wanted} Gesuche nach eingezäunten Flächen für Hunde, ${found.rivals} Angebote zur stundenweisen Miete.${found.not_read ? ` ${found.not_read} Flächen in dünn besiedelten Gegenden wurden nicht gelesen.` : ''}`,
    '',
    '| Ort | Anzeige | Fläche | Zaun | Einwohner in 20 km | Pacht im Monat | Höchstpacht | Urteil | Gesuche in 40 km / Konkurrenten in 20 km |',
    '| --- | --- | ---: | --- | ---: | ---: | ---: | --- | --- |',
    ...open,
    '',
    'Angenommen, nicht belegt: Anteil eines neuen Platzes, Preis, Stunden, Einrichtung und dass ein Eigentümer teilt. Ein Fragezeichen heißt: Preis der Anzeige, Zeitraum unklar.',
    '',
    '- [ ] Genehmigung: Im Außenbereich lehnen Gerichte Hundewiesen und Zäune meist ab. Nur Plätze nehmen, deren Nutzung als Hundeplatz schriftlich genehmigt ist, oder vorher eine Bauvoranfrage stellen.',
    '- [ ] Erlaubt der Pachtvertrag des Vereins die Weitergabe? Oft gehört der Platz der Gemeinde.',
    '- [ ] Konkurrenz im Umkreis von 20 km, auch Hundeschulen, von Hand suchen.',
    '- [ ] Vor dem Vertrag mindestens 20 Hundehalter, die eine Zehnerkarte vorbestellen.',
    '- [ ] Haftpflicht, die das stundenweise Vermieten an Fremde ausdrücklich einschließt.',
    ...(errors.length
      ? ['', '## Fehler', '', ...errors.map((e) => `- ${e.source}: ${e.error}`)]
      : []),
  ].join('\n')}\n`;
}
