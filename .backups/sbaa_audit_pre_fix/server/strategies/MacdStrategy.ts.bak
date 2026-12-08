import { Candle, MacdConfig, StrategyResult } from '../types';
import { calculateMACD } from '../indicators';

export class MacdStrategy {
  public static evaluate(candles: Candle[], config: MacdConfig): StrategyResult {
    const candleTimestamp = candles.length > 0 ? candles[candles.length - 1].time : 0;

    if (!config.enabled) {
      return {
        strategyId: 'macd',
        strategyName: 'MACD Momentum',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Strategy disabled in settings'],
        candleTimestamp,
        dataValid: true,
      };
    }

    if (candles.length < config.slowPeriod + config.signalPeriod + 5) {
      return {
        strategyId: 'macd',
        strategyName: 'MACD Momentum',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: [`Accumulating candles for MACD (${config.fastPeriod}, ${config.slowPeriod}, ${config.signalPeriod})`],
        candleTimestamp,
        dataValid: false,
      };
    }

    const closes = candles.map((c) => c.close);
    const macdData = calculateMACD(closes, config.fastPeriod, config.slowPeriod, config.signalPeriod);

    if (!macdData) {
      return {
        strategyId: 'macd',
        strategyName: 'MACD Momentum',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['MACD calculating'],
        candleTimestamp,
        dataValid: false,
      };
    }

    // Previous MACD to check crossover and momentum expansion
    const prevCloses = closes.slice(0, -1);
    const prevMacd = calculateMACD(prevCloses, config.fastPeriod, config.slowPeriod, config.signalPeriod);
    const curr = candles[candles.length - 1];
    const currPrice = curr.close;
    const minHistMag = Math.max(1e-6, currPrice * 0.000015);

    const isBullishCrossover =
      prevMacd !== null &&
      prevMacd.macd <= prevMacd.signal &&
      macdData.macd > macdData.signal &&
      macdData.histogram >= minHistMag &&
      curr.close > curr.open;
    const isBearishCrossover =
      prevMacd !== null &&
      prevMacd.macd >= prevMacd.signal &&
      macdData.macd < macdData.signal &&
      macdData.histogram <= -minHistMag &&
      curr.close < curr.open;

    const isHistExpandingUp =
      prevMacd !== null ? macdData.histogram >= Math.max(0, prevMacd.histogram * 0.88) : true;
    const isHistExpandingDown =
      prevMacd !== null ? macdData.histogram <= Math.min(0, prevMacd.histogram * 0.88) : true;

    const isBullContinuation =
      macdData.histogram >= minHistMag &&
      macdData.macd > macdData.signal &&
      macdData.macd > 0 &&
      isHistExpandingUp &&
      curr.close >= curr.open;

    const isBearContinuation =
      macdData.histogram <= -minHistMag &&
      macdData.macd < macdData.signal &&
      macdData.macd < 0 &&
      isHistExpandingDown &&
      curr.close <= curr.open;

    const bullishConditions = [
      { id: 'macd_bull_cross_or_trend', name: `MACD > Signal (${macdData.macd} > ${macdData.signal})`, satisfied: macdData.macd > macdData.signal, weight: 40, isMandatory: true },
      { id: 'macd_bull_hist', name: `Histogram >= ${minHistMag.toFixed(6)} & Expanding`, satisfied: macdData.histogram >= minHistMag && (isBullishCrossover || isHistExpandingUp), weight: 35, isMandatory: true },
      { id: 'macd_bull_candle', name: `Bullish Candle Alignment`, satisfied: curr.close >= curr.open, weight: 25, isMandatory: true },
    ];

    const bearishConditions = [
      { id: 'macd_bear_cross_or_trend', name: `MACD < Signal (${macdData.macd} < ${macdData.signal})`, satisfied: macdData.macd < macdData.signal, weight: 40, isMandatory: true },
      { id: 'macd_bear_hist', name: `Histogram <= -${minHistMag.toFixed(6)} & Expanding`, satisfied: macdData.histogram <= -minHistMag && (isBearishCrossover || isHistExpandingDown), weight: 35, isMandatory: true },
      { id: 'macd_bear_candle', name: `Bearish Candle Alignment`, satisfied: curr.close <= curr.open, weight: 25, isMandatory: true },
    ];

    const bullishScore = bullishConditions.reduce((acc, c) => acc + (c.satisfied ? c.weight : 0), 0);
    const bearishScore = bearishConditions.reduce((acc, c) => acc + (c.satisfied ? c.weight : 0), 0);

    // Bullish Crossover
    if (isBullishCrossover) {
      return {
        strategyId: 'macd',
        strategyName: 'MACD Momentum',
        signal: 'UP',
        score: config.weight * 2,
        weight: config.weight,
        reasons: [
          `MACD Bullish Crossover: MACD line (${macdData.macd}) crossed above Signal (${macdData.signal})`,
          `Positive histogram impulse (+${macdData.histogram})`,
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

    if (isBearishCrossover) {
      return {
        strategyId: 'macd',
        strategyName: 'MACD Momentum',
        signal: 'DOWN',
        score: -config.weight * 2,
        weight: config.weight,
        reasons: [
          `MACD Bearish Crossover: MACD line (${macdData.macd}) crossed below Signal (${macdData.signal})`,
          `Negative histogram impulse (${macdData.histogram})`,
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

    // Strong continuing momentum
    if (isBullContinuation) {
      return {
        strategyId: 'macd',
        strategyName: 'MACD Momentum',
        signal: 'UP',
        score: config.weight * 1.5,
        weight: config.weight,
        reasons: [
          `MACD Bullish Histogram Expansion above zero line (+${macdData.histogram})`,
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

    if (isBearContinuation) {
      return {
        strategyId: 'macd',
        strategyName: 'MACD Momentum',
        signal: 'DOWN',
        score: -config.weight * 1.5,
        weight: config.weight,
        reasons: [
          `MACD Bearish Histogram Expansion below zero line (${macdData.histogram})`,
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
      strategyId: 'macd',
      strategyName: 'MACD Momentum',
      signal: 'WAIT',
      score: 0,
      weight: config.weight,
      reasons: [`MACD converging or lacking candle confirmation (Hist: ${macdData.histogram})`],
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
