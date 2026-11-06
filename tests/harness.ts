import { ContainerController } from "@/server/controller";
import { MockRailway, type MockScenario } from "@/server/railway/mock";
import type { GraphQLRequest, Transport, TransportResponse } from "@/server/railway/transport";

export const TOKEN = "tok_test_9f8e7d6c5b4a-should-never-leak";
export const TARGET = {
  projectId: "11111111-1111-4111-8111-111111111111",
  environmentId: "22222222-2222-4222-8222-222222222222",
  serviceId: "33333333-3333-4333-8333-333333333333",
};

export type Fault = (req: GraphQLRequest, signal: AbortSignal, real: Transport) => Promise<TransportResponse>;

/**
 * A controller wired to the simulated Railway with:
 *  - a manual clock (`advance`), so lifecycles are deterministic
 *  - a record of every upstream operation sent (`calls`)
 *  - one-shot fault injection per operation (`fault`)
 */
export function harness(opts: { scenario?: MockScenario } = {}) {
  let t = Date.parse("2026-11-07T10:00:00Z");
  const now = () => t;
  const mock = new MockRailway({ now, scenario: opts.scenario ?? "happy" });
  const calls: string[] = [];
  const faults = new Map<string, Fault[]>();
  const logs: Record<string, unknown>[] = [];

  const transport: Transport = async (req, signal) => {
    calls.push(req.operationName);
    const fault = faults.get(req.operationName)?.shift();
    return fault ? fault(req, signal, mock.transport) : mock.transport(req, signal);
  };

  const controller = new ContainerController({
    mode: "mock",
    target: TARGET,
    transport,
    secrets: [TOKEN],
    probe: null,
    now,
    log: (l) => logs.push(l),
  });

  return {
    controller,
    mock,
    calls,
    logs,
    advance: (ms: number) => (t += ms),
    count: (op: string) => calls.filter((c) => c === op).length,
    fault: (op: string, f: Fault) => faults.set(op, [...(faults.get(op) ?? []), f]),
    /** Read with no cache, as if enough time passed. */
    read: () => controller.getState(0),
  };
}

export const respond = (status: number, body: unknown, headers: Record<string, string> = {}): TransportResponse => ({
  status,
  headers: new Headers({ "content-type": "application/json", ...headers }),
  body: typeof body === "string" ? body : JSON.stringify(body),
});

export const timeoutError = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
