import { describe, expect, it } from "vitest";
import { DECISION_AFTER_MS, derivePhase, RISK } from "@/domain/phase";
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
  instances: status === "SUCCESS" ? ["RUNNING"] : [],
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
const NOW = Date.parse(at);
const derive = (o: Observation, p: PendingOperation | null, now = NOW) => derivePhase(o, p, now);
const OP = "op-1";

describe("derivePhase: what we tell the user", () => {
  it("no deployments → stopped, Start offered", () => {
    const v = derive(obs(), null);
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
    const v = derive(obs(dep(status)), null);
    expect(v).toMatchObject({ phase: "starting", headline, primary: null, start: { enabled: false }, stop: { enabled: false } });
  });

  it("SUCCESS → running, Stop targets that exact deployment", () => {
    const d = dep("SUCCESS");
    const v = derive(obs(d), null);
    expect(v).toMatchObject({ phase: "running", primary: "stop", stop: { enabled: true, targetId: d.id }, start: { enabled: false } });
  });

  it.each(["RESTARTING", "CRASHED", "EXITED"])("SUCCESS with an instance %s → restarting, not running; Stop still available", (inst) => {
    const d = dep("SUCCESS", 0, { instances: [inst] });
    const v = derive(obs(d), null);
    expect(v).toMatchObject({ phase: "restarting", headline: "Restarting", primary: "stop", stop: { enabled: true, targetId: d.id } });
    expect(v.detail).toContain(inst);
  });

  it("unknown instance statuses don't change a healthy verdict (only known-bad ones do)", () => {
    expect(derive(obs(dep("SUCCESS", 0, { instances: ["RUNNING", "SOMETHING_NEW"] })), null).phase).toBe("running");
  });

  it("SUCCESS but deploymentStopped (done outside this app) → not running", () => {
    const v = derive(obs(dep("SUCCESS", 0, { stopped: true })), null);
    expect(v.phase).toBe("stopped");
    expect(v.notice).toMatch(/stopped outside this app/);
  });

  it("FAILED newest with nothing serving → failed, Start again offered", () => {
    expect(derive(obs(dep("FAILED"), dep("REMOVED", 60)), null)).toMatchObject({ phase: "failed", primary: "start", start: { enabled: true } });
  });

  it("CRASHED → crashed; Start and Remove both available", () => {
    const d = dep("CRASHED");
    expect(derive(obs(d), null)).toMatchObject({ phase: "crashed", start: { enabled: true }, stop: { enabled: true, targetId: d.id } });
  });

  it("a newer failed deploy doesn't hide that the older one still serves", () => {
    const old = dep("SUCCESS", 10);
    const v = derive(obs(dep("FAILED"), old), null);
    expect(v.phase).toBe("running");
    expect(v.focus?.id).toBe(old.id);
    expect(v.notice).toMatch(/newest deployment failed/);
  });

  it("REMOVING → stopping, even if not started by this app", () => {
    expect(derive(obs(dep("REMOVING")), null).phase).toBe("stopping");
  });

  it("REMOVED / SKIPPED → stopped", () => {
    expect(derive(obs(dep("REMOVED")), null).phase).toBe("stopped");
    expect(derive(obs(dep("SKIPPED")), null).phase).toBe("stopped");
  });

  it("SLEEPING → sleeping with Stop available", () => {
    expect(derive(obs(dep("SLEEPING")), null)).toMatchObject({ phase: "sleeping", primary: "stop", stop: { enabled: true } });
  });
});

describe("derivePhase: a pending write can add caution but never invent state", () => {
  it("start accepted, deployment not listed yet → 'Start requested', not 'Running'", () => {
    const p: PendingOperation = { id: OP, kind: "start", state: "accepted", deploymentId: "new", requestedAt: at };
    expect(derive(obs(dep("REMOVED", 60)), p)).toMatchObject({ phase: "starting", headline: "Start requested", start: { enabled: false } });
  });

  it("start accepted, Railway reports SUCCESS → running (Railway decided, not the mutation)", () => {
    const d = dep("SUCCESS");
    const p: PendingOperation = { id: OP, kind: "start", state: "accepted", deploymentId: d.id, requestedAt: at };
    expect(derive(obs(d), p).phase).toBe("running");
  });

  it("start accepted, Railway reports FAILED → failed", () => {
    const d = dep("FAILED");
    expect(derive(obs(d), { id: OP, kind: "start", state: "accepted", deploymentId: d.id, requestedAt: at }).phase).toBe("failed");
  });

  it("stop accepted but deployment still SUCCESS → 'Stop requested', actions blocked", () => {
    const d = dep("SUCCESS");
    const v = derive(obs(d), { id: OP, kind: "stop", state: "accepted", deploymentId: d.id, requestedAt: at });
    expect(v).toMatchObject({ phase: "stopping", headline: "Stop requested", start: { enabled: false }, stop: { enabled: false } });
  });

  it("unconfirmed write → reconciling, everything blocked, no decision offered yet", () => {
    const v = derive(obs(dep("SUCCESS")), { id: OP, kind: "start", state: "unconfirmed", requestedAt: at });
    expect(v).toMatchObject({ phase: "reconciling", headline: "Confirming with Railway", acknowledge: null, start: { enabled: false }, stop: { enabled: false } });
  });
});

