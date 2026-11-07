import "server-only";
import { randomUUID } from "node:crypto";
import type { DeploymentStatus } from "@/domain/status";
import type { Transport } from "./transport";

/**
 * A small simulated Railway for local development (RAILWAY_MODE=mock) and
 * browser tests. It answers the same GraphQL operations over the same
 * Transport interface as the real API, so the client, parser and
 * coordinator run unmodified. The UI labels mock mode on every screen.
 *
 * Timings are invented for the simulation; they are not Railway's.
 */

/**
 * happy       deploys succeed
 * fail        deploys end FAILED
 * crash       deploys reach SUCCESS, then CRASHED
 * restarting  deploys stay SUCCESS, but the container starts crash-looping (instance RESTARTING)
 * slow        every phase takes 3x longer
 * lost-start  the first start times out and never reaches "Railway"
 * late-start  the first start times out, but "Railway" applies it 35s later
 */
export const MOCK_SCENARIOS = ["happy", "fail", "crash", "restarting", "slow", "lost-start", "late-start"] as const;
export type MockScenario = (typeof MOCK_SCENARIOS)[number];

const LATE_START_DELAY_MS = 35_000;

interface MockDeployment {
  id: string;
  createdAt: number;
  removeRequestedAt: number | null;
  outcome: "success" | "fail" | "crash" | "restarting";
}

export interface MockOptions {
  scenario?: MockScenario;
  now?: () => number;
  latencyMs?: number;
}

const T = { initializing: 1500, deploying: 5000, crashAfter: 12_000, removing: 2500 };

export class MockRailway {
  private readonly deployments: MockDeployment[] = [];
  private readonly now: () => number;
  private readonly scale: number;
  private readonly outcome: MockDeployment["outcome"];
  private firstStartSeen = false;
  readonly serviceName = "hello-container";
  readonly image = "traefik/whoami:v1.12.0";
  readonly domain = "hello-container.mock.invalid";

  constructor(private readonly opts: MockOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.scale = opts.scenario === "slow" ? 3 : 1;
    this.outcome = opts.scenario === "fail" ? "fail" : opts.scenario === "crash" ? "crash" : opts.scenario === "restarting" ? "restarting" : "success";
    // History: one deployment that ran yesterday and was removed.
    const yesterday = this.now() - 86_400_000;
    this.deployments.push({ id: randomUUID(), createdAt: yesterday, removeRequestedAt: yesterday + 3_600_000, outcome: "success" });
  }

  statusOf(d: MockDeployment): { status: DeploymentStatus; at: number } {
    const now = this.now();
    const s = this.scale;
    if (d.removeRequestedAt !== null) {
      const done = d.removeRequestedAt + T.removing * s;
      return now < done ? { status: "REMOVING", at: d.removeRequestedAt } : { status: "REMOVED", at: done };
    }
    const e = now - d.createdAt;
    if (e < T.initializing * s) return { status: "INITIALIZING", at: d.createdAt };
    if (e < T.deploying * s) return { status: "DEPLOYING", at: d.createdAt + T.initializing * s };
    const settled = d.createdAt + T.deploying * s;
    if (d.outcome === "fail") return { status: "FAILED", at: settled };
    if (d.outcome === "crash" && e >= T.crashAfter * s) return { status: "CRASHED", at: d.createdAt + T.crashAfter * s };
    return { status: "SUCCESS", at: settled };
  }

  /**
   * Railway keeps one deployment per service: once a newer one is online, the
   * older one is removed (docs: deployments/reference, "Singleton Deploys").
   */
  private retireSuperseded(): void {
    const online = this.deployments.filter((d) => d.removeRequestedAt === null && this.statusOf(d).status === "SUCCESS");
    const newest = online.reduce<MockDeployment | null>((a, d) => (!a || d.createdAt > a.createdAt ? d : a), null);
    for (const d of online) if (d !== newest) d.removeRequestedAt = this.now();
  }

  /** True when the simulated container would answer HTTP. */
  isServing(): boolean {
    return this.deployments.some((d) => this.statusOf(d).status === "SUCCESS");
  }

  /** Container instance statuses, as Railway reports them under `Deployment.instances`. */
  private instancesOf(d: MockDeployment, status: DeploymentStatus): string[] {
    if (status === "SUCCESS") return d.outcome === "restarting" && this.now() - d.createdAt >= T.crashAfter * this.scale ? ["RESTARTING"] : ["RUNNING"];
    if (status === "CRASHED") return ["CRASHED"];
    if (status === "REMOVING") return ["REMOVING"];
    return [];
  }

  private snapshot(d: MockDeployment) {
    const { status, at } = this.statusOf(d);
    return {
      id: d.id,
      status,
      createdAt: new Date(d.createdAt).toISOString(),
      statusUpdatedAt: new Date(at).toISOString(),
      deploymentStopped: false,
      // Same shape as Railway's schema: `instances { status }`.
      instances: this.instancesOf(d, status).map((status) => ({ status })),
    };
  }

  private handle(operationName: string, variables: Record<string, unknown>): unknown {
    switch (operationName) {
      case "ControlNames":
        return { data: { project: { name: "control-sandbox" }, environment: { name: "production" } } };
      case "ControlState": {
        this.retireSuperseded();
        const all = [...this.deployments].sort((a, b) => b.createdAt - a.createdAt).map((d) => this.snapshot(d));
        const active = all.filter((d) => d.status === "SUCCESS" || d.status === "CRASHED" || d.status === "SLEEPING");
        return {
          data: {
            serviceInstance: {
              serviceName: this.serviceName,
              source: { image: this.image },
              domains: { serviceDomains: [{ domain: this.domain }] },
              activeDeployments: active,
            },
            deployments: { edges: all.slice(0, 10).map((node) => ({ node })) },
          },
        };
      }
      case "ControlStart": {
        const d: MockDeployment = { id: randomUUID(), createdAt: this.now(), removeRequestedAt: null, outcome: this.outcome };
        this.deployments.push(d);
        return { data: { serviceInstanceDeployV2: d.id } };
      }
      case "ControlStop": {
        const d = this.deployments.find((x) => x.id === variables.id);
        if (!d) return { data: null, errors: [{ message: "Deployment not found" }] };
        if (d.removeRequestedAt === null) d.removeRequestedAt = this.now();
        return { data: { deploymentRemove: true } };
      }
      default:
        return { data: null, errors: [{ message: `Mock does not implement ${operationName}` }] };
    }
  }

  readonly transport: Transport = async (req, signal) => {
    if (this.opts.latencyMs) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, this.opts.latencyMs);
        signal.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
      });
    }
    // Ambiguous-write scenarios: the caller sees a timeout either way.
    const scenario = this.opts.scenario;
    if (req.operationName === "ControlStart" && !this.firstStartSeen && (scenario === "lost-start" || scenario === "late-start")) {
      this.firstStartSeen = true;
      if (scenario === "late-start") setTimeout(() => this.handle("ControlStart", {}), LATE_START_DELAY_MS).unref?.();
      throw Object.assign(new Error("Simulated timeout"), { name: "TimeoutError" });
    }
    if (req.operationName === "ControlStart") this.firstStartSeen = true;
    const body = JSON.stringify(this.handle(req.operationName, req.variables));
    return { status: 200, headers: new Headers({ "content-type": "application/json" }), body };
  };
}
