"use client";

import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { TrendingUp, TrendingDown, Activity, Minus, Skull } from 'lucide-react';

interface TimeseriesPoint {
  date: string;
  suspected: number;
  confirmed: number;
  deaths: number;
  hospitalized: number;
}

interface EpiInsightsProps {
  apiEndpoint?: string;
}

export default function EpiInsights({ apiEndpoint = '/api/reports/timeseries' }: EpiInsightsProps) {
  const { t } = useTranslation();
  const [data, setData] = useState<TimeseriesPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState(30);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const fetchTimeseries = async () => {
      try {
        const connector = apiEndpoint.includes('?') ? '&' : '?';
        const res = await fetch(`${apiEndpoint}${connector}days=${range}`);
        const json = await res.json();
        setData(json);
      } catch (err) {
        console.error('Failed to fetch timeseries:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchTimeseries();
  }, [range, apiEndpoint]);

  // Compute growth rate
  const growthRateData = useMemo(() => {
    if (data.length < 2) return [];
    return data.slice(1).map((d, i) => {
      const prev = data[i].confirmed;
      const curr = d.confirmed;
      const rate = prev > 0 ? ((curr - prev) / prev) * 100 : 0;
      return { date: d.date, growthRate: Math.round(rate * 10) / 10 };
    });
  }, [data]);

  // Compute 7-day and 14-day moving averages
  const movingAvgData = useMemo(() => {
    return data.map((d, i) => {
      // 7-day moving average
      let movingAvg = d.confirmed;
      if (i >= 6) {
        const window7 = data.slice(i - 6, i + 1);
        const avg7 = window7.reduce((s, p) => s + p.confirmed, 0) / 7;
        movingAvg = Math.round(avg7 * 10) / 10;
      }

      // 14-day moving average
      let movingAvg14 = d.confirmed;
      if (i >= 13) {
        const window14 = data.slice(i - 13, i + 1);
        const avg14 = window14.reduce((s, p) => s + p.confirmed, 0) / 14;
        movingAvg14 = Math.round(avg14 * 10) / 10;
      }

      return {
        date: d.date,
        raw: d.confirmed,
        movingAvg,
        movingAvg14,
      };
    });
  }, [data]);

  // Compute Rₜ (simplified Cori method, serial interval = 12 days for measles)
  const rtValue = useMemo(() => {
    const serialInterval = 12;
    if (data.length < serialInterval + 1) return null;
    const recent = data.slice(-1)[0]?.confirmed || 0;
    const pastWindow = data.slice(-(serialInterval + 1), -1);
    const avgPast = pastWindow.reduce((s, p) => s + p.confirmed, 0) / pastWindow.length;
    if (avgPast === 0) return null;
    return Math.round((recent / avgPast) * 100) / 100;
  }, [data]);

  const rtStatus = rtValue === null ? 'unknown' : rtValue < 0.95 ? 'declining' : rtValue > 1.05 ? 'growing' : 'stable';
  const rtColors: Record<string, string> = {
    declining: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    stable: 'bg-amber-50 text-amber-700 border-amber-200',
    growing: 'bg-rose-50 text-rose-700 border-rose-200',
    unknown: 'bg-slate-50 text-slate-500 border-slate-200',
  };
  const rtIcons: Record<string, React.ReactNode> = {
    declining: <TrendingDown className="w-6 h-6 text-emerald-500" />,
    stable: <Minus className="w-6 h-6 text-amber-500" />,
    growing: <TrendingUp className="w-6 h-6 text-rose-500" />,
    unknown: <Activity className="w-6 h-6 text-slate-400" />,
  };

  if (loading || !mounted) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-64 bg-slate-200 animate-pulse rounded-lg" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="h-[300px] bg-slate-100 animate-pulse rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  const formattedData = data.map(d => ({
    ...d,
    date: new Date(d.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
  }));

  const formattedGrowth = growthRateData.map(d => ({
    ...d,
    date: new Date(d.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
  }));

  const formattedMA = movingAvgData.map(d => ({
    ...d,
    date: new Date(d.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
  }));

  return (
    <div className="space-y-6">
      {/* Header with range selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-violet-50 rounded-lg">
            <Activity className="w-5 h-5 text-violet-600" />
          </div>
          <h3 className="text-xl font-bold text-slate-800">{t('epi.title')}</h3>
        </div>
        <div className="flex gap-2">
          {[30, 60, 90].map(days => (
            <button
              key={days}
              onClick={() => setRange(days)}
              className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all ${range === days
                ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/20'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
            >
              {t(`epi.last${days}Days`)}
            </button>
          ))}
        </div>
      </div>

      {/* Rₜ Metric Card */}
      <div className={`p-6 rounded-2xl border-2 flex items-center gap-5 ${rtColors[rtStatus]}`}>
        <div className="p-3 bg-white/80 rounded-xl shadow-sm">
          {rtIcons[rtStatus]}
        </div>
        <div>
          <p className="text-xs font-bold uppercase tracking-wider opacity-80">{t('epi.reproductionNumber')}</p>
          <p className="text-3xl font-bold mt-1 tabular-nums">{rtValue !== null ? rtValue.toFixed(2) : 'N/A'}</p>
          <p className="text-xs font-medium mt-0.5">
            {rtStatus === 'declining' && t('epi.rtDeclining')}
            {rtStatus === 'stable' && t('epi.rtStable')}
            {rtStatus === 'growing' && t('epi.rtGrowing')}
            {rtStatus === 'unknown' && 'Insufficient data'}
            {' · '}Daily interval ({range}d window)
          </p>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Disease Trends */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-baseline justify-between mb-3">
            <h4 className="text-base font-bold text-slate-900">{t('epi.diseaseTrends')}</h4>
            <span className="text-[11px] font-medium text-slate-600">Daily · Last {range}d</span>
          </div>
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={formattedData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="date" stroke="#475569" fontSize={11} tickLine={false} />
                <YAxis stroke="#475569" fontSize={11} tickLine={false} label={{ value: 'Cases', angle: -90, position: 'insideLeft', style: { fontSize: 11, fill: '#475569' } }} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="suspected" stroke="#d97706" strokeWidth={2.5} dot={false} name={t('epi.suspectedCases')} />
                <Line type="monotone" dataKey="confirmed" stroke="#4f46e5" strokeWidth={2.5} dot={false} name={t('epi.confirmedCases')} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Mortality Trend */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-baseline justify-between mb-3">
            <h4 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Skull className="w-4 h-4 text-slate-800" />
              {t('epi.mortality')}
            </h4>
            <span className="text-[11px] font-medium text-slate-600">Daily · Last {range}d</span>
          </div>
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={formattedData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="date" stroke="#475569" fontSize={11} tickLine={false} />
                <YAxis stroke="#475569" fontSize={11} tickLine={false} label={{ value: 'Deaths', angle: -90, position: 'insideLeft', style: { fontSize: 11, fill: '#475569' } }} />
                <Tooltip />
                <Bar dataKey="deaths" fill="#dc2626" radius={[4, 4, 0, 0]} name={t('epi.mortality')} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Growth Rate */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-baseline justify-between mb-3">
            <h4 className="text-base font-bold text-slate-900">{t('epi.growthRate')}</h4>
            <span className="text-[11px] font-medium text-slate-600">Day-over-day % · Last {range}d</span>
          </div>
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={formattedGrowth}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="date" stroke="#475569" fontSize={11} tickLine={false} />
                <YAxis stroke="#475569" fontSize={11} tickLine={false} unit="%" />
                <Tooltip formatter={(value: any) => [`${value}%`, t('epi.growthRate')]} />
                <Line type="monotone" dataKey="growthRate" stroke="#e11d48" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Moving Average */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-baseline justify-between mb-3">
            <h4 className="text-base font-bold text-slate-900">{t('epi.movingAverages')}</h4>
            <span className="text-[11px] font-medium text-slate-600">7d / 14d · Last {range}d</span>
          </div>
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={formattedMA} margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="date" stroke="#475569" fontSize={11} tickLine={false} axisLine={false} dy={8} />
                <YAxis stroke="#475569" fontSize={11} tickLine={false} axisLine={false} label={{ value: 'Confirmed', angle: -90, position: 'insideLeft', style: { fontSize: 11, fill: '#475569' } }} />
                <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                <Legend verticalAlign="top" align="right" iconType="circle" wrapperStyle={{ paddingBottom: '12px', fontSize: '12px', fontWeight: 500 }} />
                <Line type="monotone" dataKey="raw" stroke="#4f46e5" strokeWidth={2} dot={false} strokeDasharray="4 4" name={t('epi.dailyCases')} />
                <Line type="monotone" dataKey="movingAvg" stroke="#059669" strokeWidth={3} dot={false} activeDot={{ r: 5, strokeWidth: 0 }} name={t('epi.movingAverage')} />
                <Line type="monotone" dataKey="movingAvg14" stroke="#d97706" strokeWidth={3} dot={false} activeDot={{ r: 5, strokeWidth: 0 }} name={t('epi.movingAverage14')} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
