import { describe, expect, it } from 'vitest';
import { describeRequestError } from '../../src/lib/requestErrors.js';

describe('describeRequestError', () => {
  it('explains common connection failures', () => {
    expect(describeRequestError({ code: 'ECONNREFUSED', error: 'connect ECONNREFUSED 127.0.0.1:3000' })).toMatchObject({
      title: 'Could not send request',
      hint: expect.stringMatching(/server is running/),
    });
    expect(describeRequestError({ code: 'ENOTFOUND', error: 'getaddrinfo ENOTFOUND api.test' }).hint).toMatch(/host name/);
    expect(describeRequestError({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT', error: 'self-signed certificate' }).hint).toMatch(/certificate/);
  });

  it('names cancellations, timeouts, and script failures', () => {
    expect(describeRequestError({ code: 'ABORT_ERR', error: 'Request aborted' })).toEqual({ title: 'Request cancelled', hint: '' });
    expect(describeRequestError({ code: 'ETIMEDOUT', error: 'Request timed out after 100ms' }).title).toBe('Request timed out');
    expect(describeRequestError({ error: 'Pre-request script error: boom' }).hint).toMatch(/pre-request script/);
    expect(describeRequestError({ error: 'weird' })).toEqual({ title: 'Could not send request', hint: '' });
  });
});
