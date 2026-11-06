import { describe, expect, it } from "vitest";
import { ActionRefused } from "@/server/controller";
import { harness, respond, timeoutError, TOKEN } from "./harness";

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
}

async function until(cond: () => boolean, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (cond()) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error("condition not reached");
}

const refused = async (p: Promise<unknown>): Promise<ActionRefused> => {
  const err = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ActionRefused);
  return err as ActionRefused;
};

describe("start", () => {
  it("tracks the returned deployment and reports Running only once Railway says SUCCESS", async () => {
    const h = harness();
    expect((await h.read()).view?.phase).toBe("stopped");

    const afterStart = await h.controller.start();
    expect(afterStart.pending).toMatchObject({ kind: "start", state: "accepted" });
    const id = afterStart.pending && "deploymentId" in afterStart.pending ? afterStart.pending.deploymentId : "";
    expect(afterStart.view?.phase).toBe("starting");
    expect(afterStart.view?.focus?.id).toBe(id);

    h.advance(2000);
    expect((await h.read()).view).toMatchObject({ phase: "starting", headline: "Deploying" });

    h.advance(4000);
    const done = await h.read();
    expect(done.view?.phase).toBe("running");
    expect(done.pending).toBeNull();
    expect(done.timeline.map((t) => t.status)).toEqual(["INITIALIZING", "DEPLOYING", "SUCCESS"]);
    expect(done.audit.map((a) => `${a.action}:${a.outcome}`)).toEqual(["start:observed", "start:accepted", "start:attempted"]);
  });

  it("refuses when Railway already shows the container running, without sending a mutation", async () => {
    const h = harness();
    await h.controller.start();
    h.advance(6000);
    await h.read();
    const err = await refused(h.controller.start());
    expect(err.status).toBe(409);
    expect(h.count("ControlStart")).toBe(1);
  });

  it("duplicate concurrent starts send exactly one mutation", async () => {
    const h = harness();
    const results = await Promise.allSettled([h.controller.start(), h.controller.start(), h.controller.start()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason instanceof ActionRefused)).toBe(true);
    expect(h.count("ControlStart")).toBe(1);
  });

  it("a deployment that fails ends in 'failed' and re-enables Start", async () => {
    const h = harness({ scenario: "fail" });
    await h.controller.start();
    h.advance(6000);
    const s = await h.read();
    expect(s.view).toMatchObject({ phase: "failed", start: { enabled: true } });
    expect(s.pending).toBeNull();
  });

  it("a deployment that crashes after going active ends in 'crashed'", async () => {
    const h = harness({ scenario: "crash" });
    await h.controller.start();
    h.advance(6000);
    expect((await h.read()).view?.phase).toBe("running");
    h.advance(7000);
    expect((await h.read()).view?.phase).toBe("crashed");
  });

  it("a GraphQL error on the mutation is a clean rejection: no pending op, Start still available", async () => {
    const h = harness();
    h.fault("ControlStart", async () => respond(200, { data: null, errors: [{ message: "Service is not deployable" }] }));
    const err = await refused(h.controller.start());
    expect(err.status).toBe(502);
    expect(err.view.message).toBe("Service is not deployable");
    const s = await h.read();
    expect(s.pending).toBeNull();
    expect(s.view?.start.enabled).toBe(true);
    expect(s.audit[0]).toMatchObject({ action: "start", outcome: "rejected" });
  });
});

