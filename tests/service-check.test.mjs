import assert from 'node:assert/strict';
import test from 'node:test';
import { checkServices, PROBES, servicesText } from '../src/service-check.mjs';

test('a service that fails or knows nothing at a known place is reported', async () => {
  const th = { th: PROBES.th };
  const dead = await checkServices(async () => {
    throw new Error('Inhalt ist keine unterstützte Quelle.');
  }, th);
  assert.deepEqual(
    dead.map((r) => [r.name, r.ok]),
    [
      ['Kataster', false],
      ['Bauland', false],
      ['Hang', false],
      ['Hochwasser', false],
    ],
  );
  assert.match(servicesText(dead), /FEHLER {2}th {2}Hang/);
  // An empty answer is no proof that the service works.
  const empty = await checkServices(async () => ({ text: '' }), th);
  assert.ok(empty.every((r) => !r.ok));
});

test('heights around a point make the slope check pass', async () => {
  const fetcher = async (url) => {
    const box = new URL(url).searchParams.get('BBOX');
    const x = Number(box?.split(',')[0] ?? 0);
    return { text: `<value_0>${(x / 10).toFixed(2)}</value_0>` };
  };
  const rows = await checkServices(fetcher, { th: PROBES.th });
  assert.equal(rows.find((r) => r.name === 'Hang').ok, true);
});
