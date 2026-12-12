import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getBdTime, getBdDateString } from "@/lib/timezone";
import { BD_DISTRICT_COORDS, BD_DISTRICT_POPULATION } from "@/lib/bd-districts";
import { hasPermission } from "@/lib/rbac";

/**
 * GET /api/reports/geo
 * 
 * SQL-native geographic aggregation.
 * Returns district-level aggregates with lat/lng from static coord map.
 */
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const date = searchParams.get("date");
    const outbreakId = searchParams.get("outbreakId") || 'measles-2026';
    const division = searchParams.get("division") || searchParams.get("divisions");
    const district = searchParams.get("district") || searchParams.get("districts");
    const from = searchParams.get("from");
    const to = searchParams.get("to");
    const facilityId = searchParams.get("facilityId") || searchParams.get("facility") || "";

    // Temporal Visibility Logic
    const session = await getServerSession(authOptions);
    const role = session?.user?.role || "";
    const isAdmin = role === 'ADMIN' || role === 'EDITOR' || hasPermission(role, 'admin:view');
    const now = getBdTime();
    const today = getBdDateString(now);
    let effectiveDate = date;

    const outbreak = await prisma.outbreak.findUnique({
      where: { id: outbreakId },
      select: { publishTimeHour: true, publishTimeMinute: true }
    });

    let isPending = false;
    if (outbreak && !isAdmin) {
      const publishTime = new Date(now);
      publishTime.setHours(outbreak.publishTimeHour, outbreak.publishTimeMinute, 0, 0);
      
      // ONLY trigger pending status if explicitly requesting today's date
      if (now < publishTime && effectiveDate === today) {
        isPending = true;
      }
    }

    if (isPending) {
      return NextResponse.json([]);
    }

    const validDate = (d: string | null) => d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
    const vDate = validDate(effectiveDate);
    const vFrom = validDate(from);
    const vTo = validDate(to);

    const result: any[] = await prisma.$queryRaw`
      SELECT
        division,
        district,
        COALESCE(SUM(suspected), 0) AS suspected,
        COALESCE(SUM(confirmed), 0) AS confirmed,
        COALESCE(SUM(deaths), 0) AS deaths,
        COALESCE(SUM(hospitalized), 0) AS hospitalized
      FROM (
        SELECT
          f.division,
          f.district,
          COALESCE(NULLIF(r."dataSnapshot"->>'suspected24h', '')::numeric, 0) AS suspected,
          COALESCE(NULLIF(r."dataSnapshot"->>'confirmed24h', '')::numeric, 0) AS confirmed,
          COALESCE(NULLIF(r."dataSnapshot"->>'suspectedDeath24h', '')::numeric, 0) +
          COALESCE(NULLIF(r."dataSnapshot"->>'confirmedDeath24h', '')::numeric, 0) AS deaths,
          COALESCE(NULLIF(r."dataSnapshot"->>'admitted24h', '')::numeric, 0) AS hospitalized
        FROM "Report" r
        JOIN "Facility" f ON f.id = r."facilityId"
        WHERE r."outbreakId" = ${outbreakId}
          AND (r.status = 'PUBLISHED' OR (${isAdmin} AND r.status = 'SUBMITTED'))
          AND (f."reportingSource" = 'AGGREGATE' OR f."migratedAt" IS NULL OR r."periodStart"::date < f."migratedAt"::date)
          AND (${vDate}::text IS NULL OR r."periodStart"::date = ${vDate}::date)
          AND (${vFrom}::text IS NULL OR r."periodStart"::date >= ${vFrom}::date)
          AND (${vTo}::text IS NULL OR r."periodStart"::date <= ${vTo}::date)
          AND (${division ?? ''}::text = '' OR f.division = ${division ?? ''})
          AND (${district ?? ''}::text = '' OR f.district = ${district ?? ''})
          AND (${facilityId}::text = '' OR f.id = ${facilityId})
        UNION ALL
        SELECT
          e.division,
          e.district,
          e."suspected24h"::numeric AS suspected,
          e."confirmed24h"::numeric AS confirmed,
          (e."suspectedDeath24h" + e."confirmedDeath24h")::numeric AS deaths,
          e."admitted24h"::numeric AS hospitalized
        FROM "ExternalDailyReport" e
        WHERE ${facilityId}::text = ''
          AND e."outbreakId" = ${outbreakId}
          AND EXISTS (
            SELECT 1 FROM "MigratedDistrict" m
            WHERE m."isActive" = true AND m.district = e.district AND e."reportDate"::date >= m."cutoverDate"::date
          )
          AND (${vDate}::text IS NULL OR e."reportDate"::date = ${vDate}::date)
          AND (${vFrom}::text IS NULL OR e."reportDate"::date >= ${vFrom}::date)
          AND (${vTo}::text IS NULL OR e."reportDate"::date <= ${vTo}::date)
          AND (${division ?? ''}::text = '' OR e.division = ${division ?? ''})
          AND (${district ?? ''}::text = '' OR e.district = ${district ?? ''})
      ) combined
      GROUP BY division, district
    `;

    const geoData = result
      .filter((d) => d.district && BD_DISTRICT_COORDS[d.district])
      .map((d) => {
        const suspected = Number(d.suspected) || 0;
        const confirmed = Number(d.confirmed) || 0;
        const deaths = Number(d.deaths) || 0;
        const hospitalized = Number(d.hospitalized) || 0;
        const population = BD_DISTRICT_POPULATION[d.district] || 1000000;
        const totalCases = suspected + confirmed;
        const attackRatePer100k = Number(((totalCases / population) * 100000).toFixed(2));
        const suspectedCfr = suspected > 0 ? Number(((deaths / suspected) * 100).toFixed(2)) : 0;

        return {
          district: d.district,
          division: d.division,
          suspected,
          confirmed,
          deaths,
          hospitalized,
          population,
          attackRatePer100k,
          suspectedCfr,
          lat: BD_DISTRICT_COORDS[d.district].lat,
          lng: BD_DISTRICT_COORDS[d.district].lng,
        };
      });

    return NextResponse.json(geoData);
  } catch (error) {
    console.error("Geo data error:", error);
    return NextResponse.json({ error: "Failed to fetch geo data" }, { status: 500 });
  }
}