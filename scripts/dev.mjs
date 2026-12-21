import http from 'node:http';
import { Readable } from 'node:stream';
import { createWorker } from '../src/worker.mjs';
import { mkdirSync } from 'node:fs';
import { localDatabase } from './local-db.mjs';
const worker = createWorker(() => 'local-developer');
mkdirSync('.sites-runtime', { recursive: true });
const DB = localDatabase('.sites-runtime/grundscout.sqlite');
const workerEnv = { ...process.env, DB };
const server = http.createServer(async (req, res) => {
  try {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers))
      if (v) headers.set(k, Array.isArray(v) ? v.join(',') : v);
    const host =
      req.headers.host === 'localhost:4173' || req.headers.host === '127.0.0.1:4173'
        ? req.headers.host
        : '127.0.0.1:4173';
    const r = await worker.fetch(
      new Request('http://' + host + req.url, {
        method: req.method,
        headers,
        ...(req.method !== 'GET' && req.method !== 'HEAD'
          ? { body: Readable.toWeb(req), duplex: 'half' }
          : {}),
      }),
      workerEnv,
    );
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.writeHead(500);
    res.end(e.message);
  }
});
server.listen(4173, '127.0.0.1', () => console.log('Local URL: http://127.0.0.1:4173'));

// Stand-in for the cron trigger: background jobs continue while the dev server runs.
// DEV_BACKGROUND_INTERVAL_MS=0 switches this off.
const interval = Number(process.env.DEV_BACKGROUND_INTERVAL_MS ?? 60000);
let backgroundBusy = false;
const timer =
  interval > 0
    ? setInterval(async () => {
        if (backgroundBusy) return;
        backgroundBusy = true;
        try {
          const r = await worker.scheduled(null, workerEnv);
          for (const j of r.jobs) console.log('Background step', j.job_id, j.status, j.processed);
        } catch (e) {
          console.error('Background step failed:', e.message);
        } finally {
          backgroundBusy = false;
        }
      }, interval)
    : null;
timer?.unref();

for (const sig of ['SIGINT', 'SIGTERM'])
  process.on(sig, () => {
    if (timer) clearInterval(timer);
    server.close(() => {
      try {
        DB.close?.();
      } catch {
        // Ignore already-closed database on shutdown.
      }
      process.exit(0);
    });
  });
