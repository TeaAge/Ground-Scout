import { configurePoints } from '../src/point-facts.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { saxonyZones } from '../src/auction-land.mjs';
import { readParcels } from '../src/cadastre.mjs';
import {
  wetArea,
  buildingValue,
  checkPlots,
  exactSize,
  findParcels,
  findPlots,
  floodAt,
  hesseValue,
  housesOnBoundary,
  judgePlot,
  otherPlace,
  likelyParcels,
  markNew,
  parcelSlope,
  plotFinderPages,
  plotsMarkdown,
  portalPages,
  publishedValue,
  roadAt,
  roadless,
  saleFaults,
  samePlots,
  fallAlong,
  slopeOf,
  thuringiaValue,
  widthOf,
  wrongParcel,
  zonedFor,
} from '../src/plot-finder.mjs';
import { portalCards } from '../src/live-offers.mjs';

const answer = (text) => async () => ({ text });
const parcel = (number, name = 'Neuer Weg', extra = {}) => ({
  number,
  district: 'Musterdorf',
  section: '1',
  area_m2: 919,
  name,
  uses: [],
  rings: [
    [
      [500000, 5600000],
      [500030, 5600000],
      [500030, 5600030],
      [500000, 5600030],
      [500000, 5600000],
    ],
  ],
  ...extra,
});
const offer = (extra = {}) => ({
  url: 'https://example.org/1',
  title: 'Baugrundstück in Musterdorf',
  text: 'Verkauf gegen Gebot.',
  price_eur: 20000,
  area_m2: 919,
  location: '35000 Musterdorf',
  state: 'he',
  latitude: 50.5,
  longitude: 9,
  unavailable: null,
  ...extra,
});
const match = (eur_m2, extra = {}) => ({
  parcel: parcel('120/1'),
  value: { eur_m2, use: 'Mischgebiet', date: '01.01.2026' },
  slope_pct: 5,
  flood: [],
  ...extra,
});

// No page count and no kept points here.
configurePoints({ dir: null });

test('Hesse: only land ready for building counts, the lowest zone wins', async () => {
  const zone = (brw, kind) =>
    `  Feature 1: \n    BRW = '${brw} EUR/m²'\n    ENTW_KLART = '${kind}'\n    STAG = '01.01.2026'\n    NUTA_KLART = 'Mischgebiet'\n`;
  const read = (text) => hesseValue([500000, 5600000], answer(text));
  assert.equal((await read(zone(90, 'Baureifes Land') + zone(80, 'Baureifes Land'))).eur_m2, 80);
  assert.equal(await read(zone(5, 'Flächen der Land- oder Forstwirtschaft')), null);
});

test('Thuringia: the zone is read from XML', async () => {
  const text =
    '<boris:bodenrichtwertzone gml:id="a"><boris:BODENRICHTWERT>13</boris:BODENRICHTWERT><boris:STICHTAG>2026-01-01</boris:STICHTAG><boris:ENTWICKLUNGSZUSTAND>Baureifes Land</boris:ENTWICKLUNGSZUSTAND><boris:NUTZUNG_ART>Wohnbaufläche</boris:NUTZUNG_ART></boris:bodenrichtwertzone>';
  assert.equal((await thuringiaValue([600000, 5600000], answer(text))).eur_m2, 13);
});

test('a published value counts only for homes and mixed use', async () => {
  const page = (use) =>
    answer(`Bodenrichtwert dieser Zone (<b>9</b> €/m², ${use}, Stand 2026) zeigt`);
  const point = { lat: 51, lon: 12 };
  assert.deepEqual(await publishedValue(point, page('Mischnutzung')), {
    eur_m2: 9,
    date: '2026',
    use: 'Mischnutzung',
  });
  assert.equal(await publishedValue(point, page('Sonstige Nutzung')), null);
});

