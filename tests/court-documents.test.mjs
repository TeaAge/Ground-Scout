import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addCourtDocuments,
  applyDocument,
  documentFacts,
  documentWarnings,
  mergeFacts,
} from '../src/court-documents.mjs';
import { judgeLot, saysBuildable } from '../src/auction-parcels.mjs';

const facts = (text) => documentFacts(text);

test('nur Gesagtes zählt, Verneinungen nicht', () => {
  const no = facts(
    'Das Grundstück liegt nicht im Außenbereich. Es befindet sich nicht in einem Überschwemmungsgebiet. ' +
      'Das Grundstück liegt nicht im Landschaftsschutzgebiet. Schutzgebiete: keine. ' +
      'Im Verzeichnis sind keine Baulasten eingetragen. Ein Altlastenverdacht besteht nicht.',
  );
  assert.equal(no.outside, false);
  assert.equal(no.flood, false);
  assert.deepEqual(no.protected, []);
  assert.equal(no.burden, false);
  assert.equal(no.contaminated, false);
  const yes = facts(
    'Das Grundstück liegt im Außenbereich. Es liegt in einem Überschwemmungsgebiet. ' +
      'Das Flurstück befindet sich im Landschaftsschutzgebiet. Es besteht ein Altlastenverdacht. ' +
      'Es ist eine Baulast eingetragen. Zum Flurstück gibt es keine Zufahrt. Der Acker ist verpachtet. ' +
      'Die Jahrespacht beträgt 120 € jährlich. Der Bodenrichtwert beträgt 12,50 €/m².',
  );
  assert.deepEqual(
    [yes.outside, yes.flood, yes.contaminated, yes.burden, yes.access, yes.leased],
    [true, true, true, true, false, true],
  );
  assert.deepEqual(yes.protected, ['Landschaftsschutzgebiet']);
  assert.equal(yes.rent_eur_year, 120);
  assert.equal(yes.land_value_eur_m2, 12.5);
  for (const line of documentWarnings(yes)) {
    assert.ok(line.startsWith('Gutachten: ') && line.length <= 90, line);
  }
});

test('allgemeine Erklärungen und Widersprüche ergeben nichts', () => {
  const general = facts(
    'Der Außenbereich nach § 35 BauGB umfasst alle Flächen, die nicht im Zusammenhang bebaut sind. ' +
      'Grundsatz: Im Außenbereich gilt ein Bauverbot. Der Innenbereich (§ 34 BauGB) umfasst die Ortsteile. ' +
      'Liegt ein Grundstück im Außenbereich, kann dort kaum gebaut werden. ' +
      'Unter Arrondierungsflächen werden gemeinhin nicht bebaubare Teilflächen verstanden.',
  );
  assert.deepEqual(
    [general.outside, general.inside, general.no_right_to_build, general.neighbours_only],
    [false, false, false, false],
  );
  const both = facts('Das Grundstück ist verpachtet. Das Grundstück ist nicht vermietet.');
  assert.equal(both.leased, null);
  const two = facts('Bodenrichtwert: 10 €/m². Bodenrichtwert: 20 €/m².');
  assert.equal(two.land_value_eur_m2, null);
  assert.equal(
    mergeFacts(facts('Es gibt keine Zufahrt.'), facts('Anfahrbarkeit gegeben.')).access,
    null,
  );
  assert.equal(facts(' ').scan, true);
  assert.deepEqual(documentWarnings(facts('')), ['Gutachten nur als Bild: selbst lesen.']);
});

const lot = (slug, extra = {}) => ({
  url: `https://www.zvg-pilot.de/objekt/${slug}`,
  source: 'zvg-pilot',
  title: 'Unbebautes Grundstück: Acker',
  text: '',
  price_eur: 5000,
  deadline: '2027-03-01',
  area_m2: 3000,
  kind: 'acker',
  state: 'br',
  ...extra,
});
const PDF = new TextEncoder().encode('%PDF-test');
const missing = () => Object.assign(new Error('Quelle antwortet mit HTTP 404'), { status: 404 });
function server(answer) {
  const asked = [];
  return {
    asked,
    fetcher: async (url, options) => {
      asked.push(url.split('/api/document/')[1]);
      assert.equal(options.robots_policy, 'respect');
      assert.equal(options.reject_redirect, true);
      return answer(url);
    },
  };
}
const run = (offers, fetcher, extra = {}) => {
  const errors = [];
  return addCourtDocuments(offers, {
    budget_eur: 20000,
    fetcher,
    pauseMs: 0,
    today: '2026-12-25',
    errors,
    readPages: async () => ['Das Grundstück liegt im Außenbereich. '.repeat(10)],
    ...extra,
  }).then((r) => ({ ...r, errors }));
};

test('404 ist kein Fehler, Umleitungs-Slugs werden nicht angefragt', async () => {
  const offers = [lot('1K1-2026-ort'), lot('2K2-2026-amtsgericht-ort'), lot('3K3-2026-dorf')];
  const { asked, fetcher } = server((url) => {
    if (url.includes('dorf') || url.endsWith('/1')) throw missing();
    return { bytes: PDF };
  });
  const { errors } = await run(offers, fetcher);
  assert.deepEqual(asked, ['1K1-2026-ort/0', '1K1-2026-ort/1', '3K3-2026-dorf/0']);
  assert.deepEqual(errors, []);
  assert.equal(offers[0].court_document.outside, true);
  assert.equal(offers[1].court_document, undefined);
  assert.deepEqual(offers[2].court_document, { none: true, read_at: '2026-12-25' });
});

