// Gardens outside Baden-Württemberg: does the plot lie in an official land value zone for leisure
// gardens or weekend houses, and what is the value there? Hut and slope stay unchecked.
import { brandenburgAnswer, saxonyAnswer } from './auction-land.mjs';
import { CADASTRE, centre, fromUTM, parcelsURL, readParcels, toUTM, zoneOf } from './cadastre.mjs';
import { clean, deNumber } from './core.mjs';
import { parseGarden, valueModel } from './garden-deals.mjs';
import { inside } from './garden-zones.mjs';
import {
  likelyParcels,
  exactSize,
  namedParcels,
  otherPlace,
  parcelsBySizeURL,
} from './plot-finder.mjs';

export const ZONE_STATES = ['th', 'br', 'be', 'sn'];
export const STATE_NAMES = { bw: 'BW', th: 'TH', br: 'BB', be: 'BE', sn: 'SN' };
export const ZONE_LIMITS = {
  // Requests in one run: per map service, and for Saxony all its services together.
  per_host: 100,
  saxony: 20,
  // Squares of 1.4 km read around the place where the register cannot be asked for a size.
  tiles: 9,
  // More squares while a named street has not turned up: it may lie in the next district.
  tiles_named: 25,
  share: 0.6,
  long_online_days: 180,
};
export const ZONE_CATEGORY = 'nur Zone, Hütte und Hang ungeprüft';
const KINDS = {
  freizeit: 'Freizeitgarten / Erholung',
  wochenend: 'Wochenendhausgebiet',
  kleingarten: 'Kleingarten',
  sonstige: 'Zone ohne Nutzungsart',
  erholung: 'Erholungsbauland (SE)',
};
// Paid prices of the Havelland market report 2024 (p. 35 and 50), for information only.
const RECREATION_NOTE =
  'Erholungsbauland ist kein Wert für einen einfachen Garten. Zum Vergleich Havelland 2024: Eigentumsgärten im Median 7,88 €/m², Erholungsbauland 25 €/m² (9 bis 63, 5 Fälle).';

export function gardenKind(use) {
  const said = String(use ?? '');
  if (/\bKGA\b|kleingarten/i.test(said)) return 'kleingarten';
  if (/wochenend|\bWO\b|ferienhaus/i.test(said)) return 'wochenend';
  // Land for recreation homes, far dearer than a garden.
  if (/\bSE\b|für Erholung/i.test(said)) return 'erholung';
  if (/\bFGA\b|freizeitgarten|erholungsgarten/i.test(said)) return 'freizeit';
  return null;
}

// Farmland, forest and grassland zones lie under whole municipalities and say nothing here.
const BACKGROUND = /acker|grünland|forst|landwirtschaft|\b(?:LF|A|GR|F)\b/i;
const tag = (part, name) => new RegExp(`<boris:${name}>([^<]*)`).exec(part)?.[1].trim() ?? null;

export async function thuringiaZones(point, fetcher) {
  const [x, y] = toUTM({ lat: point.lat, lon: point.lon }, 32);
  // "aktuell" is always the newest reference date the service offers.
  const layer = 'BODENRICHTWERTZONE_aktuell';
  const query = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.1.1',
    REQUEST: 'GetFeatureInfo',
    LAYERS: layer,
    QUERY_LAYERS: layer,
    STYLES: '',
    SRS: 'EPSG:25832',
    BBOX: [x - 10, y - 10, x + 10, y + 10].map((n) => n.toFixed(1)).join(','),
    WIDTH: '101',
    HEIGHT: '101',
    X: '50',
    Y: '50',
    FORMAT: 'image/png',
    INFO_FORMAT: 'text/xml',
    FEATURE_COUNT: '10',
  });
  const { text } = await fetcher(
    `https://www.geoproxy.geoportal-th.de/geoproxy/services/boris/boris_wms?${query}`,
  );
  if (!/FeatureCollection|msGMLOutput/.test(text ?? '')) throw Error('Richtwerte nicht lesbar');
  return text
    .split(/<boris:bodenrichtwertzone /)
    .slice(1)
    .map((part) => ({
      eur_m2: Number(tag(part, 'BODENRICHTWERT')),
      use: tag(part, 'NUTZUNG_ART'),
      name: /<boris:(?!GEMARKUNGS|GEMEINDE)[A-Z_]*NAME>([^<]*)/.exec(part)?.[1].trim() ?? null,
      date: tag(part, 'STICHTAG'),
    }));
}

