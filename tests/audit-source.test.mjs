import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cataloguePage, wfsPage, geojsonPage, gmlPage } from '../src/open-land-data.mjs';
import { mediation, withMediation } from '../src/intermediation.mjs';
import { classify } from '../src/core.mjs';
import { normalizeOffer, followOfferLink } from '../src/offer-policy.mjs';
import { mergeListing } from '../src/market-identity.mjs';

const run = test;
const profile = {
  id: 'uede',
  name: 'Kommunale Verkaufsgrundstücke Uedem',
  dataset_id: 'uede',
  municipality_claim: 'Uedem',
  municipality_basis: 'catalogue_metadata',
};
const url =
  'https://geo.example.de/wfs?service=WFS&request=GetFeature&version=2.0.0&typeNames=gis:uede_verkaufsgrundstuecke&count=2&startIndex=0';
const now = '2026-10-09T10:00:00Z';
const caps = (version, body, operation = '') =>
  `<wfs:WFS_Capabilities xmlns:wfs="http://www.opengis.net/wfs" xmlns:ows="http://www.opengis.net/ows" version="${version}"><ows:OperationsMetadata>${operation}</ows:OperationsMetadata><FeatureTypeList>${body}</FeatureTypeList></wfs:WFS_Capabilities>`;
const type = (name, title = name, format = '') =>
  `<FeatureType><Name>${name}</Name><Title>${title}</Title>${format ? `<OutputFormats><Format>${format}</Format></OutputFormats>` : ''}</FeatureType>`;
const operation = (name, format) =>
  `<ows:Operation name="${name}"><ows:Parameter name="outputFormat"><ows:AllowedValues><ows:Value>${format}</ows:Value></ows:AllowedValues></ows:Parameter></ows:Operation>`;
const feature = (id, extra = {}) => ({
  type: 'Feature',
  id,
  properties: {
    titel: 'Baugrundstück ' + id,
    KAUFPREIS: '12000 EUR',
    GRUNDSTUECKSGROESSE: '500 m²',
    STATUS: 'in Vermarktung',
    ...extra,
  },
  geometry: null,
});
const collection = (total) => ({
  type: 'FeatureCollection',
  features: [feature('a'), feature('b')],
  ...(total === undefined ? {} : { numberMatched: total }),
});

