import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Layers,
  ShieldCheck,
  Sliders,
  TrendingDown,
  TrendingUp,
  X,
  XCircle,
} from 'lucide-react';
import {
  PtjExitMode,
  PtjProConfig,
  PtjProData,
  PtjSlMethod,
} from '../utils/ptjProEngine';
import { PTJ_PRO_PINESCRIPT_V6 } from '../data/ptjPineScript';

export interface PtjOverlayToggles {
  showSma200: boolean;
  showEma50: boolean;
  showSwings: boolean;
  showTradeLines: boolean;
}

interface PtjDashboardPanelProps {
  ptjData: PtjProData | null;
  ptjSettings: PtjProConfig;
  digits: number;
  overlayToggles: PtjOverlayToggles;
  onToggleOverlay: (key: keyof PtjOverlayToggles) => void;
  onUpdateSettings: (partial: Partial<PtjProConfig>) => void;
  onSelectPtjStrategy?: () => void;
  isPtjSelected: boolean;
  isRTL?: boolean;
  onClose?: () => void;
}

export const PtjDashboardPanel: React.FC<PtjDashboardPanelProps> = ({
  ptjData,
  ptjSettings,
  digits,
  overlayToggles,
  onToggleOverlay,
  onUpdateSettings,
  onSelectPtjStrategy,
  isPtjSelected,
  isRTL = false,
  onClose,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);
  const [showChecklist, setShowChecklist] = useState(false);
  const [showPineModal, setShowPineModal] = useState(false);
  const [copiedPine, setCopiedPine] = useState(false);

  const fmt = (val: number | null | undefined, customDigits = digits) =>
    typeof val === 'number' && Number.isFinite(val) ? val.toFixed(customDigits) : '—';

  const fmtUsd = (val: number | null | undefined) => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
    const sign = val > 0 ? '+' : val < 0 ? '-' : '';
    return `${sign}$${Math.abs(val).toFixed(2)}`;
  };

  const trendState = ptjData?.trendState || 'NEUTRAL';
  const lastSignal = ptjData?.lastSignal || 'WAIT';
  const score = ptjData?.signalScore ?? 0;
  const grade = ptjData?.scoreGrade || 'REJECT';
  const pos = ptjData?.position;
  const stats = ptjData?.stats;
  const ind = ptjData?.indicators;
  const isFlat = !pos || pos.status === 'FLAT';

  const trendLabel = isRTL
    ? trendState === 'BULLISH'
      ? 'صاعد'
      : trendState === 'BEARISH'
      ? 'هابط'
      : 'محايد'
    : trendState;

  const signalLabel = isRTL
    ? lastSignal === 'BUY'
      ? 'شراء'
      : lastSignal === 'SELL'
      ? 'بيع'
      : 'انتظار'
    : lastSignal;

  const gradeLabel = isRTL
    ? grade === 'VERY STRONG'
      ? 'قوي جداً'
      : grade === 'STRONG'
      ? 'قوي'
      : grade === 'MODERATE'
      ? 'متوسط'
      : 'مرفوض'
    : grade;

  const posStatusLabel = isRTL
    ? pos?.status === 'OPEN_LONG'
      ? 'شراء مفتوح'
      : pos?.status === 'OPEN_SHORT'
      ? 'بيع مفتوح'
      : 'بدون صفقة'
    : pos?.status === 'OPEN_LONG'
    ? 'OPEN LONG'
    : pos?.status === 'OPEN_SHORT'
    ? 'OPEN SHORT'
    : 'FLAT';

  const trailingStageLabel = (stage?: string) => {
    if (!isRTL) return stage || 'STANDBY';
    if (!stage || stage === 'FLAT') return 'جاهز';
    if (stage === 'INITIAL SL') return 'الوقف الأساسي';
    if (stage === 'BE (1R)') return 'تعادل (1R)';
    if (stage === 'LOCK +1R (2R)') return 'تأمين +1R (2R)';
    if (stage === 'TRAIL +2R (3R)') return 'تتبع +2R (3R)';
    return stage;
  };

  const translateChecklistLabel = (label: string) => {
    if (!isRTL) return label;
    if (label.includes('Trend Alignment')) return `توافق الاتجاه مع SMA ${ptjSettings.smaLen}`;
    if (label.includes(' vs SMA ')) return `تراصف EMA ${ptjSettings.emaLen} مع SMA ${ptjSettings.smaLen}`;
    if (label === 'Clear Non-Choppy Regime') return 'اتجاه واضح (خالي من التذبذب)';
    if (label.startsWith('Pullback to EMA')) return `ارتداد نحو EMA ${ptjSettings.emaLen}`;
    if (label === 'Swing Structure Intact') return 'تماسك هيكل القمم والقيعان';
    if (label.includes('Reclaim')) return `زخم RSI (${ptjSettings.rsiLen}) فوق/تحت ${ptjSettings.rsiMidLevel}`;
    if (label === 'Confirmation Candle & Close Break') return 'شمعة تأكيد وكسر الإغلاق';
    if (label === 'Anti-Overextension ATR Guard') return 'حماية عدم التمدد المفرط (ATR)';
    return label;
  };

  const trendBadgeClass =
    trendState === 'BULLISH'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
      : trendState === 'BEARISH'
      ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
      : 'bg-slate-800/80 text-slate-300 border-white/10';

  const signalBadgeClass =
    lastSignal === 'BUY'
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45'
      : lastSignal === 'SELL'
      ? 'bg-rose-500/20 text-rose-300 border-rose-500/45'
      : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

  const gradeBadgeClass =
    score >= 85
      ? 'text-emerald-300 border-emerald-500/35 bg-emerald-500/12'
      : score >= ptjSettings.minSignalScore
      ? 'text-sky-300 border-sky-500/35 bg-sky-500/12'
      : score >= 50
      ? 'text-amber-300 border-amber-500/35 bg-amber-500/12'
      : 'text-rose-300 border-rose-500/35 bg-rose-500/12';

  const handleCopyPine = async () => {
    try {
      await navigator.clipboard.writeText(PTJ_PRO_PINESCRIPT_V6);
      setCopiedPine(true);
      setTimeout(() => setCopiedPine(false), 2000);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = PTJ_PRO_PINESCRIPT_V6;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopiedPine(true);
        setTimeout(() => setCopiedPine(false), 2000);
      } catch {}
    }
  };

  const handleDownloadPine = () => {
    try {
      const blob = new Blob([PTJ_PRO_PINESCRIPT_V6], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'PaulTudorJones_Pro_v6.pine';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {}
  };

  return (
    <>
      <div
        className="bg-[#060A12] border-t border-white/[0.08] text-slate-200 text-xs select-none"
        dir={isRTL ? 'rtl' : 'ltr'}
      >
        {/* Top Control & Status Strip */}
        <div className="px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#04070D]">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="flex items-center gap-1.5 font-mono font-bold text-amber-300 tracking-wide">
              <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate">{isRTL ? 'نظام بول تيودور جونز (PTJ PRO)' : 'PAUL TUDOR JONES PRO'}</span>
            </div>

            <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${trendBadgeClass}`}>
              {trendLabel}
            </span>

            <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold flex items-center gap-1 ${signalBadgeClass}`}>
              {lastSignal === 'BUY' && <TrendingUp className="w-3 h-3" />}
              {lastSignal === 'SELL' && <TrendingDown className="w-3 h-3" />}
              {lastSignal === 'WAIT' && <Activity className="w-3 h-3" />}
              <span>{signalLabel}</span>
            </span>

            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${gradeBadgeClass}`}
              title={
                isRTL
                  ? 'درجة تطابق القواعد الفنية (0-100) وليست نسبة نجاح مضمونة'
                  : 'Rule Compliance Score (0-100) — measures technical rule alignment, not win probability'
              }
            >
              {isRTL ? 'تطابق القواعد' : 'RULE SCORE'}: {score}/100 ({gradeLabel})
            </span>

            <span className="text-[10px] font-mono text-slate-400 hidden sm:inline">
              · {posStatusLabel} ·{' '}
              {ptjSettings.exitMode === 'PARTIAL_AND_TRAIL'
                ? isRTL
                  ? 'جزئي + تتبع 1R-5R'
                  : '1R-5R Partial+Trail'
                : isRTL
                ? 'تتبع مستمر'
                : 'Trailing Runner'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {onSelectPtjStrategy && !isPtjSelected && (
              <button
                type="button"
                onClick={onSelectPtjStrategy}
                className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/35 text-[10px] font-bold font-mono cursor-pointer transition-colors"
                title={isRTL ? 'تفعيل استراتيجية PTJ PRO كاستراتيجية رئيسية' : 'Activate PTJ PRO as primary signal driver'}
              >
                {isRTL ? 'تفعيل كاستراتيجية رئيسية' : 'USE STRATEGY'}
              </button>
            )}

            {isPtjSelected && (
              <span className="px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold font-mono">
                {isRTL ? 'الاستراتيجية النشطة' : 'ACTIVE DRIVER'}
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowChecklist((v) => !v)}
              className={`px-2 py-1 rounded-lg border text-[10px] font-mono font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                showChecklist
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-white/[0.03] text-slate-300 border-white/10 hover:bg-white/[0.06]'
              }`}
              title={isRTL ? 'قائمة التحقق العشرية للشروط' : '10-Condition Entry Checklist'}
            >
              <CheckCircle2 className="w-3 h-3" />
              <span className="hidden xs:inline">{isRTL ? 'الشروط' : 'CHECKS'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSettingsDrawer((v) => !v)}
              className={`px-2 py-1 rounded-lg border text-[10px] font-mono font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                showSettingsDrawer
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'bg-white/[0.03] text-slate-300 border-white/10 hover:bg-white/[0.06]'
              }`}
              title={isRTL ? 'إعدادات القواعد والأوزان وإدارة المخاطر' : 'Configure Rules, Weights & Risk'}
            >
              <Sliders className="w-3 h-3" />
              <span className="hidden xs:inline">{isRTL ? 'الإعدادات' : 'RULES'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPineModal(true)}
              className="px-2 py-1 rounded-lg bg-sky-500/12 hover:bg-sky-500/20 text-sky-300 border border-sky-500/30 text-[10px] font-mono font-bold flex items-center gap-1 cursor-pointer transition-colors"
              title={isRTL ? 'كود TradingView Pine Script v6 الجاهز' : 'TradingView Pine Script v6'}
            >
              <Code2 className="w-3 h-3" />
              <span>{isRTL ? 'كود Pine v6' : 'Pine v6'}</span>
            </button>

            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="p-1 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] text-slate-400 hover:text-white border border-white/10 cursor-pointer"
              title={expanded ? (isRTL ? 'طي اللوحة' : 'Collapse Panel') : (isRTL ? 'توسيع اللوحة' : 'Expand Panel')}
            >
              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded-lg bg-white/[0.03] hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-white/10 cursor-pointer"
                title={isRTL ? 'إخفاء لوحة PTJ PRO' : 'Hide PTJ PRO Panel'}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Overlay Visibility & News Block Strip */}
        <div className="px-3 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.05] bg-[#050810] text-[10px] font-mono">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-slate-500 flex items-center gap-1 mr-1">
              <Layers className="w-3 h-3 text-amber-400" />
              <span>{isRTL ? 'خطوط الشارت:' : 'Overlays:'}</span>
            </span>
            {[
              { key: 'showSma200' as const, label: isRTL ? `متوسط ${ptjSettings.smaLen}` : `SMA ${ptjSettings.smaLen}`, color: 'text-amber-300 border-amber-500/35 bg-amber-500/12' },
              { key: 'showEma50' as const, label: isRTL ? `متوسط ${ptjSettings.emaLen}` : `EMA ${ptjSettings.emaLen}`, color: 'text-sky-300 border-sky-500/35 bg-sky-500/12' },
              { key: 'showSwings' as const, label: isRTL ? 'قمم/قيعان S/R' : 'Swings S/R', color: 'text-purple-300 border-purple-500/35 bg-purple-500/12' },
              { key: 'showTradeLines' as const, label: isRTL ? 'الدخول/الوقف/الأهداف' : 'Entry/SL/1R-5R', color: 'text-emerald-300 border-emerald-500/35 bg-emerald-500/12' },
            ].map((item) => {
              const active = overlayToggles[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onToggleOverlay(item.key)}
                  className={`px-2 py-0.5 rounded border flex items-center gap-1 cursor-pointer transition-colors ${
                    active ? item.color : 'text-slate-500 border-white/10 bg-transparent hover:text-slate-300'
                  }`}
                >
                  {active ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                  <span>{item.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => onUpdateSettings({ manualNewsBlock: !ptjSettings.manualNewsBlock })}
              className={`px-2 py-0.5 rounded border flex items-center gap-1 cursor-pointer transition-colors ${
                ptjSettings.manualNewsBlock
                  ? 'text-rose-300 border-rose-500/45 bg-rose-500/15 font-bold'
                  : 'text-slate-400 border-white/10 hover:text-slate-200'
              }`}
              title={
                isRTL
                  ? 'حظر يدوي للدخول وقت الأخبار عالية التأثير (لا يوجد مزود أخبار تلقائي مدمج)'
                  : 'Manual High-Impact News Blackout Toggle (no automated news calendar API is bundled)'
              }
            >
              <AlertTriangle className="w-2.5 h-2.5" />
              <span>{ptjSettings.manualNewsBlock ? (isRTL ? 'حظر الأخبار: مفعل' : 'NEWS BLOCK: ON') : (isRTL ? 'حظر الأخبار: لا' : 'News Block: OFF')}</span>
            </button>
          </div>

          <div className="text-slate-400 truncate max-w-full">
            {ptjData ? ptjData.statusMessage : isRTL ? 'بانتظار إغلاق الشموع الحقيقية...' : 'Awaiting closed market candles...'}
          </div>
        </div>

        {/* 10-Condition Checklist Drawer */}
        {showChecklist && ptjData?.checklist && (
          <div className="px-3 sm:px-4 py-2.5 border-b border-white/[0.07] bg-[#04070E] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
              <span className="text-amber-300 font-bold">
                {isRTL
                  ? 'التفريق بين فلسفة PTJ (الاتجاه + الارتداد + حماية رأس المال + العائد غير المتماثل) والقواعد الفنية المبرمجة أدناه:'
                  : 'PTJ Philosophy vs Technical Automation Rules (Closed Candles Only — Non-Repainting)'}
              </span>
              <span className="text-slate-400">
                {isRTL
                  ? `الأوزان: SMA ${ptjSettings.wSma200} · EMA ${ptjSettings.wEma50} · ارتداد ${ptjSettings.wPullback} · RSI ${ptjSettings.wRsi} · شمعة ${ptjSettings.wCandle} · هيكل ${ptjSettings.wStructure} · ATR ${ptjSettings.wAtrFit}`
                  : `Weights: SMA ${ptjSettings.wSma200} · EMA ${ptjSettings.wEma50} · PB ${ptjSettings.wPullback} · RSI ${ptjSettings.wRsi} · Candle ${ptjSettings.wCandle} · Struct ${ptjSettings.wStructure} · ATR ${ptjSettings.wAtrFit}`}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-1.5 text-[10px] font-mono">
              {ptjData.checklist.map((chk, idx) => (
                <div key={idx} className="p-2 rounded-lg sabaa-well flex items-center justify-between gap-2">
                  <span className="text-slate-300 truncate">{translateChecklistLabel(chk.label)}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`flex items-center gap-0.5 ${chk.buyPass ? 'text-emerald-400 font-bold' : 'text-slate-600'}`}>
                      {chk.buyPass ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                      {isRTL ? 'ش' : 'B'}
                    </span>
                    <span className={`flex items-center gap-0.5 ${chk.sellPass ? 'text-rose-400 font-bold' : 'text-slate-600'}`}>
                      {chk.sellPass ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                      {isRTL ? 'ب' : 'S'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Settings & Weights Drawer */}
        {showSettingsDrawer && (
          <div className="px-3 sm:px-4 py-3 border-b border-white/[0.07] bg-[#04070E] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-bold text-amber-300 font-mono">
                {isRTL ? 'إعدادات استراتيجية Paul Tudor Jones PRO والمخاطر' : 'Paul Tudor Jones PRO Rules, Risk & Exit Config'}
              </div>
              <div className="text-[10px] text-slate-400 font-mono">
                {isRTL ? 'بدون بيانات وهمية — تحديث فوري على الشموع المغلقة' : 'Updates apply immediately on closed candles'}
              </div>
            </div>

            {/* Row 1: Risk Preset, SL Method, Exit Mode, Min Score */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px] font-mono">
              <div className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well">
                <span className="text-slate-400">{isRTL ? 'المخاطرة %' : 'Risk %'}</span>
                <select
                  value={ptjSettings.riskPercent}
                  onChange={(e) => onUpdateSettings({ riskPercent: Number(e.target.value) })}
                  className="bg-[#060A12] text-emerald-300 font-bold rounded px-1.5 py-0.5 border border-white/10"
                >
                  <option value={0.25}>0.25%</option>
                  <option value={0.5}>0.50%</option>
                  <option value={1.0}>1.00%</option>
                  <option value={1.5}>1.50%</option>
                  <option value={2.0}>2.00%</option>
                </select>
              </div>

              <div className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well">
                <span className="text-slate-400">{isRTL ? 'نوع الوقف' : 'SL Type'}</span>
                <select
                  value={ptjSettings.slMethod}
                  onChange={(e) => onUpdateSettings({ slMethod: e.target.value as PtjSlMethod })}
                  className="bg-[#060A12] text-rose-300 font-bold rounded px-1.5 py-0.5 border border-white/10"
                >
                  <option value="SWING_BUFFER">{isRTL ? 'سوينغ + ATR' : 'Swing + ATR'}</option>
                  <option value="ATR_2X">{isRTL ? '2× ATR' : '2x ATR'}</option>
                  <option value="TIGHTER">{isRTL ? 'الأضيق' : 'Tighter'}</option>
                </select>
              </div>

              <div className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well">
                <span className="text-slate-400">{isRTL ? 'نظام الخروج' : 'Exit Mode'}</span>
                <select
                  value={ptjSettings.exitMode}
                  onChange={(e) => onUpdateSettings({ exitMode: e.target.value as PtjExitMode })}
                  className="bg-[#060A12] text-amber-300 font-bold rounded px-1.5 py-0.5 border border-white/10"
                >
                  <option value="PARTIAL_AND_TRAIL">{isRTL ? 'جزئي 1R-5R' : 'Partial 1R-5R'}</option>
                  <option value="TRAILING_RUNNER">{isRTL ? 'تتبع مستمر' : 'Trail Runner'}</option>
                </select>
              </div>

              <div className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well">
                <span className="text-slate-400">{isRTL ? 'أدنى درجة' : 'Min Score'}</span>
                <input
                  type="number"
                  min={40}
                  max={95}
                  step={5}
                  value={ptjSettings.minSignalScore}
                  onChange={(e) => onUpdateSettings({ minSignalScore: Number(e.target.value) || 70 })}
                  className="w-14 bg-[#060A12] text-sky-300 font-bold rounded px-1.5 py-0.5 border border-white/10 text-right"
                />
              </div>

              <div className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well">
                <span className="text-slate-400">{isRTL ? 'حد الصفقات/يوم' : 'Max D.Trades'}</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={ptjSettings.maxDailyTrades}
                  onChange={(e) => onUpdateSettings({ maxDailyTrades: Number(e.target.value) || 5 })}
                  className="w-14 bg-[#060A12] text-amber-300 font-bold rounded px-1.5 py-0.5 border border-white/10 text-right"
                />
              </div>

              <div className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well">
                <span className="text-slate-400">{isRTL ? 'حد الخسارة %' : 'Max D.Loss%'}</span>
                <input
                  type="number"
                  min={0.5}
                  max={10}
                  step={0.5}
                  value={ptjSettings.maxDailyLossPercent}
                  onChange={(e) => onUpdateSettings({ maxDailyLossPercent: Number(e.target.value) || 2.5 })}
                  className="w-14 bg-[#060A12] text-rose-300 font-bold rounded px-1.5 py-0.5 border border-white/10 text-right"
                />
              </div>
            </div>

            {/* Row 2: Filters & Trailing Stages */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-[11px] font-mono">
              {[
                { key: 'enableTrendFilter' as const, label: isRTL ? 'فلتر SMA/EMA' : 'Trend SMA/EMA' },
                { key: 'enableMomentumFilter' as const, label: isRTL ? 'زخم RSI 50' : 'RSI 50 Mom' },
                { key: 'enableVolFilter' as const, label: isRTL ? 'فلتر ATR' : 'ATR Vol' },
                { key: 'enableCandleFilter' as const, label: isRTL ? 'شمعة رفض' : 'Rejection Bar' },
                { key: 'requireEngulfing' as const, label: isRTL ? 'ابتلاع فقط' : 'Engulfing Only' },
                { key: 'enableSidewaysFilter' as const, label: isRTL ? 'منع العرضي' : 'No Sideways' },
                { key: 'useBeAt1R' as const, label: isRTL ? 'تعادل 1R' : 'BE @ 1R' },
                { key: 'useAtrTrail' as const, label: isRTL ? 'تتبع ATR' : 'ATR Trail' },
              ].map((item) => (
                <label key={item.key} className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well cursor-pointer">
                  <span className="text-slate-300 truncate">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(ptjSettings[item.key])}
                    onChange={(e) => onUpdateSettings({ [item.key]: e.target.checked })}
                    className="accent-amber-400"
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Main Telemetry Grid */}
        {expanded && (
          <div className="p-3 sm:p-4 space-y-3">
            {!ptjData || !ptjData.dataReady ? (
              <div className="p-3 rounded-xl sabaa-well flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-amber-300 font-bold">
                  {ptjData?.statusMessage ||
                    (isRTL
                      ? `بانتظار اكتمال بيانات الشموع المغلقة (${ptjSettings.smaLen} شمعة لحساب SMA ${ptjSettings.smaLen})...`
                      : `Collecting closed candles for SMA ${ptjSettings.smaLen}, EMA ${ptjSettings.emaLen}, RSI & Swings...`)}
                </span>
                <span className="text-slate-400 tabular-nums">
                  {ptjData?.closedBarsCount ?? 0} / {ptjData?.requiredBars ?? ptjSettings.smaLen} {isRTL ? 'شمعة مغلقة' : 'closed bars'}
                </span>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono tabular-nums">
                  {/* 1. Macro Trend MAs */}
                  <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                    <div className="text-[10px] text-slate-400 uppercase">{isRTL ? 'الاتجاه (SMA200 / EMA50)' : 'Macro SMA200 / EMA50'}</div>
                    <div className="text-[11px] text-amber-300 font-bold">
                      200: {fmt(ind?.sma200)}
                    </div>
                    <div className="text-[10px] text-sky-300">
                      50: {fmt(ind?.ema50)} · RSI {ind?.rsi14 !== null && ind?.rsi14 !== undefined ? ind.rsi14.toFixed(1) : '—'}
                    </div>
                  </div>

                  {/* 2. Confirmed Swings & ATR */}
                  <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                    <div className="text-[10px] text-slate-400 uppercase">{isRTL ? 'القمم/القيعان و ATR' : 'Swings & ATR(14)'}</div>
                    <div className="text-[11px] text-purple-300 font-bold">
                      {isRTL ? 'قمة' : 'H'}: {fmt(ind?.lastSwingHigh)} · {isRTL ? 'قاع' : 'L'}: {fmt(ind?.lastSwingLow)}
                    </div>
                    <div className="text-[10px] text-slate-300">
                      ATR: {fmt(ind?.atr14)} · {isRTL ? 'ارتداد' : 'PB'}: {ind?.pullbackActive ? (isRTL ? 'نشط' : 'ACTIVE') : (isRTL ? 'لا' : 'NO')}
                    </div>
                  </div>

                  {/* 3. Entry & Risk Size */}
                  <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                    <div className="text-[10px] text-slate-400 uppercase">{isRTL ? 'سعر الدخول وحجم المخاطرة' : 'Entry & Risk Size'}</div>
                    <div className={`text-xs font-black ${isFlat ? 'text-slate-400' : pos?.status === 'OPEN_LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {isFlat ? (isRTL ? 'لا توجد صفقة (—)' : 'FLAT (—)') : fmt(pos?.entryPrice)}
                    </div>
                    <div className="text-[10px] text-slate-300">
                      {isRTL ? 'مخاطرة' : 'Risk'} {pos?.riskPercent ?? ptjSettings.riskPercent}% ({fmtUsd(pos?.riskUsd)}) · {isRTL ? 'اليوم' : 'D'}:{pos?.dailyTradesCount ?? 0}/{ptjSettings.maxDailyTrades}
                    </div>
                  </div>

                  {/* 4. Active Stop Loss & Trail Stage */}
                  <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                    <div className="text-[10px] text-slate-400 uppercase">{isRTL ? 'وقف الخسارة المتحرك' : 'Stop Loss & Trail'}</div>
                    <div className={`text-xs font-bold ${isFlat ? 'text-slate-500' : 'text-rose-400'}`}>
                      {isRTL ? 'الوقف' : 'SL'}: {isFlat ? '—' : fmt(pos?.stopLossPrice)}
                    </div>
                    <div className="text-[10px] text-sky-300">
                      {isRTL ? 'المرحلة' : 'Stage'}: {isFlat ? (isRTL ? 'استعداد' : 'STANDBY') : trailingStageLabel(pos?.trailingStage)}
                    </div>
                  </div>

                  {/* 5. R-Multiple Targets (1R-5R) */}
                  <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                    <div className="text-[10px] text-slate-400 uppercase">{isRTL ? 'الأهداف 1R–5R' : 'Targets (1R–5R)'}</div>
                    <div className="text-[10px] text-emerald-300 font-bold">
                      1R: {isFlat ? '—' : fmt(pos?.tp1Price)} · 2R: {isFlat ? '—' : fmt(pos?.tp2Price)}
                    </div>
                    <div className="text-[10px] text-amber-300">
                      3R: {isFlat ? '—' : fmt(pos?.tp3Price)} · 5R: {isFlat ? '—' : fmt(pos?.tp4Price)}
                    </div>
                  </div>

                  {/* 6. Floating PnL */}
                  <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                    <div className="text-[10px] text-slate-400 uppercase">{isRTL ? 'الربح/الخسارة العائمة' : 'Floating PnL'}</div>
                    <div
                      className={`text-xs font-black ${
                        isFlat
                          ? 'text-slate-500'
                          : (pos?.floatingPnlUsd ?? 0) >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {isFlat ? '$0.00' : fmtUsd(pos?.floatingPnlUsd)}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {isFlat ? '0.00 R' : `${(pos?.floatingPnlR ?? 0) >= 0 ? '+' : ''}${(pos?.floatingPnlR ?? 0).toFixed(2)} R`}
                    </div>
                  </div>
                </div>

                {/* Real Closed-Trade Backtest Performance Strip */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
                  <div className="px-3 py-2 rounded-xl sabaa-well flex items-center justify-between gap-2">
                    <span className="text-amber-300 font-bold">{isRTL ? 'النتائج التاريخية' : 'Closed Backtest'}</span>
                    <span className="text-slate-300">
                      {stats?.totalTrades ?? 0} {isRTL ? 'صفقة' : 'T'} ({stats?.wins ?? 0}{isRTL ? 'ر' : 'W'}/{stats?.losses ?? 0}{isRTL ? 'خ' : 'L'}) · {isRTL ? 'نجاح' : 'WR'}{' '}
                      <strong className="text-slate-100">{stats?.winRate ?? 0}%</strong> · {isRTL ? 'ربحية' : 'PF'}{' '}
                      <strong className="text-sky-300">{stats?.profitFactor ?? 0}</strong>
                    </span>
                  </div>

                  <div className="px-3 py-2 rounded-xl sabaa-well flex items-center justify-between gap-2">
                    <span className="text-emerald-300 font-bold">{isRTL ? 'متوسط R والانخفاض' : 'Avg R & MaxDD'}</span>
                    <span className="text-slate-300">
                      {isRTL ? 'متوسط' : 'Avg'} <strong className={(stats?.avgR ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{stats?.avgR ?? 0}R</strong> · {isRTL ? 'تراجع' : 'DD'}{' '}
                      <strong className="text-rose-300">{stats?.maxDrawdownPercent ?? 0}%</strong> · {isRTL ? 'صافي' : 'Net'}{' '}
                      <strong className={(stats?.netProfitUsd ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {fmtUsd(stats?.netProfitUsd ?? 0)}
                      </strong>
                    </span>
                  </div>

                  <div className="px-3 py-2 rounded-xl sabaa-well flex items-center justify-between gap-2">
                    <span className="text-sky-300 font-bold">{isRTL ? 'شراء / بيع وأهداف R' : 'BUY / SELL & 1R-5R'}</span>
                    <span className="text-slate-300">
                      {isRTL ? 'ش' : 'B'}:{stats?.buyTrades ?? 0} {isRTL ? 'ب' : 'S'}:{stats?.sellTrades ?? 0} · 1R:{stats?.hits1R ?? 0} 2R:{stats?.hits2R ?? 0} 3R:{stats?.hits3R ?? 0} 5R:{stats?.hits5R ?? 0}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* TradingView Pine Script v6 Copy/Download Modal */}
      {showPineModal && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="sabaa-panel-gold rounded-2xl max-w-4xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08] bg-[#060A12]">
              <div className="flex items-center gap-2 text-amber-300 font-mono font-bold text-xs sm:text-sm">
                <Code2 className="w-4 h-4" />
                <span>
                  {isRTL
                    ? 'كود TradingView Pine Script v6 — نظام Paul Tudor Jones PRO'
                    : 'PaulTudorJones_Pro_v6.pine (TradingView Pine Script v6)'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyPine}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedPine ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedPine ? (isRTL ? 'تم النسخ' : 'Copied') : (isRTL ? 'نسخ الكود' : 'Copy Code')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPine}
                  className="px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/35 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>.pine</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPineModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-4 bg-[#04060A]">
              <pre className="text-[11px] font-mono text-slate-200 leading-relaxed whitespace-pre">
                {PTJ_PRO_PINESCRIPT_V6}
              </pre>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
