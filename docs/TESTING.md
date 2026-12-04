# Testing

## Three kinds of evidence

| Kind | What it proves | Status |
|---|---|---|
| **Local, simulated Railway** | The app's logic, UI and failure handling behave correctly against a mock that speaks the same GraphQL over the same transport | ✅ Recorded below |
| **Static verification against Railway's sources** | Every query and mutation is valid against Railway's own schema, the status enum matches, and token and rate-limit handling match the published docs | ✅ Recorded below, with dates |
| **Live Railway API and deployed app** | It actually works on Railway with a real token | ✅ **Run on 4 Dec 2026, twice** (before and after the final UI pass): Read, Stop, Start, Restart and signed-out checks, matched to Railway's dashboard by deployment ID (DEPLOY.md Part 8). Checks not observed live stay ⏳ in *Live evidence* below. |

## How to run

```bash
npm run check                   # typecheck → lint → unit/integration → build → client-bundle leak scan
npm run build && npm run e2e    # Playwright against `next start` (two mock servers: happy + lost-start)
CHROME_PATH=/path/to/chrome npm run e2e   # use an installed Chrome
npm run check:live-read         # READ-ONLY check against the real API (needs env vars; see DEPLOY.md Part 5)
```

Unit and integration tests drive the simulated Railway with a manual clock and per-operation fault injection (`tests/harness.ts`), so there are no sleeps and no timing races.

## Risk → test map

