# Interview notes

## 5-minute demo

1. **Sign-in page.** "Single owner. The Railway token never leaves the server."
2. **Stopped state.** Point at the header path (project / environment / service), the raw `REMOVED` enum beside the human label, and the billing note under Start.
3. **Start.** Narrate the rail: *Requested* is Railway accepting the mutation; each later station is a status we actually read. Point out the dashed *Active* labelled "expected".
4. **Reload mid-deploy.** Same state, because it lives on the server.
5. **Running.** Railway says SUCCESS, and separately the public URL answers HTTP 200. Those are two different facts.
6. **Stop.** The dialog says exactly what is and isn't deleted. Open the Railway dashboard: the service is still there and the deployment shows Removed.
7. **Activity.** Sent → Accepted → Observed: the audit trail of intent vs. outcome.

## 30-minute code walkthrough (in this order)

| Min | File | The point to make |
|---|---|---|
| 3 | `docs/ENGINEERING-REQUIREMENTS.md` §3 | Why Remove and not Stop; why V2 |
| 3 | `server/railway/operations.ts` | Four fixed documents; parsers that refuse to guess |
| 4 | `server/railway/client.ts` | Every failure → one typed error; **`ambiguous`** is the key field |
| 4 | `domain/phase.ts` | One pure function turns Railway's data into the UI; pending can only add caution |
| 10 | `server/controller.ts` | Coalesced reads → write lock → fresh read before write → epoch-guarded reconciliation → 429 backoff |
| 3 | `components/useControlState.ts` | setTimeout chain, visibility pause, `isNewer`, synchronous double-click guard |
| 3 | `tests/controller.test.ts` | The ambiguous-write and stale-read tests |

## Study these before the interview

- [ ] Explain the write epoch in one sentence: *"A read that started before the write returned can't know about the write, so it isn't allowed to resolve it."*
- [ ] Why `unconfirmed` start reconciliation compares deployment **IDs** (known before vs. after), not timestamps: no clock skew between us and Railway.
- [ ] Why the stop request carries a deployment ID (the stale-confirmation case).
- [ ] What happens on a 429 in a read vs. a write.
- [ ] What `activeDeployments` adds over `deployments(first: 10)`.
- [ ] The two-replica race, and the fix you'd choose.
- [ ] Why `CONTROL_*` and not `RAILWAY_PROJECT_ID` (Railway injects those into every service).
- [ ] Railway's documented lifecycle: Initializing → Building → Deploying → Active, then Removing → Removed.

## Likely questions, honest answers

**Why not `deploymentStop`?** It isn't on the public docs page I could read, and reports say the status stays `SUCCESS` with only a flag flipping. I wanted a stop whose result I can observe. I'd happily switch if it has a clear stopped state and a documented resume, because keeping the deployment would make restarts faster.

**Is it safe with two instances?** No, and `railway.json` pins one replica. The read-before-write check catches most conflicts, including ones started from the dashboard, but two simultaneous starts on two replicas could both pass. I'd use a Postgres advisory lock, not a distributed-lock library.

**Why poll instead of the `deployment` subscription?** Rate budget and correctness. A server-side websocket per deployment, fanned out to browsers, is more moving parts for a minute-long transition. I'd revisit it for logs, where latency matters.

**How do you know `SUCCESS` means it works?** On its own, it doesn't. The target has a healthcheck path, so `SUCCESS` means Railway's check passed. The app also probes the public URL and shows that result separately.

**What if Railway adds a status?** Parsing fails loudly with the unknown value named, and the schema test fails on the next schema refresh. That's deliberate: showing a wrong state is worse than showing an error.

**What did you leave out on purpose?** Logs, metrics, multiple services, image choice, OAuth, and cancelling a build. None of them makes start/stop more trustworthy.

**What would you do differently with more time?** Run the live spike before writing the parsers, so the fixtures come from real responses. Add a contract test that replays recorded Railway responses.

## Extending it responsibly

1. **Multiple services.** Keep an allowlist in config, keyed per service, with one controller each. Don't accept IDs from the client.
2. **Logs.** Use the `deploymentLogs` subscription server-side, streamed with SSE and bounded.
3. **Multi-user.** Railway OAuth, per-user tokens encrypted at rest, and the audit trail moved to Postgres.
4. **Durable coordination.** Postgres for pending ops and audit, plus an advisory lock. Then multiple replicas become safe.
5. **Cancel a stuck build.** `deploymentCancel` with the same ambiguous-write handling.
