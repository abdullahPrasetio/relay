import { describe, expect, it } from 'vitest';
import { appendConsole, consoleEntriesForSend, filterConsole, CONSOLE_LIMIT, CONSOLE_BODY_LIMIT } from '../../src/lib/consoleLog.js';

const ok = {
  ok: true,
  status: 200,
  statusText: 'OK',
  timings: { totalMs: 12 },
  headers: [{ key: 'content-type', value: 'application/json' }],
  body: '{"a":1}',
  sent: { method: 'POST', url: 'http://x/y', headers: [{ key: 'Accept', value: '*/*' }], body: '{}' },
};

describe('consoleLog', () => {
  it('orders pre-request logs, warnings, network, then test logs', () => {
    const entries = consoleEntriesForSend({
      at: '2026-01-01T00:00:00.000Z',
      preLogs: [{ level: 'log', text: 'pre' }],
      warnings: [{ level: 'warn', text: 'Unresolved variable {{x}}' }],
      request: { method: 'POST', url: 'http://x/y' },
      result: ok,
      testLogs: [{ level: 'info', text: 'test' }],
    });
    expect(entries.map((e) => e.kind === 'network' ? 'net' : e.text)).toEqual(['pre', 'Unresolved variable {{x}}', 'net', 'test']);
    const net = entries[2];
    expect(net).toMatchObject({ method: 'POST', url: 'http://x/y', level: 'log', error: null });
    expect(net.response).toMatchObject({ status: 200, timeMs: 12, body: '{"a":1}' });
    expect(net.request.headers).toEqual([{ key: 'Accept', value: '*/*' }]);
    expect(new Set(entries.map((e) => e.id)).size).toBe(4);
  });

  it('records failed requests as errors and clips large bodies', () => {
    const [failed] = consoleEntriesForSend({ at: 'now', request: { method: 'GET', url: 'http://down' }, result: { ok: false, error: 'ECONNREFUSED' } });
    expect(failed).toMatchObject({ level: 'error', error: 'ECONNREFUSED', response: null, url: 'http://down' });
    const [big] = consoleEntriesForSend({ at: 'now', request: { method: 'GET', url: 'u' }, result: { ...ok, body: 'x'.repeat(CONSOLE_BODY_LIMIT + 10) } });
    expect(big.response.body.length).toBeLessThan(CONSOLE_BODY_LIMIT + 100);
    expect(big.response.body).toMatch(/truncated/);
  });

  it('caps the stream and filters by level, network, and search', () => {
    const many = Array.from({ length: CONSOLE_LIMIT + 5 }, (_, i) => ({ id: String(i), kind: 'log', level: 'log', text: `m${i}` }));
    const capped = appendConsole([], many);
    expect(capped).toHaveLength(CONSOLE_LIMIT);
    expect(capped[0].text).toBe('m5');
    const entries = consoleEntriesForSend({
      at: 'now',
      preLogs: [{ level: 'warn', text: 'careful' }, { level: 'error', text: 'boom' }],
      request: { method: 'GET', url: 'http://api/users' },
      result: ok,
    });
    expect(filterConsole(entries, 'warn').map((e) => e.text)).toEqual(['careful']);
    expect(filterConsole(entries, 'error').map((e) => e.text)).toEqual(['boom']);
    expect(filterConsole(entries, 'network')).toHaveLength(1);
    expect(filterConsole(entries, 'all', 'x/y')).toHaveLength(1);
    expect(filterConsole(entries, 'all', 'BOOM')).toHaveLength(1);
  });
});