run('GovData exact QName bindings distinguish Uedem/Straelen/Kevelaer', () => {
  const input = JSON.parse(
    fs.readFileSync(new URL('./fixtures/open-data/govdata.json', import.meta.url), 'utf8'),
  );
  const result = cataloguePage(
    input,
    'https://www.govdata.de/ckan/api/3/action/package_search?q=land',
    {},
  );
  const source = result.next.find((t) => t.kind === 'wfs_capabilities');
  const output = wfsPage(
    caps(
      '2.0.0',
      type('gis:uede_verkaufsgrundstuecke') +
        type('gis:stra_verkaufsgrundstuecke') +
        type('gis:keve_verkaufsgrundstuecke'),
    ),
    source.url,
    source.profile,
  );
  assert.equal(output.next[0].profile.municipality_claim, 'Uedem');
  assert.equal(output.next[1].profile.municipality_claim, 'Straelen');
  assert.equal(output.next[2].profile.municipality_claim, 'Kevelaer');
  const actual = geojsonPage(collection(2), output.next[1].url, output.next[1].profile, now)
    .candidates[0];
  assert.equal(actual.location, 'Straelen');
  assert.match(actual.provider, /Straelen/);
});
run('Unmapped WFS layer does not inherit Uedem municipality', () => {
  const t = wfsPage(
    caps('2.0.0', type('gis:other_verkaufsgrundstuecke')),
    'https://geo.example.de/wfs',
    profile,
  ).next[0];
  assert.equal(t.profile.municipality_claim, null);
  const r = geojsonPage(collection(2), t.url, t.profile, now).candidates[0];
  assert.notEqual(r.location, 'Uedem');
  assert.equal(r.location_basis, 'unmapped_layer');
});
run('GetFeature operation-only JSON format is detected', () => {
  const r = wfsPage(
    caps(
      '2.0.0',
      type('gis:uede_verkaufsgrundstuecke'),
      operation('GetFeature', 'application/geo+json'),
    ),
    'https://geo.example.de/wfs',
    profile,
  );
  assert.equal(r.next[0].kind, 'geojson');
  assert.equal(new URL(r.next[0].url).searchParams.get('outputFormat'), 'application/geo+json');
});
run('DescribeFeatureType JSON does not leak into GetFeature', () => {
  const r = wfsPage(
    caps(
      '2.0.0',
      type('gis:uede_verkaufsgrundstuecke', 'sale', 'application/gml+xml'),
      operation('DescribeFeatureType', 'application/geo+json'),
    ),
    'https://geo.example.de/wfs',
    profile,
  );
  assert.equal(r.next[0].kind, 'gml_offer');
});
run('Layer-specific JSON format does not leak into GML-only sibling', () => {
  const r = wfsPage(
    caps(
      '2.0.0',
      type('gis:uede_verkaufsgrundstuecke', 'uede', 'application/geo+json') +
        type('gis:stra_verkaufsgrundstuecke', 'stra', 'application/gml+xml'),
    ),
    'https://geo.example.de/wfs',
    profile,
  );
  assert.equal(r.next[0].kind, 'geojson');
  assert.equal(r.next[1].kind, 'gml_offer');
});
run('WFS1.1 uses typeName/maxFeatures without mandatory 2.0 parameters', () => {
  const t = wfsPage(
      caps('1.1.0', type('gis:uede_verkaufsgrundstuecke')),
      'https://geo.example.de/wfs',
      profile,
    ).next[0],
    u = new URL(t.url);
  assert.equal(u.searchParams.get('version'), '1.1.0');
  assert.equal(u.searchParams.get('typeName'), 'gis:uede_verkaufsgrundstuecke');
  assert.equal(u.searchParams.get('maxFeatures'), '1000');
  assert.equal(u.searchParams.has('typeNames'), false);
  assert.equal(u.searchParams.has('count'), false);
  assert.equal(u.searchParams.has('startIndex'), false);
});
run('Missing GeoJSON total with full page keeps continuation and total unknown', () => {
  const r = geojsonPage(collection(), url, profile, now);
  assert.equal(r.total_available_records, null);
  assert.equal(r.next.length, 1);
});
run('Unknown GeoJSON total keeps continuation', () => {
  const r = geojsonPage(collection('unknown'), url, profile, now);
  assert.equal(r.total_available_records, null);
  assert.equal(r.next.length, 1);
});
run('Negative source total is not accepted as authoritative record count', () => {
  const r = geojsonPage(collection(-1), url, profile, now);
  assert.equal(r.total_available_records, null);
});
run('Mixed-case WFS query parameter names continue correctly', () => {
  const u =
    'https://geo.example.de/wfs?MAXFEATURES=2&STARTINDEX=0&TYPENAME=gis:uede_verkaufsgrundstuecke';
  const r = geojsonPage(collection(5), u, profile, now);
  assert.equal(r.next.length, 1);
  const q = [...new URL(r.next[0].url).searchParams].filter(
    ([k]) => k.toLowerCase() === 'startindex',
  );
  assert.deepEqual(q, [['startIndex', '2']]);
});
run('Repeated feature page stops infinite advancing cursor', () => {
  const a = geojsonPage(collection(100), url, profile, now);
  const b = geojsonPage(collection(100), a.next[0].url, a.next[0].profile, now);
  assert.equal(b.next.length, 0);
  assert.equal(b.review, 'paging_no_progress');
  assert.equal(b.candidates.length, 0);
});
run('Actual Uedem page-local numberMatched does not truncate GML paging', () => {
  const first = gmlPage(
    fs.readFileSync(new URL('./fixtures/open-data/v7-uedem-gml-0.xml', import.meta.url), 'utf8'),
    url.replace('count=2', 'count=20'),
    { ...profile, paging_supported: true },
    now,
  );
  assert.equal(first.candidates.length, 20);
  assert.equal(first.next.length, 1);
  const second = gmlPage(
    fs.readFileSync(new URL('./fixtures/open-data/v7-uedem-gml-20.xml', import.meta.url), 'utf8'),
    first.next[0].url,
    first.next[0].profile,
    now,
  );
  assert.equal(second.candidates.length, 20);
  assert.equal(second.next.length, 1);
  assert.notEqual(first.candidates[0].property_key, second.candidates[0].property_key);
});
run('WFS1.1 does not pretend startIndex extension is universally supported', () => {
  const r = geojsonPage(
    collection(),
    url.replace('version=2.0.0', 'version=1.1.0').replace('count=2', 'maxFeatures=2'),
    profile,
    now,
  );
  assert.equal(r.next.length, 0);
  assert.match(r.review, /paging|server_limit/);
});
const gml = (attribute = '', memberName = 'featureMember', price = '12000') =>
  `<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs" xmlns:gml="http://www.opengis.net/gml" xmlns:gis="http://example.de/gis" ${attribute}><gml:${memberName}><gis:offer gml:id="id1"><gis:TITEL>Baugrundstück</gis:TITEL><gis:Preis_EUR>${price}</gis:Preis_EUR><gis:GRUNDSTUECKSGROESSE>500 m²</gis:GRUNDSTUECKSGROESSE></gis:offer>${memberName === 'featureMembers' ? '<gis:offer gml:id="id2"><gis:TITEL>Bauland</gis:TITEL></gis:offer>' : ''}</gml:${memberName}></wfs:FeatureCollection>`;
