# Product Tracking System — Prototype Progress Log

## Phase 0 — Foundation
**Status: COMPLETED** · 22/11/2026

### What Was Built:
1. **Verbatim Specification**: Saved full Master Spec to `/docs/SPEC.md`.
2. **Architecture & Folder Structure**:
   - `/src/config`: Terminology dictionary (`terms.ts`), initial seed data (`seed.ts`).
   - `/src/domain`: Data models and types (`types.ts`), pure business logic self-test suite (`selftest.ts`).
   - `/src/api`: Unified mock API layer (`index.ts`) with simulated async latency (150–400ms) and `NETWORK_ERROR` switch.
   - `/src/services`:
     - `storage.ts`: Single storage wrapper, AES-GCM Web Crypto envelope simulation for encrypted-at-rest, in-memory cache with write-through, fallback to memory if localStorage is blocked, entity repositories.
     - `time.ts`: `TimeService` managing simulated company-server time = device time + adjustable offset (`now()`, `nowDate()`, `setOffsetMs()`).
     - `format.ts`: `fmtDateTime`, `fmtDate`, `fmtTime`, `fmtDuration` ("Xd Yh Zm"), `fmtCountdown`.
     - `crypto.ts`: Pure SHA-256 (`window.crypto.subtle`), canonical JSON stringifier, salted password hashing (`hashPassword`, `verifyPassword`), AES-GCM storage envelope encryption/decryption.
     - `audit.ts`: `AuditService` with append-only, tamper-evident hash chaining (`hash = SHA-256(prevHash + canonical JSON)`), genesis block initialization, and `verifyChain()` integrity checker.
     - `permission.ts`: `can(user, permission, resource)` checking role/group sets, enforcing Admin restriction on binder creation/movement/signing, and HOD department scoping.
     - `session.tsx`: Role-aware session management context, server clock synchronizer, seed data bootstrapper.
   - `/src/components`:
     - Theme tokens (`theme/design.ts`) matching `clinical_integrity/DESIGN.md`.
     - Layout: `TopBar.tsx`, `Sidebar.tsx`, `AppLayout.tsx` featuring permanent "PROTOTYPE – NOT VALIDATED – do not enter real GMP data" ribbon.
     - Shared UI primitives: `Button`, `Input`, `Select`, `Modal`, `Drawer`, `DataTable`, `StatusPill`, `HoldChip`, `Toast`, `AlertBanner`, `ConfirmDialog`, `ReasonDialog`, `KPICard`, `ScannerCard`.
     - Dev menu (`DevMenu.tsx`): Active role switcher (Admin, Initiator, HOD, QA), time advance buttons, network failure toggle, "Reset all data to §6 Seed", link to `/#/dev/selftest`.
     - Router: `HashRouterApp.tsx` routing all 24 screens client-side without server code.
   - `/src/pages`: All 24 Stitch screens (S01–S24) and `DevSelfTestPage`.
3. **Seed Data Loaded (§6)**:
   - 7 Users: `admin1`, `init1`, `init2`, `hod1`, `qa1`, `multi1`, `newuser1` (passwords "Demo@1234").
   - 4 Groups: System Administrators, Packaging Initiators, Department Reviewers (HOD), QA Auditors.
   - 4 Departments, 4 Locations (Cold rooms CR-01, CR-02, Areas VI & Packing), 6 Racks, 12 Pallets.
   - 5 Workflow Stages: `filling-complete` → `cold-room` → `visual-inspection` → `packing` → `packed`.
   - 4 Hold Rules (60 min limits, 80% warning threshold).
   - SignRoute: INITIATOR → REVIEW (HOD) → APPROVAL (QA).
   - 6 Binders in different stages (including EXCEEDED, WARNING, and fully signed).
   - Initial genesis audit entry appended to chain.
4. **Self-Test Suite (`/#/dev/selftest`)**:
   - Automated browser verification of TimeService, SHA-256, canonical JSON, salted passwords, audit hash chain, permissions, storage envelopes, terms dictionary, and date formatting.

