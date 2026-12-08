/**
 * Paul Tudor Jones PRO Trading Engine (Deterministic Non-Repainting Twin of Pine Script v6)
 *
 * Philosophy Distinction:
 * - Core PTJ Principles: Trade with macro trend, protect capital first, wait for pullbacks (never chase),
 *   cut failed ideas quickly, let winners compound with asymmetric R:R, never average down on losers.
 * - Technical Automation Rules: SMA 200, EMA 50, RSI 14, ATR 14, confirmed Swing High/Low pivots,
 *   10-point BUY/SELL checks, 100-point customizable rule-compliance checklist (NOT true probability),
 *   Swing SL + ATR buffer, R-multiple targets (1R/2R/3R/5R), and monotonic trailing SL.
 */

export interface PtjCandleInput {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  isClosed?: boolean;
}

export type PtjSlMethod = 'SWING_BUFFER' | 'ATR_2X' | 'TIGHTER';
export type PtjExitMode = 'PARTIAL_AND_TRAIL' | 'TRAILING_RUNNER';

export interface PtjProConfig {
  enabled: boolean;
  weight: number;
  smaLen: number;
  emaLen: number;
  rsiLen: number;
  rsiMidLevel: number;
  atrLen: number;
  swingLen: number;
  useDailyFilter: boolean;
  enableTrendFilter: boolean;
  enableMomentumFilter: boolean;
  enableVolFilter: boolean;
  enableCandleFilter: boolean;
  requireEngulfing: boolean;
  enableSidewaysFilter: boolean;
  manualNewsBlock: boolean;
  pullbackLookback: number;
  pullbackZoneAtr: number;
  maxCandleAtr: number;
  maxDistEmaAtr: number;
  sidewaysOverlapAtr: number;
  riskPercent: number;
  accountCapital: number;
  slMethod: PtjSlMethod;
  slAtrBuffer: number;
  maxSlAtrMult: number;
  maxDailyLossPercent: number;
  maxDailyTrades: number;
  maxOpenTrades: number;
  costBufferAtr: number;
  exitMode: PtjExitMode;
  tp1R: number;
  tp2R: number;
  tp3R: number;
  tp4R: number;
  allowConditional5R: boolean;
  tp1Pct: number;
  tp2Pct: number;
  tp3Pct: number;
  useBeAt1R: boolean;
  useLockAt2R: boolean;
  useTrailAt3R: boolean;
  useAtrTrail: boolean;
  atrTrailMult: number;
  minSignalScore: number;
  wSma200: number;
  wEma50: number;
  wPullback: number;
  wRsi: number;
  wCandle: number;
  wStructure: number;
  wAtrFit: number;
}

export const DEFAULT_PTJ_CONFIG: PtjProConfig = {
  enabled: true,
  weight: 1.5,
  smaLen: 200,
  emaLen: 50,
  rsiLen: 14,
  rsiMidLevel: 50,
  atrLen: 14,
  swingLen: 5,
  useDailyFilter: false,
  enableTrendFilter: true,
  enableMomentumFilter: true,
  enableVolFilter: true,
  enableCandleFilter: true,
  requireEngulfing: false,
  enableSidewaysFilter: true,
  manualNewsBlock: false,
  pullbackLookback: 6,
  pullbackZoneAtr: 0.65,
  maxCandleAtr: 2.4,
  maxDistEmaAtr: 3.0,
  sidewaysOverlapAtr: 0.35,
  riskPercent: 0.5,
  accountCapital: 10000,
  slMethod: 'SWING_BUFFER',
  slAtrBuffer: 0.2,
  maxSlAtrMult: 3.5,
  maxDailyLossPercent: 2.5,
  maxDailyTrades: 5,
  maxOpenTrades: 1,
  costBufferAtr: 0.05,
  exitMode: 'PARTIAL_AND_TRAIL',
  tp1R: 1.0,
  tp2R: 2.0,
  tp3R: 3.0,
  tp4R: 5.0,
  allowConditional5R: true,
  tp1Pct: 30,
  tp2Pct: 30,
  tp3Pct: 25,
  useBeAt1R: true,
  useLockAt2R: true,
  useTrailAt3R: true,
  useAtrTrail: true,
  atrTrailMult: 1.5,
  minSignalScore: 70,
  wSma200: 20,
  wEma50: 15,
  wPullback: 15,
  wRsi: 15,
  wCandle: 15,
  wStructure: 10,
  wAtrFit: 10,
};

export interface PtjOverlayPoint {
  time: number;
  sma200: number | null;
  ema50: number | null;
  swingHigh: number | null;
  swingLow: number | null;
}

export interface PtjChartEvent {
  time: number;
  eventType: 'BUY' | 'SELL' | 'TP1' | 'TP2' | 'TP3' | 'TP4' | 'SL' | 'BE' | 'SWING_H' | 'SWING_L';
  price: number;
  score?: number;
  pnlUsd?: number;
}

export interface PtjBacktestTrade {
  entryTime: number;
  exitTime: number;
  action: 'call' | 'put';
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  stake: number;
  pnl: number;
  pnlR: number;
  isWin: boolean;
  hit1R: boolean;
  hit2R: boolean;
  hit3R: boolean;
  hit5R: boolean;
  score: number;
  reason: string;
}

