/**
 * Pure, unit-testable epidemiological calculation layer.
 * Zero React/DOM dependencies.
 *
 * Conventions:
 * - `null` = missing observation (no report submitted/synced for that calendar date)
 * - `0`    = true zero (report exists with value 0)
 * - `isProvisional` = latest N days (default 2) subject to reporting delays
 */

export interface RawTimeseriesRow {
  date: string; // YYYY-MM-DD
  suspected: number | null;
  confirmed: number | null;
  deaths: number | null;
  hospitalized: number | null;
}

export interface CalendarSeriesPoint {
  date: string; // YYYY-MM-DD
  suspected: number | null;
  confirmed: number | null;
  deaths: number | null;
  hospitalized: number | null;
  isMissing: boolean;
  isProvisional: boolean;
}

export interface EnrichedTimeseriesPoint extends CalendarSeriesPoint {
  confirmedAvg7: number | null;
  confirmedAvg14: number | null;
  suspectedAvg7: number | null;
  suspectedAvg14: number | null;
  deathsAvg7: number | null;
  wowGrowthPct: number | null;
  wowStatus: "valid" | "suppressed" | "insufficient";
  wowSuppressedReason: string | null;
  doublingTimeDays: number | null;
  confirmationRatePct: number | null;
}

export interface RtEstimate {
  mean: number | null;
  ciLower: number | null;
  ciUpper: number | null;
  status: "declining" | "stable" | "growing" | "unknown";
  method: string;
  caseSeriesUsed: "confirmed" | "suspected" | "none";
  serialInterval: {
    distribution: "gamma";
    meanDays: number;
    sdDays: number;
  };
  windowDays: number;
  estimationDate: string | null;
  dataCompleteness: "complete" | "provisional" | "insufficient";
}

export interface CfrResult {
  ratePct: number | null;
  deaths: number;
  confirmedCases: number;
  cohortLabel: string;
  periodLabel: string;
}

export interface WeeklyEpiPoint {
  weekStart: string; // YYYY-MM-DD (ISO Monday)
  weekEnd: string;   // YYYY-MM-DD (ISO Sunday)
  isoWeek: string;   // e.g. 2026-W51
  weekLabel: string;
  confirmed: number;
  suspected: number;
  deaths: number;
  cumulativeConfirmed: number;
  cumulativeSuspected: number;
  hasProvisional: boolean;
  isProvisional: boolean;
}

export interface MonthlyEpiPoint {
  monthKey: string;   // YYYY-MM
  monthStart: string; // YYYY-MM-01
  monthEnd: string;   // YYYY-MM-DD (last day of month)
  confirmed: number;
  suspected: number;
  deaths: number;
  cumulativeConfirmed: number;
  cumulativeSuspected: number;
  hasProvisional: boolean;
  isProvisional: boolean;
}

/**
 * Add `deltaDays` to a YYYY-MM-DD UTC date string.
 */
export function addDaysToDateStr(dateStr: string, deltaDays: number): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().split("T")[0];
}

/**
 * Fill every calendar day in [startDate, endDate] inclusive.
 * Dates absent from `rows` become explicit `null` (`isMissing: true`),
 * preserving true `0` values (`isMissing: false`).
 * The latest `provisionalDays` ending at `referenceToday` (or `endDate`) are flagged `isProvisional`.
 */
export function fillCalendarSeries(
  rows: RawTimeseriesRow[],
  startDate: string,
  endDate: string,
  provisionalDays = 2,
  referenceToday?: string
): CalendarSeriesPoint[] {
  const byDate = new Map<string, RawTimeseriesRow>();
  for (const r of rows) {
    byDate.set(r.date, r);
  }

  const refEnd = referenceToday || endDate;
  const provCutoff =
    provisionalDays > 0 ? addDaysToDateStr(refEnd, -(provisionalDays - 1)) : "";

  const out: CalendarSeriesPoint[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    const found = byDate.get(cursor);
    const isProvisional = provisionalDays > 0 && cursor >= provCutoff && cursor <= refEnd;

    if (!found) {
      out.push({
        date: cursor,
        suspected: null,
        confirmed: null,
        deaths: null,
        hospitalized: null,
        isMissing: true,
        isProvisional,
      });
    } else {
      out.push({
        date: cursor,
        suspected: found.suspected,
        confirmed: found.confirmed,
        deaths: found.deaths,
        hospitalized: found.hospitalized,
        isMissing: false,
        isProvisional,
      });
    }
    cursor = addDaysToDateStr(cursor, 1);
  }
  return out;
}

