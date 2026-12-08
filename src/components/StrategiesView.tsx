import React, { useState, useMemo } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  ChevronDown,
  Filter,
  Layers,
  Power,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import { IndicatorMetrics, Signal, StrategyResult, StrategySettings } from '../types';
import { useLanguage } from '../i18n/LanguageContext';

interface StrategiesViewProps {
  strategies?: StrategyResult[];
  settings?: StrategySettings;
  activeAsset: string;
  timeframe: number;
  currentPrice: number | null;
  selectedStrategy?: string;
  indicators?: IndicatorMetrics | null;
  activeSignal?: Signal | null;
  onSelectStrategy: (strategyId: string) => void;
  onToggleStrategy?: (strategyId: string, enabled: boolean) => void;
  onUpdateSettings?: (newSettings: StrategySettings) => Promise<void>;
}

// Full catalogue of institutional strategies matching Section 25 & 26
interface StrategyMeta {
  id: string;
  name: string;
  category: 'Trend' | 'Momentum' | 'Volatility' | 'Structure' | 'Oscillator' | 'Multi-Timeframe' | 'Price Action';
  description: string;
  defaultConfigKey?: keyof StrategySettings;
}

const STRATEGY_CATALOG: StrategyMeta[] = [
  {
    id: 'ema_trend',
    name: 'EMA Crossover & Trend',
    category: 'Trend',
    description: 'Fast exponential moving average crossover with 50 SMA baseline filter',
    defaultConfigKey: 'emaTrend',
  },
  {
    id: 'sma_crossover',
    name: 'SMA Crossover',
    category: 'Trend',
    description: 'Golden/Death cross using classical 20 & 50 period simple moving averages',
  },
  {
    id: 'ma_alignment',
    name: 'Moving Average Alignment',
    category: 'Trend',
    description: 'Multi-layer ribbon stacked in perfect numerical ascending/descending order',
  },
  {
    id: 'rsi_momentum',
    name: 'RSI Momentum',
    category: 'Momentum',
    description: 'Relative strength index expansion above 50 with directional velocity',
    defaultConfigKey: 'rsiMomentum',
  },
  {
    id: 'rsi_reversal',
    name: 'RSI Reversal & Reversion',
    category: 'Oscillator',
    description: 'Extreme exhaustion mean reversion from overbought (>70) and oversold (<30)',
  },
  {
    id: 'macd',
    name: 'MACD Crossover',
    category: 'Momentum',
    description: 'Fast MACD line crossing Signal line with zero-line confirmation',
    defaultConfigKey: 'macd',
  },
  {
    id: 'bollinger_bounce',
    name: 'Bollinger Mean Reversion',
    category: 'Volatility',
    description: 'Statistical 2-sigma band containment bounce back towards central SMA 20',
    defaultConfigKey: 'bollingerBounce',
  },
  {
    id: 'stochastic',
    name: 'Stochastic Oscillator',
    category: 'Oscillator',
    description: '%K and %D lines crossing inside extreme 20/80 boundaries',
  },
  {
    id: 'cci_strategy',
    name: 'CCI Trend Oscillator',
    category: 'Oscillator',
    description: 'Commodity Channel Index measuring deviation from statistical mean',
  },
  {
    id: 'adx_trend',
    name: 'ADX Trend Strength',
    category: 'Trend',
    description: 'Average Directional Index (>25) verifying true directional trend persistence',
  },
  {
    id: 'supertrend',
    name: 'SuperTrend ATR Filter',
    category: 'Trend',
    description: 'Dynamic ATR-based trailing trend stop confirming bullish or bearish regime',
  },
  {
    id: 'parabolic_sar',
    name: 'Parabolic SAR Acceleration',
    category: 'Trend',
    description: 'Stop-and-reverse price trailing dots indicating momentum continuation',
  },
  {
    id: 'ichimoku_cloud',
    name: 'Ichimoku Cloud Tenkan/Kijun',
    category: 'Trend',
    description: 'Tenkan-sen crossing Kijun-sen with cloud (Kumo) thickness confirmation',
  },
  {
    id: 'candlestick_pattern',
    name: 'Candlestick Patterns',
    category: 'Price Action',
    description: 'High-probability candlestick formations (Engulfing, Pinbars, Morning Stars)',
    defaultConfigKey: 'candlestick',
  },
  {
    id: 'support_resistance',
    name: 'Support & Resistance Zones',
    category: 'Structure',
    description: 'Clustered horizontal liquidity levels derived from multi-swing highs and lows',
    defaultConfigKey: 'supportResistance',
  },
  {
    id: 'breakout',
    name: 'ATR Volatility Breakout',
    category: 'Volatility',
    description: 'Price expansion beyond 20-candle channel with ATR volume expansion',
    defaultConfigKey: 'breakout',
  },
  {
    id: 'market_structure',
    name: 'Market Structure & Swings',
    category: 'Structure',
    description: 'Higher Highs (HH) / Higher Lows (HL) vs Lower Highs (LH) / Lower Lows (LL)',
    defaultConfigKey: 'marketStructure',
  },
  {
    id: 'pivot_point',
    name: 'Pivot Points (Classic Floor)',
    category: 'Structure',
    description: 'Daily/intraday floor trader pivot levels with support and resistance bands',
  },
  {
    id: 'fibonacci',
    name: 'Fibonacci Retracement (61.8%)',
    category: 'Structure',
    description: 'Golden ratio 50% and 61.8% pullback containment across recent swing range',
  },
  {
    id: 'price_action',
    name: 'Institutional Price Action',
    category: 'Price Action',
    description: '10-bar liquidity sweep pinbar rejection, wick dominance, and candle body momentum dynamics',
  },
  {
    id: 'atr_volatility',
    name: 'ATR Volatility Expansion',
    category: 'Volatility',
    description: 'Dynamic volatility filtering against excessive consolidation or erratic spreads',
  },
  {
    id: 'volume_flow',
    name: 'Volume Flow Analysis',
    category: 'Momentum',
    description: 'Tick volume impulse & price participation analysis confirming institutional moves',
  },
  {
    id: 'gann_price_time',
    name: 'W.D. Gann Price/Time Analysis',
    category: 'Structure',
    description: 'Calculates Gann 8ths, 1x1 geometric angles, and price/time harmonic squaring from real swings',
    defaultConfigKey: 'gannPriceTime',
  },
  {
    id: 'elliott_wave',
    name: 'Ralph Nelson Elliott Wave',
    category: 'Structure',
    description: 'Validates 5-wave impulse and ABC corrective structures with strict Wave 2-4 rule compliance',
    defaultConfigKey: 'elliottWave',
  },
  {
    id: 'darvas_box',
    name: 'Nicolas Darvas Box Strategy',
    category: 'Price Action',
    description: 'Constructs real 3-candle consolidation boxes and detects genuine candle-close breakouts',
    defaultConfigKey: 'darvasBox',
  },
  {
    id: 'multi_confluence',
    name: 'Multi-Timeframe Confluence',
    category: 'Multi-Timeframe',
    description: 'Aggregated quantitative consensus verifying trend agreement across timeframes',
    defaultConfigKey: 'multiConfluence',
  },
  {
    id: 'trend_following_pro',
    name: 'TREND FOLLOWING PRO (Python Engine)',
    category: 'Trend',
    description: 'Selective Python-computed EMA 50/200 trend detection with ADX filter, pullback confirmation, and strict trend-only entries',
  },
  {
    id: 'turtle_pro',
    name: 'Richard Dennis Turtle Trading Pro',
    category: 'Trend',
    description: 'Original Turtle System 1 (20/10) + Whipsaw Filter + System 2 (55/20), Wilder N ATR(20), 2N Stop Loss, and +0.5N Pyramiding up to 4 units',
    defaultConfigKey: 'turtlePro',
  },
  {
    id: 'ptj_pro',
    name: 'Paul Tudor Jones PRO System',
    category: 'Trend',
    description: 'Macro SMA 200 + EMA 50 pullback entries with RSI 50 confirmation, 100-pt rule compliance score, Swing+ATR SL, 1R–5R targets & monotonic trailing SL',
    defaultConfigKey: 'ptjPro',
  },
];

