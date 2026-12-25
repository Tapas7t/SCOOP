// Batch B: SMTP timeouts, safe retries, honest results and clean logs.
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../utils/logger.js';
import {
  classifyFailure,
  createMailer,
  DEFAULT_DELIVERY,
  MailDeliveryError,
  type MailMessage,
  type MailTransport,
} from './mailer.js';

const SECRET_LINK = 'http://localhost:5173/reset-password#token=SECRET-TOKEN-123';
const RECIPIENT = 'priya.private@example.com';
const message: MailMessage = {
  to: RECIPIENT,
  subject: 'Reset your Scoop password',
  text: `Use the link below: ${SECRET_LINK}`,
  html: `<a href="${SECRET_LINK}">Reset</a>`,
};

/** An error shaped like the ones nodemailer's SMTP connection produces. */
function smtpError(fields: Record<string, unknown>): Error {
  const response = typeof fields.response === 'string' ? fields.response : '';
  return Object.assign(new Error(`SMTP failure: ${response}`), fields);
}

const ok = { accepted: [RECIPIENT], rejected: [] };

/** A transport that plays the given results in order (an Error is thrown). */
function scripted(...results: (Error | object)[]) {
  const sendMail = vi.fn<MailTransport['sendMail']>(() => {
    const next = results.shift();
    if (next === undefined) throw new Error('unexpected extra send');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  return { sendMail };
}

function mailerWith(transport: MailTransport) {
  const sleep = vi.fn((ms: number) => Promise.resolve(ms).then(() => undefined));
  const mailer = createMailer({
    nodeEnv: 'production',
    from: 'Scoop <no-reply@scoop.example>',
    smtp: undefined,
    transport,
    sleep,
  });
  return { mailer, sleep };
}

async function failureOf(promise: Promise<unknown>): Promise<MailDeliveryError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(MailDeliveryError);
  return error as MailDeliveryError;
}

/** Everything the logger was given, as one string. */
function captureLogs() {
  const spies = (['error', 'warn', 'info', 'debug'] as const).map((level) =>
    vi.spyOn(logger, level),
  );
  return () => JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('which failures are retried', () => {
  it('classifies by what the server saw: refusals before acceptance only', () => {
    const cases: [Record<string, unknown>, boolean][] = [
      [{ code: 'EENVELOPE', responseCode: 450, response: '450 mailbox busy' }, true],
      [{ code: 'EMESSAGE', responseCode: 451, response: '451 local error' }, true],
      [{ code: 'ECONNECTION', responseCode: 421, response: '421 try later' }, true],
      [{ code: 'EENVELOPE', responseCode: 550, response: '550 no such user' }, false],
      [{ code: 'EAUTH', responseCode: 535, response: '535 bad credentials' }, false],
      [{ code: 'EAUTH' }, false],
      [{ code: 'EDNS' }, true],
      [{ code: 'ETIMEDOUT', timeoutType: 'CONNECT_TIMEOUT' }, true],
      [{ code: 'ETIMEDOUT', timeoutType: 'GREETING_TIMEOUT' }, true],
      // Idle mid-session: the message may already be accepted, so no retry (no duplicates).
      [{ code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT' }, false],
      [{ code: 'ESOCKET', originalCode: 'ECONNREFUSED' }, true],
      [{ code: 'ECONNECTION', originalCode: 'EHOSTUNREACH' }, true],
      [{ code: 'ESOCKET', originalCode: 'ECONNRESET' }, false],
      [{ code: 'ECONNECTION' }, false], // "Connection closed unexpectedly"
      [{ code: 'ETLS' }, false],
      [{}, false],
    ];
    for (const [fields, retryable] of cases) {
      expect(classifyFailure(smtpError(fields)).retryable, JSON.stringify(fields)).toBe(retryable);
    }
  });

  it('retries a temporary 4xx refusal and succeeds, with backoff', async () => {
    const transport = scripted(
      smtpError({ code: 'EENVELOPE', responseCode: 451, response: `451 4.3.0 ${RECIPIENT} busy` }),
      ok,
    );
    const { mailer, sleep } = mailerWith(transport);
    await mailer.send(message);
    expect(transport.sendMail).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(DEFAULT_DELIVERY.backoffMs[0]);
  });

  it('gives up after the attempt limit on repeated temporary failures', async () => {
    const busy = () => smtpError({ code: 'EENVELOPE', responseCode: 450, response: '450 busy' });
    const transport = scripted(busy(), busy(), busy());
    const { mailer } = mailerWith(transport);
    const error = await failureOf(mailer.send(message));
    expect(error.attempts).toBe(DEFAULT_DELIVERY.maxAttempts);
    expect(transport.sendMail).toHaveBeenCalledTimes(3);
    expect(error.failure).toMatchObject({ responseCode: 450, retryable: true });
  });

  it('does not retry a permanent failure', async () => {
    for (const fields of [
      { code: 'EENVELOPE', responseCode: 550, response: `550 5.1.1 <${RECIPIENT}> unknown` },
      { code: 'EAUTH', responseCode: 535, response: '535 5.7.8 bad credentials' },
    ]) {
      const transport = scripted(smtpError(fields));
      const { mailer, sleep } = mailerWith(transport);
      const error = await failureOf(mailer.send(message));
      expect(error.attempts).toBe(1);
      expect(transport.sendMail).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    }
  });

  it('does not retry an ambiguous mid-session failure (no duplicate emails)', async () => {
    for (const fields of [
      { code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT' },
      { code: 'ECONNECTION', command: 'CONN' },
    ]) {
      const transport = scripted(smtpError(fields), ok);
      const { mailer } = mailerWith(transport);
      await failureOf(mailer.send(message));
      expect(transport.sendMail).toHaveBeenCalledTimes(1);
    }
  });

  it('a send that resolves with the recipient rejected is a failure, not a success', async () => {
    for (const info of [
      { accepted: [], rejected: [RECIPIENT] },
      { accepted: [RECIPIENT], rejected: ['other@example.com'] },
    ]) {
      const transport = scripted(info);
      const { mailer } = mailerWith(transport);
      const error = await failureOf(mailer.send(message));
      expect(error.failure).toMatchObject({ code: 'EENVELOPE', retryable: false });
      expect(transport.sendMail).toHaveBeenCalledTimes(1);
    }
  });

  it('starts no retry past the retry window', async () => {
    const transport = scripted(
      smtpError({ code: 'EDNS' }),
      smtpError({ code: 'EDNS' }),
      smtpError({ code: 'EDNS' }),
    );
    const sleep = vi.fn((ms: number) => Promise.resolve(ms).then(() => undefined));
    const mailer = createMailer({
      nodeEnv: 'production',
      from: undefined,
      smtp: undefined,
      transport,
      sleep,
      delivery: { retryWindowMs: 100, backoffMs: [500] },
    });
    const error = await failureOf(mailer.send(message));
    expect(error.attempts).toBe(1);
  });
});

describe('real SMTP sockets: timeouts keep requests short', () => {
  const servers: Server[] = [];
  const sockets: Socket[] = [];

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.destroy();
    await Promise.all(
      servers.splice(0).map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => {
              resolve();
            });
          }),
      ),
    );
  });

  /** A TCP server that accepts connections and then says nothing (no SMTP greeting). */
  async function silentServer(): Promise<{ port: number; connections: () => number }> {
    let count = 0;
    const server = createServer((socket) => {
      count += 1;
      sockets.push(socket);
    });
    servers.push(server);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    return { port: (server.address() as AddressInfo).port, connections: () => count };
  }

  // Same order as production: the idle (socket) timeout is longer than the setup timeouts.
  // Otherwise it fires first, and an idle socket is never retried (it might be mid-message).
  const fast = {
    connectionTimeout: 300,
    greetingTimeout: 300,
    socketTimeout: 2_000,
    backoffMs: [50, 50],
    retryWindowMs: 5_000,
  };

  it('a server that never greets times out, is retried, and fails within the bound', async () => {
    const { port, connections } = await silentServer();
    const mailer = createMailer({
      nodeEnv: 'test',
      from: undefined,
      smtp: { host: '127.0.0.1', port, user: undefined, pass: undefined },
      delivery: fast,
    });
    const started = Date.now();
    const error = await failureOf(mailer.send(message));
    const elapsed = Date.now() - started;
    expect(error.failure).toMatchObject({ code: 'ETIMEDOUT', timeoutType: 'GREETING_TIMEOUT' });
    expect(error.attempts).toBe(3);
    expect(connections()).toBe(3);
    // Three 300 ms greeting timeouts plus two 50 ms waits, with slack for a busy machine.
    expect(elapsed).toBeLessThan(3_000);
  }, 10_000);

  it('a refused connection is retried, then reported as not delivered', async () => {
    // Bind and release a port, so nothing listens on it.
    const { port } = await silentServer();
    await new Promise<void>((resolve) => {
      servers.pop()?.close(() => {
        resolve();
      });
    });
    const mailer = createMailer({
      nodeEnv: 'test',
      from: undefined,
      smtp: { host: '127.0.0.1', port, user: undefined, pass: undefined },
      delivery: fast,
    });
    const error = await failureOf(mailer.send(message));
    expect(error.failure.retryable).toBe(true);
    expect(error.attempts).toBe(3);
  }, 10_000);

  it('production defaults: setup timeouts end before the idle timeout, so they can be retried', () => {
    expect(DEFAULT_DELIVERY.greetingTimeout).toBeLessThan(DEFAULT_DELIVERY.socketTimeout);
    expect(DEFAULT_DELIVERY.connectionTimeout).toBeLessThan(DEFAULT_DELIVERY.socketTimeout);
  });

  it('production defaults are short', () => {
    expect(DEFAULT_DELIVERY.connectionTimeout).toBeLessThanOrEqual(10_000);
    expect(DEFAULT_DELIVERY.greetingTimeout).toBeLessThanOrEqual(10_000);
    expect(DEFAULT_DELIVERY.socketTimeout).toBeLessThanOrEqual(30_000);
    expect(DEFAULT_DELIVERY.maxAttempts).toBeLessThanOrEqual(3);
  });
});

describe('logs never carry the recipient, the link or the server reply', () => {
  it('on retry and on final failure', async () => {
    const logs = captureLogs();
    const transport = scripted(
      smtpError({ code: 'EENVELOPE', responseCode: 451, response: `451 <${RECIPIENT}> busy` }),
      smtpError({ code: 'EENVELOPE', responseCode: 550, response: `550 <${RECIPIENT}> unknown` }),
    );
    const { mailer } = mailerWith(transport);
    const error = await failureOf(mailer.send(message));
    const logged = logs();
    expect(logged).toContain('Email delivery failed; retrying');
    expect(logged).toContain('Email not delivered');
    for (const secret of [RECIPIENT, 'priya', 'SECRET-TOKEN-123', 'reset-password', 'Reset your']) {
      expect(logged).not.toContain(secret);
      expect(error.message).not.toContain(secret);
      expect(JSON.stringify(error.failure)).not.toContain(secret);
    }
  });
});
