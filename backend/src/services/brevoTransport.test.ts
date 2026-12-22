// Zero-cost deployment C5: Brevo's HTTPS email API. Same promises as SMTP: retry only when
// Brevo provably didn't take the message, never an ambiguous timeout, clean logs, and no email
// to an undeliverable demo address.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../utils/logger.js';
import { sanitizeProviderMessage } from './brevoError.js';
import {
  BREVO_ENDPOINT,
  brevoSender,
  createMailer,
  MailDeliveryError,
  type MailMessage,
} from './mailer.js';

const API_KEY = 'xkeysib-test-key-'.padEnd(64, 'k');
const SECRET_LINK = 'https://app.example.com/reset-password#token=SECRET-TOKEN-456';
const RECIPIENT = 'asha.private@example.com';
const message: MailMessage = {
  to: RECIPIENT,
  subject: 'Reset your Scoop password',
  text: `Use the link below: ${SECRET_LINK}`,
  html: `<a href="${SECRET_LINK}">Reset</a>`,
};

type Step = number | Error | (() => Promise<Response>);

/** A fetch that answers with the given statuses (or throws the given errors) in order. */
function scriptedFetch(...steps: Step[]) {
  return vi.fn<typeof fetch>(() => {
    const step = steps.shift();
    if (step === undefined) throw new Error('unexpected extra request');
    if (step instanceof Error) return Promise.reject(step);
    if (typeof step === 'function') return step();
    // Error bodies can quote the address: it must never reach the logs.
    const body = JSON.stringify({ code: 'invalid_parameter', message: `bad ${RECIPIENT}` });
    return Promise.resolve(
      new Response(step === 201 ? '{"messageId":"<m@x>"}' : body, { status: step }),
    );
  });
}

function mailerWith(fetchImpl: typeof fetch, delivery = {}) {
  const sleep = vi.fn((ms: number) => Promise.resolve(ms).then(() => undefined));
  const mailer = createMailer({
    nodeEnv: 'production',
    from: 'Scoop <no-reply@scoop.example>',
    smtp: undefined,
    brevo: { apiKey: API_KEY },
    fetch: fetchImpl,
    sleep,
    delivery,
  });
  return { mailer, sleep };
}

async function failureOf(promise: Promise<unknown>): Promise<MailDeliveryError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof MailDeliveryError) return error;
    throw error;
  }
  throw new Error('expected a MailDeliveryError');
}

function networkError(code: string): Error {
  return Object.assign(new TypeError('fetch failed'), { cause: { code } });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Brevo transport: the request', () => {
  it('posts to the transactional endpoint with the key header and the message', async () => {
    const fetchImpl = scriptedFetch(201);
    const { mailer } = mailerWith(fetchImpl);
    await mailer.send(message);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(BREVO_ENDPOINT);
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const headers = init?.headers as Record<string, string>;
    expect(headers['api-key']).toBe(API_KEY);
    expect(JSON.parse(init?.body as string)).toEqual({
      sender: { email: 'no-reply@scoop.example', name: 'Scoop' },
      to: [{ email: RECIPIENT }],
      subject: message.subject,
      htmlContent: message.html,
      textContent: message.text,
    });
  });

  it('reads the sender from "Name <address>" or a bare address', () => {
    expect(brevoSender('Scoop Demo <demo@example.com>')).toEqual({
      email: 'demo@example.com',
      name: 'Scoop Demo',
    });
    expect(brevoSender('demo@example.com')).toEqual({ email: 'demo@example.com', name: 'Scoop' });
    expect(brevoSender('<demo@example.com>')).toEqual({ email: 'demo@example.com', name: 'Scoop' });
  });
});

