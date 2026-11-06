import { describe, expect, it } from "vitest";
import { derivePhase } from "@/domain/phase";
import { buildRail } from "@/domain/rail";
import type { DeploymentStatus } from "@/domain/status";
import type { ControlState, DeploymentSnapshot, Observation, PendingOperation } from "@/domain/types";

let seq = 0;
const dep = (status: DeploymentStatus, minutesAgo = 0, extra: Partial<DeploymentSnapshot> = {}): DeploymentSnapshot => ({
  id: `d${++seq}`,
  status,
  createdAt: new Date(Date.parse("2026-11-07T10:00:00Z") - minutesAgo * 60_000).toISOString(),
  statusUpdatedAt: null,
  stopped: false,
  ...extra,
});
const obs = (...deployments: DeploymentSnapshot[]): Observation => ({
  observedAt: "2026-11-07T10:00:00Z",
  service: {
    projectId: "p", projectName: null, environmentId: "e", environmentName: null,
    serviceId: "s", serviceName: "svc", image: "img:1", domain: null, dashboardUrl: "",
  },
  deployments,
});
const at = "2026-11-07T10:00:00Z";

describe("derivePhase: what we tell the user", () => {
  it("no deployments → stopped, Start offered", () => {
    const v = derivePhase(obs(), null);
    expect(v).toMatchObject({ phase: "stopped", primary: "start", start: { enabled: true }, stop: { enabled: false } });
  });

  it.each<[DeploymentStatus, string]>([
    ["INITIALIZING", "Initializing"],
    ["QUEUED", "Queued"],
    ["WAITING", "Waiting"],
    ["NEEDS_APPROVAL", "Needs approval"],
    ["BUILDING", "Building"],
    ["DEPLOYING", "Deploying"],
  ])("%s → starting, headline %s, no actions", (status, headline) => {
    const v = derivePhase(obs(dep(status)), null);
    expect(v).toMatchObject({ phase: "starting", headline, primary: null, start: { enabled: false }, stop: { enabled: false } });
  });

  it("SUCCESS → running, Stop targets that exact deployment", () => {
    const d = dep("SUCCESS");
    const v = derivePhase(obs(d), null);
    expect(v).toMatchObject({ phase: "running", primary: "stop", stop: { enabled: true, targetId: d.id }, start: { enabled: false } });
  });

  it("SUCCESS but deploymentStopped (done outside this app) → not running", () => {
    const v = derivePhase(obs(dep("SUCCESS", 0, { stopped: true })), null);
    expect(v.phase).toBe("stopped");
    expect(v.notice).toMatch(/stopped outside this app/);
  });

  it("FAILED newest with nothing serving → failed, Start again offered", () => {
    expect(derivePhase(obs(dep("FAILED"), dep("REMOVED", 60)), null)).toMatchObject({ phase: "failed", primary: "start", start: { enabled: true } });
  });

  it("CRASHED → crashed; Start and Remove both available", () => {
    const d = dep("CRASHED");
    expect(derivePhase(obs(d), null)).toMatchObject({ phase: "crashed", start: { enabled: true }, stop: { enabled: true, targetId: d.id } });
  });

  it("a newer failed deploy doesn't hide that the older one still serves", () => {
    const old = dep("SUCCESS", 10);
    const v = derivePhase(obs(dep("FAILED"), old), null);
    expect(v.phase).toBe("running");
    expect(v.focus?.id).toBe(old.id);
    expect(v.notice).toMatch(/newest deployment failed/);
  });

  it("REMOVING → stopping, even if not started by this app", () => {
    expect(derivePhase(obs(dep("REMOVING")), null).phase).toBe("stopping");
  });

  it("REMOVED / SKIPPED → stopped", () => {
    expect(derivePhase(obs(dep("REMOVED")), null).phase).toBe("stopped");
    expect(derivePhase(obs(dep("SKIPPED")), null).phase).toBe("stopped");
  });

  it("SLEEPING → sleeping with Stop available", () => {
    expect(derivePhase(obs(dep("SLEEPING")), null)).toMatchObject({ phase: "sleeping", primary: "stop", stop: { enabled: true } });
  });
});

