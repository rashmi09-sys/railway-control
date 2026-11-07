import { isInProgress, STATUS_LABEL } from "./status";
import type {
  ActionAvailability,
  DeploymentSnapshot,
  Observation,
  PendingOperation,
  Phase,
  PhaseView,
} from "./types";

/**
 * How long a pending operation must go *without evidence* before the owner
 * is offered the choice to stop waiting. These only decide when to ask a
 * human; none of them is ever treated as proof that a request failed.
 */
/** Instance statuses that mean the container isn't serving, even though the deployment is Active. */
const UNHEALTHY_INSTANCE: ReadonlySet<string> = new Set(["RESTARTING", "CRASHED", "EXITED"]);

export const DECISION_AFTER_MS = {
  /** No clear answer to the write, and nothing new visible in Railway. */
  unconfirmed: 20_000,
  /** Railway returned a deployment ID but doesn't list that deployment. */
  acceptedStartNotListed: 60_000,
  /** Railway accepted the stop but the deployment still hasn't begun removing. */
  acceptedStopNotRemoving: 120_000,
} as const;

/**
 * Said next to "Allow actions again", every time it's offered. Allowing actions
 * never resends anything; the residual risk is a *second, owner-initiated*
 * write while the first may still land.
 */
export const RISK = {
  unconfirmedStart:
    "If the first request did reach Railway, its deployment may still appear, and pressing Start again could create a second one. Allowing actions sends nothing to Railway: nothing is retried, and Start is only sent if you press it.",
  acceptedStart:
    "Railway already accepted this start, so its deployment may still appear. Pressing Start again could create a second one. Allowing actions sends nothing to Railway: nothing is retried, and Start is only sent if you press it.",
  stop:
    "If the stop did reach Railway, the deployment may still be removed. Allowing actions sends nothing to Railway: the stop isn't resent, and Stop is only sent again if you press it.",
} as const;

/**
 * The one place where "what Railway reported" becomes "what we tell the user".
 * Pure: same inputs, same output. Every branch is covered in tests/phase.test.ts.
 *
 * Rule: a pending operation can make us *more cautious* (show "requested",
 * block actions) but can never make us claim a state Railway has not
 * reported, and the passage of time never turns "not seen" into "failed".
 */
