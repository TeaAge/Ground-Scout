import test from 'node:test';
import assert from 'node:assert/strict';
import { toUTM } from '../src/cadastre.mjs';
import { matchZones, zoneCore, zoneList } from '../src/garden-zone-list.mjs';
import {
  findGardens,
  gardensMarkdown,
  zoneCandidate,
  zoneListPages,
} from '../src/garden-finder.mjs';
import { applyZone, comparisonOf, worthALook } from '../src/market-compare.mjs';
import { askBack } from '../src/market-scan.mjs';
import {
  berlinZones,
  brandenburgZones,
  checkZoneGarden,
  gardenKind,
  gardenNotes,
  judgeZone,
  limited,
  namedZones,
  pickZone,
  placeNames,
  readSaxonyZones,
  thuringiaZones,
  tiles,
} from '../src/zone-gardens.mjs';

const point = { lat: 50.93, lon: 11.62 };
const [x, y] = toUTM(point, 32);
const parcel = (number, district, area, name = '') => {
  const ring = [x, y, x + 20, y, x + 20, y + 30, x, y + 30, x, y].join(' ');
  return `<ave:Flurstueck gml:id="a"><ave:flurstnr>${number}</ave:flurstnr><ave:gemarkung>${district}</ave:gemarkung><ave:gemeinde>Jena</ave:gemeinde><ave:flur>Flur 9</ave:flur><ave:flaeche>${area}</ave:flaeche><ave:lagebeztxt>${name}</ave:lagebeztxt><gml:posList>${ring}</gml:posList></ave:Flurstueck>`;
};
const zone = (use, value, name) =>
  `<boris:bodenrichtwertzone fid="x"><boris:BODENRICHTWERT>${value}</boris:BODENRICHTWERT><boris:NUTZUNG_ART>${use}</boris:NUTZUNG_ART><boris:BODENRICHTWERTZONENAME>${name}</boris:BODENRICHTWERTZONENAME></boris:bodenrichtwertzone>`;
const thuringia = (parcels, value, name) => async (url) => ({
  text: url.includes('boris_wms')
    ? `<FeatureCollection>${zone('Freizeitgartenfläche (FGA)', value, name)}</FeatureCollection>`
    : parcels,
});
const jena = {
  url: 'https://example.org/jena',
  title: 'Gartengrundstück in Jena',
  text: 'Ruhiger Garten an der Eisenberger Straße.',
  state: 'th',
  location: '07749 Jena',
  latitude: point.lat,
  longitude: point.lon,
  price_eur: 9200,
  area_m2: 707,
  price_kind: 'fest',
  kind: 'garten',
};

test('a size match that contradicts the named street is dropped', async () => {
  const wrong = await checkZoneGarden(
    jena,
    thuringia(parcel('44/1', 'Ziegenhain', 707), 24, 'Ziegenhain Gärten'),
    { zones: [] },
  );
  assert.equal(wrong.zone_kind, null);
  assert.equal(wrong.list, null);
  assert.match(wrong.reasons[0], /widerspricht/);
  const right = await checkZoneGarden(
    jena,
    thuringia(parcel('1232/2', 'Jenaprießnitz', 707), 13, 'An der Eisenberger Straße'),
  );
  assert.deepEqual(right.parcels, ['Jenaprießnitz 1232/2']);
  assert.equal(right.value_m2, 13);
  assert.ok(right.share_pct >= 60);
  assert.equal(right.list, null);
});

test('a size match alone in a town says nothing, nor does a built parcel', async () => {
  const offer = { ...jena, text: 'Schöner Garten.', location: '14712 Rathenow', area_m2: 823 };
  const built = await checkZoneGarden(
    offer,
    thuringia(parcel('1', 'Rathenow', 823, 'Mühlendamm 19'), 85, 'x'),
  );
  assert.equal(built.zone_kind, null);
  const loose = await checkZoneGarden(
    offer,
    thuringia(parcel('2', 'Rathenow', 823, 'Weidenweg'), 85, 'x'),
  );
  assert.match(loose.reasons[0], /Lage unbekannt/);
});

