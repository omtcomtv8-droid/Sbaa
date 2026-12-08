import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { Candle, MarketRegime, StrategyCondition, StrategyResult } from '../types';
import { MarketRegimeEngine, MarketRegimeResult } from '../MarketRegimeEngine';
import { EmaTrendStrategy } from '../strategies/EmaTrendStrategy';
import { RsiMomentumStrategy } from '../strategies/RsiMomentumStrategy';
import { MacdStrategy } from '../strategies/MacdStrategy';
import { BollingerBounceStrategy } from '../strategies/BollingerBounceStrategy';
import { CandlestickPatternStrategy } from '../strategies/CandlestickPatternStrategy';
import { SupportResistanceStrategy } from '../strategies/SupportResistanceStrategy';
import { BreakoutStrategy } from '../strategies/BreakoutStrategy';
import { MarketStructureStrategy } from '../strategies/MarketStructureStrategy';
import { MultiConfluenceStrategy } from '../strategies/MultiConfluenceStrategy';
import { SmaCrossoverStrategy } from '../strategies/SmaCrossoverStrategy';
import { MaAlignmentStrategy } from '../strategies/MaAlignmentStrategy';
import { RsiReversalStrategy } from '../strategies/RsiReversalStrategy';
import { StochasticStrategy } from '../strategies/StochasticStrategy';
import { CciStrategy } from '../strategies/CciStrategy';
import { AdxTrendStrategy } from '../strategies/AdxTrendStrategy';
import { ParabolicSarStrategy } from '../strategies/ParabolicSarStrategy';
import { IchimokuStrategy } from '../strategies/IchimokuStrategy';
import { PivotPointStrategy } from '../strategies/PivotPointStrategy';
import { FibonacciRetracementStrategy } from '../strategies/FibonacciRetracementStrategy';
import { PriceActionStrategy } from '../strategies/PriceActionStrategy';
import { AtrVolatilityStrategy } from '../strategies/AtrVolatilityStrategy';
import { SuperTrendStrategy } from '../strategies/SuperTrendStrategy';
import { VolumeFlowStrategy } from '../strategies/VolumeFlowStrategy';
import { GannPriceTimeStrategy } from '../strategies/GannPriceTimeStrategy';
import { ElliottWaveStrategy } from '../strategies/ElliottWaveStrategy';
import { DarvasBoxStrategy } from '../strategies/DarvasBoxStrategy';

export type QuantSelectionStatus = 'SELECTED' | 'NO RELIABLE STRATEGY' | 'INSUFFICIENT DATA';

export type QuantStrategyCategory =
  | 'TREND'
  | 'MEAN_REVERSION'
  | 'BREAKOUT_VOLATILITY'
  | 'STRUCTURE_PRICE_ACTION'
  | 'COMPOSITE';

export interface QuantSampleStats {
  totalTrades: number;
  wins: number;
  losses: number;
  draws: number;
  trainTrades: number;
  valTrades: number;
  oosTrades: number;
  regimeMatchedTrades: number;
}

export interface QuantFoldMetric {
  foldIndex: number;
  trades: number;
  winRate: number;
  expectancyR: number;
}

export interface QuantStrategyEvaluation {
  strategyId: string;
  strategyName: string;
  category: QuantStrategyCategory;
  dataQualityScore: number;
  validBarRatio: number;
  sampleStats: QuantSampleStats;
  trainWinRate: number;
  trainExpectancyR: number;
  valWinRate: number;
  valExpectancyR: number;
  oosWinRate: number;
  oosExpectancyR: number;
  oosProfitFactor: number;
  trainOosGapPct: number;
  stabilityScore: number;
  foldMetrics: QuantFoldMetric[];
  maxDrawdownR: number;
  maxConsecutiveLosses: number;
  drawdownScore: number;
  sensitivityScore: number;
  sensitivityFragile: boolean;
  regimeMatchScore: number;
  regimeWinRate: number | null;
  regimeExpectancyR: number | null;
  quantScore: number;
  eligible: boolean;
  exclusionCode: string | null;
  exclusionReasonAr: string | null;
  exclusionReasonEn: string | null;
  currentCandleSignal: 'UP' | 'DOWN' | 'WAIT';
  currentCandleQualified: boolean;
  currentCandleScore: number;
}

export interface QuantExcludedEntry {
  strategyId: string;
  strategyName: string;
  reasonCode: string;
  reasonAr: string;
  reasonEn: string;
}

export interface QuantEvaluationPeriod {
  startTime: number;
  endTime: number;
  totalInputCandles: number;
  validClosedCandles: number;
  warmupBars: number;
  evaluableBars: number;
  trainBars: number;
  validationBars: number;
  oosTestBars: number;
}

export interface QuantDataQualityReport {
  score: number;
  validClosedCount: number;
  corruptCount: number;
  unclosedExcludedCount: number;
  nonMonotonicCount: number;
  statusLabel: 'VALID' | 'DEGRADED' | 'INVALID' | 'INSUFFICIENT';
}

export interface QuantSelectionDecisionLog {
  decisionId: string;
  timestamp: number;
  asset: string;
  timeframe: number;
  status: QuantSelectionStatus;
  canSelect: boolean;
  inputHash: string;
  evaluationPeriod: QuantEvaluationPeriod;
  dataQuality: QuantDataQualityReport;
  marketRegime: MarketRegimeResult;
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
    currentQualified: boolean;
    selectionReasonAr: string;
    selectionReasonEn: string;
  } | null;
  evaluatedStrategies: QuantStrategyEvaluation[];
  excludedStrategies: QuantExcludedEntry[];
  summaryReasonAr: string;
  summaryReasonEn: string;
}

export interface QuantSelectorOptions {
  asset?: string;
  timeframe?: number;
  minCandles?: number;
  maxScanBars?: number;
  payoutRatio?: number;
  minTotalSamples?: number;
  minOosSamples?: number;
  minQuantScore?: number;
  persistLog?: boolean;
  scopeId?: string;
  includePythonTrendPro?: boolean;
}

const STRATEGY_CATEGORY_MAP: Record<string, QuantStrategyCategory> = {
  ema_trend: 'TREND',
  sma_crossover: 'TREND',
  ma_alignment: 'TREND',
  macd: 'TREND',
  rsi_momentum: 'TREND',
  adx_trend: 'TREND',
  parabolic_sar: 'TREND',
  supertrend: 'TREND',
  ichimoku_cloud: 'TREND',
  trend_following_pro: 'TREND',
  rsi_reversal: 'MEAN_REVERSION',
  bollinger_bounce: 'MEAN_REVERSION',
  stochastic: 'MEAN_REVERSION',
  cci_strategy: 'MEAN_REVERSION',
  support_resistance: 'MEAN_REVERSION',
  pivot_point: 'MEAN_REVERSION',
  fibonacci: 'MEAN_REVERSION',
  breakout: 'BREAKOUT_VOLATILITY',
  darvas_box: 'BREAKOUT_VOLATILITY',
  atr_volatility: 'BREAKOUT_VOLATILITY',
  volume_flow: 'BREAKOUT_VOLATILITY',
  candlestick_pattern: 'STRUCTURE_PRICE_ACTION',
  price_action: 'STRUCTURE_PRICE_ACTION',
  market_structure: 'STRUCTURE_PRICE_ACTION',
  elliott_wave: 'STRUCTURE_PRICE_ACTION',
  gann_price_time: 'STRUCTURE_PRICE_ACTION',
  multi_confluence: 'COMPOSITE',
};