test('slope comes from a plane through the heights', async () => {
  const grid = [0, 10, 20].flatMap((x) => [0, 10, 20].map((y) => [x, y, 100 + x * 0.3]));
  assert.equal(slopeOf(grid), 30);
  assert.equal(slopeOf(grid.slice(0, 3)), null);
  const flat = await parcelSlope('sn', parcel('1'), answer('HOEHE DHHN: 303,97'));
  assert.equal(flat, 0);
  assert.equal(await parcelSlope('br', parcel('1'), answer('')), null);
});

test('flood maps: names of the hits, and an unreadable answer is an error', async () => {
  const hit = JSON.stringify({ results: [{ layerName: 'HQ100', attributes: { Klasse: '1' } }] });
  assert.deepEqual(await floodAt('sn', [1, 2], answer(hit)), ['HQ100']);
  assert.deepEqual(await floodAt('sn', [1, 2], answer('{"results":[]}')), []);
  assert.equal(await floodAt('ni', [1, 2], answer('')), null);
  await assert.rejects(floodAt('sn', [1, 2], answer('{"error":{}}')));
  // Hesse: a small river missing from the hazard map still counts when it is fixed by decree.
  const asked = [];
  const hesse = async (url) => {
    asked.push(url);
    const results = url.includes('/hwrm/hwrm/')
      ? [{ layerName: 'ÜG festgesetzt (nachrichtlich)', attributes: { OBJECTID: '2984' } }]
      : [];
    return { text: JSON.stringify({ results }) };
  };
  assert.match((await floodAt('he', [1, 2], hesse))[0], /Bauen verboten/);
  assert.equal(asked.length, 2);
});

test('the advert picks the parcel: number, street, village, then land without a house', () => {
  const list = [
    parcel('16', 'Dorfstraße 4'),
    parcel('17', 'Lindenweg'),
    parcel('18', 'Dorfstraße', { district: 'Nachbarort' }),
  ];
  const pick = (said) => likelyParcels(list, said).map((p) => p.number);
  assert.deepEqual(pick('Bauplatz, Fl. Nr. 16'), ['16']);
  assert.deepEqual(pick('Bauplatz am Lindenweg'), ['17']);
  assert.deepEqual(pick('Bauplatz in Nachbarort'), ['18']);
  assert.deepEqual(pick('Bauplatz'), ['17', '18']);
  assert.equal(exactSize(919), true);
  assert.equal(exactSize(1000), false);
});

test('the rule decides: value, slope, flood and unclear location', () => {
  const judge = (matches, extra) => judgePlot({ offer: offer(extra), matches, budget_eur: 30000 });
  const good = judge([match(80)]);
  assert.equal(good.verdict, 'MAX_BID');
  assert.ok(good.max_price_eur >= 20000 && good.max_price_eur < 25000);
  assert.ok(good.reasons.some((r) => /nur die Untergrenze/.test(r)));
  assert.equal(judge([match(20)]).verdict, 'REJECT');
  // A parcel the advert names is confirmed; one found by its size alone only raises a suspicion.
  const named = { text: 'Flurstück 120/1' };
  assert.equal(judge([match(80, { slope_pct: 28 })], named).verdict, 'REJECT');
  assert.equal(judge([match(80, { flood: ['HQ100'] })], named).verdict, 'REJECT');
  for (const fault of [{ slope_pct: 28 }, { flood: ['HQ100'] }]) {
    const open = judge([match(80, fault)]);
    assert.equal(open.verdict, 'UNKNOWN');
    assert.match(open.suspicion[0], /Steilhang|Hochwasserfläche/);
    assert.equal(open.max_price_eur, null);
    assert.match(open.reasons.join(' '), /nur nach Größe/);
  }
  assert.equal(judge([match(80), match(90)]).verdict, 'MARGINAL');
  assert.equal(judge([match(80), match(20)]).verdict, 'UNKNOWN');
  const meadow = { parcel: parcel('1', 'Im Bruch', { uses: [{ use: 'Grünland', area_m2: 919 }] }) };
  assert.equal(judge([match(80, meadow)]).verdict, 'MARGINAL');
  assert.equal(widthOf(parcel('1', '', { area_m2: 900 })), 30);
  assert.equal(judge([]).verdict, 'UNKNOWN');
  assert.equal(judge([match(80)], { unavailable: 'Verkauft' }).verdict, 'REJECT');
});

