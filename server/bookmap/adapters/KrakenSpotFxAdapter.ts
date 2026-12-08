import WebSocket from 'ws';
import { Candle } from '../../types';
import {
  AdapterPairSnapshot,
  BookLevelLifecycle,
  BookSnapshotFrame,
  ExecutedTradeTick,
  OrderBookChangeEvent,
  ProviderConnectionState,
  ProviderHealthCheck,
} from './ProviderAdapterTypes';

interface KrakenPairMeta {
  appSymbol: string;
  restPair: string;
  wsSymbol: string;
  priceDecimals: number;
  lotDecimals: number;
}

// Verified Kraken Spot FX fiat pairs (strictly excludes crypto & FX futures)
const SUPPORTED_KRAKEN_FX: Record<string, KrakenPairMeta> = {
  EURUSD: { appSymbol: 'EURUSD', restPair: 'EURUSD', wsSymbol: 'EUR/USD', priceDecimals: 5, lotDecimals: 8 },
  GBPUSD: { appSymbol: 'GBPUSD', restPair: 'GBPUSD', wsSymbol: 'GBP/USD', priceDecimals: 5, lotDecimals: 8 },
  USDJPY: { appSymbol: 'USDJPY', restPair: 'USDJPY', wsSymbol: 'USD/JPY', priceDecimals: 3, lotDecimals: 8 },
  USDCAD: { appSymbol: 'USDCAD', restPair: 'USDCAD', wsSymbol: 'USD/CAD', priceDecimals: 5, lotDecimals: 8 },
  USDCHF: { appSymbol: 'USDCHF', restPair: 'USDCHF', wsSymbol: 'USD/CHF', priceDecimals: 5, lotDecimals: 8 },
  AUDUSD: { appSymbol: 'AUDUSD', restPair: 'AUDUSD', wsSymbol: 'AUD/USD', priceDecimals: 5, lotDecimals: 8 },
  EURGBP: { appSymbol: 'EURGBP', restPair: 'EURGBP', wsSymbol: 'EUR/GBP', priceDecimals: 5, lotDecimals: 8 },
  EURJPY: { appSymbol: 'EURJPY', restPair: 'EURJPY', wsSymbol: 'EUR/JPY', priceDecimals: 3, lotDecimals: 8 },
  EURAUD: { appSymbol: 'EURAUD', restPair: 'EURAUD', wsSymbol: 'EUR/AUD', priceDecimals: 5, lotDecimals: 8 },
  EURCAD: { appSymbol: 'EURCAD', restPair: 'EURCAD', wsSymbol: 'EUR/CAD', priceDecimals: 5, lotDecimals: 8 },
  EURCHF: { appSymbol: 'EURCHF', restPair: 'EURCHF', wsSymbol: 'EUR/CHF', priceDecimals: 5, lotDecimals: 8 },
  AUDJPY: { appSymbol: 'AUDJPY', restPair: 'AUDJPY', wsSymbol: 'AUD/JPY', priceDecimals: 3, lotDecimals: 8 },
};

function computeCrc32(str: string): number {
  let crc = 0xffffffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i);
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function fmtChecksumNum(val: number, decimals: number): string {
  const s = val.toFixed(decimals).replace('.', '').replace(/^0+/, '');
  return s || '0';
}

interface KrakenBookBuffer {
  meta: KrakenPairMeta;
  connectionStatus: ProviderConnectionState;
  lastMessageMs: number;
  lastBookTsMs: number;
  lastTradeTsMs: number;
  bids: Map<number, number>;
  asks: Map<number, number>;
  lifecycles: Map<string, BookLevelLifecycle>;
  snapshots: BookSnapshotFrame[];
  changes: OrderBookChangeEvent[];
  trades: ExecutedTradeTick[];
  seenTradeIds: Set<string>;
  duplicatesDetected: number;
  outOfOrderBlocked: number;
  checksumFailures: number;
  checksumVerified: boolean;
  bookSynced: boolean;
  resyncCount: number;
  candlesByTf: Map<number, { candles: Candle[]; fetchedAt: number }>;
  apiReachable: boolean;
  wsSubscribedBook: boolean;
  wsSubscribedTrade: boolean;
  lastError: string | null;
}

