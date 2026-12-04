# Interview prep

Every claim below can be pointed to in the code. Where something isn't proven, say so. Live Railway validation ran on 4 Dec 2026 (DEPLOY.md Part 8, "Live run"); the cross-origin 403 was not observed live and rests on the route tests.

## Read these before the interview (in this order, about 45 minutes)

| File | Functions / symbols | Why |
|---|---|---|
| `src/server/controller.ts` | `write`, `start`, `stop` (with `precheck`), `acknowledge`, `resolvePending`, `checkLateWatch`, `snapshot` and `blockActions`, `pollInterval` | All coordination and every guarantee lives here |
| `src/server/railway/client.ts` | `execute`, `RailwayApiError.ambiguous`, `parseRetryAfter` | Where "did it happen?" is decided per failure type |
| `src/server/railway/operations.ts` | `STATE_QUERY`, `START_MUTATION`, `STOP_MUTATION`, `parseState` | The only four GraphQL documents the app can send |
| `src/domain/phase.ts` | `derivePhase`, `DECISION_AFTER_MS`, `RISK`, `UNHEALTHY_INSTANCE` | Pure state → screen; "pending can only add caution" |
| `src/server/session.ts`, `src/server/http.ts` | `createSessionToken`/`verifySessionToken` (process epoch), `revokeSessions`, `LoginThrottle`, `guardMutation`, `sameOrigin`, `readJsonBody` | The security boundary |
| `src/components/useControlState.ts` | the poll loop, `isNewer`, `act` | Deadlines, no resends, out-of-order responses dropped |
| `tests/controller.test.ts` | "ambiguous writes…", "429…", "allowing actions again never resends…" | The hard cases, tested |

## 30-minute walkthrough

| Min | Topic | Show | Say |
|---|---|---|---|
| 0–3 | **1. Problem and product** | The live app (or mock), Running state | "A mutation's answer says almost nothing about the container. The product is telling the owner the truth while it happens." |
| 3–7 | **2. Architecture** | ERD diagram; `runtime.ts` → `controller.ts` | One process, one stateful object. The browser renders `ControlState`. A `server-only` boundary, plus a bundle scan. |
| 7–11 | **3. GraphQL lifecycle** | `operations.ts`; `schema.test.ts` | Start = `serviceInstanceDeployV2` (returns the ID we track). Stop = `deploymentRemove` (same call as `railway down`). One read per poll includes `activeDeployments` and `instances { status }`. |
| 11–18 | **4. Uncertain writes** | `client.ts` `ambiguous`; `controller.write` → `resolvePending` → `acknowledge` → `checkLateWatch`; the decision screenshot | Never retried, never assumed failed. Resolved by evidence (a new ID, or `REMOVING`) using a write epoch. The owner decision sends nothing and states the duplicate risk. |
| 18–22 | **5. Security and reliability** | `session.ts`, `http.ts`, `next.config.ts`; `blockActions`; `pollInterval` | Token server-only. `__Host-` HttpOnly cookie bound to the process. Origin check. 2 KB JSON bodies. Login throttle. Stale data blocks actions. Polling sized to the rate limit, and 429 → stop until `Retry-After`. |
| 22–25 | **6. Testing** | `npm run check`; test names; e2e | Mock mode over the *same transport*. 159 unit/integration tests and 9 e2e. Schema validation against Railway's published schema. Live Read/Stop/Start/Restart verified on Railway (DEPLOY.md Part 8). |
| 25–28 | **7. Trade-offs** | ERD "What changes at scale" | One replica, in-memory state, no DB or queue, and why each was the right call *for this scope*. |
| 28–30 | **8. Another week** | — | The list below. |

## Hard questions, with answers from the code

**"Your Start timed out. What happens?"**
- `execute` throws `RailwayApiError` with `ambiguous: true` (timeout, network, 5xx or an unparseable body).
- `write` stores `pending = {state:"unconfirmed", knownIds}` and records it in Activity. Nothing is retried.
- Each later read whose epoch is at least the write's runs `resolvePending`. A deployment ID absent from `knownIds` is the evidence.
- After 20 seconds, `derivePhase` offers `acknowledge`, with `RISK.unconfirmedStart`.

