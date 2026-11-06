# Testing

## How to run

```bash
npm run check          # typecheck → lint → unit/integration → build → client-bundle leak scan
npm run build && npm run e2e   # Playwright against `next start` in mock mode
# Using an installed Chrome instead of `npx playwright install chromium`:
CHROME_PATH=/path/to/chrome npm run e2e
```

Tests are deterministic. Controller tests drive the simulated Railway with a manual clock and per-operation fault injection (`tests/harness.ts`), so there are no sleeps and no timing races.

## The boundary under test

Tests replace `Transport`, the one function that does `fetch`. Everything above it (the GraphQL client, parsers, coordinator, phase derivation and routes) runs unmodified. The GraphQL documents themselves are validated against Railway's real schema (`schema/railway.introspection.json`, vendored from `railwayapp/cli` at commit `5a07ac2`, 2026-11-06).

## Risk → test map

| # | Risk | Where | Test |
|---|---|---|---|
| 1 | Successful GraphQL response | `client.test.ts` | returns data and rate-limit headers |
| 2 | HTTP 200 **with** `errors` | `client.test.ts` | treats 200 + errors as failure, even with partial data |
| 3 | Unauthorized / expired token | `client.test.ts`, `controller.test.ts` | 401 and Railway's 200 + "Not Authorized" both → `unauthorized`; UI keeps last state, marked stale, with a fix hint |
| 4 | Missing / malformed IDs | `routes.test.ts`, `config.test.ts` | 400 for bad bodies, non-UUID deployment IDs and extra fields; config rejects non-UUID target IDs |
| 5 | Start accepted, activation delayed | `controller.test.ts` | *Running* appears only once Railway reports SUCCESS; timeline INITIALIZING → DEPLOYING → SUCCESS |
| 6 | Stop accepted, not yet removed | `controller.test.ts` | "Stop requested" / "Removing" until REMOVED is observed |
| 7 | Duplicate clicks / competing requests | `controller.test.ts`, e2e | 3 concurrent starts → 1 mutation; a browser double-click → 1 POST |
| 8 | Stale status after a newer action | `controller.test.ts`, `config.test.ts` | a read that began before the write returned cannot resolve it; the client drops older `version`s |
| 9 | Rate limits and Retry-After | `client.test.ts`, `controller.test.ts` | seconds and HTTP-date forms; no upstream calls until reset; writes refused with 429; recovers after |
| 10 | Timeout / ambiguous write | `controller.test.ts` | applied-but-timed-out → found by reading and tracked; not applied → blocks for 30s then clears; **exactly one** mutation in both |
| 11 | Deployment fails or crashes | `controller.test.ts`, `phase.test.ts` | FAILED → *Failed to start*; SUCCESS then CRASHED → *Crashed*; a newer failure doesn't hide an older active deployment |
| 12 | Refresh / navigation mid-operation | `controller.test.ts`, e2e | reload keeps the server-held operation; a server restart still shows *starting* from Railway's data |
| 13 | Unauthorized mutation on the route | `routes.test.ts`, e2e | no cookie, forged cookie, expired cookie → 401; cross-origin → 403 |
| 14 | Token never in bundle or errors | `client.test.ts`, `controller.test.ts`, `check-bundle-secrets.mjs` | redacted when Railway echoes it; absent from state, errors and logs; bundle scan for 7 server-only strings (verified to fail on a planted leak) |
| 15 | Labels match Railway data | `phase.test.ts`, `schema.test.ts` | every `DeploymentStatus` mapped; enum list equals the schema's; unknown status → explicit error, not a guess |

## Results

Recorded 2026-11-07, Node 22.23.4, Next.js 16.4.5.

| Gate | Result |
|---|---|
| `npm run typecheck` | ✅ 0 errors (strict, `noUncheckedIndexedAccess`) |
| `npm run lint` | ✅ 0 problems (`--max-warnings=0`) |
| `npm test` | ✅ **87 passed**, 6 files, ~1.6s |
| `npm run build` | ✅ production build |
| `npm run check:bundle` | ✅ 39 files scanned, 7 forbidden strings absent. Negative test: a planted `Project-Access-Token` string → exit 1 |
| `npm run e2e` | ✅ **5 passed**, ×3 consecutive runs (15/15), ~38s each, Chrome 153 |
| Browser console during full lifecycle | ✅ 0 errors |

E2E covers: the login gate, the wrong-passphrase message, the full start → active → stop (with Escape-to-cancel) → removed → start-from-keyboard cycle, double-click, reload mid-start, no horizontal scroll at 360px, and the spinner animation disabled under `prefers-reduced-motion`.

## Not yet verified (needs the live Railway project)

These are the checklist in `docs/DEPLOY.md` §7. Until they're run, every claim about real Railway behaviour rests on the schema and docs, not on observation.

| Item | Status |
|---|---|
| A project token can read `serviceInstance` / `deployments` and run both mutations | ⏳ pending |
| `serviceInstanceDeployV2` on an image service walks to SUCCESS | ⏳ pending |
| `deploymentRemove` walks REMOVING → REMOVED and leaves the service intact | ⏳ pending |
| Real `X-RateLimit-*` header values | ⏳ pending |
| Whether Railway returns 401 or 200 + "Not Authorized" for a bad token (both are handled) | ⏳ pending |
| Deployed app: protected, no token leak, start → stop → start | ⏳ pending |

Record each with the time observed.