export interface PtjProData {
  asset: string;
  timeframe: number;
  evaluatedBarTime: number;
  closedBarsCount: number;
  requiredBars: number;
  dataReady: boolean;
  statusMessage: string;
  trendState: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  lastSignal: 'BUY' | 'SELL' | 'WAIT';
  signalScore: number;
  scoreGrade: 'VERY STRONG' | 'STRONG' | 'MODERATE' | 'REJECT';
  scoreBreakdown: {
    sma200Pts: number;
    ema50Pts: number;
    pullbackPts: number;
    rsiPts: number;
    candlePts: number;
    structurePts: number;
    atrPts: number;
    totalWeight: number;
  };
  indicators: {
    sma200: number | null;
    ema50: number | null;
    rsi14: number | null;
    atr14: number | null;
    atrAvg50: number | null;
    lastSwingHigh: number | null;
    lastSwingLow: number | null;
    pullbackActive: boolean;
  };
  position: {
    status: 'FLAT' | 'OPEN_LONG' | 'OPEN_SHORT';
    entryPrice: number | null;
    stopLossPrice: number | null;
    initialStopLoss: number | null;
    tp1Price: number | null;
    tp2Price: number | null;
    tp3Price: number | null;
    tp4Price: number | null;
    tp1Hit: boolean;
    tp2Hit: boolean;
    tp3Hit: boolean;
    tp4Hit: boolean;
    trailingStage: string;
    riskPercent: number;
    riskUsd: number;
    unitSize: number;
    rDistance: number | null;
    floatingPnlUsd: number;
    floatingPnlR: number;
    dailyTradesCount: number;
    dailyLossLocked: boolean;
    newsBlocked: boolean;
  };
  stats: {
    totalTrades: number;
    wins: number;
    losses: number;
    winRate: number;
    netProfitUsd: number;
    profitFactor: number;
    maxDrawdownUsd: number;
    maxDrawdownPercent: number;
    avgWinUsd: number;
    avgLossUsd: number;
    avgR: number;
    buyTrades: number;
    buyWins: number;
    buyNetProfitUsd: number;
    sellTrades: number;
    sellWins: number;
    sellNetProfitUsd: number;
    hits1R: number;
    hits2R: number;
    hits3R: number;
    hits5R: number;
  };
  checklist: Array<{ label: string; buyPass: boolean; sellPass: boolean }>;
  overlaySeries: PtjOverlayPoint[];
  historicalEvents: PtjChartEvent[];
  closedTrades: PtjBacktestTrade[];
  config: PtjProConfig;
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizePtjConfig(raw?: Partial<PtjProConfig>): PtjProConfig {
  const c = { ...DEFAULT_PTJ_CONFIG, ...(raw || {}) };
  const slMethod: PtjSlMethod =
    c.slMethod === 'ATR_2X' || c.slMethod === 'TIGHTER' ? c.slMethod : 'SWING_BUFFER';
  const exitMode: PtjExitMode =
    c.exitMode === 'TRAILING_RUNNER' ? 'TRAILING_RUNNER' : 'PARTIAL_AND_TRAIL';

  return {
    enabled: Boolean(c.enabled),
    weight: clampNum(c.weight, 0.1, 5.0, DEFAULT_PTJ_CONFIG.weight),
    smaLen: Math.round(clampNum(c.smaLen, 50, 500, DEFAULT_PTJ_CONFIG.smaLen)),
    emaLen: Math.round(clampNum(c.emaLen, 10, 200, DEFAULT_PTJ_CONFIG.emaLen)),
    rsiLen: Math.round(clampNum(c.rsiLen, 5, 50, DEFAULT_PTJ_CONFIG.rsiLen)),
    rsiMidLevel: clampNum(c.rsiMidLevel, 35, 65, DEFAULT_PTJ_CONFIG.rsiMidLevel),
    atrLen: Math.round(clampNum(c.atrLen, 5, 50, DEFAULT_PTJ_CONFIG.atrLen)),
    swingLen: Math.round(clampNum(c.swingLen, 2, 20, DEFAULT_PTJ_CONFIG.swingLen)),
    useDailyFilter: Boolean(c.useDailyFilter),
    enableTrendFilter: Boolean(c.enableTrendFilter),
    enableMomentumFilter: Boolean(c.enableMomentumFilter),
    enableVolFilter: Boolean(c.enableVolFilter),
    enableCandleFilter: Boolean(c.enableCandleFilter),
    requireEngulfing: Boolean(c.requireEngulfing),
    enableSidewaysFilter: Boolean(c.enableSidewaysFilter),
    manualNewsBlock: Boolean(c.manualNewsBlock),
    pullbackLookback: Math.round(clampNum(c.pullbackLookback, 2, 20, DEFAULT_PTJ_CONFIG.pullbackLookback)),
    pullbackZoneAtr: clampNum(c.pullbackZoneAtr, 0.1, 2.5, DEFAULT_PTJ_CONFIG.pullbackZoneAtr),
    maxCandleAtr: clampNum(c.maxCandleAtr, 1.0, 5.0, DEFAULT_PTJ_CONFIG.maxCandleAtr),
    maxDistEmaAtr: clampNum(c.maxDistEmaAtr, 1.0, 6.0, DEFAULT_PTJ_CONFIG.maxDistEmaAtr),
    sidewaysOverlapAtr: clampNum(c.sidewaysOverlapAtr, 0.05, 2.0, DEFAULT_PTJ_CONFIG.sidewaysOverlapAtr),
    riskPercent: clampNum(c.riskPercent, 0.1, 5.0, DEFAULT_PTJ_CONFIG.riskPercent),
    accountCapital: clampNum(c.accountCapital, 100, 10000000, DEFAULT_PTJ_CONFIG.accountCapital),
    slMethod,
    slAtrBuffer: clampNum(c.slAtrBuffer, 0, 2.0, DEFAULT_PTJ_CONFIG.slAtrBuffer),
    maxSlAtrMult: clampNum(c.maxSlAtrMult, 1.0, 8.0, DEFAULT_PTJ_CONFIG.maxSlAtrMult),
    maxDailyLossPercent: clampNum(c.maxDailyLossPercent, 0.5, 20.0, DEFAULT_PTJ_CONFIG.maxDailyLossPercent),
    maxDailyTrades: Math.round(clampNum(c.maxDailyTrades, 1, 30, DEFAULT_PTJ_CONFIG.maxDailyTrades)),
    maxOpenTrades: Math.round(clampNum(c.maxOpenTrades, 1, 3, DEFAULT_PTJ_CONFIG.maxOpenTrades)),
    costBufferAtr: clampNum(c.costBufferAtr, 0, 0.5, DEFAULT_PTJ_CONFIG.costBufferAtr),
    exitMode,
    tp1R: clampNum(c.tp1R, 0.5, 3.0, DEFAULT_PTJ_CONFIG.tp1R),
    tp2R: clampNum(c.tp2R, 1.0, 5.0, DEFAULT_PTJ_CONFIG.tp2R),
    tp3R: clampNum(c.tp3R, 1.5, 8.0, DEFAULT_PTJ_CONFIG.tp3R),
    tp4R: clampNum(c.tp4R, 2.0, 12.0, DEFAULT_PTJ_CONFIG.tp4R),
    allowConditional5R: Boolean(c.allowConditional5R),
    tp1Pct: Math.round(clampNum(c.tp1Pct, 10, 70, DEFAULT_PTJ_CONFIG.tp1Pct)),
    tp2Pct: Math.round(clampNum(c.tp2Pct, 10, 70, DEFAULT_PTJ_CONFIG.tp2Pct)),
    tp3Pct: Math.round(clampNum(c.tp3Pct, 5, 60, DEFAULT_PTJ_CONFIG.tp3Pct)),
    useBeAt1R: Boolean(c.useBeAt1R),
    useLockAt2R: Boolean(c.useLockAt2R),
    useTrailAt3R: Boolean(c.useTrailAt3R),
    useAtrTrail: Boolean(c.useAtrTrail),
    atrTrailMult: clampNum(c.atrTrailMult, 0.5, 4.0, DEFAULT_PTJ_CONFIG.atrTrailMult),
    minSignalScore: Math.round(clampNum(c.minSignalScore, 40, 95, DEFAULT_PTJ_CONFIG.minSignalScore)),
    wSma200: Math.round(clampNum(c.wSma200, 0, 40, DEFAULT_PTJ_CONFIG.wSma200)),
    wEma50: Math.round(clampNum(c.wEma50, 0, 30, DEFAULT_PTJ_CONFIG.wEma50)),
    wPullback: Math.round(clampNum(c.wPullback, 0, 30, DEFAULT_PTJ_CONFIG.wPullback)),
    wRsi: Math.round(clampNum(c.wRsi, 0, 30, DEFAULT_PTJ_CONFIG.wRsi)),
    wCandle: Math.round(clampNum(c.wCandle, 0, 30, DEFAULT_PTJ_CONFIG.wCandle)),
    wStructure: Math.round(clampNum(c.wStructure, 0, 25, DEFAULT_PTJ_CONFIG.wStructure)),
    wAtrFit: Math.round(clampNum(c.wAtrFit, 0, 25, DEFAULT_PTJ_CONFIG.wAtrFit)),
  };
}

function normTime(t: number): number {
  return t > 1e11 ? Math.floor(t / 1000) : Math.floor(t);
}

function computeSma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period || period < 1) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function computeEma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period || period < 1) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeWilderRsi(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length <= period || period < 1) return out;
  let g = 0;
  let l = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) g += d;
    else l -= d;
  }
  let avgG = g / period;
  let avgL = l / period;
  out[period] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    avgG = (avgG * (period - 1) + (d > 0 ? d : 0)) / period;
    avgL = (avgL * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  }
  return out;
}

