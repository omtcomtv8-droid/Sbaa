import assert from 'node:assert/strict';
import {
  DEFAULT_TURTLE_CONFIG,
  TurtleCandleInput,
  evaluateTurtleTradingPro,
} from '../src/utils/turtleProEngine';
import { CandleBuilder } from '../server/CandleBuilder';
import { StrategyEngine } from '../server/StrategyEngine';
import { PocketOptionService } from '../server/PocketOptionService';
import { SbaaStrategyEngine } from '../server/sbaa/SbaaStrategyEngine';
import { AutoTraderEngine } from '../server/AutoTraderEngine';

function makeBar(time: number, open: number, high: number, low: number, close: number): TurtleCandleInput {
  return {
    time,
    open: Number(open.toFixed(5)),
    high: Number(high.toFixed(5)),
    low: Number(low.toFixed(5)),
    close: Number(close.toFixed(5)),
    volume: 100,
    isClosed: true,
  };
}

function buildFlatRange(count: number, startSec: number, tf = 60, center = 1.1000, band = 0.0010): TurtleCandleInput[] {
  const out: TurtleCandleInput[] = [];
  for (let i = 0; i < count; i++) {
    const t = startSec + i * tf;
    const osc = Math.sin(i * 0.7) * (band * 0.6);
    const close = center + osc;
    const open = center - osc * 0.5;
    const high = Math.max(open, close) + band * 0.35;
    const low = Math.min(open, close) - band * 0.35;
    out.push(makeBar(t, open, high, low, close));
  }
  return out;
}

console.log('=== RICHARD DENNIS TURTLE TRADING PRO TEST SUITE ===');

// 1. Strict FLAT behavior & zero fake levels on range-bound market
{
  const bars = buildFlatRange(70, 1700000000, 60, 1.1000, 0.0010);
  const res = evaluateTurtleTradingPro(bars, DEFAULT_TURTLE_CONFIG, {
    asset: 'EURUSD',
    timeframe: 60,
    closedOnly: true,
  });

  assert.equal(res.dataReady, true, '70 closed bars should make Turtle Pro ready');
  assert.equal(res.position.status, 'FLAT', 'Range-bound market must remain FLAT');
  assert.equal(res.lastSignal, 'WAIT', 'Range-bound market must emit WAIT');
  assert.equal(res.position.avgEntryPrice, null, 'FLAT position must have null entry price');
  assert.equal(res.position.stopLossPrice, null, 'FLAT position must have null SL price');
  assert.equal(res.position.nextPyramidPrice, null, 'FLAT position must have null pyramid price');
  assert.equal(res.position.takeProfitPrice, null, 'FLAT position must have null TP price');
  assert.ok(res.nValue !== null && res.nValue > 0, 'Wilder ATR(20) N value must be strictly positive');
  console.log('✅ Test 1 passed: Flat range returns FLAT/WAIT with zero fake prices');
}

// 2. Non-repainting verification: prior bar channel & decision unchanged by future candles
{
  const bars = buildFlatRange(70, 1700000000, 60, 1.1000, 0.0008);
  const resBefore = evaluateTurtleTradingPro(bars, DEFAULT_TURTLE_CONFIG, {
    asset: 'EURUSD',
    timeframe: 60,
    closedOnly: true,
  });

  // Append an extreme future spike candle
  const futureBar = makeBar(1700000000 + 70 * 60, 1.1005, 1.1200, 1.0990, 1.1190);
  const resAfter = evaluateTurtleTradingPro([...bars, futureBar], DEFAULT_TURTLE_CONFIG, {
    asset: 'EURUSD',
    timeframe: 60,
    closedOnly: true,
  });

  const lastChBefore = resBefore.channelsSeries[resBefore.channelsSeries.length - 1];
  const matchedChAfter = resAfter.channelsSeries[resBefore.channelsSeries.length - 1];
  assert.equal(matchedChAfter.dc20High, lastChBefore.dc20High, 'Past DC20 high must never repaint');
  assert.equal(matchedChAfter.dc55High, lastChBefore.dc55High, 'Past DC55 high must never repaint');
  assert.equal(resAfter.channelsSeries[resAfter.channelsSeries.length - 1].dc20High !== null, true);
  console.log('✅ Test 2 passed: Strictly non-repainting prior-bar Donchian bounds');
}

