# Engineering decisions

Thirteen decisions that shaped the app. Each one covers the problem, the constraints, the options, the choice, the cost, how it can still go wrong, and what I'd do at a larger scale. Corrections made along the way are kept in the text. They show how the app was checked.

Shorthand used below: **ambiguous write** means a mutation that got no clear answer (a timeout, a dropped connection, or a 5xx after sending). It may or may not have reached Railway.

---

## 1. Stop means `deploymentRemove`

**Problem.** "Spin down a container" has several possible meanings on Railway. I needed one with an end state the app can observe.

**Constraints.**
- Railway's resources must be preserved: the service, its variables and its domain.
- The end state has to show up in the API, so the UI can say "Stopped" from evidence.

**Options.**
| Option | What it does | Why it lost (or won) |
|---|---|---|
| `deploymentRemove(id)` | The deployment goes `REMOVING` → `REMOVED` | **Chosen.** Observable end state. Same call as `railway down` (`src/commands/down.rs`). |
| `deploymentStop(id)` | Sets a `deploymentStopped` boolean | No status of its own (it reportedly stays `SUCCESS`), and no documented resume path. |
| `numReplicas: 0` | Scale to zero | Changes service config. Not a documented stop. |
| `sleepApplication` | Serverless sleep | Wakes up on traffic, so it isn't a stop. |
| `serviceDelete` | Deletes the service | Destructive. |

**Trade-off.** Every Start is a fresh deployment. That is slower than resuming would be, if resuming existed.

