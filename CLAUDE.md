# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev          # start Vite dev server (proxies /api/ to BRIDGE_API_URL)
npm run build        # tsc -b && vite build
npm run typecheck    # type-check without emitting
npm run lint         # eslint (zero warnings policy)
npm test             # vitest run (single pass)
npm run test:watch   # vitest in watch mode

# Run a single test file
npx vitest run src/test/formatUptime.test.ts
```

**Git hooks** (husky):
- Pre-commit: `lint-staged` — runs eslint + tsc on staged `.ts`/`.tsx` files
- Pre-push: `npm run typecheck` + `TZ=UTC npm test`

**CI** (`.github/workflows/ci.yml`): lint → typecheck → build → test → docker build + image size ≤ 100 MB.

## Architecture

This is a pure-frontend React 19 / TypeScript SPA built with Vite. There is no backend in this repo — all data comes from [`enphase-bridge`](https://github.com/thedandano/enphase-bridge), a separate Go daemon that exposes a REST API.

### Path alias

`@` resolves to `./src` (configured in `vite.config.ts` and `tsconfig.app.json`).

### API layer (`src/api/`)

- `client.ts` — `apiFetch<T>(path)`: thin fetch wrapper. Throws `ApiError` (with `.status` and `.code`) on non-2xx or network failure. All requests go to `/api/<path>` (nginx proxies these to `BRIDGE_API_URL` at runtime).
- `types.ts` — all shared TypeScript interfaces. **All timestamp fields are Unix epoch integers (`number`), never `Date` or string.** Keep this invariant.
- Individual modules (`energy.ts`, `health.ts`, `inverters.ts`, `tou.ts`, `time.ts`) each export one or two thin wrappers around `apiFetch`.

### Data-fetching pattern

Each component fetches its own data via `useAutoRefresh<T>(fetchFn)` from `src/hooks/useAutoRefresh.ts`:

- Base interval: 30 s; backs off exponentially up to 120 s on consecutive errors.
- Pauses while the browser tab is hidden; re-fetches and restarts the clock on tab visibility restore.
- Returns `{ data, error, secondsUntilRefresh, refetch }`; `refetch` backs the "Try again" buttons.

`useTimeRange` (`src/hooks/useTimeRange.ts`) manages the `today / 24h / 7d / 30d` window selector and computes `{ start, end, limit }` as Unix epoch bounds. The `'today'` range (midnight→now, limit 96) recomputes `start/end` on every render; the other ranges snapshot bounds at selection time.

`ChartPanel` owns the shared selected range plus day navigation for `today`. When viewing `today` or a previous day through the arrow controls, Energy Flow receives the real fetch `end` plus a separate `displayEnd` so it can render a full midnight-to-midnight x-axis without fetching future windows.

### Dashboard layout and display preferences

`App` renders `Header`, optional first-run banner, optional `FlowStrip`, `ChartPanel`, and optional `ArrayHealthPanel`.

`DisplayPrefsProvider` persists tablet mode and section visibility in `localStorage`. `SettingsPanel` can toggle:

- Flow Strip
- Energy Chart
- Inverter Performance
- Array Health
- Cost for selected range (the Cost Over Time panel)
- Billing year estimate (the True-up panel)
- Inverter Heatmap

`ChartPanel` renders, in order: range controls, the "Your bill" section (`BillSection`: Cost Over Time
first, then the Billing year estimate), Energy Flow paired beside Inverter Heatmap when both are visible,
Inverter Performance, then Array layout.

### Cost Over Time panel

`CostTimelinePanel` (first in the bill section) follows the top range selector and shows grid cost and credit across the
clock, stacked by TOU period (it reuses `TrueupChart`, `VerdictBlock`, and `PeriodGrid`).
Buckets are aligned to the local clock: hourly for today/24h, 6-hourly for 7d, daily for 30d.

It never derives per-kWh rates. `fetchCostTimeline` splits the range into slices at local month
starts and TOU schedule changes (the bridge ranks periods per month and per schedule), fetches one
`trueup/estimate` per slice, and shares each period's dollars across buckets by kWh share, so the
bars add up exactly to the bridge's totals. Windows are fetched with `formula_filter=current` to
match what the estimate prices. It refreshes every 15 minutes, since every estimate call writes a
row on the bridge. Its refetch deps use `displayEnd`, never the live `end`.

### True-up panel

The panel is titled "Billing year estimate" (Settings uses the same name) and has a
"What is this?" disclosure explaining true-up and peak/off-peak in plain words. The rate plan
shows as "Rate plan: <code>". Net cost on each period card is written "Owed $x" / "Credit $x" /
"Even" (`formatNetCost`), never parentheses or colour alone.

`TrueupPanel` keeps its own date pickers, independent of `ChartPanel`'s range selector.
The **End date is inclusive** — picking today counts today's data so far. Internally the
fetch range is half-open, so `doFetch` requests through midnight the day *after* End,
using the DST-safe `addDays` from `trueupBuckets.ts` (a plain `+86400` drifts off midnight
across a clock change).

While End is today or later, the panel refetches itself every 15 minutes (bridge data
lands in 15-minute windows, so refreshing faster just re-requests the same numbers) —
skipped while the tab is hidden, and stopped once End moves into the past. A background
refresh keeps showing the last estimate instead of blanking to a loading state.

The summary states the verdict in words — `CREDIT` / `OWED` / `BREAK EVEN` — with an
**unsigned** dollar amount, so the sign of `net_cost_usd` is never shown to the user
(negative means credit). A two-segment balance bar shows import cost vs export credit
proportionally.

`TrueupChart` has a three-item legend (Cost, Credit, Running balance). Bars stay stacked by TOU
period (opacity), and the custom tooltip lists each period's dollars under Cost and Credit.
It renders cost above the zero axis and credit below it (credits are negated
in `toBucketPoints`, same convention as `toDisplayData`), stacked by TOU period. Hue
encodes direction (import/export), opacity encodes period. A cumulative-net line on a
right-hand axis shows when the balance flips to credit.

The bridge has **no true-up time-series endpoint**, so `fetchTrueupSeries` issues one
`trueup/estimate` call per bucket. `chooseBucketSize` steps day → week → month with range
length, capped at `MAX_BUCKETS` (16) calls, fetched in batches of 4. Any bucket failing
rejects the whole series — the chart never renders with silent gaps. This runs on
explicit Fetch, date change, and the panel's own 15-minute timer described above — it is
separate from the dashboard's 30 s auto-refresh loop (`useAutoRefresh`).

### Flow strip and error text

Flow pipe labels say where the power goes ("0.84 kW to home", "1.42 kW to grid" / "from grid") and
carry the same text as an accessible name. The grid's daily line is unsigned with a direction
word, in the same units as the other nodes.

User-facing errors are plain sentences with the next step; the raw error goes to `console.warn`.
Panels that can re-run their fetch cheaply (Billing year estimate, Cost Over Time, Inverter
Performance, Inverter Heatmap) show a "Try again" button.

### Inverter diagnostics

Heatmap rows are sorted by **time of peak production** (earliest peak first), tie-broken by
peak magnitude then serial; all-zero inverters sort last.

`InverterDailyTotals` summarizes per-inverter performance for the selected time range, comparing each inverter to the period median. One baseline drives both the percent and the flag: rows below 85% of the median (`UNDERPERFORM_THRESHOLD`) get the ⚠ flag, worded in plain text ("Made N% less than most inverters this period"). No flags while the live today range is in progress, since partial-day totals swing with shade. Rows are keyboard-focusable and tappable to show the same detail tooltip. It uses compact deviation dots with off-scale markers.

`InverterHeatmap` fetches all snapshot pages for the selected range up to its cap. It has two modes:

- `dayShape`: aggregates every inverter in place by local 15-minute x/y slot, producing one 96-column daily profile across the selected period.
- `seasonal`: aggregates every inverter by local calendar day, producing a day-by-day view for seasonal or multi-day comparison.

Both modes keep the same visual treatment and include a centered Low-to-Peak legend below the x-axis.

### EnergyChart rendering invariants

`wh_consumed` and `wh_grid_export` are **negated** by `toDisplayData()` before being passed to Recharts, so they render below the zero axis in the mirrored stacked chart. The tooltip formatter un-negates these for display. The Y-axis domain is `[-maxWh, maxWh]` with symmetric nice-step ticks; `tickFormatter` calls `Math.abs` so no negative labels appear.

The series legend groups series by side of the zero axis ("Above the line": Solar, From grid; "Below the line": Home use, Sent to grid), because grid import and export share the `--chart-grid` grey. TOU background bands are faint and unlabeled in the plot; the small TOU legend below names them.

The Area/Bar chart style toggle is local to Energy Flow and persists to `localStorage` under `energyChart.style`.

Energy Flow uses theme signal colors for production and consumption. Production uses `var(--signal-production)` and consumption uses `var(--signal-consumption)`.

### Utilities (`src/utils/`)

- `formatters.ts` — `toKw`, `toWh`, `formatUptime`, `tokenStatus`, `badgeColor`, `formatDateLabel`, `toDisplayData`, `formatNetCost`
- `dailySummary.ts` — `computeDailySummary(windows)` (sums energy fields across windows), `toEnergy(wh)` (formats as kWh when ≥ 1000, else whole Wh), `formatGridToday(netExportWh)` ("1.20 kWh to grid" / "524 Wh from grid")
- `heatmapTransform.ts` — `buildHeatmapRows` for day-shape aggregation and `buildSeasonalHeatmapRows` for day-level aggregation
- `inverterDailyTotals.ts` — per-inverter Wh totals, median helpers, and display formatting
- `trueupBuckets.ts` — `chooseBucketSize` / `buildBuckets` / `toBucketPoints` for the true-up time series
- `costTimeline.ts` — `clockBuckets` / `estimateSlices` / `buildCostTimeline` / `sumEstimates` for the Cost Over Time panel
- `trueupEstimate.ts` — `getErrorMessage` (plain-language text only; callers `console.warn` the raw error) and `TRUEUP_REFRESH_MS`, shared by both cost panels
- `energyFlow.ts` — `solarToHomeWh` (solar serving the house directly) and `mirroredMaxWh` (Y-axis sizing for the mirrored chart)
- `inverterColors.ts` / `spectrumColor.ts` — shared color helpers for inverter visuals

### Styling

CSS Modules (`.module.css` per component) + CSS custom properties defined globally in `src/styles/theme.css`. Use existing `var(--...)` tokens rather than hard-coded colours.

### Tests (`src/test/`)

Unit tests cover pure helpers and hooks. Test files are one-to-one with the thing under test:

| Test file | Covers |
|---|---|
| `kWConversion.test.ts` | `toKw`, `toWh` |
| `formatUptime.test.ts` | `formatUptime` |
| `tokenStatus.test.ts` | `tokenStatus` |
| `onlineBadgeColor.test.ts` | `badgeColor` |
| `formatDateLabel.test.ts` | `formatDateLabel` |
| `energyChartTransform.test.ts` | `toDisplayData` |
| `computeDailySummary.test.ts` | `computeDailySummary`, `toEnergy` |
| `displayPrefsContext.test.tsx` | display preference persistence helpers |
| `useTimeRange.test.ts` | `useTimeRange` hook |
| `useAutoRefresh.test.ts` | auto-refresh timing, retry, and visibility behavior |
| `fetchTodayWindows.test.ts` | today-window fetch behavior |
| `header.test.tsx` | header status and first-run behavior |
| `settingsPanel.test.tsx` | settings toggles |
| `appLayout.test.tsx` | dashboard layout visibility |
| `inverterDailyTotals.test.ts` | inverter total/median helpers |
| `inverterHeatmap.test.ts` | heatmap aggregation helpers |
| `spectrumColor.test.ts` | heatmap color scale |
| `trueupPanel.test.tsx` | true-up panel behavior |
| `trueupBuckets.test.ts` | true-up bucketing, month boundaries, truncation |
| `trueupEstimateRange.test.ts` | true-up request range (inclusive-end shift) |
| `costTimeline.test.ts` | clock buckets (incl. DST), estimate slices, dollar sharing |
| `fetchCostTimeline.test.ts` | `formula_filter`, one estimate per slice, window cap |
| `costTimelinePanel.test.tsx` | cost panel verdict, no-data and error states |
| `solarToHome.test.ts` | `solarToHomeWh`, `mirroredMaxWh` |
| `smoke.test.tsx` | render smoke tests (fetch stubbed to never-resolve) |

Vitest runs in `jsdom` with `@testing-library/react`; setup file is `src/test/setup.ts`. Tests that depend on date formatting run under `TZ=UTC` (enforced by the pre-push hook and CI).

### Docker / nginx

Multi-stage Dockerfile: `node:20-alpine` builder → `nginx:alpine` runtime. `nginx.conf.template` is rendered at container start by `docker-entrypoint.sh` via `envsubst`, substituting only `${BRIDGE_API_URL}` and `${AUTH_LINE}` (all nginx `$vars` are left intact to avoid conflicts). `BRIDGE_API_KEY`, if set, becomes a `Bearer` authorization header injected into every proxy request. `POST /api/tou/refresh` is rate-limited to 1 req/min per IP.
