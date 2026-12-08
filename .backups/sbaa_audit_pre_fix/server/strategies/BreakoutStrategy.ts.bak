import { BreakoutConfig, Candle, StrategyResult } from '../types';
import { calculateATR, calculateHighestHigh, calculateLowestLow } from '../indicators';

export class BreakoutStrategy {
  public static evaluate(candles: Candle[], config: BreakoutConfig): StrategyResult {
    const candleTimestamp = candles.length > 0 ? candles[candles.length - 1].time : 0;

    if (!config.enabled) {
      return {
        strategyId: 'breakout',
        strategyName: 'Volatility Breakout',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Strategy disabled in settings'],
        candleTimestamp,
        dataValid: true,
      };
    }

    if (candles.length < config.lookback + 5) {
      return {
        strategyId: 'breakout',
        strategyName: 'Volatility Breakout',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: [`Accumulating candles for Breakout lookback (${config.lookback})`],
        candleTimestamp,
        dataValid: false,
      };
    }

    const curr = candles[candles.length - 1];
    const prevCandles = candles.slice(0, -1);

    const highestHigh = calculateHighestHigh(prevCandles, config.lookback);
    const lowestLow = calculateLowestLow(prevCandles, config.lookback);
    const atrData = calculateATR(candles, 14);

    if (highestHigh === null || lowestLow === null || !atrData || atrData.currentATR <= 0) {
      return {
        strategyId: 'breakout',
        strategyName: 'Volatility Breakout',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Breakout levels or ATR calculating'],
        candleTimestamp,
        dataValid: false,
      };
    }

    const currRange = curr.high - curr.low;
    const currBody = Math.abs(curr.close - curr.open);
    const bodyRatio = currRange > 0 ? currBody / currRange : 0;
    const isRangeExpanding = currRange >= atrData.currentATR * config.atrFilterMultiplier;
    const hasSolidBody = bodyRatio >= 0.45;

    const bullBreak = curr.close > highestHigh && curr.close > curr.open && isRangeExpanding && hasSolidBody;
    const bearBreak = curr.close < lowestLow && curr.close < curr.open && isRangeExpanding && hasSolidBody;

    const conditions = [
      { id: 'brk_level', name: `Closed outside ${config.lookback}-bar Donchian band`, satisfied: curr.close > highestHigh || curr.close < lowestLow, weight: 45, isMandatory: true },
      { id: 'brk_atr', name: `ATR Volatility Expansion (>= ${config.atrFilterMultiplier}x ATR)`, satisfied: isRangeExpanding, weight: 30, isMandatory: true },
      { id: 'brk_body', name: `Solid Breakout Body (>= 45%)`, satisfied: hasSolidBody, weight: 25, isMandatory: true },
    ];
    const confPct = conditions.reduce((a, c) => a + (c.satisfied ? c.weight : 0), 0);

    // Bullish Breakout: Closed cleanly above previous N-period highest high with range expansion
    if (bullBreak) {
      return {
        strategyId: 'breakout',
        strategyName: 'Volatility Breakout',
        signal: 'UP',
        score: config.weight * 2,
        weight: config.weight,
        reasons: [
          `Bullish Breakout: Candle closed (${curr.close.toFixed(5)}) above ${config.lookback}-period resistance (${highestHigh.toFixed(5)})`,
          `ATR Volatility expansion confirmed (${(currRange / atrData.currentATR).toFixed(2)}x ATR, body ${(bodyRatio * 100).toFixed(0)}%)`,
        ],
        candleTimestamp,
        dataValid: true,
        bullishScore: confPct,
        bearishScore: 100 - confPct,
        percentage: confPct,
        direction: 'BULLISH',
        conditions,
      };
    }

    // Bearish Breakdown: Closed cleanly below previous N-period lowest low with range expansion
    if (bearBreak) {
      return {
        strategyId: 'breakout',
        strategyName: 'Volatility Breakout',
        signal: 'DOWN',
        score: -config.weight * 2,
        weight: config.weight,
        reasons: [
          `Bearish Breakdown: Candle closed (${curr.close.toFixed(5)}) below ${config.lookback}-period support (${lowestLow.toFixed(5)})`,
          `ATR Volatility expansion confirmed (${(currRange / atrData.currentATR).toFixed(2)}x ATR, body ${(bodyRatio * 100).toFixed(0)}%)`,
        ],
        candleTimestamp,
        dataValid: true,
        bullishScore: 100 - confPct,
        bearishScore: confPct,
        percentage: confPct,
        direction: 'BEARISH',
        conditions,
      };
    }

    return {
      strategyId: 'breakout',
      strategyName: 'Volatility Breakout',
      signal: 'WAIT',
      score: 0,
      weight: config.weight,
      reasons: [
        `Inside ${config.lookback}-period breakout boundaries (Resistance: ${highestHigh.toFixed(5)}, Support: ${lowestLow.toFixed(5)})`,
      ],
      candleTimestamp,
      dataValid: true,
      bullishScore: 0,
      bearishScore: 0,
      percentage: 0,
      direction: 'NEUTRAL',
      conditions,
    };
  }
}