/**
 * Compute exact rolling mean over `windowSize` consecutive days ending at `index`.
 * Missing (`null`) days are excluded from the denominator only if at least
 * `minValid` observations exist; if all days in the window are missing or
 * `index < windowSize - 1` (no full calendar window), returns `null`.
 */
export function rollingMeanAt(
  series: Array<number | null>,
  index: number,
  windowSize: number,
  minValid = Math.ceil(windowSize / 2)
): number | null {
  if (index < windowSize - 1) return null;
  let sum = 0;
  let count = 0;
  for (let i = index - windowSize + 1; i <= index; i++) {
    const v = series[i];
    if (v !== null && Number.isFinite(v)) {
      sum += v;
      count++;
    }
  }
  if (count < minValid) return null;
  return Math.round((sum / count) * 10) / 10;
}

/**
 * Compute rolling sum over `windowSize` consecutive days ending at `index`.
 * Requires `index >= windowSize - 1` and at least 1 non-null observation.
 */
function rollingSumAt(
  series: Array<number | null>,
  index: number,
  windowSize: number
): { sum: number; validCount: number } | null {
  if (index < windowSize - 1) return null;
  let sum = 0;
  let validCount = 0;
  for (let i = index - windowSize + 1; i <= index; i++) {
    const v = series[i];
    if (v !== null && Number.isFinite(v)) {
      sum += v;
      validCount++;
    }
  }
  if (validCount === 0) return null;
  return { sum, validCount };
}

/**
 * Enrich a full calendar series (including lookback buffer) with:
 * - 7-day & 14-day rolling averages (no partial windows)
 * - Week-over-week % change (with small-denominator suppression)
 * - Doubling / halving time (days) when growth is valid and non-zero
 * - Confirmation rate (%)
 * Then crops to `[displayStartDate, displayEndDate]`.
 */
export function enrichTimeseriesWithLookback(
  fullSeries: CalendarSeriesPoint[],
  displayStartDate: string,
  displayEndDate?: string,
  minWowDenominator = 5
): EnrichedTimeseriesPoint[] {
  const confirmedVals = fullSeries.map((p) => p.confirmed);
  const suspectedVals = fullSeries.map((p) => p.suspected);
  const deathsVals = fullSeries.map((p) => p.deaths);

  const enriched: EnrichedTimeseriesPoint[] = fullSeries.map((p, i) => {
    const confirmedAvg7 = rollingMeanAt(confirmedVals, i, 7);
    const confirmedAvg14 = rollingMeanAt(confirmedVals, i, 14);
    const suspectedAvg7 = rollingMeanAt(suspectedVals, i, 7);
    const suspectedAvg14 = rollingMeanAt(suspectedVals, i, 14);
    const deathsAvg7 = rollingMeanAt(deathsVals, i, 7);

    // Choose confirmed for WoW if any confirmed cases exist in the series, else suspected
    const hasAnyConfirmed = confirmedVals.some((v) => v !== null && v > 0);
    const growthSeries = hasAnyConfirmed ? confirmedVals : suspectedVals;

    let wowGrowthPct: number | null = null;
    let wowStatus: "valid" | "suppressed" | "insufficient" = "insufficient";
    let wowSuppressedReason: string | null = null;
    let doublingTimeDays: number | null = null;

    if (i >= 13) {
      const currWeek = rollingSumAt(growthSeries, i, 7);
      const prevWeek = rollingSumAt(growthSeries, i - 7, 7);

      if (!currWeek || !prevWeek) {
        wowStatus = "insufficient";
        wowSuppressedReason = "Missing data in 14-day comparison window";
      } else if (prevWeek.sum < minWowDenominator) {
        wowStatus = "suppressed";
        wowSuppressedReason =
          prevWeek.sum === 0
            ? "Prior 7-day total is 0 (division by zero suppressed)"
            : `Prior 7-day total (${prevWeek.sum}) < ${minWowDenominator} (small-denominator noise suppressed)`;
      } else {
        const pct = ((currWeek.sum - prevWeek.sum) / prevWeek.sum) * 100;
        wowGrowthPct = Math.round(pct * 10) / 10;
        wowStatus = "valid";

        // Doubling / halving time over 7-day step: T = 7 * ln(2) / ln(curr / prev)
        if (currWeek.sum > 0 && currWeek.sum !== prevWeek.sum) {
          const ratio = currWeek.sum / prevWeek.sum;
          const dt = (7 * Math.LN2) / Math.log(ratio);
          if (Number.isFinite(dt) && Math.abs(dt) <= 365) {
            doublingTimeDays = Math.round(dt * 10) / 10;
          }
        }
      }
    }

    const confirmationRatePct =
      p.confirmed !== null && p.suspected !== null && p.suspected > 0
        ? Math.round((p.confirmed / p.suspected) * 1000) / 10
        : null;

    return {
      ...p,
      confirmedAvg7,
      confirmedAvg14,
      suspectedAvg7,
      suspectedAvg14,
      deathsAvg7,
      wowGrowthPct,
      wowStatus,
      wowSuppressedReason,
      doublingTimeDays,
      confirmationRatePct,
    };
  });

  return enriched.filter(
    (p) => p.date >= displayStartDate && (!displayEndDate || p.date <= displayEndDate)
  );
}