**"Can a user create two deployments?"**
- Not by double-clicking: there's a synchronous guard in `act`, plus `writeLocked`.
- Not by two tabs: there's one controller, and the fresh read before every write returns 409 when Start isn't available.
- Yes in one case: the first Start *did* land, but Railway hadn't listed it yet, and the owner chose "Allow actions again" and pressed Start. That's why the decision box states the risk. `checkLateWatch` then records "Railway did receive a start".
- Exactly-once needs an idempotency key Railway doesn't document. I don't claim it.

**"Two replicas?"**
- Unsafe, and documented. `writeLocked` and `pending` are per process, and sessions are bound to a per-process epoch, so a cookie from replica A fails on B.
- The fix is Postgres: an advisory lock around fresh-read-then-write, plus a `pending_operations` row and an epoch row. That's ERD "What changes at scale".

**"What's the source of truth?"**
- Railway. `derivePhase` only produces *Running*/*Stopped* from Railway's status, and a pending write can only add caution (`phase.test.ts`).
- While reads fail, `snapshot` applies `blockActions`, and the UI says "last known".

**"How is the token protected?"**
- `config.ts` reads it; `transport.ts` sends it only as a header to the API URL.
- `client.ts` redacts it from any error text.
- `server-only` prevents client imports, and `check-bundle-secrets.mjs` scans the built JavaScript for the header name, API host, operation names and the token value.
- Logs carry Railway's message, never request headers.

**"Why not Temporal, a queue or a DB?"**
- The open question is "did Railway apply it?", and none of those answers it. Temporal would *retry* the activity, which is exactly the risk without an idempotency key.
- A DB solves restart amnesia and multi-replica locking, both documented limits for one owner on one replica.

**"Why polling, not subscriptions or webhooks?"**
- One service, transitions of about a minute, and a rate budget that `pollInterval` respects. 3s during transitions, about 20% of the hourly limit at rest, and paused on 429.
- At many services, I'd switch to events plus a reconciliation sweep.

**"What if Railway's response changes shape?"**
- The `parse*` functions throw `invalid_response` rather than guess, and the UI shows it.
- `schema.test.ts` validates every document against the vendored schema and fails on deprecated fields.
- `check:live-read` confirms it against the live API before any mutation.

**"How do you monitor it?"**
- Structured log lines: `{"evt":"audit"}` per action, plus `rate_limit_headers`, `rate_limit_low`, `read_failed` and `sign_in_failed`.
- I'd alert on `unconfirmed` writes and repeated `read_failed`, and add a synthetic sign-in-and-read every 5 minutes.

**"What did you get wrong along the way?"**
- An early version auto-cleared unconfirmed writes after 30 seconds, a timer posing as evidence.
- A global login lockout let anyone lock out the owner.
- Signed-out cookies came back after a restart.
- The mock sent `instances` in the wrong shape, so *Restarting* was unreachable.
- An unconfirmed start was labelled "Accepted by Railway".
- `acknowledge` could re-read Railway during a 429 pause (fixed in the final audit).
- Each was found by review or tests, fixed, and has a regression test.

## Weaknesses, said plainly

- **Live coverage is the happy path.** Read, Stop, Start and Restart ran live (DEPLOY.md Part 8). Not observed live: rate-limit headers, a cross-origin 403, Railway's logs, and any failure state (those are tested against the simulator).
- **One replica.** An unconfirmed write and the activity list are lost on restart, and a restart signs the owner out.
- **The CSP keeps `'unsafe-inline'` for scripts.** That's Next.js bootstrap. No user HTML is rendered, and `connect-src 'self'`.
- **A GraphQL error inside a 200 on a mutation is treated as a definite rejection.** It's an assumption: Railway doesn't document partial application.
- **The evidence heuristic can adopt a deployment someone else started in the same window.** The Activity tab makes it visible.
- **Short statuses can be missed between polls**, and the UI says so.

## With another week

1. Run the live validation, then replay recorded live responses as contract fixtures in place of hand-written mock behaviour.
2. Persist the pending operation, the audit and the session epoch in one small Postgres schema. That also unlocks a second replica, via an advisory lock.
3. Show failed-build logs (`deploymentLogs`) inline when a Start fails.
4. A nonce-based CSP via middleware.
5. Ask Railway whether an idempotency key exists or is planned for deploy mutations.
