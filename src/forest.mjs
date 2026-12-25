// How much wood stands on a parcel, read from the free satellite maps of the German Aerospace
// Center (DLR, EOC Geoservice, CC BY 4.0): canopy height, above-ground biomass and tree species
// for squares of 10 m. A parcel needs four small pictures, no visit and no login.
import { inflateSync } from 'node:zlib';
import {
  CADASTRE,
  fromUTM,
  lotParcels,
  parcelsURL,
  readParcels,
  toUTM,
  zoneOf,
} from './cadastre.mjs';
import { assertAllowed } from './network.mjs';
import { DECISION_RULE, calculateIRR } from './investment-models.mjs';

const WMS = 'https://geoservice.dlr.de/eoc/land/wms';
// The legends of the service: value and colour, linear in between.
const RAMPS = {
  height_m: {
    layer: 'FOREST_STRUCTURE_DE_RH95_P1Y',
    stops: [
      [5, 'FFC021'],
      [11.25, 'EBD68E'],
      [17.5, '91D4F1'],
      [23.75, '2C7EBF'],
      [30, '001E48'],
    ],
  },
  biomass_t_ha: {
    layer: 'FOREST_STRUCTURE_DE_AGBD_P1Y',
    stops: [
      [50, 'FFBF51'],
      [97.237, 'FFA56E'],
      [142.2028, 'F16EB6'],
      [198.6752, '9F28B0'],
      [250, '2F1C75'],
    ],
  },
};
const SPECIES_LAYER = 'TREE_SPECIES_DE_2022';
const SPECIES = {
  BECD46: 'Kiefer',
  '50B978': 'Fichte',
  '5F7387': 'Douglasie',
  '3CB4C8': 'Lärche',
  '1E6405': 'Tanne',
  E6323C: 'Buche',
  F0DC00: 'Eiche',
  BEA078: 'Birke',
  FA8C3C: 'Erle',
  BE64C8: 'andere',
  '000000': 'abgestorben oder gefällt',
};

// The small part of PNG that map servers use: 8 bits a channel or a palette, no interlacing.
export function decodePNG(bytes) {
  const b = Buffer.from(bytes);
  if (b.toString('latin1', 1, 4) !== 'PNG') throw new Error('Karte ist kein PNG');
  let at = 8;
  let head, palette, alpha;
  const data = [];
  while (at < b.length) {
    const length = b.readUInt32BE(at);
    const type = b.toString('latin1', at + 4, at + 8);
    const part = b.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR')
      head = {
        width: part.readUInt32BE(0),
        height: part.readUInt32BE(4),
        depth: part[8],
        color: part[9],
        interlace: part[12],
      };
    if (type === 'PLTE') palette = part;
    if (type === 'tRNS') alpha = part;
    if (type === 'IDAT') data.push(part);
    at += 12 + length;
  }
  const channels = { 2: 3, 3: 1, 6: 4 }[head?.color];
  if (!channels || head.interlace || (head.color !== 3 && head.depth !== 8))
    throw new Error('PNG-Format nicht unterstützt');
  const { width, height, depth, color } = head;
  const raw = inflateSync(Buffer.concat(data));
  const step = Math.max(1, (channels * depth) / 8);
  const row = Math.ceil((width * channels * depth) / 8);
  const out = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)];
    for (let i = 0; i < row; i++) {
      const left = i >= step ? out[y * row + i - step] : 0;
      const up = y ? out[(y - 1) * row + i] : 0;
      const corner = y && i >= step ? out[(y - 1) * row + i - step] : 0;
      const [l, u, c] = [
        Math.abs(up - corner),
        Math.abs(left - corner),
        Math.abs(left + up - 2 * corner),
      ];
      const paeth = l <= u && l <= c ? left : u <= c ? up : corner;
      const add = [0, left, up, (left + up) >> 1, paeth][filter];
      out[y * row + i] = raw[y * (row + 1) + 1 + i] + add;
    }
  }
  return {
    width,
    height,
    at(x, y) {
      const i = y * row + x * channels;
      if (color === 6) return [...out.subarray(i, i + 4)];
      if (color === 2) return [...out.subarray(i, i + 3), 255];
      const shift = 8 - depth * (1 + (x % (8 / depth)));
      const n = (out[y * row + Math.floor((x * depth) / 8)] >> shift) & ((1 << depth) - 1);
      return [...palette.subarray(n * 3, n * 3 + 3), alpha?.[n] ?? 255];
    },
  };
}

const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
// Position of a colour on the legend; null for transparent (no forest) or a foreign colour.
export function legendValue(pixel, stops) {
  if (pixel[3] < 128) return null;
  let best = { error: 400, value: null };
  for (let i = 1; i < stops.length; i++) {
    const a = rgb(stops[i - 1][1]);
    const d = rgb(stops[i][1]).map((v, k) => v - a[k]);
    const along = a.reduce((s, v, k) => s + (pixel[k] - v) * d[k], 0);
    const t = Math.max(0, Math.min(1, along / d.reduce((s, v) => s + v * v, 0)));
    const error = a.reduce((s, v, k) => s + (v + t * d[k] - pixel[k]) ** 2, 0);
    if (error < best.error)
      best = { error, value: stops[i - 1][0] + t * (stops[i][0] - stops[i - 1][0]) };
  }
  return best.value;
}

