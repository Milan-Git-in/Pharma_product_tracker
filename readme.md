# Product Tracking System — Prototype Plan (Stitch → Google Anti Grativty)

Version 0.2 · 22/11/2026 · Based on the URS "Product Tracking System" (71 requirements)

> **Prototype only.** Compliance behaviour is simulated, data stays in the browser, nothing is validated. Never enter real GMP data.

**Codes:** `S##` screen · `P#` Anti Grativty phase · `R#` business rule (in the Master Spec) · `A#` assumption · `UBUS-…` etc. = URS requirement IDs.

## 0. How to use this file

1. Skim Part A and confirm the open assumptions in §3 where you can.
2. **Stitch (Part B):** paste Prompt 1, review, lock the design system, then paste Prompts 2–12 one at a time.
3. **Hand off (B5):** export to Anti Grativty (fallback included).
4. **Anti Grativty (Part C):** paste the Phase 0 prompt (it carries the Master Spec), then Phases 1–11 one at a time, with a checkpoint after each.
5. Tick requirements off in Part D as you go; finish with the demo script in Part E.

Stitch decides how the app *looks*. The Master Spec decides how it *behaves*. You need both.

---

# PART A — Plan

## 1. Snapshot

| | |
|---|---|
| Product | Electronic Product Tracking System, Packing area, Company Pharmaceutical Limited (Biopharma Division) |
| Problem | After filling, movement and hold times are tracked on paper (batch records, movement sheets): manual entry, reconciliation, error risk |
| Prototype goal | Clickable, logic-driven demo: tracking, hold-time clocks and alerts, audit trail, e-signatures, reports |
| Roles | Admin · Initiator · Department HOD · QA |
| Stack | Stitch (UI design) → Anti Grativty Build (Next.JS, browser-only) |
| Data | Local to the browser, behind a mock API layer shaped like a future backend |
| Formats | Dates DD/MM/YYYY, time HH:MM 24 h (UOTH-2) |

## 2. Decisions

- **Slow and incremental:** one page plus its endpoints at a time (Phases 0–11).
- **Flow comes from the URS, but nothing is hard-coded.** Stages, hold-time rules, signature routing, barcode formats, storage detail and terminology are configuration, edited in Admin screens, so the app adapts per company.
- **Hold-time default: 1 hour for each stage** (four rules), editable by the Admin at any time in S22.
- **Working logic on local data.** Compliance features (audit trail, e-signature, password policy, session lock) are simulated so stakeholders can see them.
- **One README** holds the plan, Stitch prompts, Anti Grativty prompts and requirement traceability.

## 3. Assumptions and URS gaps — confirm the open ones

| # | Gap in the URS | Status / assumed here | Lives in |
|---|---|---|---|
| A1 | Attachment-01 (workflow) is not in the PDF | **Confirmed:** default flow Filling complete → Cold room storage → Visual inspection → Packing → Packed. **Still assumed:** sign-off Initiator → HOD (Review) → QA (Approval) | S22 |
| A2 | "Binder" is not in the glossary | The tracking record of one product lot/batch | Terminology config |
| A3 | No hold-time limits in the URS | **Confirmed:** 1 hour per stage by default, Admin can edit later. Assumed: each limit measures time spent in that stage | S22 |
| A4 | UBUS-7 "date received from filling": typed or automatic? | Defaults to server time; changing it needs a reason | S07 |
| A5 | UPWD-1 says 8+ characters, UPWD-3 says never under 6 | Configurable minimum (default 8) with a fixed floor of 6 | S23 |
| A6 | Who maintains masters is not stated | Admin, adjustable by group permissions | S19 |
| A7 | Admin vs product data | Admin cannot create binders, record movements or sign | S19 |
| A8 | HOD scope | HOD sees own department only | Permission engine |
| A9 | Who can view the audit trail | Admin and QA | S19 |
| A10 | UUSR-3 "multiple profile in same record" | A person cannot act in two roles on one record | R8 |
| A11 | E-signature timing | At record level after the final stage, not on every movement | S08 |

## 4. Scope

- **Build** (working logic in the browser): masters, users/groups/permissions, binders, movements, hold-time engine and alerts, workflow/barcode/config editors, reports and PDFs, audit trail, e-signature flow, password and lock rules.
- **Simulate** (visible behaviour, not production-grade): encryption at rest, tamper-evident audit trail (hash chain), company-server time, backup/restore, network-failure handling, report-vs-system checksum.
- **Defer:** real server/LAN integration, real encryption and backups, scanner hardware (keyboard-wedge input only), antivirus compatibility, vendor manual/training/licences/AMC, the validation package (IQ/OQ/PQ).

## 5. Roles

| Role | Can | Cannot |
|---|---|---|
| Admin | Users, groups and rights, masters, barcode formats, workflow and hold rules, security policy, backups; view audit trail; active-user report | Create binders, record movements, sign; alter or disable the audit trail |
| Initiator | Create/edit binders; load, unload, transfer with remarks; scan; view hold times and batch report; print batch report; acknowledge alerts; sign as Initiator | Review or approve; configure |
| Department HOD | View binders; view, download, print, generate reports; sign as Review | Edit binders, record movements |
| QA | View binders; view and download batch report; view audit trail; sign as Approval | Edit binders, record movements; print (URS lists view/download only) |

## 6. Default product flow (editable) and what changes per company

```
Filling ─▶ Received ─▶ Cold room storage ─┬─▶ Transfer CR-01 ⇄ CR-02 (remarks)
 (done)   (date-time)    Load / Unload     └─▶ Visual inspection ─▶ Packing ─▶ Packed ─▶ Sign-off
                                                                                 Initiator → HOD (Review) → QA (Approval)
Each stage has its own hold-time clock (default 1 hour, Admin-editable) that raises WARNING / EXCEEDED alerts.
```

| What varies by company | Configured in | Default |
|---|---|---|
| Stages, transitions, roles per stage, remarks required | S22 Stages | The 5 stages above |
| Hold-time rules (start event, stop event, limit hh:mm, warn %) | S22 Hold-time rules | 4 rules, one per stage, 1 h each |
| Signature routing | S22 Signature routing | Initiator → Review → Approval |
| Barcode format per entity (prefix, location, year, sequence, check digit, Code 128 / QR) | S21 | RK-{cold room}-{seq3}, PL-{yy}-{seq6} |
| Storage detail (cold room / + rack / + pallet), terminology, company profile | S22 General | Cold room + rack + pallet |
| Security policy | S23 | 8 chars, 5 attempts, 30 min lock, 60-day expiry, last 3 passwords |

## 7. Screen inventory

