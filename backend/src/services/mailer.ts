// Outgoing email. SMTP via nodemailer when SMTP_HOST is set; otherwise (development only)
// the message text, including any link, is written to the console log instead of being sent.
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

export interface MailerOptions {
  nodeEnv: 'development' | 'production' | 'test';
  from: string | undefined;
  smtp:
    | { host: string; port: number | undefined; user: string | undefined; pass: string | undefined }
    | undefined;
}

export function createMailer(options: MailerOptions): Mailer {
  if (options.smtp === undefined) {
    if (options.nodeEnv === 'production') {
      throw new Error('SMTP is required in production (SMTP_HOST, EMAIL_FROM)');
    }
    return consoleMailer();
  }

  const { host, port = 587, user, pass } = options.smtp;
  const from = options.from ?? 'Scoop <no-reply@localhost>';
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465, // 465 = implicit TLS; others upgrade with STARTTLS
    requireTLS: port !== 465 && options.nodeEnv === 'production',
    auth: user !== undefined && pass !== undefined ? { user, pass } : undefined,
  });

  return {
    async send(message) {
      await transport.sendMail({ from, ...message });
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
