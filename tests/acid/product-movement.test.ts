import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { AuthUserDto } from "../../lib/auth/user";
import {
  moveTrayStage,
  reissueLegacyTrayBarcodes,
} from "../../lib/binders/binders";
import type { BinderValidationError } from "../../lib/binders/binders";
import { prisma } from "../../lib/prisma";

describe.sequential("PostgreSQL product movement", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("requires crate-detachment confirmation and atomically records stage and cold-room events", async () => {
    const ids = {
      department: randomUUID(),
      user: randomUUID(),
      userId: `movement-${randomUUID()}`,
      coldRoom: randomUUID(),
      area: randomUUID(),
      rack: randomUUID(),
      pallet: randomUUID(),
      startStage: randomUUID(),
      areaStage: randomUUID(),
      endStage: randomUUID(),
      binder: randomUUID(),
      tray: randomUUID(),
    };
    const actor: AuthUserDto = {
      id: ids.user,
      userId: ids.userId,
      fullName: "Movement ACID fixture",
      departmentId: ids.department,
      status: "ACTIVE",
      groupIds: [],
      roles: ["INITIATOR"],
      permissions: ["movement.perform"],
      eSignMeanings: [],
      failedAttempts: 0,
      mustChangePassword: false,
      lastLoginAt: null,
      passwordChangedAt: null,
      version: 0,
    };
    let workflowVersion = 1;

    await expect(
      prisma.$transaction(async (tx) => {
        const latestWorkflow = await tx.workflowStage.aggregate({
          _max: { version: true },
        });
        workflowVersion = (latestWorkflow._max.version ?? 0) + 1;

        await tx.department.create({
          data: { id: ids.department, code: `MOV-${ids.department.slice(0, 8)}`, name: "Movement test" },
        });
        await tx.appUser.create({
          data: {
            id: ids.user,
            userId: ids.userId,
            userIdCanonical: ids.userId.toLowerCase(),
            fullName: actor.fullName,
            departmentId: ids.department,
            passwordHash: "fixture-not-used-for-authentication",
          },
        });
        await tx.location.createMany({
          data: [
            {
              id: ids.coldRoom,
              code: `CR-${ids.coldRoom.slice(0, 8)}`,
              name: "Movement test cold room",
              type: "COLD_ROOM",
              departmentId: ids.department,
            },
            {
              id: ids.area,
              code: `AR-${ids.area.slice(0, 8)}`,
              name: "Movement test area",
              type: "AREA",
              departmentId: ids.department,
            },
          ],
        });
        await tx.rack.create({
          data: {
            id: ids.rack,
            code: `RACK-${ids.rack.slice(0, 8)}`,
            coldRoomId: ids.coldRoom,
          },
        });
        await tx.workflowStage.createMany({
          data: [
            {
              id: ids.startStage,
              name: `Movement start ${ids.startStage.slice(0, 8)}`,
              kind: "START",
              order: 1,
              version: workflowVersion,
            },
            {
              id: ids.areaStage,
              name: `Movement area ${ids.areaStage.slice(0, 8)}`,
              kind: "PROCESS",
              order: 2,
              version: workflowVersion,
            },
            {
              id: ids.endStage,
              name: `Movement end ${ids.endStage.slice(0, 8)}`,
              kind: "END",
              order: 3,
              version: workflowVersion,
            },
          ],
        });
        await tx.workflowStageRole.createMany({
          data: [
            { stageId: ids.areaStage, role: "INITIATOR" },
            { stageId: ids.endStage, role: "INITIATOR" },
          ],
        });
        await tx.workflowTransition.createMany({
          data: [
            { fromStageId: ids.startStage, toStageId: ids.areaStage },
            { fromStageId: ids.areaStage, toStageId: ids.endStage },
          ],
        });
        await tx.pallet.create({
          data: { id: ids.pallet, code: `PAL-${ids.pallet.slice(0, 8)}` },
        });
        await tx.binder.create({
          data: {
            id: ids.binder,
            productName: "Movement test product",
            strength: "1 mg",
            lotNo: `LOT-${ids.binder}`,
            lotNoCanonical: `lot-${ids.binder}`,
            batchNo: `BATCH-${ids.binder}`,
            batchNoCanonical: `batch-${ids.binder}`,
            departmentId: ids.department,
            receivedFromFillingAt: new Date(),
            stageId: ids.startStage,
            createdBy: ids.userId,
          },
        });
        await tx.productTray.create({
          data: {
            id: ids.tray,
            binderId: ids.binder,
            trayNumber: 1,
            palletId: ids.pallet,
            stageId: ids.startStage,
            locationId: ids.coldRoom,
            rackId: ids.rack,
          },
        });

        const moveInput = {
          nextStageId: ids.areaStage,
          actingRole: "INITIATOR" as const,
          expectedVersion: 0,
          remarks: "Verified transfer to inspection",
          locationId: ids.area,
        };
        await expect(moveTrayStage(tx, ids.tray, moveInput, actor)).rejects.toMatchObject({
          code: "CRATE_REMOVAL_CONFIRMATION_REQUIRED",
        } satisfies Partial<BinderValidationError>);

        const unchanged = await tx.productTray.findUniqueOrThrow({ where: { id: ids.tray } });
        expect(unchanged.palletId).toBe(ids.pallet);
        expect(unchanged.version).toBe(0);
        expect(await tx.movementEvent.count({ where: { trayId: ids.tray } })).toBe(0);

        const firstMove = await moveTrayStage(
          tx,
          ids.tray,
          { ...moveInput, confirmedCrateId: ids.pallet },
          actor,
        );
        expect(firstMove.tray.stageId).toBe(ids.areaStage);
        expect(firstMove.tray.locationId).toBe(ids.area);
        expect(firstMove.tray.crateId).toBeUndefined();
        expect(firstMove.tray.equipmentId).toBeUndefined();
        expect(firstMove.tray.rackId).toBeUndefined();
        expect(firstMove.tray.version).toBe(1);
        expect(await tx.coldRoomExcursion.count({ where: { trayId: ids.tray, endedAt: null } })).toBe(1);

        await expect(moveTrayStage(
          tx,
          ids.tray,
          {
            nextStageId: ids.endStage,
            actingRole: "INITIATOR",
            expectedVersion: firstMove.tray.version,
            remarks: "Reject missing cold-room rack",
            locationId: ids.coldRoom,
          },
          actor,
        )).rejects.toMatchObject({ code: "RACK_REQUIRED" } satisfies Partial<BinderValidationError>);
        await expect(moveTrayStage(
          tx,
          ids.tray,
          {
            nextStageId: ids.endStage,
            actingRole: "INITIATOR",
            expectedVersion: firstMove.tray.version,
            remarks: "Reject rack from another room",
            locationId: ids.coldRoom,
            rackId: randomUUID(),
          },
          actor,
        )).rejects.toMatchObject({ code: "INVALID_RACK" } satisfies Partial<BinderValidationError>);
        const unchangedAfterRejectedMoves = await tx.productTray.findUniqueOrThrow({ where: { id: ids.tray } });
        expect(unchangedAfterRejectedMoves.version).toBe(firstMove.tray.version);
        expect(unchangedAfterRejectedMoves.locationId).toBe(ids.area);
        expect(await tx.movementEvent.count({ where: { trayId: ids.tray } })).toBe(3);

        const secondMove = await moveTrayStage(
          tx,
          ids.tray,
          {
            nextStageId: ids.endStage,
            actingRole: "INITIATOR",
            expectedVersion: firstMove.tray.version,
            remarks: "Verified return to cold storage",
            locationId: ids.coldRoom,
            rackId: ids.rack,
          },
          actor,
        );
        expect(secondMove.tray.version).toBe(2);
        expect(secondMove.tray.locationId).toBe(ids.coldRoom);
        expect(secondMove.tray.rackId).toBe(ids.rack);
        expect(secondMove.tray.equipmentId).toBeUndefined();
        const excursion = await tx.coldRoomExcursion.findFirstOrThrow({
          where: { trayId: ids.tray },
        });
        expect(excursion.endedAt).not.toBeNull();
        expect(excursion.endEventId).not.toBeNull();

        const boundaryEvents = await tx.movementEvent.findMany({
          where: { trayId: ids.tray, type: { in: ["UNLOAD", "LOAD"] } },
          orderBy: { at: "asc" },
        });
        expect(boundaryEvents.map((event) => event.type)).toEqual(["UNLOAD", "LOAD"]);
        expect(boundaryEvents[0].rackId).toBe(ids.rack);
        expect(boundaryEvents[1].rackId).toBe(ids.rack);
        expect(excursion.startEventId).toBe(boundaryEvents[0].id);
        expect(excursion.endEventId).toBe(boundaryEvents[1].id);
        expect(await tx.auditEntry.count({
          where: { entityType: "TRAY", entityId: ids.tray, action: "TRAY_STAGE_MOVED" },
        })).toBe(2);

        const additionalTrayIds = Array.from({ length: 500 }, (_, index) => `${ids.tray}-legacy-${index + 2}`);
        await tx.productTray.createMany({
          data: additionalTrayIds.map((id, index) => ({
            id,
            binderId: ids.binder,
            trayNumber: index + 2,
            stageId: ids.startStage,
            locationId: ids.coldRoom,
            rackId: ids.rack,
          })),
        });
        const legacyAllocations = [ids.tray, ...additionalTrayIds].map((trayId) => {
          const barcode = `BND-${trayId}`;
          return {
            entityType: "TRAY" as const,
            entityId: trayId,
            barcode,
            canonicalBarcode: barcode.toLowerCase(),
          };
        });
        await tx.barcodeAllocation.createMany({ data: legacyAllocations });
        const oldBarcode = legacyAllocations[0].barcode;
        const reissued = await reissueLegacyTrayBarcodes(
          tx,
          ids.binder,
          actor,
          "Replace legacy tray labels",
        );
        expect(reissued.reissuedCount).toBe(501);
        const firstReissuedLabel = reissued.labels.find((label) => label.trayId === ids.tray);
        expect(firstReissuedLabel?.oldBarcode).toBe(oldBarcode);
        expect(firstReissuedLabel?.newBarcode).not.toBe(oldBarcode);
        expect(firstReissuedLabel?.newBarcode).toMatch(/^T-/);
        expect(await tx.barcodeAllocation.findUnique({
          where: { canonicalBarcode: oldBarcode.toLowerCase() },
        })).toBeNull();
        expect(await tx.auditEntry.count({
          where: { entityType: "BINDER", entityId: ids.binder, action: "TRAY_BARCODES_REISSUED" },
        })).toBe(1);

        throw new Error("rollback product movement test fixture");
      }, { maxWait: 30_000, timeout: 30_000 }),
    ).rejects.toThrow("rollback product movement test fixture");

    expect(await prisma.binder.findUnique({ where: { id: ids.binder } })).toBeNull();
  });
});
