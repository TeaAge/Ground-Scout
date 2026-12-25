// Small public service contracts: how many firms really bid (official German procurement data)
// and what a one-vehicle school transport firm earns after its own hours are paid.
import { assertAllowed } from './network.mjs';
import { inflateRawSync } from 'node:zlib';
import { calculateIRR } from './investment-models.mjs';
import { BUSINESS_RULE } from './service-business.mjs';

const API = 'https://oeffentlichevergabe.de/api';
export const exportURL = (month) => `${API}/notice-exports?pubMonth=${month}&format=csv.zip`;
export const noticeURL = (id) => `${API}/notices/${encodeURIComponent(id)}`;

// Work an unskilled founder can do, by the start of the official category number (CPV).
export const TRADES = [
  // 60112 (scheduled bus lines) is left out: it takes a fleet of large buses.
  ['60000', 'Fahrdienst, meist Schüler'],
  ['60100', 'Fahrdienst, meist Schüler'],
  ['6012', 'Fahrdienst, meist Schüler'],
  ['6013', 'Fahrdienst, meist Schüler'],
  ['6014', 'Fahrdienst, meist Schüler'],
  ['6017', 'Fahrdienst, meist Schüler'],
  ['90511', 'Müll und Papierkörbe einsammeln'],
  ['9061', 'Straßen kehren'],
  ['9062', 'Winterdienst'],
  ['9063', 'Winterdienst'],
  ['9091', 'Gebäude reinigen'],
  ['7731', 'Grünflächen pflegen'],
  ['6416', 'Post und Kurier'],
  ['6412', 'Post und Kurier'],
  ['98392', 'Umzüge'],
  ['9834', 'Hausmeister'],
  ['98351', 'Parkplätze betreuen'],
  ['5552', 'Schulessen liefern'],
  ['98371', 'Bestattung und Überführung'],
];
export const tradeOf = (cpv) => TRADES.find(([start]) => String(cpv ?? '').startsWith(start))?.[1];

// Bus lines are often filed under the same numbers as school runs.
const BUS_LINE = /linien|omnibus|öpnv|stadtverkehr|busverkehr|busleistung|versand/i;

/** Files of a ZIP archive as text; only the names asked for are unpacked. */
export function unzip(buffer, names) {
  const b = Buffer.from(buffer);
  const end = b.lastIndexOf(Buffer.from('504b0506', 'hex'));
  if (end < 0) throw new Error('Kein lesbares ZIP-Archiv.');
  const files = {};
  let at = b.readUInt32LE(end + 16);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    const [size, nameLen, extra, comment, start] = [
      b.readUInt32LE(at + 20),
      b.readUInt16LE(at + 28),
      b.readUInt16LE(at + 30),
      b.readUInt16LE(at + 32),
      b.readUInt32LE(at + 42),
    ];
    const name = b.toString('utf8', at + 46, at + 46 + nameLen);
    if (names.includes(name)) {
      const from = start + 30 + b.readUInt16LE(start + 26) + b.readUInt16LE(start + 28);
      const raw = b.subarray(from, from + size);
      files[name] = (b.readUInt16LE(at + 10) === 0 ? raw : inflateRawSync(raw)).toString('utf8');
    }
    at += 46 + nameLen + extra + comment;
  }
  const missing = names.filter((n) => !(n in files));
  if (missing.length) throw new Error(`Im Archiv fehlt: ${missing.join(', ')}`);
  return files;
}

/** Rows of a CSV text as objects, one at a time (quoted fields may hold line breaks). */
export function* csvRows(text) {
  const field = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r?\n|$)/y;
  let head = null;
  let row = [];
  field.lastIndex = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (field.lastIndex < text.length) {
    const m = field.exec(text);
    if (!m) throw new Error('CSV nicht lesbar.');
    row.push(m[1][0] === '"' ? m[1].slice(1, -1).replaceAll('""', '"') : m[1]);
    if (m[2] === ',') continue;
    if (!head) head = row;
    else if (row.length > 1) yield Object.fromEntries(head.map((h, i) => [h, row[i] ?? '']));
    row = [];
  }
}

const FILES = [
  'notice',
  'purpose',
  'classification',
  'procedureLotResult',
  'receivedSubmissions',
  'organisation',
].map((n) => `${n}.csv`);

const number = (text) => {
  const n = Number(String(text).replaceAll("'", ''));
  return text !== '' && Number.isFinite(n) ? n : null;
};