describe('Brevo transport: what is retried', () => {
  it('retries 429 (rate limited) and 502/503, then succeeds', async () => {
    for (const status of [429, 502, 503]) {
      const fetchImpl = scriptedFetch(status, 201);
      const { mailer, sleep } = mailerWith(fetchImpl);
      await mailer.send(message);
      expect(fetchImpl, String(status)).toHaveBeenCalledTimes(2);
      expect(sleep).toHaveBeenCalledTimes(1);
    }
  });

  it('retries a refused connection or failed DNS (nothing was sent)', async () => {
    for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']) {
      const fetchImpl = scriptedFetch(networkError(code), 201);
      await mailerWith(fetchImpl).mailer.send(message);
      expect(fetchImpl, code).toHaveBeenCalledTimes(2);
    }
  });

  it('never retries a permanent answer: bad key, invalid sender or content', async () => {
    const cases = [
      [401, 'EAUTH'],
      [403, 'EAUTH'],
      [400, 'EREJECTED'],
      [404, 'EREJECTED'],
    ] as const;
    for (const [status, code] of cases) {
      const fetchImpl = scriptedFetch(status);
      const failure = await failureOf(mailerWith(fetchImpl).mailer.send(message));
      expect(fetchImpl, String(status)).toHaveBeenCalledTimes(1);
      expect(failure.failure).toMatchObject({ code, responseCode: status, retryable: false });
    }
  });

  it('never retries an answer that may come after Brevo queued the message (500, 504)', async () => {
    for (const status of [500, 504]) {
      const fetchImpl = scriptedFetch(status);
      const failure = await failureOf(mailerWith(fetchImpl).mailer.send(message));
      expect(fetchImpl, String(status)).toHaveBeenCalledTimes(1);
      expect(failure.failure.retryable).toBe(false);
    }
  });

  it('never retries an ambiguous timeout: the request may already have been delivered', async () => {
    const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    const fetchImpl = scriptedFetch(timeout);
    const failure = await failureOf(mailerWith(fetchImpl).mailer.send(message));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(failure.failure).toMatchObject({
      code: 'ETIMEDOUT',
      timeoutType: 'RESPONSE_TIMEOUT',
      retryable: false,
    });
  });

  it('really aborts a hung request at the socket timeout and does not retry it', async () => {
    let calls = 0;
    const hung = vi.fn<typeof fetch>((_url, init) => {
      calls += 1;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      });
    });
    const started = Date.now();
    const failure = await failureOf(mailerWith(hung, { socketTimeout: 100 }).mailer.send(message));
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(calls).toBe(1);
    expect(failure.failure.timeoutType).toBe('RESPONSE_TIMEOUT');
  });

  it('never retries a connection that broke mid-request', async () => {
    const fetchImpl = scriptedFetch(networkError('UND_ERR_SOCKET'));
    const failure = await failureOf(mailerWith(fetchImpl).mailer.send(message));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(failure.failure.retryable).toBe(false);
  });

  it('gives up after the attempt limit on a persistent rate limit', async () => {
    const fetchImpl = scriptedFetch(429, 429, 429);
    const failure = await failureOf(mailerWith(fetchImpl).mailer.send(message));
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(failure.attempts).toBe(3);
    expect(failure.failure.code).toBe('ERATELIMIT');
  });
});

