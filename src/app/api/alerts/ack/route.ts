import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { appendAuthAudit } from "../../../../../lib/auth/audit";
import {
  findClockForTray,
  parseClockKey,
} from "../../../../../lib/monitoring/holdclocks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Acknowledge an active hold-time alert (SPEC R3).
 * Body: { clockKey: string, remarks: string }
 * The clock must still be computable and at WARNING/EXCEEDED level.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "alert.ack");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 8_192);
  if (!parsed.ok) return parsed.response;

  const clockKey = typeof parsed.body.clockKey === "string" ? parsed.body.clockKey.trim() : "";
  const remarks = typeof parsed.body.remarks === "string" ? parsed.body.remarks.trim() : "";
  if (!clockKey || clockKey.length > 512) {
    return errorResponse(400, "VALIDATION_ERROR", "A valid clockKey is required.");
  }
  if (remarks.length < 3 || remarks.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Acknowledgement remarks of 3-2000 characters are required.");
  }

  const parts = parseClockKey(clockKey);
  if (!parts) {
    return errorResponse(400, "VALIDATION_ERROR", "clockKey is malformed.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "alerts.ack",
    { clockKey, remarks },
    async (tx) => {
      const clock = await findClockForTray(
        tx,
        parts.trayId,
        parts.ruleId,
        parts.startedAtMs,
      );
      if (!clock) {
        return {
          status: 404,
          body: { error: { code: "NOT_FOUND", message: "Hold clock not found." } },
        };
      }
      if (clock.level !== "WARNING" && clock.level !== "EXCEEDED") {
        return {
          status: 409,
          body: {
            error: {
              code: "NOT_ALERTABLE",
              message: "This hold clock is not currently in a warning or exceeded state.",
            },
          },
        };
      }

      // HOD users may only acknowledge alerts in their own department.
      const actor = guard.context.actor;
      if (actor.roles.includes("HOD") && !actor.roles.includes("ADMIN")) {
        const tray = await tx.productTray.findUnique({
          where: { id: parts.trayId },
          select: { binder: { select: { departmentId: true } } },
        });
        if (!tray || tray.binder.departmentId !== actor.departmentId) {
          return {
            status: 403,
            body: { error: { code: "FORBIDDEN", message: "Alert is outside your department." } },
          };
        }
      }

      const ack = await tx.alertAck.upsert({
        where: { clockKey },
        create: {
          clockKey,
          trayId: parts.trayId,
          binderId: clock.binderId,
          ruleId: parts.ruleId,
          level: clock.level,
          ackBy: actor.userId,
          ackAt: new Date(),
          ackRemarks: remarks,
        },
        update: {
          level: clock.level,
          ackBy: actor.userId,
          ackAt: new Date(),
          ackRemarks: remarks,
        },
      });

      await appendAuthAudit(tx, {
        actorUserId: actor.userId,
        actorFullName: actor.fullName,
        action: "ALERT_ACKNOWLEDGED",
        entityType: "ALERT",
        entityId: clockKey,
        newValue: {
          trayId: parts.trayId,
          binderId: clock.binderId,
          ruleId: parts.ruleId,
          ruleName: clock.ruleName,
          level: clock.level,
        } as unknown as Prisma.InputJsonValue,
        reason: remarks,
      });

      return {
        status: 200,
        body: {
          ack: {
            clockKey: ack.clockKey,
            ackBy: ack.ackBy,
            ackAt: ack.ackAt.toISOString(),
            ackRemarks: ack.ackRemarks,
          },
        },
      };
    },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
