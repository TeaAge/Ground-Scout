// What DIIA lots were really sold for, and which lots come back. No bidder names are read.
import { parseHTML } from 'linkedom';
import { clean } from './core.mjs';
import { LANDS, euro, offer, sqm } from './market-sources.mjs';

export const ENDED_URL = 'https://www.diia.de/?thema=auctions&page=objectListEnded';
export const AFTER_SALE = { days: 60, note: 'Nachverkauf möglich, beim Auktionshaus erfragen.' };
export const MIN_CASES = 8;
const MONTHS = 'Januar Februar März April Mai Juni Juli August September Oktober November Dezember';
const UNSOLD = ['ohne Gebot', 'neu freigegeben'];
const ENDED = ['verkauft', ...UNSOLD];

const objectOf = (url) => /loadObjectId=(\d+)/.exec(url ?? '')?.[1] ?? null;
const stateOf = (text) => {
  const said = text.toLowerCase().replaceAll('ü', 'ue');
  // The longest name first: "Sachsen-Anhalt" contains "Sachsen".
  return [...LANDS]
    .sort((a, b) => b[1].length - a[1].length)
    .find(([, name]) => said.includes(name))?.[0];
};

// The page of ended lots: a heading names the auction, the items below belong to it.
export function diiaEnded(html) {
  const { document } = parseHTML(String(html ?? ''));
  let date = null;
  const lots = [];
  for (const node of document.querySelectorAll('h1,li.object-list-item[id^="object-"]')) {
    if (node.tagName === 'H1') {
      const day = /Auktion am (\d\d?)\. (\p{L}+) (\d{4})/u.exec(node.textContent);
      const month = day ? MONTHS.split(' ').indexOf(day[2]) + 1 : 0;
      if (month) date = `${day[3]}-${String(month).padStart(2, '0')}-${day[1].padStart(2, '0')}`;
      continue;
    }
    const link = node.querySelector('h2 a[href]');
    const object = objectOf(link?.getAttribute('href'));
    if (!object) continue;
    const part = (name) => clean(node.querySelector(`.${name}`)?.textContent);
    const address = node.querySelector('.locality')?.parentElement?.textContent ?? '';
    const state = stateOf(clean(address.split(part('locality')).at(-1)));
    const title = clean(link.textContent);
    const id = clean(node.querySelector('.all-copy')?.textContent);
    const location = `${part('postal-code')} ${part('locality')}`.trim();
    const area_m2 = sqm(
      /Grundstücks(?:größe|fläche)\D{0,3}([\d.]+\s*m²)/.exec(clean(node.textContent))?.[1],
    );
    // The bidder code follows the amounts; it is removed before anything is read.
    const text = clean(node.textContent).replace(/(Höchstgebot) von [0-9A-F]+/g, '$1');
    const money = (label) => euro(new RegExp(`([\\d.]+ EUR)\\s*${label}`).exec(text)?.[1]);
    const status = /Zugeschlagen/.test(text)
      ? 'verkauft'
      : /Ohne Gebot/.test(text)
        ? 'ohne Gebot'
        : /Neu freigegeben/.test(text)
          ? 'neu freigegeben'
          : null;
    if (!status) continue;
    lots.push({
      object,
      id,
      url: new URL(link.getAttribute('href'), ENDED_URL).href,
      title,
      area_m2,
      location,
      plz: part('postal-code') || null,
      state: state ?? null,
      start_eur: money('Startpreis'),
      bids: Number(/(\d+) Gebote?\b/.exec(text)?.[1]) || 0,
      sold_eur: status === 'verkauft' ? money('Höchstgebot') : null,
      status,
      auction_date: date,
    });
  }
  if (!lots.length) throw new Error('DIIA: Liste beendeter Lose nicht erkannt.');
  return lots;
}

// A running lot of today's list or of a stored run, as the collection keeps it.
export function runningLot(o) {
  const object = objectOf(o.url);
  return object && /diia\.de/.test(o.url)
    ? {
        object,
        url: o.url,
        title: o.title,
        area_m2: o.area_m2,
        location: o.location,
        plz: o.postcode,
        state: o.state,
        start_eur: o.start_eur ?? o.price_eur,
        auction_date: o.deadline,
        status: 'laufend',
      }
    : null;
}

// One entry per object number; a result is never replaced by "running".
export function collect(ledger, lots) {
  ledger.lots ??= {};
  for (const lot of lots.filter(Boolean))
    if (lot.status !== 'laufend' || !ENDED.includes(ledger.lots[lot.object]?.status))
      ledger.lots[lot.object] = { ...ledger.lots[lot.object], ...lot };
  return ledger;
}

