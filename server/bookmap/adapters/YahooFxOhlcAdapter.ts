import { Candle } from '../../types';
import { AdapterPairSnapshot, ProviderHealthCheck } from './ProviderAdapterTypes';

/**
 * Independent Yahoo Finance Spot FX OHLC Adapter (`=X`).
 * Strictly preserves actual reported volume (`0` when Yahoo reports 0/null — NEVER substitutes fake `1.0`).
 * Spot FX on Yahoo exposes OHLC price bars only (`hasL2Depth=false`, `hasExecutedTrades=false`, `hasRealVolume=false`).
 */
export class YahooFxOhlcAdapter {
  private static instance: YahooFxOhlcAdapter;
  private cache = new Map<string, { candles: Candle[]; hasRealVolume: boolean; fetchedAt: number }>();

  private constructor() {}

  public static getInstance(): YahooFxOhlcAdapter {
    if (!YahooFxOhlcAdapter.instance) {
      YahooFxOhlcAdapter.instance = new YahooFxOhlcAdapter();
    }
    return YahooFxOhlcAdapter.instance;
  }

  public async fetchOhlc(symbol: string, timeframe: number, force = false): Promise<AdapterPairSnapshot | null> {
    const clean = symbol.replace(/[^A-Za-z]/g, '').toUpperCase();
    const yahooSymbol = `${clean}=X`;
    const key = `${clean}:${timeframe}`;
    const cached = this.cache.get(key);
    if (!force && cached && Date.now() - cached.fetchedAt < 45_000) {
      return this.toSnapshot(clean, yahooSymbol, cached.candles, cached.hasRealVolume);
    }

    const interval =
      timeframe >= 86400 ? '1d' :
      timeframe >= 3600 ? '60m' :
      timeframe >= 1800 ? '30m' :
      timeframe >= 900 ? '15m' :
      timeframe >= 300 ? '5m' : '1m';
    const range = timeframe >= 3600 ? '1mo' : timeframe >= 300 ? '5d' : '1d';

    try {
      const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${yahooSymbol}?interval=${interval}&range=${range}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      const result = json?.chart?.result?.[0];
      const timestamps: number[] = result?.timestamp || [];
      const q = result?.indicators?.quote?.[0];
      if (!q || timestamps.length === 0) return null;

      const byTs = new Map<number, Candle>();
      let realVolBars = 0;

      for (let i = 0; i < timestamps.length; i++) {
        const t = Number(timestamps[i]);
        const o = Number(q.open?.[i]);
        const h = Number(q.high?.[i]);
        const l = Number(q.low?.[i]);
        const c = Number(q.close?.[i]);
        const vRaw = Number(q.volume?.[i]);
        const v = Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 0;
        if (v > 0) realVolBars++;

        if (t > 0 && Number.isFinite(o) && Number.isFinite(h) && Number.isFinite(l) && Number.isFinite(c) && o > 0 && c > 0 && h >= l) {
          byTs.set(t, {
            asset: clean,
            timeframe,
            time: t,
            open: o,
            high: Math.max(h, o, c),
            low: Math.min(l, o, c),
            close: c,
            volume: v,
            isClosed: true,
            source: `Yahoo FX Spot (${yahooSymbol})`,
          });
        }
      }

      const candles = Array.from(byTs.values()).sort((a, b) => a.time - b.time).slice(-140);
      if (candles.length === 0) return null;

      const hasRealVolume = realVolBars >= Math.max(5, Math.floor(candles.length * 0.5));
      this.cache.set(key, { candles, hasRealVolume, fetchedAt: Date.now() });
      return this.toSnapshot(clean, yahooSymbol, candles, hasRealVolume);
    } catch {
      return null;
    }
  }

  private toSnapshot(symbol: string, yahooSymbol: string, candles: Candle[], hasRealVolume: boolean): AdapterPairSnapshot {
    const latest = candles[candles.length - 1];
    const lastTsMs = latest ? latest.time * 1000 : 0;

    const health: ProviderHealthCheck = {
      providerId: 'YAHOO_FX_OHLC',
      providerName: `Yahoo Finance FX Spot (${yahooSymbol})`,
      authenticatedRequired: false,
      authVerified: true,
      apiReachable: true,
      wsConnected: false,
      pricesReceiving: Boolean(latest),
      orderBookReceiving: false,
      executedTradesReceiving: false,
      timestampsValid: lastTsMs > 0,
      orderingValid: true,
      duplicatesDetected: 0,
      staleCacheRejected: 0,
      checksumFailures: 0,
      resyncCount: 0,
      lastCheckedMs: Date.now(),
      lastMessageMs: lastTsMs,
      lastError: null,
    };

    return {
      symbol,
      providerId: 'YAHOO_FX_OHLC',
      providerName: `Yahoo Finance FX Spot (${yahooSymbol})`,
      providerSymbol: yahooSymbol,
      bid: null,
      ask: null,
      lastPrice: latest ? latest.close : null,
      lastPriceSource: latest ? `Yahoo OHLC Close (${yahooSymbol})` : null,
      lastUpdateMs: lastTsMs,
      dataType: 'OHLC_BARS_NO_VOLUME',
      depthLevel: 'OHLC_PRICE_ONLY',
      connectionStatus: 'CONNECTED',
      hasRealVolume,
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

export const yahooFxOhlcAdapter = YahooFxOhlcAdapter.getInstance();
