// App-wide Console (Postman-style bottom panel): one stream of script logs and
// network entries across every send, kept in memory for the session only.
export const CONSOLE_LIMIT = 1000;
// Bodies are clipped so 1000 entries cannot pin hundreds of MB in memory.
export const CONSOLE_BODY_LIMIT = 64 * 1024;
const clip = (text) => {
  const s = typeof text === 'string' ? text : String(text ?? '');
  return s.length > CONSOLE_BODY_LIMIT ? `${s.slice(0, CONSOLE_BODY_LIMIT)}\n… (truncated, ${s.length} chars)` : s;
};

let seq = 0;
const nextId = () => `c_${Date.now().toString(36)}_${(seq++).toString(36)}`;

/**
 * Entries for one send, in execution order: pre-request logs, warnings, the
 * network call, then test logs. Inputs must already be secret-masked.
 */
export function consoleEntriesForSend({ at, preLogs = [], warnings = [], request, result, testLogs = [] }) {
  const log = (entry, phase) => ({ id: nextId(), at, kind: 'log', phase, level: entry.level || 'log', text: entry.text });
  const sent = result?.sent || {};
  const network = request && {
    id: nextId(),
    at,
    kind: 'network',
    level: result?.ok ? 'log' : 'error',
    method: sent.method || request.method,
    url: sent.url || request.url,
    request: { headers: sent.headers || [], body: clip(sent.body) },
    response: result?.ok
      ? {
          status: result.status,
          statusText: result.statusText || '',
          timeMs: result.timings?.totalMs ?? result.timeMs,
          size: result.size,
          headers: result.headers || [],
          body: result.isBinary ? '(binary body)' : clip(result.body),
        }
      : null,
    error: result?.ok ? null : result?.error || 'Request failed',
  };
  return [
    ...preLogs.map((e) => log(e, 'pre-request')),
    ...warnings.map((e) => log(e, 'warning')),
    ...(network ? [network] : []),
    ...testLogs.map((e) => log(e, 'post-response')),
  ];
}

/** Append and keep only the newest CONSOLE_LIMIT entries. */
export function appendConsole(prev, entries) {
  const next = prev.concat(entries);
  return next.length > CONSOLE_LIMIT ? next.slice(-CONSOLE_LIMIT) : next;
}

/** `filter` is 'all', 'network', or a log level (log/info/warn/error). */
export function filterConsole(entries, filter, query = '') {
  const q = query.trim().toLowerCase();
  return entries.filter((e) => {
    if (filter === 'network' && e.kind !== 'network') return false;
    // Failed requests count as errors; successful network entries only show under All/Network.
    if (filter !== 'all' && filter !== 'network' && (e.level !== filter || (e.kind === 'network' && filter !== 'error'))) return false;
    if (!q) return true;
    return (e.kind === 'network' ? `${e.method} ${e.url}` : e.text).toLowerCase().includes(q);
  });
}
