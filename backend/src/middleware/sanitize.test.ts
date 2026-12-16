import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { mongoSanitize, sanitizeValue } from './sanitize.js';

describe('sanitizeValue', () => {
  it('strips operator, dotted and prototype-pollution keys at any depth', () => {
    const input = JSON.parse(
      '{"email":{"$gt":""},"a.b":1,"__proto__":{"admin":true},"nested":[{"$where":"x","ok":2}],"name":"Asha"}',
    ) as unknown;
    expect(sanitizeValue(input)).toEqual({ email: {}, nested: [{ ok: 2 }], name: 'Asha' });
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });

  it('returns primitives unchanged', () => {
    expect(sanitizeValue('text')).toBe('text');
    expect(sanitizeValue(42)).toBe(42);
    expect(sanitizeValue(null)).toBe(null);
  });
});

describe('mongoSanitize middleware on a real Express 5 app', () => {
  // A throwaway echo app: the real req.query getter, the real JSON parser.
  const app = express()
    .use(express.json())
    .use(mongoSanitize())
    .post('/echo', (req, res) => {
      res.json({ body: req.body as unknown, query: req.query });
    });

  it('cleans req.body and replaces the getter-only req.query without throwing', async () => {
    const res = await request(app)
      .post('/echo?page=2&$where=1&a.b=3')
      .send({ $set: { role: 'admin' }, name: 'Ravi', filter: { status: { $ne: 'won' } } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      body: { name: 'Ravi', filter: { status: {} } },
      query: { page: '2' },
    });
  });
});
