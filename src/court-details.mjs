// The court's own description stands in the source of the object page of zvg-pilot, not in the
// feed. Only facts and fixed notes are kept: the text itself can name persons.
import { freeArea, reader } from './market-sources.mjs';
import { fetchPublic } from './network.mjs';
import { namedParcels } from './plot-finder.mjs';

export const COURT_DETAILS = {
  pages: 120,
  pause_ms: 2000,
  reuse_days: 30,
  up_to_eur: 50_000,
};

// End of the JSON object that starts at `from`.
function closing(text, from) {
  let depth = 0;
  let quoted = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && !--depth) return i + 1;
  }
  return -1;
}

// Long strings stand in their own row "<id>:T<bytes>,…" and are only referred to.
function resolved(flight, value) {
  const ref = /^\$([0-9a-f]+)$/.exec(value ?? '')?.[1];
  if (!ref) return value;
  const row = new RegExp(`(?:^|\\n|[\\]}"])${ref}:T([0-9a-f]+),`).exec(flight);
  if (!row) return null;
  const start = row.index + row[0].length;
  return Buffer.from(flight.slice(start)).subarray(0, parseInt(row[1], 16)).toString('utf8');
}

export function pilotDetail(html) {
  const flight = [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)]
    .map((m) => JSON.parse(m[1]))
    .join('');
  const at = flight.indexOf('"detaillierteBeschreibung"');
  const start = at < 0 ? -1 : flight.lastIndexOf('{"id":', flight.lastIndexOf('"slug":', at));
  const end = start < 0 ? -1 : closing(flight, start);
  if (end < 0) throw new Error('zvg-pilot: Objektdaten nicht erkannt.');
  const x = JSON.parse(flight.slice(start, end));
  return {
    text: ['beschreibung', 'detaillierteBeschreibung', 'hinweis']
      .map((key) => resolved(flight, x[key]))
      .filter(Boolean)
      .join(' '),
    kind: x.versteigerungsart ?? null,
    share: x.bruchteil ?? null,
    area_m2: Number(x.grundstueckQm) || null,
    lapsed: x.wertgrenzenWeggefallen === true,
    let_now: x.istVermietet === true,
    rent_eur_month: x.kaltmieteCent ? x.kaltmieteCent / 100 : null,
  };
}

const USES = [
  ['Acker', /acker/i],
  ['Grünland', /wiese|grünland|weide(?!n)|streuobst/i],
  ['Wald', /(?<!\p{L})(?:wald|forstfläche)|waldfläche|gehölz/iu],
  ['Garten', /garten/i],
  ['Verkehrsfläche', /verkehrsfläche/i],
  ['Stellplatz', /stellpl|parkplatz/i],
  ['Unland', /unland|ödland/i],
];
const RIGHTS = [
  ['Nießbrauch', /nie(?:ß|ss)brauch/i],
  ['Wohnrecht', /wohn(?:ungs)?recht/i],
  ['Wegerecht', /wege?recht|geh-,? (?:und )?fahr/i],
  ['Leitungsrecht', /leitungsrecht/i],
  ['Dienstbarkeit', /dienstbarkeit/i],
  ['Vorkaufsrecht', /vorkaufsrecht/i],
];
export const KO = {
  baulast: 'Baulast: Stellplätze oder Zufahrt müssen anderen zur Verfügung stehen.',
  leasehold: 'Erbbaurecht laut Gericht.',
};
const OWN_BENEFIT =
  /zu\s?gunsten (?:des|dieses) (?:versteigerungs|bewertungs|zu versteigernden|betroffenen)/i;