---

## Phase 2 — Audit Trail Viewer (S17)
**Status: COMPLETED** · 22/11/2026

### What Was Built:
1. **API Endpoints**:
   - `GET /audit` (filters: date range, user, action, entity, product, lot, batch).
   - `GET /audit/record/:entityId` for per-record chronological audit timeline.
   - `GET /audit/verify` recomputing SHA-256 chain and reporting integrity proof or tampered seq.
2. **Viewer & Cleanroom Filters**:
   - Two-tier filter panel: date range, operator select, target product, lot no, batch no, 10 action chips.
   - Reusable `RecordAuditDrawer` component displaying chronological history, field old→new diffs, mandatory reason, and SHA-256 stamp.
   - Verification modal with real-time recalculation of all hash blocks.
   - Dev mode (`?dev=1`) "Corrupt One Row" trigger to demonstrate tamper-evident detection.
3. **Exports & Regulatory Formats**:
   - RFC-compliant CSV export with BOM.
   - Official 21 CFR Part 11 landscape PDF dossier via jsPDF + autoTable with dataset checksum and running footer `"Printed by {fullName} ({userId}) on {DD/MM/YYYY HH:MM} — Page X of Y"` on every page.
4. **Permissions Enforcement**:
   - Restricted to `audit.view` and `audit.export` (Admin and QA only). Initiator and HOD blocked with access restriction screen.

---

## Phase 3 — Users, Groups & Permissions (S18, S19)
**Status: COMPLETED** · 22/11/2026

### What Was Built:
1. **API Endpoints**:
   - `GET /users`: Retrieves all personnel records.
   - `POST /users`: Provisions new operator with mandatory regulatory reason and non-reuse validation.
   - `PATCH /users/:id`: Updates legal name, department, group, e-sign manifestations with old→new audit diffs. User ID is immutable.
   - `POST /users/:id/lock` & `unlock`: Updates account status and resets failed attempt counters with audit trail logging.
   - `POST /users/:id/deactivate` & `reactivate`: Updates lifecycle state. Deactivated IDs are permanently retired and cannot be reused.
   - `POST /users/:id/reset-password`: Admin-only reset generating a compliant temporary password shown once, enforcing mandatory password rotation on next login.
   - `GET /groups`: Retrieves all authority groups.
   - `POST /groups` & `PATCH /groups/:id`: Provisions and modifies role groups with mandatory reasons.
   - `PUT /groups/:id/permissions`: Updates group permissions array, writing `ROLE_RIGHTS` audit entries with diffs.
2. **UI Screens**:
   - **S18 User Management (`UserManagementPage.tsx`)**:
     - Real-time directory table with search, status tabs (Active, Locked, Disabled, Deactivated), and department filters.
     - Add/Edit side drawer with immutable User ID badge, department selection, role group assignment, and e-signature manifestation checkboxes.
     - Action dialogs with mandatory reason input for Lock/Unlock, Deactivate/Reactivate, and Reset Password.
     - One-time temporary password reveal modal with clipboard copy button.
     - Per-user audit history drawer integration.
     - Export Roster (CSV).
   - **S19 Groups & Access Rights (`GroupsAccessPage.tsx`)**:
     - Dual-column cleanroom layout with System Role Groups on the left and dynamic Permission Matrix on the right.
     - Add / Edit Group modal for custom role tiers with regulatory justification.
     - Modular privilege matrix covering 9 functional domains with interactive toggle switches.
     - CFR locked permissions (Audit trail cannot be altered/deleted).
     - Save Policy modal requiring dual-custody reason for change.
3. **Dynamic Permission Engine**:
   - `can()` and `getUserPermissions()` read directly from stored/cached group configurations. Changing a group's permission matrix immediately updates effective operator access.
