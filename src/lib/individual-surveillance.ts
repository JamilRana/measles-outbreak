import { prisma } from "@/lib/prisma";
import { invalidateOutbreakCaches } from "@/lib/redis";
import { EPI_DIVISION_ID_BY_CANONICAL } from "@/lib/epi-locations";
import { getBdTime, getBdDateString } from "@/lib/timezone";
import { revalidateTag } from "next/cache";

const BASE_URL = process.env.INDIVIDUAL_SURVEILLANCE_BASE_URL || "https://surveillance.dghs.gov.bd";

export interface DetailedAnalysisPeriodCounts {
  suspected_cases: number;
  suspected_deaths: number;
  confirmed_cases: number;
  confirmed_deaths: number;
  total_cases: number;
  total_deaths: number;
  admissions: number;
  discharged: number;
}

export interface DetailedAnalysisRow {
  location_id: number;
  location_name: string;
  location_type: "division" | "district" | "city_corporation" | "upazila";
  last_24_hours: DetailedAnalysisPeriodCounts;
  cumulative: DetailedAnalysisPeriodCounts;
}

export interface DetailedAnalysisResponse {
  level: "division" | "district" | "upazila";
  division_id: number | null;
  district_id: number | null;
  upazila_id: number | null;
  last_24_hours_date: string;
  rows: DetailedAnalysisRow[];
}

export interface MeaslesSummaryResponse {
  mode: "live_today" | "cumulative";
  date_from: string | null;
  date_to: string | null;
  division_id: number | null;
  district_id: number | null;
  upazila_id: number | null;
  suspected_cases: { case_total_count: number; death_total_count: number };
  confirmed_cases: { case_total_count: number; death_total_count: number };
  admission: { total_count: number };
  discharged: { total_count: number };
}

async function fetchJson<T>(url: string): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Individual API ${res.status} for ${url}: ${text}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchDetailedAnalysisByDivision(
  epiDivisionId: number
): Promise<DetailedAnalysisResponse> {
  const url = new URL("/api/v1/mis/press-release/measles/detailed-analysis", BASE_URL);
  url.searchParams.set("division_id", String(epiDivisionId));
  return fetchJson<DetailedAnalysisResponse>(url.toString());
}

export async function fetchDistrictSummaryForDate(
  epiDistrictId: number,
  dateStr: string
): Promise<MeaslesSummaryResponse> {
  return fetchDistrictCumulativeRange(epiDistrictId, dateStr, dateStr);
}

export async function fetchDistrictCumulativeRange(
  epiDistrictId: number,
  dateFrom: string,
  dateTo: string
): Promise<MeaslesSummaryResponse> {
  const url = new URL("/api/v1/mis/press-release/measles", BASE_URL);
  url.searchParams.set("mode", "cumulative");
  url.searchParams.set("date_from", dateFrom);
  url.searchParams.set("date_to", dateTo);
  url.searchParams.set("district_id", String(epiDistrictId));
  return fetchJson<MeaslesSummaryResponse>(url.toString());
}

