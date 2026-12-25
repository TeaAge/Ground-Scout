import assert from 'node:assert/strict';
import test from 'node:test';
import { noticeParcels } from '../src/appraisals.mjs';
import { fitsPage, indexCopies, landPages } from '../src/court-index.mjs';
import { mergeOffers } from '../src/market-scan.mjs';

const at = (slug, id) => `https://www.zvnow.de/zwangsversteigerungen/${slug}.${id}`;
const FIELD = at('land-und-forstwirtschaft-am-weg-12345-musterdorf', 'a1');
const OTHER = at('ackerland-12345-musterdorf', 'a2');
const HOME = at('einfamilienhaus-am-weg-3-12345-musterdorf', 'a3');
const INDEX = [FIELD, OTHER, HOME].map((u) => `<url><loc>${u}</loc></url>`).join('');

const page = (number, value, size) =>
  `<html><body><h2>Bestandsverzeichnis</h2> Musterdorf, Flur 2, Flurstück 7 ${size} m²
  <h2>Zusammenfassung</h2> Verkehrswert ${value} € Amtsgericht Amtsgericht Musterstadt
  Aktenzeichen ${number} Termin 2/9/2027 </body></html>`;
const lot = {
  source: 'zvg-pilot',
  url: 'https://www.zvg-pilot.de/objekt/0003K0021-2026-amtsgericht-musterstadt-am-see',
  title: 'Landwirtschaftsfläche',
  location: '12345 Musterdorf',
  postcode: '12345',
  state: 'th',
  price_eur: 4000,
  price_kind: 'verkehrswert',
  area_m2: null,
  deadline: '2027-02-09',
  kind: 'acker',
};

test('the index of pages leaves out homes', () => {
  assert.deepEqual(landPages(INDEX).get('12345'), [FIELD, OTHER]);
});

test('a lot without a size finds its own page by file number and is merged with it', async () => {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    if (url.endsWith('sitemap.xml')) return { text: INDEX };
    return {
      text:
        url === FIELD
          ? page('3 K 21/2026', '4.000', '8.123')
          : page('3 K 9/2026', '4.000', '1.000'),
    };
  };
  const pages = {};
  const run = (offers) =>
    indexCopies(offers, {
      budget_eur: 25000,
      today: '2026-12-25',
      pages,
      fetcher,
      pauseMs: 0,
      errors: [],
    });
  const rows = await run([lot]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].area_m2, 8123);
  assert.ok(!asked.includes(HOME));
  const [merged, ...rest] = mergeOffers([{ ...lot }, ...rows]);
  assert.equal(rest.length, 0);
  assert.equal(merged.area_m2, 8123);
  assert.deepEqual(merged.also, [FIELD]);
  // Pages read once are not asked again, and a lot with a size needs none.
  const before = asked.length;
  await run([lot]);
  assert.equal(asked.length, before + 1);
  assert.deepEqual(await run([{ ...lot, area_m2: 500 }]), []);
  // An advert without a file number goes by its value; two equal values name no lot.
  const advert = { ...lot, source: 'sueddeutsche', url: 'https://example.org/1' };
  assert.deepEqual(await run([advert]), []);
});

test('a missing department still names the same case, another number does not', () => {
  const said = (file_number) => ({ notice: { file_number } });
  assert.equal(fitsPage(lot, said('K 21/2026')), true);
  assert.equal(fitsPage(lot, said('5K21/2026')), false);
  assert.equal(fitsPage(lot, said('3K22/2026')), false);
  assert.equal(fitsPage(lot, {}), false);
});

test("the court's notice gives parcels and sizes, or nothing", () => {
  const said = `Gemarkung Musterdorf, Flur 001 Flurstück 53/1, Gebäude- und Freifläche, Am Weg,
    Größe: 329 m² Flurstück 53/2, Landwirtschaftsfläche, Größe: 1.191 m² Objektbeschreibung: 99 m²`;
  assert.deepEqual(noticeParcels(said), [
    { number: '53/1', district: 'Musterdorf', section: '1', use: 'Freifläche', area_m2: 329 },
    {
      number: '53/2',
      district: 'Musterdorf',
      section: '1',
      use: 'Landwirtschaftsfläche',
      area_m2: 1191,
    },
  ]);
  const hectares = 'Flst. 1533: Waldfläche in ebener Lage; 0,3000 ha. Flst. 1534: Wald; 0,7700 ha.';
  assert.equal(
    noticeParcels(hectares).reduce((sum, p) => sum + p.area_m2, 0),
    10700,
  );
  assert.equal(noticeParcels('Flurstück 7, Waldfläche. Flurstück 8, Größe: 500 m²'), null);
  assert.equal(noticeParcels('1/8 Miteigentumsanteil an Flurstück 7, Größe: 500 m²'), null);
  assert.equal(noticeParcels(''), null);
  // Ares, spaced thousands and lots with values of their own are not summed up.
  assert.equal(noticeParcels('Flurstück 7, Größe: 23 a 45 m²'), null);
  assert.equal(noticeParcels('Flurstück 7, Größe: 12 345 m²'), null);
  const two = `Flurstück 7, 500 m² Verkehrswert: 9.000 €
    Flurstück 8, 20.000 m² Verkehrswert: 21.000 €`;
  assert.equal(noticeParcels(two), null);
});
