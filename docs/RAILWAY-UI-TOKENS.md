# Railway dashboard: measured design values

I measured these in the owner's signed-in Railway dashboard on 2026-11-07, read-only. They are computed styles from the live DOM (Chrome, 1440×687), not guesses. I opened three pages: the Projects list, a project canvas, and a service's Deployments panel. The account has no active deployment, so the colours of the ACTIVE / FAILED badges were not observed. They are derived from Railway's own `.dark` palette variables, as noted in the tables.

## Palette (`.dark` CSS variables and computed colours)

| Role | Value | Where measured |
|---|---|---|
| Page background | `#13111C` (`--background: hsl(250 24% 9%)`) | `body`, sidebar `aside`, main panel |
| Secondary background | `hsl(250 21% 11%)` | `--secondaryBg` |
| Service node / side panel | `#181622` | canvas node, service panel |
| Card / row / secondary button | `#211F2D` | deployment row inner card, "Add" button |
| Project card | `#1C1A28` | Projects grid |
| Border | `#33323E` | node, rows, buttons, inputs |
| Frame border | `rgba(255,255,255,.12)` | main bordered panel |
| Text primary | `#FFFFFF` | titles, names |
| Text secondary | `#A1A0AB` | nav labels, "Service is offline", search |
| Text muted | `#878593` | inactive tabs, timestamps, empty-state text, badge text. *This app uses `#918f9d` instead, to meet WCAG AA (4.5:1) on raised rows; the REMOVED badge uses `#A1A0AB`.* |
| Text dim | `#545260` | meta row ("Service offline", region) |
| Primary button | `#853BCE` bg and border, white text | "+ New" |
| Accent text | `#BF93EC`, 700 | "Deploy the repo …" link |
| Selected node border | `#6E31AA` | selected service on canvas |
| Active nav item | `rgba(255,255,255,.06)`, radius 8 | sidebar |
| Warning banner | bg `#1D180C`, title `#EAC153` 20px/600, body `#A1A0AB` | "Limited Access" |
| Error chip | text `#B62D2B`, bg `#221111`, border `#4F1817`, radius 6 | "Trial expired" |
| Online dot | `#42946E`, 6px | project card |
| Canvas grid | 24×24 pattern, 1px dot `var(--gray-400)` = `hsl(246 7% 45%)` | project canvas |
| Green scale | 100 `hsl(152 26% 11%)`, 600 `hsl(152 38% 60%)` | `--green-*` (for ACTIVE, derived) |
| Red scale | 100 `hsl(1 45% 12%)`, 600 `hsl(1 62% 60%)` | `--red-*` (for FAILED/CRASHED, derived) |
| Yellow scale | 100 `hsl(44 40% 10%)`, 600 `hsl(44 78% 62%)` | `--yellow-*` |
| Purple ("pink") scale | 100 `hsl(270 40% 16%)`, 600 `hsl(270 70% 65%)` | `--pink-*` (for in-progress, derived) |

## Typography

| Element | Value |
|---|---|
| Family | `Inter, -apple-system, system-ui, "Segoe UI", sans-serif`; code `ui-monospace` |
| Body | 16px / 26px, 400 |
| Page title ("Projects") | 28px / 38.5px, 400 |
| Service panel title | 24px / 33px, 600 |
| Node name | 16px / 24px, 600 |
| Tabs | 16px / 26px; active `#FFF` with a 1px white underline (12px below); inactive `#878593` |
| Nav, buttons, row title | 14px / 20px |
| Status badge | 12px / 18px, 500, uppercase, padding 4px 8px, radius 6 (REMOVED: text `#878593` on `#33323E`) |
| Meta | 14px / 20px `#545260` |

## Geometry

| Element | Value |
|---|---|
| Top header | 56px tall, transparent on `#13111C` |
| Main frame | starts 56px from the top, 1px `rgba(255,255,255,.12)` border, radius 8 |
| Page padding (Projects) | 48px 64px |
| Service node | 288×144, padding 24, radius 12, border `#33323E` |
| Service panel | slides in from the right, 24px below the frame top, radius 12 top-left, border `#33323E`, padding 32px 48px |
| Deployment row | 1px `#33323E` frame (radius 6) around a 4px-inset `#211F2D` card (radius 6, padding 16px 12px). "View logs" appears on hover, plus a ⋮ menu |
| Empty state | 1px **dashed** `#33323E`, radius 6, padding 16px 24px, `#878593` 14px centred |
| Buttons | radius 6, padding 6px 12px, 34px tall; secondary `#211F2D` + `#33323E` border; ghost transparent + border |

## What this app takes from it, and what it doesn't

- **Takes:** every value above, the canvas-node + side-panel layout, tabs, the row anatomy, badges, banners, and the dashed empty state.
- **Does not take:** Railway's logo, wordmark, avatars or exact copy. The app keeps its own mark and says it's an independent take-home. Tabs are only ones that work here (Deployments, Activity, Details). There are no placeholder Variables/Metrics/Settings tabs.