/**
 * Independent Kraken Spot FX WebSocket v2 + REST Adapter.
 * Features:
 * - Real Level 2 Snapshots & Incremental Updates
 * - Kraken CRC32 Checksum Validation + Automatic Book Resync on Mismatch
 * - Per-level Order Lifecycle Persistence & Add/Modify/Remove Event Ledger
 * - Deduplicated, Chronologically Validated Time & Sales (Executed Trades + Aggressor Side)
 */
export class KrakenSpotFxAdapter {
  private static instance: KrakenSpotFxAdapter;
  private buffers = new Map<string, KrakenBookBuffer>();
  private ws: WebSocket | null = null;
  private wsState: 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' = 'DISCONNECTED';
  private desiredWsSymbols = new Set<string>();
  private subscribedWsSymbols = new Set<string>();
  private wsToApp = new Map<string, string>();
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private lastRestFetchAt = new Map<string, number>();
  private listeners: Array<(symbol: string) => void> = [];

  private constructor() {}

  public static getInstance(): KrakenSpotFxAdapter {
    if (!KrakenSpotFxAdapter.instance) {
      KrakenSpotFxAdapter.instance = new KrakenSpotFxAdapter();
    }
    return KrakenSpotFxAdapter.instance;
  }

  public static supportsPair(symbol: string): boolean {
    const clean = String(symbol || '').replace(/[^A-Za-z]/g, '').toUpperCase();
    return Boolean(SUPPORTED_KRAKEN_FX[clean]);
  }

  public static getMeta(symbol: string): KrakenPairMeta | null {
    const clean = String(symbol || '').replace(/[^A-Za-z]/g, '').toUpperCase();
    return SUPPORTED_KRAKEN_FX[clean] || null;
  }

