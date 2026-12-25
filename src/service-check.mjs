import { brandenburgValue, farmlandValue, monumentAt, saxonyValue } from './auction-land.mjs';
import { parcelsURL, readParcels, toUTM, zoneOf } from './cadastre.mjs';
import { buildingValue, floodAt, hesseValue, parcelSlope, SLOPE_STATES } from './plot-finder.mjs';

// Town centres, a field and a place inside a known flood area: every service has to know something there. A service that fails quietly looks like
// a plot without that problem; this asks each one where the answer is known to exist.
// Rhineland-Palatinate is left out: its register refuses programs (403), so nobody knocks again.
export const PROBES = {
  br: {
    town: 'Luckenwalde',
    lat: 52.0903,
    lon: 13.1671,
    field: [52.05, 13.25],
    wet: [51.43, 13.205],
  },
  sn: { town: 'Döbeln', lat: 51.1196, lon: 13.1106, field: [51.15, 13.05], wet: [51.06, 13.733] },
  th: { town: 'Ilmenau', lat: 50.687, lon: 10.914, wet: [51.35, 11.2] },
  mv: { town: 'Güstrow', lat: 53.7939, lon: 12.1764, field: [53.82, 12.25], wet: [53.135, 11.245] },
  he: { town: 'Alsfeld', lat: 50.7515, lon: 9.2711, wet: [50.2469, 9.1545] },
  nw: { town: 'Soest', lat: 51.5713, lon: 8.1092 },
};

const found = (value) => {
  if (value == null) return { ok: false, said: 'keine Antwort zum Punkt' };
  return { ok: true, said: String(value) };
};

export function checksFor(state, probe, fetcher) {
  const spot = toUTM(probe, zoneOf(state));
  const checks = [
    [
      'Kataster',
      async () => {
        const list = readParcels((await fetcher(parcelsURL(state, spot, 100))).text);
        return found(list.length ? `${list.length} Flurstücke` : null);
      },
    ],
  ];
  if (['br', 'sn', 'th', 'mv'].includes(state))
    checks.push([
      'Bauland',
      async () => {
        const v = await buildingValue(state, spot, fetcher);
        return found(v?.eur_m2 && `${v.eur_m2} €/m²`);
      },
    ]);
  if (state === 'he')
    checks.push([
      'Bauland',
      async () => {
        const v = await hesseValue(spot, fetcher);
        return found(v?.eur_m2 && `${v.eur_m2} €/m²`);
      },
    ]);
  if (probe.field)
    checks.push([
      'Acker',
      async () => {
        const at = { lat: probe.field[0], lon: probe.field[1] };
        const v =
          state === 'br'
            ? await brandenburgValue(at, fetcher, 'farmland')
            : state === 'sn'
              ? await saxonyValue(at, fetcher, 'farm')
              : await farmlandValue(at, fetcher);
        return found(v?.eur_m2 && `${v.eur_m2} €/m²`);
      },
    ]);
  if (SLOPE_STATES.includes(state))
    checks.push([
      'Hang',
      async () => {
        const [x, y] = spot;
        const ring = [
          [x, y],
          [x + 40, y],
          [x + 40, y + 40],
          [x, y + 40],
          [x, y],
        ];
        const pct = await parcelSlope(state, { area_m2: 1600, rings: [ring] }, fetcher);
        return found(pct == null ? null : `${pct} %`);
      },
    ]);
  if (probe.wet)
    checks.push([
      'Hochwasser',
      async () => {
        const at = toUTM({ lat: probe.wet[0], lon: probe.wet[1] }, zoneOf(state));
        const hits = await floodAt(state, at, fetcher);
        if (hits?.unread) return { ok: false, said: hits.unread };
        return found(hits?.length ? hits.join(', ') : null);
      },
    ]);
  if (state === 'br')
    checks.push([
      'Bodendenkmal',
      async () => {
        const hit = await monumentAt(probe, fetcher);
        return { ok: true, said: hit ? 'gelesen, eingetragen' : 'gelesen, nichts eingetragen' };
      },
    ]);
  return checks;
}

export async function checkServices(fetcher, probes = PROBES) {
  const rows = [];
  for (const [state, probe] of Object.entries(probes))
    for (const [name, ask] of checksFor(state, probe, fetcher)) {
      let result;
      try {
        result = await ask();
      } catch (e) {
        result = { ok: false, said: String(e.message || e).slice(0, 200) };
      }
      rows.push({ state, town: probe.town, name, ...result });
    }
  return rows;
}

export const servicesText = (rows) =>
  rows
    .map((r) => {
      return `${r.ok ? 'ok    ' : 'FEHLER'}  ${r.state}  ${r.name.padEnd(12)}  ${r.said}`;
    })
    .join('\n');