| # | Risk | Where | Test |
|---|---|---|---|
| 1 | Successful GraphQL response | `client.test.ts` | Data, plus all three documented rate-limit headers |
| 2 | HTTP 200 **with** `errors` | `client.test.ts` | Treated as failure, even with partial data |
| 3 | Unauthorized / expired token | `client.test.ts`, `controller.test.ts` | 401 and 200 + "Not Authorized" both become `unauthorized`; last state kept, marked stale, with a fix hint |
| 4 | Missing / malformed IDs | `routes.test.ts`, `config.test.ts` | 400 for bad bodies, non-UUID IDs and extra fields; config rejects non-UUID targets and unknown mock scenarios |
| 5 | Start accepted, activation delayed | `controller.test.ts` | *Running* only on SUCCESS; timeline INITIALIZING → DEPLOYING → SUCCESS |
| 6 | Stop accepted, not yet removed | `controller.test.ts`, `phase.test.ts` | *Stop requested* / *Removing* until REMOVED; owner decision only if still SUCCESS after 2 min |
| 7 | Duplicate clicks / competing requests | `controller.test.ts`, e2e | 3 concurrent starts → 1 mutation; a browser double-click → 1 POST; Enter and click on the unavailable button → 0 POSTs |
| 8 | Stale status after a newer action | `controller.test.ts`, `config.test.ts` | A read that began before the write can't resolve it; the client drops older `version`s |
| 9 | Rate limits | `client.test.ts`, `controller.test.ts` | Retry-After (seconds and date forms); no calls until reset; writes refused with 429; **polling sized from `X-RateLimit-Limit`** (Hobby 20s, Free 180s, low-remaining 120s / 10s) |
| 10 | Ambiguous write | `controller.test.ts`, `phase.test.ts`, e2e | See below |
| 11 | Deployment fails or crashes | `controller.test.ts`, `phase.test.ts` | FAILED → *Failed to start*; SUCCESS then CRASHED → *Crashed*; a newer failure doesn't hide an older active deployment |
| 12 | Refresh / navigation mid-operation | `controller.test.ts`, e2e | Reload keeps the server-held operation; restart falls back to Railway's data |
| 13 | Unauthorized mutation | `routes.test.ts`, e2e | No, forged or expired cookie → 401; cross-origin → 403 |
| 14 | Token never leaked | `client.test.ts`, `controller.test.ts`, `check-bundle-secrets.mjs`, read-check run | Redacted when echoed; absent from state, errors and logs; bundle scan (verified to fail on a planted leak); `check:live-read` output redacts it (verified against a local stand-in API that echoed it) |
| 15 | Labels match Railway data | `phase.test.ts`, `schema.test.ts` | All 13 `DeploymentStatus` values mapped; enum equals the schema's; unknown status → explicit error |
| 16 | Acting on stale data | `controller.test.ts`, e2e fixtures | After a failed read or during a rate limit, Start/Stop come back disabled with a reason and no owner decision is offered |
| 17 | `SUCCESS` while the container crash-loops | `phase.test.ts` | An instance in `RESTARTING`/`CRASHED`/`EXITED` → *Restarting* (amber), Stop still available |
| 18 | Login lockout / brute force | `routes.test.ts` | Per-client throttle (10/10 min) plus a global ceiling; one client's failures don't lock out another; tracked clients are bounded |
| 19 | Copied session cookie after sign-out | `routes.test.ts` | Sign-out revokes every session issued before it |
| 20 | Oversized or non-JSON bodies | `routes.test.ts`, e2e | 415 for non-JSON, 413 for declared or streamed bodies over 2 KB, 400 `invalid_request` for unknown shapes |
| 21 | Config details disclosed | `routes.test.ts` | Sign-in answers 503 with a generic message; the server log names the setting |
| 22 | The UI vocabulary drifts from the server contract | `presentation.test.ts` | Every phase has a tone and label; only *running* is green; freshness (Live/Stale/Paused/Offline/No data); every unavailable button has a visible reason |
| 23 | A hung request freezes the UI | `useControlState.ts` (**not automated**; reviewed, and the *Offline* rendering is in the d16 screenshot) | Polls give up after 15s (→ *Offline*), actions after 45s with an explicit message; nothing is resent |
| 24 | Missing security headers | e2e | CSP (`frame-ancestors 'none'`, `connect-src 'self'`), `X-Frame-Options: DENY`, `nosniff` on a production build; 405 on a wrong method |
| 25 | A signed-out cookie works again after a restart | `routes.test.ts`, real-process check below | Sessions are bound to the process: after a restart, signed-out and other earlier cookies are 401, and a new sign-in works. A cookie issued in the same millisecond as a sign-out is revoked; the retired `v1` format is refused. |
| 26 | Mock data presented as Railway data | `presentation.test.ts`, e2e | Mock mode is never **Live** and never green: it shows **Simulated**, "Last read from the Railway simulation" and "Simulated: responding" (no fake HTTP 200). Staleness and Offline still take priority. |
| 27 | "Allow actions again" hides the duplicate risk or resends | `phase.test.ts`, `controller.test.ts`, e2e | Every decision carries its risk text (all four cases); 20 min of polling after the decision → still 1 `serviceInstanceDeployV2`; only an explicit Start sends a 2nd; e2e: risk visible, 0 start POSTs from the decision, activity says "Nothing was resent" |
| 29 | Instance health lost between the API shape and the UI | `controller.test.ts` | With the `restarting` mock scenario, `instances { status }` parses to `["RUNNING"]` then `["RESTARTING"]`, and the phase becomes *restarting* with Stop available |
| 31 | An unconfirmed start shown as accepted | e2e (decision flow) | The pending card says "Sent, but Railway gave no clear answer" and never "Accepted by Railway" |
| 30 | The deployments list overstates what this app did | `presentation.test.ts` | Railway's list is shown newest first, unmodified; "Started from this app" only for IDs Railway returned to an accepted Start, never for an unconfirmed one |
| 28 | Activity says a write was sent when it wasn't | `controller.test.ts` | A stop refused because the deployment changed records no "Sent deploymentRemove"; the unconfirmed record says "may or may not have been applied" |

### Ambiguous writes (risk 10) in detail

| Scenario | Expected behaviour | Test |
|---|---|---|
| Timeout, but Railway applied it | The new deployment ID is found by reading and tracked; 1 mutation | `controller.test.ts` |
| Timeout, never applied | **Still blocked after an hour**; wording changes to "not confirmed"; never retried | `controller.test.ts`, `phase.test.ts` |
| Railway lists it 45s later | Adopted and tracked, no owner decision needed, no duplicate | `controller.test.ts` |
| Owner decision before 20s / for another operation | Refused (409) | `controller.test.ts` |
| Deployment appears between the owner's look and click | Decision refused (409); tracked instead | `controller.test.ts` |
| Appears *after* the owner allowed actions | Logged as a late arrival; Start blocked again from Railway's data | `controller.test.ts` |
| Unconfirmed stop | Blocked until the deployment is seen REMOVING; never resent | `controller.test.ts` |
| Accepted start never listed | Decision offered at 60s, not before; actions stay blocked | `phase.test.ts` |
| Whole flow in a browser | "Confirming" → (20s) → "Start not confirmed", still unavailable → **Allow actions again** → Start enabled, logged as *Owner decision* | e2e |