function loads(text) {
  const found = { ko: [], warnings: [] };
  for (const m of text.matchAll(/baulast/gi)) {
    const before = text.slice(Math.max(0, m.index - 100), m.index);
    const near = `${before}${text.slice(m.index, m.index + 400)}`;
    if (/kein(?:e|erlei)?\s+(?:\p{L}+\s+){0,2}$/iu.test(before)) continue;
    if (/^\p{L}*[^.;]{0,60}keine (?:eintragung|baulast)/iu.test(text.slice(m.index))) continue;
    if (
      /stellpl|garage|zufahrt|zuwegung|abfahrt|überfahrt|fahrgass/i.test(near) &&
      !OWN_BENEFIT.test(near)
    )
      found.ko.push(KO.baulast);
    else found.warnings.push('Baulast genannt: Inhalt prüfen.');
  }
  if (/(?<!kein\s)erbbau(?!zins\s+nicht)/i.test(text)) found.ko.push(KO.leasehold);
  return found;
}

export function courtFacts(detail) {
  const text = String(detail.text ?? '').replace(/\s+/g, ' ');
  const { ko, warnings } = loads(text);
  if (
    detail.share ||
    /miteigentumsanteil|ideelle[rn]? (?:hälfte|anteil)|(?<![\d/])1\/\d{1,2}[- ](?:mit(?:eigentums)?-?)?anteil/i.test(
      text,
    )
  )
    warnings.push('Nur ein Miteigentumsanteil: Was gehört allein?');
  const unbuildable =
    /nicht bebaubar|bebauung (?:ist )?(?:somit |daher )?(?:nicht (?:zulässig|möglich)|unzulässig)/i.test(
      text,
    );
  const lease = text
    .split(/(?<=[.;!?])\s+(?=\p{Lu})/u)
    .filter(
      (s) =>
        /verpachtet|pacht(?:vertrag|verhältnis|einnahme|zins)|jahrespacht|vermietet|miet(?:vertrag|verhältnis|einnahme)|jahresmiete/i.test(
          s,
        ) && !/(?:nicht|un)\s?(?:mehr\s)?ver(?:pachtet|mietet)|kein(?:e)? (?:miet|pacht)/i.test(s),
    )
    .join(' ');
  // A bare flag or sum in the object data does not say which of both it is.
  const kind = /pacht/i.test(lease)
    ? 'Pacht'
    : lease
      ? 'Miete'
      : detail.let_now || detail.rent_eur_month
        ? 'Miete oder Pacht'
        : null;
  const sum = /(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d\d))?\s*(?:€|EUR|Euro)/i.exec(lease);
  const per = /jahres|jährlich|pro jahr|p\.\s?a\./i.test(lease)
    ? 'im Jahr'
    : /monat/i.test(lease)
      ? 'im Monat'
      : null;
  const free = detail.area_m2 ? null : freeArea(text);
  return {
    area_m2: detail.area_m2 ?? free,
    ...(free ? { area_unsure: true } : {}),
    parcels: [...namedParcels(text)].slice(0, 20),
    uses: USES.filter(([, p]) => p.test(text)).map(([name]) => name),
    rights: [
      ...(/abt(?:eilung|\.)\s*(?:II(?!I)|2(?!\d))/i.test(text) ? ['Abt. II'] : []),
      ...RIGHTS.filter(([, p]) => p.test(text)).map(([name]) => name),
    ],
    partition: /aufhebung/i.test(detail.kind ?? ''),
    repeat: Boolean(
      detail.lapsed || /85\s?a\s*ZVG|74\s?a\s*ZVG|wiederholte[rn]? termin/i.test(text),
    ),
    lease: kind,
    ...(sum && per
      ? { rent: `${sum[1]}${sum[2] ? `,${sum[2]}` : ''} € ${per}` }
      : detail.rent_eur_month
        ? { rent: `${detail.rent_eur_month.toLocaleString('de-DE')} € im Monat` }
        : {}),
    unbuildable,
    ko: [...new Set(ko)],
    warnings: [...new Set(warnings)],
  };
}

export function courtHints(court) {
  if (!court) return [];
  return [
    court.partition &&
      'Teilungsversteigerung (Aufhebung der Gemeinschaft): Miteigentümer bieten mit, § 57a ZVG gilt nicht.',
    court.repeat && 'Wiederholter Termin.',
    court.lease && `${court.lease} läuft laut zvg-pilot${court.rent ? ` (${court.rent})` : ''}.`,
    court.rights.length && `Grundbuch/Rechte genannt: ${court.rights.join(', ')}.`,
    court.unbuildable && 'Laut Gericht nicht bebaubar.',
  ].filter(Boolean);
}

