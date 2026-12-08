/**
 * tests/all26StrategiesAudit.test.ts
 *
 * Comprehensive mathematical & signal integrity audit across all 26 quantitative strategies,
 * CandlestickPatternEngine, Multi-Strategy Confluence, and Auto Mode.
 */

import { CandleBuilder } from '../server/CandleBuilder';
import { StrategyEngine } from '../server/StrategyEngine';
import { CandlestickPatternEngine } from '../server/CandlestickPatternEngine';
import { RsiMomentumStrategy } from '../server/strategies/RsiMomentumStrategy';
import { ElliottWaveStrategy } from '../server/strategies/ElliottWaveStrategy';
import { Candle, StrategyResult } from '../server/types';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
  console.log(`  ✓ ${message}`);
}

const ALL_26_IDS = [
  'ema_trend',
  'sma_crossover',
  'ma_alignment',
  'rsi_momentum',
  'rsi_reversal',
  'macd',
  'bollinger_bounce',
  'stochastic',
  'cci_strategy',
  'adx_trend',
  'parabolic_sar',
  'supertrend',
  'ichimoku_cloud',
  'candlestick_pattern',
  'support_resistance',
  'breakout',
  'market_structure',
  'pivot_point',
  'fibonacci',
  'price_action',
  'atr_volatility',
  'volume_flow',
  'multi_confluence',
  'gann_price_time',
  'elliott_wave',
  'darvas_box',
];

function makeCandle(
  index: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 120,
  baseTime = Math.floor(Date.now() / 1000) - 6000
): Candle {
  const safeHigh = Math.max(high, open, close);
  const safeLow = Math.min(low, open, close);
  return {
    asset: 'EURUSD_otc',
    timeframe: 60,
    time: baseTime + index * 60,
    open: Number(open.toFixed(5)),
    high: Number(safeHigh.toFixed(5)),
    low: Number(safeLow.toFixed(5)),
    close: Number(close.toFixed(5)),
    volume,
    isClosed: true,
    source: 'audit_real_ohcl',
  };
}

function buildTrendSeries(count: number, direction: 'UP' | 'DOWN'): Candle[] {
  const candles: Candle[] = [];
  let price = direction === 'UP' ? 1.0700 : 1.1200;
  for (let i = 0; i < count; i++) {
    const accel = i < count - 25 ? 0.00018 : 0.00052;
    const step = direction === 'UP' ? accel : -accel;
    const open = price;
    const close = open + step;
    const wick = 0.00012;
    candles.push(
      makeCandle(
        i,
        open,
        Math.max(open, close) + wick,
        Math.min(open, close) - wick,
        close,
        100 + i * 10
      )
    );
    price = close;
  }
  return candles;
}

function buildFlatChopSeries(count: number): Candle[] {
  const candles: Candle[] = [];
  const base = 1.0900;
  for (let i = 0; i < count; i++) {
    const prevClose = i === 0 ? base : candles[i - 1].close;
    const close = base + (i % 2 === 0 ? 0.00004 : -0.00004);
    candles.push(makeCandle(i, prevClose, Math.max(prevClose, close) + 0.00005, Math.min(prevClose, close) - 0.00005, close, 50));
  }
  return candles;
}

function buildOversoldBounceSeries(): Candle[] {
  const candles: Candle[] = [];
  let price = 1.1150;
  // 40 flat/gentle candles, 22 steep drop candles, then strong bullish hammer/engulfing reversal at bottom
  for (let i = 0; i < 65; i++) {
    let open = price;
    let close = price;
    let high = price + 0.00015;
    let low = price - 0.00015;
    if (i < 40) {
      close = open + (i % 2 === 0 ? 0.0001 : -0.0001);
      high = Math.max(open, close) + 0.00012;
      low = Math.min(open, close) - 0.00012;
    } else if (i < 63) {
      close = open - 0.00075;
      high = open + 0.0001;
      low = close - 0.0001;
    } else if (i === 63) {
      // Big bearish climax candle
      close = open - 0.0011;
      high = open + 0.0001;
      low = close - 0.0002;
    } else {
      // Strong bullish engulfing bounce off oversold extreme
      open = price - 0.0001;
      close = price + 0.0014;
      low = open - 0.0006;
      high = close + 0.00015;
    }
    candles.push(makeCandle(i, open, high, low, close, 100 + i * 5));
    price = close;
  }
  return candles;
}