test('a whole run from advert to report without internet', async () => {
  const url = 'https://www.kleinanzeigen.de/s-anzeige/bauplatz/1-207-1';
  const card = { ...offer({ url }) };
  const xml = `<ave:Flurstueck gml:id="a"><ave:flaeche>919</ave:flaeche><ave:flstnrzae>120</ave:flstnrzae><ave:gemarkung>Musterdorf</ave:gemarkung><ave:lagebeztxt>Neuer Weg</ave:lagebeztxt><gml:posList>500000 5600000 500030 5600000 500030 5600030 500000 5600030 500000 5600000</gml:posList></ave:Flurstueck>`;
  const fetcher = async (u) => {
    if (u === url)
      return {
        text: '<h1 id="viewad-title">Baugrundstück in Musterdorf</h1><h2 id="viewad-price">20.000 €</h2><span id="viewad-locality">35000 Hessen - Musterdorf</span><p id="viewad-description-text">Mindestgebot</p>',
      };
    if (u.includes('GetFeature&')) return { text: xml };
    if (u.includes('hboris'))
      return { text: " Feature 1:\n BRW = '80 EUR/m²'\n ENTW_KLART = 'Baureifes Land'\n" };
    if (u.includes('dgm1')) return { text: '[[276.6]]' };
    if (u.includes('identify')) return { text: '{"results":[]}' };
    throw new Error(`unerwartet: ${u}`);
  };
  const lease = offer({ url: 'https://example.org/2', title: 'Bauplatz zu vermieten' });
  const { candidates, errors } = await checkPlots([card, card, lease], { fetcher, pauseMs: 0 });
  assert.deepEqual(errors, []);
  assert.equal(candidates.length, 1);
  const report = plotsMarkdown({ cards: 2, candidates, errors });
  assert.match(report, /nur bis Höchstpreis/);
  assert.match(report, /Flurstück 120, Gemarkung Musterdorf/);
  assert.match(report, /Luftbild: https:/);
});

test('a street in the advert finds a plot made of two parcels', async () => {
  const part = (no, area, x0, x1) =>
    `<ave:Flurstueck gml:id="${no}"><ave:flaeche>${area}</ave:flaeche><ave:flstnrzae>${no}</ave:flstnrzae><ave:gemarkung>Musterdorf</ave:gemarkung><ave:lagebeztxt>Im Bruch</ave:lagebeztxt><gml:posList>${x0} 5600000 ${x1} 5600000 ${x1} 5600030 ${x0} 5600030 ${x0} 5600000</gml:posList></ave:Flurstueck>`;
  const xml =
    part(7, 6, 500030, 500031) + part(8, 913, 500000, 500030) + part(9, 500, 500100, 500120);
  const seen = [];
  const fetcher = async (u) => {
    seen.push(u);
    return { text: xml };
  };
  const found = await findParcels(offer({ point: { lat: 50.55, lon: 9 } }), fetcher);
  assert.deepEqual(
    found.map((list) => list.map((p) => p.number)),
    [['8', '7']],
  );
  assert.equal(seen.length, 1);
  assert.deepEqual(await findParcels(offer(), fetcher), []);
});