export const StrategiesView: React.FC<StrategiesViewProps> = ({
  strategies = [],
  settings,
  activeAsset,
  timeframe,
  currentPrice,
  selectedStrategy = 'confluence',
  indicators,
  activeSignal,
  onSelectStrategy,
  onToggleStrategy,
  onUpdateSettings,
}) => {
  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [filterDirection, setFilterDirection] = useState<'ALL' | 'UP' | 'DOWN' | 'WAIT'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [settingsModalStrat, setSettingsModalStrat] = useState<StrategyMeta | null>(null);
  const [modalFormValues, setModalFormValues] = useState<Record<string, any>>({});
  const [savingSettings, setSavingSettings] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const { t, tTerm, tDynamic, isRTL } = useLanguage();

  // Map of active strategies by ID
  const strategyMap = useMemo(() => {
    const map = new Map<string, StrategyResult>();
    for (const s of strategies) {
      map.set(s.strategyId, s);
      map.set(s.strategyId.replace(/_/g, ''), s);
    }
    if (!map.has('turtle_pro') && activeSignal?.turtleData) {
      const td = activeSignal.turtleData;
      const sigDir = td.lastSignal === 'BUY' ? 'UP' : td.lastSignal === 'SELL' ? 'DOWN' : 'WAIT';
      const turtleRes: StrategyResult = {
        strategyId: 'turtle_pro',
        strategyName: 'Richard Dennis Turtle Trading Pro',
        signal: sigDir,
        score: sigDir === 'UP' ? 86 : sigDir === 'DOWN' ? -86 : 0,
        weight: td.config?.weight ?? 1.5,
        candleTimestamp: td.evaluatedBarTime || 0,
        confidence: sigDir === 'WAIT' ? 30 : 86,
        normalizedScore: sigDir === 'WAIT' ? 30 : 86,
        bullishScore: td.lastSignal === 'BUY' ? 86 : td.marketState === 'UPTREND' ? 62 : 25,
        bearishScore: td.lastSignal === 'SELL' ? 86 : td.marketState === 'DOWNTREND' ? 62 : 25,
        status: td.dataReady ? 'READY' : 'INSUFFICIENT_DATA',
        dataValid: td.dataReady,
        qualified: sigDir !== 'WAIT',
        reasons: [td.statusMessage],
        blockerReasons: sigDir === 'WAIT' ? [td.statusMessage] : [],
        symbol: td.asset || activeAsset,
        timeframe: td.timeframe || timeframe,
        turtleData: td,
      };
      map.set('turtle_pro', turtleRes);
      map.set('turtlepro', turtleRes);
    }
    if (!map.has('ptj_pro') && activeSignal?.ptjData) {
      const pd = activeSignal.ptjData;
      const sigDir = pd.lastSignal === 'BUY' ? 'UP' : pd.lastSignal === 'SELL' ? 'DOWN' : 'WAIT';
      const ruleScore = Math.max(0, Math.min(100, Math.round(pd.signalScore || 0)));
      const ptjRes: StrategyResult = {
        strategyId: 'ptj_pro',
        strategyName: 'Paul Tudor Jones PRO System',
        signal: sigDir,
        score: sigDir === 'UP' ? ruleScore : sigDir === 'DOWN' ? -ruleScore : 0,
        weight: pd.config?.weight ?? 1.5,
        candleTimestamp: pd.evaluatedBarTime || 0,
        confidence: ruleScore,
        normalizedScore: ruleScore,
        bullishScore: pd.lastSignal === 'BUY' ? ruleScore : pd.trendState === 'BULLISH' ? 50 : 20,
        bearishScore: pd.lastSignal === 'SELL' ? ruleScore : pd.trendState === 'BEARISH' ? 50 : 20,
        status: pd.dataReady ? 'READY' : 'INSUFFICIENT_DATA',
        dataValid: pd.dataReady,
        qualified: sigDir !== 'WAIT',
        reasons: [pd.statusMessage],
        blockerReasons: sigDir === 'WAIT' ? [pd.statusMessage] : [],
        symbol: pd.asset || activeAsset,
        timeframe: pd.timeframe || timeframe,
        ptjData: pd,
      };
      map.set('ptj_pro', ptjRes);
      map.set('ptjpro', ptjRes);
    }
    return map;
  }, [strategies, activeSignal?.turtleData, activeSignal?.ptjData, activeAsset, timeframe]);

  // Filtered strategy list
  const filteredCatalog = useMemo(() => {
    return STRATEGY_CATALOG.filter((item) => {
      // Category filter
      if (filterCategory !== 'ALL' && item.category !== filterCategory) return false;

      // Search query filter
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchName = item.name.toLowerCase().includes(query) || tTerm(item.name).toLowerCase().includes(query);
        const matchDesc = item.description.toLowerCase().includes(query);
        const matchCat = item.category.toLowerCase().includes(query) || tTerm(item.category).toLowerCase().includes(query);
        if (!matchName && !matchDesc && !matchCat) return false;
      }

      // Direction filter
      if (filterDirection !== 'ALL') {
        const res = strategyMap.get(item.id) || strategyMap.get(item.id.replace(/_/g, ''));
        const dir = res?.signal || 'WAIT';
        if (dir !== filterDirection) return false;
      }

      return true;
    });
  }, [filterCategory, filterDirection, searchQuery, strategyMap]);

  // Active count
  const upCount = strategies.filter((s) => s.signal === 'UP').length;
  const downCount = strategies.filter((s) => s.signal === 'DOWN').length;
  const waitCount = strategies.filter((s) => s.signal === 'WAIT' || !s.signal).length;

  const handleOpenSettings = (meta: StrategyMeta) => {
    setSettingsModalStrat(meta);
    if (meta.defaultConfigKey && settings && (settings as any)[meta.defaultConfigKey]) {
      setModalFormValues({ ...(settings as any)[meta.defaultConfigKey] });
    } else {
      setModalFormValues({ weight: 1.2, enabled: true });
    }
    setSaveSuccess(false);
  };

  const handleSaveModalSettings = async () => {
    if (!settingsModalStrat || !onUpdateSettings || !settings) return;
    setSavingSettings(true);
    try {
      const updated: any = { ...settings };
      if (settingsModalStrat.defaultConfigKey) {
        updated[settingsModalStrat.defaultConfigKey] = {
          ...(updated[settingsModalStrat.defaultConfigKey] || {}),
          ...modalFormValues,
        };
      }
      await onUpdateSettings(updated);
      setSaveSuccess(true);
      setTimeout(() => {
        setSettingsModalStrat(null);
        setSaveSuccess(false);
      }, 1000);
    } catch (e) {
      console.error('Failed to save strategy settings', e);
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div id="strategies-view" className="space-y-6">
      {/* 1. Header Banner & Confluence Engine Selector */}
      <div className="p-5 sm:p-6 rounded-2xl sabaa-panel-gold">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
                <Zap className="w-4.5 h-4.5" />
              </div>
              <h1 className="text-lg sm:text-xl font-black tracking-tight sabaa-wordmark">
                {t('strategiesView.title', 'Institutional Strategy Engine')}
              </h1>
              <span className="text-xs font-mono text-amber-300/90 font-semibold">
                · {t('strategiesView.badge', '26 Real Strategies')}
              </span>
            </div>
            <p className="text-xs text-slate-400 max-w-2xl">
              {t(
                'strategiesView.description',
                'Deterministic quantitative models running continuously on real Pocket Option tick and candle streams. Zero simulation, zero mock indicators.'
              )}
            </p>
          </div>

          {/* Master Strategy Execution Mode Selector */}
          <div className="flex flex-wrap items-center gap-2.5 sabaa-well p-2 rounded-xl">
            <button
              onClick={() => onSelectStrategy('confluence')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                selectedStrategy === 'confluence'
                  ? 'sabaa-btn-gold'
                  : 'sabaa-btn-surface'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{tTerm('Multi-Strategy Confluence')}</span>
              <span className="text-[10px] opacity-80 font-mono">
                · {t('strategiesView.recommended', 'Recommended')}
              </span>
            </button>

            <div className="text-[11px] font-mono text-slate-400 px-1.5 hidden sm:block">
              {t('strategiesView.mode', 'Mode')}:{' '}
              <strong className="text-amber-300">
                {selectedStrategy === 'confluence' ? t('strategiesView.consensus', 'Consensus (26)') : selectedStrategy.toUpperCase()}
              </strong>
            </div>
          </div>
        </div>

        {/* Aggregate Real-Time Score Pulse */}
        <div className="mt-5 pt-4 border-t border-white/[0.08] grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl sabaa-kpi-card flex items-center justify-between">
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-400">{t('strategiesView.bullishConsensus', 'Bullish Consensus')}</div>
              <div className="text-xl font-black font-mono tabular-nums text-emerald-400">{upCount} {tTerm('UP')}</div>
            </div>
            <TrendingUp className="w-5 h-5 text-emerald-400/70" />
          </div>

          <div className="p-3.5 rounded-xl sabaa-kpi-card flex items-center justify-between">
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-400">{t('strategiesView.bearishConsensus', 'Bearish Consensus')}</div>
              <div className="text-xl font-black font-mono tabular-nums text-rose-400">{downCount} {tTerm('DOWN')}</div>
            </div>
            <TrendingDown className="w-5 h-5 text-rose-400/70" />
          </div>

          <div className="p-3.5 rounded-xl sabaa-kpi-card flex items-center justify-between">
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-400">{t('strategiesView.neutralConsolidating', 'Neutral / Consolidating')}</div>
              <div className="text-xl font-black font-mono tabular-nums text-amber-300">{waitCount} {tTerm('WAIT')}</div>
            </div>
            <Activity className="w-5 h-5 text-amber-400/70" />
          </div>

          <div className="p-3.5 rounded-xl sabaa-kpi-card flex items-center justify-between">
            <div className="min-w-0">
              <div className="text-[10px] uppercase font-bold text-slate-400">{t('strategiesView.streamAsset', 'Stream Asset')}</div>
              <div className="text-sm font-black font-mono tabular-nums text-white truncate">{activeAsset} ({timeframe}s)</div>
            </div>
            <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
          </div>
        </div>
      </div>

      {/* 2. Filter & Search Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 sabaa-panel p-3.5 rounded-2xl">
        {/* Category Chips */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {['ALL', 'Trend', 'Momentum', 'Oscillator', 'Volatility', 'Structure', 'Price Action'].map((cat) => (
            <button
              key={cat}
              onClick={() => setFilterCategory(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                filterCategory === cat
                  ? 'sabaa-btn-gold'
                  : 'sabaa-btn-surface text-slate-300'
              }`}
            >
              {tTerm(cat)}
            </button>
          ))}
        </div>

        {/* Direction Filter & Search */}
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="flex items-center gap-1 sabaa-well p-1 rounded-xl text-xs">
            <button
              onClick={() => setFilterDirection('ALL')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                filterDirection === 'ALL' ? 'sabaa-btn-gold' : 'text-slate-400 hover:text-white'
              }`}
            >
              {tTerm('ALL')}
            </button>
            <button
              onClick={() => setFilterDirection('UP')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                filterDirection === 'UP' ? 'sabaa-btn-emerald' : 'text-slate-400 hover:text-emerald-400'
              }`}
            >
              {tTerm('UP')}
            </button>
            <button
              onClick={() => setFilterDirection('DOWN')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                filterDirection === 'DOWN' ? 'sabaa-btn-crimson' : 'text-slate-400 hover:text-rose-400'
              }`}
            >
              {tTerm('DOWN')}
            </button>
          </div>

          <div className="relative flex-1 sm:w-56">
            <Search className={`w-3.5 h-3.5 text-slate-400 absolute ${isRTL ? 'right-3' : 'left-3'} top-1/2 -translate-y-1/2`} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('strategiesView.searchPlaceholder', 'Search strategy...')}
              className={`w-full ${isRTL ? 'pr-9 pl-3' : 'pl-9 pr-3'} py-2 rounded-xl sabaa-input text-xs placeholder:text-slate-500`}
            />
          </div>
        </div>
      </div>

      {/* 3. Real Strategy Cards Grid (Section 26) - Fluid Adaptive Scaling */}
      <div className="adaptive-strategy-grid">
        {filteredCatalog.map((meta) => {
          const res = strategyMap.get(meta.id) || strategyMap.get(meta.id.replace(/_/g, ''));
          const isSelected = selectedStrategy === meta.id;
          const signalDir = res?.signal || 'WAIT';
          const isUp = signalDir === 'UP';
          const isDown = signalDir === 'DOWN';
          const isWait = signalDir === 'WAIT';

          const isReady = res?.status === 'READY' && res?.dataValid;
          const bullishScore = res?.bullishScore ?? null;
          const bearishScore = res?.bearishScore ?? null;
          const reasons = res?.reasons && res.reasons.length > 0 ? res.reasons : [meta.description];
          const conditions = res?.conditions || [];
          const evidence = res?.evidence || [];

          // Derive relevant live indicator values for this specific strategy
          const getMetricsPreview = () => {
            if (meta.id === 'ema_trend' && indicators) {
              return [
                { label: isRTL ? 'المتوسط السريع EMA' : 'Fast EMA', val: indicators.emaFast ? indicators.emaFast.toFixed(5) : '—' },
                { label: isRTL ? 'المتوسط البطيء EMA' : 'Slow EMA', val: indicators.emaSlow ? indicators.emaSlow.toFixed(5) : '—' },
              ];
            }
            if ((meta.id === 'rsi_momentum' || meta.id === 'rsi_reversal') && indicators) {
              return [
                { label: isRTL ? 'مؤشر RSI (14)' : 'RSI (14)', val: indicators.rsi ? indicators.rsi.toFixed(1) : '—' },
                { label: isRTL ? 'نطاق التشبع' : 'Threshold', val: '70 / 30' },
              ];
            }
            if (meta.id === 'macd' && indicators?.macd) {
              return [
                { label: 'MACD', val: indicators.macd.macd.toFixed(5) },
                { label: isRTL ? 'خط الإشارة' : 'Signal', val: indicators.macd.signal.toFixed(5) },
              ];
            }
            if (meta.id === 'bollinger_bounce' && indicators?.bollinger) {
              return [
                { label: isRTL ? 'الحد العلوي' : 'Upper Band', val: indicators.bollinger.upper.toFixed(5) },
                { label: isRTL ? 'الحد السفلي' : 'Lower Band', val: indicators.bollinger.lower.toFixed(5) },
              ];
            }
            if (meta.id === 'stochastic' && indicators?.stochastic) {
              return [
                { label: '%K', val: indicators.stochastic.k.toFixed(1) },
                { label: '%D', val: indicators.stochastic.d.toFixed(1) },
              ];
            }
            if (meta.id === 'adx_trend' && indicators?.adx) {
              return [
                { label: 'ADX', val: indicators.adx.adx.toFixed(1) },
                { label: '+DI / -DI', val: `${indicators.adx.plusDI.toFixed(0)} / ${indicators.adx.minusDI.toFixed(0)}` },
              ];
            }
            if (meta.id === 'atr_volatility' && indicators?.atr) {
              return [
                { label: 'ATR (14)', val: indicators.atr.toFixed(5) },
                { label: isRTL ? 'حالة التقلب' : 'Regime', val: tTerm(indicators.volatilityState) },
              ];
            }
            if (meta.id === 'gann_price_time') {
              const gd = res?.gannData || activeSignal?.gannData;
              const anchorPrice = gd?.anchorHigh?.price ?? gd?.angles?.[0]?.anchorPrice ?? (gd as any)?.anchorPrice;
              const trendAr = gd?.dominantTrend ? tTerm(gd.dominantTrend) : '—';
              return [
                {
                  label: isRTL ? 'الاتجاه / تربيع الزمن' : 'Trend / Time Square',
                  val: gd
                    ? `${trendAr} (${gd.isPriceTimeSquared ? (isRTL ? 'مربّع' : 'Squared') : (isRTL ? 'نشط' : ((gd as any).timeSquareStatus || 'Active'))})`
                    : (isRTL ? 'في انتظار البيانات' : 'Awaiting data'),
                },
                {
                  label: isRTL ? 'ارتكاز جان / زاوية 1×1' : 'Gann Anchor / 1x1 Angle',
                  val: gd && typeof anchorPrice === 'number'
                    ? `${anchorPrice.toFixed(4)} (${isRTL ? 'شموع' : 'Bars'}: ${gd.elapsedBars ?? 0})`
                    : '—',
                },
              ];
            }
            if (meta.id === 'elliott_wave') {
              const ed = res?.elliottData || activeSignal?.elliottData;
              return [
                {
                  label: isRTL ? 'الموجة / الحالة' : 'Wave Pos / Status',
                  val: ed
                    ? `${isRTL ? 'م' : 'W'}${ed.currentWave ?? '—'} (${ed.structureStatus ? tTerm(ed.structureStatus) : (isRTL ? 'قيد التكوين' : 'Forming')})`
                    : (isRTL ? 'في انتظار البيانات' : 'Awaiting data'),
                },
                {
                  label: isRTL ? 'ثقة الموجة' : 'Wave Confidence',
                  val: ed ? `${ed.confidenceScore ?? 0}% (${ed.dominantTrend ? tTerm(ed.dominantTrend) : '—'})` : '—',
                },
              ];
            }
            if (meta.id === 'darvas_box') {
              const dd = res?.darvasData || activeSignal?.darvasData;
              return [
                {
                  label: isRTL ? 'الصندوق النشط' : 'Active Box',
                  val: dd?.activeBox && typeof dd.activeBox.lower === 'number' && typeof dd.activeBox.upper === 'number'
                    ? `${dd.activeBox.lower.toFixed(4)} - ${dd.activeBox.upper.toFixed(4)}`
                    : (isRTL ? 'قيد التكوين' : 'Forming'),
                },
                {
                  label: isRTL ? 'الاختراق / الشموع' : 'Breakout / Bars',
                  val: dd?.activeBox
                    ? `${tTerm(dd.activeBox.breakoutStatus || 'INSIDE')} (${dd.activeBox.candlesInside ?? (dd.activeBox as any).candleCount ?? 0} ${isRTL ? 'شمعة' : 'bars'})`
                    : '—',
                },
              ];
            }
            if (meta.id === 'turtle_pro') {
              const td = res?.turtleData || activeSignal?.turtleData;
              const sysText = td
                ? isRTL
                  ? td.activeSystem === 'S1_20' ? 'نظام 1 (20)' : td.activeSystem === 'S2_55' ? 'نظام 2 (55)' : 'مراقبة'
                  : td.activeSystem
                : '';
              return [
                {
                  label: isRTL ? 'دونشيان 20 / N' : 'DC 20 / N (ATR20)',
                  val: td?.dataReady && td.donchian20High && td.donchian20Low
                    ? `${td.donchian20Low.toFixed(4)}–${td.donchian20High.toFixed(4)} (N=${td.nValue?.toFixed(4) ?? '—'})`
                    : (isRTL ? 'تجميع 55 شمعة' : 'Collecting 55 bars'),
                },
                {
                  label: isRTL ? 'النظام / فلتر التذبذب' : 'System / Whipsaw',
                  val: td
                    ? `${sysText} · ${td.whipsawFilter.s1Blocked ? (isRTL ? 'ن1 محجوب' : 'S1 Skip') : (isRTL ? 'ن1 جاهز' : 'S1 Ready')}`
                    : (isRTL ? 'استعداد' : 'Standby'),
                },
              ];
            }
            if (meta.id === 'ptj_pro') {
              const pd = res?.ptjData || activeSignal?.ptjData;
              const trendTxt = pd
                ? isRTL
                  ? pd.trendState === 'BULLISH' ? 'صاعد' : pd.trendState === 'BEARISH' ? 'هابط' : 'محايد'
                  : pd.trendState
                : '';
              return [
                {
                  label: isRTL ? 'SMA 200 / EMA 50' : 'SMA 200 / EMA 50',
                  val: pd?.dataReady && pd.indicators.sma200 && pd.indicators.ema50
                    ? `${pd.indicators.sma200.toFixed(4)} / ${pd.indicators.ema50.toFixed(4)}`
                    : (isRTL ? 'تجميع 200 شمعة' : 'Collecting 200 bars'),
                },
                {
                  label: isRTL ? 'التقييم / الاتجاه' : 'Score / Trend',
                  val: pd ? `${pd.signalScore}/100 (${pd.scoreGrade}) · ${trendTxt}` : (isRTL ? 'استعداد' : 'Standby'),
                },
              ];
            }
            return [
              { label: tTerm('Timeframe'), val: `${timeframe}s` },
              { label: tTerm('Current Price'), val: currentPrice ? currentPrice.toFixed(5) : '—' },
            ];
          };

          const metrics = getMetricsPreview();

          return (
            <div
              key={meta.id}
              className={`rounded-2xl transition-all duration-200 flex flex-col justify-between overflow-hidden ${
                isSelected
                  ? 'sabaa-panel-gold'
                  : isUp
                  ? 'sabaa-panel-emerald'
                  : isDown
                  ? 'sabaa-panel-crimson'
                  : 'sabaa-panel'
              }`}
            >
              {/* Card Header */}
              <div className="p-4 border-b border-slate-800/80">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 text-[10px] font-mono font-bold rounded bg-slate-800 text-slate-300 border border-slate-700">
                        {tTerm(meta.category)}
                      </span>
                      {isSelected && (
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                          ⭐ {t('strategies.primaryDriver', 'PRIMARY DRIVER')}
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-white mt-1.5 uppercase tracking-wide">
                      {tTerm(meta.name)}
                    </h3>
                  </div>

                  <div className="flex flex-col items-end gap-1 text-[11px] font-mono">
                    <div className="flex items-center gap-1">
                      <span className={`w-2 h-2 rounded-full ${res?.qualified ? 'bg-emerald-400 animate-pulse' : isReady ? 'bg-amber-400' : 'bg-slate-500'}`} />
                      <span className={`font-bold ${res?.qualified ? 'text-emerald-400' : isReady ? 'text-amber-400' : 'text-slate-400'}`}>
                        {res?.qualified ? tTerm('CONFIRMED') : (res?.status === 'INSUFFICIENT_DATA' ? tTerm('Insufficient candles') : tTerm('WAIT'))}
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-500">
                      {res?.symbol || activeAsset} • {timeframe}s
                    </span>
                  </div>
                </div>
              </div>

              {/* Direction & Bullish/Bearish Score Gauges (Section 26) */}
              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-400">{t('strategies.direction', 'Current Direction')}:</span>
                  <div className="flex items-center gap-1.5">
                    {res?.qualified && isUp && (
                      <span className="px-3 py-1 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 font-black font-mono text-sm flex items-center gap-1">
                        <TrendingUp className="w-3.5 h-3.5" />
                        {tTerm('UP')}
                      </span>
                    )}
                    {res?.qualified && isDown && (
                      <span className="px-3 py-1 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-400 font-black font-mono text-sm flex items-center gap-1">
                        <TrendingDown className="w-3.5 h-3.5" />
                        {tTerm('DOWN')}
                      </span>
                    )}
                    {(!res?.qualified || isWait) && (
                      <span className="px-3 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-400 font-black font-mono text-sm flex items-center gap-1">
                        {tTerm('WAIT')}
                      </span>
                    )}
                  </div>
                </div>

                {/* Bullish vs Bearish Dual Score or True Status */}
                {res?.qualified && bullishScore !== null && bearishScore !== null ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-emerald-400 font-bold">{tTerm('Bullish')}: {bullishScore}%</span>
                      <span className="text-rose-400 font-bold">{tTerm('Bearish')}: {bearishScore}%</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-950 overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-500"
                        style={{ width: `${bullishScore}%` }}
                      />
                      <div
                        className="h-full bg-rose-500 transition-all duration-500"
                        style={{ width: `${bearishScore}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 pt-0.5">
                      <span>{t('strategies.score', 'Strategy Score')}:</span>
                      <span className="font-bold text-emerald-400">{res.normalizedScore ?? bullishScore}%</span>
                    </div>
                  </div>
                ) : (
                  <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] font-mono text-slate-400 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">{t('strategies.status', 'Strategy Status')}:</span>
                      <span className="font-bold text-amber-400">
                        {res?.status === 'INSUFFICIENT_DATA' ? tTerm('Waiting for data') : tTerm('No valid setup')}
                      </span>
                    </div>
                    {res?.normalizedScore !== undefined && res?.normalizedScore !== null && (
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">{t('scoreTable.score', 'Score')}:</span>
                        <span className="font-bold text-slate-300">{res.normalizedScore}% ({tTerm('WAIT')})</span>
                      </div>
                    )}
                    {res?.blockerReasons && res.blockerReasons.length > 0 && (
                      <div className="text-[10px] text-amber-300/80 truncate pt-0.5" title={res.blockerReasons[0]}>
                        {isRTL ? 'سبب الانتظار:' : 'Blocker:'} {tDynamic(res.blockerReasons[0])}
                      </div>
                    )}
                    {res?.mandatoryConditionsTotal !== undefined && (
                      <div className="text-[10px] text-slate-500 flex justify-between pt-0.5">
                        <span>{isRTL ? 'الشروط الإلزامية:' : 'Mandatory Conditions:'}</span>
                        <span>
                          {res.mandatoryConditionsPassed ?? 0}/{res.mandatoryConditionsTotal}{' '}
                          {isRTL ? 'متحقق' : 'passed'}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Indicator Metric Values */}
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800/60 font-mono text-xs">
                  {metrics.map((m, idx) => (
                    <div key={idx} className="p-2 rounded-lg bg-slate-950/60 border border-slate-800">
                      <div className="text-[10px] text-slate-400 uppercase">{m.label}</div>
                      <div className="font-bold text-slate-200 truncate">{m.val}</div>
                    </div>
                  ))}
                </div>

                {/* Verifiable Conditions / Evidence */}
                {evidence.length > 0 ? (
                  <div className="pt-2 border-t border-slate-800/60 space-y-1">
                    <div className="text-[11px] font-bold text-slate-400 uppercase">
                      {isRTL ? 'الأدلة الفنية المتحققة:' : 'Verifiable Evidence:'}
                    </div>
                    {evidence.slice(0, 2).map((ev: any, idx) => (
                      <div key={idx} className="text-xs bg-slate-950/50 p-1.5 rounded border border-slate-800/80 flex items-start gap-1.5">
                        <CheckCircle2
                          className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                            ev.result ? 'text-emerald-400' : 'text-slate-500'
                          }`}
                        />
                        <div className="leading-tight">
                          <span className="font-mono text-[11px] text-slate-200 font-semibold">
                            {typeof ev.condition === 'object' ? (ev.condition?.signal ? `${ev.condition.signal}: ${ev.condition.value || ''}` : JSON.stringify(ev.condition)) : String(ev.condition || '')}
                          </span>
                          <span className="text-[10px] text-slate-400 block">
                            {typeof ev.actual === 'object' ? (ev.actual?.signal ? `${ev.actual.signal}: ${ev.actual.value || ''}` : JSON.stringify(ev.actual)) : String(ev.actual || '')}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="pt-2 border-t border-slate-800/60 space-y-1">
                    <div className="text-[11px] font-bold text-slate-400 uppercase">
                      {isRTL ? 'التفسير الفني:' : 'Reason:'}
                    </div>
                    {reasons.slice(0, 2).map((r: any, idx) => {
                      const displayReason = typeof r === 'object' && r !== null
                        ? (r.signal && r.value ? `${r.signal} (${r.value})` : Array.isArray(r.evidence) ? r.evidence.join('; ') : JSON.stringify(r))
                        : tDynamic(String(r));
                      return (
                        <div key={idx} className="text-xs text-slate-300 flex items-start gap-1.5 leading-snug">
                          <CheckCircle2
                            className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                              isUp ? 'text-emerald-400' : isDown ? 'text-rose-400' : 'text-amber-400'
                            }`}
                          />
                          <span>{displayReason}</span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Detailed Structural Breakdown for Gann, Elliott, Darvas */}
                {meta.id === 'gann_price_time' && (res?.gannData || activeSignal?.gannData) && (
                  <div className="pt-2 border-t border-slate-800/60 space-y-1.5 text-[11px] font-mono">
                    {(() => {
                      const gd = (res?.gannData || activeSignal?.gannData)!;
                      const anchorVal = gd.anchorHigh?.price ?? gd.angles?.[0]?.anchorPrice ?? (gd as any).anchorPrice;
                      const anchorType = (gd as any).anchorType || (isRTL ? 'قمة ارتكاز' : 'Swing High');
                      const priceRange = typeof gd.range === 'number' ? gd.range : (gd as any).priceRange;
                      const cycleBars = gd.nearestTimeCycle ?? (gd as any).nearestCycle ?? 'N/A';
                      const cycleDist = (gd as any).cycleDistance ?? gd.barsToCycle ?? 0;
                      const isSquared = gd.isPriceTimeSquared ?? ((gd as any).timeSquareStatus?.includes('SQUARED') || false);

                      return (
                        <div className="bg-slate-950/80 p-2 rounded-lg border border-amber-500/20 space-y-1">
                          <div className="flex items-center justify-between text-amber-300 font-bold">
                            <span>{isRTL ? 'أدلة جان للسعر والزمن' : 'GANN PRICE/TIME EVIDENCE'}</span>
                            <span>{tTerm(gd.dominantTrend)}</span>
                          </div>
                          <div className="grid grid-cols-2 gap-1 text-[10px] text-slate-400">
                            <div>{isRTL ? 'الارتكاز:' : 'Anchor:'} <span className="text-slate-200">{typeof anchorVal === 'number' ? anchorVal.toFixed(4) : 'N/A'} ({anchorType})</span></div>
                            <div>{isRTL ? 'المدى:' : 'Range (H-L):'} <span className="text-slate-200">{typeof priceRange === 'number' ? priceRange.toFixed(4) : 'N/A'}</span></div>
                            <div>{isRTL ? 'الدورة:' : 'Cycle:'} <span className="text-slate-200">{cycleBars} {isRTL ? 'شمعة' : 'bars'} ({isRTL ? 'بعد:' : 'Dist:'} {cycleDist})</span></div>
                            <div>{isRTL ? 'المنقضي:' : 'Elapsed:'} <span className="text-slate-200">{gd.elapsedBars ?? 0} {isRTL ? 'شمعة' : 'bars'}</span></div>
                          </div>
                          <div className="pt-1 text-[10px] flex items-center justify-between">
                            <span className="text-slate-400">{isRTL ? 'تربيع الزمن:' : 'Time-Square:'}</span>
                            <span className={`font-bold ${isSquared ? 'text-amber-400' : 'text-slate-300'}`}>
                              {isSquared
                                ? `${isRTL ? 'مربّع' : 'SQUARED'} (${gd.priceTimeSquareRatio ?? 1}x)`
                                : (isRTL ? 'قيد التكوين' : 'IN PROGRESS')}
                            </span>
                          </div>
                          {gd.gannLevels && gd.gannLevels.length > 0 && (
                            <div className="pt-1 border-t border-slate-800/80 flex flex-wrap gap-1 text-[9px]">
                              {gd.gannLevels.filter(l => l.type === 'EQUILIBRIUM' || l.fraction.includes('4/8') || l.fraction.includes('2/8') || l.fraction.includes('6/8')).slice(0, 3).map((l, i) => (
                                <span key={i} className="px-1 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                                  {l.fraction}: {typeof l.price === 'number' ? l.price.toFixed(4) : l.price}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {meta.id === 'elliott_wave' && (res?.elliottData || activeSignal?.elliottData) && (
                  <div className="pt-2 border-t border-slate-800/60 space-y-1.5 text-[11px] font-mono">
                    {(() => {
                      const ed = (res?.elliottData || activeSignal?.elliottData)!;
                      return (
                        <div className="bg-slate-950/80 p-2 rounded-lg border border-sky-500/20 space-y-1">
                          <div className="flex items-center justify-between text-sky-300 font-bold">
                            <span>{isRTL ? 'هيكل موجات إليوت' : 'ELLIOTT WAVE STRUCTURE'}</span>
                            <span>{isRTL ? 'م' : 'W'}{ed.currentWave ?? '—'} ({tTerm(ed.dominantTrend || 'ACTIVE')})</span>
                          </div>
                          <div className="text-[10px] text-slate-300">
                            {isRTL ? 'الحالة:' : 'Status:'} <span className="text-sky-400 font-bold">{tTerm(ed.structureStatus || 'Forming')}</span> • {isRTL ? 'الثقة:' : 'Confidence:'} <span className="text-emerald-400 font-bold">{ed.confidenceScore ?? 0}%</span>
                          </div>
                          {ed.lastConfirmedStructure && (
                            <div className="text-[10px] text-slate-400">
                              {isRTL ? 'الهيكل المؤكد:' : 'Confirmed:'} <span className="text-slate-200">{ed.lastConfirmedStructure}</span>
                            </div>
                          )}
                          {ed.alternativeCount && (
                            <div className="text-[10px] text-purple-300">
                              {isRTL ? 'العد البديل:' : 'Alt Count:'} <span className="text-slate-300">{ed.alternativeCount}</span>
                            </div>
                          )}
                          {Array.isArray(ed.rulesChecked) && ed.rulesChecked.length > 0 && (
                            <div className="pt-1 border-t border-slate-800/80 space-y-0.5 text-[10px]">
                              {ed.rulesChecked.map((rc, i) => (
                                <div key={i} className="flex items-center gap-1.5">
                                  <span className={rc.passed ? 'text-emerald-400 font-bold' : 'text-slate-500 font-bold'}>
                                    {rc.passed ? '✓' : '✗'}
                                  </span>
                                  <span className="text-slate-300">{rc.rule}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {meta.id === 'darvas_box' && (res?.darvasData || activeSignal?.darvasData) && (
                  <div className="pt-2 border-t border-slate-800/60 space-y-1.5 text-[11px] font-mono">
                    {(() => {
                      const dd = (res?.darvasData || activeSignal?.darvasData)!;
                      const box = dd.activeBox;
                      const candlesCount = box?.candlesInside ?? (box as any)?.candleCount ?? 0;
                      const heightPercent = typeof (box as any)?.boxHeightPct === 'number'
                        ? (box as any).boxHeightPct
                        : (typeof box?.spreadPercent === 'number' ? box.spreadPercent : 0);

                      return (
                        <div className="bg-slate-950/80 p-2 rounded-lg border border-rose-500/20 space-y-1">
                          <div className="flex items-center justify-between text-rose-300 font-bold">
                            <span>{isRTL ? 'منهجية صناديق دارفاس' : 'DARVAS BOX METHODOLOGY'}</span>
                            <span>{box?.isConfirmed ? tTerm('BOX CONFIRMED') : tTerm('FORMING')}</span>
                          </div>
                          {box ? (
                            <div className="space-y-1 text-[10px]">
                              <div className="flex items-center justify-between">
                                <span className="text-slate-400">{isRTL ? 'سقف الصندوق (مقاومة):' : 'Top Resistance:'}</span>
                                <span className="text-rose-400 font-bold">{typeof box.upper === 'number' ? box.upper.toFixed(4) : 'N/A'}</span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-slate-400">{isRTL ? 'قاع الصندوق (دعم):' : 'Bottom Support:'}</span>
                                <span className="text-emerald-400 font-bold">{typeof box.lower === 'number' ? box.lower.toFixed(4) : 'N/A'}</span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-slate-400">{isRTL ? 'التماسك:' : 'Consolidation:'}</span>
                                <span className="text-slate-300">
                                  {candlesCount} {isRTL ? 'شمعة' : 'bars'} ({heightPercent.toFixed(2)}% {isRTL ? 'ارتفاع' : 'height'})
                                </span>
                              </div>
                              <div className="flex items-center justify-between pt-0.5 border-t border-slate-800">
                                <span className="text-slate-400">{isRTL ? 'حالة الاختراق:' : 'Breakout State:'}</span>
                                <span className={`font-bold ${
                                  box.breakoutStatus === 'BREAKOUT_UP'
                                    ? 'text-emerald-400'
                                    : box.breakoutStatus === 'BREAKDOWN_DOWN'
                                    ? 'text-rose-400'
                                    : 'text-amber-400'
                                }`}>
                                  {tTerm(box.breakoutStatus || 'INSIDE')}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div className="text-[10px] text-slate-500">
                              {isRTL
                                ? 'جارٍ البحث عن قمة وقاع تماسك مؤكدين بـ 3 شموع.'
                                : 'Searching for confirmed 3-candle consolidation peak and trough.'}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {meta.id === 'turtle_pro' && (res?.turtleData || activeSignal?.turtleData) && (
                  <div className="pt-2 border-t border-slate-800/60 space-y-1.5 text-[11px] font-mono">
                    {(() => {
                      const td = (res?.turtleData || activeSignal?.turtleData)!;
                      const mStateAr =
                        td.marketState === 'UPTREND'
                          ? 'اتجاه صاعد'
                          : td.marketState === 'DOWNTREND'
                          ? 'اتجاه هابط'
                          : td.marketState === 'RANGING'
                          ? 'نطاق عرضي'
                          : 'انتظار';
                      const posAr =
                        td.position.status === 'OPEN_LONG'
                          ? 'شراء مفتوح'
                          : td.position.status === 'OPEN_SHORT'
                          ? 'بيع مفتوح'
                          : 'لا توجد صفقة';
                      return (
                        <div className="bg-slate-950/80 p-2 rounded-lg border border-amber-500/25 space-y-1 text-[10px]">
                          <div className="flex items-center justify-between text-amber-300 font-bold">
                            <span>{isRTL ? 'السلاحف PRO (ن1 20/10 · ن2 55/20)' : 'TURTLE PRO (S1 20/10 · S2 55/20)'}</span>
                            <span>{isRTL ? mStateAr : td.marketState}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400">{isRTL ? 'المركز:' : 'Position:'}</span>
                            <span className="text-slate-200 font-bold">
                              {isRTL ? posAr : td.position.status} ({td.position.units}/{td.position.maxUnits}{isRTL ? 'و' : 'U'})
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400">{isRTL ? 'إحصاءات ن1 / ن2:' : 'S1 / S2 Stats:'}</span>
                            <span className="text-slate-300">
                              {isRTL ? 'ن1' : 'S1'}: {td.stats.s1Trades} ({td.stats.s1WinRate}%) · {isRTL ? 'ن2' : 'S2'}: {td.stats.s2Trades} ({td.stats.s2WinRate}%)
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {meta.id === 'ptj_pro' && (res?.ptjData || activeSignal?.ptjData) && (
                  <div className="pt-2 border-t border-slate-800/60 space-y-1.5 text-[11px] font-mono">
                    {(() => {
                      const pd = (res?.ptjData || activeSignal?.ptjData)!;
                      const trendAr = pd.trendState === 'BULLISH' ? 'صاعد' : pd.trendState === 'BEARISH' ? 'هابط' : 'محايد';
                      const posAr = pd.position.status === 'OPEN_LONG' ? 'شراء مفتوح' : pd.position.status === 'OPEN_SHORT' ? 'بيع مفتوح' : 'لا توجد صفقة';
                      const stageAr =
                        pd.position.trailingStage === 'BE (1R)'
                          ? 'تعادل (1R)'
                          : pd.position.trailingStage === 'LOCK +1R (2R)'
                          ? 'تأمين +1R'
                          : pd.position.trailingStage === 'TRAIL +2R (3R)'
                          ? 'تتبع +2R'
                          : pd.position.trailingStage === 'INITIAL SL'
                          ? 'الوقف الأساسي'
                          : 'جاهز';
                      return (
                        <div className="bg-slate-950/80 p-2 rounded-lg border border-sky-500/25 space-y-1 text-[10px]">
                          <div className="flex items-center justify-between text-sky-300 font-bold">
                            <span>{isRTL ? 'PTJ PRO (SMA 200 + EMA 50)' : 'PTJ PRO (SMA 200 + EMA 50)'}</span>
                            <span>{isRTL ? trendAr : pd.trendState} · {pd.signalScore}/100</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400">{isRTL ? 'المركز:' : 'Position:'}</span>
                            <span className="text-slate-200 font-bold">
                              {isRTL ? `${posAr} (${stageAr})` : `${pd.position.status} (${pd.position.trailingStage})`}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400">{isRTL ? 'النتائج التاريخية:' : 'Backtest Stats:'}</span>
                            <span className="text-slate-300">
                              {pd.stats.totalTrades}{isRTL ? 'ص' : 'T'} · {isRTL ? 'نجاح' : 'WR'} {pd.stats.winRate}% · {isRTL ? 'ربحية' : 'PF'} {pd.stats.profitFactor} · {pd.stats.avgR}R
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Trigger Candle Info */}
                {res?.triggerCandle && (
                  <div className="pt-1 text-[10px] font-mono text-slate-500 flex items-center justify-between">
                    <span>{isRTL ? 'شمعة الإشارة:' : 'Trigger:'} {new Date(res.triggerCandle.time * 1000).toLocaleTimeString([], { hour12: false })}</span>
                    <span>{isRTL ? 'الإغلاق:' : 'Close:'} {typeof res.triggerCandle.close === 'number' ? res.triggerCandle.close.toFixed(5) : res.triggerCandle.close}</span>
                  </div>
                )}
              </div>

              {/* Action Buttons: Select as Primary Driver & Settings */}
              <div className="p-3.5 bg-[#050810] border-t border-white/[0.08] flex items-center justify-between gap-2">
                <button
                  onClick={() => onSelectStrategy(isSelected ? 'confluence' : meta.id)}
                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    isSelected ? 'sabaa-btn-gold' : 'sabaa-btn-surface'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{isSelected ? t('strategies.activeDriver', 'Active Driver') : t('strategies.focusSignal', 'Focus Signal')}</span>
                </button>

                <button
                  onClick={() => handleOpenSettings(meta)}
                  className="py-2 px-3 rounded-xl text-xs font-semibold sabaa-btn-surface flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Settings2 className="w-3.5 h-3.5 text-amber-300" />
                  <span>{t('common.settings', 'Settings')}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* 5. Modal for Parameter Tweaking */}
      {settingsModalStrat && (
        <div className="fixed inset-0 z-50 bg-[#04060A]/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="sabaa-panel-gold rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-3.5">
              <div>
                <h3 className="text-base font-bold text-white uppercase">
                  {tTerm(settingsModalStrat.name)}
                </h3>
                <p className="text-xs text-slate-400">{tDynamic(settingsModalStrat.description)}</p>
              </div>
              <button
                onClick={() => setSettingsModalStrat(null)}
                className="p-1.5 rounded-lg sabaa-btn-surface text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {saveSuccess && (
              <div className="p-3 rounded-xl sabaa-panel-emerald text-emerald-300 text-xs flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-400" />
                <span>{isRTL ? 'تم حفظ الإعدادات وتطبيقها على محرك الاستراتيجيات!' : 'Parameters saved and applied to Strategy Engine!'}</span>
              </div>
            )}

            <div className="space-y-2.5 text-xs max-h-[55vh] overflow-y-auto pr-1">
              {Object.entries(modalFormValues).map(([key, val]) => {
                if (typeof val === 'boolean') {
                  return (
                    <label key={key} className="flex items-center justify-between p-3 rounded-xl sabaa-well cursor-pointer">
                      <span className="font-semibold text-slate-200 capitalize">{key}</span>
                      <input
                        type="checkbox"
                        checked={val}
                        onChange={(e) => setModalFormValues({ ...modalFormValues, [key]: e.target.checked })}
                        className="w-4 h-4 accent-amber-400 rounded cursor-pointer"
                      />
                    </label>
                  );
                }
                if (typeof val === 'number') {
                  return (
                    <div key={key} className="p-3 rounded-xl sabaa-well flex items-center justify-between">
                      <span className="font-semibold text-slate-200 capitalize">{key}</span>
                      <input
                        type="number"
                        value={val}
                        onChange={(e) => setModalFormValues({ ...modalFormValues, [key]: parseFloat(e.target.value) || 0 })}
                        className="w-24 px-2.5 py-1.5 rounded-lg sabaa-input text-right font-mono tabular-nums text-white text-xs"
                      />
                    </div>
                  );
                }
                return null;
              })}
            </div>

            <div className="pt-3 border-t border-white/[0.08] flex items-center justify-end gap-2.5">
              <button
                onClick={() => setSettingsModalStrat(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold sabaa-btn-surface cursor-pointer"
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                onClick={handleSaveModalSettings}
                disabled={savingSettings}
                className="px-5 py-2 rounded-xl text-xs sabaa-btn-gold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {savingSettings
                  ? (isRTL ? 'جارٍ الحفظ...' : 'Saving...')
                  : (isRTL ? 'تطبيق الإعدادات' : 'Apply Parameters')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
