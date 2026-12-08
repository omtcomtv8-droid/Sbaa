import type { Response } from 'express';
import { CandleBuilder } from '../CandleBuilder';
import { MarketDataStore } from '../MarketDataStore';
import { PocketOptionService } from '../PocketOptionService';
import { StrategyEngine } from '../StrategyEngine';
import { SabaaService } from '../sabaaServices';
import { HistoricalCandleService } from '../HistoricalCandleService';
import { AutoTraderEngine } from '../AutoTraderEngine';
import { SbaaStrategyEngine } from '../sbaa/SbaaStrategyEngine';
import { AccountMode } from '../types';
import { telegramBotService } from './TelegramBotService';
import { isTrendFollowingProStrategy, pythonStrategyBridge } from '../PythonStrategyBridge';
import { BookmapService } from '../bookmap/BookmapService';

const OWNER_EMAIL = (process.env.ADMIN_OWNER_EMAIL || 'zakurmahmut@gmail.com').trim().toLowerCase();

export interface PublicMarketFeed {
  candleBuilder: CandleBuilder;
  marketDataStore: MarketDataStore;
  otcCandleStore: ReturnType<MarketDataStore['getOTCCandleStore']>;
  strategyEngine: StrategyEngine;
  sabaaService: SabaaService;
  poService: PocketOptionService;
  scannerHistoricalService: HistoricalCandleService;
}

export interface UserWorkspace {
  userId: string;
  userEmail: string;
  isOwner: boolean;
  candleBuilder: CandleBuilder;
  marketDataStore: MarketDataStore;
  otcCandleStore: ReturnType<MarketDataStore['getOTCCandleStore']>;
  strategyEngine: StrategyEngine;
  sabaaService: SabaaService;
  poService: PocketOptionService;
  sbaaEngine: SbaaStrategyEngine;
  autoTraderEngine: AutoTraderEngine;
  bookmapService: BookmapService;
  sseClients: Response[];
  lastActiveAt: number;
  broadcastSSE: (event: string, data: any) => void;
  getUpstreamGate: () => {
    isAuthVerified: boolean;
    isConnected: boolean;
    waitReason: string | null;
  };
  getEffectiveDemoBalance: (brokerBalance: number | null | undefined) => number | null;
  getDiagnosticsWithSimulation: () => any;
  getSimulatedOrders: () => {
    activeDeals: any[];
    history: any[];
    total: number;
  };
  clearSimulatedState: () => void;
}

export class UserWorkspaceManager {
  private static instance: UserWorkspaceManager;
  private workspaces = new Map<string, UserWorkspace>();
  private publicFeed: PublicMarketFeed | null = null;

  private constructor() {}

  public static getInstance(): UserWorkspaceManager {
    if (!UserWorkspaceManager.instance) {
      UserWorkspaceManager.instance = new UserWorkspaceManager();
    }
    return UserWorkspaceManager.instance;
  }

  public getPublicMarketFeed(): PublicMarketFeed {
    if (this.publicFeed) {
      return this.publicFeed;
    }

    const candleBuilder = new CandleBuilder();
    const marketDataStore = new MarketDataStore('EURUSD_otc', 60);
    const otcCandleStore = marketDataStore.getOTCCandleStore();
    const strategyEngine = new StrategyEngine(candleBuilder, undefined, marketDataStore);
    const sabaaService = new SabaaService();
    const scannerHistoricalService = new HistoricalCandleService();

    const defaultEndpoint = PocketOptionService.cleanEndpoint(
      process.env.PO_ENDPOINT || 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket'
    );

    // Public feed NEVER holds any user's SSD credentials
    const poService = new PocketOptionService(
      candleBuilder,
      defaultEndpoint,
      '',
      false,
      'EURUSD_otc',
      60,
      null
    );
    poService.switchAccountMode('REAL');

    const initialCandles = candleBuilder.getCandles('EURUSD_otc', 60);
    if (initialCandles.length > 0) {
      otcCandleStore.loadBrokerCandles('EURUSD_otc', 60, initialCandles);
      marketDataStore.loadHistoricalCandles('EURUSD_otc', 60, initialCandles);
    }

    this.publicFeed = {
      candleBuilder,
      marketDataStore,
      otcCandleStore,
      strategyEngine,
      sabaaService,
      poService,
      scannerHistoricalService,
    };
    return this.publicFeed;
  }