| S | Screen | Roles | Stitch prompt | Phase |
|---|---|---|---|---|
| S01 | Login | all | 1 | P1 |
| S02 | Change password | all | 1 | P1 |
| S03 | Session lock / re-authenticate | all | 1 | P1, P10 |
| S04 | E-signature dialog (+ re-authentication variant) | Initiator, HOD, QA, Admin | 7 | P8 |
| S05 | Dashboard (Initiator; HOD/QA variant) | Initiator, HOD, QA | 2 | P6, P7 |
| S06 | Binder list | Initiator, HOD, QA | 3 | P6 |
| S07 | Binder create / edit | Initiator | 3 | P6 |
| S08 | Binder detail | Initiator, HOD, QA | 4 | P6–P8 |
| S09 | Movement dialogs | Initiator | 4 | P7 |
| S10 | Cold room map | Initiator, HOD, QA | 5 | P7 |
| S11 | Scan and lookup | Initiator | 5 | P7 |
| S12 | Reports hub (previews S13, S14, S16) | Initiator, HOD, QA | 6 | P9 |
| S13 | Cold room inventory report | Initiator, HOD, QA | 6 | P9 |
| S14 | Movement and hold-time report | Initiator, HOD, QA | 6 | P9 |
| S15 | Batch report (A4 PDF layout) | Initiator, HOD, QA | 6 | P9 |
| S16 | Active user list | Admin, QA | 6 | P9 |
| S17 | Audit trail viewer | Admin, QA | 7 | P2 |
| S18 | User management | Admin | 8 | P3 |
| S19 | Groups and access rights | Admin | 8 | P3 |
| S20 | Masters | Admin | 9 | P4 |
| S21 | Barcode designer and labels | Admin | 9 | P4 |
| S22 | Workflow designer (tabs: Stages, Hold-time rules, Signature routing, General) | Admin | 10, 11 | P5 |
| S23 | Security policy | Admin | 11 | P10 |
| S24 | Backup, restore and system status | Admin | 12 | P10 |

## 8. Roadmap (Anti Grativty phases)

| Phase | Goal |
|---|---|
| P0 | Foundation: shell, theme, services (storage, time, audit engine, crypto), seed data |
| P1 | Login, passwords, idle lock |
| P2 | Audit trail viewer |
| P3 | Users, groups, permissions |
| P4 | Masters and barcodes |
| P5 | Workflow, hold-time rules, configuration |
| P6 | Binders: list, form, detail, hold-time engine |
| P7 | Movements, scan, alerts |
| P8 | E-signatures and sign-off |
| P9 | Reports and PDFs |
| P10 | Security policy, backup/restore, system status |
| P11 | Hardening and demo |

## 9. Risks

- **Stitch style drift across screens:** lock the design system after Prompt 1, start every prompt with the reuse line, change one thing per refinement.
- **Export to Anti Grativty fails or arrives empty:** use the fallback in B5.
- **Anti Grativty forgets rules mid-project:** the spec lives in `/docs/SPEC.md`, every phase points to it, and a checkpoint runs after each phase.
- **Browser storage blocked in the preview:** the storage wrapper falls back to memory (data resets on reload).
- **Scope creep inside one prompt:** one phase at a time.

---

# PART B — Stitch

## B1. Rules of the road

- Light theme only; say so in the first prompt.
- Two or three screens per prompt. If Stitch makes fewer, reply: "You only generated N screens. Please generate all the screens I listed."
- Refine one thing per prompt and end with "Keep every other element unchanged."
- After Prompt 1, lock colours, fonts and spacing in Stitch's design-system panel if your version has one, and export `design.md` if offered.
- Every prompt from 2 on starts with the reuse line (already included below).

## B2. Prompts

### Prompt 1 — Brief + S01 Login, S02 Change password, S03 Session lock

```
Design a desktop-first web app (tablet-friendly, minimum width 768 px) called "Product Tracking System" for the Packing area of Company Pharmaceutical Limited (Biopharma Division). It replaces paper movement sheets: users record where filled pharmaceutical product is (received from filling, in a cold room, in visual inspection, in packing) while the system calculates hold-time clocks, raises alerts, keeps an audit trail and collects electronic signatures. It is a regulated GMP system, so the UI must feel precise, calm and trustworthy.

Roles: Admin, Initiator (floor operator who records movements), Department HOD (reviewer), QA (approver).
Sidebar by role. Initiator: Dashboard, Binders, Cold rooms, Scan, Reports. HOD: Dashboard, Binders, Cold rooms, Reports. QA: Dashboard, Binders, Reports, Audit trail. Admin: Users, Groups & rights, Masters, Barcodes, Workflow & hold-times, Security, Backup & system, Audit trail, Reports.

Visual style: clean, dense enterprise data app in the spirit of Linear and Stripe Dashboard. LIGHT THEME ONLY, do not generate a dark theme. White and very light grey surfaces, deep teal-blue primary (about #0F5F7A), slate text, subtle 1-px borders instead of heavy shadows, 8-px corner radius, 8-px spacing grid, 44-px minimum touch targets. Font Inter; monospace for lot numbers, batch numbers and barcodes. Status colours used consistently everywhere: green = within hold time / OK, amber = warning (80% or more of the limit used), red = hold time exceeded, grey = inactive / closed.

Rules for EVERY screen:
- Title each screen with its code, for example "S01 Login".
- Top bar: product name, server date-time as DD/MM/YYYY HH:MM (24-hour), user full name + role, idle-session countdown chip, alerts bell with count.
- All dates DD/MM/YYYY, times HH:MM, durations like "0h 48m".
- Every hold-time limit in the mock data is 1h (one per stage: Filling complete, Cold room storage, Visual inspection, Packing).
- A small "PROTOTYPE – NOT VALIDATED" ribbon at the bottom of the sidebar.
- Realistic mock data: products "Insulin Glargine 100 IU/mL", "Adalimumab 40 mg/0.8 mL", "Filgrastim 300 mcg/0.5 mL"; lots like LT-26A017; batches like B260117; cold rooms CR-01, CR-02; racks RK-CR01-001; pallets PL-26-000124; users like "Anita Shah (Initiator)".

Generate these 3 screens now:
1. S01 Login: User ID, masked password, Sign in button, message "2 of 5 attempts used", a locked-account state, a collapsible "Prototype demo accounts" box.
2. S02 Change password (shown at first login, on expiry and from the profile menu): current, new and confirm fields; live rule checklist (minimum 8 characters, upper case, number, special character, not one of the last 3 passwords); strength meter; note "Passwords expire every 60 days".
3. S03 Session lock overlay: "Session locked after 30 minutes of inactivity", user name, password field, Unlock button, countdown "You will be logged off in 04:32".
```

### Prompt 2 — S05 Dashboards

```
Using the existing design system and global rules (light theme only), generate:
1. S05 Initiator dashboard: 4 KPI cards (Products in cold rooms 18, Hold-time warnings 3, Hold-time EXCEEDED 1, Movements today 7); a large "Scan or type a barcode" input; a "Hold-time watchlist" table sorted by least time remaining (Product, Lot, Batch, Location, Hold rule such as "Cold room storage", Elapsed, Limit 1h, progress chip in green/amber/red); a "Recent movements" list with user and time; quick actions New binder, Load into cold room, Unload.
2. S05 HOD / QA dashboard variant: same KPI cards; replace quick actions with an "Awaiting my review" (or "Awaiting my approval") list showing Binder, Lot, Batch, Submitted by, Submitted on; add a small bar chart "Hold-time deviations per week".
```

### Prompt 3 — S06 Binder list, S07 Binder form

```
Using the existing design system and global rules (light theme only), generate:
1. S06 Binder list: search box "Search product, strength, lot, batch…"; filter chips for Status, Cold room, Department, Received date range; sortable table with Product, Strength, Lot No., Batch No., Received from filling, Status pill, Cold room / Rack / Pallet, Hold-time chip, Last movement; pagination; an empty state.
2. S07 Create / edit binder form, two columns: Product name (select), Strength, Lot No., Batch No., Date & time received from filling (defaults to now), Department (read-only), Status (read-only, from workflow). In edit mode add a required "Reason for change" field and a "Changes" summary listing each field as old → new before Save. Side card: "Audit trail – last 3 entries".
```

### Prompt 4 — S08 Binder detail, S09 Movement dialogs

