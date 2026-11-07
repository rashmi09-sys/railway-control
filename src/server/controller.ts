import "server-only";
import { randomUUID } from "node:crypto";
import { derivePhase } from "@/domain/phase";
import { isInProgress } from "@/domain/status";
import type {
  ActionKind,
  AuditEntry,
  ControlState,
  ErrorKind,
  ErrorView,
  Observation,
  PendingOperation,
  PhaseView,
  Reachability,
  TimelineEntry,
} from "@/domain/types";
import { dashboardUrl, type Target } from "./config";
import { execute, RailwayApiError, type RateLimitInfo } from "./railway/client";
import {
  NAMES_QUERY,
  parseNames,
  parseStart,
  parseState,
  parseStop,
  START_MUTATION,
  STATE_QUERY,
  STOP_MUTATION,
} from "./railway/operations";
import type { Transport } from "./railway/transport";

export type Probe = (url: string) => Promise<{ httpStatus: number | null; reachable: boolean }>;

export interface ControllerDeps {
  mode: "live" | "mock";
  target: Target;
  transport: Transport;
  /** Values that must never leave the server (the Railway token). */
  secrets: readonly string[];
  probe: Probe | null;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
  timeoutMs?: number;
}

/** Thrown when an action is refused because of current state. Maps to HTTP 409/429. */
export class ActionRefused extends Error {
  override name = "ActionRefused";
  constructor(
    readonly status: 409 | 429 | 502 | 503,
    readonly view: ErrorView,
  ) {
    super(view.message);
  }
}

interface InternalPending {
  op: PendingOperation;
  /** Write epoch after this write returned. Only reads started at or after it may resolve it. */
  epoch: number;
  /** For a start: every deployment ID that existed before we sent it. A new one is evidence. */
  knownIds: ReadonlySet<string>;
}

/**
 * After the owner chose to stop waiting on an unconfirmed write, we keep
 * looking for it. If it turns out Railway did receive it, the activity log
 * says so. (What the UI *shows* never depended on this: it comes from Railway.)
 */
type LateWatch = { kind: "start"; knownIds: Set<string> } | { kind: "stop"; deploymentId: string };

const FAST_POLL_MS = 3_000;
const SLOW_POLL_MS = 20_000;
/**
 * Share of the hourly limit that at-rest polling may use. Railway documents
 * 100 req/h on Free and 1,000 on Hobby; 20% keeps Hobby at the 20s floor and
 * slows Free to 3 minutes at rest, leaving room for transitions and writes.
 */
const AT_REST_BUDGET = 0.2;
/** Below this share of the window remaining, poll much less often. */
const LOW_REMAINING = 0.1;
const MAX_CACHE_MS = 2_500; // coalesce reads from many tabs into one upstream call
const REACHABILITY_TTL_MS = 30_000;
const AUDIT_LIMIT = 30;

/**
 * Coordinates every interaction with the target service for this process.
 *
 * Guarantees, in plain terms:
 *  - At most one write in flight (in-memory lock — safe within ONE process only).
 *  - Before any write we read Railway fresh and refuse if the state doesn't allow it.
 *  - A write whose outcome is unknown is never retried and never assumed to have
 *    failed. It resolves only on evidence from Railway, or when the owner,
 *    told what we know and don't know, explicitly chooses to stop waiting.
 *  - Many browser tabs share one upstream read.
 *  - After a 429 we stop calling Railway until Retry-After has passed.
 */
export class ContainerController {
  private readonly boot = randomUUID();
  private version = 0;
  private observation: Observation | null = null;
  private observedAtMs = 0;
  private readInFlight: Promise<void> | null = null;
  private lastError: ErrorView | null = null;
  private rateLimitedUntilMs = 0;
  private pending: InternalPending | null = null;
  private lateWatch: LateWatch | null = null;
  private writeLocked = false;
  private writeEpoch = 0;
  private readonly timelines = new Map<string, TimelineEntry[]>();
  private readonly audit: AuditEntry[] = [];
  private names: { projectName: string | null; environmentName: string | null } | null = null;
  private rateLimit: RateLimitInfo = { limit: null, remaining: null, reset: null };
  private loggedRateLimit = false;
  private reachability: { value: Reachability; atMs: number } | null = null;

