import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBdTime } from "@/lib/timezone";
import { syncIndividualSurveillanceToday } from "@/lib/individual-surveillance";

/**
 * GET /api/admin/cron/sync-individual
 *
 * Scheduled cron endpoint that syncs Individual Surveillance API data
 * between 08:00 AM and the outbreak's submission cutoff time (Asia/Dhaka).
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const authHeader = req.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.substring(7) : null;
  const secret = searchParams.get("secret") || bearerToken;
  const expectedSecret = process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET;

  if (!expectedSecret || secret !== expectedSecret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const force = searchParams.get("force") === "true";
  const requestedOutbreakId = searchParams.get("outbreakId");

  try {
    const bdNow = getBdTime();
    const nowMinutes = bdNow.getHours() * 60 + bdNow.getMinutes();
    const openMinutes = 8 * 60; // 08:00 AM BST

    const outbreaks = await prisma.outbreak.findMany({
      where: requestedOutbreakId
        ? { id: requestedOutbreakId }
        : { isActive: true, status: "ACTIVE" },
      select: {
        id: true,
        name: true,
        cutoffHour: true,
        cutoffMinute: true,
      },
    });

    if (outbreaks.length === 0) {
      return NextResponse.json({ message: "No active outbreaks found", synced: [] });
    }

    const results = [];
    const skipped = [];

    for (const ob of outbreaks) {
      const cutoffMinutes = ob.cutoffHour * 60 + ob.cutoffMinute;
      if (!force && (nowMinutes < openMinutes || nowMinutes > cutoffMinutes)) {
        skipped.push({
          outbreakId: ob.id,
          reason: `Outside sync window (08:00 - ${String(ob.cutoffHour).padStart(2, "0")}:${String(ob.cutoffMinute).padStart(2, "0")} BST)`,
        });
        continue;
      }

      const res = await syncIndividualSurveillanceToday(ob.id);
      results.push(res);
    }

    return NextResponse.json({
      success: true,
      bdTime: bdNow.toISOString(),
      synced: results,
      skipped,
    });
  } catch (error: any) {
    console.error("[Cron Sync Individual Error]", error);
    return NextResponse.json(
      { error: error?.message || "Failed to sync individual surveillance data" },
      { status: 500 }
    );
  }
}
