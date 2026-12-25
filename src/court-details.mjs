// The court's own description stands in the source of the object page of zvg-pilot, not in the
// feed. Only facts and fixed notes are kept: the text itself can name persons.
import { withoutNoLeasehold } from './core.mjs';
import { evaluateAuctionGarage, AUCTION_GARAGE_SCHEMA } from './auction-garages.mjs';
import { freeArea, isLapsedLot, reader } from './market-sources.mjs';
import { fetchPublic } from './network.mjs';
import { statedParcels } from './auction-parcels.mjs';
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

const number = (x) => (Number(x) > 0 ? Number(x) : null);

// The figures of the appraisal, as feed and object page carry them. Free text stays out.
export function appraisalOf(x) {
  const euro = (cents) => (number(cents) ? cents / 100 : null);
  return {
    rent_eur_month: euro(x.kaltmieteCent),
    gross_eur_year: euro(x.jahresrohertragCent),
    income_value_eur: euro(x.ertragswertCent),
    rate_pct: number(x.liegenschaftszinssatz),
    remaining_life_years: number(x.restnutzungsdauerJahre),
    built: x.baujahr ? String(x.baujahr).slice(0, 30) : null,
    let_now: typeof x.istVermietet === 'boolean' ? x.istVermietet : null,
    lapsed:
      x.wertgrenzenWeggefallen === true ||
      /wertgrenzen[^.]{0,30}weggefallen/i.test(x.hinweis ?? ''),
  };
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
    appraisal: appraisalOf(x),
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
const SITE = [
  ['abriss', /baufällig|abrissobjekt|abbruchreif|einsturzgefähr/i],
  ['insel', /insellage|gefangenes? (?:grundstück|flurstück)/i],
  [
    'lasten',
    /(?<!keine )(?:bestehen ?bleibende[nr]? (?:recht|belastung)|(?:recht|belastung)\p{L}* bleib\p{L}* (?:\p{L}+ )?bestehen)/iu,
  ],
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
  if (/erbbau(?!zins\s+nicht)/i.test(withoutNoLeasehold(text))) found.ko.push(KO.leasehold);
  return found;
}

// 36/100.000 belongs to every unit; 1/2 or 1/4 is a share in the thing itself.
export const isUnitShare = (share) =>
  Number(/\/\s*([\d.]+)/.exec(share ?? '')?.[1]?.replaceAll('.', '')) > 24;

// The lot is a fraction of the ground: its size and value do not fit each other. A garage or unit
// with its share of the ground is the normal case, and so are all shares auctioned together.
const SHARE_SAID = [
  /Bruchteil:?\s*(?:\d+\s*x\s*)?\d+\/\d/giu,
  /(?<![\d/.])\d{1,2}\/\d{1,2}(?:tel)?\s*-?\s*(?:ideelle[rn]?\s+)?(?:(?:Mit)?eigentums?-?)?anteil/giu,
  /(?<![\p{L}])Anteil:?\s+(?:von\s+)?\d{1,4}\/\d/giu,
  /ideelle[rn]?\s+(?:\d{1,2}\/\d{1,2}\s+)?(?:(?:Mit)?eigentums?)?(?:anteil|hälfte)|hälftige[nrsm]?\s+(?:\p{L}+\s+)?(?:(?:mit)?eigentum|anteil)|hälfteanteil|miteigentumsanteil\s+(?:von|an)\s/giu,
  /(?<!(?:östliche|westliche|nördliche|südliche|vordere|hintere|obere|untere|andere)[nr]?\s)hälfte\s+(?:des|eines|an\s+(?:dem|einem))\s+(?:grundstück|flurstück|acker)\p{L}*(?!\s+(?:ist|sind|liegt|besteht|wird\s+als))/giu,
];
// "sowie 1/14 an einer Wegefläche": a share that only comes with the lot.
const COMES_WITH =
  /(?:sowie|nebst|zuzüglich|inklusive|einschließlich|mitverkauft wird|zum angebot gehört)\s+(?:(?:der|ein|einem|einen)\s+)?(?:ideellen?\s+)?(?:\d+\/\d+(?:tel)?\s*-?\s*)?(?:ideellen?\s+)?$/iu;
const ALL_SHARES =
  /(?<!nicht\s)(?<![\p{L}])(?:beide[rn]?|sämtliche[rn]?|alle[rn]?)\s+(?:\p{L}+\s+){0,2}(?:(?:mit)?eigentums?anteile|anteile|hälften)|Bruchteil:?\s*1\/1(?!\d)|(?:zu\s+)?je\s+(?:zur\s+hälfte|(?:zu\s+)?1\/2)|Anteil Schuldner zu 1(?!\d)[\s\S]*Anteil Schuldner zu 2(?!\d)/iu;
const UNIT = /teileigentum|sondereigentum|weg-anteil/iu;

const shareText = (o) => `${o.title} ${o.text} ${o.note ?? ''}`;
export const allSharesSold = (o) => ALL_SHARES.test(shareText(o));
export function shareOnly(o) {
  const said = shareText(o);
  if (o.kind === 'garage' || isParkingLot(o) || UNIT.test(said) || allSharesSold(o)) return false;
  return (
    Boolean(o.court?.warnings?.some((w) => /Miteigentumsanteil/.test(w))) ||
    SHARE_SAID.some((p) =>
      [...said.matchAll(p)].some((m) => !COMES_WITH.test(said.slice(0, m.index))),
    )
  );
}

export function courtFacts(detail) {
  const text = String(detail.text ?? '').replace(/\s+/g, ' ');
  const { ko, warnings } = loads(text);
  // With a unit of its own (flat, garage) a small fraction of the ground is the normal case.
  const unit = /teileigentum|sondereigentum/i.test(text);
  if (
    (detail.share && !(unit && isUnitShare(detail.share))) ||
    (!unit && /miteigentumsanteil/i.test(text)) ||
    /ideelle[rn]? (?:hälfte|anteil)|(?<![\d/])1\/\d{1,2}[- ](?:mit(?:eigentums)?-?)?anteil/i.test(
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
  // A bare flag does not say which of both it is; a bare sum is only the appraiser's figure.
  const kind = /pacht/i.test(lease)
    ? 'Pacht'
    : lease
      ? 'Miete'
      : detail.let_now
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
    places: statedParcels({ title: '', text, location: detail.location }).slice(0, 12),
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
      : detail.let_now && detail.rent_eur_month
        ? { rent: `${detail.rent_eur_month.toLocaleString('de-DE')} € im Monat` }
        : {}),
    unbuildable,
    built: /gebäude- und freifläche|(?<!un)bebaut mit/i.test(text),
    appraisal: detail.appraisal ?? null,
    site: SITE.filter(([, p]) => p.test(text)).map(([name]) => name),
    ko: [...new Set(ko)],
    warnings: [...new Set(warnings)],
  };
}

// A lot that is nothing but a garage or a parking space.
export const isParkingLot = (o) => {
  const kind = String(o.title ?? '').split(':')[0];
  return (
    o.source === 'zvg-pilot' &&
    /^(?:garage|(?:kfz-|pkw-|tiefgaragen)?stellplatz|tiefgarage|doppelgarage|grundstück mit (?:doppel)?garage)/i.test(
      kind,
    ) &&
    !/haus|wohn|büro|gewerbe|lager|halle|unbebaut|garagenhof|gemeinschaft/i.test(kind)
  );
};

const appraisal = (o) => o.court?.appraisal ?? o.appraisal ?? null;

// Running rent (flag or text) and the appraiser's assumed rent are kept apart.
export function courtRent(o) {
  const a = appraisal(o);
  const rent = a?.rent_eur_month ?? (a?.gross_eur_year ? Math.round(a.gross_eur_year / 12) : null);
  const let_now = a?.let_now === true || ['Miete', 'Pacht'].includes(o.court?.lease ?? '');
  return { let_now, running: let_now ? rent : null, appraised: let_now ? null : rent };
}

export const BUILDING = 'Gebäude vorhanden, vielleicht nur ein Anteil.';
// Land with a building on it: the rent belongs to the building, not to the area.
const builtOn = (o) => {
  const { running, appraised } = courtRent(o);
  return Boolean(
    (running || appraised) && !isParkingLot(o) && (appraisal(o)?.built || o.court?.built),
  );
};

const monthly = (n) => `${n.toLocaleString('de-DE')} € im Monat`;
export function courtHints(o) {
  const court = o?.court;
  const { running, appraised } = o ? courtRent(o) : {};
  const built = o && builtOn(o);
  const rent = built
    ? `Miete ${monthly(running ?? appraised)} (${running ? 'laufend' : 'im Gutachten angesetzt'}) gehört zum Gebäude, nicht zur Fläche.`
    : [
        court?.lease
          ? `${court.lease} läuft laut zvg-pilot${court.rent ? ` (${court.rent})` : ''}.`
          : running && `Laufende Miete laut zvg-pilot: ${monthly(running)}.`,
        appraised &&
          `Im Gutachten angesetzte Miete ${monthly(appraised)}, keine laufende Miete belegt.`,
      ]
        .filter(Boolean)
        .join(' ');
  return [
    court?.partition &&
      'Teilungsversteigerung (Aufhebung der Gemeinschaft): Miteigentümer bieten mit, § 57a ZVG gilt nicht.',
    court?.repeat && 'Wiederholter Termin.',
    built && BUILDING,
    rent,
    court?.rights.length && `Grundbuch/Rechte genannt: ${court.rights.join(', ')}.`,
    court?.unbuildable && 'Laut Gericht nicht bebaubar.',
  ].filter(Boolean);
}

const LIMITS_GONE = /Wertgrenzen laut Quelle weggefallen/;

// Lots of one court, place and date are bought together: fixed hours and trips count once.
export const PACKAGE = { extra_lot_hours: 1.5 };

const courtOf = (url) => /-\d{4}-([a-z-]+)$/.exec(url)?.[1] ?? null;

export function judgeCourtPackages(rows, offers, { budget_eur }) {
  const state = new Map(offers.map((o) => [o.url, o.state]));
  const usable = rows.filter(
    (r) => (r.rent_running_eur_month || r.rent_appraised_eur_month) && r.deadline && courtOf(r.url),
  );
  const groups = Map.groupBy(usable, (r) => `${courtOf(r.url)}|${r.location}|${r.deadline}`);
  return [...groups.values()]
    .filter((lots) => lots.length > 1)
    .map((lots) => {
      const units = lots.length;
      const sum = (f) => lots.reduce((total, r) => total + f(r), 0);
      const valuation = sum((r) => r.valuation_eur) / units;
      const rent = sum((r) => r.rent_running_eur_month ?? r.rent_appraised_eur_month) / units;
      const lives = lots.map((r) => r.remaining_life_years).filter((y) => y != null);
      const { holding_years, building_share_pct } = AUCTION_GARAGE_SCHEMA.properties;
      const worn = lives.length && Math.min(...lives) <= holding_years.default;
      const model = evaluateAuctionGarage({
        valuation_eur: Math.min(200_000, Math.max(100, valuation)),
        rent_eur_month: Math.max(1, rent),
        state: state.get(lots[0].url) ?? 'unknown',
        budget_eur,
        units,
        extra_unit_hours: PACKAGE.extra_lot_hours,
        ...(worn ? { exit_value_pct: 100 - building_share_pct.default } : {}),
      });
      const open = [
        ...new Set(lots.filter((r) => r.verdict === 'nicht prüfbar').flatMap((r) => r.notes)),
      ];
      const max = model.max_bid_eur;
      const low = !lots.some((r) => r.limits_lapsed) && max < valuation * 0.5;
      return {
        location: lots[0].location,
        deadline: lots[0].deadline,
        units,
        urls: lots.map((r) => r.url),
        valuation_eur: valuation * units,
        max_bid_eur: max ? max * units : null,
        verdict: open.length ? 'nicht prüfbar' : max && !low ? 'nur bis Höchstgebot' : 'abgelehnt',
        notes: open.length
          ? open
          : !max
            ? ['Auch als Paket erfüllt kein Gebot die Regel.']
            : low
              ? ['Höchstgebot unter der 5/10-Grenze.']
              : [],
      };
    });
}

// Highest bid on a court garage with the existing model for garages from auctions.
export function judgeCourtParking(o, { budget_eur }) {
  const { running, appraised } = courtRent(o);
  const rent = running ?? appraised;
  const a = appraisal(o);
  const value = o.price_eur;
  const life = a?.remaining_life_years ?? null;
  const lapsed = Boolean(a?.lapsed || o.court?.appraisal?.lapsed || LIMITS_GONE.test(o.note ?? ''));
  const row = {
    url: o.url,
    title: o.title,
    location: o.location,
    deadline: o.deadline ?? null,
    valuation_eur: value,
    rent_running_eur_month: running,
    rent_appraised_eur_month: appraised,
    gross_yield_pct: rent && value ? Math.round(((rent * 1200) / value) * 10) / 10 : null,
    remaining_life_years: life,
    limits_lapsed: lapsed,
    limit_5_10_eur: value * 0.5,
    limit_7_10_eur: value * 0.7,
    max_bid_eur: null,
    notes: [],
  };
  const end = (verdict, ...notes) => ({ ...row, verdict, notes: [...notes, ...row.notes] });
  if (o.court?.ko.length) return end('abgelehnt', ...o.court.ko);
  if (!rent) return end('nicht prüfbar', 'Miete fehlt.');
  // A yearly sum in the monthly field must not become a yield.
  if (rent > 1000 || rent * 12 > value * 0.3)
    return end('nicht prüfbar', 'Miete unplausibel hoch.');
  const doubts = [
    ...(o.court?.warnings ?? []),
    ...(/nur ein Anteil/i.test(o.note ?? '') ? ['Womöglich nur ein Anteil.'] : []),
  ];
  const { holding_years, building_share_pct } = AUCTION_GARAGE_SCHEMA.properties;
  const worn = life != null && life <= holding_years.default;
  if (worn) row.notes.push(`Restnutzung ${life} Jahre: am Ende ohne Gebäudewert gerechnet.`);
  const { max_bid_eur } = evaluateAuctionGarage({
    valuation_eur: Math.min(200_000, Math.max(100, value)),
    rent_eur_month: Math.max(1, rent),
    state: o.state ?? 'unknown',
    budget_eur,
    ...(worn ? { exit_value_pct: 100 - building_share_pct.default } : {}),
  });
  row.max_bid_eur = max_bid_eur;
  if (doubts.length) return end('nicht prüfbar', ...new Set(doubts));
  if (!max_bid_eur) return end('abgelehnt', 'Kein Gebot erfüllt die Regel.');
  if (!lapsed && max_bid_eur < value * 0.5)
    return end('abgelehnt', 'Höchstgebot unter der 5/10-Grenze.');
  // Flaws named in the advert and an unread page stand in the way of a bid, not of a rejection.
  if (o.faults?.length) return end('nicht prüfbar', ...o.faults);
  if (unreadCourt(o)) return end('nicht prüfbar', UNREAD_COURT);
  return end('nur bis Höchstgebot');
}

export const isPart = (o) => o.url.includes('#los-');
const pageOf = (o) => o.url.split('#')[0];
// The page describes the whole case: size, parcels and rent are not those of one plot.
function partFacts(court) {
  const { rent: _, area_unsure: __, ...rest } = court;
  return { ...rest, area_m2: null, parcels: [], places: [], lease: null, appraisal: null };
}

export const UNREAD_COURT = 'Gerichtstext nicht gelesen.';
// Without the court's page neither encumbrances nor shares are known.
export const unreadCourt = (o) =>
  (o.source === 'zvg-pilot' && !o.court) || (o.source === 'zvnow' && !o.text);

// Two or more plots in the notice but one parcel read: the size may be that of a single one.
const SEVERAL_PLOTS =
  /(?<!\p{L})(?:zwei|drei|vier|fünf|sechs|mehrere)\s+(?:\p{L}+\s+){0,3}(?:Grundstücke|Flurstücke)(?!\p{L})|Lfd\.?\s*Nr\.?\s*2(?!\d)/iu;
export const partOfArea = (o) =>
  Boolean(o.area_m2) &&
  (o.court?.parcels?.length ?? 0) < 2 &&
  !o.url?.includes('#los-') &&
  o.area_basis !== 'bestandsverzeichnis' &&
  SEVERAL_PLOTS.test(`${o.title ?? ''} ${o.text ?? ''}`);

// What the court says is put onto the offer; applying it twice changes nothing.
export function applyCourt(o) {
  const court = o.court;
  if (builtOn(o)) o.faults = [...new Set([...(o.faults ?? []), BUILDING])];
  if (!court) return o;
  // Facts of older runs took the appraiser's figure for a running rent.
  if (
    !('appraisal' in court) &&
    court.lease === 'Miete oder Pacht' &&
    o.appraisal?.let_now === false
  ) {
    court.lease = null;
    delete court.rent;
  }
  if (!o.area_m2 && court.area_m2) {
    o.area_m2 = court.area_m2;
    if (court.area_unsure) o.area_unsure = true;
    o.eur_m2 = o.price_eur > 0 ? Math.round((o.price_eur / o.area_m2) * 100) / 100 : null;
  }
  if (partOfArea(o)) o.area_unsure = true;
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
    pages = COURT_DETAILS.pages,
    log = () => {},
  },
) {
  const lots = new Map();
  for (const o of offers)
    if (
      o.source === 'zvg-pilot' &&
      (o.price_kind === 'anfrage' ||
        (o.price_eur > 0 &&
          (o.price_eur <= Math.max(budget_eur, COURT_DETAILS.up_to_eur) || isLapsedLot(o))))
    )
      lots.set(pageOf(o), [...(lots.get(pageOf(o)) ?? []), o]);
  const fresh = (c) =>
    c && (Date.parse(today) - Date.parse(c.read_at)) / 86_400_000 <= COURT_DETAILS.reuse_days;
  const recent = earlier.filter((o) => fresh(o.court));
  // Facts read before the appraisal figures were kept are read once more.
  const known = new Map(recent.map((o) => [pageOf(o), o.court]));
  const done = new Set(
    recent
      .filter((o) => 'appraisal' in o.court && (!isLapsedLot(o) || 'site' in o.court))
      .map(pageOf),
  );
  const put = (url, court) =>
    lots.get(url).forEach((o) => (o.court = isPart(o) ? partFacts(court) : court));
  for (const url of lots.keys()) if (known.has(url)) put(url, known.get(url));
  // Garages, trade and unbuilt land that a bid within the budget may win come first,
  // each group by date; tiny shares come last.
  const rank = ([, [o]]) =>
    isLapsedLot(o)
      ? -1
      : o.price_eur != null && o.price_eur < 1000
        ? 3
        : isParkingLot(o) ||
            (o.price_eur > 0 &&
              o.price_eur <= budget_eur &&
              /gewerb|lager|stellpl|garage|unbebaut|baugrund|bauland|bauplatz/i.test(
                String(o.title).split(':')[0],
              ))
          ? 0
          : o.price_eur <= budget_eur
            ? 1
            : 2;
  const open = [...lots]
    .filter(([url]) => !done.has(url))
    .sort(
      (a, b) =>
        rank(a) - rank(b) || (a[1][0].deadline ?? '9999').localeCompare(b[1][0].deadline ?? '9999'),
    )
    .map(([url]) => url);
  const read = reader('zvg-pilot Objektseiten', { fetcher, pauseMs });
  let count = 0;
  for (const url of open.slice(0, pages)) {
    const detail = await read.get(url, pilotDetail, { robots_policy: 'respect' });
    if (!detail) continue;
    put(url, { ...courtFacts(detail), read_at: today });
    count++;
  }
  errors.push(...read.errors);
  if (open.length > pages)
    errors.push({
      source: 'zvg-pilot Objektseiten',
      limit: true,
      error: `Grenze von ${pages} Seiten erreicht: ${open.length - pages} Lose nicht gelesen.`,
    });
  log(`Gerichtstexte: ${count} Seiten gelesen, ${done.size} frühere übernommen`);
  return { pages: read.requests(), read: count };
}