test('North Rhine-Westphalia: parcels by size, and a house on the boundary is noticed', async () => {
  const box = (lon, lat, w, h) => [
    [
      [lon, lat],
      [lon + w, lat],
      [lon + w, lat + h],
      [lon, lat + h],
      [lon, lat],
    ],
  ];
  const feature = (properties, coordinates) => ({
    properties,
    geometry: { type: 'MultiPolygon', coordinates: [coordinates] },
  });
  const land = feature(
    { flstnrzae: '14', flstnrnen: '2', gemarkung: 'Musterdorf', flur: '007', flaeche: 919.0 },
    box(8, 51, 0.0004, 0.0003),
  );
  const houses = [
    feature({ lagebeztxt: 'Neuer Weg 13' }, box(8.0004, 51.0001, 0.0001, 0.0001)),
    feature({ lagebeztxt: 'Neuer Weg 15' }, box(8.0006, 51.0001, 0.0001, 0.0001)),
    feature({}, box(8.0004, 51, 0.00005, 0.00005)),
  ];
  const seen = [];
  const fetcher = async (u) => {
    seen.push(u);
    return {
      text: JSON.stringify({ features: u.includes('gebaeude_bauwerk') ? houses : [land] }),
    };
  };
  const [found] = await findParcels(offer({ state: 'nw', latitude: 51, longitude: 8 }), fetcher);
  assert.equal(found[0].number, '14/2');
  assert.equal(found[0].section, '7');
  assert.match(seen[0], /flaeche=919/);
  assert.deepEqual(await housesOnBoundary('nw', found, fetcher), ['Neuer Weg 13']);
  assert.equal(await housesOnBoundary('he', found, fetcher), null);
  const judged = judgePlot({
    offer: offer({ text: '', price_eur: 9000 }),
    matches: [match(120, { walls: ['Neuer Weg 13'] })],
    budget_eur: 30000,
  });
  assert.equal(judged.verdict, 'MARGINAL');
  assert.match(judged.reasons.join(' '), /Baulastauszug/);
});

test('a parcel named by the seller counts even when it is narrow, with a warning', async () => {
  const strip = (no) =>
    `<ave:Flurstueck gml:id="${no}"><ave:flaeche>600</ave:flaeche><ave:flstnrzae>${no}</ave:flstnrzae><ave:gemarkung>Musterdorf</ave:gemarkung><ave:lagebeztxt>Weg</ave:lagebeztxt><gml:posList>500000 5600000 500010 5600000 500010 5600060 500000 5600060 500000 5600000</gml:posList></ave:Flurstueck>`;
  const fetcher = async () => ({ text: strip(144) + strip(145) });
  const said = offer({ area_m2: 600, price_eur: 9000, text: 'Flur 7, Flurstück 144' });
  const [parcels, ...rest] = await findParcels(said, fetcher);
  assert.equal(parcels[0].number, '144');
  assert.equal(rest.length, 0);
  const judged = judgePlot({
    offer: said,
    matches: [{ ...match(120), parcel: parcels[0], parcels }],
    budget_eur: 30000,
  });
  assert.equal(judged.verdict, 'MARGINAL');
  assert.match(judged.reasons.join(' '), /etwa 4 m Hausbreite/);
});

test('an earlier price that nobody paid caps the resale', () => {
  const max = (old_price_eur) =>
    judgePlot({
      offer: offer({ text: '', price_eur: 9000, old_price_eur }),
      matches: [match(120)],
      budget_eur: 30000,
    }).max_price_eur;
  assert.ok(max(30000) < max(null));
  assert.equal(max(5000), max(null));
});

test('gardens and rock faces listed as plots are rejected', () => {
  const matches = [{ parcel: parcel('8'), value: { eur_m2: 300, use: 'Wohnen' } }];
  for (const text of [
    'Unbebaut, Gartenland',
    'steil, ohne klassische Bau- oder Landwirtschaftsnutzung',
  ])
    assert.equal(judgePlot({ offer: offer({ text }), matches }).verdict, 'REJECT');
  const unzoned = (text) =>
    judgePlot({ offer: offer({ text }), matches: [{ ...matches[0], zoned: false }] }).verdict;
  assert.equal(unzoned('Flurstück 8'), 'REJECT');
  assert.equal(unzoned(''), 'UNKNOWN');
});

