import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { decodePNG, evaluateForest, legendValue, readStand } from '../src/forest.mjs';

const chunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, data, Buffer.alloc(4)]);
};
// One colour for the left half and one for the right half; null is transparent.
function png(width, height, left, right = left, filter = 0) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head.set([8, 6], 8);
  const pixel = (hex) => (hex ? [...Buffer.from(hex, 'hex'), 255] : [0, 0, 0, 0]);
  const line = Array.from({ length: width }, (_, x) => pixel(x < width / 2 ? left : right)).flat();
  const coded = filter === 1 ? line.map((v, i) => (v - (line[i - 4] ?? 0)) & 255) : line;
  const rows = Array.from({ length: height }, () => Buffer.from([filter, ...coded]));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('map pictures are decoded and colours become values', () => {
  const picture = decodePNG(png(4, 2, 'F16EB6', '9F28B0', 1));
  assert.deepEqual(picture.at(0, 1), [241, 110, 182, 255]);
  assert.deepEqual(picture.at(3, 1), [159, 40, 176, 255]);
  const stops = [
    [100, '000000'],
    [200, '6464FF'],
  ];
  assert.ok(Math.abs(legendValue([50, 50, 127, 255], stops) - 150) < 1);
  assert.equal(legendValue([0, 0, 0, 0], stops), null);
  assert.equal(legendValue([255, 0, 0, 255], stops), null);
  assert.throws(() => decodePNG(Buffer.from('<ServiceException/>')), /kein PNG/);
});

test('a parcel that is half forest counts its gaps', async () => {
  const [x, y] = [450000, 5700000];
  const ring = [
    [x, y],
    [x + 200, y],
    [x + 200, y + 100],
    [x, y + 100],
    [x, y],
  ];
  const colours = { RH95: '91D4F1', AGBD: 'F16EB6', SPECIES: 'BECD46' };
  const read = async (url) => {
    const q = new URL(url).searchParams;
    const name = Object.keys(colours).find((k) => q.get('LAYERS').includes(k));
    return png(Number(q.get('WIDTH')), Number(q.get('HEIGHT')), colours[name], null);
  };
  const stand = await readStand([ring], 33, read);
  assert.equal(stand.cells, 200);
  assert.ok(Math.abs(stand.forest_pct - 50) <= 2);
  assert.ok(Math.abs(stand.biomass_t_ha - 71) <= 3);
  assert.equal(stand.height_m, 17.5);
  assert.deepEqual(stand.species, [{ name: 'Kiefer', pct: 100 }]);

  // Only the species layer answers with an error: height and mass are still measured.
  const broken = (layer) => async (url) =>
    url.includes(layer) ? Buffer.from('<ServiceExceptionReport/>') : read(url);
  assert.deepEqual(await readStand([ring], 33, broken('SPECIES')), { ...stand, species: null });
  await assert.rejects(readStand([ring], 33, broken('RH95')), /kein PNG/);
  await assert.rejects(readStand([ring], 33, broken('AGBD')), /kein PNG/);
});

test('average forest at the usual price fails, a gift passes, and nobody fells at a loss', () => {
  const stand = { area_m2: 20000, biomass_t_ha: 150 };
  const usual = evaluateForest({ ...stand, price_eur: 12000 });
  assert.equal(usual.verdict, 'REJECT');
  assert.ok(usual.max_purchase_price_eur < 3000);
  const gift = evaluateForest({ ...stand, price_eur: usual.max_purchase_price_eur });
  assert.equal(gift.verdict, 'PASS');
  const thin = evaluateForest({ area_m2: 3000, biomass_t_ha: 60, price_eur: 1000 });
  assert.equal(thin.base.timber_eur, 0);
  const dense = evaluateForest({ ...stand, biomass_t_ha: 240, price_eur: 12000 });
  assert.ok(dense.base.profit_eur > usual.base.profit_eur);
});