  private readonly now: () => number;
  private readonly log: (line: Record<string, unknown>) => void;
  private readonly timeoutMs: number;

  constructor(private readonly deps: ControllerDeps) {
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? ((line) => console.info(JSON.stringify(line)));
    this.timeoutMs = deps.timeoutMs ?? 10_000;
  }

  // ── Reads ──────────────────────────────────────────────────────────────

  /** Current state, reading Railway only if our copy is older than `maxAgeMs`. */
  async getState(maxAgeMs = MAX_CACHE_MS): Promise<ControlState> {
    const now = this.now();
    const fresh = this.observation && now - this.observedAtMs < maxAgeMs;
    if (!fresh && now >= this.rateLimitedUntilMs) await this.refresh();
    await this.updateReachability();
    return this.snapshot();
  }

  /** One upstream read at a time; concurrent callers share it. */
  private refresh(): Promise<void> {
    this.readInFlight ??= this.read().finally(() => (this.readInFlight = null));
    return this.readInFlight;
  }

  private async read(): Promise<void> {
    const epochAtStart = this.writeEpoch;
    const { target } = this.deps;
    try {
      await this.loadNamesOnce();
      const { data, rateLimit } = await execute<unknown>(
        this.deps.transport,
        { operationName: "ControlState", query: STATE_QUERY, variables: { ...target } },
        { timeoutMs: this.timeoutMs, secrets: this.deps.secrets },
      );
      const state = parseState(data);
      this.observation = {
        observedAt: new Date(this.now()).toISOString(),
        service: {
          ...target,
          projectName: this.names?.projectName ?? null,
          environmentName: this.names?.environmentName ?? null,
          serviceName: state.serviceName,
          image: state.image,
          domain: state.domain,
          dashboardUrl: dashboardUrl(target),
        },
        deployments: state.deployments,
      };
      this.observedAtMs = this.now();
      this.lastError = null;
      this.rateLimit = rateLimit;
      // Record the real headers once per process, so the live smoke test can confirm them.
      if (!this.loggedRateLimit) {
        this.loggedRateLimit = true;
        this.log({ evt: "rate_limit_headers", ...rateLimit });
      }
      if (this.isRateLimitLow()) this.log({ evt: "rate_limit_low", ...rateLimit });
      this.recordTimeline(this.observation);
      this.resolvePending(this.observation, epochAtStart);
      this.checkLateWatch(this.observation);
      this.version++;
    } catch (err) {
      this.handleReadError(err);
    }
  }

  /**
   * Project and environment names, for the header. Fetched until it succeeds
   * or Railway gives a definite answer: a transient failure (timeout, network,
   * 5xx) is retried on the next read rather than leaving IDs on screen forever.
   */
  private async loadNamesOnce(): Promise<void> {
    if (this.names) return;
    try {
      const { data } = await execute<unknown>(
        this.deps.transport,
        { operationName: "ControlNames", query: NAMES_QUERY, variables: { projectId: this.deps.target.projectId, environmentId: this.deps.target.environmentId } },
        { timeoutMs: this.timeoutMs, secrets: this.deps.secrets },
      );
      this.names = parseNames(data);
    } catch (err) {
      // Names are cosmetic. Rate limits and auth failures still matter: rethrow those.
      if (err instanceof RailwayApiError && (err.kind === "rate_limited" || err.kind === "unauthorized")) throw err;
      // A definite "no" (e.g. the token can't read the project): stop asking.
      // Anything transient: leave unset so the next read tries again.
      if (err instanceof RailwayApiError && !err.ambiguous && err.kind !== "network" && err.kind !== "timeout") {
        this.names = { projectName: null, environmentName: null };
      }
    }
  }

  private handleReadError(err: unknown): void {
    const view = toErrorView(err);
    if (err instanceof RailwayApiError && err.kind === "rate_limited") {
      this.rateLimitedUntilMs = this.now() + (err.retryAfterMs ?? 60_000);
    }
    this.lastError = view;
    this.version++;
    this.log({ evt: "read_failed", kind: view.kind, message: view.message });
  }

  // ── Writes ─────────────────────────────────────────────────────────────

