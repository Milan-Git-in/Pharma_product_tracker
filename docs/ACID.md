# ACID foundation

This repository contains infrastructure and removable `Acid*` test fixtures only; they are not application/business models. The integration suite uses the same `DATABASE_URL` and `app_rw` role as the Next.js runtime:

```sh
npm run test:acid
```

The command builds a one-shot test image and runs Vitest on the private dev Compose network. The suite deliberately exercises real PostgreSQL locking, constraints, timeouts, and isolation behavior.

Verified on the dev laptop through Docker Desktop with `npm run test:acid`: **4 test files passed, 16 tests passed**. It includes the negative controls described below and the PostgreSQL product-movement fixture.

The Rack-based movement update was verified separately on the dev laptop through Docker Desktop: `tests/acid/product-movement.test.ts` passed (**1 test**). It covers missing/invalid cold-room Rack rejection without partial writes, optional Equipment at a non-cold-room destination, Rack persistence to trays and movement events, and the excursion boundary history.

## Atomicity

**Mechanism and settings:** Multi-statement work runs through `withTx` in `lib/db/tx.ts`, with explicit Prisma `maxWait` and `timeout`. `withIdempotency` stores the key, request hash, status, response, and operation in that same transaction. A thrown error rolls the entire transaction back. The callback may run again after a serialization failure or deadlock; keep external side effects out of it. Keep `fsync=on`, `synchronous_commit=on`, and `full_page_writes=on`.

**Evidence:** `npm run test:acid` exercises a debit followed by an injected exception before credit; both balances remain unchanged and the non-transient callback runs once. The non-transactional control leaves the first successful statement committed after a later statement fails. The concurrent idempotency case sends the same key/hash 20 times and verifies one operation and the same stored response for every caller; a direct-operation control applies the increment twice.

**Failure behavior:** An application crash before commit rolls back the transaction. If the commit succeeds but its response is lost, retry with the same idempotency key and request hash to replay the stored result. A different request hash for that key returns HTTP-style status `409`.

## Consistency

**Mechanism and settings:** PostgreSQL enforces a nonnegative `AcidAccount.balance`, positive transfer amount, distinct transfer accounts, foreign keys with `ON DELETE RESTRICT`, unique transfer request IDs, and indexes on all fixture foreign keys. `app_rw` receives DML only; DDL and `_prisma_migrations` remain inaccessible. The fixture constraints are in a raw SQL migration because Prisma 6's schema language does not declare `CHECK` constraints.

**Evidence:** `npm run test:acid` attempts negative balance, invalid foreign key, duplicate request ID, and same-account transfer writes. It also verifies that a duplicate failing statement rolls back preceding work in its transaction; the outside-transaction control leaves that preceding write committed. The 1,000-transfer test checks conservation, nonnegative balances, one transfer per request ID, equal ledger debits/credits, and no orphan ledger rows.

**Failure behavior:** A constraint or permission violation aborts the statement, and a surrounding transaction rolls back all earlier writes in that unit of work. The application must report the error; it must not convert failed writes into success-shaped responses.

## Isolation

**Mechanism and settings:** `withTx` defaults to PostgreSQL `READ COMMITTED`, allows `REPEATABLE READ` and `SERIALIZABLE`, and retries only SQLSTATE `40001` (serialization failure), `40P01` (deadlock), and Prisma's corresponding `P2034` transaction-conflict code. Retries use capped exponential backoff with full jitter and log the attempt, exposed SQLSTATE (or `unavailable` when Prisma only exposes `P2034`), and Prisma code. No other error is retried. The role defaults are `app_rw` statement timeout 15s, lock timeout 5s, idle-in-transaction timeout 30s; `app_owner` has no statement timeout and a 10s lock timeout.

**Evidence:** `npm run test:acid` uses two real transactions to provoke `40P01` from opposite row-lock order and verifies helper retries; consistent lock order has no retries. It forces write skew at `READ COMMITTED`, then uses concurrent serializable transactions to provoke actual PostgreSQL `40001` and verifies `withTx` retries until the invariant holds. Lost-update controls compare 200 atomic increments with a coordinated stale read-modify-write. Timeout tests cover statement cancellation, lock timeout, and idle transaction termination.

**Failure behavior:** Deadlock victims and serialization failures may be retried. Validation, permission, timeout, and application errors are not retried by `withTx`. Transactions must be short, and external/non-transactional side effects must be performed only after commit or made independently idempotent.

## Durability

**Mechanism and settings:** PostgreSQL data checksums are enabled. Keep `fsync`, `synchronous_commit`, and `full_page_writes` enabled; PostgreSQL uses WAL recovery on restart. The app and migrate services use the internal Docker network, and runtime work uses `app_rw`.

**Evidence:** Run `bash scripts/crash-test.sh` against the dev Compose stack. It commits paired rows, records returned IDs only after acknowledged commits, forcibly kills the PostgreSQL container with `SIGKILL`, waits for healthy recovery, and checks every acknowledged ID plus every multi-row transaction. Measured local result: **120/120 acknowledged IDs persisted, no partial multi-row transaction, 12,015ms to healthy recovery**.

This demonstrates process/container crash recovery, **not power-loss durability**. Docker Desktop adds a virtualization/storage layer. Validate power-loss behavior on the target Linux server with `pg_test_fsync` and power-loss-protected storage or a UPS.

**Failure behavior:** A database process crash triggers WAL replay; the measured recovery time is reported by the script. On disk full, PostgreSQL may stop accepting writes; alert on disk capacity and database health, and restore capacity before resuming. No replica is configured here; do not read from a replica when read-your-writes is required because replica lag can return stale state.

