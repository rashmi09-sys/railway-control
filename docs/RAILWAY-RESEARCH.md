# What Railway's sources say, and what it means for this app

Research done 2026-11-07. Every claim links to its source. Where a source was silent, that's stated rather than filled in.

**Limitations:**
- I couldn't load railway.com or the logged-in dashboard in a browser from my workspace; the network proxy refused them. Page text was read with a fetch tool.
- I couldn't inspect any official dashboard screenshot visually.
- The dashboard changelogs describe layout changes in words, not visual specifics.
- So **no visual detail below is copied from Railway's UI**. The visual direction comes from the assignment brief (dark charcoal, restrained purple), plus the few verified facts listed.

## 1. The role and how the work is judged

[Job description](https://railway.com/careers/full-stack):
- The work spans "the dashboard UI to workflows that coordinate microservices using Temporal".
- It covers "interactivity-rich systems" that fetch, mutate and render data, and "TypeScript and GraphQL APIs with strong data-modeling guarantees".
- The review is 30 minutes of code walkthrough plus extension, and 15 minutes on technology and product thinking. It assesses "How you break down a problem and how you present a solution."

**Implications:**
- The code has to be readable top to bottom in 30 minutes.
- The GraphQL contract must be explicit and validated.
- The interesting engineering is the asynchronous lifecycle, not the page chrome.

## 2. How Railway works (culture → engineering habits)

| Source | Verified point | Implication here |
|---|---|---|
| [How We Work (2021)](https://blog.railway.com/p/how-we-work) | "Any feature of consequence should have an ERD." | Keep `ENGINEERING-REQUIREMENTS.md` current; record decisions in writing |
| [Vol. II (2023)](https://blog.railway.com/p/how-we-work-volume-ii) | Single DRIs; "We write everything down so we have a forced, infinite, indexable history"; craft means "above reasonable expectations" | Decisions doc with alternatives; an activity log the next engineer can read |
| [Vol. III (2024)](https://blog.railway.com/p/how-we-work-volume-iii) | Ship a v0, then expand; "strong run-books and rotational knowledge transfer to mitigate bus factor" | A runbook (DEPLOY.md) is part of the product. Prefer a solid v0 over breadth. |
| [Vol. IV (2025)](https://blog.railway.com/p/how-we-work-volume-iv) | "Focus on the core, fulfill users needs, build the aha moment, leave everything else"; "just stop polishing stuff" | Resist feature creep. The "aha" is *pressing Start and trusting what you see*. |
| [Product Engineering spotlight (2024)](https://blog.railway.com/p/team-spotlight-product-engineering) | "making complex systems simple to use"; "first-time user experiences and 'a-ha!' moments"; "take an idea to production" | First five seconds matter: what is this, is it running, what can I do |

## 3. Product decisions Railway made, and why

**[Observability (2023)](https://blog.railway.com/p/launch-week-01-observability)**
- Railway chose ClickHouse rather than "get into the business of building a database".
- It kept dual writes as a rollback path.
- It treated stale reads (replicas missing "the latest few seconds of data") as "a dealbreaker", and accepted slower writes (`insert_distributed_sync`) to fix them.

*Implication:* freshness is a correctness property, not a nicety. The app must say how current its data is, and must never present stale data as current.

**[Changesets (2023)](https://blog.railway.com/p/launch-week-01-changesets)**
- The aim was to "hide the complexity from view while making the benefits clear".
- It chose a simple ordering model (Postgres serial IDs) over a Git-like graph, for performance.
- It rejected generality needed by "0.01% of use cases".

*Implication:* pick the simplest model that is correct. A monotonic `version` per server process, rather than vector clocks, is the same instinct.

**[Nixpacks](https://github.com/railwayapp/nixpacks)**
- It's now "in maintenance mode", with Railpack recommended. That matches what Railway's [build docs](https://docs.railway.com/builds/build-configuration) say today.

*Implication:* history versus current practice. The app deploys with Railpack, not Nixpacks.

**[Config as Code → Infrastructure as Code](https://docs.railway.com/config-as-code)**
- `railway.json` is deprecated: "New services cannot opt into Config as Code", with a hard cutoff on 2026-12-01.
- [IaC](https://docs.railway.com/infrastructure-as-code) is applied by the CLI (`railway config apply`), not on deploy.

*Implication:* this app relies on two explicit dashboard settings, not on a deprecated file.

## 4. Platform behaviour the app depends on

| Fact | Source | Used for |
|---|---|---|
| A service is "a deployment target"; a deployment is the "built and deliverable unit of a service" | [The basics](https://docs.railway.com/overview/the-basics), [Services](https://docs.railway.com/services) | Vocabulary in the UI: *service*, *deployment*, not "container instance" |
| One deploy per service by default; the old one is removed after the new one deploys, with configurable **overlap** and a **SIGTERM → draining → SIGKILL** teardown | [Deployment teardown](https://docs.railway.com/deployments/deployment-teardown) | *Removing* may legitimately take a while; the copy explains it. Starting while another deployment serves is "replacing", not "starting". |
| Removed deployments go `Removing` → `Removed`; Active only "when the healthcheck succeeds"; healthcheck uses `PORT` | [Deployment reference](https://docs.railway.com/deployments/reference), [Healthchecks](https://docs.railway.com/deployments/healthchecks) | Stop's observable end state; why the target sets `PORT` |
| Remove "will remove the deployment and stop any further project usage" | [Deployment actions](https://docs.railway.com/deployments/deployment-actions) | Stop = `deploymentRemove`; the service survives |
| Staged changes "show as purple" and are applied with **Deploy** | [Staged changes](https://docs.railway.com/deployments/staged-changes) | Purple marks *pending / requested* state here too; Railway uses it the same way |
| A **Diagnose** option sits "next to a failed deploy" | [Changelog 2026-03-20](https://railway.com/changelog/2026-03-20-new-dashboard-layout) | The failure state leads straight to the service in Railway, with the deployment ID to hand |
| The left sidebar holds navigation; the top bar holds "the activity feed, notifications" | [Changelog 2026-03-06](https://railway.com/changelog/2026-03-06-domains-ui-layout) | An activity log is a familiar Railway pattern. No sidebar here: one service doesn't need navigation. |
| The site's theme colour is `#13111C` (purple-tinted near-black) | railway.com markup | Base surface hue. A fact about the marketing site, not a claim about the dashboard. |
| Endpoint, `Project-Access-Token` vs `Bearer`, 100/1,000/10,000 requests/hour, `X-RateLimit-*`, `Retry-After`, 429, `@deprecated` for retiring fields | [Public API](https://docs.railway.com/integrations/api) | Transport, adaptive polling, schema test |
| Edge overwrites `X-Forwarded-Host/Proto/For`, `X-Real-IP`; healthcheck host `healthcheck.railway.app` | [Railway reply on Central Station](https://station.railway.com/questions/supported-proxy-trust-configuration-for-198549e9) | Origin check and per-client login throttling can trust these headers behind Railway's edge |
| `Deployment.instances[].status`: `RUNNING`, `RESTARTING`, `CRASHED`, `EXITED`, … | Schema (CLI `5a07ac2`) | A deployment can be `SUCCESS` while its container restarts. Don't call that healthy. |
| `Deployment.diagnosis` is an untyped scalar with no description; no mutation triggers it | Schema | **Not used.** Undocumented shape; it would be guesswork. |
| No per-deployment dashboard URL in the schema; CLI logs links have the shape `…/project/{id}/service/{id}?…` | Schema; CLI `src/commands/up.rs` | Link to the **service**; show a copyable deployment ID rather than invent a URL |

## 5. Railway's philosophy, in the terms you asked about

- **Reducing friction:** a few decisions made for you. Nixpacks/Railpack infer the build; templates deploy "in one click". → The app has one primary action per state, and no configuration in the UI.
- **Complex infrastructure as intuitive interactions:** staged changes turn infrastructure edits into a reviewable diff, with a purple "pending" signal. → Requested, in progress and settled are visually distinct, and pending reads as purple.
- **Async and distributed state:** Railway accepted slower writes rather than stale reads. → Never present a pending request as a settled state. Show data age. Reconcile from reads, never retries.
- **GraphQL contracts:** additive evolution, `@deprecated` for retirement. → Validate documents against the schema in CI, reject deprecated fields, and fail loudly on unknown enum values.
- **Visibility:** environment-wide logs, drill-down from service to deployment. → Every failure state names the deployment and points to where its logs are.
- **Ownership and written reasoning:** ERDs, DRIs, runbooks. → Decisions, architecture, runbook and interview prep stay in the repo and match the code.
- **Scope discipline:** "leave everything else". → No canvas, no metrics, no logs viewer, no multi-service. Each would dilute the one thing being shown.
