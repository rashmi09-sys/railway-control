import { isInProgress, STATUS_LABEL, type DeploymentStatus } from "./status";
import type { ControlState } from "./types";

export type StationKind = "observed" | "current" | "failed" | "expected";

export interface Station {
  key: string;
  label: string;
  kind: StationKind;
  /** When this app saw it. Null only for the expected (not yet observed) station. */
  at: string | null;
  raw: DeploymentStatus | null;
}

const FAILURE: ReadonlySet<DeploymentStatus> = new Set(["FAILED", "CRASHED"]);

/**
 * Lifecycle of the focused deployment as *this app observed it*.
 * Every station except a trailing `expected` one is a real event: a request
 * Railway accepted, or a status read from Railway. Statuses that came and
 * went between polls are not invented.
 */
export function buildRail(s: ControlState): Station[] {
  const view = s.view;
  if (!view) return [];
  const focusId = view.focus?.id ?? null;

  // Start accepted but Railway hasn't listed the deployment yet.
  if (!focusId) {
    if (s.pending?.kind === "start" && s.pending.state === "accepted") {
      return [
        { key: "requested", label: "Requested", kind: "observed", at: s.pending.requestedAt, raw: null },
        { key: "expected", label: "Active", kind: "expected", at: null, raw: null },
      ];
    }
    return [];
  }

  type Event = { at: string; station: Omit<Station, "at"> };
  const events: Event[] = [];

  for (const a of s.audit) {
    if (a.deploymentId !== focusId || a.outcome !== "accepted") continue;
    const label = a.action === "stop" ? "Stop requested" : "Requested";
    events.push({ at: a.at, station: { key: `${a.action}-${a.at}`, label, kind: "observed", raw: null } });
  }

  s.timeline.forEach((t, i) => {
    const last = i === s.timeline.length - 1;
    // "Current" means still changing. A settled state (Active, Sleeping) is a fact, not a step in progress.
    const changing = isInProgress(t.status) || t.status === "REMOVING";
    const kind: StationKind = FAILURE.has(t.status) ? "failed" : last && changing ? "current" : "observed";
    events.push({ at: t.firstSeenAt, station: { key: `${t.status}-${i}`, label: STATUS_LABEL[t.status], kind, raw: t.status } });
  });

  // Stable sort: on equal timestamps the request precedes the status it caused.
  const stations: Station[] = events
    .map((e, i) => ({ ...e, i }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.i - b.i)
    .map((e) => ({ ...e.station, at: e.at }));

  if (view.phase === "starting") stations.push({ key: "expected", label: "Active", kind: "expected", at: null, raw: null });
  if (view.phase === "stopping") stations.push({ key: "expected", label: "Removed", kind: "expected", at: null, raw: null });
  return stations;
}