/** One month of official notices: decided lots with their bidders, and open calls. */
export function readMonth(buffer) {
  const files = unzip(buffer, FILES);
  const rows = (name) => csvRows(files[`${name}.csv`]);
  const key = (r) => `${r.noticeIdentifier}|${r.noticeVersion}`;
  const form = new Map();
  for (const r of rows('notice')) form.set(key(r), r);
  const trade = new Map();
  for (const r of rows('classification')) {
    const name = tradeOf(r.mainClassificationCode);
    if (name) trade.set(`${key(r)}|${r.lotIdentifier}`, name);
  }
  const lots = new Map();
  const awards = [];
  for (const r of rows('procedureLotResult')) {
    const name = trade.get(`${key(r)}|${r.lotIdentifier}`) ?? trade.get(`${key(r)}|`);
    if (form.get(key(r))?.formType !== 'result' || !name) continue;
    const lot = {
      key: key(r),
      notice: r.noticeIdentifier,
      lot: r.lotIdentifier,
      trade: name,
      won: r.winnerChosen === 'selec-w',
      no_bid: r.notAwardedReason === 'no-rece',
      bidders: null,
      small_winner: false,
    };
    awards.push(lot);
    lots.set(`${key(r)}|${r.procedureLotResultNumber}`, lot);
  }
  for (const r of rows('receivedSubmissions')) {
    const lot = lots.get(`${key(r)}|${r.procedureLotResultNumber}`);
    const n = number(r.receivedSubmissionsCount);
    if (lot && n !== null && ['', 'tenders'].includes(r.receivedSubmissionsType))
      lot.bidders = Math.max(lot.bidders ?? 0, n);
  }
  // Some buyers report "no bid" although bids came in that were all excluded.
  for (const a of awards) if (a.bidders) a.no_bid = false;
  const buyer = new Map();
  const small = new Set();
  for (const r of rows('organisation')) {
    if (r.organisationRole === 'buyer' && !buyer.has(key(r)))
      buyer.set(key(r), [r.organisationName, r.organisationCity].filter(Boolean).join(', '));
    if (['micro', 'small'].includes(r.winnerSize)) small.add(r.noticeIdentifier);
  }
  for (const a of awards) {
    a.small_winner = small.has(a.notice);
    a.buyer = buyer.get(a.key) ?? '';
    delete a.key;
  }
  const open = new Map();
  for (const r of rows('purpose')) {
    const name = trade.get(`${key(r)}|${r.lotIdentifier}`);
    if (form.get(key(r))?.formType !== 'competition' || !name) continue;
    const call = open.get(r.noticeIdentifier) ?? {
      notice: r.noticeIdentifier,
      trade: name,
      title: '',
      buyer: buyer.get(key(r)) ?? '',
      lots: 0,
    };
    if (r.lotIdentifier) call.lots++;
    if (!r.lotIdentifier || !call.title) call.title = r.title.trim();
    open.set(r.noticeIdentifier, call);
  }
  return { awards, open: [...open.values()] };
}

const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)];
const share = (part, all) => (all ? Math.round((100 * part) / all) : null);

/** Competition per kind of work, least competition first. */
export function competition(awards) {
  const groups = Map.groupBy(awards, (a) => a.trade);
  return [...groups]
    .map(([trade, all]) => {
      const counted = all.filter((a) => a.won && a.bidders);
      return {
        trade,
        lots: all.length,
        counted: counted.length,
        median_bidders: counted.length ? middle(counted.map((a) => a.bidders)) : null,
        single_bidder_pct: share(counted.filter((a) => a.bidders === 1).length, counted.length),
        no_bid_pct: share(all.filter((a) => a.no_bid).length, all.length),
        small_winner_pct: share(
          all.filter((a) => a.won && a.small_winner).length,
          all.filter((a) => a.won).length,
        ),
      };
    })
    .sort((a, b) => (a.median_bidders ?? 99) - (b.median_bidders ?? 99) || b.lots - a.lots);
}

/** Buyers that got no bid at all for some lots; they may often negotiate directly afterwards. */
export function unserved(awards) {
  const lots = awards.filter((a) => a.no_bid && a.buyer);
  return [...Map.groupBy(lots, (a) => `${a.trade}|${a.buyer}`).values()]
    .map((all) => ({
      trade: all[0].trade,
      buyer: all[0].buyer,
      lots: new Set(all.map((a) => a.lot)).size,
      notice: all.at(-1).notice,
    }))
    .sort((a, b) => b.lots - a.lots);
}

