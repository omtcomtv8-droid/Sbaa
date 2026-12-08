import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  CandlestickChart,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  EyeOff,
  Flame,
  Layers,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Table2,
  Wifi,
  XCircle,
  Zap,
} from 'lucide-react';
import { authFetch } from '../lib/installAuthenticatedFetch';
import { useLanguage } from '../i18n/LanguageContext';
import { ViewTab } from '../types';
import { BookmapCanvas } from './bookmap/BookmapCanvas';

const ALL_TABS = [
  'Heatmap',
  'Candles',
  'Footprint',
  'Bubbles',
  'Liquidity Zones',
  'VWAP',
  'POC',
  'Volume Profile',
  'DOM / TPO',
  'Bid & Ask',
  'Delta',
  'CVD',
  'Time & Sales',
] as const;

type BookmapTabName = (typeof ALL_TABS)[number];

const TIMEFRAMES = [
  { label: '1M', tf: 60 },
  { label: '5M', tf: 300 },
  { label: '15M', tf: 900 },
  { label: '30M', tf: 1800 },
  { label: '1H', tf: 3600 },
];

interface BookmapViewProps {
  onNavigateTab?: (tab: ViewTab) => void;
}

function getBotBadgeStyle(status?: string): string {
  switch (status) {
    case 'ANALYSIS RUNNING':
    case 'LIQUIDITY DATA VERIFIED':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
    case 'LEVEL 2 VERIFIED':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/35';
    case 'DATA CONNECTED':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
    case 'DATA STALE':
    case 'INSUFFICIENT DATA':
      return 'bg-orange-500/15 text-orange-300 border-orange-500/35';
    case 'CONNECTION LOST':
    default:
      return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
  }
}