```
Using the existing design system and global rules (light theme only), generate:
1. S08 Binder detail: header with product, strength, lot, batch, status pill and location breadcrumb (Cold room › Rack › Pallet); a row of hold-time clock cards (stage/rule name, started at, elapsed, limit 1h, progress bar, state chip OK / WARNING / EXCEEDED, one card in red showing 1h 12m of 1h); a vertical movement timeline (Received from filling → Loaded to CR-01 → Transferred CR-01 → CR-02 with remarks → Unloaded to Visual inspection) showing user, date-time and remarks; right panel with actions Load into cold room, Unload, Transfer, Move to next stage, Submit for review; tabs Timeline, Hold-times, Signatures, Audit trail.
2. S09 Movement dialogs, three modal variants: Load into cold room (cold room, rack, pallet scan field), Unload / withdraw (with a "Move to" stage select, default Visual inspection), Transfer (from → to). Each shows a read-only line "Recorded automatically: 22/11/2026 15:42", a mandatory Remarks textarea, and a Confirm button that stays disabled until remarks are entered.
```

### Prompt 5 — S10 Cold room map, S11 Scan

```
Using the existing design system and global rules (light theme only), generate:
1. S10 Cold room map: tabs for CR-01 and CR-02; a grid of racks, each expandable to its pallets; each pallet shows barcode, product + lot and a coloured hold-time dot; occupancy bar per rack; colour legend; barcode search box.
2. S11 Scan & lookup: a very large input "Scan or type barcode" and a result card that recognises a Rack, Pallet or Binder, shows what it contains and where it is, with buttons Open binder, Load here, Unload.
```

### Prompt 6 — S12 Reports hub, S15 Batch report

```
Using the existing design system and global rules (light theme only), generate:
1. S12 Reports hub: left filter panel (date range, period presets, department, person, rack) and four report cards: Products in cold room, Product movement & hold-time, Batch report, Active user list. Selecting a card shows a preview table on the right with buttons View, Print, Download PDF.
2. S15 Batch report print layout (A4 portrait): header with company name, division and report title; binder details block; hold-time summary table where exceeded rows are highlighted red; movement history table; signature block with three columns (Initiated, Reviewed, Approved) each showing full printed name, DD/MM/YYYY HH:MM and meaning; footer "Printed by Anita Shah on 22/11/2026 15:42 — Page 1 of 3" and a small line "Dataset checksum: 9F3A…C21B".
```

### Prompt 7 — S17 Audit trail, S04 E-signature

```
Using the existing design system and global rules (light theme only), generate:
1. S17 Audit trail viewer: filters (date-time range, user, action type, product, lot no., batch no.); table with Timestamp (DD/MM/YYYY HH:MM:SS), User, Action, Record, Field, Old value, New value, Reason; coloured badges for Login, Failed login, Auto log-off, Create, Modify, User management, Role/rights, Signature; a "Verify integrity" button with a green "Chain intact" result; Export and Print buttons; a quiet note "The audit trail is read-only and cannot be switched off".
2. S04 Electronic signature dialog: title "Electronic signature"; signer full name and User ID (read-only), password field, read-only meaning badge (Initiator / Review / Approval), record summary, automatic date-time, statement "I confirm this record is accurate and complete", buttons Sign and Cancel. Also show a re-authentication variant for admin actions (no meaning badge) and the resulting signature stamp "Signed by Priya Nair · 22/11/2026 15:42 · Review".
```

### Prompt 8 — S18 Users, S19 Groups

```
Using the existing design system and global rules (light theme only), generate:
1. S18 User management: table (User ID, Full name, Department, Group, E-signature meanings, Status pill Active / Locked / Disabled / Deactivated, Last login); toolbar with Add user, search, status filter; row actions Edit, Lock / Unlock, Deactivate / Reactivate, Reset password. Add/Edit side drawer: User ID (locked with an icon after creation), Full name, Department, Group, E-signature meanings, Reason for change; note "A deactivated User ID can never be reused".
2. S19 Groups & access rights: left list of groups (Admin, Initiator, Department HOD, QA); right permission matrix with rows Binders, Movements, Reports, Audit trail, Users, Masters, Workflow, Security, Backup and columns View, Create, Edit, Export/Print, Sign, Configure as toggles; banner "Every change is audit-logged with a reason".
```

### Prompt 9 — S20 Masters, S21 Barcode designer

```
Using the existing design system and global rules (light theme only), generate:
1. S20 Masters: tabs Department, Location (cold rooms & areas), Rack, Pallet; each tab a table with Code, Name, Parent (for example the cold room of a rack), Barcode, Status pill and row actions Edit / Deactivate (no delete); Add button and bulk "Generate barcodes".
2. S21 Barcode designer & label print: left side entity selector (Rack / Pallet / Binder), symbology (Code 128 / QR), format builder with reorderable segments (Prefix, Location code, Year, Running number with zero padding, Check digit) and separator; right side live barcode preview with human-readable text and the next 3 sample values; "Generate batch" with quantity; "Print labels" with size presets 50 × 25 mm and 100 × 50 mm.
```

### Prompt 10 — S22 Workflow designer (three tabs as three screens)

```
Using the existing design system and global rules (light theme only), generate 3 screens of "S22 Workflow designer". Every screen has the tab bar Stages | Hold-time rules | Signature routing | General and an "Export / Import configuration" button in the header.
1. Stages: horizontal flow Filling complete → Cold room storage → Visual inspection → Packing → Packed as editable stage cards (name, type, roles allowed, remarks required) with add / remove / reorder and arrows for allowed transitions.
2. Hold-time rules: table (Rule name, Start event, Stop event, Limit (hh:mm), Warn at %, Product filter, Active) plus an Add rule dialog; each row has a mini timeline start → stop; four rows, one per stage, each with limit 01:00 and warn at 80%: "Filling complete", "Cold room storage", "Visual inspection", "Packing", tagged "Default – Admin can edit". A note: "Limits apply to the time a binder spends in each stage."
3. Signature routing: ordered steps Initiator → Review (HOD) → Approval (QA) with Required toggles.
```

### Prompt 11 — S22 General tab, S23 Security policy

```
Using the existing design system and global rules (light theme only), generate:
1. S22 Workflow designer, General tab: terminology table (Default term / Your term for Binder, Cold room, Rack, Pallet, Area); storage detail radio (Cold room only / + Rack / + Rack and pallet); company profile (company name, division, report header).
2. S23 Security policy: grouped form. Password: minimum length 8, hard floor 6, require upper case / number / special character, password history 3, expiry 60 days. Session: idle lock 30 min, auto log-off after lock 5 min. Login: maximum failed attempts 5. Each field shows its allowed range. Footer with required "Reason for change" and password re-entry to save.
```

### Prompt 12 — S24 Backup and system status

```
Using the existing design system and global rules (light theme only), generate:
1. S24 Backup, restore & system status: status cards (Server time sync OK, offset +0 s; Company LAN server Connected; Last auto backup; Next scheduled backup); backup history table (Date-time, Type Auto / Manual, Size, Record counts, Checksum, Restore button); "Backup now" and "Download" buttons; restore confirmation dialog with password re-entry; a "Prototype tools" panel with a toggle "Simulate network failure".
2. S24 network-failure state: the same page with a full-width red banner "Network / communication failure — changes cannot be saved", disabled action buttons, and a re-authentication dialog "Connection restored — sign in again to continue".
```

## B3. Refinement examples

