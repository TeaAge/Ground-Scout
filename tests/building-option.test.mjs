import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildingSigns,
  findBuildingOptions,
  optionCase,
  optionMarkdown,
  optionVerdict,
} from '../src/building-option.mjs';

test('an advert that excludes building is flagged', () => {
  const good = buildingSigns('Garten in der Ortslage, direkt an der Straße, Wasser liegt an.');
  assert.deepEqual(good, {
    signs: ['Straße', 'Anschlüsse in der Straße', 'Häuser daneben'],
    warnings: [],
  });
  assert.deepEqual(buildingSigns('Wiese im FFH, kein Bauland').warnings, [
    'Schutzgebiet',
    'Bauen ausgeschlossen',
  ]);
});

test('the needed chance falls with the plot value and a refusal costs only the application', () => {
  const cheap = optionCase({ price_eur: 10000, plot_value_eur: 80000 });
  const dear = optionCase({ price_eur: 10000, plot_value_eur: 40000 });
  assert.equal(cheap.at_risk_eur, 4100);
  assert.ok(cheap.needed_chance_pct < dear.needed_chance_pct);
  assert.equal(optionVerdict(cheap), 'ASK');
  assert.equal(optionVerdict(cheap, ['Schutzgebiet']), 'MARGINAL');
  assert.equal(optionVerdict(cheap, ['Bescheid abgelehnt']), 'REJECT');
  const loss = optionCase({ price_eur: 20000, plot_value_eur: 20000 });
  assert.equal(loss.needed_chance_pct, null);
  assert.equal(optionVerdict(loss), 'REJECT');
});

test('a refusal by the source ends the search and is reported', async () => {
  let calls = 0;
  const r = await findBuildingOptions({
    states: [['hessen', 4279]],
    pauseMs: 0,
    fetcher: async () => {
      calls++;
      throw new Error('HTTP 403');
    },
  });
  assert.ok(calls <= 5, `${calls} Abrufe nach der Ablehnung`);
  assert.deepEqual(r.candidates, []);
  assert.match(optionMarkdown(r), /## Fehler[\s\S]*403/);
});
