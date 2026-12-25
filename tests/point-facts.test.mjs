import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applyPoint, exactPlace, passedAtPrice, shownOffers } from '../src/market-scan.mjs';
import { diiaDetail } from '../src/market-sources.mjs';
import {
  configurePoints,
  germanDay,
  pointAt,
  pointFacts,
  pointsDeferred,
} from '../src/point-facts.mjs';
import { groundFacts, publishedValue } from '../src/plot-finder.mjs';

const section = (label, colour, said) => `<div><p>${label}</p><p>${colour}</p></div><p>${said}</p>`;
const PAGE = [
  '<p>Gemarkung Beispiel · Flur 1 · Flurstück 938<!-- --> · 2.153 m² · Musterstadt</p>',
  section('Hochwasser', 'ROT', 'Das Grundstück liegt in einer Gefahrenfläche (HQ100).'),
  section('Schutzgebiet', 'GELB', 'Lage im Gebiet: Landschaftsschutzgebiet ‚Mustertal‘.'),
  '<p>Bis zur nächsten kartierten Straße sind es vom geprüften Punkt etwa 45 m.</p>',
  '<p>Neben dem Bodenrichtwert dieser Zone (20 €/m², Mischnutzung, Stand 2026) zeigt</p>',
].join('');

test('the facts of a point page; a missing section stays unknown', () => {
  assert.deepEqual(pointFacts(PAGE), {
    district: 'Beispiel',
    section: '1',
    parcel: '938',
    area_m2: 2153,
    place: 'Musterstadt',
    flood: 'rot',
    protected: ['Landschaftsschutzgebiet Mustertal'],
    road_m: 45,
    value_eur_m2: 20,
    value_use: 'Mischnutzung',
    value_year: '2026',
  });
  const none = pointFacts('<p>Wartung</p>');
  assert.equal(none.flood, 'unbekannt');
  assert.equal(none.protected, null);
  assert.equal(none.road_m, null);
});

test('one daily limit for all askers, kept points cost nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'points-'));
  configurePoints({ dir, pauseMs: 0, today: '2030-01-01' });
  let asked = 0;
  const fetcher = async () => ({ text: (asked++, PAGE) });
  const at = (i) => ({ lat: 51 + i / 1000, lon: 11 });
  await assert.rejects(
    pointsDeferred(() => pointAt(at(0), fetcher)),
    { code: 'LIMIT' },
  );
  await Promise.all(Array.from({ length: 15 }, (_, i) => pointAt(at(i), fetcher)));
  await assert.rejects(pointAt(at(15), fetcher), /heute ausgeschöpft/);
  assert.equal(asked, 15);
  assert.equal((await pointAt(at(3), fetcher)).parcel, '938');
  // Flood ground has no building value.
  assert.equal(await publishedValue(at(3), fetcher), null);
  assert.equal(asked, 15);
  const kept = readdirSync(dir).find((f) => f.startsWith('51.000000'));
  assert.doesNotMatch(readFileSync(join(dir, kept), 'utf8'), /Gefahrenfläche/);
  // The next day counts anew; after 180 days a point is asked again.
  configurePoints({ dir, pauseMs: 0, today: '2030-07-15' });
  await pointAt(at(0), fetcher);
  assert.equal(asked, 16);
  writeFileSync(join(dir, 'zaehler.json'), '{"date":"2030-07-15","count":15}');
  await assert.rejects(pointAt(at(1), fetcher), { code: 'LIMIT' });
  configurePoints({ dir: null });
});

const offer = (over) => ({
  url: 'https://www.diia.de/?loadObjectId=1',
  title: 'Grundstück',
  text: '',
  kind: 'sonstiges',
  price_kind: 'start',
  price_eur: 5000,
  area_m2: 2160,
  status: 'nicht prüfbar',
  ...over,
});

