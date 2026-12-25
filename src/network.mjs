import { VERSION } from './versions.mjs';
import { CURATED_HOSTS } from './source-catalog.mjs';
const robotsCache = new Map(),
  dnsCache = new Map(),
  pageCache = new Map(),
  pending = new Map();
const queue = [];
let active = 0;
const starts = new Map();
let cacheBytes = 0;
const HEADERS = {
  'user-agent': `GrundScout/${VERSION} (+private property research; resumable requests)`,
  // Plain text and the rest too: strict servers answer 406 for robots.txt and map services otherwise.
  accept:
    'text/html, application/xhtml+xml, application/json, application/xml, text/plain, application/pdf;q=0.8, */*;q=0.1',
};
export function publicURL(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    // Unparsable URL stays undefined and is rejected by the check below.
  }
  if (!u || u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443'))
    throw new Error('Öffentliche HTTPS-Adresse ohne Zugangsdaten und Sonderport erforderlich.');
  const h = u.hostname.toLowerCase().replace(/\.+$/, '');
  u.hostname = h;
  if (
    !h.includes('.') ||
    h.includes(':') ||
    /^\d+(?:\.\d+){3}$/.test(h) ||
    /(?:^|\.)(?:localhost|local|internal|lan|onion|test|invalid)$/.test(h) ||
    h === 'metadata.google.internal'
  )
    throw new Error('Lokale, interne und IP-Adressen sind nicht abrufbar.');
  u.hash = '';
  for (const k of [...u.searchParams.keys()])
    if (/^utm_|^(?:fbclid|gclid)$/i.test(k)) u.searchParams.delete(k);
  return u;
}
function parseIPv6(ip) {
  const v = String(ip || '')
    .trim()
    .toLowerCase();
  if (!v || v.includes('%') || v.includes('.')) return null;
  const halves = v.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [],
    right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && left.length + right.length >= 8) return null;
  const valid = (g) => /^[0-9a-f]{1,4}$/.test(g);
  if (!left.every(valid) || !right.every(valid)) return null;
  const fill = halves.length === 2 ? new Array(8 - left.length - right.length).fill(0) : [];
  return [...left.map((g) => parseInt(g, 16)), ...fill, ...right.map((g) => parseInt(g, 16))];
}
export function publicIP(ip) {
  if (typeof ip !== 'string') return false;
  if (ip.includes(':')) {
    const h = parseIPv6(ip);
    if (!h) return false;
    // Allow only Global Unicast 2000::/3, excluding special-purpose IANA blocks.
    if (h[0] < 0x2000 || h[0] > 0x3fff) return false;
    if (h[0] === 0x2002) return false; // 6to4 (can embed private IPv4)
    if (h[0] === 0x2001) {
      if (h[1] === 0x0000) return false; // Teredo 2001::/32
      if (h[1] === 0x0db8) return false; // Documentation 2001:db8::/32
      if (h[1] === 0x0002 && h[2] === 0x0000) return false; // Benchmarking 2001:2::/48
      if ((h[1] & 0xfff0) === 0x0010 || (h[1] & 0xfff0) === 0x0020) return false; // ORCHID / ORCHIDv2
    }
    return true;
  }
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((v) => !Number.isInteger(v) || v < 0 || v > 255)) return false;
  const [a, b, c] = p;
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}
async function queryDoH(host, type) {
  const r = await fetch(
    'https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(host) + '&type=' + type,
    {
      headers: { accept: 'application/dns-json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!r.ok) throw new Error('Öffentliche DNS-Prüfung nicht verfügbar.');
  const d = await r.json();
  return (d.Answer || []).filter((a) => a.type === 1 || a.type === 28).map((a) => a.data);
}
async function publicDNS(host) {
  if (CURATED_HOSTS.has(host)) return;
  const old = dnsCache.get(host);
  if (old && Date.now() - old < 60000) return;
  const [v4, v6] = await Promise.all([queryDoH(host, 'A'), queryDoH(host, 'AAAA')]);
  const ips = [...v4, ...v6];
  if (!ips.length || ips.some((ip) => !publicIP(ip)))
    throw new Error('Quelle hat keine ausschließlich öffentliche Zieladresse.');
  dnsCache.set(host, Date.now());
  if (dnsCache.size > 100) dnsCache.delete(dnsCache.keys().next().value);
}
export function allowedByRobots(text, path, agent = 'grundscout') {
  let agents = [],
    rules = [],
    groups = [],
    hasRules = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(),
      i = line.indexOf(':');
    if (i < 0) continue;
    const k = line.slice(0, i).trim().toLowerCase(),
      v = line.slice(i + 1).trim();
    if (k === 'user-agent') {
      if (hasRules) {
        groups.push({ agents, rules });
        agents = [];
        rules = [];
        hasRules = false;
      }
      agents.push(v.toLowerCase());
    } else if ((k === 'allow' || k === 'disallow') && agents.length) {
      hasRules = true;
      if (v) rules.push({ allow: k === 'allow', pattern: v });
    }
  }
  groups.push({ agents, rules });
  const specificity = (g) =>
    Math.max(
      -1,
      ...g.agents.map((a) => (a === '*' ? 0 : agent.toLowerCase().includes(a) ? a.length : -1)),
    );
  const best = Math.max(-1, ...groups.map(specificity));
  const matches = groups
    .filter((g) => specificity(g) === best && best >= 0)
    .flatMap((g) => g.rules)
    .filter((r) => {
      const anchored = r.pattern.endsWith('$'),
        rawPattern = anchored ? r.pattern.slice(0, -1) : r.pattern,
        collapsed = rawPattern.replace(/\*+/g, '*'),
        pattern = collapsed.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      return new RegExp('^' + pattern + (anchored ? '$' : '')).test(path);
    })
    .sort(
      (a, b) =>
        b.pattern.replace(/\*/g, '').length - a.pattern.replace(/\*/g, '').length ||
        Number(b.allow) - Number(a.allow),
    );
  return !matches.length || matches[0].allow;
}
// A host that refused once (401, 403, 429, captcha) is not asked again in the same run; the entry
// expires after some hours so that a long-lived server does not forget to ever look again.
const refused = new Map();
const REFUSAL_MS = 6 * 3600000;
export const forgetRefusals = () => refused.clear();
// Callers tell a closed service apart from a broken one by this code.
const closed = (message) => Object.assign(new Error(message), { code: 'BLOCKED' });
// GROUND_SCOUT_OHNE="kleinanzeigen.de,markt.de": sources the user leaves out, for instance because
// their terms forbid automated reading. Not even robots.txt is asked for.
const leftOut = (host) =>
  (globalThis.process?.env?.GROUND_SCOUT_OHNE ?? '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .some((name) => host === name || host.endsWith(`.${name}`));
function assertNotRefused(host) {
  if (leftOut(host)) throw closed(`${host} ist für diesen Lauf ausgeschaltet (GROUND_SCOUT_OHNE).`);
  const seen = refused.get(host);
  if (seen && Date.now() - seen.time < REFUSAL_MS)
    throw closed(
      `${host} hat den Abruf in diesem Lauf schon verweigert (${seen.why}); kein weiterer Abruf.`,
    );
}
const refuse = (host, why) => refused.set(host, { why, time: Date.now() });
async function slot(fn, host) {
  if (active >= 3) await new Promise((r) => queue.push(r));
  else active++;
  try {
    const startAt = Math.max(Date.now(), (starts.get(host) || 0) + 400);
    starts.set(host, startAt);
    while (starts.size > 500) starts.delete(starts.keys().next().value);
    const delay = startAt - Date.now();
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    return await fn();
  } finally {
    const next = queue.shift();
    if (next) next();
    else active--;
  }
}
async function rawRead(raw, options = {}) {
  let u = publicURL(raw);
  const initial = u.hostname;
  for (let n = 0; n < 4; n++) {
    if (n > 0 && options.robots_policy === 'respect') {
      const policy = await robotsFor(u);
      if (policy.status !== 'retrieved' || !allowedByRobots(policy.text, u.pathname + u.search))
        throw closed('Weiterleitung durch robots.txt nicht freigegeben.');
    }
    assertNotRefused(u.hostname);
    await publicDNS(u.hostname);
    const r = await slot(async () => {
      // Checked here because a request queued earlier may only start after the refusal.
      assertNotRefused(u.hostname);
      const response = await fetch(u, {
        method: options.method || 'GET',
        body: options.body,
        headers: { ...HEADERS, ...options.headers },
        redirect: 'manual',
        signal: AbortSignal.timeout(options.timeout_ms || 14000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return response;
      }
      const reader = response.body.getReader(),
        chunks = [];
      let size = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > (options.max_bytes || 6000000)) {
          await reader.cancel();
          throw new Error('Quelle überschreitet das Größenlimit.');
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const part of chunks) {
        bytes.set(part, offset);
        offset += part.length;
      }
      return { status: response.status, ok: true, headers: response.headers, bytes };
    }, u.hostname);
    if (r.status >= 300 && r.status < 400) {
      if (options.reject_redirect)
        throw new Error('Dokument-Weiterleitung: endgültige öffentliche URL selbst auswählen.');
      const location = r.headers.get('location');
      if (!location) throw new Error('Weiterleitung ohne Zieladresse.');
      const next = publicURL(new URL(location, u).href);
      // Some servers answer for a closed robots.txt with a redirect to their error page.
      if (options.robots_file && /\b40[13]\b/.test(next.pathname)) {
        refuse(initial, 'robots.txt verweist auf eine Sperrseite');
        throw closed('robots.txt verweist auf eine Sperrseite.');
      }
      if (
        !options.robots_file &&
        next.hostname !== initial &&
        next.hostname.replace(/^www\./, '') !== initial.replace(/^www\./, '')
      )
        throw new Error('Weiterleitung auf andere Quelle: Ziel separat registrieren.');
      u = next;
      continue;
    }
    if ([401, 403, 429].includes(r.status)) {
      refuse(u.hostname, `HTTP ${r.status}`);
      throw closed(
        'Zugriffssperre oder Abrufgrenze (HTTP ' +
          r.status +
          '); keine Umgehung und keine automatische Wiederholung.',
      );
    }
    if (!r.ok)
      throw Object.assign(new Error('Quelle antwortet mit HTTP ' + r.status), {
        status: r.status,
      });
    const contentType = r.headers.get('content-type') || '',
      bytes = r.bytes,
      size = bytes.length;
    if (
      contentType &&
      !/text\/|application\/(?:pdf|json|xml|gml|vnd\.ogc\.gml|[\w.+-]+\+json|[\w.+-]+\+xml|[\w.+-]+_xml|xhtml|rss|atom|octet-stream)/i.test(
        contentType,
      )
    )
      throw new Error('Inhalt ist keine unterstützte HTML-, Text-, XML-, JSON- oder PDF-Quelle.');
    let encoding = /charset=([\w-]+)/i.exec(contentType)?.[1] || null;
    const isPDF =
      /application\/pdf/i.test(contentType) ||
      /^%PDF/.test(new TextDecoder('ascii').decode(bytes.subarray(0, 5)));
    let text = null;
    if (!isPDF) {
      if (!encoding) {
        const head = new TextDecoder('ascii').decode(bytes.subarray(0, 2048));
        encoding =
          /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ||
          /<meta[^>]+content=["'][^"']*charset=([\w-]+)/i.exec(head)?.[1] ||
          'utf-8';
      }
      if (/^iso-?8859-1$/i.test(encoding)) encoding = 'windows-1252';
      else if (/^iso-?8859-15$/i.test(encoding)) encoding = 'iso-8859-15';
      try {
        text = new TextDecoder(encoding).decode(bytes);
      } catch {
        text = new TextDecoder('utf-8').decode(bytes);
      }
      if (
        /<title>\s*(?:just a moment|access denied|robot check|security check)|(?:cf-chl-|g-recaptcha|hcaptcha)[\s\S]{0,100}(?:challenge|verify)|(?:verify you are human|bestätigen sie.{0,30}(?:mensch|kein roboter))/i.test(
          text,
        )
      ) {
        refuse(u.hostname, 'Captcha');
        throw new Error('Technische Bot-/CAPTCHA-Abfrage; Abruf abgebrochen.');
      }
    }
    return {
      url: u.href,
      text,
      bytes,
      content_type: contentType,
      byte_length: size,
      fetched_at: new Date().toISOString(),
    };
  }
  throw new Error('Zu viele Weiterleitungen.');
}
async function headerKey(headers) {
  const entries = Object.entries(headers || {}).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return '';
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(entries)),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function robotsFor(u) {
  const old = robotsCache.get(u.origin);
  // An unreadable robots.txt may be a passing fault; look again soon.
  const keep = old?.result.status === 'unavailable' ? 600000 : 86400000;
  if (old && Date.now() - old.time < keep) return old.result;
  let result;
  try {
    const r = await rawRead(u.origin + '/robots.txt', { max_bytes: 300000, robots_file: true });
    result = { text: r.text || '', status: 'retrieved' };
  } catch (e) {
    // No robots.txt means no restriction.
    result = [404, 410].includes(e.status)
      ? { text: '', status: 'retrieved' }
      : { text: '', status: 'unavailable', error: e.message };
  }
  robotsCache.set(u.origin, { time: Date.now(), result });
  while (robotsCache.size > 200) robotsCache.delete(robotsCache.keys().next().value);
  return result;
}
// For the few downloads that do not go through fetchPublic, such as pictures and data files.
export async function assertAllowed(raw) {
  const u = publicURL(raw);
  const robot = await robotsFor(u);
  assertNotRefused(u.hostname);
  if (robot.status !== 'retrieved')
    throw new Error(`robots.txt von ${u.hostname} nicht lesbar; kein Abruf.`);
  if (!allowedByRobots(robot.text, u.pathname + u.search))
    throw closed(`${u.hostname} schließt diesen Abruf über robots.txt aus.`);
}
// Downloads past fetchPublic obey robots.txt and put a refusing host on the same list.
export async function fetchData(url, init) {
  await assertAllowed(url);
  const answer = await fetch(url, init);
  if ([401, 403, 429].includes(answer.status))
    refuse(new URL(answer.url || url).hostname, `HTTP ${answer.status}`);
  return answer;
}
function isMarketplace(u) {
  return /(^|\.)(kleinanzeigen|immobilienscout24|immowelt)\.de$/.test(u.hostname);
}
export async function fetchPublic(raw, options = {}) {
  const u = publicURL(raw);
  // Every automatic request respects robots.txt, whatever an old saved job says. Only a page that
  // a person asks for by address may be read with the rule merely noted, never on the portals.
  const policy =
    options.single_request && !isMarketplace(u) ? options.robots_policy || 'observe' : 'respect';
  if (u.hostname === 'www.zvg-portal.de' && /showZvg|showAnhang/.test(u.search))
    options = {
      ...options,
      headers: {
        referer: 'https://www.zvg-portal.de/index.php?button=Suchen&all=1',
        ...options.headers,
      },
    };
  if (!['respect', 'observe'].includes(options.robots_policy || 'respect'))
    throw new Error('Unbekannte robots-Strategie.');
  const robot = await robotsFor(u);
  // Also when only robots.txt was refused: that answer covers the whole host.
  assertNotRefused(u.hostname);
  const allowed =
    robot.status === 'retrieved' ? allowedByRobots(robot.text, u.pathname + u.search) : null;
  if (policy === 'respect' && allowed === false)
    throw closed('Die Quelle schließt diesen Abruf über robots.txt aus.');
  if (policy === 'respect' && robot.status === 'unavailable')
    throw new Error(
      `robots.txt nicht prüfbar (Server nicht erreichbar oder Fehlerantwort); bei Strategie respect wird nicht abgerufen. ${robot.error}`,
    );
  const key =
      policy +
      '|' +
      u.href +
      '|' +
      (options.method || 'GET') +
      '|' +
      (options.body || '') +
      '|' +
      Boolean(options.reject_redirect) +
      '|' +
      (await headerKey(options.headers)),
    old = pageCache.get(key);
  let r;
  if (!options.refresh && old && Date.now() - old.time < 900000)
    r = { ...old.result, cached: true };
  else if (pending.has(key)) r = await pending.get(key);
  else {
    const job = rawRead(u.href, { ...options, robots_policy: policy })
      .then((result) => {
        if (pageCache.has(key)) cacheBytes -= pageCache.get(key).result.byte_length * 3;
        pageCache.set(key, { time: Date.now(), result });
        cacheBytes += result.byte_length * 3;
        while (pageCache.size > 32 || cacheBytes > 12000000) {
          const first = pageCache.keys().next().value;
          cacheBytes -= pageCache.get(first).result.byte_length * 3;
          pageCache.delete(first);
        }
        return { ...result, cached: false };
      })
      .finally(() => pending.delete(key));
    pending.set(key, job);
    r = await job;
  }
  if (r.byte_length > (options.max_bytes || 6000000))
    throw new Error('Quelle überschreitet das Größenlimit.');
  return {
    ...r,
    robots: {
      policy,
      status: robot.status,
      allowed,
      error: robot.error ?? null,
      disallowed_observed: allowed === false && policy === 'observe',
    },
  };
}

export async function validatePublicTarget(raw) {
  const u = publicURL(raw);
  await publicDNS(u.hostname);
  if (isMarketplace(u)) {
    const robot = await robotsFor(u);
    if (robot.status !== 'retrieved' || !allowedByRobots(robot.text, u.pathname + u.search))
      throw new Error('Portalzugriff durch robots.txt nicht freigegeben.');
  }
  return u;
}
