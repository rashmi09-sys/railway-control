import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Single-owner session: a passphrase exchanges for an HMAC-signed,
 * expiring cookie. No user table, no session store.
 *
 * Token format: v1.<expiresAtMs>.<base64url(hmac-sha256(secret, "v1.<expiresAtMs>"))>
 */
export const SESSION_COOKIE = "rc_session";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export function createSessionToken(secret: string, now = Date.now()): string {
  const payload = `v1.${now + SESSION_TTL_MS}`;
  return `${payload}.${sign(secret, payload)}`;
}

export function verifySessionToken(token: string | undefined, secret: string, now = Date.now()): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const expiresAt = Number(parts[1]);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return false;
  return safeEqual(sign(secret, `v1.${parts[1]}`), parts[2] ?? "");
}

export function passphraseMatches(input: string, expected: string): boolean {
  // Hash both so the comparison is constant-time regardless of length.
  const a = createHash("sha256").update(input).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Global brute-force brake for the login form: after 10 failures in 10 minutes,
 * refuse all attempts until the window passes. Global (not per-IP) because
 * client IPs are spoofable and there is exactly one legitimate user.
 */
export class LoginThrottle {
  private failures: number[] = [];
  constructor(
    private readonly limit = 10,
    private readonly windowMs = 10 * 60_000,
  ) {}

  blocked(now = Date.now()): boolean {
    this.failures = this.failures.filter((t) => now - t < this.windowMs);
    return this.failures.length >= this.limit;
  }

  fail(now = Date.now()): void {
    this.failures.push(now);
  }

  reset(): void {
    this.failures = [];
  }
}
