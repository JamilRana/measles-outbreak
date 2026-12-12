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
  const url = new URL("/api/v1/mis/press-release/measles", BASE_URL);
  url.searchParams.set("mode", "cumulative");
  url.searchParams.set("date_from", dateStr);
  url.searchParams.set("date_to", dateStr);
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

  const migratedByEpiId = new Map(migrated.map((m) => [m.epiDistrictId, m]));
  const divisionIds = Array.from(
    new Set(
      migrated
        .map((m) => EPI_DIVISION_ID_BY_CANONICAL[m.division])
        .filter((id): id is number => typeof id === "number")
    )
  );

  const responses = await Promise.all(
    divisionIds.map((divId) => fetchDetailedAnalysisByDivision(divId))
  );

  const reportDateStr =
    responses.find((r) => r.last_24_hours_date)?.last_24_hours_date ||
    getBdDateString(getBdTime());
  const reportDate = toUtcDateOnly(reportDateStr);

  // Aggregate rows by canonical parent district (rolling up City Corporations)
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
      sourceBreakdown: Array<{
        epiDistrictId: number;
        epiLocationName: string;
        isCityCorporation: boolean;
        counts: DetailedAnalysisPeriodCounts;
      }>;
    }
  >();

  let skippedBeforeCutover = 0;

  for (const res of responses) {
    for (const row of res.rows) {
      const cfg = migratedByEpiId.get(row.location_id);
      if (!cfg) continue;

      const cutoverStr = cfg.cutoverDate.toISOString().split("T")[0];
      if (reportDateStr < cutoverStr) {
        skippedBeforeCutover++;
        continue;
      }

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

      const c = row.last_24_hours;
      existing.suspected24h += Number(c.suspected_cases) || 0;
      existing.confirmed24h += Number(c.confirmed_cases) || 0;
      existing.admitted24h += Number(c.admissions) || 0;
      existing.discharged24h += Number(c.discharged) || 0;
      existing.suspectedDeath24h += Number(c.suspected_deaths) || 0;
      existing.confirmedDeath24h += Number(c.confirmed_deaths) || 0;
      existing.sourceBreakdown.push({
        epiDistrictId: row.location_id,
        epiLocationName: row.location_name,
        isCityCorporation: cfg.isCityCorporation,
        counts: c,
      });

      grouped.set(key, existing);
    }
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