// What the court says is put onto the offer; applying it twice changes nothing.
export function applyCourt(o) {
  const court = o.court;
  if (!court) return o;
  if (!o.area_m2 && court.area_m2) {
    o.area_m2 = court.area_m2;
    if (court.area_unsure) o.area_unsure = true;
    o.eur_m2 = o.price_eur > 0 ? Math.round((o.price_eur / o.area_m2) * 100) / 100 : null;
  }
  const numbers = court.parcels.length ? `Flurstück ${court.parcels.join(', ')}.` : null;
  if (numbers && !String(o.text ?? '').includes(numbers))
    o.text = [o.text, numbers].filter(Boolean).join(' ');
  const faults = [
    ...court.warnings,
    ...(court.unbuildable && ['bauplatz', 'sonstiges'].includes(o.kind)
      ? ['Laut Gericht nicht bebaubar.']
      : []),
  ];
  o.faults = [...new Set([...(o.faults ?? []), ...faults])];
  if (court.ko.length)
    Object.assign(o, { status: 'abgelehnt', max_price_eur: null, reasons: [...court.ko] });
  else if (faults.length && o.status && o.status !== 'abgelehnt')
    Object.assign(o, {
      status: 'nicht prüfbar',
      max_price_eur: null,
      reasons: [...new Set([...faults, ...(o.reasons ?? [])])],
    });
  return o;
}

// Reads the object pages of court lots and stores the facts on every entry of the same address.
export async function addCourtDetails(
  offers,
  {
    budget_eur,
    earlier = [],
    fetcher = fetchPublic,
    pauseMs = COURT_DETAILS.pause_ms,
    today,
    errors,
    log = () => {},
  },
) {
  const lots = new Map();
  for (const o of offers)
    if (
      o.source === 'zvg-pilot' &&
      o.price_eur > 0 &&
      o.price_eur <= Math.max(budget_eur, COURT_DETAILS.up_to_eur)
    )
      lots.set(o.url, [...(lots.get(o.url) ?? []), o]);
  const fresh = (c) =>
    c && (Date.parse(today) - Date.parse(c.read_at)) / 86_400_000 <= COURT_DETAILS.reuse_days;
  const known = new Map(earlier.filter((o) => fresh(o.court)).map((o) => [o.url, o.court]));
  const put = (url, court) => lots.get(url).forEach((o) => (o.court = court));
  for (const url of lots.keys()) if (known.has(url)) put(url, known.get(url));
  // Lots within the budget first, then those a bid may still win; tiny shares come last.
  const rank = ([, [o]]) => (o.price_eur < 1000 ? 2 : o.price_eur <= budget_eur ? 0 : 1);
  const open = [...lots]
    .filter(([url]) => !known.has(url))
    .sort(
      (a, b) =>
        rank(a) - rank(b) || (a[1][0].deadline ?? '9999').localeCompare(b[1][0].deadline ?? '9999'),
    )
    .map(([url]) => url);
  const read = reader('zvg-pilot Objektseiten', { fetcher, pauseMs });
  let count = 0;
  for (const url of open.slice(0, COURT_DETAILS.pages)) {
    const detail = await read.get(url, pilotDetail, { robots_policy: 'respect' });
    if (!detail) continue;
    put(url, { ...courtFacts(detail), read_at: today });
    count++;
  }
  errors.push(...read.errors);
  if (open.length > COURT_DETAILS.pages)
    errors.push({
      source: 'zvg-pilot Objektseiten',
      limit: true,
      error: `Grenze von ${COURT_DETAILS.pages} Seiten erreicht: ${open.length - COURT_DETAILS.pages} Lose nicht gelesen.`,
    });
  log(`Gerichtstexte: ${count} Seiten gelesen, ${known.size} frühere übernommen`);
  return { pages: read.requests(), read: count };
}
