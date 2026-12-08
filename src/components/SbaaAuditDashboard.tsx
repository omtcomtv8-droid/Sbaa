import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  FileText,
  FlaskConical,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SkipForward,
  Sliders,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { authFetch } from '../lib/installAuthenticatedFetch';

interface SbaaAuditDashboardProps {
  activeAsset: string;
  timeframe: number;
}

interface ParityRow {
  indicator: string;
  tsValue: string;
  pyValue: string;
  delta: number | null;
  tolerance: number;
  passed: boolean;
  notes: string;
}

interface ComponentAuditItem {
  index: number;
  id: string;
  strategyId: string;
  nameEn: string;
  nameAr: string;
  category: string;
  files: string[];
  minBars: number;
  recommendedBars: number;
  mathDefinition: string;
  componentRole: string;
  requiredInputs: string;
  actualEquationsInCode: string;
  defaultSettings: Record<string, string | number | boolean>;
  knownLimitations: string[];
  requiredTests: string[];
  docPath: string;
  status: string;
  liveResult?: {
    signal: string;
    confidence: number;
    score: number;
    dataValid: boolean;
    reasons: string[];
  };
  parityCheck?: {
    checked: boolean;
    passed: boolean;
    tsValue?: string;
    pyValue?: string;
    maxDelta?: number;
  };
}

interface AuditStatusPayload {
  generatedAt: number;
  asset: string;
  timeframe: number;
  dataOrigin: string;
  dataOriginLabel: string;
  closedCandlesCount: number;
  runtime: {
    nodeVersion: string;
    pythonVersion: string;
    pythonThirdPartyLibs: string[];
    tsExternalIndicatorLibs: string[];
    note: string;
  };
  sbaaLiveState: {
    engineState: string;
    decision: string;
    score: number;
    isStaleData: boolean;
  } | null;
  parityRows: ParityRow[];
  components: ComponentAuditItem[];
}

interface SelfTestResult {
  name: string;
  category: string;
  passed: boolean;
  details: string;
}

interface SelfTestPayload {
  executedAt: number;
  nodeVersion: string;
  pythonVersion: string;
  dataOrigin: string;
  candleCount: number;
  parityRows: ParityRow[];
  tests: SelfTestResult[];
  passedCount: number;
  totalCount: number;
}

interface BacktestStep {
  index: number;
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isClosed: boolean;
  ema9: number | null;
  ema21: number | null;
  ema50: number | null;
  ema200: number | null;
  sma20: number | null;
  sma50: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  supertrendLine: number | null;
  supertrendTrend: 'BULLISH' | 'BEARISH' | null;
  sar: number | null;
  donchianHigh: number | null;
  donchianLow: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHist: number | null;
  atr14: number | null;
  adx14: number | null;
  stochK: number | null;
  stochD: number | null;
  cci20: number | null;
  sbaaDecision: 'BUY' | 'SELL' | 'WAIT';
  sbaaScore: number;
  primaryPattern: string | null;
}

interface EducationalBacktestPayload {
  asset: string;
  timeframe: number;
  dataOrigin: string;
  dataOriginLabel: string;
  faultInjection: 'none' | 'insufficient_data' | 'forming_unclosed_candle' | 'corrupted_nan';
  faultSummary: string;
  totalCandles: number;
  closedCandlesCount: number;
  activeStepIndex: number;
  steps: BacktestStep[];
  pivots: { pivot: number; r1: number; r2: number; s1: number; s2: number } | null;
  fibonacci: { level382: number; level500: number; level618: number } | null;
  ichimoku: { tenkan: number; kijun: number; senkouSpanA: number; senkouSpanB: number } | null;
  strategyVotesAtStep: Array<{
    strategyId: string;
    strategyName: string;
    signal: string;
    confidence: number;
    score: number;
    dataValid: boolean;
    reasons: string[];
  }>;
  parityAtStep: ParityRow[];
}

type OverlayKey = 'ema9' | 'ema21' | 'bb' | 'supertrend' | 'sar' | 'donchian' | 'pivots';
type OscillatorKey = 'rsi14' | 'macd' | 'stoch' | 'adx14' | 'cci20';

interface QuantStrategyEvalRow {
  strategyId: string;
  strategyName: string;
  category: string;
  dataQualityScore: number;
  validBarRatio: number;
  sampleStats: {
    totalTrades: number;
    wins: number;
    losses: number;
    draws: number;
    trainTrades: number;
    valTrades: number;
    oosTrades: number;
    regimeMatchedTrades: number;
  };
  trainWinRate: number;
  trainExpectancyR: number;
  valWinRate: number;
  oosWinRate: number;
  oosExpectancyR: number;
  trainOosGapPct: number;
  stabilityScore: number;
  maxDrawdownR: number;
  maxConsecutiveLosses: number;
  sensitivityScore: number;
  sensitivityFragile: boolean;
  regimeMatchScore: number;
  quantScore: number;
  eligible: boolean;
  exclusionCode: string | null;
  exclusionReasonAr: string | null;
  exclusionReasonEn: string | null;
  currentCandleSignal: 'UP' | 'DOWN' | 'WAIT';
  currentCandleScore: number;
}

interface QuantDecisionReport {
  decisionId: string;
  timestamp: number;
  asset: string;
  timeframe: number;
  status: 'SELECTED' | 'NO RELIABLE STRATEGY' | 'INSUFFICIENT DATA';
  canSelect: boolean;
  inputHash: string;
  evaluationPeriod: {
    startTime: number;
    endTime: number;
    totalInputCandles: number;
    validClosedCandles: number;
    warmupBars: number;
    evaluableBars: number;
    trainBars: number;
    validationBars: number;
    oosTestBars: number;
  };
  dataQuality: {
    score: number;
    validClosedCount: number;
    corruptCount: number;
    unclosedExcludedCount: number;
    nonMonotonicCount: number;
    statusLabel: string;
  };
  marketRegime: {
    regime: string;
    label: string;
    labelAr: string;
    descriptionAr: string;
    trendBias: string;
    volatilityState: string;
    metrics?: {
      adx: number | null;
      atrRatio: number | null;
      bandwidth: number | null;
      emaSpreadAtr: number | null;
    };
  };
  criteriaWeights: Record<string, number>;
  selectedStrategy: {
    strategyId: string;
    strategyName: string;
    quantScore: number;
    oosWinRate: number;
    oosExpectancyR: number;
    stabilityScore: number;
    maxDrawdownR: number;
    sensitivityScore: number;
    regimeMatchScore: number;
    currentSignal: 'UP' | 'DOWN' | 'WAIT';
    selectionReasonAr: string;
    selectionReasonEn: string;
  } | null;
  evaluatedStrategies: QuantStrategyEvalRow[];
  excludedStrategies: Array<{
    strategyId: string;
    strategyName: string;
    reasonCode: string;
    reasonAr: string;
    reasonEn: string;
  }>;
  summaryReasonAr: string;
  summaryReasonEn: string;
}

interface QuantSelectionApiPayload {
  success: boolean;
  dataOrigin: string;
  dataOriginLabel: string;
  report: QuantDecisionReport;
  logs: QuantDecisionReport[];
}