/** Deadline and entry barriers of one call, read from its official XML. */
export function readCall(xml) {
  const deadline = [
    ...xml.matchAll(
      /TenderSubmissionDeadlinePeriod>\s*<cbc:EndDate>(\d{4}-\d\d-\d\d)[^<]*<\/cbc:EndDate>/g,
    ),
  ].map((m) => m[1]);
  const link = xml.match(
    /<cac:CallForTendersDocumentReference>[\s\S]*?<cbc:URI>([^<]+)<\/cbc:URI>/,
  );
  return {
    deadline: deadline.sort().at(-1) ?? null,
    references: /slc-abil-ref/.test(xml),
    criteria_named: /slc-(?:abil|stand|suit)/.test(xml),
    founders_welcome: /geeignet für:[^#<]*(?:startup|selbst)/i.test(xml),
    documents: link ? link[1].replaceAll('&amp;', '&') : null,
  };
}

// One car or minibus on one school tour. Distances and hours are per school day with empty runs.
export const SCHOOL_RUN = {
  years: 3,
  school_days: 184,
  vehicle_eur: 16000,
  // After about 150,000 more kilometres; after one year of use for a stop at that point.
  resale_eur: 4000,
  resale_after_year_eur: 9500,
  // Permit exam, first-aid and medical papers, child seats, safety kit, advice.
  start_eur: 3000,
  // The permit needs proof of 2,250 € equity; it also bridges a month until the first payment.
  reserve_eur: 4000,
  // Fuel, tyres, service and repairs; the loss in value is counted separately.
  km_cost_eur: 0.26,
  insurance_eur: 3500,
  office_eur: 1500,
  office_hours: 90,
  // Days on which somebody else drives because of illness or a repair, paid at the daily price.
  replacement_days: 12,
};

export function schoolRun(
  { price_per_day_eur, km_per_day, hours_per_day, paid_days_pct = 95, cost_up_pct = 0 },
  p = SCHOOL_RUN,
) {
  const up = 1 + cost_up_pct / 100;
  const days = Math.round((p.school_days * paid_days_pct) / 100);
  const own = days - p.replacement_days;
  const cost =
    own * km_per_day * p.km_cost_eur * up +
    p.replacement_days * price_per_day_eur +
    (p.insurance_eur + p.office_eur) * up;
  const cash = days * price_per_day_eur - cost;
  const hours = own * hours_per_day + p.office_hours;
  const left = cash - hours * BUSINESS_RULE.hourly_rate_eur;
  const wear = (p.vehicle_eur - p.resale_eur + p.start_eur) / p.years;
  // Only what is left after the own pay counts as a return.
  const tax = Math.max(0, left - wear) * (BUSINESS_RULE.tax_pct / 100);
  const capital = p.vehicle_eur + p.start_eur + p.reserve_eur;
  const irr = calculateIRR([
    { t: 0, amount: -capital },
    ...Array.from({ length: p.years }, (_, i) => ({
      t: i + 1,
      amount: left - tax + (i === p.years - 1 ? p.resale_eur + p.reserve_eur : 0),
    })),
  ]);
  return {
    capital_eur: capital,
    turnover_eur: Math.round(days * price_per_day_eur),
    profit_eur: Math.round(cash - wear),
    hours: Math.round(hours),
    earned_per_hour_eur: Math.round(((cash - wear) / hours) * 10) / 10,
    after_own_pay_eur: Math.round(left - tax - wear),
    irr_pct: irr,
    // The authority may end the contract after a school year.
    ended_after_year_eur: Math.round(cash + p.resale_after_year_eur + p.reserve_eur - capital),
  };
}

const BAD = { paid_days_pct: 88, cost_up_pct: 15 };

/** Plan, bad case and the lowest price that still meets the rule for one tour. */
export function judgeTour(tour, parts = SCHOOL_RUN) {
  const plan = schoolRun(tour, parts);
  const bad = schoolRun(
    { ...tour, ...BAD, price_per_day_eur: tour.price_per_day_eur * 0.85 },
    parts,
  );
  const passes = (price) =>
    (schoolRun({ ...tour, price_per_day_eur: price }, parts).irr_pct ?? -100) >=
      BUSINESS_RULE.base_irr_min_pct &&
    schoolRun({ ...tour, ...BAD, price_per_day_eur: price * 0.85 }, parts).profit_eur >=
      BUSINESS_RULE.stress_profit_min_eur;
  let floor = 20;
  while (floor < 1000 && !passes(floor)) floor += 5;
  return { ...tour, plan, bad, floor_eur: floor, ok: passes(tour.price_per_day_eur) };
}

// Measured in one county in 2026: a published estimate of 12.3 million € for three school years and
// the bids of an emergency award for about half a year, set against the published tours.
export const TOURS = [
  {
    title: 'Eine lange Tour in die Kreisstadt oder zur Förderschule (75 km je Fahrt)',
    price_per_day_eur: 264,
    km_per_day: 270,
    hours_per_day: 4.75,
  },
  {
    title: 'Eine mittlere Tour (30 km je Fahrt)',
    price_per_day_eur: 170,
    km_per_day: 110,
    hours_per_day: 3,
  },
  {
    title: 'Eine kurze Tour (16 km je Fahrt)',
    price_per_day_eur: 153,
    km_per_day: 70,
    hours_per_day: 2.5,
  },
];

const months = (now, count) =>
  Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7),
  );

