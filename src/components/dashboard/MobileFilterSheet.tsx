"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { X, RotateCcw, Check } from "lucide-react";
import { DIVISIONS, DISTRICTS } from "@/lib/constants";
import { translateLocationName } from "@/lib/location-i18n";
import { getBdDateString } from "@/lib/timezone";
import { addDaysToDateStr } from "@/lib/epi-calculations";
import type { DatePreset } from "@/lib/kpi-delta";

export interface SheetDraftFilters {
  preset: DatePreset;
  date: string;
  from: string;
  to: string;
  month: string;
  division: string | null;
  district: string | null;
  facilityId: string | null;
}

interface MobileFilterSheetProps {
  isOpen: boolean;
  lang: string;
  initialFilters: SheetDraftFilters;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onApply: (committed: SheetDraftFilters) => void;
  onReset: () => void;
}

const emptySubscribe = () => () => {};

export default function MobileFilterSheet({
  isOpen,
  lang,
  initialFilters,
  returnFocusRef,
  onClose,
  onApply,
  onReset,
}: MobileFilterSheetProps) {
  const isBn = lang.startsWith("bn");
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const [prevOpen, setPrevOpen] = useState(isOpen);
  const [draft, setDraft] = useState<SheetDraftFilters>(initialFilters);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setDraft(initialFilters);
    }
  }
  const [facilities, setFacilities] = useState<{ value: string; label: string }[]>([]);
  const [facLoading, setFacLoading] = useState(false);
  const [facError, setFacError] = useState<string | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = "hidden";
      const timer = setTimeout(() => {
        const firstFocusable = sheetRef.current?.querySelector<HTMLElement>(
          "button, input, select"
        );
        firstFocusable?.focus();
      }, 20);
      return () => {
        clearTimeout(timer);
        document.body.style.overflow = "";
      };
    }
  }, [isOpen]);

  // Fetch facilities when draft.district changes inside the sheet
  useEffect(() => {
    if (!isOpen || !draft.district) {
      return;
    }
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) {
        setFacLoading(true);
        setFacError(null);
      }
    });
    fetch(`/api/facilities?district=${encodeURIComponent(draft.district)}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => {
        if (!cancelled && Array.isArray(data.facilities)) {
          setFacilities(
            data.facilities.map((f: { id: string; facilityName: string }) => ({
              value: f.id,
              label: f.facilityName,
            }))
          );
        }
      })
      .catch(() => {
        if (!cancelled) setFacError(isBn ? "প্রতিষ্ঠান লোড করতে ব্যর্থ" : "Failed to load facilities");
      })
      .finally(() => {
        if (!cancelled) setFacLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, draft.district, isBn]);

  // Focus trap + Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        returnFocusRef.current?.focus();
        return;
      }
      if (e.key === "Tab" && sheetRef.current) {
        const focusables = Array.from(
          sheetRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, returnFocusRef]);

  if (!isOpen || !mounted) return null;

  const isCustomInvalid =
    draft.preset === "custom" && Boolean(draft.from && draft.to && draft.from > draft.to);

  const selectedCount =
    (draft.preset !== "today" ? 1 : 0) +
    (draft.division ? 1 : 0) +
    (draft.district ? 1 : 0) +
    (draft.facilityId ? 1 : 0);

  const handlePresetClick = (preset: DatePreset) => {
    const todayStr = getBdDateString();
    if (preset === "today") {
      setDraft({ ...draft, preset, date: todayStr, from: todayStr, to: todayStr });
    } else if (preset === "yesterday") {
      const y = addDaysToDateStr(todayStr, -1);
      setDraft({ ...draft, preset, date: y, from: y, to: y });
    } else if (preset === "last7") {
      setDraft({ ...draft, preset, from: addDaysToDateStr(todayStr, -7), to: todayStr });
    } else if (preset === "last30") {
      setDraft({ ...draft, preset, from: addDaysToDateStr(todayStr, -30), to: todayStr });
    } else if (preset === "month") {
      const [y, m] = draft.month.split("-").map(Number);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      setDraft({
        ...draft,
        preset,
        from: `${draft.month}-01`,
        to: `${draft.month}-${String(lastDay).padStart(2, "0")}`,
      });
    } else {
      setDraft({ ...draft, preset: "custom" });
    }
  };

  const presets: { id: DatePreset; label: string }[] = [
    { id: "today", label: isBn ? "আজ" : "Today" },
    { id: "yesterday", label: isBn ? "গতকাল" : "Yesterday" },
    { id: "last7", label: isBn ? "গত ৭ দিন" : "Last 7d" },
    { id: "last30", label: isBn ? "গত ৩০ দিন" : "Last 30d" },
    { id: "month", label: isBn ? "মাস অনুযায়ী" : "By Month" },
    { id: "custom", label: isBn ? "কাস্টম রেঞ্জ" : "Custom Range" },
  ];

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] md:hidden bg-slate-950/60 backdrop-blur-xs flex items-end"
      onClick={() => {
        onClose();
        returnFocusRef.current?.focus();
      }}
    >
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mobile-filter-sheet-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-h-[85vh] bg-white rounded-t-2xl shadow-2xl border-t border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 id="mobile-filter-sheet-title" className="text-base font-bold text-slate-900">
              {isBn ? "ফিল্টার" : "Filters"}
              {selectedCount > 0 && (
                <span className="ml-2 px-2 py-0.5 text-[11px] rounded-full bg-indigo-100 text-indigo-800">
                  {selectedCount}
                </span>
              )}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              onClose();
              returnFocusRef.current?.focus();
            }}
            aria-label={isBn ? "বন্ধ করুন" : "Close"}
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 space-y-5 overflow-y-auto flex-1 text-xs">
          {/* 1. Reporting Period */}
          <div className="space-y-2.5">
            <p className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              {isBn ? "রিপোর্টিং সময়কাল" : "Reporting Period"}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {presets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handlePresetClick(p.id)}
                  className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold text-left transition-colors ${
                    draft.preset === p.id
                      ? "bg-navy-header border-navy-header text-white"
                      : "bg-slate-50 border-slate-200 text-slate-800"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {(draft.preset === "today" || draft.preset === "yesterday") && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {isBn ? "একক তারিখ নির্বাচন" : "Select Single Date"}
                </label>
                <input
                  type="date"
                  value={draft.date}
                  min="2026-04-10"
                  onChange={(e) => {
                    const d = e.target.value;
                    if (!d) return;
                    const todayStr = getBdDateString();
                    const yestStr = addDaysToDateStr(todayStr, -1);
                    setDraft({
                      ...draft,
                      preset: d === todayStr ? "today" : d === yestStr ? "yesterday" : "custom",
                      date: d,
                      from: d,
                      to: d,
                    });
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-900"
                />
              </div>
            )}

            {draft.preset === "month" && (
              <input
                type="month"
                value={draft.month}
                onChange={(e) => {
                  const m = e.target.value;
                  const [y, mo] = m.split("-").map(Number);
                  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
                  setDraft({
                    ...draft,
                    month: m,
                    from: `${m}-01`,
                    to: `${m}-${String(lastDay).padStart(2, "0")}`,
                  });
                }}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-900"
              />
            )}

            {draft.preset === "custom" && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {isBn ? "শুরু" : "Start"}
                  </label>
                  <input
                    type="date"
                    value={draft.from}
                    onChange={(e) => setDraft({ ...draft, from: e.target.value })}
                    min="2026-04-10"
                    className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {isBn ? "শেষ" : "End"}
                  </label>
                  <input
                    type="date"
                    value={draft.to}
                    onChange={(e) => setDraft({ ...draft, to: e.target.value })}
                    min="2026-04-10"
                    className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-900"
                  />
                </div>
                {isCustomInvalid && (
                  <p className="col-span-2 text-[11px] font-semibold text-rose-700">
                    {isBn ? "শুরুর তারিখ শেষের তারিখের পরে হতে পারবে না।" : "Start date must be on or before end date."}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* 2. Geographic Cascading Filters */}
          <div className="space-y-2.5">
            <p className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              {isBn ? "অঞ্চল নির্বাচন" : "Geographic Scope"}
            </p>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {isBn ? "বিভাগ" : "Division"}
              </label>
              <select
                value={draft.division || ""}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    division: e.target.value || null,
                    district: null,
                    facilityId: null,
                  })
                }
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-900"
              >
                <option value="">{isBn ? "সমগ্র বাংলাদেশ" : "All Bangladesh"}</option>
                {DIVISIONS.map((d) => (
                  <option key={d} value={d}>
                    {isBn ? `${translateLocationName(d, lang)} বিভাগ` : `${d} Division`}
                  </option>
                ))}
              </select>
            </div>

            {draft.division && DISTRICTS[draft.division] && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {isBn ? "জেলা" : "District"}
                </label>
                <select
                  value={draft.district || ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      district: e.target.value || null,
                      facilityId: null,
                    })
                  }
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-900"
                >
                  <option value="">{isBn ? "সকল জেলা" : "All Districts"}</option>
                  {DISTRICTS[draft.division].map((d) => (
                    <option key={d} value={d}>
                      {isBn ? `${translateLocationName(d, lang)} জেলা` : `${d} District`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {draft.district && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {isBn ? "প্রতিষ্ঠান / এলাকা" : "Facility"}
                </label>
                {facLoading ? (
                  <p className="text-[11px] text-slate-500 py-2">
                    {isBn ? "লোড হচ্ছে..." : "Loading facilities..."}
                  </p>
                ) : facError ? (
                  <p className="text-[11px] text-rose-600 py-2">{facError}</p>
                ) : (
                  <select
                    value={draft.facilityId || ""}
                    onChange={(e) =>
                      setDraft({ ...draft, facilityId: e.target.value || null })
                    }
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-900"
                  >
                    <option value="">{isBn ? "সকল প্রতিষ্ঠান" : "All Facilities"}</option>
                    {facilities.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              onReset();
              onClose();
              returnFocusRef.current?.focus();
            }}
            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800"
          >
            <RotateCcw className="w-4 h-4" />
            {isBn ? "রিসেট" : "Reset"}
          </button>
          <button
            type="button"
            disabled={isCustomInvalid}
            onClick={() => {
              onApply(draft);
              onClose();
              returnFocusRef.current?.focus();
            }}
            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-navy-header text-white text-xs font-bold disabled:opacity-50"
          >
            <Check className="w-4 h-4" />
            {isBn ? "প্রয়োগ করুন" : "Apply"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