  start(): Promise<ControlState> {
    return this.write("start", async (obsBefore) => {
      const knownIds = new Set(obsBefore.deployments.map((d) => d.id));
      const requestedAt = iso(this.now());
      try {
        const { data } = await this.mutate("ControlStart", START_MUTATION, {
          environmentId: this.deps.target.environmentId,
          serviceId: this.deps.target.serviceId,
        });
        const deploymentId = parseStart(data);
        return { op: { id: randomUUID(), kind: "start", state: "accepted", deploymentId, requestedAt }, knownIds };
      } catch (err) {
        if (err instanceof RailwayApiError && err.ambiguous) {
          return { op: { id: randomUUID(), kind: "start", state: "unconfirmed", requestedAt }, knownIds, err };
        }
        throw err;
      }
    });
  }

  /**
   * @param expectedDeploymentId the deployment the user saw and confirmed.
   *   If something else is running now, we refuse rather than stop the wrong thing.
   */
  stop(expectedDeploymentId: string): Promise<ControlState> {
    const precheck = (view: ReturnType<typeof derivePhase>) => {
      if (view.stop.targetId !== expectedDeploymentId) {
        throw new ActionRefused(409, {
          kind: "conflict",
          message: "The running deployment changed after you confirmed.",
          hint: "Review the current state and confirm again.",
        });
      }
    };
    return this.write("stop", async () => {
      const targetId = expectedDeploymentId;
      const requestedAt = iso(this.now());
      try {
        const { data } = await this.mutate("ControlStop", STOP_MUTATION, { id: targetId });
        parseStop(data);
        return { op: { id: randomUUID(), kind: "stop", state: "accepted", deploymentId: targetId, requestedAt }, knownIds: new Set() };
      } catch (err) {
        if (err instanceof RailwayApiError && err.ambiguous) {
          return { op: { id: randomUUID(), kind: "stop", state: "unconfirmed", deploymentId: targetId, requestedAt }, knownIds: new Set(), err };
        }
        throw err;
      }
    }, precheck);
  }

  private async write(
    kind: ActionKind,
    send: (
      obs: Observation,
      view: ReturnType<typeof derivePhase>,
    ) => Promise<{ op: PendingOperation; knownIds: ReadonlySet<string>; err?: RailwayApiError }>,
    /** Refusals that must happen before anything is recorded as sent. */
    precheck?: (view: ReturnType<typeof derivePhase>) => void,
  ): Promise<ControlState> {
    if (this.writeLocked) {
      throw new ActionRefused(409, { kind: "conflict", message: "Another action is being sent.", hint: "Wait for it to finish." });
    }
    if (this.now() < this.rateLimitedUntilMs) {
      throw new ActionRefused(429, rateLimitedView(this.rateLimitedUntilMs));
    }

    this.writeLocked = true;
    try {
      // Reconcile first: decide from what Railway says *now*, not from what the browser saw.
      await this.readInFlight;
      await this.refresh();
      const obs = this.observation;
      if (!obs || this.lastError) {
        throw new ActionRefused(this.lastError?.kind === "rate_limited" ? 429 : 503, this.lastError ?? { kind: "network", message: "Railway state is unknown.", hint: "Refresh and try again." });
      }
      const view = derivePhase(obs, this.pending?.op ?? null, this.now());
      const availability = view[kind];
      if (!availability.enabled) {
        throw new ActionRefused(409, { kind: "conflict", message: availability.reason ?? "Not allowed right now.", hint: "The view has been refreshed." });
      }
      precheck?.(view);

      // Recorded immediately before the one mutation call: every "Sent" entry was really sent.
      this.record({ action: kind, outcome: "attempted", detail: `Sent ${kind === "start" ? "serviceInstanceDeployV2" : "deploymentRemove"}` });
      let result;
      try {
        result = await send(obs, view);
      } catch (err) {
        if (err instanceof ActionRefused) throw err;
        const ev = toErrorView(err);
        if (err instanceof RailwayApiError && err.kind === "rate_limited") this.rateLimitedUntilMs = this.now() + (err.retryAfterMs ?? 60_000);
        this.record({ action: kind, outcome: "rejected", detail: ev.message });
        throw new ActionRefused(err instanceof RailwayApiError && err.kind === "rate_limited" ? 429 : 502, ev);
      } finally {
        this.writeEpoch++;
      }

      this.pending = { op: result.op, epoch: this.writeEpoch, knownIds: result.knownIds };
      const id = "deploymentId" in result.op ? result.op.deploymentId : undefined;
      // Our own new deployment is not a "late arrival" from an earlier dismissed start.
      if (this.lateWatch?.kind === "start" && id) this.lateWatch.knownIds.add(id);
      if (result.op.state === "accepted") {
        this.record({ action: kind, outcome: "accepted", deploymentId: id, detail: kind === "start" ? "Railway accepted the start and returned this deployment ID" : "Railway accepted the stop" });
      } else {
        this.record({ action: kind, outcome: "unconfirmed", deploymentId: id, detail: `No clear answer from Railway (${(result.err?.message ?? "unknown error").replace(/\.$/, "")}), so it may or may not have been applied. Not retrying; checking Railway instead.` });
      }
      this.version++;
    } finally {
      this.writeLocked = false;
    }

    // Read straight away so the browser sees the new deployment as soon as Railway lists it.
    // A read already in flight started before the write returned, so its data can't
    // reflect it: let it finish, then read again.
    await this.readInFlight;
    await this.refresh();
    return this.snapshot();
  }

