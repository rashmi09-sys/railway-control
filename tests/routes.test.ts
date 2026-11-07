import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCommand } from "@/server/command";
import { SESSION_COOKIE } from "@/server/http";
import { createSessionToken, LoginThrottle, passphraseMatches, SESSION_TTL_MS, simulateRestartForTests, verifySessionToken } from "@/server/session";

const SECRET = "test-session-secret-0123456789abcdefghijkl";
const PASS = "correct horse battery staple";

// Route handlers read cookies through next/headers; give them a request-scoped jar.
let jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }),
}));

type Handler = (req: Request) => Promise<Response>;
let container: { POST: Handler };
let state: { GET: Handler };
let session: { POST: Handler; DELETE: Handler };

beforeAll(async () => {
  vi.stubEnv("RAILWAY_MODE", "mock");
  vi.stubEnv("RAILWAY_ENVIRONMENT_ID", "");
  vi.stubEnv("OWNER_PASSPHRASE", PASS);
  vi.stubEnv("SESSION_SECRET", SECRET);
  delete (globalThis as { __railwayControl?: unknown }).__railwayControl;
  container = await import("@/app/api/container/route");
  state = await import("@/app/api/state/route");
  session = await import("@/app/api/session/route");
});

beforeEach(() => {
  jar = new Map();
});