test('the zoning plan separates building land from vineyards', async () => {
  const page = (body) => async () => ({ text: `<style>x{}</style><table>${body}</table>` });
  const spot = [337816, 5534562];
  const row = '<td>allg. Art der baul. Nutzung</td><td>M</td>';
  assert.equal(await zonedFor('rp', spot, page(row)), 'M');
  assert.equal(await zonedFor('rp', spot, page('Kein Ergebnis')), false);
  await assert.rejects(zonedFor('rp', spot, page('Wartung')));
  assert.equal(await zonedFor('rp', [400000, 5450000], page(row)), null);
  assert.equal(await zonedFor('he', spot, page(row)), null);
});

test('unreadable pages are reported, not taken for an empty market', async () => {
  const fetcher = async () => {
    throw new Error('HTTP 429');
  };
  const found = await findPlots({ pages: 1, fetcher, pauseMs: 0 });
  assert.equal(found.errors.length, plotFinderPages(1).length + portalPages().length);
  assert.match(plotsMarkdown(found), /Kein Angebot trägt seinen Preis/);
});

test('a parcel of the right size in the wrong place is not a find', () => {
  const said = (extra) => offer({ brief: true, ...extra });
  const [plain, housed] = [parcel('120/1'), parcel('120/1', 'Am Weinberg 8')];
  assert.equal(wrongParcel(said(), [plain]), null);
  assert.match(wrongParcel(said(), [housed]), /Hausnummer/);
  assert.equal(wrongParcel(said({ text: 'Bauplatz Am Weinberg' }), [housed]), null);
  assert.match(
    wrongParcel(said(), [{ ...plain, district: 'Neuerburg' }]),
    /liegt in Neuerburg, die Anzeige nennt 35000 Musterdorf/,
  );
  const both = said({ text: 'Die Flurstücke 3019 + 3020/2 und 740 m² Wiese' });
  assert.match(wrongParcel(both, [plain]), /nennt Flurstück 3019, 3020\/2, gefunden wurde 120\/1/);
  assert.equal(wrongParcel(both, [parcel('3020/2')]), null);

  const judge = (o, p) =>
    judgePlot({ offer: o, matches: [match(90, { parcel: p })], budget_eur: 30000 });
  assert.equal(judge(said(), housed).verdict, 'UNKNOWN');
  const brief = judge(said(), plain);
  assert.equal(brief.verdict, 'MARGINAL');
  assert.ok(brief.reasons.some((r) => /Kurzfassung/.test(r)));
});

test('the same plot on two portals keeps the cheap advert and remembers the dear one', () => {
  const [a, b] = [offer(), offer({ url: 'https://example.org/2', price_eur: 39990 })];
  assert.deepEqual(samePlots([b, a]), [{ ...a, old_price_eur: 39990 }]);
  // A round size says nothing.
  assert.equal(samePlots([a, b].map((o) => ({ ...o, area_m2: 1000 }))).length, 2);
});

test('the list of the portal is read: price, size, place, text and source', () => {
  const [card] = portalCards(
    `<div class="js-serp-item" data-lat-lng="50.98,12.43"><button class="js-bookmark-btn" data-id="X1" data-title="Bauplatz" data-url="/immobilien/bauplatz-X1" data-price="22.000,00 € : ''" data-space="1.043" data-address="04600 Altenburg"></button><a itemprop="clickout" href="https://example.org/expose/?id=7&amp;utm_source=immobilo.de">example.org</a><span class="js-show-more-item-sm">Ruhige Lage,</span><span class="js-show-more-item">Flurstück 12/3</span></div>`,
  );
  assert.equal(card.price_eur, 22000);
  assert.equal(card.area_m2, 1043);
  assert.equal(card.state, 'th');
  assert.equal(card.latitude, 50.98);
  assert.equal(card.url, 'https://example.org/expose/?id=7');
  assert.equal(card.text, 'Ruhige Lage, Flurstück 12/3');
});

