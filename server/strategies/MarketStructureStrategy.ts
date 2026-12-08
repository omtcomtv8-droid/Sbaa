import { Candle, MarketStructureConfig, StrategyResult } from '../types';
import { TrendAnalysisEngine } from '../TrendAnalysisEngine';

export class MarketStructureStrategy {
  public static evaluate(candles: Candle[], config: MarketStructureConfig): StrategyResult {
    const candleTimestamp = candles.length > 0 ? candles[candles.length - 1].time : 0;

    if (!config.enabled) {
      return {
        strategyId: 'market_structure',
        strategyName: 'Market Structure',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Strategy disabled in settings'],
        candleTimestamp,
        dataValid: true,
      };
    }

    if (candles.length < 20) {
      return {
        strategyId: 'market_structure',
        strategyName: 'Market Structure',
        signal: 'WAIT',
        score: 0,
        weight: config.weight,
        reasons: ['Accumulating candles for swing structure analysis'],
        candleTimestamp,
        dataValid: false,
      };
    }

    const structure = TrendAnalysisEngine.detectMarketStructure(candles, config.swingLookback);
    const curr = candles[candles.length - 1];
    const isBullCandle = curr.close > curr.open;
    const isBearCandle = curr.close < curr.open;

    const bullOk = structure.state === 'BULLISH_STRUCTURE' && isBullCandle;
    const bearOk = structure.state === 'BEARISH_STRUCTURE' && isBearCandle;

    const bullishConditions = [
      { id: 'ms_hh_hl', name: 'Higher Highs & Higher Lows Structure', satisfied: structure.state === 'BULLISH_STRUCTURE', weight: 65, isMandatory: true },
      { id: 'ms_bull_candle', name: 'Bullish Structural Continuation Candle', satisfied: isBullCandle, weight: 35, isMandatory: true },
    ];
    const bearishConditions = [
      { id: 'ms_lh_ll', name: 'Lower Highs & Lower Lows Structure', satisfied: structure.state === 'BEARISH_STRUCTURE', weight: 65, isMandatory: true },
      { id: 'ms_bear_candle', name: 'Bearish Structural Continuation Candle', satisfied: isBearCandle, weight: 35, isMandatory: true },
    ];
    const bullishScore = bullishConditions.reduce((a, c) => a + (c.satisfied ? c.weight : 0), 0);
    const bearishScore = bearishConditions.reduce((a, c) => a + (c.satisfied ? c.weight : 0), 0);

    if (bullOk) {
      return {
        strategyId: 'market_structure',
        strategyName: 'Market Structure',
        signal: 'UP',
        score: config.weight * 2,
        weight: config.weight,
        reasons: [
          'Confirmed Bullish Market Structure: Higher Highs (HH) & Higher Lows (HL)',
          structure.details,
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

    if (bearOk) {
      return {
        strategyId: 'market_structure',
        strategyName: 'Market Structure',
        signal: 'DOWN',
        score: -config.weight * 2,
        weight: config.weight,
        reasons: [
          'Confirmed Bearish Market Structure: Lower Highs (LH) & Lower Lows (LL)',
          structure.details,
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
      strategyId: 'market_structure',
      strategyName: 'Market Structure',
      signal: 'WAIT',
      score: 0,
      weight: config.weight,
      reasons: [
        'Market structure neutral or awaiting aligned candle confirmation',
        structure.details,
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
