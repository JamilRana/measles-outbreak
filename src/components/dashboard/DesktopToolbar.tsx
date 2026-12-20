"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Download,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { DIVISIONS, DISTRICTS } from "@/lib/constants";
import { translateLocationName } from "@/lib/location-i18n";
import type { DatePreset } from "@/lib/kpi-delta";

interface RegionSelectOption {
  value: string;
  label: string;
}

function RegionSelect({
  ariaLabel,
  value,
  options,
  onChange,
}: {
  ariaLabel: string;
  value: string;
  options: RegionSelectOption[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  const selectedOption = options.find((o) => o.value === value) || options[0];

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      const idx = Math.max(0, options.findIndex((o) => o.value === value));
      setActiveIdx(idx);
      setOpen(true);
      return;
    }
    if (!open) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(options.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const chosen = options[activeIdx];
      if (chosen) onChange(chosen.value);
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          const idx = Math.max(0, options.findIndex((o) => o.value === value));
          setActiveIdx(idx);
          setOpen((v) => !v);
        }}
        onKeyDown={handleKeyDown}
        className="inline-flex items-center justify-between gap-1.5 h-8 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200/70 border border-slate-200 text-xs font-semibold text-slate-800 max-w-[175px] focus-visible:outline-2 focus-visible:outline-indigo-600 cursor-pointer"
      >
        <span className="truncate">{selectedOption?.label}</span>
        <ChevronDown className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={ariaLabel}
          className="absolute right-0 mt-1.5 w-56 max-h-64 overflow-y-auto rounded-lg bg-white text-slate-900 shadow-xl border border-slate-200 py-1 z-50"
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isHighlighted = idx === activeIdx;
            return (
              <li
                key={opt.value || "__all__"}
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                  buttonRef.current?.focus();
                }}
                className={`flex items-center justify-between gap-2 px-3 py-1.5 text-xs cursor-pointer ${
                  isSelected
                    ? "bg-indigo-50 text-indigo-800 font-bold"
                    : isHighlighted
                      ? "bg-slate-100 text-slate-900"
                      : "text-slate-700"
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {isSelected && <Check className="w-3.5 h-3.5 text-indigo-700 shrink-0" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

interface DesktopToolbarProps {
  lang: string;
  publicationStatus: "VERIFIED" | "PENDING";
  activePreset: DatePreset;
  isRangeMode: boolean;
  filterDate: string;
  selectedMonth: string;
  dateRange: { from: string; to: string };
  selectedDivision: string | null;
  selectedDistrict: string | null;
  selectedFacilityId: string | null;
  facilities: { value: string; label: string }[];
  loading: boolean;
  exporting: boolean;
  onSelectPreset: (preset: DatePreset) => void;
  onChangeSingleDate: (date: string) => void;
  onChangeMonth: (month: string) => void;
  onChangeDateRange: (range: { from: string; to: string }) => void;
  onSelectDivision: (div: string | null) => void;
  onSelectDistrict: (dist: string | null) => void;
  onSelectFacility: (facId: string | null) => void;
  onReset: () => void;
  onExportExcel: () => void;
  onExportPDF: () => void;
  onRefresh: () => void;
}

export default function DesktopToolbar({
  lang,
  publicationStatus,
  activePreset,
  isRangeMode,
  filterDate,
  selectedMonth,
  dateRange,
  selectedDivision,
  selectedDistrict,
  selectedFacilityId,
  facilities,
  loading,
  exporting,
  onSelectPreset,
  onChangeSingleDate,
  onChangeMonth,
  onChangeDateRange,
  onSelectDivision,
  onSelectDistrict,
  onSelectFacility,
  onReset,
  onExportExcel,
  onExportPDF,
  onRefresh,
}: DesktopToolbarProps) {
  const isBn = lang.startsWith("bn");

  const presets: { id: DatePreset; label: string }[] = [
    { id: "today", label: isBn ? "আজ" : "Today" },
    { id: "yesterday", label: isBn ? "গতকাল" : "Yesterday" },
    { id: "last7", label: isBn ? "গত ৭ দিন" : "7D" },
    { id: "last30", label: isBn ? "গত ৩০ দিন" : "30D" },
    { id: "month", label: isBn ? "মাস" : "Month" },
    { id: "custom", label: isBn ? "কাস্টম" : "Custom" },
  ];

  const hasNonDefaultFilters =
    Boolean(selectedDivision) ||
    Boolean(selectedDistrict) ||
    Boolean(selectedFacilityId) ||
    activePreset !== "today";

  const divisionOptions: RegionSelectOption[] = [
    { value: "", label: isBn ? "সমগ্র বাংলাদেশ" : "All Bangladesh" },
    ...DIVISIONS.map((d) => ({
      value: d,
      label: isBn ? `${translateLocationName(d, lang)} বিভাগ` : `${d} Division`,
    })),
  ];

  const districtOptions: RegionSelectOption[] = selectedDivision
    ? [
        { value: "", label: isBn ? "সকল জেলা" : "All Districts" },
        ...(DISTRICTS[selectedDivision] || []).map((d) => ({
          value: d,
          label: isBn ? `${translateLocationName(d, lang)} জেলা` : `${d} District`,
        })),
      ]
    : [];

  const facilityOptions: RegionSelectOption[] =
    selectedDistrict && facilities.length > 0
      ? [{ value: "", label: isBn ? "সকল প্রতিষ্ঠান" : "All Facilities" }, ...facilities]
      : [];

  return (
    <section
      aria-label={isBn ? "ড্যাশবোর্ড ফিল্টার এবং অ্যাকশন" : "Dashboard filters and actions"}
      className="hidden md:block no-print bg-white border border-slate-200 rounded-xl shadow-xs px-4 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {/* Left: Segmented Preset Control + Verified/Pending Status */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            role="group"
            aria-label={isBn ? "রিপোর্টিং সময়কাল প্রিসেট" : "Reporting period presets"}
            className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200/80 gap-0.5"
          >
            {presets.map((p) => {
              const active = activePreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectPreset(p.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all whitespace-nowrap focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                    active
                      ? "bg-white text-navy-header shadow-xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <span
            className={`hidden xl:inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border shrink-0 ${
              publicationStatus === "VERIFIED"
                ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                : "bg-amber-50 text-amber-800 border-amber-200"
            }`}
          >
            {publicationStatus === "VERIFIED" ? (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            ) : (
              <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            )}
            <span>
              {publicationStatus === "VERIFIED"
                ? isBn
                  ? "যাচাইকৃত"
                  : "Verified"
                : isBn
                  ? "অপেক্ষমাণ"
                  : "Pending"}
            </span>
          </span>
        </div>

        {/* Right: Simple Date Selector, Region Select, Reset, Export/Print/Refresh */}
        <div className="flex flex-wrap items-center gap-1.5">
          {activePreset === "month" ? (
            <label className="flex items-center gap-1.5 h-8 px-2 bg-slate-100 rounded-lg border border-slate-200 text-xs">
              <Calendar className="w-3.5 h-3.5 text-slate-600 shrink-0" />
              <input
                type="month"
                aria-label={isBn ? "মাস নির্বাচন করুন" : "Select month"}
                value={selectedMonth}
                onChange={(e) => onChangeMonth(e.target.value)}
                className="bg-transparent border-none p-0 text-xs font-semibold text-slate-800 focus:ring-0 cursor-pointer"
              />
            </label>
          ) : isRangeMode || activePreset === "last7" || activePreset === "last30" ? (
            <div className="flex items-center gap-1 h-8 px-2 bg-slate-100 rounded-lg border border-slate-200 text-xs">
              <Calendar className="w-3.5 h-3.5 text-slate-600 shrink-0" />
              <input
                type="date"
                aria-label={isBn ? "শুরুর তারিখ" : "Start date"}
                value={dateRange.from || ""}
                onChange={(e) => onChangeDateRange({ ...dateRange, from: e.target.value })}
                min="2026-04-10"
                className="bg-transparent border-none p-0 focus:ring-0 text-slate-800 font-semibold cursor-pointer text-xs"
              />
              <span className="text-slate-400 text-[10px]">–</span>
              <input
                type="date"
                aria-label={isBn ? "শেষ তারিখ" : "End date"}
                value={dateRange.to || ""}
                onChange={(e) => onChangeDateRange({ ...dateRange, to: e.target.value })}
                min="2026-04-10"
                className="bg-transparent border-none p-0 focus:ring-0 text-slate-800 font-semibold cursor-pointer text-xs"
              />
            </div>
          ) : (
            <label className="flex items-center gap-1.5 h-8 px-2 bg-slate-100 rounded-lg border border-slate-200 text-xs">
              <Calendar className="w-3.5 h-3.5 text-slate-600 shrink-0" />
              <input
                type="date"
                aria-label={isBn ? "তারিখ নির্বাচন করুন" : "Select date"}
                value={filterDate}
                min="2026-04-10"
                onChange={(e) => {
                  if (e.target.value) onChangeSingleDate(e.target.value);
                }}
                className="bg-transparent border-none p-0 text-xs font-semibold text-slate-800 focus:ring-0 cursor-pointer"
              />
            </label>
          )}

          <RegionSelect
            ariaLabel={isBn ? "বিভাগ নির্বাচন করুন" : "Select division"}
            value={selectedDivision || ""}
            options={divisionOptions}
            onChange={(val) => onSelectDivision(val || null)}
          />

          {selectedDivision && districtOptions.length > 0 && (
            <RegionSelect
              ariaLabel={isBn ? "জেলা নির্বাচন করুন" : "Select district"}
              value={selectedDistrict || ""}
              options={districtOptions}
              onChange={(val) => onSelectDistrict(val || null)}
            />
          )}

          {selectedDistrict && facilityOptions.length > 0 && (
            <RegionSelect
              ariaLabel={isBn ? "প্রতিষ্ঠান নির্বাচন করুন" : "Select facility"}
              value={selectedFacilityId || ""}
              options={facilityOptions}
              onChange={(val) => onSelectFacility(val || null)}
            />
          )}

          {hasNonDefaultFilters && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-medium transition-colors"
              title={isBn ? "রিসেট" : "Reset"}
              aria-label={isBn ? "ফিল্টার রিসেট করুন" : "Reset filters"}
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center gap-1.5 h-8 px-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-semibold transition-colors shadow-xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isBn ? "এক্সপোর্ট" : "Export"}</span>
          </button>

          <button
            type="button"
            onClick={onExportPDF}
            disabled={exporting}
            className="inline-flex items-center justify-center w-8 h-8 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg transition-colors disabled:opacity-50"
            title={isBn ? "প্রিন্ট / পিডিএফ" : "Print / PDF"}
            aria-label={isBn ? "প্রিন্ট / পিডিএফ" : "Print / PDF"}
          >
            <Printer className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center justify-center w-8 h-8 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg transition-colors disabled:opacity-50"
            title={isBn ? "তথ্য হালনাগাদ করুন" : "Refresh data"}
            aria-label={isBn ? "তথ্য হালনাগাদ করুন" : "Refresh data"}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>
    </section>
  );
}