const plain = (html) =>
  clean(String(html ?? '').replace(/<(style|script)[\s\S]*?<\/\1>|<[^>]*>/g, ' '));

export async function brandenburgZones(point, fetcher) {
  return plain(await brandenburgAnswer(point, fetcher))
    .split('Bodenrichtwertanzeige')
    .flatMap((part) => {
      const value = /([\d.,]+) €\/m²/.exec(part)?.[1];
      if (!value) return [];
      return [
        {
          eur_m2: deNumber(value),
          name: /Zonenname (.*?) Zonennummer/.exec(part)?.[1] ?? null,
          use: /Art der Nutzung (.*?)(?: Ergänzung| Beitragsrechtlich| Grünlandzahl|$)/.exec(
            part,
          )?.[1],
          date: /Stichtag (\d\d\.\d\d\.\d{4})/.exec(part)?.[1] ?? null,
          // A second zone over the same ground that only holds for plots on the water.
          waterfront: /Ufergrundstück/.test(part),
        },
      ];
    });
}

export async function berlinZones({ lat, lon }, fetcher) {
  const d = 0.00002;
  const query = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'brw2026:brw2026_vector',
    OUTPUTFORMAT: 'application/json',
    SRSNAME: 'EPSG:4326',
    BBOX: `${[lat - d, lon - d, lat + d, lon + d].map((n) => n.toFixed(6))},urn:ogc:def:crs:EPSG::4326`,
  });
  const { text } = await fetcher(`https://gdi.berlin.de/services/wfs/brw2026?${query}`, {
    max_bytes: 12_000_000,
  });
  const body = JSON.parse(text);
  if (!Array.isArray(body.features)) throw Error('Richtwerte nicht lesbar');
  // The box also returns neighbours: only zones that hold the point count.
  return body.features
    .filter(({ geometry: g }) =>
      (g?.type === 'Polygon' ? [g.coordinates] : (g?.coordinates ?? [])).some(
        ([outer, ...holes]) =>
          inside([lon, lat], outer) && !holes.some((h) => inside([lon, lat], h)),
      ),
    )
    .map(({ properties: p }) => ({ eur_m2: Number(p.brw), use: p.nutzung, date: p.stichtag }));
}

export function readSaxonyZones(answer, layer) {
  if (/ServiceException/.test(answer ?? '')) throw Error('Richtwerte nicht lesbar');
  return String(answer ?? '')
    .split(/(?=^\s*Feature \d)/m)
    .flatMap((part) => {
      const get = (name) => new RegExp(`^\\s*${name} = '([^']*)'`, 'm').exec(part)?.[1] || null;
      const eur_m2 = deNumber(get('BODENRICHTWERT_TEXT') ?? '');
      if (!(eur_m2 > 0)) return [];
      const use = `${get('NUTZUNG') ?? ''} ${get('NUTZUNG_TEXT') ?? ''}`.trim();
      // The zones for "other land" name no use; a remark about gardens is the only hint.
      const kind =
        gardenKind(use) ??
        (layer === 'sonstige'
          ? /g(?:a|ä)rten/i.test(get('BEMERKUNGEN') ?? '')
            ? 'freizeit'
            : 'sonstige'
          : null);
      return [{ eur_m2, use: use || null, kind, date: get('STICHTAG_TXT') }];
    });
}

export async function saxonyGardenZones(point, fetcher) {
  const zones = [];
  for (const layer of ['sonstige', 'bauland']) {
    const answer = await saxonyAnswer(point, fetcher, `brw_${layer}_2026`);
    zones.push(...readSaxonyZones(answer, layer));
  }
  return zones;
}

const SERVICES = {
  th: thuringiaZones,
  br: brandenburgZones,
  be: berlinZones,
  sn: saxonyGardenZones,
};
const WATER = /ufergrundstück|wassergrundstück|seegrundstück|bootssteg|am seeufer|am flussufer/i;