const download = async (url) => {
  await assertAllowed(url);
  const answer = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!answer.ok) throw new Error(`${url}: Antwort ${answer.status}`);
  return Buffer.from(await answer.arrayBuffer());
};

export async function findContracts({
  count = 3,
  max_calls = 60,
  max_bidders = 4,
  now = new Date(),
  get = download,
  pauseMs = 700,
} = {}) {
  const errors = [];
  const awards = [];
  const open = new Map();
  for (const month of months(now, count))
    try {
      const found = readMonth(await get(exportURL(month)));
      awards.push(...found.awards);
      for (const call of found.open) open.set(call.notice, { ...call, month });
    } catch (e) {
      errors.push(`${month}: ${e.message}`);
    }
  const market = competition(awards);
  const calm = new Set(
    market.filter((m) => m.counted >= 5 && m.median_bidders <= max_bidders).map((m) => m.trade),
  );
  // Newest first: older calls are mostly closed.
  const wanted = [...open.values()]
    .filter((c) => calm.has(c.trade) && !BUS_LINE.test(c.title))
    .sort((a, b) => b.month.localeCompare(a.month) || b.notice.localeCompare(a.notice));
  const seen = new Set();
  const today = now.toISOString().slice(0, 10);
  const calls = [];
  for (const call of wanted.slice(0, max_calls)) {
    try {
      const details = readCall((await get(noticeURL(call.notice))).toString('utf8'));
      // Corrected calls appear again under a new number.
      const same = `${call.buyer}|${call.title}|${details.deadline}`;
      if (details.deadline && details.deadline >= today && !seen.has(same))
        calls.push({ ...call, ...details });
      seen.add(same);
    } catch (e) {
      errors.push(`${call.notice}: ${e.message}`);
    }
    if (pauseMs) await new Promise((done) => setTimeout(done, pauseMs));
  }
  calls.sort(
    (a, b) => Number(a.references) - Number(b.references) || a.deadline.localeCompare(b.deadline),
  );
  return {
    months: months(now, count),
    market,
    unserved: unserved(awards),
    calls,
    not_read: Math.max(0, wanted.length - max_calls),
    tours: TOURS.map((t) => judgeTour(t)),
    errors,
  };
}

const eur = (n) => `${Math.round(n).toLocaleString('de-DE')} €`;
const pct = (n) => (n === null ? '–' : `${n} %`);
const cell = (text) => String(text).replace(/\s+/g, ' ').replaceAll('|', '/').slice(0, 90);

