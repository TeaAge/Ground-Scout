import test from 'node:test';
import assert from 'node:assert/strict';
import {
  marketQuestions,
  questionsFor,
  questionText,
  selectQuestions,
  knownValues,
} from '../src/market-questions.mjs';
import { marketShort } from '../src/market-short.mjs';

const lot = (more) => ({
  url: `https://example.test/${more.location}`,
  title: 'Acker',
  text: 'Ackerland',
  kind: 'acker',
  state: 'by',
  status: 'nicht prüfbar',
  price_kind: 'fest',
  price_eur: 4000,
  area_m2: 2000,
  local_value: { eur_m2: 5 },
  reasons: ['Richtwert fehlt: nur Ort bekannt, Lage des Flurstücks offen.'],
  ...more,
});
const select = (offers, options) => selectQuestions({ offers, budget_eur: 25000 }, options);
const places = (rows) => rows.map((x) => x.offer.location);

test('only offers that one answer could decide are chosen', () => {
  const rows = select([
    lot({ location: 'A' }),
    lot({ location: 'teuer', price_eur: 9000 }),
    lot({ location: 'Budget', price_eur: 30000, area_m2: 90000 }),
    lot({ location: 'Start', price_kind: 'start' }),
    lot({ location: 'abgelehnt', status: 'abgelehnt' }),
    lot({ location: 'Erbbau', text: 'Erbbaurecht' }),
    lot({ location: 'ohne Fläche', reasons: ['Fläche fehlt.'], area_m2: null }),
    lot({ location: 'ohne Wert', local_value: undefined }),
  ]);
  assert.deepEqual(places(rows), ['A']);
});

test('rank by advantage; doubts and old adverts go to the back', () => {
  const rows = select([
    lot({ location: 'gut', price_eur: 6000 }),
    lot({ location: 'alt', price_eur: 1000, age: 200 }),
    lot({ location: 'Hang', price_eur: 1000, text: 'Ackerland in Hanglage' }),
    lot({ location: 'besser' }),
  ]);
  assert.deepEqual(places(rows).slice(0, 2), ['besser', 'gut']);
  assert.deepEqual(places(rows).slice(2).sort(), ['Hang', 'alt']);
});

test('a garage needs a price well below what the usual rent bears', () => {
  const garage = (location, price_eur) =>
    lot({
      location,
      price_eur,
      kind: 'garage',
      title: 'Garage',
      text: 'Garage zu verkaufen',
      area_m2: null,
      reasons: ['Miete fehlt: keine Rendite berechnet.'],
    });
  const parking = [60, 60, 60].map((rent_eur_month) => ({ rent_eur_month, location: 'x' }));
  const offers = [garage('billig', 1500), garage('teuer', 20000)];
  const rows = select(offers, { parking });
  assert.deepEqual(places(rows), ['billig']);
  assert.match(rows[0].from, /^Miete mindestens \d+ €\/Monat\.$/);
  assert.deepEqual(select(offers), []);
});

test('the question names only what is missing, and nothing about the asker', () => {
  const said = lot({
    kind: 'bauplatz',
    location: '12345 Musterdorf',
    text: 'Flurstück 12/3, Eigentumsland, Zufahrt über die Dorfstraße, Kanal liegt an, provisionsfrei',
  });
  assert.deepEqual(
    questionsFor(said).map((q) => q.key),
    ['building', 'reason'],
  );
  const open = questionsFor(lot({ location: 'B', text: '' }));
  assert.ok(open.length >= 2 && open.length <= 5);
  assert.equal(open[0].key, 'parcel');
  const text = questionText(said);
  assert.doesNotMatch(text, /Flurstück|Provision|Budget|kaufe ich|Kaufzusage|@|\d{6}/);
});

test('the file says it is no recommendation, and the short list points to it', () => {
  const report = marketQuestions({ offers: [lot({ location: 'A' })], budget_eur: 25000 });
  assert.match(
    report,
    /Keine Empfehlung\. Antworten prüfen und erst nach Gegenprüfung entscheiden\./,
  );
  assert.match(report, /Ab welcher Antwort lohnt es sich: Amtlicher Richtwert/);
  assert.match(marketShort({ offers: [] }), /\(fragen\.md\)/);
});

test('another place in the text is a doubt, and a regional value is named as one', () => {
  const text = 'Grundstück am Ortseingang von Hagenbach';
  const [near, far] = select([
    lot({ location: '74366 Kirchheim', text, price_eur: 2000 }),
    lot({ location: '76767 Hagenbach', text }),
  ]);
  assert.equal(near.offer.location, '76767 Hagenbach');
  assert.match(JSON.stringify(far), /Text nennt Hagenbach statt des Orts der Anzeige/);
  assert.doesNotMatch(JSON.stringify(near), /Text nennt/);
  const names = knownValues(lot({ state: 'bw', district: '08235', local_value: undefined }));
  assert.match(names[0].name, /^Bezirkswert für Acker \(Karlsruhe\)$/);
});
