import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { getBdTime, getBdDateString } from "@/lib/timezone";
import { translateLocationName } from "@/lib/location-i18n";
import { autoPublishReports } from "@/lib/publish-manager";
import writeXlsxFile, { type SheetData } from "write-excel-file/node";

function escapeCsvField(val: any): string {
  if (val === null || val === undefined) return "";
  const str = String(val);
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const { searchParams } = new URL(req.url);
    const format = (searchParams.get("format") || "xlsx").toLowerCase();
    const groupBy = (searchParams.get("groupBy") || "raw").toLowerCase(); // "division" | "district" | "facility" | "raw"
    const lang = (searchParams.get("lang") || "bn").toLowerCase();
    const outbreakId = searchParams.get("outbreakId") || "measles-2026";
    const requestedStatus = (searchParams.get("status") || "PUBLISHED").toUpperCase();
    const requestedDivision = searchParams.get("division") || "";
    const requestedDistrict = searchParams.get("district") || "";
    const requestedFacilityId = searchParams.get("facilityId") || "";

    // Preset & Date Resolution
    const preset = (searchParams.get("preset") || "").toLowerCase();
    const monthParam = searchParams.get("month") || "";
    let startDateParam = searchParams.get("startDate") || "";
    let endDateParam = searchParams.get("endDate") || "";

    const nowMs = Date.now();
    const todayStr = getBdDateString();

    if (preset === "today") {
      startDateParam = todayStr;
      endDateParam = todayStr;
    } else if (preset === "yesterday") {
      const yesterdayStr = getBdDateString(new Date(nowMs - 24 * 60 * 60 * 1000));
      startDateParam = yesterdayStr;
      endDateParam = yesterdayStr;
    } else if (preset === "last7") {
      startDateParam = getBdDateString(new Date(nowMs - 7 * 24 * 60 * 60 * 1000));
      endDateParam = todayStr;
    } else if (preset === "last30") {
      startDateParam = getBdDateString(new Date(nowMs - 30 * 24 * 60 * 60 * 1000));
      endDateParam = todayStr;
    } else if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
      const [year, month] = monthParam.split("-").map(Number);
      startDateParam = `${monthParam}-01`;
      const lastDay = new Date(year, month, 0).getDate();
      endDateParam = `${monthParam}-${String(lastDay).padStart(2, "0")}`;
    }

    const userRole = session?.user?.role || "PUBLIC";
    const isSuperAdmin = userRole === "ADMIN" || userRole === "EDITOR";
    const statusParam = isSuperAdmin ? requestedStatus : "PUBLISHED";
    const managedDivisions = session?.user?.managedDivisions || [];
    const managedDistricts = session?.user?.managedDistricts || [];
    const userFacilityId = session?.user?.facilityId;

    // RBAC Scoping Enforcement (only when logged in with restricted role)
    let enforcedDivision: string | undefined = requestedDivision || undefined;
    let enforcedDistrict: string | undefined = requestedDistrict || undefined;
    let enforcedFacilityId: string | undefined = requestedFacilityId || undefined;

    if (session?.user && !isSuperAdmin) {
      if (userRole === "USER") {
        if (!userFacilityId) {
          return NextResponse.json({ error: "Forbidden: No assigned facility for user" }, { status: 403 });
        }
        enforcedFacilityId = userFacilityId;
      } else {
        if (managedDistricts.length > 0) {
          if (enforcedDistrict && !managedDistricts.includes(enforcedDistrict)) {
            return NextResponse.json({ error: "Forbidden: Unauthorized district scope" }, { status: 403 });
          }
          if (!enforcedDistrict && managedDistricts.length === 1) {
            enforcedDistrict = managedDistricts[0];
          }
        }
        if (managedDivisions.length > 0) {
          if (enforcedDivision && !managedDivisions.includes(enforcedDivision)) {
            return NextResponse.json({ error: "Forbidden: Unauthorized division scope" }, { status: 403 });
          }
          if (!enforcedDivision && managedDivisions.length === 1) {
            enforcedDivision = managedDivisions[0];
          }
        }
      }
    }

    const isSummaryMode = groupBy === "division" || groupBy === "district" || groupBy === "facility";
    const targetDateStr = endDateParam || todayStr;

    // Auto-publish reports if past publishTime so export matches dashboard totals
    await autoPublishReports(outbreakId);

    // Build Query Filters
    const whereClause: Prisma.ReportWhereInput = {
      outbreakId,
    };

    if (statusParam !== "ALL") {
      whereClause.status = statusParam as any;
    }

    if (isSummaryMode) {
      whereClause.periodStart = {
        lte: new Date(`${targetDateStr}T23:59:59.999Z`),
      };
    } else if (startDateParam || endDateParam) {
      whereClause.periodStart = {};
      if (startDateParam) {
        whereClause.periodStart.gte = new Date(`${startDateParam}T00:00:00.000Z`);
      }
      if (endDateParam) {
        whereClause.periodStart.lte = new Date(`${endDateParam}T23:59:59.999Z`);
      }
    }

    if (enforcedFacilityId) {
      whereClause.facilityId = enforcedFacilityId;
    } else if (enforcedDistrict || enforcedDivision) {
      whereClause.facility = {};
      if (enforcedDistrict) {
        whereClause.facility.district = enforcedDistrict;
      }
      if (enforcedDivision) {
        whereClause.facility.division = enforcedDivision;
      }
    }

    // Fast, lean query: Order strictly by Date and Facility Name
    const rawReports = await prisma.report.findMany({
      where: whereClause,
      select: {
        id: true,
        periodStart: true,
        createdAt: true,
        status: true,
        dataSnapshot: true,
        facility: {
          select: {
            facilityCode: true,
            facilityName: true,
            facilityType: true,
            division: true,
            district: true,
            upazila: true,
            reportingSource: true,
            migratedAt: true,
          },
        },
        user: {
          select: {
            name: true,
            email: true,
          },
        },
      },
      orderBy: [
        { periodStart: "asc" },
        { facility: { facilityName: "asc" } },
      ],
    });

    const reports = rawReports.filter((r) => {
      if (r.facility?.reportingSource === "INDIVIDUAL_API") {
        const migDate = r.facility.migratedAt?.toISOString().split("T")[0];
        const repDate = r.periodStart.toISOString().split("T")[0];
        if (!migDate || repDate >= migDate) return false;
      }
      return true;
    });

    if (!enforcedFacilityId) {
      const extWhere: any = { outbreakId };
      if (isSummaryMode) {
        extWhere.reportDate = { lte: new Date(`${targetDateStr}T23:59:59.999Z`) };
      } else if (startDateParam || endDateParam) {
        extWhere.reportDate = {};
        if (startDateParam) extWhere.reportDate.gte = new Date(`${startDateParam}T00:00:00.000Z`);
        if (endDateParam) extWhere.reportDate.lte = new Date(`${endDateParam}T23:59:59.999Z`);
      }
      if (enforcedDistrict) extWhere.district = enforcedDistrict;
      if (enforcedDivision) extWhere.division = enforcedDivision;

      const [extReports, migratedDistricts, csOffices] = await Promise.all([
        prisma.externalDailyReport.findMany({
          where: extWhere,
          orderBy: [{ reportDate: "asc" }, { district: "asc" }],
        }),
        prisma.migratedDistrict.findMany({
          where: { isActive: true },
          select: { district: true, cutoverDate: true },
        }),
        prisma.facility.findMany({
          where: { facilityName: { contains: "Civil Surgeon Office", mode: "insensitive" } },
          select: { district: true, facilityCode: true, facilityName: true, facilityType: true, upazila: true },
        }),
      ]);

      const csByDist = new Map(csOffices.map((f) => [f.district, f]));
      const cutoverByDist = new Map(
        migratedDistricts.map((m) => [m.district, m.cutoverDate.toISOString().split("T")[0]])
      );

      for (const e of extReports) {
        const repDate = e.reportDate.toISOString().split("T")[0];
        const cutover = cutoverByDist.get(e.district);
        if (!cutover || repDate < cutover) continue;

        const cs = csByDist.get(e.district);
        reports.push({
          id: e.id,
          periodStart: e.reportDate,
          createdAt: e.syncedAt,
          status: "PUBLISHED" as any,
          dataSnapshot: {
            suspected24h: e.suspected24h,
            confirmed24h: e.confirmed24h,
            admitted24h: e.admitted24h,
            discharged24h: e.discharged24h,
            suspectedDeath24h: e.suspectedDeath24h,
            confirmedDeath24h: e.confirmedDeath24h,
            serumSent24h: 0,
          },
          facility: {
            facilityCode: cs?.facilityCode || `IND-${e.district.toUpperCase().replace(/\s+/g, "_")}`,
            facilityName: cs?.facilityName || `${e.district} Civil Surgeon Office`,
            facilityType: cs?.facilityType || "Civil Surgeon Office",
            division: e.division,
            district: e.district,
            upazila: cs?.upazila || null,
            reportingSource: "INDIVIDUAL_API" as any,
            migratedAt: null,
          },
          user: {
            name: "DGHS Individual Surveillance API",
            email: "surveillance.dghs.gov.bd",
          },
        });
      }
    }

    const filePrefix = isSummaryMode
      ? `dghs_measles_${groupBy}_summary_${targetDateStr}`
      : `dghs_measles_raw_${startDateParam || "all"}_to_${endDateParam || "latest"}`;

    // ==========================================
    // 0. AGGREGATED SUMMARY EXPORT (Division / District / Facility)
    // ==========================================
    if (isSummaryMode) {
      type MetricBucket = {
        dailySuspected: number;
        dailySuspDeath: number;
        dailyConfirmed: number;
        dailyConfDeath: number;
        dailyAdmitted: number;
        dailyRecovered: number;
        cumSuspected: number;
        cumSuspDeath: number;
        cumConfirmed: number;
        cumConfDeath: number;
        cumAdmitted: number;
        cumRecovered: number;
      };

      type SummaryEntry = {
        label: string;
        facilityCode?: string;
        division: string;
        district: string;
        metrics: MetricBucket;
      };

      const emptyMetrics = (): MetricBucket => ({
        dailySuspected: 0,
        dailySuspDeath: 0,
        dailyConfirmed: 0,
        dailyConfDeath: 0,
        dailyAdmitted: 0,
        dailyRecovered: 0,
        cumSuspected: 0,
        cumSuspDeath: 0,
        cumConfirmed: 0,
        cumConfDeath: 0,
        cumAdmitted: 0,
        cumRecovered: 0,
      });

      const grouped = new Map<string, SummaryEntry>();
      const totals = emptyMetrics();

      for (const r of reports) {
        const snap = (r.dataSnapshot as Record<string, any>) || {};
        const suspected = Number(snap.suspected24h || 0);
        const confirmed = Number(snap.confirmed24h || 0);
        const admitted = Number(snap.admitted24h || 0);
        const recovered = Number(snap.discharged24h || 0);
        const suspDeath = Number(snap.suspectedDeath24h || 0);
        const confDeath = Number(snap.confirmedDeath24h || 0);

        const divName = r.facility?.division || "Unknown";
        const distName = r.facility?.district || "Unknown";
        const facCode = r.facility?.facilityCode || "";
        const facName = r.facility?.facilityName || "Unknown";

        const key =
          groupBy === "division"
            ? divName
            : groupBy === "district"
              ? `${divName}::${distName}`
              : `${facCode}::${facName}::${distName}`;

        let entry = grouped.get(key);
        if (!entry) {
          entry = {
            label: groupBy === "division" ? divName : groupBy === "district" ? distName : facName,
            facilityCode: facCode,
            division: divName,
            district: distName,
            metrics: emptyMetrics(),
          };
          grouped.set(key, entry);
        }

        const dateStr = r.periodStart.toISOString().split("T")[0];
        const isRangeFilter = Boolean(startDateParam && startDateParam !== targetDateStr);
        const inPeriod = isRangeFilter
          ? dateStr >= startDateParam && dateStr <= targetDateStr
          : dateStr === targetDateStr;

        // Cumulative (<= targetDateStr, already filtered in query)
        entry.metrics.cumSuspected += suspected;
        entry.metrics.cumSuspDeath += suspDeath;
        entry.metrics.cumConfirmed += confirmed;
        entry.metrics.cumConfDeath += confDeath;
        entry.metrics.cumAdmitted += admitted;
        entry.metrics.cumRecovered += recovered;

        totals.cumSuspected += suspected;
        totals.cumSuspDeath += suspDeath;
        totals.cumConfirmed += confirmed;
        totals.cumConfDeath += confDeath;
        totals.cumAdmitted += admitted;
        totals.cumRecovered += recovered;

        if (inPeriod) {
          entry.metrics.dailySuspected += suspected;
          entry.metrics.dailySuspDeath += suspDeath;
          entry.metrics.dailyConfirmed += confirmed;
          entry.metrics.dailyConfDeath += confDeath;
          entry.metrics.dailyAdmitted += admitted;
          entry.metrics.dailyRecovered += recovered;

          totals.dailySuspected += suspected;
          totals.dailySuspDeath += suspDeath;
          totals.dailyConfirmed += confirmed;
          totals.dailyConfDeath += confDeath;
          totals.dailyAdmitted += admitted;
          totals.dailyRecovered += recovered;
        }
      }

      const sortedEntries = Array.from(grouped.values()).sort((a, b) =>
        a.label.localeCompare(b.label, "en", { numeric: true, sensitivity: "base" })
      );

      const dimColumns =
        groupBy === "division"
          ? [{ header: "Division", width: 18 }]
          : groupBy === "district"
            ? [
                { header: "District", width: 20 },
                { header: "Division", width: 16 },
              ]
            : [
                { header: "Facility Name", width: 34 },
                { header: "Facility Code", width: 16 },
                { header: "District", width: 18 },
                { header: "Division", width: 16 },
              ];

      const periodLabel =
        preset === "last7"
          ? "Last 7 Days"
          : preset === "last30"
            ? "Last 30 Days"
            : startDateParam && startDateParam !== targetDateStr
              ? `${startDateParam} to ${targetDateStr}`
              : "Last 24h";

      const metricColumns = [
        { header: `${periodLabel} Suspected Cases`, width: 22 },
        { header: `${periodLabel} Suspected Deaths`, width: 22 },
        { header: `${periodLabel} Confirmed Cases`, width: 22 },
        { header: `${periodLabel} Confirmed Deaths`, width: 22 },
        { header: `${periodLabel} Admitted`, width: 18 },
        { header: `${periodLabel} Recovered`, width: 18 },
        { header: "Cumulative Suspected Cases", width: 24 },
        { header: "Cumulative Suspected Deaths", width: 24 },
        { header: "Cumulative Confirmed Cases", width: 24 },
        { header: "Cumulative Confirmed Deaths", width: 24 },
        { header: "Cumulative Admitted", width: 20 },
        { header: "Cumulative Recovered", width: 20 },
      ];

      const allColumns = [...dimColumns, ...metricColumns];

      const buildDimValues = (e: SummaryEntry): string[] => {
        if (groupBy === "division") return [translateLocationName(e.division, lang)];
        if (groupBy === "district") {
          return [translateLocationName(e.district, lang), translateLocationName(e.division, lang)];
        }
        return [
          e.label,
          e.facilityCode || "",
          translateLocationName(e.district, lang),
          translateLocationName(e.division, lang),
        ];
      };

      const buildMetricValues = (m: MetricBucket): number[] => [
        m.dailySuspected,
        m.dailySuspDeath,
        m.dailyConfirmed,
        m.dailyConfDeath,
        m.dailyAdmitted,
        m.dailyRecovered,
        m.cumSuspected,
        m.cumSuspDeath,
        m.cumConfirmed,
        m.cumConfDeath,
        m.cumAdmitted,
        m.cumRecovered,
      ];

      const totalLabel = lang.startsWith("bn") ? "মোট" : "Total";
      const totalDims =
        groupBy === "division"
          ? [totalLabel]
          : groupBy === "district"
            ? [totalLabel, ""]
            : [totalLabel, "", "", ""];

      if (format === "csv") {
        const csvLines: string[] = ["\uFEFF" + allColumns.map((c) => escapeCsvField(c.header)).join(",")];
        for (const e of sortedEntries) {
          csvLines.push(
            [...buildDimValues(e).map(escapeCsvField), ...buildMetricValues(e.metrics)].join(",")
          );
        }
        csvLines.push([...totalDims.map(escapeCsvField), ...buildMetricValues(totals)].join(","));
        return new NextResponse(csvLines.join("\r\n"), {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${filePrefix}.csv"`,
            "Cache-Control": "no-store",
          },
        });
      }

      const summaryHeaderCells = allColumns.map((col) => ({
        value: col.header,
        fontWeight: "bold" as const,
        color: "#FFFFFF",
        backgroundColor: "#0F172A",
        align: "center" as const,
        alignVertical: "center" as const,
        height: 26,
        fontSize: 10,
      }));

      const summarySheetData: SheetData = [summaryHeaderCells];
      for (const e of sortedEntries) {
        summarySheetData.push([
          ...buildDimValues(e).map((v) => ({ value: v })),
          ...buildMetricValues(e.metrics).map((v) => ({ value: v })),
        ]);
      }
      summarySheetData.push([
        ...totalDims.map((v) => ({ value: v, fontWeight: "bold" as const, backgroundColor: "#F1F5F9" })),
        ...buildMetricValues(totals).map((v) => ({
          value: v,
          fontWeight: "bold" as const,
          backgroundColor: "#F1F5F9",
        })),
      ]);

      const sheetName =
        groupBy === "division"
          ? "By_Division"
          : groupBy === "district"
            ? "By_District"
            : "By_Facility";

      const buffer = await writeXlsxFile(summarySheetData, {
        sheet: sheetName,
        stickyRowsCount: 1,
        columns: allColumns.map((col) => ({ width: col.width })),
      }).toBuffer();

      return new NextResponse(buffer as any, {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${filePrefix}.xlsx"`,
          "Cache-Control": "no-store",
        },
      });
    }

    // ==========================================
    // 1. RAW CSV EXPORT (Ultra-fast & lean)
    // ==========================================
    if (format === "csv") {
      const csvHeaders = [
        "report_date",
        "facility_code",
        "facility_name",
        "facility_type",
        "division",
        "district",
        "upazila",
        "suspected_cases",
        "confirmed_cases",
        "suspected_deaths",
        "confirmed_deaths",
        "total_deaths",
        "admitted",
        "discharged",
        "serum_sent",
        "serum_tested",
        "is_nil_report",
        "status",
        "submitted_at",
        "reporter_name",
        "remarks",
      ];

      // Add UTF-8 BOM (\uFEFF) for immediate native Excel UTF-8 support
      const rows: string[] = ["\uFEFF" + csvHeaders.join(",")];

      for (const r of reports) {
        const snap = (r.dataSnapshot as Record<string, any>) || {};
        const suspected = Number(snap.suspected24h || 0);
        const confirmed = Number(snap.confirmed24h || 0);
        const admitted = Number(snap.admitted24h || 0);
        const discharged = Number(snap.discharged24h || 0);
        const suspDeath = Number(snap.suspectedDeath24h || 0);
        const confDeath = Number(snap.confirmedDeath24h || 0);
        const totalDeaths = suspDeath + confDeath;
        const serumSent = Number(snap.serumSent24h || 0);
        const serumTested = Number(snap.serumTested24h || snap.serumTested || 0);

        const isNilReport =
          suspected === 0 &&
          confirmed === 0 &&
          admitted === 0 &&
          discharged === 0 &&
          totalDeaths === 0;

        const dateStr = r.periodStart.toISOString().split("T")[0];
        const submittedAt = r.createdAt.toISOString().replace("T", " ").substring(0, 19);
        const remarks = snap.remarks || snap.comments || "";

        const row = [
          dateStr,
          escapeCsvField(r.facility?.facilityCode || ""),
          escapeCsvField(r.facility?.facilityName || ""),
          escapeCsvField(r.facility?.facilityType || ""),
          escapeCsvField(r.facility?.division || ""),
          escapeCsvField(r.facility?.district || ""),
          escapeCsvField(r.facility?.upazila || ""),
          suspected,
          confirmed,
          suspDeath,
          confDeath,
          totalDeaths,
          admitted,
          discharged,
          serumSent,
          serumTested,
          isNilReport ? "YES" : "NO",
          escapeCsvField(r.status),
          submittedAt,
          escapeCsvField(r.user?.name || ""),
          escapeCsvField(remarks),
        ];

        rows.push(row.join(","));
      }

      const csvContent = rows.join("\r\n");
      return new NextResponse(csvContent, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filePrefix}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    // ==========================================
    // 2. RAW EXCEL EXPORT (Direct In-Memory Generation)
    // ==========================================
    const exportColumns = [
      { header: "Report Date", width: 14 },
      { header: "Facility Code", width: 14 },
      { header: "Facility Name", width: 32 },
      { header: "Facility Type", width: 16 },
      { header: "Division", width: 14 },
      { header: "District", width: 14 },
      { header: "Upazila", width: 14 },
      { header: "Suspected (24h)", width: 16 },
      { header: "Confirmed (24h)", width: 16 },
      { header: "Suspected Deaths", width: 16 },
      { header: "Confirmed Deaths", width: 16 },
      { header: "Total Deaths", width: 14 },
      { header: "Admitted (24h)", width: 14 },
      { header: "Discharged (24h)", width: 16 },
      { header: "Serum Sent", width: 14 },
      { header: "Serum Tested", width: 14 },
      { header: "Nil Report", width: 12 },
      { header: "Status", width: 12 },
      { header: "Submitted At", width: 20 },
      { header: "Reporter", width: 22 },
      { header: "Remarks", width: 28 },
    ];

    const headerCells = exportColumns.map((col) => ({
      value: col.header,
      fontWeight: "bold" as const,
      color: "#FFFFFF",
      backgroundColor: "#0F172A",
      align: "center" as const,
      alignVertical: "center" as const,
      height: 26,
      fontSize: 10,
    }));

    const sheetData: SheetData = [headerCells];

    for (const r of reports) {
      const snap = (r.dataSnapshot as Record<string, any>) || {};
      const suspected = Number(snap.suspected24h || 0);
      const confirmed = Number(snap.confirmed24h || 0);
      const admitted = Number(snap.admitted24h || 0);
      const discharged = Number(snap.discharged24h || 0);
      const suspDeath = Number(snap.suspectedDeath24h || 0);
      const confDeath = Number(snap.confirmedDeath24h || 0);
      const totalDeaths = suspDeath + confDeath;
      const serumSent = Number(snap.serumSent24h || 0);
      const serumTested = Number(snap.serumTested24h || snap.serumTested || 0);

      const isNilReport =
        suspected === 0 &&
        confirmed === 0 &&
        admitted === 0 &&
        discharged === 0 &&
        totalDeaths === 0;

      const dateStr = r.periodStart.toISOString().split("T")[0];
      const submittedAt = r.createdAt.toISOString().replace("T", " ").substring(0, 19);
      const remarks = String(snap.remarks || snap.comments || "");

      sheetData.push([
        { value: dateStr },
        { value: r.facility?.facilityCode || "" },
        { value: r.facility?.facilityName || "" },
        { value: r.facility?.facilityType || "" },
        { value: r.facility?.division || "" },
        { value: r.facility?.district || "" },
        { value: r.facility?.upazila || "" },
        { value: suspected },
        { value: confirmed },
        { value: suspDeath },
        { value: confDeath },
        { value: totalDeaths },
        { value: admitted },
        { value: discharged },
        { value: serumSent },
        { value: serumTested },
        { value: isNilReport ? "YES" : "NO" },
        { value: r.status },
        { value: submittedAt },
        { value: r.user?.name || "" },
        { value: remarks },
      ]);
    }

    const buffer = await writeXlsxFile(sheetData, {
      sheet: "Raw_Data_by_Date_Facility",
      stickyRowsCount: 1,
      columns: exportColumns.map((col) => ({ width: col.width })),
    }).toBuffer();

    return new NextResponse(buffer as any, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filePrefix}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Export generation error:", error);
    return NextResponse.json({ error: "Failed to generate export file" }, { status: 500 });
  }
}
