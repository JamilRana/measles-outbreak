"use client";

import Image from 'next/image';
import { useTranslation } from 'react-i18next';

export default function Footer() {
  const { t } = useTranslation();
  const year = new Date().getFullYear();

  return (
    <footer className="bg-gradient-to-b from-slate-800 to-slate-900 border-t border-slate-700/50 pt-4 pb-3 sm:pt-6 sm:pb-4">
      <div className="max-w-7xl mx-auto px-3 sm:px-4">
        {/* Logo Row — single horizontal line on mobile, tablet, and desktop */}
        <div className="flex flex-row items-start sm:items-center justify-center gap-2 sm:gap-10 mb-3 sm:mb-5">
          {/* MIS DGHS */}
          <div className="flex-1 sm:flex-initial flex flex-col items-center gap-1 min-w-0">
            <div className="w-9 h-9 sm:w-12 sm:h-12 relative bg-white rounded-lg p-1 shadow-md shrink-0">
              <Image
                src="/mis_logo.png"
                alt="MIS DGHS Logo"
                fill
                sizes="(max-width: 640px) 36px, 48px"
                className="object-contain p-0.5 sm:p-1"
              />
            </div>
            <span className="text-[10px] sm:text-xs text-slate-200 font-medium text-center max-w-[100px] sm:max-w-[140px] leading-tight line-clamp-2">
              {t('footer.misDghs')}
            </span>
          </div>

          {/* DGHS */}
          <div className="flex-1 sm:flex-initial flex flex-col items-center gap-1 min-w-0">
            <div className="w-9 h-9 sm:w-14 sm:h-14 relative bg-white rounded-lg p-1 shadow-md shrink-0">
              <Image
                src="/dghs_logo.svg"
                alt="DGHS Logo"
                fill
                sizes="(max-width: 640px) 36px, 56px"
                className="object-contain p-0.5 sm:p-1"
              />
            </div>
            <span className="text-[10px] sm:text-xs text-slate-200 font-medium text-center max-w-[110px] sm:max-w-[160px] leading-tight line-clamp-2">
              {t('footer.dghs')}
            </span>
          </div>

          {/* MOHFW */}
          <div className="flex-1 sm:flex-initial flex flex-col items-center gap-1 min-w-0">
            <div className="w-9 h-9 sm:w-12 sm:h-12 relative bg-white rounded-lg p-1 shadow-md shrink-0">
              <Image
                src="/logo_mohfw.png"
                alt="MOHFW Logo"
                fill
                sizes="(max-width: 640px) 36px, 48px"
                className="object-contain p-0.5 sm:p-1"
              />
            </div>
            <span className="text-[10px] sm:text-xs text-slate-200 font-medium text-center max-w-[110px] sm:max-w-[160px] leading-tight line-clamp-2">
              {t('footer.mohfw')}
            </span>
          </div>
        </div>

        {/* Divider */}
        <div className="h-px bg-gradient-to-r from-transparent via-slate-600 to-transparent mb-2.5 sm:mb-4" />

        {/* Copyright */}
        <div className="text-center">
          <p className="text-slate-200 text-[11px] sm:text-xs font-medium">
            {t('footer.govBd')}
          </p>
          <p className="text-slate-300 text-[11px] sm:text-xs mt-0.5 sm:mt-1">
            {t('footer.copyright', { year })}
          </p>
        </div>
      </div>
    </footer>
  );
}