const inside = ([x, y], rings) =>
  rings.reduce((found, r) => {
    let hit = false;
    for (let a = 0, b = r.length - 1; a < r.length; b = a++)
      if (
        r[a][1] > y !== r[b][1] > y &&
        x < ((r[b][0] - r[a][0]) * (y - r[a][1])) / (r[b][1] - r[a][1]) + r[a][0]
      )
        hit = !hit;
    return found !== hit;
  }, false);

const middle = (values) => {
  const v = values.toSorted((a, b) => a - b);
  return v.length ? Math.round(v[Math.floor(v.length / 2)] * 10) / 10 : null;
};

export async function mapBytes(url) {
  await assertAllowed(url);
  const answer = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!answer.ok) throw new Error(`Baumkarte: HTTP ${answer.status}`);
  return new Uint8Array(await answer.arrayBuffer());
}

// The lot with this exact area within two kilometres of the point; `own` is empty if not clear.
export async function findForestLot({ state, lat, lon, area_m2, description = '' }, fetcher) {
  if (!CADASTRE[state]) throw new Error('Kein Kataster für dieses Land');
  const zone = zoneOf(state);
  const [x, y] = toUTM({ lat, lon }, zone);
  const found = new Map();
  for (const [dx, dy] of [
    [-1000, -1000],
    [1000, -1000],
    [-1000, 1000],
    [1000, 1000],
  ]) {
    const { text } = await fetcher(parcelsURL(state, [x + dx, y + dy], 1000), {
      max_bytes: 40000000,
      timeout_ms: 60000,
    });
    if (!/FeatureCollection/.test(text ?? '')) throw new Error('Kataster nicht lesbar');
    for (const p of readParcels(text)) if (p.rings.length) found.set(p.rings[0].join(), p);
  }
  const parcels = [...found.values()];
  return { zone, parcels, own: lotParcels(parcels, { area_m2, description }) };
}

// `readBytes(url)` returns the bytes of one picture. Every 10 m square of the parcel is looked up.
export async function readStand(rings, zone, readBytes) {
  const points = rings.flat();
  const lo = [0, 1].map((i) => Math.min(...points.map((p) => p[i])));
  const hi = [0, 1].map((i) => Math.max(...points.map((p) => p[i])));
  const corners = [lo, hi, [lo[0], hi[1]], [hi[0], lo[1]]].map((p) => fromUTM(p, zone));
  const west = Math.min(...corners.map((p) => p.lon));
  const east = Math.max(...corners.map((p) => p.lon));
  const south = Math.min(...corners.map((p) => p.lat));
  const north = Math.max(...corners.map((p) => p.lat));
  const width = Math.min(1500, Math.ceil((hi[0] - lo[0]) / 5) + 1);
  const height = Math.min(1500, Math.ceil((hi[1] - lo[1]) / 5) + 1);
  const map = async (layer) =>
    decodePNG(
      await readBytes(
        `${WMS}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=${layer}&STYLES=&SRS=EPSG:4326&BBOX=${[west, south, east, north].map((v) => v.toFixed(7)).join(',')}&WIDTH=${width}&HEIGHT=${height}&FORMAT=image/png&TRANSPARENT=TRUE`,
      ),
    );
  // The species layer fails on its own at times. It does not enter the price, so measure on.
  const [tall, mass, kinds] = await Promise.all([
    map(RAMPS.height_m.layer),
    map(RAMPS.biomass_t_ha.layer),
    map(SPECIES_LAYER).catch(() => null),
  ]);
  const cells = [];
  for (let y = lo[1] + 5; y < hi[1]; y += 10)
    for (let x = lo[0] + 5; x < hi[0]; x += 10) {
      if (!inside([x, y], rings)) continue;
      const g = fromUTM([x, y], zone);
      const i = Math.min(width - 1, Math.floor(((g.lon - west) / (east - west)) * width));
      const j = Math.min(height - 1, Math.floor(((north - g.lat) / (north - south)) * height));
      const k = kinds?.at(i, j) ?? [0, 0, 0, 0];
      const color = Buffer.from(k.slice(0, 3)).toString('hex').toUpperCase();
      cells.push({
        height_m: legendValue(tall.at(i, j), RAMPS.height_m.stops),
        biomass_t_ha: legendValue(mass.at(i, j), RAMPS.biomass_t_ha.stops),
        species: k[3] < 128 ? null : (SPECIES[color] ?? 'andere'),
      });
    }
  if (!cells.length) throw new Error('Grundstück zu klein für die Baumkarte');
  const wood = cells.filter((c) => c.biomass_t_ha != null);
  const known = Object.entries(Object.groupBy(wood, (c) => c.species ?? 'unbekannt'))
    .map(([name, list]) => ({ name, pct: Math.round((list.length / wood.length) * 100) }))
    .toSorted((a, b) => b.pct - a.pct);
  return {
    cells: cells.length,
    forest_pct: Math.round((wood.length / cells.length) * 100),
    height_m: middle(wood.map((c) => c.height_m).filter((v) => v != null)),
    // Averaged over the whole parcel, so gaps count as zero.
    biomass_t_ha: Math.round(wood.reduce((s, c) => s + c.biomass_t_ha, 0) / cells.length),
    // null: the species map could not be read.
    species: kinds ? known : null,
  };
}

