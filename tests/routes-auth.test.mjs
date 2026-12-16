import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { createWorker } from '../src/worker.mjs';
import { ACTION_SCHEMAS, scout } from '../src/scout.mjs';

const origin = 'https://fixture.test';
const trustedSites = { AUTH_MODE: 'trusted-sites-proxy' };
const identity = { 'oai-authenticated-user-id': 'alice' };

function api(path, args, headers = identity, base = origin) {
  return new Request(base + path, { method: 'POST', headers, body: JSON.stringify(args) });
}

function mcp(method, params, headers = identity) {
  return api('/mcp', { jsonrpc: '2.0', id: 1, method, params }, headers);
}

test('direct API and MCP requests require an explicitly configured identity source', async () => {
  const params = { name: 'groundscout', arguments: { action: 'describe' } };
  for (const env of [{}, { AUTH_MODE: 'true' }]) {
    assert.equal((await worker.fetch(api('/api/tool', params), env)).status, 401);
    assert.equal((await worker.fetch(mcp('tools/call', params), env)).status, 401);
  }
  assert.equal((await worker.fetch(api('/api/tool', params, {}), trustedSites)).status, 401);
  assert.equal((await worker.fetch(mcp('tools/call', params, {}), trustedSites)).status, 401);
  assert.equal(
    (await worker.fetch(api('/api/tool', params, identity, 'http://127.0.0.1:4173'))).status,
    401,
  );
  assert.equal((await worker.fetch(api('/api/tool', params), trustedSites)).status, 200);
  assert.equal((await worker.fetch(mcp('tools/call', params), trustedSites)).status, 200);
  assert.equal((await worker.fetch(mcp('tools/list'))).status, 200);
});

test('the development adapter obtains identity from server code', async () => {
  const localWorker = createWorker(() => 'local-developer');
  const response = await localWorker.fetch(api('/api/plan', {}, {}));
  assert.equal(response.status, 200);
});

test('routes preserve aliases, downloads, origin restrictions and fallbacks', async () => {
  const request = (path) => new Request(origin + path);
  const workflow = await worker.fetch(request('/workflow.md'));
  const longSearch = await worker.fetch(request('/langsuche.md'));
  assert.equal(
    workflow.headers.get('content-disposition'),
    longSearch.headers.get('content-disposition'),
  );
  assert.equal(await workflow.text(), await longSearch.text());
  assert.equal((await worker.fetch(request('/api/tools'))).status, 200);
  assert.equal((await worker.fetch(request('/mcp'))).headers.get('allow'), 'POST');
  assert.equal((await worker.fetch(request('/api/plan'))).status, 401);
  assert.equal(
    (
      await worker.fetch(
        api('/api/plan', {}, { ...identity, origin: 'https://other.example' }),
        trustedSites,
      )
    ).status,
    403,
  );
  assert.equal((await worker.fetch(api('/api/unknown', {}), trustedSites)).status, 404);
  assert.equal((await worker.fetch(request('/unknown'))).status, 404);
});

test('Scout dispatch keeps action-specific validation metadata', async () => {
  const description = await scout({ action: 'describe', parameters: { action_name: 'backfill' } });
  assert.equal(description.input_schema, ACTION_SCHEMAS.backfill);
  await assert.rejects(
    () => scout({ action: 'backfill', parameters: { job_id: 'job', limit: 500 } }),
    {
      action: 'backfill',
      validation_schema: ACTION_SCHEMAS.backfill,
    },
  );
});

test('asynchronous identity checks fail closed on API and MCP', async () => {
  const params = { name: 'groundscout', arguments: { action: 'describe' } };
  for (const resolver of [
    async () => null,
    async () => {
      throw new Error('invalid session');
    },
    async () => ({}),
    async () => '  ',
  ]) {
    const app = createWorker(resolver);
    assert.equal((await app.fetch(api('/api/tool', params))).status, 401);
    assert.equal((await app.fetch(mcp('tools/call', params))).status, 401);
  }
  assert.equal(
    (await createWorker(async () => 'verified').fetch(api('/api/tool', params))).status,
    200,
  );
});