test('403 beendet das Lesen', async () => {
  const { asked, fetcher } = server(() => {
    throw new Error('Zugriffssperre oder Abrufgrenze (HTTP 403)');
  });
  const { errors, read } = await run([lot('1K1-2026-ort'), lot('2K2-2026-ort')], fetcher);
  assert.equal(asked.length, 1);
  assert.equal(read, 0);
  assert.equal(errors.length, 1);
});

test('Wiederverwendung, Reihenfolge, Limit und vergangene Termine', async () => {
  const stored = { none: true, read_at: '2026-12-20' };
  const offers = [
    lot('1K1-2026-alt'),
    lot('2K2-2026-spaet', { deadline: '2027-05-01' }),
    lot('3K3-2026-frueh', { deadline: '2027-01-10' }),
    lot('4K4-2026-vorbei', { deadline: '2026-01-10' }),
  ];
  const { asked, fetcher } = server(() => {
    throw missing();
  });
  const { errors } = await run(offers, fetcher, {
    limit: 1,
    earlier: [lot('1K1-2026-alt', { court_document: stored })],
  });
  assert.deepEqual(asked, ['3K3-2026-frueh/0']);
  assert.deepEqual(offers[0].court_document, stored);
  assert.equal(errors[0].limit, true);
});

test('das Gutachten macht ein Los nie besser', () => {
  const doc = facts(
    'Das Grundstück liegt im Außenbereich. Es liegt in einem Überschwemmungsgebiet. '.repeat(3) +
      'Bodenrichtwert: 90 €/m².',
  );
  const o = lot('1K1-2026-ort', {
    kind: 'bauplatz',
    text: 'Baugrundstück, voll erschlossen.',
    court_document: doc,
    status: 'nur bis Höchstgebot',
    max_price_eur: 4000,
    reasons: ['Alt.'],
  });
  assert.equal(saysBuildable({ ...o, court_document: undefined }), true);
  assert.equal(saysBuildable(o), false);
  applyDocument(o);
  const once = structuredClone(o);
  applyDocument(o);
  assert.deepEqual(o, once);
  assert.equal(o.status, 'nicht prüfbar');
  assert.equal(o.max_price_eur, null);
  assert.equal(o.value_eur_m2, undefined);
  assert.equal(o.reasons[0], 'Alt.');
  const rejected = applyDocument({ ...o, status: 'abgelehnt' });
  assert.equal(rejected.status, 'abgelehnt');
  // Good news changes nothing but the text.
  const fine = lot('2K2-2026-ort', { status: 'abgelehnt', reasons: [] });
  fine.court_document = facts('Bodenrichtwert: 90 €/m². Das Grundstück liegt im Innenbereich.');
  assert.equal(applyDocument(fine).status, 'abgelehnt');
  assert.equal(fine.value_eur_m2, undefined);
  const judged = judgeLot(
    o,
    {
      parcels: [{ district: 'X', section: 1, number: '1', area_m2: 3000 }],
      use: 'acker',
      value: { eur_m2: 5, basis: 'Ackerrichtwert' },
      road_access: true,
      flood: [],
    },
    { budget_eur: 20000 },
  );
  assert.equal(judged.max_bid_eur, null);
  assert.equal(judged.status, 'nicht prüfbar');
});

test('ammunition said to be likely stops every bid, a denial does not', () => {
  const said = (text) => documentFacts(`${'Der Wald besteht aus Kiefern. '.repeat(10)}${text}`);
  const yes = [
    'Das Vorhandensein von Kampfmitteln kann als höchst wahrscheinlich gelten.',
    'Verträge Nicht bekannt Kampfmittel Kampfmittelverdachtsfläche.',
  ];
  for (const text of yes) assert.equal(said(text).ammunition, true);
  assert.equal(said('Es handelt sich um eine Kampfmittelverdachtsfläche.').ammunition, true);
  assert.equal(said('Es ist keine Kampfmittelverdachtsfläche.').ammunition, false);
  assert.ok(
    documentWarnings({ ...said('Es handelt sich um eine Kampfmittelverdachtsfläche.') }).includes(
      'Gutachten: Kampfmittelverdacht.',
    ),
  );
  assert.equal(said('Das Vorkommen von Kampfmitteln ist unwahrscheinlich.').ammunition, false);
});

test('a listed building is named, a listed neighbour is not', () => {
  const said = (text) =>
    documentWarnings(documentFacts(`${'Der Boden ist eben. '.repeat(15)}${text}`));
  const line = 'Gutachten: Gebäude unter Denkmalschutz, Abbruch kaum erlaubt.';
  assert.ok(said('Das denkmalgeschützte Stallgebäude ist Teil der Gutsanlage.').includes(line));
  assert.ok(
    !said('Auf dem Nachbargrundstück steht ein denkmalgeschütztes Wohnhaus.').includes(line),
  );
  assert.ok(!said('Das Gebäude steht nicht unter Denkmalschutz.').includes(line));
});

test('reads a land value named for building land', () => {
  const said = 'Der Bodenrichtwert für baureifes Land beträgt laut Gutachterausschuss 28,00 €/m².';
  assert.equal(facts(said).land_value_eur_m2, 28);
  // A date in between could be taken for the value: such a sentence stays unread.
  const dated = 'Der Bodenrichtwert für baureifes Land beträgt zum 01.01.2024 28,00 €/m².';
  assert.equal(facts(dated).land_value_eur_m2, null);
});
