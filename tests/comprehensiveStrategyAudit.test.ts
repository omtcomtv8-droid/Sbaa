import { describe, it, after } from 'node:test';
import assert from 'node:assert';
import { CandleBuilder } from '../server/CandleBuilder';
import { PocketOptionService } from '../server/PocketOptionService';
import { MarketDataStore } from '../server/MarketDataStore';
import { StrategyEngine } from '../server/StrategyEngine';
import { SbaaStrategyEngine } from '../server/sbaa/SbaaStrategyEngine';
import { AutoTraderEngine } from '../server/AutoTraderEngine';
import { Candle } from '../server/types';
import { BollingerBounceStrategy } from '../server/strategies/BollingerBounceStrategy';
import { PivotPointStrategy } from '../server/strategies/PivotPointStrategy';
import { PriceActionStrategy } from '../server/strategies/PriceActionStrategy';
import { RsiReversalStrategy } from '../server/strategies/RsiReversalStrategy';
import { FibonacciRetracementStrategy } from '../server/strategies/FibonacciRetracementStrategy';

const ALL_30_MODES = [
  'sbaa',
  'auto',
  'confluence',
  'rsi_macd',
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
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  asset = 'EURUSD_otc',
  timeframe = 60,
  baseTime = 1710000000
): Candle {
  return {
    candleId: `${asset.toLowerCase()}:${timeframe}:${baseTime + idx * timeframe}`,
    asset,
    timeframe,
    time: baseTime + idx * timeframe,
    open: Number(open.toFixed(5)),
    high: Number(high.toFixed(5)),
    low: Number(low.toFixed(5)),
    close: Number(close.toFixed(5)),
    volume: 120,
    isClosed: true,
    source: 'audit_unit_test',
  };
}

function makeFlatChop(count: number, asset = 'EURUSD_otc', timeframe = 60): Candle[] {
  const out: Candle[] = [];
  let prev = 1.0900;
  for (let i = 0; i < count; i++) {
    const close = Number((1.0900 + (i % 2 === 0 ? 0.00002 : -0.00002)).toFixed(5));
    const high = Number((Math.max(prev, close) + 0.00003).toFixed(5));
    const low = Number((Math.min(prev, close) - 0.00003).toFixed(5));
    out.push(makeCandle(i, prev, high, low, close, asset, timeframe));
    prev = close;
  }
  return out;
}

function makeTrendingCandles(count: number, dir: 'UP' | 'DOWN', asset = 'EURUSD_otc', timeframe = 60): Candle[] {
  const out: Candle[] = [];
  let p = dir === 'UP' ? 1.0800 : 1.1200;
  for (let i = 0; i < count; i++) {
    const step = (dir === 'UP' ? 1 : -1) * (i < count - 20 ? 0.00022 : 0.00048);
    const open = p;
    const close = open + step;
    out.push(makeCandle(i, open, Math.max(open, close) + 0.00012, Math.min(open, close) - 0.00012, close, asset, timeframe));
    p = close;
  }
  return out;
}