const sameLand = (a, b) =>
  a.plz && a.plz === b.plz && a.area_m2 > 0 && Math.abs(a.area_m2 - b.area_m2) <= a.area_m2 * 0.01;
const day = (iso) => iso.split('-').reverse().join('.');
const money = (n) => `${n.toLocaleString('de-DE', { useGrouping: 'always' })} €`;

// The newest earlier offer of the same postcode and size.
export function repeatNote(o, ledger) {
  const now = runningLot(o);
  if (!now?.auction_date) return null;
  const last = Object.values(ledger?.lots ?? {})
    .filter((l) => l.object !== now.object && l.auction_date < now.auction_date && sameLand(l, now))
    .sort((a, b) => b.auction_date.localeCompare(a.auction_date))[0];
  if (!last) return null;
  const at = `Schon am ${day(last.auction_date)}`;
  if (last.status === 'verkauft')
    return `${at} für ${money(last.sold_eur)} zugeschlagen, jetzt wieder im Angebot.`;
  const end = UNSOLD.includes(last.status) ? 'nicht verkauft' : 'Ausgang unbekannt';
  return `${at} für ${money(last.start_eur)} angeboten, ${end}.`;
}

// Lots nobody bid on are offers still, for a limited time and unless they run again.
export function afterSale(ledger, { today, running = [] }) {
  const lots = Object.values(ledger.lots ?? {});
  const again = [...running.map(runningLot), ...lots.filter((l) => l.status === 'laufend')];
  return lots
    .filter(
      (l) =>
        l.status === 'ohne Gebot' &&
        afterSaleOpen(l.auction_date, today) &&
        !again.some(
          (r) => r && r.object !== l.object && r.auction_date >= today && sameLand(l, r),
        ) &&
        !running.some((r) => objectOf(r.url) === l.object),
    )
    .map((l) => ({
      ...offer({
        source: 'diia',
        url: l.url,
        title: l.title,
        text: '',
        location: l.location,
        state: l.state,
        price_eur: l.start_eur,
        price_kind: 'start',
        area_m2: l.area_m2,
        note: `Am ${day(l.auction_date)} ohne Gebot geblieben. ${AFTER_SALE.note}`,
      }),
      aftersale: l.auction_date,
    }));
}
export const afterSaleOpen = (date, today) =>
  (Date.parse(today) - Date.parse(date)) / 86_400_000 <= AFTER_SALE.days;

const quantile = (sorted, q) => {
  const at = (sorted.length - 1) * q;
  const low = sorted[Math.floor(at)];
  return low + (sorted[Math.ceil(at)] - low) * (at - Math.floor(at));
};
const two = (n) => Math.round(n * 100) / 100;

// Ratio of hammer to start price and hammer per m² of ended lots, unsold ones counted.
export function measure(lots) {
  const ended = lots.filter((l) => ENDED.includes(l.status));
  const sold = ended.filter((l) => l.sold_eur > 0 && l.start_eur > 0);
  if (!sold.length) return { cases: 0, offered: ended.length };
  const ratios = sold.map((l) => l.sold_eur / l.start_eur).sort((a, b) => a - b);
  const rates = sold.filter((l) => l.area_m2 > 0).map((l) => l.sold_eur / l.area_m2);
  rates.sort((a, b) => a - b);
  return {
    cases: sold.length,
    offered: ended.length,
    median: two(quantile(ratios, 0.5)),
    low: two(quantile(ratios, 0.25)),
    high: two(quantile(ratios, 0.75)),
    min: two(ratios[0]),
    max: two(ratios.at(-1)),
    ...(rates.length && { eur_m2: two(quantile(rates, 0.5)) }),
    max_start_eur: Math.max(...sold.map((l) => l.start_eur)),
  };
}

// Below MIN_CASES sales of one kind all kinds speak; below that in all, nothing is measured.
export function measuredFor(kind, lots) {
  // Offers are never buildings, so sold buildings say nothing about them.
  const land = lots.filter((l) => l.kind !== 'haus');
  const own = measure(land.filter((l) => l.kind === kind));
  if (own.cases >= MIN_CASES) return { ...own, basis: kind };
  const all = measure(land);
  return all.cases >= MIN_CASES ? { ...all, basis: 'alle Arten' } : null;
}

// What goes into the repository: no address, no number, no name.
export const anonymous = (l) => ({
  date: l.auction_date,
  kind: l.kind,
  area_m2: l.area_m2,
  start_eur: l.start_eur,
  sold_eur: l.sold_eur,
  bids: l.bids,
  status: l.status,
  state: l.state,
});
