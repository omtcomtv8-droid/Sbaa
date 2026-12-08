/**
 * Richard Dennis Turtle Trading Pro Engine (Shared Deterministic Non-Repainting Implementation)
 * - Strictly computes Donchian channels from prior closed candles [i - len .. i - 1]
 * - Uses Wilder's RMA ATR(20) = N
 * - Implements original System 1 (20/10) + Whipsaw Filter + System 2 (55/20) fail-safe
 * - Pyramids up to 4 units (+0.5N spacing) on winning positions only, tightening SL monotonically
 * - Zero fake levels or mock prices: when flat, entry/SL/TP/pyramid levels are strictly null
 */

export interface TurtleCandleInput {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  isClosed?: boolean;
}

export type TurtleTpMode = 'OFF' | '1R' | '2R' | '3R';
export type TurtleDashboardPos = 'top-right' | 'bottom-right' | 'top-left' | 'bottom-left';

export interface TurtleTradingProConfig {
  enabled: boolean;
  weight: number;
  enableS1: boolean;
  enableS2: boolean;
  enableWhipsawFilter: boolean;
  s1EntryLen: number;
  s1ExitLen: number;
  s2EntryLen: number;
  s2ExitLen: number;
  atrLen: number;
  slAtrMult: number;
  enablePyramiding: boolean;
  maxUnits: number;
  pyramidStepN: number;
  riskPercent: number;
  accountCapital: number;
  maxDailyLossPercent: number;
  tpMode: TurtleTpMode;
  useEma50Filter: boolean;
  useSma200Filter: boolean;
  useRsiFilter: boolean;
  useAtrVolFilter: boolean;
  dashboardPosition: TurtleDashboardPos;
}

export const DEFAULT_TURTLE_CONFIG: TurtleTradingProConfig = {
  enabled: true,
  weight: 1.5,
  enableS1: true,
  enableS2: true,
  enableWhipsawFilter: true,
  s1EntryLen: 20,
  s1ExitLen: 10,
  s2EntryLen: 55,
  s2ExitLen: 20,
  atrLen: 20,
  slAtrMult: 2.0,
  enablePyramiding: true,
  maxUnits: 4,
  pyramidStepN: 0.5,
  riskPercent: 1.0,
  accountCapital: 10000,
  maxDailyLossPercent: 3.0,
  tpMode: 'OFF',
  useEma50Filter: false,
  useSma200Filter: false,
  useRsiFilter: false,
  useAtrVolFilter: false,
  dashboardPosition: 'top-right',
};

export interface TurtleUnitEntry {
  unit: number;
  price: number;
  time: number;
  size: number;
}

export interface TurtleChannelPoint {
  time: number;
  dc20High: number | null;
  dc20Low: number | null;
  dc55High: number | null;
  dc55Low: number | null;
  exitLine: number | null;
}

export interface TurtleChartEvent {
  time: number;
  eventType: 'BUY_S1' | 'BUY_S2' | 'SELL_S1' | 'SELL_S2' | 'ADD_UNIT' | 'EXIT' | 'SL';
  system: 'S1_20' | 'S2_55';
  unit?: number;
  price: number;
  sl?: number;
  pnlUsd?: number;
}

export interface TurtleBacktestTrade {
  entryTime: number;
  exitTime: number;
  action: 'call' | 'put';
  system: 'S1_20' | 'S2_55';
  units: number;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  stake: number;
  pnl: number;
  isWin: boolean;
  reason: string;
}

export interface TurtleTradingProData {
  asset: string;
  timeframe: number;
  evaluatedBarTime: number;
  closedBarsCount: number;
  dataReady: boolean;
  statusMessage: string;
  marketState: 'UPTREND' | 'DOWNTREND' | 'RANGING';
  lastSignal: 'BUY' | 'SELL' | 'WAIT';
  activeSystem: 'S1_20' | 'S2_55' | 'NONE';
  nValue: number | null;
  donchian20High: number | null;
  donchian20Low: number | null;
  donchian55High: number | null;
  donchian55Low: number | null;
  exit10Low: number | null;
  exit10High: number | null;
  exit20Low: number | null;
  exit20High: number | null;
  whipsawFilter: {
    enabled: boolean;
    lastS1Outcome: 'WIN' | 'LOSS' | 'NONE';
    s1Blocked: boolean;
    reason: string;
  };
  position: {
    status: 'FLAT' | 'OPEN_LONG' | 'OPEN_SHORT';
    system: 'S1_20' | 'S2_55' | 'NONE';
    units: number;
    maxUnits: number;
    unitEntries: TurtleUnitEntry[];
    avgEntryPrice: number | null;
    stopLossPrice: number | null;
    nextPyramidPrice: number | null;
    activeExitPrice: number | null;
    takeProfitPrice: number | null;
    floatingPnlUsd: number;
    floatingPnlR: number;
    unitSize: number;
    riskPercent: number;
    riskUsd: number;
    dailyLossLocked: boolean;
  };
  stats: {
    totalTrades: number;
    s1Trades: number;
    s1Wins: number;
    s1WinRate: number;
    s1NetProfitUsd: number;
    s2Trades: number;
    s2Wins: number;
    s2WinRate: number;
    s2NetProfitUsd: number;
    overallWinRate: number;
    netProfitUsd: number;
  };
  filters: {
    ema50: number | null;
    sma200: number | null;
    rsi14: number | null;
    atrAvg50: number | null;
    useEma50Filter: boolean;
    useSma200Filter: boolean;
    useRsiFilter: boolean;
    useAtrVolFilter: boolean;
    blockedByFilter: string | null;
  };
  channelsSeries: TurtleChannelPoint[];
  historicalEvents: TurtleChartEvent[];
  closedTrades: TurtleBacktestTrade[];
  config: TurtleTradingProConfig;
}

