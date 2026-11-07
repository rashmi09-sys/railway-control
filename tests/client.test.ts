import { describe, expect, it } from "vitest";
import { execute, parseRetryAfter, RailwayApiError } from "@/server/railway/client";
import type { Transport } from "@/server/railway/transport";
import { respond, timeoutError, TOKEN } from "./harness";

const req = { operationName: "ControlState", query: "query { x }", variables: {} };
const opts = { timeoutMs: 1000, secrets: [TOKEN] };
const run = (t: Transport) => execute(t, req, opts);
const fails = async (t: Transport): Promise<RailwayApiError> => {
  const err = await run(t).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(RailwayApiError);
  return err as RailwayApiError;
};

describe("GraphQL client", () => {
  it("returns data and rate-limit headers on success", async () => {
    const r = await run(async () => respond(200, { data: { ok: true } }, { "x-ratelimit-limit": "1000", "x-ratelimit-remaining": "998" }));
    expect(r.data).toEqual({ ok: true });
    expect(r.rateLimit).toEqual({ limit: 1000, remaining: 998, reset: null });
  });

  it("treats HTTP 200 with an errors array as a failure, even with partial data", async () => {
    const err = await fails(async () => respond(200, { data: { x: null }, errors: [{ message: "Service not found" }] }));
    expect(err.kind).toBe("graphql");
    expect(err.message).toBe("Service not found");
    expect(err.ambiguous).toBe(false);
  });

  it.each([
    ["HTTP 401", async () => respond(401, "")],
    ["Railway's 200 + 'Not Authorized'", async () => respond(200, { data: null, errors: [{ message: "Not Authorized" }] })],
  ])("classifies %s as unauthorized", async (_n, t) => {
    expect((await fails(t)).kind).toBe("unauthorized");
  });

  it("reads Retry-After on 429 (seconds and HTTP-date forms)", async () => {
    const err = await fails(async () => respond(429, "", { "retry-after": "42" }));
    expect(err.kind).toBe("rate_limited");
    expect(err.retryAfterMs).toBe(42_000);
    expect(err.ambiguous).toBe(false);
    expect(parseRetryAfter("Sat, 07 Nov 2026 10:01:00 GMT", Date.parse("2026-11-07T10:00:00Z"))).toBe(60_000);
    expect(parseRetryAfter("garbage")).toBeNull();
  });

  it("defaults to 60s when a 429 has no Retry-After", async () => {
    expect((await fails(async () => respond(429, ""))).retryAfterMs).toBe(60_000);
  });

  it.each([
    ["a timeout", async () => Promise.reject(timeoutError()), "timeout"],
    ["a dropped connection", async () => Promise.reject(new TypeError("fetch failed")), "network"],
    ["HTTP 502", async () => respond(502, "Bad Gateway"), "http"],
    ["a non-JSON 200", async () => respond(200, "<html>"), "invalid_response"],
  ])("marks %s as ambiguous (a write may have landed)", async (_n, t, kind) => {
    const err = await fails(t as Transport);
    expect(err.kind).toBe(kind);
    expect(err.ambiguous).toBe(true);
  });

  it("never puts the token in an error message", async () => {
    const echo = await fails(async () => respond(200, { errors: [{ message: `Invalid token ${TOKEN}` }] }));
    expect(echo.message).not.toContain(TOKEN);
    expect(echo.message).toContain("[redacted]");
    const net = await fails(async () => Promise.reject(new Error(`connect failed for ${TOKEN}`)));
    expect(net.message).not.toContain(TOKEN);
  });
});
