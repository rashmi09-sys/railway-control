import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Single-owner session: a passphrase exchanges for an HMAC-signed, expiring
 * cookie. No user table, no session store.
 *
 * Token format: v2.<expiresAtMs>.<base64url(hmac-sha256(secret, "v2.<processEpoch>.<expiresAtMs>"))>
 * Issued-at is implied: expiresAt − SESSION_TTL_MS.
 *
 * Sessions are bound to this server process. The signature covers a random
 * epoch chosen at startup and never sent to the browser, so a restart or
 * redeploy invalidates every cookie issued before it. That is what makes
 * sign-out durable without a session store: revocations are kept in memory
 * (below), and the cookies they revoked can't outlive the memory that
 * revoked them. The cost: the owner signs in again after each restart.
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

const epochHolder = globalThis as { __rcSessionEpoch?: string };
const processEpoch = () => (epochHolder.__rcSessionEpoch ??= randomBytes(16).toString("base64url"));

/** Test hook: behave as a freshly started process. */
export function simulateRestartForTests(): void {
  epochHolder.__rcSessionEpoch = undefined;
  revocation.__rcSessionsNotBefore = undefined;
}

export function createSessionToken(secret: string, now = Date.now()): string {
  const expiresAt = String(now + SESSION_TTL_MS);
  return `v2.${expiresAt}.${sign(secret, `v2.${processEpoch()}.${expiresAt}`)}`;
}

/**
 * @param notBefore sessions issued at or before this moment are rejected (see revokeSessions).
 */
export function verifySessionToken(token: string | undefined, secret: string, now = Date.now(), notBefore = 0): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v2") return false;
  const expiresAt = Number(parts[1]);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return false;
  if (expiresAt - SESSION_TTL_MS <= notBefore) return false; // issued at or before a sign-out
  return safeEqual(sign(secret, `v2.${processEpoch()}.${parts[1]}`), parts[2] ?? "");
}

/**
 * Sign-out ends every session issued so far, not just the browser that clicked
 * it, so a copied cookie stops working too. Held in memory; a restart forgets
 * it, but also invalidates every earlier cookie (see the process epoch above),
 * so nothing that was signed out can come back.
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