  private mutate(operationName: string, query: string, variables: Record<string, unknown>) {
    // One attempt. No retries for writes, ever.
    return execute<unknown>(this.deps.transport, { operationName, query, variables }, { timeoutMs: this.timeoutMs, secrets: this.deps.secrets });
  }

  // ── Reconciliation ─────────────────────────────────────────────────────

  /**
   * The owner has seen that a pending operation has no evidence yet and chooses
   * to stop waiting. Applies only to the exact operation they were shown, only
   * once Railway has been re-read, and only if it still has no evidence.
   */
  async acknowledge(operationId: string): Promise<ControlState> {
    if (this.writeLocked) {
      throw new ActionRefused(409, { kind: "conflict", message: "Another action is being sent.", hint: "Wait for it to finish." });
    }
    // Deciding re-reads Railway first; during a 429 pause that read must not happen.
    if (this.now() < this.rateLimitedUntilMs) {
      throw new ActionRefused(429, rateLimitedView(this.rateLimitedUntilMs));
    }
    this.writeLocked = true;
    try {
      await this.readInFlight;
      await this.refresh();
      const p = this.pending;
      if (!p || p.op.id !== operationId) {
        throw new ActionRefused(409, { kind: "conflict", message: "That request has already been resolved.", hint: "The view has been refreshed." });
      }
      if (!this.observation || this.lastError) {
        throw new ActionRefused(503, this.lastError ?? { kind: "network", message: "Railway state is unknown.", hint: "Refresh and try again." });
      }
      const view = derivePhase(this.observation, p.op, this.now());
      if (view.acknowledge?.operationId !== operationId) {
        throw new ActionRefused(409, { kind: "conflict", message: "Railway now shows progress on this request.", hint: "The view has been refreshed." });
      }

      const { op } = p;
      if (op.kind === "start") {
        const known = new Set(p.knownIds);
        if (op.state === "accepted") known.add(op.deploymentId);
        this.lateWatch = { kind: "start", knownIds: known };
      } else {
        this.lateWatch = { kind: "stop", deploymentId: op.deploymentId };
      }
      this.pending = null;
      this.record({
        action: "reconcile",
        outcome: "acknowledged",
        deploymentId: "deploymentId" in op ? op.deploymentId : undefined,
        detail:
          op.kind === "start"
            ? "Owner allowed actions again without confirmation that the start reached Railway. Nothing was resent. If it did reach Railway, its deployment may still appear; still watching for it."
            : "Owner allowed actions again without confirmation that the stop reached Railway. Nothing was resent. If it did reach Railway, the deployment may still be removed; still watching for it.",
      });
      this.version++;
      return this.snapshot();
    } finally {
      this.writeLocked = false;
    }
  }

