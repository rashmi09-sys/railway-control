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
  phaseLabel,
  phaseTone,
  sourceName,
} from "@/components/presentation";
import type { AuditEntry, ControlState, Phase, PhaseView, TargetService } from "@/domain/types";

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
