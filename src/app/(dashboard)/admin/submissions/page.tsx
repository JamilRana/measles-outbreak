"use client";

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  BarChart3,
  Calendar,
  MapPin,
  Download,
  X,
  ChevronDown,
  Filter,
  Search,
  Check,
  Edit2,
  Trash2,
  Globe,
  Building2,
  FileSpreadsheet,
  FileText,
  RefreshCcw,
  Activity,
  Layers,
  AlertCircle,
  Eye,
  Plus,
  TrendingUp,
  History,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ShieldAlert,
  Circle,
  ShieldCheck,
  Skull,
  ChevronUp
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { DIVISIONS, DISTRICTS_BY_DIVISION } from '@/lib/constants';
import { format, eachDayOfInterval, isSameDay } from 'date-fns';
import { useTranslation } from 'react-i18next';
import Link from 'next/link';
import Breadcrumbs from '@/components/Breadcrumbs';
import { useSession } from 'next-auth/react';
import { hasPermission } from '@/lib/rbac';
import AdminOutbreakSelector from '@/components/AdminOutbreakSelector';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import ScrollToTop from '@/components/ScrollToTop';

interface UserData {
  id: string;
  facilityId: string;
  facilityName: string;
  division: string;
  district: string;
  email: string;
  phone: string;
  role: string;
}

interface Report {
  id: string;
  facilityId: string;
  reportingDate: string;
  published: boolean;
  dataSnapshot?: any;
  facility?: {
    facilityName: string;
    division: string;
    district: string;
  };
  outbreak?: {
    id: string;
    name: string;
  };
  [key: string]: any;
}

interface FormField {
  id: string;
  label: string;
  labelBn?: string;
  fieldKey: string;
  fieldType: string;
  isCoreField: boolean;
}