  private resolvePending(obs: Observation, readEpoch: number): void {
    const p = this.pending;
    if (!p) return;
    // A read that began before the write returned can't tell us about the write.
    if (readEpoch < p.epoch) return;
    const { op } = p;

    if (op.state === "unconfirmed") {
      if (op.kind === "start") {
        const appeared = obs.deployments.find((d) => !p.knownIds.has(d.id));
        if (appeared) {
          this.pending = { ...p, op: { id: op.id, kind: "start", state: "accepted", deploymentId: appeared.id, requestedAt: op.requestedAt } };
          this.record({ action: "start", outcome: "accepted", deploymentId: appeared.id, detail: "Confirmed by reading Railway: a new deployment appeared after the unclear start" });
          return this.resolvePending(obs, readEpoch);
        }
      } else {
        const target = obs.deployments.find((d) => d.id === op.deploymentId);
        if (target && (target.status === "REMOVING" || target.status === "REMOVED")) {
          this.pending = { ...p, op: { ...op, state: "accepted" } };
          this.record({ action: "stop", outcome: "accepted", deploymentId: op.deploymentId, detail: "Confirmed by reading Railway: the deployment began removing" });
          return this.resolvePending(obs, readEpoch);
        }
      }
      // No evidence yet. Keep waiting: absence of evidence is not evidence of failure.
      // derivePhase offers the owner a decision once enough time has passed.
      return;
    }

    const target = obs.deployments.find((d) => d.id === op.deploymentId);
    if (op.kind === "start") {
      if (target && !isInProgress(target.status)) {
        this.pending = null;
        this.record({ action: "start", outcome: "observed", deploymentId: target.id, status: target.status, detail: `Railway reports ${target.status}` });
      }
    } else if (target?.status === "REMOVED") {
      this.pending = null;
      this.record({ action: "stop", outcome: "observed", deploymentId: target.id, status: "REMOVED", detail: "Railway reports REMOVED" });
    } else if (!target) {
      // Neither active nor among recent deployments: it is not running.
      this.pending = null;
      this.record({ action: "stop", outcome: "observed", deploymentId: op.deploymentId, detail: "Railway no longer lists the deployment" });
    }
  }

  private checkLateWatch(obs: Observation): void {
    const w = this.lateWatch;
    if (!w) return;
    if (w.kind === "start") {
      const late = obs.deployments.find((d) => !w.knownIds.has(d.id));
      if (late) {
        this.lateWatch = null;
        this.record({ action: "reconcile", outcome: "observed", deploymentId: late.id, detail: "A new deployment appeared after actions were allowed again. Railway did receive a start." });
      }
    } else {
      const target = obs.deployments.find((d) => d.id === w.deploymentId);
      if (target && (target.status === "REMOVING" || target.status === "REMOVED")) {
        this.lateWatch = null;
        this.record({ action: "reconcile", outcome: "observed", deploymentId: target.id, detail: "The deployment began removing after actions were allowed again. Railway did receive the stop." });
      }
    }
  }

  private recordTimeline(obs: Observation): void {
    const seen = new Set<string>();
    for (const d of obs.deployments.slice(0, 5)) {
      seen.add(d.id);
      const entries = this.timelines.get(d.id) ?? [];
      if (entries.at(-1)?.status !== d.status) {
        entries.push({ deploymentId: d.id, status: d.status, firstSeenAt: obs.observedAt, railwayAt: d.statusUpdatedAt });
        this.timelines.set(d.id, entries);
      }
    }
    for (const id of this.timelines.keys()) if (!seen.has(id)) this.timelines.delete(id);
  }

  // ── Reachability (separate from Railway's deployment status) ───────────

  private async updateReachability(): Promise<void> {
    const obs = this.observation;
    const running = obs && this.lastError === null && derivePhase(obs, this.pending?.op ?? null, this.now()).phase === "running";
    if (!running) {
      this.reachability = { value: { state: "not_applicable" }, atMs: this.now() };
      return;
    }
    if (!obs.service.domain || !this.deps.probe) {
      this.reachability = { value: { state: "no_domain" }, atMs: this.now() };
      return;
    }
    const cached = this.reachability;
    if (cached && cached.value.state !== "not_applicable" && cached.value.state !== "no_domain" && this.now() - cached.atMs < REACHABILITY_TTL_MS) return;

    const url = `https://${obs.service.domain}/`;
    const result = await this.deps.probe(url);
    this.reachability = {
      value: { state: result.reachable ? "reachable" : "unreachable", url, checkedAt: iso(this.now()), httpStatus: result.httpStatus },
      atMs: this.now(),
    };
  }

  // ── Output ─────────────────────────────────────────────────────────────