run('GML missing numberMatched is unknown rather than zero', () => {
  const r = gmlPage(gml(), url, profile, now);
  assert.equal(r.total_available_records, null);
  assert.equal(r.candidates.length, 1);
});
run('GML featureMembers supports every contained object', () => {
  const r = gmlPage(gml('', 'featureMembers'), url, profile, now);
  assert.equal(r.candidates.length, 2);
});
run('GML numberOfFeatures is returned page count, not total matched', () => {
  const r = gmlPage(
    gml('numberOfFeatures="1"'),
    url.replace('version=2.0.0', 'version=1.1.0'),
    profile,
    now,
  );
  assert.equal(r.total_available_records, null);
});
run('GML dot-decimal EUR column is not multiplied by 100', () => {
  const r = gmlPage(gml('', 'featureMember', '123.45'), url, profile, now);
  assert.equal(r.candidates[0].price_eur, 123.45);
});
run('WFS exceptions stay exceptions', () => {
  assert.throws(
    () =>
      gmlPage(
        '<ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows"><ows:Exception/></ows:ExceptionReport>',
        url,
        profile,
        now,
      ),
    /Dienstausnahme/,
  );
});
run('Provisions-free private seller is not broker', () => {
  const r = mediation(
    'Grundstück von Privat, ohne Courtage.',
    'https://www.kleinanzeigen.de/s-anzeige/x/123-207',
  );
  assert.equal(r.broker_indicated, false);
  assert.equal(r.seller_role_claim, 'private');
  assert.equal(r.commission_free_claim, true);
});
run('Broker selling provisions-free remains broker', () => {
  const r = mediation(
    'Immobilienmakler verkauft provisionsfrei.',
    'https://www.kleinanzeigen.de/s-anzeige/x/123-207',
  );
  assert.equal(r.broker_indicated, true);
  assert.equal(r.commission_free_claim, true);
});
run('No additional buyer commission alone is not broker proof', () => {
  const r = mediation(
    'Keine zusätzliche Käuferprovision.',
    'https://www.kleinanzeigen.de/s-anzeige/x/123-207',
  );
  assert.equal(r.broker_indicated, false);
  assert.equal(r.commission_free_claim, true);
});
run('Negated real estate broker role does not become positive role evidence', () => {
  const r = mediation(
    'Ich bin kein Immobilienmakler. Verkauf von privat.',
    'https://www.kleinanzeigen.de/s-anzeige/x/123-207',
  );
  assert.equal(r.broker_indicated, false);
  assert.equal(r.seller_role_claim, 'private');
});
run('Commercial seller metadata is preserved without auto-broker role', () => {
  const r = withMediation({
    title: 'Baugrundstück',
    source_url: 'https://www.kleinanzeigen.de/s-anzeige/x/123-207',
    source_text: 'Bauunternehmen verkauft Grundstück.',
    seller_role_claim: 'commercial_unknown',
  });
  assert.equal(r.intermediation.seller_role_claim, 'commercial_unknown');
  assert.equal(r.intermediation.broker_indicated, false);
});
run('Contradictory fee claims are visibly unresolved', () => {
  const r = mediation(
    'Provisionsfrei. Käuferprovision: 3,57 %.',
    'https://www.kleinanzeigen.de/s-anzeige/x/123-207',
  );
  assert.equal(r.commission_conflict, true);
  assert.equal(r.commission_percent_claim, 3.57);
});
run('Fresh corrected private detail clears historical broker label', () => {
  const base = {
    id: 'ka:1',
    title: 'Acker',
    source_url: 'https://www.kleinanzeigen.de/s-anzeige/x/1-207',
    price_eur: 12000,
    area_m2: 500,
    price_kind: 'asking_price',
    extraction_stage: 'detail',
    documents: [],
    issues: [],
  };
  const old = {
    ...base,
    source_text: 'ohne Courtage',
    fetched_at: '2026-10-01T00:00:00Z',
    intermediation: { broker_indicated: true },
  };
  const fresh = { ...base, source_text: 'Verkauf von Privat, ohne Courtage', fetched_at: now };
  const r = normalizeOffer(mergeListing(old, fresh));
  assert.equal(r.intermediation.broker_indicated, false);
  assert.equal(r.intermediation.seller_role_claim, 'private');
});
run('Land-/Forstwirtschaft shared category does not prove forest', () => {
  const r = classify('Ackerland, Grundstücksart Land-/Forstwirtschaft');
  assert.equal(r.issues.includes('Wald / Forst'), false);
  assert.equal(r.solar_status, 'needs_review');
});
run('Land- und Forstwirtschaft shared category does not prove forest', () => {
  const r = classify('Wiese, Grundstücksart Land- und Forstwirtschaft');
  assert.equal(r.issues.includes('Wald / Forst'), false);
});
run('Landwirtschaft/Forstwirtschaft shared category does not prove forest', () => {
  const r = classify('Wiese, Grundstücksart Landwirtschaft/Forstwirtschaft');
  assert.equal(r.issues.includes('Wald / Forst'), false);
});
run('Explicit forest remains forest despite shared category', () => {
  const r = classify('Waldgrundstück, Grundstücksart Land-/Forstwirtschaft');
  assert.equal(r.issues.includes('Wald / Forst'), true);
});
run('Xing share endpoint is not an offer crawl target', () => {
  assert.equal(
    followOfferLink({
      url: 'https://www.xing.com/spi/shares/new?url=https%3A%2F%2Fmunicipal.de%2Fgrundstuecke',
      title: 'Grundstück teilen',
    }),
    false,
  );
});
run('Regular municipal offer URL remains crawled', () => {
  assert.equal(
    followOfferLink({
      url: 'https://www.straelen.de/grundstuecke/angebot-123',
      title: 'Baugrundstück',
    }),
    true,
  );
});
