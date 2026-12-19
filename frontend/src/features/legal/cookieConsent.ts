export const COOKIE_CONSENT_KEY = 'scoop_cookie_consent';
export const COOKIE_CONSENT_VERSION = 1;

export type CookieConsentDecision = 'accepted' | 'rejected' | 'custom';

export interface CookieConsentCategories {
  necessary: true;
  functional: boolean;
}

export interface CookieConsentState {
  version: number;
  decision: CookieConsentDecision;
  categories: CookieConsentCategories;
  updatedAt: string;
}

const CONSENT_CHANGED_EVENT = 'scoop:cookie-consent-changed';
const OPEN_PREFS_EVENT = 'scoop:open-cookie-preferences';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Reads stored cookie consent without writing anything if the user has not decided yet. */
export function readCookieConsent(): CookieConsentState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COOKIE_CONSENT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    if (parsed.version !== COOKIE_CONSENT_VERSION) return null;
    if (
      parsed.decision !== 'accepted' &&
      parsed.decision !== 'rejected' &&
      parsed.decision !== 'custom'
    ) {
      return null;
    }
    if (!isRecord(parsed.categories) || typeof parsed.categories.functional !== 'boolean') {
      return null;
    }
    return {
      version: COOKIE_CONSENT_VERSION,
      decision: parsed.decision,
      categories: {
        necessary: true,
        functional: parsed.categories.functional,
      },
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return null;
  }
}

export function writeCookieConsent(
  decision: CookieConsentDecision,
  functional: boolean,
): CookieConsentState {
  const next: CookieConsentState = {
    version: COOKIE_CONSENT_VERSION,
    decision,
    categories: {
      necessary: true,
      functional,
    },
    updatedAt: new Date().toISOString(),
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable (private mode or blocked storage); keep in-memory UX functional.
    }
    window.dispatchEvent(new CustomEvent(CONSENT_CHANGED_EVENT, { detail: next }));
  }

  return next;
}

export function hasFunctionalConsent(): boolean {
  const state = readCookieConsent();
  return state?.categories.functional ?? false;
}

export function openCookiePreferences(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OPEN_PREFS_EVENT));
}

export function subscribeCookieConsent(
  onChange: (state: CookieConsentState | null) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = () => {
    onChange(readCookieConsent());
  };
  window.addEventListener(CONSENT_CHANGED_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(CONSENT_CHANGED_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function subscribeOpenCookiePreferences(onOpen: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(OPEN_PREFS_EVENT, onOpen);
  return () => {
    window.removeEventListener(OPEN_PREFS_EVENT, onOpen);
  };
}
