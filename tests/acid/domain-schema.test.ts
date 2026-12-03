import { randomInt, randomUUID } from "node:crypto";
import { Pool, PoolClient } from "pg";
import { afterAll, describe, expect, it } from "vitest";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL must be set for database schema tests.");
}

const pool = new Pool({ connectionString: databaseUrl, max: 2 });

function sqlState(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = error.code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

async function expectConstraintViolation(
  client: PoolClient,
  statement: string,
  values: unknown[],
  expectedSqlState: string,
): Promise<void> {
  await client.query("SAVEPOINT expected_constraint_violation");
  try {
    await client.query(statement, values);
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT expected_constraint_violation");
    expect(sqlState(error)).toBe(expectedSqlState);
    return;
  }

  await client.query("ROLLBACK TO SAVEPOINT expected_constraint_violation");
  throw new Error(`Expected database constraint violation ${expectedSqlState}.`);
}

describe.sequential("Business schema constraints", () => {
  afterAll(async () => {
    await pool.end();
  });

  it("enforces canonical uniqueness and keeps movement events linked to the correct binder", async () => {
    const client = await pool.connect();
    const suffix = randomUUID();
    const departmentId = randomUUID();
    const stageId = randomUUID();
    const userId = `User-${suffix}`;
    const canonicalUserId = userId.toLowerCase();
    const firstBinderId = randomUUID();
    const secondBinderId = randomUUID();
    const trayId = randomUUID();

    try {
      await client.query("BEGIN");
      await client.query(
        'INSERT INTO "Department" ("id", "code", "name") VALUES ($1, $2, $3)',
        [departmentId, `D-${suffix}`, "Schema constraint test"],
      );
      await client.query(
        'INSERT INTO "WorkflowStage" ("id", "name", "kind", "order", "version") VALUES ($1, $2, \'START\', $3, $4)',
        [stageId, "Schema test stage", randomInt(1, 1_000_000), randomInt(1, 1_000_000)],
      );
      await client.query(
        'INSERT INTO "AppUser" ("id", "userId", "userIdCanonical", "fullName", "departmentId", "passwordHash", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, now())',
        [randomUUID(), userId, canonicalUserId, "Schema Test User", departmentId, "not-a-real-credential"],
      );
      await expectConstraintViolation(
        client,
        'INSERT INTO "AppUser" ("id", "userId", "userIdCanonical", "fullName", "departmentId", "passwordHash", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, now())',
        [randomUUID(), userId.toLowerCase(), canonicalUserId, "Duplicate User", departmentId, "not-a-real-credential"],
        "23505",
      );

      const binderInsert = `INSERT INTO "Binder"
        ("id", "productName", "strength", "lotNo", "lotNoCanonical", "batchNo",
         "batchNoCanonical", "departmentId", "receivedFromFillingAt", "stageId",
         "createdBy", "updatedAt")
       VALUES ($1, 'Test Product', '1 mg', $2, $3, $4, $5, $6, now(), $7, $8, now())`;
      const insertBinder = async (
        id: string,
        lotNo: string,
        lotNoCanonical: string,
        batchNo: string,
        batchNoCanonical: string,
      ) => {
        await client.query(binderInsert, [
          id, lotNo, lotNoCanonical, batchNo, batchNoCanonical, departmentId, stageId, userId,
        ]);
      };

      await insertBinder(
        firstBinderId,
        `LOT-${suffix}`,
        `lot-${suffix}`.toLowerCase(),
        `BATCH-${suffix}`,
        `batch-${suffix}`.toLowerCase(),
      );
      await expectConstraintViolation(
        client,
        binderInsert,
        [
          secondBinderId,
          `lot-${suffix}`.toLowerCase(),
          `lot-${suffix}`.toLowerCase(),
          `OTHER-${suffix}`,
          `other-${suffix}`.toLowerCase(),
          departmentId,
          stageId,
          userId,
        ],
        "23505",
      );

      await client.query(
        'INSERT INTO "ProductTray" ("id", "binderId", "trayNumber", "stageId", "updatedAt") VALUES ($1, $2, 1, $3, now())',
        [trayId, firstBinderId, stageId],
      );
      await expectConstraintViolation(
        client,
        `INSERT INTO "MovementEvent"
          ("id", "binderId", "trayId", "type", "remarks", "actorUserId")
         VALUES ($1, $2, $3, 'TRANSFER', 'Constraint test', $4)`,
        [randomUUID(), secondBinderId, trayId, userId],
        "23503",
      );

      await client.query(
        'INSERT INTO "BarcodeAllocation" ("barcode", "canonicalBarcode", "entityType", "entityId") VALUES ($1, $2, \'TRAY\', $3)',
        [`CODE-${suffix}`, `code-${suffix}`.toLowerCase(), trayId],
      );
      await expectConstraintViolation(
        client,
        'INSERT INTO "BarcodeAllocation" ("barcode", "canonicalBarcode", "entityType", "entityId") VALUES ($1, $2, \'PALLET\', $3)',
        [`code-${suffix}`.toLowerCase(), `code-${suffix}`.toLowerCase(), randomUUID()],
        "23505",
      );
      await expectConstraintViolation(
        client,
        'INSERT INTO "BarcodeAllocation" ("barcode", "canonicalBarcode", "entityType", "entityId") VALUES ($1, $2, \'PALLET\', $3)',
        [`BAD-${suffix}`, "incorrect-canonical-value", randomUUID()],
        "23514",
      );
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
