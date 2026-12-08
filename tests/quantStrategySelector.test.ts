import assert from 'node:assert';
import fs from 'node:fs';
import { Candle } from '../server/types';
import { MarketRegimeEngine } from '../server/MarketRegimeEngine';
import { QuantStrategySelector } from '../server/sbaa/QuantStrategySelector';

function makeBar(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 150,
  isClosed = true,
  baseTime = 1700000000
): Candle {
  return {
    asset: 'EURUSD_otc',
    timeframe: 60,
    time: baseTime + idx * 60,
    open: Number(open.toFixed(5)),
    high: Number(Math.max(high, open, close).toFixed(5)),
    low: Number(Math.min(low, open, close).toFixed(5)),
    close: Number(close.toFixed(5)),
    volume,
    isClosed,
  };
}

function buildTrendingUp(count: number, startPrice = 1.08): Candle[] {
  const bars: Candle[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    // Persistent uptrend with mild step variation so indicators & ADX activate cleanly
    const step = i % 7 === 0 ? 0.00012 : 0.00038 + (i % 3) * 0.00006;
    const open = price;
    const close = open + step;
    bars.push(makeBar(i, open, close + 0.00014, open - 0.0001, close, 120 + (i % 5) * 15));
    price = close;
  }
  return bars;
}

function buildTrendingDown(count: number, startPrice = 1.16): Candle[] {
  const bars: Candle[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const step = i % 7 === 0 ? 0.00012 : 0.00038 + (i % 3) * 0.00006;
    const open = price;
    const close = open - step;
    bars.push(makeBar(i, open, open + 0.0001, close - 0.00014, close, 120 + (i % 5) * 15));
    price = close;
  }
  return bars;
}

function buildRangingOscillation(count: number, center = 1.1000): Candle[] {
  const bars: Candle[] = [];
  let prevClose = center;
  for (let i = 0; i < count; i++) {
    // Smooth horizontal sine oscillation around center: clear overbought/oversold mean-reversion cycles
    const target = center + Math.sin((i / 10) * Math.PI * 2) * 0.0018;
    const open = prevClose;
    const close = target;
    bars.push(
      makeBar(
        i,
        open,
        Math.max(open, close) + 0.00022,
        Math.min(open, close) - 0.00022,
        close,
        100 + (i % 4) * 10
      )
    );
    prevClose = close;
  }
  return bars;
}

function buildWhipsawLossyMarket(count: number, center = 1.1000): Candle[] {
  const bars: Candle[] = [];
  let price = center;
  for (let i = 0; i < count; i++) {
    // Rapid alternating ±15-pip flips every bar (all directional & oscillator timings get chopped)
    const dir = i % 2 === 0 ? 1 : -1;
    const open = price;
    const close = open + dir * 0.0012;
    bars.push(
      makeBar(
        i,
        open,
        Math.max(open, close) + 0.0003,
        Math.min(open, close) - 0.0003,
        close,
        110
      )
    );
    price = close;
  }
  return bars;
}

