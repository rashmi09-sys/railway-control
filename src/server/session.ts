import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Single-owner session: a passphrase exchanges for an HMAC-signed, expiring
 * cookie. No user table, no session store.
 *
 * Token format: v1.<expiresAtMs>.<base64url(hmac-sha256(secret, "v1.<expiresAtMs>"))>
 * Issued-at is implied: expiresAt − SESSION_TTL_MS.
 */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

/**
 * `__Host-` (production, HTTPS only) makes browsers refuse the cookie unless it
 * is Secure, Path=/ and has no Domain, so a sibling site on a shared parent
 * domain can't plant or overwrite it. Plain HTTP in development can't use it.
 */
export function sessionCookieName(secure: boolean): string {
  return secure ? "__Host-rc_session" : "rc_session";
}

export function createSessionToken(secret: string, now = Date.now()): string {
  const payload = `v1.${now + SESSION_TTL_MS}`;
  return `${payload}.${sign(secret, payload)}`;
}

/**
 * @param notBefore sessions issued before this moment are rejected (see revokeSessions).
 */
export function verifySessionToken(token: string | undefined, secret: string, now = Date.now(), notBefore = 0): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const expiresAt = Number(parts[1]);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return false;
  if (expiresAt - SESSION_TTL_MS < notBefore) return false;
  return safeEqual(sign(secret, `v1.${parts[1]}`), parts[2] ?? "");
}

/**
 * Sign-out ends every session issued so far, not just the browser that clicked
 * it, so a copied cookie stops working too. Held in memory: a restart forgets
 * it, so rotate SESSION_SECRET for a revocation that must survive restarts.
 */
const revocation = globalThis as { __rcSessionsNotBefore?: number };
export const sessionsNotBefore = () => revocation.__rcSessionsNotBefore ?? 0;
export function revokeSessions(now = Date.now()): void {
  revocation.__rcSessionsNotBefore = now;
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
 * Brute-force brake for the sign-in form, with two limits:
 *  - per client: 10 failures in 10 minutes blocks that client only, so a
 *    stranger guessing passphrases can't lock the owner out;
 *  - global: 100 failures in 10 minutes from all clients together blocks
 *    everyone, bounding a distributed attack.
 *
 * The client key is the address Railway's edge puts in X-Real-IP (the edge
 * overwrites it, so it can't be spoofed through Railway). Off Railway there is
 * no trusted proxy, so everything shares one bucket.
 */
export class LoginThrottle {
  private readonly perClient = new Map<string, number[]>();
  private all: number[] = [];

  constructor(
    private readonly clientLimit = 10,
    private readonly globalLimit = 100,
    private readonly windowMs = 10 * 60_000,
    private readonly maxClients = 10_000,
  ) {}

  blocked(client: string, now = Date.now()): boolean {
    this.prune(now);
    return (this.perClient.get(client)?.length ?? 0) >= this.clientLimit || this.all.length >= this.globalLimit;
  }

  fail(client: string, now = Date.now()): void {
    this.all.push(now);
    const list = this.perClient.get(client) ?? [];
    list.push(now);
    this.perClient.delete(client); // re-insert so Map order is least-recently-failed first
    this.perClient.set(client, list);
    while (this.perClient.size > this.maxClients) {
      const oldest = this.perClient.keys().next().value;
      if (oldest === undefined) break;
      this.perClient.delete(oldest);
    }
  }

  succeed(client: string): void {
    this.perClient.delete(client);
  }

  private prune(now: number): void {
    const live = (t: number) => now - t < this.windowMs;
    this.all = this.all.filter(live);
    for (const [k, v] of this.perClient) {
      const kept = v.filter(live);
      if (kept.length) this.perClient.set(k, kept);
      else this.perClient.delete(k);
    }
  }
}
