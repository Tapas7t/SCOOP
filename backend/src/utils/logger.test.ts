import { describe, expect, it } from 'vitest';
import { redactSecrets } from './logger.js';

describe('redactSecrets', () => {
  it('redacts secret-looking keys at any depth and keeps the rest', () => {
    const out = redactSecrets({
      requestId: 'r1',
      password: 'p',
      nested: { refreshToken: 't', mongodbUri: 'u', status: 200 },
      list: [{ apiKey: 'k', ok: true }],
    });
    expect(out).toEqual({
      requestId: 'r1',
      password: '[REDACTED]',
      nested: { refreshToken: '[REDACTED]', mongodbUri: '[REDACTED]', status: 200 },
      list: [{ apiKey: '[REDACTED]', ok: true }],
    });
  });
});
