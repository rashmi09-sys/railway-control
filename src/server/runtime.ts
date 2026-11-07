import "server-only";
import { ConfigError, loadRailwayConfig } from "./config";
import { ContainerController, type Probe } from "./controller";
import { MOCK_SCENARIOS, MockRailway, type MockScenario } from "./railway/mock";
import { fetchTransport } from "./railway/transport";

/**
 * Process-wide singleton. Stored on globalThis so Next's dev-mode module
 * reloading doesn't create a second controller (and a second lock).
 */
type Runtime = { controller: ContainerController } | { configError: string };
const g = globalThis as { __railwayControl?: Runtime };

export function getRuntime(): Runtime {
  g.__railwayControl ??= build();
  return g.__railwayControl;
}

function build(): Runtime {
  try {
    const cfg = loadRailwayConfig();
    if (cfg.mode === "mock") {
      const requested = process.env.MOCK_SCENARIO ?? "happy";
      if (!(MOCK_SCENARIOS as readonly string[]).includes(requested)) {
        throw new ConfigError(`MOCK_SCENARIO must be one of: ${MOCK_SCENARIOS.join(", ")}.`);
      }
      const mock = new MockRailway({ scenario: requested as MockScenario, latencyMs: 120 });
      const probe: Probe = async () => (mock.isServing() ? { reachable: true, httpStatus: 200 } : { reachable: false, httpStatus: null });
      console.warn("[railway-control] MOCK MODE: Railway is simulated. No real resources are touched.");
      return { controller: new ContainerController({ mode: "mock", target: cfg.target, transport: mock.transport, secrets: [], probe }) };
    }
    return {
      controller: new ContainerController({
        mode: "live",
        target: cfg.target,
        transport: fetchTransport(cfg),
        secrets: [cfg.token],
        probe: httpProbe,
      }),
    };
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`[railway-control] configuration error: ${err.message}`);
      return { configError: err.message };
    }
    throw err;
  }
}

/**
 * Is the service's public domain answering HTTP? Only 2xx/3xx counts: Railway's
 * edge answers 404/502 itself when no healthy deployment is routed.
 */
const httpProbe: Probe = async (url) => {
  try {
    const res = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(3000), cache: "no-store" });
    // Only the status matters. Release the body so the connection isn't held until GC.
    await res.body?.cancel().catch(() => {});
    return { reachable: res.status < 400, httpStatus: res.status };
  } catch {
    return { reachable: false, httpStatus: null };
  }
};