4. **Self-Test Diagnostics & Validation**:
   - Automated tests in `selftest.ts` passing (15/15):
     - TimeService timestamp generation & offset adjustment.
     - Crypto SHA-256, canonical JSON, salted password hashing and verification.
     - Append-only hash chain integrity verification (isolated test chain).
     - Permission engine constraints (Admin restricted from movement/binder creation, Initiator allowed).
     - Storage encryption envelope write-through cache.
     - Config-first terminology dictionary resolution.
     - URS date/duration formatters (time-zone neutral).
     - Phase 3: Deactivated user IDs strictly prevented from reuse (21 CFR §11.10(d)).
     - Phase 3: Lock and unlock user status state transitions.
     - Phase 3: Dynamically updated group permissions immediately altering `can()` checks.
   - Build verified: `npx tsc --noEmit` & `npm run build` exit code 0 (54 static pages generated).

---

## Phase 4 — Masters & Barcodes (S20, S21)
**Status: COMPLETED** · 22/11/2026

### What Was Built:
1. **API Endpoints**:
   - `GET|POST|PATCH /masters/{departments|locations|racks|pallets}`:
     - `getMasterEntities`: retrieves records for specified entity type.
     - `createMasterEntity`: provisions validated records with code uniqueness checks and mandatory regulatory Reason for Change. Auto-generates valid barcodes from active formats for Racks and Pallets when blank.
     - `updateMasterEntity`: modifies record details with old→new diffs and mandatory regulatory reason. Enforces barcode and code uniqueness.
   - `POST /masters/:type/:id/activate|deactivate`:
     - Activates or deactivates records under GMP change control. No DELETE operation exists.
   - `GET|PUT /config/barcode-formats`:
     - `getBarcodeFormats` & `updateBarcodeFormats`: stores schema specifications. Per Rule R10, changing a format never modifies already issued barcodes.
   - `POST /barcodes/generate`:
     - Generates single or bulk batches of unique sequential barcodes, checking collisions against all system entities and advancing sequence counters.
   - `GET /barcodes/resolve?code=`:
     - Multi-entity barcode lookup across pallets, racks, locations, and binders.
   - `POST /barcodes/:id/reprint`:
     - Audits reprint events with label preset size (`50x25` or `100x50`) and regulatory justification.
2. **Domain & Services**:
   - `/src/domain/barcode.ts`:
     - Mod-10 / Luhn check digit computation (`calculateLuhnCheckDigit`) and verification (`verifyLuhnCheckDigit`).
     - Segment formatting (`formatBarcodeString`) for LITERAL, LOCATION_CODE, YEAR2, YEAR4, SEQ, DEPT_CODE.
     - Sequential batch generation (`generateUniqueBarcodeBatch`) with guaranteed collision avoidance.
     - Forward sample forecasting (`previewNextBarcodes`).
   - `/src/services/labelPrint.ts`:
     - Cleanroom label generation via `jsPDF`, `jsbarcode`, and `qrcode`.
     - Presets for 50 × 25 mm (Rack / Vial standard) and 100 × 50 mm (Pallet / Carton large).
     - Vector Code 128 (1D linear) and QR (2D matrix) symbologies with human-readable code and GMP metadata.
