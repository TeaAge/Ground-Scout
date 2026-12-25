import test from 'node:test';
import assert from 'node:assert/strict';
import { bidWithin, premiumPct } from '../src/auction-land.mjs';
import { saysBuildable, statedParcels } from '../src/auction-parcels.mjs';
import { portalCards } from '../src/live-offers.mjs';
import { finishOffers } from '../src/market-scan.mjs';
import { euro, freeArea } from '../src/market-sources.mjs';

test('denials and neighbours do not make ground buildable', () => {
  for (const text of [
    'Zur Bebaubarkeit liegen keine Angaben vor.',
    'Es handelt sich nicht um ein ausgewiesenes Baugrundstück.',
    'Bauland ist es nicht.',
    'Angrenzend an ein Baugrundstück liegende Splitterfläche.',
  ])
    assert.equal(saysBuildable({ title: 'Grundstück', text }), false, text);
  assert.equal(saysBuildable({ title: 'Grundstück', text: 'Bauland, nicht erschlossen.' }), true);
});

test('the premium follows the bid, not the total', () => {
  for (const net of [7300, 21000, 22500, 23000, 60000, 107000]) {
    const bid = bidWithin(net);
    assert.ok(bid * (1 + premiumPct(bid) / 100) <= net + 0.01, String(net));
  }
  assert.equal(Math.round(bidWithin(23000)), Math.round(23000 / 1.119));
});

test('a Flur never takes the number of the next one', () => {
  const list = (text) => statedParcels({ title: '', text }).map((p) => `${p.section} ${p.number}`);
  assert.deepEqual(list('Gemarkung Nochten Flur 1, Flurstück 10, Flur 2, Flurstück 11'), [
    '1 10',
    '2 11',
  ]);
  assert.deepEqual(list('Gemarkung Nochten Flurstück 10 Flur 1, Flurstück 11 Flur 2'), [
    '1 10',
    '2 11',
  ]);
});

test('grouped digits are one number', () => {
  assert.equal(euro('1 200 €'), 1200);
  assert.equal(euro('1\u00a0200 €'), 1200);
  assert.equal(freeArea('Grundstück mit 1 200 m²'), 1200);
  assert.equal(freeArea('Flurstück 12 800 m²'), 800);
  const card = (space) =>
    portalCards(
      `<div class="js-serp-item"><button class="js-bookmark-btn" data-url="/x" data-space="${space}" data-price="7500 €"></button></div>`,
    )[0].area_m2;
  assert.equal(card('165,568'), 165568);
  assert.equal(card('82,5'), 82.5);
});

test('a price per plot beside a larger total leaves the size unsure', () => {
  const [o] = finishOffers([
    {
      url: 'u',
      source: 'sueddeutsche',
      title: 'Baugrundstück',
      text: '2 Baugrundstücke, ca. 800m² und ca. 850m². Festpreis/Grundstück 25.000€.',
      kind: 'bauplatz',
      price_kind: 'fest',
      price_eur: 25000,
      area_m2: 1600,
      status: 'nicht prüfbar',
      reasons: [],
    },
  ]);
  assert.equal(o.area_unsure, true);
});

test('a court value far below any land price marks the size as doubtful', () => {
  const lot = (area_m2, price_kind = 'verkehrswert') => ({
    source: 'zvg-pilot',
    title: 'Landwirtschaftlich genutztes Grundstück (Grünland)',
    text: '',
    location: '03149 Wiesengrund',
    price_eur: 1500,
    price_kind,
    area_m2,
    kind: 'gruen',
  });
  const [odd, fine, start] = finishOffers([lot(31_422), lot(2_039), lot(31_422, 'start')]);
  assert.equal(odd.area_unsure, true);
  assert.equal(odd.area_odd, true);
  assert.equal(fine.area_unsure, undefined);
  assert.equal(start.area_odd, undefined);
});
