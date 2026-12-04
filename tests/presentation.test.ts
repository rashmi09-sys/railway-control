import { describe, expect, it } from "vitest";
import {
  actionReason,
  auditTitle,
  auditTone,
  freshness,
  isInFlight,
  lastAction,
  lever,
  leverLabel,
  operationTrack,
  phaseLabel,
  phaseTone,
  deploymentRows,
  pollingSummary,
  sourceName,
  statusTone,
} from "@/components/presentation";
import { DEPLOYMENT_STATUSES } from "@/domain/status";
import type { AuditEntry, DeploymentSnapshot, ControlState, Phase, PhaseView, TargetService } from "@/domain/types";

const PHASES: Phase[] = ["stopped", "starting", "running", "stopping", "reconciling", "restarting", "failed", "crashed", "sleeping"];
const AT = "2026-11-07T10:00:00.000Z";

function view(over: Partial<PhaseView> = {}): PhaseView {
  return {
    phase: "stopped",
    headline: "Stopped",
    detail: "",
    focus: null,
    primary: "start",
    start: { enabled: true, reason: null },
    stop: { enabled: false, reason: "Nothing is running", targetId: null },
    notice: null,
    acknowledge: null,
    ...over,
  };
}

function state(over: Partial<ControlState> = {}): ControlState {
  return {
    boot: "b",
    version: 1,
    mode: "live",
    observation: {
      observedAt: AT,
      service: { image: "traefik/whoami:v1.12.0" } as unknown as TargetService,
      deployments: [],
    },
    view: view(),
    pending: null,
    error: null,
    stale: false,
    rateLimitedUntil: null,
    reachability: { state: "not_applicable" },
    timeline: [],
    audit: [],
    nextPollMs: 3000,
    ...over,
  };
}

describe("phase vocabulary", () => {
  it("has a tone and a label for every phase", () => {
    for (const p of PHASES) {
      expect(phaseTone(p)).toMatch(/^(ok|pending|warn|err|idle)$/);
      expect(phaseLabel(p).length).toBeGreaterThan(0);
    }
  });
  it("uses colour for meaning: only running is green, only failures are red", () => {
    expect(PHASES.filter((p) => phaseTone(p) === "ok")).toEqual(["running"]);
    expect(PHASES.filter((p) => phaseTone(p) === "err").sort()).toEqual(["crashed", "failed"]);
    expect(phaseTone("restarting")).toBe("warn");
  });
  it("pulses only while something is genuinely in flight", () => {
    expect(PHASES.filter(isInFlight).sort()).toEqual(["reconciling", "starting", "stopping"]);
  });
});

describe("freshness: is what's on screen current?", () => {
  const ok = state();
  it("is Connecting before any state", () => expect(freshness(null, false).label).toBe("Connecting"));
  it("is Live after a successful read", () => {
    expect(freshness(ok, false)).toMatchObject({ label: "Live", tone: "ok", since: AT });
  });
  it("Offline wins over everything, and keeps the last read time", () => {
    expect(freshness(ok, true)).toMatchObject({ label: "Offline", tone: "err", since: AT });
  });
  it("is Paused while rate limited", () => {
    expect(freshness(state({ rateLimitedUntil: AT, error: { kind: "rate_limited", message: "", hint: "" } }), false).label).toBe("Paused");
  });
  it("is Stale when the latest read failed but an earlier one succeeded", () => {
    expect(freshness(state({ error: { kind: "network", message: "", hint: "" } }), false)).toMatchObject({ label: "Stale", tone: "warn" });
  });
  it("never says Live, and is never green, in mock mode: the data isn't from Railway", () => {
    const mock = state({ mode: "mock" });
    expect(freshness(mock, false)).toMatchObject({ label: "Simulated", tone: "idle", since: AT });
    expect(freshness(mock, false).detail).toMatch(/Nothing here comes from Railway/);
    expect(freshness(null, false, true).detail).toBe("Reading the simulated service.");
    expect(freshness(null, false, false).detail).toBe("Reading the service from Railway.");
  });
  it("in mock mode, staleness still wins over the Simulated label", () => {
    expect(freshness(state({ mode: "mock", error: { kind: "network", message: "", hint: "" } }), false).label).toBe("Stale");
    expect(freshness(state({ mode: "mock" }), true).label).toBe("Offline");
  });
  it("names the data source", () => {
    expect(sourceName(true)).toBe("the Railway simulation");
    expect(sourceName(false)).toBe("Railway");
  });
  it("is No data when no read has ever succeeded", () => {
    expect(freshness(state({ observation: null, error: { kind: "network", message: "", hint: "" } }), false)).toMatchObject({ label: "No data", since: null });
  });
});

