# Interview prep

These are honest answers. Where something isn't proven, I say so, and you should say so in the interview too.

## 5-minute demo (live, once DEPLOY.md Part 8 has passed)

1. **Sign in.** "Single owner. The Railway token never reaches the browser; `npm run check:bundle` proves it on every build."
2. **Stopped.**
   - Point to the breadcrumb (project / environment / service), so it's clear which thing is being controlled.
   - Point to the freshness pill: "Live, read 3s ago". (In mock mode it says **Simulated**: "Live" is reserved for real Railway reads.)
   - Point to the raw `REMOVED` enum shown next to the human label.
   - Point to the sentence under Start that names the image and says usage is billed.
3. **Start.**
   - The pill pulses. The Progress track fills in, left to right, with the statuses the app actually observed. The dashed *Active* stage is marked "not yet seen".
   - The Deployments panel shows Railway's own list, with the new row tagged *Started from this app*. Open an Activity row to show its raw fields: "this is how I'd match it to Railway's logs."
   - The button stays where it was but becomes unavailable, and the text underneath says why. "Waiting 12s" counts up.
4. **Reload mid-deploy.** The page shows the same state, because the state lives on the server.
5. **Running.** "Railway says SUCCESS. Separately, the public URL answers HTTP 200. Those are two different facts, so the page shows two different badges."
6. **Stop.** The dialog lists what is kept (the service, its variables and its domain) and how to undo. Then open the Railway dashboard: the service is still there, and the deployment shows Removed.
7. **Activity.** Sent → Accepted → Observed. This is an audit trail that separates what was intended from what was seen.
8. **Optional: the hard case.** Run `MOCK_SCENARIO=lost-start` locally and show *Start not confirmed* followed by the owner decision.

## 30-minute code walkthrough

| Min | File | Point |
|---|---|---|
| 3 | `docs/ENGINEERING-DECISIONS.md` #1–3 | Remove vs Stop, V2, the ambiguous-write rule |
| 3 | `server/railway/operations.ts` | Four fixed documents; parsers that refuse to guess |
| 3 | `server/railway/client.ts` | One typed error; **`ambiguous`** is the field that matters |
| 4 | `domain/phase.ts` | A pure function; pending can only add caution; `restarting` |
| 9 | `server/controller.ts` | Single-flight reads → write lock → fresh read → epoch → evidence → owner decision → late watch → `blockActions` |
| 3 | `components/useControlState.ts` | Deadlines, `isNewer`, no resends |
| 2 | `components/presentation.ts` + `ui/Button.tsx` | UI rules as pure functions; `aria-disabled` with a visible reason |
| 3 | `tests/controller.test.ts` | The ambiguous-write and stale-read tests |

## Hard questions, honest answers

**How is the frontend structured?**
- `useControlState` owns polling and actions.
- `presentation.ts` is pure and unit-tested. It decides labels, tones, freshness, and why a button is unavailable.
- Components compose five primitives (Button, StatusPill, Callout, CopyId, Time). There's no global store, because there is exactly one piece of shared state: the server's `ControlState`.
- `Time` uses one `useSyncExternalStore` clock, so only the time labels re-render each second.

**What's the state model?**
- The server holds the observation, the pending operation and the audit.
- `derivePhase` is a pure function that maps those to one of nine phases.
- The browser's own state is only "a request is in flight" and "the last action failed".

**What happens to an uncertain write?**
- It is never retried and never assumed to have failed.
- Start and Stop are blocked while the app looks for evidence: a new deployment ID, or the target going to REMOVING.
- After 20 seconds the wording changes and the owner is offered **Allow actions again**, with a **Risk** line: pressing Start again could create a second deployment, and allowing actions sends nothing. That decision is bound to the operation ID, re-checked against a fresh read, and logged, and the app keeps watching afterwards. The decision never calls Railway. Only a later, explicit Start does.
- One sentence: "Time changes the wording, never the conclusion."

**How do you prevent duplicate deployments?**
- One click sends at most one request. There's a synchronous guard in the hook, plus the server's write lock.
- The server never retries.
- It reads fresh before every write and refuses if something is already in progress.
- While a write is in doubt, it refuses new writes.
- **What it can't prevent:** an ambiguous write that Railway *did* apply, followed by the owner choosing "Allow actions again" before it shows up. The late-arrival watch makes that visible, but there is no idempotency key, so exactly-once is impossible. I don't claim it.

**What if two users click Start at the same moment?**
- On one replica, the write lock serialises them. The second request reads fresh, sees a deployment in progress, and gets 409 with the current state. The UI shows it, with no error toast storm.
- From the Railway dashboard at the same instant: the app's fresh read catches it if Railway has already listed it. Otherwise both deploy, and Railway's own one-deployment-per-service rule replaces the older one. The app follows the ID it was given and shows both in the activity list.