function normalizeTimeSec(t: number): number {
  return t > 1e11 ? Math.floor(t / 1000) : Math.floor(t);
}

function computeWilderAtrSeries(candles: TurtleCandleInput[], period: number): (number | null)[] {
  const n = candles.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n <= period || period < 1) return out;

  const trs: number[] = new Array(n).fill(0);
  trs[0] = Math.max(0, candles[0].high - candles[0].low);
  for (let i = 1; i < n; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    trs[i] = Math.max(
      c.high - c.low,
      Math.abs(c.high - p.close),
      Math.abs(c.low - p.close)
    );
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) {
    sum += trs[i];
  }
  let atr = sum / period;
  out[period] = atr;

  for (let i = period + 1; i < n; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

function computeEmaSeries(values: number[], period: number): (number | null)[] {
  const n = values.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n < period || period < 1) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  for (let i = period; i < n; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeSmaSeries(values: number[], period: number): (number | null)[] {
  const n = values.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n < period || period < 1) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function computeWilderRsiSeries(values: number[], period: number): (number | null)[] {
  const n = values.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n <= period || period < 1) return out;

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses += -diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const diff = values[i] - values[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : avgGain === 0 ? 0 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function highestPrev(candles: TurtleCandleInput[], idx: number, len: number): number | null {
  if (idx < len || len < 1) return null;
  let maxVal = -Infinity;
  for (let j = idx - len; j < idx; j++) {
    if (candles[j].high > maxVal) maxVal = candles[j].high;
  }
  return Number.isFinite(maxVal) ? maxVal : null;
}

function lowestPrev(candles: TurtleCandleInput[], idx: number, len: number): number | null {
  if (idx < len || len < 1) return null;
  let minVal = Infinity;
  for (let j = idx - len; j < idx; j++) {
    if (candles[j].low < minVal) minVal = candles[j].low;
  }
  return Number.isFinite(minVal) ? minVal : null;
}

export function sanitizeTurtleConfig(partial?: Partial<TurtleTradingProConfig> | null): TurtleTradingProConfig {
  const d = DEFAULT_TURTLE_CONFIG;
  if (!partial) return { ...d };
  return {
    enabled: partial.enabled !== undefined ? Boolean(partial.enabled) : d.enabled,
    weight: Number.isFinite(Number(partial.weight)) ? Math.max(0.5, Number(partial.weight)) : d.weight,
    enableS1: partial.enableS1 !== undefined ? Boolean(partial.enableS1) : d.enableS1,
    enableS2: partial.enableS2 !== undefined ? Boolean(partial.enableS2) : d.enableS2,
    enableWhipsawFilter: partial.enableWhipsawFilter !== undefined ? Boolean(partial.enableWhipsawFilter) : d.enableWhipsawFilter,
    s1EntryLen: Math.max(5, Math.min(200, Math.round(Number(partial.s1EntryLen ?? d.s1EntryLen)))),
    s1ExitLen: Math.max(3, Math.min(100, Math.round(Number(partial.s1ExitLen ?? d.s1ExitLen)))),
    s2EntryLen: Math.max(20, Math.min(300, Math.round(Number(partial.s2EntryLen ?? d.s2EntryLen)))),
    s2ExitLen: Math.max(5, Math.min(150, Math.round(Number(partial.s2ExitLen ?? d.s2ExitLen)))),
    atrLen: Math.max(5, Math.min(100, Math.round(Number(partial.atrLen ?? d.atrLen)))),
    slAtrMult: Math.max(0.5, Math.min(6, Number(partial.slAtrMult ?? d.slAtrMult))),
    enablePyramiding: partial.enablePyramiding !== undefined ? Boolean(partial.enablePyramiding) : d.enablePyramiding,
    maxUnits: Math.max(1, Math.min(4, Math.round(Number(partial.maxUnits ?? d.maxUnits)))),
    pyramidStepN: Math.max(0.25, Math.min(2, Number(partial.pyramidStepN ?? d.pyramidStepN))),
    riskPercent: Math.max(0.1, Math.min(10, Number(partial.riskPercent ?? d.riskPercent))),
    accountCapital: Math.max(100, Number(partial.accountCapital ?? d.accountCapital)),
    maxDailyLossPercent: Math.max(0.5, Math.min(25, Number(partial.maxDailyLossPercent ?? d.maxDailyLossPercent))),
    tpMode: partial.tpMode === '1R' || partial.tpMode === '2R' || partial.tpMode === '3R' ? partial.tpMode : 'OFF',
    useEma50Filter: Boolean(partial.useEma50Filter),
    useSma200Filter: Boolean(partial.useSma200Filter),
    useRsiFilter: Boolean(partial.useRsiFilter),
    useAtrVolFilter: Boolean(partial.useAtrVolFilter),
    dashboardPosition:
      partial.dashboardPosition === 'bottom-right' ||
      partial.dashboardPosition === 'top-left' ||
      partial.dashboardPosition === 'bottom-left'
        ? partial.dashboardPosition
        : 'top-right',
  };
}

/**
 * Evaluates Richard Dennis Turtle Trading Pro purely deterministically on valid closed candles.
 * Never mutates input array; strictly non-repainting because bar `i` only reads prior channels [i-L .. i-1].
 */
export function evaluateTurtleTradingPro(
  rawCandles: TurtleCandleInput[],
  rawConfig?: Partial<TurtleTradingProConfig> | null,
  options?: {
    asset?: string;
    timeframe?: number;
    livePrice?: number | null;
    closedOnly?: boolean;
  }
): TurtleTradingProData {
  const cfg = sanitizeTurtleConfig(rawConfig);
  const asset = options?.asset || 'ASSET';
  const timeframe = Number(options?.timeframe || 60);
  const closedOnly = options?.closedOnly !== false;

  // Deduplicate & validate chronological OHLC integrity
  const validMap = new Map<number, TurtleCandleInput>();
  for (const c of rawCandles || []) {
    if (!c) continue;
    if (closedOnly && c.isClosed === false) continue;
    const t = normalizeTimeSec(Number(c.time));
    if (
      !Number.isFinite(t) ||
      t <= 0 ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0 ||
      c.high < Math.max(c.open, c.close) - 1e-8 ||
      c.low > Math.min(c.open, c.close) + 1e-8
    ) {
      continue;
    }
    validMap.set(t, { ...c, time: t });
  }
  const candles = Array.from(validMap.values()).sort((a, b) => a.time - b.time);

  const minBarsRequired = Math.max(cfg.s1EntryLen + 1, cfg.atrLen + 1);
  if (candles.length < minBarsRequired) {
    return {
      asset,
      timeframe,
      evaluatedBarTime: candles.length > 0 ? candles[candles.length - 1].time : 0,
      closedBarsCount: candles.length,
      dataReady: false,
      statusMessage: `بانتظار اكتمال ${minBarsRequired} شمعة مغلقة على الأقل (المتاح: ${candles.length})`,
      marketState: 'RANGING',
      lastSignal: 'WAIT',
      activeSystem: 'NONE',
      nValue: null,
      donchian20High: null,
      donchian20Low: null,
      donchian55High: null,
      donchian55Low: null,
      exit10Low: null,
      exit10High: null,
      exit20Low: null,
      exit20High: null,
      whipsawFilter: {
        enabled: cfg.enableWhipsawFilter,
        lastS1Outcome: 'NONE',
        s1Blocked: false,
        reason: 'Collecting historical candles',
      },
      position: {
        status: 'FLAT',
        system: 'NONE',
        units: 0,
        maxUnits: cfg.maxUnits,
        unitEntries: [],
        avgEntryPrice: null,
        stopLossPrice: null,
        nextPyramidPrice: null,
        activeExitPrice: null,
        takeProfitPrice: null,
        floatingPnlUsd: 0,
        floatingPnlR: 0,
        unitSize: 0,
        riskPercent: cfg.riskPercent,
        riskUsd: Number(((cfg.accountCapital * cfg.riskPercent) / 100).toFixed(2)),
        dailyLossLocked: false,
      },
      stats: {
        totalTrades: 0,
        s1Trades: 0,
        s1Wins: 0,
        s1WinRate: 0,
        s1NetProfitUsd: 0,
        s2Trades: 0,
        s2Wins: 0,
        s2WinRate: 0,
        s2NetProfitUsd: 0,
        overallWinRate: 0,
        netProfitUsd: 0,
      },
      filters: {
        ema50: null,
        sma200: null,
        rsi14: null,
        atrAvg50: null,
        useEma50Filter: cfg.useEma50Filter,
        useSma200Filter: cfg.useSma200Filter,
        useRsiFilter: cfg.useRsiFilter,
        useAtrVolFilter: cfg.useAtrVolFilter,
        blockedByFilter: null,
      },
      channelsSeries: [],
      historicalEvents: [],
      closedTrades: [],
      config: cfg,
    };
  }

  const closes = candles.map((c) => c.close);
  const atrSeries = computeWilderAtrSeries(candles, cfg.atrLen);
  const atrNumeric = atrSeries.map((v) => (v === null ? 0 : v));
  const atrAvg50Series = computeSmaSeries(atrNumeric, 50);
  const ema50Series = computeEmaSeries(closes, 50);
  const sma200Series = computeSmaSeries(closes, 200);
  const rsi14Series = computeWilderRsiSeries(closes, 14);

  const tpMult = cfg.tpMode === '1R' ? 1 : cfg.tpMode === '2R' ? 2 : cfg.tpMode === '3R' ? 3 : 0;

  // Virtual S1 tracking for faithful Richard Dennis Whipsaw Filter
  let virtDir: 0 | 1 | -1 = 0;
  let virtEntry = 0;
  let virtSL = 0;
  let lastS1Outcome: 'WIN' | 'LOSS' | 'NONE' = 'NONE';

  // Active simulated portfolio state across closed historical bars
  let equity = cfg.accountCapital;
  let dayKey = -1;
  let dayStartEquity = equity;
  let dailyLossLocked = false;

  let posDir: 0 | 1 | -1 = 0;
  let posSystem: 'S1_20' | 'S2_55' | 'NONE' = 'NONE';
  let unitEntries: TurtleUnitEntry[] = [];
  let entryN = 0;
  let activeSL: number | null = null;
  let activeTP: number | null = null;
  let lastPyramidBar = -1;

  let s1Trades = 0;
  let s1Wins = 0;
  let s1NetProfitUsd = 0;
  let s2Trades = 0;
  let s2Wins = 0;
  let s2NetProfitUsd = 0;

  let lastSignalOnFinalBar: 'BUY' | 'SELL' | 'WAIT' = 'WAIT';
  let blockedByFilterOnFinalBar: string | null = null;

  const channelsSeries: TurtleChannelPoint[] = [];
  const historicalEvents: TurtleChartEvent[] = [];
  const closedTrades: TurtleBacktestTrade[] = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const nVal = atrSeries[i];

    const dc20H = cfg.enableS1 ? highestPrev(candles, i, cfg.s1EntryLen) : null;
    const dc20L = cfg.enableS1 ? lowestPrev(candles, i, cfg.s1EntryLen) : null;
    const dc55H = cfg.enableS2 ? highestPrev(candles, i, cfg.s2EntryLen) : null;
    const dc55L = cfg.enableS2 ? lowestPrev(candles, i, cfg.s2EntryLen) : null;
    const ex10L = lowestPrev(candles, i, cfg.s1ExitLen);
    const ex10H = highestPrev(candles, i, cfg.s1ExitLen);
    const ex20L = lowestPrev(candles, i, cfg.s2ExitLen);
    const ex20H = highestPrev(candles, i, cfg.s2ExitLen);

    // Daily equity reset check (UTC day bucket)
    const utcDay = Math.floor(c.time / 86400);
    if (utcDay !== dayKey) {
      dayKey = utcDay;
      dayStartEquity = equity;
      dailyLossLocked = false;
    }

    // Track virtual System 1 outcome for Whipsaw filter
    if (nVal !== null && nVal > 0 && dc20H !== null && dc20L !== null) {
      if (virtDir === 1) {
        const hitSL = c.low <= virtSL;
        const hitEx = ex10L !== null && c.close < ex10L;
        if (hitSL || hitEx) {
          const exitPx = hitSL ? virtSL : c.close;
          lastS1Outcome = exitPx > virtEntry ? 'WIN' : 'LOSS';
          virtDir = 0;
        }
      } else if (virtDir === -1) {
        const hitSL = c.high >= virtSL;
        const hitEx = ex10H !== null && c.close > ex10H;
        if (hitSL || hitEx) {
          const exitPx = hitSL ? virtSL : c.close;
          lastS1Outcome = exitPx < virtEntry ? 'WIN' : 'LOSS';
          virtDir = 0;
        }
      }

      if (virtDir === 0) {
        if (c.close > dc20H) {
          virtDir = 1;
          virtEntry = c.close;
          virtSL = c.close - cfg.slAtrMult * nVal;
        } else if (c.close < dc20L) {
          virtDir = -1;
          virtEntry = c.close;
          virtSL = c.close + cfg.slAtrMult * nVal;
        }
      }
    }

    const whipsawSkipS1 = cfg.enableWhipsawFilter && lastS1Outcome === 'WIN';
    const isFinalBar = i === candles.length - 1;
    let barAction: 'BUY' | 'SELL' | 'WAIT' = 'WAIT';
    let barFilterBlock: string | null = null;

    if (nVal !== null && nVal > 0 && i >= minBarsRequired - 1) {
      const avgEntry =
        unitEntries.length > 0
          ? unitEntries.reduce((acc, u) => acc + u.price * u.size, 0) /
            Math.max(1e-12, unitEntries.reduce((acc, u) => acc + u.size, 0))
          : null;
      const totalSize = unitEntries.reduce((acc, u) => acc + u.size, 0);

      // 1. Evaluate Exits on Open Position
      if (posDir === 1 && avgEntry !== null && posSystem !== 'NONE') {
        const activeExitL = posSystem === 'S1_20' ? ex10L : ex20L;
        const hitSL = activeSL !== null && c.close <= activeSL;
        const hitTP = tpMult > 0 && activeTP !== null && c.close >= activeTP;
        const hitChanExit = activeExitL !== null && c.close < activeExitL;

        if (hitSL || hitTP || hitChanExit) {
          const exitPx = c.close;
          const pnlUsd = (exitPx - avgEntry) * totalSize;
          equity += pnlUsd;
          if (posSystem === 'S1_20') {
            s1Trades++;
            s1NetProfitUsd += pnlUsd;
            if (pnlUsd > 0) s1Wins++;
          } else {
            s2Trades++;
            s2NetProfitUsd += pnlUsd;
            if (pnlUsd > 0) s2Wins++;
          }
          closedTrades.push({
            entryTime: unitEntries[0].time,
            exitTime: c.time,
            action: 'call',
            system: posSystem,
            units: unitEntries.length,
            entryPrice: avgEntry,
            exitPrice: exitPx,
            stopLoss: activeSL ?? avgEntry,
            stake: unitEntries.reduce((a, u) => a + u.size * cfg.slAtrMult * entryN, 0),
            pnl: Number(pnlUsd.toFixed(2)),
            isWin: pnlUsd > 0,
            reason: hitSL ? 'Stop Loss 2N' : hitTP ? `Fixed TP ${cfg.tpMode}` : posSystem === 'S1_20' ? 'Exit 10 Low' : 'Exit 20 Low',
          });
          historicalEvents.push({
            time: c.time,
            eventType: hitSL ? 'SL' : 'EXIT',
            system: posSystem,
            price: exitPx,
            pnlUsd: Number(pnlUsd.toFixed(2)),
          });
          posDir = 0;
          posSystem = 'NONE';
          unitEntries = [];
          activeSL = null;
          activeTP = null;
          entryN = 0;
        }
      } else if (posDir === -1 && avgEntry !== null && posSystem !== 'NONE') {
        const activeExitH = posSystem === 'S1_20' ? ex10H : ex20H;
        const hitSL = activeSL !== null && c.close >= activeSL;
        const hitTP = tpMult > 0 && activeTP !== null && c.close <= activeTP;
        const hitChanExit = activeExitH !== null && c.close > activeExitH;

        if (hitSL || hitTP || hitChanExit) {
          const exitPx = c.close;
          const pnlUsd = (avgEntry - exitPx) * totalSize;
          equity += pnlUsd;
          if (posSystem === 'S1_20') {
            s1Trades++;
            s1NetProfitUsd += pnlUsd;
            if (pnlUsd > 0) s1Wins++;
          } else {
            s2Trades++;
            s2NetProfitUsd += pnlUsd;
            if (pnlUsd > 0) s2Wins++;
          }
          closedTrades.push({
            entryTime: unitEntries[0].time,
            exitTime: c.time,
            action: 'put',
            system: posSystem,
            units: unitEntries.length,
            entryPrice: avgEntry,
            exitPrice: exitPx,
            stopLoss: activeSL ?? avgEntry,
            stake: unitEntries.reduce((a, u) => a + u.size * cfg.slAtrMult * entryN, 0),
            pnl: Number(pnlUsd.toFixed(2)),
            isWin: pnlUsd > 0,
            reason: hitSL ? 'Stop Loss 2N' : hitTP ? `Fixed TP ${cfg.tpMode}` : posSystem === 'S1_20' ? 'Exit 10 High' : 'Exit 20 High',
          });
          historicalEvents.push({
            time: c.time,
            eventType: hitSL ? 'SL' : 'EXIT',
            system: posSystem,
            price: exitPx,
            pnlUsd: Number(pnlUsd.toFixed(2)),
          });
          posDir = 0;
          posSystem = 'NONE';
          unitEntries = [];
          activeSL = null;
          activeTP = null;
          entryN = 0;
        }
      }

      // Refresh daily drawdown lock after realized closures
      const ddPct = dayStartEquity > 0 ? Math.max(0, ((dayStartEquity - equity) / dayStartEquity) * 100) : 0;
      dailyLossLocked = ddPct >= cfg.maxDailyLossPercent;

      // 2. Pyramiding (+0.5N on winning position only, max 4 units, tighten SL monotonically)
      if (
        cfg.enablePyramiding &&
        posDir !== 0 &&
        posSystem !== 'NONE' &&
        unitEntries.length > 0 &&
        unitEntries.length < cfg.maxUnits &&
        i > lastPyramidBar &&
        !dailyLossLocked
      ) {
        const lastU = unitEntries[unitEntries.length - 1];
        const curAvg =
          unitEntries.reduce((acc, u) => acc + u.price * u.size, 0) /
          Math.max(1e-12, unitEntries.reduce((acc, u) => acc + u.size, 0));
        const riskUsd = Math.max(1, equity * (cfg.riskPercent / 100));
        const unitSize = riskUsd / Math.max(1e-8, cfg.slAtrMult * nVal);

        if (posDir === 1) {
          const nextAddPx = lastU.price + cfg.pyramidStepN * entryN;
          if (c.close >= nextAddPx && c.close > curAvg) {
            const nextNum = unitEntries.length + 1;
            unitEntries.push({ unit: nextNum, price: c.close, time: c.time, size: unitSize });
            const candSL = c.close - cfg.slAtrMult * nVal;
            activeSL = activeSL !== null ? Math.max(activeSL, candSL) : candSL;
            if (tpMult > 0) {
              const newAvg =
                unitEntries.reduce((acc, u) => acc + u.price * u.size, 0) /
                unitEntries.reduce((acc, u) => acc + u.size, 0);
              activeTP = newAvg + tpMult * cfg.slAtrMult * entryN;
            }
            lastPyramidBar = i;
            barAction = 'BUY';
            historicalEvents.push({
              time: c.time,
              eventType: 'ADD_UNIT',
              system: posSystem,
              unit: nextNum,
              price: c.close,
              sl: activeSL,
            });
          }
        } else if (posDir === -1) {
          const nextAddPx = lastU.price - cfg.pyramidStepN * entryN;
          if (c.close <= nextAddPx && c.close < curAvg) {
            const nextNum = unitEntries.length + 1;
            unitEntries.push({ unit: nextNum, price: c.close, time: c.time, size: unitSize });
            const candSL = c.close + cfg.slAtrMult * nVal;
            activeSL = activeSL !== null ? Math.min(activeSL, candSL) : candSL;
            if (tpMult > 0) {
              const newAvg =
                unitEntries.reduce((acc, u) => acc + u.price * u.size, 0) /
                unitEntries.reduce((acc, u) => acc + u.size, 0);
              activeTP = newAvg - tpMult * cfg.slAtrMult * entryN;
            }
            lastPyramidBar = i;
            barAction = 'SELL';
            historicalEvents.push({
              time: c.time,
              eventType: 'ADD_UNIT',
              system: posSystem,
              unit: nextNum,
              price: c.close,
              sl: activeSL,
            });
          }
        }
      }

      // 3. Initial Entry Check when Flat
      if (posDir === 0 && !dailyLossLocked) {
        const s1BuyBreak = cfg.enableS1 && !whipsawSkipS1 && dc20H !== null && c.close > dc20H && c.close > c.open;
        const s2BuyBreak = cfg.enableS2 && dc55H !== null && c.close > dc55H && c.close > c.open;
        const s1SellBreak = cfg.enableS1 && !whipsawSkipS1 && dc20L !== null && c.close < dc20L && c.close < c.open;
        const s2SellBreak = cfg.enableS2 && dc55L !== null && c.close < dc55L && c.close < c.open;

        const ema50 = ema50Series[i];
        const sma200 = sma200Series[i];
        const rsi14 = rsi14Series[i];
        const atrAvg = atrAvg50Series[i];

        const checkFilters = (dir: 'BUY' | 'SELL'): string | null => {
          if (cfg.useEma50Filter) {
            if (ema50 === null) return 'EMA 50 warmup';
            if (dir === 'BUY' && c.close <= ema50) return 'Below EMA 50';
            if (dir === 'SELL' && c.close >= ema50) return 'Above EMA 50';
          }
          if (cfg.useSma200Filter) {
            if (sma200 === null) return 'SMA 200 warmup';
            if (dir === 'BUY' && c.close <= sma200) return 'Below SMA 200';
            if (dir === 'SELL' && c.close >= sma200) return 'Above SMA 200';
          }
          if (cfg.useRsiFilter) {
            if (rsi14 === null) return 'RSI 14 warmup';
            if (dir === 'BUY' && (rsi14 < 50 || rsi14 > 75)) return `RSI ${rsi14.toFixed(1)} out of [50..75]`;
            if (dir === 'SELL' && (rsi14 > 50 || rsi14 < 25)) return `RSI ${rsi14.toFixed(1)} out of [25..50]`;
          }
          if (cfg.useAtrVolFilter) {
            if (atrAvg === null || atrAvg <= 0) return 'ATR baseline warmup';
            if (nVal < atrAvg * 0.8) return 'Low ATR Volatility';
          }
          return null;
        };

        if (s1BuyBreak || s2BuyBreak) {
          barFilterBlock = checkFilters('BUY');
          if (!barFilterBlock) {
            const chosenSys: 'S1_20' | 'S2_55' = s2BuyBreak && !s1BuyBreak ? 'S2_55' : 'S1_20';
            const riskUsd = Math.max(1, equity * (cfg.riskPercent / 100));
            const unitSize = riskUsd / Math.max(1e-8, cfg.slAtrMult * nVal);
            posDir = 1;
            posSystem = chosenSys;
            entryN = nVal;
            activeSL = c.close - cfg.slAtrMult * nVal;
            activeTP = tpMult > 0 ? c.close + tpMult * cfg.slAtrMult * nVal : null;
            unitEntries = [{ unit: 1, price: c.close, time: c.time, size: unitSize }];
            lastPyramidBar = i;
            barAction = 'BUY';
            historicalEvents.push({
              time: c.time,
              eventType: chosenSys === 'S1_20' ? 'BUY_S1' : 'BUY_S2',
              system: chosenSys,
              unit: 1,
              price: c.close,
              sl: activeSL,
            });
          }
        } else if (s1SellBreak || s2SellBreak) {
          barFilterBlock = checkFilters('SELL');
          if (!barFilterBlock) {
            const chosenSys: 'S1_20' | 'S2_55' = s2SellBreak && !s1SellBreak ? 'S2_55' : 'S1_20';
            const riskUsd = Math.max(1, equity * (cfg.riskPercent / 100));
            const unitSize = riskUsd / Math.max(1e-8, cfg.slAtrMult * nVal);
            posDir = -1;
            posSystem = chosenSys;
            entryN = nVal;
            activeSL = c.close + cfg.slAtrMult * nVal;
            activeTP = tpMult > 0 ? c.close - tpMult * cfg.slAtrMult * nVal : null;
            unitEntries = [{ unit: 1, price: c.close, time: c.time, size: unitSize }];
            lastPyramidBar = i;
            barAction = 'SELL';
            historicalEvents.push({
              time: c.time,
              eventType: chosenSys === 'S1_20' ? 'SELL_S1' : 'SELL_S2',
              system: chosenSys,
              unit: 1,
              price: c.close,
              sl: activeSL,
            });
          }
        }
      }
    }

    if (isFinalBar) {
      lastSignalOnFinalBar = barAction;
      blockedByFilterOnFinalBar = barFilterBlock;
    }

    const activeExitVal =
      posDir === 1 ? (posSystem === 'S1_20' ? ex10L : ex20L) :
      posDir === -1 ? (posSystem === 'S1_20' ? ex10H : ex20H) :
      null;

    channelsSeries.push({
      time: c.time,
      dc20High: dc20H,
      dc20Low: dc20L,
      dc55High: dc55H,
      dc55Low: dc55L,
      exitLine: activeExitVal,
    });
  }

  const lastIdx = candles.length - 1;
  const lastCandle = candles[lastIdx];
  const markPrice =
    typeof options?.livePrice === 'number' && Number.isFinite(options.livePrice) && options.livePrice > 0
      ? options.livePrice
      : lastCandle.close;

  const latestN = atrSeries[lastIdx];
  const latestEma50 = ema50Series[lastIdx];
  const latestSma200 = sma200Series[lastIdx];
  const latestRsi14 = rsi14Series[lastIdx];
  const latestAtrAvg50 = atrAvg50Series[lastIdx];
  const latestChan = channelsSeries[channelsSeries.length - 1];

  const finalDc20H = latestChan?.dc20High ?? null;
  const finalDc20L = latestChan?.dc20Low ?? null;
  const finalDc55H = latestChan?.dc55High ?? null;
  const finalDc55L = latestChan?.dc55Low ?? null;
  const finalEx10L = lowestPrev(candles, lastIdx, cfg.s1ExitLen);
  const finalEx10H = highestPrev(candles, lastIdx, cfg.s1ExitLen);
  const finalEx20L = lowestPrev(candles, lastIdx, cfg.s2ExitLen);
  const finalEx20H = highestPrev(candles, lastIdx, cfg.s2ExitLen);

  // Market State Determination
  let marketState: 'UPTREND' | 'DOWNTREND' | 'RANGING' = 'RANGING';
  if (posDir === 1 || (finalDc20H !== null && lastCandle.close > finalDc20H)) {
    marketState = 'UPTREND';
  } else if (posDir === -1 || (finalDc20L !== null && lastCandle.close < finalDc20L)) {
    marketState = 'DOWNTREND';
  } else if (latestEma50 !== null && finalDc20H !== null && finalDc20L !== null) {
    const mid20 = (finalDc20H + finalDc20L) / 2;
    if (lastCandle.close > latestEma50 && lastCandle.close > mid20 && (latestSma200 === null || latestEma50 > latestSma200)) {
      marketState = 'UPTREND';
    } else if (lastCandle.close < latestEma50 && lastCandle.close < mid20 && (latestSma200 === null || latestEma50 < latestSma200)) {
      marketState = 'DOWNTREND';
    }
  }

  const totalSize = unitEntries.reduce((acc, u) => acc + u.size, 0);
  const avgEntry =
    unitEntries.length > 0 && totalSize > 0
      ? unitEntries.reduce((acc, u) => acc + u.price * u.size, 0) / totalSize
      : null;

  let floatingPnlUsd = 0;
  let floatingPnlR = 0;
  if (posDir !== 0 && avgEntry !== null && totalSize > 0) {
    floatingPnlUsd = posDir === 1 ? (markPrice - avgEntry) * totalSize : (avgEntry - markPrice) * totalSize;
    const stopDist = Math.max(1e-8, cfg.slAtrMult * (entryN || latestN || 1));
    floatingPnlR = (posDir === 1 ? markPrice - avgEntry : avgEntry - markPrice) / stopDist;
  }

  const lastUnit = unitEntries.length > 0 ? unitEntries[unitEntries.length - 1] : null;
  const nextPyramidPrice =
    cfg.enablePyramiding && posDir !== 0 && lastUnit && unitEntries.length < cfg.maxUnits && entryN > 0
      ? posDir === 1
        ? lastUnit.price + cfg.pyramidStepN * entryN
        : lastUnit.price - cfg.pyramidStepN * entryN
      : null;

  const activeExitPrice =
    posDir === 1
      ? posSystem === 'S1_20'
        ? finalEx10L
        : finalEx20L
      : posDir === -1
      ? posSystem === 'S1_20'
        ? finalEx10H
        : finalEx20H
      : null;

  const riskUsd = Number(((equity * cfg.riskPercent) / 100).toFixed(2));
  const unitSize =
    latestN !== null && latestN > 0 ? Number((riskUsd / (cfg.slAtrMult * latestN)).toFixed(2)) : 0;

  const finalWhipsawSkip = cfg.enableWhipsawFilter && lastS1Outcome === 'WIN';
  const totalTrades = s1Trades + s2Trades;
  const s1WinRate = s1Trades > 0 ? Number(((s1Wins / s1Trades) * 100).toFixed(1)) : 0;
  const s2WinRate = s2Trades > 0 ? Number(((s2Wins / s2Trades) * 100).toFixed(1)) : 0;
  const overallWinRate = totalTrades > 0 ? Number((((s1Wins + s2Wins) / totalTrades) * 100).toFixed(1)) : 0;

  let statusMessage = 'في انتظار اختراق قناة دونشيان (S1 20 / S2 55)';
  if (dailyLossLocked) {
    statusMessage = `تم إيقاف الدخول مؤقتاً لتجاوز الحد الأقصى للخسارة اليومية (${cfg.maxDailyLossPercent}%)`;
  } else if (blockedByFilterOnFinalBar) {
    statusMessage = `انتظار: الاختراق محظور بسبب الفلتر الاختياري (${blockedByFilterOnFinalBar})`;
  } else if (posDir === 1) {
    statusMessage = `صفقة شراء نشطة (${posSystem === 'S1_20' ? 'System 1' : 'System 2'}) · وحدات ${unitEntries.length}/${cfg.maxUnits}`;
  } else if (posDir === -1) {
    statusMessage = `صفقة بيع نشطة (${posSystem === 'S1_20' ? 'System 1' : 'System 2'}) · وحدات ${unitEntries.length}/${cfg.maxUnits}`;
  } else if (finalWhipsawSkip) {
    statusMessage = 'فلتر Whipsaw نشط: تم تخطي اختراق 20 لمكسب S1 السابق — المراقبة على System 2 (55)';
  }

  return {
    asset,
    timeframe,
    evaluatedBarTime: lastCandle.time,
    closedBarsCount: candles.length,
    dataReady: true,
    statusMessage,
    marketState,
    lastSignal: lastSignalOnFinalBar,
    activeSystem: posSystem,
    nValue: latestN,
    donchian20High: finalDc20H,
    donchian20Low: finalDc20L,
    donchian55High: finalDc55H,
    donchian55Low: finalDc55L,
    exit10Low: finalEx10L,
    exit10High: finalEx10H,
    exit20Low: finalEx20L,
    exit20High: finalEx20H,
    whipsawFilter: {
      enabled: cfg.enableWhipsawFilter,
      lastS1Outcome,
      s1Blocked: finalWhipsawSkip,
      reason: finalWhipsawSkip
        ? 'Last System 1 (20-bar) breakout was profitable -> skipping S1, S2 (55-bar) active as fail-safe'
        : lastS1Outcome === 'LOSS'
        ? 'Last System 1 breakout lost -> System 1 (20-bar) eligible'
        : 'No prior System 1 trade -> System 1 (20-bar) eligible',
    },
    position: {
      status: posDir === 1 ? 'OPEN_LONG' : posDir === -1 ? 'OPEN_SHORT' : 'FLAT',
      system: posSystem,
      units: unitEntries.length,
      maxUnits: cfg.maxUnits,
      unitEntries,
      avgEntryPrice: avgEntry,
      stopLossPrice: posDir !== 0 ? activeSL : null,
      nextPyramidPrice,
      activeExitPrice,
      takeProfitPrice: posDir !== 0 ? activeTP : null,
      floatingPnlUsd: Number(floatingPnlUsd.toFixed(2)),
      floatingPnlR: Number(floatingPnlR.toFixed(2)),
      unitSize,
      riskPercent: cfg.riskPercent,
      riskUsd,
      dailyLossLocked,
    },
    stats: {
      totalTrades,
      s1Trades,
      s1Wins,
      s1WinRate,
      s1NetProfitUsd: Number(s1NetProfitUsd.toFixed(2)),
      s2Trades,
      s2Wins,
      s2WinRate,
      s2NetProfitUsd: Number(s2NetProfitUsd.toFixed(2)),
      overallWinRate,
      netProfitUsd: Number((s1NetProfitUsd + s2NetProfitUsd).toFixed(2)),
    },
    filters: {
      ema50: latestEma50,
      sma200: latestSma200,
      rsi14: latestRsi14,
      atrAvg50: latestAtrAvg50,
      useEma50Filter: cfg.useEma50Filter,
      useSma200Filter: cfg.useSma200Filter,
      useRsiFilter: cfg.useRsiFilter,
      useAtrVolFilter: cfg.useAtrVolFilter,
      blockedByFilter: blockedByFilterOnFinalBar,
    },
    channelsSeries: channelsSeries.slice(-300),
    historicalEvents: historicalEvents.slice(-80),
    closedTrades: closedTrades.slice(-100),
    config: cfg,
  };
}
