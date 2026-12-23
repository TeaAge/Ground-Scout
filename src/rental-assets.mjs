// Things on wheels that people rent for a weekend. How often they really go out is counted in the
// public booking calendars of renters, because adverts and guides only quote hopes.
import { calculateIRR } from './investment-models.mjs';
import { fetchPublic } from './network.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

const KOBA = 'https://koba-sauna.de/mietpark/';
// Pages with the calendar plugin "WP Booking System" that let every visitor page back.
export const CALENDARS = [
  ...[
    ['Oslo, 4 Personen', 'fasssauna-mieten/fasssauna-oslo-mieten/', 40],
    ['Stockholm, 4 Personen', 'fasssauna-mieten/fasssauna-stockholm-mieten/', 40],
    ['Riga, 6 Personen', 'fasssauna-mieten/fasssauna-riga-mieten/', 60],
    ['Fulda, 6 Personen', 'fasssauna-mieten/fasssauna-fulda-mieten/', 60],
    ['Amsterdam, 8 Personen', 'fasssauna-mieten/fasssauna-amsterdam-mieten/', 80],
    ['Helsinki, 10 Personen', 'fasssauna-mieten/fasssauna-helsinki-mieten/', 100],
  ].map(([name, path, day_eur]) => ({
    kind: 'sauna',
    name: `Eichenzell, ${name}`,
    url: KOBA + path,
    day_eur,
  })),
  {
    kind: 'sauna',
    name: 'Ludwigsburg',
    url: 'https://spalivo.de/buchungsanfrage-mobilen-sauna/',
    day_eur: 135,
  },
  {
    kind: 'hot_tub',
    name: 'Eichenzell, Prag',
    url: `${KOBA}hot-tub-mieten/hot-tub-prag-mieten/`,
    day_eur: 80,
  },
  {
    kind: 'cooler',
    name: 'Königswinter',
    url: 'https://www.damm-klimatechnik.de/leistungen/kuehlanhaenger/',
    day_eur: 65,
  },
];

// Longer blocks are repairs, a winter break or the owner's own use, not a rental.
const MAX_RENTAL_DAYS = 12;

export function parseCalendar(html) {
  const tag = /<div class="wpbs-container ([^>]*)>/.exec(html ?? '')?.[1];
  if (!tag) return null;
  const data = Object.fromEntries(
    [...tag.matchAll(/data-([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]),
  );
  const names = [
    ...html.matchAll(/wpbs-legend-item-icon-(\d+)"[\s\S]{0,900}?legend-item-name"?>([^<]*)</g),
  ];
  const booked = names.filter((m) => /gebucht|belegt|reserviert/i.test(m[2])).map((m) => m[1]);
  return {
    data,
    // Half days at the start and at the end of a booking.
    booked: new Set([...booked, data.changeover_start, data.changeover_end].filter(Boolean)),
    start: data.changeover_start,
  };
}

export const parseMonth = (html) =>
  [
    ...String(html ?? '').matchAll(
      /class="wpbs-date ([^"]*)"[^>]*?data-year="(\d+)" data-month="(\d+)" data-day="(\d+)"/g,
    ),
  ].map((m) => ({
    day: Date.UTC(m[2], m[3] - 1, m[4]) / 86400000,
    id: /legend-item-(\d+)/.exec(m[1])?.[1],
  }));

export function countRentals(days, { booked, start }) {
  const runs = [];
  for (const { day, id } of [...new Map(days.map((d) => [d.day, d])).values()].sort(
    (a, b) => a.day - b.day,
  )) {
    if (!booked.has(id)) continue;
    const last = runs.at(-1);
    if (last && day - last.to === 1 && id !== start) last.to = day;
    else runs.push({ from: day, to: day, halves: id === start });
  }
  const rentals = runs.filter((r) => r.to - r.from < MAX_RENTAL_DAYS);
  return {
    rentals: rentals.length,
    // With half days a weekend from Friday to Monday covers four days and three nights.
    rented_days: rentals.reduce(
      (sum, r) => sum + Math.max(1, r.to - r.from + (r.halves ? 0 : 1)),
      0,
    ),
    blocked_days: runs
      .filter((r) => !rentals.includes(r))
      .reduce((sum, r) => sum + r.to - r.from + 1, 0),
  };
}