```
On "S08 Binder detail", make only this change: move the hold-time cards above the movement timeline. Keep every other element and the design system unchanged.
```
```
Make only this change across all generated screens: status pills become smaller, with a coloured dot and text. Keep everything else unchanged.
```

## B4. Review before export

- All 24 screens exist and carry their S-codes in the title.
- Dates read DD/MM/YYYY HH:MM everywhere; no dark-theme screens.
- Status colours are consistent (green / amber / red / grey).
- Every regulated action shows Reason, Remarks, or a signature/re-authentication step.
- Mock data shows 1h limits and includes at least one EXCEEDED hold-time row.

## B5. Hand off to Anti Grativty

1. In Stitch, select all finished screens. Users report that only screens carry over, not prototype links.
2. Use Stitch's export to Anti Grativty (one click; it moves the HTML and screen data). Check that every screen appears as a route.
3. **Fallback if the build fails or arrives empty:** download the zip (HTML, images, and `design.md` if offered). In Anti Grativty start a new app, attach those files, and paste:

```
These are Stitch HTML exports for a Next.JS app. Rebuild each HTML page as a routed page component. Extract the repeated parts (top bar, sidebar, tables, status pills, dialogs) into shared components and a theme file taken from design.md. Do not redesign anything. Static mock data only, no business logic yet.
```

4. Continue with Part C, Phase 0. The Master Spec is the "additional information" that turns the screens into a working app.

---

# PART C — Anti Grativty

## C1. Rhythm for every phase

1. Paste the phase prompt. 2. Test in the preview against its "Done when" list. 3. Paste the CHECKPOINT prompt. 4. Fix only failures, using the BUG template. 5. Export or save the project so you can roll back.

Progress: [ ] P0 [ ] P1 [ ] P2 [ ] P3 [ ] P4 [ ] P5 [ ] P6 [ ] P7 [ ] P8 [ ] P9 [ ] P10 [ ] P11

## C2. Phase 0 — paste this first (Master Spec + foundation)