export function contractsMarkdown(found) {
  const { market, calls, tours, errors } = found;
  return `${[
    '# Kleine öffentliche Aufträge',
    '',
    `Quelle: Datenservice Öffentlicher Einkauf (${API.replace('/api', '')}), Monate ${found.months.join(', ')}.`,
    '',
    '## Wo bieten wenige?',
    '',
    '| Arbeit | Lose | übliche Zahl der Bieter | nur ein Bieter | ganz ohne Gebot | kleine Firma gewinnt |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...market.map(
      (m) =>
        `| ${m.trade} | ${m.lots} | ${m.median_bidders ?? '–'} | ${pct(m.single_bidder_pct)} | ${pct(m.no_bid_pct)} | ${pct(m.small_winner_pct)} |`,
    ),
    '',
    '## Lose, auf die niemand geboten hat',
    '',
    'Danach darf die Stelle oft direkt verhandeln (§ 14 Abs. 4 Nr. 1 VgV), solange die Bedingungen gleich bleiben. Hier hat ein Neuling die beste Chance; zuerst fragen, ob das Los noch frei ist.',
    '',
    ...(found.unserved.length
      ? [
          '| Arbeit | Stelle | Lose ohne Gebot | Bekanntmachung |',
          '| --- | --- | ---: | --- |',
          ...found.unserved
            .slice(0, 25)
            .map((u) => `| ${u.trade} | ${cell(u.buyer)} | ${u.lots} | ${noticeURL(u.notice)} |`),
        ]
      : ['Keine gefunden.']),
    '',
    `## Offene Ausschreibungen in Bereichen mit wenigen Bietern (${calls.length})`,
    '',
    ...(calls.length
      ? [
          '| Frist | Arbeit | Titel | Stelle | Lose | Referenzen verlangt | Unterlagen |',
          '| --- | --- | --- | --- | ---: | --- | --- |',
          ...calls.map(
            (c) =>
              `| ${c.deadline} | ${c.trade} | ${cell(c.title)} | ${cell(c.buyer)} | ${c.lots} | ${c.references ? 'ja' : c.criteria_named ? 'nicht genannt, andere Nachweise' : 'nicht genannt'}${c.founders_welcome ? ', auch für Gründer' : ''} | ${c.documents ?? noticeURL(c.notice)} |`,
          ),
        ]
      : ['Keine gefunden.']),
    ...(found.not_read ? ['', `${found.not_read} ältere Bekanntmachungen nicht gelesen.`] : []),
    '',
    '## Schülerfahrdienst mit einem Fahrzeug',
    '',
    `Regel: im Plan mindestens ${BUSINESS_RULE.base_irr_min_pct} % im Jahr, nachdem jede eigene Stunde mit ${BUSINESS_RULE.hourly_rate_eur} € bezahlt ist; im schlechten Fall kein Geldverlust. Startgeld ${eur(tours[0].plan.capital_eur)}, davon ${eur(SCHOOL_RUN.reserve_eur)} Reserve.`,
    '',
    '| Tour | gemessener Preis je Schultag | Mindestgebot je Schultag | Plan: Gewinn im Jahr | je Stunde | schlechter Fall | je Stunde | Vertrag endet nach Jahr 1 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...tours.map(
      (t) =>
        `| ${t.title} | ${eur(t.price_per_day_eur)} | ${eur(t.floor_eur)} | ${eur(t.plan.profit_eur)} | ${t.plan.earned_per_hour_eur} € | ${eur(t.bad.profit_eur)} | ${t.bad.earned_per_hour_eur} € | ${eur(t.plan.ended_after_year_eur)} |`,
    ),
    '',
    '- Schlechter Fall: 15 % weniger Preis, 15 % höhere Kosten, 12 % der Schultage ohne Bezahlung.',
    '- Fahrzeug erst nach dem Zuschlag kaufen und nie unter dem Mindestgebot bieten. Ein Gebot kostet nur Zeit, bindet aber: Genehmigung, Fahrzeug, Versicherung und Vertretung müssen bis zum Start stehen.',
    '- Ein Neuling ohne Referenzen bekommt selten sofort ein Los. Bis zu einer festen Zusage höchstens einige hundert Euro ausgeben.',
    '- Die Preise stammen aus einem einzigen Landkreis und einer Notvergabe; umgerechnet mit angenommenen 120 Schultagen. Vor jedem Gebot Strecke, Leerfahrt und Stunden der echten Tour einsetzen.',
    '',
    '## Vor dem Gebot klären',
    '',
    '- [ ] Referenzen: Viele Stellen verlangen vergleichbare Aufträge. Auswege: Bietergemeinschaft, Eignungsleihe oder zuerst als Unterauftragnehmer eines Gewinners fahren.',
    '- [ ] Genehmigung: Mietwagen nach § 49 PBefG mit Fachkundeprüfung und Eigenkapital, wenn die Stelle sie verlangt; dazu Schein zur Fahrgastbeförderung und erweitertes Führungszeugnis.',
    '- [ ] Begleitperson verlangt? Dann bezahlt der Preis zwei Menschen.',
    '- [ ] Wird nur der besetzte Kilometer bezahlt? Leerfahrten gehören dann in den Preis.',
    '- [ ] Wer fährt bei Krankheit oder Panne? Eine feste Absprache mit einem zweiten Betrieb.',
    '- [ ] Kündigung zum Schuljahresende, Vertragsstrafen, Preisanpassung.',
    ...(errors.length ? ['', '## Fehler', '', ...errors.map((e) => `- ${e}`)] : []),
  ].join('\n')}\n`;
}