const CustomMultiSelect = ({
  label,
  options,
  selected,
  onChange,
  icon: Icon,
  placeholder = "Select options..."
}: any) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const toggleOption = (option: string) => {
    if (selected.includes(option)) {
      onChange(selected.filter((item: string) => item !== option));
    } else {
      onChange([...selected, option]);
    }
  };

  return (
    <div className="space-y-2" ref={containerRef}>
      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2 px-1">
        {Icon && <Icon className="w-3 h-3" />}
        {label}
      </label>
      <div className="relative">
        <button
          onClick={() => setIsOpen(!isOpen)}
          className={`w-full flex items-center justify-between gap-2 px-4 py-3 bg-slate-50 border rounded-2xl text-xs transition-all ${isOpen ? 'border-indigo-500 ring-4 ring-indigo-500/10' : 'border-slate-200 hover:border-slate-300'
            }`}
        >
          <span className={`block truncate ${selected.length ? 'text-slate-800 font-bold' : 'text-slate-400 font-medium'}`}>
            {selected.length === 0 ? placeholder : `${selected.length} Selected`}
          </span>
          <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </button>

        <AnimatePresence>
          {isOpen && (
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.95 }}
              className="absolute z-[60] w-full mt-2 bg-white border border-slate-200 rounded-2xl shadow-2xl p-2 max-h-[300px] overflow-y-auto custom-scrollbar"
            >
              <div className="space-y-1">
                {options.map((option: string) => (
                  <button
                    key={option}
                    onClick={() => toggleOption(option)}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs transition-colors ${selected.includes(option)
                      ? 'bg-indigo-50 text-indigo-700 font-bold'
                      : 'text-slate-600 hover:bg-slate-50'
                      }`}
                  >
                    {option}
                    {selected.includes(option) && <Check className="w-4 h-4 text-indigo-600" />}
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

export default function UnifiedReportingHub() {
  const { t, i18n } = useTranslation();
  const { data: session } = useSession();
  const role = session?.user?.role || "";
  const canManage = hasPermission(role, 'data:manage') || role === 'ADMIN' || role === 'EDITOR';
  const canView = hasPermission(role, 'admin:view');

  if (role && !canView) {
    return (
      <div className="p-8 text-center min-h-[400px] flex flex-col items-center justify-center">
        <AlertCircle className="w-16 h-16 text-rose-500 mb-4" />
        <h1 className="text-2xl font-black text-slate-800">Access Denied</h1>
        <p className="text-slate-500 mt-2 font-medium">You need administrative privileges to access this page.</p>
      </div>
    );
  }

  // App State
  const [viewMode, setViewMode] = useState<'STATUS' | 'LOGS' | 'GAPS'>('STATUS');
  const [selectedOutbreakId, setSelectedOutbreakId] = useState("");
  const [facilities, setFacilities] = useState<UserData[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [pagination, setPagination] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [dynamicFields, setDynamicFields] = useState<FormField[]>([]);
  const [metricFilter, setMetricFilter] = useState<'all' | 'suspectedDeath' | 'confirmedDeath'>('all');
  const [selectedReportForView, setSelectedReportForView] = useState<Report | null>(null);
  const [entryModal, setEntryModal] = useState<{ isOpen: boolean; mode: 'CREATE' | 'EDIT'; item: any; outbreakId: string }>({
    isOpen: false,
    mode: 'CREATE',
    item: null,
    outbreakId: ''
  });
  const [exporting, setExporting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [startX, setStartX] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [isHeaderCollapsed, setIsHeaderCollapsed] = useState(false);
  const [summaryData, setSummaryData] = useState<any>(null);

  // Mouse drag scrolling logic
  const handleMouseDown = (e: React.MouseEvent) => {
    if (!tableContainerRef.current) return;
    setIsDragging(true);
    setStartX(e.pageX - tableContainerRef.current.offsetLeft);
    setScrollLeft(tableContainerRef.current.scrollLeft);
  };

  const handleMouseLeave = () => {
    setIsDragging(false);
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || !tableContainerRef.current) return;
    e.preventDefault();
    const x = e.pageX - tableContainerRef.current.offsetLeft;
    const walk = (x - startX) * 2; // Scroll speed
    tableContainerRef.current.scrollLeft = scrollLeft - walk;
  };

  // Filters
  const [selectedDate, setSelectedDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [dateRange, setDateRange] = useState({
    from: format(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), 'yyyy-MM-dd'),
    to: format(new Date(), 'yyyy-MM-dd')
  });
  const [selectedDivisions, setSelectedDivisions] = useState<string[]>([]);
  const [selectedDistricts, setSelectedDistricts] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'submitted' | 'missing'>('all');

  useEffect(() => {
    const handler = setTimeout(() => setDebouncedSearch(searchQuery), 400);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  // Separate Pagination for Status/Gaps vs Logs
  const [statusPage, setStatusPage] = useState(1);
  const [page, setPage] = useState(1);
  const [limit] = useState(25);

  useEffect(() => {
    fetchBaseData();
  }, []);

  useEffect(() => {
    // Reset page on filter change
    setPage(1);
    setStatusPage(1);
  }, [selectedDate, dateRange, selectedOutbreakId, viewMode, selectedDivisions, selectedDistricts, debouncedSearch, statusFilter]);

  useEffect(() => {
    fetchReports();
  }, [selectedDate, dateRange, selectedOutbreakId, viewMode, page, selectedDivisions, selectedDistricts, debouncedSearch, metricFilter]);

  useEffect(() => {
    let isCancelled = false;
    if (selectedOutbreakId) {
      // Fetch all fields for the selected outbreak
      fetch(`/api/public/fields?outbreakId=${selectedOutbreakId}`)
        .then(res => res.json())
        .then(data => {
          if (!isCancelled && Array.isArray(data)) {
            // Sort by sortOrder to ensure consistent column ordering
            const sortedFields = [...data].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
            setDynamicFields(sortedFields);
          }
        })
        .catch(err => console.error("Failed to fetch dynamic fields", err));
    } else {
      setDynamicFields([]);
    }
    return () => { isCancelled = true; };
  }, [selectedOutbreakId]);

  const fetchBaseData = async () => {
    try {
      const res = await fetch('/api/facilities?includeMigrated=true');
      const data = await res.json();
      if (Array.isArray(data)) {
        // Keep all AGGREGATE facilities, and 1 primary facility per INDIVIDUAL_API district (preferring Civil Surgeon Office)
        const primaryApiByDistrict = new Map<string, any>();
        const aggregateFacilities: any[] = [];
        for (const f of data) {
          if (f.reportingSource === 'INDIVIDUAL_API') {
            const existing = primaryApiByDistrict.get(f.district);
            if (!existing || String(f.facilityName || '').toLowerCase().includes('civil surgeon')) {
              primaryApiByDistrict.set(f.district, f);
            }
          } else {
            aggregateFacilities.push(f);
          }
        }
        const combined = [...aggregateFacilities, ...Array.from(primaryApiByDistrict.values())].sort(
          (a, b) => String(a.facilityName).localeCompare(String(b.facilityName))
        );
        setFacilities(combined.map((f: any) => ({
          id: f.id,
          facilityId: f.id,
          facilityName: f.facilityName,
          division: f.division,
          district: f.district,
          email: f.email || (f.reportingSource === 'INDIVIDUAL_API' ? 'Individual API Sync' : 'N/A'),
          phone: f.phone || 'N/A',
          role: 'FACILITY'
        })));
      }
    } catch (err) {
      console.error("Failed to fetch facilities", err);
    }
  };

  const fetchReports = async () => {
    setLoading(true);
    try {
      const isStatusMode = viewMode === 'STATUS';
      const queryParams = new URLSearchParams({
        page: (isStatusMode || viewMode === 'GAPS') ? '1' : page.toString(),
        limit: (isStatusMode || viewMode === 'GAPS') ? '2000' : limit.toString(),
        ...(viewMode === 'LOGS' && metricFilter !== 'all' && { metric: metricFilter })
      });

      if (viewMode === 'STATUS') {
        queryParams.append('date', selectedDate);
      } else if (viewMode === 'LOGS' || viewMode === 'GAPS') {
        queryParams.append('from', dateRange.from);
        queryParams.append('to', dateRange.to);
      }

      if (selectedOutbreakId) queryParams.append('outbreakId', selectedOutbreakId);
      if (selectedDivisions.length > 0) queryParams.append('divisions', selectedDivisions.join(','));
      if (selectedDistricts.length > 0) queryParams.append('districts', selectedDistricts.join(','));
      if (debouncedSearch) queryParams.append('q', debouncedSearch);

      const res = await fetch(`/api/reports?${queryParams.toString()}`);
      const data = await res.json();

      if (data.reports) {
        setReports(data.reports);
        setPagination(data.pagination);

        // Fetch summary for accurate KPIs in LOGS mode
        if (viewMode === 'LOGS') {
          const summaryParams = new URLSearchParams({
            outbreakId: selectedOutbreakId,
            from: dateRange.from,
            to: dateRange.to,
            divisions: selectedDivisions.join(','),
            districts: selectedDistricts.join(',')
          });
          fetch(`/api/reports/summary?${summaryParams.toString()}`)
            .then(res => res.json())
            .then(sData => setSummaryData(sData.totals))
            .catch(err => console.error("Summary fetch error", err));
        }
      }
    } catch (err) {
      console.error("Failed to fetch reports", err);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteReport = async (reportId: string) => {
    if (!confirm("Are you sure you want to permanently delete this report? This action cannot be undone.")) return;
    try {
      const res = await fetch(`/api/reports/${reportId}`, { method: 'DELETE' });
      if (res.ok) {
        fetchReports();
      } else {
        const error = await res.json();
        alert(error.error || "Failed to delete report");
      }
    } catch (e) {
      alert("Network error");
    }
  };

  // Logic for Status View (Who submitted today?)
  const reportMap = useMemo(() => {
    const map = new Map<string, Report>();
    reports.forEach(r => {
      // In STATUS mode, the reports fetched are for the specific selectedDate
      if (viewMode === 'STATUS') map.set(r.facilityId, r);
    });
    return map;
  }, [reports, viewMode]);

  const filteredFacilities = useMemo(() => {
    let list = [...facilities];

    if (selectedDivisions.length > 0) list = list.filter(f => selectedDivisions.includes(f.division));
    if (selectedDistricts.length > 0) list = list.filter(f => selectedDistricts.includes(f.district));
    if (debouncedSearch) {
      const q = debouncedSearch.toLowerCase();
      list = list.filter(f => f.facilityName.toLowerCase().includes(q) || f.district.toLowerCase().includes(q));
    }

    if (viewMode === 'STATUS') {
      if (statusFilter === 'submitted') list = list.filter(f => reportMap.has(f.id));
      if (statusFilter === 'missing') list = list.filter(f => !reportMap.has(f.id));

      if (metricFilter === 'suspectedDeath') {
        list = list.filter(f => {
          const r = reportMap.get(f.id);
          return r && (Number(r.suspectedDeath24h || 0) > 0 || Number(r.dataSnapshot?.suspectedDeath24h || 0) > 0);
        });
      }
      if (metricFilter === 'confirmedDeath') {
        list = list.filter(f => {
          const r = reportMap.get(f.id);
          return r && (Number(r.confirmedDeath24h || 0) > 0 || Number(r.dataSnapshot?.confirmedDeath24h || 0) > 0);
        });
      }
    }

    return list;
  }, [facilities, viewMode, selectedDivisions, selectedDistricts, searchQuery, statusFilter, reportMap, metricFilter]);

  const stats = useMemo(() => {
    const total = facilities.length;
    const submittedOnDate = facilities.filter(f => reportMap.has(f.id)).length;

    if (viewMode === 'LOGS' && summaryData) {
      return {
        totalFacilities: total,
        submittedToday: submittedOnDate,
        missingToday: total - submittedOnDate,
        rateToday: total > 0 ? Math.round((submittedOnDate / total) * 100) : 0,
        periodSuspected: summaryData.suspected24h || 0,
        periodConfirmed: summaryData.confirmed24h || 0,
        periodSuspectedDeaths: summaryData.suspectedDeath24h || 0,
        periodConfirmedDeaths: summaryData.confirmedDeath24h || 0,
        periodAdmitted: summaryData.admitted24h || 0,
        periodDischarged: summaryData.discharged24h || 0,
        verifiedCount: summaryData.reportCount || 0
      };
    }

    let totalSuspected = 0, totalConfirmed = 0;
    let totalSuspectedDeaths = 0, totalConfirmedDeaths = 0;
    let totalAdmitted = 0, totalDischarged = 0;

    reports.forEach(r => {
      totalSuspected += Number(r.suspected24h || 0);
      totalConfirmed += Number(r.confirmed24h || 0);
      totalSuspectedDeaths += Number(r.suspectedDeath24h || 0);
      totalConfirmedDeaths += Number(r.confirmedDeath24h || 0);
      totalAdmitted += Number(r.admitted24h || 0);
      totalDischarged += Number(r.discharged24h || 0);
    });

    const verifiedCount = reports.filter(r => r.published).length;

    return {
      totalFacilities: total,
      submittedToday: submittedOnDate,
      missingToday: total - submittedOnDate,
      rateToday: total > 0 ? Math.round((submittedOnDate / total) * 100) : 0,
      periodSuspected: totalSuspected,
      periodConfirmed: totalConfirmed,
      periodSuspectedDeaths: totalSuspectedDeaths,
      periodConfirmedDeaths: totalConfirmedDeaths,
      periodAdmitted: totalAdmitted,
      periodDischarged: totalDischarged,
      verifiedCount
    };
  }, [facilities, reportMap, reports, viewMode, summaryData]);

  const paginatedStatusData = useMemo(() => {
    const startIndex = (statusPage - 1) * limit;
    return filteredFacilities.slice(startIndex, startIndex + limit);
  }, [filteredFacilities, statusPage, limit]);

  const gapAnalysis = useMemo(() => {
    if (viewMode !== 'GAPS' || !filteredFacilities.length) return [];

    const start = new Date(dateRange.from);
    const end = new Date(dateRange.to);
    const intervals = eachDayOfInterval({ start, end });
    const totalDays = intervals.length;

    return filteredFacilities.map(f => {
      const facilityReports = reports.filter(r => r.facilityId === f.id);
      const reportedDates = facilityReports.map(r => format(new Date(r.reportingDate), 'yyyy-MM-dd'));
      const missingDates = intervals
        .filter(day => !reportedDates.includes(format(day, 'yyyy-MM-dd')))
        .map(day => day);

      const rate = Math.round((facilityReports.length / totalDays) * 100);
      return {
        ...f,
        reportsCount: facilityReports.length,
        missingCount: missingDates.length,
        missingDates,
        rate
      };
    }).filter(f => f.missingCount > 0)
      .sort((a, b) => b.missingCount - a.missingCount);
  }, [viewMode, filteredFacilities, reports, dateRange]);

  const resetFilters = () => {
    setSelectedDivisions([]);
    setSelectedDistricts([]);
    setSearchQuery('');
    setStatusFilter('all');
    setMetricFilter('all');
    // Keeping selectedOutbreakId to preserve dynamic columns
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      let dataToExport = [];

      if (viewMode === 'LOGS' || viewMode === 'GAPS') {
        // Fetch ALL data for logs/gaps
        const queryParams = new URLSearchParams({
          page: '1',
          limit: '5000', // Safe high limit for export
          from: dateRange.from,
          to: dateRange.to
        });
        if (selectedOutbreakId) queryParams.append('outbreakId', selectedOutbreakId);
        if (selectedDivisions.length > 0) queryParams.append('divisions', selectedDivisions.join(','));
        if (selectedDistricts.length > 0) queryParams.append('districts', selectedDistricts.join(','));

        const res = await fetch(`/api/reports?${queryParams.toString()}`);
        const data = await res.json();
        dataToExport = data.reports || [];
      } else {
        // Status mode uses all filtered facilities
        dataToExport = filteredFacilities;
      }

      const worksheetData = dataToExport.map((item: any) => {
        const isReportMode = viewMode === 'LOGS' || viewMode === 'GAPS';
        const facility = isReportMode ? item.facility : item;
        const report = isReportMode ? item : reportMap.get(item.id);
        const displayDate = isReportMode ? item.reportingDate : selectedDate;

        let resolvedEmail = report?.user?.email || facility?.email || '';
        if (resolvedEmail === 'N/A') resolvedEmail = '';

        const row: any = {
          'Division': facility?.division || '',
          'District': facility?.district || '',
          'Facility Name': facility?.facilityName || '',
          'Email': resolvedEmail,
          'Reporting Date': displayDate ? format(new Date(displayDate), 'yyyy-MM-dd') : '',
        };

        // If no dynamic fields (e.g. no outbreak selected), use default columns
        if (dynamicFields.length === 0) {
          row['Suspected Cases'] = report?.suspected24h || 0;
          row['Confirmed Cases'] = report?.confirmed24h || 0;
          row['Suspected Deaths'] = report?.suspectedDeath24h || 0;
          row['Confirmed Deaths'] = report?.confirmedDeath24h || 0;
          row['Admissions'] = report?.admitted24h || 0;
          row['Discharges'] = report?.discharged24h || 0;
        }

        dynamicFields.forEach(field => {
          const source = isReportMode ? item : report;
          row[field.label] = (source as any)?.[field.fieldKey] ?? source?.dataSnapshot?.[field.fieldKey] ?? 0;
        });

        return row;
      });

      const writeXlsxFile = (await import('write-excel-file/browser')).default;
      const headers = worksheetData.length > 0 ? Object.keys(worksheetData[0]) : [];
      const sheetData =
        worksheetData.length > 0
          ? [
              headers.map((h) => ({ value: h, fontWeight: 'bold' as const })),
              ...worksheetData.map((row: Record<string, unknown>) =>
                headers.map((h) => {
                  const val = row[h];
                  return {
                    value:
                      typeof val === 'number' ||
                      typeof val === 'boolean' ||
                      val instanceof Date
                        ? val
                        : val == null
                        ? ''
                        : String(val),
                  };
                })
              ),
            ]
          : [];
      await writeXlsxFile(sheetData, { sheet: "Reports" }).toFile(
        `DGHS_Reports_${viewMode}_${format(new Date(), 'yyyyMMdd_HHmm')}.xlsx`
      );
    } catch (err) {
      alert("Failed to export: " + (err as any).message);
    } finally {
      setExporting(false);
    }
  };

  const handleExportPDF = async () => {
    setExporting(true);
    try {
      let dataToExport = [];
      if (viewMode === 'LOGS' || viewMode === 'GAPS') {
        const queryParams = new URLSearchParams({ page: '1', limit: '200' }); // PDF can't handle too many rows well
        if (selectedOutbreakId) queryParams.append('outbreakId', selectedOutbreakId);
        const res = await fetch(`/api/reports?${queryParams.toString()}`);
        const data = await res.json();
        dataToExport = data.reports || [];
      } else {
        dataToExport = filteredFacilities.slice(0, 500); // Limit for PDF stability
      }

      const doc = new jsPDF();
      doc.setFontSize(18);
      doc.text(`DGHS Reporting Hub - ${viewMode} Report`, 14, 22);
      doc.setFontSize(11);
      doc.text(`Generated on: ${format(new Date(), 'dd MMM yyyy HH:mm')}`, 14, 30);

      const headers = ['Facility', 'Location', 'Date', 'Status'];
      if (dynamicFields.length > 0) {
        dynamicFields.forEach(f => headers.push(f.label));
      } else {
        headers.push('Suspected', 'Confirmed');
      }

      const body = dataToExport.map((item: any) => {
        const isReportMode = viewMode === 'LOGS' || viewMode === 'GAPS';
        const facility = isReportMode ? item.facility : item;
        const report = isReportMode ? item : reportMap.get(item.id);
        const displayDate = isReportMode ? item.reportingDate : selectedDate;

        const base = [
          facility?.facilityName || 'N/A',
          `${facility?.district || ''}, ${facility?.division || ''}`,
          displayDate ? format(new Date(displayDate), 'dd MMM yyyy') : 'N/A',
          report ? 'Received' : 'Missing',
        ];

        if (dynamicFields.length > 0) {
          dynamicFields.forEach(field => {
            const source = isReportMode ? item : report;
            const val = (source as any)?.[field.fieldKey] ?? source?.dataSnapshot?.[field.fieldKey] ?? 0;
            base.push(val);
          });
        } else {
          base.push(report?.suspected24h || 0, report?.confirmed24h || 0);
        }

        return base;
      });

      autoTable(doc, {
        startY: 35,
        head: [headers],
        body: body,
        theme: 'grid',
        headStyles: { fillColor: '#F8FAFC' as any, textColor: [100, 116, 139], fontStyle: 'bold' },
        styles: { fontSize: 8 }
      });

      doc.save(`DGHS_Reports_${viewMode}_${format(new Date(), 'yyyyMMdd')}.pdf`);
    } catch (err) {
      alert("Failed to export: " + (err as any).message);
    } finally {
      setExporting(false);
    }
  };

  const handleSyncRedis = async () => {
    if (!confirm("This will clear the global cache and force a re-fetch from the database for all users. Continue?")) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/admin/redis/sync', { method: 'POST' });
      if (res.ok) {
        alert("Redis cache synchronized successfully");
        fetchReports();
      } else {
        const error = await res.json();
        alert(error.error || "Sync failed");
      }
    } catch (e) {
      alert("Network error during sync");
    } finally {
      setSyncing(false);
    }
  };

  const [indSyncing, setIndSyncing] = useState(false);
  const [indSyncMsg, setIndSyncMsg] = useState("");
  const [indSyncErr, setIndSyncErr] = useState("");
  const [migratedCount, setMigratedCount] = useState<number | null>(null);
  const [lastIndSyncedAt, setLastIndSyncedAt] = useState<string | null>(null);

  const fetchIndSyncStatus = async () => {
    try {
      const res = await fetch(`/api/admin/sync-individual?outbreakId=${encodeURIComponent(selectedOutbreakId)}`);
      if (res.ok) {
        const data = await res.json();
        setMigratedCount(data.migratedDistricts?.filter((m: any) => m.isActive).length ?? 0);
        setLastIndSyncedAt(data.lastSyncedAt || null);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    fetchIndSyncStatus();
  }, [selectedOutbreakId]);

  const handleIndManualSync = async () => {
    setIndSyncing(true);
    setIndSyncErr("");
    setIndSyncMsg("");
    try {
      const res = await fetch("/api/admin/sync-individual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outbreakId: selectedOutbreakId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIndSyncErr(data.error || "Sync failed");
      } else {
        setIndSyncMsg(`Synced ${data.districtsSynced} migrated districts for ${data.reportDate}`);
        fetchIndSyncStatus();
        fetchReports();
      }
    } catch {
      setIndSyncErr("Network error while syncing Individual Surveillance API");
    } finally {
      setIndSyncing(false);
    }
  };

  const currentDistricts = useMemo(() => {
    if (selectedDivisions.length === 0) return Object.values(DISTRICTS_BY_DIVISION).flat().sort();
    return selectedDivisions.flatMap(div => DISTRICTS_BY_DIVISION[div] || []).sort();
  }, [selectedDivisions]);

  return (
    <div className="p-4 md:p-8 max-w-[1600px] mx-auto space-y-8 pb-32 bg-slate-50/50 min-h-screen">
      <Breadcrumbs />

      {/* Individual Surveillance API Sync Bar */}
      <div className="bg-white rounded-xl border border-indigo-200 shadow-xs px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <RefreshCcw className="w-4 h-4 text-indigo-600" />
              Individual Surveillance API Sync
            </h2>
            {migratedCount !== null && (
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200">
                {migratedCount} active location mappings
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600">
            Automated sync runs 08:00 AM – cutoff time from <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">surveillance.dghs.gov.bd</code>.
            {lastIndSyncedAt && (
              <> Last synced: <span className="font-semibold text-slate-800">{new Date(lastIndSyncedAt).toLocaleString()}</span></>
            )}
          </p>
          {indSyncMsg && <p className="text-xs font-semibold text-emerald-700">{indSyncMsg}</p>}
          {indSyncErr && <p className="text-xs font-semibold text-rose-700">{indSyncErr}</p>}
        </div>
        <button
          type="button"
          onClick={handleIndManualSync}
          disabled={indSyncing}
          className="bg-indigo-700 hover:bg-indigo-800 text-white font-semibold text-xs py-2.5 px-4 rounded-lg flex items-center justify-center gap-2 transition-colors disabled:opacity-50 shrink-0"
        >
          <RefreshCcw className={`w-4 h-4 ${indSyncing ? "animate-spin" : ""}`} />
          {indSyncing ? "Syncing..." : "Sync Individual Data Now"}
        </button>
      </div>

      {/* Dynamic Hero Header */}
      {/* <div className="relative group overflow-hidden bg-white p-10 rounded-xl border border-slate-200 shadow-sm">
        <div className="absolute top-0 right-0 p-10 opacity-[0.03] scale-150 rotate-12 transition-transform group-hover:scale-110">
          <Layers className="w-64 h-64" />
        </div>
        
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-10 relative ">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
               <div className="flex bg-indigo-50 p-1.5 rounded-2xl border border-indigo-100">
                  <button 
                    onClick={() => setViewMode('STATUS')}
                    className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${viewMode === 'STATUS' ? 'bg-indigo-600 text-white shadow-lg' : 'text-indigo-400 hover:text-indigo-600'}`}
                  >
                    Reporting Hub
                  </button>
                  <button 
                    onClick={() => setViewMode('LOGS')}
                    className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${viewMode === 'LOGS' ? 'bg-indigo-600 text-white shadow-lg' : 'text-indigo-400 hover:text-indigo-600'}`}
                  >
                    Submission Logs
                  </button>
                  <button 
                    onClick={() => setViewMode('GAPS')}
                    className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${viewMode === 'GAPS' ? 'bg-indigo-600 text-white shadow-lg' : 'text-indigo-400 hover:text-indigo-600'}`}
                  >
                    Gap Analysis
                  </button>
               </div>
            <div className="w-72">
              <AdminOutbreakSelector onSelect={setSelectedOutbreakId} defaultValue={selectedOutbreakId} />
            </div>
            
            <div className="flex flex-col gap-1.5">
               <div className="flex bg-slate-50 p-1 rounded-2xl border border-slate-200">
                 {viewMode === 'STATUS' ? (
                   <input 
                    type="date" 
                    value={selectedDate} 
                    onChange={(e) => setSelectedDate(e.target.value)} 
                    className="bg-transparent border-none text-xs font-black text-slate-700 focus:ring-0 px-4 py-2 cursor-pointer"
                   />
                 ) : (
                   <div className="flex items-center gap-2">
                      <input 
                        type="date" 
                        value={dateRange.from} 
                        onChange={(e) => setDateRange(prev => ({ ...prev, from: e.target.value }))} 
                        className="bg-transparent border-none text-[10px] font-black text-slate-600 focus:ring-0 px-3 py-2 cursor-pointer"
                      />
                      <span className="text-slate-300">/</span>
                      <input 
                        type="date" 
                        value={dateRange.to} 
                        onChange={(e) => setDateRange(prev => ({ ...prev, to: e.target.value }))} 
                        className="bg-transparent border-none text-[10px] font-black text-slate-600 focus:ring-0 px-3 py-2 cursor-pointer"
                      />
                   </div>
                 )}
               </div>
          </div>
            </div>

          </div>
        </div>
      </div>

       KPI Section 
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-6">
         {[
           { label: viewMode === 'STATUS' ? 'Targeted Units' : 'Total Submissions', value: viewMode === 'STATUS' ? filteredFacilities.length : (pagination?.total || 0), icon: Building2, color: 'indigo' },
           { label: viewMode === 'STATUS' ? 'Compliance' : 'Suspected Cases', value: viewMode === 'STATUS' ? `${stats.rateToday}%` : stats.periodSuspected, icon: viewMode === 'STATUS' ? Check : Activity, color: 'emerald' },
           { label: viewMode === 'STATUS' ? 'Unreported' : 'Confirmed Cases', value: viewMode === 'STATUS' ? (filteredFacilities.length - (viewMode === 'STATUS' ? stats.submittedToday : 0)) : stats.periodConfirmed, icon: viewMode === 'STATUS' ? AlertCircle : TrendingUp, color: 'rose' },
            { label: 'Suspected Deaths', value: stats.periodSuspectedDeaths, icon: ShieldAlert, color: 'rose', key: 'suspectedDeath' },
            { label: 'Confirmed Deaths', value: stats.periodConfirmedDeaths, icon: ShieldAlert, color: 'rose', key: 'confirmedDeath' },
            { label: 'Publication Scope', value: `${stats.verifiedCount} Verified`, icon: Globe, color: 'indigo' }
          ].map((stat, i) => (
             <div 
               key={i} 
               onClick={() => {
                 if (stat.key) {
                   setMetricFilter(prev => prev === stat.key ? 'all' : stat.key as any);
                 }
               }}
               className={`bg-white p-7 rounded-xl border transition-all relative group cursor-pointer ${
                 stat.key && metricFilter === stat.key ? 'ring-4 ring-indigo-500/20 border-indigo-500 shadow-lg' : 'border-slate-200 shadow-sm hover:shadow-md'
               }`}
             >
               <div className="absolute top-0 right-0 p-6 opacity-[0.03] text-slate-900 group-hover:scale-110 transition-transform">
                 <stat.icon className="w-16 h-16" />
               </div>
               <div className="flex items-center gap-3 mb-4">
                  <div className={`p-2 rounded-xl ${stat.key && metricFilter === stat.key ? 'bg-indigo-100' : 'bg-slate-50'}`}>
                    <stat.icon className={`w-4 h-4 ${stat.key && metricFilter === stat.key ? 'text-indigo-600' : 'text-slate-500'}`} />
                  </div>
                  <span className={`text-[10px] font-black uppercase tracking-widest leading-none ${stat.key && metricFilter === stat.key ? 'text-indigo-600' : 'text-slate-400'}`}>{stat.label}</span>
               </div>
               <div className={`text-3xl font-black tracking-tighter tabular-nums ${stat.key && metricFilter === stat.key ? 'text-indigo-600' : 'text-slate-900'}`}>{stat.value}</div>
            </div>
          ))}
       </div> */}
      <div className={`relative group overflow-hidden bg-white border-b border-slate-200 shadow-sm transition-all duration-500 ease-in-out ${isHeaderCollapsed ? 'p-4 rounded-b-3xl' : 'p-10 rounded-b-[2.5rem]'}`}>
        <div className="absolute top-0 right-0 p-10 opacity-[0.03] scale-150 rotate-12 transition-transform group-hover:scale-110 pointer-events-none">
          <Layers className="w-64 h-64" />
        </div>

        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-6 relative">
          <div className="flex flex-col md:flex-row items-center gap-6">
            <div className="flex bg-indigo-50 p-1 rounded-xl border border-indigo-100 shadow-inner">
              {(['STATUS', 'LOGS', 'GAPS'] as const).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setViewMode(mode)}
                  className={`px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${viewMode === mode ? 'bg-white text-indigo-600 shadow-sm ring-1 ring-indigo-200' : 'text-indigo-400 hover:text-indigo-600'}`}
                >
                  {mode === 'STATUS' ? 'Reporting Hub' : mode === 'LOGS' ? 'Submission Logs' : 'Gap Analysis'}
                </button>
              ))}
            </div>

            <div className="w-72">
              <AdminOutbreakSelector onSelect={setSelectedOutbreakId} defaultValue={selectedOutbreakId} />
            </div>

            <div className="flex bg-slate-50 p-1 rounded-xl border border-slate-200 shadow-inner">
              {viewMode === 'STATUS' ? (
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="bg-transparent border-none text-[11px] font-black text-slate-700 focus:ring-0 px-4 py-2 cursor-pointer"
                />
              ) : (
                <div className="flex items-center gap-1">
                  <input
                    type="date"
                    value={dateRange.from}
                    onChange={(e) => setDateRange(prev => ({ ...prev, from: e.target.value }))}
                    className="bg-transparent border-none text-[10px] font-black text-slate-600 focus:ring-0 px-3 py-2 cursor-pointer"
                  />
                  <span className="text-slate-300 text-xs">/</span>
                  <input
                    type="date"
                    value={dateRange.to}
                    onChange={(e) => setDateRange(prev => ({ ...prev, to: e.target.value }))}
                    className="bg-transparent border-none text-[10px] font-black text-slate-600 focus:ring-0 px-3 py-2 cursor-pointer"
                  />
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4">
            <button
              onClick={() => setIsHeaderCollapsed(!isHeaderCollapsed)}
              className="p-3 bg-slate-100 hover:bg-slate-200 rounded-xl text-slate-500 transition-colors"
              title={isHeaderCollapsed ? "Show Summary" : "Collapse Header"}
            >
              {isHeaderCollapsed ? <ChevronDown className="w-5 h-5" /> : <ChevronUp className="w-5 h-5" />}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {!isHeaderCollapsed && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="mt-10 overflow-hidden"
            >
              <div className="flex flex-wrap items-center gap-4 p-2 bg-slate-50/50 rounded-3xl border border-slate-100">
                {[
                  { label: viewMode === 'STATUS' ? 'Units' : 'Logs', value: viewMode === 'STATUS' ? filteredFacilities.length : (pagination?.total || 0), icon: Building2, color: 'text-slate-600', bg: 'bg-slate-100' },
                  { label: 'Suspected', value: stats.periodSuspected, icon: Activity, color: 'text-amber-600', bg: 'bg-amber-50' },
                  { label: 'Confirmed', value: stats.periodConfirmed, icon: TrendingUp, color: 'text-emerald-600', bg: 'bg-emerald-50' },
                  { label: 'Admitted', value: stats.periodAdmitted, icon: Building2, color: 'text-indigo-600', bg: 'bg-indigo-50' },
                  { label: 'Discharged', value: stats.periodDischarged, icon: CheckCircle2, color: 'text-teal-600', bg: 'bg-teal-50' },
                  { label: 'Suspected Deaths', value: stats.periodSuspectedDeaths, icon: Skull, color: 'text-rose-600', bg: 'bg-rose-50', key: 'suspectedDeath' },
                  { label: 'Confirmed Deaths', value: stats.periodConfirmedDeaths, icon: ShieldAlert, color: 'text-rose-700', bg: 'bg-rose-100', key: 'confirmedDeath' },
                ].map((stat, i) => (
                  <div
                    key={i}
                    onClick={() => {
                      if (stat.key) {
                        setMetricFilter(prev => prev === stat.key ? 'all' : stat.key as any);
                      }
                    }}
                    className={`flex items-center gap-3 px-6 py-3 bg-white rounded-2xl border transition-all cursor-pointer hover:shadow-md ${stat.key && metricFilter === stat.key ? 'ring-2 ring-indigo-500 border-indigo-500' : 'border-slate-100 shadow-sm'}`}
                  >
                    <div className={`p-2 rounded-lg ${stat.bg}`}>
                      <stat.icon className={`w-4 h-4 ${stat.color}`} />
                    </div>
                    <div className="flex flex-col">
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none mb-0.5">{stat.label}</span>
                      <span className="text-sm font-black text-slate-900 tracking-tight tabular-nums">{stat.value}</span>
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-4 gap-8 items-start">
        {/* Unified Sidebar Filters */}
        <div className="xl:col-span-1 space-y-6">
          <div className="bg-white p-8 rounded-xl border border-slate-200 shadow-sm space-y-8 sticky top-8">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-indigo-50 rounded-xl"><Filter className="w-5 h-5 text-indigo-600" /></div>
                <h3 className="font-black text-slate-800 tracking-tight uppercase text-sm">Filters</h3>
              </div>
              <button onClick={resetFilters} className="text-[10px] font-black text-indigo-500 hover:text-indigo-700 uppercase tracking-widest">Reset</button>
            </div>

            <div className="h-px bg-slate-100 mx-2" />

            <div className="space-y-6">
              <div className="space-y-3">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">Facility Search</label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Name..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-3 pl-4 pr-10 text-xs font-bold text-slate-800 focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all"
                  />
                  <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />
                </div>
              </div>

              {viewMode === 'STATUS' && (
                <div className="space-y-3">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">Submission Status</label>
                  <div className="grid grid-cols-3 gap-2 p-1.5 bg-slate-100 rounded-2xl border border-slate-200">
                    {['all', 'submitted', 'missing'].map(s => (
                      <button
                        key={s}
                        onClick={() => setStatusFilter(s as any)}
                        className={`py-2 text-[10px] font-black uppercase rounded-xl transition-all ${statusFilter === s ? 'bg-white text-indigo-600 shadow-md' : 'text-slate-400 opacity-60'}`}
                      >
                        {s.substring(0, 4)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <CustomMultiSelect
                label="Divisions"
                options={DIVISIONS}
                selected={selectedDivisions}
                onChange={setSelectedDivisions}
                icon={MapPin}
                placeholder="All Divisions"
              />

              <CustomMultiSelect
                label="Districts"
                options={currentDistricts}
                selected={selectedDistricts}
                onChange={setSelectedDistricts}
                icon={MapPin}
                placeholder={selectedDivisions.length ? "All Selectable Districts" : "Filter by Division"}
              />
            </div>

            <div className="pt-6 border-t border-slate-100">
              <button
                onClick={fetchReports}
                className="w-full py-4 bg-slate-900 border border-slate-800 text-white rounded-2xl font-black text-[10px] uppercase tracking-widest shadow-xl shadow-slate-200 hover:bg-black transition-all flex items-center justify-center gap-3"
              >
                <RefreshCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                Sync Console
              </button>
            </div>
          </div>
        </div>

        {/* Results Console */}
        <div className="xl:col-span-3">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm min-h-[700px] flex flex-col overflow-hidden">
            <div className="px-10 py-8 border-b border-slate-100 bg-white sticky top-0 z-20 flex items-center justify-between">
              <div className="flex items-center gap-5">
                <div className="w-12 h-12 bg-slate-900 rounded-[1.25rem] flex items-center justify-center text-white shadow-xl ring-4 ring-slate-100">
                  {viewMode === 'STATUS' ? <Building2 className="w-6 h-6" /> : viewMode === 'LOGS' ? <History className="w-6 h-6" /> : <AlertCircle className="w-6 h-6" />}
                </div>
                <div>
                  <h3 className="text-2xl font-black text-slate-800 tracking-tight leading-tight">
                    {viewMode === 'STATUS' ? 'Submission Status' : viewMode === 'LOGS' ? 'Submission Archive' : 'Reporting Gap Matrix'}
                  </h3>
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    {viewMode === 'STATUS' ? filteredFacilities.length : (pagination?.total || 0)} Facilities
                    <span className="w-1 h-1 bg-slate-200 rounded-full" />
                    {selectedOutbreakId ? 'Outbreak Filter Active' : 'National Surveillance'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                {(role === 'ADMIN' || role === 'EDITOR') && (
                  <button
                    onClick={handleSyncRedis}
                    disabled={syncing}
                    className="flex items-center gap-2 px-4 py-2 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-indigo-100 transition-all disabled:opacity-50"
                    title="Sync Database with Redis Cache"
                  >
                    <RefreshCcw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    Sync Cache
                  </button>
                )}
                {metricFilter !== 'all' && (
                  <div className="px-3 py-1 bg-indigo-50 text-indigo-600 rounded-full text-[9px] font-black uppercase tracking-widest border border-indigo-100 flex items-center gap-2">
                    <span>Filtering: {metricFilter === 'suspectedDeath' ? 'Suspected Deaths' : 'Confirmed Deaths'}</span>
                    <button onClick={() => setMetricFilter('all')}><X className="w-3 h-3" /></button>
                  </div>
                )}
                <button
                  onClick={handleExportExcel}
                  disabled={exporting}
                  className="p-3 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 border border-transparent hover:border-indigo-100 rounded-2xl transition-all disabled:opacity-50"
                  title="Export to Excel"
                >
                  {exporting ? <RefreshCcw className="w-5 h-5 animate-spin" /> : <FileSpreadsheet className="w-5 h-5" />}
                </button>
                <button
                  onClick={handleExportPDF}
                  disabled={exporting}
                  className="p-3 text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-100 rounded-2xl transition-all disabled:opacity-50"
                  title="Export to PDF"
                >
                  {exporting ? <RefreshCcw className="w-5 h-5 animate-spin" /> : <FileText className="w-5 h-5" />}
                </button>
              </div>
            </div>

            <div
              ref={tableContainerRef}
              onMouseDown={handleMouseDown}
              onMouseLeave={handleMouseLeave}
              onMouseUp={handleMouseUp}
              onMouseMove={handleMouseMove}
              className={`flex-1 overflow-x-auto overflow-y-auto custom-scrollbar relative max-h-[calc(100vh-280px)] ${isDragging ? 'cursor-grabbing select-none' : 'cursor-grab'}`}
            >
              {viewMode === 'GAPS' ? (
                <div className="p-10 grid grid-cols-1 md:grid-cols-2 gap-5">
                  {loading ? (
                    <div className="col-span-full py-40 flex justify-center"><RefreshCcw className="w-10 h-10 text-indigo-400 animate-spin" /></div>
                  ) : gapAnalysis.length === 0 ? (
                    <div className="col-span-full py-40 text-center space-y-5">
                      <CheckCircle2 className="w-20 h-20 text-emerald-400 mx-auto" />
                      <h4 className="text-xl font-black text-slate-800">No Reporting Faults Detected</h4>
                      <p className="text-slate-400 max-w-sm mx-auto font-medium">All monitored facilities have maintained perfect reporting synchronization in this period.</p>
                    </div>
                  ) : gapAnalysis.map((f: any) => (
                    <div key={f.id} className="bg-white border border-slate-100 rounded-xl p-8 shadow-sm hover:border-indigo-300 transition-all group flex flex-col">
                      <div className="flex items-start justify-between mb-6">
                        <div className="flex items-center gap-4">
                          <div className="w-14 h-14 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center ring-4 ring-indigo-50/50">
                            <Building2 className="w-7 h-7" />
                          </div>
                          <div className="flex flex-col">
                            <h4 className="font-black text-slate-800 text-lg leading-tight group-hover:text-indigo-600 transition-colors uppercase tracking-tight">{f.facilityName}</h4>
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-[0.15em] mt-1">{f.district}, {f.division}</p>
                          </div>
                        </div>
                        <div className={`px-4 py-2 rounded-2xl text-[10px] font-black uppercase tracking-widest ${f.missingCount > 3 ? 'bg-rose-50 text-rose-600 border border-rose-100' : 'bg-amber-50 text-amber-600 border border-amber-100'}`}>
                          {f.missingCount} Missing
                        </div>
                      </div>

                      <div className="space-y-4 pt-6 border-t border-slate-50 flex-1">
                        <div className="flex items-center justify-between text-[11px] font-black text-slate-500 uppercase">
                          <span>Sync Score</span>
                          <span className="text-indigo-600">{f.rate}%</span>
                        </div>
                        <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${f.rate}%` }}
                            className="h-full bg-indigo-600 shadow-sm"
                          />
                        </div>

                        <div className="flex flex-wrap gap-1.5 pt-2">
                          {f.missingDates.slice(0, 10).map((day: any) => (
                            <span key={day.toString()} className="px-2 py-1 bg-slate-50 text-slate-500 rounded-lg text-[9px] font-black uppercase tracking-tight border border-slate-100">
                              {format(day, 'MMM dd')}
                            </span>
                          ))}
                          {f.missingDates.length > 10 && (
                            <span className="px-2 py-1 bg-indigo-50 text-indigo-600 rounded-lg text-[9px] font-black">
                              +{f.missingDates.length - 10} More
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="pt-6 mt-auto flex justify-between items-center">
                        <p className="text-[10px] font-bold text-slate-400 uppercase">{f.reportsCount} reported / {f.reportsCount + f.missingCount} total</p>
                        <button className="text-[10px] font-black text-indigo-500 hover:text-indigo-800 uppercase tracking-widest px-3 py-1.5 hover:bg-indigo-50 rounded-xl transition-all">Send Notice</button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <table className={`w-full text-left border-collapse ${dynamicFields.length > 5 ? 'min-w-[1500px]' : 'min-w-[1100px]'}`}>
                  <thead className="sticky top-0 z-40 bg-white shadow-sm">
                    <tr className="bg-slate-50/50 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      <th className="px-10 py-6 border-b border-slate-100 text-left w-[350px] sticky left-0 z-50 bg-slate-50 scroll-gpu">Health Facility</th>

                      {/* Dynamic Headers */}
                      {dynamicFields.length > 0 ? (
                        dynamicFields.map(field => (
                          <th key={field.id} className="w-[120px] px-6 py-6 border-b border-slate-100 text-center" title={field.label}>
                            {i18n.language === 'bn' ? field.labelBn || field.label : field.label}
                          </th>
                        ))
                      ) : (
                        <>
                          <th className="w-[100px] px-6 py-6 border-b border-slate-100 text-center">Susp. Cases</th>
                          <th className="w-[100px] px-6 py-6 border-b border-slate-100 text-center">Conf. Cases</th>
                          <th className="w-[100px] px-6 py-6 border-b border-slate-100 text-center">Susp. Deaths</th>
                          <th className="w-[100px] px-6 py-6 border-b border-slate-100 text-center">Conf. Deaths</th>
                          <th className="w-[100px] px-6 py-6 border-b border-slate-100 text-center">Admitted</th>
                          <th className="w-[100px] px-6 py-6 border-b border-slate-100 text-center">Discharged</th>
                        </>
                      )}

                      <th className="w-[160px] px-10 py-6 border-b border-slate-100 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {loading ? (
                      <tr><td colSpan={4 + (dynamicFields.length > 0 ? dynamicFields.length : (viewMode === 'LOGS' ? 3 : 2)) + 1} className="p-32 text-center text-slate-400 font-bold uppercase tracking-widest text-xs">Synchronizing Console Data...</td></tr>
                    ) : (viewMode === 'LOGS' ? reports : paginatedStatusData).map((item: any) => {
                      // item could be a facility (STATUS) or a report (LOGS)
                      const isReportMode = viewMode === 'LOGS';
                      const facility = isReportMode ? item.facility : item;
                      const report = isReportMode ? item : reportMap.get(item.id);
                      const displayDate = isReportMode ? item.reportingDate : selectedDate;

                      return (
                        <tr key={item.id} className="group transition-colors bg-white hover:bg-slate-50 scroll-gpu">
                          <td className="px-10 py-6 sticky left-0 z-30 bg-white group-hover:bg-slate-50 transition-colors scroll-gpu border-r border-slate-50">
                            <div className="flex items-start gap-4 relative">
                              {/* Subtle Status Sidebar */}
                              <div className={`absolute -left-10 top-0 bottom-0 w-1.5 transition-all duration-300 ${report ? 'bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.4)]' : 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.4)]'}`} />

                              <div className="flex flex-col min-w-0">
                                <div className="flex items-center gap-2">
                                  <div className={`w-2 h-2 rounded-full flex-shrink-0 ${report ? 'bg-emerald-500' : 'bg-rose-500 pulse-status'}`} />
                                  <span className="text-sm font-black text-slate-800 tracking-tight break-words leading-tight">
                                    {facility?.facilityName || 'Global System'}
                                  </span>
                                </div>

                                <span className="flex items-center gap-1 text-[10px] font-bold text-slate-400 opacity-70 px-4 leading-relaxed">
                                  <span className="break-words">{facility?.district || 'N/A'}</span>
                                  <Circle className="w-1.5 h-1.5" />
                                  <span className="break-words">{facility?.division || 'N/A'}</span>
                                  <Circle className="w-1.5 h-1.5" />
                                  <span className="break-words text-[9px] text-slate-400 font-mono">{report?.user?.email || facility?.email || 'N/A'}</span>
                                </span>
                              </div>
                            </div>
                          </td>

                          {/* Dynamic or Legacy Data Columns */}
                          {dynamicFields.length > 0 ? (
                            dynamicFields.map(field => {
                              const source = isReportMode ? item : report;
                              const val = (source as any)?.[field.fieldKey] ?? source?.dataSnapshot?.[field.fieldKey] ?? '-';
                              return (
                                <td key={field.id} className="px-6 py-6 text-center">
                                  <span className="text-xs font-black text-slate-700 tabular-nums break-words">{val}</span>
                                </td>
                              );
                            })
                          ) : (
                            <>
                              <td className="px-6 py-6 text-center">
                                <span className={`text-xs font-black tabular-nums transition-colors break-words ${report ? 'text-indigo-600' : 'text-slate-200'}`}>{report?.suspected24h ?? '-'}</span>
                              </td>
                              <td className="px-6 py-6 text-center">
                                <span className={`text-xs font-black tabular-nums transition-colors break-words ${report ? 'text-emerald-600' : 'text-slate-200'}`}>{report?.confirmed24h ?? '-'}</span>
                              </td>
                              <td className="px-6 py-6 text-center">
                                <span className={`text-xs font-black tabular-nums transition-colors break-words ${report ? 'text-rose-600' : 'text-slate-200'}`}>
                                  {report?.suspectedDeath24h ?? '-'}
                                </span>
                              </td>
                              <td className="px-6 py-6 text-center">
                                <span className={`text-xs font-black tabular-nums transition-colors break-words ${report ? 'text-rose-800' : 'text-slate-200'}`}>
                                  {report?.confirmedDeath24h ?? '-'}
                                </span>
                              </td>
                              <td className="px-6 py-6 text-center">
                                <span className={`text-xs font-black tabular-nums transition-colors break-words ${report ? 'text-amber-600' : 'text-slate-200'}`}>{report?.admitted24h ?? '-'}</span>
                              </td>
                              <td className="px-6 py-6 text-center">
                                <span className={`text-xs font-black tabular-nums transition-colors break-words ${report ? 'text-slate-500' : 'text-slate-200'}`}>{report?.discharged24h ?? '-'}</span>
                              </td>
                            </>
                          )}

                          <td className="px-10 py-6 text-right">
                            <div className="flex items-center justify-end gap-1 opacity-20 group-hover:opacity-100 transition-opacity">
                              {report ? (
                                <>
                                  <button
                                    onClick={() => setSelectedReportForView(report)}
                                    className="p-2.5 text-slate-400 hover:text-indigo-600 hover:bg-white hover:shadow-sm rounded-xl transition-all"
                                    title="View Detail"
                                  >
                                    <Eye className="w-4 h-4" />
                                  </button>
                                  {canManage && !report?.isExternal ? (
                                    <>
                                      <button
                                        onClick={() => setEntryModal({ isOpen: true, mode: 'EDIT', item: report, outbreakId: report.outbreakId || selectedOutbreakId })}
                                        className="p-2.5 text-slate-400 hover:text-indigo-600 hover:bg-white hover:shadow-sm rounded-xl transition-all"
                                        title="Edit Context"
                                      >
                                        <Edit2 className="w-4 h-4" />
                                      </button>
                                      <button
                                        onClick={() => handleDeleteReport(report.id)}
                                        className="p-2.5 text-slate-400 hover:text-rose-600 hover:bg-white hover:shadow-sm rounded-xl transition-all"
                                        title="Purge Record"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </>
                                  ) : report?.isExternal ? (
                                    <span className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider rounded-lg bg-sky-50 text-sky-700 border border-sky-200 whitespace-nowrap">
                                      API Sync
                                    </span>
                                  ) : null}
                                </>
                              ) : (
                                canManage ? (
                                  <button
                                    onClick={() => setEntryModal({ isOpen: true, mode: 'CREATE', item: facility, outbreakId: selectedOutbreakId })}
                                    className="px-4 py-2 text-[9px] font-black uppercase text-indigo-600 hover:bg-white hover:shadow-md border border-transparent hover:border-slate-100 rounded-xl transition-all tracking-widest bg-slate-50 whitespace-nowrap"
                                  >
                                    Add Report
                                  </button>
                                ) : (
                                  <span className="text-[9px] font-black uppercase text-slate-300 tracking-widest">No Entry</span>
                                )
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                  {!loading && (viewMode === 'LOGS' || viewMode === 'STATUS') && dynamicFields.length === 0 && (
                    <tfoot className="bg-slate-50 border-t-2 border-slate-200 sticky bottom-0 z-10 scroll-gpu">
                      <tr className="font-black text-slate-900">
                        <td className="px-10 py-6 text-right uppercase tracking-widest text-[10px] text-slate-400" colSpan={2}>
                          {viewMode === 'LOGS' ? 'Page Totals' : 'Consolidated Snapshot'}
                        </td>
                        <td className="px-6 py-6 text-center text-indigo-600 tabular-nums text-sm">{stats.periodSuspected}</td>
                        <td className="px-6 py-6 text-center text-emerald-600 tabular-nums text-sm">{stats.periodConfirmed}</td>
                        <td className="px-6 py-6 text-center text-rose-600 tabular-nums text-sm">{stats.periodSuspectedDeaths}</td>
                        <td className="px-6 py-6 text-center text-rose-800 tabular-nums text-sm">{stats.periodConfirmedDeaths}</td>
                        <td className="px-6 py-6 text-center text-indigo-400 tabular-nums text-sm">{stats.periodAdmitted}</td>
                        <td className="px-6 py-6 text-center text-slate-400 tabular-nums text-sm">{stats.periodDischarged}</td>
                        <td className="px-10 py-6"></td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              )}
            </div>

            {/* Unified Pagination Console */}
            <div className="px-10 py-8 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
              <div className="flex flex-col">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Navigation Console</p>
                <p className="text-sm font-black text-slate-700 tracking-tight">
                  {viewMode === 'LOGS' ? (
                    <>Showing <b>{(page - 1) * limit + 1} - {Math.min(page * limit, pagination?.total || 0)}</b> of <b>{pagination?.total || 0}</b> logs</>
                  ) : (
                    <>Showing <b>{(statusPage - 1) * limit + 1} - {Math.min(statusPage * limit, filteredFacilities.length)}</b> of <b>{filteredFacilities.length}</b> units</>
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => viewMode === 'LOGS' ? setPage(p => Math.max(1, p - 1)) : setStatusPage(p => Math.max(1, p - 1))}
                  disabled={(viewMode === 'LOGS' ? page : statusPage) === 1}
                  className="w-12 h-12 flex items-center justify-center bg-white border border-slate-200 rounded-2xl text-slate-400 hover:text-indigo-600 disabled:opacity-40 transition-all shadow-sm"
                >
                  <ChevronLeft className="w-6 h-6" />
                </button>

                <div className="flex items-center gap-1.5 px-3">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                    Page {viewMode === 'LOGS' ? page : statusPage} / {viewMode === 'LOGS' ? (pagination?.totalPages || 1) : Math.ceil(filteredFacilities.length / limit) || 1}
                  </span>
                </div>

                <button
                  onClick={() => viewMode === 'LOGS' ? setPage(p => Math.min(pagination?.totalPages || 1, p + 1)) : setStatusPage(p => Math.min(Math.ceil(filteredFacilities.length / limit), p + 1))}
                  disabled={viewMode === 'LOGS' ? page >= (pagination?.totalPages || 1) : statusPage >= Math.ceil(filteredFacilities.length / limit)}
                  className="w-12 h-12 flex items-center justify-center bg-white border border-slate-200 rounded-2xl text-slate-400 hover:text-indigo-600 disabled:opacity-40 transition-all shadow-sm"
                >
                  <ChevronRight className="w-6 h-6" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Entry / Edit Modal */}
      <AnimatePresence>
        {entryModal.isOpen && (
          <ReportEntryModal
            mode={entryModal.mode}
            item={entryModal.item}
            outbreakId={entryModal.outbreakId}
            selectedDate={selectedDate}
            dynamicFields={dynamicFields}
            onClose={() => setEntryModal({ ...entryModal, isOpen: false })}
            onSuccess={() => {
              setEntryModal({ ...entryModal, isOpen: false });
              fetchReports();
            }}
          />
        )}
      </AnimatePresence>

      {/* Detail View Modal */}
      <AnimatePresence>
        {selectedReportForView && (
          <div className="fixed inset-0 z-[100] flex items-start justify-center p-4 bg-slate-900/40 backdrop-blur-sm overflow-y-auto pt-16 md:pt-24" onClick={() => setSelectedReportForView(null)}>
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              onClick={e => e.stopPropagation()}
              className="bg-white rounded-xl w-full max-w-2xl shadow-2xl border border-slate-200 overflow-hidden"
            >
              <div className="px-10 py-8 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <h3 className="text-2xl font-black text-slate-900 tracking-tight">Report Documentation</h3>
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mt-1">Snapshot of submitted epidemiologic data</p>
                </div>
                <button onClick={() => setSelectedReportForView(null)} className="p-3 bg-slate-50 hover:bg-slate-100 rounded-2xl transition-all transition-colors"><X className="w-5 h-5 text-slate-400" /></button>
              </div>
              <div className="p-10 space-y-8 overflow-y-auto max-h-[70vh] custom-scrollbar">
                <div className="grid grid-cols-2 gap-8">
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Facility</span>
                    <p className="text-lg font-black text-slate-800 tracking-tighter uppercase">{selectedReportForView.facility?.facilityName}</p>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Reporting Date</span>
                    <p className="text-lg font-black text-slate-800 tracking-tighter uppercase">{format(new Date(selectedReportForView.reportingDate), 'dd MMMM yyyy')}</p>
                  </div>
                </div>

                <div className="h-px bg-slate-100 w-full" />

                <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
                  {[
                    { label: 'Suspected', val: selectedReportForView.suspected24h, color: 'indigo' },
                    { label: 'Confirmed', val: selectedReportForView.confirmed24h, color: 'emerald' },
                    { label: 'Admits', val: selectedReportForView.admitted24h, color: 'sky' },
                    { label: 'Discharges', val: selectedReportForView.discharged24h, color: 'slate' }
                  ].map((stat, i) => (
                    <div key={i} className="bg-slate-50 p-5 rounded-2xl border border-slate-100 text-center">
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-2">{stat.label}</span>
                      <span className={`text-2xl font-black text-${stat.color}-600 tabular-nums tracking-tighter`}>{stat.val ?? 0}</span>
                    </div>
                  ))}
                </div>

                {selectedReportForView.dataSnapshot && (
                  <div className="space-y-4">
                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block border-b border-slate-100 pb-2">Extended Attributes</span>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                      {Object.entries(selectedReportForView.dataSnapshot).map(([key, val]: any) => (
                        <div key={key} className="flex items-center justify-between p-3 bg-slate-50/50 rounded-xl">
                          <span className="font-bold text-slate-500 uppercase tracking-tighter">{key}</span>
                          <span className="font-black text-slate-800">{val}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <div className="px-10 py-8 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
                <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">ID: {selectedReportForView.id}</span>
                <div className="flex gap-2">
                  <button className="px-6 py-3 bg-indigo-600 text-white rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-indigo-700 transition-all flex items-center gap-2">
                    <FileText className="w-3.5 h-3.5" /> PDF
                  </button>
                  <button
                    onClick={() => setSelectedReportForView(null)}
                    className="px-8 py-3 bg-slate-900 text-white rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-black transition-all"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <style jsx global>{`
        .custom-scrollbar::-webkit-scrollbar { width: 6px; height: 6px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #e2e8f0; border-radius: 10px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #cbd5e1; }
        
        @keyframes pulse-status {
          0% { transform: scale(1); opacity: 1; }
          50% { transform: scale(1.5); opacity: 0.4; }
          100% { transform: scale(1); opacity: 1; }
        }
        .pulse-status {
          animation: pulse-status 2s infinite ease-in-out;
        }
      `}</style>
      <StickyHorizontalScrollbar targetRef={tableContainerRef} />
    </div>
  );
}

const StickyHorizontalScrollbar = ({ targetRef }: { targetRef: React.RefObject<HTMLDivElement | null> }) => {
  const [scrollWidth, setScrollWidth] = useState(0);
  const [clientWidth, setClientWidth] = useState(0);
  const scrollbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const target = targetRef.current;
    if (!target) return;

    const updateSize = () => {
      setScrollWidth(target.scrollWidth);
      setClientWidth(target.clientWidth);
    };

    updateSize();
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(target);

    const handleTargetScroll = () => {
      if (scrollbarRef.current && !scrollbarRef.current.matches(':hover')) {
        scrollbarRef.current.scrollLeft = target.scrollLeft;
      }
    };

    target.addEventListener('scroll', handleTargetScroll);
    return () => {
      resizeObserver.disconnect();
      target.removeEventListener('scroll', handleTargetScroll);
    };
  }, [targetRef]);

  const handleScrollbarScroll = () => {
    if (scrollbarRef.current && targetRef.current && scrollbarRef.current.matches(':hover')) {
      targetRef.current.scrollLeft = scrollbarRef.current.scrollLeft;
    }
  };

  if (scrollWidth <= clientWidth) return null;

  return (
    <div
      ref={scrollbarRef}
      onScroll={handleScrollbarScroll}
      className="fixed bottom-0 left-0 right-0 z-[60] overflow-x-auto overflow-y-hidden bg-white/40 backdrop-blur-md border-t border-slate-200 h-3 custom-scrollbar hover:h-4 transition-all"
    >
      <div style={{ width: scrollWidth, height: '1px' }} />
    </div>
  );
};

const DEFAULT_ENTRY_FIELDS = [
  { label: 'Suspected cases (24h)', key: 'suspected24h' },
  { label: 'Confirmed cases (24h)', key: 'confirmed24h' },
  { label: 'Deaths (Suspected/24h)', key: 'suspectedDeath24h' },
  { label: 'Deaths (Confirmed/24h)', key: 'confirmedDeath24h' },
  { label: 'Current Admissions', key: 'admitted24h' },
  { label: 'Discharges (24h)', key: 'discharged24h' },
];

function ReportEntryFields({
  dynamicFields,
  formData,
  onFieldChange,
}: {
  dynamicFields: any[];
  formData: Record<string, any>;
  onFieldChange: (key: string, value: string) => void;
}) {
  const { i18n } = useTranslation();

  if (dynamicFields.length > 0) {
    return (
      <div className="grid grid-cols-2 gap-x-8 gap-y-10">
        {dynamicFields.map((field: any) => (
          <div key={field.id} className="space-y-3">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 leading-tight block">
              {i18n.language === 'bn' ? field.labelBn || field.label : field.label}
            </label>
            <input
              type={field.fieldType === 'NUMBER' ? 'number' : 'text'}
              min="0"
              placeholder="0"
              value={formData[field.fieldKey] || ''}
              onChange={(e) => onFieldChange(field.fieldKey, e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 px-6 text-sm font-black text-indigo-600 focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all tabular-nums"
            />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-10">
      {DEFAULT_ENTRY_FIELDS.map((field) => (
        <div key={field.key} className="space-y-3">
          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 leading-tight block">{field.label}</label>
          <input
            type="number"
            min="0"
            placeholder="0"
            value={formData[field.key]}
            onChange={(e) => onFieldChange(field.key, e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 px-6 text-sm font-black text-indigo-600 focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all tabular-nums"
          />
        </div>
      ))}
    </div>
  );
}

function ReportEntryModal({ mode, item, outbreakId, selectedDate, dynamicFields, onClose, onSuccess }: any) {
  const [formData, setFormData] = useState<any>({
    reportingDate: mode === 'EDIT' ? (item.reportingDate || '').split('T')[0] : selectedDate,
    suspected24h: mode === 'EDIT' ? item.suspected24h : '',
    confirmed24h: mode === 'EDIT' ? item.confirmed24h : '',
    suspectedDeath24h: mode === 'EDIT' ? item.suspectedDeath24h : '',
    confirmedDeath24h: mode === 'EDIT' ? item.confirmedDeath24h : '',
    admitted24h: mode === 'EDIT' ? item.admitted24h : '',
    discharged24h: mode === 'EDIT' ? item.discharged24h : '',
    serumSent24h: mode === 'EDIT' ? item.serumSent24h : '',
    ...item?.dataSnapshot
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const facility = mode === 'EDIT' ? item.facility : item;
  const isPublishedEdit = mode === 'EDIT' && Boolean(item?.published || item?.status === 'PUBLISHED' || item?.isLocked);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPublishedEdit) {
      const confirmed = window.confirm(
        "Warning: This report is already PUBLISHED and frozen. Updating it will modify published surveillance figures. Proceed with update?"
      );
      if (!confirmed) return;
    }
    setSaving(true);
    setError(null);

    const url = mode === 'EDIT' ? `/api/reports/${item.id}` : '/api/reports';
    const method = mode === 'EDIT' ? 'PUT' : 'POST';

    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          facilityId: facility.id,
          outbreakId,
          division: facility.division,
          district: facility.district,
          facilityName: facility.facilityName
        })
      });

      if (res.ok) {
        onSuccess();
      } else {
        const data = await res.json();
        setError(data.error || 'Operation failed');
      }
    } catch {
      setError('Network communication error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center p-4 bg-slate-900/60 backdrop-blur-md overflow-y-auto pt-16 md:pt-24">
      <motion.div
        initial={{ opacity: 0, scale: 0.9, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.9, y: 20 }}
        className="bg-white rounded-xl w-full max-w-2xl shadow-3xl border border-white/20 overflow-hidden"
      >
        <div className="px-10 py-10 border-b border-slate-100 flex items-center justify-between bg-white relative">
          <div>
            <h3 className="text-3xl font-black text-slate-900 tracking-tighter">
              {mode === 'EDIT' ? 'Modify Snapshot' : 'Field Entry'}
            </h3>
            {isPublishedEdit && (
              <p className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
                <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                Warning: Published &amp; frozen data — changes will alter published figures.
              </p>
            )}
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider mt-2 flex items-center gap-2">
              <Building2 className="w-3 h-3 text-indigo-500" />
              {facility.facilityName}
            </p>
          </div>
          <button onClick={onClose} className="p-4 bg-slate-50 hover:bg-slate-100 rounded-2xl transition-all shadow-sm"><X className="w-5 h-5 text-slate-400" /></button>
        </div>

        <form onSubmit={handleSubmit} className="p-10 space-y-8 max-h-[65vh] overflow-y-auto custom-scrollbar">
          {error && (
            <div className="p-4 bg-rose-50 border border-rose-100 text-rose-600 rounded-2xl text-[11px] font-bold flex items-center gap-3">
              <AlertCircle className="w-4 h-4" />
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div className="space-y-3">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Reporting Date</label>
              <input
                type="date"
                value={formData.reportingDate}
                onChange={(e) => setFormData({ ...formData, reportingDate: e.target.value })}
                required
                className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 px-6 text-sm font-bold text-slate-800 focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all"
                disabled={mode === 'EDIT'}
              />
            </div>
            <div className="space-y-3">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Target Context</label>
              <div className="w-full bg-slate-100/50 border border-dashed border-slate-200 rounded-2xl py-4 px-6 text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                <Activity className="w-3 h-3" />
                ID: {outbreakId || 'Universal'}
              </div>
            </div>
          </div>

          <div className="h-px bg-slate-100 w-full" />

          <ReportEntryFields
            dynamicFields={dynamicFields}
            formData={formData}
            onFieldChange={(key, value) => setFormData({ ...formData, [key]: value })}
          />
        </form>

        <div className="px-10 py-10 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-8 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest hover:text-slate-600 transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            onClick={handleSubmit}
            disabled={saving || !outbreakId}
            className="px-10 py-4 bg-slate-900 border border-slate-800 text-white rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-black transition-all shadow-xl flex items-center gap-3 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? (
              <RefreshCcw className="w-4 h-4 animate-spin" />
            ) : (
              mode === 'EDIT' ? <Edit2 className="w-4 h-4" /> : <Plus className="w-4 h-4" />
            )}
            {saving ? 'Syncing...' : mode === 'EDIT' ? 'Update Entry' : 'Manual Submit'}
          </button>
        </div>
      </motion.div>
    </div>
  );
}