describe('Brevo transport: logs and suppression', () => {
  it('logs codes and a cleaned reason: never the key, recipient or link', async () => {
    const spies = [vi.spyOn(logger, 'warn'), vi.spyOn(logger, 'error'), vi.spyOn(logger, 'info')];
    await failureOf(mailerWith(scriptedFetch(429, 400)).mailer.send(message));
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    expect(logged).toContain('EREJECTED');
    expect(logged).toContain('invalid_parameter');
    for (const secret of [API_KEY, RECIPIENT, SECRET_LINK, 'SECRET-TOKEN-456']) {
      expect(logged).not.toContain(secret);
    }
  });

  it('sends nothing to an undeliverable .invalid address (the demo accounts)', async () => {
    const fetchImpl = scriptedFetch();
    const { mailer } = mailerWith(fetchImpl);
    await mailer.send({ ...message, to: 'admin1@demo.invalid' });
    await mailer.send({ ...message, to: 'someone@INVALID' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('also in development, where mail is only logged', async () => {
    const info = vi.spyOn(logger, 'info');
    const mailer = createMailer({ nodeEnv: 'development', from: undefined, smtp: undefined });
    await mailer.send({ ...message, to: 'agent1@demo.invalid' });
    expect(JSON.stringify(info.mock.calls)).not.toContain(SECRET_LINK);
  });

  it('production refuses to start with no email transport at all', () => {
    expect(() =>
      createMailer({ nodeEnv: 'production', from: 'a@b.example', smtp: undefined }),
    ).toThrow(/BREVO_API_KEY/);
  });
});

/** A fetch that always refuses with this status and body. */
function refusingFetch(status: number, body: string | null) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(body, { status })));
}

/** Sends once against a refusing Brevo; returns the failure and everything that was logged. */
async function refusedWith(status: number, body: string | null) {
  const spies = (['debug', 'info', 'warn', 'error'] as const).map((l) => vi.spyOn(logger, l));
  const fetchImpl = refusingFetch(status, body);
  const { failure } = await failureOf(mailerWith(fetchImpl).mailer.send(message));
  return { failure, fetchImpl, logged: JSON.stringify(spies.flatMap((spy) => spy.mock.calls)) };
}

describe('Brevo transport: why an email was refused', () => {
  it('tells causes with the same status apart, by Brevo’s code and message', async () => {
    const cases = [
      [401, 'unauthorized', 'Key not found'],
      [
        401,
        'unauthorized',
        'We have detected you are using an unrecognised IP address 203.0.113.7',
      ],
      [403, 'permission_denied', 'Unable to send email. Your SMTP account is not yet activated.'],
      [403, 'permission_denied', 'Your API key does not have the required permission'],
      [400, 'invalid_parameter', 'sender is not valid'],
    ] as const;
    for (const [status, code, text] of cases) {
      const { failure, fetchImpl, logged } = await refusedWith(
        status,
        JSON.stringify({ code, message: text }),
      );
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(failure).toEqual({
        code: status === 400 ? 'EREJECTED' : 'EAUTH',
        responseCode: status,
        timeoutType: null,
        retryable: false,
        providerCode: code,
        providerMessage: text,
      });
      expect(logged).toContain(text);
      vi.restoreAllMocks();
    }
  });

  it('keeps the status when the body is empty, malformed, oversized or not an error', async () => {
    const bodies = [
      null,
      '',
      '<html>Forbidden</html>',
      '{"code":"perm',
      'null',
      '[]',
      '"text"',
      '{"code":42,"message":{"a":1}}',
      JSON.stringify({ code: 'permission_denied', message: 'x'.repeat(20_000) }),
    ];
    for (const body of bodies) {
      const { failure } = await refusedWith(403, body);
      expect(failure, String(body).slice(0, 40)).toEqual({
        code: 'EAUTH',
        responseCode: 403,
        timeoutType: null,
        retryable: false,
        providerCode: null,
        providerMessage: null,
      });
    }
  });

  it('keeps the status when the connection drops while the body is read', async () => {
    const broken = new ReadableStream({
      start(controller) {
        controller.error(new Error('socket closed'));
      },
    });
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(broken, { status: 403 })),
    );
    const { failure } = await failureOf(mailerWith(fetchImpl).mailer.send(message));
    expect(failure).toMatchObject({ code: 'EAUTH', responseCode: 403, providerCode: null });
  });

  it('a body cannot make a permanent refusal retryable', async () => {
    const { failure, fetchImpl } = await refusedWith(
      500,
      JSON.stringify({ code: 'too_many_requests', message: 'retry', retryable: true }),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(failure.retryable).toBe(false);
  });

  it('removes secrets and personal data even if Brevo quotes everything back', async () => {
    const otherToken = 'q7Zk2_Vn8-Rt4LpX0sWd9YbC3mHf6JgE1uAoTiKvNcQ';
    const { failure, logged } = await refusedWith(
      403,
      JSON.stringify({
        code: RECIPIENT,
        message:
          `Refused\nkey ${API_KEY} for ${RECIPIENT.toUpperCase()} and other.person@mail.example, ` +
          `asha%40x.example ${message.subject} ${message.text} ${message.html} ` +
          `token=abc123 ${otherToken} xkeysib-short +91 98100 12345`,
        apiKey: API_KEY,
        extra: otherToken,
      }),
    );
    expect(failure.providerCode).toBeNull();
    const seen = `${JSON.stringify(failure)}${logged}`.toLowerCase();
    expect(seen).toContain('refused key');
    for (const secret of [
      API_KEY,
      'xkeysib',
      RECIPIENT,
      'other.person',
      'asha',
      message.subject,
      'SECRET-TOKEN-456',
      'app.example.com',
      'abc123',
      otherToken,
      '98100',
    ]) {
      expect(seen, secret).not.toContain(secret.toLowerCase());
    }
    expect(failure.providerMessage?.length).toBeLessThanOrEqual(200);
  });
});

describe('sanitizeProviderMessage', () => {
  it.each([
    ['mail bob@x.example now', 'mail [email] now'],
    ['see https://x.example/a?token=1', 'see [link]'],
    ['call +91 98100 12345', 'call [number]'],
    ['token=abc', 'token=[redacted]'],
    ['id q7Zk2_Vn8-Rt4LpX0s', 'id [redacted]'],
    ['bad xkeysib-1', 'bad [key]'],
    ['a <b>c</b>', 'a [markup] c [markup]'],
    ['blocked IP 203.0.113.7', 'blocked IP 203.0.113.7'],
    ['error account_under_validation', 'error account_under_validation'],
  ])('%s → %s', (raw, safe) => {
    expect(sanitizeProviderMessage(raw, [])).toBe(safe);
  });

  it('removes given values whatever their case or special characters', () => {
    expect(sanitizeProviderMessage('Subject: hi (a+b)? end', ['Hi (A+B)?'])).toBe(
      'Subject: [redacted] end',
    );
  });
});