**Failure modes.** Remove on the wrong deployment is prevented by sending the confirmed `deploymentId` (see #6). A Remove that was sent but never confirmed is handled as an ambiguous write (see #3).

**At scale.** No change. If Railway documented a stop/resume pair with observable states, I'd measure restart time and switch only if it were materially faster.

*Correction kept on record:* an earlier draft said `deploymentStop` wasn't documented. It is, on the Manage Deployments page.

## 2. Start means `serviceInstanceDeployV2`, and the app tracks the ID it returns

**Problem.** "Is it up yet?" is only answerable if the app knows *which* deployment it started.

**Options.**
- **V2 (chosen).** Returns the new deployment ID, so the app follows that exact deployment.
- **V1.** Returns `Boolean`, which would leave the app guessing that the newest deployment is ours.
- **`deploymentRedeploy`** on the last removed deployment. It depends on history retention and `canRedeploy`.

**Failure modes.**
- **Someone else deploys at the same moment.** The tracked ID keeps the headline about *our* deployment, and the other one shows in the activity list.
- **V2 never answers.** That case is covered by #3.

## 3. An ambiguous write is resolved by evidence or by the owner, never by a timer

**Problem.** A timed-out `serviceInstanceDeployV2` may already have created a deployment.
- **Retrying** can create two.
- **Calling it failed** after N seconds is a guess: Railway might list the deployment at second N+1.

**Constraints.**
- No idempotency key is documented for these mutations, so exactly-once is not available. The app does not claim it.
- The owner must never be stuck forever.

**Options.**
- (a) Retry with backoff. Rejected: risks duplicate deployments.
- (b) Auto-clear after a timeout. *An earlier version cleared after 30 seconds. The turn-3 audit caught it and removed it.*
- (c) Block until there is evidence, and hand the decision to a human once waiting stops being informative. **Chosen.**
- (d) A durable workflow engine (Temporal) that retries an idempotent activity. That doesn't help without an idempotency key on Railway's side.

**How (c) works.**
1. The write is recorded as `unconfirmed`, and Start and Stop are blocked.
2. Each later read looks for **evidence**: a deployment ID absent from the pre-write snapshot, or the stop target entering `REMOVING`. IDs are compared rather than timestamps, so clock skew doesn't matter.
3. A **write epoch** prevents reads that began before the write returned from resolving it.
4. After 20 seconds (unconfirmed), 60 seconds (accepted start not yet listed) or 120 seconds (accepted stop not removing), the *wording* changes. The owner is told plainly that this doesn't prove failure, and is offered **Allow actions again**. Next to the button, a **Risk** line states what could still happen. For a start: "pressing Start again could create a second one". For both kinds: "allowing actions sends nothing to Railway". The risk text is part of `PhaseView.acknowledge`, so it can't be offered without it.
5. That decision:
   - is bound to the operation ID it was shown for;
   - is refused with a 409 if a fresh read now finds evidence;
   - is logged.
6. A **late-arrival watch** continues afterwards. If the deployment shows up, the log says so, and actions block again, because Railway now reports work in progress.

**What "Allow actions again" does.** It only clears the pending operation in memory and logs the decision. It never calls Railway. A second mutation is sent only when the owner then presses Start or Stop, which is a new, explicit write with its own fresh read first. A test pins this: 20 minutes of polling after the decision still shows exactly one `serviceInstanceDeployV2`.

**Guarantee, stated honestly.** At most one *app-initiated* write per click. The app also won't send a second write while it is unsure about the first. It cannot guarantee the first write ran exactly once.

**Failure modes.**
- **Restart while unconfirmed.** The pending operation is in memory, so it is lost. The UI then shows whatever Railway reports, including the deployment if it was created.
- **Wrong deployment adopted.** The evidence heuristic can adopt a deployment someone else created in the same window. This is acceptable for a single-owner tool, and the activity log makes it visible.

**At scale.**
- Persist pending operations (Postgres) so a restart doesn't forget them.
- Ask Railway for an idempotency key on deploy mutations. That is the real fix.

## 4. State lives on the server; the browser renders it

**Problem.** Several tabs, reloads and devices must agree on what is happening.

**Chosen approach.** The browser renders `ControlState`. Its only state of its own is "a request is on the wire" and "the last action failed". `derivePhase(observation, pending, now)` is a pure function in `src/domain/phase.ts`. Pure presentation rules (labels, tones, freshness, the reason under the buttons) live in `src/components/presentation.ts`, outside React, and are unit-tested.

**Trade-off.** The UI waits one round trip (about 150ms) before reacting. That is invisible next to a deployment that takes a minute.

**Rejected.** Optimistic UI. It would show "Running" before Railway does, which is the one thing this tool must never do.

## 5. Bounded, shared, rate-limit-aware polling

**Constraints.** Railway documents these limits, and answers with 429 plus `Retry-After` when they're exceeded:

| Plan | Per hour | Per second |
|---|---|---|
| Free | 100 | – |
| Hobby | 1,000 | 10 |
| Pro | 10,000 | 50 |

**Chosen approach.**
- One shared upstream read every 2.5 seconds at most, coalesced across tabs (single-flight).
- Every 3 seconds during a transition.
- At rest, the interval is sized from the `X-RateLimit-Limit` header Railway actually returns, capped at 20% of the hourly budget. That works out to 20 seconds on Hobby and 3 minutes on Free.
- Polling stops while the tab is hidden, and stops completely until `Retry-After` after a 429.
- Every browser request has a deadline: 15 seconds for a poll, 45 seconds for an action. A hung request can't freeze the UI.

**Rejected.** GraphQL subscriptions. They'd need a long-lived server websocket per deployment plus a fan-out channel to browsers, for a transition that lasts about a minute.

**At scale.** See INTERVIEW-PREP, "100 services / 10,000 services".

## 6. A narrow, fixed command surface

`POST /api/container` accepts exactly one of three bodies:
- `{action:"start"}`
- `{action:"stop", deploymentId:<uuid>}`
- `{action:"acknowledge", operationId:<uuid>}`

Requests must be JSON (otherwise 415), at most 2 KB (otherwise 413), and contain no extra keys (otherwise 400 `invalid_request`). Project, environment and service IDs come only from server config. There is no GraphQL proxy, so a stolen session can start or stop one container and nothing else.

`stop` carries the deployment ID the user confirmed. If a different deployment is serving by the time it arrives, the server refuses with 409 `conflict` rather than stop something the user didn't see.

## 7. Single-owner authentication

**Chosen approach.**
- A passphrase is exchanged for an HMAC-signed, expiring session cookie: `__Host-` prefix, HttpOnly, Secure, SameSite=Strict, 12-hour lifetime.
- The passphrase is compared in constant time.
- Mutations also require a same-origin `Origin` header.

**Hardening added in this pass.**
- **Sign-out revokes every session.** It records a not-before time, so a copied cookie stops working. The check is inclusive: a cookie issued in the same millisecond as the sign-out is revoked too.
- **Sessions are bound to the server process.** The cookie signature covers a random epoch chosen at startup and never sent to the browser. *An earlier version of this pass kept revocations in memory only, so after a restart a signed-out cookie worked again until it expired.* Now a restart invalidates every earlier cookie, so revocation can't be forgotten in a way that matters.
- **Per-client login throttle.** 10 failures per 10 minutes per client, plus a global ceiling of 100. Previously a single global counter let one attacker lock the owner out. Client identity is `X-Real-IP`, which Railway's edge overwrites, and memory is bounded at 10,000 clients.
- **Misconfiguration messages are generic** in the browser and specific in the server log. Before, they named the missing variables to anyone.

**Rejected.**
- Railway OAuth: right for multi-tenant, too much surface for one owner.
- An auth provider or user table: there is no requirement for one.

**Options for durable sign-out.**
- **Process-bound sessions (chosen).** A restart signs everyone out. No storage, no new dependency, and nothing that a restart can lose.
- **A revocation file on disk.** Railway's filesystem is ephemeral without a volume, so it would need a volume. It's more moving parts, and a subtle failure mode if the volume is missing.
- **A database or Redis session store.** No other requirement justifies one.
- **Rotate `SESSION_SECRET` on every sign-out.** This needs the app to write its own Railway variables.

**Trade-off.** The owner signs in again after every deploy, restart or crash recovery. For a single-owner control panel, that is a small cost for revocation that can't be undone.

**Failure modes.** With two replicas, a cookie from one would fail on the other. That is one more reason the app runs one replica (see Limitations in ARCHITECTURE.md). Rotating `SESSION_SECRET` still revokes everything.

## 8. Mock mode speaks GraphQL over the same transport

`RAILWAY_MODE=mock` swaps only the transport. The client, parsers, controller and UI are the real ones. The mock scenarios are `happy`, `fail`, `crash`, `slow`, `lost-start` and `late-start`.

Mock mode is labelled on every screen. It is **refused at startup when `RAILWAY_ENVIRONMENT_ID` is set**, so it can't run on Railway.

**Trade-off.** The mock's realism is limited by what I know of Railway's behaviour. A live read check (`npm run check:live-read`) and the DEPLOY.md Part 8 checkpoints close that gap. Neither has run yet.

## 9. When reads fail or are paused, actions are blocked *(new in this pass)*

**Problem.** If the last read failed, or Railway rate-limited the app, the screen shows the last good state. Offering Stop on stale data invites acting on something that may no longer be true.

**Chosen approach.**
- The server's snapshot applies `blockActions` whenever `lastError` is set or a rate limit is active. Start and Stop come back disabled with a reason, and acknowledge is withdrawn.
- The top bar marks the state as **Stale**, **Paused** or **Offline**, along with the time of the last successful read.
- The status row says **last known**.

**Trade-off.** One failed read briefly disables the buttons. That costs the owner a few seconds at most, and the server re-checks before every write anyway.

## 10. Instance health refines `SUCCESS` *(new in this pass)*

**Problem.** A deployment can be `SUCCESS` while its container is crash-looping. Showing "Running" there is a fabricated status.

**Chosen approach.**
- Read `Deployment.instances { status }`, using the `DeploymentInstanceStatus` enum in Railway's schema.
- `RESTARTING`, `CRASHED` or `EXITED` on a serving deployment produces a **Restarting** phase, in amber. Stop stays available.

**Rejected.** `Deployment.diagnosis`. It is an untyped scalar, so parsing it would mean guessing.

**Unverified.** How `instances` behaves live. It is in the schema; it has not been observed on a real deployment.

## 11. A small, hand-built design system, dark only *(new in this pass)*

**Problem.** The earlier UI was one large component with ad-hoc styles. Every new state meant more special-case CSS.

**Chosen approach.**
- Tokens in `globals.css`: surfaces, borders, text tiers, one restrained purple accent, and status colours with soft variants. Contrast was checked: body text and the accent button pass AA, and control borders reach 3.3:1.
- Five primitives in `src/components/ui`: `Button` (with `unavailable`/`busy`), `StatusPill`, `Callout`, `CopyId`, and `Time` (one shared clock, so only the time labels re-render each second).
- Control components compose these primitives.
- Exactly one place carries colour weight: the state panel.

**Rejected.**
- Tailwind or a component kit: more dependency than UI.
- A light theme: there is no requirement, and it doubles the visual QA.
- A tooltip library: every disabled button is already explained in visible text.

**Trade-off.** CSS Modules mean about 1,000 lines of CSS across files. Each file still reads top to bottom.

**Workspace pass.** The single card became a workspace:
- the state and its action side by side;
- a horizontal progress track;
- Railway's own deployment list;
- inspectable activity rows;
- a sticky details inspector.

Two primitives were added: `Section`, the source-labelled panel frame, and `RawStatus`. The single card was rejected because it put the action four lines below the state and hid Railway's deployment record. A canvas, sidebar and tabs were rejected because there is one service and nothing to navigate. The full rationale per change is in [UI-DESIGN.md](UI-DESIGN.md).

**Railway-matched pass.** At the owner's request, the visual language now follows Railway's dashboard. The values were measured read-only from computed styles in the owner's signed-in dashboard ([RAILWAY-UI-TOKENS.md](RAILWAY-UI-TOKENS.md)):
- palette;
- Inter;
- 24px dot-grid canvas, node and side panel;
- tabs, rows, badges and banners.

The app keeps its own mark and the "not official" footer, and adds no non-functional navigation. Behaviour, tests and server contracts are unchanged.

## 12. Mock mode never claims Railway as its source *(new in the final pass)*

**Problem.** In mock mode, the freshness pill said **Live** in green, the details said "Last read from Railway", and the URL badge said "Responding (HTTP 200)", but no request was ever made. The amber banner said the opposite, so the page contradicted itself.

**Chosen approach.**
- "Live" is reserved for a fresh read from the real API. In mock mode the pill says **Simulated**, in grey, never green.
- Source labels name **the Railway simulation**: the details row, the "not listed yet" text, the activity subtitle and the loading text.
- The URL badge reads **Simulated: responding**, with no HTTP status, because no request was made.
- The server tells the page about mock mode before any state loads, so the loading screen shows the banner too.

**Trade-off kept on purpose.** Headlines and activity sentences ("Railway reports SUCCESS") use the same wording in both modes. Mock mode exists to exercise the exact copy the live app will show; a separate mock vocabulary would test text that never ships. The banner, the Simulated pill and the source labels identify the source on every screen.

## 13. Security headers, with an honest CSP

**Chosen approach.**
- **In production:** a CSP with `default-src 'self'`, `connect-src 'self'` and `frame-ancestors 'none'`, plus HSTS.
- **Always:** `X-Frame-Options: DENY`, `nosniff`, a strict Referrer-Policy, COOP and a Permissions-Policy.

**Trade-off.** `script-src` keeps `'unsafe-inline'`, because Next's App Router inlines bootstrap scripts. Nonces would require dynamic rendering plus middleware on every page. The surrounding controls reduce the risk:
- There is no third-party script.
- No user-controlled HTML is ever rendered.
- `connect-src 'self'` stops exfiltration by fetch.

**At scale.** Nonce-based CSP through middleware once there is any user-generated content.

---

## Deliberately left out

These are all reasonable features, but none of them makes start/stop more trustworthy:
- logs and metrics;
- multiple services and image selection;
- a database, a queue, Temporal or websockets;
- Railway OAuth;
- cancelling a build;
- infrastructure-as-code (`.railway/railway.ts`);
- a light theme.
