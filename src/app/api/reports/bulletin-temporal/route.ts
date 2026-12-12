import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ReportStatus } from '@prisma/client';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { hasPermission } from '@/lib/rbac';

/**
 * GET /api/reports/bulletin-temporal
 * 
 * Returns daily aggregated statistics for the bulletin.
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const session = await getServerSession(authOptions);
    const role = session?.user?.role || "";
    const isAdmin = role === 'ADMIN' || role === 'EDITOR' || hasPermission(role, 'admin:view');

    const outbreakId = searchParams.get('outbreakId') || 'measles-2026';
    const to = searchParams.get('to');

    const end = to ? new Date(new Date(to).getTime() + 86400000 - 1) : new Date();

    const [reports, externalReports, migratedDistricts] = await Promise.all([
      prisma.report.findMany({
        where: {
          outbreakId,
          status: { in: isAdmin ? [ReportStatus.PUBLISHED, ReportStatus.SUBMITTED] : [ReportStatus.PUBLISHED] },
          periodStart: { lte: end }
        },
        select: {
          facilityId: true,
          periodStart: true,
          dataSnapshot: true,
          facility: {
            select: {
              reportingSource: true,
              migratedAt: true,
            }
          }
        }
      }),
      prisma.externalDailyReport.findMany({
        where: {
          outbreakId,
          reportDate: { lte: end },
        },
      }),
      prisma.migratedDistrict.findMany({
        where: { isActive: true },
        select: { district: true, cutoverDate: true },
      }),
    ]);

    const cutoverByDistrict = new Map<string, string>();
    for (const m of migratedDistricts) {
      cutoverByDistrict.set(m.district, m.cutoverDate.toISOString().split('T')[0]);
    }

    const dailyStats: Record<string, any> = {};

    reports.forEach(r => {
      const snap = r.dataSnapshot as any;
      if (!snap) return;

      const dateKey = r.periodStart.toISOString().split('T')[0];
      if (r.facility?.reportingSource === 'INDIVIDUAL_API') {
        const migDate = r.facility.migratedAt?.toISOString().split('T')[0];
        if (!migDate || dateKey >= migDate) return;
      }

      if (!dailyStats[dateKey]) {
        dailyStats[dateKey] = {
          date: dateKey,
          suspected24h: 0,
          confirmed24h: 0,
          admitted24h: 0,
          recovered24h: 0,
          suspectedDeath24h: 0,
          confirmedDeath24h: 0
        };
      }

      dailyStats[dateKey].suspected24h += (Number(snap.suspected24h) || 0);
      dailyStats[dateKey].confirmed24h += (Number(snap.confirmed24h) || 0);
      dailyStats[dateKey].admitted24h += (Number(snap.admitted24h) || 0);
      dailyStats[dateKey].recovered24h += (Number(snap.discharged24h || snap.recovered24h) || 0);
      dailyStats[dateKey].suspectedDeath24h += (Number(snap.suspectedDeath24h) || 0);
      dailyStats[dateKey].confirmedDeath24h += (Number(snap.confirmedDeath24h) || 0);
    });

    externalReports.forEach(e => {
      const dateKey = e.reportDate.toISOString().split('T')[0];
      const cutover = cutoverByDistrict.get(e.district);
      if (!cutover || dateKey < cutover) return;

      if (!dailyStats[dateKey]) {
        dailyStats[dateKey] = {
          date: dateKey,
          suspected24h: 0,
          confirmed24h: 0,
          admitted24h: 0,
          recovered24h: 0,
          suspectedDeath24h: 0,
          confirmedDeath24h: 0
        };
      }

      dailyStats[dateKey].suspected24h += e.suspected24h;
      dailyStats[dateKey].confirmed24h += e.confirmed24h;
      dailyStats[dateKey].admitted24h += e.admitted24h;
      dailyStats[dateKey].recovered24h += e.discharged24h;
      dailyStats[dateKey].suspectedDeath24h += e.suspectedDeath24h;
      dailyStats[dateKey].confirmedDeath24h += e.confirmedDeath24h;
    });

    // Sort Descending and Calculate Cumulatives
    const sortedDates = Object.keys(dailyStats).sort((a, b) => b.localeCompare(a));
    const sortedAsc = [...sortedDates].reverse();
    
    let cS = 0, cC = 0, cA = 0, cR = 0, cSD = 0, cCD = 0;
    const history: any[] = [];
    
    // Pass 1: Build map for cumulative calculation
    const log: Record<string, any> = {};
    sortedAsc.forEach(d => {
      cS += dailyStats[d].suspected24h;
      cC += dailyStats[d].confirmed24h;
      cA += dailyStats[d].admitted24h;
      cR += dailyStats[d].recovered24h;
      cSD += dailyStats[d].suspectedDeath24h;
      cCD += dailyStats[d].confirmedDeath24h;
      
      log[d] = {
        ...dailyStats[d],
        suspectedCum: cS,
        confirmedCum: cC,
        admittedCum: cA,
        recoveredCum: cR,
        suspectedDeathCum: cSD,
        confirmedDeathCum: cCD
      };
    });

    const items = sortedDates
      .filter(d => d >= '2026-04-10')
      .map(d => log[d]);

    return NextResponse.json({
      history: items,
      count: items.length
    });

  } catch (error) {
    console.error('[Bulletin Temporal API Error]', error);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
