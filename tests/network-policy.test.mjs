import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchPublic, validatePublicTarget, assertAllowed } from '../src/network.mjs';
import worker from '../src/worker.mjs';
import pkg from '../package.json' with { type: 'json' };

test('Version shown in health, LLM help and requests follows package metadata', async (t) => {
  const request = (path) => worker.fetch(new Request('https://localhost' + path));
  assert.equal((await (await request('/health')).json()).version, pkg.version);
  assert.ok((await (await request('/llms.txt')).text()).includes(pkg.version));
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(options.headers['user-agent']);
    return new Response('User-agent: *\nAllow: /');
  });
  await fetchPublic('https://www.kleinanzeigen.de/s-test');
  assert.equal(calls.length, 2);
  assert.ok(calls.every((s) => s.startsWith('GrundScout/' + pkg.version + ' ')));
});

test('Restricted portals cannot bypass robots through old job settings, browser captures or redirects', async (t) => {
  const visited = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = new URL(url);
    if (u.hostname === 'cloudflare-dns.com')
      return Response.json({ Answer: [{ type: 1, data: '8.8.8.8' }] });
    visited.push(u.pathname);
    if (u.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /closed');
    return new Response(null, { status: 302, headers: { location: '/closed' } });
  });
  for (const host of ['www.immowelt.de', 'www.immobilienscout24.de', 'm.kleinanzeigen.de']) {
    const base = 'https://' + host;
    await assert.rejects(fetchPublic(base + '/closed', { robots_policy: 'observe' }), /robots/);
    await assert.rejects(validatePublicTarget(base + '/closed'), /robots/);
    await assert.rejects(fetchPublic(base + '/redirect'), /robots/);
  }
  assert.ok(!visited.includes('/closed'));
});

test('A host that refused once is not asked again in the same run', async (t) => {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = new URL(url);
    if (u.hostname === 'cloudflare-dns.com')
      return Response.json({ Answer: [{ type: 1, data: '8.8.8.8' }] });
    asked.push(u.host + u.pathname);
    // One host refuses already robots.txt, the other a page.
    if (u.hostname === 'closed.data-service.de') return new Response('', { status: 403 });
    if (u.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /');
    return new Response('', { status: 429 });
  });
  for (const path of ['/wfs?a=1', '/wfs?a=2'])
    await assert.rejects(fetchPublic('https://closed.data-service.de' + path), /HTTP 403/);
  await assert.rejects(fetchPublic('https://limit.data-service.de/a'), /HTTP 429/);
  await assert.rejects(fetchPublic('https://limit.data-service.de/b'), /HTTP 429/);
  assert.deepEqual(asked, [
    'closed.data-service.de/robots.txt',
    'limit.data-service.de/robots.txt',
    'limit.data-service.de/a',
  ]);
});

test('Automatic requests respect robots.txt; a missing file allows, a redirect to a refusal page does not', async (t) => {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = new URL(url);
    if (u.hostname === 'cloudflare-dns.com')
      return Response.json({ Answer: [{ type: 1, data: '8.8.8.8' }] });
    asked.push(u.host + u.pathname);
    if (u.pathname !== '/robots.txt') return new Response('ok');
    if (u.hostname === 'open.data-service.de') return new Response('', { status: 404 });
    if (u.hostname === 'shut.data-service.de') return new Response('User-agent: *\nDisallow: /');
    return new Response(null, { status: 303, headers: { location: '/error_path/403.html' } });
  });
  assert.equal((await fetchPublic('https://open.data-service.de/wfs')).text, 'ok');
  for (const host of ['shut', 'moved']) {
    const url = `https://${host}.data-service.de/wfs`;
    for (const options of [{}, { robots_policy: 'observe' }])
      await assert.rejects(fetchPublic(url, options), { code: 'BLOCKED' });
    await assert.rejects(assertAllowed(url), { code: 'BLOCKED' });
  }
  assert.ok(!asked.includes('shut.data-service.de/wfs'));
  assert.ok(!asked.includes('moved.data-service.de/wfs'));
});
