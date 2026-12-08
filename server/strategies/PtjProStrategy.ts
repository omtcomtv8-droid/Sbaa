import { Candle, PtjProConfig, StrategyCondition, StrategyResult } from '../types';
import {
  DEFAULT_PTJ_CONFIG,
  evaluatePtjPro,
  sanitizePtjConfig,
} from '../../src/utils/ptjProEngine';

export const PTJ_PRO_ID = 'ptj_pro';

export class PtjProStrategy {
  public static evaluate(
    candles: Candle[],
    rawConfig?: Partial<PtjProConfig>,
    options?: {
      asset?: string;
      timeframe?: number;
      livePrice?: number | null;
      accountCapital?: number | null;
    }
  ): StrategyResult {
    const mergedCfg = sanitizePtjConfig({
      ...DEFAULT_PTJ_CONFIG,
      ...rawConfig,
      ...(options?.accountCapital && options.accountCapital > 0
        ? { accountCapital: options.accountCapital }
        : {}),
    });

    const candleTimestamp = candles.length > 0 ? candles[candles.length - 1].time : 0;
    const asset = options?.asset || candles[0]?.asset || 'ASSET';
    const timeframe = options?.timeframe || candles[0]?.timeframe || 60;

    if (!mergedCfg.enabled) {
      return {
        strategyId: PTJ_PRO_ID,
        strategyName: 'Paul Tudor Jones PRO System',
        symbol: asset,
        timeframe,
        signal: 'WAIT',
        direction: 'WAIT',
        score: 0,
        normalizedScore: 0,
        weight: mergedCfg.weight,
        reasons: ['استراتيجية Paul Tudor Jones PRO معطلة في الإعدادات'],
        candleTimestamp,
        dataValid: true,
        status: 'DISABLED',
      };
    }

    const ptjData = evaluatePtjPro(candles, mergedCfg, {
      asset,
      timeframe,
      livePrice: options?.livePrice ?? null,
      closedOnly: true,
    });

    if (!ptjData.dataReady) {
      return {
        strategyId: PTJ_PRO_ID,
        strategyName: 'Paul Tudor Jones PRO System',
        symbol: asset,
        timeframe,
        signal: 'WAIT',
        direction: 'WAIT',
        score: 0,
        normalizedScore: 0,
        weight: mergedCfg.weight,
        reasons: [ptjData.statusMessage],
        blockerReasons: [ptjData.statusMessage],
        candleTimestamp,
        dataValid: false,
        status: 'INSUFFICIENT_DATA',
        ptjData,
      };
    }

    const isBuy = ptjData.lastSignal === 'BUY';
    const isSell = ptjData.lastSignal === 'SELL';
    const isActiveLong = ptjData.position.status === 'OPEN_LONG';
    const isActiveShort = ptjData.position.status === 'OPEN_SHORT';
    const mappedSignal: 'UP' | 'DOWN' | 'WAIT' = isBuy ? 'UP' : isSell ? 'DOWN' : 'WAIT';
    const lastCandle = candles[candles.length - 1];

    const conditions: StrategyCondition[] = [
      {
        id: 'ptj_macro_trend',
        name: `الاتجاه الكلي (SMA ${mergedCfg.smaLen} + EMA ${mergedCfg.emaLen})`,
        satisfied: ptjData.trendState !== 'NEUTRAL',
        weight: mergedCfg.wSma200 + mergedCfg.wEma50,
        isMandatory: true,
        actual: `${ptjData.trendState} | Close ${lastCandle ? lastCandle.close.toFixed(5) : '—'} | SMA200 ${ptjData.indicators.sma200?.toFixed(5) ?? '—'}`,
      },
      {
        id: 'ptj_pullback_entry',
        name: 'ارتداد نحو EMA 50 وتأكيد RSI + شمعة رفض',
        satisfied: ptjData.indicators.pullbackActive && ptjData.signalScore >= mergedCfg.minSignalScore,
        weight: mergedCfg.wPullback + mergedCfg.wRsi + mergedCfg.wCandle,
        isMandatory: true,
        actual: `Rule Score ${ptjData.signalScore}/100 (${ptjData.scoreGrade}) | RSI ${ptjData.indicators.rsi14?.toFixed(1) ?? '—'}`,
      },
      {
        id: 'ptj_swing_risk',
        name: `إدارة المخاطر (Swing SL + ${mergedCfg.slAtrBuffer} ATR | TP 1R-5R)`,
        satisfied: !ptjData.position.dailyLossLocked && !ptjData.position.newsBlocked,
        weight: mergedCfg.wStructure + mergedCfg.wAtrFit,
        isMandatory: true,
        actual: ptjData.position.dailyLossLocked
          ? 'Daily Loss Guard Active'
          : ptjData.position.newsBlocked
            ? 'Manual News Block Active'
            : `Risk ${mergedCfg.riskPercent}% | ATR ${ptjData.indicators.atr14?.toFixed(5) ?? '—'}`,
      },
    ];

    const ruleScore = Math.max(0, Math.min(100, Math.round(ptjData.signalScore)));
    const reasons: string[] = [
      ptjData.statusMessage,
      `Trend: ${ptjData.trendState} | Compliance Score: ${ruleScore}/100 (${ptjData.scoreGrade})`,
      `SMA ${mergedCfg.smaLen}: ${ptjData.indicators.sma200?.toFixed(5) ?? '—'} · EMA ${mergedCfg.emaLen}: ${ptjData.indicators.ema50?.toFixed(5) ?? '—'} · RSI: ${ptjData.indicators.rsi14?.toFixed(1) ?? '—'}`,
      `Backtest: ${ptjData.stats.totalTrades}T · WR ${ptjData.stats.winRate}% · PF ${ptjData.stats.profitFactor} · Avg ${ptjData.stats.avgR}R`,
    ];

    return {
      strategyId: PTJ_PRO_ID,
      strategyName: 'Paul Tudor Jones PRO System',
      symbol: asset,
      timeframe,
      signal: mappedSignal,
      direction: isBuy ? 'BULLISH' : isSell ? 'BEARISH' : 'NEUTRAL',
      score: isBuy ? mergedCfg.weight * 2 : isSell ? -mergedCfg.weight * 2 : 0,
      rawScore: ruleScore,
      normalizedScore: isBuy || isSell ? ruleScore : 0,
      bullishScore: isBuy ? ruleScore : isActiveLong ? 65 : ptjData.trendState === 'BULLISH' ? 45 : 20,
      bearishScore: isSell ? ruleScore : isActiveShort ? 65 : ptjData.trendState === 'BEARISH' ? 45 : 20,
      percentage: ruleScore,
      qualified: isBuy || isSell,
      weight: mergedCfg.weight,
      reasons,
      blockerReasons: isBuy || isSell ? [] : [ptjData.statusMessage],
      candleTimestamp,
      dataValid: true,
      status: 'READY',
      conditions,
      indicatorValues: {
        sma200: ptjData.indicators.sma200,
        ema50: ptjData.indicators.ema50,
        rsi14: ptjData.indicators.rsi14,
        atr14: ptjData.indicators.atr14,
        lastSwingHigh: ptjData.indicators.lastSwingHigh,
        lastSwingLow: ptjData.indicators.lastSwingLow,
        ruleScore,
      },
      ptjData,
    };
  }
}
