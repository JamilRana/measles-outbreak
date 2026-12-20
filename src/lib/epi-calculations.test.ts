import test from "node:test";
import assert from "node:assert/strict";
import {
  addDaysToDateStr,
  fillCalendarSeries,
  rollingMeanAt,
  enrichTimeseriesWithLookback,
  estimateCoriRt,
  computeCfr,
  computeConfirmationRate,
  aggregateWeeklyEpiCurve,
  aggregateMonthlyEpiCurve,
  type RawTimeseriesRow,
} from "./epi-calculations";

test("fillCalendarSeries distinguishes missing (null), true zero (0), and provisional days", () => {
  const rows: RawTimeseriesRow[] = [
    { date: "2026-12-01", suspected: 10, confirmed: 0, deaths: 0, hospitalized: 5 },
    // 2026-12-02 intentionally missing
    { date: "2026-12-03", suspected: 0, confirmed: 0, deaths: 0, hospitalized: 0 },
    { date: "2026-12-04", suspected: 12, confirmed: 2, deaths: 1, hospitalized: 6 },
  ];

  const filled = fillCalendarSeries(rows, "2026-12-01", "2026-12-04", 2, "2026-12-04");
  assert.equal(filled.length, 4);

  // Day 1: true 0 confirmed, not missing, not provisional
  assert.equal(filled[0].confirmed, 0);
  assert.equal(filled[0].isMissing, false);
  assert.equal(filled[0].isProvisional, false);

  // Day 2: missing (null)
  assert.equal(filled[1].confirmed, null);
  assert.equal(filled[1].suspected, null);
  assert.equal(filled[1].isMissing, true);
  assert.equal(filled[1].isProvisional, false);

  // Day 3: true zero, provisional (within latest 2 days)
  assert.equal(filled[2].suspected, 0);
  assert.equal(filled[2].isMissing, false);
  assert.equal(filled[2].isProvisional, true);

  // Day 4: provisional
  assert.equal(filled[3].isProvisional, true);
});

test("rollingMeanAt returns null for partial windows and computes exact mean for full windows", () => {
  const series = [10, 20, 30, 40, 50, 60, 70];
  assert.equal(rollingMeanAt(series, 5, 7), null); // only 6 days available
  assert.equal(rollingMeanAt(series, 6, 7), 40); // full 7-day window: (10..70)/7 = 40
});

test("enrichTimeseriesWithLookback computes full 14-day average on first displayed day", () => {
  // 13 lookback days (Dec 01..Dec 13) + 5 display days (Dec 14..Dec 18)
  const rows: RawTimeseriesRow[] = [];
  for (let i = 0; i < 18; i++) {
    const date = addDaysToDateStr("2026-12-01", i);
    rows.push({
      date,
      suspected: 20,
      confirmed: i + 1, // 1..18
      deaths: 0,
      hospitalized: 10,
    });
  }

  const full = fillCalendarSeries(rows, "2026-12-01", "2026-12-18", 2);
  const cropped = enrichTimeseriesWithLookback(full, "2026-12-14", "2026-12-18");

  assert.equal(cropped.length, 5);
  assert.equal(cropped[0].date, "2026-12-14");
  // First displayed day (index 13 in full = value 14): 14-day avg of 1..14 = 7.5
  assert.equal(cropped[0].confirmedAvg14, 7.5);
  // First displayed day 7-day avg of 8..14 = 11
  assert.equal(cropped[0].confirmedAvg7, 11);
});

test("week-over-week growth suppresses zero and small denominators", () => {
  const rows: RawTimeseriesRow[] = [];
  // 14 days: first 7 days = 0 confirmed (sum 0), next 7 days = 10 confirmed
  for (let i = 0; i < 14; i++) {
    rows.push({
      date: addDaysToDateStr("2026-12-01", i),
      suspected: i < 7 ? 0 : 10,
      confirmed: i < 7 ? 0 : 2,
      deaths: 0,
      hospitalized: 0,
    });
  }
  const full = fillCalendarSeries(rows, "2026-12-01", "2026-12-14", 0);
  const cropped = enrichTimeseriesWithLookback(full, "2026-12-14", "2026-12-14", 5);
  assert.equal(cropped[0].wowStatus, "suppressed");
  assert.equal(cropped[0].wowGrowthPct, null);
  assert.ok(cropped[0].wowSuppressedReason);

  // Now with valid denominator (>= 5): first 7 days sum = 14, second 7 days sum = 28 -> +100%
  const validRows: RawTimeseriesRow[] = [];
  for (let i = 0; i < 14; i++) {
    validRows.push({
      date: addDaysToDateStr("2026-12-01", i),
      suspected: 20,
      confirmed: i < 7 ? 2 : 4,
      deaths: 0,
      hospitalized: 0,
    });
  }
  const validFull = fillCalendarSeries(validRows, "2026-12-01", "2026-12-14", 0);
  const validCropped = enrichTimeseriesWithLookback(validFull, "2026-12-14", "2026-12-14", 5);
  assert.equal(validCropped[0].wowStatus, "valid");
  assert.equal(validCropped[0].wowGrowthPct, 100);
  assert.equal(validCropped[0].doublingTimeDays, 7);
});

