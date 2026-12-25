// Cold-start gate (zero-cost deployment, C7). On a free host the API sleeps after 15 idle
// minutes and takes about a minute to wake. A refresh sent to a sleeping API can time out in
// the browser and still be processed later: the server rotates the refresh token, the browser
// never gets the new cookie, and its next refresh looks like token theft, which signs the user
// out everywhere. So no API request (above all no refresh) is sent until the API answers
// GET /ready with its JSON body. A host's HTML "waking up" page never passes that check.
//
// Active only when VITE_REALTIME_URL names the API's own origin (the split deployment). Local
// development and tests have no gate. Token expiry, rotation and reuse detection are unchanged:
// the gate only decides when a request may leave.
import { type AxiosInstance, isAxiosError } from 'axios';
import { env } from '../env';

export type WarmupState = 'idle' | 'waiting' | 'failed';

export class ServerUnavailableError extends Error {
  override readonly name = 'ServerUnavailableError';
  constructor() {
    super('The server did not start in time');
  }
}

export interface WarmupConfig {
  /** GET this for readiness, or null for no gate. */
  readyUrl: string | null;
  /** Only an API that has been silent this long is probed first. */
  idleMs: number;
  /** Pause between probes. */
  intervalMs: number;
  /** One probe's own deadline. */
  attemptTimeoutMs: number;
  /** Give up (and offer a retry) after this long. */
  maxWaitMs: number;
  /** The "Starting the demo server" notice appears only for a wait longer than this. */
  noticeDelayMs: number;
  probe: (url: string, signal: AbortSignal) => Promise<boolean>;
}

/** True only for the API's own readiness answer: 200, JSON, { success, data.status: ready }. */
export async function probeReady(url: string, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal,
    });
    if (!response.ok) return false;
    if (!(response.headers.get('content-type') ?? '').includes('application/json')) return false;
    const body = (await response.json()) as { success?: unknown; data?: { status?: unknown } };
    return body.success === true && body.data?.status === 'ready';
  } catch {
    return false;
  }
}

const defaults: WarmupConfig = {
  readyUrl: env.readyUrl,
  idleMs: 10 * 60_000,
  intervalMs: 3_000,
  attemptTimeoutMs: 5_000,
  maxWaitMs: 120_000,
  noticeDelayMs: 1_000,
  probe: probeReady,
};

let config: WarmupConfig = defaults;
/** When the API last answered anything (0 = not yet in this page). */
let lastResponseAt = 0;
let inFlight: Promise<void> | null = null;
let state: WarmupState = 'idle';
const listeners = new Set<(s: WarmupState) => void>();

function setState(next: WarmupState): void {
  if (next === state) return;
  state = next;
  for (const listener of listeners) listener(next);
}

export function getWarmupState(): WarmupState {
  return state;
}

export function subscribeWarmup(listener: (s: WarmupState) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True when this build has a gate (the split deployment). */
export function warmupEnabled(): boolean {
  return config.readyUrl !== null;
}

/** Any answer from the API (success or error status) proves it is awake. */
export function noteApiResponse(): void {
  lastResponseAt = Date.now();
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

async function pollUntilReady(url: string): Promise<void> {
  const started = Date.now();
  const notice = setTimeout(() => {
    setState('waiting');
  }, config.noticeDelayMs);
  try {
    for (;;) {
      const controller = new AbortController();
      const deadline = setTimeout(() => {
        controller.abort();
      }, config.attemptTimeoutMs);
      let ready: boolean;
      try {
        ready = await config.probe(url, controller.signal);
      } finally {
        clearTimeout(deadline);
      }
      if (ready) {
        lastResponseAt = Date.now();
        setState('idle');
        return;
      }
      if (Date.now() - started + config.intervalMs > config.maxWaitMs) {
        setState('failed');
        throw new ServerUnavailableError();
      }
      await wait(config.intervalMs);
    }
  } finally {
    clearTimeout(notice);
  }
}

/**
 * Resolves once the API is known to be awake: at once when there is no gate or the API answered
 * in the last few minutes, otherwise after GET /ready succeeds. Single flight: every request
 * waiting at the same time shares one probe loop. Rejects with ServerUnavailableError when the
 * API didn't come up within maxWaitMs; nothing was sent to it in the meantime.
 */
export function ensureServerAwake(): Promise<void> {
  const url = config.readyUrl;
  if (url === null) return Promise.resolve();
  if (lastResponseAt !== 0 && Date.now() - lastResponseAt < config.idleMs) {
    return Promise.resolve();
  }
  inFlight ??= pollUntilReady(url).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/**
 * Holds each request of `instance` until the API is awake, and records every answer. Changes
 * nothing about the request itself (its timeout starts when it is actually sent).
 */
export function installWarmupGate(instance: AxiosInstance): void {
  instance.interceptors.request.use(async (config) => {
    await ensureServerAwake();
    return config;
  });
  instance.interceptors.response.use(
    (response) => {
      noteApiResponse();
      return response;
    },
    (error: unknown) => {
      if (isAxiosError(error) && error.response !== undefined) noteApiResponse();
      throw error;
    },
  );
}

/** Tests only: replace parts of the configuration and forget earlier answers. */
export function configureWarmupForTests(overrides: Partial<WarmupConfig>): void {
  config = { ...defaults, ...overrides };
  lastResponseAt = 0;
  inFlight = null;
  state = 'idle';
}
