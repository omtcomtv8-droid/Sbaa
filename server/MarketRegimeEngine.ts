import { Candle, MarketRegime } from './types';
import { calculateADX, calculateATR, calculateBollingerBands, calculateEMA } from './indicators';
import { TrendAnalysisEngine } from './TrendAnalysisEngine';

export interface MarketRegimeMetrics {
  adx: number | null;
  plusDI: number | null;
  minusDI: number | null;
  atr: number | null;
  averageAtr: number | null;
  atrRatio: number | null;
  bandwidth: number | null;
  dynamicSqueezeThreshold: number | null;
  emaSpreadAtr: number | null;
  emaFlipRecent: boolean;
  structureState: string;
}

export interface MarketRegimeResult {
  regime: MarketRegime;
  label: string;
  labelAr: string;
  description: string;
  descriptionAr: string;
  trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  recommendedStrategies: string[];
  adxValue: number | null;
  volatilityState: 'HIGH' | 'NORMAL' | 'LOW';
  bandwidth: number | null;
  metrics: MarketRegimeMetrics;
}

export class MarketRegimeEngine {
  /**
   * Classifies current market state objectively from real historical closed candles only
   * (zero future lookahead). Distills 6 canonical regimes:
   * TRENDING_UP | TRENDING_DOWN | RANGING | HIGH_VOLATILITY | LOW_VOLATILITY | UNCERTAIN.
   */
  public static detect(candles: Candle[]): MarketRegimeResult {
    const validCandles = (candles || []).filter(
      (c) =>
        c &&
        c.isClosed !== false &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.open > 0 &&
        c.high >= Math.max(c.open, c.close) - 1e-8 &&
        c.low <= Math.min(c.open, c.close) + 1e-8
    );

    if (validCandles.length < 20) {
      return {
        regime: 'UNCERTAIN',
        label: 'Uncertain / Insufficient History',
        labelAr: 'تغير غير مؤكد / نقص بيانات (< 20 شمعة)',
        description: 'Fewer than 20 closed historical candles available to classify market regime.',
        descriptionAr: 'تتوفر أقل من 20 شمعة مغلقة لتصنيف حالة السوق بموضوعية.',
        trendBias: 'NEUTRAL',
        recommendedStrategies: ['None (Accumulating Data)'],
        adxValue: null,
        volatilityState: 'NORMAL',
        bandwidth: null,
        metrics: {
          adx: null,
          plusDI: null,
          minusDI: null,
          atr: null,
          averageAtr: null,
          atrRatio: null,
          bandwidth: null,
          dynamicSqueezeThreshold: null,
          emaSpreadAtr: null,
          emaFlipRecent: false,
          structureState: 'INSUFFICIENT',
        },
      };
    }

    const closes = validCandles.map((c) => c.close);
    const lastClose = closes[closes.length - 1];
    const adxData = calculateADX(validCandles, 14);
    const atrData = calculateATR(validCandles, 14);
    const bb = calculateBollingerBands(closes, 20, 2);
    const trendAnalysis = TrendAnalysisEngine.analyze(validCandles, 9, 21, 50);

    const ema9Curr = calculateEMA(closes, 9);
    const ema21Curr = calculateEMA(closes, 21);
    const ema9Prev3 = closes.length >= 24 ? calculateEMA(closes.slice(0, -3), 9) : null;
    const ema21Prev3 = closes.length >= 24 ? calculateEMA(closes.slice(0, -3), 21) : null;

    const emaFlipRecent = Boolean(
      ema9Curr !== null &&
        ema21Curr !== null &&
        ema9Prev3 !== null &&
        ema21Prev3 !== null &&
        Math.sign(ema9Curr - ema21Curr) !== 0 &&
        Math.sign(ema9Prev3 - ema21Prev3) !== 0 &&
        Math.sign(ema9Curr - ema21Curr) !== Math.sign(ema9Prev3 - ema21Prev3)
    );

    const atrVal = atrData?.currentATR ?? null;
    const avgAtrVal = atrData?.averageATR ?? null;
    const atrRatio =
      atrVal !== null && avgAtrVal !== null && avgAtrVal > 0
        ? Number((atrVal / avgAtrVal).toFixed(3))
        : null;

    const emaSpreadAtr =
      ema9Curr !== null && ema21Curr !== null && atrVal !== null && atrVal > 0
        ? Number((Math.abs(ema9Curr - ema21Curr) / atrVal).toFixed(3))
        : null;

    // Adaptive BB squeeze threshold scaled relative to ATR/Price (eliminates arbitrary fixed 0.001)
    const dynamicSqueezeThreshold =
      atrVal !== null && lastClose > 0
        ? Number(Math.max(0.0005, (atrVal / lastClose) * 1.6).toFixed(6))
        : 0.001;

    const volatilityState = atrData?.volatilityState ?? 'NORMAL';
    const isTrendingAdx = adxData ? adxData.adx >= 25 : false;
    const isRangingAdx = adxData ? adxData.adx < 20 : false;
    const isBandwidthSqueezed = bb ? bb.bandwidth <= dynamicSqueezeThreshold : false;

    const trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
      trendAnalysis.trendDirection === 'BULLISH'
        ? 'BULLISH'
        : trendAnalysis.trendDirection === 'BEARISH'
        ? 'BEARISH'
        : ema9Curr !== null && ema21Curr !== null
        ? ema9Curr > ema21Curr
          ? 'BULLISH'
          : ema9Curr < ema21Curr
          ? 'BEARISH'
          : 'NEUTRAL'
        : 'NEUTRAL';

    const metrics: MarketRegimeMetrics = {
      adx: adxData?.adx ?? null,
      plusDI: adxData?.plusDI ?? null,
      minusDI: adxData?.minusDI ?? null,
      atr: atrVal,
      averageAtr: avgAtrVal,
      atrRatio,
      bandwidth: bb?.bandwidth ?? null,
      dynamicSqueezeThreshold,
      emaSpreadAtr,
      emaFlipRecent,
      structureState: trendAnalysis.marketStructure.state,
    };

    // 1. High Volatility Spike / Unstable Expansion
    // Note: Only cohesive orderly trends (directional trend + STRONG ADX without extreme non-directional spike) supersede HIGH_VOLATILITY
    const hasCohesiveStrongTrend =
      trendAnalysis.trendDirection !== 'NEUTRAL' &&
      trendAnalysis.trendStrength === 'STRONG' &&
      isTrendingAdx &&
      (emaSpreadAtr === null || emaSpreadAtr >= 0.35);
    if (volatilityState === 'HIGH' && (!hasCohesiveStrongTrend || (atrRatio !== null && atrRatio >= 2.0))) {
      return {
        regime: 'HIGH_VOLATILITY',
        label: 'High Volatility',
        labelAr: 'تقلب مرتفع',
        description: `ATR expanded ${atrRatio ?? '>1.35'}x above baseline average without cohesive orderly trend structure.`,
        descriptionAr: `تقلب سعري مرتفع (نسبة ATR = ${atrRatio ?? '>1.35'}x) مع اتساع حاد في نطاق الشموع.`,
        trendBias,
        recommendedStrategies: ['breakout', 'atr_volatility', 'macd'],
        adxValue: adxData?.adx ?? null,
        volatilityState: 'HIGH',
        bandwidth: bb?.bandwidth ?? null,
        metrics,
      };
    }

    // 2. Low Volatility / Bollinger Compression Squeeze
    if (volatilityState === 'LOW' || (isBandwidthSqueezed && !isTrendingAdx)) {
      return {
        regime: 'LOW_VOLATILITY',
        label: 'Low Volatility (Squeeze)',
        labelAr: 'تقلب منخفض / انضغاط سعري',
        description: 'ATR depressed below 0.70x average or Bollinger bandwidth compressed below ATR-scaled squeeze threshold.',
        descriptionAr: 'تقلب منخفض وانضغاط في نطاق بولينجر مقارنة بمتوسط ATR.',
        trendBias,
        recommendedStrategies: ['breakout', 'darvas_box', 'bollinger_bounce'],
        adxValue: adxData?.adx ?? null,
        volatilityState: 'LOW',
        bandwidth: bb?.bandwidth ?? null,
        metrics,
      };
    }

    // 3. Uncertain Transition (recent flip or contradicting EMA vs ADX DI vs structure)
    const diConflict =
      adxData &&
      ((trendAnalysis.trendDirection === 'BULLISH' && adxData.minusDI > adxData.plusDI + 3) ||
        (trendAnalysis.trendDirection === 'BEARISH' && adxData.plusDI > adxData.minusDI + 3));
    if (
      (emaFlipRecent && !isTrendingAdx) ||
      diConflict ||
      (trendAnalysis.trendDirection === 'NEUTRAL' && adxData && adxData.adx >= 20 && adxData.adx < 25)
    ) {
      return {
        regime: 'UNCERTAIN',
        label: 'Uncertain / Trend Transition',
        labelAr: 'تغير غير مؤكد في الاتجاه',
        description: 'Recent moving-average crossover or conflicting +DI/-DI directional pressure without structure confirmation.',
        descriptionAr: 'إشارات متضاربة بين المتوسطات وزخم الاتجاه (+DI/-DI) أو تقاطع حديث غير مؤكد.',
        trendBias,
        recommendedStrategies: ['multi_confluence', 'adx_trend'],
        adxValue: adxData?.adx ?? null,
        volatilityState,
        bandwidth: bb?.bandwidth ?? null,
        metrics,
      };
    }

    // 4. Strong Bullish Trend
    if (trendAnalysis.trendDirection === 'BULLISH' && (isTrendingAdx || trendAnalysis.trendStrength === 'STRONG' || (emaSpreadAtr !== null && emaSpreadAtr >= 0.45 && trendAnalysis.marketStructure.state === 'BULLISH_STRUCTURE'))) {
      return {
        regime: 'TRENDING_UP',
        label: 'Trending Up (Bullish)',
        labelAr: 'اتجاه صاعد',
        description: 'EMA alignment, directional strength (ADX/+DI), and HH/HL structure confirm sustained bullish trend.',
        descriptionAr: 'اتجاه صاعد مؤكد بتوافق المتوسطات وقوة الاتجاه (+DI > -DI) وهيكل قمم وقيعان صاعدة.',
        trendBias: 'BULLISH',
        recommendedStrategies: ['ema_trend', 'supertrend', 'ma_alignment', 'macd', 'parabolic_sar'],
        adxValue: adxData?.adx ?? null,
        volatilityState,
        bandwidth: bb?.bandwidth ?? null,
        metrics,
      };
    }

    // 5. Strong Bearish Trend
    if (trendAnalysis.trendDirection === 'BEARISH' && (isTrendingAdx || trendAnalysis.trendStrength === 'STRONG' || (emaSpreadAtr !== null && emaSpreadAtr >= 0.45 && trendAnalysis.marketStructure.state === 'BEARISH_STRUCTURE'))) {
      return {
        regime: 'TRENDING_DOWN',
        label: 'Trending Down (Bearish)',
        labelAr: 'اتجاه هابط',
        description: 'Bearish EMA alignment, -DI dominance, and LH/LL market structure confirm downward trend.',
        descriptionAr: 'اتجاه هابط مؤكد بتوافق المتوسطات وقوة البيع (-DI > +DI) وهيكل قمم وقيعان هابطة.',
        trendBias: 'BEARISH',
        recommendedStrategies: ['ema_trend', 'supertrend', 'ma_alignment', 'macd', 'parabolic_sar'],
        adxValue: adxData?.adx ?? null,
        volatilityState,
        bandwidth: bb?.bandwidth ?? null,
        metrics,
      };
    }

    // 6. Ranging / Range-Bound
    if (isRangingAdx || trendAnalysis.marketStructure.state === 'RANGING_STRUCTURE' || (emaSpreadAtr !== null && emaSpreadAtr < 0.35)) {
      return {
        regime: 'RANGING',
        label: 'Range-Bound / Consolidating',
        labelAr: 'سوق عرضي',
        description: 'ADX below 20 and compressed EMA spread indicate horizontal oscillation without directional trend.',
        descriptionAr: 'سوق عرضي متذبذب أفقياً (ADX < 20 وتقارب المتوسطات) دون سيطرة اتجاهية.',
        trendBias: 'NEUTRAL',
        recommendedStrategies: ['bollinger_bounce', 'rsi_reversal', 'stochastic', 'cci_strategy', 'support_resistance'],
        adxValue: adxData?.adx ?? null,
        volatilityState,
        bandwidth: bb?.bandwidth ?? null,
        metrics,
      };
    }

    // Fallback Uncertain / Transition
    return {
      regime: 'UNCERTAIN',
      label: 'Uncertain / Transition',
      labelAr: 'تغير غير مؤكد في الاتجاه',
      description: 'Mixed technical signals without clear trend dominance or horizontal range confinement.',
      descriptionAr: 'حالة انتقالية غير مؤكدة بين الاتجاه والتذبذب العرضي.',
      trendBias,
      recommendedStrategies: ['multi_confluence', 'adx_trend'],
      adxValue: adxData?.adx ?? null,
      volatilityState,
      bandwidth: bb?.bandwidth ?? null,
      metrics,
    };
  }
}