// 3. System 1 breakout -> Pyramiding up to max 4 units (+0.5N) -> Monotonic SL tightening -> Exit 10 win -> Whipsaw S1 block -> S2 fail-safe
{
  const tf = 60;
  const start = 1700010000;
  // Flat base for 60 bars inside [1.0990 .. 1.1010]
  const bars: TurtleCandleInput[] = [];
  for (let i = 0; i < 60; i++) {
    const close = 1.1000 + (i % 2 === 0 ? 0.0004 : -0.0004);
    bars.push(makeBar(start + i * tf, close - 0.0001, 1.1010, 1.0990, close));
  }

  // Bar 60: clear S1 20-bar high breakout above 1.1010
  bars.push(makeBar(start + 60 * tf, 1.1006, 1.1024, 1.1005, 1.1022));
  const afterEntry = evaluateTurtleTradingPro(bars, DEFAULT_TURTLE_CONFIG, { asset: 'EURUSD', timeframe: tf });
  assert.equal(afterEntry.position.status, 'OPEN_LONG', 'S1 breakout must open LONG position');
  assert.equal(afterEntry.position.system, 'S1_20', 'Initial breakout must use System 1');
  assert.equal(afterEntry.position.units, 1, 'Initial entry starts with 1 unit');
  const slUnit1 = afterEntry.position.stopLossPrice!;
  const nextPyr1 = afterEntry.position.nextPyramidPrice!;
  assert.ok(slUnit1 < 1.1022, 'Initial 2N stop loss must be below entry');
  assert.ok(nextPyr1 > 1.1022, 'Next +0.5N pyramid level must be above entry');

  // Bars 61..64: steady rally triggering unit 2, 3, 4 (capped at 4)
  bars.push(makeBar(start + 61 * tf, 1.1022, 1.1045, 1.1020, 1.1042));
  bars.push(makeBar(start + 62 * tf, 1.1042, 1.1065, 1.1040, 1.1062));
  bars.push(makeBar(start + 63 * tf, 1.1062, 1.1088, 1.1060, 1.1085));
  bars.push(makeBar(start + 64 * tf, 1.1085, 1.1110, 1.1082, 1.1105));

  const afterPyr = evaluateTurtleTradingPro(bars, DEFAULT_TURTLE_CONFIG, { asset: 'EURUSD', timeframe: tf });
  assert.equal(afterPyr.position.status, 'OPEN_LONG', 'Should remain OPEN_LONG during rally');
  assert.ok(afterPyr.position.units >= 2 && afterPyr.position.units <= 4, `Units pyramided cleanly (${afterPyr.position.units})`);
  assert.ok((afterPyr.position.stopLossPrice ?? 0) >= slUnit1, 'Trailing SL must tighten monotonically');

  // Consolidate higher for 11 bars above 1.1100 then drop cleanly below 10-bar low for winning EXIT
  for (let k = 0; k < 11; k++) {
    bars.push(makeBar(start + (65 + k) * tf, 1.1105, 1.1112, 1.1095, 1.1102));
  }
  // Bar 76: drop below prior 10-bar low (1.1095) -> profitable EXIT
  bars.push(makeBar(start + 76 * tf, 1.1098, 1.1099, 1.1080, 1.1082));

  const afterWinExit = evaluateTurtleTradingPro(bars, DEFAULT_TURTLE_CONFIG, { asset: 'EURUSD', timeframe: tf });
  assert.equal(afterWinExit.position.status, 'FLAT', 'Exit 10 low must close LONG trade');
  assert.equal(afterWinExit.stats.s1Trades, 1, 'Should record 1 closed System 1 trade');
  assert.equal(afterWinExit.stats.s1Wins, 1, 'Closed S1 trade should be a win');
  assert.equal(afterWinExit.whipsawFilter.s1Blocked, true, 'Winning S1 trade must activate Whipsaw S1 block');

  // Stabilize for 22 bars inside [1.1080..1.1098] so DC20 high is 1.1098 while DC55 high remains ~1.1112
  for (let k = 0; k < 22; k++) {
    bars.push(makeBar(start + (77 + k) * tf, 1.1088, 1.1098, 1.1080, 1.1089));
  }
  // Bar 99: breakout above DC20 (1.1098 -> 1.1102), still BELOW DC55 (1.1112)
  bars.push(makeBar(start + 99 * tf, 1.1095, 1.1104, 1.1094, 1.1102));
  const afterBlockedS1 = evaluateTurtleTradingPro(bars, DEFAULT_TURTLE_CONFIG, { asset: 'EURUSD', timeframe: tf });
  assert.equal(afterBlockedS1.position.status, 'FLAT', 'Whipsaw Filter must block S1 entry right after prior S1 win');

  // Bar 100: true 55-bar high breakout above 1.1112 -> System 2 Fail-Safe MUST enter!
  bars.push(makeBar(start + 100 * tf, 1.1102, 1.1125, 1.1100, 1.1122));
  const afterS2FailSafe = evaluateTurtleTradingPro(bars, DEFAULT_TURTLE_CONFIG, { asset: 'EURUSD', timeframe: tf });
  assert.equal(afterS2FailSafe.position.status, 'OPEN_LONG', 'System 2 (55) fail-safe must enter even while S1 is blocked');
  assert.equal(afterS2FailSafe.position.system, 'S2_55', 'Fail-safe breakout must be tagged S2_55');
  console.log('✅ Test 3 passed: Pyramiding, Monotonic SL, Whipsaw S1 Block, and S2 Fail-Safe verified');
}