test('flood ground never passes, a wrong size leaves the value out', () => {
  const facts = pointFacts(PAGE);
  const wet = applyPoint(
    offer({
      point_facts: facts,
      status: 'nur bis Höchstgebot',
      max_price_eur: 9000,
      kind: 'bauplatz',
      value_eur_m2: 20,
    }),
  );
  assert.equal(wet.max_price_eur, null);
  assert.equal(wet.value_eur_m2, undefined);
  assert.equal(passedAtPrice(wet), false);
  assert.match(wet.point_notes.join(' '), /wahrscheinlich gefunden.*HQ100.*Mustertal.*45 m/);

  const dry = { ...facts, flood: 'grün' };
  const fitting = applyPoint(offer({ point_facts: dry }));
  assert.equal(fitting.value_eur_m2, 20);
  assert.equal(fitting.status, 'nicht prüfbar');
  const other = applyPoint(offer({ point_facts: dry, area_m2: 500 }));
  assert.equal(other.value_eur_m2, undefined);
  assert.match(other.point_notes.join(' '), /Zweifel/);
  // An unofficial value alone never passes.
  assert.equal(
    passedAtPrice(
      offer({ status: 'nur bis Höchstgebot', max_price_eur: 9000, value_unofficial: true }),
    ),
    false,
  );
});

test('only exact places are asked; the object page pin is one', () => {
  const html =
    '<main><p>Text</p></main><a href="https://google.de/maps/?q=51.829064,11.290801&z=17">Karte</a>';
  const { map_point } = diiaDetail(html);
  assert.deepEqual(map_point, { lat: 51.829064, lon: 11.290801 });
  assert.equal(exactPlace(offer({ latitude: 51.8, longitude: 11.2 })), null);
  const lot = offer({ map_point, aftersale: '2030-01-01' });
  assert.equal(exactPlace(lot), map_point);
  assert.deepEqual(shownOffers([lot]), [lot]);
});

test('the day is the German one and side searches leave pages for the report', async () => {
  assert.equal(germanDay(new Date('2030-01-01T23:12:00Z')), '2030-01-02');
  assert.equal(germanDay(new Date('2030-07-01T21:59:00Z')), '2030-07-01');
  const dir = mkdtempSync(join(tmpdir(), 'points-'));
  const fetcher = async () => ({ text: PAGE });
  const at = (i) => ({ lat: 52 + i / 1000, lon: 11 });
  configurePoints({ dir, pauseMs: 0, today: '2030-01-01', per_day: 2 });
  await pointAt(at(0), fetcher);
  await pointAt(at(1), fetcher);
  await assert.rejects(pointAt(at(2), fetcher), { code: 'LIMIT' });
  configurePoints({ dir, pauseMs: 0, today: '2030-01-01' });
  assert.equal((await pointAt(at(2), fetcher)).parcel, '938');
  configurePoints({ dir: null });
});

test('without a point page the state services still tell about the ground', async () => {
  const square = [0, 0, 30, 0, 30, 30, 0, 30, 0, 0];
  const ring = [0, 1, 2, 3, 4].map((i) => [500000 + square[2 * i], 5700000 + square[2 * i + 1]]);
  const plot = { parcel: { rings: [ring] }, spot: [500015, 5700015] };
  // A plane that falls 30 m on 100 m towards the west; the flood service is down.
  const hill = async (url) => {
    const e = /SUBSET=E\((\d+)/.exec(url)?.[1];
    if (!e) throw new Error('Dienst nicht erreichbar');
    return { text: String((Number(e) - 499000) * 0.3) };
  };
  const facts = await groundFacts('he', plot, hill);
  assert.ok(Math.abs(facts.slope_pct - 30) < 2);
  assert.match(facts.faults.join(' '), /^Steilhang/);
  const down = async () => {
    throw new Error('Dienst nicht erreichbar');
  };
  assert.deepEqual(await groundFacts('he', plot, down), { slope_pct: null, faults: [] });
});
