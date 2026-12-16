// Winston logger: JSON in production, readable lines in development, silent in tests.
// Never pass request bodies, query strings, headers or env values to it. As a backstop,
// any field whose name looks secret is replaced with [REDACTED] before output.
import winston from 'winston';

const SECRET_KEY = /pass(word)?|secret|token|authorization|cookie|uri|dsn|api[-_]?key|credential/i;

/** Deep-copies plain data, replacing values of secret-looking keys. */
export function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    out[key] = SECRET_KEY.test(key) ? '[REDACTED]' : redactSecrets(inner, depth + 1);
  }
  return out;
}

const redact = winston.format((info) => {
  for (const key of Object.keys(info)) {
    if (key === 'level' || key === 'message') continue;
    info[key] = SECRET_KEY.test(key) ? '[REDACTED]' : redactSecrets(info[key]);
  }
  return info;
});

const jsonFormat = winston.format.combine(
  redact(),
  winston.format.timestamp(),
  winston.format.json(),
);

const prettyFormat = winston.format.combine(
  redact(),
  winston.format.timestamp({ format: 'HH:mm:ss' }),
  winston.format.colorize(),
  winston.format.printf((info) => {
    const { timestamp, level, message, ...meta } = info;
    const extra = Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
    return `${String(timestamp)} ${level} ${String(message)}${extra}`;
  }),
);

export type NodeEnv = 'development' | 'production' | 'test';

function formatFor(nodeEnv: NodeEnv) {
  return nodeEnv === 'production' ? jsonFormat : prettyFormat;
}

const initialEnv: NodeEnv = process.env.NODE_ENV === 'production' ? 'production' : 'development';

// winston types `transports.Console` as an interface-backed constructor, so passing it where a
// TransportStream is expected trips no-unsafe-class-instance-assignment even though it is the
// real class. The two disables below are for that typing gap only.
function consoleTransport() {
  return new winston.transports.Console();
}

export const logger = winston.createLogger({
  level: 'info',
  format: formatFor(initialEnv),
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- winston typings
  transports: [consoleTransport()],
  silent: process.env.NODE_ENV === 'test',
});

/** Apply validated settings once env.ts has loaded (called from server.ts). */
export function configureLogger(options: { nodeEnv: NodeEnv; level: string }): void {
  logger.configure({
    level: options.level,
    format: formatFor(options.nodeEnv),
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- winston typings
    transports: [consoleTransport()],
    silent: options.nodeEnv === 'test',
  });
}