3. **UI Screens**:
   - **S20 Masters (`MastersPage.tsx`)**:
     - 4 Master tabs: Departments, Locations (Cold Rooms & Areas), Racks, Pallets.
     - Telemetry strip: Active counts for Racks, Pallets, Locations, and Departments.
     - Instant filter search across codes, names, parents, and barcodes.
     - Add / Edit modals with validation and mandatory reason for change.
     - Activate / Deactivate status modals.
     - Bulk barcode generation modal with option to auto-commit generated batches to masters.
     - Per-row print label button triggering cleanroom PDF downloads.
     - Per-record 21 CFR Part 11 audit drawer integration.
     - No delete functionality anywhere.
   - **S21 Barcode Designer & Label Print (`BarcodeDesignerPage.tsx`)**:
     - Target Entity selector: Rack (RK), Pallet (PL), Binder (BN/BND).
     - Symbology selector: Code 128 (1D Linear) and QR (2D Matrix).
     - Interactive Format Builder: reorderable segments, delimiter selector (`-`, `_`, `/`, `None`), active toggles, length padding, and Mod-10 / Luhn check digit switch.
     - Real-time live barcode preview rendered dynamically with `jsbarcode` and `qrcode`.
     - Live Next 3 Sample Values forecast.
     - Save Format modal with mandatory regulatory reason and immutability notice.
     - Batch generator card (1–500 codes) with clipboard copy.
     - Cleanroom thermal label print card with 50 × 25 mm and 100 × 50 mm presets.
     - Storage barcode registry creates cold-room/process-area labels, rack and row labels (rack creation requires an active cold room), and unplaced pallet/crate labels. It lists existing locations, rack assignments, crate contents, summed tray quantity, and placement.
     - Registry entries have per-location/rack/row/pallet label PDF downloads with a required print reason; each printed storage label has Code 128 and QR encoding the same ID, and omits tray counts, product quantity, and tray IDs.
     - Moving a crate requires at least one contained tray; the storage map reports the API validation error when an empty crate is moved.
     - Scanning a room, rack, or crate resolves its current storage hierarchy; crate/location results include contained tray counts and summed product quantity.
     - Dashboard crate scans open an in-place staged contents dialog, with manual/scanner input and device-camera QR scanning for trays; additions, reassignment, and removals are submitted together.
     - Dashboard crate results show contained tray count and total product quantity, and can move a non-empty pallet directly into an active cold-room rack row; contained trays inherit the updated location.
     - Moving a tray to another phase while it is in a pallet requires explicit confirmation; confirming detaches only that tray and records the pallet removal in movement/audit data. Tray search results link directly to the tray's editable quantity, date, and inspection fields.
4. **Self-Test Diagnostics**:
   - Automated tests added to `selftest.ts` (19/19 passing):
     - R10 Immutability: changing RACK format affects only newly created racks; existing issued racks retain their barcodes.
     - Batch uniqueness: 20 pallet barcodes generate with 0 duplicates.
     - Luhn check digit computation and formatted barcode verification.
     - `resolveBarcode()` correctly finds seeded pallet `PL-26-000101`.
   - Build verified: `npx tsc --noEmit` & `npm run build` exit code 0.

---

## Phase 5 — Workflow, Hold-Time Rules & Configuration (S22)
**Status: COMPLETED** · 23/11/2026

### What Was Built:
1. **API Endpoints**:
   - `GET|PUT /config/workflow`: `getWorkflowStages` and `updateWorkflowStages`. Strictly validates topology (exactly 1 START, ≥1 END, reachable path from START, valid next transition IDs). Bumps workflow config version and logs audit ledger entries with mandatory regulatory Reason for Change.
   - `GET|PUT /config/hold-rules`: `getHoldRules` and `updateHoldRules`. Triggers must reference existing events or stages (`RECEIVED`, `LOAD`, `UNLOAD`, `TRANSFER`, `STAGE_ENTER:<id>`, `STAGE_EXIT:<id>`). Validates limit > 0 and warning threshold (1–99%). All 4 default 1-hour rules from SPEC §6 are editable.
   - `GET|PUT /config/sign-route`: `getSignRoute` and `updateSignRoute`. Sequential 21 CFR Part 11 sign-off tiers with meaning, role, and mandatory flags.
   - `GET|PUT /config/storage-detail`: `getStorageDetailLevel` and `updateStorageDetailLevel` (`cold_room_only`, `cold_room_rack`, `cold_room_rack_pallet`).
   - `GET|PUT /config/company`: `getCompanyProfile` and `updateCompanyProfile` (legal name, division, facility code, address).
   - `GET|PUT /config/terms`: `getTerms` and `updateTerms`. Dynamically synchronizes vocabulary across app components.
   - `GET /config/export`: Exports full JSON snapshot (workflow, hold rules, routing, security policy, barcode formats, terms, company profile, and masters).
   - `POST /config/import`: Validates schema & rules, overwrites stores with audit trail logging, and restores system configuration.