const CRITERIA_WEIGHTS: Record<string, number> = {
  oosExpectancy: 0.28,
  walkForwardStability: 0.20,
  drawdownControl: 0.18,
  trainToOosGeneralization: 0.12,
  parameterSensitivity: 0.12,
  regimeMatchAndEdge: 0.10,
};

function enrichModuleResult(res: StrategyResult): StrategyResult {
  if (!res.dataValid) {
    return {
      ...res,
      signal: 'WAIT',
      qualified: false,
      normalizedScore: 0,
      score: 0,
    };
  }
  const isActionable = res.signal === 'UP' || res.signal === 'DOWN';
  let conditions: StrategyCondition[] = res.conditions ? [...res.conditions] : [];
  if (conditions.length === 0) {
    conditions = [
      {
        name: `${res.strategyName} primary setup`,
        satisfied: isActionable,
        weight: 60,
        isMandatory: true,
      },
      {
        name: `${res.strategyName} secondary filter`,
        satisfied: isActionable,
        weight: 40,
        isMandatory: false,
      },
    ];
  }
  if (!conditions.some((c) => c.isMandatory === true)) {
    conditions[0] = { ...conditions[0], isMandatory: true };
  }
  const mandatory = conditions.filter((c) => c.isMandatory === true);
  const allMandatoryPassed = mandatory.length > 0 && mandatory.every((c) => c.satisfied);
  const isQualified = isActionable && allMandatoryPassed && res.dataValid;
  const totalWeight = conditions.reduce((s, c) => s + (c.weight || 0), 0) || 100;
  const passedWeight = conditions.filter((c) => c.satisfied).reduce((s, c) => s + (c.weight || 0), 0);
  const normalizedScore = Number(((passedWeight / totalWeight) * 100).toFixed(1));
  return {
    ...res,
    signal: isQualified ? res.signal : 'WAIT',
    qualified: isQualified,
    normalizedScore,
    score: isQualified ? (res.signal === 'UP' ? normalizedScore : -normalizedScore) : 0,
  };
}

function evaluateAll26Modules(candles: Candle[]): StrategyResult[] {
  const raw: StrategyResult[] = [
    EmaTrendStrategy.evaluate(candles, { enabled: true, fastPeriod: 9, slowPeriod: 21, filterPeriod: 50, weight: 1.0 }),
    RsiMomentumStrategy.evaluate(candles, { enabled: true, period: 14, overbought: 70, oversold: 30, weight: 1.0 }),
    MacdStrategy.evaluate(candles, { enabled: true, fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, weight: 1.0 }),
    BollingerBounceStrategy.evaluate(candles, { enabled: true, period: 20, stdDev: 2, weight: 1.0 }),
    CandlestickPatternStrategy.evaluate(candles, { enabled: true, minPatternStrength: 2, requireTrendAlignment: false, weight: 1.0 }),
    SupportResistanceStrategy.evaluate(candles, { enabled: true, lookback: 40, clusterTolerancePercent: 0.08, weight: 1.0 }),
    BreakoutStrategy.evaluate(candles, { enabled: true, lookback: 20, atrFilterMultiplier: 1.1, weight: 1.0 }),
    MarketStructureStrategy.evaluate(candles, { enabled: true, swingLookback: 2, weight: 1.0 }),
    MultiConfluenceStrategy.evaluate(candles, { enabled: true, weight: 1.0 }),
    SmaCrossoverStrategy.evaluate(candles),
    MaAlignmentStrategy.evaluate(candles),
    RsiReversalStrategy.evaluate(candles),
    StochasticStrategy.evaluate(candles),
    CciStrategy.evaluate(candles),
    AdxTrendStrategy.evaluate(candles),
    ParabolicSarStrategy.evaluate(candles),
    IchimokuStrategy.evaluate(candles),
    PivotPointStrategy.evaluate(candles),
    FibonacciRetracementStrategy.evaluate(candles),
    PriceActionStrategy.evaluate(candles),
    AtrVolatilityStrategy.evaluate(candles),
    SuperTrendStrategy.evaluate(candles),
    VolumeFlowStrategy.evaluate(candles),
    GannPriceTimeStrategy.evaluate(candles),
    ElliottWaveStrategy.evaluate(candles),
    DarvasBoxStrategy.evaluate(candles),
  ];
  return raw.map(enrichModuleResult);
}

function getCategoryAffinityForRegime(category: QuantStrategyCategory, regime: MarketRegime): number {
  switch (regime) {
    case 'TRENDING_UP':
    case 'TRENDING_DOWN':
      if (category === 'TREND') return 92;
      if (category === 'BREAKOUT_VOLATILITY') return 78;
      if (category === 'COMPOSITE') return 76;
      if (category === 'STRUCTURE_PRICE_ACTION') return 68;
      return 38; // MEAN_REVERSION fights clean trends
    case 'RANGING':
      if (category === 'MEAN_REVERSION') return 92;
      if (category === 'STRUCTURE_PRICE_ACTION') return 74;
      if (category === 'COMPOSITE') return 68;
      if (category === 'BREAKOUT_VOLATILITY') return 50;
      return 35; // TREND suffers whipsaws in ranging chop
    case 'HIGH_VOLATILITY':
      if (category === 'BREAKOUT_VOLATILITY') return 88;
      if (category === 'STRUCTURE_PRICE_ACTION') return 72;
      if (category === 'TREND') return 68;
      if (category === 'COMPOSITE') return 65;
      return 48;
    case 'LOW_VOLATILITY':
      if (category === 'BREAKOUT_VOLATILITY') return 84;
      if (category === 'MEAN_REVERSION') return 80;
      if (category === 'STRUCTURE_PRICE_ACTION') return 70;
      if (category === 'COMPOSITE') return 62;
      return 42;
    case 'UNCERTAIN':
    default:
      if (category === 'COMPOSITE') return 74;
      if (category === 'STRUCTURE_PRICE_ACTION') return 62;
      if (category === 'MEAN_REVERSION') return 55;
      if (category === 'BREAKOUT_VOLATILITY') return 52;
      return 48;
  }
}

interface TradeSample {
  barIdx: number;
  segment: 'TRAIN' | 'VAL' | 'OOS';
  foldIdx: number;
  regimeAtBar: MarketRegime;
  direction: 'UP' | 'DOWN';
  score: number;
  pnl1: number; // +payoutRatio | -1 | 0
  pnl2: number;
  pnl3: number;
  outcome: 'WIN' | 'LOSS' | 'DRAW';
}

function resolveLogFilePath(scopeId?: string): string {
  if (!scopeId) {
    return path.resolve(process.cwd(), '.data', 'quant_selection_logs.json');
  }
  const safeScope = scopeId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.resolve(process.cwd(), '.data', 'users', safeScope, 'quant_selection_logs.json');
}

