// Slope where no state service gives heights: the European 25 m model (EU-DEM) via Open Topo Data.
// Coarse, so it warns and lowers a garden value, but never rejects on its own.
// Public API limits: 100 points per call, one call per second, 1000 calls per day.
import { fetchPublic } from './network.mjs';
import { slopeOf } from './plot-finder.mjs';

export const COARSE = {
  url: 'https://api.opentopodata.org/v1/eudem25m',
  // parcelSlope measures these states finer.
  states_with_service: ['he', 'sn', 'th'],
  requests: 30,
  pause_ms: 1100,
  points_per_call: 100,
  per_side: 5,
  // Edge of the raster around the middle of the ground, metres.
  side_m: [80, 300],
  warn_pct: 15,
  steep_pct: 25,
};

export function rasterAround({ lat, lon }, area_m2) {
  const [min, max] = COARSE.side_m;
  const side = Math.min(max, Math.max(min, Math.sqrt(area_m2 || 0)));
  const east = 111_320 * Math.cos((lat * Math.PI) / 180);
  const offsets = Array.from(
    { length: COARSE.per_side },
    (_, i) => (i / (COARSE.per_side - 1) - 0.5) * side,
  );
  return offsets.flatMap((x) =>
    offsets.map((y) => ({ x, y, lat: lat + y / 111_320, lon: lon + x / east })),
  );
}

export const steep = (pct) => pct >= COARSE.steep_pct;
export function coarseNote(pct) {
  if (!(pct >= COARSE.warn_pct)) return null;
  const value = `rund ${Math.round(pct)} % (grob, 25-m-Raster)`;
  return steep(pct) ? `Steilhang (grob): ${value}, vor Ort messen.` : `Hang ${value}.`;
}

// Slope in percent per spot {lat, lon, area_m2}; undefined where nothing was read.
export async function coarseSlopes(
  spots,
  { fetcher = fetchPublic, pauseMs = COARSE.pause_ms, errors = [] } = {},
) {
  const found = spots.map(() => undefined);
  const size = COARSE.per_side ** 2;
  const perCall = Math.floor(COARSE.points_per_call / size);
  const calls = Math.min(COARSE.requests, Math.ceil(spots.length / perCall));
  for (let call = 0; call < calls; call++) {
    const from = call * perCall;
    const rasters = spots.slice(from, from + perCall).map((s) => rasterAround(s, s.area_m2));
    const locations = rasters
      .flat()
      .map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`)
      .join('|');
    if (call && pauseMs)
      await new Promise((r) => setTimeout(r, Math.max(pauseMs, COARSE.pause_ms)));
    try {
      const { text } = await fetcher(`${COARSE.url}?locations=${locations}`);
      const heights = JSON.parse(text).results.map((r) => r.elevation ?? NaN);
      rasters.forEach((raster, i) => {
        const pct = slopeOf(raster.map((p, n) => [p.x, p.y, heights[i * size + n]]));
        if (pct != null) found[from + i] = pct;
      });
    } catch (e) {
      errors.push({ source: 'Höhenmodell', error: String(e.message || e).slice(0, 200) });
      // A refusal or a broken service: no second try in this run.
      return found;
    }
  }
  if (spots.length > calls * perCall)
    errors.push({
      source: 'Höhenmodell',
      limit: true,
      error: `Grenze von ${COARSE.requests} Abrufen je Lauf: ${spots.length - calls * perCall} Flächen ohne Hangwert.`,
    });
  return found;
}