2. **Domain & Services**:
   - `/src/domain/workflow.ts`: Pure business validation functions (`validateWorkflowStages`, `validateHoldRules`, `validateSignRoute`, `minutesToHhMm`, `hhMmToMinutes`).
   - `/src/config/terms.ts`: Reactive event subscription allowing instantaneous updates to terms across the application without reload.
   - `/src/services/session.tsx`: Reactive `terms` and `term()` hook exposing live terminology to layouts, sidebars, and views.
3. **UI Screen (`WorkflowConfigPage.tsx` / S22)**:
   - Four dedicated tabs: **Workflow Stages**, **Hold-time rules**, **Signature routing**, and **General Settings**.
   - **Stages tab**: Add, edit, reorder (move left/right), and remove stages. Interactive kind selector (START, STORAGE, PROCESS, END), operating roles checklist, transition path selection, and remarks required toggle. Validation error alerts when graph rules are broken.
   - **Hold-time rules tab**: Table showing rule triggers, limits, warning %, product filter, and active status toggles. Limits entered as `HH:MM` and stored as minutes. Start and stop triggers populated from existing events and stages.
   - **Signature routing tab**: 3 sequential verification tiers (Initiator → HOD → QA), editable meanings and roles.
   - **General settings tab**: Config-first terminology dictionary editor, storage resolution selector, and company/facility profile.
   - **Export / Import**: One-click download of `PTS_Config_Export_*.json` and upload with regulatory reason modal.
   - Wired seamlessly into routes `/admin/workflow/stages`, `/admin/workflow/hold-time-rules`, and `/admin/workflow/signature-routing`.
4. **Self-Test Diagnostics**:
   - Automated tests added to `selftest.ts` (25/25 passing):
     - Validation strictly blocks a flow with two START stages.
     - Validation blocks unreachable workflow stages.
     - Hold-time limit converts 00:02 ↔ 2 min and 01:00 ↔ 60 min.
     - Hold rules validate triggers against existing stages and positive limit.
     - Renaming "Binder" to "Lot Record" updates terminology dynamically.
     - Config export → modification → import successfully restores the original configuration.
   - Verified via `npx tsc --noEmit` exit code 0.

---

## Cold-room, rack, row, crate & tray trace
**Status: IMPLEMENTED** · 30/11/2026

### What Was Built:
1. **Persisted hierarchy**: Cold Room → Rack → barcode-labelled Row → barcode-labelled Crate → individually barcoded Tray. Racks store their configured row count; new racks generate one static barcode per row.
2. **Per-tray records**: Creation date, optional expiration date, product quantity, inspection state (Uninspected by default), and crate assignment are stored with each tray. Tray edits require a reason and are audited.
3. **Crate custody**: Crates can hold multiple trays and move between rack rows. A crate move updates the location and movement history of its trays, and requires a reason.
4. **Cold-room inventory & lookup**: Replaced the static chamber mock with a live hierarchy dashboard. Search supports product/batch details and barcodes for trays, crates, rows, racks, and cold rooms; matching ancestors and nested contents are shown.
5. **Compatibility**: Existing demo racks receive three labelled rows during one-time startup migration. Demo data remains in encrypted browser storage with the existing in-memory fallback.
6. **Access and audit**: Rack/crate setup requires `master.manage`; tray editing and crate movement require their existing operational permissions. Changes are recorded in the append-only audit log.
7. **Incremental tray labels**: Batch tray count is a maximum capacity. Tray barcode labels are generated only when requested, in repeated batches up to the remaining capacity; generated codes continue sequentially and issued codes are immutable.
8. **Binder-list scanner**: Added a keyboard-wedge/code lookup to the binder list. Tray scans open and highlight that tray's barcode label; batch codes open binder detail; crate, row, rack, and cold-room codes open the matching storage contents.
9. **Admin tray metadata**: `barcode.manage` administrators can edit quantity, dates, inspection state, and crate assignment with an audited reason; barcode text remains read-only.
10. **Tray label details**: On-screen and A4 tray labels display quantity, inspection state, creation date, and expiration date beside the scannable barcode.
11. **Rack search and inventory totals**: Connected the S10 route to the live hierarchy instead of the static map mock. Rack searches ignore spaces and punctuation, scroll to the matching hierarchy, and report visible matches. Room, rack, row, and VI/area summaries show crate counts, tray counts, product names, and summed product quantities without implying an unknown rack capacity.
12. **Single-product pallets**: Crate content updates and direct tray assignment reject mixed-product pallets; the crate editor also warns when a scanned tray conflicts. Server-side validation remains authoritative.
13. **Cold-room lookup and occupancy**: Scanning a room code such as `CR-01` returns its racks, rows, crates, and trays as a nested detail view. Room occupancy is current active crates divided by the persisted highest crate count recorded; crate moves and rack reassignment maintain the high-water mark.
14. **Focused self-tests**: Verify room lookup returns nested rack/occupancy data and occupancy reports 100% at the peak and 50% when current crates fall to half the recorded peak.
15. **Validation**: `npx tsc --noEmit` passes.