const signIn = () => jar.set(SESSION_COOKIE, createSessionToken(SECRET));
const post = (path: string, body: unknown, headers: Record<string, string> = { origin: "http://app.test" }) =>
  new Request(`http://app.test${path}`, { method: "POST", headers: { host: "app.test", "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("mutation route is protected", () => {
  it("401 without a session", async () => {
    expect((await container.POST(post("/api/container", { action: "start" }))).status).toBe(401);
  });

  it("401 with a forged or expired session cookie", async () => {
    jar.set(SESSION_COOKIE, "v2.99999999999999.forged");
    expect((await container.POST(post("/api/container", { action: "start" }))).status).toBe(401);
    jar.set(SESSION_COOKIE, "v1.99999999999999.forged"); // the retired format is refused too
    expect((await container.POST(post("/api/container", { action: "start" }))).status).toBe(401);
    jar.set(SESSION_COOKIE, createSessionToken(SECRET, Date.now() - SESSION_TTL_MS - 1));
    expect((await container.POST(post("/api/container", { action: "start" }))).status).toBe(401);
  });

  it("403 cross-origin, even with a valid session (CSRF)", async () => {
    signIn();
    expect((await container.POST(post("/api/container", { action: "start" }, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await container.POST(post("/api/container", { action: "start" }, {}))).status).toBe(403);
  });

  it.each([
    [{ action: "delete" }],
    [{ action: "stop" }],
    [{ action: "stop", deploymentId: "../../etc" }],
    [{ action: "stop", deploymentId: "not-a-uuid" }],
    [{ action: "start", serviceId: "33333333-3333-4333-8333-333333333333" }],
    [{ action: "acknowledge", operationId: "not-a-uuid" }],
    [{ query: "mutation { serviceDelete(id: \"x\") }" }],
    [null],
  ])("400 for malformed or unsupported body %j", async (body) => {
    signIn();
    expect((await container.POST(post("/api/container", body))).status).toBe(400);
  });

  it("415 unless the body is declared as JSON (forces a CORS preflight for cross-site callers)", async () => {
    signIn();
    const res = await container.POST(post("/api/container", { action: "start" }, { origin: "http://app.test", "content-type": "text/plain" }));
    expect(res.status).toBe(415);
  });

  it("413 for an oversized body, whether declared or streamed", async () => {
    signIn();
    const big = { action: "start", pad: "x".repeat(5000) };
    expect((await container.POST(post("/api/container", big))).status).toBe(413);
    const streamed = new Request("http://app.test/api/container", {
      method: "POST",
      headers: { host: "app.test", origin: "http://app.test", "content-type": "application/json" },
      body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(JSON.stringify(big))); c.close(); } }),
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    expect((await container.POST(streamed)).status).toBe(413);
  });

  it("signed-in, same-origin start succeeds (mock mode)", async () => {
    signIn();
    const res = await container.POST(post("/api/container", { action: "start" }));
    expect(res.status).toBe(200);
    expect((await res.json()).pending.kind).toBe("start");
  });
});

describe("state route", () => {
  it("401 without a session", async () => {
    expect((await state.GET(new Request("http://app.test/api/state"))).status).toBe(401);
  });

  it("returns no-store state when signed in", async () => {
    signIn();
    const res = await state.GET(new Request("http://app.test/api/state"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).mode).toBe("mock");
  });
});

describe("login", () => {
  it("sets an HttpOnly SameSite=Strict cookie on the right passphrase", async () => {
    const res = await session.POST(post("/api/session", { passphrase: PASS }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
  });

  it("sign-out ends every session, including a copied cookie", async () => {
    const copied = createSessionToken(SECRET, Date.now() - 1000);
    jar.set(SESSION_COOKIE, copied);
    expect((await state.GET(new Request("http://app.test/api/state"))).status).toBe(200);
    const out = await session.DELETE(new Request("http://app.test/api/session", { method: "DELETE", headers: { host: "app.test", origin: "http://app.test" } }));
    expect(out.status).toBe(200);
    expect((await state.GET(new Request("http://app.test/api/state"))).status).toBe(401);
    // Signing in again afterwards works.
    const res = await session.POST(post("/api/session", { passphrase: PASS }));
    expect(res.status).toBe(200);
    jar.set(SESSION_COOKIE, (res.headers.get("set-cookie") ?? "").split(";")[0]!.split("=").slice(1).join("="));
    expect((await state.GET(new Request("http://app.test/api/state"))).status).toBe(200);
  });

  it("a stranger's failed guesses don't lock the owner out (per-client buckets behind Railway's edge)", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_ID", "app-env");
    try {
      const from = (ip: string, passphrase: string) => post("/api/session", { passphrase }, { origin: "http://app.test", "x-real-ip": ip });
      for (let i = 0; i < 10; i++) await session.POST(from("203.0.113.9", `wrong-${i}`));
      expect((await session.POST(from("203.0.113.9", PASS))).status).toBe(429);
      expect((await session.POST(from("198.51.100.4", PASS))).status).toBe(200);
    } finally {
      vi.stubEnv("RAILWAY_ENVIRONMENT_ID", "");
    }
  });

  it("401 on the wrong passphrase; 403 cross-origin", async () => {
    expect((await session.POST(post("/api/session", { passphrase: "nope" }))).status).toBe(401);
    expect((await session.POST(post("/api/session", { passphrase: PASS }, { origin: "https://evil.example" }))).status).toBe(403);
  });
});

describe("session primitives", () => {
  it("verifies, expires and rejects tampering", () => {
    const t = createSessionToken(SECRET, 1000);
    expect(verifySessionToken(t, SECRET, 2000)).toBe(true);
    expect(verifySessionToken(t, SECRET, 1000 + SESSION_TTL_MS + 1)).toBe(false);
    expect(verifySessionToken(t, "another-secret-another-secret-123", 2000)).toBe(false);
    const [v, exp, sig] = t.split(".");
    expect(verifySessionToken(`${v}.${Number(exp) + 1e9}.${sig}`, SECRET, 2000)).toBe(false);
  });

  it("compares passphrases in constant time regardless of length", () => {
    expect(passphraseMatches(PASS, PASS)).toBe(true);
    expect(passphraseMatches("x", PASS)).toBe(false);
  });

  it("throttle: per-client limit, global ceiling, window expiry, success clears the client", () => {
    const t = new LoginThrottle(3, 5, 60_000);
    for (let i = 0; i < 3; i++) t.fail("a", 0);
    expect(t.blocked("a", 1)).toBe(true);
    expect(t.blocked("b", 1)).toBe(false);
    t.fail("b", 1);
    t.fail("c", 1);
    expect(t.blocked("d", 2)).toBe(true); // 5 failures in total → global ceiling
    expect(t.blocked("a", 60_002)).toBe(false); // window passed
    t.fail("e", 70_000);
    t.succeed("e");
    expect(t.blocked("e", 70_001)).toBe(false);
  });

  it("throttle memory is bounded even with many distinct clients", () => {
    const t = new LoginThrottle(10, 1e9, 60_000, 100);
    for (let i = 0; i < 1000; i++) t.fail(`ip-${i}`, 0);
    expect((t as unknown as { perClient: Map<string, number[]> }).perClient.size).toBe(100);
  });

  it("a signed-out cookie stays dead across a server restart (sessions are bound to the process)", async () => {
    const before = createSessionToken(SECRET);
    jar.set(SESSION_COOKIE, before);
    await session.DELETE(new Request("http://app.test/api/session", { method: "DELETE", headers: { host: "app.test", origin: "http://app.test" } }));
    expect((await state.GET(new Request("http://app.test/api/state"))).status).toBe(401);

    simulateRestartForTests(); // in-memory revocation is gone…
    expect((await state.GET(new Request("http://app.test/api/state"))).status).toBe(401); // …and the cookie still fails
    expect(verifySessionToken(before, SECRET, Date.now(), 0)).toBe(false);

    // Any cookie from before a restart fails, signed out or not; a new sign-in works.
    const unrevoked = createSessionToken(SECRET);
    simulateRestartForTests();
    expect(verifySessionToken(unrevoked, SECRET)).toBe(false);
    const res = await session.POST(post("/api/session", { passphrase: PASS }));
    jar.set(SESSION_COOKIE, (res.headers.get("set-cookie") ?? "").split(";")[0]!.split("=").slice(1).join("="));
    expect((await state.GET(new Request("http://app.test/api/state"))).status).toBe(200);
  });

  it("revocation: tokens issued before notBefore are rejected", () => {
    const t = createSessionToken(SECRET, 1000);
    expect(verifySessionToken(t, SECRET, 2000, 999)).toBe(true);
    expect(verifySessionToken(t, SECRET, 2000, 1001)).toBe(false);
    expect(verifySessionToken(t, SECRET, 2000, 1000)).toBe(false); // issued in the same millisecond as the sign-out
  });
});

describe("parseCommand", () => {
  it("accepts exactly the three supported shapes", () => {
    expect(parseCommand({ action: "start" })).toEqual({ action: "start" });
    const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    expect(parseCommand({ action: "stop", deploymentId: id })).toEqual({ action: "stop", deploymentId: id });
    expect(parseCommand([{ action: "start" }])).toBeNull();
    expect(parseCommand({ action: "acknowledge", operationId: id })).toEqual({ action: "acknowledge", operationId: id });
    expect(parseCommand({ action: "acknowledge" })).toBeNull();
    expect(parseCommand({ action: "acknowledge", operationId: "x", extra: 1 })).toBeNull();
  });
});

describe("misconfiguration is not disclosed to the browser", () => {
  it("sign-in answers 503 with a generic message; the server log names the problem", async () => {
    vi.stubEnv("SESSION_SECRET", "short");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await session.POST(post("/api/session", { passphrase: PASS }));
      expect(res.status).toBe(503);
      const text = JSON.stringify(await res.json());
      expect(text).not.toMatch(/SESSION_SECRET|OWNER_PASSPHRASE|short/);
      expect(log.mock.calls.flat().join(" ")).toMatch(/SESSION_SECRET/);
    } finally {
      log.mockRestore();
      vi.stubEnv("SESSION_SECRET", SECRET);
    }
  });
});
