import test from 'node:test';
import assert from 'node:assert/strict';
import { auctionParcelChecks, checkedSection } from '../src/auction-parcels.mjs';
import { fromUTM } from '../src/cadastre.mjs';
import { nameDistricts, readZoning, zoningStore } from '../src/hesse-zoning.mjs';

const zone = (ref, name, x, y) =>
  `<cp:CadastralZoning gml:id="z${ref}"><gml:posList>0 0 1 1</gml:posList><cp:name><gn:text>${name}</gn:text></cp:name><cp:nationalCadastalZoningReference>${ref}</cp:nationalCadastalZoningReference><cp:referencePoint><gml:Point><gml:pos>${x} ${y}</gml:pos></gml:Point></cp:referencePoint></cp:CadastralZoning>`;
const parcel = (ref, label, area, x, y) =>
  `<cp:CadastralParcel gml:id="p${ref}${label}"><cp:areaValue uom="m2">${area}</cp:areaValue><gml:posList>${x} ${y} ${x + 30} ${y} ${x + 30} ${y + 30} ${x} ${y}</gml:posList><cp:label>${label}</cp:label><cp:nationalCadastralReference>${ref}00012______</cp:nationalCadastralReference></cp:CadastralParcel>`;
const collection = (parts) => ({ text: `<wfs:FeatureCollection>${parts.join('')}` });
const spot = [500000, 5600000];
const ZONES = [
  zone('060001', 'Musterdorf', 503000, 5601000),
  zone('060001004', '4', 503500, 5601500),
  zone('060002', 'Nachbardorf', 499000, 5599000),
];
// The same number and size stands in another district and another Flur.
const PARCELS = [
  parcel('060002004', '12', 900, 499000, 5599000),
  parcel('060001003', '12', 900, 503000, 5601000),
  parcel('060001004', '12', 900, 503500, 5601500),
];
const server = (urls = []) => {
  return async (url) => {
    urls.push(url);
    if (url.includes('CadastralZoning')) return collection(ZONES);
    if (url.includes('CadastralParcel')) return collection(PARCELS);
    return { text: '' };
  };
};
const lot = (more = {}) => {
  const { lat, lon } = fromUTM(spot, 32);
  return {
    state: 'he',
    source: 'zvg-pilot',
    title: 'Ackerland',
    text: 'Gemarkung Musterdorf, Flur 4, Flurstück 12',
    price_kind: 'verkehrswert',
    price_eur: 1000,
    area_m2: 900,
    latitude: lat,
    longitude: lon,
    url: 'https://example.org/lot',
    ...more,
  };
};

test('reads districts and Flur sheets of the zoning layer', () => {
  assert.deepEqual(readZoning(ZONES.join(''))[1], {
    ref: '060001004',
    name: '4',
    point: [503500, 5601500],
  });
});

test('Hesse: the parcel of the named district and Flur, and no other', async () => {
  const urls = [];
  const o = lot();
  const districts = zoningStore(null);
  await auctionParcelChecks([o], { fetcher: server(urls), pauseMs: 0, districts });
  assert.deepEqual(o.parcel_check.parcels, [
    { district: 'Musterdorf', section: '4', number: '12', area_m2: 900 },
  ]);
  assert.match(checkedSection([o]).join(), /\(Gemarkung Musterdorf\)/);
  assert.equal(urls.filter((u) => u.includes('CadastralZoning')).length, 1);

  const unknown = lot({ text: 'Gemarkung Anderswo, Flur 4, Flurstück 12' });
  await auctionParcelChecks([unknown], { fetcher: server(), pauseMs: 0, districts });
  assert.equal(unknown.parcel_check.parcels.length, 0);
  assert.match(unknown.reasons[0], /Gemarkung Anderswo im Kataster nicht gefunden/);
});

test('a found parcel gets the name of its district', async () => {
  const found = [
    {
      flur_ref: '060002004',
      district: 'Gemarkung 0002',
      rings: [
        [
          [1, 1],
          [2, 2],
        ],
      ],
    },
  ];
  await nameDistricts(found, server(), zoningStore(null));
  assert.equal(found[0].district, 'Nachbardorf');
});