// ─── Cori et al. (2013) Renewal-Equation Rt with Gamma Serial Interval ───────

function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  z -= 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) {
    x += p[i] / (z + i);
  }
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

/**
 * Regularized lower incomplete gamma P(a, x) for Gamma CDF.
 */
function gammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  if (x < a + 1) {
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 1; n <= 200; n++) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-10) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
  }
  let b = x + 1 - a;
  let c = 1 / 1e-30;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 200; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = b + an / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-10) break;
  }
  return 1 - h * Math.exp(-x + a * Math.log(x) - logGamma(a));
}

/**
 * Inverse Gamma CDF via bisection for exact 95% credible interval quantiles.
 */
function gammaQuantile(p: number, shape: number, rate: number): number {
  let lo = 0;
  let hi = Math.max(10, (shape / rate) * 5);
  while (gammaP(shape, hi * rate) < p && hi < 1e6) {
    hi *= 2;
  }
  for (let iter = 0; iter < 60; iter++) {
    const mid = 0.5 * (lo + hi);
    if (gammaP(shape, mid * rate) < p) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * Discretized Gamma serial interval weights w_1 .. w_maxDay (Cori et al. shifted gamma).
 */
export function buildGammaSerialInterval(meanDays = 11.7, sdDays = 2.0, maxDay = 25): number[] {
  const shape = (meanDays / sdDays) ** 2;
  const rate = meanDays / (sdDays ** 2);
  const weights: number[] = [];
  let sum = 0;
  for (let k = 1; k <= maxDay; k++) {
    const cdfUpper = gammaP(shape, (k + 0.5) * rate);
    const cdfLower = k === 1 ? 0 : gammaP(shape, (k - 0.5) * rate);
    const w = Math.max(0, cdfUpper - cdfLower);
    weights.push(w);
    sum += w;
  }
  return sum > 0 ? weights.map((w) => w / sum) : weights;
}

/**
 * Estimate instantaneous reproduction number R_t using Cori et al. (2013)
 * Bayesian renewal equation with a Gamma(1, 5) prior and 7-day sliding window.
 * Excludes provisional tail days if `excludeProvisional` is true (default true)
 * unless fewer than `windowDays` non-provisional days remain.
 */
export function estimateCoriRt(
  series: CalendarSeriesPoint[],
  options?: {
    meanSerialInterval?: number;
    sdSerialInterval?: number;
    windowDays?: number;
    excludeProvisional?: boolean;
  }
): RtEstimate {
  const meanDays = options?.meanSerialInterval ?? 11.7;
  const sdDays = options?.sdSerialInterval ?? 2.0;
  const windowDays = options?.windowDays ?? 7;
  const excludeProvisional = options?.excludeProvisional ?? true;

  const baseMeta = {
    method: "Cori et al. (2013) Bayesian renewal equation",
    serialInterval: {
      distribution: "gamma" as const,
      meanDays,
      sdDays,
    },
    windowDays,
  };

  const hasConfirmed = series.some((p) => (p.confirmed ?? 0) > 0);
  const hasSuspected = series.some((p) => (p.suspected ?? 0) > 0);
  const caseSeriesUsed: "confirmed" | "suspected" | "none" = hasConfirmed
    ? "confirmed"
    : hasSuspected
      ? "suspected"
      : "none";

  if (caseSeriesUsed === "none" || series.length < windowDays + 1) {
    return {
      mean: null,
      ciLower: null,
      ciUpper: null,
      status: "unknown",
      caseSeriesUsed,
      estimationDate: series.at(-1)?.date ?? null,
      dataCompleteness: "insufficient",
      ...baseMeta,
    };
  }

  // Pick estimation end index: last non-provisional day if enough history exists
  let endIdx = series.length - 1;
  let usedProvisional = series[endIdx]?.isProvisional ?? false;
  if (excludeProvisional) {
    const lastCompleteIdx = [...series].reverse().findIndex((p) => !p.isProvisional);
    if (lastCompleteIdx !== -1) {
      const candidate = series.length - 1 - lastCompleteIdx;
      if (candidate >= windowDays) {
        endIdx = candidate;
        usedProvisional = false;
      }
    }
  }

  const incidences = series.map((p) =>
    Math.max(0, (caseSeriesUsed === "confirmed" ? p.confirmed : p.suspected) ?? 0)
  );
  const weights = buildGammaSerialInterval(meanDays, sdDays, 25);

  // Sum incidence I_t and infectiousness Lambda_t over [endIdx - windowDays + 1 .. endIdx]
  let sumI = 0;
  let sumLambda = 0;
  for (let t = endIdx - windowDays + 1; t <= endIdx; t++) {
    sumI += incidences[t];
    let lambdaT = 0;
    for (let s = 1; s <= weights.length && t - s >= 0; s++) {
      lambdaT += incidences[t - s] * weights[s - 1];
    }
    sumLambda += lambdaT;
  }

  if (sumLambda <= 0 || sumI === 0) {
    return {
      mean: null,
      ciLower: null,
      ciUpper: null,
      status: "unknown",
      caseSeriesUsed,
      estimationDate: series[endIdx]?.date ?? null,
      dataCompleteness: "insufficient",
      ...baseMeta,
    };
  }

  // Gamma(aPrior=1, bPrior=5) -> ratePrior = 1/5 = 0.2
  const aPrior = 1;
  const ratePrior = 0.2;
  const aPost = aPrior + sumI;
  const ratePost = ratePrior + sumLambda;

  const mean = Math.round((aPost / ratePost) * 100) / 100;
  const ciLower = Math.round(gammaQuantile(0.025, aPost, ratePost) * 100) / 100;
  const ciUpper = Math.round(gammaQuantile(0.975, aPost, ratePost) * 100) / 100;

  const status: RtEstimate["status"] =
    ciUpper < 1 ? "declining" : ciLower > 1 ? "growing" : mean < 0.95 ? "declining" : mean > 1.05 ? "growing" : "stable";

  return {
    mean,
    ciLower,
    ciUpper,
    status,
    caseSeriesUsed,
    estimationDate: series[endIdx]?.date ?? null,
    dataCompleteness: usedProvisional ? "provisional" : "complete",
    ...baseMeta,
  };
}

/**
 * Case Fatality Rate: cumulative deaths / confirmed cases (%).
 */
export function computeCfr(
  deaths: number,
  confirmedCases: number,
  cohortLabel: string,
  periodLabel: string
): CfrResult {
  const ratePct =
    confirmedCases > 0 ? Math.round((deaths / confirmedCases) * 10000) / 100 : null;
  return { ratePct, deaths, confirmedCases, cohortLabel, periodLabel };
}

/**
 * Confirmation Rate: confirmed / suspected (%).
 */
export function computeConfirmationRate(confirmed: number, suspected: number): number | null {
  if (suspected <= 0) return null;
  return Math.round((confirmed / suspected) * 1000) / 10;
}

/**
 * Compute ISO 8601 week identifier (e.g. "2026-W51") for a YYYY-MM-DD date string.
 */
export function getIsoWeekKey(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  const dayNum = d.getUTCDay() || 7; // Mon=1..Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // nearest Thursday
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, "0")}`;
}

/**
 * Aggregate daily series into ISO 8601 weeks (Monday–Sunday) with cumulative overlays.
 * Marks any in-progress (partial) week or week containing provisional days as `isProvisional: true`.
 */
export function aggregateWeeklyEpiCurve(
  series: CalendarSeriesPoint[],
  referenceToday?: string
): WeeklyEpiPoint[] {
  const byWeek = new Map<string, WeeklyEpiPoint>();
  const refToday = referenceToday || series.at(-1)?.date || "";

  for (const p of series) {
    const d = new Date(`${p.date}T00:00:00.000Z`);
    const day = d.getUTCDay(); // 0=Sun..6=Sat
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const monday = addDaysToDateStr(p.date, diffToMonday);
    const sunday = addDaysToDateStr(monday, 6);

    let w = byWeek.get(monday);
    if (!w) {
      const isPartialWeek = Boolean(refToday && refToday >= monday && refToday < sunday);
      w = {
        weekStart: monday,
        weekEnd: sunday,
        isoWeek: getIsoWeekKey(monday),
        weekLabel: monday,
        confirmed: 0,
        suspected: 0,
        deaths: 0,
        cumulativeConfirmed: 0,
        cumulativeSuspected: 0,
        hasProvisional: false,
        isProvisional: isPartialWeek,
      };
      byWeek.set(monday, w);
    }
    w.confirmed += p.confirmed ?? 0;
    w.suspected += p.suspected ?? 0;
    w.deaths += p.deaths ?? 0;
    if (p.isProvisional) {
      w.hasProvisional = true;
      w.isProvisional = true;
    }
  }

  const weeks = Array.from(byWeek.values()).sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  let cumConf = 0;
  let cumSusp = 0;
  for (const w of weeks) {
    cumConf += w.confirmed;
    cumSusp += w.suspected;
    w.cumulativeConfirmed = cumConf;
    w.cumulativeSuspected = cumSusp;
  }
  return weeks;
}

/**
 * Aggregate daily series into calendar months (YYYY-MM) with cumulative overlays.
 * Marks the current partial month or any month containing provisional days as `isProvisional: true`.
 */
export function aggregateMonthlyEpiCurve(
  series: CalendarSeriesPoint[],
  referenceToday?: string
): MonthlyEpiPoint[] {
  const byMonth = new Map<string, MonthlyEpiPoint>();
  const refToday = referenceToday || series.at(-1)?.date || "";

  for (const p of series) {
    const monthKey = p.date.slice(0, 7); // YYYY-MM
    let m = byMonth.get(monthKey);
    if (!m) {
      const [y, mo] = monthKey.split("-").map(Number);
      const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      const monthStart = `${monthKey}-01`;
      const monthEnd = `${monthKey}-${String(lastDay).padStart(2, "0")}`;
      const isPartialMonth = Boolean(refToday && refToday >= monthStart && refToday < monthEnd);
      m = {
        monthKey,
        monthStart,
        monthEnd,
        confirmed: 0,
        suspected: 0,
        deaths: 0,
        cumulativeConfirmed: 0,
        cumulativeSuspected: 0,
        hasProvisional: false,
        isProvisional: isPartialMonth,
      };
      byMonth.set(monthKey, m);
    }
    m.confirmed += p.confirmed ?? 0;
    m.suspected += p.suspected ?? 0;
    m.deaths += p.deaths ?? 0;
    if (p.isProvisional) {
      m.hasProvisional = true;
      m.isProvisional = true;
    }
  }

  const months = Array.from(byMonth.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  let cumConf = 0;
  let cumSusp = 0;
  for (const m of months) {
    cumConf += m.confirmed;
    cumSusp += m.suspected;
    m.cumulativeConfirmed = cumConf;
    m.cumulativeSuspected = cumSusp;
  }
  return months;
}