## Results: local, simulated Railway

Recorded 2026-11-07 (IST), Node 22.23.4, Next.js 16.4.5, Chrome for Testing 153.

| Gate | Before the excellence pass | Excellence pass (`b797a3b`) | Final pass |
|---|---|---|---|
| `npm run typecheck` | ✅ 0 errors | ✅ 0 errors | ✅ 0 errors (strict, `noUncheckedIndexedAccess`) |
| `npm run lint` | ✅ 0 problems | ✅ 0 problems | ✅ 0 problems (`--max-warnings=0`) |
| `npm test` | ✅ 104 passed, 7 files | ✅ 140 passed, 8 files | ✅ 146 passed (correctness pass); 152 after the workspace UI pass; **159 passed, 8 files** after the final UI refinement (operation-track tests added). No test removed. |
| `npm run build` | ✅ | ✅ | ✅ clean production build |
| `npm run check:bundle` | ✅ 39 files | ✅ 41 files | ✅ 41 files scanned, 7 forbidden strings absent |
| `npm run e2e` | ✅ 6 passed ×3 | ✅ 9 passed ×3 | ✅ **9 passed, three consecutive runs (27/27)**, with new assertions in 2 of them |
| Console errors across captured UI states | 0 of 13 | 0 of 26 | **0 of 38** (20 desktop, 18 phone) after the Railway-matched UI pass |

E2E covers:
- the login gate (401/403) and a wrong passphrase;
- start → active → stop (with Escape to cancel) → removed → start from the keyboard;
- a double-click sends one POST, and a reload mid-start keeps the state;
- the unavailable Start button is focusable, described and inert;
- no horizontal scroll at 360px;
- the status pulse stops under reduced motion, and animates without it, so the check isn't vacuous;
- the skip link comes first, and the lever has a visible focus ring;
- CSP and security headers, 405, 415, 413 and 400 `invalid_request`, and that none of those reached Railway;
- the unconfirmed-start decision flow.

### Visual QA

`docs/screenshots/simulated/` (the final UI), `docs/screenshots/before-refinement/` (the workspace UI before the final pass) and `docs/screenshots/previous/` (the card UI it replaced) are captured by a Playwright script against five mock servers (happy, fail, crash, restarting, lost-start), at 1280×860 and 390×844, at 2× scale.
- **Real flows:** login, loading, stopped, deploying, running, the confirm dialog, stopping, stopped after a stop, an activity row opened to its raw fields, failed, crashed, restarting (a crash-looping instance under `SUCCESS`), confirming, and not confirmed.
- **Network-intercepted fixtures:** unauthorized, rate-limited, Railway unreachable, no data, an empty service, and this app offline. Each fixture is a real `/api/state` response with one field changed, and it **mirrors the server contract** (`blockActions`). If a fixture showed an enabled Start that the server would never send, it would be a false screenshot.
- **Comparisons:** `before-refinement/compare-*.png` puts an earlier pair of designs side by side for the same state.

Issues found by looking, and fixed:
- two stacked amber callouts in the decision state;
- bold one-sentence callouts;
- the service name wrapping mid-word on phones;
- a settled lifecycle ending in a grey dot;
- the "before" UI offering Start while the token was rejected (see `before-refinement/compare-d11-unauthorized.png`).

Workspace UI pass, found by looking, and fixed:
- the inspector's label column wrapped "Last read from the Railway simulation" over three lines and broke the domain mid-word;
- the phone top bar took three rows;
- the read-error banner had no way to retry next to it.