test('a village named in the advert gives a hit to ask about', async () => {
  const offer = { ...jena, text: 'Garten in Kunitz.', price_eur: 2000 };
  const found = await checkZoneGarden(offer, thuringia(parcel('5', 'Kunitz', 707), 13, 'K'));
  assert.equal(found.list, 'Lohnt eine Rückfrage');
  const numbered = await checkZoneGarden(
    { ...offer, text: 'Flurstück 5 in Kunitz.' },
    thuringia(parcel('5', 'Kunitz', 707), 13, 'K'),
  );
  assert.equal(numbered.list, 'Zuerst ansehen');
});

test('streets and field names are read, ordinary paths are not', () => {
  assert.deepEqual(placeNames({ title: 'Garten', text: 'Zufahrt über den Feldweg.' }), []);
  assert.deepEqual(placeNames({ title: 'Am Weidenweg', text: 'Gewann Sonnenberg' }), [
    'weidenweg',
    'sonnenberg',
  ]);
});

test('uses of garden zones', () => {
  assert.equal(gardenKind('Freizeitgartenfläche (FGA)'), 'freizeit');
  assert.equal(gardenKind('SF-KGA - Sonstige Flächen - Kleingartenfläche'), 'kleingarten');
  assert.equal(gardenKind('S-WO - Sonderbaufläche - Wochenendhäuser'), 'wochenend');
  assert.equal(gardenKind('Sondergebiet für Erholung (SE)'), 'erholung');
  assert.equal(gardenKind('allgemeines Wohngebiet (WA)'), null);
});

const card = (value, name, use, extra = '') =>
  `Bodenrichtwertanzeige <p>Bodenrichtwert ${value} €/m²</p> Stichtag 01.01.2026 Zonenname ${name} Zonennummer 1 Art der Nutzung ${use} Ergänzung zur Art ${extra}`;

test('Brandenburg zones over the same ground: waterfront plots and farmland apart', async () => {
  const answer = [
    card(95, 'W', 'Wohnbaufläche (W)'),
    card(180, 'W UG', 'Wohnbaufläche (W)', 'UG - Ufergrundstück'),
    card(85, 'SE UG', 'Sondergebiet für Erholung (SE)', 'UG - Ufergrundstück'),
    card('1,4', 'Acker', 'Acker (A)'),
  ].join(' ');
  const zones = await brandenburgZones(point, async () => ({ text: answer }));
  assert.equal(zones.length, 4);
  assert.deepEqual(pickZone(zones, 'Garten'), { unclear: true });
  assert.equal(pickZone(zones, 'Ufergrundstück mit Steg').unclear, true);
  const garden = { eur_m2: 6, use: 'Kleingartenfläche (KGA)' };
  assert.equal(pickZone([garden, { eur_m2: 1, use: 'Grünland (GR)' }]).zone.eur_m2, 6);
  assert.deepEqual(pickZone([garden, { eur_m2: 8, use: 'Kleingartenfläche (KGA)' }]), {
    unclear: true,
  });
});

test('readers of the other states', async () => {
  const th = await thuringiaZones(point, async (url) => {
    assert.match(url, /BODENRICHTWERTZONE_aktuell/);
    return { text: `<FeatureCollection>${zone('FGA', 24, 'A')}</FeatureCollection>` };
  });
  assert.equal(th[0].eur_m2, 24);
  const square = (d) => ({
    type: 'Polygon',
    coordinates: [
      [
        [13 + d, 52],
        [13.1 + d, 52],
        [13.1 + d, 52.1],
        [13 + d, 52.1],
        [13 + d, 52],
      ],
    ],
  });
  const be = await berlinZones({ lat: 52.05, lon: 13.05 }, async () => ({
    text: JSON.stringify({
      features: [0, 1].map((d) => ({ geometry: square(d), properties: { brw: 40 + d } })),
    }),
  }));
  assert.deepEqual(
    be.map((z) => z.eur_m2),
    [40],
  );
  const sn = `Feature 1:\n BODENRICHTWERT_TEXT = '6,50'\n BEMERKUNGEN = 'Gilt nicht für Gärten am See.'\nFeature 2:\n BODENRICHTWERT_TEXT = '1,50'\n`;
  assert.deepEqual(
    readSaxonyZones(sn, 'sonstige').map((z) => [z.eur_m2, z.kind]),
    [
      [6.5, 'freizeit'],
      [1.5, 'sonstige'],
    ],
  );
  assert.equal(tiles([0, 0], 10).length, 10);
});