### Demo walkthrough:
1. Sign in as `admin1` / `Demo@1234`; create rooms under **Admin → Masters Catalog → Locations**. Open **Cold Room Map**, create a rack with a chosen number of rows, then create a crate. Room barcode values use the room code; rack, row, and crate barcodes are generated on creation.
2. Sign in as `init1` / `Demo@1234`; create a batch with a maximum tray capacity, then issue smaller barcode batches from **Binder Detail** (for example 10, then 1, then 11). Update tray details and save with a reason.
3. Return to **Cold Room Map**, select a row for the crate and move it with a reason.
4. In **Binder List**, scan/type a tray barcode to open its highlighted label, or enter a crate, row, rack, or cold-room code to view its nested contents.

---

### What is Pending:
- **Phase 11**: Hardening and demo walkthrough (full end-to-end sign-off on target hardware).

---

## Hold-time alerts, e-signatures, reports & system administration
**Status: IMPLEMENTED** · 05/12/2026

### What Was Built:
1. **Hold-clock engine (SPEC R3)**: `src/domain/holdtime.ts` computes clocks purely from immutable `MovementEvent`s (start/stop triggers per `HoldRule`); `lib/monitoring/holdclocks.ts` evaluates all trays server-side and derives WARNING/EXCEEDED alerts joined with persisted `AlertAck` rows (`clockKey = trayId|ruleId|startedAtMs`).
2. **Alert APIs**: `GET /api/alerts`, `POST /api/alerts/ack` (remarks required, permission-gated, audited).
3. **E-signature route (SPEC R8, 21 CFR Part 11)**: `lib/signatures.ts` — sign-route steps ordered, required meanings enforced, password re-verify, `UserESignMeaning` check, binder lock on route completion, audit entry per signature. APIs: `GET /api/binders/[id]/signatures`, `POST /api/binders/[id]/sign`, `GET /api/signatures/pending` (binders at END stage awaiting required signatures, dept-scoped for HOD).
4. **Reports (SPEC R5/R9)**: `lib/reports.ts` — cold-room inventory, movement+hold-time, active users, batch (binderId), print log; every render/export writes a `REPORT_PRINTED` audit entry via `POST /api/reports/print` and responses carry a SHA-256 `checksum` of the canonical payload.
5. **System administration**: `lib/backups.ts` — full-state snapshots of every business table stored in `backup_snapshots` with SHA-256 checksum, verify, and password-gated restore that wipes sessions and preserves audit history. APIs: `GET/POST /api/system/backups`, `GET /api/system/backups/[id]`, `POST .../restore`, plus `/api/system/time`, `/api/system/status`, `/api/system/security-policy` (GET/PUT, admin-gated).
6. **Pages wired to live APIs**: SessionLockPage (real unlock via `authClient.login`, security-policy-driven idle/auto-logoff countdown), NetworkFailurePage (network-failure simulator toggle, server-time/status telemetry, re-auth modal), ElectronicSignaturePage (binder selector, real sign route + signatures), ReportsHubPage (5 report cards, filters, CSV export, print-log audit), SystemStatusPage (status cards, snapshot registry with search/filter, Backup Now, restore modal with password + reason), HodQaDashboardPage (KPI cards, hold-time watchlist with ack, signature queue, recent movements). `src/app/*/page.tsx` router copies now re-export the wired `src/pages` implementations.
7. **Schema/migration repair**: restored three drifted migrations (`add_partial_inspection_status`, `add_inspection_count_snapshots`, `validate_inspection_count_constraints`) and `src/domain/inspection-counts.ts` from baseline `53e3e75`; re-added inspection-count columns to `schema.prisma` and `schema.dev.prisma`; applied `20261205074806_alert_ack_backup_snapshots` cleanly on the dev DB.
8. **Validation**: `npx tsc --noEmit` clean, `next build` clean (56 routes), `npm run test:unit` 11/11 pass, `npm run test:acid` 16/16 pass on the dev Docker stack (dev laptop measurements only).

