import "server-only";
import { cookies } from "next/headers";
import { ConfigError, loadAuthConfig } from "./config";
import { SESSION_TTL_MS, sessionCookieName, sessionsNotBefore, verifySessionToken } from "./session";

/** HTTPS-only cookie features need production (Railway terminates TLS); local dev is plain HTTP. */
const SECURE = process.env.NODE_ENV === "production";
export const SESSION_COOKIE = sessionCookieName(SECURE);

export function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function sessionCookie(value: string, maxAgeMs = SESSION_TTL_MS): string {
  return [`${SESSION_COOKIE}=${value}`, "Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${Math.floor(maxAgeMs / 1000)}`, SECURE ? "Secure" : ""]
    .filter(Boolean)
    .join("; ");
}

export async function isSignedIn(): Promise<boolean> {
  let secret: string;
  try {
    secret = loadAuthConfig().sessionSecret;
  } catch (err) {
    if (err instanceof ConfigError) return false;
    throw err;
  }
  const jar = await cookies();
  return verifySessionToken(jar.get(SESSION_COOKIE)?.value, secret, Date.now(), sessionsNotBefore());
}

/**
 * CSRF defence for state-changing requests, on top of SameSite=Strict cookies
 * and the JSON content-type requirement: the browser-set Origin must match the
 * host we're served on. Behind Railway, X-Forwarded-Host is set by the edge
 * (it overwrites any client value); locally there's only Host.
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return host !== null && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Who is this, for throttling? Railway's edge overwrites X-Real-IP, so it's
 * trustworthy there. Anywhere else it could be forged, so everyone shares a bucket.
 */
export function clientKey(req: Request): string {
  if (!process.env.RAILWAY_ENVIRONMENT_ID) return "local";
  return req.headers.get("x-real-ip") ?? "unknown";
}

const MAX_BODY_BYTES = 2048;

export type BodyResult = { ok: true; value: unknown } | { ok: false; response: Response };

/**
 * Reads a small JSON body. Requires `Content-Type: application/json` (which a
 * cross-site page can't send without a CORS preflight we never approve) and
 * stops reading past 2 KB, so an unauthenticated client can't make the server
 * buffer an arbitrarily large payload.
 */
export async function readJsonBody(req: Request, maxBytes = MAX_BODY_BYTES): Promise<BodyResult> {
  const fail = (status: number, message: string): BodyResult => ({ ok: false, response: json(status, { error: { kind: "invalid_request", message, hint: "" } }) });
  if (!/^application\/json(\s*;|$)/i.test(req.headers.get("content-type") ?? "")) return fail(415, "Expected application/json.");
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return fail(413, "Request body too large.");
  if (!req.body) return fail(400, "Request body required.");

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return fail(413, "Request body too large.");
    }
    chunks.push(value);
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
  } catch {
    return fail(400, "Request body must be JSON.");
  }
}

/** Returns an error Response if the request may not mutate anything, else null. */
export async function guardMutation(req: Request): Promise<Response | null> {
  if (!sameOrigin(req)) return json(403, { error: { kind: "forbidden", message: "Cross-origin request refused.", hint: "" } });
  if (!(await isSignedIn())) return json(401, { error: { kind: "unauthorized", message: "Sign in required.", hint: "" } });
  return null;
}
