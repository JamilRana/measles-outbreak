"use client";

import React, { useState } from "react";
import { Calendar } from "lucide-react";
import type { DatePreset } from "@/lib/kpi-delta";

interface MobilePresetChipsProps {
  lang: string;
  activePreset: DatePreset;
  selectedMonth: string;
  onSelectPresetImmediate: (preset: DatePreset) => void;
  onSelectMonthImmediate: (month: string) => void;
}

export default function MobilePresetChips({
  lang,
  activePreset,
  selectedMonth,
  onSelectPresetImmediate,
  onSelectMonthImmediate,
}: MobilePresetChipsProps) {
  const isBn = lang.startsWith("bn");
  const [showMonthInput, setShowMonthInput] = useState(false);

  const chips: { id: DatePreset; label: string }[] = [
    { id: "today", label: isBn ? "আজ" : "Today" },
    { id: "last7", label: isBn ? "৭ দিন" : "7 Days" },
    { id: "last30", label: isBn ? "৩০ দিন" : "30 Days" },
    { id: "month", label: isBn ? "মাস" : "Month" },
  ];

  return (
    <div className="md:hidden no-print relative z-30 pt-1 pb-1.5 space-y-2">
      <div
        role="group"
        aria-label={isBn ? "সময়সীমা প্রিসেট" : "Period presets"}
        className="flex items-center gap-2 overflow-x-auto touch-pan-x no-scrollbar"
      >
        {chips.map((c) => {
          const active = activePreset === c.id;
          return (
            <button
              key={c.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                if (c.id === "month") {
                  setShowMonthInput((prev) => !prev);
                  onSelectPresetImmediate("month");
                } else {
                  setShowMonthInput(false);
                  onSelectPresetImmediate(c.id);
                }
              }}
              className={`min-h-[44px] px-4 inline-flex items-center justify-center rounded-full text-[13px] font-semibold whitespace-nowrap border transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                active
                  ? "bg-navy-header text-white border-navy-header shadow-xs"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      {showMonthInput && activePreset === "month" && (
        <div className="flex items-center gap-2 px-3 py-2 bg-white rounded-lg border border-slate-200 shadow-xs">
          <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
          <label htmlFor="mobile-chip-month" className="text-[13px] font-semibold text-slate-700">
            {isBn ? "মাস নির্বাচন:" : "Month:"}
          </label>
          <input
            id="mobile-chip-month"
            type="month"
            value={selectedMonth}
            onChange={(e) => {
              onSelectMonthImmediate(e.target.value);
              setShowMonthInput(false);
            }}
            className="flex-1 min-h-[36px] bg-slate-50 border border-slate-200 rounded px-2 text-[13px] font-semibold text-slate-900"
          />
        </div>
      )}
    </div>
  );
}
