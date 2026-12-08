import { Candle, RsiMomentumConfig, StrategyResult } from '../types';
import { calculateRSI } from '../indicators';

export class RsiMomentumStrategy {
  public static evaluate(candles: Candle[], config: RsiMomentumConfig): StrategyResult {
    const candleTimestamp = candles.length > 0 ? candles[candles.length - 1].time : 0;

    if (!config.enabled) {
      return {
        strategyId: 'rsi_momentum',
        strategyName: 'RSI Momentum',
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
        strategyId: 'rsi_momentum',
        strategyName: 'RSI Momentum',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: [`Accumulating candles for RSI ${config.period}`],
        candleTimestamp,
        dataValid: false,
      };
    }

    const closes = candles.map((c) => c.close);
    const rsi = calculateRSI(closes, config.period);

    if (rsi === null) {
      return {
        strategyId: 'rsi_momentum',
        strategyName: 'RSI Momentum',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['RSI calculating'],
        candleTimestamp,
        dataValid: false,
      };
    }

    // Previous RSI to detect genuine zone exit / centerline crossover
    const prevCloses = closes.slice(0, -1);
    const prevRsi = calculateRSI(prevCloses, config.period);

    const buildResult = (
      signal: 'UP' | 'DOWN' | 'WAIT',
      score: number,
      primaryCondition: string,
      reasons: string[],
      risingConfirm: boolean,
      fallingConfirm: boolean
    ): StrategyResult => {
      if (signal === 'UP') {
        const pct = risingConfirm ? 100 : 75;
        return {
          strategyId: 'rsi_momentum',
          strategyName: 'RSI Momentum',
          signal: 'UP',
          score,
          weight: config.weight,
          reasons,
          candleTimestamp,
          dataValid: true,
          bullishScore: pct,
          bearishScore: Number((100 - pct).toFixed(1)),
          percentage: pct,
          direction: 'BULLISH',
          conditions: [
            { id: 'rsim_bull_primary', name: primaryCondition, satisfied: true, weight: 75, isMandatory: true },
            { id: 'rsim_bull_slope', name: `RSI rising slope confirmation (${prevRsi} -> ${rsi})`, satisfied: risingConfirm, weight: 25, isMandatory: false },
          ],
        };
      }
      if (signal === 'DOWN') {
        const pct = fallingConfirm ? 100 : 75;
        return {
          strategyId: 'rsi_momentum',
          strategyName: 'RSI Momentum',
          signal: 'DOWN',
          score,
          weight: config.weight,
          reasons,
          candleTimestamp,
          dataValid: true,
          bullishScore: Number((100 - pct).toFixed(1)),
          bearishScore: pct,
          percentage: pct,
          direction: 'BEARISH',
          conditions: [
            { id: 'rsim_bear_primary', name: primaryCondition, satisfied: true, weight: 75, isMandatory: true },
            { id: 'rsim_bear_slope', name: `RSI falling slope confirmation (${prevRsi} -> ${rsi})`, satisfied: fallingConfirm, weight: 25, isMandatory: false },
          ],
        };
      }
      return {
        strategyId: 'rsi_momentum',
        strategyName: 'RSI Momentum',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons,
        candleTimestamp,
        dataValid: true,
        bullishScore: 0,
        bearishScore: 0,
        percentage: 0,
        direction: 'NEUTRAL',
        conditions: [
          {
            id: 'rsim_wait_primary',
            name: `RSI directional momentum breakout (> 55 cross, >= ${config.overbought}, or < 45 / <= ${config.oversold})`,
            satisfied: false,
            weight: 75,
            isMandatory: true,
          },
          { id: 'rsim_wait_slope', name: 'RSI directional slope confirmation', satisfied: false, weight: 25, isMandatory: false },
        ],
      };
    };

    const isRising = prevRsi !== null && rsi > prevRsi;
    const isFalling = prevRsi !== null && rsi < prevRsi;
    const curr = candles[candles.length - 1];
    const isBullCandle = curr.close > curr.open;
    const isBearCandle = curr.close < curr.open;

    // 1. Oversold Momentum Recovery: crossed cleanly UP out of oversold zone
    if (prevRsi !== null && prevRsi <= config.oversold && rsi > config.oversold && isBullCandle) {
      return buildResult(
        'UP',
        config.weight * 2,
        `RSI crossed above oversold threshold (${prevRsi} -> ${rsi} > ${config.oversold})`,
        [
          `RSI Oversold Momentum Recovery at ${rsi} (Crossed above ${config.oversold})`,
          `RSI expanded upward from previous ${prevRsi}`,
        ],
        isRising,
        isFalling
      );
    }

    // 2. Overbought Momentum Rejection: crossed cleanly DOWN out of overbought zone
    if (prevRsi !== null && prevRsi >= config.overbought && rsi < config.overbought && isBearCandle) {
      return buildResult(
        'DOWN',
        -config.weight * 2,
        `RSI crossed below overbought threshold (${prevRsi} -> ${rsi} < ${config.overbought})`,
        [
          `RSI Overbought Rejection at ${rsi} (Crossed below ${config.overbought})`,
          `RSI broke downward from previous ${prevRsi}`,
        ],
        isRising,
        isFalling
      );
    }

    // 3. Sustained Bearish Momentum Continuation (block if actively hooking up with green reversal candle)
    if (rsi <= config.oversold && !(isRising && prevRsi !== null && rsi - prevRsi >= 2.0 && isBullCandle)) {
      return buildResult(
        'DOWN',
        -config.weight * 2,
        `RSI sustained bearish momentum expansion at ${rsi} (<= ${config.oversold})`,
        [`RSI Strong Bearish Momentum Expansion at ${rsi} (Threshold: <= ${config.oversold})`],
        isRising,
        isFalling
      );
    }

    // 4. Sustained Bullish Momentum Continuation (block only on sharp reversal drop with red candle; preserves small dips)
    if (rsi >= config.overbought && !(isFalling && prevRsi !== null && prevRsi - rsi >= 2.0 && isBearCandle)) {
      return buildResult(
        'UP',
        config.weight * 2,
        `RSI sustained bullish momentum expansion at ${rsi} (>= ${config.overbought})`,
        [`RSI Strong Bullish Momentum Expansion at ${rsi} (Threshold: >= ${config.overbought})`],
        isRising,
        isFalling
      );
    }

    // 5. Centerline Expansion Bias (55 / 45)
    if (rsi > 55 && prevRsi !== null && prevRsi <= 55 && isBullCandle) {
      return buildResult(
        'UP',
        config.weight * 1,
        `RSI bullish centerline expansion crossed above 55 (${prevRsi} -> ${rsi})`,
        [`RSI bullish centerline expansion crossed above 55 (${rsi})`],
        isRising,
        isFalling
      );
    }

    if (rsi < 45 && prevRsi !== null && prevRsi >= 45 && isBearCandle) {
      return buildResult(
        'DOWN',
        -config.weight * 1,
        `RSI bearish centerline expansion crossed below 45 (${prevRsi} -> ${rsi})`,
        [`RSI bearish centerline expansion crossed below 45 (${rsi})`],
        isRising,
        isFalling
      );
    }

    return buildResult(
      'WAIT',
      0,
      'RSI equilibrium',
      [`RSI within neutral oscillator equilibrium (${rsi})`],
      isRising,
      isFalling
    );
  }
}
