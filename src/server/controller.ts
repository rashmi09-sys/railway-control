import "server-only";
import { randomUUID } from "node:crypto";
import { derivePhase } from "@/domain/phase";
import { isInProgress } from "@/domain/status";
import type {
  ActionKind,
  AuditEntry,
  ControlState,
  ErrorView,
  Observation,
  PendingOperation,
  Reachability,
  TimelineEntry,
} from "@/domain/types";
import { dashboardUrl, type Target } from "./config";
import { execute, RailwayApiError } from "./railway/client";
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
  requestedAtMs: number;
  /** For an unconfirmed start: deployment IDs that existed before we sent it. */
  knownIds: ReadonlySet<string>;
}

const FAST_POLL_MS = 3_000;
const SLOW_POLL_MS = 20_000;
const MAX_CACHE_MS = 2_500; // coalesce reads from many tabs into one upstream call
const UNCONFIRMED_GIVE_UP_MS = 30_000;
const PENDING_GIVE_UP_MS = 15 * 60_000;
const REACHABILITY_TTL_MS = 30_000;
const AUDIT_LIMIT = 30;

/**
 * Coordinates every interaction with the target service for this process.
 *
 * Guarantees, in plain terms:
 *  - At most one write in flight (in-memory lock — safe within ONE process only).
 *  - Before any write we read Railway fresh and refuse if the state doesn't allow it.
 *  - A write whose outcome is unknown is never retried; we reconcile by reading.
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
  private writeLocked = false;
  private writeEpoch = 0;
  private readonly timelines = new Map<string, TimelineEntry[]>();
  private readonly audit: AuditEntry[] = [];
  private names: { projectName: string | null; environmentName: string | null } | null = null;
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
      if (rateLimit.remaining !== null && rateLimit.remaining < 50) {
        this.log({ evt: "rate_limit_low", remaining: rateLimit.remaining, limit: rateLimit.limit });
      }
      this.recordTimeline(this.observation);
      this.resolvePending(this.observation, epochAtStart);
      this.version++;
    } catch (err) {
      this.handleReadError(err);
    }
  }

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
      this.names = { projectName: null, environmentName: null };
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
      try {
        const { data } = await this.mutate("ControlStart", START_MUTATION, {
          environmentId: this.deps.target.environmentId,
          serviceId: this.deps.target.serviceId,
        });
        const deploymentId = parseStart(data);
        return { op: { kind: "start", state: "accepted", deploymentId, requestedAt: iso(this.now()) }, knownIds };
      } catch (err) {
        if (err instanceof RailwayApiError && err.ambiguous) {
          return { op: { kind: "start", state: "unconfirmed", requestedAt: iso(this.now()) }, knownIds, err };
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
    return this.write("stop", async (_obs, view) => {
      const targetId = view.stop.targetId;
      if (targetId !== expectedDeploymentId) {
        throw new ActionRefused(409, {
          kind: "graphql",
          message: "The running deployment changed after you confirmed.",
          hint: "Review the current state and confirm again.",
        });
      }
      try {
        const { data } = await this.mutate("ControlStop", STOP_MUTATION, { id: targetId });
        parseStop(data);
        return { op: { kind: "stop", state: "accepted", deploymentId: targetId, requestedAt: iso(this.now()) }, knownIds: new Set() };
      } catch (err) {
        if (err instanceof RailwayApiError && err.ambiguous) {
          return { op: { kind: "stop", state: "unconfirmed", deploymentId: targetId, requestedAt: iso(this.now()) }, knownIds: new Set(), err };
        }
        throw err;
      }
    });
  }

  private async write(
    kind: ActionKind,
    send: (
      obs: Observation,
      view: ReturnType<typeof derivePhase>,
    ) => Promise<{ op: PendingOperation; knownIds: ReadonlySet<string>; err?: RailwayApiError }>,
  ): Promise<ControlState> {
    if (this.writeLocked) {
      throw new ActionRefused(409, { kind: "graphql", message: "Another action is being sent.", hint: "Wait for it to finish." });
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
      const view = derivePhase(obs, this.pending?.op ?? null);
      const availability = view[kind];
      if (!availability.enabled) {
        throw new ActionRefused(409, { kind: "graphql", message: availability.reason ?? "Not allowed right now.", hint: "The view has been refreshed." });
      }

      this.record({ action: kind, outcome: "attempted", detail: `Sending ${kind === "start" ? "serviceInstanceDeployV2" : "deploymentRemove"}` });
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

      this.pending = { op: result.op, epoch: this.writeEpoch, requestedAtMs: this.now(), knownIds: result.knownIds };
      const id = "deploymentId" in result.op ? result.op.deploymentId : undefined;
      if (result.op.state === "accepted") {
        this.record({ action: kind, outcome: "accepted", deploymentId: id, detail: "Railway accepted the request" });
      } else {
        this.record({ action: kind, outcome: "unconfirmed", deploymentId: id, detail: `${result.err?.message ?? "No clear answer"} — not retrying; reconciling` });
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

  private resolvePending(obs: Observation, readEpoch: number): void {
    const p = this.pending;
    if (!p) return;
    // A read that began before the write returned can't tell us about the write.
    if (readEpoch < p.epoch) return;

    const age = this.now() - p.requestedAtMs;
    const { op } = p;

    if (op.state === "unconfirmed") {
      if (op.kind === "start") {
        const appeared = obs.deployments.find((d) => !p.knownIds.has(d.id));
        if (appeared) {
          this.pending = { ...p, op: { kind: "start", state: "accepted", deploymentId: appeared.id, requestedAt: op.requestedAt } };
          this.record({ action: "start", outcome: "accepted", deploymentId: appeared.id, detail: "Confirmed by reading Railway: the start did go through" });
          return this.resolvePending(obs, readEpoch);
        }
      } else {
        const target = obs.deployments.find((d) => d.id === op.deploymentId);
        if (target && (target.status === "REMOVING" || target.status === "REMOVED")) {
          this.pending = { ...p, op: { ...op, state: "accepted" } };
          this.record({ action: "stop", outcome: "accepted", deploymentId: op.deploymentId, detail: "Confirmed by reading Railway: the stop did go through" });
          return this.resolvePending(obs, readEpoch);
        }
      }
      if (age > UNCONFIRMED_GIVE_UP_MS) {
        this.pending = null;
        this.record({ action: "reconcile", outcome: "cleared", detail: `No sign the ${op.kind} was applied after ${UNCONFIRMED_GIVE_UP_MS / 1000}s; actions re-enabled` });
      }
      return;
    }

    const target = obs.deployments.find((d) => d.id === op.deploymentId);
    const done = op.kind === "start" ? target !== undefined && !isInProgress(target.status) : target?.status === "REMOVED";
    if (done && target) {
      this.pending = null;
      this.record({ action: op.kind, outcome: "observed", deploymentId: target.id, detail: `Railway reports ${target.status}` });
    } else if (age > PENDING_GIVE_UP_MS) {
      this.pending = null;
      this.record({ action: op.kind, outcome: "cleared", deploymentId: op.deploymentId, detail: "Stopped waiting after 15 minutes; showing Railway's state as-is" });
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
    const running = obs && this.lastError === null && derivePhase(obs, this.pending?.op ?? null).phase === "running";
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
    const view = obs ? derivePhase(obs, pendingOp) : null;
    const limited = this.now() < this.rateLimitedUntilMs;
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
      nextPollMs: limited ? Math.max(FAST_POLL_MS, this.rateLimitedUntilMs - this.now()) : transitioning ? FAST_POLL_MS : SLOW_POLL_MS,
    };
  }

  private record(e: Omit<AuditEntry, "at">): void {
    const entry: AuditEntry = { at: iso(this.now()), ...e };
    this.audit.push(entry);
    if (this.audit.length > AUDIT_LIMIT) this.audit.shift();
    this.log({ evt: "audit", ...entry });
  }
}

const iso = (ms: number) => new Date(ms).toISOString();

function rateLimitedView(untilMs: number): ErrorView {
  return {
    kind: "rate_limited",
    message: "Railway's API rate limit was reached.",
    hint: `Paused until ${new Date(untilMs).toISOString().slice(11, 19)} UTC. Nothing is retried automatically.`,
  };
}

export function toErrorView(err: unknown): ErrorView {
  if (err instanceof RailwayApiError) {
    const hints: Record<string, string> = {
      unauthorized: "The token may be expired, revoked, or for another environment. Update CONTROL_RAILWAY_TOKEN.",
      forbidden: "The token can't access this service. Create a project token in the target environment.",
      rate_limited: "Requests are paused until the limit resets. Nothing is retried automatically.",
      timeout: "Railway may be slow or briefly unreachable. The next refresh will try again.",
      network: "Railway may be briefly unreachable. The next refresh will try again.",
      http: "Railway had a problem handling the request. The next refresh will try again.",
      graphql: "Railway rejected the request. Check the service in the Railway dashboard.",
      invalid_response: "This app didn't understand Railway's response. It may need updating.",
    };
    return { kind: err.kind, message: err.message, hint: hints[err.kind] ?? "Try again shortly." };
  }
  return { kind: "network", message: "Unexpected error talking to Railway.", hint: "Try again shortly." };
}
