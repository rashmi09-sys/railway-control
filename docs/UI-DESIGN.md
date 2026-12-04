# UI design

The interface follows the visual language of Railway's own dashboard, measured from the live product. The owner's signed-in dashboard was inspected read-only on 2026-11-07, and every colour, size and spacing value came from computed styles. The values are in [RAILWAY-UI-TOKENS.md](RAILWAY-UI-TOKENS.md).

It is a companion, not a clone:
- its own mark;
- no Railway logo or wordmark;
- a footer that says it isn't an official Railway product;
- only tabs that work here.

Screenshots:
- `docs/screenshots/live/`: the deployed app on real Railway (4 Dec 2026).
- `docs/screenshots/simulated/`: every state of the final UI in mock mode, desktop 1440×900 at 2×.
- `docs/screenshots/before-refinement/`: 38 states of the design before the final UI pass, desktop and phone.
- `docs/screenshots/previous/`: the design this replaced.
- `before-refinement/compare-*.png`: an earlier pair of designs side by side.

## Layout, as in Railway's project view

```
header (56px): mark · project / environment / service ............ Simulated · read 3s ago | Sign out
┌ frame: 1px white/12%, radius 8, 24px dot grid ───────────────────────────────────────────────┐
│                         ┌ service panel (#181622, radius 12 top-left) ─────────────────────┐ │
│   ┌ node (288×144) ┐    │ ⬡ hello-container                               [↻] [ Stop ]     │ │
│   │ ⬡ hello-cont…  │    │   ● Running                                                      │ │
│   │ ● Running      │    │   You'll confirm before anything is removed.                     │ │
│   └────────────────┘    │ Deployments   Activity 3   Details                               │ │
│                         │ ─────────────────────────────────────────────────────────────── │ │
│                         │ 🌐 domain                                     ⬡ image            │ │
│                         │ ┌ SUCCESS  38c4baa3 ⧉ · 7s ago via this app ─────────────────┐  │ │
│                         │ │ ✓Requested ─ ✓Initializing ─ ✓Deploying ─ ✓Active          │  │ │
│                         │ └────────────────────────────────────────────────────────────┘  │ │
│                         │ History                                                         │ │
│                         │ ┌ REMOVED  f51864f8 ⧉ ............................. 24 h ago ┐  │ │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Canvas/panel split.** *Final UI (4 Dec 2026): the column is 264px and the node 120px tall, so the panel gets more room; the reasoning below is unchanged.* In the previous pass the canvas was a fixed 336px column: the 288px node plus 24px each side, or 280px below 1180px. The node sits at the top, beside the panel's header. The service panel takes all the remaining width, about 74% at 1280px, up from 64%.

Options I considered:
- **A resizable splitter.** Rejected: drag code plus keyboard handling, for one service nobody needs to resize around.
- **An adaptive percentage split.** Rejected: it still gives a near-empty canvas most of the screen on wide monitors.
- **Removing the canvas.** Rejected: the purple-bordered node is what says "this service is selected" in Railway's language.

Checked at 900, 1024, 1280 and 1600px wide (`d21`/`d22` screenshots), with no horizontal scroll.

Below 900px the canvas is hidden and the panel takes the full width. On phones, the action goes full width under the name and the stage track turns vertical.

## What changed from the previous design, and why

| Change | Why |
|---|---|
| **Railway's measured palette and type:** `#13111C` / `#181622` / `#211F2D`, border `#33323E`, text `#FFF` / `#A1A0AB` / `#878593`, purple `#853BCE`. Inter, with `ui-monospace` for IDs. | It feels like part of the product the owner already uses, not a separate app. |
| **Canvas node + side panel**, as in Railway's project view. The node is a visual summary, hidden from screen readers because the panel says the same. | It's the layout Railway users know: the selected service on the canvas, its details beside it. |
| **Much less text.** One status line, one short reason, and a detail sentence only for warning or error states. | The old design explained everything at once. |
| **The noise went behind tabs.** Activity and Details moved into tabs, and the "Last action" footer and the per-panel source captions were removed. | Each tab answers one question, and the Deployments tab answers the first one. |
| **Tabs: Deployments, Activity (with a count), Details.** They follow the ARIA tabs pattern, with arrow-key navigation (e2e). | Progressive disclosure, as in Railway's service view. There are no placeholder tabs. |
| **Deployment rows use Railway's anatomy:** a 1px frame around a 4px-inset card, an uppercase 12px badge in a tinted colour, and a monospace ID. | You can scan them the same way you scan Railway's Deployments list. |
| **The current deployment is a card with its stages inside.** History is listed below it. | The stages belong to the deployment they describe. |
| **Banners use Railway's style:** a tinted fill and a coloured title, like the "Limited Access" and "Trial expired" treatments. | Error, uncertainty and the owner decision look like Railway's own warnings. |
| **The empty state is a dashed box:** "There is no active deployment for this service." | This is Railway's own empty-state treatment. |
| **Railway's button sizes:** 34px tall, 14px text, radius 6. Primary is purple; secondary is `#211F2D` with a border. | Consistency with the dashboard. |

## What stayed (behaviour, not looks)

- Railway's raw status is the badge on the deployment card (`data-testid="raw-status"`). The human headline is the status line.
- **Unavailable buttons** stay hatched with ⊘, focusable, and described by the reason line.
- **Stop** still confirms in a dialog that names the exact deployment, with "Keep running" focused first.
- **The decision box** still states the risk and that allowing actions sends nothing.
  - *Fixed while checking screenshots:* the card for an unconfirmed start used to say "Accepted by Railway". It now says "Sent, but Railway gave no clear answer". Only an accepted start says "accepted" (e2e).
- **Mock mode** shows "Simulated", never "Live".
- **Stale data** shows "last known", and actions are blocked.
- **No horizontal scroll at 360px.** Reduced motion stops all animation. The skip link and focus rings are kept.

## Final UX check: the five questions, answered at a glance

| Question | Where the answer is |
|---|---|
| Which service is selected? | The purple-bordered node, top-left, beside a panel with the same name |
| Is it running? | The status dot and line under the name ("Running", "Initializing", "Start not confirmed") |
| What action is available? | The one primary button, top-right. When unavailable it's hatched, and the line under the status says why. |
| What is the deployment doing? | The current deployment card: Railway's raw status badge, and the stage track with timings |
| Where are history and errors? | The Activity tab (with a count) and the Details tab. Error and decision banners sit above every tab. |

The UI is frozen after this pass. The next step is live Railway deployment and validation (DEPLOY.md).

## Not built

- The left icon rail, the dropdowns on the breadcrumb, Variables/Metrics/Console/Settings tabs, "View logs", ⋮ menus, the Agent panel.
- They are all real Railway features, but here they'd lead nowhere.
