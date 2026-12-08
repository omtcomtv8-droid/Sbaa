import { Candle, StrategyResult, StrategyCondition } from '../types';
import { calculateATR } from '../indicators';

export class PriceActionStrategy {
  public static evaluate(candles: Candle[], config = { enabled: true, weight: 1.1 }): StrategyResult {
    const candleTimestamp = candles.length > 0 ? candles[candles.length - 1].time : 0;

    if (!config.enabled || candles.length < 6) {
      return {
        strategyId: 'price_action',
        strategyName: 'Price Action Wick Dynamics',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Need at least 6 candles for price action pinbar / rejection scan'],
        candleTimestamp,
        dataValid: candles.length >= 6,
        bullishScore: 0,
        bearishScore: 0,
        percentage: 0,
        direction: 'NEUTRAL',
        conditions: [],
      };
    }

    const last = candles[candles.length - 1];
    const priorLookback = candles.slice(-11, -1);
    const totalRange = last.high - last.low;
    const atrData = candles.length >= 15 ? calculateATR(candles, 14) : null;
    const minValidRange = Math.max(last.close * 0.00035, (atrData?.currentATR ?? 0) * 1.25);

    if (totalRange <= 0 || totalRange < minValidRange) {
      return {
        strategyId: 'price_action',
        strategyName: 'Price Action Wick Dynamics',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Candle range too small for institutional sweep pinbar rejection'],
        candleTimestamp,
        dataValid: true,
        bullishScore: 0,
        bearishScore: 0,
        percentage: 0,
        direction: 'NEUTRAL',
        conditions: [],
      };
    }

    const body = Math.abs(last.close - last.open);
    const lowerWick = Math.min(last.open, last.close) - last.low;
    const upperWick = last.high - Math.max(last.open, last.close);
    const minPrevLow = Math.min(...priorLookback.map((c) => c.low));
    const maxPrevHigh = Math.max(...priorLookback.map((c) => c.high));

    const bullClosePosition = (last.close - last.low) / totalRange;
    const bearClosePosition = (last.high - last.close) / totalRange;

    // Bullish Pinbar / Liquidity Sweep Rejection: long lower shadow + swept 10-bar low + bullish close in upper 30%
    if (
      last.close >= last.open &&
      lowerWick / totalRange >= 0.65 &&
      body / totalRange <= 0.28 &&
      upperWick / totalRange <= 0.18 &&
      last.low < minPrevLow &&
      bullClosePosition >= 0.70
    ) {
      const conditions: StrategyCondition[] = [
        { id: 'lower_shadow', name: 'Long lower rejection wick (>= 65%) with bullish close', satisfied: true, weight: 50, isMandatory: true },
        { id: 'sweep_low', name: 'Swept 10-bar low (>= 1.25 ATR) & closed in upper 30%', satisfied: true, weight: 50, isMandatory: true },
      ];
      return {
        strategyId: 'price_action',
        strategyName: 'Price Action Wick Dynamics',
        signal: 'UP',
        score: config.weight * 2,
        weight: config.weight,
        reasons: ['Bullish liquidity-sweep pinbar detected: absorbed lower supply and closed strongly near high'],
        candleTimestamp,
        dataValid: true,
        bullishScore: 85,
        bearishScore: 15,
        percentage: 85,
        direction: 'BULLISH',
        conditions,
      };
    }

    // Bearish Pinbar / Liquidity Sweep Rejection: long upper shadow + swept 10-bar high + bearish close in lower 30%
    if (
      last.close <= last.open &&
      upperWick / totalRange >= 0.65 &&
      body / totalRange <= 0.28 &&
      lowerWick / totalRange <= 0.18 &&
      last.high > maxPrevHigh &&
      bearClosePosition >= 0.70
    ) {
      const conditions: StrategyCondition[] = [
        { id: 'upper_shadow', name: 'Long upper rejection wick (>= 65%) with bearish close', satisfied: true, weight: 50, isMandatory: true },
        { id: 'sweep_high', name: 'Swept 10-bar high (>= 1.25 ATR) & closed in lower 30%', satisfied: true, weight: 50, isMandatory: true },
      ];
      return {
        strategyId: 'price_action',
        strategyName: 'Price Action Wick Dynamics',
        signal: 'DOWN',
        score: -config.weight * 2,
        weight: config.weight,
        reasons: ['Bearish liquidity-sweep pinbar detected: rejected higher demand and closed strongly near low'],
        candleTimestamp,
        dataValid: true,
        bullishScore: 15,
        bearishScore: 85,
        percentage: 85,
        direction: 'BEARISH',
        conditions,
      };
    }

    return {
      strategyId: 'price_action',
      strategyName: 'Price Action Wick Dynamics',
      signal: 'WAIT',
      score: 0,
      weight: config.weight,
      reasons: ['Normal candle body without dominant rejection wick'],
      candleTimestamp,
      dataValid: true,
      bullishScore: 0,
      bearishScore: 0,
      percentage: 50,
      direction: 'NEUTRAL',
      conditions: [],
    };
  }
}
