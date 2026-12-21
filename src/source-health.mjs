// Source and adapter health monitor aggregated from owner-scoped search_tasks reports.
// Surfaces success/block/error/review ratios, zero-hit pages, and last successful observation per host and adapter kind.

import { validate } from './finance.mjs';
import { evidenceDB } from './evidence.mjs';

const object = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

export const SOURCE_HEALTH_SCHEMA = object({
  job_id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,120}$' },
  limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
  format: { type: 'string', enum: ['markdown', 'json'], default: 'markdown' },
});

const pct = (part, total) => (total > 0 ? Math.round((part / total) * 1000) / 10 : null);

function classifyHealth(entry) {
  const attempted = entry.done + entry.blocked + entry.error + entry.review + entry.held;
  if (attempted === 0) return 'pending';
  const badRatio = (entry.blocked + entry.error) / attempted;
  if (entry.done === 0 && badRatio >= 0.5) return 'blocked_or_failing';
  if (badRatio >= 0.3 || entry.review / attempted >= 0.4) return 'degraded';
  return 'healthy';
}

function renderSourceHealthMarkdown(data) {
  const lines = [
    '# Quellengesundheit & Adapter-Monitor',
    `Umfang: ${data.job_id ? 'Suchlauf ' + data.job_id : 'Alle eigenen Suchläufe'} · Aufgaben ausgewertet: ${data.summary.total_tasks} · Quellen/Adapter-Paare: ${data.summary.total_sources}`,
    `Gesamtstatus: ${data.summary.done} erledigt · ${data.summary.blocked} gesperrt · ${data.summary.error} Fehler · ${data.summary.review} Prüfung · ${data.summary.zero_hit_pages} 0-Treffer-Seiten`,
    'Hinweis: Technische Erreichbarkeit ist kein Vollständigkeitsnachweis (`market_complete: false`). Gesperrte Quellen werden nicht umgangen.',
    '',
    '| Host | Adapter/Typ | Status | Erfolg | Gesperrt | Fehler | Prüfung | 0-Treffer | Letzter Erfolg |',
    '|---|---|---|---:|---:|---:|---:|---:|---|',
  ];
  if (!data.sources.length) {
    lines.push('| — | — | pending | — | — | — | — | 0 | — |');
  } else {
    for (const s of data.sources) {
      lines.push(
        `| ${s.host} | ${s.kind} | ${s.health_status} | ${s.success_rate_percent ?? '—'} % (${s.done}/${s.attempted}) | ${s.blocked_rate_percent ?? '—'} % (${s.blocked}) | ${s.error_rate_percent ?? '—'} % (${s.error}) | ${s.review_rate_percent ?? '—'} % (${s.review}) | ${s.zero_hit_pages} | ${s.last_success_at ? s.last_success_at.slice(0, 19) : '—'} |`,
      );
    }
  }
  return lines.join('\n') + '\n';
}

export async function sourceHealth(input, ctx) {
  const o = validate(SOURCE_HEALTH_SCHEMA, input || {});
  const db = evidenceDB(ctx);

  if (o.job_id) {
    const owned = await db
      .prepare('SELECT id FROM search_jobs WHERE id=? AND owner_id=?')
      .bind(o.job_id, ctx.userId)
      .first();
    if (!owned) throw new Error('Eigener Suchlauf nicht gefunden.');
  }

  const where = o.job_id ? 'owner_id=? AND job_id=?' : 'owner_id=?';
  const args = o.job_id ? [ctx.userId, o.job_id] : [ctx.userId];

  const rows = (
    await db
      .prepare(
        `SELECT host, kind, status, report, updated_at FROM search_tasks WHERE ${where} ORDER BY updated_at DESC LIMIT 5000`,
      )
      .bind(...args)
      .all()
  ).results;

  const groups = new Map();
  const summary = {
    total_tasks: rows.length,
    total_sources: 0,
    done: 0,
    queued: 0,
    blocked: 0,
    error: 0,
    review: 0,
    held: 0,
    deferred: 0,
    waiting_agent: 0,
    zero_hit_pages: 0,
  };

  for (const row of rows) {
    const key = `${row.host}|${row.kind}`;
    if (!groups.has(key)) {
      groups.set(key, {
        host: row.host,
        kind: row.kind,
        total_tasks: 0,
        done: 0,
        queued: 0,
        blocked: 0,
        error: 0,
        review: 0,
        held: 0,
        deferred: 0,
        waiting_agent: 0,
        zero_hit_pages: 0,
        records_observed: 0,
        last_success_at: null,
        last_activity_at: null,
      });
    }
    const g = groups.get(key);
    g.total_tasks++;
    if (Object.hasOwn(g, row.status)) g[row.status]++;
    if (Object.hasOwn(summary, row.status)) summary[row.status]++;
    if (!g.last_activity_at || (row.updated_at && row.updated_at > g.last_activity_at)) {
      g.last_activity_at = row.updated_at;
    }

    if (row.status === 'done') {
      if (!g.last_success_at || (row.updated_at && row.updated_at > g.last_success_at)) {
        g.last_success_at = row.updated_at;
      }
      if (row.report) {
        try {
          const rep = JSON.parse(row.report);
          const count =
            typeof rep.records === 'number'
              ? rep.records
              : typeof rep.candidates === 'number'
                ? rep.candidates
                : typeof rep.added === 'number'
                  ? rep.added
                  : null;
          if (count === 0) {
            g.zero_hit_pages++;
            summary.zero_hit_pages++;
          } else if (typeof count === 'number' && count > 0) {
            g.records_observed += count;
          }
        } catch {
          // Ignore malformed report JSON
        }
      }
    }
  }

  const sources = [...groups.values()]
    .map((g) => {
      const attempted = g.done + g.blocked + g.error + g.review + g.held;
      return {
        ...g,
        attempted,
        success_rate_percent: pct(g.done, attempted),
        blocked_rate_percent: pct(g.blocked, attempted),
        error_rate_percent: pct(g.error, attempted),
        review_rate_percent: pct(g.review, attempted),
        health_status: classifyHealth(g),
      };
    })
    .sort(
      (a, b) =>
        b.blocked + b.error + b.review - (a.blocked + a.error + a.review) ||
        b.total_tasks - a.total_tasks ||
        a.host.localeCompare(b.host),
    );

  summary.total_sources = sources.length;

  const result = {
    status: 'ok',
    job_id: o.job_id || null,
    summary,
    sources: sources.slice(0, o.limit),
    market_complete: false,
    format: o.format,
  };
  if (o.format === 'markdown') result.text = renderSourceHealthMarkdown(result);
  return result;
}