test('an old auction catalogue is probably sold and cannot be judged', () => {
  const today = '2026-12-24';
  const judge = (text, price_eur = 9000) =>
    judgePlot({
      offer: offer({ text, price_eur }),
      matches: [match(120)],
      budget_eur: 30000,
      today,
    });
  for (const text of ['Katalog-Stand 24.10.2025, Mindestgebot', 'Katalogstand: 24.10.2025']) {
    const old = judge(text);
    assert.equal(old.verdict, 'UNKNOWN');
    assert.equal(
      old.reasons[0],
      'Alter Auktionskatalog vom 24.10.2025: vermutlich verkauft, Ergebnisliste des Auktionshauses ansehen.',
    );
    assert.match(
      plotsMarkdown({
        cards: 1,
        candidates: [{ offer: offer(), matches: [], ...old }],
        errors: [],
      }),
      /Alter Auktionskatalog vom 24\.10\.2025/,
    );
  }
  assert.notEqual(judge('Katalog-Stand 24.10.2026').verdict, 'UNKNOWN');
  assert.equal(judge('Katalog-Stand 24.10.2025, Gartenland').verdict, 'REJECT');
});

test('adverts that were not there in the last run are marked', () => {
  const one = (url, verdict) => ({ offer: offer({ url }), matches: [], verdict, reasons: [] });
  const now = [one('https://example.org/1', 'UNKNOWN'), one('https://example.org/2', 'UNKNOWN')];
  assert.deepEqual(markNew(now, []), now);
  const report = (candidates) => plotsMarkdown({ cards: 2, candidates, errors: [] });
  assert.doesNotMatch(report(now), /NEU/);
  const text = report(markNew(now, [now[0]]));
  assert.match(text, /Neu seit dem letzten Lauf: 1, davon zuerst ansehen: 1/);
  assert.equal(text.match(/NEU, /g).length, 1);
});

test('another district of the named municipality is not another place', () => {
  const at = (extra) =>
    otherPlace(offer({ text: '', location: '36391 Sinntal' }), [
      parcel('5', '', { district: 'Breunings', ...extra }),
    ]);
  assert.equal(at({ municipality: 'Sinntal' }), null);
  assert.equal(at({ municipality: 'Schlüchtern' }), 'Breunings');
  const [read] = readParcels(
    '<ave:Flurstueck id="1"><ave:gemarkung>Oberweischlitz</ave:gemarkung><ave:gemeinde>Weischlitz</ave:gemeinde></ave:Flurstueck>',
  );
  assert.equal(read.municipality, 'Weischlitz');
});

test('areas fixed by decree are asked in every state with a service', async () => {
  const esri = (layerName) => JSON.stringify({ results: [{ layerName, attributes: { id: '1' } }] });
  const sn = async (url) => ({
    text: url.includes('ueg_uegef')
      ? esri('festgesetzte_Ueberschwemmungsgebiete')
      : '{"results":[]}',
  });
  assert.match((await floodAt('sn', [1, 2], sn))[0], /Bauen verboten/);
  const down = async (url) => {
    if (url.includes('ueg_uegef')) throw new Error('down');
    return { text: esri('HQ100') };
  };
  const names = await floodAt('sn', [1, 2], down);
  assert.deepEqual([...names], ['HQ100']);
  assert.match(names.unread, /nur Gefahrenkarte geprüft/);
  const hit = {
    br: '<FeatureInfoResponse><FIELDS OBJECTID="1"></FIELDS></FeatureInfoResponse>',
    mv: "GetFeatureInfo results: Layer 'uesg' Feature 10",
    th: '<wfs:FeatureCollection numberMatched="1"/>',
  };
  const none = {
    br: '<FeatureInfoResponse></FeatureInfoResponse>',
    mv: 'GetFeatureInfo results: Search returned no results.',
    th: '<wfs:FeatureCollection numberMatched="0"/>',
  };
  for (const state of ['br', 'mv', 'th']) {
    assert.match((await floodAt(state, [1, 2], answer(hit[state])))[0], /Bauen verboten/);
    assert.deepEqual([...(await floodAt(state, [1, 2], answer(none[state])))], []);
    assert.match((await floodAt(state, [1, 2], answer('<html/>'))).unread, /nicht geprüft/);
  }
});

