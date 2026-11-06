# Railway Control

Start and stop one container on Railway through its public GraphQL API, and see what Railway actually reports while it happens.

*An independent take-home for Railway's Senior Full-Stack Engineer (Product) role. Not an official Railway product; no Railway code, assets or branding are used.*

![Running state](docs/screenshots/04-running.png)

<sub>Screenshots are of the real UI running in **mock mode** (simulated Railway; labelled in the banner). Live-mode screenshots will be added after the deployed app is verified.</sub>

## What it does

- **Start container** calls `serviceInstanceDeployV2`, which deploys the service's pinned image and returns a deployment ID. The app tracks *that* deployment until Railway reports it Active, Failed or Crashed.
- **Stop container** calls `deploymentRemove` on the deployment you confirmed. Railway tears it down and reports Removed.
- **Stop is not delete.** The service, its variables, image and domain are untouched. Start brings up a fresh deployment of the same image.

The interface keeps three things apart: *Railway accepted the request*, *Railway reports the deployment active*, and *the public URL answers*. A mutation returning successfully is never shown as the container being up.

| | |
|---|---|
| ![Starting](docs/screenshots/03-starting.png) | ![Confirm stop](docs/screenshots/05-confirm.png) |
| ![Full cycle](docs/screenshots/07-stopped-after.png) | ![Failed](docs/screenshots/09-failed.png) |

## Quick start (local, mock mode)

```bash
npm install
cp .env.example .env.local     # then set:
#   RAILWAY_MODE=mock
#   OWNER_PASSPHRASE=<anything ≥ 12 chars>
#   SESSION_SECRET=<openssl rand -base64 48>
npm run dev
```

Mock mode simulates Railway in-process over the same GraphQL interface, so every layer except the HTTP call runs for real. Use `MOCK_SCENARIO=fail | crash | slow` to see failure paths. Mock mode refuses to start on Railway.

For live mode and deployment, follow **[docs/DEPLOY.md](docs/DEPLOY.md)**.

## Configuration

| Variable | Required | Purpose |
|---|---|---|
| `RAILWAY_MODE` | | `live` (default) or `mock` |
| `CONTROL_PROJECT_ID` / `CONTROL_ENVIRONMENT_ID` / `CONTROL_SERVICE_ID` | live | The one target service. Named `CONTROL_*` because Railway injects `RAILWAY_PROJECT_ID` and similar into every service. |
| `CONTROL_RAILWAY_TOKEN` | live | Project token for the target environment. Server-only. |
| `CONTROL_RAILWAY_TOKEN_KIND` | | `project` (default, `Project-Access-Token` header) or `workspace` (`Bearer`) |
| `OWNER_PASSPHRASE` | ✓ | Sign-in passphrase (≥ 12 chars) |
| `SESSION_SECRET` | ✓ | Cookie HMAC key (≥ 32 chars) |
| `RAILWAY_GRAPHQL_URL` | | Defaults to `https://backboard.railway.com/graphql/v2` |

## Architecture in one paragraph

The browser renders a `ControlState` it fetches from this app's server, and can ask for exactly two actions. The server holds the one stateful object, `ContainerController`. It shares one Railway read across all tabs, reads fresh before every write, allows one write at a time, never retries a write whose outcome is unknown (it reconciles by reading instead), and backs off on 429s. A pure function, `derivePhase`, turns Railway's statuses into what you see. Details: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

```
src/
  domain/      status.ts · phase.ts · rail.ts · types.ts     pure, no I/O
  server/      controller.ts · config.ts · session.ts · http.ts · command.ts · runtime.ts
    railway/   transport.ts · client.ts · operations.ts · mock.ts
  app/         page.tsx · login/ · api/{state,container,session,health}
  components/  ControlPanel · Rail · StopDialog · StatusGlyph · useControlState
tests/         87 unit/integration tests      e2e/  Playwright
schema/        Railway's GraphQL schema (validated against in tests)
```

## Requirements compliance

| Assignment requirement | How it's met | Evidence | Status |
|---|---|---|---|
| Spin **up** a container using the GQL API | `serviceInstanceDeployV2` on a pinned-image service | `operations.ts`, schema-validated in `schema.test.ts`; lifecycle in `controller.test.ts` | ✅ local · ⏳ live |
| Spin **down** a container using the GQL API | `deploymentRemove` on the active deployment | same | ✅ local · ⏳ live |
| Has a UI, not just a backend | One-screen control panel, rail timeline, confirm dialog | Screenshots above; 5 Playwright tests | ✅ |
| Deployed on Railway before the interview | `railway.json` (Railpack, healthcheck, 1 replica); runbook | `docs/DEPLOY.md` | ⏳ needs project and credentials |
| Code reviewable in the interview | Small layered app, docs, walkthrough plan | `docs/INTERVIEW-NOTES.md` | ✅ |

| Brief requirement | Evidence |
|---|---|
| Real states, not success-on-200 | `phase.test.ts` "a pending write can add caution but never invent state" |
| Token never exposed | `check:bundle` + redaction tests (`client.test.ts`, `controller.test.ts`) |
| Protected mutations + CSRF | `routes.test.ts` (401/403/400), e2e "is not usable without signing in" |
| Ambiguous writes not retried | `controller.test.ts` "ambiguous writes are reconciled by reading" |
| Rate limits respected | `controller.test.ts` 429 test; polling budget in ARCHITECTURE.md |
| Accessible and responsive | Native `<dialog>`, keyboard e2e, 360px no-overflow e2e, reduced-motion e2e, shape + color status glyphs |
| Typecheck, lint, test and build pass | `npm run check`. Results in [docs/TESTING.md](docs/TESTING.md) |

## Limitations

- **Single process.** Locking and pending state are in memory; `railway.json` pins one replica. Two replicas could race on simultaneous starts.
- **The audit trail is in memory** and is lost on restart. Railway's logs hold the durable `{"evt":"audit"}` lines.
- **Statuses shorter than a poll interval (3s) don't appear on the timeline.** This is stated under the timeline.
- **"Responding" means this server reached the URL**, not that it's reachable from every network.
- **No cancel for an in-progress build.**
- **Not yet verified against the live API:** whether a project token can run both mutations, and the real rate-limit headers. See docs/TESTING.md.

## Docs

[Engineering requirements](docs/ENGINEERING-REQUIREMENTS.md) · [Architecture](docs/ARCHITECTURE.md) · [Decisions](docs/DECISIONS.md) · [Testing](docs/TESTING.md) · [Deploy runbook](docs/DEPLOY.md) · [Interview notes](docs/INTERVIEW-NOTES.md)
