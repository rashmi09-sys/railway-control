import { describe, expect, it } from "vitest";
import { ConfigError, loadRailwayConfig } from "@/server/config";
import { isNewer } from "@/components/useControlState";
import type { ControlState } from "@/domain/types";

const ID = "11111111-1111-4111-8111-111111111111";
const live = { CONTROL_PROJECT_ID: ID, CONTROL_ENVIRONMENT_ID: ID, CONTROL_SERVICE_ID: ID, CONTROL_RAILWAY_TOKEN: "t" };

describe("config", () => {
  it("defaults to live mode with a project token header", () => {
    expect(loadRailwayConfig(live)).toMatchObject({ mode: "live", tokenKind: "project" });
  });

  it("refuses mock mode when running on Railway", () => {
    expect(() => loadRailwayConfig({ RAILWAY_MODE: "mock", RAILWAY_ENVIRONMENT_ID: "x" })).toThrow(ConfigError);
  });

  it.each([
    [{ ...live, CONTROL_SERVICE_ID: "svc-123" }, /CONTROL_SERVICE_ID/],
    [{ ...live, CONTROL_RAILWAY_TOKEN: "" }, /CONTROL_RAILWAY_TOKEN/],
    [{ ...live, RAILWAY_GRAPHQL_URL: "http://evil" }, /https/],
    [{ ...live, RAILWAY_MODE: "demo" }, /RAILWAY_MODE/],
  ])("rejects invalid config %#", (env, msg) => {
    expect(() => loadRailwayConfig(env)).toThrow(msg);
  });
});

describe("client ordering (stale responses)", () => {
  const s = (boot: string, version: number) => ({ boot, version }) as ControlState;
  it("drops a response older than what the UI already shows", () => {
    expect(isNewer(s("a", 4), s("a", 5))).toBe(false);
    expect(isNewer(s("a", 6), s("a", 5))).toBe(true);
  });
  it("accepts any version after the server restarted", () => {
    expect(isNewer(s("b", 1), s("a", 50))).toBe(true);
  });
});