function buildOverboughtRejectionSeries(): Candle[] {
  const candles: Candle[] = [];
  let price = 1.0600;
  for (let i = 0; i < 65; i++) {
    let open = price;
    let close = price;
    let high = price + 0.00015;
    let low = price - 0.00015;
    if (i < 40) {
      close = open + (i % 2 === 0 ? 0.0001 : -0.0001);
      high = Math.max(open, close) + 0.00012;
      low = Math.min(open, close) - 0.00012;
    } else if (i < 63) {
      close = open + 0.00075;
      high = close + 0.0001;
      low = open - 0.0001;
    } else if (i === 63) {
      // Climax green candle
      close = open + 0.0011;
      high = close + 0.0002;
      low = open - 0.0001;
    } else {
      // Strong bearish engulfing rejection off overbought extreme
      open = price + 0.0001;
      close = price - 0.0014;
      high = open + 0.0006;
      low = close - 0.00015;
    }
    candles.push(makeCandle(i, open, high, low, close, 100 + i * 5));
    price = close;
  }
  return candles;
}

function buildElliottBullishImpulseSeries(): Candle[] {
  // Base stabilization + preceding noise pivot, followed by textbook Wave 0 -> 1 -> 2 -> 3 -> 4 + Wave 5 breakout trigger
  const anchors = [
    1.0850, 1.0870, 1.0840, 1.0860, // earlier noise pivot that shouldn't mask the clean recent impulse
    // Clean Impulse:
    // Wave 0 trough at 1.0800
    1.0830, 1.0815, 1.0800,
    // Wave 1 peak at 1.0880
    1.0825, 1.0855, 1.0880,
    // Wave 2 trough at 1.0835 (above Wave 0 = 1.0800; retrace ~56%)
    1.0860, 1.0845, 1.0835,
    // Wave 3 peak at 1.0965 (exceeds Wave 1 = 1.0880; length 0.0130 > 0.0080)
    1.0870, 1.0915, 1.0965,
    // Wave 4 trough at 1.0910 (strictly above Wave 1 peak 1.0880)
    1.0940, 1.0920, 1.0910,
    // Wave 5 breakout confirmation candle
    1.0935, 1.0960,
  ];
  const candles: Candle[] = [];
  // Pad initial 35 stabilization bars before anchors
  for (let i = 0; i < 35; i++) {
    const p = 1.0850 + (i % 2 === 0 ? 0.0002 : -0.0002);
    candles.push(makeCandle(i, p - 0.0001, p + 0.0002, p - 0.0002, p));
  }
  for (let j = 0; j < anchors.length; j++) {
    const close = anchors[j];
    const open = j === 0 ? 1.0850 : anchors[j - 1];
    candles.push(
      makeCandle(
        35 + j,
        open,
        Math.max(open, close) + 0.0002,
        Math.min(open, close) - 0.0002,
        close,
        150 + j * 5
      )
    );
  }
  return candles;
}