describe("the lever", () => {
  it("follows the view's primary action", () => {
    expect(lever(view({ primary: "stop" }), null)).toBe("stop");
    expect(lever(view({ primary: "start" }), null)).toBe("start");
  });
  it("stays in place during a transition instead of disappearing", () => {
    expect(lever(view({ primary: null, phase: "stopping" }), null)).toBe("stop");
    expect(lever(view({ primary: null, phase: "starting" }), null)).toBe("start");
  });
  it("labels", () => {
    expect(leverLabel("start", view(), null)).toBe("Start");
    expect(leverLabel("start", view({ phase: "failed" }), null)).toBe("Start again");
    expect(leverLabel("start", view({ phase: "crashed" }), null)).toBe("Start again");
    expect(leverLabel("stop", view({ phase: "running" }), null)).toBe("Stop");
    expect(leverLabel("start", view(), "start")).toBe("Starting…");
    expect(leverLabel("stop", view(), "stop")).toBe("Stopping…");
  });
});

describe("actionReason: every unavailable button says why", () => {
  it("explains a transition and when actions come back", () => {
    const s = state({
      view: view({ phase: "starting", primary: null, start: { enabled: false, reason: "A start is in progress" } }),
      pending: { requestedAt: AT } as ControlState["pending"],
    });
    expect(actionReason(s)).toEqual({ text: "A start is in progress. Start and Stop come back when Railway reports a settled state.", waitingSince: AT });
  });
  it("names the owner decision once it is offered", () => {
    const s = state({ view: view({ phase: "reconciling", primary: null, start: { enabled: false, reason: "Waiting to confirm the previous request" }, acknowledge: { operationId: "op", risk: "r" } }) });
    expect(actionReason(s).text).toMatch(/until Railway confirms or you allow actions again/);
  });
  it("passes the server's block reason through when reads fail or are paused", () => {
    for (const reason of ["Waiting for a successful read from Railway", "Paused until Railway's rate limit resets"]) {
      const s = state({ view: view({ start: { enabled: false, reason } }) });
      expect(actionReason(s)).toEqual({ text: `${reason}.`, waitingSince: null });
    }
  });
  it("tells the owner what Start does, including cost", () => {
    expect(actionReason(state()).text).toBe("Deploys traefik/whoami:v1.12.0 on Railway. Usage is billed while it runs.");
  });
  it("reassures before Stop", () => {
    const s = state({ view: view({ phase: "running", primary: "stop", stop: { enabled: true, reason: null, targetId: "d" } }) });
    expect(actionReason(s).text).toMatch(/You'll confirm before anything is removed/);
  });
  it("is empty without a view", () => expect(actionReason(state({ view: null })).text).toBe(""));
});

describe("activity", () => {
  const e = (over: Partial<AuditEntry>): AuditEntry => ({ at: AT, action: "start", outcome: "observed", detail: "", ...over });
  it("an observed failure is red, an observed success green", () => {
    expect(auditTone(e({ status: "FAILED" }))).toBe("err");
    expect(auditTone(e({ status: "CRASHED" }))).toBe("err");
    expect(auditTone(e({ status: "SUCCESS" }))).toBe("ok");
    expect(auditTone(e({ outcome: "unconfirmed" }))).toBe("warn");
    expect(auditTone(e({ outcome: "rejected" }))).toBe("err");
  });
  it("titles", () => {
    expect(auditTitle(e({ outcome: "attempted" }))).toBe("Sent start");
    expect(auditTitle(e({ action: "stop", outcome: "accepted" }))).toBe("Accepted stop");
    expect(auditTitle(e({ action: "reconcile", outcome: "acknowledged" }))).toBe("Owner decision");
  });
  it("last action is the newest entry, or nothing", () => {
    expect(lastAction([])).toBeNull();
    expect(lastAction([e({ status: "FAILED" }), e({ outcome: "accepted" })])).toMatchObject({ title: "Observed start", tone: "err" });
  });
});

describe("Railway's raw statuses", () => {
  it("every status has a tone; only SUCCESS is green, only FAILED/CRASHED red", () => {
    for (const st of DEPLOYMENT_STATUSES) expect(statusTone(st)).toMatch(/^(ok|pending|warn|err|idle)$/);
    expect(DEPLOYMENT_STATUSES.filter((x) => statusTone(x) === "ok")).toEqual(["SUCCESS"]);
    expect(DEPLOYMENT_STATUSES.filter((x) => statusTone(x) === "err")).toEqual(["FAILED", "CRASHED"]);
    expect(statusTone("REMOVING")).toBe("pending");
    expect(statusTone("REMOVED")).toBe("idle");
  });
});

describe("deployments list", () => {
  const dep = (id: string, createdAt: string, status: DeploymentSnapshot["status"] = "REMOVED"): DeploymentSnapshot => ({
    id,
    status,
    createdAt,
    statusUpdatedAt: null,
    stopped: false,
    instances: [],
  });
  const base = state();
  const s = state({
    observation: { ...base.observation!, deployments: [dep("old", "2026-11-06T10:00:00Z"), dep("new", "2026-11-07T10:00:00Z", "SUCCESS")] },
    view: view({ focus: dep("new", "2026-11-07T10:00:00Z", "SUCCESS") }),
    audit: [{ at: AT, action: "start", outcome: "accepted", deploymentId: "new", detail: "" }],
  });
  it("is Railway's list, newest first, with nothing added or removed", () => {
    expect(deploymentRows(s).map((r) => r.deployment.id)).toEqual(["new", "old"]);
  });
  it("tags only what this app can prove: the headline's deployment, and ones Railway created for this app's Start", () => {
    expect(deploymentRows(s).map((r) => [r.current, r.startedHere])).toEqual([
      [true, true],
      [false, false],
    ]);
  });
  it("an attempted or unconfirmed start never claims a deployment", () => {
    const t = state({ ...s, audit: [{ at: AT, action: "start", outcome: "unconfirmed", detail: "" }] });
    expect(deploymentRows(t).some((r) => r.startedHere)).toBe(false);
  });
});

describe("polling summary", () => {
  it("reports the server's own interval, and a pause during a rate limit", () => {
    expect(pollingSummary(state({ nextPollMs: 3000 }))).toBe("Every 3s while open");
    expect(pollingSummary(state({ nextPollMs: 180_000 }))).toBe("Every 3 min while open");
    expect(pollingSummary(state({ rateLimitedUntil: AT }))).toBe("Paused by Railway's rate limit");
  });
});

describe("operation track: requested, Railway's answer, outcome", () => {
  const e = (outcome: AuditEntry["outcome"], over: Partial<AuditEntry> = {}): AuditEntry => ({ at: AT, action: "start", outcome, detail: "", ...over });
  const labels = (audit: AuditEntry[]) => operationTrack(audit)?.steps.map((s) => `${s.label}:${s.state}`);

  it("is absent before any Start or Stop", () => {
    expect(operationTrack([])).toBeNull();
    expect(operationTrack([e("observed", { action: "reconcile" })])).toBeNull();
  });
  it("waits on Railway's answer right after sending", () => {
    expect(labels([e("attempted")])).toEqual(["Requested:done", "Waiting for Railway:current", "Confirmed:future"]);
  });
  it("accepted, then confirmed by an observed settled status", () => {
    const audit = [e("observed", { status: "SUCCESS" }), e("accepted"), e("attempted")]; // newest first
    expect(labels(audit)).toEqual(["Requested:done", "Accepted:done", "Confirmed:done"]);
    expect(operationTrack(audit)?.tone).toBe("ok");
  });
  it("an observed failure is a failed outcome, not a confirmation", () => {
    const t = operationTrack([e("observed", { status: "FAILED" }), e("accepted"), e("attempted")]);
    expect(t?.steps[2].label).toBe("Failed");
    expect(t?.tone).toBe("err");
  });
  it("no clear answer stays uncertain until evidence or the owner decides", () => {
    expect(labels([e("unconfirmed"), e("attempted")])).toEqual(["Requested:done", "No clear answer:done", "Confirming:current"]);
    expect(operationTrack([e("unconfirmed"), e("attempted")])?.tone).toBe("warn");
    expect(labels([e("acknowledged"), e("unconfirmed"), e("attempted")])?.[2]).toBe("Owner decided:done");
  });
  it("a rejection is never shown as pending", () => {
    expect(labels([e("rejected"), e("attempted")])).toEqual(["Requested:done", "Rejected:done", "Not applied:done"]);
  });
  it("only the latest operation is tracked", () => {
    const audit = [e("attempted", { action: "stop" }), e("observed", { status: "SUCCESS" }), e("accepted"), e("attempted")];
    const t = operationTrack(audit);
    expect(t?.action).toBe("stop");
    expect(t?.steps[1].state).toBe("current");
  });
});