describe('Comprehensive Strategy & Engine Security / Integrity Audit', () => {
  it('1. Rejects corrupt OHLC, NaN/Infinity, and non-monotonic timestamps across all 30 modes', () => {
    const cb = new CandleBuilder();
    const po = new PocketOptionService(cb);
    const se = new StrategyEngine(cb, { selectedThreshold: 65 } as any);
    const sbaa = new SbaaStrategyEngine(cb, po);
    const autoTrader = new AutoTraderEngine(se, po, undefined, sbaa, undefined, cb, false);
    autoTrader.saveSettings({ asset: 'EURUSD_otc', timeframe: 60, minSignalStrength: 65 });

    const clean = makeTrendingCandles(70, 'UP');
    const corruptNaN: Candle[] = clean.map((c, idx) =>
      idx === 60 ? { ...c, close: NaN, high: c.low - 0.001 } : c
    );
    const nonMonotonic: Candle[] = clean.map((c, idx) =>
      idx === 65 ? { ...c, time: clean[64].time - 60 } : c
    );

    const evalCorrupt = se.evaluateStrategiesOnCandles(corruptNaN, 'EURUSD_otc', 60);
    assert.strictEqual(evalCorrupt.length, 26);
    for (const s of evalCorrupt) {
      assert.strictEqual(s.dataValid, false, `${s.strategyId} must mark dataValid=false on NaN candle`);
      assert.strictEqual(s.qualified, false, `${s.strategyId} must mark qualified=false on NaN candle`);
      assert.strictEqual(s.signal, 'WAIT', `${s.strategyId} must return WAIT on NaN candle`);
    }

    const sbaaWait = sbaa.evaluateMarket('EURUSD_otc', 60, corruptNaN, { readOnly: true, ignoreConnectionGate: true });
    assert.strictEqual(sbaaWait.systemDecision, 'WAIT');

    const shortCandles = clean.slice(0, 32);
    for (const mode of ALL_30_MODES) {
      const r1 = autoTrader.runBacktest(mode, corruptNaN, 10, 0.88);
      assert.strictEqual(r1.totalTrades, 0, `${mode} backtest leaked trades on corruptNaN`);
      const r2 = autoTrader.runBacktest(mode, nonMonotonic, 10, 0.88);
      assert.strictEqual(r2.totalTrades, 0, `${mode} backtest leaked trades on nonMonotonic timestamps`);
      const r3 = autoTrader.runBacktest(mode, shortCandles, 10, 0.88);
      assert.strictEqual(r3.totalTrades, 0, `${mode} backtest leaked trades on <50 candle history`);
    }
  });

  it('2. Enforces asset/timeframe isolation in StrategyEngine & MarketDataStore.validateMarketData', () => {
    const store = new MarketDataStore('EURUSD_otc', 60);

    const eurusd60 = makeTrendingCandles(60, 'UP', 'EURUSD_otc', 60);
    store.loadHistoricalCandles('EURUSD_otc', 60, eurusd60);

    const validResult = store.validateMarketData('EURUSD_otc', 60);
    assert.strictEqual(validResult.isValid, true);

    const mismatchTf = store.validateMarketData('EURUSD_otc', 300);
    assert.strictEqual(mismatchTf.isValid, false);

    const seriesCheck = StrategyEngine.validateCandleSeries(eurusd60, 'GBPUSD_otc', 60);
    assert.strictEqual(seriesCheck.valid, false);
    assert.ok(seriesCheck.reason?.includes('CONTEXT MISMATCH'));
  });

  it('3. Excludes DRAW trades (exit == entry) from losingTrades & winRate in AutoTraderEngine.runBacktest', () => {
    const cb = new CandleBuilder();
    const po = new PocketOptionService(cb);
    const se = new StrategyEngine(cb, { selectedThreshold: 60 } as any);
    const sbaa = new SbaaStrategyEngine(cb, po);
    const autoTrader = new AutoTraderEngine(se, po, undefined, sbaa, undefined, cb, false);
    autoTrader.saveSettings({ asset: 'EURUSD_otc', timeframe: 60, minSignalStrength: 60 });

    const trend = makeTrendingCandles(65, 'UP');
    // Force every even next candle close after bar 50 to equal entry candle close (flat ties)
    for (let i = 51; i < trend.length; i++) {
      if (i % 2 === 1) {
        trend[i] = {
          ...trend[i],
          close: trend[i - 1].close,
          high: Math.max(trend[i].open, trend[i - 1].close) + 0.0001,
          low: Math.min(trend[i].open, trend[i - 1].close) - 0.0001,
        };
      }
    }

    const report = autoTrader.runBacktest('ema_trend', trend, 10, 0.88);
    assert.strictEqual(
      report.winningTrades + report.losingTrades + (report.drawTrades || 0),
      report.totalTrades,
      'wins + losses + draws must equal totalTrades'
    );
    const expectedDecisive = report.winningTrades + report.losingTrades;
    const expectedWr = expectedDecisive > 0 ? Number(((report.winningTrades / expectedDecisive) * 100).toFixed(1)) : 0;
    assert.strictEqual(report.winRate, expectedWr, 'winRate must exclude drawTrades from denominator');
  });

  it('4. Enforces zero lookahead bias across AutoTraderEngine.runBacktest', () => {
    const cb = new CandleBuilder();
    const po = new PocketOptionService(cb);
    const se = new StrategyEngine(cb, { selectedThreshold: 60 } as any);
    const sbaa = new SbaaStrategyEngine(cb, po);
    const autoTrader = new AutoTraderEngine(se, po, undefined, sbaa, undefined, cb, false);
    autoTrader.saveSettings({ asset: 'EURUSD_otc', timeframe: 60, minSignalStrength: 60 });

    const base = makeTrendingCandles(75, 'UP');
    const mutatedFuture = base.map((c, idx) => {
      if (idx <= 56) return c;
      const dropOpen = c.open - 0.015;
      const dropClose = dropOpen - 0.002;
      return makeCandle(idx, dropOpen, dropOpen + 0.0001, dropClose - 0.0001, dropClose);
    });

    const rBase = autoTrader.runBacktest('confluence', base, 10, 0.88);
    const rMut = autoTrader.runBacktest('confluence', mutatedFuture, 10, 0.88);

    const earlyBase = rBase.trades.filter((t) => t.entryTime <= base[55].time);
    const earlyMut = rMut.trades.filter((t) => t.entryTime <= base[55].time);
    assert.deepStrictEqual(earlyBase, earlyMut, 'Future candles beyond bar 56 must never alter bar <= 55 trades');
  });

  it('5. Enforces strict WAIT gating on dead-flat low-volatility chop across hardened strategies', () => {
    const flat = makeFlatChop(70);
    assert.strictEqual(BollingerBounceStrategy.evaluate(flat, { enabled: true, period: 20, stdDev: 2, weight: 1.2 }).signal, 'WAIT');
    assert.strictEqual(PivotPointStrategy.evaluate(flat).signal, 'WAIT');
    assert.strictEqual(PriceActionStrategy.evaluate(flat).signal, 'WAIT');
    assert.strictEqual(RsiReversalStrategy.evaluate(flat).signal, 'WAIT');
    assert.strictEqual(FibonacciRetracementStrategy.evaluate(flat).signal, 'WAIT');

    const cb = new CandleBuilder();
    const po = new PocketOptionService(cb);
    const sbaa = new SbaaStrategyEngine(cb, po);
    const sbaaFlat = sbaa.evaluateMarket('EURUSD_otc', 60, flat, { readOnly: true, ignoreConnectionGate: true });
    assert.strictEqual(sbaaFlat.systemDecision, 'WAIT');
  });

  after(() => {
    setTimeout(() => process.exit(process.exitCode ?? 0), 50);
  });
});