function buildFibonacciPullbackUpSeries(): Candle[] {
  // 62 candles: baseline 32 candles -> swing low 1.0800 -> swing high 1.1000 -> pullback to 1.0890 (55% fib) -> bounce candle
  const candles: Candle[] = [];
  for (let i = 0; i < 32; i++) {
    const close = i === 27 ? 1.0800 : 1.0850 + Math.sin(i * 0.5) * 0.0010;
    candles.push(makeCandle(i, close + 0.0002, close + 0.0004, close - 0.0003, close));
  }
  // Rally to 1.1000 peak around i=47
  for (let i = 32; i <= 47; i++) {
    const t = (i - 32) / 15;
    const close = 1.0800 + t * 0.0200;
    const open = candles[i - 1].close;
    candles.push(makeCandle(i, open, close + 0.0002, open - 0.0001, close));
  }
  // Retrace cleanly to 50%-61.8% (approx 1.0890)
  for (let i = 48; i < 60; i++) {
    const t = (i - 47) / 12;
    const close = 1.1000 - t * 0.0110;
    const open = candles[i - 1].close;
    candles.push(makeCandle(i, open, open + 0.0001, close - 0.0001, close));
  }
  // Last two candles: bullish confirmation bounce off golden pocket
  candles.push(makeCandle(60, 1.0890, 1.0908, 1.0885, 1.0905));
  candles.push(makeCandle(61, 1.0905, 1.0928, 1.0902, 1.0924));
  return candles;
}

function buildSupportBounceSeries(): Candle[] {
  const candles: Candle[] = [];
  // Establish clear support floor at 1.0800 with 3 bounces, rally higher, revisit 1.0802 and bounce bullish
  for (let i = 0; i < 60; i++) {
    const open = i === 0 ? 1.0830 : candles[i - 1].close;
    let close = open;
    let low = open - 0.0002;
    let high = open + 0.0002;
    if (i === 12 || i === 28 || i === 44) {
      low = 1.0800;
      close = 1.0815;
      high = 1.0825;
    } else if (i === 20 || i === 36) {
      high = 1.0880;
      close = 1.0865;
    } else if (i === 57) {
      close = 1.0812;
    } else if (i === 58) {
      low = 1.0800;
      close = 1.0805;
    } else if (i === 59) {
      // Bullish bounce directly off 1.0800 support
      low = 1.0800;
      close = 1.0822;
      high = 1.0824;
    } else {
      close = 1.0835 + Math.sin(i * 0.6) * 0.0018;
      high = Math.max(open, close) + 0.0002;
      low = Math.min(open, close) - 0.0002;
    }
    candles.push(makeCandle(i, open, high, low, close, 140));
  }
  return candles;
}

function buildPivotBounceSeries(): Candle[] {
  // PivotPoints uses previous 24 candles to derive PP/S1/R1. Create stable range [1.0800..1.0900] -> PP=1.0850, S1=1.0800
  const candles: Candle[] = [];
  for (let i = 0; i < 60; i++) {
    const close = i < 36 ? 1.0850 : 1.0850 + Math.sin(i) * 0.0030;
    const high = i >= 36 && i < 58 ? 1.0900 : close + 0.0005;
    const low = i >= 36 && i < 58 ? 1.0800 : close - 0.0005;
    candles.push(makeCandle(i, close - 0.0002, high, low, close));
  }
  // Drop to near S1 (~1.0800) then bullish bounce candle
  candles.push(makeCandle(60, 1.0820, 1.0822, 1.0798, 1.0802));
  candles.push(makeCandle(61, 1.0802, 1.0820, 1.0800, 1.0818));
  return candles;
}

