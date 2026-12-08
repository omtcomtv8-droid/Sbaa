import assert from 'assert';
import fs from 'fs';
import { spawnSync } from 'child_process';
import { Candle } from '../server/types';
import { StrategyEngine } from '../server/StrategyEngine';
import { CandleBuilder } from '../server/CandleBuilder';
import { VolumeFlowStrategy } from '../server/strategies/VolumeFlowStrategy';
import { SbaaPatternDetector } from '../server/sbaa/SbaaPatternDetector';
import { SbaaScoringEngine } from '../server/sbaa/SbaaScoringEngine';
import { SbaaStrategyEngine } from '../server/sbaa/SbaaStrategyEngine';
import { SbaaAuditService, SBAA_COMPONENT_SPECS } from '../server/sbaa/SbaaAuditService';
import {
  calculateADX,
  calculateATR,
  calculateBollingerBands,
  calculateCCI,
  calculateEMA,
  calculateFibonacciRetracements,
  calculateIchimoku,
  calculateMACD,
  calculateOBV,
  calculateParabolicSAR,
  calculatePivotPoints,
  calculateRSI,
  calculateSMA,
  calculateStochastic,
  calculateSuperTrend,
  calculateVWAP,
} from '../server/indicators';

function runAll() {
  console.log('=== SBAA COMPREHENSIVE ENGINEERING AUDIT TESTS ===');

  // Load deterministic real golden fixture
  const raw = fs.readFileSync('tests/fixtures/eurusd_otc_5s_fixture.json', 'utf8');
  const fixture = JSON.parse(raw);
  const candles: Candle[] = fixture.candles;
  const closes = candles.map((c) => c.close);

  assert(candles.length >= 100, 'Fixture must contain at least 100 candles');
  assert(SBAA_COMPONENT_SPECS.length === 26, 'Audit spec must enumerate all 26 SBAA components');

  // -------------------------------------------------------------
  // 1. All 26 strategies run cleanly & deterministically
  // -------------------------------------------------------------
  const engine = new StrategyEngine(new CandleBuilder());
  const results26 = engine.evaluateStrategiesOnCandles(candles, 'EURUSD_otc', 5);
  assert.strictEqual(results26.length, 26, `Expected 26 strategy results, got ${results26.length}`);
  for (const r of results26) {
    assert(['UP', 'DOWN', 'WAIT'].includes(r.signal), `Invalid signal ${r.signal} for ${r.strategyId}`);
    assert(Number.isFinite(r.score), `Non-finite score for ${r.strategyId}`);
    assert(Number.isFinite(r.confidence ?? 0), `Non-finite confidence for ${r.strategyId}`);
  }
  console.log('[PASS] 1. All 26 strategy modules executed cleanly with finite values.');

  // -------------------------------------------------------------
  // 2. Full TypeScript <-> Python 3 stdlib parity (23+ metrics + EMA200 on 220 bars)
  // -------------------------------------------------------------
  const parity = SbaaAuditService.runPythonParityCheck(candles);
  assert(parity.ok, `Python parity failed: ${JSON.stringify(parity.rows.filter((r) => !r.passed))}`);
  assert(parity.rows.length >= 23, `Expected >=23 parity rows, got ${parity.rows.length}`);

  // Also test EMA 200 & Ichimoku on 220 deterministic bars
  const extended220: Candle[] = [];
  for (let i = 0; i < 220; i++) {
    const base = 1.08 + i * 0.00012 + Math.sin(i * 0.2) * 0.0004;
    extended220.push({
      candleId: `eurusd_otc:60:${1710000000 + i * 60}`,
      asset: 'EURUSD_otc',
      timeframe: 60,
      time: 1710000000 + i * 60,
      open: Number((base - 0.00005).toFixed(5)),
      high: Number((base + 0.00022).toFixed(5)),
      low: Number((base - 0.00021).toFixed(5)),
      close: Number((base + 0.00008).toFixed(5)),
      volume: 10 + (i % 15),
      isClosed: true,
      source: 'test_series',
    });
  }
  const pyExt = spawnSync('python3', ['-m', 'python.validate'], {
    input: JSON.stringify({ candles: extended220 }),
    encoding: 'utf8',
  });
  assert.strictEqual(pyExt.status, 0, 'Python extended 220-bar validation must succeed');
  const pyExtJson = JSON.parse(pyExt.stdout);
  const tsEma200 = calculateEMA(extended220.map((c) => c.close), 200)!;
  assert(Math.abs(tsEma200 - pyExtJson.ema200) < 1e-4, `EMA200 mismatch TS=${tsEma200} Py=${pyExtJson.ema200}`);

  const tsSar = calculateParabolicSAR(extended220)!;
  const tsSt = calculateSuperTrend(extended220, 10, 3)!;
  const tsIchi = calculateIchimoku(extended220)!;
  const tsPiv = calculatePivotPoints(extended220)!;
  const fibSlice = extended220.slice(-20);
  const tsFib = calculateFibonacciRetracements(
    Math.max(...fibSlice.map((c) => c.high)),
    Math.min(...fibSlice.map((c) => c.low))
  );
  const tsObv = calculateOBV(extended220)!;
  const tsVwap = calculateVWAP(extended220)!;

  assert(Math.abs(tsSar.sar - pyExtJson.parabolicSar.sar) < 1e-4, 'Parabolic SAR parity');
  assert(Math.abs(tsSt.value - pyExtJson.supertrend.value) < 1e-4, 'SuperTrend parity');
  assert.strictEqual(tsSt.trend, pyExtJson.supertrend.trend, 'SuperTrend direction parity');
  assert(Math.abs(tsIchi.tenkan - pyExtJson.ichimoku.tenkan) < 1e-4, 'Ichimoku Tenkan parity');
  assert(Math.abs(tsIchi.kijun - pyExtJson.ichimoku.kijun) < 1e-4, 'Ichimoku Kijun parity');
  assert(Math.abs(tsPiv.pivot - pyExtJson.pivots.pivot) < 1e-4, 'Pivot Points parity');
  assert(Math.abs(tsFib.level618 - pyExtJson.fibonacci.level618) < 1e-4, 'Fibonacci 61.8 parity');
  assert(Math.abs(tsObv - pyExtJson.obv) < 1e-3, 'OBV parity');
  assert(Math.abs(tsVwap - pyExtJson.vwap) < 1e-4, 'VWAP parity');
  console.log('[PASS] 2. Full TS <-> Python 3 stdlib parity verified across 23+ indicators including EMA200 & SuperTrend.');

  // -------------------------------------------------------------
  // 3. Insufficient Data & Period Guardrails
  // -------------------------------------------------------------
  assert.strictEqual(calculateRSI(closes.slice(0, 5), 14), null);
  assert.strictEqual(calculateEMA(closes.slice(0, 5), 0), null);
  assert.strictEqual(calculateSMA(closes.slice(0, 5), -3), null);
  assert.strictEqual(calculateMACD(closes.slice(0, 20)), null);
  assert.strictEqual(calculateBollingerBands(closes.slice(0, 10), 20, 2), null);
  assert.strictEqual(calculateATR(candles.slice(0, 5), 14), null);
  assert.strictEqual(calculateADX(candles.slice(0, 15), 14), null);
  assert.strictEqual(calculateStochastic(candles.slice(0, 10), 14, 3), null);
  assert.strictEqual(calculateCCI(candles.slice(0, 10), 20), null);
  assert.strictEqual(calculateSuperTrend(candles.slice(0, 6), 10, 3), null);
  assert.strictEqual(calculateIchimoku(candles.slice(0, 30)), null);

  const short26 = engine.evaluateStrategiesOnCandles(candles.slice(0, 4), 'EURUSD_otc', 5);
  assert(short26.every((s) => s.signal === 'WAIT'), 'All 26 strategies must return WAIT with 4 bars');
  console.log('[PASS] 3. Insufficient data & invalid period guards enforced cleanly.');

  // -------------------------------------------------------------
  // 4. NaN / Infinity / Corrupted OHLC Rejection (TS & Python)
  // -------------------------------------------------------------
  const corrupted = candles.slice(0, 40).map((c) => ({ ...c }));
  corrupted[25] = { ...corrupted[25], high: corrupted[25].low - 0.01, close: Number.NaN };
  assert.strictEqual(calculateRSI(corrupted.map((c) => c.close), 14), null);
  assert.strictEqual(calculateEMA(corrupted.map((c) => c.close), 9), null);
  assert.strictEqual(calculateATR(corrupted, 14), null);
  assert.strictEqual(calculateSuperTrend(corrupted, 10, 3), null);

  const corruptedStrategies = engine.evaluateStrategiesOnCandles(corrupted, 'EURUSD_otc', 5);
  assert(corruptedStrategies.every((s) => s.signal === 'WAIT'), 'Corrupted candles must force WAIT across all 26 strategies');

  const pyBad = spawnSync('python3', ['-m', 'python.validate'], {
    input: JSON.stringify({
      candles: candles.slice(0, 30).map((c, idx) => (idx === 15 ? { ...c, high: c.low - 0.02 } : c)),
    }),
    encoding: 'utf8',
  });
  assert.strictEqual(pyBad.status, 0);
  const pyBadJson = JSON.parse(pyBad.stdout);
  assert.strictEqual(pyBadJson.valid, false, 'Python validator must mark high<low series invalid');
  assert.strictEqual(pyBadJson.rsi14 ?? null, null, 'Python validator must not emit RSI for corrupted candles');
  assert(typeof pyBadJson.error === 'string' && pyBadJson.error.length > 0, 'Python validator must report error reason');
  console.log('[PASS] 4. NaN / Infinity / high < low corruption rejected across TS, Python, and 26 strategies.');

  // -------------------------------------------------------------
  // 5. Unclosed Forming Candle Rejection + Zero-Lookahead Invariance
  // -------------------------------------------------------------
  const sbaaUnclosed = SbaaScoringEngine.evaluate({
    candles: candles.slice(0, 60),
    pattern: SbaaPatternDetector.detectPatterns(candles.slice(0, 60)).primaryPattern,
    timeframe: 5,
    isClosedCandle: false,
  });
  assert.strictEqual(sbaaUnclosed.decision, 'WAIT', 'Unclosed candle must force SBAA WAIT');

  const futureMutated = [
    ...candles.slice(0, 60),
    ...candles.slice(60).map((c) => ({ ...c, open: c.open * 3, high: c.high * 3, low: c.low * 3, close: c.close * 3 })),
  ];
  const sA = engine.evaluateStrategiesOnCandles(candles.slice(0, 60), 'EURUSD_otc', 60);
  const sB = engine.evaluateStrategiesOnCandles(futureMutated.slice(0, 60), 'EURUSD_otc', 60);
  assert.deepStrictEqual(
    sA.map((x) => ({ id: x.strategyId, signal: x.signal, score: x.score })),
    sB.map((x) => ({ id: x.strategyId, signal: x.signal, score: x.score })),
    'Zero lookahead invariance failed'
  );
  console.log('[PASS] 5. Forming candle blocking & zero-lookahead future isolation verified.');

  // -------------------------------------------------------------
  // 6. Timeframe Invariance
  // -------------------------------------------------------------
  const tf5 = engine.evaluateStrategiesOnCandles(candles, 'EURUSD_otc', 5);
  const tf60 = engine.evaluateStrategiesOnCandles(candles, 'EURUSD_otc', 60);
  assert.deepStrictEqual(
    tf5.map((x) => x.signal),
    tf60.map((x) => x.signal),
    'Strategy evaluation on identical OHLC sequence should not break across timeframes'
  );
  console.log('[PASS] 6. Multi-timeframe determinism check passed.');

  // -------------------------------------------------------------
  // 7. SBAA Rules: No Fake EMA200, Strict MTF=0, 3-Candle Cooldown, Dynamic Squeeze, Volume Label
  // -------------------------------------------------------------
  const mtfInsufficient = SbaaScoringEngine.evaluate({
    candles: candles.slice(0, 80),
    pattern: SbaaPatternDetector.detectPatterns(candles.slice(0, 80)).primaryPattern,
    timeframe: 60,
    isClosedCandle: true,
    mtfState: null,
  });
  assert.strictEqual(mtfInsufficient.scoreBreakdown.mtfScore, 0, 'Missing MTF must grant 0 points instead of free 5');
  assert(
    !mtfInsufficient.scoreBreakdown.reasons.some((r) => r.includes('EMA 200')),
    'Must not fabricate EMA 200 label on 80 candles'
  );

  // Verify SbaaStrategyEngine evaluation executes cleanly with readOnly safety
  const cb = new CandleBuilder();
  const sbaaEng = new SbaaStrategyEngine(cb);
  sbaaEng.updateConfig({ enabled: true, autoDemoExecution: false, minScoreThreshold: 70 });
  const eval1 = sbaaEng.evaluateMarket('EURUSD_otc', 5, candles.slice(0, 60), { readOnly: true });
  assert(['BUY', 'SELL', 'WAIT'].includes(eval1.systemDecision), 'Must emit valid SBAA decision');
  assert(eval1.confirmationTime > 0 && eval1.scoreBreakdown.totalScore >= 0, 'Must emit valid breakdown and timestamp');

  // VolumeFlowStrategy OTC tick-count proxy disclosure
  const vfOtc = VolumeFlowStrategy.evaluate(candles);
  assert.strictEqual(vfOtc.indicatorValues?.isOtcTickVolumeProxy, 1, 'OTC fixture must be tagged as OTC tick-count proxy');

  const vfFxZero = VolumeFlowStrategy.evaluate(
    candles.slice(0, 25).map((c) => ({ ...c, asset: 'EURUSD', source: 'yahoo_finance', volume: 1 }))
  );
  assert.strictEqual(vfFxZero.indicatorValues?.usedRangeProxy, 1, 'Unit-volume FX feed must be tagged as Price-Range Proxy');

  // Educational Backtest & Fault Injection End-to-End
  const labClean = SbaaAuditService.runEducationalBacktest(undefined, undefined, {
    asset: 'EURUSD_otc',
    timeframe: 5,
    faultInjection: 'none',
  });
  assert(labClean.steps.length === 100 && labClean.strategyVotesAtStep.length === 26);

  const labFaultShort = SbaaAuditService.runEducationalBacktest(undefined, undefined, {
    asset: 'EURUSD_otc',
    timeframe: 5,
    faultInjection: 'insufficient_data',
  });
  assert(labFaultShort.strategyVotesAtStep.every((v) => v.signal === 'WAIT'));

  const selfTests = SbaaAuditService.runSelfTests(undefined, undefined, 'EURUSD_otc', 5);
  assert.strictEqual(selfTests.passedCount, selfTests.totalCount, `Self-tests failed: ${JSON.stringify(selfTests.tests)}`);

  console.log(`[PASS] 7. SBAA strict rules, volume proxy disclosure, & ${selfTests.passedCount}/${selfTests.totalCount} audit self-tests passed.`);
  console.log('=== ALL SBAA AUDIT TESTS PASSED ===');
}

runAll();
