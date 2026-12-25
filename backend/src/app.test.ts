import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ALLOWED_ORIGIN, createTestApp } from './test/testApp.js';

function makeApp(isDatabaseReady = () => false) {
  return createTestApp({ isDatabaseReady }).app;
}

describe('health routes', () => {
  it('GET /health → 200 with the success shape and a request id', async () => {
    const res = await request(makeApp()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { status: 'ok' } });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('GET /ready → 200 when the database is ready', async () => {
    const res = await request(makeApp(() => true)).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { status: 'ready' } });
  });

  it('GET /ready → 503 SERVICE_UNAVAILABLE when the database is not ready', async () => {
    const res = await request(makeApp()).get('/ready');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Database not connected' },
    });
  });

  it('health routes are outside the /api rate limit', async () => {
    const res = await request(makeApp()).get('/health');
    expect(res.headers.ratelimit).toBeUndefined();
  });
});

describe('error shapes', () => {
  it('unknown route → 404 NOT_FOUND', async () => {
    const res = await request(makeApp()).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Resource not found' },
    });
  });

  it('JSON body over 10kb → 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await request(makeApp())
      .post('/api/v1/anything')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ blob: 'x'.repeat(11 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' },
    });
  });

  it('malformed JSON → 400 INVALID_REQUEST', async () => {
    const res = await request(makeApp())
      .post('/api/v1/anything')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'INVALID_REQUEST', message: 'Request body is not valid JSON' },
    });
  });
});

describe('CORS', () => {
  it('rejects a disallowed origin with 403 FORBIDDEN and no allow-origin header', async () => {
    const res = await request(makeApp()).get('/health').set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Origin not allowed' },
    });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows the configured origin with credentials', async () => {
    const res = await request(makeApp()).get('/health').set('Origin', ALLOWED_ORIGIN);
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('lets the allowed origin read download file names, and nothing else changes', async () => {
    const res = await request(makeApp()).get('/health').set('Origin', ALLOWED_ORIGIN);
    const exposed = (res.headers['access-control-expose-headers'] ?? '')
      .split(',')
      .map((h) => h.trim().toLowerCase());
    expect(exposed).toEqual(
      expect.arrayContaining(['content-disposition', 'x-request-id', 'retry-after']),
    );
    const blocked = await request(makeApp()).get('/health').set('Origin', 'https://evil.example');
    expect(blocked.status).toBe(403);
    expect(blocked.headers['access-control-expose-headers']).toBeUndefined();
  });

  it('answers a preflight from the allowed origin', async () => {
    const res = await request(makeApp())
      .options('/api/v1/leads')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Access-Control-Request-Method', 'PATCH');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-methods']).toContain('PATCH');
  });
});

describe('request id', () => {
  it('reuses a well-formed incoming X-Request-Id', async () => {
    const res = await request(makeApp()).get('/health').set('X-Request-Id', 'proxy-abc_123');
    expect(res.headers['x-request-id']).toBe('proxy-abc_123');
  });

  it('replaces a malformed incoming X-Request-Id', async () => {
    const res = await request(makeApp()).get('/health').set('X-Request-Id', 'bad id <script>');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('security headers and rate limit', () => {
  it('sets helmet headers and hides x-powered-by', async () => {
    const res = await request(makeApp()).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('returns 429 RATE_LIMIT_EXCEEDED after 100 /api requests in a minute', async () => {
    // The production limits (the shared test app raises them for feature tests).
    const agent = request(createTestApp({ rateLimits: {} }).app);
    for (let i = 0; i < 100; i += 1) {
      const ok = await agent.get('/api/v1/x');
      expect(ok.status).toBe(404);
    }
    const res = await agent.get('/api/v1/x');
    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests, please try again later' },
    });
  });
});
