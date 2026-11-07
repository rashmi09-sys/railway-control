import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCommand } from "@/server/command";
import { createSessionToken, LoginThrottle, passphraseMatches, SESSION_COOKIE, SESSION_TTL_MS, verifySessionToken } from "@/server/session";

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
    jar.set(SESSION_COOKIE, "v1.99999999999999.forged");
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

  it("throttles after 10 failures in the window", () => {
    const t = new LoginThrottle(10, 60_000);
    for (let i = 0; i < 10; i++) t.fail(0);
    expect(t.blocked(1)).toBe(true);
    expect(t.blocked(60_001)).toBe(false);
  });
});

describe("parseCommand", () => {
  it("accepts exactly the two supported shapes", () => {
    expect(parseCommand({ action: "start" })).toEqual({ action: "start" });
    const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    expect(parseCommand({ action: "stop", deploymentId: id })).toEqual({ action: "stop", deploymentId: id });
    expect(parseCommand([{ action: "start" }])).toBeNull();
    expect(parseCommand({ action: "acknowledge", operationId: id })).toEqual({ action: "acknowledge", operationId: id });
    expect(parseCommand({ action: "acknowledge" })).toBeNull();
    expect(parseCommand({ action: "acknowledge", operationId: "x", extra: 1 })).toBeNull();
  });
});
