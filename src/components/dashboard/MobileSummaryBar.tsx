"use client";

import React, { useEffect, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";

interface MobileSummaryBarProps {
  lang: string;
  regionLabel: string;
  periodLabel: string;
  activeFilterCount: number;
  lastUpdatedText: string;
  isSheetOpen: boolean;
  filterButtonRef: React.RefObject<HTMLButtonElement | null>;
  onOpenFilterSheet: () => void;
}

export default function MobileSummaryBar({
  lang,
  regionLabel,
  periodLabel,
  activeFilterCount,
  lastUpdatedText,
  isSheetOpen,
  filterButtonRef,
  onOpenFilterSheet,
}: MobileSummaryBarProps) {
  const isBn = lang.startsWith("bn");
  const [visible, setVisible] = useState(true);
  const lastYRef = useRef(0);
  const tickingRef = useRef(false);

  // Passive scroll-direction detection via requestAnimationFrame on window
  useEffect(() => {
    lastYRef.current = window.scrollY;
    const onScroll = () => {
      if (tickingRef.current) return;
      tickingRef.current = true;
      window.requestAnimationFrame(() => {
        const y = window.scrollY;
        if (isSheetOpen || y < 24) {
          setVisible(true);
        } else if (y > lastYRef.current + 8) {
          setVisible(false);
        } else if (y < lastYRef.current - 8) {
          setVisible(true);
        }
        lastYRef.current = y;
        tickingRef.current = false;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [isSheetOpen]);

  const toBnDigits = (n: number) => {
    if (!isBn) return String(n);
    const d = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
    return String(n).replace(/\d/g, (ch) => d[Number(ch)]);
  };

  return (
    <div
      className={`md:hidden no-print sticky top-14 z-40 -mx-4 sm:-mx-6 px-4 sm:px-6 py-2 bg-white/95 backdrop-blur-xs border-b border-slate-200 shadow-xs transition-transform duration-200 motion-reduce:transition-none ${
        visible || isSheetOpen ? "translate-y-0" : "-translate-y-full pointer-events-none"
      }`}
    >
      <button
        ref={filterButtonRef}
        type="button"
        onClick={onOpenFilterSheet}
        aria-label={
          isBn
            ? `ফিল্টার খুলুন: ${regionLabel}, ${periodLabel}`
            : `Open filters: ${regionLabel}, ${periodLabel}`
        }
        className="w-full min-h-[44px] flex items-center justify-between gap-2.5 text-left rounded-lg focus-visible:outline-2 focus-visible:outline-indigo-600"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-bold text-slate-900 truncate">
              {regionLabel}
            </span>
            {activeFilterCount > 0 && (
              <span
                aria-label={
                  isBn
                    ? `${toBnDigits(activeFilterCount)}টি সক্রিয় ফিল্টার`
                    : `${activeFilterCount} active filters`
                }
                className="inline-flex items-center px-2 py-0.5 text-[13px] font-bold rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0 leading-none"
              >
                {toBnDigits(activeFilterCount)} {isBn ? "ফিল্টার" : "filters"}
              </span>
            )}
          </div>
          <p className="text-[13px] text-slate-700 truncate mt-0.5 leading-snug">
            <span className="font-medium">{periodLabel}</span>
            <span className="mx-1.5 text-slate-400" aria-hidden="true">|</span>
            <span>{lastUpdatedText}</span>
          </p>
        </div>

        <span
          aria-hidden="true"
          className="inline-flex items-center justify-center gap-1.5 min-w-[44px] min-h-[44px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-[13px] font-bold text-slate-800 shrink-0"
        >
          <SlidersHorizontal className="w-4 h-4 text-indigo-700" />
          <span>{isBn ? "ফিল্টার" : "Filter"}</span>
        </span>
      </button>
    </div>
  );
}
