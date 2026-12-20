"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  ComposedChart,
  Line,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  ReferenceArea,
} from "recharts";
import {
  TrendingUp,
  TrendingDown,
  Activity,
  Minus,
  Skull,
  AlertCircle,
  Download,
  Maximize2,
  X,
  Info,
  Image as ImageIcon,
} from "lucide-react";
import {
  addDaysToDateStr,
  fillCalendarSeries,
  enrichTimeseriesWithLookback,
  estimateCoriRt,
  computeCfr,
  computeConfirmationRate,
  aggregateWeeklyEpiCurve,
  aggregateMonthlyEpiCurve,
  type RawTimeseriesRow,
  type EnrichedTimeseriesPoint,
} from "@/lib/epi-calculations";
import { getBdDateString } from "@/lib/timezone";

function toBnNumSafe(val: number | string, i18n: { language: string }): string {
  const s = String(val);
  if (i18n.language !== "bn") return s;
  const bnDigits = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
  return s.replace(/\d/g, (d) => bnDigits[Number(d)]);
}

// Strict dashboard-wide color semantics
const COLORS = {
  confirmed: "#2563EB",
  suspected: "#D97706",
  deaths: "#DC2626",
  avg7: "#1D4ED8",
  avg14: "#EA580C",
  missing: "#94A3B8",
  growthUp: "#DC2626",
  growthDown: "#059669",
} as const;

interface EpiInsightsProps {
  apiEndpoint?: string;
  provisionalDays?: number;
  globalFromDate?: string;
  globalToDate?: string;
}

function formatAxisDate(dateStr: string, lang: string): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  return d.toLocaleDateString(lang === "bn" ? "bn-BD" : "en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function formatWeekRangeLabel(weekStart: string, weekEnd: string, lang: string): string {
  const s = new Date(`${weekStart}T00:00:00.000Z`);
  const e = new Date(`${weekEnd}T00:00:00.000Z`);
  const locale = lang === "bn" ? "bn-BD" : "en-US";
  const sDay = s.toLocaleDateString(locale, { day: "numeric", timeZone: "UTC" });
  const eDay = e.toLocaleDateString(locale, { day: "numeric", timeZone: "UTC" });
  const sMon = s.toLocaleDateString(locale, { month: "short", timeZone: "UTC" });
  const eMon = e.toLocaleDateString(locale, { month: "short", timeZone: "UTC" });
  if (s.getUTCMonth() === e.getUTCMonth() && s.getUTCFullYear() === e.getUTCFullYear()) {
    return `${sDay}–${eDay} ${sMon}`;
  }
  return `${sDay} ${sMon}–${eDay} ${eMon}`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function exportChartSvgToPng(
  container: HTMLDivElement | null,
  filename: string,
  titleText?: string
) {
  if (!container) return;
  const svgs = Array.from(
    container.querySelectorAll("svg.recharts-surface")
  ) as SVGSVGElement[];
  if (svgs.length === 0) return;

  const rendered: Array<{ img: HTMLImageElement; width: number; height: number }> = [];
  for (const svg of svgs) {
    const rect = svg.getBoundingClientRect();
    const w = Math.max(300, Math.round(rect.width));
    const h = Math.max(160, Math.round(rect.height));

    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", String(w));
    clone.setAttribute("height", String(h));
    if (!clone.getAttribute("viewBox")) {
      clone.setAttribute("viewBox", `0 0 ${w} ${h}`);
    }
    clone.style.fontFamily = "system-ui, -apple-system, sans-serif";

    const xml = new XMLSerializer().serializeToString(clone);
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;

    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = svgDataUrl;
    });
    if (img) rendered.push({ img, width: w, height: h });
  }

  if (rendered.length === 0) return;

  const pad = 20;
  const headerH = titleText ? 34 : 0;
  const gap = 16;
  const maxW = Math.max(...rendered.map((r) => r.width));
  const totalH =
    pad * 2 +
    headerH +
    rendered.reduce((s, r) => s + r.height, 0) +
    gap * (rendered.length - 1);

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = (maxW + pad * 2) * scale;
  canvas.height = totalH * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);

  let y = pad;
  if (titleText) {
    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 15px system-ui, -apple-system, sans-serif";
    ctx.fillText(titleText, pad, y + 16);
    y += headerH;
  }

  for (const r of rendered) {
    ctx.drawImage(r.img, pad, y, r.width, r.height);
    y += r.height + gap;
  }

  canvas.toBlob((png) => {
    if (png) downloadBlob(png, filename);
  }, "image/png");
}

