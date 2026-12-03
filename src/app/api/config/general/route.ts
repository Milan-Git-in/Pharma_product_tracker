import { NextRequest, NextResponse } from "next/server";
import {
  authorizeAdminMutation,
  errorResponse,
  isRecord,
  mutationResponse,
  readJsonObject,
  runIdempotentMutation,
} from "../../../../../lib/auth/admin-api";
import { requireSession } from "../../../../../lib/auth/require-session";
import {
  type CompanyProfile,
  getGeneralConfig,
  setSystemConfigValue,
} from "../../../../../lib/config/workflow";
import { prisma } from "../../../../../lib/prisma";
import type { TermsDictionary } from "../../../../../src/config/terms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const data = await getGeneralConfig(prisma);
  return NextResponse.json({ ok: true, data }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const guard = await authorizeAdminMutation(request, "workflow.configure");
  if (!guard.ok) return guard.response;
  const parsed = await readJsonObject(request, 32_768);
  if (!parsed.ok) return parsed.response;

  const body = parsed.body;
  const terms = isRecord(body.terms) ? (body.terms as unknown as TermsDictionary) : null;
  const company = isRecord(body.company) ? (body.company as unknown as CompanyProfile) : null;
  const storageDetail = typeof body.storageDetail === "string" ? body.storageDetail.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (!terms || !company || !storageDetail || reason.length < 5 || reason.length > 2_000) {
    return errorResponse(400, "VALIDATION_ERROR", "Terms, company profile, storage detail, and reason of at least five characters are required.");
  }

  const syncedTerms: TermsDictionary = {
    ...terms,
    companyName: company.companyName || terms.companyName,
    divisionName: company.divisionName || terms.divisionName,
  };

  const result = await runIdempotentMutation(
    guard.context,
    "config.general.update",
    { terms: syncedTerms, company, storageDetail, reason },
    async (tx) => {
      await setSystemConfigValue(tx, "terms", syncedTerms, guard.context.actor, "TERMS_UPDATED", "TERMS", reason);
      await setSystemConfigValue(tx, "company_profile", company, guard.context.actor, "COMPANY_PROFILE_UPDATED", "COMPANY_PROFILE", reason);
      await setSystemConfigValue(tx, "storage_detail_level", { level: storageDetail }, guard.context.actor, "STORAGE_DETAIL_UPDATED", "STORAGE_DETAIL", reason);

      return {
        status: 200,
        body: { terms: syncedTerms, company, storageDetail } as never,
      };
    },
  );

  return result instanceof NextResponse ? result : mutationResponse(result);
}
