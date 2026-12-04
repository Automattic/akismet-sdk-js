/**
 * Every error the SDK throws must be safe to log in full, including its cause chain.
 * The API key travels in POST bodies, so transport errors, proxy error pages, and debug
 * headers can all echo it back.
 */

/** The value after an `api_key=`/`key=` label; the lookbehind leaves the label readable. */
const KEY_PARAM = /(?<=\b(?:api_)?key=)[^&\s'"]+/gi;
const REDACTED = '***';
/** Keeps HTML error pages and runaway server values out of logs. */
const MAX_DIAGNOSTIC_LENGTH = 200;
/** Deep enough for any real transport stack; shallow enough that a runaway chain stays cheap. */
const MAX_CAUSE_DEPTH = 8;

/**
 * The server's own spelling of a key: lowercased, non-alphanumerics stripped, left-padded
 * to 12 characters. It quotes the key this way in alert headers, so `ABCD-EF12-3456` comes
 * back as `abcdef123456`.
 */
function serverNormalizedKey(secret: string): string | null {
  const stripped = secret.toLowerCase().replaceAll(/[^a-z0-9]/g, '');
  return stripped === '' ? null : stripped.padStart(12, '0');
}

/**
 * Mask every `api_key=`/`key=` value, every exact literal, URL-encoded, or form-encoded copy
 * of `secret`, and its server-normalized form in any letter case.
 *
 * Every match is found in the original text and masked in one pass. Masking one match before
 * looking for the next can cut a key in two, or break the `key=` label the pattern needs, and
 * leave part of the key where no later search recognizes it.
 */
export function redactSecret(text: string, secret: string | null): string {
  // One flag per UTF-16 unit, so overlapping and touching matches merge into one run.
  const masked = new Uint8Array(text.length);
  for (const match of text.matchAll(KEY_PARAM)) {
    masked.fill(1, match.index, match.index + match[0].length);
  }
  if (secret !== null && secret !== '') {
    // The form spelling comes from URLSearchParams, the encoder the request body uses.
    const spellings = new Set([
      secret,
      encodeURIComponent(secret),
      new URLSearchParams({ k: secret }).toString().slice(2),
    ]);
    for (const spelling of spellings) {
      for (let at = text.indexOf(spelling); at !== -1; at = text.indexOf(spelling, at + 1)) {
        masked.fill(1, at, at + spelling.length);
      }
    }
    const normalized = serverNormalizedKey(secret);
    if (normalized !== null) {
      // Only [a-z0-9] remain, so the pattern needs no escaping.
      const pattern = new RegExp(normalized, 'gi');
      for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
        masked.fill(1, match.index, match.index + normalized.length);
        // Resume one past the start, not at the end, so overlapping copies are found too.
        pattern.lastIndex = match.index + 1;
      }
    }
  }
  return maskRuns(text, masked);
}

/** Replace each run of flagged characters with a single marker. */
function maskRuns(text: string, masked: Uint8Array): string {
  let out = '';
  let cursor = 0;
  for (let start = masked.indexOf(1); start !== -1; start = masked.indexOf(1, cursor)) {
    const end = masked.indexOf(0, start);
    out += `${text.slice(cursor, start)}${REDACTED}`;
    cursor = end === -1 ? text.length : end;
  }
  return out + text.slice(cursor);
}

/**
 * Redact, then truncate, never the other way round: truncating first can leave a
 * prefix of the key that exact-match redaction no longer recognizes.
 */
export function safeDiagnostic(text: string, secret: string | null): string {
  const redacted = redactSecret(text, secret);
  return redacted.length > MAX_DIAGNOSTIC_LENGTH
    ? `${redacted.slice(0, MAX_DIAGNOSTIC_LENGTH)}...`
    : redacted;
}

/**
 * Build a loggable copy of a caught error: same name, `code`, and stack shape, with
 * the secret removed from every string and the cause chain sanitized recursively.
 * The original object is never attached, so nothing it references can leak.
 * Cyclic or very deep cause chains end in a marker error instead of recursing.
 */
export function sanitizeCause(error: unknown, secret: string | null): Error | undefined {
  return sanitize(error, secret, new Set(), 0);
}

function sanitize(
  error: unknown,
  secret: string | null,
  seen: Set<Error>,
  depth: number
): Error | undefined {
  if (!(error instanceof Error)) {
    return undefined;
  }
  if (seen.has(error)) {
    return new Error('[circular cause omitted]');
  }
  if (depth >= MAX_CAUSE_DEPTH) {
    return new Error('[cause chain truncated]');
  }
  seen.add(error);

  const safe = new Error(redactSecret(error.message, secret));
  safe.name = redactSecret(error.name, secret);
  if (typeof error.stack === 'string') {
    safe.stack = redactSecret(error.stack, secret);
  }

  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string') {
    (safe as { code?: string }).code = redactSecret(code, secret);
  }

  const inner = sanitize((error as { cause?: unknown }).cause, secret, seen, depth + 1);
  if (inner !== undefined) {
    (safe as { cause?: Error }).cause = inner;
  }

  return safe;
}