  public getWorkspace(userId: string): UserWorkspace | undefined {
    return this.workspaces.get(userId);
  }

  public getOrCreateWorkspace(userId: string, userEmail?: string): UserWorkspace {
    const cleanId = String(userId || '').trim();
    if (!cleanId) {
      throw new Error('Authenticated userId is required to create a workspace');
    }

    const existing = this.workspaces.get(cleanId);
    if (existing) {
      existing.lastActiveAt = Date.now();
      if (userEmail && !existing.userEmail) {
        existing.userEmail = userEmail.trim().toLowerCase();
        existing.isOwner = existing.userEmail === OWNER_EMAIL;
      }
      return existing;
    }

    const normalizedEmail = (userEmail || '').trim().toLowerCase();
    const isOwner = normalizedEmail === OWNER_EMAIL;

    const candleBuilder = new CandleBuilder();
    const marketDataStore = new MarketDataStore('EURUSD_otc', 60);
    const otcCandleStore = marketDataStore.getOTCCandleStore();
    const strategyEngine = new StrategyEngine(candleBuilder, undefined, marketDataStore);
    const sabaaService = new SabaaService();
    const sseClients: Response[] = [];

    const broadcastSSE = (event: string, data: any) => {
      if (sseClients.length === 0) return;
      const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      for (let i = sseClients.length - 1; i >= 0; i--) {
        try {
          sseClients[i].write(payload);
        } catch {
          sseClients.splice(i, 1);
        }
      }
    };

    const defaultMode: AccountMode = 'REAL';
    const defaultEndpoint = PocketOptionService.cleanEndpoint(
      process.env.PO_ENDPOINT || 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket'
    );

    // Strictly empty credentials on workspace creation: user must explicitly link their own SSD
    const poService = new PocketOptionService(
      candleBuilder,
      defaultEndpoint,
      '',
      false,
      'EURUSD_otc',
      60,
      null
    );
    marketDataStore.setAccountMode(defaultMode, poService.getSessionGeneration());

    const sbaaEngine = new SbaaStrategyEngine(
      candleBuilder,
      poService,
      marketDataStore,
      broadcastSSE,
      cleanId
    );

    const autoTraderEngine = new AutoTraderEngine(
      strategyEngine,
      poService,
      broadcastSSE,
      sbaaEngine,
      undefined,
      candleBuilder,
      true,
      marketDataStore,
      isOwner ? telegramBotService : undefined,
      cleanId
    );

    const bookmapService = new BookmapService(
      cleanId,
      poService,
      marketDataStore,
      candleBuilder,
      broadcastSSE
    );
    autoTraderEngine.setBookmapService(bookmapService);

    const getEffectiveDemoBalance = (brokerBalance: number | null | undefined): number | null => {
      if (brokerBalance === null || brokerBalance === undefined || !Number.isFinite(Number(brokerBalance))) {
        return null;
      }
      return Math.round(Number(brokerBalance) * 100) / 100;
    };

    const getDiagnosticsWithSimulation = () => {
      const rawDiag = poService.getDiagnostics();
      const rawBal = getEffectiveDemoBalance(rawDiag?.account?.balance);
      const rawMode: AccountMode =
        rawDiag?.account?.accountMode || (rawDiag?.account?.isDemo ? 'DEMO' : 'REAL');
      const isDemoFlag = rawMode === 'DEMO';
      return {
        ...rawDiag,
        isDemo: isDemoFlag,
        account: {
          ...rawDiag.account,
          isDemo: isDemoFlag,
          accountMode: rawMode,
          balance: rawBal,
        },
      };
    };

    const getSimulatedOrders = () => {
      const activeDeals = poService.getActiveDeals();
      const history = poService.getDealsHistory();
      return {
        activeDeals,
        history,
        total: activeDeals.length + history.length,
      };
    };

    const clearSimulatedState = () => {
      // No local simulated state; orders and balances are 100% live from Pocket Option broker.
    };

    const refreshPythonTrendFollowing = async (asset: string, tf: number, closedCandles: any[], emitClosedSignal: boolean) => {
      try {
        const cleanClosed = (closedCandles || []).filter((c) => c && c.isClosed !== false);
        if (cleanClosed.length === 0) return;

        const targetHtfSec =
          tf === 5 ? 60 :
          tf === 15 ? 60 :
          tf === 30 ? 300 :
          tf === 60 ? 300 :
          tf === 300 ? 900 :
          tf === 900 ? 3600 :
          tf === 1800 ? 14400 :
          tf === 3600 ? 14400 :
          tf === 14400 ? 86400 : undefined;

        const htfCandles = targetHtfSec ? marketDataStore.getClosedCandlesFor(asset, targetHtfSec) : [];

        const evalRes = await pythonStrategyBridge.analyzeCandles({
          asset,
          timeframe: tf,
          candles: cleanClosed,
          htfCandles: htfCandles.length >= 55 ? htfCandles : undefined,
          htfTimeframe: htfCandles.length >= 55 ? targetHtfSec : undefined,
          checkFreshness: false,
          stripTrailingUnclosed: false,
        });

        strategyEngine.updatePythonStrategyResult(asset, tf, evalRes.result);

        broadcastSSE('python_strategy_update', {
          asset,
          timeframe: tf,
          strategy: evalRes.result,
          engineStatus: pythonStrategyBridge.getStatus(),
        });

        const selectedStrat = strategyEngine.getSettings().strategy || strategyEngine.getSettings().selectedStrategy;
        if (emitClosedSignal && isTrendFollowingProStrategy(selectedStrat) && cleanClosed.length > 0) {
          const latestClosed = cleanClosed[cleanClosed.length - 1];
          const updatedSignal = strategyEngine.evaluateClosedCandle(
            asset,
            tf,
            latestClosed,
            cleanClosed,
            {
              isAuthVerified: poService.isAuthVerified(),
              isConnected: poService.isConnected(),
              waitReason: poService.getStrategyWaitReason(),
            }
          );
          const indicators = strategyEngine.calculateIndicators(asset, tf);
          const performance = strategyEngine.getPerformanceMetrics();
          broadcastSSE('candle_closed', {
            candle: latestClosed,
            signal: updatedSignal,
            indicators,
            performance,
            diagnostics: marketDataStore.getDiagnostics(),
          });
        }
      } catch (err) {
        console.warn(`[Workspace:${cleanId}] Python refresh warning:`, err);
      }
    };

    marketDataStore.onCandlesLoaded((asset, tf, loadedCandles) => {
      const closedOnly = loadedCandles.filter((c) => c.isClosed);
      candleBuilder.loadHistoricalCandles(asset, tf, closedOnly);
      void refreshPythonTrendFollowing(asset, tf, closedOnly, false);
      broadcastSSE('candles_loaded', {
        asset,
        timeframe: tf,
        candles: loadedCandles,
      });
      broadcastSSE('tick', {
        asset,
        timeframe: tf,
        candles: loadedCandles,
        diagnostics: marketDataStore.getDiagnostics(),
      });
    });

    marketDataStore.setBrokerHistoryRequester((asset, tf) => {
      return poService.requestHistoricalCandles(asset, tf);
    });

    poService.onHistoricalCandles((asset, tf, candles) => {
      if (HistoricalCandleService.isOtcAsset(asset)) {
        otcCandleStore.loadBrokerCandles(asset, tf, candles);
      }
      marketDataStore.loadHistoricalCandles(asset, tf, candles);
      candleBuilder.loadHistoricalCandles(asset, tf, candles);
      void refreshPythonTrendFollowing(asset, tf, candles.filter((c) => c.isClosed !== false), false);
      broadcastSSE('candles_loaded', {
        asset,
        timeframe: tf,
        candles,
      });
    });

    const initialCandles = candleBuilder.getCandles('EURUSD_otc', 60);
    if (initialCandles.length > 0) {
      otcCandleStore.loadBrokerCandles('EURUSD_otc', 60, initialCandles);
      marketDataStore.loadHistoricalCandles('EURUSD_otc', 60, initialCandles);
    }

    poService.switchAccountMode(defaultMode);

    const getUpstreamGate = () => ({
      isAuthVerified: poService.isAuthVerified(),
      isConnected: poService.isConnected(),
      waitReason: poService.getStrategyWaitReason(),
    });

    poService.onTick((tick) => {
      try {
        marketDataStore.processTick(tick.asset, tick.timestamp, tick.price);

        const asset = poService.getActiveAsset();
        const timeframe = poService.getTimeframe();
        let candles = marketDataStore.getCandles(asset, timeframe);
        if (candles.length === 0) {
          candles = marketDataStore.getAllCandles();
        }
        if (candles.length === 0) {
          candles = candleBuilder.getCandles(asset, timeframe);
        }
        const staleInfo = candleBuilder.isStale(
          asset,
          strategyEngine.getSettings().global.maxDataFreshnessSeconds
        );

        sabaaService.updatePositionsMarkToMarket({ [asset]: tick.price });

        const signal = strategyEngine.evaluateLiveTick(asset, timeframe, getUpstreamGate());
        autoTraderEngine.onSignalUpdate(signal);
        const indicators = strategyEngine.calculateIndicators(asset, timeframe);
        const performance = strategyEngine.getPerformanceMetrics();
        const positions = sabaaService.getPositions();

        broadcastSSE('tick', {
          tick,
          candles,
          formingCandle: marketDataStore.getFormingCandle
            ? marketDataStore.getFormingCandle()
            : candleBuilder.getFormingCandle(asset, timeframe),
          signal,
          indicators,
          performance,
          positions,
          freshness: staleInfo.secondsSinceLastTick,
          isStale: staleInfo.isStale,
        });
      } catch (err) {
        console.error(`[Workspace:${cleanId}] Tick handler error:`, err);
      }
    });

    marketDataStore.onCandleClosed((closedCandle, allClosed) => {
      try {
        const asset = marketDataStore.getActiveAsset();
        const timeframe = marketDataStore.getTimeframe();
        candleBuilder.loadHistoricalCandles(asset, timeframe, allClosed);

        const signal = strategyEngine.evaluateClosedCandle(
          asset,
          timeframe,
          closedCandle,
          allClosed,
          getUpstreamGate()
        );
        void refreshPythonTrendFollowing(asset, timeframe, allClosed, true);
        autoTraderEngine.onSignalUpdate(signal);
        sbaaEngine.evaluateMarket(asset, timeframe);
        const indicators = strategyEngine.calculateIndicators(asset, timeframe);
        const performance = strategyEngine.getPerformanceMetrics();

        broadcastSSE('candle_closed', {
          candle: closedCandle,
          signal,
          indicators,
          performance,
          diagnostics: marketDataStore.getDiagnostics(),
        });

        if (
          isOwner &&
          signal &&
          (signal.type === 'UP' || signal.type === 'DOWN') &&
          signal.status === 'CONFIRMED'
        ) {
          telegramBotService
            .broadcastTradingSignal({
              asset,
              timeframe,
              type: signal.type,
              confidence: signal.confidence,
              price: signal.entryPrice || closedCandle.close,
              expirySeconds: signal.expiryDurationSec || (signal as any).expiryDurationSeconds || 120,
              strategy: signal.strategy,
              confirmations: signal.confirmations,
              reasons: signal.details || [],
              timestamp: signal.timestamp || Date.now(),
            })
            .catch((err) => {
              console.warn('[Workspace] Telegram signal broadcast notice:', err?.message || err);
            });
        }
      } catch (err) {
        console.error(`[Workspace:${cleanId}] onCandleClosed handler error:`, err);
      }
    });

    poService.onStatus((status) => {
      try {
        if (status === 'connected') {
          marketDataStore.setWebSocketStatus('CONNECTED');
        } else if (status === 'connecting' || status === 'reconnecting') {
          marketDataStore.setWebSocketStatus('CONNECTING');
        } else if (status === 'error') {
          marketDataStore.setWebSocketStatus('ERROR');
        } else {
          marketDataStore.setWebSocketStatus('DISCONNECTED');
        }

        broadcastSSE('status', {
          status,
          diagnostics: getDiagnosticsWithSimulation(),
          marketStore: marketDataStore.getDiagnostics(),
        });
      } catch (err) {
        console.error(`[Workspace:${cleanId}] Status handler error:`, err);
      }
    });

    poService.onAssetsUpdated((assets) => {
      try {
        broadcastSSE('assets', assets);
      } catch (err) {
        console.error(`[Workspace:${cleanId}] Assets updated broadcast error:`, err);
      }
    });

    poService.onBalanceUpdated((balanceInfo) => {
      try {
        const eff = getEffectiveDemoBalance(balanceInfo?.balance);
        const activeMode = poService.getAccountMode();
        const isDemoFlag = activeMode === 'DEMO';
        broadcastSSE('balance', {
          ...balanceInfo,
          balance: eff,
          isDemo: isDemoFlag,
          accountMode: activeMode,
        });
        broadcastSSE('status', {
          status: poService.isConnected() ? 'connected' : 'disconnected',
          diagnostics: getDiagnosticsWithSimulation(),
          marketStore: marketDataStore.getDiagnostics(),
        });
      } catch (err) {
        console.error(`[Workspace:${cleanId}] Balance updated broadcast error:`, err);
      }
    });

    poService.onDealOpened((deal) => {
      try {
        broadcastSSE('deal_opened', deal);
      } catch (err) {
        console.error(`[Workspace:${cleanId}] Deal opened broadcast error:`, err);
      }
    });

    poService.onDealClosed((deal) => {
      try {
        sbaaEngine.handleBrokerDealClosed(deal);
        broadcastSSE('deal_closed', deal);
      } catch (err) {
        console.error(`[Workspace:${cleanId}] Deal closed broadcast error:`, err);
      }
    });

    const workspace: UserWorkspace = {
      userId: cleanId,
      userEmail: normalizedEmail,
      isOwner,
      candleBuilder,
      marketDataStore,
      otcCandleStore,
      strategyEngine,
      sabaaService,
      poService,
      sbaaEngine,
      autoTraderEngine,
      bookmapService,
      sseClients,
      lastActiveAt: Date.now(),
      broadcastSSE,
      getUpstreamGate,
      getEffectiveDemoBalance,
      getDiagnosticsWithSimulation,
      getSimulatedOrders,
      clearSimulatedState,
    };

    this.workspaces.set(cleanId, workspace);
    console.log(`[WorkspaceManager] Created isolated workspace for user ${cleanId}${isOwner ? ' (OWNER)' : ''} (${defaultMode})`);
    return workspace;
  }