// Prices from official reports and trade papers, read in December 2026 (sources in SOURCES).
// Plan: a permitted partial felling in the first year, the thinned forest sold later. A harvester
// needs about 500 m3 to pay its trip, so small stands carry a fixed charge.
export const FOREST_SCENES = {
  base: {
    m3_per_t: 1.45, // usable wood without bark per tonne of biomass
    roadside_eur_m3: 63, // about a third saw logs, a third pallet wood, a third industrial wood
    harvest_eur_m3: 33, // felling, forwarding and sale
    trip_eur: 1000,
    cut_share: 0.55,
    rest_eur_m2: 0.4,
    replant_eur_ha: 0,
    years: 3,
  },
  stress: {
    m3_per_t: 1.2,
    roadside_eur_m3: 55,
    harvest_eur_m3: 38,
    trip_eur: 1500,
    cut_share: 0.45,
    rest_eur_m2: 0.27,
    replant_eur_ha: 1000,
    years: 4,
  },
};
export const FOREST_SOURCES = [
  'https://www.landundforst.de/sites/landundforst.de/files/2026-07/Holzpreistabelle_Juli_2026.pdf',
  'https://www.agrarheute.com/energie/holz/holzpreise-bleiben-august-hoch-zahlen-saegewerke-fuer-fichte-kiefer-642336',
  'https://gutachterausschuss.brandenburg.de/sixcms/media.php/9/GMB_Land.pdf',
  'https://www.landkreis-bautzen.de/download/boden/Grundstuecksmarktbericht_Landkreis_Bautzen_Stand_01012026.pdf',
];
const OWN_HOURS = 30;
const YEARLY_EUR = 200;

export function forestCase({ area_m2, biomass_t_ha, price_eur, tax_pct = 35 }, scene) {
  const s = FOREST_SCENES[scene];
  const ha = area_m2 / 10000;
  const wood = ha * biomass_t_ha * s.m3_per_t;
  const cut = wood * s.cut_share;
  // Nobody has to fell at a loss.
  const timber = Math.max(0, cut * (s.roadside_eur_m3 - s.harvest_eur_m3) - s.trip_eur);
  const felled = timber > 0;
  const work = felled ? OWN_HOURS * 25 : 0;
  const tax = tax_pct / 100;
  // 6.5 % land transfer tax, registry and court fees or notary.
  const paid = price_eur * 1.077 + 150;
  // About 60 % of a forest's price is paid for the trees.
  const trees = felled ? paid * 0.6 * s.cut_share : 0;
  const rest = area_m2 * s.rest_eur_m2 - 400;
  const cashflows = [{ t: 0, amount: -paid }];
  for (let t = 1; t <= s.years; t++) {
    let amount = -YEARLY_EUR;
    if (t === 1)
      amount +=
        timber -
        work -
        Math.max(0, timber - trees - work) * tax -
        (felled ? s.replant_eur_ha * ha : 0);
    if (t === s.years) amount += rest - Math.max(0, rest - (paid - trees)) * tax;
    cashflows.push({ t, amount });
  }
  return {
    wood_m3: Math.round(wood),
    timber_eur: Math.round(timber),
    rest_eur: Math.round(rest),
    profit_eur: Math.round(cashflows.reduce((sum, c) => sum + c.amount, 0)),
    irr_after_labour_pct: calculateIRR(cashflows),
    capital_eur: Math.round(paid),
    cashflows,
  };
}

export function evaluateForest(input) {
  const at = (price_eur) => ({
    base: forestCase({ ...input, price_eur }, 'base'),
    stress: forestCase({ ...input, price_eur }, 'stress'),
  });
  const passes = ({ base, stress }) =>
    base.irr_after_labour_pct >= DECISION_RULE.base_irr_min_pct &&
    stress.irr_after_labour_pct >= DECISION_RULE.stress_irr_min_pct &&
    base.capital_eur <= (input.budget_eur ?? 30000);
  const now = at(input.price_eur);
  let max = null;
  for (let p = Math.floor((input.area_m2 * 2) / 100) * 100; p >= 100 && !max; p -= 100)
    if (passes(at(p))) max = p;
  return {
    model: 'forest_plots',
    verdict: passes(now) ? 'PASS' : 'REJECT',
    ...now,
    max_purchase_price_eur: max,
    at_max_bid: max ? at(max) : null,
  };
}