describe("ambiguous writes are reconciled by reading, never retried", () => {
  it("timeout after Railway applied the start → found by reading, then tracked", async () => {
    const h = harness();
    h.fault("ControlStart", async (req, signal, real) => {
      await real(req, signal); // Railway did create it…
      throw timeoutError(); // …but we never heard back.
    });
    const s = await h.controller.start();
    expect(s.audit.some((a) => a.outcome === "unconfirmed")).toBe(true);
    // The immediate post-write read already found the new deployment.
    expect(s.pending).toMatchObject({ kind: "start", state: "accepted" });
    expect(h.count("ControlStart")).toBe(1);
    h.advance(6000);
    expect((await h.read()).view?.phase).toBe("running");
  });

  it("timeout where nothing was applied → blocks for 30s, then clears; never auto-retries", async () => {
    const h = harness();
    h.fault("ControlStart", async () => Promise.reject(timeoutError()));
    const s = await h.controller.start();
    expect(s.view?.phase).toBe("reconciling");
    expect(s.view?.start.enabled).toBe(false);
    expect((await refused(h.controller.start())).status).toBe(409);

    h.advance(31_000);
    const cleared = await h.read();
    expect(cleared.pending).toBeNull();
    expect(cleared.view?.phase).toBe("stopped");
    expect(cleared.audit[0]).toMatchObject({ action: "reconcile", outcome: "cleared" });
    expect(h.count("ControlStart")).toBe(1);
  });

  it("a read that began before the write returned cannot resolve it", async () => {
    const h = harness();
    await h.read();
    const mutation = gate();
    const slowRead = gate();

    // 1. The start mutation is held on the wire.
    h.fault("ControlStart", async (req, signal, real) => {
      await mutation.wait;
      await real(req, signal); // applied…
      throw timeoutError(); // …but the answer is lost
    });
    const writing = h.controller.start();
    await until(() => h.count("ControlStart") === 1);

    // 2. Meanwhile another tab's read captures Railway *before* the deploy exists, and stalls.
    h.fault("ControlState", async (req, signal, real) => {
      const before = await real(req, signal);
      await slowRead.wait;
      return before;
    });
    h.advance(5000);
    const staleRead = h.controller.getState();
    await until(() => h.count("ControlState") === 3); // pre-write read + this one

    // 3. The write returns ambiguous; then the stale read completes.
    mutation.open();
    await until(() => h.logs.some((l) => l.outcome === "unconfirmed"));
    slowRead.open();

    // The stale read saw no new deployment, but must not conclude "nothing happened".
    const seenByStaleRead = await staleRead;
    expect(seenByStaleRead.pending).toMatchObject({ kind: "start", state: "unconfirmed" });
    expect(seenByStaleRead.audit.some((a) => a.outcome === "cleared")).toBe(false);

    // The write's own fresh read then finds the deployment and starts tracking it.
    const s = await writing;
    expect(s.pending).toMatchObject({ kind: "start", state: "accepted" });
    expect(h.count("ControlStart")).toBe(1);
  });
});

describe("stop", () => {
  async function running() {
    const h = harness();
    await h.controller.start();
    h.advance(6000);
    const s = await h.read();
    return { h, id: s.view!.stop.targetId! };
  }

  it("accepted but not yet removed shows 'Stop requested'/'Removing' until REMOVED is observed", async () => {
    const { h, id } = await running();
    const s = await h.controller.stop(id);
    expect(s.pending).toMatchObject({ kind: "stop", state: "accepted", deploymentId: id });
    expect(s.view?.phase).toBe("stopping");
    h.advance(1000);
    expect((await h.read()).view).toMatchObject({ phase: "stopping", headline: "Removing deployment" });
    h.advance(2000);
    const done = await h.read();
    expect(done.view?.phase).toBe("stopped");
    expect(done.pending).toBeNull();
  });

  it("refuses if the running deployment changed since the user confirmed", async () => {
    const { h } = await running();
    const err = await refused(h.controller.stop("99999999-9999-4999-8999-999999999999"));
    expect(err.status).toBe(409);
    expect(err.view.message).toMatch(/changed after you confirmed/);
    expect(h.count("ControlStop")).toBe(0);
  });

  it("start → stop → start again works end to end", async () => {
    const { h, id } = await running();
    await h.controller.stop(id);
    h.advance(3000);
    expect((await h.read()).view?.phase).toBe("stopped");
    await h.controller.start();
    h.advance(6000);
    const s = await h.read();
    expect(s.view?.phase).toBe("running");
    expect(s.view?.focus?.id).not.toBe(id);
  });
});