export const BookmapView: React.FC<BookmapViewProps> = ({ onNavigateTab }) => {
  const { isRTL } = useLanguage();
  const [state, setState] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<BookmapTabName>('Heatmap');
  const [showCapsDrawer, setShowCapsDrawer] = useState<boolean>(false);
  const [showPairsMatrix, setShowPairsMatrix] = useState<boolean>(true);
  const [autoRefresh1s, setAutoRefresh1s] = useState<boolean>(true);
  const [showCandlesOverlay, setShowCandlesOverlay] = useState<boolean>(true);
  const [tickNowSec, setTickNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));
  const liveInFlightRef = useRef<boolean>(false);

  const loadState = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    try {
      const res = await authFetch(`/api/bookmap/state${force ? '?refresh=1' : ''}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setState(data);
      setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load Bookmap data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const loadActiveLive = useCallback(async () => {
    if (liveInFlightRef.current) return;
    liveInFlightRef.current = true;
    try {
      const res = await authFetch('/api/bookmap/state?activeOnly=1');
      if (!res.ok) return;
      const liveData = await res.json();
      if (!liveData?.success || !liveData.activeSnapshot) return;
      const nextSnap = liveData.activeSnapshot;
      setState((prev: any) => {
        if (!prev) return liveData;
        const nextMonitored = Array.isArray(prev.monitoredPairs)
          ? prev.monitoredPairs.map((mp: any) =>
              mp.symbol === nextSnap.symbol
                ? {
                    ...mp,
                    currentPrice: nextSnap.currentPrice,
                    spread: nextSnap.depth?.spread,
                    bestBid: nextSnap.depth?.bestBid,
                    bestAsk: nextSnap.depth?.bestAsk,
                    poc: nextSnap.poc?.poc,
                    vwap: nextSnap.vwap?.currentVwap,
                    delta: nextSnap.delta?.currentDelta,
                    cvd: nextSnap.delta?.currentCvd,
                    imbalanceRatio: nextSnap.depth?.imbalanceRatio,
                    lastUpdated: nextSnap.lastUpdated,
                    connectionStatus: nextSnap.connectionStatus,
                    botState: nextSnap.autoAnalysisBot?.status,
                    autoTraderSignal: nextSnap.autoTraderSignal,
                  }
                : mp
            )
          : prev.monitoredPairs;
        return {
          ...prev,
          settings: liveData.settings || prev.settings,
          activeSnapshot: nextSnap,
          autoAnalysisLogs: liveData.autoAnalysisLogs || prev.autoAnalysisLogs,
          monitoredPairs: nextMonitored,
        };
      });
      setTickNowSec(Math.floor(Date.now() / 1000));
    } catch {
    } finally {
      liveInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    void loadState(false);
    const fullTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void loadState(false);
      }
    }, 8000);
    return () => clearInterval(fullTimer);
  }, [loadState]);

  useEffect(() => {
    if (!autoRefresh1s) return;
    const liveTimer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void loadActiveLive();
      }
    }, 1000);
    return () => clearInterval(liveTimer);
  }, [autoRefresh1s, loadActiveLive]);

  const snap = state?.activeSnapshot || null;
  const enabledTabs: BookmapTabName[] = snap?.capabilities?.enabledTabs || [];
  const hiddenTabs: BookmapTabName[] = snap?.capabilities?.hiddenTabs || [];

  useEffect(() => {
    if (enabledTabs.length > 0 && !enabledTabs.includes(activeSubTab)) {
      setActiveSubTab(enabledTabs[0]);
    }
  }, [enabledTabs, activeSubTab]);

  const updateSubscription = async (patch: Record<string, any>) => {
    setRefreshing(true);
    try {
      const res = await authFetch('/api/bookmap/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data?.error || 'Update failed');
      }
      setState(data);
      setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Subscription update error');
    } finally {
      setRefreshing(false);
    }
  };

  const toggleMonitorPair = (symbol: string) => {
    const current: string[] = state?.settings?.monitoredPairs || [];
    const exists = current.includes(symbol);
    const next = exists
      ? current.filter((p) => p !== symbol)
      : [...current, symbol].slice(0, 8);
    if (next.length === 0) return;
    void updateSubscription({ monitoredPairs: next });
  };

  const settings = state?.settings || {};
  const availablePairs: any[] = state?.availablePairs || [];
  const monitoredPairs: any[] = state?.monitoredPairs || [];
  const omittedPairs: string[] = state?.omittedZeroDataPairs || [];
  const pyRuntime = state?.pythonRuntime || {};
  const autoBot = snap?.autoAnalysisBot || null;
  const autoAnalysisLogs: any[] = state?.autoAnalysisLogs || [];
  const digits = Number(snap?.digits || 5);
  const dataStreams = snap?.dataStreams || {};

  return (
    <div className="space-y-5 pb-12">
      {/* Header Bar */}
      <div className="p-5 rounded-2xl sabaa-panel border border-white/[0.08] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <Flame className="w-5 h-5 text-amber-400 shrink-0" />
              <h2 className="text-base sm:text-lg font-black tracking-tight text-slate-100">
                BOOKMAP – GLOBAL FOREX LIQUIDITY ANALYZER
              </h2>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                GLOBAL FX ONLY · NO OTC
              </span>
              {snap && (
                <span
                  className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                    snap.level2Status === 'AVAILABLE'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                  }`}
                >
                  {snap.level2Status === 'AVAILABLE'
                    ? snap.checksumVerified
                      ? 'L2 VERIFIED · CRC32 OK'
                      : 'L2 BOOK SYNCED'
                    : 'LEVEL 2 NOT AVAILABLE'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              {isRTL
                ? 'محلل سيولة وعمق دفتر أوامر مخصص لأزواج العملات العالمية المسجلة في التطبيق فقط — يستبعد OTC بالكامل ولا يختلق بيانات Level 2 أو أحجاماً مفقودة.'
                : 'Institutional order-flow & liquidity analyzer synced dynamically to Global Forex pairs in the app catalog — zero synthetic L2 or fabricated volume.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoRefresh1s((v) => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-mono font-bold flex items-center gap-1.5 cursor-pointer border transition-colors ${
                autoRefresh1s
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                  : 'sabaa-btn-surface text-slate-400'
              }`}
            >
              <Activity className={`w-3.5 h-3.5 ${autoRefresh1s ? 'animate-pulse text-emerald-400' : ''}`} />
              <span>{autoRefresh1s ? (isRTL ? 'تحديث تلقائي: 1ث' : 'AUTO 1s: ON') : (isRTL ? 'التحديث التلقائي متوقف' : 'AUTO 1s: OFF')}</span>
            </button>

            <button
              type="button"
              onClick={() => void loadState(true)}
              disabled={refreshing}
              className="px-3 py-2 rounded-xl sabaa-btn-surface text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-amber-300 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{isRTL ? 'تحديث البيانات' : 'Refresh'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPairsMatrix((v) => !v)}
              className="px-3 py-2 rounded-xl sabaa-btn-surface text-xs font-semibold text-amber-300 flex items-center gap-1.5 cursor-pointer"
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>{isRTL ? 'سجل الأزواج والبيانات' : 'Pairs & Feeds Matrix'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowCapsDrawer((v) => !v)}
              className="px-3 py-2 rounded-xl sabaa-btn-surface text-xs font-semibold text-sky-300 flex items-center gap-1.5 cursor-pointer"
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>{isRTL ? 'تقرير المحرك والمزود' : 'Engine & Health'}</span>
            </button>

            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('autotrader')}
                className="px-3.5 py-2 rounded-xl sabaa-btn-gold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{isRTL ? 'خانة التداول الآلي Bookmap' : 'Bookmap Auto-Trader'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Pair Selector, Timeframe & Connection Telemetry */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-white/[0.06] items-center">
          <div className="md:col-span-4 space-y-1">
            <label className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">
              {isRTL ? 'زوج الفوركس العالمي النشط' : 'Active Global Forex Pair'}
            </label>
            <select
              value={settings.activePair || ''}
              onChange={(e) => void updateSubscription({ activePair: e.target.value })}
              className="w-full px-3 py-2 rounded-xl sabaa-input text-xs font-mono font-bold cursor-pointer"
            >
              {availablePairs.map((p) => (
                <option key={p.symbol} value={p.symbol}>
                  {p.label} ({p.tier}) {p.hasL2 ? '· L2+Tape' : `· ${p.depthLevel}`}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-4 space-y-1">
            <label className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">
              {isRTL ? 'الإطار الزمني' : 'Timeframe'}
            </label>
            <div className="grid grid-cols-5 gap-1 p-1 rounded-xl sabaa-well">
              {TIMEFRAMES.map((item) => {
                const active = Number(settings.timeframe || 60) === item.tf;
                return (
                  <button
                    key={item.tf}
                    type="button"
                    onClick={() => void updateSubscription({ timeframe: item.tf })}
                    className={`py-1.5 rounded-lg text-[11px] font-mono font-bold cursor-pointer transition-colors ${
                      active ? 'sabaa-btn-gold' : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="md:col-span-4 grid grid-cols-2 gap-2 text-[11px]">
            <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
              <div className="text-slate-500 flex items-center gap-1">
                <Wifi className="w-3 h-3 text-emerald-400" />
                <span>{isRTL ? 'الاتصال ونوع العمق' : 'Feed & Depth'}</span>
              </div>
              <div className="font-mono font-bold text-slate-100 truncate">
                {snap?.connectionStatus || 'LOADING'} · {snap?.depthLevel || 'UNAVAILABLE'}
              </div>
            </div>
            <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
              <div className="text-slate-500 flex items-center gap-1">
                <Clock className="w-3 h-3 text-amber-400" />
                <span>{isRTL ? 'آخر تحديث' : 'Last Update'}</span>
              </div>
              <div className="font-mono font-bold text-slate-100 tabular-nums">
                {snap?.lastUpdated ? `${new Date(snap.lastUpdated).toLocaleTimeString()} (${snap.freshnessSeconds ?? 0}s)` : '—'}
              </div>
            </div>
          </div>
        </div>

        {/* Strict Separation of Liquidity vs Executed Volume vs Quote Updates */}
        {snap && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1 text-[11px] font-mono tabular-nums">
            <div className="p-2.5 rounded-xl sabaa-well">
              <span className="text-[10px] text-slate-500 block">
                {isRTL ? 'السيولة المعلقة (Resting Limit)' : 'Resting Limit Liquidity'}
              </span>
              <span className="font-bold text-emerald-300">
                {snap.capabilities?.hasL2Depth ? Number(dataStreams.restingLiquidityTotal || 0).toFixed(2) : 'LEVEL 2 NOT AVAILABLE'}
              </span>
            </div>
            <div className="p-2.5 rounded-xl sabaa-well">
              <span className="text-[10px] text-slate-500 block">
                {isRTL ? 'الحجم المنفذ الفعلي (Executed Vol)' : 'Executed Trade Volume'}
              </span>
              <span className="font-bold text-amber-300">
                {snap.capabilities?.hasExecutedTrades ? Number(dataStreams.executedVolumeTotal || 0).toFixed(2) : 'UNAVAILABLE (0)'}
              </span>
            </div>
            <div className="p-2.5 rounded-xl sabaa-well">
              <span className="text-[10px] text-slate-500 block">
                {isRTL ? 'تحديثات الأسعار (Quote Updates)' : 'Quote Updates'}
              </span>
              <span className="font-bold text-sky-300">{dataStreams.quoteUpdatesCount ?? 0}</span>
            </div>
            <div className="p-2.5 rounded-xl sabaa-well">
              <span className="text-[10px] text-slate-500 block">
                {isRTL ? 'عدد الصفقات المنفذة (Tape Prints)' : 'Executed Tape Prints'}
              </span>
              <span className="font-bold text-slate-200">{dataStreams.tickVolumeCount ?? 0}</span>
            </div>
          </div>
        )}

        {/* Source & Decentralized Spot FX Disclosure */}
        <div className="p-3 rounded-xl bg-[#050810] border border-amber-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
          <div className="flex items-start sm:items-center gap-2 text-amber-200/90">
            <Database className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              <strong>{isRTL ? 'مصدر السعر والسيولة:' : 'Verified Source:'}</strong>{' '}
              <span className="font-mono text-amber-300">{snap?.lastPriceSource || snap?.providerLabel || 'Scanning feeds...'}</span>
              {' — '}
              {isRTL
                ? 'سوق الفوركس الفوري لا يمتلك دفتر أوامر عالميًا موحدًا؛ تمثل الأعماق والصفقات المعروضة سيولة هذا المزود المحدد فقط.'
                : 'Spot FX has no centralized global order book; depth & tape reflect only the named provider venue.'}
            </span>
          </div>
          {omittedPairs.length > 0 && (
            <span className="text-[10px] font-mono text-slate-400 shrink-0">
              {isRTL ? `مستبعد (بدون بيانات حقيقية): ${omittedPairs.length}` : `Omitted (no live feed): ${omittedPairs.length}`}
            </span>
          )}
        </div>

        {/* Python Engine & Feed Capability Inspection Drawer */}
        {showCapsDrawer && (
          <div className="p-4 rounded-xl sabaa-well border border-sky-500/25 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-sky-300 font-mono">
                Python Engine · v{pyRuntime?.pythonVersion || '3.11'} ({pyRuntime?.engineMode || 'PURE_PYTHON_STDLIB'})
              </span>
              <span className="text-[10px] font-mono text-slate-400">
                WS Transport: {pyRuntime?.websocketTransport || 'asyncio'} · Resyncs: {snap?.resyncCount ?? 0}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-8 gap-2">
              {Object.entries(pyRuntime?.libraries || {}).map(([name, info]: [string, any]) => (
                <div
                  key={name}
                  className={`p-2 rounded-lg border font-mono text-[10px] ${
                    info?.available
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : 'bg-white/[0.02] border-white/[0.08] text-slate-400'
                  }`}
                >
                  <div className="font-bold">{name}</div>
                  <div>{info?.available ? info.version : 'Not installed'}</div>
                </div>
              ))}
            </div>
            {(snap?.providerHealthChecks || []).length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-bold text-slate-300">Provider Connection Verification:</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 font-mono text-[10px]">
                  {snap.providerHealthChecks.map((hc: any, idx: number) => (
                    <div key={idx} className="p-2.5 rounded-lg bg-[#050810] border border-white/[0.06] space-y-1">
                      <div className="flex items-center justify-between text-amber-300 font-bold">
                        <span>{hc.providerName}</span>
                        <span>{hc.wsConnected ? 'WS CONNECTED' : hc.apiReachable ? 'REST OK' : 'OFFLINE'}</span>
                      </div>
                      <div className="text-slate-400">
                        Prices: {String(hc.pricesReceiving)} | L2 Book: {String(hc.orderBookReceiving)} | Tape: {String(hc.executedTradesReceiving)} | Checksum Fails: {hc.checksumFailures} | Dups: {hc.duplicatesDetected}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {hiddenTabs.length > 0 && (
              <div className="text-[11px] text-amber-300/90 flex items-start gap-2 pt-1">
                <EyeOff className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  {isRTL
                    ? `الأدوات المخفية لعدم توفر بياناتها الحقيقية لهذا الزوج: ${hiddenTabs.join(', ')}`
                    : `Hidden tabs on current pair (provider lacks genuine L2 / real volume / tape): ${hiddenTabs.join(', ')}`}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Explicit LEVEL 2 NOT AVAILABLE Banner when active pair lacks true L2 */}
      {snap && snap.level2Status !== 'AVAILABLE' && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-start sm:items-center gap-2.5 text-rose-200">
            <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
            <div>
              <strong className="font-mono text-rose-300">LEVEL 2 NOT AVAILABLE</strong>
              <p className="text-[11px] text-rose-200/85 mt-0.5">
                {isRTL
                  ? `الزوج ${snap.label} يعمل حالياً على بيانات ${snap.depthLevel} (${snap.providerLabel}). يتم إخفاء Heatmap و Footprint و DOM و Volume Profile بالكامل لعدم وجود دفتر أوامر Level 2 وحجم تنفيذ حقيقي.`
                  : `${snap.label} is running on ${snap.depthLevel} (${snap.providerLabel}). Heatmap, Footprint, L2 DOM, and Volume Profile are hidden because true Level 2 depth and real trade volume are unavailable from this provider.`}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Registered Global Forex Pairs Matrix (All 9 Required Fields) */}
      {showPairsMatrix && availablePairs.length > 0 && (
        <div className="p-4 rounded-2xl sabaa-panel space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold text-slate-200 flex items-center gap-2">
              <Table2 className="w-4 h-4 text-amber-400" />
              <span>
                {isRTL
                  ? `جدول أزواج الفوركس المسجلة ومصادر بياناتها الحقيقية (${availablePairs.length} زوج)`
                  : `Registered Global Forex Pairs & Verified Source Matrix (${availablePairs.length} pairs)`}
              </span>
            </div>
            <span className="text-[10px] font-mono text-slate-400">
              {isRTL ? 'اضغط على أي صف للتبديل' : 'Click any row to inspect'}
            </span>
          </div>
          <div className="overflow-x-auto rounded-xl border border-white/[0.08]">
            <table className="w-full text-[11px] font-mono tabular-nums text-left">
              <thead className="bg-[#050810] text-slate-400 border-b border-white/[0.08]">
                <tr>
                  <th className="py-2 px-2.5">Pair</th>
                  <th className="py-2 px-2.5">Provider</th>
                  <th className="py-2 px-2.5">Provider Symbol</th>
                  <th className="py-2 px-2.5 text-right">Bid</th>
                  <th className="py-2 px-2.5 text-right">Ask</th>
                  <th className="py-2 px-2.5 text-right">Last Price (Source)</th>
                  <th className="py-2 px-2.5">Last Update</th>
                  <th className="py-2 px-2.5">Data Type / Depth Level</th>
                  <th className="py-2 px-2.5">Status / Bot</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {availablePairs.map((p) => {
                  const isSel = p.symbol === snap?.symbol;
                  return (
                    <tr
                      key={p.symbol}
                      onClick={() => void updateSubscription({ activePair: p.symbol })}
                      className={`cursor-pointer transition-colors ${
                        isSel ? 'bg-amber-500/10' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <td className="py-2 px-2.5 font-bold text-slate-100">{p.label}</td>
                      <td className="py-2 px-2.5 text-slate-300 truncate max-w-[180px]">{p.providerLabel}</td>
                      <td className="py-2 px-2.5 text-sky-300">{p.providerSymbol}</td>
                      <td className="py-2 px-2.5 text-right text-emerald-400">
                        {p.bid !== null && p.bid !== undefined ? Number(p.bid).toFixed(p.digits) : '—'}
                      </td>
                      <td className="py-2 px-2.5 text-right text-rose-400">
                        {p.ask !== null && p.ask !== undefined ? Number(p.ask).toFixed(p.digits) : '—'}
                      </td>
                      <td className="py-2 px-2.5 text-right text-amber-300">
                        <div>{p.lastPrice !== null && p.lastPrice !== undefined ? Number(p.lastPrice).toFixed(p.digits) : '—'}</div>
                        <div className="text-[9px] text-slate-500 truncate max-w-[150px]">{p.lastPriceSource}</div>
                      </td>
                      <td className="py-2 px-2.5 text-slate-400">
                        {p.lastUpdated ? new Date(p.lastUpdated).toLocaleTimeString() : '—'}
                      </td>
                      <td className="py-2 px-2.5">
                        <span className={p.hasL2 ? 'text-emerald-300 font-bold' : 'text-slate-400'}>
                          {p.depthLevel}
                        </span>
                        <div className="text-[9px] text-slate-500">{p.dataType}</div>
                      </td>
                      <td className="py-2 px-2.5">
                        <div className="text-slate-200">{p.connectionStatus}</div>
                        <div className="text-[9px] text-sky-300">{p.botState}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Multi-Pair Simultaneous Monitor Strip */}
      <div className="p-4 rounded-2xl sabaa-panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold text-slate-200 flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-400" />
            <span>{isRTL ? 'مراقبة الأزواج العالمية المتعددة (بث مباشر متزامن)' : 'Multi-Pair Global Forex Liquidity Monitor'}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {availablePairs.map((p) => {
              const isMon = (settings.monitoredPairs || []).includes(p.symbol);
              return (
                <button
                  key={p.symbol}
                  type="button"
                  onClick={() => toggleMonitorPair(p.symbol)}
                  className={`px-2 py-1 rounded-md text-[10px] font-mono border cursor-pointer transition-colors ${
                    isMon
                      ? 'bg-amber-500/15 border-amber-400/40 text-amber-200 font-bold'
                      : 'bg-[#050810] border-white/[0.08] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {monitoredPairs.map((mp) => {
            const isActive = mp.symbol === snap?.symbol;
            return (
              <button
                key={mp.symbol}
                type="button"
                onClick={() => void updateSubscription({ activePair: mp.symbol })}
                className={`text-left rtl:text-right p-3.5 rounded-xl border transition-all cursor-pointer space-y-2 ${
                  isActive
                    ? 'sabaa-panel-gold border-amber-400/45'
                    : 'sabaa-well hover:border-white/20'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-black text-xs text-slate-100">{mp.label}</span>
                  <span className="text-[10px] font-mono text-slate-400">{mp.level2Status === 'AVAILABLE' ? 'L2 VERIFIED' : mp.depthLevel}</span>
                </div>
                <div className="flex items-baseline justify-between font-mono tabular-nums">
                  <span className="text-base font-black text-amber-300">
                    {mp.currentPrice !== null && mp.currentPrice !== undefined ? Number(mp.currentPrice).toFixed(mp.symbol.includes('JPY') ? 3 : 5) : '—'}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    POC: {mp.poc ?? 'Gated'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 text-[10px] font-mono tabular-nums pt-1 border-t border-white/[0.06]">
                  <div>
                    <span className="text-slate-500 block">VWAP</span>
                    <span className="text-slate-200">{mp.vwap ?? 'Gated'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Delta</span>
                    <span className={mp.delta > 0 ? 'text-emerald-400' : mp.delta < 0 ? 'text-rose-400' : 'text-slate-400'}>
                      {mp.delta !== null && mp.delta !== undefined ? Number(mp.delta).toFixed(1) : 'Gated'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">L2 Imb</span>
                    <span className="text-sky-300">
                      {mp.imbalanceRatio !== undefined && mp.dataQuality === 'INSTITUTIONAL_L2_AND_TAPE'
                        ? `${(mp.imbalanceRatio * 100).toFixed(0)}%`
                        : 'No L2'}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Bookmap Analysis Workspace */}
      {loading && !snap ? (
        <div className="p-12 rounded-2xl sabaa-panel text-center text-sm text-slate-400 font-mono">
          {isRTL ? 'جاري الاتصال بمزود سيولة الفوركس وتشغيل محرك Python...' : 'Connecting Global Forex liquidity feed & Python engine...'}
        </div>
      ) : !snap ? (
        <div className="p-10 rounded-2xl sabaa-panel text-center space-y-2">
          <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
          <p className="text-sm font-bold text-slate-200">
            {isRTL ? 'لا توجد أزواج فوركس عالمية متاحة ببيانات حقيقية حالياً.' : 'No Global Forex pairs currently have verified live market data.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left 8 Cols: Dynamic 12-Tab Institutional Workspace */}
          <div className="xl:col-span-8 space-y-4">
            <div className="p-2 rounded-2xl sabaa-panel flex flex-wrap gap-1.5">
              {enabledTabs.map((tab) => {
                const active = activeSubTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveSubTab(tab)}
                    className={`px-3 py-2 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer ${
                      active
                        ? 'sabaa-btn-gold'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                    }`}
                  >
                    {tab}
                  </button>
                );
              })}
            </div>

            <div className="p-5 rounded-2xl sabaa-panel space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
                <div>
                  <h3 className="text-sm font-black font-mono text-slate-100">
                    {snap.label} — {activeSubTab}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {snap.capabilities?.tabSupport?.[activeSubTab]?.reason}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 font-mono tabular-nums text-xs">
                  {(activeSubTab === 'Heatmap' || activeSubTab === 'Bubbles') && (
                    <button
                      type="button"
                      onClick={() => setShowCandlesOverlay((v) => !v)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer border transition-colors ${
                        showCandlesOverlay
                          ? 'bg-amber-500/15 text-amber-300 border-amber-400/40'
                          : 'bg-[#050810] text-slate-400 border-white/10'
                      }`}
                    >
                      <CandlestickChart className="w-3.5 h-3.5" />
                      <span>{isRTL ? 'الشموع' : 'Candles'}</span>
                    </button>
                  )}
                  <span className="text-slate-400">
                    Price: <strong className="text-amber-300">{snap.currentPrice ? Number(snap.currentPrice).toFixed(digits) : '—'}</strong>
                  </span>
                  {snap.depth?.bestBid && snap.depth?.bestAsk && (
                    <span className="text-slate-400">
                      Bid/Ask:{' '}
                      <strong className="text-emerald-400">{Number(snap.depth.bestBid).toFixed(digits)}</strong>
                      {' / '}
                      <strong className="text-rose-400">{Number(snap.depth.bestAsk).toFixed(digits)}</strong>
                    </span>
                  )}
                </div>
              </div>

              {/* Active Pair Live Candle OHLC + 1s Countdown HUD */}
              {(snap.candles || []).length > 0 && (() => {
                const lastC = snap.candles[snap.candles.length - 1];
                const tfSec = Number(snap.timeframe || settings.timeframe || 60);
                const rem = Math.max(0, tfSec - (tickNowSec % tfSec));
                const cd = `${String(Math.floor(rem / 60)).padStart(2, '0')}:${String(rem % 60).padStart(2, '0')}`;
                const bull = Number(lastC.close) >= Number(lastC.open);
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#050810] border border-white/[0.06] text-[11px] font-mono tabular-nums">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-bold text-amber-300 flex items-center gap-1">
                        <CandlestickChart className="w-3.5 h-3.5" />
                        <span>{snap.label}</span>
                      </span>
                      <span className="text-slate-400">O: <strong className="text-slate-200">{Number(lastC.open).toFixed(digits)}</strong></span>
                      <span className="text-slate-400">H: <strong className="text-emerald-400">{Number(lastC.high).toFixed(digits)}</strong></span>
                      <span className="text-slate-400">L: <strong className="text-rose-400">{Number(lastC.low).toFixed(digits)}</strong></span>
                      <span className="text-slate-400">C: <strong className={bull ? 'text-emerald-400' : 'text-rose-400'}>{Number(lastC.close).toFixed(digits)}</strong></span>
                    </div>
                    <span className="text-sky-300 font-bold">
                      {isRTL ? `إغلاق الشمعة: ${cd}` : `Candle Close: ${cd}`}
                    </span>
                  </div>
                );
              })()}

              {(activeSubTab === 'Heatmap' ||
                activeSubTab === 'Candles' ||
                activeSubTab === 'Bubbles' ||
                activeSubTab === 'VWAP' ||
                activeSubTab === 'POC' ||
                activeSubTab === 'Volume Profile' ||
                activeSubTab === 'Delta' ||
                activeSubTab === 'CVD') && (
                <BookmapCanvas
                  mode={activeSubTab}
                  snapshot={snap}
                  isRTL={isRTL}
                  showCandlesOverlay={showCandlesOverlay}
                />
              )}

              {/* Order Book Level Lifecycles & Add/Modify/Remove Ledger on Heatmap */}
              {activeSubTab === 'Heatmap' && snap.heatmap?.available && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  <div className="p-3 rounded-xl sabaa-well space-y-2">
                    <div className="text-[11px] font-bold text-slate-200">
                      {isRTL ? 'ثبات مستويات السيولة (Level Persistence)' : 'L2 Resting Level Persistence'}
                    </div>
                    <div className="max-h-[200px] overflow-y-auto space-y-1 font-mono text-[10px] tabular-nums">
                      {(snap.heatmap?.levelLifecycles || []).slice(0, 12).map((lc: any, i: number) => (
                        <div key={i} className="flex items-center justify-between px-2 py-1 rounded bg-white/[0.02]">
                          <span className={lc.side === 'BID' ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                            {lc.side} {Number(lc.price).toFixed(digits)}
                          </span>
                          <span className="text-slate-200">Sz: {Number(lc.currentSize).toFixed(0)}</span>
                          <span className="text-amber-300">{Math.round((lc.persistenceMs || 0) / 1000)}s · +{Number(lc.addedSizeTotal || 0).toFixed(0)}/-{Number(lc.pulledSizeTotal || 0).toFixed(0)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl sabaa-well space-y-2">
                    <div className="text-[11px] font-bold text-slate-200">
                      {isRTL ? 'تغييرات دفتر الأوامر (إضافة / تعديل / سحب)' : 'Real-Time Book Events (Add / Modify / Remove)'}
                    </div>
                    <div className="max-h-[200px] overflow-y-auto space-y-1 font-mono text-[10px] tabular-nums">
                      {(snap.heatmap?.recentBookChanges || []).slice(-12).reverse().map((ev: any, i: number) => (
                        <div key={i} className="flex items-center justify-between px-2 py-1 rounded bg-white/[0.02]">
                          <span className={ev.type === 'REMOVED' ? 'text-rose-300' : ev.type === 'ADDED' ? 'text-emerald-300' : 'text-sky-300'}>
                            {ev.type} {ev.side} @ {Number(ev.price).toFixed(digits)}
                          </span>
                          <span className="text-amber-300">
                            {ev.sizeDelta > 0 ? `+${Number(ev.sizeDelta).toFixed(0)}` : Number(ev.sizeDelta).toFixed(0)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* POC / Volume Profile numerical breakdown */}
              {(activeSubTab === 'POC' || activeSubTab === 'Volume Profile') && snap.volumeProfile?.available && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums text-xs">
                  <div className="p-3 rounded-xl sabaa-well">
                    <span className="text-[10px] text-slate-500 block">POC Level</span>
                    <span className="text-sm font-black text-amber-300">{Number(snap.volumeProfile.poc).toFixed(digits)}</span>
                  </div>
                  <div className="p-3 rounded-xl sabaa-well">
                    <span className="text-[10px] text-slate-500 block">Value Area High (VAH)</span>
                    <span className="text-sm font-black text-emerald-400">{Number(snap.volumeProfile.vah).toFixed(digits)}</span>
                  </div>
                  <div className="p-3 rounded-xl sabaa-well">
                    <span className="text-[10px] text-slate-500 block">Value Area Low (VAL)</span>
                    <span className="text-sm font-black text-rose-400">{Number(snap.volumeProfile.val).toFixed(digits)}</span>
                  </div>
                  <div className="p-3 rounded-xl sabaa-well">
                    <span className="text-[10px] text-slate-500 block">Verified Basis</span>
                    <span className="text-[11px] font-bold text-sky-300">{snap.volumeProfile.volumeBasis}</span>
                  </div>
                </div>
              )}

              {/* Footprint Tab (with Bid/Ask Executed, Delta, Imbalance %, Trade Count, Execution Time) */}
              {activeSubTab === 'Footprint' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[460px] overflow-y-auto">
                  {(snap.footprint?.bars || []).slice(-6).reverse().map((bar: any) => (
                    <div key={bar.ts} className="p-3 rounded-xl sabaa-well space-y-2 text-[11px] font-mono tabular-nums">
                      <div className="flex items-center justify-between border-b border-white/[0.06] pb-1.5">
                        <span className="text-slate-400">
                          {new Date(bar.executionTimestamp || bar.ts).toLocaleTimeString()} · {bar.tradeCount} trades
                        </span>
                        <span className={bar.delta >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                          Δ {bar.delta >= 0 ? '+' : ''}{Number(bar.delta).toFixed(1)} ({bar.imbalancePct >= 0 ? '+' : ''}{bar.imbalancePct}%)
                        </span>
                      </div>
                      <div className="grid grid-cols-5 text-[9px] text-slate-500 px-2">
                        <span className="text-right">Bid Exec</span>
                        <span className="text-center">Price</span>
                        <span className="text-left">Ask Exec</span>
                        <span className="text-right">Imb%</span>
                        <span className="text-right">Cnt</span>
                      </div>
                      <div className="space-y-1">
                        {(bar.levels || []).slice(0, 10).map((lvl: any) => (
                          <div
                            key={lvl.price}
                            className={`grid grid-cols-5 items-center px-2 py-0.5 rounded text-[10px] ${
                              lvl.price === bar.poc ? 'bg-amber-500/15 border border-amber-400/30' : 'bg-white/[0.02]'
                            }`}
                          >
                            <span className="text-rose-400 text-right">{Number(lvl.bidExecutedVolume ?? lvl.bidVol).toFixed(1)}</span>
                            <span className="text-slate-200 font-bold text-center">{Number(lvl.price).toFixed(digits)}</span>
                            <span className="text-emerald-400 text-left">{Number(lvl.askExecutedVolume ?? lvl.askVol).toFixed(1)}</span>
                            <span className={`text-right ${(lvl.imbalancePct || 0) >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                              {lvl.imbalancePct ?? 0}%
                            </span>
                            <span className="text-right text-slate-400">{lvl.tradeCount ?? 1}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Liquidity Zones Tab (Resting Walls vs Pulled Liquidity) */}
              {activeSubTab === 'Liquidity Zones' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold text-slate-200">
                      {isRTL ? 'تجمعات السيولة المرصودة (أوامر معلقة Level 2)' : 'Observed L2 Resting Liquidity Clusters'}
                    </h4>
                    <div className="space-y-1.5 max-h-[340px] overflow-y-auto">
                      {(snap.liquidityZones?.zones || []).map((z: any, i: number) => (
                        <div key={i} className="p-2.5 rounded-xl sabaa-well flex items-center justify-between text-xs font-mono tabular-nums">
                          <div>
                            <span className={z.side.includes('BID') ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                              {z.side}
                            </span>
                            <span className="text-[10px] text-slate-500 block">{z.origin}</span>
                          </div>
                          <div className="text-right">
                            <div className="text-slate-100 font-bold">{Number(z.price).toFixed(digits)}</div>
                            <div className="text-[10px] text-amber-300">Size: {Number(z.size).toFixed(2)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold text-slate-200">
                      {isRTL ? 'السيولة المسحوبة أو المعدلة دون تنفيذ' : 'Pulled / Cancelled Resting Liquidity (Unexecuted)'}
                    </h4>
                    <div className="space-y-1.5 max-h-[340px] overflow-y-auto">
                      {(snap.liquidityZones?.pulledEvents || []).length === 0 ? (
                        <div className="p-4 rounded-xl sabaa-well text-xs text-slate-400">
                          {isRTL
                            ? 'لم يتم رصد عمليات سحب أوامر كبيرة غير منفذة في النافذة الحالية.'
                            : 'No major unexecuted resting order cancellations detected in the current window.'}
                        </div>
                      ) : (
                        snap.liquidityZones.pulledEvents.map((ev: any, i: number) => (
                          <div key={i} className="p-2.5 rounded-xl sabaa-well flex items-center justify-between text-xs font-mono tabular-nums">
                            <span className={ev.side === 'BID' ? 'text-emerald-400' : 'text-rose-400'}>
                              PULLED {ev.side} @ {Number(ev.price).toFixed(digits)}
                            </span>
                            <span className="text-amber-300">-{Number(ev.pulledSize).toFixed(1)}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* DOM / TPO Tab */}
              {activeSubTab === 'DOM / TPO' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {snap.capabilities?.hasL2Dom ? (
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-slate-200">Level 2 DOM Ladder</h4>
                      <div className="space-y-1 max-h-[360px] overflow-y-auto font-mono text-[11px] tabular-nums">
                        {(snap.depth?.asks || []).slice(0, 10).reverse().map((a: any) => (
                          <div key={`a-${a.price}`} className="flex justify-between px-3 py-1 rounded bg-rose-500/10 border border-rose-500/20">
                            <span className="text-rose-300">{Number(a.price).toFixed(digits)}</span>
                            <span className="text-slate-200">{Number(a.size).toFixed(2)}</span>
                          </div>
                        ))}
                        {(snap.depth?.bids || []).slice(0, 10).map((b: any) => (
                          <div key={`b-${b.price}`} className="flex justify-between px-3 py-1 rounded bg-emerald-500/10 border border-emerald-500/20">
                            <span className="text-emerald-300">{Number(b.price).toFixed(digits)}</span>
                            <span className="text-slate-200">{Number(b.size).toFixed(2)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl sabaa-well border border-rose-500/25 text-xs text-rose-300 font-mono">
                      LEVEL 2 NOT AVAILABLE — L2 DOM Ladder hidden cleanly.
                    </div>
                  )}
                  {snap.tpo?.available && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-slate-200">
                        TPO Market Profile (POC: {Number(snap.tpo.tpoPoc).toFixed(digits)})
                      </h4>
                      <div className="space-y-1 max-h-[360px] overflow-y-auto font-mono text-[11px] tabular-nums">
                        {(snap.tpo.rows || []).map((r: any, idx: number) => (
                          <div key={idx} className="flex items-center gap-2 px-2 py-0.5 rounded bg-white/[0.02]">
                            <span className="w-20 text-slate-400">{Number(r.price).toFixed(digits)}</span>
                            <span className="text-amber-300 tracking-widest truncate">{r.letters}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Bid & Ask Tab */}
              {activeSubTab === 'Bid & Ask' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono tabular-nums">
                    <div className="p-4 rounded-xl sabaa-well border border-emerald-500/25">
                      <span className="text-[11px] text-slate-400 block">Best Bid</span>
                      <span className="text-xl font-black text-emerald-400">
                        {snap.depth?.bestBid ? Number(snap.depth.bestBid).toFixed(digits) : '—'}
                      </span>
                      <span className="text-[10px] text-slate-500 block mt-1">
                        Total Bid Resting: {snap.capabilities?.hasL2Depth ? (snap.depth?.totalBidLiquidity ?? 0) : 'BBO L1 Only'}
                      </span>
                    </div>
                    <div className="p-4 rounded-xl sabaa-well border border-amber-500/25">
                      <span className="text-[11px] text-slate-400 block">Spread & Imbalance</span>
                      <span className="text-xl font-black text-amber-300">
                        {snap.depth?.spread !== null && snap.depth?.spread !== undefined ? snap.depth.spread : '—'}
                      </span>
                      <span className="text-[10px] text-slate-400 block mt-1">
                        L2 Imbalance: {snap.capabilities?.hasL2Depth ? `${((snap.depth?.imbalanceRatio || 0) * 100).toFixed(1)}%` : 'No L2'}
                      </span>
                    </div>
                    <div className="p-4 rounded-xl sabaa-well border border-rose-500/25">
                      <span className="text-[11px] text-slate-400 block">Best Ask</span>
                      <span className="text-xl font-black text-rose-400">
                        {snap.depth?.bestAsk ? Number(snap.depth.bestAsk).toFixed(digits) : '—'}
                      </span>
                      <span className="text-[10px] text-slate-500 block mt-1">
                        Total Ask Resting: {snap.capabilities?.hasL2Depth ? (snap.depth?.totalAskLiquidity ?? 0) : 'BBO L1 Only'}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Time & Sales Tab */}
              {activeSubTab === 'Time & Sales' && (
                <div className="max-h-[400px] overflow-y-auto rounded-xl border border-white/[0.08]">
                  <table className="w-full text-xs font-mono tabular-nums">
                    <thead className="bg-[#050810] text-slate-400 sticky top-0">
                      <tr>
                        <th className="py-2 px-3 text-left">Time</th>
                        <th className="py-2 px-3 text-left">Side (Aggressor)</th>
                        <th className="py-2 px-3 text-right">Price</th>
                        <th className="py-2 px-3 text-right">Executed Qty</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {(snap.timeAndSales?.trades || []).map((t: any) => (
                        <tr key={t.tradeId} className="hover:bg-white/[0.02]">
                          <td className="py-1.5 px-3 text-slate-400">{new Date(t.ts).toLocaleTimeString()}</td>
                          <td className={`py-1.5 px-3 font-bold uppercase ${t.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {t.side}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-100">{Number(t.price).toFixed(digits)}</td>
                          <td className="py-1.5 px-3 text-right text-amber-300">{Number(t.qty).toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Right 4 Cols: SBAA AUTO ANALYSIS BOT + Educational Liquidity Analysis + Auto-Trader */}
          <div className="xl:col-span-4 space-y-4">
            {/* Dedicated SBAA AUTO ANALYSIS BOT Panel */}
            <div className="p-5 rounded-2xl sabaa-panel border border-sky-500/25 space-y-3">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                <div className="flex items-center gap-2">
                  <Bot className="w-4 h-4 text-sky-400" />
                  <h3 className="text-sm font-black font-mono text-slate-100">
                    SBAA AUTO ANALYSIS BOT
                  </h3>
                </div>
                <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${getBotBadgeStyle(autoBot?.status)}`}>
                  {autoBot?.status || 'INSUFFICIENT DATA'}
                </span>
              </div>

              <p className="text-[11px] text-slate-300 leading-relaxed">
                {isRTL ? autoBot?.summaryAr : autoBot?.summaryEn}
              </p>

              {/* Accept / Reject Reasons */}
              <div className="space-y-1.5 text-[10px] font-mono">
                {(autoBot?.acceptReasons || []).map((r: string, i: number) => (
                  <div key={`acc-${i}`} className="flex items-start gap-1.5 text-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{r}</span>
                  </div>
                ))}
                {(autoBot?.rejectReasons || []).map((r: string, i: number) => (
                  <div key={`rej-${i}`} className="flex items-start gap-1.5 text-rose-300">
                    <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{r}</span>
                  </div>
                ))}
              </div>

              {/* Bot Real-Time Observations */}
              {(autoBot?.observations || []).length > 0 && (
                <div className="space-y-2 pt-1">
                  {(autoBot.observations || []).map((ob: any) => (
                    <div key={ob.key} className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                      <div className="text-[11px] font-bold text-amber-300">{isRTL ? ob.titleAr : ob.titleEn}</div>
                      <div className="text-[11px] text-slate-300 font-mono">{isRTL ? ob.detailAr : ob.detailEn}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Recent Accept/Reject Audit Ledger */}
              {autoAnalysisLogs.length > 0 && (
                <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                  <div className="text-[10px] font-bold text-slate-400 font-mono uppercase">
                    {isRTL ? 'سجل قرارات البوت التحليلي' : 'Bot Decision Ledger'}
                  </div>
                  <div className="max-h-[140px] overflow-y-auto space-y-1 font-mono text-[10px]">
                    {autoAnalysisLogs.slice(0, 8).map((log: any, idx: number) => (
                      <div key={idx} className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#050810] border border-white/[0.05]">
                        <span className={log.decision === 'ACCEPT' ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                          {log.symbol} · {log.status}
                        </span>
                        <span className="text-slate-400 truncate max-w-[160px]">{log.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Educational Panel (ZERO trade recommendations) */}
            <div className="p-5 rounded-2xl sabaa-panel space-y-3.5">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-sky-400" />
                  <h3 className="text-sm font-black text-slate-100">
                    {isRTL ? 'التحليل التعليمي للسيولة' : 'Educational Liquidity Analysis'}
                  </h3>
                </div>
                <span className="text-[10px] font-mono text-sky-300">NON-ADVISORY</span>
              </div>

              <div className="p-2.5 rounded-lg bg-sky-500/10 border border-sky-500/25 text-[11px] text-sky-200">
                {isRTL ? snap.educationalAnalysis?.disclaimerAr : snap.educationalAnalysis?.disclaimerEn}
              </div>

              <div className="space-y-2.5">
                {(snap.educationalAnalysis?.questions || []).map((q: any) => (
                  <div key={q.id} className="p-3 rounded-xl sabaa-well space-y-1">
                    <div className="text-xs font-bold text-amber-300">{isRTL ? q.qAr : q.qEn}</div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">{isRTL ? q.aAr : q.aEn}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Bookmap Auto-Trader Execution Slot Card */}
            <div className="p-5 rounded-2xl sabaa-panel-gold space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-amber-400" />
                  <h3 className="text-sm font-black text-slate-100">
                    {isRTL ? 'خانة التداول الآلي: Bookmap' : 'Auto-Trader Slot: Bookmap'}
                  </h3>
                </div>
                <span
                  className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                    snap.autoTraderSignal?.eligible
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-white/[0.05] text-slate-300 border-white/10'
                  }`}
                >
                  {snap.autoTraderSignal?.signal || 'WAIT'}
                </span>
              </div>

              <p className="text-[11px] text-slate-300 leading-relaxed">
                {isRTL ? snap.autoTraderSignal?.reasonAr : snap.autoTraderSignal?.reasonEn}
              </p>

              {onNavigateTab && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('autotrader')}
                  className="w-full py-2.5 rounded-xl sabaa-btn-gold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{isRTL ? 'إدارة وتفعيل التداول الآلي Bookmap' : 'Configure & Run Bookmap Auto-Trader'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