function appendPersistedDecisionLog(record: QuantSelectionDecisionLog, scopeId?: string) {
  try {
    const filePath = resolveLogFilePath(scopeId);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    let existing: QuantSelectionDecisionLog[] = [];
    if (fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (Array.isArray(parsed)) existing = parsed;
      } catch {}
    }
    const updated = [record, ...existing.filter((x) => x.decisionId !== record.decisionId)].slice(0, 120);
    fs.writeFileSync(filePath, JSON.stringify(updated, null, 2));
  } catch (err) {
    console.warn('[QuantStrategySelector] Failed to persist decision log:', err);
  }
}

export class QuantStrategySelector {
  private static inMemoryCache = new Map<string, QuantSelectionDecisionLog>();

  public static getDecisionLogs(scopeId?: string, limit: number = 30): QuantSelectionDecisionLog[] {
    try {
      const filePath = resolveLogFilePath(scopeId);
      if (!fs.existsSync(filePath)) return [];
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return Array.isArray(parsed) ? parsed.slice(0, limit) : [];
    } catch {
      return [];
    }
  }

  public static clearDecisionLogs(scopeId?: string) {
    try {
      const filePath = resolveLogFilePath(scopeId);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {}
  }

  private static validateAndSanitizeCandles(rawCandles: Candle[]): {
    validClosed: Candle[];
    quality: QuantDataQualityReport;
  } {
    let corruptCount = 0;
    let unclosedExcludedCount = 0;
    let nonMonotonicCount = 0;
    const validClosed: Candle[] = [];
    let lastTime = -Infinity;

    for (const c of rawCandles || []) {
      if (!c) {
        corruptCount++;
        continue;
      }
      if (c.isClosed === false) {
        unclosedExcludedCount++;
        continue;
      }
      const validNumbers =
        Number.isFinite(c.time) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close);
      const validOhlc =
        validNumbers &&
        c.open > 0 &&
        c.high > 0 &&
        c.low > 0 &&
        c.close > 0 &&
        c.high >= Math.max(c.open, c.close) - 1e-8 &&
        c.low <= Math.min(c.open, c.close) + 1e-8 &&
        c.high >= c.low - 1e-8;
      if (!validOhlc) {
        corruptCount++;
        continue;
      }
      if (c.time <= lastTime) {
        nonMonotonicCount++;
        continue;
      }
      lastTime = c.time;
      validClosed.push(c);
    }

    const totalRaw = Math.max(1, (rawCandles || []).length);
    const penalty = corruptCount * 25 + nonMonotonicCount * 15;
    const rawScore = Math.max(0, Math.min(100, Math.round((validClosed.length / totalRaw) * 100) - penalty));
    const statusLabel: QuantDataQualityReport['statusLabel'] =
      corruptCount > 0 || nonMonotonicCount > 0
        ? corruptCount >= 3
          ? 'INVALID'
          : 'DEGRADED'
        : validClosed.length < 20
        ? 'INSUFFICIENT'
        : 'VALID';

    return {
      validClosed,
      quality: {
        score: rawScore,
        validClosedCount: validClosed.length,
        corruptCount,
        unclosedExcludedCount,
        nonMonotonicCount,
        statusLabel,
      },
    };
  }

  private static computeStatsForSamples(
    samples: TradeSample[],
    payoutRatio: number,
    pnlField: 'pnl1' | 'pnl2' | 'pnl3' = 'pnl1'
  ): {
    trades: number;
    wins: number;
    losses: number;
    draws: number;
    winRate: number;
    expectancyR: number;
    profitFactor: number;
  } {
    let wins = 0;
    let losses = 0;
    let draws = 0;
    let grossWin = 0;
    let grossLoss = 0;
    let netR = 0;

    for (const s of samples) {
      const r = s[pnlField];
      if (r > 0) {
        wins++;
        grossWin += r;
      } else if (r < 0) {
        losses++;
        grossLoss += Math.abs(r);
      } else {
        draws++;
      }
      netR += r;
    }

    const decided = wins + losses;
    const winRate = decided > 0 ? Number(((wins / decided) * 100).toFixed(2)) : 0;
    const expectancyR = decided > 0 ? Number((netR / decided).toFixed(4)) : 0;
    const profitFactor =
      grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(3)) : grossWin > 0 ? Number((grossWin * payoutRatio + 2).toFixed(3)) : 0;