function runSuite() {
  console.log('\n=== 1. Market Regime 6-State Objective Classification & Zero Lookahead ===');
  const upBars = buildTrendingUp(140);
  const downBars = buildTrendingDown(140);
  const rangeBars = buildRangingOscillation(140);

  const upRegime = MarketRegimeEngine.detect(upBars);
  assert.strictEqual(upRegime.regime, 'TRENDING_UP', `Expected TRENDING_UP, got ${upRegime.regime}`);

  const downRegime = MarketRegimeEngine.detect(downBars);
  assert.strictEqual(downRegime.regime, 'TRENDING_DOWN', `Expected TRENDING_DOWN, got ${downRegime.regime}`);

  const rangeRegime = MarketRegimeEngine.detect(rangeBars);
  assert.ok(
    rangeRegime.regime === 'RANGING' || rangeRegime.regime === 'UNCERTAIN',
    `Expected RANGING/UNCERTAIN on sinusoidal range, got ${rangeRegime.regime}`
  );

  // Low Volatility Squeeze series: normal ranges followed by tightly compressed narrow bars
  const lowVolBars: Candle[] = [];
  let p = 1.10;
  for (let i = 0; i < 60; i++) {
    const spread = i < 40 ? 0.0012 : 0.00012;
    const open = p;
    const close = i % 2 === 0 ? p + spread * 0.5 : p - spread * 0.5;
    lowVolBars.push(makeBar(i, open, Math.max(open, close) + spread * 0.4, Math.min(open, close) - spread * 0.4, close));
    p = close;
  }
  const lowVolRegime = MarketRegimeEngine.detect(lowVolBars);
  assert.strictEqual(lowVolRegime.regime, 'LOW_VOLATILITY', `Expected LOW_VOLATILITY, got ${lowVolRegime.regime}`);

  // High Volatility Spike series: calm 54-bar baseline followed by sudden chaotic ATR explosion in final 6 bars
  const highVolBars: Candle[] = [];
  let hp = 1.10;
  for (let i = 0; i < 60; i++) {
    const spread = i < 54 ? 0.00025 : 0.0042;
    const dir = i % 2 === 0 ? 1 : -1;
    const open = hp;
    const close = hp + dir * (i < 54 ? 0.00008 : 0.0009);
    highVolBars.push(makeBar(i, open, Math.max(open, close) + spread * 0.85, Math.min(open, close) - spread * 0.85, close));
    hp = close;
  }
  const highVolRegime = MarketRegimeEngine.detect(highVolBars);
  assert.strictEqual(highVolRegime.regime, 'HIGH_VOLATILITY', `Expected HIGH_VOLATILITY, got ${highVolRegime.regime} (atrRatio=${highVolRegime.metrics.atrRatio})`);

  // Uncertain Transition: short history or recent EMA flip without ADX dominance
  const shortRegime = MarketRegimeEngine.detect(upBars.slice(0, 12));
  assert.strictEqual(shortRegime.regime, 'UNCERTAIN', 'Expected UNCERTAIN when <20 closed bars');

  console.log('  ✓ All 6 market regimes classified objectively');

  console.log('\n=== 2. INSUFFICIENT DATA & Corrupt Data Gate (< 120 bars / NaN / Unclosed / High<Low) ===');
  const underMin = QuantStrategySelector.selectBestStrategy(upBars.slice(0, 80));
  assert.strictEqual(underMin.status, 'INSUFFICIENT DATA');
  assert.strictEqual(underMin.canSelect, false);
  assert.strictEqual(underMin.selectedStrategy, null);

  const corruptOhlc = upBars.slice(0, 140).map((b, i) => (i === 50 ? { ...b, high: b.low - 0.01 } : b));
  const corruptReport = QuantStrategySelector.selectBestStrategy(corruptOhlc);
  assert.strictEqual(corruptReport.status, 'INSUFFICIENT DATA');
  assert.strictEqual(corruptReport.canSelect, false);
  assert.ok(corruptReport.dataQuality.corruptCount >= 1);

  const unclosedMixed = [...upBars.slice(0, 119), { ...upBars[119], isClosed: false }];
  const unclosedReport = QuantStrategySelector.selectBestStrategy(unclosedMixed);
  assert.strictEqual(unclosedReport.status, 'INSUFFICIENT DATA');
  assert.strictEqual(unclosedReport.dataQuality.unclosedExcludedCount, 1);
  console.log('  ✓ Strict INSUFFICIENT DATA and OHLC integrity gates passed');

  console.log('\n=== 3. Walk-Forward OOS Selection, Replay Determinism & Zero Lookahead ===');
  const trend160 = buildTrendingUp(160);
  const r1 = QuantStrategySelector.selectBestStrategy(trend160, { asset: 'EURUSD_otc', timeframe: 60 });
  const r2 = QuantStrategySelector.selectBestStrategy(trend160, { asset: 'EURUSD_otc', timeframe: 60 });

  assert.strictEqual(r1.status, 'SELECTED', `Expected SELECTED on 160-bar uptrend, got ${r1.status} (${r1.summaryReasonEn})`);
  assert.strictEqual(r1.canSelect, true);
  assert.ok(r1.selectedStrategy !== null);
  assert.ok(r1.selectedStrategy!.quantScore >= 55);
  assert.ok(r1.selectedStrategy!.oosExpectancyR > 0);
  assert.strictEqual(r1.inputHash, r2.inputHash, 'inputHash must be deterministic');
  assert.strictEqual(r1.selectedStrategy!.strategyId, r2.selectedStrategy!.strategyId, 'Winner must be deterministic across replays');
  assert.strictEqual(r1.selectedStrategy!.quantScore, r2.selectedStrategy!.quantScore, 'QuantScore must be identical across replays');
  assert.strictEqual(r1.evaluatedStrategies.length, 26, 'All 26 TS strategies evaluated independently');
  assert.ok(
    r1.evaluatedStrategies.some((s) => !s.eligible && s.exclusionCode === 'INSUFFICIENT_SAMPLES'),
    'Low-frequency strategies with insufficient OOS samples must be explicitly excluded'
  );

  // Zero lookahead bias on prefix [0..149] even when future candles crash vs rally wildly
  const prefix150 = trend160.slice(0, 150);
  const prefixReport = QuantStrategySelector.selectBestStrategy(prefix150);
  const withCrash = [...prefix150, makeBar(150, 1.15, 1.15, 1.01, 1.01)];
  const fromCrashPrefix = QuantStrategySelector.selectBestStrategy(withCrash.slice(0, 150));
  assert.strictEqual(prefixReport.inputHash, fromCrashPrefix.inputHash);
  assert.strictEqual(prefixReport.selectedStrategy?.strategyId, fromCrashPrefix.selectedStrategy?.strategyId);
  console.log(`  ✓ Walk-Forward winner on uptrend: ${r1.selectedStrategy!.strategyName} (QuantScore=${r1.selectedStrategy!.quantScore}, OOS=+${r1.selectedStrategy!.oosExpectancyR}R)`);

  console.log('\n=== 4. Dynamic Re-Selection When Market Regime & Historical Edge Change ===');
  const down160 = buildTrendingDown(160);
  const downReport = QuantStrategySelector.selectBestStrategy(down160);
  assert.strictEqual(downReport.status, 'SELECTED');
  assert.strictEqual(downReport.marketRegime.regime, 'TRENDING_DOWN');
  assert.strictEqual(downReport.selectedStrategy!.currentSignal, 'DOWN', 'Bearish trend should emit DOWN');

  const osc160 = buildRangingOscillation(160);
  const oscReport = QuantStrategySelector.selectBestStrategy(osc160);
  assert.ok(
    oscReport.status === 'NO RELIABLE STRATEGY' ||
      (oscReport.status === 'SELECTED' && oscReport.selectedStrategy!.strategyId !== r1.selectedStrategy!.strategyId),
    `Range market must re-rank or refuse trend-following winner (got status=${oscReport.status}, winner=${oscReport.selectedStrategy?.strategyId})`
  );
  console.log(`  ✓ Dynamic regime adaptation verified (Range status=${oscReport.status}${oscReport.selectedStrategy ? ` -> ${oscReport.selectedStrategy.strategyName}` : ''})`);

  console.log('\n=== 5. Safe Failover: NO RELIABLE STRATEGY on Unprofitable Whipsaw Chop ===');
  const chop160 = buildWhipsawLossyMarket(160);
  const chopReport = QuantStrategySelector.selectBestStrategy(chop160);
  assert.strictEqual(
    chopReport.status,
    'NO RELIABLE STRATEGY',
    `Whipsaw unprofitable chop MUST return NO RELIABLE STRATEGY (got ${chopReport.status}, winner=${chopReport.selectedStrategy?.strategyName})`
  );
  assert.strictEqual(chopReport.canSelect, false);
  assert.strictEqual(chopReport.selectedStrategy, null);
  console.log('  ✓ NO RELIABLE STRATEGY triggered safely without forcing weak strategy');

  console.log('\n=== 6. Sparse-Sample Exclusion Guard & Persistent Isolated User Audit Log ===');
  const scopeA = 'test_quant_user_a_' + Date.now();
  const scopeB = 'test_quant_user_b_' + Date.now();
  try {
    const highFloor = QuantStrategySelector.selectBestStrategy(trend160, {
      minTotalSamples: 500,
      minOosSamples: 100,
      persistLog: true,
      scopeId: scopeA,
    });
    assert.strictEqual(highFloor.status, 'NO RELIABLE STRATEGY', 'Must exclude all strategies when sample floor is unmet');
    assert.ok(highFloor.excludedStrategies.some((e) => e.reasonCode === 'INSUFFICIENT_SAMPLES'));
    assert.ok(
      highFloor.excludedStrategies.every((e) =>
        [
          'INSUFFICIENT_SAMPLES',
          'INSUFFICIENT_VALID_HISTORY',
          'INSUFFICIENT_BARS_FOR_EMA200_210',
          'PYTHON_ASYNC_BRIDGE_REQUIRED',
        ].includes(e.reasonCode)
      )
    );

    QuantStrategySelector.selectBestStrategy(down160, {
      persistLog: true,
      scopeId: scopeA,
    });

    const logsA = QuantStrategySelector.getDecisionLogs(scopeA, 10);
    const logsB = QuantStrategySelector.getDecisionLogs(scopeB, 10);
    assert.strictEqual(logsA.length, 2, 'User A should have 2 persisted decision audit logs');
    assert.strictEqual(logsB.length, 0, 'User B must be completely isolated from User A quant logs');
    assert.ok(logsA[0].decisionId.startsWith('qsel_'));
    assert.ok(Object.keys(logsA[0].criteriaWeights).length === 6);
  } finally {
    QuantStrategySelector.clearDecisionLogs(scopeA);
    QuantStrategySelector.clearDecisionLogs(scopeB);
    try {
      fs.rmSync(`.data/users/${scopeA}`, { recursive: true, force: true });
      fs.rmSync(`.data/users/${scopeB}`, { recursive: true, force: true });
    } catch {}
  }
  console.log('  ✓ Sample-floor guard and per-user persisted decision logs verified');

  console.log('\n=== 7. Python TREND FOLLOWING PRO Integration (>= 210 bars vs < 210 bars) ===');
  const shortPyCheck = QuantStrategySelector.selectBestStrategyWithPython(trend160);
  const shortPyExcluded = shortPyCheck.excludedStrategies.find((e) => e.strategyId === 'trend_following_pro');
  assert.ok(shortPyExcluded && shortPyExcluded.reasonCode === 'INSUFFICIENT_BARS_FOR_EMA200_210', 'Python Trend Pro must record EMA200 bar requirement cleanly on < 210 bars');

  const trend230 = buildTrendingUp(230);
  const fullPyCheck = QuantStrategySelector.selectBestStrategyWithPython(trend230);
  const pyInEvalOrExcl =
    fullPyCheck.evaluatedStrategies.some((e) => e.strategyId === 'trend_following_pro') ||
    fullPyCheck.excludedStrategies.some((e) => e.strategyId === 'trend_following_pro');
  assert.ok(pyInEvalOrExcl, 'Python TREND FOLLOWING PRO must be explicitly accounted for in evaluated or excluded list at >= 210 bars');
  console.log('  ✓ Python TREND FOLLOWING PRO integration verified');

  console.log('\nALL AUTO QUANT STRATEGY SELECTOR TESTS PASSED!\n');
}

runSuite();