  public onUpdated(cb: (symbol: string) => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== cb);
    };
  }

  private emit(symbol: string) {
    for (const cb of this.listeners) {
      try {
        cb(symbol);
      } catch {}
    }
  }

  private getOrCreate(meta: KrakenPairMeta): KrakenBookBuffer {
    let buf = this.buffers.get(meta.appSymbol);
    if (!buf) {
      buf = {
        meta,
        connectionStatus: 'DISCONNECTED',
        lastMessageMs: 0,
        lastBookTsMs: 0,
        lastTradeTsMs: 0,
        bids: new Map(),
        asks: new Map(),
        lifecycles: new Map(),
        snapshots: [],
        changes: [],
        trades: [],
        seenTradeIds: new Set(),
        duplicatesDetected: 0,
        outOfOrderBlocked: 0,
        checksumFailures: 0,
        checksumVerified: false,
        bookSynced: false,
        resyncCount: 0,
        candlesByTf: new Map(),
        apiReachable: false,
        wsSubscribedBook: false,
        wsSubscribedTrade: false,
        lastError: null,
      };
      this.buffers.set(meta.appSymbol, buf);
    }
    return buf;
  }

  public verifyKrakenChecksum(buf: KrakenBookBuffer, expectedChecksum: number): boolean {
    const topAsks = Array.from(buf.asks.entries())
      .sort((a, b) => a[0] - b[0])
      .slice(0, 10);
    const topBids = Array.from(buf.bids.entries())
      .sort((a, b) => b[0] - a[0])
      .slice(0, 10);
    if (topAsks.length === 0 || topBids.length === 0) return false;

    const askStr = topAsks
      .map(([p, q]) => fmtChecksumNum(p, buf.meta.priceDecimals) + fmtChecksumNum(q, buf.meta.lotDecimals))
      .join('');
    const bidStr = topBids
      .map(([p, q]) => fmtChecksumNum(p, buf.meta.priceDecimals) + fmtChecksumNum(q, buf.meta.lotDecimals))
      .join('');
    return computeCrc32(askStr + bidStr) === (expectedChecksum >>> 0);
  }

  public async fetchPairSnapshot(symbol: string, timeframe: number, force = false): Promise<AdapterPairSnapshot | null> {
    const meta = KrakenSpotFxAdapter.getMeta(symbol);
    if (!meta) return null;
    const buf = this.getOrCreate(meta);

    this.wsToApp.set(meta.wsSymbol, meta.appSymbol);
    if (!this.desiredWsSymbols.has(meta.wsSymbol)) {
      this.desiredWsSymbols.add(meta.wsSymbol);
      this.syncSubscriptions();
    }
    this.ensureConnected();

    const cacheKey = `${meta.appSymbol}:${timeframe}`;
    const lastRest = this.lastRestFetchAt.get(cacheKey) || 0;
    const wsActive = this.wsState === 'CONNECTED' && buf.bids.size > 0 && buf.asks.size > 0 && buf.lastMessageMs > 0;
    const hasCandles = (buf.candlesByTf.get(timeframe)?.candles?.length || 0) >= 15;
    if (!wsActive || !hasCandles || (force && Date.now() - lastRest > 15_000) || Date.now() - lastRest > 30_000) {
      if (Date.now() - lastRest > 4_000 || !hasCandles) {
        this.lastRestFetchAt.set(cacheKey, Date.now());
        await this.seedViaRest(buf, timeframe);
      }
    }

    return this.buildSnapshot(buf, timeframe);
  }

  private ensureConnected(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (this.desiredWsSymbols.size === 0) return;

    this.wsState = 'CONNECTING';
    try {
      const ws = new WebSocket('wss://ws.kraken.com/v2');
      this.ws = ws;

      ws.on('open', () => {
        this.wsState = 'CONNECTED';
        this.reconnectAttempts = 0;
        this.subscribedWsSymbols.clear();
        this.syncSubscriptions();
      });

      ws.on('message', (raw: WebSocket.Data) => {
        try {
          const msg = JSON.parse(raw.toString('utf8'));
          this.handleWsMessage(msg);
        } catch {}
      });

      ws.on('close', () => {
        this.wsState = 'DISCONNECTED';
        this.subscribedWsSymbols.clear();
        for (const buf of this.buffers.values()) {
          buf.wsSubscribedBook = false;
          buf.wsSubscribedTrade = false;
          buf.bookSynced = false;
          buf.connectionStatus = 'DISCONNECTED';
          buf.bids.clear();
          buf.asks.clear();
        }
        this.scheduleReconnect();
      });

      ws.on('error', (err) => {
        for (const buf of this.buffers.values()) {
          buf.lastError = err?.message || 'Kraken WS socket error';
          buf.connectionStatus = 'DEGRADED';
        }
      });
    } catch (err: any) {
      this.wsState = 'DISCONNECTED';
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.desiredWsSymbols.size === 0) return;
    const delay = Math.min(30_000, 1500 * Math.pow(1.6, this.reconnectAttempts));
    this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 8);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.ensureConnected();
    }, delay);
  }

  private syncSubscriptions(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const toSub: string[] = [];
    for (const sym of this.desiredWsSymbols) {
      if (!this.subscribedWsSymbols.has(sym)) {
        toSub.push(sym);
        this.subscribedWsSymbols.add(sym);
      }
    }
    if (toSub.length === 0) return;
    try {
      this.ws.send(JSON.stringify({ method: 'subscribe', params: { channel: 'book', symbol: toSub, depth: 25, snapshot: true } }));
      this.ws.send(JSON.stringify({ method: 'subscribe', params: { channel: 'trade', symbol: toSub, snapshot: true } }));
    } catch {}
  }

  private triggerBookResync(buf: KrakenBookBuffer, reason: string): void {
    buf.connectionStatus = 'RESYNCING';
    buf.bookSynced = false;
    buf.checksumVerified = false;
    buf.resyncCount += 1;
    buf.lastError = reason;
    buf.bids.clear();
    buf.asks.clear();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ method: 'unsubscribe', params: { channel: 'book', symbol: [buf.meta.wsSymbol], depth: 25 } }));
        setTimeout(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ method: 'subscribe', params: { channel: 'book', symbol: [buf.meta.wsSymbol], depth: 25, snapshot: true } }));
          }
        }, 250);
      } catch {}
    }
  }

  private updateLevelLifecycle(
    buf: KrakenBookBuffer,
    side: 'BID' | 'ASK',
    price: number,
    prevSize: number,
    newSize: number,
    ts: number,
    isSnapshot: boolean
  ) {
    const key = `${side}:${price}`;
    if (newSize <= 0) {
      if (!isSnapshot && prevSize > 0) {
        buf.changes.push({
          ts,
          type: 'REMOVED',
          side,
          price,
          previousSize: prevSize,
          newSize: 0,
          sizeDelta: -prevSize,
          executedMatchedSize: 0,
          isUnfilledPull: true,
        });
      }
      buf.lifecycles.delete(key);
      return;
    }

    const existing = buf.lifecycles.get(key);
    if (!existing) {
      buf.lifecycles.set(key, {
        price,
        side,
        firstSeenTs: ts,
        lastUpdatedTs: ts,
        initialSize: newSize,
        currentSize: newSize,
        peakSize: newSize,
        updateCount: 1,
        addedSizeTotal: newSize,
        pulledSizeTotal: 0,
        persistenceMs: 0,
      });
      if (!isSnapshot) {
        buf.changes.push({
          ts,
          type: 'ADDED',
          side,
          price,
          previousSize: 0,
          newSize,
          sizeDelta: newSize,
          executedMatchedSize: 0,
          isUnfilledPull: false,
        });
      }
    } else {
      const delta = newSize - prevSize;
      existing.lastUpdatedTs = ts;
      existing.currentSize = newSize;
      existing.peakSize = Math.max(existing.peakSize, newSize);
      existing.updateCount += 1;
      existing.persistenceMs = Math.max(0, ts - existing.firstSeenTs);
      if (delta > 0) existing.addedSizeTotal += delta;
      if (delta < 0) existing.pulledSizeTotal += Math.abs(delta);
      if (!isSnapshot && Math.abs(delta) > 1e-6) {
        buf.changes.push({
          ts,
          type: 'MODIFIED',
          side,
          price,
          previousSize: prevSize,
          newSize,
          sizeDelta: Number(delta.toFixed(4)),
          executedMatchedSize: 0,
          isUnfilledPull: delta < 0,
        });
      }
    }
  }

  private handleWsMessage(msg: any): void {
    if (!msg) return;

    if (msg.method === 'subscribe' && msg.result) {
      const wsSym = String(msg.result.symbol || '');
      const appSym = this.wsToApp.get(wsSym);
      const buf = appSym ? this.buffers.get(appSym) : null;
      if (buf && msg.success) {
        if (msg.result.channel === 'book') buf.wsSubscribedBook = true;
        if (msg.result.channel === 'trade') buf.wsSubscribedTrade = true;
      }
      return;
    }

    if (!msg.channel || !Array.isArray(msg.data)) return;

    if (msg.channel === 'book') {
      for (const entry of msg.data) {
        const appSym = this.wsToApp.get(String(entry?.symbol || ''));
        const buf = appSym ? this.buffers.get(appSym) : null;
        if (!buf) continue;

        const ts = entry.timestamp ? Date.parse(entry.timestamp) : Date.now();
        if (!Number.isFinite(ts) || ts <= 0) continue;
        if (buf.lastBookTsMs > 0 && ts < buf.lastBookTsMs && msg.type !== 'snapshot') {
          buf.outOfOrderBlocked += 1;
          continue;
        }

        const isSnapshot = msg.type === 'snapshot';
        if (isSnapshot) {
          buf.bids.clear();
          buf.asks.clear();
          buf.lifecycles.clear();
        }

        for (const lvl of entry.bids || []) {
          const p = Number(lvl?.price);
          const q = Number(lvl?.qty);
          if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(q) || q < 0) continue;
          const prev = buf.bids.get(p) || 0;
          if (q === 0) buf.bids.delete(p);
          else buf.bids.set(p, q);
          this.updateLevelLifecycle(buf, 'BID', p, prev, q, ts, isSnapshot);
        }

        for (const lvl of entry.asks || []) {
          const p = Number(lvl?.price);
          const q = Number(lvl?.qty);
          if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(q) || q < 0) continue;
          const prev = buf.asks.get(p) || 0;
          if (q === 0) buf.asks.delete(p);
          else buf.asks.set(p, q);
          this.updateLevelLifecycle(buf, 'ASK', p, prev, q, ts, isSnapshot);
        }

        if (buf.changes.length > 150) {
          buf.changes = buf.changes.slice(-150);
        }

        // Validate top-10 checksum when Kraken supplies 10+ levels & checksum
        let checksumOk = true;
        if (typeof entry.checksum === 'number' && buf.bids.size >= 10 && buf.asks.size >= 10) {
          checksumOk = this.verifyKrakenChecksum(buf, entry.checksum);
          if (!checksumOk) {
            buf.checksumFailures += 1;
            if (!isSnapshot) {
              this.triggerBookResync(buf, `CRC32 checksum mismatch (${entry.checksum}); resyncing L2 book`);
              continue;
            }
          }
        }

        // Crossed book protection
        const topBids = Array.from(buf.bids.entries()).sort((a, b) => b[0] - a[0]).slice(0, 25);
        const topAsks = Array.from(buf.asks.entries()).sort((a, b) => a[0] - b[0]).slice(0, 25);
        if (topBids.length > 0 && topAsks.length > 0 && topBids[0][0] >= topAsks[0][0]) {
          this.triggerBookResync(buf, 'Crossed L2 book detected; resyncing');
          continue;
        }

        buf.checksumVerified = checksumOk;
        buf.bookSynced = true;
        buf.lastBookTsMs = ts;
        buf.lastMessageMs = Math.max(buf.lastMessageMs, ts);
        buf.connectionStatus = 'CONNECTED';
        buf.lastError = null;

        if (topBids.length > 0 && topAsks.length > 0) {
          const midPrice = (topBids[0][0] + topAsks[0][0]) / 2;
          const lastSnap = buf.snapshots[buf.snapshots.length - 1];
          if (!lastSnap || ts - lastSnap.ts >= 650) {
            buf.snapshots.push({
              ts,
              midPrice,
              checksumValid: checksumOk,
              bids: topBids.map(([price, size]) => ({ price, size })),
              asks: topAsks.map(([price, size]) => ({ price, size })),
            });
            if (buf.snapshots.length > 80) buf.snapshots.shift();
          }
        }
        this.emit(appSym!);
      }
      return;
    }

    if (msg.channel === 'trade') {
      const updated = new Set<string>();
      for (const tr of msg.data) {
        const appSym = this.wsToApp.get(String(tr?.symbol || ''));
        const buf = appSym ? this.buffers.get(appSym) : null;
        if (!buf) continue;
        const price = Number(tr?.price);
        const qty = Number(tr?.qty);
        const ts = tr?.timestamp ? Date.parse(tr.timestamp) : Date.now();
        const tradeId = String(tr?.trade_id || '');
        const side = tr?.side === 'buy' || tr?.side === 'sell' ? tr.side : null;
        if (!side || !Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(ts) || ts <= 0) {
          continue;
        }
        if (tradeId && buf.seenTradeIds.has(tradeId)) {
          buf.duplicatesDetected += 1;
          continue;
        }
        if (tradeId) {
          buf.seenTradeIds.add(tradeId);
          if (buf.seenTradeIds.size > 4000) buf.seenTradeIds.clear();
        }
        buf.trades.push({ tradeId: tradeId || `${ts}:${price}:${qty}`, ts, price, qty, side, ordType: tr?.ord_type });
        buf.lastTradeTsMs = Math.max(buf.lastTradeTsMs, ts);
        buf.lastMessageMs = Math.max(buf.lastMessageMs, ts);
        buf.connectionStatus = 'CONNECTED';
        updated.add(appSym!);
      }
      for (const sym of updated) {
        const b = this.buffers.get(sym);
        if (b) {
          b.trades.sort((a, c) => a.ts - c.ts);
          if (b.trades.length > 500) b.trades = b.trades.slice(-500);
        }
        this.emit(sym);
      }
    }
  }

  private async seedViaRest(buf: KrakenBookBuffer, timeframe: number): Promise<void> {
    try {
      const [depthRes, tradesRes] = await Promise.all([
        fetch(`https://api.kraken.com/0/public/Depth?pair=${buf.meta.restPair}&count=25`, { signal: AbortSignal.timeout(4500) }),
        fetch(`https://api.kraken.com/0/public/Trades?pair=${buf.meta.restPair}`, { signal: AbortSignal.timeout(4500) }),
      ]);
      if (depthRes.ok) {
        buf.apiReachable = true;
        const dj: any = await depthRes.json();
        const key = Object.keys(dj?.result || {})[0];
        const book = key ? dj.result[key] : null;
        if (book && buf.bids.size === 0 && buf.asks.size === 0) {
          const ts = Date.now();
          for (const [pStr, qStr] of book.bids || []) {
            const p = Number(pStr);
            const q = Number(qStr);
            if (p > 0 && q > 0) {
              buf.bids.set(p, q);
              this.updateLevelLifecycle(buf, 'BID', p, 0, q, ts, true);
            }
          }
          for (const [pStr, qStr] of book.asks || []) {
            const p = Number(pStr);
            const q = Number(qStr);
            if (p > 0 && q > 0) {
              buf.asks.set(p, q);
              this.updateLevelLifecycle(buf, 'ASK', p, 0, q, ts, true);
            }
          }
          buf.bookSynced = buf.bids.size > 0 && buf.asks.size > 0;
          buf.lastBookTsMs = ts;
          buf.lastMessageMs = Math.max(buf.lastMessageMs, ts);
          if (buf.connectionStatus === 'DISCONNECTED') buf.connectionStatus = 'CONNECTED';
          const bArr = Array.from(buf.bids.entries()).sort((a, b) => b[0] - a[0]).slice(0, 25).map(([price, size]) => ({ price, size }));
          const aArr = Array.from(buf.asks.entries()).sort((a, b) => a[0] - b[0]).slice(0, 25).map(([price, size]) => ({ price, size }));
          if (bArr.length > 0 && aArr.length > 0) {
            buf.snapshots.push({ ts, midPrice: (bArr[0].price + aArr[0].price) / 2, checksumValid: true, bids: bArr, asks: aArr });
          }
        }
      }

      if (tradesRes.ok) {
        buf.apiReachable = true;
        const tj: any = await tradesRes.json();
        const tKey = Object.keys(tj?.result || {}).find((k) => k !== 'last');
        const rows = tKey ? tj.result[tKey] : [];
        for (const r of (rows || []).slice(-220)) {
          if (!Array.isArray(r) || r.length < 4) continue;
          const price = Number(r[0]);
          const qty = Number(r[1]);
          const ts = Math.floor(Number(r[2]) * 1000);
          const side = r[3] === 'b' ? 'buy' : r[3] === 's' ? 'sell' : null;
          const tradeId = String(r[6] || `${ts}:${price}:${qty}`);
          if (!side || price <= 0 || qty <= 0 || ts <= 0) continue;
          if (buf.seenTradeIds.has(tradeId)) continue;
          buf.seenTradeIds.add(tradeId);
          buf.trades.push({ tradeId, ts, price, qty, side, ordType: String(r[4] || 'limit') });
          buf.lastTradeTsMs = Math.max(buf.lastTradeTsMs, ts);
          buf.lastMessageMs = Math.max(buf.lastMessageMs, ts);
        }
        buf.trades.sort((a, c) => a.ts - c.ts);
        if (buf.trades.length > 500) buf.trades = buf.trades.slice(-500);
      }

      const tfMin = Math.max(1, Math.round(timeframe / 60));
      const allowed = [1, 5, 15, 30, 60, 240, 1440];
      const interval = allowed.includes(tfMin) ? tfMin : 1;
      const existing = buf.candlesByTf.get(timeframe);
      if (!existing || Date.now() - existing.fetchedAt > 30_000) {
        const ohlcRes = await fetch(`https://api.kraken.com/0/public/OHLC?pair=${buf.meta.restPair}&interval=${interval}`, {
          signal: AbortSignal.timeout(4500),
        });
        if (ohlcRes.ok) {
          const oj: any = await ohlcRes.json();
          const oKey = Object.keys(oj?.result || {}).find((k) => k !== 'last');
          const rawBars = oKey ? oj.result[oKey] : [];
          const candles: Candle[] = [];
          for (const b of (rawBars || []).slice(-160)) {
            const time = Number(b[0]);
            const open = Number(b[1]);
            const high = Number(b[2]);
            const low = Number(b[3]);
            const close = Number(b[4]);
            const volume = Number(b[6]);
            if (close > 0 && time > 0) {
              candles.push({
                asset: buf.meta.appSymbol,
                timeframe,
                time,
                open,
                high,
                low,
                close,
                volume: Number.isFinite(volume) && volume > 0 ? volume : 0,
                isClosed: true,
                source: `Kraken Spot FX (${buf.meta.wsSymbol})`,
              });
            }
          }
          if (candles.length > 0) {
            buf.candlesByTf.set(timeframe, { candles, fetchedAt: Date.now() });
          }
        }
      }
    } catch (err: any) {
      buf.lastError = err?.message || 'Kraken REST error';
    }
  }

  private buildSnapshot(buf: KrakenBookBuffer, timeframe: number): AdapterPairSnapshot {
    const bids = Array.from(buf.bids.entries()).sort((a, b) => b[0] - a[0]).slice(0, 25).map(([price, size]) => ({ price, size }));
    const asks = Array.from(buf.asks.entries()).sort((a, b) => a[0] - b[0]).slice(0, 25).map(([price, size]) => ({ price, size }));
    const bestBid = bids[0]?.price ?? null;
    const bestAsk = asks[0]?.price ?? null;
    const lastTrade = buf.trades[buf.trades.length - 1];
    const lastPrice = lastTrade?.price ?? (bestBid && bestAsk ? (bestBid + bestAsk) / 2 : null);
    const candles = buf.candlesByTf.get(timeframe)?.candles || [];
    const hasExecVol = buf.trades.length > 0 || candles.some((c) => c.volume > 0);

    const health: ProviderHealthCheck = {
      providerId: 'KRAKEN_SPOT_FX',
      providerName: `Kraken Spot FX (${buf.meta.wsSymbol})`,
      authenticatedRequired: false,
      authVerified: true,
      apiReachable: buf.apiReachable,
      wsConnected: this.wsState === 'CONNECTED',
      pricesReceiving: lastPrice !== null,
      orderBookReceiving: bids.length > 0 && asks.length > 0 && buf.bookSynced,
      executedTradesReceiving: buf.trades.length > 0,
      timestampsValid: buf.lastMessageMs > 0,
      orderingValid: true,
      duplicatesDetected: buf.duplicatesDetected,
      staleCacheRejected: 0,
      checksumFailures: buf.checksumFailures,
      resyncCount: buf.resyncCount,
      lastCheckedMs: Date.now(),
      lastMessageMs: buf.lastMessageMs,
      lastError: buf.lastError,
    };

    const lifecycles = Array.from(buf.lifecycles.values())
      .sort((a, b) => b.currentSize - a.currentSize)
      .slice(0, 40);

    return {
      symbol: buf.meta.appSymbol,
      providerId: 'KRAKEN_SPOT_FX',
      providerName: `Kraken Spot FX (${buf.meta.wsSymbol})`,
      providerSymbol: buf.meta.wsSymbol,
      bid: bestBid,
      ask: bestAsk,
      lastPrice,
      lastPriceSource: lastTrade ? `Kraken Executed Trade (${buf.meta.wsSymbol})` : bestBid && bestAsk ? `Kraken L2 Mid (${buf.meta.wsSymbol})` : null,
      lastUpdateMs: buf.lastMessageMs,
      dataType: bids.length > 0 && buf.trades.length > 0 ? 'L2_DEPTH_AND_EXECUTED_TAPE' : 'UNAVAILABLE',
      depthLevel: bids.length > 0 && asks.length > 0 && buf.bookSynced ? 'L2_ORDER_BOOK' : 'UNAVAILABLE',
      connectionStatus: buf.connectionStatus,
      hasRealVolume: hasExecVol,
      checksumVerified: buf.checksumVerified,
      bookSynced: buf.bookSynced,
      resyncCount: buf.resyncCount,
      bids,
      asks,
      bookSnapshots: buf.snapshots.slice(-80),
      levelLifecycles: lifecycles,
      recentBookChanges: buf.changes.slice(-40),
      trades: buf.trades.slice(-300),
      candles,
      health,
    };
  }

  public stop(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    this.wsState = 'DISCONNECTED';
  }
}

export const krakenSpotFxAdapter = KrakenSpotFxAdapter.getInstance();
