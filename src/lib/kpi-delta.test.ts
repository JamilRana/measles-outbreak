import test from "node:test";
import assert from "node:assert/strict";
import { getPreviousPeriodRange, computeKpiDelta } from "./kpi-delta";
import { parseFiltersFromSearchParams, buildDashboardUrlSearch, countActiveFilters } from "./dashboard-url";

test("getPreviousPeriodRange computes today (provisional), single day, range, and month", () => {
  const todayPrev = getPreviousPeriodRange("today", "2026-12-20", "2026-12-20");
  assert.deepEqual(todayPrev, { from: "2026-12-19", to: "2026-12-19", isProvisional: true });

  const yestPrev = getPreviousPeriodRange("yesterday", "2026-12-19", "2026-12-19");
  assert.deepEqual(yestPrev, { from: "2026-12-18", to: "2026-12-18", isProvisional: false });

  const last7Prev = getPreviousPeriodRange("last7", "2026-12-14", "2026-12-20");
  assert.deepEqual(last7Prev, { from: "2026-12-07", to: "2026-12-13", isProvisional: false });

  const monthPrev = getPreviousPeriodRange("month", "2026-12-01", "2026-12-31");
  assert.deepEqual(monthPrev, { from: "2026-11-01", to: "2026-11-30", isProvisional: false });
});

test("computeKpiDelta handles zero/null previous, small denominator (<5), percentage, and semantic colors", () => {
  const zeroPrev = computeKpiDelta(10, 0, { lang: "bn" });
  assert.equal(zeroPrev.text, "—");
  assert.equal(zeroPrev.direction, "unavailable");

  const smallPrev = computeKpiDelta(5, 4, { lang: "bn" });
  assert.equal(smallPrev.text, "↑ ১ জন");
  assert.equal(smallPrev.tone, "danger");

  const caseDrop = computeKpiDelta(80, 100, { lang: "bn" });
  assert.equal(caseDrop.text, "↓ ২০%");
  assert.equal(caseDrop.tone, "good");

  const dischargeRise = computeKpiDelta(120, 100, { lang: "bn", positiveIsGood: true });
  assert.equal(dischargeRise.text, "↑ ২০%");
  assert.equal(dischargeRise.tone, "good");
});

test("URL sync omits defaults, preserves unrelated params, and uses ASCII/ISO", () => {
  const defaultQs = buildDashboardUrlSearch("?foo=bar", {
    preset: "today",
    date: "2026-12-20",
    from: "",
    to: "",
    month: "2026-12",
    division: null,
    district: null,
    facilityId: null,
  });
  assert.equal(defaultQs, "?foo=bar");

  const filteredQs = buildDashboardUrlSearch("?foo=bar", {
    preset: "last7",
    date: "2026-12-20",
    from: "2026-12-14",
    to: "2026-12-20",
    month: "2026-12",
    division: "Sylhet",
    district: "Habiganj",
    facilityId: null,
  });
  assert.equal(filteredQs, "?foo=bar&preset=last7&division=Sylhet&district=Habiganj");

  const parsed = parseFiltersFromSearchParams(new URLSearchParams(filteredQs), "2026-12-20");
  assert.equal(parsed.preset, "last7");
  assert.equal(parsed.division, "Sylhet");
  assert.equal(parsed.district, "Habiganj");

  assert.equal(
    countActiveFilters({
      preset: "last7",
      date: "2026-12-20",
      from: "2026-12-14",
      to: "2026-12-20",
      month: "2026-12",
      division: "Sylhet",
      district: null,
      facilityId: null,
    }),
    2
  );
});
