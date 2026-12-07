# Dashboard design fixtures

Real API responses captured from the dev stack (`http://localhost:3000`) on 2026-12-07.
Use these to design per-role dashboards; each JSON block maps 1:1 to an existing
endpoint listed below. Temporary folder — delete once designs are implemented.

## Files

| File | Login | Roles | Dashboard(s) |
|---|---|---|---|
| `initiator.json` | `init1` | INITIATOR | `/` — Floor board |
| `admin.json` | `admin1` | ADMIN | `/` and `/dashboard/hod-qa` (sees both) |
| `hod.json` | `hod1` | HOD | `/dashboard/hod-qa` (department-scoped) |
| `qa.json` | `qa1` | QA | `/dashboard/hod-qa` (unscoped) |

Each file: `{ user, capturedAt, ...endpoint responses }`. Every response keeps its
raw `{ ok, data }` (or report) envelope — unwrap `.data` when designing.
`user.roles` is the session's role array and drives which fixture applies.

## Initiator / Admin board — `initiator.json`, `admin.json`

- **`dashboardSummary`** ← `GET /api/dashboard/summary`
  - `data.totals`: `batches`, `trays`, `traysInColdRooms`, `traysOutsideColdRooms`, `openExcursions`, `movementsToday`
  - `data.openExcursions[]`: `trayId`, `trayNumber`, `binderId`, `productName`, `lotNo`, `batchNo`, `startedAt`, `startedBy`, `startedByName`, `remarks` — **live "outside cold room" rows; duration = now − startedAt**
  - `data.timeOutsideToday`: `{ excursionCount, totalMs }` — cumulative out-time today
  - `data.movementMixToday[]`: `{ type, count }` — donut data (`STAGE_ENTER`, `STAGE_EXIT`, `LOAD`, `UNLOAD`, `RECEIVED`)
  - `data.hourlyMovements[]`: `{ hour (UTC ISO), count }` — only non-zero hours; area/bar chart data
  - `data.recentEvents[]`: `{ id, type, remarks, at, by, actorName, productName, lotNo, batchNo }` — live feed (latest ~15)
- **`workflowStages`** ← `GET /api/config/workflow`
  - `data.stages[]`: `id`, `name`, `kind` (`START`/`PROCESS`/`COLD_ROOM`/`CORRIDOR`), `order`, `remarksRequired`, `nextStageIds`, `allowedRoles`
  - `data.occupancy`: `{ "<stageId>": trayCount }` — e.g. `{ "cold-room": 1, "corridor": 1 }`
  - `data.version`
- **`movementHoldTime`** ← `GET /api/reports/movement-hold-time?from=<7d ago ISO>`
  - `data.totals`: `{ events, exceededClocks, warningClocks }`
  - `data.clocks[]`: `clockKey`, `trayId`, `binderId`, `ruleId`, `ruleName`, `level` (`OK`/`WARNING`/`EXCEEDED`), `startAt`, `elapsedMs`, `limitMs`, `warnRatio` — hold-time attention list
  - `data.events[]`: raw movement events in range
  - `data.filters`, `data.truncated`, `data.checksum`

## HOD / QA board — `hod.json`, `qa.json`, `admin.json`

- **`movementHoldTime`** — same report as above; HOD sees only their department's rows, QA sees all
- **`coldRoomInventory`** ← `GET /api/reports/cold-room-inventory`
  - `data.totals`: `{ trays, quantity, missingQuantity }`
  - `data.rows[]`: `trayId`, `productName`, `strength`, `lotNo`, `batchNo`, `departmentId`, ... — what's physically in cold rooms
  - `data.filters`, `data.checksum`
- **`pendingSignatures`** ← `GET /api/signatures/pending`
  - `data.items[]` — pending e-signature queue (empty in this capture: `{ items: [], generatedAt }`)

## Design notes

- Timestamps ISO-8601 UTC; durations in ms — render as `HH:MM:SS` (tick client-side).
- `CORRIDOR` stages are transit pseudo-phases (dashed/teal in current UI); `COLD_ROOM` is refrigerated storage.
- Clock `level`: `OK` → normal, `WARNING` → approaching limit, `EXCEEDED` → over hold limit.
- Current capture: 13 batches, 79 trays across all 7 stages, ~830 movement events
  (350 today across 8 hours), 33 open + 24 closed cold-room excursions, 42 hold
  clocks (mostly EXCEEDED — realistic alert-heavy floor). Seeded by
  `scripts/seed-dashboard-demo.mjs` (deterministic; delete `bnd-seed-*` rows to reseed).
- Regenerate fixtures by logging in per user and hitting the endpoints above.