function computeWilderAtr(candles: PtjCandleInput[], period: number): (number | null)[] {
  const n = candles.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n <= period || period < 1) return out;
  const trs: number[] = new Array(n).fill(0);
  trs[0] = Math.max(0, candles[0].high - candles[0].low);
  for (let i = 1; i < n; i++) {
    trs[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += trs[i];
  let atr = sum / period;
  out[period] = atr;
  for (let i = period + 1; i < n; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

function scoreGradeFromNum(score: number): 'VERY STRONG' | 'STRONG' | 'MODERATE' | 'REJECT' {
  if (score >= 90) return 'VERY STRONG';
  if (score >= 80) return 'STRONG';
  if (score >= 70) return 'MODERATE';
  return 'REJECT';
}

export function evaluatePtjPro(
  rawCandles: PtjCandleInput[],
  rawConfig?: Partial<PtjProConfig>,
  opts?: {
    asset?: string;
    timeframe?: number;
    livePrice?: number | null;
    closedOnly?: boolean;
  }
): PtjProData {
  const cfg = sanitizePtjConfig(rawConfig);
  const asset = opts?.asset || 'EURUSD';
  const timeframe = opts?.timeframe || 60;
  const closedOnly = opts?.closedOnly !== false;

  const dedup = new Map<number, PtjCandleInput>();
  for (const c of rawCandles || []) {
    if (!c) continue;
    if (closedOnly && c.isClosed === false) continue;
    const t = normTime(c.time);
    if (t <= 0 || !Number.isFinite(c.close) || c.close <= 0) continue;
    dedup.set(t, {
      time: t,
      open: Number(c.open),
      high: Math.max(Number(c.high), Number(c.open), Number(c.close)),
      low: Math.min(Number(c.low), Number(c.open), Number(c.close)),
      close: Number(c.close),
      volume: Number(c.volume) > 0 ? Number(c.volume) : 1,
      isClosed: c.isClosed !== false,
    });
  }
  const candles = Array.from(dedup.values()).sort((a, b) => a.time - b.time);
  const requiredBars = Math.max(cfg.smaLen, cfg.emaLen + 10, cfg.atrLen + 15);

  if (candles.length < requiredBars) {
    return {
      asset,
      timeframe,
      evaluatedBarTime: candles.length > 0 ? candles[candles.length - 1].time : 0,
      closedBarsCount: candles.length,
      requiredBars,
      dataReady: false,
      statusMessage: `بانتظار اكتمال ${requiredBars} شمعة مغلقة لحساب SMA ${cfg.smaLen} و EMA ${cfg.emaLen} (المتاح: ${candles.length})`,
      trendState: 'NEUTRAL',
      lastSignal: 'WAIT',
      signalScore: 0,
      scoreGrade: 'REJECT',
      scoreBreakdown: {
        sma200Pts: 0,
        ema50Pts: 0,
        pullbackPts: 0,
        rsiPts: 0,
        candlePts: 0,
        structurePts: 0,
        atrPts: 0,
        totalWeight: cfg.wSma200 + cfg.wEma50 + cfg.wPullback + cfg.wRsi + cfg.wCandle + cfg.wStructure + cfg.wAtrFit,
      },
      indicators: {
        sma200: null,
        ema50: null,
        rsi14: null,
        atr14: null,
        atrAvg50: null,
        lastSwingHigh: null,
        lastSwingLow: null,
        pullbackActive: false,
      },
      position: {
        status: 'FLAT',
        entryPrice: null,
        stopLossPrice: null,
        initialStopLoss: null,
        tp1Price: null,
        tp2Price: null,
        tp3Price: null,
        tp4Price: null,
        tp1Hit: false,
        tp2Hit: false,
        tp3Hit: false,
        tp4Hit: false,
        trailingStage: 'FLAT',
        riskPercent: cfg.riskPercent,
        riskUsd: Number((cfg.accountCapital * (cfg.riskPercent / 100)).toFixed(2)),
        unitSize: 0,
        rDistance: null,
        floatingPnlUsd: 0,
        floatingPnlR: 0,
        dailyTradesCount: 0,
        dailyLossLocked: false,
        newsBlocked: cfg.manualNewsBlock,
      },
      stats: {
        totalTrades: 0,
        wins: 0,
        losses: 0,
        winRate: 0,
        netProfitUsd: 0,
        profitFactor: 0,
        maxDrawdownUsd: 0,
        maxDrawdownPercent: 0,
        avgWinUsd: 0,
        avgLossUsd: 0,
        avgR: 0,
        buyTrades: 0,
        buyWins: 0,
        buyNetProfitUsd: 0,
        sellTrades: 0,
        sellWins: 0,
        sellNetProfitUsd: 0,
        hits1R: 0,
        hits2R: 0,
        hits3R: 0,
        hits5R: 0,
      },
      checklist: [],
      overlaySeries: [],
      historicalEvents: [],
      closedTrades: [],
      config: cfg,
    };
  }

  const closes = candles.map((c) => c.close);
  const smaSeries = computeSma(closes, cfg.smaLen);
  const emaSeries = computeEma(closes, cfg.emaLen);
  const rsiSeries = computeWilderRsi(closes, cfg.rsiLen);
  const atrSeries = computeWilderAtr(candles, cfg.atrLen);
  const atrNumSeries = atrSeries.map((v) => v ?? 0);
  const atrAvg50Series = computeSma(atrNumSeries, 50);

  // Daily HTF proxy strictly from closed bars in chunks if timeframe < 86400
  const barsPerDay = timeframe < 86400 ? Math.max(1, Math.floor(86400 / timeframe)) : 1;

  const overlaySeries: PtjOverlayPoint[] = [];
  const historicalEvents: PtjChartEvent[] = [];
  const closedTrades: PtjBacktestTrade[] = [];

  let lastSwingHigh: number | null = null;
  let lastSwingLow: number | null = null;

  let equity = cfg.accountCapital;
  let peakEquity = equity;
  let maxDdUsd = 0;
  let maxDdPct = 0;

  let currentDayKey = -1;
  let dayStartEquity = equity;
  let dailyTradesCount = 0;
  let dailyLossLocked = false;

  // Open trade state
  let openDir: 'LONG' | 'SHORT' | null = null;
  let entryTime = 0;
  let entryPrice = 0;
  let initSL = 0;
  let curSL = 0;
  let rDist = 0;
  let totalQty = 0;
  let remainingFrac = 1.0;
  let realizedPartialPnl = 0;
  let entryRiskUsd = 0;
  let entryScore = 0;
  let tp1Px = 0;
  let tp2Px = 0;
  let tp3Px = 0;
  let tp4Px: number | null = null;
  let tp1Hit = false;
  let tp2Hit = false;
  let tp3Hit = false;
  let tp4Hit = false;
  let trailingStage = 'FLAT';

  let lastTrendState: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  let lastSignal: 'BUY' | 'SELL' | 'WAIT' = 'WAIT';
  let latestScore = 0;
  let latestBreakdown = {
    sma200Pts: 0,
    ema50Pts: 0,
    pullbackPts: 0,
    rsiPts: 0,
    candlePts: 0,
    structurePts: 0,
    atrPts: 0,
    totalWeight: cfg.wSma200 + cfg.wEma50 + cfg.wPullback + cfg.wRsi + cfg.wCandle + cfg.wStructure + cfg.wAtrFit,
  };
  let latestChecklist: Array<{ label: string; buyPass: boolean; sellPass: boolean }> = [];
  let latestPullbackActive = false;

  const finalizeClosedTrade = (exitTime: number, exitPrice: number, totalTradePnl: number, reason: string) => {
    const finalPnl = Number(totalTradePnl.toFixed(2));
    equity += finalPnl;
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity - equity;
    const ddPct = peakEquity > 0 ? (dd / peakEquity) * 100 : 0;
    if (dd > maxDdUsd) maxDdUsd = dd;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    const pnlR = entryRiskUsd > 0 ? Number((finalPnl / entryRiskUsd).toFixed(2)) : 0;
    closedTrades.push({
      entryTime,
      exitTime,
      action: openDir === 'LONG' ? 'call' : 'put',
      entryPrice,
      exitPrice,
      stopLoss: curSL,
      stake: entryRiskUsd,
      pnl: finalPnl,
      pnlR,
      isWin: finalPnl > 0,
      hit1R: tp1Hit,
      hit2R: tp2Hit,
      hit3R: tp3Hit,
      hit5R: tp4Hit,
      score: entryScore,
      reason,
    });

    openDir = null;
    remainingFrac = 1.0;
    realizedPartialPnl = 0;
    tp1Hit = false;
    tp2Hit = false;
    tp3Hit = false;
    tp4Hit = false;
    trailingStage = 'FLAT';
  };

  const wSum = Math.max(1, cfg.wSma200 + cfg.wEma50 + cfg.wPullback + cfg.wRsi + cfg.wCandle + cfg.wStructure + cfg.wAtrFit);

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const dayKey = Math.floor(c.time / 86400);
    if (dayKey !== currentDayKey) {
      currentDayKey = dayKey;
      dayStartEquity = equity;
      dailyTradesCount = 0;
      dailyLossLocked = false;
    }

    const dailyDdPct = dayStartEquity > 0 ? Math.max(0, ((dayStartEquity - equity) / dayStartEquity) * 100) : 0;
    dailyLossLocked = dailyDdPct >= cfg.maxDailyLossPercent || dailyTradesCount >= cfg.maxDailyTrades;

    // Confirmed non-repainting swing pivots strictly at p = i - swingLen (zero future data!)
    const pIdx = i - cfg.swingLen;
    if (pIdx >= cfg.swingLen) {
      let isPivotHigh = true;
      let isPivotLow = true;
      const pHigh = candles[pIdx].high;
      const pLow = candles[pIdx].low;
      for (let k = pIdx - cfg.swingLen; k <= i; k++) {
        if (k === pIdx) continue;
        if (candles[k].high >= pHigh) isPivotHigh = false;
        if (candles[k].low <= pLow) isPivotLow = false;
      }
      if (isPivotHigh) {
        lastSwingHigh = pHigh;
        historicalEvents.push({ time: candles[pIdx].time, eventType: 'SWING_H', price: pHigh });
      }
      if (isPivotLow) {
        lastSwingLow = pLow;
        historicalEvents.push({ time: candles[pIdx].time, eventType: 'SWING_L', price: pLow });
      }
    }

    const sma200 = smaSeries[i];
    const ema50 = emaSeries[i];
    const rsi14 = rsiSeries[i];
    const atr14 = atrSeries[i];
    const atrAvg50 = i >= 50 + cfg.atrLen ? atrAvg50Series[i] : atr14;

    overlaySeries.push({
      time: c.time,
      sma200,
      ema50,
      swingHigh: lastSwingHigh,
      swingLow: lastSwingLow,
    });

    if (sma200 === null || ema50 === null || rsi14 === null || atr14 === null || atr14 <= 0) {
      continue;
    }

    // 1. Trend Detection
    const smaPrev5 = i >= 5 ? smaSeries[i - 5] : null;
    const smaRising = smaPrev5 !== null && sma200 > smaPrev5;
    const smaFalling = smaPrev5 !== null && sma200 < smaPrev5;
    const maSpread = Math.abs(ema50 - sma200);
    const isChoppyMA = cfg.enableSidewaysFilter && maSpread < cfg.sidewaysOverlapAtr * atr14;

    const isBull = c.close > sma200 && ema50 > sma200 && !isChoppyMA;
    const isBear = c.close < sma200 && ema50 < sma200 && !isChoppyMA;
    lastTrendState = isBull ? 'BULLISH' : isBear ? 'BEARISH' : 'NEUTRAL';

    // Optional Daily MTF macro alignment (computed from completed prior bars strictly <= i)
    let dailyBullOk = true;
    let dailyBearOk = true;
    if (cfg.useDailyFilter && i >= barsPerDay * 2) {
      const priorDayIdx = i - (i % barsPerDay) - 1;
      if (priorDayIdx >= cfg.smaLen && smaSeries[priorDayIdx] !== null && emaSeries[priorDayIdx] !== null) {
        dailyBullOk =
          candles[priorDayIdx].close > (smaSeries[priorDayIdx] as number) &&
          (emaSeries[priorDayIdx] as number) > (smaSeries[priorDayIdx] as number);
        dailyBearOk =
          candles[priorDayIdx].close < (smaSeries[priorDayIdx] as number) &&
          (emaSeries[priorDayIdx] as number) < (smaSeries[priorDayIdx] as number);
      }
    }

    // 2. Manage Active Position (Exits, Partials, R Milestones, Monotonic Trailing)
    let closedOnThisBar = false;
    if (openDir !== null) {
      if (openDir === 'LONG') {
        const slHit = c.low <= curSL;
        if (slHit) {
          const slPnl = realizedPartialPnl + (curSL - entryPrice) * totalQty * remainingFrac;
          historicalEvents.push({ time: c.time, eventType: curSL >= entryPrice ? 'BE' : 'SL', price: curSL, pnlUsd: slPnl });
          finalizeClosedTrade(c.time, curSL, slPnl, curSL >= entryPrice ? 'Trailing/BE Stop' : 'Stop Loss');
          closedOnThisBar = true;
        } else {
          const maxHighR = (c.high - entryPrice) / rDist;
          if (!tp1Hit && maxHighR >= cfg.tp1R) {
            tp1Hit = true;
            historicalEvents.push({ time: c.time, eventType: 'TP1', price: tp1Px });
            if (cfg.exitMode === 'PARTIAL_AND_TRAIL') {
              const frac = Math.min(remainingFrac, cfg.tp1Pct / 100);
              realizedPartialPnl += (tp1Px - entryPrice) * totalQty * frac;
              remainingFrac -= frac;
            }
          }
          if (!tp2Hit && maxHighR >= cfg.tp2R) {
            tp2Hit = true;
            historicalEvents.push({ time: c.time, eventType: 'TP2', price: tp2Px });
            if (cfg.exitMode === 'PARTIAL_AND_TRAIL') {
              const frac = Math.min(remainingFrac, cfg.tp2Pct / 100);
              realizedPartialPnl += (tp2Px - entryPrice) * totalQty * frac;
              remainingFrac -= frac;
            }
          }
          if (!tp3Hit && maxHighR >= cfg.tp3R) {
            tp3Hit = true;
            historicalEvents.push({ time: c.time, eventType: 'TP3', price: tp3Px });
            if (cfg.exitMode === 'PARTIAL_AND_TRAIL') {
              const frac = Math.min(remainingFrac, cfg.tp3Pct / 100);
              realizedPartialPnl += (tp3Px - entryPrice) * totalQty * frac;
              remainingFrac -= frac;
            }
          }
          if (tp4Px !== null && !tp4Hit && maxHighR >= cfg.tp4R) {
            tp4Hit = true;
            historicalEvents.push({ time: c.time, eventType: 'TP4', price: tp4Px });
            const runnerPnl = realizedPartialPnl + (tp4Px - entryPrice) * totalQty * remainingFrac;
            finalizeClosedTrade(c.time, tp4Px, runnerPnl, `TP4 (${cfg.tp4R}R Target)`);
            closedOnThisBar = true;
          }

          if (openDir !== null) {
            let candSL = curSL;
            if (cfg.useBeAt1R && tp1Hit) {
              candSL = Math.max(candSL, entryPrice + cfg.costBufferAtr * atr14);
              trailingStage = 'BE (1R)';
            }
            if (cfg.useLockAt2R && tp2Hit) {
              candSL = Math.max(candSL, entryPrice + rDist);
              trailingStage = 'LOCK +1R (2R)';
            }
            if (cfg.useTrailAt3R && tp3Hit) {
              candSL = Math.max(candSL, entryPrice + 2 * rDist);
              trailingStage = 'TRAIL +2R (3R)';
            }
            if (cfg.useAtrTrail && tp2Hit) {
              candSL = Math.max(candSL, c.close - cfg.atrTrailMult * atr14);
            }
            if (tp2Hit && lastSwingLow !== null && lastSwingLow > entryPrice) {
              candSL = Math.max(candSL, lastSwingLow - cfg.slAtrBuffer * atr14);
            }
            curSL = Math.max(curSL, candSL);
          }
        }
      } else if (openDir === 'SHORT') {
        const slHit = c.high >= curSL;
        if (slHit) {
          const slPnl = realizedPartialPnl + (entryPrice - curSL) * totalQty * remainingFrac;
          historicalEvents.push({ time: c.time, eventType: curSL <= entryPrice ? 'BE' : 'SL', price: curSL, pnlUsd: slPnl });
          finalizeClosedTrade(c.time, curSL, slPnl, curSL <= entryPrice ? 'Trailing/BE Stop' : 'Stop Loss');
          closedOnThisBar = true;
        } else {
          const maxLowR = (entryPrice - c.low) / rDist;
          if (!tp1Hit && maxLowR >= cfg.tp1R) {
            tp1Hit = true;
            historicalEvents.push({ time: c.time, eventType: 'TP1', price: tp1Px });
            if (cfg.exitMode === 'PARTIAL_AND_TRAIL') {
              const frac = Math.min(remainingFrac, cfg.tp1Pct / 100);
              realizedPartialPnl += (entryPrice - tp1Px) * totalQty * frac;
              remainingFrac -= frac;
            }
          }
          if (!tp2Hit && maxLowR >= cfg.tp2R) {
            tp2Hit = true;
            historicalEvents.push({ time: c.time, eventType: 'TP2', price: tp2Px });
            if (cfg.exitMode === 'PARTIAL_AND_TRAIL') {
              const frac = Math.min(remainingFrac, cfg.tp2Pct / 100);
              realizedPartialPnl += (entryPrice - tp2Px) * totalQty * frac;
              remainingFrac -= frac;
            }
          }
          if (!tp3Hit && maxLowR >= cfg.tp3R) {
            tp3Hit = true;
            historicalEvents.push({ time: c.time, eventType: 'TP3', price: tp3Px });
            if (cfg.exitMode === 'PARTIAL_AND_TRAIL') {
              const frac = Math.min(remainingFrac, cfg.tp3Pct / 100);
              realizedPartialPnl += (entryPrice - tp3Px) * totalQty * frac;
              remainingFrac -= frac;
            }
          }
          if (tp4Px !== null && !tp4Hit && maxLowR >= cfg.tp4R) {
            tp4Hit = true;
            historicalEvents.push({ time: c.time, eventType: 'TP4', price: tp4Px });
            const runnerPnl = realizedPartialPnl + (entryPrice - tp4Px) * totalQty * remainingFrac;
            finalizeClosedTrade(c.time, tp4Px, runnerPnl, `TP4 (${cfg.tp4R}R Target)`);
            closedOnThisBar = true;
          }

          if (openDir !== null) {
            let candSL = curSL;
            if (cfg.useBeAt1R && tp1Hit) {
              candSL = Math.min(candSL, entryPrice - cfg.costBufferAtr * atr14);
              trailingStage = 'BE (1R)';
            }
            if (cfg.useLockAt2R && tp2Hit) {
              candSL = Math.min(candSL, entryPrice - rDist);
              trailingStage = 'LOCK +1R (2R)';
            }
            if (cfg.useTrailAt3R && tp3Hit) {
              candSL = Math.min(candSL, entryPrice - 2 * rDist);
              trailingStage = 'TRAIL +2R (3R)';
            }
            if (cfg.useAtrTrail && tp2Hit) {
              candSL = Math.min(candSL, c.close + cfg.atrTrailMult * atr14);
            }
            if (tp2Hit && lastSwingHigh !== null && lastSwingHigh < entryPrice) {
              candSL = Math.min(candSL, lastSwingHigh + cfg.slAtrBuffer * atr14);
            }
            curSL = Math.min(curSL, candSL);
          }
        }
      }
    }

    // 3. Evaluate Entry Signals & 100-Point Rule Compliance Score on Bar i
    let recentPullbackLong = false;
    let recentPullbackShort = false;
    for (let k = 0; k < cfg.pullbackLookback && i - k >= 0; k++) {
      const idx = i - k;
      const e50 = emaSeries[idx];
      const a14 = atrSeries[idx];
      if (e50 !== null && a14 !== null && a14 > 0) {
        if (candles[idx].low <= e50 + cfg.pullbackZoneAtr * a14 && candles[idx].close >= e50 - 1.5 * a14) {
          recentPullbackLong = true;
        }
        if (candles[idx].high >= e50 - cfg.pullbackZoneAtr * a14 && candles[idx].close <= e50 + 1.5 * a14) {
          recentPullbackShort = true;
        }
      }
    }

    const prev = i > 0 ? candles[i - 1] : c;
    const prevRsi = i > 0 && rsiSeries[i - 1] !== null ? (rsiSeries[i - 1] as number) : rsi14;
    const candleRange = c.high - c.low;
    const candleBody = Math.abs(c.close - c.open);
    const bullEngulf = c.close > c.open && prev.close < prev.open && c.close >= prev.open && c.open <= prev.close;
    const bearEngulf = c.close < c.open && prev.close > prev.open && c.close <= prev.open && c.open >= prev.close;
    const strongBull = c.close > c.open && (candleRange > 0 ? candleBody / candleRange >= 0.45 : false);
    const strongBear = c.close < c.open && (candleRange > 0 ? candleBody / candleRange >= 0.45 : false);

    const bullCandleConfirm =
      (cfg.requireEngulfing ? bullEngulf : bullEngulf || strongBull) &&
      (!cfg.enableCandleFilter || c.close > prev.high);
    const bearCandleConfirm =
      (cfg.requireEngulfing ? bearEngulf : bearEngulf || strongBear) &&
      (!cfg.enableCandleFilter || c.close < prev.low);

    const notOverextBull =
      candleRange <= cfg.maxCandleAtr * atr14 && c.close - ema50 <= cfg.maxDistEmaAtr * atr14;
    const notOverextBear =
      candleRange <= cfg.maxCandleAtr * atr14 && ema50 - c.close <= cfg.maxDistEmaAtr * atr14;

    const rsiBullOk = !cfg.enableMomentumFilter || (rsi14 >= cfg.rsiMidLevel && (prevRsi <= cfg.rsiMidLevel + 3 || rsi14 > prevRsi));
    const rsiBearOk = !cfg.enableMomentumFilter || (rsi14 <= cfg.rsiMidLevel && (prevRsi >= cfg.rsiMidLevel - 3 || rsi14 < prevRsi));
    const volSuitable = !cfg.enableVolFilter || (atrAvg50 !== null && atrAvg50 > 0 && atr14 >= atrAvg50 * 0.65 && atr14 <= atrAvg50 * 2.75);

    const swingLowIntact = lastSwingLow !== null && c.close > lastSwingLow && c.low >= lastSwingLow - cfg.slAtrBuffer * atr14;
    const swingHighIntact = lastSwingHigh !== null && c.close < lastSwingHigh && c.high <= lastSwingHigh + cfg.slAtrBuffer * atr14;

    // Score Breakdown
    const bSma = c.close > sma200 ? (smaRising ? cfg.wSma200 : cfg.wSma200 * 0.7) : 0;
    const bEma = ema50 > sma200 && c.close > ema50 ? cfg.wEma50 : 0;
    const bPull = recentPullbackLong ? cfg.wPullback : 0;
    const bRsi = rsi14 >= cfg.rsiMidLevel && rsi14 <= 72 ? cfg.wRsi : 0;
    const bCandle = bullEngulf ? cfg.wCandle : strongBull && c.close > prev.high ? cfg.wCandle * 0.85 : 0;
    const bStruct = swingLowIntact ? cfg.wStructure : 0;
    const bAtr = volSuitable && notOverextBull ? cfg.wAtrFit : 0;
    const buyScore = Math.round(((bSma + bEma + bPull + bRsi + bCandle + bStruct + bAtr) / wSum) * 100);

    const sSma = c.close < sma200 ? (smaFalling ? cfg.wSma200 : cfg.wSma200 * 0.7) : 0;
    const sEma = ema50 < sma200 && c.close < ema50 ? cfg.wEma50 : 0;
    const sPull = recentPullbackShort ? cfg.wPullback : 0;
    const sRsi = rsi14 <= cfg.rsiMidLevel && rsi14 >= 28 ? cfg.wRsi : 0;
    const sCandle = bearEngulf ? cfg.wCandle : strongBear && c.close < prev.low ? cfg.wCandle * 0.85 : 0;
    const sStruct = swingHighIntact ? cfg.wStructure : 0;
    const sAtr = volSuitable && notOverextBear ? cfg.wAtrFit : 0;
    const sellScore = Math.round(((sSma + sEma + sPull + sRsi + sCandle + sStruct + sAtr) / wSum) * 100);

    if (isBull) {
      latestScore = buyScore;
      latestPullbackActive = recentPullbackLong;
      latestBreakdown = {
        sma200Pts: Math.round(bSma),
        ema50Pts: Math.round(bEma),
        pullbackPts: Math.round(bPull),
        rsiPts: Math.round(bRsi),
        candlePts: Math.round(bCandle),
        structurePts: Math.round(bStruct),
        atrPts: Math.round(bAtr),
        totalWeight: wSum,
      };
    } else if (isBear) {
      latestScore = sellScore;
      latestPullbackActive = recentPullbackShort;
      latestBreakdown = {
        sma200Pts: Math.round(sSma),
        ema50Pts: Math.round(sEma),
        pullbackPts: Math.round(sPull),
        rsiPts: Math.round(sRsi),
        candlePts: Math.round(sCandle),
        structurePts: Math.round(sStruct),
        atrPts: Math.round(sAtr),
        totalWeight: wSum,
      };
    } else {
      latestScore = Math.max(buyScore, sellScore);
      latestPullbackActive = recentPullbackLong || recentPullbackShort;
      latestBreakdown = {
        sma200Pts: 0,
        ema50Pts: 0,
        pullbackPts: Math.round(Math.max(bPull, sPull)),
        rsiPts: Math.round(Math.max(bRsi, sRsi)),
        candlePts: Math.round(Math.max(bCandle, sCandle)),
        structurePts: Math.round(Math.max(bStruct, sStruct)),
        atrPts: Math.round(Math.max(bAtr, sAtr)),
        totalWeight: wSum,
      };
    }

    latestChecklist = [
      { label: `SMA ${cfg.smaLen} Trend Alignment`, buyPass: c.close > sma200, sellPass: c.close < sma200 },
      { label: `EMA ${cfg.emaLen} vs SMA ${cfg.smaLen}`, buyPass: ema50 > sma200, sellPass: ema50 < sma200 },
      { label: 'Clear Non-Choppy Regime', buyPass: isBull, sellPass: isBear },
      { label: `Pullback to EMA ${cfg.emaLen}`, buyPass: recentPullbackLong, sellPass: recentPullbackShort },
      { label: 'Swing Structure Intact', buyPass: swingLowIntact, sellPass: swingHighIntact },
      { label: `RSI (${cfg.rsiLen}) Reclaim ${cfg.rsiMidLevel}`, buyPass: rsiBullOk, sellPass: rsiBearOk },
      { label: 'Confirmation Candle & Close Break', buyPass: bullCandleConfirm, sellPass: bearCandleConfirm },
      { label: 'Anti-Overextension ATR Guard', buyPass: notOverextBull, sellPass: notOverextBear },
    ];

    let barSignal: 'BUY' | 'SELL' | 'WAIT' = 'WAIT';

    if (openDir === null && !closedOnThisBar && !cfg.manualNewsBlock && !dailyLossLocked) {
      const buyTrendOk = (!cfg.enableTrendFilter || isBull) && dailyBullOk;
      const sellTrendOk = (!cfg.enableTrendFilter || isBear) && dailyBearOk;

      const rawBuy =
        buyTrendOk &&
        recentPullbackLong &&
        swingLowIntact &&
        rsiBullOk &&
        bullCandleConfirm &&
        notOverextBull &&
        volSuitable &&
        buyScore >= cfg.minSignalScore;

      const rawSell =
        sellTrendOk &&
        recentPullbackShort &&
        swingHighIntact &&
        rsiBearOk &&
        bearCandleConfirm &&
        notOverextBear &&
        volSuitable &&
        sellScore >= cfg.minSignalScore;

      const computeSL = (isBuyDir: boolean) => {
        const sw = isBuyDir
          ? (lastSwingLow ?? c.low) - atr14 * cfg.slAtrBuffer
          : (lastSwingHigh ?? c.high) + atr14 * cfg.slAtrBuffer;
        const a2 = isBuyDir ? c.close - 2 * atr14 : c.close + 2 * atr14;
        const a25 = isBuyDir ? c.close - 2.5 * atr14 : c.close + 2.5 * atr14;
        if (cfg.slMethod === 'ATR_2X') return a2;
        if (cfg.slMethod === 'TIGHTER') return isBuyDir ? Math.max(sw, a25) : Math.min(sw, a25);
        return sw;
      };

      if (rawBuy && !rawSell) {
        const candSL = computeSL(true);
        const dist = c.close - candSL;
        if (dist > 0 && dist <= cfg.maxSlAtrMult * atr14) {
          const allow5 = !cfg.allowConditional5R || (smaRising && ema50 > sma200 && buyScore >= 80);
          entryRiskUsd = Math.max(1, equity * (cfg.riskPercent / 100));
          totalQty = entryRiskUsd / dist;
          openDir = 'LONG';
          entryTime = c.time;
          entryPrice = c.close;
          initSL = candSL;
          curSL = candSL;
          rDist = dist;
          entryScore = buyScore;
          tp1Px = c.close + dist * cfg.tp1R;
          tp2Px = c.close + dist * cfg.tp2R;
          tp3Px = c.close + dist * cfg.tp3R;
          tp4Px = allow5 ? c.close + dist * cfg.tp4R : null;
          tp1Hit = false;
          tp2Hit = false;
          tp3Hit = false;
          tp4Hit = false;
          remainingFrac = 1.0;
          realizedPartialPnl = 0;
          trailingStage = 'INITIAL SL';
          dailyTradesCount++;
          barSignal = 'BUY';
          historicalEvents.push({ time: c.time, eventType: 'BUY', price: c.close, score: buyScore });
        }
      } else if (rawSell && !rawBuy) {
        const candSL = computeSL(false);
        const dist = candSL - c.close;
        if (dist > 0 && dist <= cfg.maxSlAtrMult * atr14) {
          const allow5 = !cfg.allowConditional5R || (smaFalling && ema50 < sma200 && sellScore >= 80);
          entryRiskUsd = Math.max(1, equity * (cfg.riskPercent / 100));
          totalQty = entryRiskUsd / dist;
          openDir = 'SHORT';
          entryTime = c.time;
          entryPrice = c.close;
          initSL = candSL;
          curSL = candSL;
          rDist = dist;
          entryScore = sellScore;
          tp1Px = c.close - dist * cfg.tp1R;
          tp2Px = c.close - dist * cfg.tp2R;
          tp3Px = c.close - dist * cfg.tp3R;
          tp4Px = allow5 ? c.close - dist * cfg.tp4R : null;
          tp1Hit = false;
          tp2Hit = false;
          tp3Hit = false;
          tp4Hit = false;
          remainingFrac = 1.0;
          realizedPartialPnl = 0;
          trailingStage = 'INITIAL SL';
          dailyTradesCount++;
          barSignal = 'SELL';
          historicalEvents.push({ time: c.time, eventType: 'SELL', price: c.close, score: sellScore });
        }
      }
    }

    lastSignal = barSignal;
  }

  const lastBar = candles[candles.length - 1];
  const lastIdx = candles.length - 1;
  const markPx = typeof opts?.livePrice === 'number' && opts.livePrice > 0 ? opts.livePrice : lastBar.close;

  let floatingUsd = 0;
  let floatingR = 0;
  if (openDir !== null && rDist > 0) {
    const dirSign = openDir === 'LONG' ? 1 : -1;
    floatingUsd = Number((realizedPartialPnl + (markPx - entryPrice) * dirSign * totalQty * remainingFrac).toFixed(2));
    floatingR = Number((floatingUsd / Math.max(1, entryRiskUsd)).toFixed(2));
  }

  // Stats
  const totalTrades = closedTrades.length;
  const wins = closedTrades.filter((t) => t.isWin).length;
  const losses = totalTrades - wins;
  const winRate = totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(2)) : 0;
  const grossWin = closedTrades.filter((t) => t.pnl > 0).reduce((a, b) => a + b.pnl, 0);
  const grossLoss = closedTrades.filter((t) => t.pnl < 0).reduce((a, b) => a + Math.abs(b.pnl), 0);
  const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : 0;
  const netProfitUsd = Number((grossWin - grossLoss).toFixed(2));
  const avgWinUsd = wins > 0 ? Number((grossWin / wins).toFixed(2)) : 0;
  const avgLossUsd = losses > 0 ? Number((grossLoss / losses).toFixed(2)) : 0;
  const avgR = totalTrades > 0 ? Number((closedTrades.reduce((a, b) => a + b.pnlR, 0) / totalTrades).toFixed(2)) : 0;

  const buyList = closedTrades.filter((t) => t.action === 'call');
  const sellList = closedTrades.filter((t) => t.action === 'put');
  const buyNetProfitUsd = Number(buyList.reduce((a, b) => a + b.pnl, 0).toFixed(2));
  const sellNetProfitUsd = Number(sellList.reduce((a, b) => a + b.pnl, 0).toFixed(2));

  const statusMessage =
    lastSignal === 'BUY'
      ? `Paul Tudor Jones PRO BUY (${latestScore}/100) · SL عند آخر قاع + ${cfg.slAtrBuffer} ATR`
      : lastSignal === 'SELL'
      ? `Paul Tudor Jones PRO SELL (${latestScore}/100) · SL عند آخر قمة + ${cfg.slAtrBuffer} ATR`
      : openDir === 'LONG'
      ? `صفقة شراء مفتوحة (${trailingStage}) · الدرجة ${entryScore}/100`
      : openDir === 'SHORT'
      ? `صفقة بيع مفتوحة (${trailingStage}) · الدرجة ${entryScore}/100`
      : cfg.manualNewsBlock
      ? 'متوقف يدوياً (فلتر الأخبار اليدوي مفعّل)'
      : dailyLossLocked
      ? 'متوقف لحماية رأس المال (تم بلوغ حد الخسارة أو الصفقات اليومي)'
      : lastTrendState === 'NEUTRAL'
      ? 'الاتجاه محايد (NEUTRAL) — تجنب الدخول وفق فلسفة حماية رأس المال'
      : `مراقبة ${lastTrendState} — بانتظار تصحيح EMA ${cfg.emaLen} وتأكيد الشمعة (الدرجة ${latestScore}/100)`;

  return {
    asset,
    timeframe,
    evaluatedBarTime: lastBar.time,
    closedBarsCount: candles.length,
    requiredBars,
    dataReady: true,
    statusMessage,
    trendState: lastTrendState,
    lastSignal,
    signalScore: latestScore,
    scoreGrade: scoreGradeFromNum(latestScore),
    scoreBreakdown: latestBreakdown,
    indicators: {
      sma200: smaSeries[lastIdx],
      ema50: emaSeries[lastIdx],
      rsi14: rsiSeries[lastIdx],
      atr14: atrSeries[lastIdx],
      atrAvg50: atrAvg50Series[lastIdx],
      lastSwingHigh,
      lastSwingLow,
      pullbackActive: latestPullbackActive,
    },
    position: {
      status: openDir === 'LONG' ? 'OPEN_LONG' : openDir === 'SHORT' ? 'OPEN_SHORT' : 'FLAT',
      entryPrice: openDir ? entryPrice : null,
      stopLossPrice: openDir ? curSL : null,
      initialStopLoss: openDir ? initSL : null,
      tp1Price: openDir ? tp1Px : null,
      tp2Price: openDir ? tp2Px : null,
      tp3Price: openDir ? tp3Px : null,
      tp4Price: openDir ? tp4Px : null,
      tp1Hit,
      tp2Hit,
      tp3Hit,
      tp4Hit,
      trailingStage,
      riskPercent: cfg.riskPercent,
      riskUsd: Number((equity * (cfg.riskPercent / 100)).toFixed(2)),
      unitSize: openDir ? Number(totalQty.toFixed(4)) : 0,
      rDistance: openDir ? Number(rDist.toFixed(6)) : null,
      floatingPnlUsd: floatingUsd,
      floatingPnlR: floatingR,
      dailyTradesCount,
      dailyLossLocked,
      newsBlocked: cfg.manualNewsBlock,
    },
    stats: {
      totalTrades,
      wins,
      losses,
      winRate,
      netProfitUsd,
      profitFactor,
      maxDrawdownUsd: Number(maxDdUsd.toFixed(2)),
      maxDrawdownPercent: Number(maxDdPct.toFixed(2)),
      avgWinUsd,
      avgLossUsd,
      avgR,
      buyTrades: buyList.length,
      buyWins: buyList.filter((t) => t.isWin).length,
      buyNetProfitUsd,
      sellTrades: sellList.length,
      sellWins: sellList.filter((t) => t.isWin).length,
      sellNetProfitUsd,
      hits1R: closedTrades.filter((t) => t.hit1R).length,
      hits2R: closedTrades.filter((t) => t.hit2R).length,
      hits3R: closedTrades.filter((t) => t.hit3R).length,
      hits5R: closedTrades.filter((t) => t.hit5R).length,
    },
    checklist: latestChecklist,
    overlaySeries,
    historicalEvents,
    closedTrades,
    config: cfg,
  };
}