**Railway-matched UI pass, found by looking, and fixed:**
- Inter's tabular figures spaced out hyphens, which are now limited to times and IDs;
- the refresh icon was squeezed to 8px;
- activity text didn't align between rows;
- **the card for an unconfirmed start said "Accepted by Railway"**. It now says "Sent, but Railway gave no clear answer" (e2e).

**Found by the restarting capture, and fixed:** the mock returned `instances` as plain strings, but Railway's schema (and the parser) uses `instances { status }` objects. The parser therefore dropped them, and the *Restarting* phase was never reachable end to end in mock mode. The mock now uses the schema's shape, and a controller test pins the whole path.

## Results: static verification against Railway's sources

Checked 2026-11-07. No live API call was involved.

| Claim | Source | Result |
|---|---|---|
| All four operations are valid; no deprecated fields | `railwayapp/cli` schema (CLI `5a07ac2`, 2026-11-06; schema refreshed `4a13c46`, 2026-09-28) | ✅ enforced in `schema.test.ts` |
| `serviceInstanceDeployV2(environmentId!, serviceId!, commitSha?) → String!` | same | ✅ |
| `deploymentRemove(id!) → Boolean!` | same | ✅ |
| `DeploymentStatus` = exactly the 13 values the app maps | same | ✅ |
| `railway down` uses `deploymentRemove` | CLI `src/commands/down.rs:100` | ✅ |
| CLI sends the same `serviceInstanceDeployV2` call | CLI `ServiceInstanceDeploy.graphql` (used by `functions new` and `push`) | ✅. *Earlier docs wrongly said `railway up`; corrected.* |
| Project token → `Project-Access-Token`; workspace → `Authorization: Bearer` | docs.railway.com/integrations/api | ✅ matches `transport.ts` |
| 100 requests/hour on Free, 1,000 on Hobby, 10 per second on Hobby; 429 + `Retry-After`; `X-RateLimit-Limit/Remaining/Reset` | same | ✅ handled. Reset's format isn't documented, so it's logged, not parsed |
| Active only after the healthcheck succeeds; healthcheck uses `PORT`; any 2xx | docs.railway.com/deployments/healthchecks, /reference | ✅ runbook sets `PORT` and `WHOAMI_PORT_NUMBER` to 8080 |
| Removed deployments go `Removing` → `Removed` | docs.railway.com/deployments/reference | ✅ |
| `deploymentStop` is documented ("Stop a running deployment") | docs.railway.com/integrations/api/manage-deployments | ✅. *Earlier docs said otherwise; corrected in ENGINEERING-DECISIONS.md.* |
| Dashboard "Completed" status has an API enum value | schema | ❌ none exists. How the API reports it is **unknown**; not expected with whoami |
| whoami v1.12.0: tag exists; listens on `":" + WHOAMI_PORT_NUMBER` (default 80, ignores `PORT`); `/health` returns 200 by default | traefik/whoami source at tag `v1.12.0` (commit `1ce75d0`) | ✅ from source. **Not run**: compiling third-party code was blocked by this workspace's safety policy |
| `traefik/whoami:v1.12.0` is published for linux/amd64 | whoami `.goreleaser.yml` at that tag: `dockers_v2` pushes `{{ .Tag }}` to `traefik/whoami` for amd64/arm64/armv7 | ✅ from release config. Docker Hub itself is unreachable from here (proxy 403). **You confirm it in Part 2.** |
| Railway's builder for new services is Railpack; Node version from `engines.node` | docs (Build configuration); Railpack source `9d1a4ea`, `core/providers/node/node.go` | ✅. `engines` pinned to `22.x`, since a `>=22` range resolves to the newest Node |
| Railpack installs dev dependencies for the build (`NPM_CONFIG_PRODUCTION=false`) and prunes only with `RAILPACK_PRUNE_DEPS` | Railpack Node docs | ✅. Both cases simulated below |
| `railway.json` (Config as Code) | docs (Config as Code): *"deprecated… New services cannot opt into Config as Code"*; hard cutoff 2026-12-01 | ⚠️ **Would have been ignored. Removed.** Healthcheck path and replicas are now set in service settings (DEPLOY.md Part 7). |
| Edge proxy overwrites `X-Forwarded-Host/Proto/For`, `X-Real-IP`; terminates TLS; healthcheck host `healthcheck.railway.app` | Railway reply on Central Station (proxy-trust thread) | ✅. The Origin check prefers `X-Forwarded-Host`; `/api/health` doesn't check the host |
| API page re-checked: endpoint, headers, limits (Free 100/h, Hobby 1,000/h + 10/s, Pro 10,000/h + 50/s), `RateLimit-Policy`, `X-RateLimit-*`, `Retry-After`, 429; retiring fields marked `@deprecated` | docs.railway.com/integrations/api, 2026-11-07 10:30 IST | ✅ unchanged since the morning check; CLI schema still `5a07ac2` |

