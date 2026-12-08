import * as fs from 'fs';
import * as path from 'path';
import { CandleBuilder } from '../CandleBuilder';
import { MarketDataStore } from '../MarketDataStore';
import { PocketOptionService, DEFAULT_PO_ASSETS } from '../PocketOptionService';
import { AssetInfo } from '../types';
import { BookmapPairRegistry, GlobalForexPairDescriptor } from './BookmapPairRegistry';
import { KrakenSpotFxAdapter, krakenSpotFxAdapter } from './adapters/KrakenSpotFxAdapter';
import { swissquoteBboAdapter } from './adapters/SwissquoteBboAdapter';
import { yahooFxOhlcAdapter } from './adapters/YahooFxOhlcAdapter';
import { PocketOptionAppFeedAdapter } from './adapters/PocketOptionAppFeedAdapter';
import { AdapterPairSnapshot, ProviderHealthCheck } from './adapters/ProviderAdapterTypes';
import { pythonBookmapBridge } from './PythonBookmapBridge';

export interface BookmapUserSettings {
  activePair: string;
  monitoredPairs: string[];
  timeframe: number;
  autoRefreshSec: number;
  externalL2Enabled: boolean;
  customWsUrl: string;
}

export interface AutoAnalysisLogEntry {
  ts: number;
  symbol: string;
  provider: string;
  status: string;
  decision: 'ACCEPT' | 'REJECT';
  reason: string;
}

const DEFAULT_SETTINGS: BookmapUserSettings = {
  activePair: 'EURUSD',
  monitoredPairs: ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF'],
  timeframe: 60,
  autoRefreshSec: 1,
  externalL2Enabled: true,
  customWsUrl: '',
};

export class BookmapService {
  private settings: BookmapUserSettings;
  private settingsPath: string;
  private latestSnapshots = new Map<string, any>();
  private latestAdapterSnapshots = new Map<string, AdapterPairSnapshot>();
  private liveCandleMap = new Map<string, any[]>();
  private autoBotLogs: AutoAnalysisLogEntry[] = [];
  private unsubKraken: (() => void) | null = null;
  private lastBroadcastAt = 0;