// The one garden zone that holds at a point: { zone }, { unclear } or neither.
export function pickZone(zones, said = '') {
  const all = zones
    .filter((z) => z.eur_m2 > 0)
    .map((z) => ({ ...z, kind: z.kind === undefined ? gardenKind(z.use) : z.kind }));
  if (!all.some((z) => z.kind)) return {};
  const onWater = WATER.test(said) && all.some((z) => z.waterfront);
  const usable = all.filter((z) => Boolean(z.waterfront) === onWater);
  // A named garden use goes before a zone without any.
  const named = usable.filter((z) => z.kind && z.kind !== 'sonstige');
  const garden = named.length ? named : usable.filter((z) => z.kind);
  const other = usable.filter((z) => !z.kind && !BACKGROUND.test(z.use ?? ''));
  const distinct = new Set(garden.map((z) => `${z.kind} ${z.eur_m2}`));
  if (distinct.size !== 1 || (other.length && garden[0].kind !== 'sonstige'))
    return { unclear: true };
  return { zone: garden[0] };
}

const sameArea = (p, area, slack = 1) => Math.abs(p.area_m2 - area) <= slack;

// Squares around the centre, the nearest first.
export function tiles([x, y], count, side = 1400) {
  const out = [];
  for (let r = 0; out.length < count; r++)
    for (let i = -r; i <= r; i++)
      for (let j = -r; j <= r; j++)
        if (Math.max(Math.abs(i), Math.abs(j)) === r) out.push([x + i * side, y + j * side]);
  return out.slice(0, count);
}

const flat = (text) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/straße|strasse|str\./g, 'str')
    .replace(/[^\p{L}]/gu, '');
const STREET =
  /(?:(?<![\p{L}-])(?:An der |Am |Alte |Neue )?[A-ZÄÖÜ][\p{L}]+(?:er|sche[rn]?) (?:Straße|Str\.|Weg|Chaussee|Allee|Damm|Gasse|Landstraße)|(?<![\p{L}-])[A-ZÄÖÜ][\p{L}-]*(?:straße|strasse|str\.|weg|gasse|allee|damm|chaussee))(?![\p{L}])/gu;
