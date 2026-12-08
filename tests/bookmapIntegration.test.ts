import assert from 'assert';
import { BookmapPairRegistry } from '../server/bookmap/BookmapPairRegistry';
import { BookmapService } from '../server/bookmap/BookmapService';
import { krakenSpotFxAdapter } from '../server/bookmap/adapters/KrakenSpotFxAdapter';
import { pythonBookmapBridge } from '../server/bookmap/PythonBookmapBridge';
import { CandleBuilder } from '../server/CandleBuilder';
import { MarketDataStore } from '../server/MarketDataStore';
import { PocketOptionService, DEFAULT_PO_ASSETS } from '../server/PocketOptionService';
import { AssetInfo } from '../server/types';

async function runTests() {
  // 1. Dynamic Global Forex Pair Binding & Strict OTC/Non-FX Exclusion
  const extendedCatalog: AssetInfo[] = [
    ...DEFAULT_PO_ASSETS,
    { id: 901, asset: 'EURGBP', label: 'EUR/GBP', type: 'currency', digits: 5, payout: 84, is_otc: false, active: true },
    { id: 902, asset: 'BTCUSD', label: 'Bitcoin', type: 'crypto', digits: 2, payout: 85, is_otc: false, active: true },
  ];

  const extracted = BookmapPairRegistry.extractGlobalForexPairs(extendedCatalog);
  assert.ok(extracted.some((p) => p.symbol === 'EURUSD'), 'EURUSD must be extracted');
  assert.ok(extracted.some((p) => p.symbol === 'EURGBP'), 'Newly added Global FX pair EURGBP must appear dynamically');
  assert.ok(!extracted.some((p) => p.symbol.includes('OTC') || p.symbol.includes('otc')), 'OTC pairs must be strictly excluded');
  assert.ok(!extracted.some((p) => p.symbol === 'BTCUSD'), 'Crypto pairs must be strictly excluded from Global FX Bookmap');

  // 2. Python Bridge capabilities & per-user BookmapService isolation
  const pyCaps = await pythonBookmapBridge.getCapabilities();
  assert.ok(pyCaps?.pythonVersion, 'Python version must be reported');
  assert.strictEqual(pyCaps?.libraries?.asyncio?.available, true);

  const cb1 = new CandleBuilder();
  const mds1 = new MarketDataStore('EURUSD', 60);
  const po1 = new PocketOptionService(cb1, 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket', '', false, 'EURUSD', 60, null);
  const bm1 = new BookmapService('test_bookmap_user_a', po1, mds1, cb1, () => {});
  bm1.saveSettings({ activePair: 'EURUSD', monitoredPairs: ['EURUSD', 'EURUSD_otc', 'GBPUSD'], timeframe: 300 });
  const saved1 = bm1.getSettings();
  assert.strictEqual(saved1.activePair, 'EURUSD');
  assert.ok(!saved1.monitoredPairs.includes('EURUSD_otc'), 'Saved monitoredPairs must strip OTC');
  assert.strictEqual(saved1.timeframe, 300);

  // 3. AutoTrader Bookmap gating rejects OTC pairs cleanly
  const otcEval = await bm1.evaluateForAutoTrader('EURUSD_otc', 60);
  assert.strictEqual(otcEval?.eligible, false);
  assert.strictEqual(otcEval?.signal, 'WAIT');

  // 4. Simulate dynamic non-Kraken Global Forex pairs added to app asset catalog (NZDUSD, GBPJPY) alongside DEFAULT_PO_ASSETS
  (po1 as any).getAssets = () => [
    ...DEFAULT_PO_ASSETS,
    { id: 903, asset: 'NZDUSD', label: 'NZD/USD', type: 'currency', digits: 5, payout: 80, is_otc: false, active: true },
    { id: 904, asset: 'GBPJPY', label: 'GBP/JPY', type: 'currency', digits: 3, payout: 80, is_otc: false, active: true },
  ];

  // First call starts Kraken WS v2 + REST seeding; wait briefly for WS book snapshot w/ CRC32 checksum
  await bm1.getAuditReport(true);
  await new Promise((r) => setTimeout(r, 2200));
  const audit = await bm1.getAuditReport(false);
  assert.strictEqual(audit.success, true);
  assert.ok(Array.isArray(audit.pairsMatrix) && audit.pairsMatrix.length >= 8, 'pairsMatrix must contain live verified pairs');

  const eurRow = audit.pairsMatrix.find((r: any) => r.symbol === 'EURUSD');
  assert.ok(eurRow, 'EURUSD must be present in audit matrix');
  assert.strictEqual(eurRow.hasRealPrices, true);
  assert.strictEqual(eurRow.hasBidAsk, true);
  assert.strictEqual(eurRow.hasLevel2, true);
  assert.strictEqual(eurRow.hasRealFootprint, true);
  assert.strictEqual(eurRow.hasTimeAndSales, true);
  assert.strictEqual(eurRow.hasRealVolume, true);
  assert.strictEqual(eurRow.hasRealHeatmap, true);
  assert.strictEqual(eurRow.checksumVerified, true, 'Live Kraken WS v2 CRC32 checksum must verify true');
  assert.strictEqual(eurRow.depthLevel, 'L2_ORDER_BOOK');

  // Verify non-Kraken Global FX pairs (Swissquote BBO + Yahoo OHLC) NEVER claim fake L2 / Footprint / Volume Profile
  for (const sym of ['NZDUSD', 'GBPJPY']) {
    const row = audit.pairsMatrix.find((r: any) => r.symbol === sym);
    assert.ok(row, `${sym} must be present when added to catalog`);
    assert.strictEqual(row.hasRealPrices, true);
    assert.strictEqual(row.hasBidAsk, true);
    assert.strictEqual(row.hasLevel2, false);
    assert.strictEqual(row.hasRealHeatmap, false);
    assert.strictEqual(row.hasRealFootprint, false);
    assert.strictEqual(row.hasTimeAndSales, false);
    assert.strictEqual(row.hasRealVolume, false);
  }

  const liveState = await bm1.getActiveLiveState();
  assert.ok(liveState.activeSnapshot?.autoAnalysisBot, 'SBAA Auto Analysis Bot state must be included');
  assert.ok(Array.isArray(liveState.activeSnapshot?.candles) && liveState.activeSnapshot.candles.length > 0, 'Active pair must return live candles');
  assert.ok(liveState.activeSnapshot.capabilities.enabledTabs.includes('Candles'), 'Candles tab must be enabled per pair');

  // Switch active pair to non-Kraken NZDUSD and verify 1s active live state still serves Candles
  bm1.saveSettings({ activePair: 'NZDUSD' });
  const nzdLive = await bm1.getActiveLiveState();
  assert.strictEqual(nzdLive.activeSnapshot?.symbol, 'NZDUSD');
  assert.ok(nzdLive.activeSnapshot.candles.length > 0, 'Non-Kraken Global FX pair must still have live candlesticks');
  assert.ok(nzdLive.activeSnapshot.capabilities.enabledTabs.includes('Candles'), 'Non-Kraken pair must enable Candles tab');

  console.log('AUDIT MATRIX SUMMARY:', JSON.stringify(audit.pairsMatrix, null, 2));

  bm1.dispose();
  po1.disconnect();
  krakenSpotFxAdapter.stop();
  pythonBookmapBridge.stop();
  process.exit(0);
}

runTests().catch((err) => {
  console.error('BOOKMAP INTEGRATION TEST FAILED:', err);
  krakenSpotFxAdapter.stop();
  pythonBookmapBridge.stop();
  process.exit(1);
});
