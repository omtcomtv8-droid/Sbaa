import { Candle, StrategyResult } from '../types';
import { calculateATR } from '../indicators';

export interface AtrVolatilityConfig {
  enabled: boolean;
  period: number;
  multiplier: number;
  weight: number;
}

export class AtrVolatilityStrategy {
  public static evaluate(
    candles: Candle[],
    config: AtrVolatilityConfig = { enabled: true, period: 14, multiplier: 1.18, weight: 1.1 }
  ): StrategyResult {
    const candleTimestamp = candles.length > 0 ? candles[candles.length - 1].time : 0;

    if (!config.enabled) {
      return {
        strategyId: 'atr_volatility',
        strategyName: 'ATR Volatility Expansion',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Strategy disabled in settings'],
        candleTimestamp,
        dataValid: true,
        bullishScore: 0,
        bearishScore: 0,
        percentage: 0,
        direction: 'NEUTRAL',
        conditions: [],
      };
    }

    if (candles.length < config.period + 10) {
      return {
        strategyId: 'atr_volatility',
        strategyName: 'ATR Volatility Expansion',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: [`Accumulating candles for ATR (${candles.length}/${config.period + 10})`],
        candleTimestamp,
        dataValid: false,
        bullishScore: 0,
        bearishScore: 0,
        percentage: 0,
        direction: 'NEUTRAL',
        conditions: [],
      };
    }

    const atrData = calculateATR(candles, config.period);
    const curr = candles[candles.length - 1];
    const prev = candles[candles.length - 2];

    if (!atrData || atrData.averageATR <= 0 || atrData.currentATR <= 0) {
      return {
        strategyId: 'atr_volatility',
        strategyName: 'ATR Volatility Expansion',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Calculating valid ATR metrics'],
        candleTimestamp,
        dataValid: false,
        bullishScore: 0,
        bearishScore: 0,
        percentage: 0,
        direction: 'NEUTRAL',
        conditions: [],
      };
    }

    const barRange = curr.high - curr.low;
    const bodyRatio = barRange > 0 ? Math.abs(curr.close - curr.open) / barRange : 0;
    const isExpansion = atrData.currentATR > atrData.averageATR * config.multiplier;
    const isBullishCandle = curr.close > curr.open && bodyRatio >= 0.45 && curr.close > prev.high;
    const isBearishCandle = curr.close < curr.open && bodyRatio >= 0.45 && curr.close < prev.low;

    const conditions = [
      { name: `ATR Volatility Expansion (${atrData.currentATR.toFixed(5)} > ${atrData.averageATR.toFixed(5)} * ${config.multiplier})`, satisfied: isExpansion, weight: 50, isMandatory: true },
      { name: `Solid Directional Breakout Body (Ratio ${(bodyRatio * 100).toFixed(0)}%)`, satisfied: isBullishCandle || isBearishCandle, weight: 50, isMandatory: true },
    ];

    const bullishScore = isExpansion && isBullishCandle ? 82 : 20;
    const bearishScore = isExpansion && isBearishCandle ? 82 : 20;

    if (isExpansion && isBullishCandle) {
      return {
        strategyId: 'atr_volatility',
        strategyName: 'ATR Volatility Expansion',
        signal: 'UP',
        score: (bullishScore / 100) * config.weight * 2,
        weight: config.weight,
        reasons: [
          `ATR Volatility Expansion Bullish: Current ATR (${atrData.currentATR.toFixed(5)}) > Avg ATR (${atrData.averageATR.toFixed(5)})`,
          `Confirmed solid bullish breakout close above prior high`,
        ],
        candleTimestamp,
        dataValid: true,
        bullishScore,
        bearishScore,
        percentage: bullishScore,
        direction: 'BULLISH',
        conditions,
      };
    }

    if (isExpansion && isBearishCandle) {
      return {
        strategyId: 'atr_volatility',
        strategyName: 'ATR Volatility Expansion',
        signal: 'DOWN',
        score: -(bearishScore / 100) * config.weight * 2,
        weight: config.weight,
        reasons: [
          `ATR Volatility Expansion Bearish: Current ATR (${atrData.currentATR.toFixed(5)}) > Avg ATR (${atrData.averageATR.toFixed(5)})`,
          `Confirmed solid bearish breakdown close below prior low`,
        ],
        candleTimestamp,
        dataValid: true,
        bullishScore,
        bearishScore,
        percentage: bearishScore,
        direction: 'BEARISH',
        conditions,
      };
    }

    return {
      strategyId: 'atr_volatility',
      strategyName: 'ATR Volatility Expansion',
      signal: 'WAIT',
      score: 0,
      weight: config.weight,
      reasons: [`ATR in normal/low volatility regime (${atrData.volatilityState})`],
      candleTimestamp,
      dataValid: true,
      bullishScore: 30,
      bearishScore: 30,
      percentage: Math.max(bullishScore, bearishScore),
      direction: 'NEUTRAL',
      conditions,
    };
  }
}
