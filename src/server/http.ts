import "server-only";
import { cookies } from "next/headers";
import { ConfigError, loadAuthConfig } from "./config";
import { SESSION_COOKIE, verifySessionToken } from "./session";

export function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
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
  return verifySessionToken(jar.get(SESSION_COOKIE)?.value, secret);
}

/**
 * CSRF defence for state-changing requests, on top of SameSite=Strict cookies:
 * the browser-set Origin header must match the host we're served on.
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

/** Returns an error Response if the request may not mutate anything, else null. */
export async function guardMutation(req: Request): Promise<Response | null> {
  if (!sameOrigin(req)) return json(403, { error: { kind: "forbidden", message: "Cross-origin request refused.", hint: "" } });
  if (!(await isSignedIn())) return json(401, { error: { kind: "unauthorized", message: "Sign in required.", hint: "" } });
  return null;
}