describe("derivePhase: a pending write can add caution but never invent state", () => {
  it("start accepted, deployment not listed yet → 'Start requested', not 'Running'", () => {
    const p: PendingOperation = { kind: "start", state: "accepted", deploymentId: "new", requestedAt: at };
    expect(derivePhase(obs(dep("REMOVED", 60)), p)).toMatchObject({ phase: "starting", headline: "Start requested", start: { enabled: false } });
  });

  it("start accepted, Railway reports SUCCESS → running (Railway decided, not the mutation)", () => {
    const d = dep("SUCCESS");
    const p: PendingOperation = { kind: "start", state: "accepted", deploymentId: d.id, requestedAt: at };
    expect(derivePhase(obs(d), p).phase).toBe("running");
  });

  it("start accepted, Railway reports FAILED → failed", () => {
    const d = dep("FAILED");
    expect(derivePhase(obs(d), { kind: "start", state: "accepted", deploymentId: d.id, requestedAt: at }).phase).toBe("failed");
  });

  it("stop accepted but deployment still SUCCESS → 'Stop requested', actions blocked", () => {
    const d = dep("SUCCESS");
    const v = derivePhase(obs(d), { kind: "stop", state: "accepted", deploymentId: d.id, requestedAt: at });
    expect(v).toMatchObject({ phase: "stopping", headline: "Stop requested", start: { enabled: false }, stop: { enabled: false } });
  });

  it("unconfirmed write → reconciling, everything blocked", () => {
    const v = derivePhase(obs(dep("SUCCESS")), { kind: "start", state: "unconfirmed", requestedAt: at });
    expect(v).toMatchObject({ phase: "reconciling", start: { enabled: false }, stop: { enabled: false } });
  });
});

describe("buildRail: only observed events, plus one labelled expectation", () => {
  const base = (over: Partial<ControlState>): ControlState => ({
    boot: "b", version: 1, mode: "mock", observation: null, view: null, pending: null, error: null, stale: false,
    rateLimitedUntil: null, reachability: { state: "not_applicable" }, timeline: [], audit: [], nextPollMs: 3000, ...over,
  });

  it("starting: requested → observed status → expected Active", () => {
    const d = dep("DEPLOYING");
    const o = obs(d);
    const rail = buildRail(base({
      observation: o,
      view: derivePhase(o, null),
      audit: [{ at: "2026-11-07T10:00:01Z", action: "start", outcome: "accepted", deploymentId: d.id, detail: "" }],
      timeline: [
        { deploymentId: d.id, status: "INITIALIZING", firstSeenAt: "2026-11-07T10:00:02Z", railwayAt: null },
        { deploymentId: d.id, status: "DEPLOYING", firstSeenAt: "2026-11-07T10:00:05Z", railwayAt: null },
      ],
    }));
    expect(rail.map((s) => [s.label, s.kind])).toEqual([
      ["Requested", "observed"],
      ["Initializing", "observed"],
      ["Deploying", "current"],
      ["Active", "expected"],
    ]);
    expect(rail.at(-1)?.at).toBeNull();
  });

  it("a status we never saw is not drawn (polls can miss short states)", () => {
    const d = dep("SUCCESS");
    const o = obs(d);
    const rail = buildRail(base({
      observation: o, view: derivePhase(o, null),
      timeline: [
        { deploymentId: d.id, status: "INITIALIZING", firstSeenAt: "2026-11-07T10:00:02Z", railwayAt: null },
        { deploymentId: d.id, status: "SUCCESS", firstSeenAt: "2026-11-07T10:00:09Z", railwayAt: null },
      ],
    }));
    expect(rail.map((s) => s.label)).toEqual(["Initializing", "Active"]);
  });
});
