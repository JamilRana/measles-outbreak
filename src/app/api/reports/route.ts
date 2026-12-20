import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rebuildSnapshot } from "@/lib/snapshot";
import { ReportStatus } from "@prisma/client";
import { autoPublishReports } from "@/lib/publish-manager";
import { hasPermission } from "@/lib/rbac";

/**
 * GET /api/reports
 * 
 * Supports:
 * - Pagination (page, limit)
 * - Filtering (outbreakId, facilityId, division, district)
 * - Date Range (from, to) or specific date (date)
 */
export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    const { searchParams } = new URL(req.url);
    
    // Filtering parameters
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "100");
    
    const outbreakId = searchParams.get("outbreakId") || 'measles-2026';
    const facilityId = searchParams.get("facilityId");
    const divisions = searchParams.get("divisions")?.split(',').filter(Boolean);
    const districts = searchParams.get("districts")?.split(',').filter(Boolean);
    const q = searchParams.get("q");
    
    const from = searchParams.get("from");
    const to = searchParams.get("to");
    let specificDate = searchParams.get("date");

    // --- TEMPORAL VISIBILITY LOGIC ---
    const { getBdTime, getBdDateString } = require("@/lib/timezone");
    const bdNow = getBdTime();
    const todayStr = getBdDateString(bdNow);

    let enforcePublishTime = false;
    let effectiveOutbreakId = outbreakId;
    let outbreak: any = null;

    const settings = await prisma.settings.findFirst();
    if (!effectiveOutbreakId && settings?.defaultOutbreakId) {
      effectiveOutbreakId = settings.defaultOutbreakId;
    }

    if (effectiveOutbreakId) {
      // Auto-publish reports if we are past the publish time
      await autoPublishReports(effectiveOutbreakId);

      outbreak = await prisma.outbreak.findUnique({
        where: { id: effectiveOutbreakId },
        select: { publishTimeHour: true, publishTimeMinute: true }
      });

      if (outbreak) {
        const publishTime = new Date(bdNow);
        publishTime.setHours(outbreak.publishTimeHour || 0, outbreak.publishTimeMinute || 0, 0, 0);
        const isAdmin = session?.user?.role === "ADMIN" || session?.user?.role === "EDITOR" || hasPermission(session?.user?.role || "", 'admin:view');
        enforcePublishTime = (bdNow < publishTime) && !isAdmin;
        
        // Phase 4: If we are specifically looking for a facility/date (Submission), 
        // we DO NOT want to shift to yesterday, we want the actual date requested.
        const isSubmissionLookup = !!facilityId;

        if (specificDate === todayStr && enforcePublishTime && !isSubmissionLookup) {
          const yesterday = new Date(bdNow);
          yesterday.setDate(yesterday.getDate() - 1);
          specificDate = getBdDateString(yesterday);
        }
      }
    }

    // --- SHARED GEO FILTER ---
    const geoFilter: any = {};
    if (divisions && divisions.length > 0) geoFilter.division = { in: divisions };
    if (districts && districts.length > 0) geoFilter.district = { in: districts };
    if (q) {
      geoFilter.OR = [
        { facilityName: { contains: q, mode: 'insensitive' } },
        { facilityCode: { contains: q, mode: 'insensitive' } },
      ];
    }

    const isAdmin = session?.user?.role === "ADMIN" || session?.user?.role === "EDITOR" || hasPermission(session?.user?.role || "", 'admin:view');
    const where: any = { outbreakId: effectiveOutbreakId };
    
    if (!isAdmin) {
      // Phase 4: Public users usually see only PUBLISHED data for dashboards,
      // but when querying a specific facility/date (Submission Preview), 
      // they MUST be able to see their SUBMITTED (unverified) data.
      if (facilityId && specificDate) {
        where.status = { in: [ReportStatus.PUBLISHED, ReportStatus.SUBMITTED] };
      } else {
        where.status = ReportStatus.PUBLISHED;
      }
    }
    
    if (facilityId) where.facilityId = facilityId;

    const metric = searchParams.get("metric");
    if (metric === 'suspectedDeath') {
      where.fieldValues = {
        some: {
          formField: { fieldKey: 'suspectedDeath24h' },
          value: { not: '0', notIn: ['', 'null'] }
        }
      };
    } else if (metric === 'confirmedDeath') {
      where.fieldValues = {
        some: {
          formField: { fieldKey: 'confirmedDeath24h' },
          value: { not: '0', notIn: ['', 'null'] }
        }
      };
    }
    if (Object.keys(geoFilter).length > 0) where.facility = geoFilter;
    
    const adjustedTo = enforcePublishTime && to === todayStr ? getBdDateString(new Date(bdNow.getTime() - 86400000)) : to;
    
    if (specificDate) {
      const d = new Date(specificDate);
      const nextD = new Date(d.getTime() + 86400000);
      where.periodStart = { gte: d, lt: nextD };
    } else if (from || adjustedTo) {
      where.periodStart = {};
      if (from) { where.periodStart.gte = new Date(from); }
      if (adjustedTo) { 
        const end = new Date(new Date(adjustedTo).getTime() + 86400000 - 1);
        where.periodStart.lte = end; 
      }
    }

    const [reports, manualCount, migratedDistricts] = await Promise.all([
      prisma.report.findMany({
        where,
        include: {
          facility: {
            include: {
              users: {
                where: { role: "USER", isActive: true },
                select: { email: true }
              }
            }
          },
          user: { select: { name: true, email: true, role: true } }
        },
        orderBy: { periodStart: 'desc' },
        skip: (page - 1) * limit,
        take: limit
      }),
      prisma.report.count({ where }),
      effectiveOutbreakId
        ? prisma.migratedDistrict.findMany({ where: { isActive: true } })
        : Promise.resolve([])
    ]);

    // Format manual reports (preserving keys)
    const formatted = reports.map(r => {
      const facilityUserEmail = r.facility.users?.[0]?.email || null;
      const resolvedEmail = (r.user && r.user.role === 'USER')
        ? r.user.email
        : (facilityUserEmail || r.facility.email || 'N/A');

      const { users, ...cleanFacility } = r.facility;

      return {
        ...r,
        reportingDate: r.periodStart,
        published: r.status === ReportStatus.PUBLISHED,
        facility: {
          ...cleanFacility,
          email: r.facility.email || facilityUserEmail || 'N/A'
        },
        user: r.user ? {
          ...r.user,
          email: resolvedEmail
        } : null,
        ...(r.dataSnapshot as any)
      };
    });

    // Include ExternalDailyReport records for the 13 migrated districts
    let externalFormatted: any[] = [];
    if (effectiveOutbreakId && migratedDistricts.length > 0) {
      const migratedNames = Array.from(new Set(migratedDistricts.map(m => m.district)));
      const apiFacilities = await prisma.facility.findMany({
        where: {
          reportingSource: "INDIVIDUAL_API",
          district: { in: migratedNames }
        },
        select: {
          id: true,
          facilityName: true,
          facilityCode: true,
          division: true,
          district: true,
          email: true
        }
      });

      const primaryFacilityByDistrict = new Map<string, typeof apiFacilities[number]>();
      for (const f of apiFacilities) {
        const existing = primaryFacilityByDistrict.get(f.district);
        if (!existing || f.facilityName.toLowerCase().includes("civil surgeon")) {
          primaryFacilityByDistrict.set(f.district, f);
        }
      }

      const cutoverByDistrict = new Map<string, Date>();
      for (const m of migratedDistricts) {
        const prev = cutoverByDistrict.get(m.district);
        if (!prev || m.cutoverDate < prev) cutoverByDistrict.set(m.district, m.cutoverDate);
      }

      const extWhere: any = {
        outbreakId: effectiveOutbreakId,
        district: { in: migratedNames }
      };
      if (divisions && divisions.length > 0) extWhere.division = { in: divisions };
      if (districts && districts.length > 0) {
        extWhere.district = { in: districts.filter(d => migratedNames.includes(d)) };
      }
      if (facilityId) {
        const matchedFac = apiFacilities.find(f => f.id === facilityId);
        if (matchedFac) {
          extWhere.district = matchedFac.district;
        } else {
          extWhere.district = "__NO_MATCH__";
        }
      }
      if (metric === 'suspectedDeath') {
        extWhere.suspectedDeath24h = { gt: 0 };
      } else if (metric === 'confirmedDeath') {
        extWhere.confirmedDeath24h = { gt: 0 };
      }
      if (specificDate) {
        const d = new Date(specificDate);
        const nextD = new Date(d.getTime() + 86400000);
        extWhere.reportDate = { gte: d, lt: nextD };
      } else if (from || adjustedTo) {
        extWhere.reportDate = {};
        if (from) extWhere.reportDate.gte = new Date(from);
        if (adjustedTo) {
          extWhere.reportDate.lte = new Date(new Date(adjustedTo).getTime() + 86400000 - 1);
        }
      }

      const extRows = await prisma.externalDailyReport.findMany({
        where: extWhere,
        orderBy: { reportDate: 'desc' }
      });

      const qLower = q?.trim().toLowerCase() || "";
      externalFormatted = extRows
        .filter(e => {
          const cutover = cutoverByDistrict.get(e.district);
          if (cutover && e.reportDate < cutover) return false;
          if (qLower) {
            const fac = primaryFacilityByDistrict.get(e.district);
            const matchDistrict = e.district.toLowerCase().includes(qLower);
            const matchFac = fac?.facilityName.toLowerCase().includes(qLower) || fac?.facilityCode.toLowerCase().includes(qLower);
            if (!matchDistrict && !matchFac) return false;
          }
          return true;
        })
        .map(e => {
          const fac = primaryFacilityByDistrict.get(e.district);
          const facilityObj = fac
            ? { ...fac, email: fac.email || "Individual API Sync" }
            : {
                id: `ext-${e.district}`,
                facilityName: `${e.district} (Individual API)`,
                facilityCode: `API-${e.district.slice(0, 4).toUpperCase()}`,
                division: e.division,
                district: e.district,
                email: "Individual API Sync"
              };

          const snapshot = {
            suspected24h: e.suspected24h,
            confirmed24h: e.confirmed24h,
            admitted24h: e.admitted24h,
            discharged24h: e.discharged24h,
            suspectedDeath24h: e.suspectedDeath24h,
            confirmedDeath24h: e.confirmedDeath24h
          };

          return {
            id: `ext-${e.id}`,
            isExternal: true,
            outbreakId: e.outbreakId,
            facilityId: facilityObj.id,
            periodStart: e.reportDate,
            reportingDate: e.reportDate,
            status: ReportStatus.PUBLISHED,
            published: true,
            dataSnapshot: snapshot,
            facility: facilityObj,
            user: {
              name: "Individual API Sync",
              email: "Individual API Sync",
              role: "API"
            },
            ...snapshot
          };
        });
    }

    const mergedReports = [...formatted, ...externalFormatted].sort(
      (a, b) => new Date(b.reportingDate).getTime() - new Date(a.reportingDate).getTime()
    );
    const totalCount = manualCount + externalFormatted.length;

    return NextResponse.json({
      reports: mergedReports,
      pagination: { total: totalCount, page, limit, totalPages: Math.ceil(totalCount / limit) },
      temporal: {
        dataDate: adjustedTo || specificDate || todayStr,
        isHistorical: enforcePublishTime || (adjustedTo && adjustedTo !== to),
        publishTime: outbreak ? `${String(outbreak.publishTimeHour).padStart(2, '0')}:${String(outbreak.publishTimeMinute).padStart(2, '0')}` : null
      }
    });

  } catch (error) {
    console.error("Reports API Error:", error);
    return NextResponse.json({ error: "Failed to fetch reports" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || (session.user.role !== "ADMIN" && session.user.role !== "EDITOR")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const data = await req.json();
    const { reportingDate, facilityId, outbreakId, userId } = data;

    if (!reportingDate || !facilityId || !outbreakId) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const facility = await prisma.facility.findUnique({ where: { id: facilityId } });
    if (!facility) {
      return NextResponse.json({ error: "Invalid facility selected" }, { status: 400 });
    }

    const targetDate = new Date(reportingDate);
    if (
      facility.reportingSource === "INDIVIDUAL_API" &&
      (!facility.migratedAt || targetDate >= facility.migratedAt)
    ) {
      return NextResponse.json(
        {
          error:
            "This facility has been migrated to the Individual Surveillance System and cannot submit aggregate reports for this date.",
        },
        { status: 403 }
      );
    }

    const existing = await prisma.report.findUnique({
      where: {
        facilityId_outbreakId_periodStart: {
          facilityId,
          outbreakId,
          periodStart: new Date(reportingDate)
        }
      }
    });

    if (existing) {
      return NextResponse.json({ error: "Report already exists for this date and facility" }, { status: 409 });
    }

    const outbreakFields = await prisma.formField.findMany({
      where: { outbreakId }
    });

    const report = await prisma.$transaction(async (tx) => {
      const newReport = await tx.report.create({
        data: {
          outbreakId,
          facilityId,
          userId: userId || session.user.id,
          periodStart: new Date(reportingDate),
          periodEnd: new Date(reportingDate),
          status: (session.user.role === 'ADMIN' || session.user.role === 'EDITOR') ? ReportStatus.PUBLISHED : ReportStatus.SUBMITTED,
        }
      });

      const fieldValuesData = [];
      for (const field of outbreakFields) {
        let val = data[field.fieldKey];
        if (val !== undefined) {
          fieldValuesData.push({
            reportId: newReport.id,
            formFieldId: field.id,
            value: String(val)
          });
        }
      }

      if (fieldValuesData.length > 0) {
        await tx.reportFieldValue.createMany({ data: fieldValuesData });
      }

      const snapshot = await rebuildSnapshot(newReport.id, tx);
      return await tx.report.update({
        where: { id: newReport.id },
        data: { dataSnapshot: snapshot as any }
      });
    }, {
      timeout: 15000
    });

    return NextResponse.json(report);
  } catch (error) {
    console.error("Manual Report Creation Error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}