## Clean-deploy simulation (local, 2026-11-07)

A fresh copy of exactly the committed files was built and run the way Railpack documents. This is local evidence, **not** a Railway deployment.

| Check | Result |
|---|---|
| Files in the clean copy | 73 (no `railway.json`; nothing ignored is needed) |
| `npm ci` with `NODE_ENV=production`, `NPM_CONFIG_PRODUCTION=false`, `CI=true` | ✅ 388 packages; dev dependencies present for the build |
| `npm run build` with **no app variables set** | ✅ exit 0. The build doesn't need secrets. |
| `npm start` with injected `PORT=8137`, `RAILWAY_ENVIRONMENT_ID`, `RAILWAY_PUBLIC_DOMAIN` | ✅ `✓ Ready`. Listening on `0.0.0.0:8137` (kernel socket table) |
| `/api/health` with `Host: healthcheck.railway.app` | ✅ 200 `{"ok":true}` |
| Signed out: `/` → `/login`; `/api/state` → 401; start POST → 401 | ✅ |
| Sign-in with an internal `Host` and `X-Forwarded-Host: <public domain>` | ✅ 200, cookie `HttpOnly; SameSite=Strict; Secure` (re-run for this pass in *Handoff verification* below, with the `__Host-` name) |
| Sign-in from another Origin | ✅ 403 |
| Signed in, Railway unreachable | ✅ typed `network` error, no crash, retry in 20s |
| Dummy token in state JSON, home HTML, login HTML, server log | ✅ 0 occurrences in each |
| `RAILWAY_MODE=mock` with `RAILWAY_ENVIRONMENT_ID` set | ✅ refused, with a configuration message |
| Dev dependencies pruned, then `npm start` | ✅ `/api/health` 200, `/login` 200 |
| `npm audit --omit=dev` | ✅ 0 vulnerabilities |
| `npm audit` (including dev) | ⚠️ 8 moderate, all `minimatch` via `eslint-config-next`'s lint plugins. Never executed at runtime. npm's fix is a downgrade to `eslint-config-next@15` (breaking), so not applied. |

## Final audit (2026-11-07): real issues only

| Issue | Severity | Fix | Proof |
|---|---|---|---|
| `acknowledge()` re-read Railway even during a 429 pause. The UI hides the button then, but a direct API call could trigger a read Railway had asked us not to make. | Low (guarantee gap) | Refuse with 429 while rate-limited, like `write()` | Assertion added to the existing 429 test in `controller.test.ts`. It fails on the old code and passes now. |
| The reachability probe never released the response body, which can hold a socket until GC; it runs every 30s while running | Low (resource) | `await res.body?.cancel()` in `runtime.ts` `httpProbe` | Code review; behaviour unchanged |
| `.env.example` omitted the `restarting` mock scenario, and didn't warn that `RAILWAY_GRAPHQL_URL` receives the token | Docs | Updated | — |
| DEPLOY.md Part 8 described elements from earlier layouts, and had no explicit acceptance criteria | Docs | B2/B3/C4/C7 match the current UI; Read/Start/Stop/Restart/No-leaks criteria added, all PENDING | — |

No other bugs were found in the GraphQL documents, lifecycle reconciliation, concurrency, session handling or routes. The judgement calls are listed in ERD "Open questions".

## Session restart check (real processes, production build, 2026-11-07)

Mock mode, `next start`, the same `SESSION_SECRET` across the restart; curl as two browsers, A and B.

