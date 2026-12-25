// Outgoing email. SMTP via nodemailer when SMTP_HOST is set, or Brevo's HTTPS API when
// BREVO_API_KEY is set (free hosts such as Render block outgoing SMTP); otherwise (development
// only) the message text, including any link, is written to the console log instead of being sent.
//
// Undeliverable addresses (RFC 2606 .invalid, used by the public demo's accounts) are never
// sent to any transport: demo visitors can't make Scoop email anyone.
//
// An accepted send (SMTP 250, Brevo 201) means the provider took the message, not that it reached
// an inbox: spam filtering and bounces happen later, outside this code.
//
// Reliability (Batch B):
// - Short timeouts, so a request that sends mail (invite, sign-up) can't hang on a dead server.
// - Retries only when the server provably did NOT take the message: an explicit 4xx refusal, or
//   a failure before the SMTP session started (DNS, refused or unreachable host, connect or
//   greeting timeout). Anything ambiguous (the connection dropped or went idle mid-session) is
//   not retried, because the message may already have been accepted: no duplicate emails.
// - A send that resolves but whose recipient was rejected is a failure, not a success.
// - Logs carry codes and counts: never the recipient, subject, body, link or the server's raw
//   reply (which often quotes the address). Brevo's reason is logged cleaned (brevoError.ts).
import nodemailer from 'nodemailer';
import { logger } from '../utils/logger.js';
import { readProviderError } from './brevoError.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** SMTP timeouts and retries (ms). Production uses DEFAULT_DELIVERY; tests shorten them. */
export interface DeliveryPolicy {
  /** TCP connect, including DNS. */
  connectionTimeout: number;
  /** From connected to the server's 220 greeting. */
  greetingTimeout: number;
  /** Longest silence once the session is running. */
  socketTimeout: number;
  /** Attempts in all (1 = no retry). */
  maxAttempts: number;
  /** Wait before retry n (index 0 = before the 2nd attempt). */
  backoffMs: readonly number[];
  /** No new attempt starts after this much time has passed since the first. */
  retryWindowMs: number;
}

/**
 * Worst cases for one send: an unreachable server fails each attempt within 5 s and the retry
 * window allows one retry, so about 11 s; a server that accepts the connection then stalls is
 * cut off by the 15 s socket timeout and not retried (it might have taken the message).
 */
export const DEFAULT_DELIVERY: DeliveryPolicy = {
  connectionTimeout: 5_000,
  greetingTimeout: 5_000,
  socketTimeout: 15_000,
  maxAttempts: 3,
  backoffMs: [500, 1_500],
  retryWindowMs: 8_000,
};

/** The part of a nodemailer transport the mailer uses (tests pass a fake). */
export interface MailTransport {
  sendMail(mail: MailMessage & { from: string }): Promise<unknown>;
}

export interface MailerOptions {
  nodeEnv: 'development' | 'production' | 'test';
  from: string | undefined;
  smtp:
    | { host: string; port: number | undefined; user: string | undefined; pass: string | undefined }
    | undefined;
  delivery?: Partial<DeliveryPolicy>;
  /** Brevo's transactional email API instead of SMTP (C5). */
  brevo?: { apiKey: string } | undefined;
  /** Tests only: replaces nodemailer's SMTP transport (or the Brevo transport). */
  transport?: MailTransport;
  /** Tests only: replaces fetch for the Brevo transport. */
  fetch?: typeof fetch;
  /** Tests only: replaces the wait between attempts. */
  sleep?: (ms: number) => Promise<void>;
}

/** Safe to log: codes, numbers, flags, and Brevo's reason with private values removed. */
export interface DeliveryFailure {
  /** nodemailer's error code (ECONNECTION, ETIMEDOUT, EENVELOPE, EAUTH…) or our own. */
  code: string;
  /** The SMTP reply code or, for Brevo, the HTTP status, when the server answered. */
  responseCode: number | null;
  /** Which nodemailer timeout fired, if one did (CONNECT_TIMEOUT, GREETING_TIMEOUT…). */
  timeoutType: string | null;
  /** True when retrying could not have duplicated the message. */
  retryable: boolean;
  /** Brevo only: its own error code and cleaned message (null when it gave none we can use). */
  providerCode?: string | null;
  providerMessage?: string | null;
}

/** Thrown by Mailer.send when the message was not delivered to the SMTP server. */
export class MailDeliveryError extends Error {
  override readonly name = 'MailDeliveryError';
  constructor(
    readonly failure: DeliveryFailure,
    readonly attempts: number,
  ) {
    super(
      `Email not delivered (${failure.code}${failure.responseCode ? ` ${String(failure.responseCode)}` : ''})`,
    );
  }
}

