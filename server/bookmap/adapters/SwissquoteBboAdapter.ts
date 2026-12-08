import { AdapterPairSnapshot, ProviderHealthCheck } from './ProviderAdapterTypes';

/**
 * Independent Swissquote Public Institutional BBO Adapter.
 * Strictly provides L1 BBO (Bid & Ask) quotes ONLY.
 * Explicitly sets hasL2Depth=false, hasExecutedTrades=false, hasRealVolume=false.
 */
export class SwissquoteBboAdapter {
  private static instance: SwissquoteBboAdapter;
  private cache = new Map<string, { bid: number; ask: number; ts: number; server: string; fetchedAt: number }>();

  private constructor() {}

  public static getInstance(): SwissquoteBboAdapter {
    if (!SwissquoteBboAdapter.instance) {
      SwissquoteBboAdapter.instance = new SwissquoteBboAdapter();
    }
    return SwissquoteBboAdapter.instance;
  }

  public async fetchBbo(symbol: string, base: string, quote: string, force = false): Promise<AdapterPairSnapshot | null> {
    const clean = symbol.toUpperCase();
    const cached = this.cache.get(clean);
    if (!force && cached && Date.now() - cached.fetchedAt < 850) {
      return this.toSnapshot(clean, base, quote, cached);
    }

    try {
      const res = await fetch(
        `https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/${base}/${quote}`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (!res.ok) return null;
      const arr: any = await res.json();
      if (!Array.isArray(arr) || arr.length === 0) return null;
      const entry = arr[0];
      const quotes = entry?.spreadProfilePrices;
      if (!Array.isArray(quotes) || quotes.length === 0) return null;
      const prime = quotes.find((q: any) => q?.spreadProfile === 'prime') || quotes[0];
      const bid = Number(prime?.bid);
      const ask = Number(prime?.ask);
      const ts = Number(entry?.ts) || Date.now();
      if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid) return null;

      const rec = {
        bid,
        ask,
        ts,
        server: String(entry?.topo?.server || 'Live'),
        fetchedAt: Date.now(),
      };
      this.cache.set(clean, rec);
      return this.toSnapshot(clean, base, quote, rec);
    } catch {
      return null;
    }
  }

  private toSnapshot(
    symbol: string,
    base: string,
    quote: string,
    rec: { bid: number; ask: number; ts: number; server: string }
  ): AdapterPairSnapshot {
    const mid = (rec.bid + rec.ask) / 2;
    const health: ProviderHealthCheck = {
      providerId: 'SWISSQUOTE_BBO',
      providerName: `Swissquote Institutional BBO (${rec.server})`,
      authenticatedRequired: false,
      authVerified: true,
      apiReachable: true,
      wsConnected: false,
      pricesReceiving: true,
      orderBookReceiving: false,
      executedTradesReceiving: false,
      timestampsValid: rec.ts > 0,
      orderingValid: true,
      duplicatesDetected: 0,
      staleCacheRejected: 0,
      checksumFailures: 0,
      resyncCount: 0,
      lastCheckedMs: Date.now(),
      lastMessageMs: rec.ts,
      lastError: null,
    };

    return {
      symbol,
      providerId: 'SWISSQUOTE_BBO',
      providerName: `Swissquote Institutional BBO (${rec.server})`,
      providerSymbol: `${base}/${quote}`,
      bid: rec.bid,
      ask: rec.ask,
      lastPrice: mid,
      lastPriceSource: `Swissquote BBO Mid (${rec.server})`,
      lastUpdateMs: rec.ts,
      dataType: 'L1_BBO_QUOTE',
      depthLevel: 'L1_BBO_ONLY',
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
      candles: [],
      health,
    };
  }
}

export const swissquoteBboAdapter = SwissquoteBboAdapter.getInstance();
