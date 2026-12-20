"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import {
  LogOut,
  LayoutDashboard,
  ClipboardList,
  Settings,
  Globe,
  FileText,
  FileBarChart,
  Menu,
  X,
  Download,
  Printer,
  RefreshCw,
  ShieldCheck,
  Clock,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { hasPermission } from "@/lib/rbac";
import { useDashboardActions } from "@/components/dashboard/DashboardActionsContext";

export default function Navbar() {
  const { data: session } = useSession();
  const { t, i18n } = useTranslation();
  const pathname = usePathname();
  const { actions } = useDashboardActions();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const hamburgerRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);

  const isDashboard = pathname === "/dashboard";
  const isBn = i18n.language === "bn";

  const toggleLanguage = () => {
    const newLang = isBn ? "en" : "bn";
    i18n.changeLanguage(newLang);
  };

  const canViewAdmin = hasPermission(session?.user?.role || "", "admin:view");
  const canViewReports = hasPermission(session?.user?.role || "", "report:read:own");
  const isFacilityInactive = session?.user?.facilityId && session?.user?.facilityIsActive === false;
  const canSubmit = hasPermission(session?.user?.role || "", "report:create") && !isFacilityInactive;

  // Accessible mobile drawer: scroll lock, focus trap, Escape close, restore focus
  useEffect(() => {
    if (!mobileMenuOpen) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        hamburgerRef.current?.focus();
      }
      return;
    }

    wasOpenRef.current = true;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = setTimeout(() => {
      const firstFocusable = drawerRef.current?.querySelector<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      firstFocusable?.focus();
    }, 20);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMobileMenuOpen(false);
        return;
      }
      if (e.key === "Tab" && drawerRef.current) {
        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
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
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileMenuOpen]);

  return (
    <header className="bg-navy-header text-white shadow-md z-50 no-print sticky top-0 border-b border-white/5">
      {/* Global Navigation */}
      <div className="max-w-[1700px] mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-14 md:h-16">
          <Link href="/" className="flex items-center gap-2.5 min-w-0">
            <div className="relative bg-white rounded-full flex items-center justify-center shadow-xs shrink-0 w-9 h-9 md:w-11 md:h-11 p-1 md:p-1.5">
              <Image
                src="/logo_mohfw.png"
                alt={isBn ? "স্বাস্থ্য ও পরিবার কল্যাণ মন্ত্রণালয় লোগো" : "MOHFW Logo"}
                width={32}
                height={32}
                className="object-contain"
              />
            </div>
            <span className="text-sm sm:text-base md:text-lg font-bold tracking-tight truncate">
              {t("app.title")}
            </span>
          </Link>

          {/* Desktop Tier-1 Nav + User + Language */}
          <div className="hidden md:flex items-center gap-1">
            <NavLink
              href="/dashboard"
              icon={<LayoutDashboard className="w-4 h-4" />}
              label={t("nav.dashboard")}
              active={pathname === "/dashboard"}
            />
            <NavLink
              href="/bulletin"
              icon={<FileBarChart className="w-4 h-4" />}
              label={t("nav.bulletin")}
              active={pathname === "/bulletin"}
            />
            {session ? (
              <>
                {canSubmit && (
                  <NavLink
                    href="/report"
                    icon={<ClipboardList className="w-4 h-4" />}
                    label={t("nav.report")}
                    active={pathname === "/report"}
                  />
                )}
                {canViewReports && (
                  <NavLink
                    href="/my-reports"
                    icon={<FileText className="w-4 h-4" />}
                    label={t("nav.myReports")}
                    active={pathname === "/my-reports"}
                  />
                )}
                {canViewAdmin && (
                  <NavLink
                    href={session?.user?.role === "VIEWER" ? "/admin/submissions" : "/admin"}
                    icon={<Settings className="w-4 h-4" />}
                    label={t("nav.admin")}
                    active={pathname?.startsWith("/admin")}
                  />
                )}
                <div className="h-5 w-[1px] bg-white/20 mx-1" />

                {session.user?.facilityName && (
                  <div className="hidden xl:flex flex-col items-end px-2" title={session.user.facilityName}>
                    <span className="text-xs font-semibold text-white/90 max-w-[200px] truncate">
                      {session.user.facilityName}
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    signOut({ callbackUrl: `${window.location.origin}/login` });
                  }}
                  className="p-1.5 hover:bg-white/10 rounded-lg transition-colors group"
                  title={t("nav.signOut")}
                  aria-label={t("nav.signOut")}
                >
                  <LogOut className="w-4 h-4 text-white/80 group-hover:text-white" />
                </button>
              </>
            ) : (
              <Link
                href="/login"
                className="bg-white/15 hover:bg-white/25 text-white px-3 py-1 rounded-md text-xs font-semibold transition-colors"
              >
                {t("nav.signIn")}
              </Link>
            )}

            <button
              type="button"
              onClick={toggleLanguage}
              className="ml-1 flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white transition-all text-xs font-semibold"
              title={isBn ? "ভাষা পরিবর্তন করুন" : "Switch language"}
              aria-label={isBn ? "ভাষা পরিবর্তন করুন" : "Switch language"}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{isBn ? "English" : "বাংলা"}</span>
            </button>
          </div>

          {/* Mobile (< 768px): Visible Language Toggle + Single Hamburger Menu */}
          <div className="flex md:hidden items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleLanguage}
              className="flex items-center gap-1 min-h-[44px] px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold"
              aria-label={isBn ? "ভাষা পরিবর্তন করুন" : "Switch language"}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{isBn ? "English" : "বাংলা"}</span>
            </button>

            <button
              ref={hamburgerRef}
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              aria-label={isBn ? "মেনু খুলুন" : "Open menu"}
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg hover:bg-white/10 text-white"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Navigation & Actions Drawer (role="dialog", 100dvh, focus trap, safe-area) */}
      {mobileMenuOpen && (
        <div
          className="md:hidden fixed inset-0 z-[100] flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={isBn ? "নেভিগেশন এবং অ্যাকশন মেনু" : "Navigation and actions menu"}
          id="mobile-nav-drawer"
        >
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-slate-950/60 transition-opacity motion-reduce:transition-none"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />

          {/* Drawer Panel */}
          <div
            ref={drawerRef}
            className="relative z-10 w-[85vw] max-w-sm h-[100dvh] bg-navy-header-dark text-white shadow-2xl flex flex-col justify-between pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] overflow-y-auto transition-transform motion-reduce:transition-none"
          >
            <div>
              {/* Drawer Header */}
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
                <span className="text-sm font-bold tracking-tight truncate">
                  {t("app.title")}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label={isBn ? "মেনু বন্ধ করুন" : "Close menu"}
                  className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg hover:bg-white/10 text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Navigation Links */}
              <nav aria-label={isBn ? "প্রধান নেভিগেশন" : "Primary navigation"} className="px-3 py-3 space-y-1">
                <MobileNavLink
                  href="/dashboard"
                  icon={<LayoutDashboard className="w-4 h-4" />}
                  label={t("nav.dashboard")}
                  active={pathname === "/dashboard"}
                  onClick={() => setMobileMenuOpen(false)}
                />
                <MobileNavLink
                  href="/bulletin"
                  icon={<FileBarChart className="w-4 h-4" />}
                  label={t("nav.bulletin")}
                  active={pathname === "/bulletin"}
                  onClick={() => setMobileMenuOpen(false)}
                />
                {session && canSubmit && (
                  <MobileNavLink
                    href="/report"
                    icon={<ClipboardList className="w-4 h-4" />}
                    label={t("nav.report")}
                    active={pathname === "/report"}
                    onClick={() => setMobileMenuOpen(false)}
                  />
                )}
                {session && canViewReports && (
                  <MobileNavLink
                    href="/my-reports"
                    icon={<FileText className="w-4 h-4" />}
                    label={t("nav.myReports")}
                    active={pathname === "/my-reports"}
                    onClick={() => setMobileMenuOpen(false)}
                  />
                )}
                {session && canViewAdmin && (
                  <MobileNavLink
                    href={session?.user?.role === "VIEWER" ? "/admin/submissions" : "/admin"}
                    icon={<Settings className="w-4 h-4" />}
                    label={t("nav.admin")}
                    active={pathname?.startsWith("/admin")}
                    onClick={() => setMobileMenuOpen(false)}
                  />
                )}
              </nav>

              {/* Dashboard Actions & Status (when on /dashboard) */}
              {isDashboard && actions && (
                <div className="px-4 py-3 border-t border-white/10 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white/75">
                      {isBn ? "প্রতিবেদন অবস্থা" : "Report Status"}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold ${
                        actions.publicationStatus === "VERIFIED"
                          ? "bg-emerald-500/20 text-emerald-100 border border-emerald-400/30"
                          : "bg-amber-500/20 text-amber-100 border border-amber-400/30"
                      }`}
                    >
                      {actions.publicationStatus === "VERIFIED" ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-amber-300" />
                      )}
                      {actions.publicationStatus === "VERIFIED"
                        ? isBn
                          ? "যাচাইকৃত"
                          : "Verified"
                        : isBn
                          ? "অপেক্ষমাণ"
                          : "Pending"}
                    </span>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    {actions.onExportExcel && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          actions.onExportExcel?.();
                        }}
                        className="w-full flex items-center gap-2.5 min-h-[44px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold"
                      >
                        <Download className="w-4 h-4 shrink-0" />
                        <span>{isBn ? "এক্সপোর্ট" : "Export"}</span>
                      </button>
                    )}
                    {actions.onExportPDF && (
                      <button
                        type="button"
                        disabled={actions.exporting}
                        onClick={() => {
                          setMobileMenuOpen(false);
                          actions.onExportPDF?.();
                        }}
                        className="w-full flex items-center gap-2.5 min-h-[44px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-white text-sm font-medium disabled:opacity-50"
                      >
                        <Printer className="w-4 h-4 shrink-0" />
                        <span>{isBn ? "প্রিন্ট" : "Print"}</span>
                      </button>
                    )}
                    {actions.onRefresh && (
                      <button
                        type="button"
                        disabled={actions.loading}
                        onClick={() => {
                          setMobileMenuOpen(false);
                          actions.onRefresh?.();
                        }}
                        className="w-full flex items-center gap-2.5 min-h-[44px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-white text-sm font-medium disabled:opacity-50"
                      >
                        <RefreshCw className={`w-4 h-4 shrink-0 ${actions.loading ? "animate-spin" : ""}`} />
                        <span>{isBn ? "রিফ্রেশ" : "Refresh"}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile & Auth Footer */}
            <div className="px-4 py-3 border-t border-white/10 bg-black/15">
              {session ? (
                <div className="space-y-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">
                      {session.user?.name || session.user?.email || ""}
                    </p>
                    {session.user?.facilityName && (
                      <p className="text-xs text-white/75 truncate">
                        {session.user.facilityName}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      signOut({ callbackUrl: `${window.location.origin}/login` });
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-lg bg-white/10 hover:bg-white/20 text-sm font-semibold text-white"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>{t("nav.signOut")}</span>
                  </button>
                </div>
              ) : (
                <Link
                  href="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-center w-full min-h-[44px] bg-white text-navy-header px-4 rounded-lg text-sm font-bold"
                >
                  {t("nav.signIn")}
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

    </header>
  );
}

function NavLink({
  href,
  icon,
  label,
  active,
}: {
  href: string;
  icon: React.ReactNode;
  label: string;
  active?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-all text-xs font-medium ${
        active
          ? "bg-white/15 text-white font-semibold"
          : "text-white/80 hover:bg-white/10 hover:text-white"
      }`}
    >
      {icon}
      <span className="hidden lg:inline">{label}</span>
    </Link>
  );
}

function MobileNavLink({
  href,
  icon,
  label,
  active,
  onClick,
}: {
  href: string;
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={`flex items-center gap-3 min-h-[44px] px-3 rounded-lg text-sm font-medium ${
        active ? "bg-white/15 text-white font-semibold" : "text-white/90 hover:bg-white/10 hover:text-white"
      }`}
    >
      {icon}
      <span>{label}</span>
    </Link>
  );
}
