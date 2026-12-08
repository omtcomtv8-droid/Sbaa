import { Candle, BollingerBounceConfig, StrategyResult } from '../types';
import { calculateBollingerBands } from '../indicators';

export class BollingerBounceStrategy {
  public static evaluate(candles: Candle[], config: BollingerBounceConfig): StrategyResult {
    const candleTimestamp = candles.length > 0 ? candles[candles.length - 1].time : 0;

    if (!config.enabled) {
      return {
        strategyId: 'bollinger_bounce',
        strategyName: 'Bollinger Reversion',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Strategy disabled in settings'],
        candleTimestamp,
        dataValid: true,
      };
    }

    if (candles.length < config.period + 5) {
      return {
        strategyId: 'bollinger_bounce',
        strategyName: 'Bollinger Reversion',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: [`Accumulating candles for Bollinger (${config.period}, ${config.stdDev})`],
        candleTimestamp,
        dataValid: false,
      };
    }

    const closes = candles.map((c) => c.close);
    const bb = calculateBollingerBands(closes, config.period, config.stdDev);
    const prevBb = calculateBollingerBands(closes.slice(0, -1), config.period, config.stdDev);

    if (!bb) {
      return {
        strategyId: 'bollinger_bounce',
        strategyName: 'Bollinger Reversion',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Bollinger Bands calculating'],
        candleTimestamp,
        dataValid: false,
      };
    }

    const curr = candles[candles.length - 1];
    const prev = candles[candles.length - 2];
    const midSlope = prevBb ? bb.middle - prevBb.middle : 0;
    const isVolatileEnough = bb.bandwidth >= 0.00055;

    // Guard against catching falling knives / runaway band-walks unless engulfing reversal breaks prior candle high/low
    const safeFromBearBandWalk = midSlope >= -curr.close * 0.00032 || curr.close > prev.high;
    const safeFromBullBandWalk = midSlope <= curr.close * 0.00032 || curr.close < prev.low;

    const touchedLower = curr.low <= bb.lower || prev.low <= bb.lower;
    const closedBullish = curr.close > curr.open && curr.close > bb.lower && curr.close > prev.close;
    const isBullBounce = isVolatileEnough && touchedLower && closedBullish && bb.percentB <= 0.35 && safeFromBearBandWalk;

    const touchedUpper = curr.high >= bb.upper || prev.high >= bb.upper;
    const closedBearish = curr.close < curr.open && curr.close < bb.upper && curr.close < prev.close;
    const isBearReject = isVolatileEnough && touchedUpper && closedBearish && bb.percentB >= 0.65 && safeFromBullBandWalk;

    const bullishConditions = [
      { id: 'bb_squeeze_bull', name: `Adequate Volatility Bandwidth (${(bb.bandwidth * 100).toFixed(3)}%)`, satisfied: isVolatileEnough, weight: 20, isMandatory: true },
      { id: 'bb_touch_lower', name: `Lower Band Pierced & Reclaimed (%B <= 35%)`, satisfied: touchedLower && bb.percentB <= 0.35, weight: 40, isMandatory: true },
      { id: 'bb_bull_close', name: `Bullish Reversal Close & Safe Band Slope`, satisfied: closedBullish && safeFromBearBandWalk, weight: 40, isMandatory: true },
    ];

    const bearishConditions = [
      { id: 'bb_squeeze_bear', name: `Adequate Volatility Bandwidth (${(bb.bandwidth * 100).toFixed(3)}%)`, satisfied: isVolatileEnough, weight: 20, isMandatory: true },
      { id: 'bb_touch_upper', name: `Upper Band Pierced & Rejected (%B >= 65%)`, satisfied: touchedUpper && bb.percentB >= 0.65, weight: 40, isMandatory: true },
      { id: 'bb_bear_close', name: `Bearish Reversal Close & Safe Band Slope`, satisfied: closedBearish && safeFromBullBandWalk, weight: 40, isMandatory: true },
    ];

    const bullishScore = bullishConditions.reduce((a, c) => a + (c.satisfied ? c.weight : 0), 0);
    const bearishScore = bearishConditions.reduce((a, c) => a + (c.satisfied ? c.weight : 0), 0);

    if (isBullBounce) {
      return {
        strategyId: 'bollinger_bounce',
        strategyName: 'Bollinger Reversion',
        signal: 'UP',
        score: config.weight * 2,
        weight: config.weight,
        reasons: [
          `Lower Bollinger Band Rejection: Low touched ${bb.lower} with bullish reversal close (${curr.close})`,
          `Bollinger %B at ${(bb.percentB * 100).toFixed(1)}% confirms statistical mean-reversion boundary`,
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

    if (isBearReject) {
      return {
        strategyId: 'bollinger_bounce',
        strategyName: 'Bollinger Reversion',
        signal: 'DOWN',
        score: -config.weight * 2,
        weight: config.weight,
        reasons: [
          `Upper Bollinger Band Rejection: High touched ${bb.upper} with bearish reversal close (${curr.close})`,
          `Bollinger %B at ${(bb.percentB * 100).toFixed(1)}% confirms statistical overextension boundary`,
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
      strategyId: 'bollinger_bounce',
      strategyName: 'Bollinger Reversion',
      signal: 'WAIT',
      score: 0,
      weight: config.weight,
      reasons: [
        !isVolatileEnough
          ? `Bollinger Squeeze detected (BW: ${(bb.bandwidth * 100).toFixed(3)}%) — avoiding band-squeeze whipsaw`
          : `Price oscillating inside normal Bollinger envelope (%B: ${(bb.percentB * 100).toFixed(1)}%)`,
      ],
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
