import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readVillage,
  villageMatch,
  villageOf,
  villageParcels,
  villageTiles,
  villageURL,
} from '../src/village-parcels.mjs';

const LIST = {
  date: '2026-01-01',
  th: {
    bau: [
      ['Bergstadt', '16069', '', 9, 12, 15],
      ['Bergstadt', '16069', 'Bergstadt', 12, 12, 12],
      ['Bergstadt', '16069', 'Tannrod', 15, 15, 15],
      ['Bergstadt', '16069', 'Tannrod am Hang', 9, 9, 9],
      ['Einzeldorf', '16070', '', 20, 20, 20],
      ['Einzeldorf', '16070', 'Einzeldorf', 20, 20, 20],
    ],
  },
};
const offer = (more) => ({
  state: 'th',
  title: 'Unbebautes Grundstück',
  text: '',
  location: '98666 Bergstadt',
  area_m2: 540,
  ...more,
});

test('the village is the one the advert names', () => {
  const of = (more) => villageOf(offer(more), LIST)?.village;
  assert.equal(of({ title: 'Grundstück in Bergstadt OT Tannrod' }), 'Tannrod');
  assert.equal(of({ title: 'Baulücke in Tannrod am Hang' }), 'Tannrod am Hang');
  // Several villages and none named: no guess.
  assert.equal(of({}), undefined);
  assert.equal(of({ location: '98667 Einzeldorf' }), 'Einzeldorf');
  assert.equal(of({ state: 'sn', title: 'Tannrod' }), undefined);
});

test('the query names the village and its municipality', () => {
  const url = new URL(villageURL({ town: 'Bergstadt', village: 'Tannrod' }, '2026-01-01'));
  const rule = url.searchParams.get('FILTER');
  assert.match(rule, /boris:GEMARKUNGSNAME<\/fes:ValueReference><fes:Literal>Tannrod</);
  assert.match(rule, /Bergstadt/);
});

const zone = (use, list) =>
  `<wfs:member><boris:NUTZUNGSART>${use}</boris:NUTZUNGSART><gml:posList>${list}</gml:posList></wfs:member>`;

test('only zones for homes count, and a town is too large to read', () => {
  const boxes = readVillage(
    `<wfs:FeatureCollection>${zone('MI', '100 200 900 200 900 700')}${zone('SE', '9000 9000 9100 9100')}`,
  );
  assert.deepEqual(boxes, [
    [
      [100, 900],
      [200, 700],
    ],
  ]);
  assert.deepEqual(villageTiles(boxes), [[600, 700]]);
  assert.equal(
    villageTiles([
      [
        [0, 5000],
        [0, 5000],
      ],
    ]),
    null,
  );
  assert.equal(villageTiles([]), null);
  assert.throws(() => readVillage('<html>'), /nicht lesbar/);
});

const parcel = (number, area_m2, x, use = 'Wohnbauflaeche') => ({
  number,
  area_m2,
  section: '0',
  district: 'Tannrod',
  name: 'Gartenweg',
  uses: [{ use, area_m2 }],
  rings: [
    [
      [x, 10],
      [x + 10, 10],
      [x + 10, 20],
      [x, 20],
      [x, 10],
    ],
  ],
});
const numbers = (parcels, more) =>
  villageMatch(
    {
      parcels,
      boxes: [
        [
          [0, 500],
          [0, 500],
        ],
      ],
    },
    offer(more),
  ).map((list) => list.map((p) => p.number).join('+'));

test('a parcel of the exact size inside the village', () => {
  const list = [
    parcel('12', 540, 50),
    parcel('13', 541, 80),
    parcel('14', 540, 120, 'Strassenverkehr'),
    parcel('15', 540, 5000),
  ];
  assert.deepEqual(numbers(list), ['12']);
});

test('two pieces of one old parcel go before neighbours that happen to add up', () => {
  const list = [
    parcel('146/3', 503, 50),
    parcel('146/1', 37, 90),
    parcel('20', 300, 200),
    parcel('21', 240, 210),
    parcel('12', 540, 300),
  ];
  const two = { text: 'Das Grundstück besteht aus zwei Flurstücken.' };
  assert.deepEqual(numbers(list, two), ['146/3+146/1']);
  assert.deepEqual(numbers(list.slice(2), two), ['20+21']);
});

test('without its municipality only the village near the point counts', async () => {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    return {
      text: url.includes('boris_wfs')
        ? `<wfs:FeatureCollection>${zone('MI', '600000 5600000 600500 5600400')}${zone('MI', '700000 5600000 700500 5600400')}`
        : '<wfs:FeatureCollection></wfs:FeatureCollection>',
    };
  };
  const there = await villageParcels({ village: 'Tannrod' }, fetcher, [601000, 5601000]);
  assert.equal(there.boxes.length, 1);
  assert.equal(asked.length, 2);
  assert.doesNotMatch(new URL(asked[0]).searchParams.get('FILTER'), /GEMEINDENAME/);
  // Asked for once per run.
  await villageParcels({ village: 'Tannrod' }, fetcher, [601000, 5601000]);
  assert.equal(asked.length, 2);
});