test('a zone for farmsteads outside every village is no value for open land', async () => {
  const zone = (value, code, use) =>
    `  Feature 1: \n    BODENRICHTWERT_TEXT = '${value}'\n    ENTWICKLUNGSZUSTAND_TEXT = 'Baureifes Land'\n    NUTZUNG = '${code}'\n    NUTZUNG_TEXT = '${use}'\n`;
  const text = zone(5, 'ASB', 'bebaute Flächen im Außenbereich') + zone(40, 'W', 'Wohnbaufläche');
  assert.deepEqual(
    saxonyZones(text, 'building').map((z) => z.eur_m2),
    [40],
  );
  // Mecklenburg-Vorpommern: those zones span whole districts and are not even asked for.
  const asked = [];
  const mv = async (url) => {
    asked.push(url);
    return { text: 'GetFeatureInfo results:\n\n  Search returned no results.' };
  };
  assert.equal(await buildingValue('mv', [386000, 6046000], mv), null);
  assert.equal(asked.length, 1);
  assert.doesNotMatch(asked[0], /aussenbereich/);
  // Its own value for building land; land not yet ready for building has none.
  const mvZone = (state) => async () => ({
    text: `GetFeatureInfo results:\n\nLayer 'wohnbauflaeche'\n  Feature 45310: \n    brwkon = '55'\n    stag = '01.01.2026'\n    class = 'Wohnbauflächen '\n    ewzkuerzel = '${state}'\n    bazkuerzel = 'frei'\n`,
  });
  const value = await buildingValue('mv', [386000, 6046000], mvZone('B'));
  assert.deepEqual([value.eur_m2, value.date, value.use], [55, '01.01.2026', 'Wohnbauflächen']);
  assert.equal(await buildingValue('mv', [386000, 6046000], mvZone('E')), null);
  await assert.rejects(
    buildingValue('mv', [386000, 6046000], async () => ({ text: '<html/>' })),
    /nicht lesbar/,
  );
});

test('unconfirmed parcel: the lowest value in the place counts, water and woodland do not', () => {
  const low = judgePlot({
    offer: offer(),
    matches: [match(80)],
    budget_eur: 30000,
    floor: { eur_m2: 11 },
  });
  assert.equal(low.cautious_eur_m2, 11);
  // The caution alone rejects nothing: the parcel is still open.
  assert.equal(low.verdict, 'UNKNOWN');
  assert.ok(low.reasons.some((r) => /niedrigster Wert im Ort, 11 €/.test(r)));
  const named = judgePlot({
    offer: offer({ text: 'Flurstück 120/1' }),
    matches: [match(80)],
    budget_eur: 30000,
    floor: { eur_m2: 11 },
  });
  assert.equal(named.cautious_eur_m2, undefined);
  const uses = [
    { use: 'Stehendes Gewässer', area_m2: 1474 },
    { use: 'Gehölz', area_m2: 2757 },
    { use: 'Wohnbaufläche', area_m2: 651 },
  ];
  assert.equal(wetArea({ area_m2: 4882 }, [{ uses }]), 4231);
  assert.equal(wetArea({ area_m2: 900 }, [{ uses }]), 0);
});

test('a parcel with a house number is no hit for a plot found by its size', async () => {
  const xml = (number, name, x) =>
    `<ave:Flurstueck id="${number}"><ave:flstnrzae>${number}</ave:flstnrzae><ave:gemarkung>Ziegra</ave:gemarkung><ave:gemeinde>Stadt Musterdorf</ave:gemeinde><ave:flaeche>919</ave:flaeche><ave:lagebeztxt>${name}</ave:lagebeztxt><ave:tntxt>Wohnbaufläche;919</ave:tntxt><gml:posList>${x} 0 ${x + 30} 0 ${x + 30} 31 ${x} 31 ${x} 0</gml:posList></ave:Flurstueck>`;
  const found = await findParcels(
    { ...offer({ text: '', title: 'Bauplatz' }), location: '04720 Musterdorf' },
    answer(xml('565', 'Am Weinberg 8', 0) + xml('281', 'Dorfstraße', 100)),
  );
  assert.deepEqual(
    found.map(([p]) => p.number),
    ['281'],
  );
});

