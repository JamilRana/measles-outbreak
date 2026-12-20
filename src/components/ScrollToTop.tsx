"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";

const ScrollToTop = () => {
  const { i18n } = useTranslation();
  const [visible, setVisible] = useState(false);

  const checkScroll = useCallback(() => {
    const scrollTop = window.scrollY || document.documentElement.scrollTop;
    setVisible(scrollTop > 600);
  }, []);

  useEffect(() => {
    const rafId = window.requestAnimationFrame(checkScroll);
    window.addEventListener("scroll", checkScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", checkScroll);
    };
  }, [checkScroll]);

  if (!visible) return null;

  const isBn = i18n.language === "bn";

  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      className="no-print fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] md:right-6 md:bottom-6 z-40 w-11 h-11 md:w-9 md:h-9 rounded-full bg-navy-header/90 md:bg-slate-800/75 hover:bg-navy-header md:hover:bg-slate-900 text-white shadow-lg flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-indigo-600"
      aria-label={isBn ? "উপরে ফিরে যান" : "Scroll to top"}
      title={isBn ? "উপরে ফিরে যান" : "Scroll to top"}
    >
      <ChevronUp className="w-5 h-5 md:w-4 md:h-4" />
    </button>
  );
};

export default ScrollToTop;
