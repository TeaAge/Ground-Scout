// The open Hessian parcel service names parcels only by code. Its zoning layer (the districts and
// Flur sheets of the register) gives the name, the number and a point inside each of them.
import { CADASTRE, centre } from './cadastre.mjs';

// Loaded on use: the worker bundle imports this file but never asks a district.
const fs = () => process.getBuiltinModule('node:fs');

export const ZONING = {
  file: 'ergebnis/gemarkungen/he.json',
  reuse_days: 180,
  // Half the side of the square read around the address, then around a district, then a parcel.
  place_m: [4000, 8000],
  flur_m: 3000,
  parcel_m: 50,
  near_km: 15,
  // Districts of found parcels named per call.
  named_per_call: 6,
};

const CP = 'http://inspire.ec.europa.eu/schemas/cp/4.0';
export function zoningURL([x, y], half) {
  const crs = 'urn:ogc:def:crs:EPSG::25832';
  const query = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'cp:CadastralZoning',
    NAMESPACES: `xmlns(cp,${CP})`,
    SRSNAME: crs,
    BBOX: `${[x - half, y - half, x + half, y + half].map((v) => v.toFixed(0)).join(',')},${crs}`,
    COUNT: '3000',
  });
  return `${CADASTRE.he.parcels}?${query}`;
}

// Six digits are a district (06 0426), nine a Flur of it (06 0426 004).
export function readZoning(xml) {
  return String(xml ?? '')
    .split(/<cp:CadastralZoning /)
    .slice(1)
    .flatMap((part) => {
      const ref = /nationalCadastalZoningReference>(\d+)</.exec(part)?.[1];
      const name = /<gn:text>([^<]+)/.exec(part)?.[1].trim();
      const point = /<cp:referencePoint>[\s\S]*?<gml:pos>([\d. ]+)</.exec(part)?.[1];
      if (!name || !point || ![6, 9].includes(ref?.length)) return [];
      return [{ ref, name, point: point.trim().split(/\s+/).map(Number) }];
    });
}

// What was read once stays on disk; a store without a file lives for one run.
export function zoningStore(file = ZONING.file, today = new Date().toISOString().slice(0, 10)) {
  let zones = {};
  if (file && fs().existsSync(file))
    try {
      zones = JSON.parse(fs().readFileSync(file, 'utf8')).zones ?? {};
    } catch {
      // A broken file is read anew.
    }
  for (const [ref, z] of Object.entries(zones))
    if ((Date.parse(today) - Date.parse(z.read_at)) / 86_400_000 > ZONING.reuse_days)
      delete zones[ref];
  const asked = new Set();
  return {
    zones,
    // Reads one square, once per run, and keeps its districts.
    async read(point, half, fetcher) {
      const url = zoningURL(point, half);
      if (asked.has(url)) return;
      const { text } = await fetcher(url, { max_bytes: 14_000_000, timeout_ms: 45_000 });
      if (!/FeatureCollection/.test(text ?? '')) throw new Error('Gemarkungen nicht lesbar');
      asked.add(url);
      const found = readZoning(text);
      for (const { ref, name, point } of found) zones[ref] = { name, point, read_at: today };
      if (file && found.length) {
        fs().mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
        fs().writeFileSync(file, JSON.stringify({ zones }));
      }
    },
  };
}

const plain = (s) => s.toLowerCase().replace(/[^\p{L}]/gu, '');
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// The district of this name nearest to the address; "Bobenhausen" also means "Bobenhausen I".
function byName(zones, name, spot) {
  const near = Object.entries(zones)
    .filter(([ref, z]) => ref.length === 6 && distance(z.point, spot) <= ZONING.near_km * 1000)
    .map(([code, z]) => ({ code, ...z }))
    .sort((a, b) => distance(a.point, spot) - distance(b.point, spot));
  const exact = near.find((z) => plain(z.name) === plain(name));
  if (exact) return exact;
  const numbered = near.filter((z) => plain(z.name.replace(/\s+[IVX]+$/, '')) === plain(name));
  return numbered.length === 1 ? numbered[0] : null;
}

// Null where no district of this name lies near the address.
export async function districtByName(name, spot, fetcher, store) {
  let found = byName(store.zones, name, spot);
  for (const half of ZONING.place_m) {
    if (found) break;
    await store.read(spot, half, fetcher);
    found = byName(store.zones, name, spot);
  }
  return found;
}

export async function flurOf(district, section, fetcher, store) {
  const ref = district.code + String(section).padStart(3, '0');
  if (!store.zones[ref]) await store.read(district.point, ZONING.flur_m, fetcher);
  return store.zones[ref] ? { ref, ...store.zones[ref] } : null;
}

// Puts the district's name on parcels of the service; without it the code stays.
export async function nameDistricts(parcels, fetcher, store) {
  let asked = 0;
  for (const p of parcels) {
    const code = p.flur_ref?.slice(0, 6);
    if (!code) continue;
    if (!store.zones[code] && asked < ZONING.named_per_call && p.rings.length) {
      asked++;
      await store.read(centre([p]), ZONING.parcel_m, fetcher);
    }
    if (store.zones[code]) p.district = store.zones[code].name;
  }
  return parcels;
}
