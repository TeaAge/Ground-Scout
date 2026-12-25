import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cadastreLot,
  centre,
  closedNote,
  describeLot,
  lotParcels,
  lotPoint,
  protectedAreas,
  readParcels,
  fromUTM,
  parcelsURL,
  toUTM,
  toUTM33,
} from '../src/cadastre.mjs';

const origin = toUTM33({ lat: 52.74, lon: 13.4 });
const parcel = (number, area, use, [x, y, w, h]) => {
  const [e, n] = [origin[0] + x, origin[1] + y];
  const ring = [e, n, e + w, n, e + w, n + h, e, n + h, e, n].join(' ');
  return `<Flurstueck gml:id="x"><gemarkung>Dorf</gemarkung><flur>003</flur><flstnrzae>${number}</flstnrzae><geometrie><gml:posList>${ring}</gml:posList>
</geometrie><flaeche>${area}.0</flaeche><tntxt>${use}</tntxt></Flurstueck>`;
};
const map = (...parts) => `<FeatureCollection>${parts.join('')}</FeatureCollection>`;
const field = parcel(144, 10000, 'Ackerland;8000|Wald;2000', [0, 0, 100, 100]);
const next = parcel(145, 10000, 'Ackerland;10000', [100, 0, 100, 100]);
const track = parcel(146, 500, 'Weg;500', [0, -5, 100, 5]);
const farTrack = parcel(147, 500, 'Weg;500', [0, -50, 100, 5]);

test('coordinates match the official grid', () => {
  const [x, y] = toUTM33({ lat: 53.951651686311, lon: 11.645130919472 });
  assert.ok(Math.abs(x - 279874) < 2 && Math.abs(y - 5983356) < 2);
});

test('a lot is found by number and area, and an uncertain match says nothing', () => {
  const parcels = readParcels(map(field, next, track));
  assert.equal(
    lotParcels(parcels, { area_m2: 10000, description: 'Flurstück 144' })[0].number,
    '144',
  );
  // Two parcels have this area and the catalogue names none.
  assert.deepEqual(lotParcels(parcels, { area_m2: 10000 }), []);
  assert.deepEqual(lotParcels(parcels, { area_m2: 7777, description: 'Flurstück 144' }), []);
  const other = { area_m2: 500, description: 'Flurstück 999' };
  assert.deepEqual(lotParcels(parcels, other), []);
  assert.deepEqual(
    lotParcels(parcels, { area_m2: 20000 }).map((p) => p.number),
    ['144', '145'],
  );
});

test('missing access and forest are noticed', async () => {
  const lot = { lat: 52.74, lon: 13.4, area_m2: 10000, description: 'Flurstück 144' };
  const look = (...parts) => cadastreLot(lot, 'br', async () => ({ text: map(...parts) }));
  const locked = await look(field, next, farTrack);
  assert.equal(locked.road_access, false);
  assert.equal(locked.forest_pct, 20);
  assert.deepEqual(
    locked.neighbours.map((p) => p.number),
    ['145'],
  );
  assert.equal((await look(field, next, track)).road_access, true);
  // Thuringia writes the same use without the letter ß.
  const street = parcel(146, 500, 'Strassenverkehr;500', [0, -5, 100, 5]);
  assert.equal((await look(field, next, street)).road_access, true);
  const [thuringian] = readParcels(
    map(
      '<ave:Flurstueck gml:id="x"><ave:flur>Flur 1</ave:flur><ave:flurstnr>29/1</ave:flurstnr></ave:Flurstueck>',
    ),
  );
  assert.deepEqual([thuringian.number, thuringian.section], ['29/1', '1']);
  const point = lotPoint(locked.parcels, 'br');
  const [x, y] = toUTM33(point);
  const middle = centre(locked.parcels);
  assert.ok(Math.hypot(x - middle[0], y - middle[1]) < 0.01);
  await assert.rejects(cadastreLot(lot, 'br', async () => ({ text: 'Wartung' })));
  assert.equal(await cadastreLot(lot, 'by', null), null);
});

test('protected areas are listed and a broken answer is no all-clear', async () => {
  const hit = async (url) => ({
    text: /LAYERS=lsg/.test(url) ? "Layer 'lsg'\n Feature 896:" : 'Search returned no results.',
  });
  assert.deepEqual(await protectedAreas(origin, hit), ['Landschaftsschutzgebiet']);
  await assert.rejects(protectedAreas(origin, async () => ({ text: '<ServiceExceptionReport/>' })));
});

test('Thuringia uses its own grid zone and the way back is exact', () => {
  const point = { lat: 50.49, lon: 11.7 };
  assert.match(decodeURIComponent(parcelsURL('th', toUTM(point, 32))), /EPSG::25832/);
  for (const zone of [32, 33]) {
    const back = fromUTM(toUTM(point, zone), zone);
    assert.ok(Math.abs(back.lat - point.lat) < 1e-7 && Math.abs(back.lon - point.lon) < 1e-7);
  }
});

test('The INSPIRE parcels of Hesse give number and size; road and forest stay unknown', () => {
  const xml = `<wfs:FeatureCollection><cp:CadastralParcel gml:id="a"><cp:areaValue uom="m2">385.0</cp:areaValue><gml:posList>0 0 20 0 20 19.25 0 0</gml:posList><cp:label>30/2</cp:label><cp:nationalCadastralReference>060464005000300002__</cp:nationalCadastralReference></cp:CadastralParcel></wfs:FeatureCollection>`;
  const [parcel] = readParcels(xml);
  assert.deepEqual(
    [parcel.number, parcel.district, parcel.section, parcel.area_m2, parcel.rings[0].length],
    ['30/2', 'Gemarkung 0464', '5', 385, 4],
  );
  const land = describeLot([parcel], [parcel]);
  assert.deepEqual([land.road_access, land.forest_pct], [null, null]);
  assert.match(parcelsURL('he', [500000, 5600000]), /inspire-hessen\.de.*CadastralParcel/);
  assert.equal(
    closedNote({ code: 'BLOCKED' }, 'Kataster', 'ni'),
    'Kataster in Niedersachsen nicht abrufbar (Dienst sperrt automatische Abrufe).',
  );
  assert.equal(closedNote(new Error('x'), 'Kataster', 'ni'), null);
});