```
You are building a browser-only PROTOTYPE of an electronic "Product Tracking System" for the Packing area of Company Pharmaceutical Limited (Biopharma Division). Work in small phases; I will send one phase prompt at a time. Build only what a phase asks for.

=== SPEC (save verbatim to /docs/SPEC.md before doing anything else) ===

# 1. Purpose
Tracks filled pharmaceutical product from "received from filling" through cold-room storage, visual inspection and packing. Calculates hold times automatically, alerts when limits are exceeded, keeps an audit trail, collects electronic signatures, produces reports. It replaces paper movement sheets. PROTOTYPE: data is local to the browser, compliance behaviour is simulated, nothing is validated. Show a permanent "PROTOTYPE – NOT VALIDATED – do not enter real GMP data" ribbon.

# 2. Visual source of truth
The imported Stitch screens are the design. Reuse their layout, colours, typography and components; extract shared components and a theme file. Never redesign. Light theme only.

# 3. Architecture
Next.JS, HashRouter, no server code. Folders: /src/config, /src/domain (pure logic), /src/api (mock endpoints), /src/services, /src/pages, /src/components, /docs.
- The UI talks ONLY to /src/api. /src/api is the ONLY layer that touches storage.
- Every endpoint is async (150–400 ms simulated latency) and returns {ok:true,data} or {ok:false,error:{code,message}}.
- Every mutating endpoint: check permission → validate → write → append audit entry → return.
- Storage: one wrapper; AES-GCM (Web Crypto, demo key) envelope to simulate "encrypted at rest"; in-memory cache with write-through; falls back to memory if localStorage throws. One repository per entity so storage can later be swapped for a real backend.
- Allowed libraries: react-router-dom, lucide-react, date-fns, jsbarcode, qrcode, jspdf, jspdf-autotable, recharts.
- Business logic lives in /src/domain as pure functions, with a self-test page at /#/dev/selftest (only with ?dev=1).

# 4. Config-first
Anything that differs between companies is configuration (editable in Admin screens, persisted, exportable as JSON), never hard-coded in UI logic: terminology (Binder, Cold room, Rack, Pallet, Area…), company profile, workflow stages and transitions, hold-time rules, signature routing, barcode formats, storage detail level, security policy, masters. Read every label from the terms dictionary. Seed the defaults from §6.

# 5. Data model
Role = ADMIN | INITIATOR | HOD | QA
User {id, userId (immutable, unique, never reused), fullName, departmentId, groupIds[], eSignMeanings[] (INITIATOR|REVIEW|APPROVAL), status (ACTIVE|LOCKED|DISABLED|DEACTIVATED), failedAttempts, mustChangePassword, passwordHash, salt, passwordHistory[], passwordChangedAt, lastLoginAt}
Group {id, name, role, permissions[], active}
Department {id, code, name, active}
Location {id, code, name, type (COLD_ROOM|AREA), departmentId?, active}
Rack {id, code, barcode, coldRoomId, active}
Pallet {id, code, barcode, rackId?, active}
Binder {id, productName, strength, lotNo, batchNo, departmentId, receivedFromFillingAt, stageId, coldRoomId?, rackId?, palletId?, areaId?, createdBy, createdAt, updatedAt, version, locked}   // status = label of the current stage
MovementEvent {id, binderId, type (RECEIVED|LOAD|UNLOAD|TRANSFER|STAGE_ENTER|STAGE_EXIT), stageId?, from?, to?, remarks, at, by}   // immutable
WorkflowStage {id, name, kind (START|STORAGE|PROCESS|END), order, nextStageIds[], allowedRoles[], remarksRequired}
HoldRule {id, name, startTrigger, stopTrigger, limitMinutes (default 60), warnAtPercent (default 80), productFilter?, active}   // triggers: RECEIVED | LOAD | UNLOAD | TRANSFER | STAGE_ENTER:<stageId> | STAGE_EXIT:<stageId>
HoldClock (derived, never stored) {binderId, ruleId, startedAt, stoppedAt?, elapsedMs, level (OK|WARNING|EXCEEDED)}
Alert {id, binderId, ruleId, level, raisedAt, ackBy?, ackAt?, ackRemarks?}
Signature {id, binderId, meaning (INITIATOR|REVIEW|APPROVAL), signerUserId, signerFullName, at}
SignRoute {steps:[{order, meaning, role, required}]}
BarcodeFormat {entity (RACK|PALLET|BINDER), symbology (CODE128|QR), segments:[{type (LITERAL|LOCATION_CODE|YEAR2|YEAR4|SEQ|DEPT_CODE), value?, pad?}], separator, seqStart, checkDigit}
AuditEntry {seq, at, userId, fullName, action, entityType, entityId, field?, oldValue?, newValue?, reason?, prevHash, hash}
SecurityPolicy {minLength 8, hardFloor 6, requireUpper, requireNumber, requireSpecial, historyCount 3, expiryDays 60, maxFailedAttempts 5, idleLockMinutes 30, autoLogoffAfterLockMinutes 5}
BackupSnapshot {id, at, type (AUTO|MANUAL), counts, checksum, payload}

# 6. Seed config and data (all editable by Admin; the flow follows the URS, the hold limit is the product owner's default, the rest is placeholder)
Stages (ids in brackets): Filling complete [filling-complete] (START) → Cold room storage [cold-room] (STORAGE) → Visual inspection [visual-inspection] (PROCESS) → Packing [packing] (PROCESS) → Packed [packed] (END). Cold room → cold room transfer allowed.
Hold rules (default: one per stage, each limitMinutes 60, warnAtPercent 80, "time spent in the stage"): "Filling complete" STAGE_ENTER:filling-complete → STAGE_EXIT:filling-complete; "Cold room storage" STAGE_ENTER:cold-room → STAGE_EXIT:cold-room; "Visual inspection" STAGE_ENTER:visual-inspection → STAGE_EXIT:visual-inspection; "Packing" STAGE_ENTER:packing → STAGE_EXIT:packing. Admin can edit limits and triggers and add rules at any time.
SignRoute: INITIATOR (Initiator) → REVIEW (HOD) → APPROVAL (QA), all required; sign-off opens when the binder reaches an END stage.
Barcode formats: RACK "RK-{COLDROOM_CODE}-{SEQ:3}", PALLET "PL-{YEAR2}-{SEQ:6}", Code 128. Storage detail: cold room + rack + pallet.
Users (all passwords "Demo@1234"): admin1 (Admin), init1 and init2 (Initiator), hod1 (HOD), qa1 (QA), multi1 (Initiator + HOD), newuser1 (must change password).
Masters: departments Packing, Visual Inspection, QA, IT; cold rooms CR-01, CR-02; areas Visual Inspection Area, Packing Area; 3 racks per cold room; 12 pallets.
Binders: 6 in different stages incl. one with an EXCEEDED clock, one WARNING, one fully signed. Fictional products only.

# 7. Business rules
R1 Time: all timestamps come from TimeService.now() (simulated company-server time = device time + adjustable offset); never call new Date() in feature code. Store ISO; display DD/MM/YYYY HH:MM (24 h); durations "Xd Yh Zm".
R2 Movements: load, unload and transfer always need non-empty remarks; stage advance needs them when the stage says so. Date-time is automatic, never typed. Events are immutable (corrections are new events). Creating a binder writes RECEIVED and STAGE_ENTER for the START stage. LOAD enters the STORAGE stage that follows the current stage; UNLOAD (withdrawal) leaves the STORAGE stage into the next stage chosen by the user (default: the next stage in the workflow); "Move to next stage" handles the remaining transitions. Every stage change writes STAGE_EXIT and STAGE_ENTER events, so each moment belongs to exactly one stage. Unload without a prior load is blocked.
R3 Hold time: for each active rule and binder, the clock starts at the first start-trigger event and stops at the next stop-trigger event; elapsed is recomputed from events, never stored. OK below warn %, WARNING from warn % up to 100 %, EXCEEDED at 100 % or more. One alert per level per clock; recheck every 30 s and on window focus. Acknowledging an alert needs remarks.
R4 Binder edits: every edit needs a "Reason for change" and writes field-level old/new values to the audit trail; lot + batch is unique; approved binders are read-only.
R5 Audit: append-only and hash-chained (hash = SHA-256(prevHash + canonical JSON of the entry)); no update/delete endpoint exists and no setting disables it. Log: login, logout, failed login, lock, auto-lock, auto log-off, create/modify/delete, user and role/rights management, config changes, signatures, report print/export, backup/restore, alert acknowledgement.
R6 Auth: User ID + password; lock after maxFailedAttempts; idle lock after idleLockMinutes (overlay needs the password), then auto log-off after autoLogoffAfterLockMinutes; first login forces a password change; rules come from SecurityPolicy but never below hardFloor; no reuse of the last historyCount passwords; expiry forces a change; only Admin resets passwords (temporary password, must change); User IDs are immutable and never reusable, even when deactivated. Passwords are stored as salted SHA-256 (demo only).
R7 Permissions: string permissions checked in one place, can(user, permission, resource). HOD sees only their own department.
R8 E-signature: user re-enters the password (User ID read-only); needs the meaning in eSignMeanings and the correct SignRoute step; stamp = full name + DD/MM/YYYY HH:MM + meaning. One person may not apply more than one meaning on the same binder (this also blocks multi-profile users acting in two roles on one record).
R9 Reports: filters are date range, period, department, person, rack. PDFs (jsPDF) carry a header (company, division, title, filters) and "Printed by {full name} on DD/MM/YYYY HH:MM — Page X of Y" on every page. Screen and PDF use one data source; PDFs show a dataset checksum.
R10 Barcodes: generated from BarcodeFormat, unique, immutable once issued; changing a format never alters issued codes; reprint needs a reason and is audited. Scanning = a text input that submits on Enter (keyboard-wedge scanners).
R11 Network failure: when simulated, show a red banner, writes fail with NETWORK_ERROR, failure and recovery are audited, and re-authentication is forced on recovery.
R12 Backups: auto snapshot on a timer (default 15 min; 1 min in dev), manual snapshot, JSON download; restore verifies the checksum, needs password re-entry, replaces stores and writes an audit entry. Snapshots include metadata (app version, time, record counts, checksum).
R13 No edit/delete of system records in UI or API; only appends and new versions.

# 8. Default permissions
ADMIN: user.manage, group.manage, master.manage, barcode.manage, workflow.configure, security.configure, backup.manage, audit.view, audit.export, report.active-users
INITIATOR: binder.view, binder.create, binder.edit, movement.perform, scan.use, alert.ack, report.view, report.print, sign.initiator
HOD: binder.view, report.view, report.export, report.print, report.generate, sign.review
QA: binder.view, report.view, report.export, report.active-users, audit.view, audit.export, sign.approval
Admin cannot create binders, record movements or sign. Groups hold editable copies of these sets.

# 9. Mock API (all in /src/api; paths are logical names)
Auth: POST /auth/login, /auth/logout, /auth/change-password, /auth/reverify, /auth/esign · GET /session · POST /session/heartbeat
Users: GET|POST /users · PATCH /users/:id (never userId) · POST /users/:id/lock|unlock|deactivate|reactivate|reset-password
Groups: GET|POST /groups · PATCH /groups/:id · PUT /groups/:id/permissions
Masters: GET|POST /masters/{departments|locations|racks|pallets} · PATCH /masters/:type/:id · POST /masters/:type/:id/activate|deactivate
Barcodes: GET|PUT /config/barcode-formats · POST /barcodes/generate · GET /barcodes/resolve?code= · POST /barcodes/:id/reprint
Config: GET|PUT /config/{terms|company|workflow|hold-rules|sign-route|storage-detail|security-policy} · GET /config/export · POST /config/import
Binders: GET /binders?q&product&strength&lot&batch&status&coldRoom&dept&from&to · POST /binders · GET|PATCH /binders/:id · GET /binders/:id/events · GET /binders/:id/hold-clocks
Movements: POST /binders/:id/load|unload|transfer|advance
Alerts: GET /alerts · POST /alerts/:id/ack
Signatures: GET /binders/:id/signatures · POST /binders/:id/sign
Reports: GET /reports/cold-room-inventory|movement-hold-time|active-users · GET /reports/batch/:binderId · POST /reports/log-print
Audit: GET /audit?from&to&user&action&entity&product&lot&batch · GET /audit/record/:entityId · GET /audit/verify
System: GET /system/time · GET /system/status · GET|POST /system/backups · POST /system/backups/:id/restore · POST /system/simulate/network

# 10. Working agreement for every phase
- Build only what the phase lists; do not touch unrelated pages except to wire navigation.
- Order: domain logic and endpoints first, then the page, then audit hooks, then end with a short "How to test" list.
- After each phase append what was built and what is pending to /docs/PROGRESS.md.
- Ask me before changing anything in this SPEC.
=== END SPEC ===

NOW DO PHASE 0 — Foundation (no business features yet):
1. Save the SPEC above verbatim to /docs/SPEC.md.
2. Create the folder structure from §3, HashRouter, the role-aware sidebar and top bar from the Stitch layout (server date-time DD/MM/YYYY HH:MM, user chip, idle chip and alerts bell as placeholders) and the PROTOTYPE ribbon.
3. Extract theme tokens (colours, fonts, radii, status colours) and shared components: Button, Input, Select, Modal, Drawer, DataTable, StatusPill, HoldChip, Toast, AlertBanner, ConfirmDialog, ReasonDialog.
4. Build services: storage wrapper, TimeService, format helpers (fmtDateTime, fmtDuration), crypto helper (SHA-256 + salt, AES-GCM), AuditService (append-only, hash-chained, no UI yet), permission engine, API wrapper (latency, NETWORK_ERROR switch), terms dictionary.
5. Load the §6 seed config and data on first run. Add a dev menu (?dev=1) with a temporary role switcher and "Reset all data".
6. Every Stitch screen (S01–S24) exists as a routed placeholder page using its Stitch layout with static data.
Done when: all routes render; the sidebar changes with the dev role switcher; reset works; no console errors.
```

