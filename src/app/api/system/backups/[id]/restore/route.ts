import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../../../lib/auth/admin-api";
import { BackupError, restoreSnapshot } from "../../../../../../../lib/backups";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: { id: string } };

/**
 * Restore a backup snapshot (SPEC R12). Requires password re-entry;
 * wipes all sessions and writes an audit entry. Idempotent per key.
 */
export async function POST(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "backup.manage");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 8_192);
  if (!parsed.ok) return parsed.response;

  const password = typeof parsed.body.password === "string" ? parsed.body.password : "";
  if (password.length === 0) {
    return errorResponse(400, "VALIDATION_ERROR", "Password re-entry is required to restore a backup.");
  }

  const result = await runIdempotentMutation(
    guard.context,
    "backup.restore",
    { snapshotId: params.id, password: "[redacted]" },
    async (tx) => {
      try {
        const data = await restoreSnapshot(tx, params.id, password, guard.context.actor);
        return { status: 200, body: data as never };
      } catch (error) {
        if (error instanceof BackupError) {
          return {
            status: error.statusCode,
            body: { error: { code: error.code, message: error.message } },
          };
        }
        throw error;
      }
    },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