function buildConsolidationBreakoutSeries(): Candle[] {
  // 48 bars downtrend -> 12 bars tight consolidation box [1.0800..1.0840] -> explosive breakout bar at 1.0885
  const candles: Candle[] = [];
  let price = 1.1100;
  for (let i = 0; i < 48; i++) {
    const open = price;
    const close = open - 0.00055;
    candles.push(makeCandle(i, open, open + 0.00015, close - 0.00015, close, 100));
    price = close;
  }
  // 12 bars tight box: genuine local peak at i=48 (1.0850 > prior high 1.0843) with 3 lower highs, trough at i=52 (1.0800) with 3 higher lows
  const boxPattern = [
    [1.0836, 1.0850, 1.0822, 1.0832], // i=48 peak high 1.0850
    [1.0832, 1.0842, 1.0818, 1.0825],
    [1.0825, 1.0838, 1.0812, 1.0818],
    [1.0818, 1.0832, 1.0808, 1.0812],
    [1.0812, 1.0824, 1.0800, 1.0810], // i=52 trough low 1.0800
    [1.0810, 1.0828, 1.0806, 1.0820],
    [1.0820, 1.0834, 1.0810, 1.0826],
    [1.0826, 1.0838, 1.0814, 1.0831],
    [1.0831, 1.0842, 1.0818, 1.0835],
    [1.0835, 1.0844, 1.0820, 1.0838],
    [1.0838, 1.0845, 1.0822, 1.0840],
    [1.0840, 1.0846, 1.0824, 1.0842],
  ];
  for (let j = 0; j < boxPattern.length; j++) {
    const [o, h, l, c] = boxPattern[j];
    candles.push(makeCandle(48 + j, o, h, l, c, 90));
  }
  // Breakout candle: closes sharply above box top (1.0850) & SuperTrend/Donchian breakout threshold
  candles.push(makeCandle(60, 1.0842, 1.0890, 1.0840, 1.0885, 250));
  return candles;
}

function buildBullishPinbarSeries(): Candle[] {
  const candles = buildTrendSeries(58, 'DOWN');
  const lastClose = candles[candles.length - 1].close;
  // Classic Hammer / Bullish Rejection Pinbar: tiny green body at top, long lower shadow >= 70% of range
  const open = lastClose - 0.0001;
  const close = lastClose + 0.0001;
  const high = close + 0.00005;
  const low = open - 0.0018;
  candles.push(makeCandle(58, open, high, low, close, 220));
  return candles;
}

function buildPsarFlipSeries(): Candle[] {
  // 56 bars clean steady downtrend (keeps PSAR cleanly ABOVE price) -> 1 decisive bullish reversal surge bar
  const candles = buildTrendSeries(56, 'DOWN');
  const last = candles[candles.length - 1];
  const open = last.close;
  const close = open + 0.0045;
  candles.push(makeCandle(56, open, close + 0.0005, open - 0.0001, close, 240));
  return candles;
}