test('A plot in a state with a closed value service stays unchecked, not rejected', async () => {
  const card = {
    url: 'https://example.org/ni',
    state: 'ni',
    title: 'Bauplatz',
    text: '',
    location: '37000 Musterdorf',
    price_eur: 20000,
    area_m2: 919,
    latitude: 52,
    longitude: 9,
    brief: true,
  };
  const fetcher = async () => {
    throw Object.assign(new Error('closed'), { code: 'BLOCKED' });
  };
  const { candidates } = await checkPlots([card], { fetcher, pauseMs: 0 });
  assert.equal(candidates[0].verdict, 'UNKNOWN');
  assert.match(candidates[0].reasons[0], /in Niedersachsen nicht abrufbar/);
});

test('refuses sales that are over and prices that are none', () => {
  const now = Date.parse('2026-12-24');
  assert.match(saleFaults('Es handelt sich um ein Erbbaurechtsgrundstück.', now)[0], /Erbbaurecht/);
  assert.match(
    saleFaults('Ein Zuschlag ist gegebenenfalls schon ab 5.600 € möglich.', now)[0],
    /gaps/,
  );
  assert.match(saleFaults('Frist zur Gebotsabgabe: am 08.12.2026', now)[0], /abgelaufen am 08.12/);
  assert.deepEqual(saleFaults('Frist zur Gebotsabgabe: am 08.01.2027', now), []);
  assert.match(
    saleFaults('gedruckten Auktions-Katalog, Stand 24.10.2025', now)[0],
    /Auktion vorbei/,
  );
  assert.deepEqual(saleFaults('Ebener Bauplatz im Dorf.', now), []);
});

test('a plot no road touches is never a plain pass', async () => {
  const part = (no, x0, use) =>
    `<ave:Flurstueck gml:id="${no}"><ave:flaeche>900</ave:flaeche><ave:flstnrzae>${no}</ave:flstnrzae><ave:gemarkung>Musterdorf</ave:gemarkung><ave:tntxt>${use};900</ave:tntxt><gml:posList>${x0} 5600000 ${x0 + 30} 5600000 ${x0 + 30} 5600030 ${x0} 5600030 ${x0} 5600000</gml:posList></ave:Flurstueck>`;
  const asked = async (use) => {
    const xml = part(1, 500000, 'Grünanlage') + part(2, 500030, use);
    const own = readParcels(xml).filter((p) => p.number === '1');
    const fetcher = async () => ({ text: xml });
    return roadAt('sn', { parcels: own, spot: [500015, 5600015] }, fetcher);
  };
  assert.equal(await asked('Straßenverkehr'), true);
  assert.equal(await asked('Wohnbaufläche'), false);
  const judged = { verdict: 'MAX_BID', reasons: ['Höchstens 9.000 € zahlen.'] };
  const hit = (road_access) => ({ parcels: [parcel('1', 'Im Bruch')], road_access });
  const alone = roadless(judged, offer(), [hit(false)]);
  assert.equal(alone.verdict, 'MARGINAL');
  assert.match(alone.reasons[1], /keine Straße/);
  // One of two possible parcels lies on a road, or the register says nothing: no claim.
  assert.equal(roadless(judged, offer(), [hit(false), hit(true)]), judged);
  assert.equal(roadless(judged, offer(), [hit(null)]), judged);
});

test('a bent strip over a hill is measured along its border', () => {
  // 100 m up at 10 %, a step of 5 m across, then 200 m down at 4 %.
  const border = [
    [0, 0, 0],
    [0, 100, 10],
    [5, 100, 11],
    [205, 100, 3],
  ];
  assert.equal(fallAlong(border), 6);
  assert.equal(fallAlong([[0, 0, 1]]), null);
});
