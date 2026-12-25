// Reads why Brevo refused an email, in a form that is safe to log.
//
// Brevo answers errors as JSON: { "code": "permission_denied", "message": "…" }. The status alone
// can't tell causes apart (a restricted key and an account Brevo hasn't activated can both be
// 403 permission_denied), so the message matters. It is Brevo's text and can quote anything we
// sent, so it is never logged raw: known values and anything that looks like an address, link,
// key, token or phone number are removed, and only `code` and `message` are ever used.

export interface ProviderError {
  /** Brevo's own error code, or null when missing or not a plain word like "permission_denied". */
  providerCode: string | null;
  /** Brevo's message with private values removed, at most 200 characters; null if unusable. */
  providerMessage: string | null;
}

const NO_DETAIL: ProviderError = { providerCode: null, providerMessage: null };
/** Real error bodies are far smaller; anything longer is not read. */
const MAX_BODY_BYTES = 16_384;
const MAX_MESSAGE_LENGTH = 200;
const PROVIDER_CODE = /^[a-z]+(?:_[a-z]+)*$/;

function redactPatterns(text: string): string {
  return (
    text
      // Control characters (log forging) and markup (a quoted email body).
      .replace(/\p{C}+/gu, ' ')
      .replace(/<[^>]*>?/g, ' [markup] ')
      .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[link]')
      .replace(/[^\s@"'<>(),;:]+(?:@|%40)[^\s@"'<>(),;:]+/gi, '[email]')
      .replace(/\bxkeysib\S*/gi, '[key]')
      .replace(/\b(token|key|password|secret|authorization|bearer)\s*[=:]\s*\S+/gi, '$1=[redacted]')
      // Long runs with a digit or capital inside, or very long ones: keys, tokens, hashes.
      .replace(/[\w+/=-]{16,}/g, (run) =>
        run.length >= 32 || /\d|[a-z_-][A-Z]/.test(run) ? '[redacted]' : run,
      )
      // Phone numbers. An IP address stays: it says which address Brevo refused.
      .replace(/\+?\d(?:[ -]?\d){7,}/g, '[number]')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** `privateValues`: everything of ours the answer might quote (key, recipient, content…). */
export function sanitizeProviderMessage(raw: string, privateValues: readonly string[]): string {
  // Longest first, so a value inside another one can't leave the rest behind.
  const known = privateValues
    .map((value) => value.trim())
    .filter((value) => value.length >= 4)
    .sort((a, b) => b.length - a.length);
  let text = raw;
  for (const value of known) {
    text = text.replace(
      new RegExp(value.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&'), 'gi'),
      '[redacted]',
    );
  }
  // Only the start is logged, so the patterns never run over a huge message.
  const safe = redactPatterns(text.slice(0, MAX_MESSAGE_LENGTH * 10));
  return safe.length > MAX_MESSAGE_LENGTH ? `${safe.slice(0, MAX_MESSAGE_LENGTH - 1)}…` : safe;
}

/** The body as text, or null when it is too large, cut off or times out. */
async function readBody(response: Response): Promise<string | null> {
  if (response.body === null) return null;
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  }
}

/** Never throws: an unreadable answer must not hide the HTTP status. */
export async function readProviderError(
  response: Response,
  privateValues: readonly string[],
): Promise<ProviderError> {
  const text = await readBody(response);
  if (text === null) return NO_DETAIL;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NO_DETAIL;
  }
  if (typeof body !== 'object' || body === null) return NO_DETAIL;
  const { code, message } = body as Record<string, unknown>;
  const providerMessage =
    typeof message === 'string' ? sanitizeProviderMessage(message, privateValues) : '';
  return {
    providerCode:
      typeof code === 'string' && code.length <= 40 && PROVIDER_CODE.test(code) ? code : null,
    providerMessage: providerMessage === '' ? null : providerMessage,
  };
}
