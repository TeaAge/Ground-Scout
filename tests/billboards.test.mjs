import assert from 'node:assert/strict';
import test from 'node:test';
import { BOARD, boardCase, boardMarkdown, judgeBoards, leastLet } from '../src/billboards.mjs';

test('the settled month of the boards adds up by hand', () => {
  const r = boardCase('base', { deal: 'fixed' });
  const s = BOARD.base;
  assert.equal(r.sites, BOARD.most);
  assert.ok(
    Math.abs(
      r.settled_eur_month - (r.sites * (s.let_share * s.rent - s.ground_year / 12) - s.running),
    ) < 20,
  );
});

test('taking over a standing board needs no building money', () => {
  const site = { rent_eur: 60 };
  assert.ok(
    boardCase('base', { deal: 'let', site }).capital_eur < boardCase('base').capital_eur / 3,
  );
});

test('every way to run boards fails the rule with the fixed assumptions', () => {
  for (const options of [
    { deal: 'share' },
    { deal: 'fixed' },
    { deal: 'let', site: { rent_eur: 60 } },
  ])
    assert.equal(judgeBoards(options).verdict, 'REJECT');
  assert.equal(leastLet({ deal: 'fixed' }), null);
  assert.ok(leastLet({ change: { rent: 600 } }) < 1);
  assert.match(boardMarkdown(), /abgelehnt/);
});