---

## Deliveries & shipment identifiers (S25)
**Status: IMPLEMENTED** · 05/12/2026

### What Was Built:
1. **Schema**: `Delivery` (free-text `code` + unique `codeCanonical`, `ACTIVE|RETURNED` status, notes, optimistic `version`) and `DeliveryItem` (delivery ↔ binder/tray links, `@@unique([deliveryId, itemKey])` prevents duplicate contents per shipment) in both schema files; migration `20261205084905_add_deliveries` applied on dev. Both tables added to backup `TABLE_KEYS`/insert/delete orders.
2. **API**: `GET/POST /api/deliveries`, `GET/PATCH /api/deliveries/[id]`. Mutations require the INITIATOR role server-side (ADMIN excluded by requirement), CSRF + idempotency-key enforced, mandatory reason on every change.
3. **Rules**: items resolve from binder id, lot/batch canonical, tray id, or BINDER/TRAY barcode. **Delivery readiness (v2, non-linear workflow)**: a tray qualifies when its current stage `kind = END`; OR it sits at a `PROCESS` stage with a configured transition into an END-kind stage (the packing stage — structural check, survives renames); OR it sits at a `STORAGE` stage whose most recent `STAGE_ENTER` for a *different* stage was END-kind — i.e. packed then returned to cold room (checked via `MovementEvent` history; cold-room self-loops ignored). Whole-binder items require every tray ready (binder `stageId` is static post-creation). Contents immutable after creation; code/status/notes changes write per-field audit entries with old→new values; `SELECT ... FOR UPDATE` + version check prevents lost updates.
4. **Workflow made reversible**: trays circulate non-linearly per client requirement — added `WorkflowTransition` rows so every stage can return to cold room and adjacent stages are bidirectional (`packed → packing` unpack, `packed → cold room`), mirrored in `SEED_STAGES`. Packed stays the END-kind stage; no new delivery stage added per client ("Packed, simple as it is").
5. **UI**: `DeliveriesPage` at `/deliveries` (S25, sidebar under Operations) — searchable/filterable registry, create modal accepting one identifier per line, detail modal with immutable contents table and initiator-only edit form (code, status, notes, reason). Non-initiators get view-only.
6. **Identity separation**: delivery codes never participate in barcode allocation, scanning, trace, hold clocks, or reports — product identity is unchanged, per requirement.
7. **Smoke-tested on dev Docker stack** (rebuilt app image): unauthenticated rejected; non-final-stage binder/tray rejected (`STAGE_NOT_FINAL`); HOD forbidden (INITIATOR-only); create resolves lot ref + tray id; case-insensitive duplicate code → 409; idempotent replay returns same delivery; PATCH code/status with reason + optimistic version (stale → 409, missing reason → 400); list filters; `DELIVERY_CREATED`/`DELIVERY_UPDATED` audit entries verified in DB. Found and fixed a real bug: `DeliveryItem.itemKey` was globally unique, which would have blocked reshipping a returned binder — now `@@unique([deliveryId, itemKey])` (migration `20261205101500_fix_delivery_item_key_scope`). **v2 deep-check smoke (7/7)**: tray at VI rejected, cold-room tray without packed history rejected, whole binder with unpacked trays rejected, packed→cold-room tray accepted, same tray in a second delivery accepted.
8. **Validation**: `npx tsc --noEmit` clean, `next build` clean, Docker image rebuilt and verified live on `localhost:3000`.

