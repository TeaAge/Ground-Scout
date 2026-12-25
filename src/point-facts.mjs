// The only way to grundradar.de. Its terms forbid bulk queries: all commands share a small daily
// number of pages, and the facts of a point (never the page) are kept and reused.
// Loaded on use: the worker bundle imports this file but never asks a point.
const fs = () => process.getBuiltinModule('node:fs');
const join = (dir, name) => `${dir}/${name}`;

export const POINT = {
  per_day: 15,
  // The rest of the day's pages belongs to the offers the market report shows.
  others_per_day: 5,
  pause_ms: 5000,
  reuse_days: 180,
  // Beside this repository's other results, wherever a command is started.
  get dir() {
    return process
      .getBuiltinModule('node:url')
      .fileURLToPath(new URL('../ergebnis/punkte', import.meta.url));
  },
};
export const EXHAUSTED = 'Punktprüfung heute ausgeschöpft.';
export const DEFERRED = 'Punktprüfung folgt nach den Angebotslisten.';

const defaults = () => ({ dir: POINT.dir, pauseMs: POINT.pause_ms, today: null, per_day: null });
let settings;
const current = () => (settings ??= defaults());
let deferred = 0;
// Tests use their own folder; `dir: null` neither counts nor keeps anything.
export const configurePoints = (options) => {
  settings = { ...defaults(), ...options };
};

// Within the job only kept points answer: the daily pages are left for the offers shown.
export async function pointsDeferred(job) {
  deferred++;
  try {
    return await job();
  } finally {
    deferred--;
  }
}

const COLOURS = { ROT: 'rot', GELB: 'gelb', GRÜN: 'grün' };
const amount = (s) => Number(s.replaceAll('.', '').replace(',', '.'));

// The free check of a point. What a page does not say stays unknown (null), never harmless.
export function pointFacts(html) {
  const text = String(html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, '')
    .replace(/<\/(?:p|div|li|h\d)>/g, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const section = (label) => {
    const i = lines.findIndex(
      (l, n) => l === label && /^(ROT|GELB|GRÜN|OFFEN)$/.test(lines[n + 1]),
    );
    return i < 0 ? null : { colour: COLOURS[lines[i + 1]] ?? null, said: lines[i + 2] ?? '' };
  };
  const head =
    /Gemarkung ([^·\n]+?) · (?:Flur ([^·\n]+?) · )?Flurstück ([\d/]+) · ([\d.]+) m²(?: · ([^\n]+))?/.exec(
      text,
    );
  const value = /Bodenrichtwert dieser Zone \(([\d.,]+) €\/m², ([^,<)\n]+), Stand (\d{4})/.exec(
    text,
  );
  const flood = section('Hochwasser');
  const nature = section('Schutzgebiet');
  const named = [...(nature?.said.matchAll(/(\p{L}*gebiet\p{L}*)?:?\s*‚([^‘]+)‘/giu) ?? [])];
  const road = /nächsten kartierten Straße[^.]*?etwa ([\d.,]+) (k?m)(?!\p{L})/u.exec(text);
  return {
    district: head?.[1] ?? null,
    section: head?.[2] ?? null,
    parcel: head?.[3] ?? null,
    area_m2: head ? amount(head[4]) : null,
    place: head?.[5]?.trim() ?? null,
    flood: flood?.colour ?? 'unbekannt',
    protected: !nature?.colour
      ? null
      : nature.colour === 'grün'
        ? []
        : named.length
          ? named.map((m) => [m[1], m[2]].filter(Boolean).join(' '))
          : ['ohne Namen'],
    road_m: road ? amount(road[1]) * (road[2] === 'km' ? 1000 : 1) : null,
    value_eur_m2: value ? amount(value[1]) : null,
    value_use: value?.[2] ?? null,
    value_year: value?.[3] ?? null,
  };
}

// The day in Germany: a run shortly after midnight there has its own pages.
export const germanDay = (at = new Date()) =>
  at.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
const today = () => current().today ?? germanDay();
const keyOf = ({ lat, lon }) => `${lat.toFixed(6)},${lon.toFixed(6)}`;
const readJSON = (file) => {
  try {
    return JSON.parse(fs().readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

export function keptPoint(point) {
  if (!current().dir) return null;
  const kept = readJSON(join(current().dir, `${keyOf(point)}.json`));
  const age = kept && (Date.parse(today()) - Date.parse(kept.asked_at)) / 86_400_000;
  return kept && age <= POINT.reuse_days ? kept.facts : null;
}

export function keepPoint(point, facts, asked_at = today()) {
  fs().mkdirSync(current().dir, { recursive: true });
  fs().writeFileSync(
    join(current().dir, `${keyOf(point)}.json`),
    JSON.stringify({ asked_at, facts }, null, 1),
  );
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// One asker at a time, also across processes: the folder is the lock.
async function alone(job) {
  const lock = join(current().dir, 'lock');
  fs().mkdirSync(current().dir, { recursive: true });
  for (;;) {
    try {
      fs().mkdirSync(lock);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // Left behind by a run that was stopped.
      try {
        if (Date.now() - fs().statSync(lock).mtimeMs > 180_000) fs().rmdirSync(lock);
      } catch {
        // Just released by its owner.
      }
      await sleep(200);
    }
  }
  try {
    return await job();
  } finally {
    fs().rmdirSync(lock);
  }
}

const refused = (message) => Object.assign(new Error(message), { code: 'LIMIT', point: true });

export async function pointAt(point, fetcher) {
  const ask = async () => {
    const url = `https://grundradar.de/grundstueck-pruefen/punkt/${keyOf(point)}`;
    return pointFacts((await fetcher(url)).text);
  };
  if (!current().dir) return ask();
  const kept = keptPoint(point);
  if (kept) return kept;
  if (deferred) throw refused(DEFERRED);
  return alone(async () => {
    const again = keptPoint(point);
    if (again) return again;
    const file = join(current().dir, 'zaehler.json');
    const old = readJSON(file);
    const count = old?.date === today() ? old.count : 0;
    if (count >= (current().per_day ?? POINT.per_day)) throw refused(EXHAUSTED);
    const wait = (old?.last_ms ?? 0) + current().pauseMs - Date.now();
    if (wait > 0) await sleep(Math.min(wait, current().pauseMs));
    // Counted before the request: a refused or failed one was a request too.
    fs().writeFileSync(
      file,
      JSON.stringify({ date: today(), count: count + 1, last_ms: Date.now() }),
    );
    const facts = await ask();
    if (facts.parcel || facts.value_eur_m2 || facts.flood !== 'unbekannt') keepPoint(point, facts);
    return facts;
  });
}

// The zone value of a page, where it is one for homes or mixed use.
export const homeValue = (f) =>
  f.value_eur_m2 && /Wohn|Misch/.test(f.value_use ?? '')
    ? { eur_m2: f.value_eur_m2, date: f.value_year, use: f.value_use }
    : null;

export const FLOOD_NOTE = 'Hochwasserfläche HQ100 laut grundradar.de, amtlich bestätigen.';
export const sizeFits = (found, asked) => Math.abs(found - asked) <= Math.max(asked * 0.02, 5);
