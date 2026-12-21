// Outgoing email. SMTP via nodemailer when SMTP_HOST is set; otherwise (development only)
// the message text, including any link, is written to the console log instead of being sent.
//
// Reliability (Batch B):
// - Short timeouts, so a request that sends mail (invite, sign-up) can't hang on a dead server.
// - Retries only when the server provably did NOT take the message: an explicit 4xx refusal, or
//   a failure before the SMTP session started (DNS, refused or unreachable host, connect or
//   greeting timeout). Anything ambiguous (the connection dropped or went idle mid-session) is
//   not retried, because the message may already have been accepted: no duplicate emails.
// - A send that resolves but whose recipient was rejected is a failure, not a success.
// - Logs carry codes and counts only: never the recipient, subject, body, link or the server's
//   reply text (which often quotes the address).
import nodemailer from 'nodemailer';
import { logger } from '../utils/logger.js';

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
  /** Tests only: replaces nodemailer's SMTP transport. */
  transport?: MailTransport;
  /** Tests only: replaces the wait between attempts. */
  sleep?: (ms: number) => Promise<void>;
}

/** Codes, numbers and flags only: safe to log, safe to show in tests. */
export interface DeliveryFailure {
  /** nodemailer's error code (ECONNECTION, ETIMEDOUT, EENVELOPE, EAUTH…) or our own. */
  code: string;
  /** The SMTP reply code, when the server answered (e.g. 450, 550). */
  responseCode: number | null;
  /** Which nodemailer timeout fired, if one did (CONNECT_TIMEOUT, GREETING_TIMEOUT…). */
  timeoutType: string | null;
  /** True when retrying could not have duplicated the message. */
  retryable: boolean;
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

/** Classifies a nodemailer error into safe, loggable fields. */
export function classifyFailure(error: unknown): DeliveryFailure {
  const e = (typeof error === 'object' && error !== null ? error : {}) as Record<string, unknown>;
  const code = typeof e.code === 'string' ? e.code : 'UNKNOWN';
  const originalCode = typeof e.originalCode === 'string' ? e.originalCode : null;
  const responseCode = typeof e.responseCode === 'number' ? e.responseCode : null;
  const timeoutType = typeof e.timeoutType === 'string' ? e.timeoutType : null;

  let retryable: boolean;
  if (responseCode !== null) {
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

export function createMailer(options: MailerOptions): Mailer {
  if (options.smtp === undefined && options.transport === undefined) {
    if (options.nodeEnv === 'production') {
      throw new Error('SMTP is required in production (SMTP_HOST, EMAIL_FROM)');
    }
    return consoleMailer();
  }

  const policy: DeliveryPolicy = { ...DEFAULT_DELIVERY, ...options.delivery };
  const sleep = options.sleep ?? realSleep;
  const from = options.from ?? 'Scoop <no-reply@localhost>';
  const transport = options.transport ?? smtpTransport(options, policy);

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