## Contention benchmark (dev laptop)

The test suite runs 100 contending atomic increments on the same row under each isolation level, using the same `withTx` timeouts and retry policy. It prints elapsed throughput, p95 per-operation latency, and retry count as `[acid-benchmark:dev-laptop]`. These measurements are environment-specific and are not production capacity claims.

| Isolation | Throughput (ops/s) | p95 (ms) | Retries (rate) |
|---|---:|---:|---:|
| READ COMMITTED | 123.70 | 19.87 | 0 (0%) |
| SERIALIZABLE | 50.78 | 57.19 | 50 (50%) |

## Authentication transactions and audit chain

The server-only auth routes use Argon2id verification before opening a database transaction. A 32-byte base64url idempotency key is required; the request hash is HMACed with `AUTH_SESSION_HMAC_KEY`, and the session token is deterministically derived from that key and a random session ID. The idempotency response stores only the session ID; `AuthSession` stores only the SHA-256 token hash. Replaying a successful login can therefore reconstruct the same cookie without storing a bearer token in PostgreSQL. All idempotency records expire seven days after creation; expired keys are replaceable, while the indexed cleanup deletes in batches of up to 5,000 rows per transaction. Pre-existing records receive a one-time seven-day grace period from this migration.

Failed-attempt increments, the five-attempt account lock, session creation/revocation, login/logout audit entries, the audit-chain head, and their idempotency responses are written within PostgreSQL transactions. Login password verification and other CPU work remain outside those transactions. The current policy uses an eight-hour absolute session lifetime and a 30-minute idle timeout; these are implementation defaults, not separately approved retention or regulatory policies.

Audit appends take one transaction-scoped PostgreSQL advisory lock, allocate the audit sequence, calculate SHA-256 over a canonical JSON representation of every audit field plus the previous hash, insert the immutable entry, and advance the singleton chain head in the same transaction. The new migration revokes `UPDATE`, `DELETE`, and `TRUNCATE` on `AuditEntry` from `app_rw`; it also prevents deleting/truncating `AuditChainHead` while retaining the update permission required for appends. `verifyAuditChain()` scans in keyset batches inside a consistent `REPEATABLE READ` transaction and checks predecessor links, every entry hash, and the final chain head. `GET /api/admin/audit/verify` exposes this check to authenticated users with `audit.view`.

The user and group administration screens now use session-protected routes (`/api/admin/users` and `/api/admin/groups`). Reads return explicit, credential-free DTOs and are bounded at 10,000 users, 2,000 groups, and 1,000 departments. Mutations require same-origin, CSRF, a fresh idempotency key, and the relevant database-derived permission; profile/group changes, relationship replacement, version increments, audit appends, and user-session revocation where required commit together. User/group edits use optimistic version checks. Generated temporary passwords are encrypted in idempotency response JSON using a key derived from the auth HMAC secret, then returned to the authorized requester; plaintext is not stored in PostgreSQL.

**Evidence:** `tests/acid/auth-audit.test.ts` checks chained hashes, transactional rollback of entries and head state, session token hash-only storage, atomic failed-attempt lockout, and runtime-role denial of audit updates/deletes. `tests/unit/auth.test.ts` checks Argon2id password verification, encrypted idempotent secret responses, idempotent token derivation, HMAC request-hash differences, CSRF comparison, and preserved Admin/HOD permission behavior. The admin directory routes were also exercised against the dev PostgreSQL stack for reads, user creation/replay, profile updates, password reset/replay, session revocation, group permission updates, and audit-chain verification.

**Scope limitation:** Login, session restoration, logout, password changes, and user/group administration use PostgreSQL. Product barcode resolution, binder traces, tray movements, crate operations, and legacy tray-label reissue are also PostgreSQL-backed. Other business workflows, reports, and most audit browsing may still use the local mock/localStorage layer. The development self-test retains local fixtures. A controlled production first-admin provisioning path and authentication rate limiting remain outstanding; production readiness must not be inferred from this phase.

## Product movement and barcode reissue

The product movement console now resolves barcodes, loads binder traces and storage hierarchy, and performs crate operations against PostgreSQL. A tray phase move runs in one `withIdempotency` transaction: it locks the binder and tray, checks the expected tray version and configured workflow transition, validates the actor's current role, destination, and equipment, updates the tray, records stage and cold-room boundary events, maintains `ColdRoomExcursion`, and appends the audit entry. A crated tray must identify its current crate in the request; the same transaction detaches it, so a failed movement leaves the tray and crate assignment unchanged. Every movement request includes an idempotency key and stale versions return `409` rather than overwriting a concurrent change.

Legacy `BND-` tray labels are not changed automatically. An authorized user must explicitly confirm reissue and provide a reason. The allocation replacements, tray version increments, barcode counter update, and old/new mapping audit append commit together. The old labels stop resolving after commit; reprint and replace the physical labels before further handling. Product barcode issuance follows the same transactional idempotency and audit pattern.

**Verification:** `npx tsc --noEmit` passed; `npm run test:unit` passed 4 files/11 tests; `npm run test:acid` passed 4 files/16 tests, including a rollback-only database fixture that verifies crate-detachment confirmation, version advancement, ordered UNLOAD/LOAD events, excursion closure, audited reissue of 501 labels, and canonical barcode replacement. `npm run stack:up` completed, the migration container exited successfully, both app and database reported healthy, and `GET /api/health/ready` returned `{"status":"ok"}`. These checks ran on the dev laptop through Docker Desktop, not the target Linux server. The previous scope limitation still applies to other business workflows and reports.