export async function measureCalendar({ url }, { year, fetcher = fetchPublic, pauseMs = 900 }) {
  const calendar = parseCalendar((await fetcher(url)).text);
  if (!calendar) throw new Error('Kein lesbarer Kalender.');
  const days = [];
  for (let month = 1; month <= 12; month++) {
    const body = new URLSearchParams({
      ...calendar.data,
      action: 'wpbs_refresh_calendar',
      current_year: String(year),
      current_month: String(month),
    }).toString();
    const answer = await fetcher(new URL('/wp-admin/admin-ajax.php', url).href, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      timeout_ms: 30000,
    });
    days.push(...parseMonth(answer.text));
    await new Promise((done) => setTimeout(done, pauseMs));
  }
  const first = Date.UTC(year, 0, 1) / 86400000;
  const last = Date.UTC(year, 11, 31) / 86400000;
  return countRentals(
    days.filter((d) => d.day >= first && d.day <= last),
    calendar,
  );
}

export const median = (values) => {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  return v.length ? (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2 : null;
};

// Fixed before the first result was known. A newcomer never reaches the number of an established
// rental yard in the plan, and gets half of that in the bad case.
export const SCENES = {
  base: { share: [0.5, 0.75, 0.75], price: 1, resale: 0.55 },
  stress: { share: [0.25, 0.375, 0.375], price: 0.85, resale: 0.4 },
};

export const ASSETS = {
  sauna: {
    title: 'Mobile Fasssauna mit Holzofen auf Anhänger vermieten',
    price_eur: 7500,
    price_note: 'neu mit Anhänger 5.600 bis 9.000 € laut Herstellerseiten',
    day_eur: 80,
    day_note: 'übliche Tagespreise 55 bis 110 €',
    hours_per_rental: 2.5,
    rules: [
      'Nur mit Anhänger- und Betriebshaftpflicht, die gewerbliche Vermietung und den Holzofen ausdrücklich nennt.',
      'Hauptuntersuchung für vermietete Anhänger jedes Jahr. Beim Selbstbau Zulassung und Ladungssicherung vorher mit einer Prüfstelle klären.',
      'Brand und Kohlenmonoxid sind die größten Gefahren: Abstand zum Holz, CO-Melder, Löscher, schriftliche Einweisung.',
    ],
  },
  cooler: {
    title: 'Kühlanhänger vermieten',
    price_eur: 7800,
    price_note: 'gebraucht, Baujahr 2019, 1,5 t; neu ab rund 7.200 €',
    day_eur: 65,
    day_note: 'übliche Tagespreise 45 bis 120 €',
    hours_per_rental: 2,
    rules: [
      'Hauptuntersuchung jedes Jahr, Versicherung für gewerbliche Vermietung, Kühlgerät warten.',
    ],
  },
};

export function evaluateRental(asset, { rentals, days_per_rental }, rule = BUSINESS_RULE) {
  const start = asset.price_eur + 800; // registration, website, contract, accessories
  const run = (name, forced) => {
    const scene = SCENES[name];
    const flows = [{ t: 0, amount: -start }];
    let hours = 0;
    let profit = -start;
    for (const [i, share] of scene.share.entries()) {
      const n = forced ?? Math.round(rentals * share);
      const income = n * days_per_rental * asset.day_eur * scene.price;
      // Liability from 284 €, own damage 2.15 % of the value, inspection, adverts, firm liability, wear.
      const fixed = 284 + asset.price_eur * 0.0215 + 80 + 300 + 150 + asset.price_eur * 0.05;
      const h = n * asset.hours_per_rental + 60;
      const resale = i === scene.share.length - 1 ? asset.price_eur * scene.resale : 0;
      const cash = income - fixed - n * 10 + resale;
      const write_off = start / scene.share.length;
      const surplus = cash - h * rule.hourly_rate_eur - write_off;
      flows.push({
        t: i + 1,
        amount: cash - h * rule.hourly_rate_eur - (Math.max(0, surplus) * rule.tax_pct) / 100,
      });
      hours += h;
      profit += cash;
    }
    const irr = calculateIRR(flows);
    return {
      rentals: scene.share.map((s) => forced ?? Math.round(rentals * s)),
      profit_before_tax_eur: Math.round(profit),
      hours: Math.round(hours),
      earned_per_hour_eur: Math.round((profit / hours) * 10) / 10,
      surplus_after_own_pay_eur: Math.round(flows.reduce((sum, f) => sum + f.amount, 0)),
      irr_after_own_pay_pct: irr == null ? null : Math.round(irr * 10) / 10,
    };
  };
  const base = run('base');
  const stress = run('stress');
  const need = (ok) => {
    for (let n = 1; n <= 100; n++) if (ok(run('base', n))) return n;
    return null;
  };
  return {
    capital_eur: start,
    base,
    stress,
    rentals_for_money_back: need((r) => r.profit_before_tax_eur >= 0),
    rentals_for_rule: need((r) => r.irr_after_own_pay_pct >= rule.base_irr_min_pct),
    verdict:
      base.irr_after_own_pay_pct >= rule.base_irr_min_pct &&
      stress.profit_before_tax_eur >= rule.stress_profit_min_eur
        ? 'PASS'
        : 'REJECT',
  };
}

export async function findRentals({ year = new Date().getUTCFullYear() - 1, ...options } = {}) {
  const errors = [];
  const hosts = Map.groupBy(CALENDARS, (c) => new URL(c.url).host);
  // One request at a time for each website.
  const measured = (
    await Promise.all(
      [...hosts.values()].map(async (list) => {
        const rows = [];
        for (const calendar of list)
          try {
            rows.push({
              ...calendar,
              year,
              ...(await measureCalendar(calendar, { year, ...options })),
            });
          } catch (e) {
            errors.push({ url: calendar.url, error: String(e.message || e) });
            if (/\b(?:403|429)\b/.test(e.message)) break;
          }
        return rows;
      }),
    )
  ).flat();
  const ideas = Object.entries(ASSETS).flatMap(([kind, asset]) => {
    const rows = measured.filter((m) => m.kind === kind);
    const rentals = median(rows.map((m) => m.rentals));
    if (!rentals) return [];
    const days_per_rental = median(
      rows.filter((m) => m.rentals).map((m) => m.rented_days / m.rentals),
    );
    const result = evaluateRental(asset, { rentals, days_per_rental });
    return {
      kind,
      ...asset,
      rentals,
      days_per_rental,
      units: rows.length,
      ...result,
      // One calendar proves nothing.
      verdict: rows.length < 3 ? 'UNKNOWN' : result.verdict,
    };
  });
  return { year, measured, ideas, errors };
}

const eur = (n) => `${Math.round(n).toLocaleString('de-DE')} €`;
const one = (n) => String(Math.round(n * 10) / 10).replace('.', ',');
export function rentalMarkdown({ year, measured, ideas, errors }) {
  const word = {
    PASS: 'besteht',
    REJECT: 'abgelehnt',
    UNKNOWN: 'nicht prüfbar, zu wenige Kalender',
  };
  const lines = [
    '# Vermieten statt verkaufen: was wirklich gebucht wird',
    '',
    `Gezählt in öffentlichen Buchungskalendern für ${year}. Blöcke über ${MAX_RENTAL_DAYS} Tage gelten als Sperre. Gebucht heißt nicht sicher bezahlt.`,
    '',
    '| Gerät | Mieten | vermietete Tage | gesperrte Tage | Preis je Tag ab | Umsatz höchstens |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...measured.map(
      (m) =>
        `| [${m.name}](${m.url}) | ${m.rentals} | ${m.rented_days} | ${m.blocked_days} | ${eur(m.day_eur)} | ${eur(m.rented_days * m.day_eur)} |`,
    ),
  ];
  for (const x of ideas)
    lines.push(
      '',
      `## ${x.title}: ${word[x.verdict]}`,
      '',
      `- Startgeld: ${eur(x.capital_eur)} (${x.price_note}). Preis je Tag ${eur(x.day_eur)} (${x.day_note}).`,
      `- Gemessen: im Mittel (Median) ${one(x.rentals)} Mieten im Jahr mit ${one(x.days_per_rental)} Tagen, ${x.units} Geräte.`,
      `- Plan, drei Jahre mit ${x.base.rentals.join(' / ')} Mieten: ${eur(x.base.profit_before_tax_eur)} Gewinn vor Steuer, ${one(x.base.earned_per_hour_eur)} € je Stunde bei ${x.base.hours} Stunden, ${x.base.irr_after_own_pay_pct == null ? '–' : one(x.base.irr_after_own_pay_pct)} % im Jahr nach bezahlter Arbeit und Steuer.`,
      `- Schlechter Fall mit ${x.stress.rentals.join(' / ')} Mieten: ${eur(x.stress.profit_before_tax_eur)}, ${one(x.stress.earned_per_hour_eur)} € je Stunde.`,
      `- Geld zurück ab ${x.rentals_for_money_back ?? 'über 100'} Mieten im Jahr, Regel erfüllt ab ${x.rentals_for_rule ?? 'über 100'}.`,
      ...x.rules.map((r) => `- ${r}`),
    );
  if (errors.length)
    lines.push('', '## Fehler', '', ...errors.map((e) => `- ${e.url}: ${e.error}`));
  return `${lines.join('\n')}\n`;
}
