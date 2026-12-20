import { addDaysToDateStr } from "./epi-calculations";

export type DatePreset = "today" | "yesterday" | "last7" | "last30" | "month" | "custom";

export interface PeriodRange {
  from: string; // YYYY-MM-DD
  to: string;   // YYYY-MM-DD
  isSingleDay: boolean;
}

/**
 * Compute the previous comparison period for any selected preset/range.
 * - Today -> yesterday (provisional)
 * - Yesterday / single day -> preceding day
 * - Last 7 / 30 days / custom range -> equal-length range immediately before `from`
 * - Month -> preceding calendar month
 */
export function getPreviousPeriodRange(
  preset: DatePreset,
  currentFrom: string,
  currentTo: string
): { from: string; to: string; isProvisional: boolean } | null {
  if (!currentFrom || !currentTo) return null;

  if (preset === "today") {
    const prevDay = addDaysToDateStr(currentTo, -1);
    return { from: prevDay, to: prevDay, isProvisional: true };
  }

  if (preset === "yesterday" || currentFrom === currentTo) {
    const prevDay = addDaysToDateStr(currentFrom, -1);
    return { from: prevDay, to: prevDay, isProvisional: false };
  }

  if (preset === "month") {
    const [y, m] = currentFrom.slice(0, 7).split("-").map(Number);
    const prevMonthDate = new Date(Date.UTC(y, m - 2, 1));
    const py = prevMonthDate.getUTCFullYear();
    const pm = prevMonthDate.getUTCMonth() + 1;
    const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const prefix = `${py}-${String(pm).padStart(2, "0")}`;
    return {
      from: `${prefix}-01`,
      to: `${prefix}-${String(lastDay).padStart(2, "0")}`,
      isProvisional: false,
    };
  }

  // Equal-length range immediately preceding currentFrom
  const startMs = new Date(`${currentFrom}T00:00:00.000Z`).getTime();
  const endMs = new Date(`${currentTo}T00:00:00.000Z`).getTime();
  const spanDays = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1);
  const prevTo = addDaysToDateStr(currentFrom, -1);
  const prevFrom = addDaysToDateStr(prevTo, -(spanDays - 1));
  return { from: prevFrom, to: prevTo, isProvisional: false };
}

export interface KpiDeltaDisplay {
  text: string;
  srText: string;
  direction: "up" | "down" | "flat" | "unavailable";
  tone: "danger" | "good" | "neutral";
  isProvisional: boolean;
}

function toBnDigits(val: string | number, isBn: boolean): string {
  const s = String(val);
  if (!isBn) return s;
  const d = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
  return s.replace(/\d/g, (ch) => d[Number(ch)]);
}

/**
 * Format period-over-period delta according to epidemiological rules:
 * - previous === null | 0 -> "—"
 * - 0 < previous < 5 -> absolute change (e.g. "↑ ১ জন")
 * - previous >= 5 -> percentage change (e.g. "↑ ১৮.১% বৃদ্ধি")
 * - `positiveIsGood`: false for cases/deaths (up=red, down=green), true for discharges
 */
export function computeKpiDelta(
  current: number | null | undefined,
  previous: number | null | undefined,
  options: {
    lang: string;
    positiveIsGood?: boolean;
    isProvisional?: boolean;
    comparisonLabel?: string;
  }
): KpiDeltaDisplay {
  const isBn = options.lang.startsWith("bn");
  const isProvisional = Boolean(options.isProvisional);

  if (
    current === null ||
    current === undefined ||
    previous === null ||
    previous === undefined ||
    previous <= 0
  ) {
    return {
      text: "—",
      srText: isBn ? "পূর্ববর্তী তথ্য অনুপলব্ধ" : "Previous period unavailable",
      direction: "unavailable",
      tone: "neutral",
      isProvisional,
    };
  }

  const diff = current - previous;
  if (diff === 0) {
    return {
      text: isBn ? "অপরিবর্তিত" : "Unchanged",
      srText: isBn ? "পূর্ববর্তী সময়ের তুলনায় অপরিবর্তিত" : "Unchanged from previous period",
      direction: "flat",
      tone: "neutral",
      isProvisional,
    };
  }

  const direction = diff > 0 ? "up" : "down";
  const arrow = direction === "up" ? "↑" : "↓";
  const good = options.positiveIsGood ? direction === "up" : direction === "down";
  const tone: "danger" | "good" = good ? "good" : "danger";

  if (previous < 5) {
    const absDiff = Math.abs(diff);
    const numStr = toBnDigits(absDiff, isBn);
    const text = isBn ? `${arrow} ${numStr} জন` : `${arrow} ${numStr}`;
    const srText = isBn
      ? `${options.comparisonLabel || "পূর্ববর্তী সময়ের"} তুলনায় ${numStr} জন ${direction === "up" ? "বৃদ্ধি" : "হ্রাস"}`
      : `${direction === "up" ? "Up" : "Down"} ${numStr} compared to ${options.comparisonLabel || "previous period"}`;
    return { text, srText, direction, tone, isProvisional };
  }

  const rawPct = Math.abs((diff / previous) * 100);
  const pct = Number.isInteger(Math.round(rawPct * 10) / 10)
    ? String(Math.round(rawPct))
    : rawPct.toFixed(1);
  const pctStr = toBnDigits(pct, isBn);
  const word = isBn ? (direction === "up" ? "বৃদ্ধি" : "হ্রাস") : direction === "up" ? "increase" : "decrease";
  const text = `${arrow} ${pctStr}%`;
  const srText = isBn
    ? `${options.comparisonLabel || "পূর্ববর্তী সময়ের"} তুলনায় ${pctStr}% ${word}`
    : `${pctStr}% ${word} compared to ${options.comparisonLabel || "previous period"}`;

  return { text, srText, direction, tone, isProvisional };
}