export function derivePhase(obs: Observation, pending: PendingOperation | null, now: number): PhaseView {
  const deps = obs.deployments; // newest first
  const byId = (id: string) => deps.find((d) => d.id === id) ?? null;
  const newest = deps[0] ?? null;
  const serving = deps.find((d) => d.status === "SUCCESS" && !d.stopped) ?? null;
  const sleeping = deps.find((d) => d.status === "SLEEPING") ?? null;
  const inFlight = deps.find((d) => isInProgress(d.status)) ?? null;
  const removing = deps.find((d) => d.status === "REMOVING") ?? null;
  const waited = pending ? now - Date.parse(pending.requestedAt) : 0;
  const offerDecisionAfter = (ms: number, risk: string) => (pending && waited >= ms ? { operationId: pending.id, risk } : null);

  // 1. We sent a write and don't know whether it landed. Block everything until
  //    Railway shows evidence or the owner decides.
  if (pending?.state === "unconfirmed") {
    const isStart = pending.kind === "start";
    const decision = offerDecisionAfter(DECISION_AFTER_MS.unconfirmed, isStart ? RISK.unconfirmedStart : RISK.stop);
    return view("reconciling", {
      headline: decision ? `${isStart ? "Start" : "Stop"} not confirmed` : "Confirming with Railway",
      detail: isStart
        ? "The start request got no clear answer, so it may or may not have reached Railway. This app is checking Railway for a new deployment and won't send another start on its own."
        : "The stop request got no clear answer, so it may or may not have reached Railway. This app is checking whether the deployment begins removing and won't resend the stop on its own.",
      // For a start there is no known deployment yet; showing the newest *old*
      // one (e.g. REMOVED) next to this headline would mislead.
      focus: isStart ? null : byId(pending.deploymentId),
      busy: "Waiting to confirm the previous request",
      acknowledge: decision,
      notice: decision
        ? isStart
          ? "Railway hasn't listed a new deployment yet. That doesn't prove the start failed: Railway may still be processing it."
          : "The deployment hasn't started removing yet. That doesn't prove the stop failed: Railway may still be processing it."
        : null,
    });
  }

  // 2. Stop accepted by Railway, not yet finished.
  if (pending?.kind === "stop") {
    const target = byId(pending.deploymentId);
    if (target && target.status !== "REMOVED") {
      const removingNow = target.status === "REMOVING";
      const decision = removingNow ? null : offerDecisionAfter(DECISION_AFTER_MS.acceptedStopNotRemoving, RISK.stop);
      return view("stopping", {
        headline: removingNow ? "Removing deployment" : "Stop requested",
        detail: removingNow
          ? "Railway is tearing down the container. The service and its settings are kept."
          : "Railway accepted the request. Waiting for the deployment to begin removing.",
        focus: target,
        busy: "A stop is in progress",
        acknowledge: decision,
        notice: decision ? `Railway accepted the stop, but the deployment still reports ${target.status}.` : null,
      });
    }
  }

  // 3. Start accepted by Railway, not yet finished.
  if (pending?.kind === "start") {
    const target = byId(pending.deploymentId);
    if (!target) {
      const decision = offerDecisionAfter(DECISION_AFTER_MS.acceptedStartNotListed, RISK.acceptedStart);
      return view("starting", {
        headline: "Start requested",
        detail: "Railway accepted the request and returned a deployment ID. Waiting for Railway to list it.",
        focus: null,
        busy: "A start is in progress",
        acknowledge: decision,
        notice: decision ? "Railway accepted the start but hasn't listed the deployment yet." : null,
      });
    }
    if (isInProgress(target.status)) return starting(target, serving, "A start is in progress");
    // Otherwise it reached a resting state: fall through and describe that state.
  }

  // 4–5. Transitions not started from this app (dashboard, CLI, git push).
  //      Shown honestly; actions blocked.
  if (removing) {
    return view("stopping", {
      headline: "Removing deployment",
      detail: "Railway is tearing down a deployment.",
      focus: removing,
      busy: "A deployment is being removed",
    });
  }
  if (inFlight) return starting(inFlight, serving, "A deployment is in progress");

  // 6. Active. Railway's deployment status is SUCCESS, but if a container
  //    instance reports trouble, don't call it healthy.
  if (serving) {
    const troubled = serving.instances.find((s) => UNHEALTHY_INSTANCE.has(s));
    if (troubled) {
      return view("restarting", {
        headline: "Restarting",
        detail: `Railway reports this deployment Active, but its container instance is ${troubled}. The restart policy may bring it back; if it keeps happening, check the deploy logs in Railway.`,
        focus: serving,
        stopTarget: serving.id,
      });
    }
    // A newer failed attempt does not take the old one down.
    const newerFailure = newest && newest.id !== serving.id && (newest.status === "FAILED" || newest.status === "CRASHED");
    return view("running", {
      headline: "Running",
      detail: "Railway reports this deployment as active.",
      focus: serving,
      stopTarget: serving.id,
      notice: newerFailure
        ? `The newest deployment ${newest.status === "FAILED" ? "failed" : "crashed"}; the previous deployment is still active.`
        : null,
    });
  }

  if (sleeping) {
    return view("sleeping", {
      headline: "Sleeping",
      detail: "Serverless sleep is enabled on this service; it wakes on the next request.",
      focus: sleeping,
      stopTarget: sleeping.id,
    });
  }

  if (newest?.status === "CRASHED") {
    return view("crashed", {
      headline: "Crashed",
      detail: "The container started and then exited unexpectedly. Check the deployment logs in Railway.",
      focus: newest,
      stopTarget: newest.id,
    });
  }

  if (newest?.status === "FAILED") {
    return view("failed", {
      headline: "Failed to start",
      detail: "The last deployment failed during build or deploy. Check the deployment logs in Railway.",
      focus: newest,
    });
  }

  const stoppedOutOfBand = deps.find((d) => d.status === "SUCCESS" && d.stopped) ?? null;
  return view("stopped", {
    headline: "Stopped",
    detail: newest
      ? "No deployment is running. The service and its settings are kept."
      : "This service has no deployments yet.",
    focus: newest,
    notice: stoppedOutOfBand
      ? "A deployment was stopped outside this app (deploymentStopped). Starting creates a fresh deployment."
      : null,
  });
}

function starting(target: DeploymentSnapshot, serving: DeploymentSnapshot | null, busy: string): PhaseView {
  return view("starting", {
    headline: STATUS_LABEL[target.status],
    detail: serving
      ? "A new deployment is in progress. The current one keeps serving until it becomes active."
      : "Railway is bringing the container up. It counts as running only once Railway reports it active.",
    focus: target,
    busy,
  });
}

interface ViewInput {
  headline: string;
  detail: string;
  focus: DeploymentSnapshot | null;
  /** Set when a transition is in progress: disables every action with this reason. */
  busy?: string;
  /** Deployment that Stop would remove. Only set in phases where Stop makes sense. */
  stopTarget?: string;
  notice?: string | null;
  acknowledge?: PhaseView["acknowledge"];
}

const PRIMARY: Record<Phase, "start" | "stop" | null> = {
  stopped: "start",
  failed: "start",
  crashed: "start",
  running: "stop",
  restarting: "stop",
  sleeping: "stop",
  starting: null,
  stopping: null,
  reconciling: null,
};

function view(phase: Phase, input: ViewInput): PhaseView {
  const off = (reason: string): ActionAvailability => ({ enabled: false, reason });
  const on: ActionAvailability = { enabled: true, reason: null };
  const canStart = !input.busy && (phase === "stopped" || phase === "failed" || phase === "crashed");
  const canStop = !input.busy && input.stopTarget !== undefined;

  return {
    phase,
    headline: input.headline,
    detail: input.detail,
    focus: input.focus,
    primary: PRIMARY[phase],
    start: canStart ? on : off(input.busy ?? "Already running"),
    stop: canStop
      ? { ...on, targetId: input.stopTarget ?? null }
      : { ...off(input.busy ?? "Nothing is running"), targetId: null },
    notice: input.notice ?? null,
    acknowledge: input.acknowledge ?? null,
  };
}
