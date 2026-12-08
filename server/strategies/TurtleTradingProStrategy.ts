import { Candle, StrategyCondition, StrategyResult, TurtleTradingProConfig } from '../types';
import {
  DEFAULT_TURTLE_CONFIG,
  evaluateTurtleTradingPro,
  sanitizeTurtleConfig,
} from '../../src/utils/turtleProEngine';

export const TURTLE_PRO_ID = 'turtle_pro';

export class TurtleTradingProStrategy {
  public static evaluate(
    candles: Candle[],
    rawConfig?: Partial<TurtleTradingProConfig>,
    options?: { asset?: string; timeframe?: number; livePrice?: number | null; accountCapital?: number | null }
  ): StrategyResult {
    const mergedCfg = sanitizeTurtleConfig({
      ...DEFAULT_TURTLE_CONFIG,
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
        strategyId: TURTLE_PRO_ID,
        strategyName: 'Richard Dennis Turtle Trading Pro',
        symbol: asset,
        timeframe,
        signal: 'WAIT',
        direction: 'WAIT',
        score: 0,
        normalizedScore: 0,
        weight: mergedCfg.weight,
        reasons: ['استراتيجية Turtle Trading Pro معطلة في الإعدادات'],
        candleTimestamp,
        dataValid: true,
        status: 'DISABLED',
      };
    }

    const turtleData = evaluateTurtleTradingPro(candles, mergedCfg, {
      asset,
      timeframe,
      livePrice: options?.livePrice ?? null,
      closedOnly: true,
    });

    if (!turtleData.dataReady) {
      return {
        strategyId: TURTLE_PRO_ID,
        strategyName: 'Richard Dennis Turtle Trading Pro',
        symbol: asset,
        timeframe,
        signal: 'WAIT',
        direction: 'WAIT',
        score: 0,
        normalizedScore: 0,
        weight: mergedCfg.weight,
        reasons: [turtleData.statusMessage],
        blockerReasons: [turtleData.statusMessage],
        candleTimestamp,
        dataValid: false,
        status: 'INSUFFICIENT_DATA',
        turtleData,
      };
    }

    const isBuy = turtleData.lastSignal === 'BUY';
    const isSell = turtleData.lastSignal === 'SELL';
    const isActiveLong = turtleData.position.status === 'OPEN_LONG';
    const isActiveShort = turtleData.position.status === 'OPEN_SHORT';

    const mappedSignal: 'UP' | 'DOWN' | 'WAIT' = isBuy ? 'UP' : isSell ? 'DOWN' : 'WAIT';
    const lastCandle = candles[candles.length - 1];

    const conditions: StrategyCondition[] = [
      {
        id: 'turtle_donchian',
        name: `اختراق قناة دونشيان (${turtleData.activeSystem === 'S2_55' ? 'S2 55' : 'S1 20'})`,
        satisfied: isBuy || isSell,
        weight: 45,
        isMandatory: true,
        actual: lastCandle ? `${lastCandle.close.toFixed(5)} | DC20 [${turtleData.donchian20Low?.toFixed(5) ?? '—'}..${turtleData.donchian20High?.toFixed(5) ?? '—'}]` : '—',
      },
      {
        id: 'turtle_whipsaw',
        name: 'فلتر Whipsaw الأصلي (S1 -> S2 Fail-Safe)',
        satisfied: !turtleData.whipsawFilter.s1Blocked || turtleData.activeSystem === 'S2_55',
        weight: 25,
        isMandatory: true,
        actual: turtleData.whipsawFilter.s1Blocked ? 'S1 Skipped (Prior Win)' : `S1 Ready (${turtleData.whipsawFilter.lastS1Outcome})`,
      },
      {
        id: 'turtle_atr_n',
        name: `قياس التقلب الحقيقي N (ATR ${mergedCfg.atrLen})`,
        satisfied: turtleData.nValue !== null && turtleData.nValue > 0 && !turtleData.position.dailyLossLocked,
        weight: 15,
        isMandatory: true,
        actual: turtleData.nValue !== null ? `N = ${turtleData.nValue.toFixed(5)} | SL = ${mergedCfg.slAtrMult}N` : 'N/A',
      },
      {
        id: 'turtle_filters',
        name: 'فلاتر التأكيد الاختيارية (EMA50 / SMA200 / RSI / ATR)',
        satisfied: !turtleData.filters.blockedByFilter,
        weight: 15,
        isMandatory: false,
        actual: turtleData.filters.blockedByFilter || 'Passed / Optional OFF',
      },
    ];

    const confPct = isBuy || isSell ? 86 : isActiveLong || isActiveShort ? 62 : 25;
    const reasons: string[] = [
      turtleData.statusMessage,
      `Market State: ${turtleData.marketState} | N (ATR ${mergedCfg.atrLen}): ${turtleData.nValue?.toFixed(5) ?? '—'}`,
      `System 1 (20/10): ${turtleData.stats.s1Trades} Trades · WR ${turtleData.stats.s1WinRate}% · $${turtleData.stats.s1NetProfitUsd}`,
      `System 2 (55/20): ${turtleData.stats.s2Trades} Trades · WR ${turtleData.stats.s2WinRate}% · $${turtleData.stats.s2NetProfitUsd}`,
    ];

    return {
      strategyId: TURTLE_PRO_ID,
      strategyName: 'Richard Dennis Turtle Trading Pro',
      symbol: asset,
      timeframe,
      signal: mappedSignal,
      direction: isBuy ? 'BULLISH' : isSell ? 'BEARISH' : 'NEUTRAL',
      score: isBuy ? mergedCfg.weight * 2 : isSell ? -mergedCfg.weight * 2 : 0,
      rawScore: confPct,
      normalizedScore: isBuy || isSell ? confPct : 0,
      bullishScore: isBuy ? confPct : isActiveLong ? 65 : 20,
      bearishScore: isSell ? confPct : isActiveShort ? 65 : 20,
      percentage: confPct,
      qualified: isBuy || isSell,
      weight: mergedCfg.weight,
      reasons,
      blockerReasons: isBuy || isSell ? [] : [turtleData.statusMessage],
      candleTimestamp,
      dataValid: true,
      status: 'READY',
      conditions,
      indicatorValues: {
        nValue: turtleData.nValue,
        donchian20High: turtleData.donchian20High,
        donchian20Low: turtleData.donchian20Low,
        donchian55High: turtleData.donchian55High,
        donchian55Low: turtleData.donchian55Low,
        units: turtleData.position.units,
      },
      turtleData,
    };
  }
}