  public disconnectUserWorkspace(userId: string): void {
    const cleanId = String(userId || '').trim();
    if (!cleanId) return;
    const ws = this.workspaces.get(cleanId);
    if (!ws) return;

    try {
      ws.autoTraderEngine.stop();
    } catch {}
    try {
      ws.bookmapService.dispose();
    } catch {}
    try {
      ws.poService.disconnect();
    } catch {}
    try {
      ws.broadcastSSE('status', {
        status: 'disconnected',
        diagnostics: ws.getDiagnosticsWithSimulation(),
        marketStore: ws.marketDataStore.getDiagnostics(),
      });
    } catch {}

    for (const client of [...ws.sseClients]) {
      try {
        client.end();
      } catch {}
    }
    ws.sseClients.length = 0;
  }

  public broadcastLicenseExpired(item: { userId?: string; codeId?: string; reason?: string }): void {
    if (item?.userId) {
      const ws = this.workspaces.get(item.userId);
      if (!ws) return;
      try {
        ws.autoTraderEngine.stop();
      } catch {}
      try {
        ws.poService.disconnect();
      } catch {}
      ws.broadcastSSE('license_expired', item);
      return;
    }

    for (const ws of this.workspaces.values()) {
      ws.broadcastSSE('license_expired', item);
    }
  }

  public getOwnerWorkspace(): UserWorkspace | null {
    for (const ws of this.workspaces.values()) {
      if (ws.isOwner || ws.userEmail === OWNER_EMAIL) {
        return ws;
      }
    }
    return null;
  }

  public getTotalSseClientCount(): number {
    let total = 0;
    for (const ws of this.workspaces.values()) {
      total += ws.sseClients.length;
    }
    return total;
  }

  public getWorkspaceCount(): number {
    return this.workspaces.size;
  }

  public resetAllWorkspacesForTests(): void {
    for (const [uid] of this.workspaces) {
      this.disconnectUserWorkspace(uid);
    }
    this.workspaces.clear();
  }
}

export const workspaceManager = UserWorkspaceManager.getInstance();
