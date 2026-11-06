// Liveness for Railway's healthcheck. Deliberately does not call Railway's API:
// this app being up must not depend on (or spend rate limit on) the upstream.
export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