// Failures that happen before the SMTP session starts: the server never saw the message.
const UNREACHED = new Set([
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
]);
const SETUP_TIMEOUTS = new Set(['CONNECT_TIMEOUT', 'GREETING_TIMEOUT']);
const RETRYABLE_HTTP = new Set([429, 502, 503]);

/** Classifies a nodemailer error into safe, loggable fields. */
export function classifyFailure(error: unknown): DeliveryFailure {
  const e = (typeof error === 'object' && error !== null ? error : {}) as Record<string, unknown>;
  const code = typeof e.code === 'string' ? e.code : 'UNKNOWN';
  const originalCode = typeof e.originalCode === 'string' ? e.originalCode : null;
  const responseCode = typeof e.responseCode === 'number' ? e.responseCode : null;
  const timeoutType = typeof e.timeoutType === 'string' ? e.timeoutType : null;

  const httpStatus = typeof e.httpStatus === 'number' ? e.httpStatus : null;

  let retryable: boolean;
  if (httpStatus !== null) {
    // Brevo answered. 429 and 502/503 mean it did not take the message. Every other answer is
    // final: 4xx (bad key, invalid sender or content) won't change on retry, and a 500 or 504
    // may come after Brevo already queued the message, so a retry could send it twice.
    return {
      code,
      responseCode: httpStatus,
      timeoutType,
      retryable: RETRYABLE_HTTP.has(httpStatus),
      providerCode: typeof e.providerCode === 'string' ? e.providerCode : null,
      providerMessage: typeof e.providerMessage === 'string' ? e.providerMessage : null,
    };
  } else if (responseCode !== null) {
    // The server answered: 4xx is "try again later" and nothing was accepted; 5xx is final.
    retryable = responseCode >= 400 && responseCode < 500;
  } else if (code === 'EDNS') {
    retryable = true;
  } else if (code === 'ETIMEDOUT') {
    retryable = timeoutType !== null && SETUP_TIMEOUTS.has(timeoutType);
  } else if (code === 'ECONNECTION' || code === 'ESOCKET') {
    retryable = originalCode !== null && UNREACHED.has(originalCode);
  } else {
    // EAUTH, EENVELOPE, EMESSAGE, ETLS, EPROTOCOL, mid-session drops and anything unknown.
    retryable = false;
  }
  return { code, responseCode, timeoutType, retryable };
}

const realSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** RFC 2606 reserves .invalid: such an address can never be delivered (the demo's accounts). */
export function isUndeliverable(address: string): boolean {
  const domain = address.slice(address.lastIndexOf('@') + 1).toLowerCase();
  return domain === 'invalid' || domain.endsWith('.invalid');
}

/** Never hands an undeliverable address to a transport. Logs no address. */
function suppressUndeliverable(mailer: Mailer): Mailer {
  return {
    send(message) {
      if (isUndeliverable(message.to)) {
        logger.debug('Email suppressed: undeliverable demo address');
        return Promise.resolve();
      }
      return mailer.send(message);
    },
  };
}

export function createMailer(options: MailerOptions): Mailer {
  if (
    options.smtp === undefined &&
    options.brevo === undefined &&
    options.transport === undefined
  ) {
    if (options.nodeEnv === 'production') {
      throw new Error('Email is required in production (SMTP_HOST or BREVO_API_KEY, EMAIL_FROM)');
    }
    return suppressUndeliverable(consoleMailer());
  }
  return suppressUndeliverable(deliveringMailer(options));
}

function deliveringMailer(options: MailerOptions): Mailer {
  const policy: DeliveryPolicy = { ...DEFAULT_DELIVERY, ...options.delivery };
  const sleep = options.sleep ?? realSleep;
  const from = options.from ?? 'Scoop <no-reply@localhost>';
  const transport =
    options.transport ??
    (options.brevo === undefined
      ? smtpTransport(options, policy)
      : brevoTransport(options.brevo.apiKey, policy, options.fetch ?? fetch));

  async function attempt(message: MailMessage): Promise<void> {
    const info = (await transport.sendMail({ from, ...message })) as {
      accepted?: unknown[];
      rejected?: unknown[];
    };
    // Resolved, but the server refused the recipient: that is not a delivery.
    const accepted = Array.isArray(info.accepted) ? info.accepted.length : 1;
    const rejected = Array.isArray(info.rejected) ? info.rejected.length : 0;
    if (accepted === 0 || rejected > 0) {
      throw Object.assign(new Error('Recipient rejected'), { code: 'EENVELOPE' });
    }
  }

  return {
    async send(message) {
      const started = Date.now();
      for (let n = 1; ; n += 1) {
        try {
          await attempt(message);
          if (n > 1) logger.info('Email delivered after retry', { attempts: n });
          return;
        } catch (error) {
          const failure = classifyFailure(error);
          const wait = policy.backoffMs[n - 1] ?? policy.backoffMs.at(-1) ?? 0;
          const canRetry =
            failure.retryable &&
            n < policy.maxAttempts &&
            Date.now() - started + wait <= policy.retryWindowMs;
          if (!canRetry) {
            logger.error('Email not delivered', { attempts: n, ...failure });
            throw new MailDeliveryError(failure, n);
          }
          logger.warn('Email delivery failed; retrying', { attempt: n, ...failure });
          await sleep(wait);
        }
      }
    },
  };
}

function smtpTransport(options: MailerOptions, policy: DeliveryPolicy) {
  const { host, port = 587, user, pass } = options.smtp ?? { host: '', port: undefined };
  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465, // 465 = implicit TLS; others upgrade with STARTTLS
    requireTLS: port !== 465 && options.nodeEnv === 'production',
    auth: user !== undefined && pass !== undefined ? { user, pass } : undefined,
    connectionTimeout: policy.connectionTimeout,
    greetingTimeout: policy.greetingTimeout,
    socketTimeout: policy.socketTimeout,
    dnsTimeout: policy.connectionTimeout,
  });
}