## C3. Phases 1–11 (paste one at a time)

### Phase 1 — Authentication and session (S01–S03)

```
PHASE 1 — Authentication & session (S01, S02, S03). Follow /docs/SPEC.md.
Endpoints: POST /auth/login, /auth/logout, /auth/change-password, /auth/reverify; GET /session; POST /session/heartbeat.
Build: login with masked password and "n of 5 attempts used"; locked-account message; forced change-password at first login and on expiry, plus voluntary change from the profile menu, with the live rule checklist; idle-lock overlay with countdown chip in the top bar; auto log-off after the grace period; route guards. Remove the Phase 0 role switcher (keep it only under ?dev=1). Under ?dev=1 allow shortening the idle lock to 1 minute.
Rules: R6. Audit: login, logout, failed login, account locked, auto-lock, auto log-off, password change.
Done when: 5 wrong passwords lock the user; newuser1 must change password at first login; reusing one of the last 3 passwords is blocked; weak passwords are rejected; idle lock then auto log-off work; every event above is in the audit store.
```

### Phase 2 — Audit trail viewer (S17)

```
PHASE 2 — Audit trail viewer (S17). Follow /docs/SPEC.md.
Endpoints: GET /audit (date-time range, user, action, entity, product, lot, batch), GET /audit/record/:entityId, GET /audit/verify.
Build: the viewer with filters; a reusable per-record audit drawer (used later on binder pages); "Verify integrity" (recompute the chain, report intact or the first broken seq); export CSV and PDF with header, filter criteria and "Printed by … Page X of Y". No edit/delete UI or endpoint and no switch to disable the trail.
Permissions: audit.view / audit.export (Admin and QA by default).
Done when: Phase 1 events appear and the filters work; the PDF carries printed-by, date-time and page numbers; with ?dev=1 a "corrupt one row" button makes Verify fail.
```

### Phase 3 — Users, groups, permissions (S18, S19)

```
PHASE 3 — Users, groups & permissions (S18, S19). Follow /docs/SPEC.md.
Endpoints: GET|POST /users; PATCH /users/:id; POST /users/:id/lock|unlock|deactivate|reactivate|reset-password; GET|POST|PATCH /groups; PUT /groups/:id/permissions.
Build: user table + drawer; group list + permission matrix; fixed roles Admin, Initiator, Department HOD, QA; groups carry editable permission sets.
Rules: User ID is read-only after creation; a deactivated User ID can never be reused; only Admin resets passwords (temporary password shown once, must change at next login); group and e-signature meanings can be changed; every change needs a Reason and is audited with old → new values; the permission engine reads group permissions.
Done when: a deactivated user's ID cannot be created again; lock/unlock works; changing a group's permission changes what that user sees after re-login; user-management and role/rights changes are filterable in the audit viewer and export to PDF.
```

### Phase 4 — Masters and barcodes (S20, S21)

```
PHASE 4 — Masters & barcodes (S20, S21). Follow /docs/SPEC.md.
Endpoints: GET|POST|PATCH /masters/{departments|locations|racks|pallets}; POST /masters/:type/:id/activate|deactivate; GET|PUT /config/barcode-formats; POST /barcodes/generate; GET /barcodes/resolve; POST /barcodes/:id/reprint.
Build: master tabs (create, edit, deactivate/activate, no delete); barcode format designer (segments, separator, padding, check digit, Code 128 / QR, live preview, next 3 values); automatic unique rack and pallet barcodes (single and bulk); label print (50 × 25 mm and 100 × 50 mm presets) via jsPDF.
Rules: R10; edits need a reason and are audited; codes are validated for uniqueness.
Done when: changing the RACK format affects only new racks; 20 pallet barcodes generate with no duplicates; printed labels scan as Code 128 and QR; resolve() finds a seeded pallet.
```

### Phase 5 — Workflow, hold-time rules, configuration (S22)

```
PHASE 5 — Workflow, hold-time rules & configuration (S22). Follow /docs/SPEC.md.
Endpoints: GET|PUT /config/{workflow|hold-rules|sign-route|storage-detail|terms|company}; GET /config/export; POST /config/import.
Build: the four S22 tabs. Stages: add, edit, reorder, remove, roles, remarks required, allowed next stages. Hold-time rules: start and stop triggers picked from existing events/stages, limit entered as hh:mm and stored in minutes, warn %, product filter, active; the four default 1-hour rules from SPEC §6 are editable. Signature routing. General: terminology, storage detail level, company profile. Config export/import as JSON.
Rules: validate exactly one START and at least one END, no unreachable stages, triggers must reference existing stages; each change needs a Reason, bumps a config version and is audited; config changes never rewrite past events.
Done when: validation blocks a flow with two START stages; a hold-time limit can be set to 00:02 and back to 01:00; renaming "Binder" to "Lot Record" updates every existing page; export → reset data → import restores the configuration. (Stages and rules added here are exercised in Phases 6–7.)
```

### Phase 6 — Binders (S05 basic, S06–S08)

```
PHASE 6 — Binders: list, form, detail (S06, S07, S08, S05 basic). Follow /docs/SPEC.md.
Endpoints: GET /binders (q, product, strength, lot, batch, status, coldRoom, dept, from, to); POST /binders; GET|PATCH /binders/:id; GET /binders/:id/events; GET /binders/:id/hold-clocks.
Build: list with keyword search, filters, sorting, pagination; create form (RECEIVED and STAGE_ENTER events created automatically; "received from filling" defaults to server time and can only be changed with a reason); edit form with Reason for change and field-level diff; detail page with location breadcrumb, read-only movement timeline, hold-clock cards from the pure hold-time engine in /src/domain, tabs (Timeline, Hold-times, Signatures [empty], Audit trail using the Phase 2 drawer); dashboard KPIs and watchlist.
Rules: R1, R3, R4, R7; status = label of the current stage; binder department = creator's department; HOD sees own department only.
Done when: a created binder is searchable by product, strength, lot, batch and date; saving an edit without a reason is blocked; the audit trail shows old → new per field; the self-test page passes 6 hold-clock scenarios (not started, running OK, warning, exceeded, stopped, rule with product filter).
```

### Phase 7 — Movements, scan, alerts (S09–S11, S05)

