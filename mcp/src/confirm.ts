import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Two-step writes. A write tool called without `confirm` only returns a preview and a token;
 * the write happens on a second call carrying `confirm: true` and that token.
 *
 * The token is an HMAC over the tool name, the exact arguments and a fingerprint of the
 * data the preview was computed from. So it proves three things:
 *  - a preview was produced by this server (the model can't make one up),
 *  - the arguments haven't changed since (no "preview A, write B"),
 *  - the book hasn't changed in between (otherwise the preview shown to the user is stale).
 * Once the write is done the fingerprint changes, so a token can't be replayed.
 *
 * It does not prove that a human read the preview: that is the client's job (Claude Desktop
 * and Claude Code ask before each tool call). The token makes the model show it first.
 */
export class ConfirmationTokens {
  private readonly secret: Buffer;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(secret: Buffer, ttlMs: number, now: () => number = Date.now) {
    this.secret = secret;
    this.ttlMs = ttlMs;
    this.now = now;
  }

  issue(tool: string, args: object, state: unknown): { token: string; expiresAt: string } {
    const expires = this.now() + this.ttlMs;
    return { token: `${expires}.${this.sign(tool, args, state, expires)}`, expiresAt: new Date(expires).toISOString() };
  }

  /** Returns why the token is refused, or undefined when it is valid. */
  check(token: string, tool: string, args: object, state: unknown): string | undefined {
    const match = /^(\d{13})\.([\w-]{43})$/.exec(token);
    if (!match) return 'The confirmation token is malformed. Call the tool again without confirm to get a new preview.';
    const expires = Number(match[1]);
    const expected = Buffer.from(this.sign(tool, args, state, expires));
    const given = Buffer.from(match[2]!);
    if (!timingSafeEqual(expected, given)) {
      return (
        'The confirmation token does not match these arguments or the book changed since the preview. ' +
        'Call the tool again without confirm to get a new preview, and show it to the user.'
      );
    }
    if (this.now() > expires) return 'The confirmation token has expired. Call the tool again without confirm to get a new preview.';
    return undefined;
  }

  private sign(tool: string, args: object, state: unknown, expires: number): string {
    return createHmac('sha256', this.secret)
      .update(JSON.stringify([tool, canonical(args), fingerprint(state), expires]))
      .digest('base64url');
  }
}

/** Short hash of any JSON value, independent of key order. */
export function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('base64url');
}

/** Same value with object keys sorted and undefined properties dropped, so equal data hashes equally. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  }
  return value;
}