test("estimateCoriRt returns real Bayesian credible interval and metadata", () => {
  const rows: RawTimeseriesRow[] = [];
  for (let i = 0; i < 30; i++) {
    rows.push({
      date: addDaysToDateStr("2026-11-20", i),
      suspected: 100,
      confirmed: Math.round(10 * Math.exp(0.03 * i)),
      deaths: 0,
      hospitalized: 50,
    });
  }
  const series = fillCalendarSeries(rows, "2026-11-20", "2026-12-19", 2);
  const rt = estimateCoriRt(series);

  assert.ok(rt.mean !== null);
  assert.ok(rt.ciLower !== null);
  assert.ok(rt.ciUpper !== null);
  assert.ok(rt.ciLower <= rt.mean && rt.mean <= rt.ciUpper);
  assert.equal(rt.caseSeriesUsed, "confirmed");
  assert.equal(rt.serialInterval.distribution, "gamma");
  assert.equal(rt.dataCompleteness, "complete");
  assert.equal(rt.estimationDate, "2026-12-17"); // excluded 2 provisional days
});

test("computeCfr and computeConfirmationRate handle zero denominators safely", () => {
  const zeroCfr = computeCfr(2, 0, "Confirmed", "Last 30d");
  assert.equal(zeroCfr.ratePct, null);

  const validCfr = computeCfr(3, 150, "Confirmed", "Last 30d");
  assert.equal(validCfr.ratePct, 2);

  assert.equal(computeConfirmationRate(5, 0), null);
  assert.equal(computeConfirmationRate(25, 200), 12.5);
});

test("aggregateWeeklyEpiCurve uses ISO weeks and marks partial current week provisional", () => {
  const rows: RawTimeseriesRow[] = [
    { date: "2026-12-14", suspected: 10, confirmed: 2, deaths: 0, hospitalized: 5 }, // Mon W51
    { date: "2026-12-15", suspected: 15, confirmed: 3, deaths: 1, hospitalized: 6 }, // Tue W51
    { date: "2026-12-21", suspected: 20, confirmed: 5, deaths: 0, hospitalized: 8 }, // Mon W52 (partial if today=2026-12-22)
  ];
  const series = fillCalendarSeries(rows, "2026-12-14", "2026-12-21", 0);
  const weekly = aggregateWeeklyEpiCurve(series, "2026-12-22");

  assert.equal(weekly.length, 2);
  assert.equal(weekly[0].weekStart, "2026-12-14");
  assert.equal(weekly[0].isoWeek, "2026-W51");
  assert.equal(weekly[0].isProvisional, false);
  assert.equal(weekly[0].confirmed, 5);
  assert.equal(weekly[0].cumulativeConfirmed, 5);

  assert.equal(weekly[1].weekStart, "2026-12-21");
  assert.equal(weekly[1].isoWeek, "2026-W52");
  assert.equal(weekly[1].isProvisional, true); // partial week
  assert.equal(weekly[1].confirmed, 5);
  assert.equal(weekly[1].cumulativeConfirmed, 10);
});

test("aggregateMonthlyEpiCurve marks current partial month provisional", () => {
  const rows: RawTimeseriesRow[] = [
    { date: "2026-11-28", suspected: 10, confirmed: 4, deaths: 0, hospitalized: 3 },
    { date: "2026-12-05", suspected: 20, confirmed: 6, deaths: 1, hospitalized: 8 },
  ];
  const series = fillCalendarSeries(rows, "2026-11-28", "2026-12-05", 0);
  const monthly = aggregateMonthlyEpiCurve(series, "2026-12-20");

  assert.equal(monthly.length, 2);
  assert.equal(monthly[0].monthKey, "2026-11");
  assert.equal(monthly[0].isProvisional, false);
  assert.equal(monthly[0].cumulativeConfirmed, 4);

  assert.equal(monthly[1].monthKey, "2026-12");
  assert.equal(monthly[1].isProvisional, true); // Dec 20 < Dec 31
  assert.equal(monthly[1].cumulativeConfirmed, 10);
});
