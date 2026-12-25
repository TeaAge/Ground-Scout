import assert from 'node:assert/strict';
import test from 'node:test';
import { errorLines, failedRun } from '../src/run-report.mjs';

const closed = (n) =>
  Array.from({ length: n }, (_, i) => ({
    url: `https://www.beispiel.de/seite:${i}`,
    error: 'gesperrt',
  }));

test('a closed host takes one line, single errors keep their address', () => {
  assert.deepEqual(errorLines([...closed(40), { source: 'Quelle X', error: 'leer' }]), [
    '- 40 Seiten (www.beispiel.de): gesperrt',
    '- Quelle X: leer',
  ]);
  assert.deepEqual(errorLines(closed(2)), [
    '- https://www.beispiel.de/seite:0: gesperrt',
    '- https://www.beispiel.de/seite:1: gesperrt',
  ]);
  const many = Array.from({ length: 5 }, (_, i) => ({ url: `https://a${i}.de/`, error: `x${i}` }));
  assert.equal(errorLines(many, { shown: 2 }).at(-1), '- … und 3 weitere Meldungen');
});

test('nothing read is a failure, an empty but readable market is not', () => {
  const said = [];
  const log = console.log;
  const code = process.exitCode;
  console.log = (line) => said.push(line);
  try {
    assert.equal(failedRun(0, []), false);
    assert.equal(failedRun(12, closed(3)), false);
    assert.equal(failedRun(0, closed(3)), true);
    assert.equal(process.exitCode, 1);
  } finally {
    console.log = log;
    process.exitCode = code;
  }
  assert.match(said.join('\n'), /3 Seiten \(www\.beispiel\.de\): gesperrt[\s\S]*fehlgeschlagen/);
});