describe("reads", () => {
  it("coalesces concurrent readers into one upstream call", async () => {
    const h = harness();
    await h.read();
    h.advance(5000);
    const before = h.count("ControlState");
    await Promise.all(Array.from({ length: 8 }, () => h.controller.getState()));
    expect(h.count("ControlState") - before).toBe(1);
  });

  it("serves the cached state within the cache window", async () => {
    const h = harness();
    await h.read();
    await h.controller.getState();
    await h.controller.getState();
    expect(h.count("ControlState")).toBe(1);
  });

  it("429: stops calling Railway until Retry-After, refuses writes, keeps last state marked stale", async () => {
    const h = harness();
    await h.read();
    h.fault("ControlState", async () => respond(429, "", { "retry-after": "30" }));
    h.advance(5000);
    const limited = await h.controller.getState();
    expect(limited).toMatchObject({ stale: true, error: { kind: "rate_limited" } });
    expect(limited.rateLimitedUntil).not.toBeNull();
    expect(limited.nextPollMs).toBeGreaterThanOrEqual(29_000);

    const calls = h.calls.length;
    h.advance(10_000);
    await h.controller.getState();
    expect((await refused(h.controller.start())).status).toBe(429);
    expect(h.calls.length).toBe(calls); // nothing sent while limited

    h.advance(21_000);
    const recovered = await h.controller.getState();
    expect(recovered.error).toBeNull();
    expect(recovered.stale).toBe(false);
  });

  it("expired token: shows an unauthorized error with a fix, keeps last known state as stale", async () => {
    const h = harness();
    await h.read();
    h.fault("ControlState", async () => respond(200, { data: null, errors: [{ message: "Not Authorized" }] }));
    const s = await h.read();
    expect(s.error?.kind).toBe("unauthorized");
    expect(s.error?.hint).toMatch(/CONTROL_RAILWAY_TOKEN/);
    expect(s.stale).toBe(true);
    expect(s.observation).not.toBeNull();
  });

  it("refuses to write when it can't read Railway first", async () => {
    const h = harness();
    h.fault("ControlState", async () => Promise.reject(new TypeError("fetch failed")));
    const err = await refused(h.controller.start());
    expect(err.status).toBe(503);
    expect(h.count("ControlStart")).toBe(0);
  });

  it("unknown status from Railway is an explicit error, not a guess", async () => {
    const h = harness();
    h.fault("ControlState", async () =>
      respond(200, { data: { serviceInstance: { serviceName: "s", source: null, domains: { serviceDomains: [] }, activeDeployments: [{ id: "x", status: "TELEPORTING", createdAt: "2026-11-07T10:00:00Z" }] }, deployments: { edges: [] } } }),
    );
    const s = await h.read();
    expect(s.error).toMatchObject({ kind: "invalid_response" });
    expect(s.error?.message).toMatch(/TELEPORTING/);
  });
});

describe("restart and reload mid-operation", () => {
  it("a page reload mid-start sees the same server-held operation", async () => {
    const h = harness();
    await h.controller.start();
    h.advance(1000);
    const reloaded = await h.read(); // a fresh browser asking for state
    expect(reloaded.view?.phase).toBe("starting");
    expect(reloaded.pending?.kind).toBe("start");
  });

  it("a server restart mid-start still shows 'starting' from Railway's own data", async () => {
    const h = harness();
    await h.controller.start();
    // New process: no memory of the pending op, same Railway.
    const { ContainerController } = await import("@/server/controller");
    const fresh = new ContainerController({ mode: "mock", target: { projectId: "p", environmentId: "e", serviceId: "s" }, transport: h.mock.transport, secrets: [], probe: null, now: () => Date.parse("2026-11-07T10:00:01Z"), log: () => {} });
    const s = await fresh.getState(0);
    expect(s.pending).toBeNull();
    expect(s.view).toMatchObject({ phase: "starting", start: { enabled: false } });
  });
});

describe("secrets", () => {
  it("the token never appears in state, errors or logs, even when Railway echoes it", async () => {
    const h = harness();
    await h.controller.start();
    h.fault("ControlState", async () => respond(200, { errors: [{ message: `Token ${TOKEN} is invalid` }] }));
    h.fault("ControlStop", async () => respond(200, { errors: [{ message: `bad ${TOKEN}` }] }));
    const s = await h.read();
    const stopErr = await h.controller.stop("00000000-0000-4000-8000-000000000000").catch((e: unknown) => e);
    const everything = JSON.stringify([s, await h.read(), stopErr instanceof ActionRefused ? stopErr.view : stopErr, h.logs]);
    expect(everything).not.toContain(TOKEN);
  });
});
