import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import { getCachedData } from '@/lib/redis';
import { autoPublishReports } from '@/lib/publish-manager';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getBdTime, getBdDateString } from '@/lib/timezone';
import { hasPermission } from '@/lib/rbac';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const outbreakId = searchParams.get('outbreakId') || 'measles-2026';
    const dateQuery = searchParams.get('date') || '';
    const fromQuery = searchParams.get('from') || '';
    const toQuery = searchParams.get('to') || '';
    const division = searchParams.get('division') || searchParams.get('divisions') || '';
    const district = searchParams.get('district') || searchParams.get('districts') || '';
    const facilityId = searchParams.get('facilityId') || searchParams.get('facility') || '';
    const groupBy = searchParams.get('groupBy');

    // Temporal Visibility Logic
    const session = await getServerSession(authOptions);
    const role = session?.user?.role || "";
    const isAdmin = role === 'ADMIN' || role === 'EDITOR' || hasPermission(role, 'admin:view');
    const now = getBdTime();
    const today = getBdDateString(now);
    let effectiveDate = dateQuery;
    let effectiveTo = toQuery;

    const outbreak = await prisma.outbreak.findUnique({
      where: { id: outbreakId },
      select: { publishTimeHour: true, publishTimeMinute: true }
    });

    let isPending = false;
    if (outbreak && !isAdmin) {
      const publishTime = new Date(now);
      publishTime.setHours(outbreak.publishTimeHour, outbreak.publishTimeMinute, 0, 0);
      
      if (now < publishTime) {
        // Case 1: Specific request for Today's date -> Zero it out
        if (effectiveDate === today) {
          isPending = true;
        }
        // Case 2: Cumulative request up to Today -> Shift 'to' to yesterday
        if (effectiveTo === today || (!effectiveDate && !effectiveTo && !fromQuery)) {
          const yesterday = new Date(now);
          yesterday.setDate(yesterday.getDate() - 1);
          effectiveTo = getBdDateString(yesterday);
        }
      }
    }

    // Build unique cache key using potentially shifted filters
    const cacheKey = `summary:${outbreakId}:${effectiveDate || 'all'}:${fromQuery || 'all'}:${effectiveTo || 'all'}:${division || 'all'}:${district || 'all'}:${facilityId || 'all'}:${isAdmin ? 'admin' : 'public'}:${isPending ? 'pending' : 'active'}`;

    const data = await getCachedData(cacheKey, async () => {
      // If pending for today, return zeroed data immediately
      if (isPending) {
        return {
          totals: {
            suspected24h: 0, confirmed24h: 0, admitted24h: 0, discharged24h: 0,
            confirmedDeath24h: 0, suspectedDeath24h: 0, serumSent24h: 0,
            reportCount: 0
          },
          breakdown: {},
          temporal: {
            dataDate: effectiveDate || today,
            isHistorical: false,
            publishTime: outbreak ? `${String(outbreak.publishTimeHour).padStart(2, '0')}:${String(outbreak.publishTimeMinute).padStart(2, '0')}` : null
          }
        };
      }

      // 0. Trigger Auto-Publish if applicable
      await autoPublishReports(outbreakId);

      const validDate = (d: string | null) => d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
      const vDate = validDate(effectiveDate);
      const vFrom = validDate(fromQuery);
      const vTo = validDate(effectiveTo);

      // 1. Fetch Core Fields for Dynamic Aggregation
      const coreFields = await prisma.formField.findMany({
        where: { outbreakId, isCoreField: true },
        select: { fieldKey: true }
      });

      // Fallback if no core fields defined
      const fallbackFields = [
        'suspected24h', 'confirmed24h', 'admitted24h', 'discharged24h',
        'confirmedDeath24h', 'suspectedDeath24h', 'serumSent24h'
      ];
      
      const fieldsToAggregate = coreFields.length > 0 
        ? coreFields.map(f => f.fieldKey)
        : fallbackFields;

      // Build dynamic SQL select parts
      const aggSql = fieldsToAggregate.map(key => 
        Prisma.sql`COALESCE(SUM(COALESCE(NULLIF(r."dataSnapshot"->>${key}, '')::numeric, 0)), 0) AS ${Prisma.raw(`"${key}"`)}`
      );

      // Shared filter conditions for consistency (exclude post-cutover aggregate reports from migrated facilities)
      const whereClause = Prisma.sql`
        WHERE r."outbreakId" = ${outbreakId}
          AND (r.status = 'PUBLISHED' OR (${isAdmin} AND r.status = 'SUBMITTED'))
          AND (f."reportingSource" = 'AGGREGATE' OR f."migratedAt" IS NULL OR r."periodStart"::date < f."migratedAt"::date)
          AND (${vDate}::text IS NULL OR r."periodStart"::date = ${vDate}::date)
          AND (${vFrom}::text IS NULL OR r."periodStart"::date >= ${vFrom}::date)
          AND (${vTo}::text IS NULL OR r."periodStart"::date <= ${vTo}::date)
          AND (${division}::text = '' OR f.division = ${division})
          AND (${district}::text = '' OR f.district = ${district})
          AND (${facilityId}::text = '' OR f.id = ${facilityId})
      `;

      // --- National Totals ---
      const totalsResult: any[] = await prisma.$queryRaw`
        SELECT
          ${Prisma.join(aggSql, ', ')},
          COUNT(r.id)::int AS "reportCount"
        FROM "Report" r
        JOIN "Facility" f ON f.id = r."facilityId"
        ${whereClause}
      `;

      // --- Division/District Breakdown ---
      let groupByCol: string;
      if (groupBy === 'district') groupByCol = 'f.district';
      else if (groupBy === 'facility') groupByCol = 'f."facilityName"';
      else if (district) groupByCol = 'f."facilityName"';
      else if (division) groupByCol = 'f.district';
      else groupByCol = 'f.division';

      const breakdownResult: any[] = await prisma.$queryRaw`
        SELECT
          ${Prisma.raw(groupByCol)} AS "groupKey",
          ${Prisma.join(aggSql, ', ')},
          COUNT(r.id)::int AS "reportCount"
        FROM "Report" r
        JOIN "Facility" f ON f.id = r."facilityId"
        ${whereClause}
        GROUP BY ${Prisma.raw(groupByCol)}
        ORDER BY ${Prisma.raw(`"${fieldsToAggregate[0]}"`)} DESC
      `;

      const t = totalsResult[0] || {};
      const totalsResource: Record<string, number> = {};
      fieldsToAggregate.forEach(key => {
        totalsResource[key] = Number(t[key]) || 0;
      });

      const breakdownResource: Record<string, any> = {};
      for (const row of breakdownResult) {
        if (!row.groupKey) continue;
        const rowData: Record<string, number> = {};
        fieldsToAggregate.forEach(key => {
          rowData[key] = Number(row[key]) || 0;
        });
        breakdownResource[row.groupKey] = rowData;
      }

      // Merge Individual Surveillance (ExternalDailyReport) under each district's Civil Surgeon Office
      let externalReportCount = 0;
      let targetFacilityDistrict = district;
      let includeExternalForFacility = !facilityId;

      if (facilityId) {
        const fac = await prisma.facility.findUnique({
          where: { id: facilityId },
          select: { district: true, facilityName: true, reportingSource: true },
        });
        if (fac && fac.facilityName.toLowerCase().includes('civil surgeon office')) {
          includeExternalForFacility = true;
          targetFacilityDistrict = fac.district;
        }
      }

      if (includeExternalForFacility) {
        const extGroupCol =
          groupBy === 'district'
            ? 'e.district'
            : groupBy === 'facility' || district || facilityId
            ? `COALESCE((SELECT f2."facilityName" FROM "Facility" f2 WHERE f2.district = e.district AND f2."facilityName" ILIKE '%Civil Surgeon Office%' LIMIT 1), e.district || ' Civil Surgeon Office')`
            : division
            ? 'e.district'
            : 'e.division';

        const extRows: any[] = await prisma.$queryRaw`
          SELECT
            ${Prisma.raw(extGroupCol)} AS "groupKey",
            COALESCE(SUM(e."suspected24h"), 0)::int AS "suspected24h",
            COALESCE(SUM(e."confirmed24h"), 0)::int AS "confirmed24h",
            COALESCE(SUM(e."admitted24h"), 0)::int AS "admitted24h",
            COALESCE(SUM(e."discharged24h"), 0)::int AS "discharged24h",
            COALESCE(SUM(e."discharged24h"), 0)::int AS "recovered24h",
            COALESCE(SUM(e."confirmedDeath24h"), 0)::int AS "confirmedDeath24h",
            COALESCE(SUM(e."suspectedDeath24h"), 0)::int AS "suspectedDeath24h",
            COUNT(e.id)::int AS "reportCount"
          FROM "ExternalDailyReport" e
          WHERE e."outbreakId" = ${outbreakId}
            AND EXISTS (
              SELECT 1 FROM "MigratedDistrict" m
              WHERE m."isActive" = true
                AND m.district = e.district
                AND e."reportDate"::date >= m."cutoverDate"::date
            )
            AND (${vDate}::text IS NULL OR e."reportDate"::date = ${vDate}::date)
            AND (${vFrom}::text IS NULL OR e."reportDate"::date >= ${vFrom}::date)
            AND (${vTo}::text IS NULL OR e."reportDate"::date <= ${vTo}::date)
            AND (${division}::text = '' OR e.division = ${division})
            AND (${targetFacilityDistrict}::text = '' OR e.district = ${targetFacilityDistrict})
          GROUP BY ${Prisma.raw(extGroupCol)}
        `;

        for (const ext of extRows) {
          if (!ext.groupKey) continue;
          externalReportCount += Number(ext.reportCount) || 0;
          if (!breakdownResource[ext.groupKey]) {
            breakdownResource[ext.groupKey] = {};
            fieldsToAggregate.forEach(key => {
              breakdownResource[ext.groupKey][key] = 0;
            });
          }
          fieldsToAggregate.forEach(key => {
            const val = Number(ext[key]) || 0;
            totalsResource[key] = (totalsResource[key] || 0) + val;
            breakdownResource[ext.groupKey][key] = (breakdownResource[ext.groupKey][key] || 0) + val;
          });
        }
      }

      return {
        totals: totalsResource,
        breakdown: breakdownResource,
        debug: { reportCount: (Number(t.reportCount) || 0) + externalReportCount }
      };
    }, 900); // 15 mins cache

    return NextResponse.json(data);
  } catch (error: any) {
    console.error('[Summary API Error]', error);
    return NextResponse.json({ error: 'Aggregation failed', details: error.message }, { status: 500 });
  }
}
