import assert from 'node:assert/strict';
import {
  DEFAULT_PTJ_CONFIG,
  PtjCandleInput,
  evaluatePtjPro,
} from '../src/utils/ptjProEngine';
import { CandleBuilder } from '../server/CandleBuilder';
import { StrategyEngine } from '../server/StrategyEngine';
import { PocketOptionService } from '../server/PocketOptionService';
import { SbaaStrategyEngine } from '../server/sbaa/SbaaStrategyEngine';
import { AutoTraderEngine } from '../server/AutoTraderEngine';

function makeBar(time: number, open: number, high: number, low: number, close: number): PtjCandleInput {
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

function buildFlatChoppySeries(count: number, startSec: number, tf = 60, center = 1.1000, band = 0.0008): PtjCandleInput[] {
  const out: PtjCandleInput[] = [];
  for (let i = 0; i < count; i++) {
    const t = startSec + i * tf;
    const osc = Math.sin(i * 0.65) * (band * 0.55);
    const close = center + osc;
    const open = center - osc * 0.4;
    const high = Math.max(open, close) + band * 0.3;
    const low = Math.min(open, close) - band * 0.3;
    out.push(makeBar(t, open, high, low, close));
  }
  return out;
}

console.log('=== PAUL TUDOR JONES PRO TEST SUITE ===');

// 1. Insufficient history (< 200 bars) & choppy neutral market -> FLAT/WAIT with zero fake prices
{
  const shortBars = buildFlatChoppySeries(120, 1700000000, 60);
  const resShort = evaluatePtjPro(shortBars, DEFAULT_PTJ_CONFIG, { asset: 'EURUSD', timeframe: 60, closedOnly: true });
  assert.equal(resShort.dataReady, false, 'Under 200 closed bars must report dataReady: false');
  assert.equal(resShort.indicators.sma200, null, 'Must never fabricate SMA 200 with < 200 bars');
  assert.equal(resShort.position.status, 'FLAT');
  assert.equal(resShort.lastSignal, 'WAIT');

  const choppyBars = buildFlatChoppySeries(240, 1700000000, 60);
  const resChop = evaluatePtjPro(choppyBars, DEFAULT_PTJ_CONFIG, { asset: 'EURUSD', timeframe: 60, closedOnly: true });
  assert.equal(resChop.dataReady, true, '240 closed bars should satisfy SMA 200 requirement');
  assert.equal(resChop.trendState, 'NEUTRAL', 'Choppy overlapping MAs must resolve to NEUTRAL');
  assert.equal(resChop.position.status, 'FLAT', 'Choppy market must stay FLAT');
  assert.equal(resChop.lastSignal, 'WAIT', 'Choppy market must emit WAIT');
  assert.equal(resChop.position.entryPrice, null, 'FLAT position must have null entryPrice');
  assert.equal(resChop.position.stopLossPrice, null, 'FLAT position must have null stopLossPrice');
  assert.equal(resChop.position.tp1Price, null, 'FLAT position must have null tp1Price');
  console.log('✅ Test 1 passed: <200 bars dataReady=false & choppy NEUTRAL stays FLAT/WAIT with null levels');
}

// 2. Non-repainting verification: confirmed swings & past bars untouched when extreme future bar is added
{
  const bars = buildFlatChoppySeries(240, 1700000000, 60, 1.1000, 0.0009);
  const resBefore = evaluatePtjPro(bars, DEFAULT_PTJ_CONFIG, { asset: 'EURUSD', timeframe: 60, closedOnly: true });
  const futureSpike = makeBar(1700000000 + 240 * 60, 1.1005, 1.1350, 1.0950, 1.1340);
  const resAfter = evaluatePtjPro([...bars, futureSpike], DEFAULT_PTJ_CONFIG, { asset: 'EURUSD', timeframe: 60, closedOnly: true });

  const lastOverlayBefore = resBefore.overlaySeries[resBefore.overlaySeries.length - 1];
  const matchedOverlayAfter = resAfter.overlaySeries[resBefore.overlaySeries.length - 1];
  assert.equal(matchedOverlayAfter.sma200, lastOverlayBefore.sma200, 'Historical SMA 200 must never repaint');
  assert.equal(matchedOverlayAfter.ema50, lastOverlayBefore.ema50, 'Historical EMA 50 must never repaint');
  assert.equal(matchedOverlayAfter.swingHigh, lastOverlayBefore.swingHigh, 'Historical confirmed Swing High must never repaint');
  assert.equal(matchedOverlayAfter.swingLow, lastOverlayBefore.swingLow, 'Historical confirmed Swing Low must never repaint');
  console.log('✅ Test 2 passed: Strictly non-repainting SMA 200, EMA 50 & confirmed Swing pivots');
}

// 3. Bullish uptrend pullback -> BUY, Swing Low SL + buffer, 1R/2R/3R/5R, monotonic trailing SL
{
  const tf = 60;
  const start = 1700020000;
  const bars: PtjCandleInput[] = [];
  // Build 220 rising candles so SMA 200 rises and EMA 50 > SMA 200 cleanly
  let px = 1.0500;
  for (let i = 0; i < 220; i++) {
    const step = i % 3 === 2 ? -0.00015 : 0.00032;
    px += step;
    const o = step >= 0 ? px - 0.00012 : px + 0.00012;
    const c = px;
    bars.push(makeBar(start + i * tf, o, Math.max(o, c) + 0.00045, Math.min(o, c) - 0.00045, c));
  }
  const midSnap = evaluatePtjPro(bars, DEFAULT_PTJ_CONFIG, { asset: 'EURUSD', timeframe: tf });
  const ema50Now = midSnap.indicators.ema50!;
  assert.ok(midSnap.trendState === 'BULLISH', `Expected BULLISH trend (got ${midSnap.trendState})`);

  // Create a confirmed Swing Low near EMA 50 (dip down then rebound 5 bars so pivot confirms cleanly)
  const troughPrice = ema50Now - 0.00045;
  for (let k = 0; k < 5; k++) {
    const p = px - (k + 1) * ((px - troughPrice) / 6);
    bars.push(makeBar(start + bars.length * tf, p + 0.0001, p + 0.0004, p - 0.0003, p - 0.0001));
  }
  bars.push(makeBar(start + bars.length * tf, troughPrice + 0.0003, troughPrice + 0.0004, troughPrice - 0.00045, troughPrice + 0.00005));
  for (let k = 0; k < 5; k++) {
    const base = troughPrice + 0.00026 * (k + 1);
    bars.push(makeBar(start + bars.length * tf, base - 0.0001, base + 0.00025, base - 0.00025, base + 0.00018));
  }
  const prevBar = bars[bars.length - 1];
  const trigOpen = prevBar.close - 0.00015;
  const trigClose = prevBar.high + 0.00065;
  bars.push(makeBar(start + bars.length * tf, trigOpen, trigClose + 0.0001, trigOpen - 0.00015, trigClose));

  const buyEval = evaluatePtjPro(bars, { ...DEFAULT_PTJ_CONFIG, minSignalScore: 60 }, { asset: 'EURUSD', timeframe: tf });
  assert.equal(
    buyEval.lastSignal,
    'BUY',
    `Expected BUY signal (status: ${buyEval.statusMessage}; rsi:${buyEval.indicators.rsi14}; atr:${buyEval.indicators.atr14}; swL:${buyEval.indicators.lastSwingLow}; checklist: ${JSON.stringify(buyEval.checklist.map((c) => `${c.label}:${c.buyPass}`))})`
  );
  assert.equal(buyEval.position.status, 'OPEN_LONG');
  assert.ok(buyEval.position.stopLossPrice! < buyEval.position.entryPrice!, 'Long SL must sit below entry');
  assert.ok(buyEval.position.tp1Price! > buyEval.position.entryPrice!, 'TP1 (1R) must be above entry');
  assert.ok(buyEval.position.tp2Price! > buyEval.position.tp1Price!, 'TP2 (2R) > TP1 (1R)');
  assert.ok(buyEval.position.tp3Price! > buyEval.position.tp2Price!, 'TP3 (3R) > TP2 (2R)');

  const initialSL = buyEval.position.stopLossPrice!;
  const rDist = buyEval.position.rDistance!;
  // Push price up past +2.2R in 2 bars to verify TP1/TP2 hits and monotonic BE / +1R SL lock
  const bar1RHigh = buyEval.position.entryPrice! + 1.2 * rDist;
  bars.push(makeBar(start + bars.length * tf, buyEval.position.entryPrice!, bar1RHigh, buyEval.position.entryPrice! - 0.1 * rDist, bar1RHigh - 0.05 * rDist));
  const after1R = evaluatePtjPro(bars, { ...DEFAULT_PTJ_CONFIG, minSignalScore: 60 }, { asset: 'EURUSD', timeframe: tf });
  assert.equal(after1R.position.tp1Hit, true, 'TP1 (1R) should trigger');
  assert.ok(after1R.position.stopLossPrice! >= initialSL && after1R.position.stopLossPrice! >= after1R.position.entryPrice!, 'SL must move monotonically to >= entry at 1R');

  const bar2RHigh = buyEval.position.entryPrice! + 2.3 * rDist;
  bars.push(makeBar(start + bars.length * tf, bar1RHigh - 0.05 * rDist, bar2RHigh, bar1RHigh - 0.1 * rDist, bar2RHigh - 0.05 * rDist));
  const after2R = evaluatePtjPro(bars, { ...DEFAULT_PTJ_CONFIG, minSignalScore: 60 }, { asset: 'EURUSD', timeframe: tf });
  assert.equal(after2R.position.tp2Hit, true, 'TP2 (2R) should trigger');
  assert.ok(after2R.position.stopLossPrice! >= after1R.position.stopLossPrice!, 'SL must never widen and locks profit at 2R');
  console.log('✅ Test 3 passed: Bullish pullback BUY, 1R/2R/3R levels, and monotonic SL BE/Lock verified');
}

// 4. Bearish downtrend pullback -> SELL + manual news block & tight maxSlAtrMult rejection guard
{
  const tf = 60;
  const start = 1700050000;
  const bars: PtjCandleInput[] = [];
  let px = 1.2000;
  for (let i = 0; i < 220; i++) {
    const step = i % 3 === 2 ? 0.00015 : -0.00032;
    px += step;
    const o = step <= 0 ? px + 0.00012 : px - 0.00012;
    const c = px;
    bars.push(makeBar(start + i * tf, o, Math.max(o, c) + 0.00045, Math.min(o, c) - 0.00045, c));
  }
  const midSnap = evaluatePtjPro(bars, DEFAULT_PTJ_CONFIG, { asset: 'EURUSD', timeframe: tf });
  const ema50Now = midSnap.indicators.ema50!;
  assert.equal(midSnap.trendState, 'BEARISH', 'Expected BEARISH trend');

  const peakPrice = ema50Now + 0.00045;
  for (let k = 0; k < 5; k++) {
    const p = px + (k + 1) * ((peakPrice - px) / 6);
    bars.push(makeBar(start + bars.length * tf, p - 0.0001, p + 0.0003, p - 0.0004, p + 0.0001));
  }
  bars.push(makeBar(start + bars.length * tf, peakPrice - 0.0003, peakPrice + 0.00045, peakPrice - 0.0004, peakPrice - 0.00005));
  for (let k = 0; k < 5; k++) {
    const base = peakPrice - 0.00026 * (k + 1);
    bars.push(makeBar(start + bars.length * tf, base + 0.0001, base + 0.00025, base - 0.00025, base - 0.00018));
  }
  const prevBar = bars[bars.length - 1];
  const trigOpen = prevBar.close + 0.00015;
  const trigClose = prevBar.low - 0.00065;
  bars.push(makeBar(start + bars.length * tf, trigOpen, trigOpen + 0.00015, trigClose - 0.0001, trigClose));

  const sellEval = evaluatePtjPro(bars, { ...DEFAULT_PTJ_CONFIG, minSignalScore: 60 }, { asset: 'EURUSD', timeframe: tf });
  assert.equal(
    sellEval.lastSignal,
    'SELL',
    `Expected SELL signal (status: ${sellEval.statusMessage}; rsi:${sellEval.indicators.rsi14}; atr:${sellEval.indicators.atr14}; swH:${sellEval.indicators.lastSwingHigh}; checklist: ${JSON.stringify(sellEval.checklist.map((c) => `${c.label}:${c.sellPass}`))})`
  );
  assert.equal(sellEval.position.status, 'OPEN_SHORT');
  assert.ok(sellEval.position.stopLossPrice! > sellEval.position.entryPrice!, 'Short SL must sit above entry');

  // Verify Manual News Blackout blocks entry cleanly
  const newsBlocked = evaluatePtjPro(bars, { ...DEFAULT_PTJ_CONFIG, minSignalScore: 60, manualNewsBlock: true }, { asset: 'EURUSD', timeframe: tf });
  assert.equal(newsBlocked.lastSignal, 'WAIT', 'Manual news block must suppress entry signal');
  assert.equal(newsBlocked.position.newsBlocked, true);

  // Verify maxSlAtrMult guard rejects oversized stop loss
  const slRejected = evaluatePtjPro(bars, { ...DEFAULT_PTJ_CONFIG, minSignalScore: 60, maxSlAtrMult: 1.0 }, { asset: 'EURUSD', timeframe: tf });
  assert.equal(slRejected.lastSignal, 'WAIT', 'Tight maxSlAtrMult must reject oversized SL trades');
  assert.equal(slRejected.position.status, 'FLAT');
  console.log('✅ Test 4 passed: Bearish pullback SELL + manual news blackout + maxSlAtrMult guard verified');
}

// 5. StrategyEngine 26-module invariant + ptj_pro selection + AutoTraderEngine backtest
{
  const cb = new CandleBuilder({ timeframes: [60] });
  const bars = buildFlatChoppySeries(240, Math.floor(Date.now() / 1000) - 240 * 60, 60, 1.1000, 0.0008);
  cb.loadHistoricalCandles('EURUSD_otc', 60, bars.map((b) => ({ ...b, asset: 'EURUSD_otc', timeframe: 60 })));

  const se = new StrategyEngine(cb);
  const sigAll = se.evaluateLiveTick('EURUSD_otc', 60, { isAuthVerified: true, isConnected: true });
  assert.equal(sigAll.strategies?.length, 26, `26-module SBAA invariant must stay intact (got ${sigAll.strategies?.length})`);
  assert.ok(sigAll.ptjData !== undefined, 'Signal must include live ptjData snapshot');

  se.updateSettings({ strategy: 'ptj_pro' });
  const sigPtj = se.generateSignal('EURUSD_otc', 60, { isAuthVerified: true, isConnected: true });
  assert.ok(sigPtj.strategy?.includes('Paul Tudor Jones'), `StrategyEngine must honor ptj_pro (got ${sigPtj.strategy})`);
  assert.ok(sigPtj.ptjData?.dataReady, 'ptjData must be ready with 240 closed bars');

  const poService = new PocketOptionService(cb);
  const sbaaEngine = new SbaaStrategyEngine(cb, poService);
  const autoTrader = new AutoTraderEngine(se, poService, undefined, sbaaEngine, undefined, undefined, false);
  const bt = autoTrader.runBacktest('ptj_pro', bars as any, 100, 0.88);
  assert.equal(bt.strategyId, 'ptj_pro');
  assert.ok(bt.totalCandles >= 240, `Backtest should inspect all candles (got ${bt.totalCandles})`);
  console.log('✅ Test 5 passed: 26-module invariant + ptj_pro selection + AutoTraderEngine backtest verified');
}

console.log('🎉 ALL PAUL TUDOR JONES PRO TESTS PASSED!');
process.exit(0);
