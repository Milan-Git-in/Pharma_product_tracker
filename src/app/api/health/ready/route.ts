import { NextResponse } from "next/server";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await prisma.$transaction(
      async (transaction) => {
        await transaction.$queryRaw`SELECT 1`;
      },
      { maxWait: 1000, timeout: 1000 },
    );
    return NextResponse.json({ status: "ok" });
  } catch (error) {
    console.error("Database readiness probe failed", error);
    return NextResponse.json({ status: "error" }, { status: 503 });
  }
}