test('allotments, unnamed zones and recreation land get no highest price', () => {
  const offer = { price_eur: 1000, area_m2: 500 };
  for (const kind of ['kleingarten', 'sonstige', 'erholung']) {
    const got = judgeZone({ offer, zone: { kind, eur_m2: 20 }, sure: true });
    assert.equal(got.max_price_eur, null);
    assert.notEqual(got.list, 'Zuerst ansehen');
  }
  const notes = gardenNotes({ title: 'Garten', text: 'verpachtet, mit Laube', age_days: 200 });
  assert.equal(notes.length, 4);
});

test('market report: a zone is a yardstick, never a pass', () => {
  const offer = { ...jena, price_eur: 2000, eur_m2: 2.8 };
  applyZone(offer, { zone_kind: 'freizeit', value_m2: 13, sure: true, reasons: [] }, '2026-12-25');
  offer.compare = comparisonOf(offer);
  assert.equal(offer.status, 'nicht prüfbar');
  assert.equal(offer.max_price_eur, null);
  assert.ok(worthALook(offer));
  const unsure = { ...jena, price_eur: 2000 };
  applyZone(unsure, { zone_kind: 'freizeit', value_m2: 13, sure: false, reasons: [] }, 'x');
  assert.equal(askBack([unsure]).length, 1);
  assert.equal(askBack([{ ...unsure, zone_kind: 'kleingarten' }]).length, 0);
});

test('the garden run takes market offers, skips the classified site and keeps the limits', async () => {
  const offer = { ...jena, text: 'Flurstück 5.', price_eur: 2000 };
  const asked = [];
  const answer = thuringia(parcel('5', 'Kunitz', 707), 13, 'K');
  const found = await findGardens({
    offers: [offer],
    states: ['th'],
    classified: false,
    pauseMs: 0,
    fetcher: async (url, options) => {
      asked.push(url);
      return url.includes('immobilo') ? { text: '<html></html>' } : answer(url, options);
    },
  });
  assert.equal(found.zones[0].list, 'Zuerst ansehen');
  assert.ok(asked.every((url) => !url.includes('kleinanzeigen')));
  assert.match(gardensMarkdown(found), /\| TH \| 1 \| 1 \| 1 \|/);
  assert.ok(zoneCandidate(offer, 30000));
  assert.equal(zoneListPages(['th', 'be']).length, 4);
  const saxony = limited(async () => ({ text: '' }), { per_host: 1, saxony: 2 });
  await saxony('https://geodienste.sachsen.de/a');
  await saxony('https://www.landesvermessung.sachsen.de/b');
  await assert.rejects(saxony('https://geodienste.sachsen.de/c'), /Grenze/);
});

const listed = (kind, eur_m2, name, district = '', town = 'Jena') => ({
  kind,
  eur_m2,
  name,
  district,
  town,
});
const none = async () => ({ text: '' });

test('the stored list matches the Jena street without any request: full value, no notice', async () => {
  const asked = [];
  const fetcher = async (url) => (asked.push(url), { text: '' });
  const got = await checkZoneGarden({ ...jena, latitude: null }, fetcher);
  assert.equal(got.by, 'name');
  assert.equal(got.value_m2, 13);
  assert.equal(got.share_pct, 100);
  assert.equal(got.list, null);
  assert.equal(got.max_price_eur, null);
  assert.match(got.reasons.join(' '), /Über den Namen zugeordnet/);
  assert.equal(asked.length, 0);
  assert.ok(zoneList.th.zones.length > 2000 && zoneList.br.zones.length > 500);
});

test('names: span, village, town only; a question below 60 % of the lowest value', async () => {
  const zones = [
    listed('freizeit', 10, 'Gartenanlage Sonnenberg FGA', 'Kunitz'),
    listed('freizeit', 20, 'Sonnenberg', 'Kunitz'),
    listed('erholung', 40, 'Waldsiedlung SE', 'Maua'),
  ];
  const offer = { ...jena, latitude: null, price_eur: 2000, text: 'Gewann Sonnenberg' };
  const span = await checkZoneGarden(offer, none, { zones });
  assert.deepEqual([span.by, span.range, span.value_m2], ['name', [10, 20], 10]);
  assert.equal(span.list, 'Lohnt eine Rückfrage');
  const village = await checkZoneGarden({ ...offer, text: 'In Maua.' }, none, { zones });
  assert.deepEqual([village.by, village.zone_kind, village.list], ['village', 'erholung', null]);
  const town = await checkZoneGarden({ ...offer, text: 'Garten.' }, none, { zones });
  assert.deepEqual(
    [town.by, town.zone_kind, town.list, town.range],
    ['town', null, null, [10, 40]],
  );
  assert.match(town.reasons.at(-1), /nur Orientierung/);
  assert.equal(namedZones({ ...offer, location: '12345 Anderswo' }, zones), null);
});