const FIELD =
  /(?:Gewann|Flurname|Flurbezeichnung|Lagebezeichnung)\s*:?\s*[„"']?((?:(?:Am|An der|Im|In den|Auf der|Unter dem) )?[A-ZÄÖÜ][\p{L}-]+)/gu;
// Words for any path, not the name of one.
const GENERIC =
  /^(?:feld|zufahrts|wald|wander|rad|geh|fu(?:ß|ss)|um|wirtschafts|kies|schotter|sand|garten|wiesen|land|bundes|orts|neben|durchgangs|anlieger|privat|haupt)(?:weg|damm|gasse)$|^(?:bundes|land|durchgangs|neben|orts|privat)stra(?:ß|ss)e$/i;

// Street, field name or other description of the spot that the advert gives.
export function placeNames(offer) {
  const said = `${offer.title}. ${offer.text}`;
  return [
    ...new Set(
      [
        offer.street?.replace(/\s*\d.*$/, ''),
        ...(said.match(STREET) ?? []),
        ...[...said.matchAll(FIELD)].map((m) => m[1]),
      ]
        .filter((name) => name && !GENERIC.test(name))
        .map(flat),
    ),
  ];
}
export const fits = (label, names) => names.some((name) => flat(label).includes(name));

// The advert names the village the parcel lies in, not just the town it belongs to.
function namedVillage(offer, parcel) {
  const said = `${offer.title} ${offer.text} ${offer.location ?? ''}`;
  const district = parcel.district.replace(/ (?:Flur|b\.|bei|in|am|an der|\/).*$/, '');
  const town = /\b\d{5}\s+([^,]+)/.exec(offer.location ?? '')?.[1].trim();
  if (district.length < 4 || !said.toLowerCase().includes(district.toLowerCase())) return false;
  return flat(town) !== flat(district) || /\bOT\b|Ortsteil/.test(said);
}

// Parcels an advert means: by the number it names, by the street it names or by its exact size in
// the village it names. `unknown` says that only the size fits somewhere in a town; `zoneName`
// that the street still has to be found in the name of the zone. `cache` spares requests.
export async function gardenParcels(offer, fetcher, cache = new Map()) {
  const { state, area_m2: area } = offer;
  const said = `${offer.title} ${offer.text}`;
  const numbers = namedParcels(said);
  if (!CADASTRE[state] || offer.latitude == null || (!numbers.size && !exactSize(area))) return [];
  const spot = toUTM({ lat: offer.latitude, lon: offer.longitude }, zoneOf(state));
  const names = placeNames(offer);
  const read = async (url) => {
    if (!cache.has(url))
      cache.set(url, readParcels((await fetcher(url, { max_bytes: 12_000_000 })).text));
    return cache.get(url);
  };
  let found = [];
  if (state === 'th') {
    // The service refuses filters, so the surroundings are read square by square.
    const centre100 = spot.map((v) => Math.round(v / 100) * 100);
    const most = names.length ? ZONE_LIMITS.tiles_named : ZONE_LIMITS.tiles;
    for (const [i, at] of tiles(centre100, most).entries()) {
      if (i >= ZONE_LIMITS.tiles && found.some((p) => sameArea(p, area) && fits(p.name, names)))
        break;
      found.push(...(await read(parcelsURL(state, at, 700))));
    }
  } else if (exactSize(area)) found = await read(parcelsBySizeURL(state, spot, area));
  else found = await read(parcelsURL(state, spot, 700));
  found = [...new Map(found.map((p) => [`${p.district}|${p.section}|${p.number}`, p])).values()];
  const named = found.filter(
    (p) => numbers.has(p.number) && sameArea(p, area, Math.max(5, area * 0.04)),
  );
  if (named.length) return likelyParcels(named, said).map((parcel) => ({ parcel, numbered: true }));
  if (!exactSize(area)) return [];
  let sized = found.filter((p) => sameArea(p, area));
  if (names.length) {
    const street = sized.filter((p) => fits(p.name, names));
    if (street.length) return street.map((parcel) => ({ parcel, street: true }));
    return sized.map((parcel) => ({ parcel, zoneName: true }));
  }
  // A house number means the parcel is built on: an advert that names none means another one.
  sized = sized.filter((p) => !/\d/.test(p.name) && !otherPlace(offer, [p]));
  const village = sized.filter((p) => namedVillage(offer, p));
  if (village.length)
    return likelyParcels(village, said).map((parcel) => ({ parcel, numbered: false }));
  return sized.map((parcel) => ({ parcel, unknown: true }));
}

const euro = (v) => `${Math.round(v).toLocaleString('de-DE')} €`;

export function gardenNotes(offer) {
  const said = `${offer.title} ${offer.text}`;
  return [
    offer.age_days > ZONE_LIMITS.long_online_days && `lange im Netz (${offer.age_days} Tage)`,
    /verpachtet|pachtvertrag|pächter|unterpacht/i.test(said) &&
      'Verpachtung: Laufzeit und Kündigung prüfen',
    /laube|bungalow|datsche|gartenhaus|hütte|aufbauten|baulichkeit/i.test(said) &&
      'Aufbauten: Eigentum (oft des Pächters), Genehmigung und Abbruchkosten prüfen',
    /laube|bungalow|datsche|gartenhaus|hütte/i.test(said) &&
      !offer.in_register &&
      'Hütte nicht amtlich belegt (Gebäude im Kataster nicht geprüft), Bestandsschutz nicht belegt',
  ].filter(Boolean);
}

// What the zone says about the price. Never a full pass: hut and slope are not checked.
export function judgeZone({ offer, zone, sure, budget_eur = 30000 }) {
  const share = offer.price_eur / (zone.eur_m2 * offer.area_m2);
  const cheap = share < ZONE_LIMITS.share;
  const base = {
    zone_kind: zone.kind,
    value_m2: zone.eur_m2,
    share_pct: Math.round(share * 100),
    category: ZONE_CATEGORY,
    sure: sure && zone.kind !== 'sonstige',
    max_price_eur: null,
    max_price_poor_eur: null,
    list: null,
  };
  const head = `Richtwertzone ${KINDS[zone.kind]}: ${zone.eur_m2} €/m², Preis ${base.share_pct} % davon (${ZONE_CATEGORY}).`;
  if (zone.kind === 'erholung') return { ...base, reasons: [head, RECREATION_NOTE] };
  if (zone.kind === 'kleingarten')
    return {
      ...base,
      reasons: [
        head,
        'Kleingarten nach Bundeskleingartengesetz: kein freier Verkauf, kein Höchstpreis.',
      ],
    };
  if (zone.kind !== 'sonstige') {
    base.max_price_eur = valueModel(offer, zone.eur_m2, budget_eur).max_purchase_price_eur ?? null;
    base.max_price_poor_eur =
      valueModel(offer, zone.eur_m2 * 0.75, budget_eur).max_purchase_price_eur ?? null;
  }
  return {
    ...base,
    list: cheap ? (base.sure ? 'Zuerst ansehen' : 'Lohnt eine Rückfrage') : null,
    reasons: [
      head,
      zone.kind === 'sonstige'
        ? 'Die Zone nennt keine Nutzung: ob Garten, erst klären. Kein Höchstpreis.'
        : `Höchstens ${euro(base.max_price_eur ?? 0)}, bei Hang oder Wildwuchs ${euro(base.max_price_poor_eur ?? 0)}.`,
      ...(sure ? [] : ['Flurstück unbestätigt: Nummer vom Verkäufer erfragen.']),
    ],
  };
}

export const exactPoint = (offer) => {
  if (offer.point) return offer.point;
  const exact = parseGarden({ title: offer.title, text: offer.text ?? '' }).exact;
  return exact ? { lat: exact.latitude, lon: exact.longitude } : null;
};

// Parcel or exact point of one advert, the zone there and what it means for the price.
export async function checkZoneGarden(offer, fetcher, { budget_eur = 30000, cache } = {}) {
  let found = await gardenParcels(offer, fetcher, cache);
  const point = exactPoint(offer);
  const result = { offer, parcels: [], zone_kind: null, list: null };
  const stop = (reason) => ({ ...result, reasons: [reason] });
  const spotOf = (parcel) => fromUTM(centre([parcel]), zoneOf(offer.state));
  const zonesAt = async (spot) =>
    pickZone(await SERVICES[offer.state](spot, fetcher), `${offer.title} ${offer.text}`);
  if (found.some((f) => f.unknown)) {
    if (!point) return stop('Lage unbekannt: nur die Fläche passt, kein Zonenvergleich.');
    found = [];
  }
  const asked = new Map();
  if (found.some((f) => f.zoneName)) {
    const names = placeNames(offer);
    const kept = [];
    for (const f of found.slice(0, 5)) {
      const picked = await zonesAt(spotOf(f.parcel));
      asked.set(f.parcel, picked);
      if (picked.zone && fits(picked.zone.name, names)) kept.push({ ...f, street: true });
    }
    if (!kept.length)
      return stop('Lage widerspricht der Straße oder dem Gewann der Anzeige: Treffer verworfen.');
    found = kept;
  }
  result.parcels = found.map(({ parcel: p }) => `${p.district} ${p.number}`);
  if (!found.length && !point)
    return stop('Flurstück nicht gefunden: Verkäufer nach der Nummer fragen.');
  if (found.length > 5)
    return stop(`${found.length} Flurstücke passen: erst die Flurstücksnummer erfragen.`);
  const picked = [];
  if (found.length)
    for (const { parcel } of found)
      picked.push(asked.get(parcel) ?? (await zonesAt(spotOf(parcel))));
  else picked.push(await zonesAt(point));
  if (picked.some((p) => p.unclear)) return stop('Zone nicht eindeutig.');
  // Several parcels count only if every one of them lies in a garden zone.
  if (!picked.every((p) => p.zone))
    return stop(
      picked.some((p) => p.zone)
        ? `${picked.length} Flurstücke passen, nicht alle in einer Gartenzone: Nummer erfragen.`
        : 'Keine Gartenzone am Grundstück.',
    );
  const zone = picked.map((p) => p.zone).sort((a, b) => a.eur_m2 - b.eur_m2)[0];
  const sure = found.length ? found.length === 1 && Boolean(found[0].numbered) : true;
  return { ...result, ...judgeZone({ offer, zone, sure, budget_eur }) };
}

const SAXONY = /(?:^|\.)sachsen\.de$/;
// Counts the requests of one run and stops at the limit of each service.
export function limited(fetcher, limits = ZONE_LIMITS) {
  const used = new Map();
  return (url, options) => {
    const host = new URL(url).hostname;
    const saxony = SAXONY.test(host);
    const key = saxony ? 'sachsen' : host;
    const count = (used.get(key) ?? 0) + 1;
    if (count > (saxony ? limits.saxony : limits.per_host))
      return Promise.reject(
        Object.assign(Error(`Grenze der Abrufe für ${key} erreicht.`), { code: 'LIMIT' }),
      );
    used.set(key, count);
    return fetcher(url, options);
  };
}