export const SbaaAuditDashboard: React.FC<SbaaAuditDashboardProps> = ({ activeAsset, timeframe }) => {
  const { isRTL } = useLanguage();

  const [activeMode, setActiveMode] = useState<'inventory' | 'lab' | 'tests' | 'quant'>('inventory');
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [auditStatus, setAuditStatus] = useState<AuditStatusPayload | null>(null);

  // Auto Quant Engine state
  const [quantLoading, setQuantLoading] = useState(false);
  const [quantError, setQuantError] = useState<string | null>(null);
  const [quantData, setQuantData] = useState<QuantSelectionApiPayload | null>(null);
  const [quantUseFixture, setQuantUseFixture] = useState(false);
  const [quantIncludePython, setQuantIncludePython] = useState(true);

  // Inventory filters & expanded row
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [expandedCompId, setExpandedCompId] = useState<string | null>('ema_trend');

  // Live Self-Tests state
  const [runningTests, setRunningTests] = useState(false);
  const [testReport, setTestReport] = useState<SelfTestPayload | null>(null);

  // Educational Backtest Lab state
  const [labLoading, setLabLoading] = useState(false);
  const [labData, setLabData] = useState<EducationalBacktestPayload | null>(null);
  const [faultMode, setFaultMode] = useState<'none' | 'insufficient_data' | 'forming_unclosed_candle' | 'corrupted_nan'>('none');
  const [stepCursor, setStepCursor] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [selectedOscillator, setSelectedOscillator] = useState<OscillatorKey>('rsi14');
  const [overlays, setOverlays] = useState<Record<OverlayKey, boolean>>({
    ema9: true,
    ema21: true,
    bb: true,
    supertrend: false,
    sar: false,
    donchian: false,
    pivots: false,
  });

  const fetchAuditStatus = useCallback(async () => {
    setLoadingStatus(true);
    setStatusError(null);
    try {
      const res = await authFetch(
        `/api/sbaa/audit/status?asset=${encodeURIComponent(activeAsset)}&timeframe=${timeframe}`
      );
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to load SBAA audit report');
      }
      setAuditStatus(data);
    } catch (err: any) {
      setStatusError(err?.message || 'Audit fetch error');
    } finally {
      setLoadingStatus(false);
    }
  }, [activeAsset, timeframe]);

  const handleRunSelfTests = useCallback(async () => {
    setRunningTests(true);
    try {
      const res = await authFetch('/api/sbaa/audit/run-tests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset: activeAsset, timeframe }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setTestReport(data);
      }
    } finally {
      setRunningTests(false);
    }
  }, [activeAsset, timeframe]);

  const fetchLabSimulation = useCallback(
    async (nextFault: typeof faultMode, targetStep?: number) => {
      setLabLoading(true);
      try {
        const res = await authFetch('/api/sbaa/audit/backtest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            asset: activeAsset,
            timeframe,
            faultInjection: nextFault,
            stepLimit: targetStep,
          }),
        });
        const data = await res.json();
        if (res.ok && data?.success) {
          setLabData(data);
          setStepCursor(
            typeof targetStep === 'number'
              ? targetStep
              : Math.max(0, (data.steps?.length ?? 1) - 1)
          );
        }
      } finally {
        setLabLoading(false);
      }
    },
    [activeAsset, timeframe]
  );

  const fetchQuantSelection = useCallback(
    async (persistEval = false, forceFixture = quantUseFixture) => {
      setQuantLoading(true);
      setQuantError(null);
      try {
        const res = persistEval
          ? await authFetch('/api/sbaa/quant-selection/evaluate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                asset: activeAsset,
                timeframe,
                includePythonTrendPro: quantIncludePython,
                useFixture: forceFixture,
              }),
            })
          : await authFetch(
              `/api/sbaa/quant-selection?asset=${encodeURIComponent(activeAsset)}&timeframe=${timeframe}&includePython=${
                quantIncludePython ? '1' : '0'
              }&useFixture=${forceFixture ? '1' : '0'}`
            );
        const data = await res.json();
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || 'Failed to load Quant Strategy Selector report');
        }
        setQuantData(data);
      } catch (err: any) {
        setQuantError(err?.message || 'Quant selector fetch failed');
      } finally {
        setQuantLoading(false);
      }
    },
    [activeAsset, timeframe, quantIncludePython, quantUseFixture]
  );

  useEffect(() => {
    void fetchAuditStatus();
  }, [fetchAuditStatus]);

  useEffect(() => {
    if (activeMode === 'lab' && !labData && !labLoading) {
      void fetchLabSimulation(faultMode);
    }
    if (activeMode === 'tests' && !testReport && !runningTests) {
      void handleRunSelfTests();
    }
    if (activeMode === 'quant' && !quantData && !quantLoading) {
      void fetchQuantSelection(false);
    }
  }, [activeMode, labData, labLoading, faultMode, fetchLabSimulation, testReport, runningTests, handleRunSelfTests, quantData, quantLoading, fetchQuantSelection]);

  // Playback timer for Educational Lab
  useEffect(() => {
    if (!isPlaying || !labData || labData.steps.length === 0) return;
    const timer = setInterval(() => {
      setStepCursor((prev) => {
        if (prev >= labData.steps.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 350);
    return () => clearInterval(timer);
  }, [isPlaying, labData]);

  const filteredComponents = useMemo(() => {
    const comps = auditStatus?.components || [];
    return comps.filter((c) => {
      if (categoryFilter !== 'ALL' && c.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          c.nameEn.toLowerCase().includes(q) ||
          c.nameAr.toLowerCase().includes(q) ||
          c.id.toLowerCase().includes(q) ||
          c.files.some((f) => f.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [auditStatus, categoryFilter, searchQuery]);

  const categories = ['ALL', 'Trend', 'Momentum', 'Oscillator', 'Volatility', 'Structure', 'Price Action', 'Multi-Timeframe'];

  const visibleSteps = useMemo(() => {
    if (!labData) return [];
    const endIdx = Math.min(stepCursor + 1, labData.steps.length);
    return labData.steps.slice(Math.max(0, endIdx - 50), endIdx);
  }, [labData, stepCursor]);

  const currentStep: BacktestStep | null = useMemo(() => {
    if (!labData || labData.steps.length === 0) return null;
    return labData.steps[Math.min(stepCursor, labData.steps.length - 1)] || null;
  }, [labData, stepCursor]);

  const toggleOverlay = (key: OverlayKey) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Compute SVG geometry for the causal candlestick chart
  const chartGeom = useMemo(() => {
    if (visibleSteps.length === 0) return null;
    const width = 820;
    const height = 280;
    const padX = 14;
    const padY = 18;

    const prices: number[] = [];
    for (const s of visibleSteps) {
      if (Number.isFinite(s.high)) prices.push(s.high);
      if (Number.isFinite(s.low)) prices.push(s.low);
      if (overlays.bb && s.bbUpper !== null) prices.push(s.bbUpper);
      if (overlays.bb && s.bbLower !== null) prices.push(s.bbLower);
      if (overlays.donchian && s.donchianHigh !== null) prices.push(s.donchianHigh);
      if (overlays.donchian && s.donchianLow !== null) prices.push(s.donchianLow);
    }
    const rawMin = prices.length > 0 ? Math.min(...prices) : 1;
    const rawMax = prices.length > 0 ? Math.max(...prices) : 2;
    const padRange = Math.max((rawMax - rawMin) * 0.08, 1e-5);
    const minP = rawMin - padRange;
    const maxP = rawMax + padRange;
    const span = Math.max(maxP - minP, 1e-6);

    const xFor = (idx: number) =>
      padX + ((idx + 0.5) / Math.max(visibleSteps.length, 1)) * (width - padX * 2);
    const yFor = (p: number) =>
      height - padY - ((p - minP) / span) * (height - padY * 2);

    const buildPath = (getter: (s: BacktestStep) => number | null) => {
      const pts: string[] = [];
      visibleSteps.forEach((s, idx) => {
        const val = getter(s);
        if (val !== null && Number.isFinite(val)) {
          pts.push(`${pts.length === 0 ? 'M' : 'L'}${xFor(idx).toFixed(1)},${yFor(val).toFixed(1)}`);
        }
      });
      return pts.join(' ');
    };

    return {
      width,
      height,
      minP,
      maxP,
      barWidth: Math.max(3, Math.min(11, (width - padX * 2) / Math.max(visibleSteps.length, 1) - 2)),
      xFor,
      yFor,
      ema9Path: buildPath((s) => s.ema9),
      ema21Path: buildPath((s) => s.ema21),
      bbUpperPath: buildPath((s) => s.bbUpper),
      bbMiddlePath: buildPath((s) => s.bbMiddle),
      bbLowerPath: buildPath((s) => s.bbLower),
      supertrendPath: buildPath((s) => s.supertrendLine),
      donchianHighPath: buildPath((s) => s.donchianHigh),
      donchianLowPath: buildPath((s) => s.donchianLow),
    };
  }, [visibleSteps, overlays]);

  return (
    <div id="sbaa-audit-dashboard" className="space-y-6" dir={isRTL ? 'rtl' : 'ltr'}>
      {/* Header Zone (No pill clusters, crisp typographic hierarchy) */}
      <div className="bg-[#070B14] border border-white/[0.08] rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2 font-mono tabular-nums">
            <span>{activeAsset}</span>
            <span aria-hidden="true">·</span>
            <span>{timeframe}s</span>
            <span aria-hidden="true">·</span>
            <span>{auditStatus?.runtime?.nodeVersion || 'Node'}</span>
            <span aria-hidden="true">/</span>
            <span>{auditStatus?.runtime?.pythonVersion || 'Python 3'}</span>
          </div>
          <h1 className="text-xl font-bold text-slate-50 tracking-tight">
            {isRTL ? 'لوحة المراقبة والتدقيق التقني ومختبر الاختبار التاريخي — SBAA' : 'SBAA Engineering Audit & Educational Backtest Lab'}
          </h1>
          <p className="text-xs text-slate-400 max-w-3xl">
            {auditStatus?.dataOriginLabel
              ? `${isRTL ? 'مصدر الشموع الفعلي:' : 'Verified candle source:'} ${auditStatus.dataOriginLabel} (${auditStatus.closedCandlesCount} ${isRTL ? 'شمعة مغلقة' : 'closed bars'})`
              : isRTL
              ? 'جاري تحميل مصدر البيانات وحالة المحرك...'
              : 'Loading verified candle lineage and engine metrics...'}
          </p>
        </div>

        {/* Interactive View Switcher */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#04060A] border border-white/[0.08] rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setActiveMode('inventory')}
            className={`px-3 py-2 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeMode === 'inventory'
                ? 'bg-amber-500 text-[#04060A]'
                : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{isRTL ? 'جرد المكونات الـ 26' : '26 Components'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('lab')}
            className={`px-3 py-2 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeMode === 'lab'
                ? 'bg-amber-500 text-[#04060A]'
                : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>{isRTL ? 'المختبر التعليمي التاريخي' : 'Educational Lab'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('tests')}
            className={`px-3 py-2 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeMode === 'tests'
                ? 'bg-amber-500 text-[#04060A]'
                : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{isRTL ? 'فحص التطابق والاختبارات' : 'Parity & Tests'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('quant')}
            className={`px-3 py-2 rounded-md text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeMode === 'quant'
                ? 'bg-amber-500 text-[#04060A]'
                : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>{isRTL ? 'الانتقاء الكمي التلقائي' : 'Auto Quant Engine'}</span>
          </button>
        </div>
      </div>

      {statusError && (
        <div className="p-4 rounded-xl border border-rose-500/35 bg-rose-950/30 text-xs text-rose-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{statusError}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchAuditStatus()}
            className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer whitespace-nowrap"
          >
            {isRTL ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </div>
      )}

      {/* KPI Strip (Tabular Numerals, No Nested Cards) */}
      {auditStatus && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[#070B14] border border-white/[0.08] rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">{isRTL ? 'حالة المكونات الـ 26' : 'Audited Components'}</div>
            <div className="text-xl font-bold font-mono tabular-nums text-emerald-400">
              {auditStatus.components.filter((c) => c.status === 'يعمل حسابيًا').length} / {auditStatus.components.length}
            </div>
            <div className="text-[11px] text-slate-500">
              {isRTL ? 'تنفيذ حسابي فعلي في الخلفية' : 'Verified active implementations'}
            </div>
          </div>

          <div className="bg-[#070B14] border border-white/[0.08] rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">{isRTL ? 'تطابق TS مقابل Python' : 'TS vs Python Parity'}</div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-100">
              {auditStatus.parityRows.filter((r) => r.passed).length} / {auditStatus.parityRows.length}
            </div>
            <div className="text-[11px] text-slate-500">
              {isRTL ? 'مقاييس متطابقة ضمن التسامح' : 'Indicators matching stdlib'}
            </div>
          </div>

          <div className="bg-[#070B14] border border-white/[0.08] rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">{isRTL ? 'حالة محرك SBAA الحي' : 'Live SBAA Engine'}</div>
            <div className="text-xl font-bold font-mono tabular-nums text-amber-300">
              {auditStatus.sbaaLiveState?.decision || 'SCANNING'} ({auditStatus.sbaaLiveState?.score ?? 0}/100)
            </div>
            <div className="text-[11px] text-slate-500">
              {auditStatus.sbaaLiveState?.isStaleData
                ? isRTL
                  ? 'بيانات متقادمة'
                  : 'Stale market feed'
                : isRTL
                ? 'قواعد عدم التكرار نشطة'
                : '3-candle cooldown enforced'}
            </div>
          </div>

          <div className="bg-[#070B14] border border-white/[0.08] rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">{isRTL ? 'المكتبات الحسابية' : 'Computation Runtime'}</div>
            <div className="text-xl font-bold font-mono tabular-nums text-sky-400">
              Stdlib Only
            </div>
            <div className="text-[11px] text-slate-500 truncate" title={auditStatus.runtime.note}>
              {isRTL ? 'بدون numpy/talib — معادلات صريحة' : 'Pure TS + Python math stdlib'}
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: 26-COMPONENT AUDIT MATRIX */}
      {activeMode === 'inventory' && (
        <div className="bg-[#070B14] border border-white/[0.08] rounded-xl overflow-hidden">
          <div className="p-4 border-b border-white/[0.08] flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    categoryFilter === cat
                      ? 'bg-amber-500 text-[#04060A] font-bold'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isRTL ? 'بحث عن مكون أو ملف...' : 'Search component or file...'}
                  className="bg-[#04060A] border border-white/[0.1] rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-400/50"
                />
              </div>
              <button
                type="button"
                onClick={() => void fetchAuditStatus()}
                disabled={loadingStatus}
                className="px-3 py-1.5 rounded-lg border border-white/[0.1] text-xs font-semibold text-slate-200 hover:bg-white/[0.05] flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
                <span>{isRTL ? 'تحديث' : 'Refresh'}</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-slate-400 bg-[#04060A]">
                  <th className="py-3 px-4 text-start font-semibold">#</th>
                  <th className="py-3 px-4 text-start font-semibold">{isRTL ? 'المكون والملفات' : 'Component & Files'}</th>
                  <th className="py-3 px-4 text-start font-semibold">{isRTL ? 'الحد الأدنى' : 'Min Bars'}</th>
                  <th className="py-3 px-4 text-start font-semibold">{isRTL ? 'القراءة الحية' : 'Live Eval'}</th>
                  <th className="py-3 px-4 text-start font-semibold">{isRTL ? 'التطابق' : 'Parity'}</th>
                  <th className="py-3 px-4 text-start font-semibold">{isRTL ? 'الحالة الفعلية' : 'Code Status'}</th>
                  <th className="py-3 px-4 text-end font-semibold">{isRTL ? 'التفاصيل' : 'Dossier'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredComponents.map((comp) => {
                  const isExpanded = expandedCompId === comp.id;
                  return (
                    <React.Fragment key={comp.id}>
                      <tr className="hover:bg-white/[0.025] transition-colors">
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-500">
                          {String(comp.index).padStart(2, '0')}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-100">
                            {isRTL ? comp.nameAr : comp.nameEn}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            {comp.category} · {comp.files[0]}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-300">
                          {comp.minBars} / {comp.recommendedBars}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums">
                          {comp.liveResult ? (
                            <span
                              className={
                                comp.liveResult.signal === 'UP'
                                  ? 'text-emerald-400 font-semibold'
                                  : comp.liveResult.signal === 'DOWN'
                                  ? 'text-rose-400 font-semibold'
                                  : 'text-slate-300'
                              }
                            >
                              {comp.liveResult.signal} ({comp.liveResult.confidence}%)
                            </span>
                          ) : (
                            <span className="text-slate-500">--</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums">
                          {comp.parityCheck ? (
                            <span className={`inline-flex items-center gap-1 ${comp.parityCheck.passed ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {comp.parityCheck.passed ? (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              ) : (
                                <XCircle className="w-3.5 h-3.5" />
                              )}
                              <span>{comp.parityCheck.passed ? 'MATCH' : 'DIFF'}</span>
                            </span>
                          ) : (
                            <span className="text-slate-500">TS Logic</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex items-center gap-1.5 font-semibold ${
                              comp.status === 'يعمل حسابيًا'
                                ? 'text-emerald-400'
                                : comp.status === 'يحتاج إلى بيانات'
                                ? 'text-amber-300'
                                : 'text-rose-400'
                            }`}
                          >
                            {comp.status === 'يعمل حسابيًا' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5" />
                            )}
                            <span>{comp.status}</span>
                          </span>
                        </td>
                        <td className="py-3 px-4 text-end">
                          <button
                            type="button"
                            onClick={() => setExpandedCompId(isExpanded ? null : comp.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-white/[0.08] text-slate-300 hover:text-white hover:bg-white/[0.05] cursor-pointer"
                          >
                            <span>{isExpanded ? (isRTL ? 'إخفاء' : 'Hide') : isRTL ? 'فحص 8 أقسام' : 'Inspect'}</span>
                            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#04060A]">
                          <td colSpan={7} className="p-5">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                              <div className="space-y-1">
                                <div className="font-semibold text-amber-300">1. التعريف الرياضي</div>
                                <p className="text-slate-300 font-mono text-[11px] leading-relaxed">{comp.mathDefinition}</p>
                              </div>
                              <div className="space-y-1">
                                <div className="font-semibold text-amber-300">2. وظيفة العنصر داخل الاستراتيجية</div>
                                <p className="text-slate-300 leading-relaxed">{comp.componentRole}</p>
                              </div>
                              <div className="space-y-1">
                                <div className="font-semibold text-amber-300">3. البيانات المطلوبة</div>
                                <p className="text-slate-300 leading-relaxed">{comp.requiredInputs}</p>
                              </div>
                              <div className="space-y-1">
                                <div className="font-semibold text-amber-300">4. المعادلات الفعلية في الكود</div>
                                <p className="text-slate-300 leading-relaxed">{comp.actualEquationsInCode}</p>
                              </div>
                              <div className="space-y-1">
                                <div className="font-semibold text-amber-300">5. الإعدادات الافتراضية</div>
                                <div className="font-mono text-[11px] text-slate-300">
                                  {Object.entries(comp.defaultSettings)
                                    .map(([k, v]) => `${k}: ${v}`)
                                    .join(' · ')}
                                </div>
                              </div>
                              <div className="space-y-1">
                                <div className="font-semibold text-amber-300">6. القيود والمخاطر المعروفة</div>
                                <ul className="list-disc list-inside text-slate-300 space-y-0.5">
                                  {comp.knownLimitations.map((lim, idx) => (
                                    <li key={idx}>{lim}</li>
                                  ))}
                                </ul>
                              </div>
                              <div className="space-y-1">
                                <div className="font-semibold text-amber-300">7. الاختبارات المطلوبة</div>
                                <ul className="list-disc list-inside text-slate-300 space-y-0.5">
                                  {comp.requiredTests.map((tst, idx) => (
                                    <li key={idx}>{tst}</li>
                                  ))}
                                </ul>
                              </div>
                              <div className="space-y-1">
                                <div className="font-semibold text-amber-300">8. الحالة الفعلية والملفات</div>
                                <div className="text-slate-300 font-mono text-[11px]">
                                  {comp.status} · Doc: {comp.docPath}
                                </div>
                                <div className="text-slate-400 font-mono text-[11px]">
                                  {comp.files.join(' · ')}
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: EDUCATIONAL HISTORICAL BACKTESTING LAB */}
      {activeMode === 'lab' && (
        <div className="space-y-5">
          {/* Interactive Lab Control Bar */}
          <div className="bg-[#070B14] border border-white/[0.08] rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                disabled={!labData || labData.steps.length === 0}
                className="px-3.5 py-2 rounded-lg bg-amber-500 text-[#04060A] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{isPlaying ? (isRTL ? 'إيقاف مؤقت' : 'Pause') : isRTL ? 'تشغيل تدريجي' : 'Play'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setStepCursor((s) => Math.max(0, s - 1));
                }}
                className="px-2.5 py-2 rounded-lg border border-white/[0.1] text-slate-200 hover:bg-white/[0.05] text-xs cursor-pointer"
                title={isRTL ? 'الشمعة السابقة' : 'Previous Candle'}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setStepCursor((s) => Math.min((labData?.steps.length ?? 1) - 1, s + 1));
                }}
                className="px-2.5 py-2 rounded-lg border border-white/[0.1] text-slate-200 hover:bg-white/[0.05] text-xs cursor-pointer flex items-center gap-1"
                title={isRTL ? 'الخطوة التالية' : 'Step Forward'}
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span>{isRTL ? 'خطوة للأمام' : 'Step Forward'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setStepCursor(Math.min(25, Math.max(0, (labData?.steps.length ?? 1) - 1)));
                }}
                className="px-3 py-2 rounded-lg border border-white/[0.1] text-slate-300 hover:text-white text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{isRTL ? 'إعادة ضبط' : 'Reset'}</span>
              </button>
            </div>

            {/* Fault Injection Learning Mode Selector */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400 flex items-center gap-1">
                <Sliders className="w-3.5 h-3.5 text-amber-400" />
                <span>{isRTL ? 'محاكاة الأعطال التعليمية:' : 'Fault Injection:'}</span>
              </span>
              {(
                [
                  { id: 'none', label: isRTL ? 'تاريخي نظيف' : 'Clean History' },
                  { id: 'insufficient_data', label: isRTL ? 'نقص شموع (8)' : 'Insufficient Bars' },
                  { id: 'forming_unclosed_candle', label: isRTL ? 'شمعة غير مغلقة' : 'Unclosed Candle' },
                  { id: 'corrupted_nan', label: isRTL ? 'تلوث NaN' : 'NaN Corruption' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setFaultMode(item.id);
                    void fetchLabSimulation(item.id);
                  }}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                    faultMode === item.id
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40'
                      : 'border border-white/[0.08] text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {labData && (
            <>
              {/* Fault / Data Origin Notice */}
              <div className="bg-[#070B14] border border-white/[0.08] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 text-slate-200">
                  <Database className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>{labData.faultSummary}</span>
                </div>
                <div className="font-mono tabular-nums text-slate-400">
                  {labData.dataOrigin} · Bar {stepCursor + 1} / {labData.totalCandles} · Closed: {labData.closedCandlesCount}
                </div>
              </div>

              {/* Two-Zone Sandbox Layout (65% Chart Stage / 35% Control & Inspection Deck) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                {/* Left Zone: Interactive Causal Candlestick Stage */}
                <div className="lg:col-span-8 bg-[#070B14] border border-white/[0.08] rounded-xl p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
                    <div className="text-xs font-semibold text-slate-100">
                      {isRTL
                        ? 'عرض سببي بدون استباق مستقبلي (Zero-Lookahead Candle Replay)'
                        : 'Causal Zero-Lookahead Candlestick Stage'}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {(
                        [
                          { id: 'ema9', label: 'EMA 9' },
                          { id: 'ema21', label: 'EMA 21' },
                          { id: 'bb', label: 'Bollinger' },
                          { id: 'supertrend', label: 'SuperTrend' },
                          { id: 'donchian', label: 'Donchian' },
                          { id: 'sar', label: 'SAR' },
                        ] as const
                      ).map((ov) => (
                        <button
                          key={ov.id}
                          type="button"
                          onClick={() => toggleOverlay(ov.id)}
                          className={`px-2 py-1 rounded border text-[11px] font-mono cursor-pointer ${
                            overlays[ov.id]
                              ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                              : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {ov.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Step Scrubber Slider */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums">
                      <span>
                        {isRTL ? 'مؤشر الشمعة الزمني:' : 'Candle Index:'} #{stepCursor + 1} (
                        {currentStep ? new Date(currentStep.time * 1000).toISOString().slice(11, 19) : '--'} UTC)
                      </span>
                      <span>
                        {isRTL ? 'إجمالي الشموع:' : 'Total:'} {labData.steps.length}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, labData.steps.length - 1)}
                      value={stepCursor}
                      onChange={(e) => {
                        setIsPlaying(false);
                        setStepCursor(Number(e.target.value));
                      }}
                      className="w-full accent-amber-400 cursor-pointer"
                    />
                  </div>

                  {/* SVG Candlestick + Overlays */}
                  {chartGeom ? (
                    <div className="bg-[#04060A] border border-white/[0.06] rounded-lg p-2 overflow-x-auto">
                      <svg
                        viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
                        className="w-full h-72 select-none"
                      >
                        {/* Horizontal coordinate grid */}
                        {[0.2, 0.5, 0.8].map((frac) => {
                          const y = 18 + frac * (chartGeom.height - 36);
                          const priceVal = chartGeom.maxP - frac * (chartGeom.maxP - chartGeom.minP);
                          return (
                            <g key={frac}>
                              <line
                                x1={14}
                                x2={chartGeom.width - 14}
                                y1={y}
                                y2={y}
                                stroke="rgba(255,255,255,0.06)"
                                strokeDasharray="3 3"
                              />
                              <text
                                x={chartGeom.width - 16}
                                y={y - 4}
                                textAnchor="end"
                                fill="#64748B"
                                fontSize="10"
                                fontFamily="monospace"
                              >
                                {priceVal.toFixed(5)}
                              </text>
                            </g>
                          );
                        })}

                        {/* Overlays */}
                        {overlays.bb && chartGeom.bbUpperPath && (
                          <>
                            <path d={chartGeom.bbUpperPath} fill="none" stroke="#38BDF8" strokeWidth="1.1" strokeOpacity="0.6" />
                            <path d={chartGeom.bbMiddlePath} fill="none" stroke="#38BDF8" strokeWidth="1" strokeDasharray="3 3" strokeOpacity="0.45" />
                            <path d={chartGeom.bbLowerPath} fill="none" stroke="#38BDF8" strokeWidth="1.1" strokeOpacity="0.6" />
                          </>
                        )}
                        {overlays.donchian && chartGeom.donchianHighPath && (
                          <>
                            <path d={chartGeom.donchianHighPath} fill="none" stroke="#A78BFA" strokeWidth="1.1" strokeDasharray="4 2" />
                            <path d={chartGeom.donchianLowPath} fill="none" stroke="#A78BFA" strokeWidth="1.1" strokeDasharray="4 2" />
                          </>
                        )}
                        {overlays.ema9 && chartGeom.ema9Path && (
                          <path d={chartGeom.ema9Path} fill="none" stroke="#F59E0B" strokeWidth="1.5" />
                        )}
                        {overlays.ema21 && chartGeom.ema21Path && (
                          <path d={chartGeom.ema21Path} fill="none" stroke="#10B981" strokeWidth="1.5" />
                        )}
                        {overlays.supertrend && chartGeom.supertrendPath && (
                          <path d={chartGeom.supertrendPath} fill="none" stroke="#F43F5E" strokeWidth="1.5" />
                        )}

                        {/* Candles */}
                        {visibleSteps.map((s, idx) => {
                          const x = chartGeom.xFor(idx);
                          const yHigh = chartGeom.yFor(s.high);
                          const yLow = chartGeom.yFor(s.low);
                          const yOpen = chartGeom.yFor(s.open);
                          const yClose = chartGeom.yFor(s.close);
                          const isUp = s.close >= s.open;
                          const color = !s.isClosed ? '#F59E0B' : isUp ? '#10B981' : '#F43F5E';
                          const top = Math.min(yOpen, yClose);
                          const bodyH = Math.max(2, Math.abs(yClose - yOpen));
                          return (
                            <g key={s.index}>
                              <line x1={x} x2={x} y1={yHigh} y2={yLow} stroke={color} strokeWidth="1.2" />
                              <rect
                                x={x - chartGeom.barWidth / 2}
                                y={top}
                                width={chartGeom.barWidth}
                                height={bodyH}
                                fill={color}
                                opacity={s.isClosed ? 0.92 : 0.45}
                              />
                              {overlays.sar && s.sar !== null && (
                                <circle cx={x} cy={chartGeom.yFor(s.sar)} r={2} fill="#EAB308" />
                              )}
                            </g>
                          );
                        })}
                      </svg>
                    </div>
                  ) : (
                    <div className="h-64 flex items-center justify-center text-xs text-slate-500">
                      {labLoading ? 'Running historical simulation...' : 'No candles loaded'}
                    </div>
                  )}

                  {/* Sub-Oscillator Readout Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'rsi14', label: 'RSI (14)' },
                          { id: 'macd', label: 'MACD' },
                          { id: 'stoch', label: 'Stochastic' },
                          { id: 'adx14', label: 'ADX (14)' },
                          { id: 'cci20', label: 'CCI (20)' },
                        ] as const
                      ).map((osc) => (
                        <button
                          key={osc.id}
                          type="button"
                          onClick={() => setSelectedOscillator(osc.id)}
                          className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer ${
                            selectedOscillator === osc.id
                              ? 'bg-amber-500 text-[#04060A] font-bold'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {osc.label}
                        </button>
                      ))}
                    </div>

                    {currentStep && (
                      <div className="text-xs font-mono tabular-nums text-slate-200">
                        {selectedOscillator === 'rsi14' && `RSI(14): ${currentStep.rsi14 ?? 'null'}`}
                        {selectedOscillator === 'macd' &&
                          `MACD: ${currentStep.macd ?? 'null'} · Sig: ${currentStep.macdSignal ?? 'null'} · Hist: ${currentStep.macdHist ?? 'null'}`}
                        {selectedOscillator === 'stoch' &&
                          `%K: ${currentStep.stochK ?? 'null'} · %D: ${currentStep.stochD ?? 'null'}`}
                        {selectedOscillator === 'adx14' &&
                          `ADX(14): ${currentStep.adx14 ?? 'null'} · ATR(14): ${currentStep.atr14 ?? 'null'}`}
                        {selectedOscillator === 'cci20' && `CCI(20): ${currentStep.cci20 ?? 'null'}`}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Zone: Step Decision & Strategy Inspector */}
                <div className="lg:col-span-4 bg-[#070B14] border border-white/[0.08] rounded-xl p-4 space-y-4 flex flex-col justify-between">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                      <span className="text-xs font-semibold text-slate-200">
                        {isRTL ? 'قرار المحرك عند الشمعة المختارة' : 'Engine Decision at Candle'}
                      </span>
                      {currentStep && (
                        <span
                          className={`text-xs font-mono font-bold ${
                            currentStep.sbaaDecision === 'BUY'
                              ? 'text-emerald-400'
                              : currentStep.sbaaDecision === 'SELL'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                          }`}
                        >
                          {currentStep.sbaaDecision} ({currentStep.sbaaScore}/100)
                        </span>
                      )}
                    </div>

                    {currentStep && (
                      <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                        <div className="p-2.5 rounded-lg bg-[#04060A] border border-white/[0.06]">
                          <div className="text-[11px] text-slate-400 font-sans">OHLC</div>
                          <div className="text-slate-100 mt-0.5">
                            O {currentStep.open.toFixed(5)}
                            <br />C {currentStep.close.toFixed(5)}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#04060A] border border-white/[0.06]">
                          <div className="text-[11px] text-slate-400 font-sans">EMA 9 / 21 / 50</div>
                          <div className="text-slate-100 mt-0.5">
                            {currentStep.ema9?.toFixed(5) ?? 'null'}
                            <br />
                            {currentStep.ema21?.toFixed(5) ?? 'null'}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#04060A] border border-white/[0.06] col-span-2">
                          <div className="text-[11px] text-slate-400 font-sans">
                            {isRTL ? 'النمط المكتشف وحالة الإغلاق' : 'Pattern & Closure'}
                          </div>
                          <div className="text-amber-300 mt-0.5">
                            {currentStep.primaryPattern || 'No qualifying pattern'} ·{' '}
                            {currentStep.isClosed ? 'CLOSED' : 'UNCLOSED (BLOCKED)'}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Strategy Votes Snapshot */}
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-300">
                        {isRTL ? 'تصويت الاستراتيجيات عند هذه الخطوة:' : 'Strategy Votes at Selected Bar:'}
                      </div>
                      <div className="max-h-56 overflow-y-auto divide-y divide-white/[0.06] border border-white/[0.06] rounded-lg bg-[#04060A]">
                        {labData.strategyVotesAtStep.map((sv) => (
                          <div key={sv.strategyId} className="px-3 py-2 flex items-center justify-between text-[11px]">
                            <span className="text-slate-200 truncate max-w-[60%]">{sv.strategyName}</span>
                            <span
                              className={`font-mono tabular-nums font-semibold ${
                                sv.signal === 'UP'
                                  ? 'text-emerald-400'
                                  : sv.signal === 'DOWN'
                                  ? 'text-rose-400'
                                  : 'text-slate-400'
                              }`}
                            >
                              {sv.signal} ({sv.confidence}%)
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void fetchLabSimulation(faultMode, stepCursor)}
                    disabled={labLoading}
                    className="w-full py-2 px-4 rounded-lg border border-amber-400/35 bg-amber-500/10 text-amber-200 text-xs font-semibold hover:bg-amber-500/20 cursor-pointer disabled:opacity-50"
                  >
                    {labLoading
                      ? isRTL
                        ? 'جاري الفحص...'
                        : 'Evaluating...'
                      : isRTL
                      ? 'تقييم استراتيجيات الـ 26 والتطابق عند هذه الشمعة'
                      : 'Evaluate 26 Strategies & Python Parity at This Bar'}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: LIVE AUTOMATED SELF-TESTS & TS/PYTHON PARITY */}
      {activeMode === 'tests' && (
        <div className="space-y-5">
          <div className="bg-[#070B14] border border-white/[0.08] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-100">
                {isRTL ? 'اختبارات التحقق الآلية الحقيقية (TypeScript ↔ Python)' : 'Live Automated Verification & Parity Suite'}
              </h2>
              <p className="text-xs text-slate-400">
                {testReport
                  ? `${testReport.passedCount}/${testReport.totalCount} ${isRTL ? 'اختبارات ناجحة' : 'passed'} · ${testReport.dataOrigin} · ${testReport.pythonVersion}`
                  : isRTL
                  ? 'اضغط تشغيل لتنفيذ الاختبارات الحية عبر Node و Python'
                  : 'Click Run to execute live Node + Python verification'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleRunSelfTests()}
              disabled={runningTests}
              className="px-4 py-2 rounded-lg bg-amber-500 text-[#04060A] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>{runningTests ? (isRTL ? 'جاري التنفيذ...' : 'Running...') : isRTL ? 'تشغيل الاختبارات الحية' : 'Run Live Self-Tests'}</span>
            </button>
          </div>

          {testReport && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Functional & Validation Tests */}
              <div className="bg-[#070B14] border border-white/[0.08] rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-white/[0.08] text-xs font-bold text-slate-200">
                  {isRTL ? 'نتائج فحص الأمان والمنطق الخوارزمي' : 'Algorithmic & Safety Audit Checks'}
                </div>
                <div className="divide-y divide-white/[0.06]">
                  {testReport.tests.map((tst, idx) => (
                    <div key={idx} className="p-3.5 space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100">{tst.name}</span>
                        <span
                          className={`inline-flex items-center gap-1 font-mono font-bold ${
                            tst.passed ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {tst.passed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                          <span>{tst.passed ? 'PASS' : 'FAIL'}</span>
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">{tst.details}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Numeric Parity Table */}
              <div className="bg-[#070B14] border border-white/[0.08] rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-white/[0.08] text-xs font-bold text-slate-200">
                  {isRTL ? 'مقارنة الدقة الرقمية (TypeScript vs Python 3)' : 'Numeric Parity Matrix (TypeScript vs Python 3)'}
                </div>
                <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                  <table className="w-full text-xs border-collapse font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-white/[0.08] bg-[#04060A] text-slate-400 font-sans">
                        <th className="py-2.5 px-3 text-start">Indicator</th>
                        <th className="py-2.5 px-3 text-end">TypeScript</th>
                        <th className="py-2.5 px-3 text-end">Python 3</th>
                        <th className="py-2.5 px-3 text-end">Delta</th>
                        <th className="py-2.5 px-3 text-end">State</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {testReport.parityRows.map((row) => (
                        <tr key={row.indicator} className="hover:bg-white/[0.02]">
                          <td className="py-2 px-3 font-sans text-slate-200">{row.indicator}</td>
                          <td className="py-2 px-3 text-end text-slate-300">{row.tsValue}</td>
                          <td className="py-2 px-3 text-end text-slate-300">{row.pyValue}</td>
                          <td className="py-2 px-3 text-end text-slate-400">
                            {row.delta !== null ? row.delta.toExponential(2) : '--'}
                          </td>
                          <td className="py-2 px-3 text-end">
                            <span className={row.passed ? 'text-emerald-400' : 'text-rose-400'}>
                              {row.passed ? 'OK' : 'DIFF'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: AUTO QUANT STRATEGY SELECTION ENGINE */}
      {activeMode === 'quant' && (
        <div className="space-y-5">
          {/* Controls & Actions */}
          <div className="bg-[#070B14] border border-white/[0.08] rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-slate-100">
                {isRTL
                  ? 'محرك الانتقاء الكمي التلقائي لأفضل استراتيجية (Walk-Forward OOS)'
                  : 'Auto Quant Strategy Selection Engine (Walk-Forward OOS)'}
              </h2>
              <p className="text-xs text-slate-400">
                {quantData
                  ? `${quantData.dataOriginLabel} · ${quantData.report.evaluationPeriod.validClosedCandles} ${
                      isRTL ? 'شمعة مغلقة صالحة' : 'valid closed bars'
                    } · Hash: ${quantData.report.inputHash}`
                  : isRTL
                  ? 'تقييم تاريخي سببي مستقل (Train 50% / Val 25% / Test OOS 25%) دون أي تحيز للاسم أو الترتيب'
                  : 'Causal Walk-Forward historical evaluation across all strategies without name/order bias'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !quantUseFixture;
                  setQuantUseFixture(next);
                  void fetchQuantSelection(false, next);
                }}
                className={`px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                  quantUseFixture
                    ? 'border-sky-400/50 bg-sky-500/15 text-sky-200'
                    : 'border-white/[0.1] text-slate-300 hover:bg-white/[0.05]'
                }`}
              >
                {isRTL
                  ? quantUseFixture
                    ? 'عينة التاريخ الموثقة (مفعلة)'
                    : 'اختبار على العينة التاريخية الموثقة'
                  : quantUseFixture
                  ? 'Using Verified Fixture'
                  : 'Test Verified Historical Sample'}
              </button>

              <button
                type="button"
                onClick={() => setQuantIncludePython((p) => !p)}
                className={`px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                  quantIncludePython
                    ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-white/[0.1] text-slate-400 hover:text-slate-200'
                }`}
              >
                {isRTL ? 'تضمين Python Trend Pro' : 'Include Python Trend Pro'}
              </button>

              <button
                type="button"
                onClick={() => void fetchQuantSelection(true)}
                disabled={quantLoading}
                className="px-4 py-2 rounded-lg bg-amber-500 text-[#04060A] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${quantLoading ? 'animate-spin' : ''}`} />
                <span>{quantLoading ? (isRTL ? 'جاري التقييم الكمي...' : 'Evaluating...') : isRTL ? 'تقييم وتسجيل القرار' : 'Evaluate & Log'}</span>
              </button>
            </div>
          </div>

          {quantError && (
            <div className="p-4 rounded-xl border border-rose-500/35 bg-rose-950/30 text-xs text-rose-200 flex items-center justify-between gap-3">
              <span>{quantError}</span>
              <button
                type="button"
                onClick={() => void fetchQuantSelection(false)}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
              >
                {isRTL ? 'إعادة المحاولة' : 'Retry'}
              </button>
            </div>
          )}

          {quantData?.report && (
            <>
              {/* Decision Summary + 6-State Market Regime */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 bg-[#070B14] border border-white/[0.08] rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
                    <span className="text-xs font-semibold text-slate-300">
                      {isRTL ? 'قرار محرك الانتقاء الكمي النهائي' : 'Quant Selection Decision'}
                    </span>
                    <span
                      className={`text-xs font-mono font-bold ${
                        quantData.report.status === 'SELECTED'
                          ? 'text-emerald-400'
                          : quantData.report.status === 'NO RELIABLE STRATEGY'
                          ? 'text-amber-300'
                          : 'text-rose-400'
                      }`}
                    >
                      {quantData.report.status}
                    </span>
                  </div>

                  {quantData.report.selectedStrategy ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="text-base font-bold text-slate-50">
                          {quantData.report.selectedStrategy.strategyName}
                        </div>
                        <div className="font-mono tabular-nums text-sm font-bold text-emerald-400">
                          QuantScore {quantData.report.selectedStrategy.quantScore}/100 · Signal: {quantData.report.selectedStrategy.currentSignal}
                        </div>
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {isRTL ? quantData.report.selectedStrategy.selectionReasonAr : quantData.report.selectedStrategy.selectionReasonEn}
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px] font-mono tabular-nums text-slate-300">
                        <div className="bg-[#04060A] border border-white/[0.06] rounded-lg p-2">
                          <div className="text-slate-500 font-sans">OOS Win / Exp</div>
                          <div className="text-emerald-400 font-semibold mt-0.5">
                            {quantData.report.selectedStrategy.oosWinRate}% · +{quantData.report.selectedStrategy.oosExpectancyR}R
                          </div>
                        </div>
                        <div className="bg-[#04060A] border border-white/[0.06] rounded-lg p-2">
                          <div className="text-slate-500 font-sans">Stability</div>
                          <div className="text-slate-100 font-semibold mt-0.5">
                            {quantData.report.selectedStrategy.stabilityScore}/100
                          </div>
                        </div>
                        <div className="bg-[#04060A] border border-white/[0.06] rounded-lg p-2">
                          <div className="text-slate-500 font-sans">Max Drawdown</div>
                          <div className="text-slate-100 font-semibold mt-0.5">
                            {quantData.report.selectedStrategy.maxDrawdownR}R
                          </div>
                        </div>
                        <div className="bg-[#04060A] border border-white/[0.06] rounded-lg p-2">
                          <div className="text-slate-500 font-sans">Sensitivity / Regime</div>
                          <div className="text-slate-100 font-semibold mt-0.5">
                            {quantData.report.selectedStrategy.sensitivityScore} / {quantData.report.selectedStrategy.regimeMatchScore}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="text-sm font-semibold text-amber-300">
                        {quantData.report.status === 'INSUFFICIENT DATA'
                          ? isRTL
                            ? 'بيانات غير كافية — تم إيقاف الاختيار التلقائي'
                            : 'Insufficient Data — Selection Blocked'
                          : isRTL
                          ? 'لا توجد استراتيجية موثوقة حالياً — البقاء في الانتظار الآمن'
                          : 'No Reliable Strategy Found — Safe Standby'}
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {isRTL ? quantData.report.summaryReasonAr : quantData.report.summaryReasonEn}
                      </p>
                    </div>
                  )}
                </div>

                {/* 6-State Market Regime Telemetry */}
                <div className="lg:col-span-5 bg-[#070B14] border border-white/[0.08] rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
                    <span className="text-xs font-semibold text-slate-300">
                      {isRTL ? 'تصنيف حالة السوق (6 حالات موضوعية)' : 'Market Regime Classification'}
                    </span>
                    <span className="text-xs font-mono font-bold text-sky-300">
                      {quantData.report.marketRegime.regime}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-slate-100">
                    {isRTL ? quantData.report.marketRegime.labelAr : quantData.report.marketRegime.label}
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {quantData.report.marketRegime.descriptionAr}
                  </p>
                  <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                    <div className="bg-[#04060A] border border-white/[0.06] rounded-lg p-2">
                      <span className="text-slate-500 font-sans">ADX(14): </span>
                      <span className="text-slate-200">{quantData.report.marketRegime.metrics?.adx ?? 'null'}</span>
                    </div>
                    <div className="bg-[#04060A] border border-white/[0.06] rounded-lg p-2">
                      <span className="text-slate-500 font-sans">ATR Ratio: </span>
                      <span className="text-slate-200">{quantData.report.marketRegime.metrics?.atrRatio ?? 'null'}x</span>
                    </div>
                    <div className="bg-[#04060A] border border-white/[0.06] rounded-lg p-2">
                      <span className="text-slate-500 font-sans">BB Width: </span>
                      <span className="text-slate-200">{quantData.report.marketRegime.metrics?.bandwidth ?? 'null'}</span>
                    </div>
                    <div className="bg-[#04060A] border border-white/[0.06] rounded-lg p-2">
                      <span className="text-slate-500 font-sans">Train / Val / OOS: </span>
                      <span className="text-slate-200">
                        {quantData.report.evaluationPeriod.trainBars}/{quantData.report.evaluationPeriod.validationBars}/
                        {quantData.report.evaluationPeriod.oosTestBars}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Independent Per-Strategy Evaluation Matrix */}
              <div className="bg-[#070B14] border border-white/[0.08] rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-200">
                    {isRTL
                      ? `ترتيب الاستراتيجيات المستقلة (${quantData.report.evaluatedStrategies.length} استراتيجية مفحوصة)`
                      : `Independent Strategy Walk-Forward Matrix (${quantData.report.evaluatedStrategies.length} Evaluated)`}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-400">
                    Quality {quantData.report.dataQuality.score}/100 ({quantData.report.dataQuality.statusLabel}) · Eligible:{' '}
                    {quantData.report.evaluatedStrategies.filter((s) => s.eligible).length}
                  </div>
                </div>
                <div className="overflow-x-auto max-h-[440px] overflow-y-auto">
                  <table className="w-full text-xs border-collapse font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-white/[0.08] bg-[#04060A] text-slate-400 font-sans">
                        <th className="py-2.5 px-3 text-start">#</th>
                        <th className="py-2.5 px-3 text-start">{isRTL ? 'الاستراتيجية' : 'Strategy'}</th>
                        <th className="py-2.5 px-3 text-end">QuantScore</th>
                        <th className="py-2.5 px-3 text-end">OOS Exp / Win%</th>
                        <th className="py-2.5 px-3 text-end">{isRTL ? 'العينات (K/OOS)' : 'Samples'}</th>
                        <th className="py-2.5 px-3 text-end">{isRTL ? 'الثبات' : 'Stability'}</th>
                        <th className="py-2.5 px-3 text-end">MaxDD</th>
                        <th className="py-2.5 px-3 text-end">{isRTL ? 'الحساسية' : 'Sens'}</th>
                        <th className="py-2.5 px-3 text-end">{isRTL ? 'السوق' : 'Regime'}</th>
                        <th className="py-2.5 px-3 text-start">{isRTL ? 'القرار / سبب الاستبعاد' : 'Eligibility'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {quantData.report.evaluatedStrategies.map((row, idx) => (
                        <tr key={row.strategyId} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 px-3 text-slate-500">{idx + 1}</td>
                          <td className="py-2.5 px-3 font-sans">
                            <div className="font-semibold text-slate-100">{row.strategyName}</div>
                            <div className="text-[11px] text-slate-500 font-mono">{row.category} · Live: {row.currentCandleSignal}</div>
                          </td>
                          <td className={`py-2.5 px-3 text-end font-bold ${row.eligible ? 'text-emerald-400' : 'text-slate-300'}`}>
                            {row.quantScore.toFixed(1)}
                          </td>
                          <td className={`py-2.5 px-3 text-end ${row.oosExpectancyR > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {row.oosExpectancyR > 0 ? '+' : ''}
                            {row.oosExpectancyR}R ({row.oosWinRate}%)
                          </td>
                          <td className="py-2.5 px-3 text-end text-slate-300">
                            {row.sampleStats.totalTrades} / {row.sampleStats.oosTrades}
                          </td>
                          <td className="py-2.5 px-3 text-end text-slate-300">{row.stabilityScore}</td>
                          <td className="py-2.5 px-3 text-end text-slate-300">{row.maxDrawdownR}R</td>
                          <td className={`py-2.5 px-3 text-end ${row.sensitivityFragile ? 'text-rose-400' : 'text-slate-300'}`}>
                            {row.sensitivityScore}
                          </td>
                          <td className="py-2.5 px-3 text-end text-sky-300">{row.regimeMatchScore}</td>
                          <td className="py-2.5 px-3 font-sans text-[11px]">
                            {row.eligible ? (
                              <span className="text-emerald-400 font-semibold">
                                {quantData.report.selectedStrategy?.strategyId === row.strategyId
                                  ? isRTL
                                    ? 'مختارة (الأفضل كمياً)'
                                    : 'SELECTED WINNER'
                                  : isRTL
                                  ? 'مؤهلة'
                                  : 'ELIGIBLE'}
                              </span>
                            ) : (
                              <span className="text-slate-400">
                                {isRTL ? row.exclusionReasonAr : row.exclusionReasonEn}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Persistent Auditable Decision Log */}
              <div className="bg-[#070B14] border border-white/[0.08] rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-white/[0.08] text-xs font-bold text-slate-200">
                  {isRTL ? 'سجل قرارات الاختيار التلقائي القابل للتدقيق' : 'Persistent Auditable Selection Decision Log'}
                </div>
                {quantData.logs && quantData.logs.length > 0 ? (
                  <div className="divide-y divide-white/[0.06] max-h-64 overflow-y-auto">
                    {quantData.logs.map((lg) => (
                      <div key={lg.decisionId} className="p-3.5 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                          <span className="text-slate-300">
                            {new Date(lg.timestamp).toISOString().replace('T', ' ').slice(0, 19)} UTC · {lg.asset} ({lg.timeframe}s) · Hash{' '}
                            {lg.inputHash}
                          </span>
                          <span
                            className={`font-bold ${
                              lg.status === 'SELECTED'
                                ? 'text-emerald-400'
                                : lg.status === 'NO RELIABLE STRATEGY'
                                ? 'text-amber-300'
                                : 'text-rose-400'
                            }`}
                          >
                            {lg.status}
                            {lg.selectedStrategy ? ` -> ${lg.selectedStrategy.strategyName} (${lg.selectedStrategy.quantScore})` : ''}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {isRTL ? lg.summaryReasonAr : lg.summaryReasonEn}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-4 text-xs text-slate-500">
                    {isRTL
                      ? 'لا توجد قرارات مسجلة بعد — اضغط "تقييم وتسجيل القرار" لحفظ سجل موثق.'
                      : 'No persisted decision logs yet — click Evaluate & Log to archive a deterministic audit record.'}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