describe("derivePhase: time only changes what we say, never what we assume", () => {
  const unconfirmedStart: PendingOperation = { id: OP, kind: "start", state: "unconfirmed", requestedAt: at };
  const long = NOW + 24 * 60 * 60_000;

  it("an unconfirmed start stays blocked no matter how long it waits", () => {
    const v = derive(obs(dep("REMOVED", 60)), unconfirmedStart, long);
    expect(v).toMatchObject({ phase: "reconciling", headline: "Start not confirmed", start: { enabled: false }, stop: { enabled: false } });
    expect(v.notice).toMatch(/doesn't prove the start failed/);
  });

  it("offers the owner a decision only after the grace period", () => {
    const before = derive(obs(), unconfirmedStart, NOW + DECISION_AFTER_MS.unconfirmed - 1);
    const after = derive(obs(), unconfirmedStart, NOW + DECISION_AFTER_MS.unconfirmed);
    expect(before.acknowledge).toBeNull();
    expect(after.acknowledge).toEqual({ operationId: OP, risk: RISK.unconfirmedStart });
  });

  it("every decision states the residual risk, and that deciding sends nothing", () => {
    const stuck = dep("SUCCESS");
    const cases: [PendingOperation, Observation, number, string][] = [
      [unconfirmedStart, obs(), NOW + 20_000, RISK.unconfirmedStart],
      [{ id: OP, kind: "start", state: "accepted", deploymentId: "missing", requestedAt: at }, obs(), NOW + 60_000, RISK.acceptedStart],
      [{ id: OP, kind: "stop", state: "unconfirmed", deploymentId: stuck.id, requestedAt: at }, obs(stuck), NOW + 20_000, RISK.stop],
      [{ id: OP, kind: "stop", state: "accepted", deploymentId: stuck.id, requestedAt: at }, obs(stuck), NOW + 120_000, RISK.stop],
    ];
    for (const [p, o, t, risk] of cases) expect(derive(o, p, t).acknowledge).toEqual({ operationId: OP, risk });
    expect(RISK.unconfirmedStart).toMatch(/could create a second one/);
    expect(RISK.acceptedStart).toMatch(/could create a second one/);
    for (const r of Object.values(RISK)) expect(r).toMatch(/sends nothing to Railway/);
  });

  it("accepted start not yet listed: decision offered after 60s, actions still blocked", () => {
    const p: PendingOperation = { id: OP, kind: "start", state: "accepted", deploymentId: "missing", requestedAt: at };
    expect(derive(obs(), p, NOW + 59_000).acknowledge).toBeNull();
    const v = derive(obs(), p, NOW + 60_000);
    expect(v).toMatchObject({ phase: "starting", acknowledge: { operationId: OP }, start: { enabled: false } });
  });

  it("accepted start that Railway shows progressing never offers a decision", () => {
    const d = dep("BUILDING");
    const v = derive(obs(d), { id: OP, kind: "start", state: "accepted", deploymentId: d.id, requestedAt: at }, long);
    expect(v.acknowledge).toBeNull();
  });

  it("accepted stop: no decision while REMOVING; offered if still SUCCESS after 2 min", () => {
    const removing = dep("REMOVING");
    expect(derive(obs(removing), { id: OP, kind: "stop", state: "accepted", deploymentId: removing.id, requestedAt: at }, long).acknowledge).toBeNull();
    const stuck = dep("SUCCESS");
    const p: PendingOperation = { id: OP, kind: "stop", state: "accepted", deploymentId: stuck.id, requestedAt: at };
    expect(derive(obs(stuck), p, NOW + 119_000).acknowledge).toBeNull();
    expect(derive(obs(stuck), p, NOW + 120_000)).toMatchObject({ phase: "stopping", acknowledge: { operationId: OP }, stop: { enabled: false } });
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
      view: derive(o, null),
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
      observation: o, view: derive(o, null),
      timeline: [
        { deploymentId: d.id, status: "INITIALIZING", firstSeenAt: "2026-11-07T10:00:02Z", railwayAt: null },
        { deploymentId: d.id, status: "SUCCESS", firstSeenAt: "2026-11-07T10:00:09Z", railwayAt: null },
      ],
    }));
    expect(rail.map((s) => s.label)).toEqual(["Initializing", "Active"]);
  });
});
