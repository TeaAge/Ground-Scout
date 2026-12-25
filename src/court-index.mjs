// Court lots whose list names no size: the index of zvnow.de holds a page for most proceedings.
// Postcode and file number, or postcode and court value, find the lot's own page; the page then
// joins the offers as a second entry of the same lot and is merged like any other copy.
import { APPRAISAL_INDEX, caseKey } from './appraisals.mjs';
import { proceedingOf } from './court-copies.mjs';
import { reader, zvnowDetail } from './market-sources.mjs';

export const COURT_INDEX = { pages: 40, per_postcode: 8 };

const PAGE = /<loc>(https:\/\/www\.zvnow\.de\/zwangsversteigerungen\/([^<.]+)\.[^<]+)<\/loc>/g;
// Addresses say what is sold; homes, shops and shares are not asked.
const HOME_PAGE =
  /(?:familien|reihen|doppel|wohn|ferien|wochenend|geschafts|fachwerk|bauern)-?haus|hauser|doppelhaushalfte|wohnung|zimmer|gewerbeeinheit|teileigentum|hotel|gaststatte/;

// Postcode to addresses of pages that may show land.
export function landPages(index) {
  const pages = new Map();
  for (const [, url, slug] of String(index ?? '').matchAll(PAGE)) {
    const at = /-(\d{5})(?=-|$)/.exec(slug);
    if (!at || at[1] === '00000' || HOME_PAGE.test(slug.slice(0, at.index))) continue;
    if (!pages.has(at[1])) pages.set(at[1], []);
    pages.get(at[1]).push(url);
  }
  return pages;
}

const pilotCase = (o) => {
  const m = /zvg-pilot\.de\/objekt\/([0-9]*)K([0-9]+)-(\d{4})/.exec(o.url ?? '');
  return m && caseKey(`${m[1]} K ${m[2]}/${m[3]}`);
};
// A court that leaves out its department still means the same case at the same place.
const sameCase = (a, b) => {
  if (!a || !b) return false;
  const [x, y] = [a.split('-'), b.split('-')];
  return x[1] === y[1] && x[2] === y[2] && (x[0] === y[0] || x[0] === '0' || y[0] === '0');
};
export function fitsPage(o, page) {
  const number = pilotCase(o);
  if (number) return sameCase(number, caseKey(page.notice?.file_number));
  return Boolean(page.notice?.value_eur) && Math.abs(page.notice.value_eur - o.price_eur) <= 1;
}

const NUMBERED = /zvg-pilot\.de\/objekt\/[0-9]*K[0-9]+-\d{4}-([a-z0-9-]+)/;

// Second entries for lots without a size. `pages` keeps every page read for the next runs.
export async function indexCopies(
  offers,
  { budget_eur, today, pages = {}, fetcher, pauseMs, errors, max = COURT_INDEX.pages },
) {
  const listed = new Set(offers.flatMap((o) => [o.url, ...(o.also ?? [])]));
  const wanted = offers
    .filter(
      (o) =>
        o.price_kind === 'verkehrswert' &&
        o.source !== 'zvnow' &&
        !o.area_m2 &&
        !o.lot_total_eur &&
        // The page gives the whole yard, not the ground of one garage.
        o.kind !== 'garage' &&
        o.postcode &&
        o.price_eur > 0 &&
        o.price_eur <= budget_eur,
    )
    .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'));
  if (!wanted.length) return [];
  const read = reader('zvnow', { fetcher, pauseMs });
  const index = await read.get(APPRAISAL_INDEX, landPages, { detail: true });
  const rows = new Map();
  let left = max;
  let missed = 0;
  for (const o of wanted) {
    const urls = (index?.get(o.postcode) ?? []).slice(0, COURT_INDEX.per_postcode);
    const fits = [];
    for (const url of urls) {
      if (!pages[url]) {
        if (left <= 0) {
          missed++;
          break;
        }
        left--;
        const detail = await read.get(url, zvnowDetail, { detail: true });
        if (detail) pages[url] = { url, ...detail, read_at: today };
      }
      if (pages[url] && fitsPage(o, pages[url])) fits.push(pages[url]);
    }
    // Two pages with the same value at one place name no single lot.
    if (fits.length !== 1) continue;
    const [page] = fits;
    if (listed.has(page.url) || rows.has(page.url)) continue;
    // The address of zvg-pilot writes some courts with their region.
    const court = proceedingOf(o) && NUMBERED.exec(o.url)?.[1];
    rows.set(page.url, {
      source: 'zvnow',
      url: page.url,
      title: o.title,
      text: page.text ?? '',
      location: o.location,
      postcode: o.postcode,
      state: o.state,
      price_eur: page.notice.value_eur ?? o.price_eur,
      price_kind: 'verkehrswert',
      area_m2: /anteil/i.test(page.text ?? '') ? null : (page.area_m2 ?? null),
      area_basis: page.basis,
      deadline: page.notice.deadline ?? o.deadline ?? null,
      notice: court
        ? { ...page.notice, file_number: numberOf(o), court: court.replace(/-/g, ' ') }
        : page.notice,
      ...(page.facts && { facts: page.facts }),
      latitude: o.latitude,
      longitude: o.longitude,
      kind: o.kind,
      seen_at: today,
    });
  }
  errors.push(...read.errors);
  if (missed)
    errors.push({
      source: 'zvnow',
      limit: true,
      error: `Grenze von ${max} Seiten aus dem Verzeichnis erreicht: Fläche von ${missed} Losen nicht gesucht.`,
    });
  return [...rows.values()];
}
const numberOf = (o) => {
  const m = /\/objekt\/([0-9]*K[0-9]+)-(\d{4})-/.exec(o.url);
  return `${m[1]}/${m[2]}`;
};
