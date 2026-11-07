# UI design: the service workspace

This pass turned a centred status card into a workspace for one service. Every change below says what it makes simpler, clearer or safer. Nothing was added that the API doesn't back: no metrics, no logs, no navigation to places that don't exist.

The research behind this, including what I could not access, is in [RAILWAY-PRODUCT-STUDY.md](RAILWAY-PRODUCT-STUDY.md). Short version: I could read Railway's docs and changelog, but I could not see the dashboard or any of Railway's screenshots.

Screenshots:
- `docs/screenshots/current/`: 37 states, desktop (1280×860) and phone (390×844).
- `docs/screenshots/previous/`: the card design this replaced.
- `compare-*.png`: the two side by side.

All screenshots are mock mode.

## Layout

```
┌ top bar (sticky) ─ brand · project / (environment) / service ─────── freshness · sign out ┐
│ service header ─ icon · name · image · domain                         Open in Railway ↗ │
│ [error banner + Try again, only when a read failed]                                    │
│ ┌ state panel ──────────────────────────────┐ ┌ Details (sticky) ─────┐               │
│ │ pill · RAW STATUS                [ Start ] │ │ Deployment  ID ⧉ ...  │               │
│ │ Headline                         Refresh   │ │ Public URL  check     │               │
│ │ detail · why the button is/isn't available │ │ Service     IDs ⧉     │               │
│ │ [decision / notice]                        │ │ Data        last read │               │
│ │ Progress ●──●──◉──○                        │ └───────────────────────┘               │
│ │ Last action                                │                                         │
│ └────────────────────────────────────────────┘                                         │
│ ┌ Deployments: from Railway's last read ─────┐                                         │
│ └ Activity: recorded by this app ────────────┘                                         │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

Below 1000px, Details moves under Activity. Below 640px, the action goes full width under the headline and the progress track turns vertical.

## 1. The first five seconds

| Change | Why it's better |
|---|---|
| The action sits **beside** the state, top-right of the panel. It used to be below the headline and paragraph. | You see the state and what you can do about it in one look, without reading four lines first. |
| The panel's top edge is the only coloured element: green running, purple in flight, amber uncertain, red failed. | You know the state from across the room, and colour never competes with anything else. |
| Railway's raw enum (`SUCCESS`, `REMOVED`) has its own badge next to the human label. | "Running" is this app's interpretation, and the badge is Railway's fact. You can check one against the other. |
| The service header shows the name, image and public domain. The top bar shows project / *environment* / service, with the environment as a chip. | You know *which* service this is before you act. The environment chip is a guard against acting on the wrong one. |
| The freshness pill (Live / Simulated / Stale / Paused / Offline) is in a sticky top bar. | It stays visible while you scroll, so stale data is never unmarked. |

## 2. Start/Stop and confirmation

| Change | Why it's better |
|---|---|
| One primary lever, 40px tall (44px on phones). An unavailable lever is hatched, dashed and marked ⊘, and stays focusable. | Unavailable is distinct by shape, not just faded. The line under it always says why. |
| **The Stop dialog names the exact target:** Railway's status, the full deployment ID, the image, and when it was created. It used to show 8 characters of ID. | You confirm *this* deployment, not "the container". The server refuses if a different one is serving by the time the request arrives (409), so the dialog and the guarantee match. |
| "Keep running" has initial focus. Escape cancels. The destructive button is red and on the right. | The safe choice is the default. These are standard dialog conventions, kept. |
| A crashed deployment shows **Start again** plus **Remove crashed deployment**, next to the state. | Recovery sits where the failure is shown. Railway's docs describe an inline Restart on crashed deployments; ours is a remove-and-start, because restart isn't one of this app's two operations. |

## 3. Lifecycle and async feedback

| Change | Why it's better |
|---|---|
| The **Progress** track is horizontal on desktop: ✓ observed, a breathing ring for current, ✕ failed, a dashed circle for "not yet seen". It's vertical on phones. | You read progress left to right at a glance. Before, it was a tall list below the fold mid-deploy. |
| The first stage shows a clock time; later stages show `+3s` offsets. The current stage shows "for 4s". | You can tell how long things take without doing arithmetic. |
| The note "Times are when this app saw each stage" stays. | It's honest. Statuses that came and went between polls are not invented. |
| The deployment ID sits in the Progress header, with copy. | The track is visibly about one specific deployment. |
| The state panel shows "Waiting 12s" next to the reason. | An operation in progress never looks frozen. |

## 4. Deployment information and service identity

| Change | Why it's better |
|---|---|
| **New: the Deployments panel.** Railway's own deployment list, newest first, exactly as last read: raw status, copyable ID, instance statuses, and Railway's creation time. | Before, the page showed only this app's log. Now Railway's record sits beside it. The data was already in every read (`deployments(first: 10)`), so nothing new is fetched. |
| Two tags, both provable: **Shown above** (the deployment the headline is about) and **Started from this app** (Railway returned this ID to our Start). | They connect the two records without guessing. An unconfirmed start never claims a deployment (unit-tested). |
| The **Details** inspector groups Deployment, Public URL, Service (project, environment and service IDs, all copyable) and Data (last read, polling interval). | IDs are how you find the same thing in Railway's dashboard or API, so they're copyable, not hidden in tooltips. The polling interval is the server's own decision, shown as-is. |
| Every panel names its source: "From Railway's last read", "Recorded by this app", "From this app's server". In mock mode, "the Railway simulation". | You always know whether a fact came from Railway or from this app. |

## 5. Error recovery and uncertain writes

| Change | Why it's better |
|---|---|
| The read-error banner has a **Try again** button. It's omitted while rate-limited, because an extra read would only be refused. | Recovery sits next to the problem. |
| While reads fail: the pill says *Stale*, the status says "last known", and the lever says "Waiting for a successful read from Railway". (Unchanged from the previous pass; still the server's contract.) | You can't act on data the app no longer trusts. |
| The decision box is a numbered checklist: 1, check the deployments (in Railway, or **on this page**); 2, if nothing is there, allow actions again. Then the **Risk:** line. | The new Deployments panel makes step 1 possible without leaving the page. The risk is still stated every time. |

## 6. Activity and technical inspectability

| Change | Why it's better |
|---|---|
| Every activity row opens (native `<details>`, keyboard accessible) to its raw fields: ISO time, `action`, `outcome`, full deployment ID, and Railway's status. | You can match a row to Railway's records or to the server's `{"evt":"audit"}` log lines exactly. |
| Activity has an empty state: "Nothing yet. Every Start, Stop and decision is recorded here…" | The panel exists before anything happens, so its purpose is clear. |

## Design system

- **Tokens** (`globals.css`): dark surfaces, three text tiers, one purple accent, and five status colours with soft variants.
  - Radius is now 6 / 8 / 12, and content width is now 1180px.
  - The accent stays the only purple fill on the page. Purple elsewhere means "in flight", consistent with Railway's docs: *"Staged changes will appear as purple in the UI"*.
- **Primitives** (`components/ui`):
  - **New this pass:** `Section` (the titled, source-labelled card frame used by every panel) and `RawStatus` (Railway's enum, verbatim, toned).
  - **Kept:** `Button`, `StatusPill`, `Callout`, `CopyId`, `Time`.
- **Interaction details:**
  - hover on rows;
  - a rotating disclosure chevron;
  - the sticky top bar and sticky inspector;
  - the breathing "current" stage.
  - All motion stops under `prefers-reduced-motion`, which is tested.
- **Typography:** IBM Plex Sans and Mono are kept. Railway's own product typeface isn't documented in the sources I could read, and copying it isn't the goal. Plex's mono makes IDs and enums unambiguous.

## What I deliberately did not build

- **A project canvas, sidebar, tabs or a command palette.** They help you navigate many services; this app controls one.
- **Logs, metrics or a Variables view.** Not required, and placeholders would be fabricated.
- **Rollback, redeploy or abort.** Outside the two operations the brief asks for.
- **A light theme.** No requirement for one.

## Accessibility

- A skip link, native `<dialog>`, `aria-describedby` from the lever to its reason, and `aria-live` on the headline and freshness label.
- Each panel is labelled by its heading.
- Lists are named: "Deployments reported by Railway", "Activity", "Observed lifecycle of this deployment".
- Copy buttons name what they copy.
- Colour is never the only signal: every coloured element carries a word, an icon or a shape.
- 44px touch targets on phones, and no horizontal scroll at 360px (e2e).
