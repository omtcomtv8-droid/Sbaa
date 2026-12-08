import { Candle, StrategyResult } from '../types';
import { calculateRSI } from '../indicators';

export interface RsiReversalConfig {
  enabled: boolean;
  period: number;
  overbought: number;
  oversold: number;
  weight: number;
}

export class RsiReversalStrategy {
  public static evaluate(
    candles: Candle[],
    config: RsiReversalConfig = {
      enabled: true,
      period: 14,
      overbought: 70,
      oversold: 30,
      weight: 1.3,
    }
  ): StrategyResult {
    const candleTimestamp = candles.length > 0 ? candles[candles.length - 1].time : 0;

    if (!config.enabled) {
      return {
        strategyId: 'rsi_reversal',
        strategyName: 'RSI Reversal',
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

    if (candles.length < config.period + 3) {
      return {
        strategyId: 'rsi_reversal',
        strategyName: 'RSI Reversal',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: [`Accumulating candles for RSI (${candles.length}/${config.period + 3})`],
        candleTimestamp,
        dataValid: false,
        bullishScore: 0,
        bearishScore: 0,
        percentage: 0,
        direction: 'NEUTRAL',
        conditions: [],
      };
    }

    const closes = candles.map((c) => c.close);
    const rsi = calculateRSI(closes, config.period);
    const prevRsi = calculateRSI(closes.slice(0, -1), config.period);

    if (rsi === null || prevRsi === null) {
      return {
        strategyId: 'rsi_reversal',
        strategyName: 'RSI Reversal',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['RSI calculating'],
        candleTimestamp,
        dataValid: false,
        bullishScore: 0,
        bearishScore: 0,
        percentage: 0,
        direction: 'NEUTRAL',
        conditions: [],
      };
    }

    const curr = candles[candles.length - 1];
    const prev = candles[candles.length - 2];
    const barRange = Math.max(1e-8, curr.high - curr.low);
    const bodyRatio = Math.abs(curr.close - curr.open) / barRange;
    const prevMid = (prev.open + prev.close) / 2;

    const isDeepOversold = prevRsi <= config.oversold - 3 || (prevRsi <= config.oversold && curr.close > Math.max(prev.open, prev.close));
    const isDeepOverbought = prevRsi >= config.overbought + 3 || (prevRsi >= config.overbought && curr.close < Math.min(prev.open, prev.close));

    const isBullReversalCandle =
      curr.close > curr.open &&
      curr.close > prev.close &&
      curr.close >= prevMid &&
      bodyRatio >= 0.48;
    const isBearReversalCandle =
      curr.close < curr.open &&
      curr.close < prev.close &&
      curr.close <= prevMid &&
      bodyRatio >= 0.48;

    const isExitingOversold = isDeepOversold && (rsi - prevRsi) >= 2.0 && isBullReversalCandle;
    const isExitingOverbought = isDeepOverbought && (prevRsi - rsi) >= 2.0 && isBearReversalCandle;

    const bullishConditions = [
      { name: `RSI Extreme Oversold <= ${config.oversold}`, satisfied: isDeepOversold, weight: 35, isMandatory: true },
      { name: `RSI Hooking Up >= 2.0 pts (${prevRsi.toFixed(1)} -> ${rsi.toFixed(1)})`, satisfied: isDeepOversold && (rsi - prevRsi) >= 2.0, weight: 35, isMandatory: true },
      { name: `Bullish Reclaim Candle Confirmation`, satisfied: isBullReversalCandle, weight: 30, isMandatory: true },
    ];

    const bearishConditions = [
      { name: `RSI Extreme Overbought >= ${config.overbought}`, satisfied: isDeepOverbought, weight: 35, isMandatory: true },
      { name: `RSI Hooking Down >= 2.0 pts (${prevRsi.toFixed(1)} -> ${rsi.toFixed(1)})`, satisfied: isDeepOverbought && (prevRsi - rsi) >= 2.0, weight: 35, isMandatory: true },
      { name: `Bearish Rejection Candle Confirmation`, satisfied: isBearReversalCandle, weight: 30, isMandatory: true },
    ];

    const bullishScore = bullishConditions.reduce((acc, c) => acc + (c.satisfied ? c.weight : 0), 0);
    const bearishScore = bearishConditions.reduce((acc, c) => acc + (c.satisfied ? c.weight : 0), 0);

    if (isExitingOversold) {
      return {
        strategyId: 'rsi_reversal',
        strategyName: 'RSI Reversal',
        signal: 'UP',
        score: (bullishScore / 100) * config.weight * 2,
        weight: config.weight,
        reasons: [
          `RSI Mean Reversion Buy: RSI (${rsi.toFixed(1)}) hooked upward +${(rsi - prevRsi).toFixed(1)} pts with bullish candle`,
        ],
        candleTimestamp,
        dataValid: true,
        bullishScore,
        bearishScore,
        percentage: bullishScore,
        direction: 'BULLISH',
        conditions: bullishConditions,
      };
    }

    if (isExitingOverbought) {
      return {
        strategyId: 'rsi_reversal',
        strategyName: 'RSI Reversal',
        signal: 'DOWN',
        score: -(bearishScore / 100) * config.weight * 2,
        weight: config.weight,
        reasons: [
          `RSI Mean Reversion Sell: RSI (${rsi.toFixed(1)}) hooked downward from overbought zone (threshold ${config.overbought})`,
        ],
        candleTimestamp,
        dataValid: true,
        bullishScore,
        bearishScore,
        percentage: bearishScore,
        direction: 'BEARISH',
        conditions: bearishConditions,
      };
    }

    return {
      strategyId: 'rsi_reversal',
      strategyName: 'RSI Reversal',
      signal: 'WAIT',
      score: 0,
      weight: config.weight,
      reasons: [`RSI (${rsi.toFixed(1)}) in neutral zone (${config.oversold} - ${config.overbought})`],
      candleTimestamp,
      dataValid: true,
      bullishScore,
      bearishScore,
      percentage: Math.max(bullishScore, bearishScore),
      direction: 'NEUTRAL',
      conditions: bullishScore >= bearishScore ? bullishConditions : bearishConditions,
    };
  }
}