| Step | Result |
|---|---|
| A signed in | `/api/state` 200 |
| A signs out | A 401, B 401 (sign-out ends every session) |
| Server killed and restarted | A **401**, B **401**. Before this fix, both would have been accepted again. |
| New sign-in | 200 |

## Handoff verification (local, 2026-11-07, commit `fa77c91`)

A fresh clone was installed and built the way Railpack documents, then started with Railway-style variables and a dummy token. This is local evidence, **not** a Railway deployment.

| Check | Result |
|---|---|
| Fresh clone: tracked files | 125 |
| `npm ci` (`NODE_ENV=production`, `NPM_CONFIG_PRODUCTION=false`, `CI=true`) | ✅ 388 packages |
| `next build` with no app secrets set | ✅ |
| `/api/health` with `Host: healthcheck.railway.app` | ✅ `{"ok":true}` |
| Headers on `/login`: CSP, HSTS, `X-Frame-Options: DENY`, `nosniff` | ✅ 4 of 4 |
| Signed out: `/api/state`, start POST | ✅ 401, 401 |
| Sign-in through an internal `Host` with `X-Forwarded-Host` | ✅ 200, `__Host-rc_session=<v2 token>; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200; Secure` |
| Sign-in from another Origin | ✅ 403 |
| Live mode, Railway unreachable from the sandbox | ✅ `mode: live`, typed `network` error, no crash; no "Simulated" label anywhere |
| Dummy token in the state JSON, login HTML, home HTML, server log | ✅ 0 in each |
| `RAILWAY_MODE=mock` with `RAILWAY_ENVIRONMENT_ID` set | ✅ refused: the page shows the generic message, the log names the cause |
| `npm audit --omit=dev` | ✅ 0 vulnerabilities |

## Live evidence (observed 4 Dec 2026; ⏳ = not observed live)

| Step (DEPLOY.md) | Observed at | Result / values |
|---|---|---|
| Part 5: read check: HTTP status, GraphQL errors | ⏳ as a script | `check:live-read` was not run. The deployed app's live reads worked: correct service and deployment, no GraphQL errors (DEPLOY.md Part 8) |
| Part 5: `x-ratelimit-limit` / `-remaining` / `-reset` values | ⏳ | Not observed live; the code follows Railway's documented headers |
| Part 5: `project`/`environment` names readable with a project token? | ✅ 4 Dec | Yes: the app shows `railway-control-test / production` using a project token |
| Part 7: app deployed, `/api/health` → `{"ok":true}` | ✅ 30 Nov, 4 Dec | `{"ok":true}` after every deploy |
| Part 8: A1–A3 unauthenticated access refused | ✅ 4 Dec | `/` redirects to sign-in; `GET /api/state` 401; `POST /api/container` 401 |
| Part 8: A4 cross-origin POST refused (403) | ⏳ | Not observable from a browser; covered by route tests |
| Part 8: B1–B3 live mode, correct service | ✅ 4 Dec | "Live" badge; target-api and its active deployment match Railway's dashboard |
| Part 8: B4 rate-limit headers logged | ⏳ | Railway's logs not inspected |
| Part 8: C1 project token can run `serviceInstanceDeployV2` | ✅ 4 Dec | Accepted; returned deployment `d50e8bcb`, later `007da5fe` |
| Part 8: C3 time from Requested to Active | ✅ 4 Dec | +30s and +20s (target built from GitHub source) |
| Part 8: C5 project token can run `deploymentRemove`; REMOVING → REMOVED observed | ✅ 4 Dec | Accepted; REMOVED after ~34s and ~35s |
| Part 8: C6 service still exists after Stop | ✅ 4 Dec | Railway: "There is no active deployment"; service and settings kept |
| Part 8: C7 second start gets a new deployment ID | ✅ 4 Dec | `0100b513` → `d50e8bcb`; `69bad460` → `007da5fe`; old IDs stay REMOVED |
| Part 8: D1–D2 no token in API responses or HTML | ✅ 4 Dec | None of: token, authorization, bearer, Project-Access |
| Part 8: D3 no token in Railway's logs | ⏳ | Railway's logs not inspected; the bundle scan and local log tests cover it |
