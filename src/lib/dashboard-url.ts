import type { DatePreset } from "./kpi-delta";

export interface DashboardFilterState {
  preset: DatePreset;
  date: string; // YYYY-MM-DD (used for today / yesterday)
  from: string; // YYYY-MM-DD
  to: string;   // YYYY-MM-DD
  month: string; // YYYY-MM
  division: string | null;
  district: string | null;
  facilityId: string | null;
}

const VALID_PRESETS = new Set<DatePreset>(["today", "yesterday", "last7", "last30", "month", "custom"]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

/**
 * Parse dashboard filter state from URLSearchParams (ASCII/ISO only).
 */
export function parseFiltersFromSearchParams(
  params: URLSearchParams,
  todayStr: string
): Partial<DashboardFilterState> {
  const out: Partial<DashboardFilterState> = {};
  const presetRaw = params.get("preset") as DatePreset | null;
  if (presetRaw && VALID_PRESETS.has(presetRaw)) {
    out.preset = presetRaw;
  }
  const dateRaw = params.get("date");
  if (dateRaw && ISO_DATE_RE.test(dateRaw)) {
    out.date = dateRaw;
  }
  const fromRaw = params.get("from");
  const toRaw = params.get("to");
  if (fromRaw && ISO_DATE_RE.test(fromRaw)) out.from = fromRaw;
  if (toRaw && ISO_DATE_RE.test(toRaw)) out.to = toRaw;

  const monthRaw = params.get("month");
  if (monthRaw && MONTH_RE.test(monthRaw)) out.month = monthRaw;

  const divRaw = params.get("division");
  if (divRaw) out.division = divRaw;
  const distRaw = params.get("district");
  if (distRaw) out.district = distRaw;
  const facRaw = params.get("facilityId");
  if (facRaw) out.facilityId = facRaw;

  if (!out.preset && out.date && out.date !== todayStr) {
    out.preset = "custom";
  }
  return out;
}

/**
 * Serialize committed filter state to URLSearchParams, preserving unrelated params
 * and omitting default values (`today` + no geographic filters).
 */
export function buildDashboardUrlSearch(
  currentSearch: string,
  state: DashboardFilterState
): string {
  const p = new URLSearchParams(currentSearch);
  // Clear managed keys first
  for (const k of ["preset", "date", "from", "to", "month", "division", "district", "facilityId"]) {
    p.delete(k);
  }

  if (state.preset !== "today") {
    p.set("preset", state.preset);
    if (state.preset === "yesterday" && state.date) {
      p.set("date", state.date);
    } else if (state.preset === "month" && state.month) {
      p.set("month", state.month);
    } else if (state.preset === "custom") {
      if (state.from) p.set("from", state.from);
      if (state.to) p.set("to", state.to);
    }
  }

  if (state.division) p.set("division", state.division);
  if (state.district) p.set("district", state.district);
  if (state.facilityId) p.set("facilityId", state.facilityId);

  const qs = p.toString();
  return qs ? `?${qs}` : "";
}

/**
 * Count how many active filters differ from the default state (`today` + All Bangladesh).
 */
export function countActiveFilters(state: DashboardFilterState): number {
  let count = 0;
  if (state.preset !== "today") count++;
  if (state.division) count++;
  if (state.district) count++;
  if (state.facilityId) count++;
  return count;
}