export const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

/** "Name <a@b.c>" or "a@b.c" → Brevo's sender object. */
export function brevoSender(from: string): { email: string; name: string } {
  const match = /^\s*(.*?)\s*<([^<>\s]+)>\s*$/.exec(from);
  const name = match?.[1];
  if (match?.[2] !== undefined) {
    return { email: match[2], name: name !== undefined && name !== '' ? name : 'Scoop' };
  }
  return { email: from.trim(), name: 'Scoop' };
}

function brevoHttpCode(status: number): string {
  if (status === 401 || status === 403) return 'EAUTH';
  if (status === 429) return 'ERATELIMIT';
  if (status >= 400 && status < 500) return 'EREJECTED';
  return 'EHTTP';
}

/** A fetch() failure → the nodemailer-style fields classifyFailure understands. */
function fetchFailure(error: unknown): Error {
  const e = (typeof error === 'object' && error !== null ? error : {}) as Record<string, unknown>;
  // Our own deadline fired: the request may already have reached Brevo, so it's ambiguous.
  if (e.name === 'TimeoutError' || e.name === 'AbortError') {
    return Object.assign(new Error('Brevo request timed out'), {
      code: 'ETIMEDOUT',
      timeoutType: 'RESPONSE_TIMEOUT',
    });
  }
  const cause = (typeof e.cause === 'object' && e.cause !== null ? e.cause : {}) as Record<
    string,
    unknown
  >;
  const causeCode = typeof cause.code === 'string' ? cause.code : null;
  if (causeCode === 'UND_ERR_CONNECT_TIMEOUT') {
    // No connection was made, so nothing was sent.
    return Object.assign(new Error('Brevo connect timeout'), {
      code: 'ETIMEDOUT',
      timeoutType: 'CONNECT_TIMEOUT',
    });
  }
  // DNS failures and refused connections are retryable (UNREACHED); anything else (a reset or
  // closed socket mid-request, TLS errors) is not.
  return Object.assign(new Error('Brevo request failed'), {
    code: 'ECONNECTION',
    originalCode: causeCode,
  });
}

/**
 * Brevo's transactional API (POST /v3/smtp/email, header api-key; 201 with a messageId when
 * accepted). A refusal's code and cleaned message are kept; the raw body is never logged.
 */
function brevoTransport(
  apiKey: string,
  policy: DeliveryPolicy,
  fetchImpl: typeof fetch,
): MailTransport {
  return {
    async sendMail(mail) {
      let response: Response;
      try {
        response = await fetchImpl(BREVO_ENDPOINT, {
          method: 'POST',
          headers: {
            'api-key': apiKey,
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify({
            sender: brevoSender(mail.from),
            to: [{ email: mail.to }],
            subject: mail.subject,
            htmlContent: mail.html,
            textContent: mail.text,
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(policy.socketTimeout),
        });
      } catch (error) {
        throw fetchFailure(error);
      }
      if (response.ok) {
        // Release the connection; the body itself is not needed.
        await response.body?.cancel().catch(() => undefined);
        return { accepted: [mail.to], rejected: [] };
      }
      const reason = await readProviderError(response, [
        apiKey,
        mail.to,
        brevoSender(mail.from).email,
        mail.subject,
        mail.html,
        ...mail.text.split('\n'),
      ]);
      throw Object.assign(new Error(`Brevo answered ${String(response.status)}`), {
        code: brevoHttpCode(response.status),
        httpStatus: response.status,
        ...reason,
      });
    },
  };
}

/** Dev fallback: never used in production. The recipient address is not logged (PII). */
function consoleMailer(): Mailer {
  return {
    send(message) {
      logger.info(
        `Email not sent (SMTP not configured). Subject: ${message.subject}\n${message.text}`,
      );
      return Promise.resolve();
    },
  };
}
