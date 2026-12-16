import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deNumber,
  areaFromText,
  classify,
  parseAuctions,
  parseSales,
  validateSearch,
  rankAndFilter,
  assessLand,
  attachComparables,
} from '../src/core.mjs';
import { allowedByRobots } from '../src/sources.mjs';
import worker from '../src/worker.mjs';
test('German prices and area do not misread trailing dashes or m2', () => {
  assert.equal(deNumber('11.900,-'), 11900);
  assert.equal(deNumber('1.234,56 €'), 1234.56);
  assert.equal(areaFromText('Grundstück 1.000 m2'), 1000);
  assert.equal(areaFromText('1.000 m²'), 1000);
});
test('Unbuilt land, roads, woodland and partial ownership are not building permission', () => {
  assert.equal(classify('unbebautes Grundstück').building_status, 'unknown');
  assert.equal(classify('Baugrundstück, nicht bebaubar').building_status, 'unsuitable');
  assert.equal(classify('Baugrundstück, Wegegrundstück').building_status, 'unknown');
  assert.equal(classify('Baugrundstück, 1/5-Anteil').building_status, 'unknown');
  assert.equal(classify('Waldgrundstück').solar_status, 'unsuitable');
});
test('Court appraisal is kept separate from a purchase price, past auctions excluded', () => {
  const html =
    '<!--Aktenzeichen---><tr><td>Aktenzeichen</td><td><a href="index.php?button=showZvg&zvg_id=123&land_abk=sn">2 K 1/2026</a></td></tr><tr><td>Objekt/Lage</td><td>Baugrundstück: Teststraße, 12345 Ort</td></tr><tr><td>Verkehrswert in €</td><td>11.900,-</td></tr><tr><td>Termin</td><td>Mittwoch, 14. Oktober 2026, 09:15 Uhr</td></tr>';
  const x = parseAuctions(html, 'sn', new Date('2026-10-06'))[0];
  assert.equal(x.price_eur, null);
  assert.equal(x.valuation_eur, 11900);
  assert.equal(x.auction_date, '2026-10-14');
  assert.equal(rankAndFilter([x], validateSearch()).length, 1);
  assert.equal(rankAndFilter([{ ...x, expired: true }], validateSearch()).length, 0);
});
test('Square meter price in a title never replaces the actual total asking price', () => {
  const html =
    '<article data-adid="1" data-href="/s-anzeige/plot/1-207-1"><span>12345 Ort</span><h3>Baugrundstück, nur 635 €/m² Wohnfläche</h3><p>1.293 m²</p><p>840.000 € VB</p></article>';
  const [x] = parseSales(html);
  assert.equal(x.price_eur, 840000);
  assert.equal(x.area_m2, 1293);
  assert.equal(x.location, '12345 Ort');
});
test('Budget includes fees and reserve, rather than just headline price', () => {
  const item = {
    id: '1',
    source: 'sale',
    price_eur: 19000,
    state: 'sn',
    area_m2: 300,
    location: '12345 Ort',
    building_status: 'indicated',
    solar_status: 'needs_review',
    issues: [],
  };
  assert.equal(rankAndFilter([item], validateSearch({ budget_eur: 20000 })).length, 0);
  assert.equal(
    rankAndFilter(
      [{ ...item, price_eur: 10000 }],
      validateSearch({ budget_eur: 20000, reserve_eur: 10000 }),
    ).length,
    0,
  );
});
test('Auction advertisements on sales portals remain appraisals, not sale prices', () => {
  const [x] = parseSales(
    '<article data-adid="2" data-href="/s-anzeige/plot/2-207-1"><h3>Baugrundstück Zwangsversteigerung</h3><p>20.000 €</p></article>',
  );
  assert.equal(x.price_eur, null);
  assert.equal(x.valuation_eur, 20000);
  assert.equal(x.source, 'auction');
});
test('No declared bargain without reference evidence and known price kind', () => {
  const basic = {
    price_eur: 10000,
    price_kind: 'court_valuation',
    reference_value_eur: 20000,
    reference_url: 'https://example.com/value',
    reference_type: 'appraisal',
    reference_date: '2026-10-01',
  };
  assert.equal(assessLand({ candidates: [basic] })[0].discount_percent, null);
  assert.equal(
    assessLand({ candidates: [{ ...basic, price_kind: 'asking_price' }] })[0].discount_percent,
    50,
  );
  assert.equal(
    assessLand({
      candidates: [{ ...basic, price_kind: 'asking_price', reference_url: 'javascript:alert(1)' }],
    })[0].discount_percent,
    null,
  );
  assert.throws(() => assessLand({ candidates: [] }));
  assert.throws(() => validateSearch({ budget_eur: -1 }));
});
test('Comparables require same postal code and enough independent listings', () => {
  const base = {
    source: 'sale',
    area_m2: 500,
    price_eur: 50000,
    building_status: 'indicated',
    location: '12345 Ort',
    source_url: 'https://example.com',
  };
  const x = [
    { ...base, id: 'a', price_eur: 20000 },
    ...['b', 'c', 'd'].map((id, i) => ({
      ...base,
      id,
      area_m2: 500 + i * 100,
      price_eur: 50000 + i * 10000,
      title: 'Unabhängiges Grundstück ' + id,
    })),
  ];
  assert.equal(attachComparables(x)[0].discount.percent, 60);
  assert.equal(attachComparables(x.slice(0, 3))[0].discount, null);
  assert.equal(
    attachComparables(x.map((v, i) => (i ? { ...v, location: '54321 Anderer Ort' } : v)))[0]
      .discount,
    null,
  );
});
test('Robots wildcard rules allow search but block protected detail pages', () => {
  const txt =
    'User-agent: *\nDisallow: /index.php?button=showZvg*\nDisallow: /*/preis:*\nUser-agent: OtherBot\nAllow: /';
  assert.equal(allowedByRobots(txt, '/index.php?button=Suchen&all=1'), true);
  assert.equal(allowedByRobots(txt, '/index.php?button=showZvg&id=1'), false);
  assert.equal(allowedByRobots(txt, '/s-grundstuecke/preis::20000/c207'), false);
});
test('MCP initialization/discovery work; data requires trusted identity', async () => {
  const request = (method, params, identity = false) =>
    new Request('https://example.com/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(identity ? { 'oai-authenticated-user-id': 'test' } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
  let r = await worker.fetch(request('initialize', { protocolVersion: '2025-03-26' }));
  assert.equal((await r.json()).result.serverInfo.name, 'grundscout');
  r = await worker.fetch(request('tools/list'));
  assert.equal((await r.json()).result.tools.length, 12);
  r = await worker.fetch(request('tools/call', { name: 'plan_land_research', arguments: {} }));
  assert.equal(r.status, 401);
  r = await worker.fetch(
    request('tools/call', { name: 'plan_land_research', arguments: {} }, true),
    { AUTH_MODE: 'trusted-sites-proxy' },
  );
  assert.equal((await r.json()).result.isError, false);
  r = await worker.fetch(
    request('tools/call', { name: 'search_land', arguments: { budget_eur: -1 } }, true),
    { AUTH_MODE: 'trusted-sites-proxy' },
  );
  assert.equal((await r.json()).result.isError, true);
});