function toUtcDateOnly(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

export interface SyncResult {
  outbreakId: string;
  reportDate: string;
  districtsSynced: number;
  skippedBeforeCutover: number;
  divisionsQueried: number[];
  syncedAt: string;
}

/**
 * Syncs `last_24_hours` from the DGHS Individual Surveillance API for all
 * active `MigratedDistrict` entries, rolling City Corporations into their
 * parent district and upserting into `ExternalDailyReport`.
 */
export async function syncIndividualSurveillanceToday(
  outbreakId: string
): Promise<SyncResult> {
  const migrated = await prisma.migratedDistrict.findMany({
    where: { isActive: true },
  });

  if (migrated.length === 0) {
    return {
      outbreakId,
      reportDate: getBdDateString(getBdTime()),
      districtsSynced: 0,
      skippedBeforeCutover: 0,
      divisionsQueried: [],
      syncedAt: new Date().toISOString(),
    };
  }

  const divisionIds = Array.from(
    new Set(
      migrated
        .map((m) => EPI_DIVISION_ID_BY_CANONICAL[m.division])
        .filter((id): id is number => typeof id === "number")
    )
  );

  // Determine the authoritative report date from detailed-analysis
  const responses = await Promise.all(
    divisionIds.map((divId) => fetchDetailedAnalysisByDivision(divId))
  );

  const reportDateStr =
    responses.find((r) => r.last_24_hours_date)?.last_24_hours_date ||
    getBdDateString(getBdTime());
  const reportDate = toUtcDateOnly(reportDateStr);

  // Fetch local post-cutover cumulative totals for days strictly BEFORE reportDate
  // so already-published days stay frozen and any late entries roll into today.
  const priorReports = await prisma.externalDailyReport.findMany({
    where: {
      outbreakId,
      reportDate: { lt: reportDate },
    },
    select: {
      district: true,
      suspected24h: true,
      confirmed24h: true,
      admitted24h: true,
      discharged24h: true,
      suspectedDeath24h: true,
      confirmedDeath24h: true,
    },
  });

  const priorByDistrict = new Map<
    string,
    {
      suspected: number;
      confirmed: number;
      admitted: number;
      discharged: number;
      suspectedDeath: number;
      confirmedDeath: number;
    }
  >();

  for (const p of priorReports) {
    const cur = priorByDistrict.get(p.district) || {
      suspected: 0,
      confirmed: 0,
      admitted: 0,
      discharged: 0,
      suspectedDeath: 0,
      confirmedDeath: 0,
    };
    cur.suspected += p.suspected24h;
    cur.confirmed += p.confirmed24h;
    cur.admitted += p.admitted24h;
    cur.discharged += p.discharged24h;
    cur.suspectedDeath += p.suspectedDeath24h;
    cur.confirmedDeath += p.confirmedDeath24h;
    priorByDistrict.set(p.district, cur);
  }

  // Aggregate upstream post-cutover cumulative counts [cutoverDate .. reportDateStr]
  // per canonical parent district (rolling up City Corporations).
  const upstreamCumByDistrict = new Map<
    string,
    {
      division: string;
      district: string;
      suspected: number;
      confirmed: number;
      admitted: number;
      discharged: number;
      suspectedDeath: number;
      confirmedDeath: number;
      sourceBreakdown: Array<{
        epiDistrictId: number;
        epiLocationName: string;
        isCityCorporation: boolean;
        cumulativeSinceCutover: MeaslesSummaryResponse;
      }>;
    }
  >();

  let skippedBeforeCutover = 0;
  const eligible = migrated.filter((m) => {
    const cutoverStr = m.cutoverDate.toISOString().split("T")[0];
    if (reportDateStr < cutoverStr) {
      skippedBeforeCutover++;
      return false;
    }
    return true;
  });

  const cumResponses = await Promise.all(
    eligible.map(async (m) => {
      const cutoverStr = m.cutoverDate.toISOString().split("T")[0];
      const data = await fetchDistrictCumulativeRange(m.epiDistrictId, cutoverStr, reportDateStr);
      return { cfg: m, data };
    })
  );

  for (const { cfg, data } of cumResponses) {
    const key = `${cfg.division}::${cfg.district}`;
    const existing = upstreamCumByDistrict.get(key) || {
      division: cfg.division,
      district: cfg.district,
      suspected: 0,
      confirmed: 0,
      admitted: 0,
      discharged: 0,
      suspectedDeath: 0,
      confirmedDeath: 0,
      sourceBreakdown: [],
    };

    existing.suspected += Number(data.suspected_cases?.case_total_count) || 0;
    existing.confirmed += Number(data.confirmed_cases?.case_total_count) || 0;
    existing.suspectedDeath += Number(data.suspected_cases?.death_total_count) || 0;
    existing.confirmedDeath += Number(data.confirmed_cases?.death_total_count) || 0;
    existing.admitted += Number(data.admission?.total_count) || 0;
    existing.discharged += Number(data.discharged?.total_count) || 0;
    existing.sourceBreakdown.push({
      epiDistrictId: cfg.epiDistrictId,
      epiLocationName: cfg.epiLocationName,
      isCityCorporation: cfg.isCityCorporation,
      cumulativeSinceCutover: data,
    });

    upstreamCumByDistrict.set(key, existing);
  }

  // Compute today's delta = max(0, upstream_post_cutover_cumulative - local_prior_post_cutover_sum)
  const grouped = new Map<
    string,
    {
      division: string;
      district: string;
      suspected24h: number;
      confirmed24h: number;
      admitted24h: number;
      discharged24h: number;
      suspectedDeath24h: number;
      confirmedDeath24h: number;
      sourceBreakdown: any[];
    }
  >();

  for (const [key, cum] of upstreamCumByDistrict.entries()) {
    const prior = priorByDistrict.get(cum.district) || {
      suspected: 0,
      confirmed: 0,
      admitted: 0,
      discharged: 0,
      suspectedDeath: 0,
      confirmedDeath: 0,
    };

    grouped.set(key, {
      division: cum.division,
      district: cum.district,
      suspected24h: Math.max(0, cum.suspected - prior.suspected),
      confirmed24h: Math.max(0, cum.confirmed - prior.confirmed),
      admitted24h: Math.max(0, cum.admitted - prior.admitted),
      discharged24h: Math.max(0, cum.discharged - prior.discharged),
      suspectedDeath24h: Math.max(0, cum.suspectedDeath - prior.suspectedDeath),
      confirmedDeath24h: Math.max(0, cum.confirmedDeath - prior.confirmedDeath),
      sourceBreakdown: cum.sourceBreakdown,
    });
  }

  const now = new Date();
  for (const entry of grouped.values()) {
    await prisma.externalDailyReport.upsert({
      where: {
        outbreakId_district_reportDate: {
          outbreakId,
          district: entry.district,
          reportDate,
        },
      },
      update: {
        division: entry.division,
        suspected24h: entry.suspected24h,
        confirmed24h: entry.confirmed24h,
        admitted24h: entry.admitted24h,
        discharged24h: entry.discharged24h,
        suspectedDeath24h: entry.suspectedDeath24h,
        confirmedDeath24h: entry.confirmedDeath24h,
        sourceBreakdown: entry.sourceBreakdown as any,
        syncedAt: now,
      },
      create: {
        outbreakId,
        division: entry.division,
        district: entry.district,
        reportDate,
        suspected24h: entry.suspected24h,
        confirmed24h: entry.confirmed24h,
        admitted24h: entry.admitted24h,
        discharged24h: entry.discharged24h,
        suspectedDeath24h: entry.suspectedDeath24h,
        confirmedDeath24h: entry.confirmedDeath24h,
        sourceBreakdown: entry.sourceBreakdown as any,
        syncedAt: now,
      },
    });
  }

  await invalidateDashboardAndCaches(outbreakId);

  return {
    outbreakId,
    reportDate: reportDateStr,
    districtsSynced: grouped.size,
    skippedBeforeCutover,
    divisionsQueried: divisionIds,
    syncedAt: now.toISOString(),
  };
}

/**
 * Backfills a specific date range (inclusive) for all active MigratedDistricts
 * using `/api/v1/mis/press-release/measles`.
 */
export async function backfillIndividualSurveillanceRange(
  outbreakId: string,
  dateFrom: string,
  dateTo: string
): Promise<{ datesProcessed: number; recordsUpserted: number }> {
  const migrated = await prisma.migratedDistrict.findMany({
    where: { isActive: true },
  });

  if (migrated.length === 0) {
    return { datesProcessed: 0, recordsUpserted: 0 };
  }

  const dates: string[] = [];
  const cursor = new Date(`${dateFrom}T00:00:00.000Z`);
  const end = new Date(`${dateTo}T00:00:00.000Z`);
  while (cursor <= end) {
    dates.push(cursor.toISOString().split("T")[0]);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  let recordsUpserted = 0;

  for (const dateStr of dates) {
    const eligible = migrated.filter(
      (m) => dateStr >= m.cutoverDate.toISOString().split("T")[0]
    );
    if (eligible.length === 0) continue;

    const grouped = new Map<
      string,
      {
        division: string;
        district: string;
        suspected24h: number;
        confirmed24h: number;
        admitted24h: number;
        discharged24h: number;
        suspectedDeath24h: number;
        confirmedDeath24h: number;
        sourceBreakdown: any[];
      }
    >();

    const results = await Promise.all(
      eligible.map(async (m) => ({
        cfg: m,
        data: await fetchDistrictSummaryForDate(m.epiDistrictId, dateStr),
      }))
    );

    for (const { cfg, data } of results) {
      const key = `${cfg.division}::${cfg.district}`;
      const existing = grouped.get(key) || {
        division: cfg.division,
        district: cfg.district,
        suspected24h: 0,
        confirmed24h: 0,
        admitted24h: 0,
        discharged24h: 0,
        suspectedDeath24h: 0,
        confirmedDeath24h: 0,
        sourceBreakdown: [],
      };

      existing.suspected24h += Number(data.suspected_cases?.case_total_count) || 0;
      existing.confirmed24h += Number(data.confirmed_cases?.case_total_count) || 0;
      existing.suspectedDeath24h += Number(data.suspected_cases?.death_total_count) || 0;
      existing.confirmedDeath24h += Number(data.confirmed_cases?.death_total_count) || 0;
      existing.admitted24h += Number(data.admission?.total_count) || 0;
      existing.discharged24h += Number(data.discharged?.total_count) || 0;
      existing.sourceBreakdown.push({
        epiDistrictId: cfg.epiDistrictId,
        epiLocationName: cfg.epiLocationName,
        isCityCorporation: cfg.isCityCorporation,
        data,
      });
      grouped.set(key, existing);
    }

    const reportDate = toUtcDateOnly(dateStr);
    const now = new Date();
    for (const entry of grouped.values()) {
      await prisma.externalDailyReport.upsert({
        where: {
          outbreakId_district_reportDate: {
            outbreakId,
            district: entry.district,
            reportDate,
          },
        },
        update: {
          division: entry.division,
          suspected24h: entry.suspected24h,
          confirmed24h: entry.confirmed24h,
          admitted24h: entry.admitted24h,
          discharged24h: entry.discharged24h,
          suspectedDeath24h: entry.suspectedDeath24h,
          confirmedDeath24h: entry.confirmedDeath24h,
          sourceBreakdown: entry.sourceBreakdown as any,
          syncedAt: now,
        },
        create: {
          outbreakId,
          division: entry.division,
          district: entry.district,
          reportDate,
          suspected24h: entry.suspected24h,
          confirmed24h: entry.confirmed24h,
          admitted24h: entry.admitted24h,
          discharged24h: entry.discharged24h,
          suspectedDeath24h: entry.suspectedDeath24h,
          confirmedDeath24h: entry.confirmedDeath24h,
          sourceBreakdown: entry.sourceBreakdown as any,
          syncedAt: now,
        },
      });
      recordsUpserted++;
    }
  }

  await invalidateDashboardAndCaches(outbreakId);

  return { datesProcessed: dates.length, recordsUpserted };
}

export async function invalidateDashboardAndCaches(outbreakId: string) {
  await invalidateOutbreakCaches(outbreakId).catch(() => {});
  try {
    revalidateTag("dashboard", "max");
    revalidateTag(`dashboard-summary-${outbreakId}`, "max");
    revalidateTag(`dashboard-timeseries-${outbreakId}`, "max");
  } catch {
    // revalidateTag may not be available outside Next.js request context (e.g. CLI scripts)
  }
}
