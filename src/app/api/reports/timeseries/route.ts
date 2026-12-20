import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getBdTime, getBdDateString } from "@/lib/timezone";
import { hasPermission } from "@/lib/rbac";

/**
 * GET /api/reports/timeseries
 * 
 * SQL-native time-series aggregation.
 * Returns pre-sorted daily aggregates — no JS-side grouping needed.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const days = Math.min(Math.max(parseInt(searchParams.get("days") || "30", 10), 1), 365);
  const lookbackDays = Math.min(Math.max(parseInt(searchParams.get("lookbackDays") || "0", 10), 0), 60);
  const totalDays = days + lookbackDays;
  const outbreakId = searchParams.get("outbreakId") || 'measles-2026';
  const division = searchParams.get("division") || searchParams.get("divisions");
  const district = searchParams.get("district") || searchParams.get("districts");
  const facilityId = searchParams.get("facilityId") || searchParams.get("facility") || "";
  const fromParam = searchParams.get("from");
  const dateParam = searchParams.get("date") || searchParams.get("to");
  
  const session = await getServerSession(authOptions);
  const role = session?.user?.role || "";
  const isAdmin = role === 'ADMIN' || role === 'EDITOR' || hasPermission(role, 'admin:view');
  const now = getBdTime();
  const today = getBdDateString();

  const outbreak = await prisma.outbreak.findUnique({
    where: { id: outbreakId },
    select: { publishTimeHour: true, publishTimeMinute: true }
  });

  const validDate = (d: string | null) => d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  const vDate = validDate(dateParam);
  const vFrom = validDate(fromParam);

  let effectiveEnd = "NOW()";

  if (vDate) {
    effectiveEnd = `'${vDate}'::date`;
    if (outbreak && !isAdmin && vDate === today) {
      const publishTime = new Date(now);
      publishTime.setHours(outbreak.publishTimeHour, outbreak.publishTimeMinute, 0, 0);
      if (now < publishTime) {
        effectiveEnd = `(CURRENT_DATE - INTERVAL '1 second')`;
      }
    }
  } else if (outbreak && !isAdmin) {
    const publishTime = new Date(now);
    publishTime.setHours(outbreak.publishTimeHour, outbreak.publishTimeMinute, 0, 0);
    if (now < publishTime) {
      // If before publish time, shift the "now" for the interval to yesterday end
      effectiveEnd = `(CURRENT_DATE - INTERVAL '1 second')`;
    }
  }

  const startBoundReport = vFrom
    ? Prisma.sql`r."periodStart"::date >= ('${Prisma.raw(vFrom)}'::date - INTERVAL '1 day' * ${lookbackDays})`
    : Prisma.sql`r."periodStart" >= ${Prisma.raw(effectiveEnd)} - INTERVAL '1 day' * ${totalDays}`;

  const startBoundExt = vFrom
    ? Prisma.sql`e."reportDate"::date >= ('${Prisma.raw(vFrom)}'::date - INTERVAL '1 day' * ${lookbackDays})`
    : Prisma.sql`e."reportDate" >= ${Prisma.raw(effectiveEnd)} - INTERVAL '1 day' * ${totalDays}`;

  try {
    const result: any[] = await prisma.$queryRaw`
      SELECT
        date,
        COALESCE(SUM(suspected), 0) AS suspected,
        COALESCE(SUM(confirmed), 0) AS confirmed,
        COALESCE(SUM(deaths), 0) AS deaths,
        COALESCE(SUM(hospitalized), 0) AS hospitalized
      FROM (
        SELECT
          r."periodStart"::date AS date,
          COALESCE(NULLIF(r."dataSnapshot"->>'suspected24h', '')::numeric, 0) AS suspected,
          COALESCE(NULLIF(r."dataSnapshot"->>'confirmed24h', '')::numeric, 0) AS confirmed,
          COALESCE(NULLIF(r."dataSnapshot"->>'confirmedDeath24h', '')::numeric, 0) +
          COALESCE(NULLIF(r."dataSnapshot"->>'suspectedDeath24h', '')::numeric, 0) AS deaths,
          COALESCE(NULLIF(r."dataSnapshot"->>'admitted24h', '')::numeric, 0) AS hospitalized
        FROM "Report" r
        JOIN "Facility" f ON f.id = r."facilityId"
        WHERE r."outbreakId" = ${outbreakId}
          AND (r.status = 'PUBLISHED' OR (${isAdmin} AND r.status = 'SUBMITTED'))
          AND (f."reportingSource" = 'AGGREGATE' OR f."migratedAt" IS NULL OR r."periodStart"::date < f."migratedAt"::date)
          AND r."periodStart" >= '2026-04-10'::date
          AND ${startBoundReport}
          AND r."periodStart" <= ${Prisma.raw(effectiveEnd)}
          AND (${division ?? ''}::text = '' OR f.division = ${division ?? ''})
          AND (${district ?? ''}::text = '' OR f.district = ${district ?? ''})
          AND (${facilityId}::text = '' OR f.id = ${facilityId})
        UNION ALL
        SELECT
          e."reportDate"::date AS date,
          e."suspected24h"::numeric AS suspected,
          e."confirmed24h"::numeric AS confirmed,
          (e."confirmedDeath24h" + e."suspectedDeath24h")::numeric AS deaths,
          e."admitted24h"::numeric AS hospitalized
        FROM "ExternalDailyReport" e
        WHERE ${facilityId}::text = ''
          AND e."outbreakId" = ${outbreakId}
          AND EXISTS (
            SELECT 1 FROM "MigratedDistrict" m
            WHERE m."isActive" = true AND m.district = e.district AND e."reportDate"::date >= m."cutoverDate"::date
          )
          AND e."reportDate" >= '2026-04-10'::date
          AND ${startBoundExt}
          AND e."reportDate" <= ${Prisma.raw(effectiveEnd)}
          AND (${division ?? ''}::text = '' OR e.division = ${division ?? ''})
          AND (${district ?? ''}::text = '' OR e.district = ${district ?? ''})
      ) combined
      GROUP BY date
      ORDER BY date ASC
    `;

    console.log("TIMESERIES DB RESULT:", result);

    const timeseries = result.map(row => ({
      date: row.date instanceof Date ? row.date.toISOString().split("T")[0] : String(row.date),
      suspected: Number(row.suspected) || 0,
      confirmed: Number(row.confirmed) || 0,
      deaths: Number(row.deaths) || 0,
      hospitalized: Number(row.hospitalized) || 0,
    }));

    return NextResponse.json(timeseries);
  } catch (error) {
    console.error("Timeseries error:", error);
    return NextResponse.json({ error: "Failed to fetch timeseries" }, { status: 500 });
  }
}