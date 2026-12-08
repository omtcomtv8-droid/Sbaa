import React, { useState } from 'react';
import {
  Activity,
  Check,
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
} from 'lucide-react';
import {
  TurtleTpMode,
  TurtleTradingProConfig,
  TurtleTradingProData,
} from '../utils/turtleProEngine';
import { TURTLE_PRO_PINESCRIPT_V6 } from '../data/turtlePineScript';

export interface TurtleOverlayToggles {
  showDc20: boolean;
  showDc55: boolean;
  showExit: boolean;
  showTradeLines: boolean;
}

interface TurtleDashboardPanelProps {
  turtleData: TurtleTradingProData | null;
  turtleSettings: TurtleTradingProConfig;
  digits: number;
  overlayToggles: TurtleOverlayToggles;
  onToggleOverlay: (key: keyof TurtleOverlayToggles) => void;
  onUpdateSettings: (partial: Partial<TurtleTradingProConfig>) => void;
  onSelectTurtleStrategy?: () => void;
  isTurtleSelected: boolean;
  isRTL?: boolean;
  onClose?: () => void;
}

export const TurtleDashboardPanel: React.FC<TurtleDashboardPanelProps> = ({
  turtleData,
  turtleSettings,
  digits,
  overlayToggles,
  onToggleOverlay,
  onUpdateSettings,
  onSelectTurtleStrategy,
  isTurtleSelected,
  isRTL = false,
  onClose,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);
  const [showPineModal, setShowPineModal] = useState(false);
  const [copiedPine, setCopiedPine] = useState(false);

  const fmt = (val: number | null | undefined, customDigits = digits) =>
    typeof val === 'number' && Number.isFinite(val) ? val.toFixed(customDigits) : '—';

  const fmtUsd = (val: number | null | undefined) => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
    const sign = val > 0 ? '+' : val < 0 ? '-' : '';
    return `${sign}$${Math.abs(val).toFixed(2)}`;
  };

  const marketState = turtleData?.marketState || 'RANGING';
  const lastSignal = turtleData?.lastSignal || 'WAIT';
  const pos = turtleData?.position;
  const stats = turtleData?.stats;
  const whipsaw = turtleData?.whipsawFilter;
  const isFlat = !pos || pos.status === 'FLAT';

  const marketStateLabel = isRTL
    ? marketState === 'UPTREND'
      ? 'اتجاه صاعد'
      : marketState === 'DOWNTREND'
      ? 'اتجاه هابط'
      : 'نطاق عرضي'
    : marketState;

  const signalLabel = isRTL
    ? lastSignal === 'BUY'
      ? 'شراء'
      : lastSignal === 'SELL'
      ? 'بيع'
      : 'انتظار'
    : lastSignal;

  const sysLabel = isRTL
    ? turtleData?.activeSystem === 'S2_55'
      ? 'النظام 2 (55/20)'
      : turtleData?.activeSystem === 'S1_20'
      ? 'النظام 1 (20/10)'
      : 'استعداد'
    : turtleData?.activeSystem === 'S2_55'
    ? 'System 2 (55/20)'
    : turtleData?.activeSystem === 'S1_20'
    ? 'System 1 (20/10)'
    : 'Standby';

  const posLabel = isRTL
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

  const marketBadgeClass =
    marketState === 'UPTREND'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
      : marketState === 'DOWNTREND'
      ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
      : 'bg-slate-800/80 text-slate-300 border-white/10';

  const signalBadgeClass =
    lastSignal === 'BUY'
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45'
      : lastSignal === 'SELL'
      ? 'bg-rose-500/20 text-rose-300 border-rose-500/45'
      : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

  const handleCopyPine = async () => {
    try {
      await navigator.clipboard.writeText(TURTLE_PRO_PINESCRIPT_V6);
      setCopiedPine(true);
      setTimeout(() => setCopiedPine(false), 2000);
    } catch {
      // Fallback copy via textarea
      try {
        const ta = document.createElement('textarea');
        ta.value = TURTLE_PRO_PINESCRIPT_V6;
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
      const blob = new Blob([TURTLE_PRO_PINESCRIPT_V6], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'RichardDennis_TurtleTradingPro_v6.pine';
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
              <span className="truncate">{isRTL ? 'نظام السلاحف الاحترافي (Richard Dennis)' : 'RICHARD DENNIS TURTLE PRO'}</span>
            </div>

            <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${marketBadgeClass}`}>
              {marketStateLabel}
            </span>

            <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold flex items-center gap-1 ${signalBadgeClass}`}>
              {lastSignal === 'BUY' && <TrendingUp className="w-3 h-3" />}
              {lastSignal === 'SELL' && <TrendingDown className="w-3 h-3" />}
              {lastSignal === 'WAIT' && <Activity className="w-3 h-3" />}
              <span>{signalLabel}</span>
            </span>

            <span className="text-[10px] font-mono text-slate-400 hidden sm:inline">
              · {sysLabel} · {posLabel}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {onSelectTurtleStrategy && !isTurtleSelected && (
              <button
                type="button"
                onClick={onSelectTurtleStrategy}
                className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/35 text-[10px] font-bold font-mono cursor-pointer transition-colors"
                title={isRTL ? 'تفعيل استراتيجية السلاحف كاستراتيجية رئيسية' : 'Activate Turtle Pro as primary signal driver'}
              >
                {isRTL ? 'تفعيل كاستراتيجية رئيسية' : 'USE STRATEGY'}
              </button>
            )}

            {isTurtleSelected && (
              <span className="px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold font-mono">
                {isRTL ? 'الاستراتيجية النشطة' : 'ACTIVE DRIVER'}
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowSettingsDrawer((v) => !v)}
              className={`px-2 py-1 rounded-lg border text-[10px] font-mono font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                showSettingsDrawer
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'bg-white/[0.03] text-slate-300 border-white/10 hover:bg-white/[0.06]'
              }`}
              title={isRTL ? 'إعدادات القواعد والفلاتر الاختيارية' : 'Configure Rules & Optional Filters'}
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
                title={isRTL ? 'إخفاء لوحة السلاحف' : 'Hide Turtle Panel'}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Overlay Visibility Strip */}
        <div className="px-3 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.05] bg-[#050810] text-[10px] font-mono">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-slate-500 flex items-center gap-1 mr-1">
              <Layers className="w-3 h-3 text-amber-400" />
              <span>{isRTL ? 'خطوط الشارت:' : 'Overlays:'}</span>
            </span>
            {[
              { key: 'showDc20' as const, label: isRTL ? 'دونشيان 20 (ن1)' : 'DC 20 (S1)', color: 'text-sky-300 border-sky-500/35 bg-sky-500/12' },
              { key: 'showDc55' as const, label: isRTL ? 'دونشيان 55 (ن2)' : 'DC 55 (S2)', color: 'text-amber-300 border-amber-500/35 bg-amber-500/12' },
              { key: 'showExit' as const, label: isRTL ? 'خروج 10/20' : 'Exit 10/20', color: 'text-purple-300 border-purple-500/35 bg-purple-500/12' },
              { key: 'showTradeLines' as const, label: isRTL ? 'الدخول/الوقف/التعزيز' : 'Entry/SL/Pyramid', color: 'text-emerald-300 border-emerald-500/35 bg-emerald-500/12' },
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
          </div>

          <div className="text-slate-400 truncate max-w-full">
            {turtleData ? turtleData.statusMessage : isRTL ? 'بانتظار إغلاق الشموع الحقيقية...' : 'Awaiting closed market candles...'}
          </div>
        </div>

        {/* Optional Rules & Filters Drawer */}
        {showSettingsDrawer && (
          <div className="px-3 sm:px-4 py-3 border-b border-white/[0.07] bg-[#04070E] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-bold text-amber-300 font-mono">
                {isRTL ? 'إعدادات قواعد Richard Dennis والفلاتر الاختيارية' : 'Richard Dennis Rules & Optional Filters'}
              </div>
              <div className="text-[10px] text-slate-400 font-mono">
                {isRTL ? 'جميع التعديلات تُطبق فوراً على المحرك والشارت' : 'All changes apply immediately to closed candles'}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[11px] font-mono">
              <label className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well cursor-pointer">
                <span className="text-slate-300">{isRTL ? 'النظام 1 (20/10)' : 'S1 (20/10)'}</span>
                <input
                  type="checkbox"
                  checked={turtleSettings.enableS1}
                  onChange={(e) => onUpdateSettings({ enableS1: e.target.checked })}
                  className="accent-amber-400"
                />
              </label>

              <label className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well cursor-pointer">
                <span className="text-slate-300">{isRTL ? 'النظام 2 (55/20)' : 'S2 (55/20)'}</span>
                <input
                  type="checkbox"
                  checked={turtleSettings.enableS2}
                  onChange={(e) => onUpdateSettings({ enableS2: e.target.checked })}
                  className="accent-amber-400"
                />
              </label>

              <label className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well cursor-pointer">
                <span className="text-slate-300">{isRTL ? 'فلتر Whipsaw' : 'Whipsaw'}</span>
                <input
                  type="checkbox"
                  checked={turtleSettings.enableWhipsawFilter}
                  onChange={(e) => onUpdateSettings({ enableWhipsawFilter: e.target.checked })}
                  className="accent-amber-400"
                />
              </label>

              <label className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well cursor-pointer">
                <span className="text-slate-300">{isRTL ? 'التراكم الهرمي' : 'Pyramiding'}</span>
                <input
                  type="checkbox"
                  checked={turtleSettings.enablePyramiding}
                  onChange={(e) => onUpdateSettings({ enablePyramiding: e.target.checked })}
                  className="accent-amber-400"
                />
              </label>

              <div className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well">
                <span className="text-slate-400">{isRTL ? 'أقصى وحدات' : 'Max Units'}</span>
                <select
                  value={turtleSettings.maxUnits}
                  onChange={(e) => onUpdateSettings({ maxUnits: Number(e.target.value) })}
                  className="bg-[#060A12] text-amber-300 font-bold rounded px-1.5 py-0.5 border border-white/10"
                >
                  {[1, 2, 3, 4].map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well">
                <span className="text-slate-400">{isRTL ? 'هدف الربح' : 'TP Mode'}</span>
                <select
                  value={turtleSettings.tpMode}
                  onChange={(e) => onUpdateSettings({ tpMode: e.target.value as TurtleTpMode })}
                  className="bg-[#060A12] text-amber-300 font-bold rounded px-1.5 py-0.5 border border-white/10"
                >
                  <option value="OFF">{isRTL ? 'بدون (الأصلي)' : 'OFF (Original)'}</option>
                  <option value="1R">1R (2N)</option>
                  <option value="2R">2R (4N)</option>
                  <option value="3R">3R (6N)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] font-mono">
              <div className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well">
                <span className="text-slate-400">{isRTL ? 'المخاطرة %' : 'Risk %'}</span>
                <input
                  type="number"
                  min={0.1}
                  max={10}
                  step={0.25}
                  value={turtleSettings.riskPercent}
                  onChange={(e) => onUpdateSettings({ riskPercent: Math.max(0.1, Number(e.target.value) || 1) })}
                  className="w-16 bg-[#060A12] text-emerald-300 font-bold rounded px-1.5 py-0.5 border border-white/10 text-right"
                />
              </div>

              <label className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well cursor-pointer">
                <span className="text-slate-300">EMA 50</span>
                <input
                  type="checkbox"
                  checked={turtleSettings.useEma50Filter}
                  onChange={(e) => onUpdateSettings({ useEma50Filter: e.target.checked })}
                  className="accent-sky-400"
                />
              </label>

              <label className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well cursor-pointer">
                <span className="text-slate-300">SMA 200</span>
                <input
                  type="checkbox"
                  checked={turtleSettings.useSma200Filter}
                  onChange={(e) => onUpdateSettings({ useSma200Filter: e.target.checked })}
                  className="accent-sky-400"
                />
              </label>

              <label className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well cursor-pointer">
                <span className="text-slate-300">RSI 14</span>
                <input
                  type="checkbox"
                  checked={turtleSettings.useRsiFilter}
                  onChange={(e) => onUpdateSettings({ useRsiFilter: e.target.checked })}
                  className="accent-sky-400"
                />
              </label>

              <label className="flex items-center justify-between gap-2 p-2 rounded-lg sabaa-well cursor-pointer">
                <span className="text-slate-300">{isRTL ? 'تقلب ATR' : 'ATR Vol'}</span>
                <input
                  type="checkbox"
                  checked={turtleSettings.useAtrVolFilter}
                  onChange={(e) => onUpdateSettings({ useAtrVolFilter: e.target.checked })}
                  className="accent-sky-400"
                />
              </label>
            </div>
          </div>
        )}

        {/* Main Telemetry Grid */}
        {expanded && (
          <div className="p-3 sm:p-4 space-y-3">
            {!turtleData || !turtleData.dataReady ? (
              <div className="p-3 rounded-xl sabaa-well flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-amber-300 font-bold">
                  {turtleData?.statusMessage || (isRTL ? 'بانتظار اكتمال بيانات الشموع المغلقة (55 شمعة)...' : 'Collecting closed candles for Donchian 20/55 & ATR(20)...')}
                </span>
                <span className="text-slate-400 tabular-nums">
                  {turtleData?.closedBarsCount ?? 0} / 55 {isRTL ? 'شمعة مغلقة' : 'closed bars'}
                </span>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono tabular-nums">
                  {/* 1. Donchian 20 & 55 Channels */}
                  <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                    <div className="text-[10px] text-slate-400 uppercase">{isRTL ? 'قناة S1 (20) / S2 (55)' : 'DC 20 / DC 55'}</div>
                    <div className="text-[11px] text-sky-300 font-bold">
                      20: {fmt(turtleData.donchian20Low)} – {fmt(turtleData.donchian20High)}
                    </div>
                    <div className="text-[10px] text-amber-300/90">
                      55: {fmt(turtleData.donchian55Low)} – {fmt(turtleData.donchian55High)}
                    </div>
                  </div>

                  {/* 2. Whipsaw Filter & N (ATR 20) */}
                  <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                    <div className="text-[10px] text-slate-400 uppercase">{isRTL ? 'فلتر Whipsaw وقيمة N' : 'Whipsaw & N (ATR20)'}</div>
                    <div className={`text-[11px] font-bold ${whipsaw?.s1Blocked ? 'text-amber-300' : 'text-emerald-300'}`}>
                      {whipsaw?.s1Blocked
                        ? isRTL
                          ? 'تخطي ن1 ← مراقبة ن2'
                          : 'S1 SKIP → Watch S2'
                        : whipsaw?.enabled
                        ? isRTL
                          ? 'ن1 جاهز'
                          : 'S1 READY'
                        : isRTL
                        ? 'الفلتر معطل'
                        : 'Filter OFF'}
                    </div>
                    <div className="text-[10px] text-slate-300">
                      N = {fmt(turtleData.nValue, digits)} · {isRTL ? 'الوحدة:' : 'Unit:'} {pos?.unitSize ? pos.unitSize.toFixed(2) : '—'}
                    </div>
                  </div>

                  {/* 3. Entry Price & Open Units */}
                  <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                    <div className="text-[10px] text-slate-400 uppercase">{isRTL ? 'الدخول والوحدات' : 'Entry & Units'}</div>
                    <div className={`text-xs font-black ${isFlat ? 'text-slate-400' : pos?.status === 'OPEN_LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {isFlat ? (isRTL ? 'لا توجد صفقة (—)' : 'FLAT (—)') : fmt(pos?.avgEntryPrice)}
                    </div>
                    <div className="text-[10px] text-slate-300">
                      {isRTL ? 'الوحدات:' : 'Units:'} <strong className="text-amber-300">{pos?.units ?? 0}/{pos?.maxUnits ?? turtleSettings.maxUnits}</strong> · {isRTL ? 'مخاطرة' : 'Risk'} {pos?.riskPercent ?? turtleSettings.riskPercent}%
                    </div>
                  </div>

                  {/* 4. Stop Loss (2N) & Next Pyramid (+0.5N) */}
                  <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                    <div className="text-[10px] text-slate-400 uppercase">{isRTL ? 'وقف 2N والتعزيز +0.5N' : 'SL (2N) & Next Add'}</div>
                    <div className={`text-xs font-bold ${isFlat ? 'text-slate-500' : 'text-rose-400'}`}>
                      {isRTL ? 'الوقف:' : 'SL:'} {isFlat ? '—' : fmt(pos?.stopLossPrice)}
                    </div>
                    <div className="text-[10px] text-sky-300">
                      +0.5N: {isFlat || !pos?.nextPyramidPrice ? '—' : fmt(pos.nextPyramidPrice)}
                    </div>
                  </div>

                  {/* 5. Active Exit (10/20) & Optional TP */}
                  <div className="p-2.5 rounded-xl sabaa-well space-y-0.5">
                    <div className="text-[10px] text-slate-400 uppercase">{isRTL ? 'قناة الخروج والهدف' : 'Exit Ch & Opt TP'}</div>
                    <div className="text-xs font-bold text-purple-300">
                      {isRTL ? 'الخروج:' : 'Exit:'} {isFlat ? '—' : fmt(pos?.activeExitPrice)}
                    </div>
                    <div className="text-[10px] text-slate-300">
                      {isRTL ? 'الهدف' : 'TP'} ({turtleSettings.tpMode}): {isFlat || !pos?.takeProfitPrice ? '—' : fmt(pos.takeProfitPrice)}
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

                {/* System 1 vs System 2 Real Closed-Trade Performance Strip */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
                  <div className="px-3 py-2 rounded-xl sabaa-well flex items-center justify-between gap-2">
                    <span className="text-sky-300 font-bold">{isRTL ? 'النظام 1 (20/10)' : 'System 1 (20/10)'}</span>
                    <span className="text-slate-300">
                      {stats?.s1Trades ?? 0} {isRTL ? 'صفقة' : 'T'} · {isRTL ? 'نجاح' : 'WR'}{' '}
                      <strong className="text-slate-100">{stats?.s1WinRate ?? 0}%</strong> ·{' '}
                      <strong className={(stats?.s1NetProfitUsd ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {fmtUsd(stats?.s1NetProfitUsd ?? 0)}
                      </strong>
                    </span>
                  </div>

                  <div className="px-3 py-2 rounded-xl sabaa-well flex items-center justify-between gap-2">
                    <span className="text-amber-300 font-bold">{isRTL ? 'النظام 2 (55/20)' : 'System 2 (55/20)'}</span>
                    <span className="text-slate-300">
                      {stats?.s2Trades ?? 0} {isRTL ? 'صفقة' : 'T'} · {isRTL ? 'نجاح' : 'WR'}{' '}
                      <strong className="text-slate-100">{stats?.s2WinRate ?? 0}%</strong> ·{' '}
                      <strong className={(stats?.s2NetProfitUsd ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {fmtUsd(stats?.s2NetProfitUsd ?? 0)}
                      </strong>
                    </span>
                  </div>

                  <div className="px-3 py-2 rounded-xl sabaa-well flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-bold">{isRTL ? 'الإجمالي التاريخي' : 'Combined Real Stats'}</span>
                    <span className="text-slate-300">
                      {stats?.totalTrades ?? 0} {isRTL ? 'صفقة' : 'T'} · {isRTL ? 'نجاح' : 'WR'}{' '}
                      <strong className="text-slate-100">{stats?.overallWinRate ?? 0}%</strong> ·{' '}
                      <strong className={(stats?.netProfitUsd ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {fmtUsd(stats?.netProfitUsd ?? 0)}
                      </strong>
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
                    ? 'كود TradingView Pine Script v6 — نظام Richard Dennis Turtle Pro'
                    : 'RichardDennis_TurtleTradingPro_v6.pine (TradingView Pine Script v6)'}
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
                {TURTLE_PRO_PINESCRIPT_V6}
              </pre>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
