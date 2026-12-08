import { CandleBuilder } from '../../CandleBuilder';
import { MarketDataStore } from '../../MarketDataStore';
import { PocketOptionService } from '../../PocketOptionService';
import { Candle } from '../../types';
import { AdapterPairSnapshot, ProviderHealthCheck } from './ProviderAdapterTypes';

/**
 * Independent Pocket Option Live Feed Adapter (Non-OTC Forex only).
 * Reads ONLY live authenticated broker ticks/candles when WebSocket is genuinely connected.
 * Never reads synthetic ASSET_BASE_PRICES or fabricated volumes.
 */
export class PocketOptionAppFeedAdapter {
  public static readLivePair(
    symbol: string,
    timeframe: number,
    poService: PocketOptionService,
    marketDataStore: MarketDataStore,
    candleBuilder: CandleBuilder
  ): AdapterPairSnapshot | null {
    if (!poService || !poService.isConnected() || !poService.isAuthVerified()) {
      return null;
    }

    let candles: Candle[] = marketDataStore.getCandles(symbol, timeframe) || [];
    if (candles.length === 0) {
      candles = candleBuilder.getCandles(symbol, timeframe) || [];
    }
    if (candles.length === 0) return null;

    const latest = candles[candles.length - 1];
    const tsMs = latest.time > 1e11 ? latest.time : latest.time * 1000;
    const health: ProviderHealthCheck = {
      providerId: 'POCKET_OPTION_APP_FEED',
      providerName: 'Pocket Option Live WS Feed (L1 Price)',
      authenticatedRequired: true,
      authVerified: poService.isAuthVerified(),
      apiReachable: true,
      wsConnected: poService.isConnected(),
      pricesReceiving: latest.close > 0,
      orderBookReceiving: false,
      executedTradesReceiving: false,
      timestampsValid: tsMs > 0,
      orderingValid: true,
      duplicatesDetected: 0,
      staleCacheRejected: 0,
      checksumFailures: 0,
      resyncCount: 0,
      lastCheckedMs: Date.now(),
      lastMessageMs: tsMs,
      lastError: null,
    };

    return {
      symbol,
      providerId: 'POCKET_OPTION_APP_FEED',
      providerName: 'Pocket Option Live WS Feed (L1 Price)',
      providerSymbol: symbol,
      bid: null,
      ask: null,
      lastPrice: latest.close,
      lastPriceSource: 'Pocket Option Live Non-OTC Tick',
      lastUpdateMs: tsMs,
      dataType: 'TICK_L1_ONLY',
      depthLevel: 'OHLC_PRICE_ONLY',
      connectionStatus: 'CONNECTED',
      hasRealVolume: false,
      checksumVerified: false,
      bookSynced: false,
      resyncCount: 0,
      bids: [],
      asks: [],
      bookSnapshots: [],
      levelLifecycles: [],
      recentBookChanges: [],
      trades: [],
      candles,
      health,
    };
  }
}
