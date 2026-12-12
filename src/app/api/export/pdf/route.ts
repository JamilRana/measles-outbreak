import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { generateGovtPDFBuffer } from "@/lib/pdf-report-generator";
import { getBdDateString } from "@/lib/timezone";
import { rateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  try {
    const clientIp = getClientIp(req);
    const rl = await rateLimit(`pdf-export:${clientIp}`, { limit: 15, window: 60 });
    if (!rl.success) {
      return NextResponse.json(
        { error: "Too many PDF export requests. Please try again in a minute." },
        { status: 429 }
      );
    }

    const body = await req.json();
    const outbreakId = typeof body?.outbreakId === "string" ? body.outbreakId.trim() : "";
    const date = typeof body?.date === "string" ? body.date.trim() : undefined;
    const division = typeof body?.division === "string" ? body.division.trim() : undefined;
    const district = typeof body?.district === "string" ? body.district.trim() : undefined;

    if (!outbreakId) {
      return NextResponse.json({ error: "Outbreak ID is required" }, { status: 400 });
    }

    const filterDate = date || getBdDateString();

    const validDate = (d: any) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
    const safeDate = validDate(date);

    // 1. Fetch Today/Filtered Summary
    const baseFilter: any = {
      outbreakId,
      status: "PUBLISHED",
    };

    if (safeDate) {
      baseFilter.periodStart = new Date(safeDate);
    }
    if (division) baseFilter.division = division;
    if (district) baseFilter.district = district;

    // Use parameterized queryRaw for high-performance aggregation (merging Aggregate + Individual Surveillance)
    const summaryDataPromise = prisma.$queryRaw`
      SELECT
        COALESCE(SUM("suspected24h"), 0)::int as "suspected24h",
        COALESCE(SUM("confirmed24h"), 0)::int as "confirmed24h",
        COALESCE(SUM("admitted24h"), 0)::int as "admitted24h",
        COALESCE(SUM("suspectedDeath24h"), 0)::int as "suspectedDeath24h",
        COALESCE(SUM("confirmedDeath24h"), 0)::int as "confirmedDeath24h"
      FROM (
        SELECT
          COALESCE(NULLIF(r."dataSnapshot"->>'suspected24h', '')::numeric, 0) as "suspected24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'confirmed24h', '')::numeric, 0) as "confirmed24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'admitted24h', '')::numeric, 0) as "admitted24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'suspectedDeath24h', '')::numeric, 0) as "suspectedDeath24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'confirmedDeath24h', '')::numeric, 0) as "confirmedDeath24h"
        FROM "Report" r
        JOIN "Facility" f ON f.id = r."facilityId"
        WHERE r."outbreakId" = ${outbreakId}
        AND r."status" = 'PUBLISHED'
        AND (f."reportingSource" = 'AGGREGATE' OR f."migratedAt" IS NULL OR r."periodStart"::date < f."migratedAt"::date)
        ${safeDate ? Prisma.sql`AND r."periodStart"::date = ${safeDate}::date` : Prisma.empty}
        ${division ? Prisma.sql`AND f.division = ${division}` : Prisma.empty}
        ${district ? Prisma.sql`AND f.district = ${district}` : Prisma.empty}
        UNION ALL
        SELECT
          e."suspected24h"::numeric, e."confirmed24h"::numeric, e."admitted24h"::numeric,
          e."suspectedDeath24h"::numeric, e."confirmedDeath24h"::numeric
        FROM "ExternalDailyReport" e
        WHERE e."outbreakId" = ${outbreakId}
        AND EXISTS (
          SELECT 1 FROM "MigratedDistrict" m
          WHERE m."isActive" = true AND m.district = e.district AND e."reportDate"::date >= m."cutoverDate"::date
        )
        ${safeDate ? Prisma.sql`AND e."reportDate"::date = ${safeDate}::date` : Prisma.empty}
        ${division ? Prisma.sql`AND e.division = ${division}` : Prisma.empty}
        ${district ? Prisma.sql`AND e.district = ${district}` : Prisma.empty}
      ) combined
    `;

    // Fetch breakdown
    const breakdownPromise = prisma.$queryRaw`
      SELECT
        name,
        COALESCE(SUM("suspected24h"), 0)::int as "suspected24h",
        COALESCE(SUM("confirmed24h"), 0)::int as "confirmed24h",
        COALESCE(SUM("suspectedDeath24h"), 0)::int as "suspectedDeath24h",
        COALESCE(SUM("confirmedDeath24h"), 0)::int as "confirmedDeath24h"
      FROM (
        SELECT
          COALESCE(f."division", 'Unknown') as name,
          COALESCE(NULLIF(r."dataSnapshot"->>'suspected24h', '')::numeric, 0) as "suspected24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'confirmed24h', '')::numeric, 0) as "confirmed24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'suspectedDeath24h', '')::numeric, 0) as "suspectedDeath24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'confirmedDeath24h', '')::numeric, 0) as "confirmedDeath24h"
        FROM "Report" r
        JOIN "Facility" f ON f.id = r."facilityId"
        WHERE r."outbreakId" = ${outbreakId}
        AND r."status" = 'PUBLISHED'
        AND (f."reportingSource" = 'AGGREGATE' OR f."migratedAt" IS NULL OR r."periodStart"::date < f."migratedAt"::date)
        ${safeDate ? Prisma.sql`AND r."periodStart"::date = ${safeDate}::date` : Prisma.empty}
        ${division ? Prisma.sql`AND f.division = ${division}` : Prisma.empty}
        ${district ? Prisma.sql`AND f.district = ${district}` : Prisma.empty}
        UNION ALL
        SELECT
          COALESCE(e.division, 'Unknown') as name,
          e."suspected24h"::numeric, e."confirmed24h"::numeric,
          e."suspectedDeath24h"::numeric, e."confirmedDeath24h"::numeric
        FROM "ExternalDailyReport" e
        WHERE e."outbreakId" = ${outbreakId}
        AND EXISTS (
          SELECT 1 FROM "MigratedDistrict" m
          WHERE m."isActive" = true AND m.district = e.district AND e."reportDate"::date >= m."cutoverDate"::date
        )
        ${safeDate ? Prisma.sql`AND e."reportDate"::date = ${safeDate}::date` : Prisma.empty}
        ${division ? Prisma.sql`AND e.division = ${division}` : Prisma.empty}
        ${district ? Prisma.sql`AND e.district = ${district}` : Prisma.empty}
      ) combined
      GROUP BY name
    `;

    // 2. Fetch Cumulative
    const cumulativePromise = prisma.$queryRaw`
      SELECT
        COALESCE(SUM("suspected24h"), 0)::int as "suspected24h",
        COALESCE(SUM("confirmed24h"), 0)::int as "confirmed24h",
        COALESCE(SUM("suspectedDeath24h"), 0)::int as "suspectedDeath24h",
        COALESCE(SUM("confirmedDeath24h"), 0)::int as "confirmedDeath24h"
      FROM (
        SELECT
          COALESCE(NULLIF(r."dataSnapshot"->>'suspected24h', '')::numeric, 0) as "suspected24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'confirmed24h', '')::numeric, 0) as "confirmed24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'suspectedDeath24h', '')::numeric, 0) as "suspectedDeath24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'confirmedDeath24h', '')::numeric, 0) as "confirmedDeath24h"
        FROM "Report" r
        JOIN "Facility" f ON f.id = r."facilityId"
        WHERE r."outbreakId" = ${outbreakId}
        AND r."status" = 'PUBLISHED'
        AND (f."reportingSource" = 'AGGREGATE' OR f."migratedAt" IS NULL OR r."periodStart"::date < f."migratedAt"::date)
        ${safeDate ? Prisma.sql`AND r."periodStart"::date <= ${safeDate}::date` : Prisma.empty}
        ${division ? Prisma.sql`AND f.division = ${division}` : Prisma.empty}
        ${district ? Prisma.sql`AND f.district = ${district}` : Prisma.empty}
        UNION ALL
        SELECT
          e."suspected24h"::numeric, e."confirmed24h"::numeric,
          e."suspectedDeath24h"::numeric, e."confirmedDeath24h"::numeric
        FROM "ExternalDailyReport" e
        WHERE e."outbreakId" = ${outbreakId}
        AND EXISTS (
          SELECT 1 FROM "MigratedDistrict" m
          WHERE m."isActive" = true AND m.district = e.district AND e."reportDate"::date >= m."cutoverDate"::date
        )
        ${safeDate ? Prisma.sql`AND e."reportDate"::date <= ${safeDate}::date` : Prisma.empty}
        ${division ? Prisma.sql`AND e.division = ${division}` : Prisma.empty}
        ${district ? Prisma.sql`AND e.district = ${district}` : Prisma.empty}
      ) combined
    `;

    const cumulativeBreakdownPromise = prisma.$queryRaw`
      SELECT
        name,
        COALESCE(SUM("suspected24h"), 0)::int as "suspected24h",
        COALESCE(SUM("suspectedDeath24h"), 0)::int as "suspectedDeath24h",
        COALESCE(SUM("confirmedDeath24h"), 0)::int as "confirmedDeath24h"
      FROM (
        SELECT
          COALESCE(f."division", 'Unknown') as name,
          COALESCE(NULLIF(r."dataSnapshot"->>'suspected24h', '')::numeric, 0) as "suspected24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'suspectedDeath24h', '')::numeric, 0) as "suspectedDeath24h",
          COALESCE(NULLIF(r."dataSnapshot"->>'confirmedDeath24h', '')::numeric, 0) as "confirmedDeath24h"
        FROM "Report" r
        JOIN "Facility" f ON f.id = r."facilityId"
        WHERE r."outbreakId" = ${outbreakId}
        AND r."status" = 'PUBLISHED'
        AND (f."reportingSource" = 'AGGREGATE' OR f."migratedAt" IS NULL OR r."periodStart"::date < f."migratedAt"::date)
        ${safeDate ? Prisma.sql`AND r."periodStart"::date <= ${safeDate}::date` : Prisma.empty}
        ${division ? Prisma.sql`AND f.division = ${division}` : Prisma.empty}
        ${district ? Prisma.sql`AND f.district = ${district}` : Prisma.empty}
        UNION ALL
        SELECT
          COALESCE(e.division, 'Unknown') as name,
          e."suspected24h"::numeric, e."suspectedDeath24h"::numeric, e."confirmedDeath24h"::numeric
        FROM "ExternalDailyReport" e
        WHERE e."outbreakId" = ${outbreakId}
        AND EXISTS (
          SELECT 1 FROM "MigratedDistrict" m
          WHERE m."isActive" = true AND m.district = e.district AND e."reportDate"::date >= m."cutoverDate"::date
        )
        ${safeDate ? Prisma.sql`AND e."reportDate"::date <= ${safeDate}::date` : Prisma.empty}
        ${division ? Prisma.sql`AND e.division = ${division}` : Prisma.empty}
        ${district ? Prisma.sql`AND e.district = ${district}` : Prisma.empty}
      ) combined
      GROUP BY name
    `;

    const [sumArr, brkArr, cumArr, cumBrkArr] = await Promise.all([
      summaryDataPromise,
      breakdownPromise,
      cumulativePromise,
      cumulativeBreakdownPromise
    ]) as any[];

    const summary = {
      totals: sumArr[0],
      breakdown: brkArr.reduce((acc: any, curr: any) => {
        acc[curr.name] = curr;
        return acc;
      }, {})
    };

    const cumulative = {
      totals: cumArr[0],
      breakdown: cumBrkArr.reduce((acc: any, curr: any) => {
        acc[curr.name] = curr;
        return acc;
      }, {})
    };

    // 3. Generate PDF
    const pdfBuffer = await generateGovtPDFBuffer(summary, cumulative, filterDate);

    return new NextResponse(pdfBuffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="SITREP_${filterDate}.pdf"`,
      },
    });
  } catch (error: any) {
    console.error("PDF Export Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
