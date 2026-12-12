import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { BATCH_1_CANONICAL_DISTRICTS } from "@/lib/epi-locations";

/**
 * GET /api/public/migrated-districts
 * Returns canonical district names that have migrated to Individual Surveillance
 * and should be hidden from aggregate reporting forms.
 */
export async function GET() {
  try {
    const rows = await prisma.migratedDistrict.findMany({
      where: { isActive: true },
      select: { district: true },
      distinct: ["district"],
    });
    const districts = Array.from(
      new Set([...BATCH_1_CANONICAL_DISTRICTS, ...rows.map((r) => r.district)])
    );
    return NextResponse.json({ districts });
  } catch {
    return NextResponse.json({ districts: BATCH_1_CANONICAL_DISTRICTS });
  }
}
