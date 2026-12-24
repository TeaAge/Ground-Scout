import assert from 'node:assert/strict';
import test from 'node:test';
import {
  casePay,
  evaluateGuardian,
  guardianCase,
  guardianMarkdown,
  SCENES,
} from '../src/legal-guardian.mjs';

test('the average pay follows the legal table and the mix of the survey', () => {
  assert.equal(Math.round(casePay(1).first), 240);
  assert.equal(Math.round(casePay(1).later), 128);
  assert.ok(casePay(2).later > casePay(1).later);
});

test('a steady caseload earns the later rate and money arrives after the quarter', () => {
  const none = guardianCase({ ...SCENES.base, cases: [0] });
  // No cases: course, start and one year of costs are gone.
  assert.equal(none.profit_before_tax_eur, -17000);
  const all_old = guardianCase({ ...SCENES.base, cases: [12], taken_over: 1 });
  // Nothing for two months, then up to 12 cases: 66 case months at the later rate.
  assert.equal(all_old.years[0].earned_eur, Math.round(66 * casePay(1).later));
  assert.equal(all_old.years[0].hours, Math.round(66 * 4.1));
  const quick = guardianCase({ ...SCENES.stress, paid_after_months: 0 });
  assert.ok(quick.lowest_balance_eur > guardianCase('stress').lowest_balance_eur);
});

test('ending cases are replaced by new ones at the higher first-year rate', () => {
  const r = guardianCase({ ...SCENES.base, cases: [10, 10], taken_over: 0 });
  const second = r.years[1].earned_eur / 12 / 10;
  assert.ok(second > casePay(1).later && second < casePay(1).first);
});

test('the same strict rule as for other firms applies and the reasons are named', () => {
  const r = evaluateGuardian({ budget_eur: 20000, grade: 1 });
  assert.equal(r.verdict, 'REJECT');
  assert.ok(r.problems.some((p) => /Abbruch/.test(p)));
  assert.ok(r.base.last_year_per_hour_eur > r.stress.last_year_per_hour_eur);
  assert.ok(
    evaluateGuardian({ budget_eur: 10000, grade: 1 }).problems.some((p) => /reicht nicht/.test(p)),
  );
  const text = guardianMarkdown({ budget_eur: 20000 });
  assert.match(text, /ohne Studium \| abgelehnt/);
  assert.match(text, /Betreuungsverein/);
});