---

## AQL inspection (post-inspection acceptance check)
**Status: IMPLEMENTED (v2 — all-trays-inspected gate + diluted-vial sampling + dedicated workbench page)** · 05/12/2026

### What Was Built:
1. **Schema**: `AqlOutcome` enum (PASS/FAIL) + `AqlCheck` table — binder FK, outcome, sampled trays with per-tray `vialsTaken` (JSONB), remarks, `traySnapshot` (per-tray pre-failure inspection state for exact undo), signer/undoer AppUser FKs, `undoneAt`/`undoneBy`. Migration `20261205110000_add_aql_checks` applied on dev; added to backup TABLE_KEYS/orders. No schema change needed for v2 — `sampledTrayIds` JSONB carries the richer shape.
2. **Rules** (`lib/aql.ts`, v2): eligibility = batch has trays AND **every tray `inspectionStatus = INSPECTED`** AND no tray at an END-kind stage. Stage order deliberately ignored — trays move back and forth between cold room and inspection, so "fully inspected" is the only reliable gate (v1 used a /visual/i stage-name match; removed). Sampling: QA picks trays (suggested draw = top 2 / middle 2 / bottom 2 by tray number) and enters vials taken per tray; taken vials are **diluted** — `quantity` and `inspectedVialCount` decrement atomically under `FOR UPDATE` for PASS and FAIL alike (validated ≤ inspected count). FAIL additionally resets every tray to `UNINSPECTED` (vial counts zeroed, respecting the DB CHECK) using a snapshot taken **after** dilution so undo never restores consumed vials. Both outcomes require QA role + Argon2id password re-entry; FAIL requires remarks ≥5 chars. Undo = ADMIN role + password, FAIL records only, once.
3. **API**: `GET /api/aql?binderId=` (status + eligibility + history), `GET /api/aql/pending` (batches awaiting AQL: all trays INSPECTED, none at END, no active PASS), `POST /api/aql` (sign, idempotent; body `samples: [{trayId, vialsTaken}]`), `POST /api/aql/[id]/undo`. Audit: `AQL_CHECK_SIGNED`, `AQL_CHECK_UNDONE`, `AQL_PASSWORD_REJECTED`, `AQL_UNDO_PASSWORD_REJECTED`.
4. **UI**: dedicated **AQL Inspection** page (`/aql-inspection`, sidebar "Review & Quality", HOD/QA/ADMIN) — pending-batch queue, batch lookup by id, tray table with inspection/vial counts, sign dialog (outcome toggle, tray checkboxes with per-tray vials-taken inputs, remarks, password). BinderDetailPage keeps its AQL section (history + admin undo) updated to the same samples/vials model.
5. **Smoke-tested on dev Docker stack**: v1 15/15; v2 22/22 — pending queue includes/excludes correctly, all-inspected eligibility gate, dilution decrements `quantity`+`inspectedVialCount` per sampled tray (verified in DB: PASS took 2+3 vials, a second FAIL check took them again → 96/94 remaining), exceeds-inspected 409, role/password gates, FAIL reset + admin undo restoring post-dilution state, double-undo/PASS-undo 409. Test trays restored afterwards; AqlCheck records remain as demo history.
6. **Validation**: `npx tsc --noEmit` clean, `next build` clean (61 routes incl. `/api/aql/pending`, `/aql-inspection`), Docker image rebuilt and verified live.