  private snapshot(): ControlState {
    const obs = this.observation;
    const pendingOp = this.pending?.op ?? null;
    const limited = this.now() < this.rateLimitedUntilMs;
    const derived = obs ? derivePhase(obs, pendingOp, this.now()) : null;
    // Don't offer an action the server would refuse: writes always re-read
    // Railway first, so while reads are failing or paused, Start/Stop can't succeed.
    const blockedBy = limited ? "Paused until Railway's rate limit resets" : this.lastError ? "Waiting for a successful read from Railway" : null;
    const view = derived && blockedBy ? blockActions(derived, blockedBy) : derived;
    const transitioning = !!pendingOp || (view !== null && ["starting", "stopping", "reconciling"].includes(view.phase));
    const focusId = view?.focus?.id ?? null;

    return {
      boot: this.boot,
      version: this.version,
      mode: this.deps.mode,
      observation: obs,
      view,
      pending: pendingOp,
      error: limited && !this.lastError ? rateLimitedView(this.rateLimitedUntilMs) : this.lastError,
      stale: obs !== null && (this.lastError !== null || limited),
      rateLimitedUntil: limited ? iso(this.rateLimitedUntilMs) : null,
      reachability: this.reachability?.value ?? { state: "not_applicable" },
      timeline: focusId ? [...(this.timelines.get(focusId) ?? [])] : [],
      audit: [...this.audit].reverse(),
      nextPollMs: limited ? Math.max(FAST_POLL_MS, this.rateLimitedUntilMs - this.now()) : this.pollInterval(transitioning),
    };
  }

  /** Poll interval suggested to browsers, sized to the limit Railway reports for this token. */
  private pollInterval(transitioning: boolean): number {
    const { limit } = this.rateLimit;
    const low = this.isRateLimitLow();
    if (transitioning) return low ? 10_000 : FAST_POLL_MS;
    const budgeted = limit ? Math.ceil(3_600_000 / (limit * AT_REST_BUDGET)) : SLOW_POLL_MS;
    return Math.max(SLOW_POLL_MS, budgeted, low ? 120_000 : 0);
  }

  private isRateLimitLow(): boolean {
    const { limit, remaining } = this.rateLimit;
    return limit !== null && remaining !== null && remaining < limit * LOW_REMAINING;
  }

  private record(e: Omit<AuditEntry, "at">): void {
    const entry: AuditEntry = { at: iso(this.now()), ...e };
    this.audit.push(entry);
    if (this.audit.length > AUDIT_LIMIT) this.audit.shift();
    this.log({ evt: "audit", ...entry });
  }
}

const iso = (ms: number) => new Date(ms).toISOString();

function blockActions(view: PhaseView, reason: string): PhaseView {
  return {
    ...view,
    start: { enabled: false, reason },
    stop: { enabled: false, reason, targetId: null },
    // The owner decision re-reads Railway too; it can't run while reads fail.
    acknowledge: null,
  };
}

function rateLimitedView(untilMs: number): ErrorView {
  return {
    kind: "rate_limited",
    message: "Railway's API rate limit was reached.",
    hint: `Paused until ${new Date(untilMs).toISOString().slice(11, 19)} UTC. Nothing is retried automatically.`,
  };
}

export function toErrorView(err: unknown): ErrorView {
  if (err instanceof RailwayApiError) {
    const hints: Record<ErrorKind, string> = {
      conflict: "The view has been refreshed.",
      invalid_request: "Reload the page and try again.",
      config: "Fix the environment variables and redeploy.",
      unauthorized: "The token may be expired, revoked, or for another environment. Update CONTROL_RAILWAY_TOKEN.",
      forbidden: "The token can't access this service. Create a project token in the target environment.",
      rate_limited: "Requests are paused until the limit resets. Nothing is retried automatically.",
      timeout: "Railway may be slow or briefly unreachable. The next refresh will try again.",
      network: "Railway may be briefly unreachable. The next refresh will try again.",
      http: "Railway had a problem handling the request. The next refresh will try again.",
      graphql: "Railway rejected the request. Check the service in the Railway dashboard.",
      invalid_response: "This app didn't understand Railway's response. It may need updating.",
    };
    return { kind: err.kind, message: err.message, hint: hints[err.kind] };
  }
  return { kind: "network", message: "Unexpected error talking to Railway.", hint: "Try again shortly." };
}