// 4. StrategyEngine 26-module invariant + turtleData integration + AutoTrader backtest
{
  const cb = new CandleBuilder({ timeframes: [60] });
  const bars = buildFlatRange(80, Math.floor(Date.now() / 1000) - 80 * 60, 60, 1.1000, 0.0008);
  // Seed closed history on CandleBuilder directly
  cb.loadHistoricalCandles('EURUSD_otc', 60, bars.map((b) => ({ ...b, asset: 'EURUSD_otc', timeframe: 60 })));

  const se = new StrategyEngine(cb);
  const sigAll = se.evaluateLiveTick('EURUSD_otc', 60, { isAuthVerified: true, isConnected: true });
  assert.equal(sigAll.strategies?.length, 26, `26-module SBAA invariant preserved (got ${sigAll.strategies?.length})`);
  assert.ok(sigAll.turtleData !== undefined, 'Signal must include live turtleData snapshot');

  // Select turtle_pro explicitly
  se.updateSettings({ strategy: 'turtle_pro' });
  const sigTurtle = se.generateSignal('EURUSD_otc', 60, { isAuthVerified: true, isConnected: true });
  assert.ok(sigTurtle.strategy?.includes('Turtle'), `StrategyEngine must honor selected strategy turtle_pro (got ${sigTurtle.strategy})`);
  assert.ok(sigTurtle.turtleData?.dataReady, 'turtleData must be ready with 80 closed bars');

  const poService = new PocketOptionService(cb);
  const sbaaEngine = new SbaaStrategyEngine(cb, poService);
  const autoTrader = new AutoTraderEngine(se, poService, undefined, sbaaEngine, undefined, undefined, false);
  const bt = autoTrader.runBacktest('turtle_pro', bars as any, 100, 0.88);
  assert.equal(bt.strategyId, 'turtle_pro');
  assert.ok(bt.totalCandles >= 80, `Backtest should evaluate all provided candles (got ${bt.totalCandles})`);
  console.log('✅ Test 4 passed: StrategyEngine 26-module invariant + turtle_pro + AutoTrader backtest verified');
}

console.log('🎉 ALL TURTLE TRADING PRO TESTS PASSED!');