    return {
      trades: samples.length,
      wins,
      losses,
      draws,
      winRate,
      expectancyR,
      profitFactor,
    };
  }

  /**
   * Synchronous Zero-Lookahead Walk-Forward Quantitative Selection Engine across all 26 strategies.
   * Explicitly records `trend_following_pro` status as well (evaluated via `selectBestStrategyAsync`).
   */
  public static selectBestStrategy(
    rawCandles: Candle[],
    options: QuantSelectorOptions = {}
  ): QuantSelectionDecisionLog {
    const asset = options.asset || rawCandles[0]?.asset || 'EURUSD_otc';
    const timeframe = Number(options.timeframe || rawCandles[0]?.timeframe || 60);
    const minCandles = options.minCandles ?? 120;
    const maxScanBars = options.maxScanBars ?? 220;
    const payoutRatio = options.payoutRatio ?? 0.85;
    const minTotalSamples = options.minTotalSamples ?? 8;
    const minOosSamples = options.minOosSamples ?? 3;
    const minQuantScore = options.minQuantScore ?? 55;

    const { validClosed, quality } = this.validateAndSanitizeCandles(rawCandles);
    const workingCandles = validClosed.slice(-maxScanBars);
    const inputHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify(
          workingCandles.map((c) => [c.time, c.open, c.high, c.low, c.close])
        )
      )
      .digest('hex')
      .slice(0, 16);

    const cacheKey = `${options.scopeId || 'default'}:${asset}:${timeframe}:${inputHash}:${minCandles}:${minTotalSamples}:${minOosSamples}`;
    const cached = this.inMemoryCache.get(cacheKey);
    if (cached && !options.persistLog) {
      return cached;
    }

    const liveRegime = MarketRegimeEngine.detect(workingCandles);

    // Gate 1: Reject corrupt / non-monotonic / insufficient candle series
    if (quality.corruptCount > 0 || quality.nonMonotonicCount > 0 || validClosed.length < minCandles) {
      const reasonEn =
        quality.corruptCount > 0 || quality.nonMonotonicCount > 0
          ? `INSUFFICIENT DATA: Market data integrity failed (${quality.corruptCount} corrupt OHLC, ${quality.nonMonotonicCount} non-monotonic timestamps).`
          : `INSUFFICIENT DATA: Walk-Forward evaluation requires >= ${minCandles} valid closed candles (available: ${validClosed.length}).`;
      const reasonAr =
        quality.corruptCount > 0 || quality.nonMonotonicCount > 0
          ? `INSUFFICIENT DATA: فشل فحص سلامة البيانات (${quality.corruptCount} شمعة تالفة، ${quality.nonMonotonicCount} طابع زمني غير متسلسل).`
          : `INSUFFICIENT DATA: التقييم الكمي Walk-Forward يتطلب على الأقل ${minCandles} شمعة مغلقة صالحة (المتاح: ${validClosed.length}).`;

      const log: QuantSelectionDecisionLog = {
        decisionId: `qsel_${Date.now()}_${inputHash.slice(0, 8)}`,
        timestamp: Date.now(),
        asset,
        timeframe,
        status: 'INSUFFICIENT DATA',
        canSelect: false,
        inputHash,
        evaluationPeriod: {
          startTime: workingCandles[0]?.time ?? 0,
          endTime: workingCandles[workingCandles.length - 1]?.time ?? 0,
          totalInputCandles: rawCandles?.length ?? 0,
          validClosedCandles: validClosed.length,
          warmupBars: 0,
          evaluableBars: 0,
          trainBars: 0,
          validationBars: 0,
          oosTestBars: 0,
        },
        dataQuality: quality,
        marketRegime: liveRegime,
        criteriaWeights: CRITERIA_WEIGHTS,
        selectedStrategy: null,
        evaluatedStrategies: [],
        excludedStrategies: [],
        summaryReasonAr: reasonAr,
        summaryReasonEn: reasonEn,
      };
      this.inMemoryCache.set(cacheKey, log);
      if (options.persistLog) appendPersistedDecisionLog(log, options.scopeId);
      return log;
    }

    // Strict chronological split: Warmup -> Train (50%) -> Validation (25%) -> Test OOS (25%)
    const n = workingCandles.length;
    const warmupBars = Math.min(45, Math.max(30, Math.floor(n * 0.25)));
    const firstEvalIdx = warmupBars;
    const lastEvalIdx = n - 2; // bar t settles strictly against bar t+1 close (zero lookahead!)
    const evaluableBars = Math.max(0, lastEvalIdx - firstEvalIdx + 1);

    const trainBars = Math.floor(evaluableBars * 0.50);
    const valBars = Math.floor(evaluableBars * 0.25);
    const oosTestBars = evaluableBars - trainBars - valBars;

    const trainEndIdx = firstEvalIdx + trainBars - 1;
    const valEndIdx = trainEndIdx + valBars;

    // Accumulate causal walk-forward evaluations
    const tradesByStrategy = new Map<string, TradeSample[]>();
    const metaByStrategy = new Map<string, { name: string; validCount: number }>();
    const currentSnapshotMap = new Map<string, StrategyResult>();

    for (let t = firstEvalIdx; t <= n - 1; t++) {
      // Strictly causal slice: ONLY candles [0 .. t] visible at step t
      const prefix = workingCandles.slice(0, t + 1);
      const regimeAtT = MarketRegimeEngine.detect(prefix).regime;
      const stratsAtT = evaluateAll26Modules(prefix);

      if (t === n - 1) {
        // Latest live closed candle (used ONLY for live signal emission after selection, NOT inside OOS outcome scoring)
        for (const s of stratsAtT) {
          currentSnapshotMap.set(s.strategyId, s);
          const meta = metaByStrategy.get(s.strategyId) || { name: s.strategyName, validCount: 0 };
          if (s.dataValid) meta.validCount++;
          metaByStrategy.set(s.strategyId, meta);
        }
        continue;
      }

      const segment: 'TRAIN' | 'VAL' | 'OOS' =
        t <= trainEndIdx ? 'TRAIN' : t <= valEndIdx ? 'VAL' : 'OOS';
      const relPos = t - firstEvalIdx;
      const foldIdx = Math.min(2, Math.floor((relPos * 3) / Math.max(1, evaluableBars)));

      const entryClose = workingCandles[t].close;
      const exitClose1 = workingCandles[t + 1].close;
      const exitClose2 = t + 2 < n ? workingCandles[t + 2].close : workingCandles[t + 1].close;
      const exitClose3 = t + 3 < n ? workingCandles[t + 3].close : exitClose2;

      for (const s of stratsAtT) {
        const meta = metaByStrategy.get(s.strategyId) || { name: s.strategyName, validCount: 0 };
        if (s.dataValid) meta.validCount++;
        metaByStrategy.set(s.strategyId, meta);

        if (!s.dataValid || !s.qualified || (s.signal !== 'UP' && s.signal !== 'DOWN')) {
          continue;
        }

        const dir = s.signal;
        const scorePnl = (exitClose: number): number => {
          if (exitClose === entryClose) return 0;
          const won = dir === 'UP' ? exitClose > entryClose : exitClose < entryClose;
          return won ? payoutRatio : -1.0;
        };

        const pnl1 = scorePnl(exitClose1);
        const outcome: 'WIN' | 'LOSS' | 'DRAW' = pnl1 > 0 ? 'WIN' : pnl1 < 0 ? 'LOSS' : 'DRAW';

        const list = tradesByStrategy.get(s.strategyId) || [];
        list.push({
          barIdx: t,
          segment,
          foldIdx,
          regimeAtBar: regimeAtT,
          direction: dir,
          score: s.normalizedScore ?? 50,
          pnl1,
          pnl2: scorePnl(exitClose2),
          pnl3: scorePnl(exitClose3),
          outcome,
        });
        tradesByStrategy.set(s.strategyId, list);
      }
    }

    const totalStepsChecked = evaluableBars + 1;
    const evaluatedStrategies: QuantStrategyEvaluation[] = [];
    const excludedStrategies: QuantExcludedEntry[] = [];

    for (const [strategyId, meta] of metaByStrategy.entries()) {
      const category = STRATEGY_CATEGORY_MAP[strategyId] || 'COMPOSITE';
      const allSamples = tradesByStrategy.get(strategyId) || [];
      const trainSamples = allSamples.filter((x) => x.segment === 'TRAIN');
      const valSamples = allSamples.filter((x) => x.segment === 'VAL');
      const oosSamples = allSamples.filter((x) => x.segment === 'OOS');
      const regimeSamples = allSamples.filter((x) => x.regimeAtBar === liveRegime.regime);

      const validBarRatio = Number((meta.validCount / Math.max(1, totalStepsChecked)).toFixed(3));
      const dataQualityScore = Math.round(validBarRatio * 100);

      const totalStats = this.computeStatsForSamples(allSamples, payoutRatio, 'pnl1');
      const trainStats = this.computeStatsForSamples(trainSamples, payoutRatio, 'pnl1');
      const valStats = this.computeStatsForSamples(valSamples, payoutRatio, 'pnl1');
      const oosStats = this.computeStatsForSamples(oosSamples, payoutRatio, 'pnl1');
      const regimeStats = this.computeStatsForSamples(regimeSamples, payoutRatio, 'pnl1');

      // 3-fold Walk-Forward stability analysis
      const foldMetrics: QuantFoldMetric[] = [0, 1, 2].map((fIdx) => {
        const fSamples = allSamples.filter((s) => s.foldIdx === fIdx);
        const fStats = this.computeStatsForSamples(fSamples, payoutRatio, 'pnl1');
        return {
          foldIndex: fIdx + 1,
          trades: fStats.trades,
          winRate: fStats.winRate,
          expectancyR: fStats.expectancyR,
        };
      });

      const activeFolds = foldMetrics.filter((f) => f.trades >= 2);
      let stabilityScore = 0;
      if (activeFolds.length >= 2) {
        const meanExp = activeFolds.reduce((a, b) => a + b.expectancyR, 0) / activeFolds.length;
        const variance =
          activeFolds.reduce((a, b) => a + Math.pow(b.expectancyR - meanExp, 2), 0) / activeFolds.length;
        const stdExp = Math.sqrt(variance);
        const positiveFoldRatio = activeFolds.filter((f) => f.expectancyR > 0).length / activeFolds.length;

        // Burst-concentration anti-luck guard: check if >=75% of positive profit came from <= 4 consecutive bars
        let burstPenalty = 0;
        const totalPositiveProfit = allSamples.reduce((a, s) => a + (s.pnl1 > 0 ? s.pnl1 : 0), 0);
        if (allSamples.length >= 8 && totalPositiveProfit > 0) {
          let maxWindowProfit = 0;
          for (let i = 0; i < allSamples.length; i++) {
            const winProfit = allSamples
              .slice(i, i + 3)
              .reduce((a, s) => a + (s.pnl1 > 0 ? s.pnl1 : 0), 0);
            if (winProfit > maxWindowProfit) maxWindowProfit = winProfit;
          }
          if (maxWindowProfit / totalPositiveProfit >= 0.75) {
            burstPenalty = 25;
          }
        }

        const consistencyComponent = Math.max(0, 100 - stdExp * 130);
        stabilityScore = Math.max(
          0,
          Math.min(100, Math.round(positiveFoldRatio * 60 + consistencyComponent * 0.40 - burstPenalty))
        );
      }

      // Drawdown analysis across chronological equity curve
      let equity = 0;
      let peak = 0;
      let maxDrawdownR = 0;
      let streak = 0;
      let maxConsecutiveLosses = 0;
      for (const s of allSamples) {
        equity += s.pnl1;
        if (equity > peak) peak = equity;
        const dd = peak - equity;
        if (dd > maxDrawdownR) maxDrawdownR = dd;
        if (s.outcome === 'LOSS') {
          streak++;
          if (streak > maxConsecutiveLosses) maxConsecutiveLosses = streak;
        } else if (s.outcome === 'WIN') {
          streak = 0;
        }
      }
      maxDrawdownR = Number(maxDrawdownR.toFixed(2));
      const drawdownScore = Math.max(0, Math.min(100, Math.round(100 - maxDrawdownR * 14 - maxConsecutiveLosses * 5)));

      // Validation-window sensitivity check (confidence threshold shift + horizon shift 1/2/3 bars)
      let sensitivityScore = 0;
      let sensitivityFragile = true;
      if (valSamples.length >= 2) {
        const expH1 = valStats.expectancyR;
        const expH2 = this.computeStatsForSamples(valSamples, payoutRatio, 'pnl2').expectancyR;
        const expH3 = this.computeStatsForSamples(valSamples, payoutRatio, 'pnl3').expectancyR;
        const strictSamples = valSamples.filter((s) => s.score >= 70);
        const relaxedSamples = valSamples.filter((s) => s.score >= 50);
        const expStrict = strictSamples.length >= 2 ? this.computeStatsForSamples(strictSamples, payoutRatio, 'pnl1').expectancyR : expH1;
        const expRelaxed = relaxedSamples.length >= 2 ? this.computeStatsForSamples(relaxedSamples, payoutRatio, 'pnl1').expectancyR : expH1;

        const perturbations = [expH1, expH2, expH3, expStrict, expRelaxed];
        const minPerturb = Math.min(...perturbations);
        const maxPerturb = Math.max(...perturbations);
        const spread = maxPerturb - minPerturb;
        const positivePerturbs = perturbations.filter((v) => v > -0.05).length / perturbations.length;

        sensitivityScore = Math.max(0, Math.min(100, Math.round(positivePerturbs * 65 + Math.max(0, 35 - spread * 35))));
        sensitivityFragile = sensitivityScore < 40 || (expH1 > 0.15 && expH2 < -0.25 && expH3 < -0.25);
      }

      // Train-to-OOS generalization gap
      const trainOosGapPct = Number((trainStats.winRate - oosStats.winRate).toFixed(2));
      const generalizationScore =
        trainStats.trades >= 3 && oosStats.trades >= minOosSamples
          ? Math.max(0, Math.min(100, Math.round(100 - Math.max(0, trainOosGapPct) * 2.2)))
          : 0;

      // Current-Regime affinity + historical regime performance
      const affinity = getCategoryAffinityForRegime(category, liveRegime.regime);
      const regimeHistScore =
        regimeStats.trades >= 3
          ? Math.max(0, Math.min(100, Math.round(50 + regimeStats.expectancyR * 65)))
          : affinity;
      const regimeMatchScore =
        regimeStats.trades >= 3
          ? Math.round(regimeHistScore * 0.70 + affinity * 0.30)
          : affinity;

      // OOS Expectancy score (scaled symmetrically around break-even 0.0 -> 40, +0.85 -> 100)
      const oosExpectancyScore = Math.max(0, Math.min(100, Math.round(45 + oosStats.expectancyR * 65)));

      const quantScore = Number(
        (
          oosExpectancyScore * CRITERIA_WEIGHTS.oosExpectancy +
          stabilityScore * CRITERIA_WEIGHTS.walkForwardStability +
          drawdownScore * CRITERIA_WEIGHTS.drawdownControl +
          generalizationScore * CRITERIA_WEIGHTS.trainToOosGeneralization +
          sensitivityScore * CRITERIA_WEIGHTS.parameterSensitivity +
          regimeMatchScore * CRITERIA_WEIGHTS.regimeMatchAndEdge
        ).toFixed(2)
      );

      // Strict deterministic exclusion rules
      let exclusionCode: string | null = null;
      let exclusionReasonAr: string | null = null;
      let exclusionReasonEn: string | null = null;

      if (validBarRatio < 0.75) {
        exclusionCode = 'INSUFFICIENT_VALID_HISTORY';
        exclusionReasonAr = `تغطية بيانات التاريخ الصالحة غير كافية (${Math.round(validBarRatio * 100)}% < 75%)`;
        exclusionReasonEn = `Insufficient valid bar coverage (${Math.round(validBarRatio * 100)}% < 75%)`;
      } else if (totalStats.trades < minTotalSamples || oosStats.trades < minOosSamples) {
        exclusionCode = 'INSUFFICIENT_SAMPLES';
        exclusionReasonAr = `عدد العينات التاريخية غير كافٍ (الإجمالي ${totalStats.trades}/${minTotalSamples}، خارج العينة OOS ${oosStats.trades}/${minOosSamples})`;
        exclusionReasonEn = `Insufficient historical samples (Total ${totalStats.trades}/${minTotalSamples}, OOS ${oosStats.trades}/${minOosSamples})`;
      } else if (oosStats.expectancyR <= 0.01) {
        exclusionCode = 'NEGATIVE_OOS_EXPECTANCY';
        exclusionReasonAr = `عائد متوقع سلبي أو دون التعادل خارج العينة OOS (${oosStats.expectancyR}R بنسبة نجاح ${oosStats.winRate}%)`;
        exclusionReasonEn = `Non-positive OOS expectancy (${oosStats.expectancyR}R at ${oosStats.winRate}% win rate)`;
      } else if (trainStats.trades >= 4 && trainOosGapPct > 25 && trainStats.winRate >= 65) {
        exclusionCode = 'OVERFIT_TRAIN_TO_OOS_COLLAPSE';
        exclusionReasonAr = `تدهور حاد بين التدريب والاختبار OOS (هبوط ${trainOosGapPct}% — شبهة إفراط في التكيّف)`;
        exclusionReasonEn = `Severe Train-to-OOS decay (${trainOosGapPct}% drop — overfitting risk)`;
      } else if (maxDrawdownR > 6.0 || maxConsecutiveLosses >= 6) {
        exclusionCode = 'EXCESSIVE_DRAWDOWN';
        exclusionReasonAr = `تراجع تاريخي مفرط (${maxDrawdownR}R، ${maxConsecutiveLosses} خسائر متتالية)`;
        exclusionReasonEn = `Excessive drawdown (${maxDrawdownR}R, ${maxConsecutiveLosses} consecutive losses)`;
      } else if (stabilityScore < 35) {
        exclusionCode = 'UNSTABLE_CROSS_PERIOD';
        exclusionReasonAr = `أداء غير مستقر عبر الفترات الزمنية (درجة الثبات ${stabilityScore}/100)`;
        exclusionReasonEn = `Unstable cross-period walk-forward performance (stability ${stabilityScore}/100)`;
      } else if (sensitivityFragile) {
        exclusionCode = 'PARAMETER_SENSITIVE_FRAGILE';
        exclusionReasonAr = `حساسية عالية لتغير الإعدادات/الأفق الزمني (درجة الصلابة ${sensitivityScore}/100)`;
        exclusionReasonEn = `Fragile under threshold/horizon perturbation (sensitivity ${sensitivityScore}/100)`;
      } else if (regimeStats.trades >= 4 && regimeStats.expectancyR < -0.25) {
        exclusionCode = 'POOR_CURRENT_REGIME_FIT';
        exclusionReasonAr = `سجل ضعيف تاريخياً في حالة السوق الحالية ${liveRegime.labelAr} (${regimeStats.expectancyR}R)`;
        exclusionReasonEn = `Negative historical performance in current regime ${liveRegime.regime} (${regimeStats.expectancyR}R)`;
      } else if (quantScore < minQuantScore) {
        exclusionCode = 'BELOW_MIN_QUANT_THRESHOLD';
        exclusionReasonAr = `الدرجة الكمية الإجمالية (${quantScore}) دون الحد الموثوق (${minQuantScore})`;
        exclusionReasonEn = `Composite QuantScore (${quantScore}) below reliability threshold (${minQuantScore})`;
      }

      const eligible = exclusionCode === null;
      const liveSnap = currentSnapshotMap.get(strategyId);

      const evaluation: QuantStrategyEvaluation = {
        strategyId,
        strategyName: meta.name,
        category,
        dataQualityScore,
        validBarRatio,
        sampleStats: {
          totalTrades: totalStats.trades,
          wins: totalStats.wins,
          losses: totalStats.losses,
          draws: totalStats.draws,
          trainTrades: trainStats.trades,
          valTrades: valStats.trades,
          oosTrades: oosStats.trades,
          regimeMatchedTrades: regimeStats.trades,
        },
        trainWinRate: trainStats.winRate,
        trainExpectancyR: trainStats.expectancyR,
        valWinRate: valStats.winRate,
        valExpectancyR: valStats.expectancyR,
        oosWinRate: oosStats.winRate,
        oosExpectancyR: oosStats.expectancyR,
        oosProfitFactor: oosStats.profitFactor,
        trainOosGapPct,
        stabilityScore,
        foldMetrics,
        maxDrawdownR,
        maxConsecutiveLosses,
        drawdownScore,
        sensitivityScore,
        sensitivityFragile,
        regimeMatchScore,
        regimeWinRate: regimeStats.trades >= 2 ? regimeStats.winRate : null,
        regimeExpectancyR: regimeStats.trades >= 2 ? regimeStats.expectancyR : null,
        quantScore,
        eligible,
        exclusionCode,
        exclusionReasonAr,
        exclusionReasonEn,
        currentCandleSignal: liveSnap?.qualified && (liveSnap.signal === 'UP' || liveSnap.signal === 'DOWN') ? liveSnap.signal : 'WAIT',
        currentCandleQualified: Boolean(liveSnap?.qualified),
        currentCandleScore: liveSnap?.normalizedScore ?? 0,
      };

      evaluatedStrategies.push(evaluation);
      if (!eligible && exclusionCode && exclusionReasonAr && exclusionReasonEn) {
        excludedStrategies.push({
          strategyId,
          strategyName: meta.name,
          reasonCode: exclusionCode,
          reasonAr: exclusionReasonAr,
          reasonEn: exclusionReasonEn,
        });
      }
    }

    // Explicitly include Python `trend_following_pro` accounting in synchronous evaluations when not run asynchronously
    if (!options.includePythonTrendPro) {
      excludedStrategies.push({
        strategyId: 'trend_following_pro',
        strategyName: 'TREND FOLLOWING PRO (Python)',
        reasonCode: validClosed.length < 210 ? 'INSUFFICIENT_BARS_FOR_EMA200_210' : 'PYTHON_ASYNC_BRIDGE_REQUIRED',
        reasonAr:
          validClosed.length < 210
            ? `مستبعد في الفحص المتزامن: يتطلب >= 210 شمعة مغلقة لحساب EMA 200 (المتاح ${validClosed.length})`
            : 'يتطلب التقييم غير المتزامن عبر جسر Python (استخدم وضع التقييم الكامل Async لتضمينه)',
        reasonEn:
          validClosed.length < 210
            ? `Requires >= 210 closed bars for EMA 200 (available ${validClosed.length})`
            : 'Requires async Python worker backtest invocation (included via selectBestStrategyAsync)',
      });
    }

    // Rank strictly by multi-factor quantScore -> oosExpectancyR -> lower maxDrawdownR -> stabilityScore -> canonical ID
    evaluatedStrategies.sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      if (b.quantScore !== a.quantScore) return b.quantScore - a.quantScore;
      if (b.oosExpectancyR !== a.oosExpectancyR) return b.oosExpectancyR - a.oosExpectancyR;
      if (a.maxDrawdownR !== b.maxDrawdownR) return a.maxDrawdownR - b.maxDrawdownR;
      if (b.stabilityScore !== a.stabilityScore) return b.stabilityScore - a.stabilityScore;
      return a.strategyId.localeCompare(b.strategyId);
    });

    const eligibleList = evaluatedStrategies.filter((s) => s.eligible);

    if (eligibleList.length === 0) {
      const log: QuantSelectionDecisionLog = {
        decisionId: `qsel_${Date.now()}_${inputHash.slice(0, 8)}`,
        timestamp: Date.now(),
        asset,
        timeframe,
        status: 'NO RELIABLE STRATEGY',
        canSelect: false,
        inputHash,
        evaluationPeriod: {
          startTime: workingCandles[0].time,
          endTime: workingCandles[n - 1].time,
          totalInputCandles: rawCandles.length,
          validClosedCandles: validClosed.length,
          warmupBars,
          evaluableBars,
          trainBars,
          validationBars: valBars,
          oosTestBars,
        },
        dataQuality: quality,
        marketRegime: liveRegime,
        criteriaWeights: CRITERIA_WEIGHTS,
        selectedStrategy: null,
        evaluatedStrategies,
        excludedStrategies,
        summaryReasonAr: `NO RELIABLE STRATEGY: تم فحص ${evaluatedStrategies.length} استراتيجية عبر Walk-Forward في حالة السوق (${liveRegime.labelAr}) ولم تجتز أي استراتيجية شروط الكفاءة والاستقرار وعينة OOS.`,
        summaryReasonEn: `NO RELIABLE STRATEGY: Evaluated ${evaluatedStrategies.length} strategies via Walk-Forward under ${liveRegime.regime}; none satisfied minimum OOS expectancy, stability, drawdown, and sample thresholds.`,
      };
      this.inMemoryCache.set(cacheKey, log);
      if (options.persistLog) appendPersistedDecisionLog(log, options.scopeId);
      return log;
    }

    const winner = eligibleList[0];
    const selectionReasonAr = `تم اختيار ${winner.strategyName} كمياً بدرجة ${winner.quantScore}/100 في حالة السوق (${liveRegime.labelAr})؛ العائد المتوقع OOS = +${winner.oosExpectancyR}R، نسبة نجاح OOS = ${winner.oosWinRate}% (${winner.sampleStats.oosTrades} عينة)، ثبات الفترات = ${winner.stabilityScore}/100، أقصى تراجع = ${winner.maxDrawdownR}R.`;
    const selectionReasonEn = `Quantitatively selected ${winner.strategyName} (${winner.quantScore}/100) for ${liveRegime.regime}; OOS Expectancy = +${winner.oosExpectancyR}R, OOS WinRate = ${winner.oosWinRate}% (${winner.sampleStats.oosTrades} OOS samples), Fold Stability = ${winner.stabilityScore}/100, MaxDD = ${winner.maxDrawdownR}R.`;

    const log: QuantSelectionDecisionLog = {
      decisionId: `qsel_${Date.now()}_${inputHash.slice(0, 8)}`,
      timestamp: Date.now(),
      asset,
      timeframe,
      status: 'SELECTED',
      canSelect: true,
      inputHash,
      evaluationPeriod: {
        startTime: workingCandles[0].time,
        endTime: workingCandles[n - 1].time,
        totalInputCandles: rawCandles.length,
        validClosedCandles: validClosed.length,
        warmupBars,
        evaluableBars,
        trainBars,
        validationBars: valBars,
        oosTestBars,
      },
      dataQuality: quality,
      marketRegime: liveRegime,
      criteriaWeights: CRITERIA_WEIGHTS,
      selectedStrategy: {
        strategyId: winner.strategyId,
        strategyName: winner.strategyName,
        quantScore: winner.quantScore,
        oosWinRate: winner.oosWinRate,
        oosExpectancyR: winner.oosExpectancyR,
        stabilityScore: winner.stabilityScore,
        maxDrawdownR: winner.maxDrawdownR,
        sensitivityScore: winner.sensitivityScore,
        regimeMatchScore: winner.regimeMatchScore,
        currentSignal: winner.currentCandleSignal,
        currentQualified: winner.currentCandleQualified,
        selectionReasonAr,
        selectionReasonEn,
      },
      evaluatedStrategies,
      excludedStrategies,
      summaryReasonAr: selectionReasonAr,
      summaryReasonEn: selectionReasonEn,
    };

    this.inMemoryCache.set(cacheKey, log);
    if (options.persistLog) appendPersistedDecisionLog(log, options.scopeId);
    return log;
  }

  /**
   * Extended selection that also runs Python `trend_following_pro` chronological backtest when >= 210 bars exist.
   */
  public static selectBestStrategyWithPython(
    rawCandles: Candle[],
    options: QuantSelectorOptions = {}
  ): QuantSelectionDecisionLog {
    const base = this.selectBestStrategy(rawCandles, { ...options, includePythonTrendPro: true, persistLog: false });
    if (base.status === 'INSUFFICIENT DATA') {
      if (options.persistLog) appendPersistedDecisionLog(base, options.scopeId);
      return base;
    }

    const { validClosed } = this.validateAndSanitizeCandles(rawCandles);
    if (validClosed.length < 210) {
      base.excludedStrategies.push({
        strategyId: 'trend_following_pro',
        strategyName: 'TREND FOLLOWING PRO (Python)',
        reasonCode: 'INSUFFICIENT_BARS_FOR_EMA200_210',
        reasonAr: `مستبعد: يتطلب >= 210 شمعة مغلقة لحساب EMA 200 (المتاح ${validClosed.length})`,
        reasonEn: `Excluded: requires >= 210 closed bars for EMA 200 (available ${validClosed.length})`,
      });
      if (options.persistLog) appendPersistedDecisionLog(base, options.scopeId);
      return base;
    }

    try {
      const pyProc = spawnSync('python3', ['-m', 'python.trend_following_pro.worker'], {
        cwd: process.cwd(),
        input: JSON.stringify({
          command: 'backtest',
          asset: base.asset,
          timeframe: base.timeframe,
          candles: validClosed,
        }),
        encoding: 'utf8',
        timeout: 12000,
      });

      if (pyProc.status === 0 && pyProc.stdout) {
        const pyRes = JSON.parse(pyProc.stdout.trim());
        const bt = pyRes?.backtest || pyRes;
        const trades: any[] = Array.isArray(bt?.trades) ? bt.trades : [];
        const totalT = Number(bt?.totalTrades ?? trades.length ?? 0);
        const minTotal = options.minTotalSamples ?? 8;
        const minOos = options.minOosSamples ?? 3;
        const payout = options.payoutRatio ?? 0.85;

        if (totalT < minTotal) {
          base.excludedStrategies.push({
            strategyId: 'trend_following_pro',
            strategyName: 'TREND FOLLOWING PRO (Python)',
            reasonCode: 'INSUFFICIENT_SAMPLES',
            reasonAr: `عدد صفقات TREND FOLLOWING PRO غير كافٍ (${totalT}/${minTotal})`,
            reasonEn: `Insufficient Python TREND FOLLOWING PRO samples (${totalT}/${minTotal})`,
          });
        } else {
          const splitIdx = Math.floor(trades.length * 0.7);
          const trainT = trades.slice(0, splitIdx);
          const oosT = trades.slice(splitIdx);
          const calcRates = (arr: any[]) => {
            const w = arr.filter((t) => String(t.outcome).toUpperCase() === 'WIN').length;
            const l = arr.filter((t) => String(t.outcome).toUpperCase() === 'LOSS').length;
            const dec = w + l;
            const wr = dec > 0 ? Number(((w / dec) * 100).toFixed(2)) : 0;
            const exp = dec > 0 ? Number(((w * payout - l) / dec).toFixed(4)) : 0;
            return { wr, exp, w, l };
          };
          const tr = calcRates(trainT);
          const oos = calcRates(oosT);
          const maxDdR = Number((Number(bt?.maxDrawdownPct ?? 0) / 10).toFixed(2));
          const gap = Number((tr.wr - oos.wr).toFixed(2));
          const oosOk = oosT.length >= minOos && oos.exp > 0.01 && gap <= 25;
          const affinity = getCategoryAffinityForRegime('TREND', base.marketRegime.regime);
          const quantScore = Number(
            (
              Math.max(0, Math.min(100, 45 + oos.exp * 65)) * 0.40 +
              Math.max(0, Math.min(100, 100 - maxDdR * 12)) * 0.25 +
              Math.max(0, Math.min(100, 100 - Math.max(0, gap) * 2)) * 0.20 +
              affinity * 0.15
            ).toFixed(2)
          );

          const minQ = options.minQuantScore ?? 55;
          const isEligible = oosOk && quantScore >= minQ;
          const pyExclusionCode = isEligible
            ? null
            : !oosOk
            ? 'PYTHON_OOS_BELOW_THRESHOLD'
            : 'BELOW_MIN_QUANT_THRESHOLD';
          const pyExclusionAr = isEligible
            ? null
            : !oosOk
            ? `أداء TREND FOLLOWING PRO خارج العينة دون الحد (${oos.exp}R)`
            : `الدرجة الكمية لاستراتيجية TREND FOLLOWING PRO (${quantScore}) دون الحد الموثوق (${minQ})`;
          const pyExclusionEn = isEligible
            ? null
            : !oosOk
            ? `Python TREND FOLLOWING PRO OOS below threshold (${oos.exp}R)`
            : `Python TREND FOLLOWING PRO QuantScore (${quantScore}) below threshold (${minQ})`;

          const latestSignal = String(pyRes?.latestSignal?.signal || pyRes?.signal || 'WAIT').toUpperCase();
          const currentCandleSignal: 'UP' | 'DOWN' | 'WAIT' =
            latestSignal === 'UP' || latestSignal === 'BUY'
              ? 'UP'
              : latestSignal === 'DOWN' || latestSignal === 'SELL'
              ? 'DOWN'
              : 'WAIT';

          const pyEval: QuantStrategyEvaluation = {
            strategyId: 'trend_following_pro',
            strategyName: 'TREND FOLLOWING PRO (Python)',
            category: 'TREND',
            dataQualityScore: base.dataQuality.score,
            validBarRatio: 1,
            sampleStats: {
              totalTrades: totalT,
              wins: tr.w + oos.w,
              losses: tr.l + oos.l,
              draws: Math.max(0, totalT - (tr.w + tr.l + oos.w + oos.l)),
              trainTrades: trainT.length,
              valTrades: 0,
              oosTrades: oosT.length,
              regimeMatchedTrades: 0,
            },
            trainWinRate: tr.wr,
            trainExpectancyR: tr.exp,
            valWinRate: oos.wr,
            valExpectancyR: oos.exp,
            oosWinRate: oos.wr,
            oosExpectancyR: oos.exp,
            oosProfitFactor: oos.l > 0 ? Number(((oos.w * payout) / oos.l).toFixed(2)) : oos.w > 0 ? 2.5 : 0,
            trainOosGapPct: gap,
            stabilityScore: oosOk ? 70 : 30,
            foldMetrics: [],
            maxDrawdownR: maxDdR,
            maxConsecutiveLosses: Number(bt?.maxConsecutiveLosses ?? 0),
            drawdownScore: Math.max(0, Math.min(100, Math.round(100 - maxDdR * 12))),
            sensitivityScore: oosOk ? 65 : 35,
            sensitivityFragile: !oosOk,
            regimeMatchScore: affinity,
            regimeWinRate: null,
            regimeExpectancyR: null,
            quantScore,
            eligible: isEligible,
            exclusionCode: pyExclusionCode,
            exclusionReasonAr: pyExclusionAr,
            exclusionReasonEn: pyExclusionEn,
            currentCandleSignal,
            currentCandleQualified: currentCandleSignal !== 'WAIT',
            currentCandleScore: Number(pyRes?.latestSignal?.confidence ?? 0),
          };
          base.evaluatedStrategies.push(pyEval);
          if (!isEligible && pyExclusionCode && pyExclusionAr && pyExclusionEn) {
            base.excludedStrategies.push({
              strategyId: 'trend_following_pro',
              strategyName: 'TREND FOLLOWING PRO (Python)',
              reasonCode: pyExclusionCode,
              reasonAr: pyExclusionAr,
              reasonEn: pyExclusionEn,
            });
          }

          base.evaluatedStrategies.sort((a, b) => {
            if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
            if (b.quantScore !== a.quantScore) return b.quantScore - a.quantScore;
            if (b.oosExpectancyR !== a.oosExpectancyR) return b.oosExpectancyR - a.oosExpectancyR;
            if (a.maxDrawdownR !== b.maxDrawdownR) return a.maxDrawdownR - b.maxDrawdownR;
            if (b.stabilityScore !== a.stabilityScore) return b.stabilityScore - a.stabilityScore;
            return a.strategyId.localeCompare(b.strategyId);
          });

          const topEligible = base.evaluatedStrategies.find((s) => s.eligible);
          if (topEligible && topEligible.strategyId === 'trend_following_pro') {
            const selectionReasonAr = `تم اختيار ${topEligible.strategyName} كمياً بدرجة ${topEligible.quantScore}/100 في حالة السوق (${base.marketRegime.labelAr})؛ العائد المتوقع OOS = +${topEligible.oosExpectancyR}R.`;
            const selectionReasonEn = `Quantitatively selected ${topEligible.strategyName} (${topEligible.quantScore}/100) for ${base.marketRegime.regime}; OOS Expectancy = +${topEligible.oosExpectancyR}R.`;
            base.status = 'SELECTED';
            base.canSelect = true;
            base.selectedStrategy = {
              strategyId: topEligible.strategyId,
              strategyName: topEligible.strategyName,
              quantScore: topEligible.quantScore,
              oosWinRate: topEligible.oosWinRate,
              oosExpectancyR: topEligible.oosExpectancyR,
              stabilityScore: topEligible.stabilityScore,
              maxDrawdownR: topEligible.maxDrawdownR,
              sensitivityScore: topEligible.sensitivityScore,
              regimeMatchScore: topEligible.regimeMatchScore,
              currentSignal: topEligible.currentCandleSignal,
              currentQualified: topEligible.currentCandleQualified,
              selectionReasonAr,
              selectionReasonEn,
            };
            base.summaryReasonAr = selectionReasonAr;
            base.summaryReasonEn = selectionReasonEn;
          }
        }
      }
    } catch {
      base.excludedStrategies.push({
        strategyId: 'trend_following_pro',
        strategyName: 'TREND FOLLOWING PRO (Python)',
        reasonCode: 'PYTHON_WORKER_UNAVAILABLE',
        reasonAr: 'تعذر استدعاء محرك Python worker حالياً',
        reasonEn: 'Python worker invocation failed cleanly',
      });
    }

    if (options.persistLog) appendPersistedDecisionLog(base, options.scopeId);
    return base;
  }
}