export default function EpiInsights({
  apiEndpoint = "/api/reports/timeseries",
  provisionalDays = 2,
  globalFromDate,
  globalToDate,
}: EpiInsightsProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [rawRows, setRawRows] = useState<RawTimeseriesRow[]>([]);
  const [monthlyRows, setMonthlyRows] = useState<RawTimeseriesRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<30 | 60 | 90>(30);
  const [mounted, setMounted] = useState(false);

  // Series visibility & comparison toggles
  const [showAvg7, setShowAvg7] = useState(true);
  const [showAvg14, setShowAvg14] = useState(true);
  const [showPeriodComparison, setShowPeriodComparison] = useState(true);
  const [epiCurveMode, setEpiCurveMode] = useState<"weekly" | "monthly">("weekly");
  const [fullscreenChart, setFullscreenChart] = useState<string | null>(null);
  const [showRtMeta, setShowRtMeta] = useState(false);

  const trendRef = useRef<HTMLDivElement>(null);
  const growthRef = useRef<HTMLDivElement>(null);
  const mortalityRef = useRef<HTMLDivElement>(null);
  const maRef = useRef<HTMLDivElement>(null);
  const weeklyRef = useRef<HTMLDivElement>(null);

  const lookbackDays = 14;

  // Compute display window dates in Asia/Dhaka
  const { displayStartDate, displayEndDate, fetchStartDate } = useMemo(() => {
    const todayStr = getBdDateString();
    const end = globalToDate && /^\d{4}-\d{2}-\d{2}$/.test(globalToDate) ? globalToDate : todayStr;
    const start =
      globalFromDate && /^\d{4}-\d{2}-\d{2}$/.test(globalFromDate)
        ? globalFromDate
        : addDaysToDateStr(end, -(range - 1));
    const fetchStart = addDaysToDateStr(start, -lookbackDays);
    return { displayStartDate: start, displayEndDate: end, fetchStartDate: fetchStart };
  }, [globalFromDate, globalToDate, range]);

  useEffect(() => {
    setMounted(true);
    let cancelled = false;
    const fetchTimeseries = async () => {
      setLoading(true);
      try {
        const url = new URL(apiEndpoint, window.location.origin);
        url.searchParams.set("from", fetchStartDate);
        url.searchParams.set("to", displayEndDate);
        url.searchParams.set("days", String(range));
        url.searchParams.set("lookbackDays", String(lookbackDays));
        const res = await fetch(url.toString());
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!cancelled && Array.isArray(json)) {
          setRawRows(json);
        }
      } catch (err) {
        console.error("Failed to fetch timeseries:", err);
        if (!cancelled) setRawRows([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchTimeseries();
    return () => {
      cancelled = true;
    };
  }, [apiEndpoint, fetchStartDate, displayEndDate, range]);

  // Fetch 12-month window when Monthly mode is active
  useEffect(() => {
    if (epiCurveMode !== "monthly") return;
    let cancelled = false;
    const fetch12Months = async () => {
      try {
        const url = new URL(apiEndpoint, window.location.origin);
        url.searchParams.delete("from");
        url.searchParams.set("to", displayEndDate);
        url.searchParams.set("days", "365");
        const res = await fetch(url.toString());
        if (!res.ok) return;
        const json = await res.json();
        if (!cancelled && Array.isArray(json)) {
          setMonthlyRows(json);
        }
      } catch (err) {
        console.error("Failed to fetch 12-month timeseries:", err);
      }
    };
    fetch12Months();
    return () => {
      cancelled = true;
    };
  }, [epiCurveMode, apiEndpoint, displayEndDate]);

  // Phase 1: Fill calendar series with lookback, enrich, and crop to display window
  const { fullSeries, displaySeries, previousPeriodSeries, rtEstimate } = useMemo(() => {
    const todayStr = getBdDateString();
    const filled = fillCalendarSeries(rawRows, fetchStartDate, displayEndDate, provisionalDays, todayStr);
    const enriched = enrichTimeseriesWithLookback(filled, displayStartDate, displayEndDate, 5);
    const rt = estimateCoriRt(filled, {
      meanSerialInterval: 11.7,
      sdSerialInterval: 2.0,
      windowDays: 7,
      excludeProvisional: true,
    });
    const prevStart = addDaysToDateStr(displayStartDate, -7);
    const prevEnd = addDaysToDateStr(displayStartDate, -1);
    const prevSlice = filled.filter((p) => p.date >= prevStart && p.date <= prevEnd);
    return { fullSeries: filled, displaySeries: enriched, previousPeriodSeries: prevSlice, rtEstimate: rt };
  }, [rawRows, fetchStartDate, displayStartDate, displayEndDate, provisionalDays]);

  const todayStr = getBdDateString();
  const weeklyCurve = useMemo(() => aggregateWeeklyEpiCurve(displaySeries, todayStr), [displaySeries, todayStr]);
  const monthlyCurve = useMemo(() => {
    const start12m = addDaysToDateStr(displayEndDate, -364);
    const sourceRows = monthlyRows.length > 0 ? monthlyRows : rawRows;
    const filled12m = fillCalendarSeries(sourceRows, start12m, displayEndDate, provisionalDays, todayStr);
    // Trim leading empty months before the first reported observation
    const firstNonMissingIdx = filled12m.findIndex((p) => !p.isMissing);
    const trimmed = firstNonMissingIdx >= 0 ? filled12m.slice(firstNonMissingIdx) : filled12m;
    return aggregateMonthlyEpiCurve(trimmed, todayStr);
  }, [monthlyRows, rawRows, displayEndDate, provisionalDays, todayStr]);

  const activeEpiCurveData = useMemo(() => {
    if (epiCurveMode === "monthly") {
      return monthlyCurve.map((m) => {
        const d = new Date(`${m.monthStart}T00:00:00.000Z`);
        const label = d.toLocaleDateString(lang === "bn" ? "bn-BD" : "en-US", {
          month: "short",
          year: "2-digit",
          timeZone: "UTC",
        });
        return {
          key: m.monthKey,
          label,
          rangeLabel: `${m.monthStart} – ${m.monthEnd}`,
          confirmed: m.confirmed,
          cumulativeConfirmed: m.cumulativeConfirmed,
          isProvisional: m.isProvisional,
        };
      });
    }
    return weeklyCurve.map((w) => ({
      key: w.isoWeek,
      label: formatWeekRangeLabel(w.weekStart, w.weekEnd, lang),
      rangeLabel: `${formatWeekRangeLabel(w.weekStart, w.weekEnd, lang)} (${w.isoWeek})`,
      confirmed: w.confirmed,
      cumulativeConfirmed: w.cumulativeConfirmed,
      isProvisional: w.isProvisional,
    }));
  }, [epiCurveMode, weeklyCurve, monthlyCurve, lang]);

  // Period KPI totals
  const kpi = useMemo(() => {
    const latest = [...displaySeries].reverse().find((p) => !p.isMissing) ?? null;
    const totalConfirmed = displaySeries.reduce((s, p) => s + (p.confirmed ?? 0), 0);
    const totalSuspected = displaySeries.reduce((s, p) => s + (p.suspected ?? 0), 0);
    const totalDeaths = displaySeries.reduce((s, p) => s + (p.deaths ?? 0), 0);
    const prevDeaths = previousPeriodSeries.reduce((s, p) => s + (p.deaths ?? 0), 0);
    const cfr = computeCfr(totalDeaths, totalConfirmed, t("epi.confirmedCases"), `${displayStartDate} – ${displayEndDate}`);
    const confRate = computeConfirmationRate(totalConfirmed, totalSuspected);
    const latestComplete = [...displaySeries].reverse().find((p) => !p.isProvisional && !p.isMissing) ?? latest;
    const hasProvisional = displaySeries.some((p) => p.isProvisional);

    return {
      latestConfirmed: latest?.confirmed ?? null,
      latestDate: latest?.date ?? null,
      latestIsProvisional: latest?.isProvisional ?? false,
      avg7: latestComplete?.confirmedAvg7 ?? latest?.confirmedAvg7 ?? null,
      wowPct: latestComplete?.wowGrowthPct ?? latest?.wowGrowthPct ?? null,
      wowStatus: latestComplete?.wowStatus ?? latest?.wowStatus ?? "insufficient",
      wowReason: latestComplete?.wowSuppressedReason ?? latest?.wowSuppressedReason ?? null,
      totalDeaths,
      prevDeaths,
      cfr,
      confRate,
      hasProvisional,
    };
  }, [displaySeries, previousPeriodSeries, displayStartDate, displayEndDate, t]);

  const provisionalRange = useMemo(() => {
    const prov = displaySeries.filter((p) => p.isProvisional);
    if (prov.length === 0) return null;
    return {
      start: formatAxisDate(prov[0].date, lang),
      end: formatAxisDate(prov[prov.length - 1].date, lang),
    };
  }, [displaySeries, lang]);

  const chartData = useMemo(
    () =>
      displaySeries.map((p) => ({
        ...p,
        label: formatAxisDate(p.date, lang),
        confirmedSolid: p.isProvisional ? null : p.confirmed,
        confirmedProv: p.isProvisional ? p.confirmed : null,
        suspectedSolid: p.isProvisional ? null : p.suspected,
        suspectedProv: p.isProvisional ? p.suspected : null,
      })),
    [displaySeries, lang]
  );

  // Connect solid -> provisional at the boundary so the line doesn't gap
  const connectedChartData = useMemo(() => {
    const firstProvIdx = chartData.findIndex((d) => d.isProvisional);
    if (firstProvIdx > 0) {
      const prev = chartData[firstProvIdx - 1];
      return chartData.map((d, idx) =>
        idx === firstProvIdx - 1
          ? { ...d, confirmedProv: prev.confirmed, suspectedProv: prev.suspected }
          : d
      );
    }
    return chartData;
  }, [chartData]);

  const handleExportCsv = () => {
    const headers = [
      "date",
      "is_missing",
      "is_provisional",
      "confirmed",
      "confirmed_7d_avg",
      "confirmed_14d_avg",
      "suspected",
      "suspected_7d_avg",
      "deaths",
      "deaths_7d_avg",
      "hospitalized",
      "wow_growth_pct",
      "confirmation_rate_pct",
    ];
    const lines = [
      "\uFEFF" + headers.join(","),
      ...displaySeries.map((p) =>
        [
          p.date,
          p.isMissing ? "YES" : "NO",
          p.isProvisional ? "YES" : "NO",
          p.confirmed ?? "",
          p.confirmedAvg7 ?? "",
          p.confirmedAvg14 ?? "",
          p.suspected ?? "",
          p.suspectedAvg7 ?? "",
          p.deaths ?? "",
          p.deathsAvg7 ?? "",
          p.hospitalized ?? "",
          p.wowGrowthPct ?? "",
          p.confirmationRatePct ?? "",
        ].join(",")
      ),
    ];
    downloadBlob(
      new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" }),
      `epi_insights_${displayStartDate}_to_${displayEndDate}.csv`
    );
  };

  // Unified synchronized tooltip
  const renderUnifiedTooltip = ({ active, payload }: any) => {
    if (!active || !payload || payload.length === 0) return null;
    const pt: EnrichedTimeseriesPoint | undefined = payload[0]?.payload;
    if (!pt) return null;

    return (
      <div className="bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl shadow-lg p-3 text-xs text-slate-800 max-w-xs space-y-1.5">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1">
          <span className="font-bold text-slate-900">{formatAxisDate(pt.date, lang)} ({pt.date})</span>
          {pt.isProvisional && (
            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 rounded">
              {t("epi.provisionalLabel")}
            </span>
          )}
        </div>

        {pt.isMissing ? (
          <p className="text-slate-500 font-medium">{t("epi.missingData")}</p>
        ) : (
          <div className="space-y-1">
            <div className="flex justify-between gap-4">
              <span style={{ color: COLORS.confirmed }} className="font-semibold">{t("epi.confirmedCases")}:</span>
              <span className="font-mono font-bold">
                {pt.confirmed === 0 ? t("epi.trueZero") : toBnNumSafe(pt.confirmed ?? 0, i18n)}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span style={{ color: COLORS.suspected }} className="font-semibold">{t("epi.suspectedCases")}:</span>
              <span className="font-mono font-bold">
                {pt.suspected === 0 ? t("epi.trueZero") : toBnNumSafe(pt.suspected ?? 0, i18n)}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span style={{ color: COLORS.deaths }} className="font-semibold">{t("epi.mortality")}:</span>
              <span className="font-mono font-bold">
                {pt.deaths === 0 ? t("epi.trueZero") : toBnNumSafe(pt.deaths ?? 0, i18n)}
              </span>
            </div>
            {pt.confirmedAvg7 !== null && (
              <div className="flex justify-between gap-4 text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                <span>{t("epi.movingAverage")}:</span>
                <span className="font-mono">{toBnNumSafe(pt.confirmedAvg7, i18n)}</span>
              </div>
            )}
            {pt.confirmedAvg14 !== null && (
              <div className="flex justify-between gap-4 text-[11px] text-slate-600">
                <span>{t("epi.movingAverage14")}:</span>
                <span className="font-mono">{toBnNumSafe(pt.confirmedAvg14, i18n)}</span>
              </div>
            )}
            {pt.confirmationRatePct !== null && (
              <div className="flex justify-between gap-4 text-[11px] text-slate-600">
                <span>{t("epi.confirmationRate")}:</span>
                <span className="font-mono">{toBnNumSafe(pt.confirmationRatePct, i18n)}%</span>
              </div>
            )}
            <div className="flex justify-between gap-4 text-[11px] text-slate-600">
              <span>{t("epi.growthRate")}:</span>
              <span className="font-mono">
                {pt.wowStatus === "valid" && pt.wowGrowthPct !== null
                  ? `${pt.wowGrowthPct > 0 ? "+" : ""}${toBnNumSafe(pt.wowGrowthPct, i18n)}%`
                  : "N/A"}
              </span>
            </div>
            {pt.wowStatus === "suppressed" && pt.wowSuppressedReason && (
              <p className="text-[10px] text-slate-500 italic">{pt.wowSuppressedReason}</p>
            )}
            {pt.doublingTimeDays !== null && (
              <div className="flex justify-between gap-4 text-[11px] text-slate-600">
                <span>{pt.doublingTimeDays > 0 ? t("epi.doublingTime") : t("epi.halvingTime")}:</span>
                <span className="font-mono">
                  {toBnNumSafe(Math.abs(pt.doublingTimeDays), i18n)} {t("epi.daysUnit")}
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  if (loading || !mounted) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-64 bg-slate-200 animate-pulse rounded-lg" />
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-24 bg-slate-100 animate-pulse rounded-xl" />
          ))}
        </div>
        <div className="h-[340px] bg-slate-100 animate-pulse rounded-2xl" />
      </div>
    );
  }

  const rtColors: Record<string, string> = {
    declining: "bg-emerald-50 text-emerald-800 border-emerald-200",
    stable: "bg-amber-50 text-amber-800 border-amber-200",
    growing: "bg-rose-50 text-rose-800 border-rose-200",
    unknown: "bg-slate-50 text-slate-600 border-slate-200",
  };

  const rtIcons: Record<string, React.ReactNode> = {
    declining: <TrendingDown className="w-4 h-4 text-emerald-600" />,
    stable: <Minus className="w-4 h-4 text-amber-600" />,
    growing: <TrendingUp className="w-4 h-4 text-rose-600" />,
    unknown: <Activity className="w-4 h-4 text-slate-500" />,
  };

  const hasData = displaySeries.some((p) => !p.isMissing);
  const cutoverAnnotationLabel = formatAxisDate("2026-12-18", lang);
  const showCutoverAnnotation = displaySeries.some((p) => p.date === "2026-12-18");

  return (
    <div className="space-y-5">
      {/* Header & Global Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-blue-50 rounded-lg border border-blue-100">
            <Activity className="w-5 h-5 text-blue-700" />
          </div>
          <div>
            <h3 className="text-xl font-bold text-slate-900">{t("epi.title")}</h3>
            <p className="text-xs text-slate-600">
              {displayStartDate} – {displayEndDate}
              {kpi.confRate !== null && ` · ${t("epi.confirmationRate")}: ${toBnNumSafe(kpi.confRate, i18n)}%`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          {/* Range selector (when not overridden by custom global range) */}
          {!globalFromDate && (
            <div className="grid grid-cols-3 sm:flex gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 w-full sm:w-auto">
              {([30, 60, 90] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setRange(days)}
                  className={`px-2.5 sm:px-3 py-1.5 sm:py-1 rounded-lg text-xs font-bold transition-all focus-visible:outline-2 focus-visible:outline-blue-600 text-center ${range === days ? "bg-white text-blue-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
                    }`}
                >
                  {t(`epi.last${days}Days`)}
                </button>
              ))}
            </div>
          )}

          {/* Series toggles */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setShowAvg7((v) => !v)}
              aria-pressed={showAvg7}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${showAvg7 ? "bg-blue-50 border-blue-200 text-blue-800" : "bg-white border-slate-200 text-slate-500"
                }`}
            >
              {t("epi.movingAverage")}
            </button>
            <button
              type="button"
              onClick={() => setShowAvg14((v) => !v)}
              aria-pressed={showAvg14}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${showAvg14 ? "bg-orange-50 border-orange-200 text-orange-800" : "bg-white border-slate-200 text-slate-500"
                }`}
            >
              {t("epi.movingAverage14")}
            </button>
            <button
              type="button"
              onClick={() => setShowPeriodComparison((v) => !v)}
              aria-pressed={showPeriodComparison}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${showPeriodComparison ? "bg-slate-900 border-slate-900 text-white" : "bg-white border-slate-200 text-slate-600"
                }`}
            >
              {t("epi.previousPeriod")}
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              <Download className="w-3.5 h-3.5" />
              {t("epi.exportCsv")}
            </button>
          </div>
        </div>
      </div>

      {/* Compact Clinical Rt & Key Rates Bar (replaces redundant 6-card KPI grid) */}
      <div className={`p-4 sm:p-5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${rtColors[rtEstimate.status]}`}>
        <div className="flex items-center gap-4">
          <div className="p-2.5 bg-white/90 rounded-lg shadow-xs shrink-0">
            {rtIcons[rtEstimate.status]}
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-bold uppercase tracking-wider opacity-90">{t("epi.reproductionNumber")}</p>
              <button
                type="button"
                onClick={() => setShowRtMeta((v) => !v)}
                aria-label="Toggle Rt methodology details"
                className="p-0.5 rounded hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <Info className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap items-baseline gap-2.5 mt-0.5">
              <span className="text-2xl sm:text-3xl font-bold tabular-nums">
                {rtEstimate.mean !== null ? toBnNumSafe(rtEstimate.mean.toFixed(2), i18n) : "N/A"}
              </span>
              <span className="text-xs font-semibold">
                {rtEstimate.status === "declining" && t("epi.rtDeclining")}
                {rtEstimate.status === "stable" && t("epi.rtStable")}
                {rtEstimate.status === "growing" && t("epi.rtGrowing")}
                {rtEstimate.status === "unknown" && t("epi.missingData")}
              </span>
              {rtEstimate.ciLower !== null && rtEstimate.ciUpper !== null && (
                <span className="text-xs font-mono opacity-85">
                  (95% CI: {toBnNumSafe(rtEstimate.ciLower.toFixed(2), i18n)}–{toBnNumSafe(rtEstimate.ciUpper.toFixed(2), i18n)})
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs border-t sm:border-t-0 pt-3 sm:pt-0 border-black/10">
          <div className="bg-white/75 px-3 py-1.5 rounded-lg border border-black/10">
            <span className="text-slate-600 mr-1.5">{t("epi.sevenDayAvg")}:</span>
            <strong className="font-mono text-slate-900">
              {kpi.avg7 !== null ? toBnNumSafe(kpi.avg7, i18n) : "N/A"}
            </strong>
          </div>
          <div className="bg-white/75 px-3 py-1.5 rounded-lg border border-black/10">
            <span className="text-slate-600 mr-1.5">{t("epi.weeklyChange")}:</span>
            <strong className="font-mono text-slate-900">
              {kpi.wowPct !== null
                ? `${kpi.wowPct > 0 ? "▲ +" : kpi.wowPct < 0 ? "▼ " : ""}${toBnNumSafe(kpi.wowPct, i18n)}%`
                : "N/A"}
            </strong>
          </div>
          <div className="bg-white/75 px-3 py-1.5 rounded-lg border border-black/10">
            <span className="text-slate-600 mr-1.5">{t("epi.cfr")}:</span>
            <strong className="font-mono text-slate-900">
              {kpi.cfr.ratePct !== null ? `${toBnNumSafe(kpi.cfr.ratePct, i18n)}%` : "N/A"}
            </strong>
          </div>
        </div>
      </div>

      {/* Rt Methodology Metadata Drawer */}
      {showRtMeta && (
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <span className="font-bold text-slate-900 block">Method</span>
            <span>{rtEstimate.method}</span>
          </div>
          <div>
            <span className="font-bold text-slate-900 block">Case Series Used</span>
            <span className="capitalize">{rtEstimate.caseSeriesUsed}</span>
          </div>
          <div>
            <span className="font-bold text-slate-900 block">Serial Interval (Gamma)</span>
            <span>
              Mean {rtEstimate.serialInterval.meanDays}d, SD {rtEstimate.serialInterval.sdDays}d
            </span>
          </div>
          <div>
            <span className="font-bold text-slate-900 block">Estimation Date & Status</span>
            <span>
              {rtEstimate.estimationDate || "—"} ({rtEstimate.dataCompleteness})
            </span>
          </div>
        </div>
      )}

      {!hasData ? (
        <div className="bg-white p-10 rounded-xl border border-slate-200 text-center text-sm text-slate-600">
          {t("epi.missingData")}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          {/* Phase 2: Full-width Disease Trend (2 synchronized panels, independent Y-axes) */}
          <div ref={trendRef} className="lg:col-span-2 bg-white p-3.5 sm:p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm sm:text-base font-bold text-slate-900">{t("epi.diseaseTrends")}</h4>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportChartSvgToPng(trendRef.current, `disease_trends_${displayEndDate}.png`, t("epi.diseaseTrends"))}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md"
                >
                  <ImageIcon className="w-3.5 h-3.5" /> {t("epi.exportPng")}
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreenChart("trend")}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md"
                >
                  <Maximize2 className="w-3.5 h-3.5" /> {t("epi.fullscreen")}
                </button>
              </div>
            </div>

            {/* Panel A: Confirmed */}
            <div className="h-[185px] sm:h-[210px]">
              <p className="text-xs font-bold mb-1" style={{ color: COLORS.confirmed }}>
                {t("epi.confirmedCases")}
              </p>
              <ResponsiveContainer width="100%" height="88%">
                <ComposedChart data={connectedChartData} syncId="epi-sync" margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" stroke="#475569" fontSize={12} tickLine={false} minTickGap={24} interval="preserveStartEnd" />
                  <YAxis width={38} stroke="#475569" fontSize={12} tickLine={false} allowDecimals={false} />
                  <Tooltip content={renderUnifiedTooltip} />
                  {provisionalRange && (
                    <ReferenceArea x1={provisionalRange.start} x2={provisionalRange.end} fill="#FEF3C7" fillOpacity={0.55} />
                  )}
                  {showCutoverAnnotation && (
                    <ReferenceLine x={cutoverAnnotationLabel} stroke="#6366F1" strokeDasharray="3 3" label={{ value: "API Cutover", position: "top", fontSize: 10, fill: "#4F46E5" }} />
                  )}
                  <Line type="linear" dataKey="confirmedSolid" stroke={COLORS.confirmed} strokeWidth={2} dot={false} connectNulls={false} name={t("epi.confirmedCases")} />
                  <Line type="linear" dataKey="confirmedProv" stroke={COLORS.confirmed} strokeWidth={2} strokeDasharray="4 4" dot={false} connectNulls={false} name={`${t("epi.confirmedCases")} (${t("epi.provisionalLabel")})`} />
                  {showAvg7 && (
                    <Line type="linear" dataKey="confirmedAvg7" stroke={COLORS.avg7} strokeWidth={3} dot={false} connectNulls={false} name={t("epi.movingAverage")} />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            {/* Panel B: Suspected */}
            <div className="h-[185px] sm:h-[210px] pt-2 border-t border-slate-100">
              <p className="text-xs font-bold mb-1" style={{ color: COLORS.suspected }}>
                {t("epi.suspectedCases")}
              </p>
              <ResponsiveContainer width="100%" height="88%">
                <ComposedChart data={connectedChartData} syncId="epi-sync" margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" stroke="#475569" fontSize={12} tickLine={false} minTickGap={24} interval="preserveStartEnd" />
                  <YAxis width={42} stroke="#475569" fontSize={12} tickLine={false} allowDecimals={false} />
                  <Tooltip content={renderUnifiedTooltip} />
                  {provisionalRange && (
                    <ReferenceArea x1={provisionalRange.start} x2={provisionalRange.end} fill="#FEF3C7" fillOpacity={0.55} />
                  )}
                  <Line type="linear" dataKey="suspectedSolid" stroke={COLORS.suspected} strokeWidth={2} dot={false} connectNulls={false} name={t("epi.suspectedCases")} />
                  <Line type="linear" dataKey="suspectedProv" stroke={COLORS.suspected} strokeWidth={2} strokeDasharray="4 4" dot={false} connectNulls={false} name={`${t("epi.suspectedCases")} (${t("epi.provisionalLabel")})`} />
                  {showAvg7 && (
                    <Line type="linear" dataKey="suspectedAvg7" stroke={COLORS.avg7} strokeWidth={2.5} dot={false} connectNulls={false} name={t("epi.movingAverage")} />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Phase 2: Week-over-Week Diverging Growth Rate */}
          <div ref={growthRef} className="bg-white p-3.5 sm:p-5 rounded-xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h4 className="text-sm sm:text-base font-bold text-slate-900">{t("epi.growthRate")}</h4>
              <button
                type="button"
                onClick={() => exportChartSvgToPng(growthRef.current, `wow_growth_${displayEndDate}.png`, t("epi.growthRate"))}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md shrink-0"
              >
                <ImageIcon className="w-3.5 h-3.5" /> {t("epi.exportPng")}
              </button>
            </div>
            <div className="h-[220px] sm:h-[270px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} syncId="epi-sync" margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" stroke="#475569" fontSize={12} tickLine={false} minTickGap={24} interval="preserveStartEnd" />
                  <YAxis width={42} stroke="#475569" fontSize={12} tickLine={false} unit="%" />
                  <Tooltip content={renderUnifiedTooltip} />
                  <ReferenceLine y={0} stroke="#334155" strokeWidth={1.5} />
                  <Bar dataKey="wowGrowthPct" radius={[3, 3, 0, 0]} name={t("epi.growthRate")}>
                    {chartData.map((entry, idx) => (
                      <Cell
                        key={`cell-${idx}`}
                        fill={
                          entry.wowGrowthPct === null
                            ? COLORS.missing
                            : entry.wowGrowthPct >= 0
                              ? COLORS.growthUp
                              : COLORS.growthDown
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Phase 3: Mortality Trend (Bars + 7-day average line) */}
          <div ref={mortalityRef} className="bg-white p-3.5 sm:p-5 rounded-xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h4 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <Skull className="w-4 h-4 text-red-600 shrink-0" />
                {t("epi.mortality")}
              </h4>
              <button
                type="button"
                onClick={() => exportChartSvgToPng(mortalityRef.current, `mortality_${displayEndDate}.png`, t("epi.mortality"))}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md shrink-0"
              >
                <ImageIcon className="w-3.5 h-3.5" /> {t("epi.exportPng")}
              </button>
            </div>
            <div className="h-[220px] sm:h-[270px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} syncId="epi-sync" margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" stroke="#475569" fontSize={12} tickLine={false} minTickGap={24} interval="preserveStartEnd" />
                  <YAxis width={34} stroke="#475569" fontSize={12} tickLine={false} allowDecimals={false} />
                  <Tooltip content={renderUnifiedTooltip} />
                  <Bar dataKey="deaths" fill={COLORS.deaths} radius={[3, 3, 0, 0]} name={t("epi.mortality")} />
                  {showAvg7 && (
                    <Line type="linear" dataKey="deathsAvg7" stroke={COLORS.avg7} strokeWidth={2.5} dot={false} connectNulls={false} name={t("epi.movingAverage")} />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Phase 3: Moving Averages (Faint daily bars + solid 7d & 14d lines) */}
          <div ref={maRef} className="bg-white p-3.5 sm:p-5 rounded-xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h4 className="text-sm sm:text-base font-bold text-slate-900">{t("epi.movingAverages")}</h4>
              <button
                type="button"
                onClick={() => exportChartSvgToPng(maRef.current, `moving_averages_${displayEndDate}.png`, t("epi.movingAverages"))}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md shrink-0"
              >
                <ImageIcon className="w-3.5 h-3.5" /> {t("epi.exportPng")}
              </button>
            </div>
            <div className="h-[220px] sm:h-[270px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} syncId="epi-sync" margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" stroke="#475569" fontSize={12} tickLine={false} minTickGap={24} interval="preserveStartEnd" />
                  <YAxis width={38} stroke="#475569" fontSize={12} tickLine={false} allowDecimals={false} />
                  <Tooltip content={renderUnifiedTooltip} />
                  <Bar dataKey="confirmed" fill="#93C5FD" fillOpacity={0.45} radius={[2, 2, 0, 0]} name={t("epi.dailyCases")} />
                  {showAvg7 && (
                    <Line type="linear" dataKey="confirmedAvg7" stroke={COLORS.avg7} strokeWidth={3} dot={false} connectNulls={false} name={t("epi.movingAverage")} />
                  )}
                  {showAvg14 && (
                    <Line type="linear" dataKey="confirmedAvg14" stroke={COLORS.avg14} strokeWidth={3} dot={false} connectNulls={false} name={t("epi.movingAverage14")} />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Phase 5: Weekly | Monthly Epi Curve with Cumulative Overlay */}
          <div ref={weeklyRef} className="bg-white p-3.5 sm:p-5 rounded-xl border border-slate-200 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h4 className="text-sm sm:text-base font-bold text-slate-900">
                {epiCurveMode === "weekly" ? t("epi.weeklyEpiCurve") : t("epi.monthlyEpiCurve")}
              </h4>
              <div className="flex items-center gap-2">
                <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setEpiCurveMode("weekly")}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition-colors ${epiCurveMode === "weekly" ? "bg-white text-blue-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    {t("epi.weeklyTab")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEpiCurveMode("monthly")}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition-colors ${epiCurveMode === "monthly" ? "bg-white text-blue-700 shadow-xs" : "text-slate-600 hover:text-slate-900"
                      }`}
                  >
                    {t("epi.monthlyTab")}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    exportChartSvgToPng(
                      weeklyRef.current,
                      `${epiCurveMode}_epi_curve_${displayEndDate}.png`,
                      epiCurveMode === "weekly" ? t("epi.weeklyEpiCurve") : t("epi.monthlyEpiCurve")
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md shrink-0"
                >
                  <ImageIcon className="w-3.5 h-3.5" /> {t("epi.exportPng")}
                </button>
              </div>
            </div>
            <div className="h-[220px] sm:h-[270px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={activeEpiCurveData} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" stroke="#475569" fontSize={12} tickLine={false} minTickGap={16} />
                  <YAxis width={38} yAxisId="left" stroke="#475569" fontSize={12} tickLine={false} allowDecimals={false} />
                  <YAxis width={42} yAxisId="right" orientation="right" stroke={COLORS.avg14} fontSize={12} tickLine={false} allowDecimals={false} />
                  <Tooltip
                    content={({ active, payload }: any) => {
                      if (!active || !payload?.length) return null;
                      const pt = payload[0]?.payload;
                      if (!pt) return null;
                      return (
                        <div className="bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl shadow-lg p-3 text-xs text-slate-800 space-y-1">
                          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1">
                            <span className="font-bold text-slate-900">{pt.rangeLabel}</span>
                            {pt.isProvisional && (
                              <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 rounded">
                                {t("epi.provisionalLabel")}
                              </span>
                            )}
                          </div>
                          <div className="flex justify-between gap-4">
                            <span style={{ color: COLORS.confirmed }} className="font-semibold">{t("epi.confirmedCases")}:</span>
                            <span className="font-mono font-bold">{toBnNumSafe(pt.confirmed, i18n)}</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span style={{ color: COLORS.avg14 }} className="font-semibold">{t("epi.cumulativeCases")}:</span>
                            <span className="font-mono font-bold">{toBnNumSafe(pt.cumulativeConfirmed, i18n)}</span>
                          </div>
                          {pt.isProvisional && (
                            <p className="text-[10px] text-amber-700 font-medium pt-0.5">{t("epi.partialPeriodNote")}</p>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Bar yAxisId="left" dataKey="confirmed" radius={[3, 3, 0, 0]} name={t("epi.confirmedCases")}>
                    {activeEpiCurveData.map((entry, idx) => (
                      <Cell
                        key={`epi-cell-${idx}`}
                        fill={entry.isProvisional ? "#93C5FD" : COLORS.confirmed}
                        fillOpacity={entry.isProvisional ? 0.55 : 1}
                        stroke={entry.isProvisional ? COLORS.confirmed : undefined}
                        strokeDasharray={entry.isProvisional ? "4 2" : undefined}
                        strokeWidth={entry.isProvisional ? 1.5 : 0}
                      />
                    ))}
                  </Bar>
                  <Line yAxisId="right" type="linear" dataKey="cumulativeConfirmed" stroke={COLORS.avg14} strokeWidth={2.5} dot={{ r: 3 }} name={t("epi.cumulativeCases")} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Modal */}
      {fullscreenChart && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setFullscreenChart(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 max-w-6xl w-full p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h4 className="text-lg font-bold text-slate-900">{t("epi.diseaseTrends")}</h4>
              <button
                type="button"
                onClick={() => setFullscreenChart(null)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800"
              >
                <X className="w-4 h-4" /> {t("epi.close")}
              </button>
            </div>
            <div className="h-[480px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={connectedChartData} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" stroke="#475569" fontSize={12} tickLine={false} />
                  <YAxis stroke="#475569" fontSize={12} tickLine={false} allowDecimals={false} />
                  <Tooltip content={renderUnifiedTooltip} />
                  <Line type="linear" dataKey="confirmedSolid" stroke={COLORS.confirmed} strokeWidth={2.5} dot={false} name={t("epi.confirmedCases")} />
                  <Line type="linear" dataKey="confirmedProv" stroke={COLORS.confirmed} strokeWidth={2.5} strokeDasharray="4 4" dot={false} name={t("epi.provisionalLabel")} />
                  {showAvg7 && <Line type="linear" dataKey="confirmedAvg7" stroke={COLORS.avg7} strokeWidth={3} dot={false} name={t("epi.movingAverage")} />}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
