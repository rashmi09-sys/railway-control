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
 * The one place where "what Railway reported" becomes "what we tell the user".
 * Pure: same inputs, same output. Every branch is covered in tests/phase.test.ts.
 *
 * Rule of thumb: a pending operation can make us *more cautious* (show
 * "requested", block actions) but can never make us claim a state Railway
 * has not reported.
 */
export function derivePhase(obs: Observation, pending: PendingOperation | null): PhaseView {
  const deps = obs.deployments; // newest first
  const byId = (id: string) => deps.find((d) => d.id === id) ?? null;
  const newest = deps[0] ?? null;
  const serving = deps.find((d) => d.status === "SUCCESS" && !d.stopped) ?? null;
  const sleeping = deps.find((d) => d.status === "SLEEPING") ?? null;
  const inFlight = deps.find((d) => isInProgress(d.status)) ?? null;
  const removing = deps.find((d) => d.status === "REMOVING") ?? null;

  // 1. We sent a write and don't know if it landed. Say so; allow nothing.
  if (pending?.state === "unconfirmed") {
    return view("reconciling", {
      headline: "Confirming with Railway",
      detail: `The ${pending.kind} request did not return a clear answer. Checking Railway's state before allowing another action.`,
      focus: newest,
      busy: "Waiting to confirm the previous request",
    });
  }

  // 2. Stop accepted by Railway, not yet finished.
  if (pending?.kind === "stop") {
    const target = byId(pending.deploymentId);
    if (target && target.status !== "REMOVED") {
      const removingNow = target.status === "REMOVING";
      return view("stopping", {
        headline: removingNow ? "Removing deployment" : "Stop requested",
        detail: removingNow
          ? "Railway is tearing down the container. The service and its settings are kept."
          : "Railway accepted the request. Waiting for the deployment to begin removing.",
        focus: target,
        busy: "A stop is in progress",
      });
    }
  }

  // 3. Start accepted by Railway, not yet finished.
  if (pending?.kind === "start") {
    const target = byId(pending.deploymentId);
    if (!target) {
      return view("starting", {
        headline: "Start requested",
        detail: "Railway accepted the request and returned a deployment ID. Waiting for it to appear.",
        focus: null,
        busy: "A start is in progress",
      });
    }
    if (isInProgress(target.status)) return starting(target, serving, "A start is in progress");
    // Otherwise it reached a resting state: fall through and describe that state.
  }

  // 4–5. Transitions not started from this app (dashboard, CLI, another tab's
  // request on another instance). Still shown honestly; actions blocked.
  if (removing) {
    return view("stopping", {
      headline: "Removing deployment",
      detail: "Railway is tearing down a deployment.",
      focus: removing,
      busy: "A deployment is being removed",
    });
  }
  if (inFlight) return starting(inFlight, serving, "A deployment is in progress");

  // 6. Running. A newer failed attempt does not take the old one down.
  if (serving) {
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
}

const PRIMARY: Record<Phase, "start" | "stop" | null> = {
  stopped: "start",
  failed: "start",
  crashed: "start",
  running: "stop",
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
  };
}
