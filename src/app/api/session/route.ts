import { ConfigError, loadAuthConfig } from "@/server/config";
import { clientKey, json, readJsonBody, sameOrigin, sessionCookie } from "@/server/http";
import { createSessionToken, LoginThrottle, passphraseMatches, revokeSessions, sessionsNotBefore } from "@/server/session";

export const dynamic = "force-dynamic";

const g = globalThis as { __loginThrottle?: LoginThrottle };
const throttle = (g.__loginThrottle ??= new LoginThrottle());

/** Sign in. Cheap checks first (origin, throttle), then the bounded body, then the constant-time comparison. */
export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json(403, { error: "Cross-origin request refused." });

  let auth;
  try {
    auth = loadAuthConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`[railway-control] configuration error: ${err.message}`);
      return json(503, { error: "This app isn't configured yet. The server log names the setting to fix." });
    }
    throw err;
  }

  const client = clientKey(req);
  if (throttle.blocked(client)) return json(429, { error: "Too many attempts. Try again in a few minutes." });

  const body = await readJsonBody(req);
  if (!body.ok) return body.response;
  const v = body.value;
  const passphrase = typeof v === "object" && v !== null && "passphrase" in v ? (v as { passphrase: unknown }).passphrase : null;
  if (typeof passphrase !== "string" || passphrase.length > 512) return json(400, { error: "Passphrase required." });

  if (!passphraseMatches(passphrase, auth.passphrase)) {
    throttle.fail(client);
    console.warn(JSON.stringify({ evt: "sign_in_failed" }));
    return json(401, { error: "That passphrase isn't right." });
  }
  throttle.succeed(client);

  const res = json(200, { ok: true });
  // Issued strictly after any sign-out, even one in the same millisecond.
  const issuedAt = Math.max(Date.now(), sessionsNotBefore() + 1);
  res.headers.append("Set-Cookie", sessionCookie(createSessionToken(auth.sessionSecret, issuedAt)));
  return res;
}

/** Sign out. Ends every session issued so far (see revokeSessions), then clears this browser's cookie. */
export async function DELETE(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json(403, { error: "Cross-origin request refused." });
  revokeSessions();
  const res = json(200, { ok: true });
  res.headers.append("Set-Cookie", sessionCookie("", 0));
  return res;
}