```
PHASE 7 — Movements, scan & alerts (S09, S10, S11, S05 widgets). Follow /docs/SPEC.md.
Endpoints: POST /binders/:id/load|unload|transfer|advance; GET /barcodes/resolve; GET /alerts; POST /alerts/:id/ack.
Build: movement dialogs (mandatory remarks; read-only automatic date-time; cold room → rack → pallet according to the storage detail level; scan field fills rack/pallet); Unload also asks which stage comes next (default: the next stage in the workflow); relocate between cold rooms (transfer, from → to); advance stage per workflow and allowed roles; cold room map (cold room → racks → pallets, occupancy, hold-time dots); global scan box that opens the matching rack, pallet or binder; alerts (bell with count, toast on new WARNING/EXCEEDED, dashboard watchlist, acknowledge with remarks); 30-second clock ticker.
Rules: R2, R3; every stage change writes STAGE_EXIT and STAGE_ENTER events; a pallet cannot be in two places; a rack must belong to the chosen cold room.
Done when: the cycle Received → Load → Transfer → Unload (→ Visual inspection) → Advance (→ Packing → Packed) works with remarks; after setting "Cold room storage" to 00:02 in S22, a loaded binder raises WARNING then EXCEEDED; scanning a seeded pallet opens it.
```

### Phase 8 — E-signatures and sign-off (S04)

```
PHASE 8 — E-signatures & sign-off (S04, S08 Signatures tab). Follow /docs/SPEC.md.
Endpoints: POST /auth/esign; GET /binders/:id/signatures; POST /binders/:id/sign.
Build: reusable e-signature dialog (User ID read-only, password, meaning badge, statement of intent) plus the re-authentication variant for sensitive admin actions; sign-off chain from SignRoute, available once the binder reaches an END stage; signature stamps (full printed name, DD/MM/YYYY HH:MM, meaning) on the binder page; "Return with remarks" for HOD and QA; approved binders become read-only; profile switcher for multi-profile users (multi1).
Rules: R8; signing out of order is blocked; a wrong password counts as a failed attempt and is audited.
Done when: init1 signs → hod1 reviews → qa1 approves; multi1 is blocked from applying a second meaning on the same binder; an approved binder cannot be edited.
```

### Phase 9 — Reports and PDFs (S12–S16)

```
PHASE 9 — Reports & PDFs (S12–S16). Follow /docs/SPEC.md.
Endpoints: GET /reports/cold-room-inventory|movement-hold-time|active-users; GET /reports/batch/:binderId; POST /reports/log-print.
Build: reports hub with filters (date range, period, department, person, rack) and preview; the four reports; PDF generation per R9 with the signature block on the batch report, red hold-time exceedances and the dataset checksum; every print/download is audited.
Permissions: Initiator view + print; HOD view, download, print, generate; QA view + download; active-user list for Admin and QA.
Done when: the batch report PDF matches the screen row for row; the checksum on the PDF equals the on-screen checksum; QA has Download but no Print.
```

### Phase 10 — Security policy, backup, system status (S23, S24)

```
PHASE 10 — Security policy, backup/restore & system status (S23, S24). Follow /docs/SPEC.md.
Endpoints: GET|PUT /config/security-policy; GET /system/time; GET /system/status; GET|POST /system/backups; POST /system/backups/:id/restore; POST /system/simulate/network.
Build: policy editor with allowed ranges (minimum length ≥ hard floor 6, history 0–12, expiry 0–365 days where 0 = off, failed attempts 3–10, idle lock 1–120 min) with Reason and password re-entry on save; backups (timer, manual, history with checksum and counts, JSON download) and restore (checksum check → re-authentication → restore → audit); status cards (server-time offset, LAN connection mock, last and next backup); network-failure simulation (banner, blocked writes, audit, forced re-authentication on recovery); an alarm centre listing recent system alarms.
Rules: R11, R12.
Done when: changing the policy changes the Phase 1 login/password behaviour; a backup can be restored and the audit shows it; simulated network loss blocks saving and recovery asks for the password.
```

### Phase 11 — Hardening and demo

```
PHASE 11 — Hardening & demo. Follow /docs/SPEC.md.
Tasks: walk through the requirement table below and write /docs/RTM_STATUS.md marking each ID Built / Simulated / Deferred / Gap; fix the gaps; keyboard access and focus traps in dialogs; empty, loading and error states; a scripted "Demo day" dataset behind ?dev=1; no raw IDs or console errors on any page.
Done when: the demo script runs end to end.
[Paste the Part D table here]
```

## C4. Checkpoint and bug templates

```
CHECKPOINT — Do not add features. 1) List the files you changed. 2) Check this phase's "Done when" items one by one and report pass/fail. 3) Quickly re-check earlier phases and report regressions. 4) Confirm every mutating endpoint writes an audit entry. 5) Fix only the failures you found.
```
```
BUG — Page: S__ · Role: __ · Steps: 1… 2… · Expected: … · Actual: … · Console error: …  Fix only this; do not refactor other files.
```

## C5. After the prototype

Anti Grativty can wire up Firebase, but its generated security rules are default-deny, with users reaching only their own data. That is a poor fit for shared, role-based GMP records, so the backend and authentication design is a production-phase decision. The real system needs the full CSV path under SOP MO/QA/00003 (URS → specifications → IQ/OQ/PQ → RTM).

---

# PART D — Requirement traceability

**Mode:** B = built with working logic · S = simulated · D = deferred. **Totals:** 55 B · 9 S · 7 D.

