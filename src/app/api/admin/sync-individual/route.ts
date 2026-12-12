import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/rbac";
import {
  syncIndividualSurveillanceToday,
  backfillIndividualSurveillanceRange,
  invalidateDashboardAndCaches,
} from "@/lib/individual-surveillance";
import { createAuditLog } from "@/lib/audit";

async function requireAdmin() {
  const session = await getServerSession(authOptions);
  if (
    !session?.user ||
    !(
      session.user.role === "ADMIN" ||
      session.user.role === "EDITOR" ||
      hasPermission(session.user.role || "", "admin:view")
    )
  ) {
    return null;
  }
  return session;
}

/**
 * GET /api/admin/sync-individual
 * Returns migrated districts config and recent external sync status.
 */
export async function GET(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const outbreakId = searchParams.get("outbreakId") || "measles-2026";

  const [migratedDistricts, latestReports] = await Promise.all([
    prisma.migratedDistrict.findMany({
      orderBy: [{ division: "asc" }, { district: "asc" }, { isCityCorporation: "asc" }],
    }),
    prisma.externalDailyReport.findMany({
      where: { outbreakId },
      orderBy: [{ reportDate: "desc" }, { district: "asc" }],
      take: 30,
    }),
  ]);

  const lastSyncedAt = latestReports.reduce<Date | null>((max, r) => {
    return !max || r.syncedAt > max ? r.syncedAt : max;
  }, null);

  return NextResponse.json({
    migratedDistricts,
    latestReports,
    lastSyncedAt: lastSyncedAt?.toISOString() || null,
  });
}

/**
 * POST /api/admin/sync-individual
 * Manual trigger by Admin/Editor: syncs today's data or backfills a date range.
 */
export async function POST(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const outbreakId = body.outbreakId || "measles-2026";
    const dateFrom: string | undefined = body.dateFrom;
    const dateTo: string | undefined = body.dateTo;

    let result: any;
    if (dateFrom && dateTo) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
        return NextResponse.json({ error: "Invalid date format (expected YYYY-MM-DD)" }, { status: 400 });
      }
      result = await backfillIndividualSurveillanceRange(outbreakId, dateFrom, dateTo);
    } else {
      result = await syncIndividualSurveillanceToday(outbreakId);
    }

    await createAuditLog({
      userId: session.user.id,
      action: "INDIVIDUAL_SURVEILLANCE_SYNC",
      entityType: "OUTBREAK",
      entityId: outbreakId,
      details: result,
    }).catch(() => {});

    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    console.error("[Manual Sync Individual Error]", error);
    return NextResponse.json(
      { error: error?.message || "Failed to sync individual surveillance data" },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/admin/sync-individual
 * Phase-out management: add or toggle a district on the Individual API
 * and update its facilities' `reportingSource`.
 */
export async function PATCH(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const {
      epiDistrictId,
      epiLocationName,
      isCityCorporation = false,
      division,
      district,
      cutoverDate,
      isActive = true,
      outbreakId = "measles-2026",
    } = body;

    if (!epiDistrictId || !division || !district) {
      return NextResponse.json(
        { error: "epiDistrictId, division, and district are required" },
        { status: 400 }
      );
    }

    const cutover = cutoverDate ? new Date(`${cutoverDate}T00:00:00.000Z`) : new Date();

    const migrated = await prisma.migratedDistrict.upsert({
      where: { epiDistrictId: Number(epiDistrictId) },
      update: {
        epiLocationName: epiLocationName || district,
        isCityCorporation: Boolean(isCityCorporation),
        division,
        district,
        cutoverDate: cutover,
        isActive: Boolean(isActive),
      },
      create: {
        epiDistrictId: Number(epiDistrictId),
        epiLocationName: epiLocationName || district,
        isCityCorporation: Boolean(isCityCorporation),
        division,
        district,
        cutoverDate: cutover,
        isActive: Boolean(isActive),
      },
    });

    // Update all facilities in that canonical district
    await prisma.facility.updateMany({
      where: { district },
      data: {
        reportingSource: isActive ? "INDIVIDUAL_API" : "AGGREGATE",
        migratedAt: isActive ? cutover : null,
      },
    });

    await invalidateDashboardAndCaches(outbreakId);

    return NextResponse.json({ success: true, migrated });
  } catch (error: any) {
    console.error("[Migrate District Error]", error);
    return NextResponse.json(
      { error: error?.message || "Failed to update migrated district" },
      { status: 500 }
    );
  }
}