test('zone names lose the words for the kind; the town itself is no name', () => {
  assert.equal(zoneCore('Höhenland_SF_FGA'), 'Höhenland');
  assert.equal(zoneCore('Kleingartenanlage Am Weinberg'), 'Am Weinberg');
  const zones = [listed('freizeit', 5, 'Jena SF FGA', 'Jena')];
  assert.equal(matchZones({ ...jena, text: 'Garten in Jena' }, [], zones).basis, 'town');
});

test('the name of a town made of two villages names neither', () => {
  const zones = [listed('erholung', 13, 'x', 'Dornburg', 'Dornburg-Camburg')];
  const offer = { ...jena, location: '07774 Dornburg-Camburg', text: 'Garten in Dornburg-Camburg' };
  assert.equal(matchZones(offer, [], zones).basis, 'town');
  assert.equal(matchZones({ ...offer, text: 'Garten in Dornburg' }, [], zones).basis, 'village');
});

test('a derelict hut costs its removal before the price counts as cheap', () => {
  const offer = { title: 'Garten', text: 'Schöner Garten', price_eur: 9500, area_m2: 1600 };
  const zone = { kind: 'freizeit', eur_m2: 13 };
  const plain = judgeZone({ offer, zone, sure: true });
  const ruin = judgeZone({
    offer: { ...offer, text: 'Ein Bungalow ist verfallen und müsste zurückgebaut werden.' },
    zone,
    sure: true,
  });
  assert.equal(plain.share_pct, 46);
  assert.equal(plain.list, 'Zuerst ansehen');
  assert.equal(ruin.share_pct, 67);
  assert.equal(ruin.list, null);
  assert.equal(ruin.max_price_eur, Math.max(0, plain.max_price_eur - 4500));
  assert.match(ruin.reasons[0], /4\.500\s€ für Rückbau/);
});

test('a general rest of a street name is no partial match', () => {
  const offer = { ...jena, text: 'Garten am Ziegenhainer Oberweg.' };
  assert.deepEqual(placeNames(offer), ['ziegenhaineroberweg']);
  const zones = [listed('freizeit', 17, 'Ammerbacher Oberweg', 'Ammerbach')];
  assert.equal(matchZones(offer, placeNames(offer), zones).basis, 'town');
});

test('the value of an allotment zone is not called a leisure garden', async () => {
  const zones = [
    listed('freizeit', 5, 'An der Schindgasse', 'Kunitz'),
    listed('kleingarten', 3, 'KGA Am Hang', 'Kunitz'),
  ];
  const offer = { ...jena, latitude: null, price_eur: 2000 };
  const mixed = await checkZoneGarden({ ...offer, text: 'In Kunitz.' }, none, { zones });
  assert.deepEqual([mixed.zone_kind, mixed.value_m2], ['freizeit', 5]);
  const said = { ...offer, text: 'Kleingarten in Kunitz.' };
  const allotment = await checkZoneGarden(said, none, { zones });
  assert.deepEqual([allotment.zone_kind, allotment.value_m2], ['kleingarten', 3]);
});

test('towns of one name keep their qualifier', () => {
  const zones = [
    listed('freizeit', 5, 'a', 'x', 'Herzberg (Elster)'),
    listed('freizeit', 9, 'b', 'y', 'Herzberg (Mark)'),
  ];
  const at = (location, district) =>
    matchZones({ state: 'br', title: 'Garten', text: '', location, district }, [], zones);
  assert.equal(at('04916 Herzberg (Elster)').town, 'Herzberg (Elster)');
  assert.equal(at('04916 Herzberg'), null);
  assert.equal(at('04916 Herzberg', '12062').town, 'Herzberg (Elster)');
});