| ID | Requirement (short) | Pri | Where | Phase | Mode |
|---|---|---|---|---|---|
| UBUS-1 | Masters: department, location, user, group, rack, pallet | E | S18, S19, S20 | P3, P4 | B |
| UBUS-2 | Binder: product, lot, batch, status, cold room, area; easy retrieval | E | S06–S08 | P6 | B |
| UBUS-3 | Configurable workflow (Attachment-01) | E | S22 | P5 | B |
| UBUS-4 | Auto-generated unique rack and pallet barcodes | E | S20, S21 | P4 | B |
| UBUS-5 | Search by product, strength, date received, lot, batch | E | S06, S11 | P6, P7 | B |
| UBUS-6 | Relocate product between cold rooms | E | S09, S10 | P7 | B |
| UBUS-7 | Initiator product details; auto load/unload date-time; status | E | S07–S09 | P6, P7 | B |
| UBUS-8 | Initiator creates/edits product details | E | S07 | P6 | B |
| UBUS-9 | Remarks on load, withdrawal, transfer | E | S09 | P7 | B |
| UBUS-10 | Filter by product, strength, lot, batch | E | S06 | P6 | B |
| UBUS-11 | Initiator views hold time and batch report | E | S08, S14, S15 | P6, P9 | B |
| UBUS-12 | Alert when hold time is exceeded | E | S05, S08, bell | P7 | B |
| UBUS-13 | Initiator prints batch report | E | S15 | P9 | B |
| UBUS-14 | HOD views, downloads, prints, generates reports | E | S12–S15 | P9 | B |
| UBUS-15 | QA views and downloads batch report | E | S15 | P9 | B |
| URPT-1 | Encrypted data; no edit/delete of electronic data | E | Storage layer, API | P0 | S |
| URPT-2 | Accurate, complete, human-readable, non-editable copies | E | S12–S16 (PDF) | P9 | B |
| URPT-3 | Initiator views reports | E | S12–S15 | P9 | B |
| URPT-4 | Printed-by, print date-time, page number on prints | E | PDF header/footer | P9 | B |
| URPT-5 | Printed copy matches system data | E | Dataset checksum | P9 | S |
| URPT-6 | Reports filtered by date, period, department, person, rack | E | S12–S14 | P9 | B |
| URPT-7 | Active user list report | E | S16 | P9 | B |
| UDIT-1 | Date-time from company server | E | TimeService, top bar, S24 | P0, P10 | S |
| UDIT-2 | Connect to company LAN server | E | S24 status card only | P10 | D |
| UDMI-1 | No migration (no existing system) | E | Seed data only | P0 | D |
| UDBK-1 | Auto and manual backups incl. metadata | E | S24 | P10 | S |
| UDBK-2 | Restore complete records incl. metadata | E | S24 | P10 | S |
| UALR-1 | Error/alarm message on any adverse event | E | Toasts, banners, alarm centre | P0, P10 | B |
| UALR-2 | Network-failure notice; re-authenticate to resume | E | S03, S24 | P10 | S |
| UUID-1 | Two identification components (User ID + password) | E | S01 | P1 | B |
| UUID-2 | Individual user IDs with privileges | E | S18, S19 | P3 | B |
| UUID-3 | Admin locks, unlocks, disables, reactivates users | E | S18 | P3 | B |
| UUID-4 | Deactivated ID can never be reused | E | S18 | P3 | B |
| UUID-5 | Edit user details (group, e-signature level) | E | S18 | P3 | B |
| UUID-6 | User ID cannot be renamed | E | S18 | P3 | B |
| UUID-7 | Session lock after idle time (30 min) | E | S03 | P1 | B |
| UUID-8 | ID lock after failed logins (5) | E | S01, S18 | P1 | B |
| UPWD-1 | Configurable length/complexity (8, upper, number, special) | E | S02, S23 | P1, P10 | B |
| UPWD-2 | Password entry masked | E | S01, S02, S04 | P1 | B |
| UPWD-3 | Never fewer than 6 characters | E | S23 (hard floor) | P1, P10 | B |
| UPWD-4 | Forced change at first login | E | S02 | P1 | B |
| UPWD-5 | No reuse of last 3 passwords | E | S02 | P1 | B |
| UPWD-6 | Users change own password | E | S02 | P1 | B |
| UPWD-7 | Forced change every 60 days | E | S02, S23 | P1, P10 | B |
| UPWD-8 | Only Admin resets passwords | E | S18 | P3 | B |
| UUSR-1 | Roles: Admin, Initiator, HOD, QA | E | S19 | P3 | B |
| UUSR-2 | Configurable privileges per group; actions attributable | E | S19 | P3 | B |
| UUSR-3 | Block one person acting in several profiles on a record | E | S04, S08 | P8 | B |
| UAUD-1 | Secure, computer-generated, time-stamped audit trail | E | Audit engine, S17 | P0, P2 | S |
| UAUD-2 | Track create/modify/delete: action, who, when, reason, history kept | E | Audit engine, reason dialogs | P0, P3, P6 | B |
| UAUD-3 | Trail outside control of all users and admins | E | No UI/API to alter | P0 | S |
| UAUD-4 | Trail protected from modification/deletion | E | Hash chain + Verify | P0, P2 | S |
| UAUD-5 | Login details recorded | E | S01 → S17 | P1 | B |
| UAUD-6 | Failed access attempts logged | E | S01 → S17 | P1 | B |
| UAUD-7 | Export and print in human-readable form | E | S17 | P2 | B |
| UAUD-8 | Auto log-off captured | E | S03 → S17 | P1 | B |
| UAUD-9 | Audit view per record | E | S08 tab, S17 drawer | P2, P6 | B |
| UAUD-10 | Trail cannot be turned off | E | No setting exists | P0 | B |
| UAUD-11 | Filtered view/print (date-time, product, lot, batch) | E | S17 | P2 | B |
| UAUD-12 | User-management events captured | E | S18 → S17 | P3 | B |
| UAUD-13 | Role/rights events captured; PDF with printed-by, date-time | E | S19 → S17 | P2, P3 | B |
| UESR-1 | Two components to execute a signature | E | S04 | P8 | B |
| UESR-2 | Each e-signature unique to one person | E | S04, S18 | P3, P8 | B |
| UESR-3 | Signed records show full name, date-time, meaning | E | S08, S15 | P8, P9 | B |
| UESR-4 | Route e-signature workflow per Attachment-01 | I | S22, S08 | P5, P8 | B |
| UDOC-1 | Vendor user/operational manual | E | Vendor deliverable | — | D |
| UDOC-2 | Vendor end-user training | E | Vendor deliverable | — | D |
| USPT-1 | Software and database licences | E | Vendor deliverable | — | D |
| USPT-2 | AMC or SLA | I | Vendor deliverable | — | D |
| UOTH-1 | Trend Micro antivirus compatibility | E | Environment check at IQ | — | D |
| UOTH-2 | Date-time format DD/MM/YYYY HH:MM | E | Format helpers, all screens | P0 | B |

---

# PART E — Demo, open questions, sources

## E1. Demo script (about 15 minutes)

1. Log in as `admin1`: show users and groups; lock a test user with 5 wrong passwords, then unlock.
2. Masters and barcodes: generate 5 rack labels; change the RACK format and generate again.
3. Workflow designer: show the four default 1-hour hold-time rules; set "Cold room storage" to 00:02 for the demo; add a "Labelling" stage.
4. Log in as `init1`: create a binder (Insulin Glargine, lot, batch).
5. Load into CR-01 with remarks; the "Cold room storage" clock starts; WARNING then EXCEEDED fire within about two minutes.
6. Transfer CR-01 → CR-02; scan a pallet barcode.
7. Unload into Visual inspection, advance to Packing → Packed; sign as Initiator.
8. `hod1` reviews, `qa1` approves; show `multi1` blocked from a second signature.
9. Print the batch report PDF and compare the checksum; open the audit trail and run Verify integrity (then the dev "corrupt row" test).
10. Idle lock (1 min), simulated network failure with re-authentication, backup and restore.

## E2. Open questions for the URS owner

1. Please supply Attachment-01 (it defines the e-signature routing, UESR-4).
2. Is 1 hour per stage the final default, and should limits differ by product?
3. What exactly is a "Binder", and is uniqueness by lot, batch, or both?
4. Barcode standard: symbology, content, and who scans what?
5. Is an e-signature needed on every movement or only at sign-off?
6. Should HOD visibility be limited to their department?
7. How should users with multiple profiles be handled (UUSR-3)?
8. How many cold rooms, racks and pallets, and is capacity tracking needed?

## E3. Prototype is not a validated system

This prototype demonstrates behaviour for stakeholder review. It is not 21 CFR Part 11 compliant, not validated, and must not hold real GMP data.

## E4. Sources

- Stitch prompting tips: https://discuss.ai.google.dev/t/stitch-prompt-guide/83844
- Multi-screen method for Stitch: https://medium.com/@cengizdonmez/i-designed-a-multi-screen-app-in-google-stitch-heres-my-entire-process-7e73c20aaf83
- Stitch 1-click export to Anti Grativty: https://alternativeto.net/news/2025/11/google-stitch-adds-1-click-export-to-ai-studio-for-faster-workflows
- Stitch export contents (HTML, images, design.md): https://www.mindstudio.ai/blog/google-stitch-2-0-ai-design-tool
- Export problems reported by users: https://discuss.ai.google.dev/t/stitch-design-breaking-in-ai-studio-when-exported/169554
- Anti Grativty Firebase integration: https://firebase.google.com/docs/ai-assistance/ai-studio-integration