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

- [ ] The unconfirmed-write rule in one sentence: *"It resolves on evidence from Railway or an explicit owner decision, never on a timer."* Then walk `resolvePending`, `acknowledge` and `checkLateWatch` in `controller.ts`, and `DECISION_AFTER_MS` in `phase.ts`.
- [ ] Why `acknowledge` re-reads Railway first and requires the operation ID.
- [ ] How `pollInterval()` uses `X-RateLimit-Limit`.
- [ ] The three corrections made during the final audit (30-second clear, the `railway up` claim, the `deploymentStop` docs) and how each was caught. Owning these is a strength.

- [ ] Explain the write epoch in one sentence: *"A read that started before the write returned can't know about the write, so it isn't allowed to resolve it."*
- [ ] Why `unconfirmed` start reconciliation compares deployment **IDs** (known before vs. after), not timestamps: no clock skew between us and Railway.
- [ ] Why the stop request carries a deployment ID (the stale-confirmation case).
- [ ] What happens on a 429 in a read vs. a write.
- [ ] What `activeDeployments` adds over `deployments(first: 10)`.
- [ ] The two-replica race, and the fix you'd choose.
- [ ] Why `CONTROL_*` and not `RAILWAY_PROJECT_ID` (Railway injects those into every service).
- [ ] Railway's documented lifecycle: Initializing → Building → Deploying → Active, then Removing → Removed.

## Likely questions, honest answers

**Why not `deploymentStop`?** It's documented ("Stop a running deployment"), and I first misread the docs as saying it wasn't. I still chose Remove for three reasons. First, Remove has an observable end state (`Removing` → `Removed`), while Stop only flips a `deploymentStopped` boolean. Second, `railway down` uses Remove. Third, resuming a stopped deployment isn't documented. If Stop turns out to have a clear state and resume path, it would make restarts faster, and it's a fair alternative.

**What happens if a start times out?** It's never retried and never assumed to have failed. The app blocks actions and reads Railway for a deployment ID that wasn't there before. After 20 seconds with nothing, it says plainly that this doesn't prove failure, and offers *me* the decision, with a link to check the dashboard. Even then it re-reads first, applies only to that exact operation, and keeps watching afterwards. Time changes the wording, never the conclusion.

**Why does the disabled button stay focusable?** It uses `aria-disabled` rather than `disabled`, so keyboard and screen-reader users can reach it and hear *why* it's unavailable through `aria-describedby`. Clicks and Enter are ignored. Visually it's hatched and outlined with a ⊘ mark, so it doesn't rely on opacity.

**What if they're on the Free plan?** The at-rest poll interval is computed from the `X-RateLimit-Limit` header, which gives 3 minutes on Free (100/hour) and 20 seconds on Hobby.

**Is it safe with two instances?** No, and the service runs one replica (Railway's default, which the runbook has you confirm). I originally pinned that in `railway.json`, then found Railway deprecated it: new services can't opt in. I removed it rather than leave config that looks enforced but isn't. The read-before-write check catches most conflicts, including ones started from the dashboard, but two simultaneous starts on two replicas could both pass. I'd use a Postgres advisory lock, not a distributed-lock library.

**Why poll instead of the `deployment` subscription?** Rate budget and correctness. A server-side websocket per deployment, fanned out to browsers, is more moving parts for a minute-long transition. I'd revisit it for logs, where latency matters.

**How do you know `SUCCESS` means it works?** On its own, it doesn't. The target has a healthcheck path, so `SUCCESS` means Railway's check passed. The app also probes the public URL and shows that result separately.

**What if Railway adds a status?** Parsing fails loudly with the unknown value named, and the schema test fails on the next schema refresh. That's deliberate: showing a wrong state is worse than showing an error.

**What did you leave out on purpose?** Logs, metrics, multiple services, image choice, OAuth, and cancelling a build. None of them makes start/stop more trustworthy.

**What would you do differently with more time?** Run the live spike before writing the parsers, so the fixtures come from real responses. Add a contract test that replays recorded Railway responses. And audit my own timeouts earlier: the first version cleared unconfirmed starts after 30 seconds, which was exactly the assumption the design was meant to avoid.

## Extending it responsibly

1. **Multiple services.** Keep an allowlist in config, keyed per service, with one controller each. Don't accept IDs from the client.
2. **Logs.** Use the `deploymentLogs` subscription server-side, streamed with SSE and bounded.
3. **Multi-user.** Railway OAuth, per-user tokens encrypted at rest, and the audit trail moved to Postgres.
4. **Durable coordination.** Postgres for pending ops and audit, plus an advisory lock. Then multiple replicas become safe.
5. **Cancel a stuck build.** `deploymentCancel` with the same ambiguous-write handling.