  constructor(
    private userId: string,
    private poService: PocketOptionService,
    private marketDataStore: MarketDataStore,
    private candleBuilder: CandleBuilder,
    private broadcastSSE: (event: string, data: any) => void
  ) {
    const safeUid = String(userId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    const userDir = path.resolve(process.cwd(), '.data', 'users', safeUid);
    try {
      fs.mkdirSync(userDir, { recursive: true });
    } catch {}
    this.settingsPath = path.join(userDir, 'bookmap_settings.json');
    this.settings = this.loadSettings();

    this.unsubKraken = krakenSpotFxAdapter.onUpdated((sym) => {
      if (this.settings.activePair === sym || this.settings.monitoredPairs.includes(sym)) {
        const now = Date.now();
        if (now - this.lastBroadcastAt > 850) {
          this.lastBroadcastAt = now;
          void this.refreshActiveAndBroadcast();
        }
      }
    });
  }

  private loadSettings(): BookmapUserSettings {
    try {
      if (fs.existsSync(this.settingsPath)) {
        const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
        return {
          ...DEFAULT_SETTINGS,
          ...raw,
          monitoredPairs: Array.isArray(raw?.monitoredPairs) && raw.monitoredPairs.length > 0
            ? raw.monitoredPairs.filter((s: any) => typeof s === 'string' && !s.toLowerCase().includes('otc'))
            : DEFAULT_SETTINGS.monitoredPairs,
        };
      }
    } catch {}
    return { ...DEFAULT_SETTINGS };
  }

  public saveSettings(patch: Partial<BookmapUserSettings>): BookmapUserSettings {
    const cleanPatch: Partial<BookmapUserSettings> = { ...patch };
    if (typeof cleanPatch.activePair === 'string') {
      cleanPatch.activePair = cleanPatch.activePair.replace(/[^A-Za-z]/g, '').toUpperCase();
    }
    if (Array.isArray(cleanPatch.monitoredPairs)) {
      cleanPatch.monitoredPairs = Array.from(
        new Set(
          cleanPatch.monitoredPairs
            .map((p) => String(p).replace(/[^A-Za-z]/g, '').toUpperCase())
            .filter((p) => p.length === 6 && !p.toLowerCase().includes('otc'))
        )
      ).slice(0, 8);
    }
    if (cleanPatch.timeframe !== undefined) {
      cleanPatch.timeframe = Math.max(5, Number(cleanPatch.timeframe) || 60);
    }

    this.settings = { ...this.settings, ...cleanPatch };
    try {
      fs.writeFileSync(this.settingsPath, JSON.stringify(this.settings, null, 2), 'utf8');
    } catch {}
    return this.settings;
  }

  public getSettings(): BookmapUserSettings {
    return { ...this.settings };
  }

  private getAppAssetsCatalog(): AssetInfo[] {
    const live = typeof this.poService?.getAssets === 'function' ? this.poService.getAssets() : [];
    return live && live.length > 0 ? live : DEFAULT_PO_ASSETS;
  }

  private getRegisteredGlobalForexPairs(): GlobalForexPairDescriptor[] {
    return BookmapPairRegistry.extractGlobalForexPairs(this.getAppAssetsCatalog());
  }

  private appendBotLog(entry: AutoAnalysisLogEntry): void {
    const prev = this.autoBotLogs[0];
    if (
      prev &&
      prev.symbol === entry.symbol &&
      prev.status === entry.status &&
      prev.decision === entry.decision &&
      entry.ts - prev.ts < 8000
    ) {
      return;
    }
    this.autoBotLogs.unshift(entry);
    if (this.autoBotLogs.length > 60) {
      this.autoBotLogs = this.autoBotLogs.slice(0, 60);
    }
  }

  /**
   * Resolves verified live market streams strictly from independent provider adapters:
   * 1) Kraken Spot FX WS v2 + REST (Real L2 Order Book + CRC32 Checksum + Real Executed Trades + Real Volume)
   * 2) Swissquote Institutional BBO (Real L1 Bid/Ask BBO — NO L2)
   * 3) Yahoo Finance FX Spot (Real OHLC prices, preserves 0 volume — NO L2, NO fake volume=1)
   * 4) Pocket Option App Live Non-OTC WS Feed (only when WS connected & authVerified — NO synthetic ASSET_BASE_PRICES)
   */
  private async resolveIndependentAdapters(
    descriptor: GlobalForexPairDescriptor,
    timeframe: number,
    forceRefresh: boolean
  ): Promise<{
    primary: AdapterPairSnapshot | null;
    bboSnap: AdapterPairSnapshot | null;
    ohlcSnap: AdapterPairSnapshot | null;
    poLiveSnap: AdapterPairSnapshot | null;
    healthChecks: ProviderHealthCheck[];
  }> {
    const healthChecks: ProviderHealthCheck[] = [];

    const poLiveSnap = PocketOptionAppFeedAdapter.readLivePair(
      descriptor.symbol,
      timeframe,
      this.poService,
      this.marketDataStore,
      this.candleBuilder
    );
    if (poLiveSnap) healthChecks.push(poLiveSnap.health);

    let krakenSnap: AdapterPairSnapshot | null = null;
    if (this.settings.externalL2Enabled && KrakenSpotFxAdapter.supportsPair(descriptor.symbol)) {
      krakenSnap = await krakenSpotFxAdapter.fetchPairSnapshot(descriptor.symbol, timeframe, forceRefresh);
      if (krakenSnap) healthChecks.push(krakenSnap.health);
    }

    const needBboFallback = !krakenSnap || !krakenSnap.bid || !krakenSnap.ask;
    let bboSnap: AdapterPairSnapshot | null = null;
    if (this.settings.externalL2Enabled && needBboFallback) {
      bboSnap = await swissquoteBboAdapter.fetchBbo(descriptor.symbol, descriptor.base, descriptor.quote, forceRefresh);
      if (bboSnap) healthChecks.push(bboSnap.health);
    }

    let ohlcSnap: AdapterPairSnapshot | null = null;
    const krakenCandles = krakenSnap?.candles || [];
    const poCandles = poLiveSnap?.candles || [];
    if (this.settings.externalL2Enabled && krakenCandles.length < 10 && poCandles.length < 15) {
      ohlcSnap = await yahooFxOhlcAdapter.fetchOhlc(descriptor.symbol, timeframe, forceRefresh);
      if (ohlcSnap) healthChecks.push(ohlcSnap.health);
    }

    const primary = krakenSnap || bboSnap || poLiveSnap || ohlcSnap || null;
    return { primary, bboSnap, ohlcSnap, poLiveSnap, healthChecks };
  }

  public async analyzeSinglePair(
    descriptor: GlobalForexPairDescriptor,
    timeframe: number,
    forceRefresh = false
  ): Promise<any | null> {
    if (BookmapPairRegistry.isOtcSymbol(descriptor.symbol)) {
      return null;
    }

    const { primary, bboSnap, ohlcSnap, poLiveSnap, healthChecks } = await this.resolveIndependentAdapters(
      descriptor,
      timeframe,
      forceRefresh
    );

    if (!primary) {
      return null;
    }

    this.latestAdapterSnapshots.set(descriptor.symbol, primary);

    // Choose candles honestly without mixing zero-volume OHLC falsely as Kraken volume
    const baseCandles =
      primary.providerId === 'KRAKEN_SPOT_FX' && primary.candles.length >= 10
        ? primary.candles
        : poLiveSnap && poLiveSnap.candles.length >= 10
        ? poLiveSnap.candles
        : ohlcSnap && ohlcSnap.candles.length > 0
        ? ohlcSnap.candles
        : primary.candles;

    const hasL2Depth = primary.depthLevel === 'L2_ORDER_BOOK' && primary.bids.length > 0 && primary.asks.length > 0;
    const bids = hasL2Depth ? primary.bids : [];
    const asks = hasL2Depth ? primary.asks : [];
    const trades = primary.providerId === 'KRAKEN_SPOT_FX' ? primary.trades : [];
    const bbo =
      !hasL2Depth && primary.bid && primary.ask
        ? { bid: primary.bid, ask: primary.ask, ts: primary.lastUpdateMs }
        : !hasL2Depth && bboSnap?.bid && bboSnap?.ask
        ? { bid: bboSnap.bid, ask: bboSnap.ask, ts: bboSnap.lastUpdateMs }
        : null;

    const bestBid = hasL2Depth ? bids[0]?.price ?? null : bbo?.bid ?? null;
    const bestAsk = hasL2Depth ? asks[0]?.price ?? null : bbo?.ask ?? null;

    const currentPrice =
      primary.lastPrice ??
      (bestBid && bestAsk ? (bestBid + bestAsk) / 2 : null) ??
      (baseCandles.length > 0 ? baseCandles[baseCandles.length - 1].close : null);

    const lastPriceSource =
      primary.lastPriceSource ||
      bboSnap?.lastPriceSource ||
      poLiveSnap?.lastPriceSource ||
      ohlcSnap?.lastPriceSource ||
      primary.providerName;

    // Merge real-time live tick into per-pair, per-timeframe forming candlestick every second
    const candles = this.mergeLiveTickIntoCandles(
      descriptor.symbol,
      timeframe,
      baseCandles,
      currentPrice,
      trades,
      primary.lastUpdateMs || Date.now(),
      lastPriceSource
    );

    const hasAnyRealData = Boolean(
      bids.length > 0 ||
        asks.length > 0 ||
        trades.length > 0 ||
        bbo !== null ||
        candles.length >= 5
    );
    if (!hasAnyRealData || currentPrice === null) {
      return null;
    }

    const lastUpdated = Math.max(
      primary.lastUpdateMs || 0,
      bboSnap?.lastUpdateMs || 0,
      ohlcSnap?.lastUpdateMs || 0,
      poLiveSnap?.lastUpdateMs || 0
    );

    const freshnessSeconds = lastUpdated > 0 ? Math.max(0, Math.floor((Date.now() - lastUpdated) / 1000)) : 9999;
    // Strict freshness threshold: 120s for WS/BBO feeds, 360s when only 1m+ OHLC bars exist
    const maxStaleSec = hasL2Depth || bbo !== null ? 120 : Math.max(240, timeframe * 4);
    const isStale = freshnessSeconds > maxStaleSec;

    const providerLabel = [
      primary.providerName,
      !hasL2Depth && bboSnap && primary.providerId !== bboSnap.providerId ? bboSnap.providerName : null,
      ohlcSnap && primary.providerId !== ohlcSnap.providerId ? ohlcSnap.providerName : null,
      poLiveSnap && primary.providerId !== poLiveSnap.providerId ? poLiveSnap.providerName : null,
    ]
      .filter(Boolean)
      .join(' + ');

    const connectionStatus =
      primary.connectionStatus === 'DISCONNECTED' || primary.connectionStatus === 'RESYNCING'
        ? primary.connectionStatus
        : isStale
        ? 'DEGRADED'
        : primary.connectionStatus;

    const analysis = await pythonBookmapBridge.analyzePair({
      symbol: descriptor.symbol,
      isOtc: false,
      timeframe,
      digits: descriptor.digits,
      providerLabel,
      connectionStatus,
      isStale,
      freshnessSeconds,
      bookSynced: primary.bookSynced,
      checksumVerified: primary.checksumVerified,
      resyncCount: primary.resyncCount,
      quoteUpdatesCount: primary.recentBookChanges.length + (bbo ? 1 : 0),
      nowMs: Date.now(),
      bookTimestamp: primary.lastUpdateMs || lastUpdated,
      currentPrice,
      bbo,
      bids,
      asks,
      bookSnapshots: hasL2Depth ? primary.bookSnapshots : [],
      levelLifecycles: hasL2Depth ? primary.levelLifecycles : [],
      recentBookChanges: hasL2Depth ? primary.recentBookChanges : [],
      pulledEvents: [],
      trades,
      candles,
    });

    if (!analysis || analysis.success === false) {
      return null;
    }

    const dataQuality =
      analysis.capabilities?.hasL2Depth && analysis.capabilities?.hasExecutedTrades && !isStale
        ? 'INSTITUTIONAL_L2_AND_TAPE'
        : analysis.capabilities?.hasBBO && analysis.capabilities?.hasOHLC
        ? 'BBO_AND_OHLC_ONLY'
        : analysis.capabilities?.hasBBO
        ? 'BBO_L1_ONLY'
        : 'OHLC_L1_ONLY';

    const bot = analysis.autoAnalysisBot;
    if (bot) {
      this.appendBotLog({
        ts: Date.now(),
        symbol: descriptor.symbol,
        provider: primary.providerName,
        status: bot.status,
        decision: bot.decision,
        reason: (bot.rejectReasons?.[0] || bot.acceptReasons?.[0] || bot.summaryEn || '').slice(0, 140),
      });
    }

    const enriched = {
      ...analysis,
      label: descriptor.label,
      tier: descriptor.tier,
      payout: descriptor.payout,
      providerId: primary.providerId,
      providerSymbol: primary.providerSymbol,
      lastPriceSource,
      dataType: primary.dataType,
      depthLevel: primary.depthLevel,
      connectionStatus,
      lastUpdated,
      freshnessSeconds,
      isStale,
      dataQuality,
      providerHealthChecks: healthChecks,
    };

    this.latestSnapshots.set(descriptor.symbol, enriched);
    return enriched;
  }

  private mergeLiveTickIntoCandles(
    symbol: string,
    timeframe: number,
    baseCandles: any[],
    currentPrice: number | null,
    trades: any[],
    tickTsMs: number,
    sourceLabel: string
  ): any[] {
    const key = `${symbol}:${timeframe}`;
    const byTime = new Map<number, any>();

    for (const c of this.liveCandleMap.get(key) || []) {
      const tSec = c.time > 1e11 ? Math.floor(c.time / 1000) : Math.floor(c.time);
      byTime.set(tSec, { ...c, time: tSec });
    }
    for (const c of baseCandles || []) {
      const tSec = c.time > 1e11 ? Math.floor(c.time / 1000) : Math.floor(c.time);
      const prev = byTime.get(tSec);
      // Preserve higher intra-bar live extremes if already tracked for the active unclosed bar
      if (prev && prev.isClosed === false) {
        byTime.set(tSec, {
          ...c,
          time: tSec,
          high: Math.max(Number(c.high), Number(prev.high)),
          low: Math.min(Number(c.low), Number(prev.low)),
          close: prev.close,
          volume: Math.max(Number(c.volume || 0), Number(prev.volume || 0)),
          isClosed: false,
        });
      } else {
        byTime.set(tSec, { ...c, time: tSec });
      }
    }

    if (currentPrice !== null && Number.isFinite(currentPrice) && currentPrice > 0) {
      const tickSec = Math.floor((tickTsMs > 0 ? tickTsMs : Date.now()) / 1000);
      const bucketSec = Math.floor(tickSec / timeframe) * timeframe;

      // Mark older bars closed
      for (const [tsKey, bar] of byTime.entries()) {
        if (tsKey < bucketSec && bar.isClosed === false) {
          bar.isClosed = true;
        }
      }

      // Accumulate verified executed trade volume inside current candle bucket (0 if no tape)
      let bucketTradesVol = 0;
      let bucketOpen = currentPrice;
      let bucketHigh = currentPrice;
      let bucketLow = currentPrice;
      let hasBucketTrades = false;
      for (const tr of trades || []) {
        const trSec = Math.floor(Number(tr.ts) / 1000);
        if (trSec >= bucketSec && trSec < bucketSec + timeframe) {
          if (!hasBucketTrades) {
            bucketOpen = Number(tr.price);
            bucketHigh = Number(tr.price);
            bucketLow = Number(tr.price);
            hasBucketTrades = true;
          } else {
            bucketHigh = Math.max(bucketHigh, Number(tr.price));
            bucketLow = Math.min(bucketLow, Number(tr.price));
          }
          bucketTradesVol += Number(tr.qty || 0);
        }
      }

      const existing = byTime.get(bucketSec);
      if (existing) {
        byTime.set(bucketSec, {
          ...existing,
          time: bucketSec,
          high: Math.max(Number(existing.high), bucketHigh, currentPrice),
          low: Math.min(Number(existing.low), bucketLow, currentPrice),
          close: currentPrice,
          volume: Math.max(Number(existing.volume || 0), bucketTradesVol),
          isClosed: false,
          source: sourceLabel,
        });
      } else {
        const sortedPrev = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
        const prevClose = sortedPrev.length > 0 ? Number(sortedPrev[sortedPrev.length - 1].close) : bucketOpen;
        const openPrice = hasBucketTrades ? bucketOpen : prevClose || currentPrice;
        byTime.set(bucketSec, {
          asset: symbol,
          timeframe,
          time: bucketSec,
          open: openPrice,
          high: Math.max(openPrice, bucketHigh, currentPrice),
          low: Math.min(openPrice, bucketLow, currentPrice),
          close: currentPrice,
          volume: bucketTradesVol,
          isClosed: false,
          source: sourceLabel,
        });
      }
    }

    const merged = Array.from(byTime.values())
      .sort((a, b) => a.time - b.time)
      .slice(-140);
    this.liveCandleMap.set(key, merged);
    return merged;
  }

  public async getActiveLiveState(): Promise<any> {
    const allFxDescriptors = this.getRegisteredGlobalForexPairs();
    const bySym = new Map(allFxDescriptors.map((d) => [d.symbol, d]));
    const activeDesc = bySym.get(this.settings.activePair) || allFxDescriptors[0];
    const activeAnalysis = activeDesc
      ? await this.analyzeSinglePair(activeDesc, this.settings.timeframe, false)
      : null;

    return {
      success: true,
      activeOnly: true,
      serverTimeMs: Date.now(),
      settings: this.getSettings(),
      activeSnapshot: activeAnalysis,
      autoAnalysisLogs: this.autoBotLogs.slice(0, 30),
    };
  }

  public async getState(forceRefresh = false): Promise<any> {
    const allFxDescriptors = this.getRegisteredGlobalForexPairs();
    const pythonRuntime = await pythonBookmapBridge.getCapabilities().catch((err) => ({
      error: err?.message || 'Python Bookmap worker unavailable',
    }));

    const bySym = new Map(allFxDescriptors.map((d) => [d.symbol, d]));
    const activeDesc = bySym.get(this.settings.activePair) || allFxDescriptors[0];
    if (activeDesc && activeDesc.symbol !== this.settings.activePair) {
      this.saveSettings({ activePair: activeDesc.symbol });
    }

    const monitorSet = new Set<string>(this.settings.monitoredPairs.filter((s) => bySym.has(s)));
    if (activeDesc) monitorSet.add(activeDesc.symbol);

    const activeAnalysis = activeDesc
      ? await this.analyzeSinglePair(activeDesc, this.settings.timeframe, forceRefresh)
      : null;

    const monitoredSnapshots: any[] = [];
    for (const sym of monitorSet) {
      const desc = bySym.get(sym);
      if (!desc) continue;
      if (sym === activeDesc?.symbol && activeAnalysis) {
        monitoredSnapshots.push(activeAnalysis);
      } else {
        const snap = await this.analyzeSinglePair(desc, this.settings.timeframe, forceRefresh);
        if (snap) monitoredSnapshots.push(snap);
      }
    }

    const availablePairs: any[] = [];
    const omittedZeroDataPairs: string[] = [];

    for (const desc of allFxDescriptors) {
      const existingSnap =
        this.latestSnapshots.get(desc.symbol) ||
        monitoredSnapshots.find((m) => m.symbol === desc.symbol);
      const snapToUse = existingSnap || (await this.analyzeSinglePair(desc, this.settings.timeframe, false));

      if (snapToUse) {
        availablePairs.push({
          symbol: desc.symbol,
          label: desc.label,
          tier: desc.tier,
          digits: desc.digits,
          payout: desc.payout,
          providerId: snapToUse.providerId,
          providerLabel: snapToUse.providerLabel,
          providerSymbol: snapToUse.providerSymbol,
          bid: snapToUse.depth?.bestBid ?? null,
          ask: snapToUse.depth?.bestAsk ?? null,
          lastPrice: snapToUse.currentPrice,
          lastPriceSource: snapToUse.lastPriceSource,
          lastUpdated: snapToUse.lastUpdated,
          dataType: snapToUse.dataType,
          depthLevel: snapToUse.depthLevel,
          level2Status: snapToUse.level2Status,
          connectionStatus: snapToUse.connectionStatus,
          checksumVerified: Boolean(snapToUse.checksumVerified),
          bookSynced: Boolean(snapToUse.bookSynced),
          hasL2: Boolean(snapToUse.capabilities?.hasL2Depth),
          hasExecutedTrades: Boolean(snapToUse.capabilities?.hasExecutedTrades),
          hasRealVolume: Boolean(snapToUse.capabilities?.hasRealVolume),
          botState: snapToUse.autoAnalysisBot?.status || 'UNKNOWN',
          botDecision: snapToUse.autoAnalysisBot?.decision || 'REJECT',
          currentPrice: snapToUse.currentPrice,
          dataQuality: snapToUse.dataQuality,
        });
      } else {
        omittedZeroDataPairs.push(desc.symbol);
      }
    }

    return {
      success: true,
      settings: this.getSettings(),
      pythonRuntime,
      catalogCount: allFxDescriptors.length,
      availablePairs,
      omittedZeroDataPairs,
      activeSnapshot: activeAnalysis,
      autoAnalysisLogs: this.autoBotLogs.slice(0, 30),
      monitoredPairs: monitoredSnapshots.map((s) => ({
        symbol: s.symbol,
        label: s.label,
        tier: s.tier,
        providerSymbol: s.providerSymbol,
        currentPrice: s.currentPrice,
        lastPriceSource: s.lastPriceSource,
        spread: s.depth?.spread,
        bestBid: s.depth?.bestBid,
        bestAsk: s.depth?.bestAsk,
        poc: s.poc?.poc,
        vwap: s.vwap?.currentVwap,
        delta: s.delta?.currentDelta,
        cvd: s.delta?.currentCvd,
        imbalanceRatio: s.depth?.imbalanceRatio,
        dataType: s.dataType,
        depthLevel: s.depthLevel,
        level2Status: s.level2Status,
        dataQuality: s.dataQuality,
        connectionStatus: s.connectionStatus,
        providerLabel: s.providerLabel,
        lastUpdated: s.lastUpdated,
        botState: s.autoAnalysisBot?.status,
        autoTraderSignal: s.autoTraderSignal,
      })),
    };
  }

  public async getAuditReport(forceRefresh = true): Promise<any> {
    const state = await this.getState(forceRefresh);
    return {
      success: true,
      generatedAt: Date.now(),
      pythonRuntime: state.pythonRuntime,
      catalogCount: state.catalogCount,
      omittedZeroDataPairs: state.omittedZeroDataPairs,
      pairsMatrix: (state.availablePairs || []).map((p: any) => ({
        symbol: p.symbol,
        label: p.label,
        provider: p.providerLabel,
        providerSymbol: p.providerSymbol,
        bid: p.bid,
        ask: p.ask,
        lastPrice: p.lastPrice,
        lastPriceSource: p.lastPriceSource,
        lastUpdateMs: p.lastUpdated,
        dataType: p.dataType,
        depthLevel: p.depthLevel,
        connectionStatus: p.connectionStatus,
        hasRealPrices: p.lastPrice !== null,
        hasBidAsk: p.bid !== null && p.ask !== null,
        hasLevel2: p.hasL2,
        hasRealFootprint: p.hasExecutedTrades,
        hasTimeAndSales: p.hasExecutedTrades,
        hasRealVolume: p.hasRealVolume,
        hasRealHeatmap: p.hasL2,
        checksumVerified: p.checksumVerified,
        bookSynced: p.bookSynced,
        botState: p.botState,
      })),
      autoAnalysisLogs: state.autoAnalysisLogs,
      activeProviderHealthChecks: state.activeSnapshot?.providerHealthChecks || [],
    };
  }

  public async evaluateForAutoTrader(symbol: string, timeframe: number): Promise<any | null> {
    if (BookmapPairRegistry.isOtcSymbol(symbol)) {
      return {
        signal: 'WAIT',
        eligible: false,
        confidence: 0,
        reasonAr: 'محظور: استراتيجية Bookmap تدعم أزواج Forex العالمية فقط وتستبعد OTC بالكامل.',
        reasonEn: 'Blocked: Bookmap strategy excludes OTC pairs.',
      };
    }
    const clean = symbol.replace(/[^A-Za-z]/g, '').toUpperCase();
    const desc = this.getRegisteredGlobalForexPairs().find((d) => d.symbol === clean);
    if (!desc) {
      return {
        signal: 'WAIT',
        eligible: false,
        confidence: 0,
        reasonAr: `انتظار: الزوج ${symbol} غير مسجل كزوج Forex عالمي مدعوم في قائمة التطبيق.`,
        reasonEn: `WAIT: ${symbol} is not a registered Global Forex pair in the app catalog.`,
      };
    }
    const snap = await this.analyzeSinglePair(desc, timeframe, false);
    if (!snap) {
      return {
        signal: 'WAIT',
        eligible: false,
        confidence: 0,
        reasonAr: `انتظار: لا تتوفر بيانات سوق/سيولة حقيقية كافية للزوج ${symbol}.`,
        reasonEn: `WAIT: No verified live order-flow/market data for ${symbol}.`,
      };
    }
    if (snap.integrity?.haltAnalysis || !snap.bookSynced || !snap.capabilities?.hasL2Depth) {
      return {
        signal: 'WAIT',
        eligible: false,
        confidence: 0,
        reasonAr: `انتظار: حالة التحقق (${snap.autoAnalysisBot?.status || snap.level2Status}) لا تسمح بالدخول الآلي على ${symbol}.`,
        reasonEn: `WAIT: Integrity / L2 verification (${snap.autoAnalysisBot?.status || snap.level2Status}) blocks entry on ${symbol}.`,
        providerLabel: snap.providerLabel,
        dataQuality: snap.dataQuality,
      };
    }
    return {
      ...snap.autoTraderSignal,
      providerLabel: snap.providerLabel,
      dataQuality: snap.dataQuality,
      checksumVerified: snap.checksumVerified,
      bookSynced: snap.bookSynced,
    };
  }

  public getCachedAutoTraderSignal(symbol: string): any | null {
    const clean = String(symbol || '').replace(/[^A-Za-z]/g, '').toUpperCase();
    const snap = this.latestSnapshots.get(clean);
    if (!snap) return null;
    return {
      ...snap.autoTraderSignal,
      providerLabel: snap.providerLabel,
      dataQuality: snap.dataQuality,
      checksumVerified: snap.checksumVerified,
      bookSynced: snap.bookSynced,
      evaluatedAt: snap.lastUpdated,
    };
  }

  private async refreshActiveAndBroadcast(): Promise<void> {
    try {
      const desc = this.getRegisteredGlobalForexPairs().find((d) => d.symbol === this.settings.activePair);
      if (!desc) return;
      const snap = await this.analyzeSinglePair(desc, this.settings.timeframe, false);
      if (snap) {
        this.broadcastSSE('bookmap_update', {
          activeSnapshot: snap,
        });
      }
    } catch {}
  }

  public dispose(): void {
    if (this.unsubKraken) {
      this.unsubKraken();
      this.unsubKraken = null;
    }
  }
}