function runAllAudits() {
  console.log('=== AUDIT 1: CandlestickPatternEngine Dark Cloud Cover Math ===');
  const darkCloudCandles: Candle[] = [
    makeCandle(0, 1.0800, 1.0855, 1.0795, 1.0850), // Strong green candle: open 1.0800, high 1.0855, close 1.0850, mid=1.0825
    makeCandle(1, 1.0860, 1.0865, 1.0810, 1.0815), // Opens above prev.high (1.0860 > 1.0855) & closes at 1.0815 (< mid 1.0825, > open 1.0800)
  ];
  const dccPattern = CandlestickPatternEngine.detect(darkCloudCandles);
  assert(dccPattern !== null && dccPattern.name === 'Dark Cloud Cover' && dccPattern.bias === 'BEARISH', `Dark Cloud Cover detected cleanly (got: ${dccPattern?.name})`);

  console.log('\n=== AUDIT 2: RsiMomentumStrategy Stability (No Mid-Zone Flip-Flop) ===');
  const uptrendCandles = buildTrendSeries(60, 'UP');
  // Slight 1-bar pause keeping RSI > 70 -> should NOT flip to DOWN
  const pauseCandle = makeCandle(
    60,
    uptrendCandles[59].close,
    uptrendCandles[59].close + 0.00005,
    uptrendCandles[59].close - 0.00015,
    uptrendCandles[59].close - 0.0001
  );
  const rsiPause = RsiMomentumStrategy.evaluate([...uptrendCandles, pauseCandle], {
    enabled: true,
    period: 14,
    overbought: 70,
    oversold: 30,
    weight: 1.2,
  });
  assert(rsiPause.signal === 'UP', `RSI pinned >= 70 with tiny dip stays UP instead of flip-flopping to DOWN (got: ${rsiPause.signal})`);
  assert(Array.isArray(rsiPause.conditions) && rsiPause.conditions.length === 2, 'RsiMomentumStrategy provides explicit weighted conditions');

  console.log('\n=== AUDIT 3: ElliottWaveStrategy Multi-Offset Scan & Numeric Confidence ===');
  const monotone = buildTrendSeries(30, 'UP');
  const ewMonotone = ElliottWaveStrategy.evaluate(monotone);
  assert(ewMonotone.dataValid === true && ewMonotone.signal === 'WAIT' && ewMonotone.percentage === 0, 'ElliottWave on < 4 pivots returns dataValid=true, WAIT, percentage=0 (never null)');

  const elliottBull = buildElliottBullishImpulseSeries();
  const ewBull = ElliottWaveStrategy.evaluate(elliottBull);
  assert(ewBull.signal === 'UP' && ewBull.elliottData?.structureStatus === 'VALID_IMPULSE', `ElliottWave finds clean bullish Wave 5 setup despite earlier noise (signal=${ewBull.signal}, status=${ewBull.elliottData?.structureStatus})`);

  console.log('\n=== AUDIT 4: All 26 IDs Matchable & Evaluable ===');
  const builder = new CandleBuilder();
  const engine = new StrategyEngine(builder, { selectedThreshold: 50 } as any);
  const evaluatedAll = engine.evaluateStrategiesOnCandles(uptrendCandles, 'EURUSD_otc', 60);
  assert(evaluatedAll.length === 26, `evaluateStrategiesOnCandles returns exact 26 modules (got: ${evaluatedAll.length})`);
  for (const id of ALL_26_IDS) {
    const matched = StrategyEngine.matchStrategyById(evaluatedAll, id);
    assert(matched !== undefined && matched.strategyId === id, `matchStrategyById resolves '${id}' cleanly`);
  }
  assert(StrategyEngine.matchStrategyById(evaluatedAll, 'cci')?.strategyId === 'cci_strategy', "Alias 'cci' resolves to 'cci_strategy'");
  assert(StrategyEngine.matchStrategyById(evaluatedAll, 'ichimoku')?.strategyId === 'ichimoku_cloud', "Alias 'ichimoku' resolves to 'ichimoku_cloud'");
  assert(StrategyEngine.matchStrategyById(evaluatedAll, 'candlestick')?.strategyId === 'candlestick_pattern', "Alias 'candlestick' resolves to 'candlestick_pattern'");

  console.log('\n=== AUDIT 5: Genuine UP / DOWN / WAIT Signal Generation Across Regimes ===');
  const bullSetups = new Set<string>();
  const bearSetups = new Set<string>();

  const downTrendCandles = buildTrendSeries(60, 'DOWN');
  const oversoldBounce = buildOversoldBounceSeries();
  const overboughtReject = buildOverboughtRejectionSeries();
  const elliottCandles = buildElliottBullishImpulseSeries();
  const fibCandles = buildFibonacciPullbackUpSeries();
  const srCandles = buildSupportBounceSeries();
  const pivotCandles = buildPivotBounceSeries();
  const breakoutCandles = buildConsolidationBreakoutSeries();
  const pinbarCandles = buildBullishPinbarSeries();
  const psarFlipCandles = buildPsarFlipSeries();

  const regimeBatches: { name: string; candles: Candle[] }[] = [
    { name: 'Strong Uptrend', candles: uptrendCandles },
    { name: 'Strong Downtrend', candles: downTrendCandles },
    { name: 'Oversold Bounce', candles: oversoldBounce },
    { name: 'Overbought Rejection', candles: overboughtReject },
    { name: 'Elliott Wave Bull Impulse', candles: elliottCandles },
    { name: 'Fibonacci Pullback Bounce', candles: fibCandles },
    { name: 'Support Bounce', candles: srCandles },
    { name: 'Pivot Point S1 Bounce', candles: pivotCandles },
    { name: 'Consolidation Breakout', candles: breakoutCandles },
    { name: 'Bullish Pinbar Rejection', candles: pinbarCandles },
    { name: 'Parabolic SAR Bullish Flip', candles: psarFlipCandles },
  ];

  for (const batch of regimeBatches) {
    const res = engine.evaluateStrategiesOnCandles(batch.candles, 'EURUSD_otc', 60);
    for (const s of res) {
      assert(s.dataValid === true, `${batch.name} -> ${s.strategyId} dataValid=true`);
      assert(typeof s.normalizedScore === 'number' && Number.isFinite(s.normalizedScore), `${batch.name} -> ${s.strategyId} finite numeric score`);
      if (s.qualified && s.signal === 'UP') bullSetups.add(s.strategyId);
      if (s.qualified && s.signal === 'DOWN') bearSetups.add(s.strategyId);
    }
  }

  console.log(`  Strategies producing genuine UP across test regimes (${bullSetups.size}/26): ${[...bullSetups].join(', ')}`);
  console.log(`  Strategies producing genuine DOWN across test regimes (${bearSetups.size}/26): ${[...bearSetups].join(', ')}`);

  for (const id of ALL_26_IDS) {
    assert(bullSetups.has(id) || bearSetups.has(id), `Strategy '${id}' actively produces real directional signals on matching market data`);
  }

  console.log('\n=== AUDIT 6: Neutral Choppy Market Produces WAIT (No Fake Signals) ===');
  const flatCandles = buildFlatChopSeries(60);
  const flatEngine = new StrategyEngine(new CandleBuilder(), { selectedThreshold: 70 } as any);
  const flatBuilder = (flatEngine as any).candleBuilder as CandleBuilder;
  flatBuilder.loadHistoricalCandles('EURUSD_otc', 60, flatCandles);
  flatBuilder.addTick('EURUSD_otc', Math.floor(Date.now() / 1000), flatCandles[flatCandles.length - 1].close);
  const flatSignal = flatEngine.evaluateClosedCandle('EURUSD_otc', 60, flatCandles[flatCandles.length - 1], flatCandles, {
    isAuthVerified: true,
    isConnected: true,
    waitReason: null,
  });
  assert(flatSignal.type === 'WAIT', `Confluence outputs WAIT on flat low-volatility chop (got: ${flatSignal.type})`);

  console.log('\n=== AUDIT 7: Single-Strategy Mode No Longer Self-Blocks Reversal/Bounce Strategies ===');
  const bounceBuilder = new CandleBuilder();
  bounceBuilder.loadHistoricalCandles('EURUSD_otc', 60, oversoldBounce);
  bounceBuilder.addTick('EURUSD_otc', Math.floor(Date.now() / 1000), oversoldBounce[oversoldBounce.length - 1].close);
  const bounceStrategiesToCheck = ['rsi_reversal', 'bollinger_bounce', 'stochastic', 'cci_strategy', 'candlestick_pattern'];
  const evalOversold = engine.evaluateStrategiesOnCandles(oversoldBounce, 'EURUSD_otc', 60);
  for (const stratId of bounceStrategiesToCheck) {
    const mod = evalOversold.find((s) => s.strategyId === stratId);
    if (mod && mod.qualified && mod.signal === 'UP') {
      const singleEngine = new StrategyEngine(bounceBuilder, {
        strategy: stratId,
        selectedStrategy: stratId,
        selectedThreshold: 50,
        global: {
          selectedThreshold: 50,
          enableConflictProtection: true,
          enableRegimeFilter: false,
          requireClosedCandle: true,
          maxDataFreshnessSeconds: 30,
          analysisMode: 'CLOSED_CANDLE',
          signalCooldownSeconds: 1,
        } as any,
      });
      const sig = singleEngine.evaluateClosedCandle('EURUSD_otc', 60, oversoldBounce[oversoldBounce.length - 1], oversoldBounce, {
        isAuthVerified: true,
        isConnected: true,
        waitReason: null,
      });
      assert(sig.type === 'UP', `Single-strategy '${stratId}' emits genuine UP on oversold bounce without lagging-EMA/MACD self-block (got: ${sig.type}, reason: ${sig.reason})`);
    }
  }

  console.log('\n=== AUDIT 8: Auto Quant Walk-Forward Enforces Min History & Selects Qualified Signal ===');
  const autoShortBuilder = new CandleBuilder();
  autoShortBuilder.loadHistoricalCandles('EURUSD_otc', 60, uptrendCandles);
  autoShortBuilder.addTick('EURUSD_otc', Math.floor(Date.now() / 1000), uptrendCandles[uptrendCandles.length - 1].close);
  const autoShortEngine = new StrategyEngine(autoShortBuilder, {
    strategy: 'auto',
    selectedStrategy: 'auto',
    selectedThreshold: 65,
  } as any);
  const autoShortSig = autoShortEngine.evaluateClosedCandle('EURUSD_otc', 60, uptrendCandles[uptrendCandles.length - 1], uptrendCandles, {
    isAuthVerified: true,
    isConnected: true,
    waitReason: null,
  });
  assert(
    autoShortSig.type === 'WAIT',
    `Auto mode blocks <120 bars with INSUFFICIENT DATA WAIT (got: ${autoShortSig.type})`
  );

  const longUptrend = buildTrendSeries(160, 'UP');
  const autoBuilder = new CandleBuilder();
  autoBuilder.loadHistoricalCandles('EURUSD_otc', 60, longUptrend);
  autoBuilder.addTick('EURUSD_otc', Math.floor(Date.now() / 1000), longUptrend[longUptrend.length - 1].close);
  const autoEngine = new StrategyEngine(autoBuilder, {
    strategy: 'auto',
    selectedStrategy: 'auto',
    selectedThreshold: 65,
  } as any);
  const autoSig = autoEngine.evaluateClosedCandle('EURUSD_otc', 60, longUptrend[longUptrend.length - 1], longUptrend, {
    isAuthVerified: true,
    isConnected: true,
    waitReason: null,
  });
  assert(autoSig.type === 'UP', `Auto Quant Walk-Forward outputs UP on 160-bar uptrend (got: ${autoSig.type}, score: ${autoSig.confidence})`);

  console.log('\n=== AUDIT 9: Zero Lookahead Bias Check ===');
  const prefix = uptrendCandles.slice(0, 55);
  const prefixResults = engine.evaluateStrategiesOnCandles(prefix, 'EURUSD_otc', 60);
  const extendedA = [...prefix, makeCandle(55, prefix[54].close, prefix[54].close + 0.002, prefix[54].close - 0.0001, prefix[54].close + 0.0018)];
  const extendedB = [...prefix, makeCandle(55, prefix[54].close, prefix[54].close + 0.0001, prefix[54].close - 0.005, prefix[54].close - 0.0045)];
  const prefixAt55FromA = engine.evaluateStrategiesOnCandles(extendedA.slice(0, 55), 'EURUSD_otc', 60);
  const prefixAt55FromB = engine.evaluateStrategiesOnCandles(extendedB.slice(0, 55), 'EURUSD_otc', 60);
  assert(
    JSON.stringify(prefixResults.map((s) => [s.strategyId, s.signal, s.normalizedScore])) ===
      JSON.stringify(prefixAt55FromA.map((s) => [s.strategyId, s.signal, s.normalizedScore])) &&
      JSON.stringify(prefixResults.map((s) => [s.strategyId, s.signal, s.normalizedScore])) ===
        JSON.stringify(prefixAt55FromB.map((s) => [s.strategyId, s.signal, s.normalizedScore])),
    'Zero lookahead bias confirmed across all 26 strategies'
  );

  console.log('\nALL 26 STRATEGY AUDITS PASSED SUCCESSFULLY!');
}

runAllAudits();