**What about multiple replicas?**
- Unsafe today, and documented. Each replica has its own lock and pending operation.
- The fix is a Postgres advisory lock around the fresh-read-then-write section, with the pending operation in a row.
- I wouldn't reach for Redis locks or a distributed-lock library first.

**What's the source of truth?**
- Railway. The app never shows Running or Stopped unless Railway reported it.
- Its own memory adds caution only: blocking, "requested", "not confirmed".
- When reads fail, the screen says **Stale** and "last known", and it blocks actions.

**How is the token secured?**
- It's a **project token** scoped to one environment of the *target* project, kept in the controller's Railway variables.
- It's only used in server modules marked `server-only`, and only sent as a header to `backboard.railway.com`.
- The bundle scan checks for the token value and the header name.
- It is never logged: errors carry Railway's message, never request headers.
- The browser holds an HMAC session cookie (`__Host-`, HttpOnly, SameSite=Strict). Mutations also need a same-origin Origin header.
- Sign-out revokes every session, and sessions are bound to the server process. A restart can't revive a signed-out cookie; the cost is signing in again after each deploy.

**Why not Temporal, queues or a database?**
- The hard problem is "did Railway apply it?". A workflow engine doesn't answer that without an idempotency key on Railway's side. It would retry *more* confidently, which is the opposite of what's needed.
- A database fixes restart amnesia and multi-replica locking. Both are real but documented limits for a single-owner tool on one replica.
- I'd add Postgres the day there's a second replica or a second user, not before.

**What about 100 services? 10,000?**
- **100:**
  - Keep a config allowlist and one controller per service ID.
  - Batch reads into one GraphQL query with aliases.
  - Move polling server-side to a single loop.
  - The rate budget is the constraint: on Pro (10,000/hour), 100 services at 20-second intervals is 18,000/hour. That's too much, so adaptive polling only ticks fast for services in transition.
- **10,000:**
  - Polling is dead. Use Railway's webhooks or subscriptions to receive events, and keep a reconciliation sweep as the safety net.
  - Postgres holds desired state, pending operations and audit, with a lease per service.
  - Workers are sharded by service, with writes rate-limited per workspace token.
  - The UI becomes a list with filters, and the single-service panel becomes the detail view.

**How would you monitor it?**
- The structured logs (`{"evt":...}`) already exist: audit, sign-in failures, rate-limit headers, config problems.
- Next I'd add:
  - alerts on `unconfirmed` writes, which should be rare;
  - an alert on `rate_limited`;
  - an alert when the time from Start to Active exceeds the p95;
  - a synthetic check that signs in and reads state every 5 minutes.
- Railway's log explorer and observability dashboard cover the rest.

**What would you do with another week?**
1. Run the live spike and record real responses as contract fixtures, so the mock is replaced by replays.
2. Persist the pending operation and audit, as a single SQLite or Postgres table.
3. A nonce-based CSP.
4. Show deployment logs for failed starts, using `deploymentLogs` streamed over SSE.
5. Ask Railway whether an idempotency key exists or is planned for deploy mutations.

**What did you deliberately not build?**
- Logs, metrics, multiple services, image choice, OAuth, cancel-build, a database, a light theme.
- Each would be easy to add, and none makes start/stop more trustworthy.

**What did you get wrong along the way?**
- The first version cleared unconfirmed starts after 30 seconds. That was the exact assumption the design was meant to avoid; the audit caught it.
- I misread the docs as saying `deploymentStop` was undocumented.
- I used `railway.json` to pin replicas, then found it deprecated and removed it.
- In this pass:
  - a single global login throttle that let anyone lock me out;
  - error messages that named missing environment variables;
  - stale data still offering Stop;
  - `SUCCESS` shown as Running while the instance crash-looped.
- In the final pass:
  - after a restart, a signed-out cookie worked again until it expired;
  - a sign-out didn't revoke a cookie issued in the same millisecond;
  - mock mode showed a green **Live** pill and "Responding (HTTP 200)" for a request it never made;
  - a refused stop (the deployment changed after you confirmed) was logged as "Sent deploymentRemove" although nothing was sent.
- All of these are fixed and covered by tests.

## Things to say plainly

- "Everything here is verified in mock mode. Live Railway behaviour is pending until I run DEPLOY.md Part 8 on a disposable project."
- "At most one app-initiated write per click. Not exactly-once."
- "One replica, by design. Here's what breaks with two."
