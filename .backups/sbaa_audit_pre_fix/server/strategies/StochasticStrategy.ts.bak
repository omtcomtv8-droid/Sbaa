import { Candle, StrategyResult, StrategyCondition } from '../types';
import { calculateStochastic } from '../indicators';

export interface StochasticConfig {
  enabled: boolean;
  kPeriod: number;
  dPeriod: number;
  overbought: number;
  oversold: number;
  weight: number;
}

export class StochasticStrategy {
  public static evaluate(
    candles: Candle[],
    config: StochasticConfig = {
      enabled: true,
      kPeriod: 14,
      dPeriod: 3,
      overbought: 80,
      oversold: 20,
      weight: 1.2,
    }
  ): StrategyResult {
    const candleTimestamp = candles.length > 0 ? candles[candles.length - 1].time : 0;

    if (!config.enabled) {
      return {
        strategyId: 'stochastic',
        strategyName: 'Stochastic Oscillator',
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

    if (candles.length < config.kPeriod + config.dPeriod + 3) {
      return {
        strategyId: 'stochastic',
        strategyName: 'Stochastic Oscillator',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: [`Accumulating candles for Stochastic (${candles.length}/${config.kPeriod + config.dPeriod + 3})`],
        candleTimestamp,
        dataValid: false,
        bullishScore: 0,
        bearishScore: 0,
        percentage: 0,
        direction: 'NEUTRAL',
        conditions: [],
      };
    }

    const stochCurr = calculateStochastic(candles, config.kPeriod, config.dPeriod);
    const stochPrev = calculateStochastic(candles.slice(0, -1), config.kPeriod, config.dPeriod);

    if (!stochCurr || !stochPrev) {
      return {
        strategyId: 'stochastic',
        strategyName: 'Stochastic Oscillator',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Calculating Stochastic %K / %D'],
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

    const isBullCandle = curr.close > curr.open && curr.close > prev.close && bodyRatio >= 0.35;
    const isBearCandle = curr.close < curr.open && curr.close < prev.close && bodyRatio >= 0.35;

    const isBullishCross = stochPrev.k <= stochPrev.d && stochCurr.k > stochCurr.d + 2.0 && (stochCurr.k - stochPrev.k) >= 3.0;
    const isBearishCross = stochPrev.k >= stochPrev.d && stochCurr.k < stochCurr.d - 2.0 && (stochPrev.k - stochCurr.k) >= 3.0;
    const isOversold = (stochCurr.k <= config.oversold + 10 || stochPrev.k <= config.oversold + 4) && stochCurr.d <= config.oversold + 18;
    const isOverbought = (stochCurr.k >= config.overbought - 10 || stochPrev.k >= config.overbought - 4) && stochCurr.d >= config.overbought - 18;

    const bullishConditions: StrategyCondition[] = [
      { id: 'stoch_bull_cross', name: `%K (${stochCurr.k.toFixed(1)}) Crossed Above %D (${stochCurr.d.toFixed(1)})`, satisfied: isBullishCross, weight: 45, isMandatory: true },
      { id: 'stoch_oversold', name: `Extreme Oversold Origin (%K/${config.oversold + 10}, %D/${config.oversold + 18})`, satisfied: isOversold, weight: 30, isMandatory: true },
      { id: 'stoch_bull_candle', name: `Bullish Confirmation Candle`, satisfied: isBullCandle, weight: 25, isMandatory: true },
    ];

    const bearishConditions: StrategyCondition[] = [
      { id: 'stoch_bear_cross', name: `%K (${stochCurr.k.toFixed(1)}) Crossed Below %D (${stochCurr.d.toFixed(1)})`, satisfied: isBearishCross, weight: 45, isMandatory: true },
      { id: 'stoch_overbought', name: `Extreme Overbought Origin (%K/${config.overbought - 10}, %D/${config.overbought - 18})`, satisfied: isOverbought, weight: 30, isMandatory: true },
      { id: 'stoch_bear_candle', name: `Bearish Confirmation Candle`, satisfied: isBearCandle, weight: 25, isMandatory: true },
    ];

    const bullishScore = bullishConditions.reduce((acc, c) => acc + (c.satisfied ? c.weight : 0), 0);
    const bearishScore = bearishConditions.reduce((acc, c) => acc + (c.satisfied ? c.weight : 0), 0);

    if (isBullishCross && isOversold && isBullCandle) {
      return {
        strategyId: 'stochastic',
        strategyName: 'Stochastic Oscillator',
        signal: 'UP',
        score: (bullishScore / 100) * config.weight * 2,
        weight: config.weight,
        reasons: [
          `Bullish Stochastic Cross: %K (${stochCurr.k.toFixed(1)}) crossed above %D (${stochCurr.d.toFixed(1)}) from oversold zone`,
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

    if (isBearishCross && isOverbought && isBearCandle) {
      return {
        strategyId: 'stochastic',
        strategyName: 'Stochastic Oscillator',
        signal: 'DOWN',
        score: -(bearishScore / 100) * config.weight * 2,
        weight: config.weight,
        reasons: [
          `Bearish Stochastic Cross: %K (${stochCurr.k.toFixed(1)}) crossed below %D (${stochCurr.d.toFixed(1)})`,
          isOverbought ? `Triggered from overbought region (>= ${config.overbought})` : '',
        ].filter(Boolean),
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
      strategyId: 'stochastic',
      strategyName: 'Stochastic Oscillator',
      signal: 'WAIT',
      score: 0,
      weight: config.weight,
      reasons: [`Stochastic %K (${stochCurr.k.toFixed(1)}) and %D (${stochCurr.d.toFixed(1)}) in consolidation`],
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
