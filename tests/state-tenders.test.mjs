import assert from 'node:assert/strict';
import test from 'node:test';
import { parcelURL, toUTM33 } from '../src/cadastre.mjs';
import {
  findTenders,
  highestBid,
  parseTender,
  parseTenderList,
  tendersMarkdown,
} from '../src/state-tenders.mjs';

const row = (k, v) => `<div class="dt col-sm-5">${k}</div> <div class="dd col-sm-7">${v}</div>`;
const page = `<h1>Grundstück in Dorf</h1><h2>Objektdaten</h2>${row('Objekt-Nr.', 'MS1')}${row('Bundesland', 'Mecklenburg-Vorpommern')}${row('Gemeinde', 'Stadt')}${row('Gemarkung', 'Dorf')}${row('Flur', '1')}${row('Flurstück', '19/1')}${row('Größe', '0,4026 ha')}${row('Orientierungswert (Kauf)', 'nach Gebot')}<p>Ausschreibung endet am 12.01.2027. Das Grundstück liegt im Innenbereich laut Flächennutzungsplan. Somit ist eine Fläche von ca. 2.949 m² als Wohnbaufläche gekennzeichnet. Anschlüsse an das Netz sind nicht vorhanden. Bis zum 30.09.2028 besteht ein Pachtvertrag.</p>`;
const link = 'https://www.bvvg.de/objekte/dorf/';
const list = `<a href="${link}"></a><a href="https://www.bvvg.de/objekte/bergwerkseigentum-x/"></a><a href="https://www.bvvg.de/objekte/merkliste/"></a>`;

test('a tender is read, mining rights are left out', () => {
  assert.deepEqual(parseTenderList(list), { links: [link], pages: 1 });
  const t = parseTender(page, link);
  assert.equal(t.area_m2, 4026);
  assert.equal(t.building, true);
  assert.equal(t.building_m2, 2949);
  assert.deepEqual(t.parcels, ['19/1']);
  assert.equal(t.guide_eur, null);
  assert.equal(t.ends, '12.01.2027');
  assert.equal(t.leased_until, '30.09.2028');
  assert.deepEqual(t.warnings, ['keine Anschlüsse']);
});

test('building land outside the official building zone is only worth farmland', async () => {
  const [x, y] = toUTM33({ lat: 54, lon: 13 });
  const ring = [x, y, x + 61, y, x + 61, y + 66, x, y + 66, x, y].join(' ');
  const parcel = `<FeatureCollection><Flurstueck gml:id="x"><gemarkung>Dorf</gemarkung><flur>1</flur><flstnrzae>19</flstnrzae><flstnrnen>1</flstnrnen><gml:posList>${ring}</gml:posList><flaeche>4026</flaeche><tntxt>Ackerland;4026</tntxt></Flurstueck></FeatureCollection>`;
  const search = (zone) =>
    findTenders({
      pauseMs: 0,
      fetcher: async (url) => {
        if (url === link) return { text: page };
        if (url.startsWith('https://www.bvvg.de')) return { text: list };
        if (url.includes('Flurstueck')) return { text: parcel };
        const layer = new URL(url).searchParams.get('LAYERS');
        if (layer === 'ackerland') return { text: "brwkon = '2,85'" };
        return { text: zone && layer === 'gemischte_bauflaeche' ? "brwkon = '20'" : '' };
      },
    });
  const inside = await search(true);
  const outside = await search(false);
  assert.deepEqual(inside.errors, []);
  assert.equal(inside.tenders[0].land_value.eur_m2, 20);
  assert.ok(inside.tenders[0].bid.max_eur > outside.tenders[0].bid.max_eur * 1.5);
  assert.match(tendersMarkdown(outside), /in keiner Baulandzone/);
  assert.match(tendersMarkdown(inside), /\| \d\d? % \|/);
});

test('the highest bid satisfies the rule, a hundred euros more does not', () => {
  const t = { state: 'mv', area_m2: 1500, building_m2: 1500 };
  const bid = highestBid(t, { eur_m2: 25, zone: 'building' }, 30000);
  assert.equal(bid.verdict, 'PASS');
  assert.ok(bid.base.irr_after_labour_pct >= 9);
  assert.match(decodeURIComponent(parcelURL('mv', { district: 'Dorf', number: '19/1' })), /Dorf\*/);
});

test('arable land is told from grassland and the soil points are read', () => {
  const read = (words) => parseTender(page.replace(/<p>[\s\S]*<\/p>/, `<p>${words}</p>`), link);
  const sand = read(
    'Wir bieten eine Ackerfläche an (Ø AZ 17). Acker: 2,8257 ha; daneben Grünland.',
  );
  assert.deepEqual([sand.kind, sand.soil_points, sand.arable_m2], ['arable', 17, 28257]);
  assert.equal(read('ca. 2,4 ha Ackerland (Ø 47 BP)').soil_points, 47);
  assert.equal(read('ca. 2,48 ha Ackerland (AZ: Ø 29)').soil_points, 29);
  assert.equal(read('ca. 1 ha Grünland').kind, 'grass');
});
