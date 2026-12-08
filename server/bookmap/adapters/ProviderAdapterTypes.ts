import { Candle } from '../../types';

export type ProviderId =
  | 'KRAKEN_SPOT_FX'
  | 'SWISSQUOTE_BBO'
  | 'YAHOO_FX_OHLC'
  | 'POCKET_OPTION_APP_FEED';

export type DepthLevelCapability =
  | 'L2_ORDER_BOOK'
  | 'L1_BBO_ONLY'
  | 'OHLC_PRICE_ONLY'
  | 'UNAVAILABLE';

export type ProviderConnectionState =
  | 'CONNECTED'
  | 'CONNECTING'
  | 'RESYNCING'
  | 'DEGRADED'
  | 'DISCONNECTED'
  | 'UNAVAILABLE';

export interface BookLevel {
  price: number;
  size: number;
}

export interface BookLevelLifecycle {
  price: number;
  side: 'BID' | 'ASK';
  firstSeenTs: number;
  lastUpdatedTs: number;
  initialSize: number;
  currentSize: number;
  peakSize: number;
  updateCount: number;
  addedSizeTotal: number;
  pulledSizeTotal: number;
  persistenceMs: number;
}

export interface BookSnapshotFrame {
  ts: number;
  midPrice: number;
  checksumValid: boolean;
  bids: BookLevel[];
  asks: BookLevel[];
}

export interface ExecutedTradeTick {
  tradeId: string;
  ts: number;
  price: number;
  qty: number;
  side: 'buy' | 'sell';
  ordType?: string;
}

export interface OrderBookChangeEvent {
  ts: number;
  type: 'ADDED' | 'MODIFIED' | 'REMOVED';
  side: 'BID' | 'ASK';
  price: number;
  previousSize: number;
  newSize: number;
  sizeDelta: number;
  executedMatchedSize: number;
  isUnfilledPull: boolean;
}

export interface ProviderHealthCheck {
  providerId: ProviderId;
  providerName: string;
  authenticatedRequired: boolean;
  authVerified: boolean;
  apiReachable: boolean;
  wsConnected: boolean;
  pricesReceiving: boolean;
  orderBookReceiving: boolean;
  executedTradesReceiving: boolean;
  timestampsValid: boolean;
  orderingValid: boolean;
  duplicatesDetected: number;
  staleCacheRejected: number;
  checksumFailures: number;
  resyncCount: number;
  lastCheckedMs: number;
  lastMessageMs: number;
  lastError: string | null;
}

export interface AdapterPairSnapshot {
  symbol: string;
  providerId: ProviderId;
  providerName: string;
  providerSymbol: string;
  bid: number | null;
  ask: number | null;
  lastPrice: number | null;
  lastPriceSource: string | null;
  lastUpdateMs: number;
  dataType: 'L2_DEPTH_AND_EXECUTED_TAPE' | 'L1_BBO_QUOTE' | 'OHLC_BARS_NO_VOLUME' | 'TICK_L1_ONLY' | 'UNAVAILABLE';
  depthLevel: DepthLevelCapability;
  connectionStatus: ProviderConnectionState;
  hasRealVolume: boolean;
  checksumVerified: boolean;
  bookSynced: boolean;
  resyncCount: number;
  bids: BookLevel[];
  asks: BookLevel[];
  bookSnapshots: BookSnapshotFrame[];
  levelLifecycles: BookLevelLifecycle[];
  recentBookChanges: OrderBookChangeEvent[];
  trades: ExecutedTradeTick[];
  candles: Candle[];
  health: ProviderHealthCheck;
}
