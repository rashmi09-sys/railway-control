import { ConfigError, loadAuthConfig } from "@/server/config";
import { json, sameOrigin } from "@/server/http";
import { createSessionToken, LoginThrottle, passphraseMatches, SESSION_COOKIE, SESSION_TTL_MS } from "@/server/session";

export const dynamic = "force-dynamic";

const g = globalThis as { __loginThrottle?: LoginThrottle };
const throttle = (g.__loginThrottle ??= new LoginThrottle());

const cookieAttrs = (maxAgeSec: number) =>
  [`Path=/`, `HttpOnly`, `SameSite=Strict`, `Max-Age=${maxAgeSec}`, process.env.NODE_ENV === "production" ? "Secure" : ""]
    .filter(Boolean)
    .join("; ");

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json(403, { error: "Cross-origin request refused." });

  let auth;
  try {
    auth = loadAuthConfig();
  } catch (err) {
    if (err instanceof ConfigError) return json(503, { error: err.message });
    throw err;
  }

  if (throttle.blocked()) return json(429, { error: "Too many attempts. Try again in a few minutes." });

  const body: unknown = await req.json().catch(() => null);
  const passphrase = typeof body === "object" && body !== null && "passphrase" in body ? (body as { passphrase: unknown }).passphrase : null;
  if (typeof passphrase !== "string" || passphrase.length > 512) return json(400, { error: "Passphrase required." });

  if (!passphraseMatches(passphrase, auth.passphrase)) {
    throttle.fail();
    return json(401, { error: "That passphrase isn't right." });
  }
  throttle.reset();

  const res = json(200, { ok: true });
  res.headers.append("Set-Cookie", `${SESSION_COOKIE}=${createSessionToken(auth.sessionSecret)}; ${cookieAttrs(SESSION_TTL_MS / 1000)}`);
  return res;
}

export async function DELETE(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json(403, { error: "Cross-origin request refused." });
  const res = json(200, { ok: true });
  res.headers.append("Set-Cookie", `${SESSION_COOKIE}=; ${cookieAttrs(0)}`);
  return res;
}
