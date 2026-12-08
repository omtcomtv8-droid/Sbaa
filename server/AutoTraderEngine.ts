import fs from 'fs';
import path from 'path';
import { StrategyEngine } from './StrategyEngine';
import { PocketOptionService } from './PocketOptionService';
import { Signal, StrategyResult, Candle } from './types';
import { SbaaStrategyEngine } from './sbaa/SbaaStrategyEngine';
import { SbaaPatternDetector } from './sbaa/SbaaPatternDetector';
import { SbaaScoringEngine } from './sbaa/SbaaScoringEngine';
import { QuantStrategySelector, QuantSelectionDecisionLog } from './sbaa/QuantStrategySelector';
import { isTrendFollowingProStrategy, pythonStrategyBridge } from './PythonStrategyBridge';
import { TURTLE_PRO_ID, TurtleTradingProStrategy } from './strategies/TurtleTradingProStrategy';
import { evaluateTurtleTradingPro } from '../src/utils/turtleProEngine';
import { PTJ_PRO_ID, PtjProStrategy } from './strategies/PtjProStrategy';
import { evaluatePtjPro } from '../src/utils/ptjProEngine';

export interface AutoTraderConfig {
  strategyId: string;       // 'sbaa' (SBAA Pro Engine), 'auto', 'confluence', or any of the 26 quantitative strategies
  baseAmount: number;       // e.g. 5.0
  maxAmount: number;        // e.g. 1000.0
  stopLoss: number;         // e.g. 20.0 (Daily Stop Loss in $)
  takeProfit: number;       // e.g. 40.0 (Daily Take Profit in $)
  asset: string;            // e.g. 'EURUSD_otc'
  timeframe: number;        // e.g. 60
  isDemo: boolean;          // false for Real Live account
  enableMartingale: boolean;
  martingaleMultiplier: number;
  maxMartingaleDepth: number;
  tradesBeforeRest: number; // e.g. 10
  restMinMinutes: number;   // e.g. 15
  restMaxMinutes: number;   // e.g. 45
  maxConcurrentTrades: number; // e.g. 1
  cooldownBetweenTradesSec: number; // e.g. 30
  minSignalStrength?: number; // Minimum confidence threshold
  displayTimezone?: string;   // Browser IANA timezone for accurate local HH:mm:ss alerts
}

export interface AutoTraderTelegramNotifier {
  broadcastAutoTradeOpened(trade: {
    asset: string;
    action: 'call' | 'put';
    amount: number;
    entryTimestampMs: number;
    durationSeconds: number;
    openPrice?: number;
    strategy: string;
    ticketId?: string;
    tradeId?: string;
    reason?: string;
    displayTimezone?: string;
  }): Promise<{ success: boolean; error?: string }>;
  broadcastAutoTradeClosed(trade: {
    asset: string;
    action: 'call' | 'put';
    amount: number;
    profit: number;
    entryTimestampMs: number;
    closeTimestampMs: number;
    openPrice?: number;
    closePrice?: number;
    strategy?: string;
    ticketId?: string;
    dailyPnL?: number;
    displayTimezone?: string;
  }): Promise<{ success: boolean; error?: string }>;
  setDisplayTimezone?(timeZone?: string): void;
}

export interface AutoTraderLog {
  id: string;
  timestamp: number;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
  category: 'SECURITY' | 'HESITATION' | 'EXECUTION' | 'RISK' | 'REST' | 'SYSTEM' | 'ORDER';
}

export type OrderLifecycleState =
  | 'CREATED'
  | 'PENDING'
  | 'SUBMITTED'
  | 'ACCEPTED'
  | 'OPEN'
  | 'EXPIRING'
  | 'SETTLING'
  | 'COMPLETED'
  | 'REJECTED'
  | 'FAILED'
  | 'UNKNOWN';

export class TradeLifecycleManager {
  public static readonly VALID_TRANSITIONS: Record<OrderLifecycleState, OrderLifecycleState[]> = {
    CREATED: ['PENDING', 'SUBMITTED', 'REJECTED', 'FAILED'],
    PENDING: ['SUBMITTED', 'REJECTED', 'FAILED', 'UNKNOWN'],
    SUBMITTED: ['ACCEPTED', 'REJECTED', 'FAILED', 'UNKNOWN'],
    ACCEPTED: ['OPEN', 'EXPIRING', 'SETTLING', 'COMPLETED', 'UNKNOWN'],
    OPEN: ['EXPIRING', 'SETTLING', 'COMPLETED', 'UNKNOWN'],
    EXPIRING: ['SETTLING', 'COMPLETED', 'UNKNOWN'],
    SETTLING: ['COMPLETED', 'UNKNOWN'],
    COMPLETED: [], // Terminal state - no further transitions permitted
    REJECTED: [],  // Terminal state - rejected prior to execution
    FAILED: [],    // Terminal state - network/platform failure
    UNKNOWN: ['ACCEPTED', 'OPEN', 'COMPLETED', 'FAILED'],
  };

  public static canTransition(current: OrderLifecycleState, next: OrderLifecycleState): boolean {
    if (current === next) return true;
    const allowed = this.VALID_TRANSITIONS[current] || [];
    return allowed.includes(next);
  }

  public static isTerminal(state: OrderLifecycleState): boolean {
    return state === 'COMPLETED' || state === 'REJECTED' || state === 'FAILED';
  }

  public static isActive(state: OrderLifecycleState): boolean {
    return ['CREATED', 'PENDING', 'SUBMITTED', 'ACCEPTED', 'OPEN', 'EXPIRING', 'SETTLING'].includes(state);
  }
}

export interface AutoTraderTradeRecord {
  id: string;
  runCycleId: string;
  signalId?: string;
  timestamp: number;
  candleTimestamp?: number;
  ticketId?: string;
  idempotencyKey: string;
  asset: string;
  action: 'call' | 'put';
  amount: number;
  openPrice?: number;
  closePrice?: number;
  profit?: number;
  lifecycle: OrderLifecycleState;
  status: 'PENDING' | 'WON' | 'LOST' | 'DRAW' | 'FAILED';
  strategy: string;
  confidence?: number;
  reason?: string;
  rejectionReason?: string;
  durationSeconds: number;
  createdAt: number;
  updatedAt: number;
}

export interface BacktestReport {
  strategyId: string;
  strategyName: string;
  asset: string;
  timeframe: number;
  totalCandles: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  drawTrades?: number;
  winRate: number;
  netProfit: number;
  profitFactor: number;
  maxDrawdownPercent: number;
  maxDrawdownUsd: number;
  avgWin: number;
  avgLoss: number;
  disclaimer: string;
  trades: Array<{
    entryTime: number;
    exitTime: number;
    action: string;
    entryPrice: number;
    exitPrice: number;
    stake: number;
    pnl: number;
    isWin: boolean;
    isDraw?: boolean;
  }>;
}

const DEFAULT_STATE_FILE_PATH = path.resolve(process.cwd(), '.data', 'bot_state.json');
const DEFAULT_TRADES_FILE_PATH = path.resolve(process.cwd(), '.data', 'autotrader_trades.json');

function resolveAutoTraderPaths(scopeId?: string): { stateFilePath: string; tradesFilePath: string } {
  if (!scopeId) {
    return { stateFilePath: DEFAULT_STATE_FILE_PATH, tradesFilePath: DEFAULT_TRADES_FILE_PATH };
  }
  const safeScope = scopeId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const userDir = path.resolve(process.cwd(), '.data', 'users', safeScope);
  return {
    stateFilePath: path.join(userDir, 'bot_state.json'),
    tradesFilePath: path.join(userDir, 'autotrader_trades.json'),
  };
}

export class AutoTraderEngine {
  private config: AutoTraderConfig = {
    strategyId: 'sbaa',
    baseAmount: 5.0,
    maxAmount: 1000.0,
    stopLoss: 20.0,
    takeProfit: 40.0,
    asset: 'EURUSD_otc',
    timeframe: 60,
    isDemo: false,
    enableMartingale: false,
    martingaleMultiplier: 2.0,
    maxMartingaleDepth: 2,
    tradesBeforeRest: 10,
    restMinMinutes: 15,
    restMaxMinutes: 45,
    maxConcurrentTrades: 1,
    cooldownBetweenTradesSec: 30,
    displayTimezone: 'UTC+3',
  };

  private isRunning: boolean = false;
  private isEmergencyStopped: boolean = false;
  private runCycleId: string = 'rc_' + Date.now();
  private executionLock: boolean = false;
  private duplicateOrdersPreventedCount: number = 0;
  private lastExecutionBlockedReason: string = '';

  private consecutiveTradesCount: number = 0;
  private totalTrades: number = 0;
  private winningTrades: number = 0;
  private losingTrades: number = 0;
  private drawTrades: number = 0;
  private dailyPnL: number = 0;
  private circuitBreakerTripped: boolean = false;
  private circuitBreakerReason: string = '';
  private isInRestBreak: boolean = false;
  private restBreakUntil: number = 0;
  private currentMartingaleStep: number = 0;
  private isExecutingTrade: boolean = false;
  private lastTradeSignalTime: number = 0;
  private statsDate: string = new Date().toISOString().slice(0, 10);

  // Order idempotency and deal closure deduplication cache
  private processedOrderTokens = new Set<string>();
  private processedDealIds = new Set<string>();
  private reconcilingTrades: boolean = false;
  private lastFailedOrderTime: number = 0;

  private logs: AutoTraderLog[] = [];
  private trades: AutoTraderTradeRecord[] = [];
  private onBroadcast?: (event: string, data: any) => void;

  private candleBuilder?: any;
  private marketDataStore?: any;
  private bookmapService?: any;
  private persistToDisk: boolean = true;
  private telegramNotifier?: AutoTraderTelegramNotifier;
  private stateFilePath: string;
  private tradesFilePath: string;
  private scopeId?: string;

  constructor(
    private strategyEngine: StrategyEngine,
    private poService: PocketOptionService,
    onBroadcast?: (event: string, data: any) => void,
    private sbaaEngine?: SbaaStrategyEngine,
    _reserved?: unknown,
    candleBuilder?: any,
    persistToDisk: boolean = true,
    marketDataStore?: any,
    telegramNotifier?: AutoTraderTelegramNotifier,
    scopeId?: string
  ) {
    this.onBroadcast = onBroadcast;
    this.candleBuilder = candleBuilder;
    this.persistToDisk = persistToDisk;
    this.marketDataStore = marketDataStore;
    this.telegramNotifier = telegramNotifier;
    this.scopeId = scopeId;
    const paths = resolveAutoTraderPaths(scopeId);
    this.stateFilePath = paths.stateFilePath;
    this.tradesFilePath = paths.tradesFilePath;

    // Load persisted state across server restarts (Rule 16)
    this.loadPersistedState();

    // Listen to deals opened from PocketOptionService
    if (typeof this.poService?.onDealOpened === 'function') {
      this.poService.onDealOpened((deal) => {
        this.handleDealOpened(deal);
      });
    }

    // Listen to deals closed from PocketOptionService
    if (typeof this.poService?.onDealClosed === 'function') {
      this.poService.onDealClosed((deal) => {
        this.handleDealClosed(deal);
      });
    }
  }

  public setSbaaEngine(engine: SbaaStrategyEngine) {
    this.sbaaEngine = engine;
  }

  public setCandleBuilder(candleBuilder: any) {
    this.candleBuilder = candleBuilder;
  }

  public setMarketDataStore(marketDataStore: any) {
    this.marketDataStore = marketDataStore;
  }

  public setBookmapService(bookmapService: any) {
    this.bookmapService = bookmapService;
  }

  public setTelegramNotifier(notifier: AutoTraderTelegramNotifier) {
    this.telegramNotifier = notifier;
    if (this.config.displayTimezone) {
      this.telegramNotifier.setDisplayTimezone?.(this.config.displayTimezone);
    }
  }

  public setBroadcastHandler(handler: (event: string, data: any) => void) {
    this.onBroadcast = handler;
  }

  public getStatus() {
    this.ensureDailyRollover();
    this.reconcileActiveTrades();
    const now = Date.now();
    const restRemainingSec = this.isInRestBreak && this.restBreakUntil > now
      ? Math.ceil((this.restBreakUntil - now) / 1000)
      : 0;

    const brokerDiag = this.poService.getDiagnostics();
    const wsStatus = brokerDiag?.subsystems?.websocket || 'disconnected';
    const authStatus = brokerDiag?.subsystems?.auth || 'none';
    const isBrokerConnected = wsStatus === 'connected' && authStatus === 'success';

    const activeTrade = this.trades.find((t) => TradeLifecycleManager.isActive(t.lifecycle)) || null;

    return {
      isRunning: this.isRunning,
      isEmergencyStopped: this.isEmergencyStopped,
      runCycleId: this.runCycleId,
      activeTrade,
      duplicateOrdersPreventedCount: this.duplicateOrdersPreventedCount,
      lastExecutionBlockedReason: this.lastExecutionBlockedReason,
      config: this.config,
      totalTrades: this.totalTrades,
      winningTrades: this.winningTrades,
      losingTrades: this.losingTrades,
      drawTrades: this.drawTrades,
      acceptedTradesCount: this.trades.filter((t) => ['ACCEPTED', 'OPEN', 'EXPIRING', 'SETTLING', 'COMPLETED'].includes(t.lifecycle)).length,
      rejectedTradesCount: this.trades.filter((t) => ['REJECTED', 'FAILED'].includes(t.lifecycle)).length,
      winRate: (this.winningTrades + this.losingTrades) > 0
        ? Number(((this.winningTrades / (this.winningTrades + this.losingTrades)) * 100).toFixed(1))
        : 0,
      dailyPnL: Number(this.dailyPnL.toFixed(2)),
      circuitBreakerTripped: this.circuitBreakerTripped,
      circuitBreakerReason: this.circuitBreakerReason,
      isInRestBreak: this.isInRestBreak,
      restRemainingSec,
      consecutiveTradesCount: this.consecutiveTradesCount,
      tradesBeforeRest: this.config.tradesBeforeRest,
      isExecutingTrade: this.isExecutingTrade,
      currentMartingaleStep: this.currentMartingaleStep,
      brokerStatus: {
        websocket: wsStatus,
        auth: authStatus,
        isConnected: isBrokerConnected,
        endpoint: brokerDiag?.endpoint,
        latencyMs: brokerDiag?.latencyMs ?? 0,
        mode: this.poService.getAccountMode(),
        balance: brokerDiag?.account?.balance ?? null,
        isDemo: brokerDiag?.account?.isDemo ?? false,
      },
      recentTrades: this.trades.slice().reverse(),
      recentLogs: this.logs.slice(-40).reverse(),
    };
  }

  public hasActiveOpenTrade(): boolean {
    this.reconcileActiveTrades();
    return this.trades.some((t) => TradeLifecycleManager.isActive(t.lifecycle));
  }

  public reconcileActiveTrades(): void {
    if (this.reconcilingTrades) return;
    this.reconcilingTrades = true;
    try {
      const now = Date.now();
      const brokerHistory =
        typeof this.poService?.getDealsHistory === 'function' ? this.poService.getDealsHistory() : [];
      const brokerActive =
        typeof this.poService?.getActiveDeals === 'function' ? this.poService.getActiveDeals() : [];

      for (const trade of this.trades) {
        if (!TradeLifecycleManager.isActive(trade.lifecycle)) continue;

        // 1. Recover trades stuck in pre-submission states when no execution pipeline is running
        if (['CREATED', 'PENDING', 'SUBMITTED'].includes(trade.lifecycle)) {
          if (!this.isExecutingTrade && !this.executionLock && now - (trade.updatedAt || trade.createdAt) > 30_000) {
            this.transitionTradeState(trade.id, 'FAILED', {
              rejectionReason: 'انتهت مهلة تنفيذ الطلب قبل التأكيد من الخادم',
            });
            if (trade.idempotencyKey) {
              this.processedOrderTokens.delete(trade.idempotencyKey);
            }
          }
          continue;
        }

        // 2. Reconcile open/accepted/expiring/settling trades against broker closed deals history first
        const histMatch = brokerHistory.find((d: any) => {
          const dId = String(d?.id || d?.ticketId || '');
          // If both the active trade and history entry have ticket IDs, require an exact ID match
          if (trade.ticketId && dId) {
            return dId === String(trade.ticketId);
          }
          // Never reuse a history record already processed or owned by another trade
          if (dId && (this.processedDealIds.has(dId) || this.trades.some((other) => other.id !== trade.id && other.ticketId === dId))) {
            return false;
          }
          const dOpenMs = Number(d?.openTime || 0) * 1000;
          const dCloseMs = Number(d?.closeTime || 0) * 1000;
          return (
            d?.asset === trade.asset &&
            Math.abs(Number(d?.amount || 0) - Number(trade.amount || 0)) < 0.01 &&
            dOpenMs > 0 &&
            Math.abs(dOpenMs - trade.createdAt) <= 15_000 &&
            (!dCloseMs || dCloseMs >= trade.createdAt)
          );
        });

        if (histMatch) {
          this.handleDealClosed({
            ...histMatch,
            id: trade.ticketId || histMatch.id,
            ticketId: trade.ticketId || histMatch.ticketId,
          });
          continue;
        }

        // 3. Expiry-based reconciliation so a missed WebSocket close event never deadlocks subsequent trades
        const durationMs = Math.max(5, Number(trade.durationSeconds || this.config.timeframe || 60)) * 1000;
        const expiryAtMs = (trade.createdAt || trade.timestamp) + durationMs;
        const stillInBrokerActive = trade.ticketId
          ? brokerActive.some((d: any) => String(d?.id || d?.ticketId || '') === String(trade.ticketId))
          : false;

        if ((now >= expiryAtMs + 15_000 && !stillInBrokerActive) || now >= expiryAtMs + 45_000) {
          if (trade.lifecycle !== 'SETTLING') {
            this.transitionTradeState(trade.id, 'SETTLING');
          }
          this.drawTrades++;
          this.transitionTradeState(trade.id, 'COMPLETED', {
            profit: 0,
            status: 'DRAW',
            rejectionReason: 'انتهت مدة الصفقة دون استلام إشعار الإغلاق من الخادم؛ تمت التسوية التلقائية لإتاحة الصفقات التالية',
          });
          this.addLog(
            'ORDER',
            'warn',
            `⏱️ تمت تسوية الصفقة المنتهية #${trade.ticketId || trade.id} تلقائياً بعد انتهاء مدتها (${trade.durationSeconds}s) لإتاحة استمرار الصفقات التالية.`
          );
        }
      }
    } finally {
      this.reconcilingTrades = false;
    }
  }

  public transitionTradeState(
    tradeIdOrTicket: string,
    nextState: OrderLifecycleState,
    extraData?: Partial<AutoTraderTradeRecord>
  ): boolean {
    const trade = this.trades.find((t) => t.id === tradeIdOrTicket || t.ticketId === tradeIdOrTicket);
    if (!trade) {
      return false;
    }

    if (!TradeLifecycleManager.canTransition(trade.lifecycle, nextState)) {
      this.addLog(
        'SYSTEM',
        'warn',
        `⚠️ محاولة انتقال حالة غير مصرح بها للصفقة (${trade.id}): لا يمكن الانتقال من ${trade.lifecycle} إلى ${nextState}`
      );
      return false;
    }

    const previousState = trade.lifecycle;
    trade.lifecycle = nextState;
    trade.updatedAt = Date.now();

    if (extraData) {
      if (extraData.ticketId && !trade.ticketId) trade.ticketId = extraData.ticketId;
      if (extraData.openPrice !== undefined) trade.openPrice = extraData.openPrice;
      if (extraData.closePrice !== undefined) trade.closePrice = extraData.closePrice;
      if (extraData.profit !== undefined) trade.profit = extraData.profit;
      if (extraData.status) trade.status = extraData.status;
      if (extraData.rejectionReason) trade.rejectionReason = extraData.rejectionReason;
    }

    this.addLog(
      'ORDER',
      'info',
      `🔄 تحديث حالة الصفقة #${trade.ticketId || trade.id}: ${previousState} ➔ ${nextState}`
    );

    this.persistState();
    this.notifyStatusChange();
    return true;
  }

  private handleDealOpened(deal: any) {
    if (!deal) return;
    const dealId = String(deal.id || deal.ticketId || '');
    const matchingTrade = this.trades.find((t) => t.ticketId === dealId || t.id === dealId);
    if (matchingTrade) {
      // Transition from SUBMITTED/ACCEPTED to OPEN in place - NEVER create duplicate trade!
      this.transitionTradeState(matchingTrade.id, 'OPEN', {
        openPrice: deal.openPrice || matchingTrade.openPrice,
      });
    }
  }

  public start(userConfig?: Partial<AutoTraderConfig>): { success: boolean; message: string } {
    if (this.isEmergencyStopped) {
      return {
        success: false,
        message: 'لا يمكن التشغيل: تم تفعيل الإيقاف الطارئ سابقاً. يرجى إلغاء الإيقاف الطارئ أولاً.',
      };
    }

    // Problem 5: Enforce single worker cycle per bot instance
    if (this.isRunning) {
      return {
        success: true,
        message: 'البوت الآلي قيد التشغيل بالفعل (دورة التشغيل نشطة).',
      };
    }

    this.ensureDailyRollover();

    if (userConfig) {
      const sanitizedConfig: any = { ...userConfig };
      delete sanitizedConfig.aiCode;
      delete sanitizedConfig.isAiActivated;
      delete sanitizedConfig.selectedAiModel;
      if (sanitizedConfig.strategyId === 'sbaa_ai' || sanitizedConfig.strategyId === 'sbaa-ai' || sanitizedConfig.strategyId === 'ai') {
        sanitizedConfig.strategyId = 'sbaa';
      }

      this.config = {
        ...this.config,
        ...sanitizedConfig,
        isDemo: false,
        maxAmount: Math.max(sanitizedConfig.maxAmount || 1000.0, sanitizedConfig.baseAmount || this.config.baseAmount || 1.0, 1000.0),
      };
      if (this.config.displayTimezone) {
        this.telegramNotifier?.setDisplayTimezone?.(this.config.displayTimezone);
      }
      this.recheckCircuitBreakerAfterConfigChange();
    }

    if (isTrendFollowingProStrategy(this.config.strategyId) && !this.config.isDemo) {
      const stage1Msg = 'المرحلة 1: استراتيجية TREND FOLLOWING PRO مخصصة لتحليل الإشارات والاختبار التاريخي فقط ويُمنع تفعيل التداول التلقائي بالمال الحقيقي عليها حالياً.';
      this.addLog('SECURITY', 'warn', `🛡️ [Stage-1 Safety Block] ${stage1Msg}`);
      return {
        success: false,
        message: stage1Msg,
      };
    }

    if (this.circuitBreakerTripped) {
      return {
        success: false,
        message: `لا يمكن التشغيل: قاطع الدائرة مفعل (${this.circuitBreakerReason}). اضغط على "فك القاطع وتصفير اليوم" للمتابعة.`,
      };
    }

    this.runCycleId = `rc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.executionLock = false;
    this.isExecutingTrade = false;
    this.isRunning = true;

    // Disarm any rogue dual-worker execution in SBAA Engine
    if (this.sbaaEngine) {
      this.sbaaEngine.updateConfig({ autoDemoExecution: false });
    }

    this.addLog('SYSTEM', 'success', `🚀 تم بدء تشغيل البوت الآلي على استراتيجية '${this.config.strategyId}' (دورة تشغيل: ${this.runCycleId})`);
    this.addLog('RISK', 'info', `🛑 إدارة المخاطر المعتمدة: حد الخسارة -$${this.config.stopLoss} | هدف الربح +$${this.config.takeProfit}`);
    this.addLog('SECURITY', 'info', `🛡️ تم تفعيل طبقات التحقق الفعلي من الحساب الحقيقي وتطابق الشموع`);

    if (this.config.strategyId === 'bookmap' && this.bookmapService) {
      const bmAsset = this.config.asset || this.poService.getActiveAsset();
      const bmTf = this.config.timeframe || 60;
      void this.bookmapService.evaluateForAutoTrader(bmAsset, bmTf);
    }

    this.persistState();
    this.notifyStatusChange();

    return { success: true, message: 'تم تشغيل البوت الآلي للتداول المباشر بنجاح' };
  }

  public stop(): { success: boolean; message: string } {
    this.isRunning = false;
    this.isInRestBreak = false;
    this.isExecutingTrade = false;
    this.executionLock = false;
    this.addLog('SYSTEM', 'warn', '🛑 تم إيقاف البوت الآلي يدوياً من قبل المستخدم');
    this.persistState();
    this.notifyStatusChange();
    return { success: true, message: 'تم إيقاف البوت الآلي بنجاح' };
  }

  /**
   * Emergency Stop: Immediately locks bot, halts workers, prevents orders, and clears queues (Rule 2, 20)
   */
  public emergencyStop(): { success: boolean; message: string } {
    this.isRunning = false;
    this.isEmergencyStopped = true;
    this.isInRestBreak = false;
    this.isExecutingTrade = false;
    this.addLog('RISK', 'error', '🚨 تم تفعيل الإيقاف الطارئ (Emergency Stop)! حظر إرسال أي أوامر جديدة فوراً وإيقاف كافة المهام.');
    this.persistState();
    this.notifyStatusChange();
    return { success: true, message: 'تم تفعيل الإيقاف الطارئ وإيقاف المحرك بنجاح' };
  }

  public clearEmergencyStop(): { success: boolean; message: string } {
    this.isEmergencyStopped = false;
    this.addLog('SYSTEM', 'info', '🔓 تم إلغاء حالة الإيقاف الطارئ، البوت جاهز للاستئناف');
    this.persistState();
    this.notifyStatusChange();
    return { success: true, message: 'تم إلغاء حالة الإيقاف الطارئ بنجاح' };
  }

  public resetPnL(): { success: boolean; message: string } {
    this.dailyPnL = 0;
    this.totalTrades = 0;
    this.winningTrades = 0;
    this.losingTrades = 0;
    this.drawTrades = 0;
    this.processedDealIds.clear();
    this.circuitBreakerTripped = false;
    this.circuitBreakerReason = '';
    this.currentMartingaleStep = 0;
    this.consecutiveTradesCount = 0;
    this.isEmergencyStopped = false;
    this.addLog('RISK', 'info', '🔄 تم تصفير سجلات PnL وقاطع الدائرة وإعادة تهيئة الحساب اليومي');
    this.persistState();
    this.notifyStatusChange();
    return { success: true, message: 'تم تصفير الإحصاءات بنجاح' };
  }

  public clearTradeList(): {
    success: boolean;
    clearedCount: number;
    remainingActiveCount: number;
    message: string;
  } {
    this.reconcileActiveTrades();
    const beforeCount = this.trades.length;
    this.trades = this.trades.filter((t) => TradeLifecycleManager.isActive(t.lifecycle));
    const clearedCount = beforeCount - this.trades.length;
    const remainingActiveCount = this.trades.length;

    if (clearedCount > 0) {
      this.addLog(
        'SYSTEM',
        'info',
        `🗑️ تم مسح ${clearedCount} صفقة من قائمة الأوامر المنفذة${remainingActiveCount > 0 ? ` (مع الإبقاء على ${remainingActiveCount} صفقة جارية)` : ''}.`
      );
    } else if (remainingActiveCount > 0) {
      this.addLog(
        'SYSTEM',
        'info',
        `⏳ لا توجد صفقات منتهية لمسحها حالياً؛ هناك ${remainingActiveCount} صفقة جارية.`
      );
    }

    this.persistState();
    this.notifyStatusChange();
    return {
      success: true,
      clearedCount,
      remainingActiveCount,
      message:
        clearedCount > 0
          ? remainingActiveCount > 0
            ? `تم مسح ${clearedCount} صفقة منتهية والإبقاء على ${remainingActiveCount} صفقة جارية`
            : `تم مسح قائمة الصفقات (${clearedCount} صفقة) بنجاح`
          : remainingActiveCount > 0
          ? `توجد ${remainingActiveCount} صفقة جارية لا يمكن مسحها قبل الإغلاق`
          : 'قائمة الصفقات فارغة بالفعل',
    };
  }

  public clearLogs(): { success: boolean; clearedCount: number; message: string } {
    const clearedCount = this.logs.length;
    this.logs = [];
    this.notifyStatusChange();
    return {
      success: true,
      clearedCount,
      message: clearedCount > 0 ? `تم مسح سجل العمليات (${clearedCount} حدث)` : 'السجل فارغ بالفعل',
    };
  }

  public saveSettings(newConfig: Partial<AutoTraderConfig>): { success: boolean; message: string } {
    const sanitizedConfig: any = { ...newConfig };
    delete sanitizedConfig.aiCode;
    delete sanitizedConfig.isAiActivated;
    delete sanitizedConfig.selectedAiModel;
    if (sanitizedConfig.strategyId === 'sbaa_ai' || sanitizedConfig.strategyId === 'sbaa-ai' || sanitizedConfig.strategyId === 'ai') {
      sanitizedConfig.strategyId = 'sbaa';
    }

    this.config = {
      ...this.config,
      ...sanitizedConfig,
      isDemo: false,
      maxAmount: Math.max(sanitizedConfig.maxAmount || 1000.0, sanitizedConfig.baseAmount || this.config.baseAmount || 1.0, 1000.0),
    };

    if (sanitizedConfig.timeframe) {
      this.config.timeframe = sanitizedConfig.timeframe;
    }
    if (this.config.displayTimezone) {
      this.telegramNotifier?.setDisplayTimezone?.(this.config.displayTimezone);
    }
    this.recheckCircuitBreakerAfterConfigChange();
    this.addLog('SYSTEM', 'info', `💾 تم حفظ إعدادات البوت بنجاح (الاستراتيجية: ${this.config.strategyId}, المبلغ: $${this.config.baseAmount}, الفريم: ${this.config.timeframe}s)`);
    this.persistState();
    this.notifyStatusChange();
    return { success: true, message: 'تم حفظ الإعدادات بنجاح' };
  }

  private recheckCircuitBreakerAfterConfigChange(): void {
    if (!this.circuitBreakerTripped) return;
    const withinLossLimit = this.dailyPnL > -Math.abs(this.config.stopLoss);
    const withinProfitLimit = this.dailyPnL < Math.abs(this.config.takeProfit);
    if (withinLossLimit && withinProfitLimit) {
      this.circuitBreakerTripped = false;
      this.circuitBreakerReason = '';
      this.addLog('RISK', 'info', '🔓 تم فك قاطع الدائرة تلقائياً بعد تحديث حدود المخاطر.');
    }
  }

  private ensureDailyRollover(): void {
    const today = new Date().toISOString().slice(0, 10);
    if (this.statsDate && this.statsDate !== today) {
      this.statsDate = today;
      this.dailyPnL = 0;
      this.totalTrades = 0;
      this.winningTrades = 0;
      this.losingTrades = 0;
      this.drawTrades = 0;
      this.circuitBreakerTripped = false;
      this.circuitBreakerReason = '';
      this.consecutiveTradesCount = 0;
      this.currentMartingaleStep = 0;
      this.addLog('RISK', 'info', `🌅 بداية يوم تداول جديد (${today}): تم تصفير عدادات اليوم وفك قاطع الدائرة تلقائياً.`);
      this.persistState();
    } else if (!this.statsDate) {
      this.statsDate = today;
    }
  }

  public setTimeframe(timeframe: number): void {
    const validTfs = [5, 15, 30, 60, 300, 900, 1800, 3600];
    const targetTf = validTfs.includes(timeframe) ? timeframe : (timeframe || 60);
    this.config.timeframe = targetTf;
    const tfLabel = targetTf >= 3600 ? `${Math.round(targetTf / 3600)}H` : targetTf >= 60 ? `${Math.round(targetTf / 60)}M` : `${targetTf}s`;
    this.addLog('SYSTEM', 'info', `⏱️ تم تحديث فريم التداول الآلي إلى: ${tfLabel}`);
    this.persistState();
    this.notifyStatusChange();
  }

  public setAsset(asset: string): void {
    if (asset && asset !== this.config.asset) {
      this.config.asset = asset;
      this.persistState();
      this.notifyStatusChange();
    }
  }

  /**
   * Safe connection and broker diagnostic test (Rule 2)
   */
  public testConnection(): {
    ok: boolean;
    status: string;
    endpoint?: string;
    mode: string;
    latencyMs: number;
    accountBalance: number | null;
    isDemo: boolean;
    message: string;
  } {
    const diag = this.poService.getDiagnostics();
    const wsConnected = diag?.subsystems?.websocket === 'connected';
    const authOk = diag?.subsystems?.auth === 'success';
    const ok = wsConnected && authOk;

    const msg = ok
      ? `الاتصال سليم وموثق بنجاح مع Pocket Option (${diag?.account?.isDemo ? 'حساب تجريبي' : 'حساب حقيقي'})، زمن الاستجابة: ${diag?.latencyMs ?? 0}ms.`
      : wsConnected
      ? 'قناة WebSocket مفتوحة ولكن بانتظار استكمال التوثيق (رمز الجلسة قد يحتاج للتحديث).'
      : 'القناة غير متصلة حالياً بخادم التداول.';

    this.addLog('SYSTEM', ok ? 'success' : 'warn', `📡 فحص الاتصال: ${msg}`);
    return {
      ok,
      status: ok ? 'CONNECTED' : wsConnected ? 'AUTHENTICATING' : 'DISCONNECTED',
      endpoint: diag?.endpoint,
      mode: this.poService.getAccountMode(),
      latencyMs: diag?.latencyMs ?? 0,
      accountBalance: diag?.account?.balance ?? null,
      isDemo: diag?.account?.isDemo ?? false,
      message: msg,
    };
  }

  /**
   * Chronological Backtesting without Look-Ahead Bias (Rule 11, 18)
   */
  public runBacktest(
    strategyId: string,
    candles: Candle[],
    stake: number = 10,
    payoutRatio: number = 0.88
  ): BacktestReport {
    if (isTrendFollowingProStrategy(strategyId)) {
      return pythonStrategyBridge.backtestSync({
        asset: this.config.asset,
        timeframe: this.config.timeframe,
        candles,
        stake,
        payoutRatio,
      });
    }

    if (strategyId === TURTLE_PRO_ID || strategyId.toLowerCase().includes('turtle')) {
      const turtleEval = evaluateTurtleTradingPro(candles, this.strategyEngine?.getSettings()?.turtlePro, {
        asset: this.config.asset,
        timeframe: this.config.timeframe,
        closedOnly: true,
      });
      const trades = turtleEval.closedTrades.map((t) => ({
        entryTime: t.entryTime,
        exitTime: t.exitTime,
        action: t.action,
        entryPrice: t.entryPrice,
        exitPrice: t.exitPrice,
        stake: Number(t.stake.toFixed(2)),
        pnl: t.pnl,
        isWin: t.isWin,
        isDraw: t.pnl === 0,
        reason: `[${t.system} · ${t.units}U] ${t.reason}`,
      }));
      const totalTrades = trades.length;
      const winningTrades = trades.filter((t) => t.isWin).length;
      const losingTrades = trades.filter((t) => !t.isWin && !t.isDraw).length;
      const drawTrades = trades.filter((t) => t.isDraw).length;
      const grossWin = trades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
      const grossLoss = trades.filter((t) => t.pnl < 0).reduce((a, t) => a + Math.abs(t.pnl), 0);
      let runningBal = turtleEval.config.accountCapital;
      let peakBal = runningBal;
      let maxDdUsd = 0;
      let maxDdPct = 0;
      let consLoss = 0;
      let maxConsLoss = 0;
      for (const t of trades) {
        runningBal += t.pnl;
        if (runningBal > peakBal) peakBal = runningBal;
        const dd = peakBal - runningBal;
        const ddPct = peakBal > 0 ? (dd / peakBal) * 100 : 0;
        if (dd > maxDdUsd) maxDdUsd = dd;
        if (ddPct > maxDdPct) maxDdPct = ddPct;
        if (t.isWin) consLoss = 0;
        else if (!t.isDraw) {
          consLoss++;
          if (consLoss > maxConsLoss) maxConsLoss = consLoss;
        }
      }
      const avgWin = winningTrades > 0 ? Number((grossWin / winningTrades).toFixed(2)) : 0;
      const avgLoss = losingTrades > 0 ? Number((grossLoss / losingTrades).toFixed(2)) : 0;
      return {
        strategyId: TURTLE_PRO_ID,
        strategyName: 'Richard Dennis Turtle Trading Pro',
        asset: this.config.asset,
        timeframe: this.config.timeframe,
        totalCandles: candles.length,
        totalTrades,
        winningTrades,
        losingTrades,
        drawTrades,
        maxConsecutiveLosses: maxConsLoss,
        winRate: totalTrades > 0 ? Number(((winningTrades / totalTrades) * 100).toFixed(2)) : 0,
        netProfit: Number((grossWin - grossLoss).toFixed(2)),
        profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : 0,
        maxDrawdownPercent: Number(maxDdPct.toFixed(2)),
        maxDrawdownUsd: Number(maxDdUsd.toFixed(2)),
        avgWin,
        avgLoss,
        disclaimer: `S1 (20/10): ${turtleEval.stats.s1Trades}T WR ${turtleEval.stats.s1WinRate}% | S2 (55/20): ${turtleEval.stats.s2Trades}T WR ${turtleEval.stats.s2WinRate}%`,
        trades,
      } as BacktestReport;
    }

    if (
      strategyId === PTJ_PRO_ID ||
      strategyId.toLowerCase() === 'ptj' ||
      strategyId.toLowerCase().includes('tudor')
    ) {
      const ptjEval = evaluatePtjPro(candles, this.strategyEngine?.getSettings()?.ptjPro, {
        asset: this.config.asset,
        timeframe: this.config.timeframe,
        closedOnly: true,
      });
      const trades = ptjEval.closedTrades.map((t) => ({
        entryTime: t.entryTime,
        exitTime: t.exitTime,
        action: t.action,
        entryPrice: t.entryPrice,
        exitPrice: t.exitPrice,
        stake: Number(t.stake.toFixed(2)),
        pnl: t.pnl,
        isWin: t.isWin,
        isDraw: t.pnl === 0,
        reason: `[Score ${t.score} · ${t.pnlR.toFixed(2)}R] ${t.reason}`,
      }));
      const totalTrades = trades.length;
      const winningTrades = trades.filter((t) => t.isWin).length;
      const losingTrades = trades.filter((t) => !t.isWin && !t.isDraw).length;
      const drawTrades = trades.filter((t) => t.isDraw).length;
      const grossWin = trades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
      const grossLoss = trades.filter((t) => t.pnl < 0).reduce((a, t) => a + Math.abs(t.pnl), 0);
      let runningBal = ptjEval.config.accountCapital;
      let peakBal = runningBal;
      let maxDdUsd = 0;
      let maxDdPct = 0;
      let consLoss = 0;
      let maxConsLoss = 0;
      for (const t of trades) {
        runningBal += t.pnl;
        if (runningBal > peakBal) peakBal = runningBal;
        const dd = peakBal - runningBal;
        const ddPct = peakBal > 0 ? (dd / peakBal) * 100 : 0;
        if (dd > maxDdUsd) maxDdUsd = dd;
        if (ddPct > maxDdPct) maxDdPct = ddPct;
        if (t.isWin) consLoss = 0;
        else if (!t.isDraw) {
          consLoss++;
          if (consLoss > maxConsLoss) maxConsLoss = consLoss;
        }
      }
      const avgWin = winningTrades > 0 ? Number((grossWin / winningTrades).toFixed(2)) : 0;
      const avgLoss = losingTrades > 0 ? Number((grossLoss / losingTrades).toFixed(2)) : 0;
      return {
        strategyId: PTJ_PRO_ID,
        strategyName: 'Paul Tudor Jones PRO System',
        asset: this.config.asset,
        timeframe: this.config.timeframe,
        totalCandles: candles.length,
        totalTrades,
        winningTrades,
        losingTrades,
        drawTrades,
        maxConsecutiveLosses: maxConsLoss,
        winRate: ptjEval.stats.winRate,
        netProfit: ptjEval.stats.netProfitUsd,
        profitFactor: ptjEval.stats.profitFactor,
        maxDrawdownPercent: Number(maxDdPct.toFixed(2)),
        maxDrawdownUsd: Number(maxDdUsd.toFixed(2)),
        avgWin,
        avgLoss,
        disclaimer: `PTJ Rule Compliance Backtest | Avg ${ptjEval.stats.avgR}R | 1R:${ptjEval.stats.hits1R} 2R:${ptjEval.stats.hits2R} 3R:${ptjEval.stats.hits3R} 5R:${ptjEval.stats.hits5R}`,
        trades,
      } as BacktestReport;
    }

    if (!candles || candles.length < 50 || !StrategyEngine.validateCandleSeries(candles).valid) {
      return {
        strategyId,
        strategyName: strategyId,
        asset: this.config.asset,
        timeframe: this.config.timeframe,
        totalCandles: candles?.length || 0,
        totalTrades: 0,
        winningTrades: 0,
        losingTrades: 0,
        drawTrades: 0,
        maxConsecutiveLosses: 0,
        winRate: 0,
        netProfit: 0,
        profitFactor: 0,
        maxDrawdownPercent: 0,
        maxDrawdownUsd: 0,
        avgWin: 0,
        avgLoss: 0,
        disclaimer: 'تنبيه: البيانات التاريخية غير كافية (< 50 شمعة) أو تحتوي على قيم غير صالحة لإجراء اختبار موثوق.',
        trades: [],
      } as BacktestReport;
    }

    let balance = 1000.0;
    let peakBalance = balance;
    let maxDrawdownUsd = 0;
    let maxDrawdownPct = 0;
    let grossProfit = 0;
    let grossLoss = 0;
    let currentConsecutiveLosses = 0;
    let maxConsecutiveLosses = 0;

    const tradesList: BacktestReport['trades'] = [];
    const minLookback = 50;

    const minThreshold = this.config.minSignalStrength || 70;

    let cachedAutoQuant: QuantSelectionDecisionLog | null = null;
    let lastQuantRefreshBar = -999;

    for (let i = minLookback; i < candles.length - 1; i++) {
      const historicalSlice = candles.slice(0, i + 1);
      const currCandle = candles[i];
      const nextCandle = candles[i + 1];

      // Pure chronological evaluation: slice strictly up to candle i
      let action: 'call' | 'put' | null = null;
      const effectiveSliceStrategies = this.strategyEngine
        ? this.strategyEngine.evaluateStrategiesOnCandles(historicalSlice, this.config.asset, this.config.timeframe)
        : [];

      if (strategyId === 'sbaa' || strategyId.toLowerCase().includes('sbaa') || strategyId.includes('سبع')) {
        if (this.sbaaEngine) {
          const sbaaRecord = this.sbaaEngine.evaluateMarket(
            this.config.asset,
            this.config.timeframe,
            historicalSlice,
            { readOnly: true, autoExecute: false, ignoreConnectionGate: true }
          );
          if (
            (sbaaRecord.systemDecision === 'BUY' || sbaaRecord.systemDecision === 'SELL') &&
            sbaaRecord.confluenceScore >= Math.min(75, minThreshold)
          ) {
            action = sbaaRecord.systemDecision === 'BUY' ? 'call' : 'put';
          }
        } else {
          const detection = SbaaPatternDetector.detectPatterns(historicalSlice);
          const pattern = detection.primaryPattern;
          const evalResult = SbaaScoringEngine.evaluate({
            candles: historicalSlice,
            pattern,
            timeframe: this.config.timeframe,
            isClosedCandle: true,
            isConnected: true,
            isStaleData: false,
          });
          if (evalResult.decision === 'BUY' && evalResult.isQualifiedForDemo) {
            action = 'call';
          } else if (evalResult.decision === 'SELL' && evalResult.isQualifiedForDemo) {
            action = 'put';
          }
        }
      } else if (strategyId === 'auto' || strategyId === 'all') {
        if (historicalSlice.length >= 120) {
          if (!cachedAutoQuant || i - lastQuantRefreshBar >= 10) {
            cachedAutoQuant = QuantStrategySelector.selectBestStrategy(historicalSlice, {
              asset: this.config.asset,
              timeframe: this.config.timeframe,
              persistLog: false,
            });
            lastQuantRefreshBar = i;
          }
          if (cachedAutoQuant.status === 'SELECTED' && cachedAutoQuant.selectedStrategy) {
            const qualified = effectiveSliceStrategies.filter(
              (s) => s.dataValid && s.qualified && (s.signal === 'UP' || s.signal === 'DOWN')
            );
            const upC = qualified.filter((s) => s.signal === 'UP').length;
            const downC = qualified.filter((s) => s.signal === 'DOWN').length;
            if (!(upC >= 2 && downC >= 2)) {
              const winner = qualified.find(
                (s) =>
                  s.strategyId === cachedAutoQuant!.selectedStrategy!.strategyId &&
                  (s.normalizedScore ?? 0) >= Math.min(minThreshold, 65)
              );
              if (winner) action = winner.signal === 'UP' ? 'call' : 'put';
            }
          }
        }
      } else if (strategyId === 'confluence') {
        const qualified = effectiveSliceStrategies.filter(
          (s) => s.dataValid && s.qualified && (s.signal === 'UP' || s.signal === 'DOWN')
        );
        const upStrats = qualified.filter((s) => s.signal === 'UP');
        const downStrats = qualified.filter((s) => s.signal === 'DOWN');
        const minVotes = 3;
        if (upStrats.length >= minVotes && upStrats.length > downStrats.length) {
          const avgConf = upStrats.reduce((acc, s) => acc + (s.normalizedScore ?? 0), 0) / upStrats.length;
          if (avgConf >= Math.min(minThreshold, 65)) action = 'call';
        } else if (downStrats.length >= minVotes && downStrats.length > upStrats.length) {
          const avgConf = downStrats.reduce((acc, s) => acc + (s.normalizedScore ?? 0), 0) / downStrats.length;
          if (avgConf >= Math.min(minThreshold, 65)) action = 'put';
        }
      } else if (strategyId === 'rsi_macd') {
        const macdStrat = StrategyEngine.matchStrategyById(effectiveSliceStrategies, 'macd');
        const rsiStrat = StrategyEngine.matchStrategyById(effectiveSliceStrategies, 'rsi_momentum');
        const mUp = Boolean(macdStrat && macdStrat.dataValid && macdStrat.qualified && macdStrat.signal === 'UP');
        const mDown = Boolean(macdStrat && macdStrat.dataValid && macdStrat.qualified && macdStrat.signal === 'DOWN');
        const rUp = Boolean(rsiStrat && rsiStrat.dataValid && rsiStrat.qualified && rsiStrat.signal === 'UP');
        const rDown = Boolean(rsiStrat && rsiStrat.dataValid && rsiStrat.qualified && rsiStrat.signal === 'DOWN');
        if (mUp && rUp) action = 'call';
        else if (mDown && rDown) action = 'put';
      } else {
        const matched = StrategyEngine.matchStrategyById(effectiveSliceStrategies, strategyId);
        if (matched && matched.dataValid && matched.qualified && (matched.signal === 'UP' || matched.signal === 'DOWN')) {
          action = matched.signal === 'UP' ? 'call' : 'put';
        }
      }

      if (action) {
        const entryPrice = currCandle.close;
        const exitPrice = nextCandle.close;
        const isWin = action === 'call' ? exitPrice > entryPrice : exitPrice < entryPrice;
        const isDraw = exitPrice === entryPrice;
        const pnl = isWin ? stake * payoutRatio : isDraw ? 0 : -stake;

        balance += pnl;
        if (isWin) {
          grossProfit += pnl;
          currentConsecutiveLosses = 0;
        } else if (!isDraw) {
          grossLoss += Math.abs(pnl);
          currentConsecutiveLosses++;
          if (currentConsecutiveLosses > maxConsecutiveLosses) {
            maxConsecutiveLosses = currentConsecutiveLosses;
          }
        }

        if (balance > peakBalance) peakBalance = balance;
        const ddUsd = peakBalance - balance;
        const ddPct = (ddUsd / peakBalance) * 100;
        if (ddUsd > maxDrawdownUsd) maxDrawdownUsd = ddUsd;
        if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

        tradesList.push({
          entryTime: currCandle.time,
          exitTime: nextCandle.time,
          action,
          entryPrice,
          exitPrice,
          stake,
          pnl: Number(pnl.toFixed(2)),
          isWin,
          isDraw,
        });

        // Skip to prevent overlapping bar contamination
        i += 1;
      }
    }

    const totalTrades = tradesList.length;
    const winningTrades = tradesList.filter((t) => t.isWin).length;
    const drawTrades = tradesList.filter((t) => t.isDraw).length;
    const losingTrades = totalTrades - winningTrades - drawTrades;
    const decisiveTrades = winningTrades + losingTrades;
    const winRate = decisiveTrades > 0 ? Number(((winningTrades / decisiveTrades) * 100).toFixed(1)) : 0;
    const profitFactor = grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99 : 0;
    const avgWin = winningTrades > 0 ? Number((grossProfit / winningTrades).toFixed(2)) : 0;
    const avgLoss = losingTrades > 0 ? Number((grossLoss / losingTrades).toFixed(2)) : 0;

    return {
      strategyId,
      strategyName: strategyId,
      asset: this.config.asset,
      timeframe: this.config.timeframe,
      totalCandles: candles.length,
      totalTrades,
      winningTrades,
      losingTrades,
      drawTrades,
      maxConsecutiveLosses,
      winRate,
      netProfit: Number((balance - 1000).toFixed(2)),
      profitFactor,
      maxDrawdownPercent: Number(maxDrawdownPct.toFixed(1)),
      maxDrawdownUsd: Number(maxDrawdownUsd.toFixed(2)),
      avgWin,
      avgLoss,
      disclaimer: 'تنبيه: نتائج الاختبار التاريخي مبنية على التقييم الخوارزمي الفعلي للشموع ولا تشكل ضماناً للأرباح المستقبلية.',
      trades: tradesList,
    } as BacktestReport;
  }

  private getTargetCandles(asset: string, tf: number): Candle[] {
    if (this.marketDataStore && typeof this.marketDataStore.getClosedCandlesFor === 'function') {
      const closed = this.marketDataStore.getClosedCandlesFor(asset, tf) || [];
      if (closed.length >= 15) return closed;
    }
    if (this.candleBuilder && typeof this.candleBuilder.getClosedCandles === 'function') {
      const cbClosed = this.candleBuilder.getClosedCandles(asset, tf) || [];
      if (cbClosed.length >= 15) return cbClosed;
    }
    if (this.marketDataStore && typeof this.marketDataStore.getCandles === 'function') {
      const mdsAll = this.marketDataStore.getCandles(asset, tf) || [];
      if (mdsAll.length >= 15) return mdsAll;
    }
    if (this.candleBuilder && typeof this.candleBuilder.getCandles === 'function') {
      const cbAll = this.candleBuilder.getCandles(asset, tf) || [];
      if (cbAll.length >= 15) return cbAll;
    }
    return [];
  }

  /**
   * Main Strategy Signal Listener - Runs automatically on every live candle/tick (Rule 4, 8, 20)
   */
  public async onSignalUpdate(signal: Signal | null) {
    if (!this.isRunning || this.isEmergencyStopped || !signal || this.isExecutingTrade || this.executionLock) {
      return;
    }

    this.reconcileActiveTrades();
    const now = Date.now();

    // Check rest break status (Rule 3)
    if (this.isInRestBreak) {
      if (now >= this.restBreakUntil) {
        this.isInRestBreak = false;
        this.consecutiveTradesCount = 0;
        this.addLog('REST', 'success', '🎯 انتهت استراحة المتداول البشري. العودة لاستقبال الإشارات وتنفيذ الصفقات.');
        this.persistState();
        this.notifyStatusChange();
      } else {
        return; // Still in rest break
      }
    }

    // Check circuit breaker (Rule 5, 20)
    if (this.circuitBreakerTripped) return;

    // Brief backoff after failed/rejected order to prevent tick flooding
    if (this.lastFailedOrderTime > 0 && now - this.lastFailedOrderTime < 5000) return;

    // Timeframe-aware cooldown between consecutive trades (never blocks next candle on short frames)
    const configuredCooldownSec = Math.max(0, Number(this.config.cooldownBetweenTradesSec ?? 30));
    const effectiveCooldownMs = configuredCooldownSec === 0
      ? 0
      : Math.min(configuredCooldownSec * 1000, Math.max(2000, Math.floor((this.config.timeframe || 60) * 400)));
    if (effectiveCooldownMs > 0 && now - this.lastTradeSignalTime < effectiveCooldownMs) return;

    // Problem 3 & Problem 4: Enforce max concurrent trades (strictly 1 active trade at a time)
    if (this.config.maxConcurrentTrades <= 1 && this.hasActiveOpenTrade()) {
      this.lastExecutionBlockedReason = 'يوجد صفقة نشطة بالفعل قيد التنفيذ أو الانتظار؛ حظر فتح صفقات متزامنة.';
      return;
    }

    // Evaluate target action based on chosen strategy
    const tradeDecision = this.evaluateSignal(signal);
    if (!tradeDecision) return;

    // Risk Guard Evaluation (Rule 20)
    if (this.dailyPnL <= -Math.abs(this.config.stopLoss)) {
      this.circuitBreakerTripped = true;
      this.circuitBreakerReason = `تم الوصول لحد الخسارة اليومي (-$${Math.abs(this.dailyPnL).toFixed(2)})`;
      this.isRunning = false;
      this.addLog('RISK', 'error', `🚨 قاطع الدائرة مفعل: ${this.circuitBreakerReason}. تم إيقاف البوت تلقائياً لحماية رأس المال.`);
      this.persistState();
      this.notifyStatusChange();
      return;
    }

    if (this.dailyPnL >= Math.abs(this.config.takeProfit)) {
      this.circuitBreakerTripped = true;
      this.circuitBreakerReason = `تم تحقيق هدف الربح اليومي (+$${this.dailyPnL.toFixed(2)})`;
      this.isRunning = false;
      this.addLog('RISK', 'success', `🏆 قاطع الدائرة مفعل: ${this.circuitBreakerReason}. تم تأمين الأرباح بنجاح.`);
      this.persistState();
      this.notifyStatusChange();
      return;
    }

    // Problem 3: Robust Idempotency Key anchored to Candle Timestamp + RunCycleId (prevents repeated tick orders)
    const tf = this.config.timeframe || 60;
    const targetAsset = this.config.asset || signal.asset || 'EURUSD_otc';
    const candleTimestamp =
      tradeDecision.candleTimestamp ||
      (signal as any).candleTimestamp ||
      (signal as any).candleTime ||
      (signal.timestamp ? Math.floor(signal.timestamp / (tf * 1000)) * (tf * 1000) : Math.floor(now / (tf * 1000)) * (tf * 1000));

    const idempotencyKey = `ord_${this.runCycleId}_${targetAsset}_${tf}_${candleTimestamp}_${tradeDecision.action}`;
    if (this.processedOrderTokens.has(idempotencyKey)) {
      this.duplicateOrdersPreventedCount++;
      this.lastExecutionBlockedReason = `طلب مكرر محظور بنفس دورة التشغيل وعلى شمعة الفريم ذاتها: ${idempotencyKey}`;
      return; // Already processed this exact signal on this candle!
    }
    this.processedOrderTokens.add(idempotencyKey);

    // Execute order pipeline with dynamic strategy and duration
    await this.executeStealthTradePipeline(
      tradeDecision.action,
      tradeDecision.reason,
      idempotencyKey,
      candleTimestamp,
      (signal as any)?.id || `sig_${candleTimestamp}`,
      tradeDecision.duration,
      tradeDecision.strategyName,
      tradeDecision.confidence
    );
  }

  private evaluateSignal(signal: Signal): {
    action: 'call' | 'put';
    reason: string;
    duration?: number;
    strategyName?: string;
    candleTimestamp?: number;
    confidence?: number;
  } | null {
    if ((signal as any).dataStatus === 'OFFLINE' || (signal as any).dataStatus === 'ERROR') {
      this.lastExecutionBlockedReason = 'بيانات التغذية غير متصلة حالياً؛ حظر دخول الصفقة.';
      return null;
    }

    const rawStrategyId = this.config.strategyId || 'sbaa';
    const strategyId = rawStrategyId === 'sbaa_ai' || rawStrategyId === 'sbaa-ai' || rawStrategyId === 'ai' ? 'sbaa' : rawStrategyId;

    if (isTrendFollowingProStrategy(strategyId) && !this.config.isDemo) {
      this.lastExecutionBlockedReason = 'المرحلة 1: استراتيجية TREND FOLLOWING PRO محظورة من التداول التلقائي بالمال الحقيقي.';
      this.addLog('SECURITY', 'warn', `🛡️ [Stage-1 Block] تم حظر تقييم أمر تلقائي لاستراتيجية ${strategyId} على الحساب الحقيقي.`);
      return null;
    }
    const currentTf = this.config.timeframe || 60;
    const targetAsset = this.config.asset || signal.asset || 'EURUSD_otc';
    const minThreshold = this.config.minSignalStrength ?? 70;

    // Fetch fresh closed candles for the bot's configured asset/timeframe so a stale upstream activeConfirmedSignal never blocks subsequent setups
    const freshCandles = this.getTargetCandles(targetAsset, currentTf);
    const rawLatestCandleTs = freshCandles.length > 0 ? freshCandles[freshCandles.length - 1].time : undefined;
    const rawSignalCandleTs = (signal as any).candleTimestamp || (signal as any).candleTime || 0;
    const normalizeTsSec = (ts: number) => (ts > 1e11 ? Math.floor(ts / 1000) : ts);
    const latestCandleTsSec = rawLatestCandleTs ? normalizeTsSec(rawLatestCandleTs) : 0;
    const signalCandleTsSec = rawSignalCandleTs ? normalizeTsSec(rawSignalCandleTs) : 0;

    const hasAssetOrTfMismatch = Boolean(
      (signal.asset && signal.asset !== targetAsset) ||
      (signal.timeframe && signal.timeframe !== currentTf)
    );
    const hasNewerCandle = Boolean(latestCandleTsSec > 0 && signalCandleTsSec > 0 && latestCandleTsSec > signalCandleTsSec);
    const isSignalStaleOrMismatched = hasAssetOrTfMismatch || hasNewerCandle;

    let activeStrategiesList: StrategyResult[] = signal.strategies && Array.isArray(signal.strategies) ? signal.strategies : [];
    if (
      (isSignalStaleOrMismatched || activeStrategiesList.length === 0) &&
      freshCandles.length >= 15 &&
      this.strategyEngine &&
      typeof this.strategyEngine.evaluateStrategiesOnCandles === 'function'
    ) {
      activeStrategiesList = this.strategyEngine.evaluateStrategiesOnCandles(freshCandles, targetAsset, currentTf);
    }
    const anchorCandleTimestamp = isSignalStaleOrMismatched && rawLatestCandleTs && freshCandles.length >= 15 ? rawLatestCandleTs : undefined;

    // Option -1: Richard Dennis Turtle Trading Pro
    if (strategyId === TURTLE_PRO_ID || strategyId.toLowerCase().includes('turtle')) {
      const turtleRes = TurtleTradingProStrategy.evaluate(
        freshCandles,
        this.strategyEngine?.getSettings()?.turtlePro,
        { asset: targetAsset, timeframe: currentTf }
      );
      if (turtleRes.dataValid && turtleRes.qualified && (turtleRes.signal === 'UP' || turtleRes.signal === 'DOWN')) {
        const action: 'call' | 'put' = turtleRes.signal === 'UP' ? 'call' : 'put';
        const td = turtleRes.turtleData;
        return {
          action,
          reason: `Turtle Pro (${td?.activeSystem || 'S1/S2'}): ${td?.statusMessage || turtleRes.reasons[0]}`,
          duration: currentTf,
          strategyName: 'Richard Dennis Turtle Trading Pro',
          candleTimestamp: anchorCandleTimestamp ?? (freshCandles.length > 0 ? freshCandles[freshCandles.length - 1].time : undefined),
          confidence: Math.round(turtleRes.normalizedScore ?? 85),
        };
      }
      this.lastExecutionBlockedReason = turtleRes.reasons?.[0] || 'بانتظار اختراق قناة دونشيان في استراتيجية Turtle Pro';
      return null;
    }

    // Option -0.5: Paul Tudor Jones PRO System
    if (
      strategyId === PTJ_PRO_ID ||
      strategyId.toLowerCase() === 'ptj' ||
      strategyId.toLowerCase().includes('tudor')
    ) {
      const ptjRes = PtjProStrategy.evaluate(
        freshCandles,
        this.strategyEngine?.getSettings()?.ptjPro,
        { asset: targetAsset, timeframe: currentTf }
      );
      if (ptjRes.dataValid && ptjRes.qualified && (ptjRes.signal === 'UP' || ptjRes.signal === 'DOWN')) {
        const action: 'call' | 'put' = ptjRes.signal === 'UP' ? 'call' : 'put';
        const pd = ptjRes.ptjData;
        return {
          action,
          reason: `PTJ PRO (${pd?.trendState || 'TREND'} · Score ${pd?.signalScore ?? 0}/100): ${pd?.statusMessage || ptjRes.reasons[0]}`,
          duration: currentTf,
          strategyName: 'Paul Tudor Jones PRO System',
          candleTimestamp: anchorCandleTimestamp ?? (freshCandles.length > 0 ? freshCandles[freshCandles.length - 1].time : undefined),
          confidence: Math.round(ptjRes.normalizedScore ?? 75),
        };
      }
      this.lastExecutionBlockedReason = ptjRes.reasons?.[0] || 'بانتظار تحقق شروط الارتداد والاتجاه في استراتيجية PTJ PRO';
      return null;
    }

    // Option 0: Bookmap Global Forex Institutional Orderflow Confluence
    if (strategyId === 'bookmap') {
      if (targetAsset.toLowerCase().includes('otc')) {
        this.lastExecutionBlockedReason = 'محظور: استراتيجية Bookmap تدعم أزواج Forex العالمية فقط وتستبعد OTC بالكامل.';
        return null;
      }
      if (!this.bookmapService) {
        this.lastExecutionBlockedReason = 'انتظار: محرك Bookmap غير متصل حالياً.';
        return null;
      }

      const cachedEval = this.bookmapService.getCachedAutoTraderSignal(targetAsset);
      if (!cachedEval || Date.now() - Number(cachedEval.evaluatedAt || 0) > 25_000) {
        void this.bookmapService.evaluateForAutoTrader(targetAsset, currentTf);
      }

      if (
        !cachedEval ||
        !cachedEval.eligible ||
        !cachedEval.bookSynced ||
        (cachedEval.signal !== 'UP' && cachedEval.signal !== 'DOWN')
      ) {
        this.lastExecutionBlockedReason =
          cachedEval?.reasonAr || 'انتظار: شروط السيولة ودفتر الأوامر (Level 2 Bookmap) غير مكتملة أو غير متزامنة لهذا الزوج.';
        return null;
      }

      const conf = Number(cachedEval.confidence || 0);
      if (conf < Math.min(minThreshold, 65)) {
        this.lastExecutionBlockedReason = `ثقة توافق Bookmap (${conf}%) أقل من الحد الأدنى المطلوب.`;
        return null;
      }

      const action: 'call' | 'put' = cachedEval.signal === 'UP' ? 'call' : 'put';
      this.addLog(
        'ORDER',
        'info',
        `[Bookmap Pro] إشارة ${action === 'call' ? 'صعود' : 'هبوط'} مؤكدة (${conf}%): ${cachedEval.reasonAr}`
      );
      return {
        action,
        reason: cachedEval.reasonAr || cachedEval.reasonEn,
        duration: currentTf,
        strategyName: 'Bookmap Global Forex Orderflow',
        candleTimestamp: anchorCandleTimestamp,
        confidence: conf,
      };
    }

    // Option 1: SBAA Pro Engine (Integrated 6 Pillars + 26 Quantitative Strategies Master Matrix)
    if (strategyId === 'sbaa' || strategyId.toLowerCase().includes('sbaa') || strategyId.includes('سبع')) {
      if (this.sbaaEngine) {
        const sbaaRecord = this.sbaaEngine.evaluateMarket(
          targetAsset,
          currentTf,
          freshCandles.length >= 15 ? freshCandles : undefined,
          { readOnly: true }
        );
        if ((sbaaRecord.systemDecision === 'BUY' || sbaaRecord.systemDecision === 'SELL') && sbaaRecord.confluenceScore >= Math.min(75, minThreshold)) {
          const action = sbaaRecord.systemDecision === 'BUY' ? 'call' : 'put';
          const isBreakout = sbaaRecord.patternNameAr.includes('كسر') || sbaaRecord.patternNameAr.includes('Breakout');
          const duration = currentTf * (isBreakout && currentTf <= 900 ? 2 : 1);
          this.addLog(
            'ORDER',
            'info',
            `[SBAA سبع - المحرك المدمج] إشارة ${action === 'call' ? 'شراء' : 'بيع'} مؤكدة بنتيجة توافق ${sbaaRecord.confluenceScore}/100 على ${sbaaRecord.patternNameAr} (المدة: ${duration}s)`
          );
          return {
            action,
            reason: `[SBAA سبع - توافق ${sbaaRecord.confluenceScore}/100]: ${sbaaRecord.patternNameAr} عند ${sbaaRecord.srZone} (${sbaaRecord.reasonAr})`,
            duration,
            strategyName: 'SBAA Pro Engine (استراتيجية سبع المطورة - المحرك الشامل)',
            candleTimestamp: anchorCandleTimestamp,
            confidence: Math.round(sbaaRecord.confluenceScore),
          };
        }
      }

      // Concurrently inspect all 26 quantitative strategies integrated within SBAA
      if (activeStrategiesList.length > 0) {
        const qualifiedStrats = activeStrategiesList.filter(
          (s) => s.dataValid !== false && s.qualified && (s.signal === 'UP' || s.signal === 'DOWN')
        );

        const upCount = qualifiedStrats.filter((s) => s.signal === 'UP').length;
        const downCount = qualifiedStrats.filter((s) => s.signal === 'DOWN').length;

        // Anti-conflict verification
        if (!(upCount >= 2 && downCount >= 2)) {
          const candidates = qualifiedStrats
            .filter((s) => (s.normalizedScore ?? s.rawScore ?? 0) >= minThreshold)
            .sort((a, b) => (b.normalizedScore ?? b.rawScore ?? 0) - (a.normalizedScore ?? a.rawScore ?? 0));

          if (candidates.length > 0) {
            const best = candidates[0];
            const bestConf = Math.round(best.normalizedScore ?? best.rawScore ?? 0);
            const action: 'call' | 'put' = best.signal === 'UP' ? 'call' : 'put';
            const candleMultiplier = (signal.expiryDurationSec && signal.timeframe && signal.expiryDurationSec > signal.timeframe) ? 2 : 1;
            const duration = currentTf * candleMultiplier;
            this.addLog(
              'ORDER',
              'info',
              `[SBAA سبع - دمج شامل] إشارة ${action === 'call' ? 'شراء' : 'بيع'} مؤكدة عبر استراتيجية ${best.strategyName} (${bestConf}%) داخل محرك سبع (المدة: ${duration}s)`
            );
            return {
              action,
              reason: `[SBAA سبع - المحرك الشامل]: استراتيجية ${best.strategyName} مؤهلة بنقاط ${bestConf}% مع توافق هيكلي`,
              duration,
              strategyName: `SBAA Pro (${best.strategyName})`,
              candleTimestamp: anchorCandleTimestamp,
              confidence: bestConf,
            };
          }
        }
      }

      return null;
    }

    // Option 2: Confluence of all quantitative strategies (strictly rejects OFFLINE/ERROR & low confidence)
    if (strategyId === 'confluence') {
      if ((signal as any).dataStatus === 'OFFLINE' || (signal as any).dataStatus === 'ERROR') {
        this.lastExecutionBlockedReason = 'بيانات التغذية غير متصلة حالياً؛ حظر دخول توافق الاستراتيجيات.';
        return null;
      }

      // When upstream signal matches current candle/asset/tf cleanly, honor its gate decision
      if (!isSignalStaleOrMismatched) {
        if (typeof signal.confidence === 'number' && signal.confidence < Math.min(minThreshold, 65)) {
          this.lastExecutionBlockedReason = `ثقة إشارة التوافق (${signal.confidence}%) أقل من الحد الأدنى المطلوب (${minThreshold}%).`;
          return null;
        }
        const candleMultiplier = (signal.expiryDurationSec && signal.timeframe && signal.expiryDurationSec > signal.timeframe) ? 2 : 1;
        const duration = currentTf * candleMultiplier;
        if (signal.type === 'UP') {
          return {
            action: 'call',
            reason: `توافق استراتيجيات قوي للصعود (ثقة: ${signal.confidence}%)`,
            duration,
            strategyName: 'توافق الاستراتيجيات (Confluence Matrix)',
            candleTimestamp: anchorCandleTimestamp,
            confidence: typeof signal.confidence === 'number' ? Math.round(signal.confidence) : undefined,
          };
        }
        if (signal.type === 'DOWN') {
          return {
            action: 'put',
            reason: `توافق استراتيجيات قوي للهبوط (ثقة: ${signal.confidence}%)`,
            duration,
            strategyName: 'توافق الاستراتيجيات (Confluence Matrix)',
            candleTimestamp: anchorCandleTimestamp,
            confidence: typeof signal.confidence === 'number' ? Math.round(signal.confidence) : undefined,
          };
        }
        return null;
      }

      // If upstream signal was stale (e.g. unexpired activeConfirmedSignal from an earlier candle), evaluate fresh candles directly
      if (activeStrategiesList.length > 0) {
        const qualified = activeStrategiesList.filter(
          (s) => s.dataValid !== false && s.qualified && (s.signal === 'UP' || s.signal === 'DOWN')
        );
        const upStrats = qualified.filter((s) => s.signal === 'UP');
        const downStrats = qualified.filter((s) => s.signal === 'DOWN');
        if (!(upStrats.length >= 2 && downStrats.length >= 2)) {
          if (upStrats.length >= 3 && upStrats.length > downStrats.length) {
            const avgConf = Math.round(upStrats.reduce((acc, s) => acc + (s.normalizedScore ?? s.rawScore ?? 0), 0) / upStrats.length);
            if (avgConf >= Math.min(minThreshold, 65)) {
              return {
                action: 'call',
                reason: `توافق استراتيجيات قوي للصعود (ثقة: ${avgConf}%)`,
                duration: currentTf,
                strategyName: 'توافق الاستراتيجيات (Confluence Matrix)',
                candleTimestamp: anchorCandleTimestamp,
                confidence: avgConf,
              };
            }
          } else if (downStrats.length >= 3 && downStrats.length > upStrats.length) {
            const avgConf = Math.round(downStrats.reduce((acc, s) => acc + (s.normalizedScore ?? s.rawScore ?? 0), 0) / downStrats.length);
            if (avgConf >= Math.min(minThreshold, 65)) {
              return {
                action: 'put',
                reason: `توافق استراتيجيات قوي للهبوط (ثقة: ${avgConf}%)`,
                duration: currentTf,
                strategyName: 'توافق الاستراتيجيات (Confluence Matrix)',
                candleTimestamp: anchorCandleTimestamp,
                confidence: avgConf,
              };
            }
          }
        }
      }
      return null;
    }

    // Option 3: Autonomous Walk-Forward Quantitative Selection Engine (zero single-candle or name/order bias)
    if (strategyId === 'auto' || strategyId === 'all') {
      if (freshCandles.length < 120) {
        this.lastExecutionBlockedReason = `INSUFFICIENT DATA: الانتقاء الكمي التلقائي يتطلب >= 120 شمعة مغلقة (المتاح: ${freshCandles.length}).`;
        return null;
      }

      if (activeStrategiesList.length > 0) {
        const qualifiedStrats = activeStrategiesList.filter(
          (s) => s.dataValid !== false && s.qualified && (s.signal === 'UP' || s.signal === 'DOWN')
        );
        const upCount = qualifiedStrats.filter((s) => s.signal === 'UP').length;
        const downCount = qualifiedStrats.filter((s) => s.signal === 'DOWN').length;
        if (upCount >= 2 && downCount >= 2) {
          this.lastExecutionBlockedReason = 'تعارض اتجاهي بين الاستراتيجيات المؤهلة؛ حظر الدخول.';
          return null;
        }
      }

      const quantReport = QuantStrategySelector.selectBestStrategy(freshCandles, {
        asset: targetAsset,
        timeframe: currentTf,
        persistLog: this.persistToDisk,
        scopeId: this.scopeId,
      });

      if (quantReport.status !== 'SELECTED' || !quantReport.selectedStrategy) {
        this.lastExecutionBlockedReason = quantReport.summaryReasonAr;
        return null;
      }

      const winnerId = quantReport.selectedStrategy.strategyId;
      const freshEval =
        activeStrategiesList.find((s) => s.strategyId === winnerId) ||
        (this.strategyEngine && typeof this.strategyEngine.evaluateStrategiesOnCandles === 'function'
          ? this.strategyEngine
              .evaluateStrategiesOnCandles(freshCandles, targetAsset, currentTf)
              .find((s) => s.strategyId === winnerId)
          : undefined);

      if (!freshEval || freshEval.dataValid === false || !freshEval.qualified || (freshEval.signal !== 'UP' && freshEval.signal !== 'DOWN')) {
        this.lastExecutionBlockedReason = `الاستراتيجية المختارة كمياً (${quantReport.selectedStrategy.strategyName} · ${quantReport.selectedStrategy.quantScore}/100) في وضع انتظار WAIT على الشمعة المغلقة الحالية.`;
        return null;
      }

      const bestConf = Math.round(freshEval.normalizedScore ?? freshEval.rawScore ?? 0);
      if (bestConf < Math.min(minThreshold, 65)) {
        this.lastExecutionBlockedReason = `ثقة الشمعة الحالية للاستراتيجية المختارة كمياً (${bestConf}%) أقل من الحد الأدنى المطلوب.`;
        return null;
      }

      const action: 'call' | 'put' = freshEval.signal === 'UP' ? 'call' : 'put';
      const candleMultiplier = (signal.expiryDurationSec && signal.timeframe && signal.expiryDurationSec > signal.timeframe) ? 2 : 1;
      const duration = currentTf * candleMultiplier;
      return {
        action,
        reason: `[الانتقاء الكمي Walk-Forward]: ${quantReport.selectedStrategy.strategyName} (Quant ${quantReport.selectedStrategy.quantScore}/100 · OOS +${quantReport.selectedStrategy.oosExpectancyR}R · ${quantReport.marketRegime.labelAr})`,
        duration,
        strategyName: freshEval.strategyName,
        candleTimestamp: anchorCandleTimestamp ?? freshCandles[freshCandles.length - 1].time,
        confidence: bestConf,
      };
    }

    // Option 4: Specific Selected Quantitative Strategy (all 26 modular strategies + rsi_macd)
    if (activeStrategiesList.length > 0) {
      if (strategyId === 'rsi_macd') {
        const macd = StrategyEngine.matchStrategyById(activeStrategiesList, 'macd');
        const rsi = StrategyEngine.matchStrategyById(activeStrategiesList, 'rsi_momentum');
        const macdUp = Boolean(macd && macd.dataValid !== false && macd.qualified !== false && macd.signal === 'UP');
        const macdDown = Boolean(macd && macd.dataValid !== false && macd.qualified !== false && macd.signal === 'DOWN');
        const rsiUp = Boolean(rsi && rsi.dataValid !== false && rsi.qualified !== false && rsi.signal === 'UP');
        const rsiDown = Boolean(rsi && rsi.dataValid !== false && rsi.qualified !== false && rsi.signal === 'DOWN');
        const candleMultiplier = (signal.expiryDurationSec && signal.timeframe && signal.expiryDurationSec > signal.timeframe) ? 2 : 1;
        const duration = currentTf * candleMultiplier;
        const macdScore = macd ? (macd.normalizedScore ?? macd.rawScore ?? macd.score ?? 0) : 0;
        const rsiScore = rsi ? (rsi.normalizedScore ?? rsi.rawScore ?? rsi.score ?? 0) : 0;
        const combinedConf = Math.round(((Math.abs(macdScore) + Math.abs(rsiScore)) / 2) || Math.max(Math.abs(macdScore), Math.abs(rsiScore)));

        if (macdUp && rsiUp) {
          return { action: 'call', reason: 'إشارة صعود مؤكدة بتوافق RSI + MACD معاً', duration, strategyName: 'RSI + MACD', candleTimestamp: anchorCandleTimestamp, confidence: combinedConf };
        }
        if (macdDown && rsiDown) {
          return { action: 'put', reason: 'إشارة هبوط مؤكدة بتوافق RSI + MACD معاً', duration, strategyName: 'RSI + MACD', candleTimestamp: anchorCandleTimestamp, confidence: combinedConf };
        }
        this.lastExecutionBlockedReason = 'تتطلب استراتيجية RSI + MACD اتفاق المؤشرين معاً في نفس الاتجاه.';
        return null;
      }

      const strat = StrategyEngine.matchStrategyById(activeStrategiesList, strategyId);

      // Strictly require valid candle data, qualified setup, and directional signal (NEVER enter on WAIT/NEUTRAL)
      if (strat && strat.dataValid !== false && strat.qualified !== false && (strat.signal === 'UP' || strat.signal === 'DOWN')) {
        const scoreVal = strat.normalizedScore ?? strat.rawScore ?? strat.confidence ?? null;
        if (scoreVal !== null && this.config.minSignalStrength && scoreVal < Math.min(this.config.minSignalStrength, 60)) {
          this.lastExecutionBlockedReason = `نقاط استراتيجية ${strat.strategyName} (${scoreVal}%) دون الحد الأدنى المطلوب.`;
          return null;
        }

        const candleMultiplier = (signal.expiryDurationSec && signal.timeframe && signal.expiryDurationSec > signal.timeframe) ? 2 : 1;
        const duration = currentTf * candleMultiplier;
        const action: 'call' | 'put' = strat.signal === 'UP' ? 'call' : 'put';
        const resolvedConf = scoreVal !== null ? Math.round(scoreVal) : Math.round(Math.abs(strat.score || 0));
        return {
          action,
          reason: `إشارة ${action === 'call' ? 'صعود' : 'هبوط'} حقيقية من استراتيجية ${strat.strategyName} (التقييم: ${resolvedConf}%)`,
          duration,
          strategyName: strat.strategyName,
          candleTimestamp: anchorCandleTimestamp,
          confidence: resolvedConf,
        };
      }
    }

    return null;
  }

  private getExactTimeframeCandleCount(asset: string, tf: number): number {
    let count = this.poService.getCandleCount(asset, tf);
    if (count < 15 && this.candleBuilder && typeof this.candleBuilder.getCandles === 'function') {
      const cbCount = (this.candleBuilder.getCandles(asset, tf) || []).length;
      if (cbCount > count) count = cbCount;
    }
    if (count < 15 && this.marketDataStore && typeof this.marketDataStore.getCandles === 'function') {
      const mdsCount = (this.marketDataStore.getCandles(asset, tf) || []).length;
      if (mdsCount > count) count = mdsCount;
    }
    return count;
  }

  private async executeStealthTradePipeline(
    action: 'call' | 'put',
    reason: string,
    idempotencyKey: string,
    candleTimestamp: number,
    signalId: string,
    customDuration?: number,
    strategyName?: string,
    confidence?: number
  ) {
    this.isExecutingTrade = true;
    this.executionLock = true;

    const targetAsset = this.config.asset || this.poService.getActiveAsset() || 'EURUSD_otc';
    const tf = this.config.timeframe || 60;
    const tradeId = `at_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    try {
      // Stage-1 Safety Guard: Block real-money auto execution for trend_following_pro
      if (isTrendFollowingProStrategy(this.config.strategyId) && !this.config.isDemo) {
        this.processedOrderTokens.delete(idempotencyKey);
        this.lastExecutionBlockedReason = 'المرحلة 1: استراتيجية TREND FOLLOWING PRO محظورة من التنفيذ الآلي بالمال الحقيقي.';
        this.addLog('SECURITY', 'error', '🛡️ [Stage-1 Execution Guard] حظر قاطع لتنفيذ صفقة حقيقية على استراتيجية TREND FOLLOWING PRO.');
        return;
      }

      // 1. Strict Pre-Flight Verification BEFORE creating any CREATED trade record or sleeping
      const candleCountPre = this.getExactTimeframeCandleCount(targetAsset, tf);
      if (candleCountPre < 15) {
        this.processedOrderTokens.delete(idempotencyKey);
        this.lastExecutionBlockedReason = `عدد شموع الفريم المحدد (${tf}s) غير كافٍ للتحليل (${candleCountPre}/15 شمعة مطلوبة).`;
        this.addLog(
          'ORDER',
          'warn',
          `⚠️ تم إلغاء تنفيذ الصفقة: عدد شموع الفريم المحدد (${tf}s) غير كافٍ للتحليل (${candleCountPre}/15 شمعة مطلوبة).`
        );
        return;
      }

      const diag = this.poService.getDiagnostics();
      const wsReady = typeof this.poService.isConnected === 'function'
        ? this.poService.isConnected()
        : diag?.subsystems?.websocket === 'connected';
      const authReady = (this.poService as any).authVerified === true || diag?.subsystems?.auth === 'success';
      if (!wsReady || !authReady) {
        this.processedOrderTokens.delete(idempotencyKey);
        this.lastExecutionBlockedReason = 'يرجى ربط حساب SSD الخاص بك أولًا؛ الحساب غير متصل أو غير موثق.';
        this.addLog('SECURITY', 'warn', `⚠️ تم إلغاء الصفقة قبل الإنشاء: حساب SSD الخاص بك غير متصل أو بانتظار توثيق الجلسة.`);
        return;
      }

      // 2. Calculate Exact Trade Amount & Validate Balance
      let calculatedAmount = this.config.baseAmount;
      if (this.config.enableMartingale && this.currentMartingaleStep > 0) {
        const step = Math.min(this.currentMartingaleStep, this.config.maxMartingaleDepth);
        calculatedAmount = this.config.baseAmount * Math.pow(this.config.martingaleMultiplier, step);
      }

      let finalAmount = Math.round(calculatedAmount * 100) / 100;
      finalAmount = Math.max(1.0, Math.min(finalAmount, 1000.0));

      const currentBalance = diag?.account?.balance;
      if (typeof currentBalance === 'number' && finalAmount > currentBalance) {
        this.processedOrderTokens.delete(idempotencyKey);
        this.lastExecutionBlockedReason = `الرصيد المتاح ($${currentBalance.toFixed(2)}) غير كافٍ لمبلغ الصفقة المحدد ($${finalAmount.toFixed(2)})`;
        this.addLog('RISK', 'warn', `⚠️ تم إلغاء الصفقة: ${this.lastExecutionBlockedReason}`);
        return;
      }

      // 3. Dynamic Expiry Duration Determination - Strictly anchored to selected timeframe
      const SUPPORTED_EXPIRIES = [5, 15, 30, 60, 120, 180, 300, 600, 900, 1800, 3600];
      let targetTime = customDuration || tf;
      if (!SUPPORTED_EXPIRIES.includes(targetTime)) {
        targetTime = tf;
      }
      if (targetTime < tf) {
        targetTime = tf;
      }

      // Step A: Instantiate Trade Record in 'CREATED' state only after all pre-flight gates pass
      this.addLog('ORDER', 'info', `[CREATED] إنشاء سجل الصفقة المباشرة (${tradeId}) بناء على إشارة: ${reason}`);
      const tradeRecord: AutoTraderTradeRecord = {
        id: tradeId,
        runCycleId: this.runCycleId,
        signalId,
        timestamp: Date.now(),
        candleTimestamp,
        idempotencyKey,
        asset: targetAsset,
        action,
        amount: finalAmount,
        lifecycle: 'CREATED',
        status: 'PENDING',
        strategy: strategyName || this.config.strategyId,
        confidence,
        reason,
        durationSeconds: targetTime,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      this.trades.push(tradeRecord);
      this.persistState();
      this.notifyStatusChange();

      // Step B: Transition to 'PENDING' during human hesitation and pre-click checks
      this.transitionTradeState(tradeId, 'PENDING');

      // Adaptive hesitation delay scaled cleanly for short vs standard timeframes
      const hesitationRaw =
        tf <= 15
          ? 0.15 + Math.random() * 0.2
          : tf <= 30
          ? 0.35 + Math.random() * 0.35
          : 1.5 + Math.random() * 2.0;
      const hesitationSec = Number(hesitationRaw.toFixed(2));
      this.addLog('HESITATION', 'info', `⏱️ انتظار التأكيد الفعلي (${hesitationSec}s) قبل إرسال الأمر للمنصة...`);

      await new Promise((resolve) => setTimeout(resolve, hesitationSec * 1000));

      if (this.isEmergencyStopped || !this.isRunning) {
        this.processedOrderTokens.delete(idempotencyKey);
        this.addLog('ORDER', 'warn', '[CANCELLED] تم إلغاء الصفقة قبل الإرسال لتفعيل أمر التوقف');
        this.transitionTradeState(tradeId, 'REJECTED', { rejectionReason: 'توقف البوت أثناء فترة الانتظار' });
        return;
      }

      // Pre-click Delay (150-300ms)
      const preClickMs = Math.floor(150 + Math.random() * 150);
      await new Promise((resolve) => setTimeout(resolve, preClickMs));

      // Post-delay live re-verification
      const candleCount = this.getExactTimeframeCandleCount(targetAsset, tf);
      if (candleCount < 15) {
        this.processedOrderTokens.delete(idempotencyKey);
        this.addLog(
          'ORDER',
          'warn',
          `⚠️ تم إلغاء تنفيذ الصفقة: عدد شموع الفريم المحدد (${tf}s) غير كافٍ للتحليل (${candleCount}/15 شمعة مطلوبة).`
        );
        this.transitionTradeState(tradeId, 'REJECTED', { rejectionReason: 'بيانات الشموع للفريم غير كافية' });
        return;
      }

      // Step C: Transition to 'SUBMITTED' right before dispatching live order to Pocket Option
      this.lastTradeSignalTime = Date.now();
      this.transitionTradeState(tradeId, 'SUBMITTED');
      this.addLog('ORDER', 'info', `[SUBMITTED] إرسال صفقة مباشرة إلى Pocket Option: ${action.toUpperCase()} على ${targetAsset} بمبلغ $${finalAmount} لمدة ${targetTime}s`);

      const result = await this.poService.openDeal({
        asset: targetAsset,
        amount: finalAmount,
        action,
        time: targetTime,
        strategyName: strategyName || this.config.strategyId,
      });

      if (result.success && result.deal) {
        const ticketId = String(result.deal.id || result.requestId || '');
        const rawOpenTs = Number(result.deal.openTime || 0);
        const realEntryMs = rawOpenTs > 0
          ? (rawOpenTs > 1e11 ? rawOpenTs : rawOpenTs * 1000)
          : Date.now();
        tradeRecord.timestamp = realEntryMs;

        this.totalTrades++;
        this.consecutiveTradesCount++;

        // Step D: Transition to 'ACCEPTED'
        this.transitionTradeState(tradeId, 'ACCEPTED', {
          ticketId,
          openPrice: result.deal.openPrice,
        });

        // Step E: Immediately transition to 'OPEN' as active position
        this.transitionTradeState(tradeId, 'OPEN', {
          openPrice: result.deal.openPrice,
        });

        this.addLog('ORDER', 'success', `[OPEN] الصفقة مفتوحة ونشطة بنجاح! تذكرة #${ticketId} | سعر الفتح: ${result.deal.openPrice || 'جارٍ'}`);

        // Forward real executed automated trade to the user's linked Telegram Bot
        if (this.telegramNotifier) {
          this.telegramNotifier
            .broadcastAutoTradeOpened({
              asset: targetAsset,
              action,
              amount: finalAmount,
              entryTimestampMs: realEntryMs,
              durationSeconds: targetTime,
              openPrice: result.deal.openPrice ? Number(result.deal.openPrice) : undefined,
              strategy: strategyName || this.config.strategyId,
              ticketId,
              tradeId,
              reason,
              displayTimezone: this.config.displayTimezone,
            })
            .then((tgRes) => {
              if (tgRes?.success) {
                this.addLog('ORDER', 'info', `📨 تم إرسال تفاصيل الصفقة (${targetAsset} ${action.toUpperCase()}) إلى بوت التلجرام المربوط.`);
              }
            })
            .catch(() => {});
        }

        // Check if it's time for a Human Rest Break (after specified consecutive trades)
        if (this.consecutiveTradesCount >= this.config.tradesBeforeRest) {
          const restMins = Number((this.config.restMinMinutes + Math.random() * (this.config.restMaxMinutes - this.config.restMinMinutes)).toFixed(1));
          this.isInRestBreak = true;
          this.restBreakUntil = Date.now() + restMins * 60 * 1000;
          this.addLog('REST', 'warn', `☕ وضع خمول المتداول: تم إنجاز ${this.consecutiveTradesCount} صفقات متتالية. استراحة شاي لمدة ${restMins} دقيقة.`);
        }
      } else {
        this.processedOrderTokens.delete(idempotencyKey);
        this.lastFailedOrderTime = Date.now();
        this.transitionTradeState(tradeId, 'REJECTED', {
          rejectionReason: result.error || 'رفض خادم المنصة إتمام الصفقة',
        });
        this.addLog('ORDER', 'error', `[REJECTED] رفض تنفيذ الصفقة من المنصة: ${result.error || 'خطأ غير معروف'}`);
      }
    } catch (err: any) {
      this.processedOrderTokens.delete(idempotencyKey);
      this.lastFailedOrderTime = Date.now();
      this.transitionTradeState(tradeId, 'FAILED', {
        rejectionReason: err?.message || 'خطأ داخلي في مسار التنفيذ',
      });
      this.addLog('ORDER', 'error', `[FAILED] خطأ في مسار تنفيذ الصفقة: ${err?.message || err}`);
    } finally {
      this.isExecutingTrade = false;
      this.executionLock = false;
      this.persistState();
      this.notifyStatusChange();
    }
  }

  private handleDealClosed(deal: any) {
    if (!deal) return;
    const dealId = String(deal.id || deal.ticketId || '');
    if (dealId && this.processedDealIds.has(dealId)) {
      return; // Deduplication: prevent double counting PnL or repeated status broadcasts
    }
    if (dealId) {
      this.processedDealIds.add(dealId);
    }

    const profit = Number(deal.profit) || 0;
    const isWin = profit > 0;
    const isDraw = profit === 0;

    // Update in-place: transition from OPEN/SETTLING to COMPLETED (or update a trade that was auto-settled on expiry timeout)
    const matchingTrade = this.trades.find(
      (t) => (dealId && (t.ticketId === dealId || t.id === dealId)) ||
        (!t.ticketId && t.asset === deal.asset && TradeLifecycleManager.isActive(t.lifecycle))
    );

    const wasAutoSettledOnTimeout = Boolean(
      matchingTrade &&
      matchingTrade.lifecycle === 'COMPLETED' &&
      matchingTrade.rejectionReason &&
      matchingTrade.rejectionReason.includes('التسوية التلقائية')
    );

    if (wasAutoSettledOnTimeout) {
      this.drawTrades = Math.max(0, this.drawTrades - 1);
    }

    this.dailyPnL += profit;

    if (isWin) {
      this.winningTrades++;
      this.currentMartingaleStep = 0;
      this.addLog('RISK', 'success', `🎉 صفقة رابحة: +$${profit.toFixed(2)} | صافي اليوم: $${this.dailyPnL.toFixed(2)}`);
    } else if (isDraw) {
      this.drawTrades++;
      this.addLog('RISK', 'info', `⚖️ صفقة متعادلة (استرداد): $0.00 | صافي اليوم: $${this.dailyPnL.toFixed(2)}`);
    } else {
      this.losingTrades++;
      if (this.config.enableMartingale && this.currentMartingaleStep < this.config.maxMartingaleDepth) {
        this.currentMartingaleStep++;
        this.addLog('RISK', 'warn', `📉 صفقة خاسرة: -$${Math.abs(profit).toFixed(2)} | تصعيد المارتينجال للخطوة ${this.currentMartingaleStep}`);
      } else {
        this.currentMartingaleStep = 0;
        this.addLog('RISK', 'warn', `📉 صفقة خاسرة: -$${Math.abs(profit).toFixed(2)} | صافي اليوم: $${this.dailyPnL.toFixed(2)}`);
      }
    }

    if (matchingTrade) {
      if (wasAutoSettledOnTimeout) {
        matchingTrade.closePrice = deal.closePrice;
        matchingTrade.profit = profit;
        matchingTrade.status = isWin ? 'WON' : isDraw ? 'DRAW' : 'LOST';
        matchingTrade.rejectionReason = undefined;
        matchingTrade.updatedAt = Date.now();
      } else {
        if (matchingTrade.lifecycle !== 'SETTLING') {
          this.transitionTradeState(matchingTrade.id, 'SETTLING');
        }
        this.transitionTradeState(matchingTrade.id, 'COMPLETED', {
          closePrice: deal.closePrice,
          profit,
          status: isWin ? 'WON' : isDraw ? 'DRAW' : 'LOST',
        });
      }

      if (this.telegramNotifier) {
        const rawCloseTs = Number(deal.closeTime || 0);
        const closeTimestampMs = rawCloseTs > 0
          ? (rawCloseTs > 1e11 ? rawCloseTs : rawCloseTs * 1000)
          : Date.now();
        this.telegramNotifier
          .broadcastAutoTradeClosed({
            asset: matchingTrade.asset,
            action: matchingTrade.action,
            amount: matchingTrade.amount,
            profit,
            entryTimestampMs: matchingTrade.timestamp,
            closeTimestampMs,
            openPrice: matchingTrade.openPrice || (deal.openPrice ? Number(deal.openPrice) : undefined),
            closePrice: deal.closePrice ? Number(deal.closePrice) : undefined,
            strategy: matchingTrade.strategy,
            ticketId: matchingTrade.ticketId || dealId,
            dailyPnL: Number(this.dailyPnL.toFixed(2)),
            displayTimezone: this.config.displayTimezone,
          })
          .catch(() => {});
      }
    }

    // Check risk limits after deal closed
    if (this.dailyPnL <= -Math.abs(this.config.stopLoss)) {
      this.circuitBreakerTripped = true;
      this.circuitBreakerReason = `تم بلوغ حد الخسارة اليومي (-$${Math.abs(this.dailyPnL).toFixed(2)})`;
      this.isRunning = false;
      this.addLog('RISK', 'error', `🛑 قاطع الدائرة مفعل: ${this.circuitBreakerReason}. توقف البوت.`);
    } else if (this.dailyPnL >= Math.abs(this.config.takeProfit)) {
      this.circuitBreakerTripped = true;
      this.circuitBreakerReason = `تم بلوغ هدف الربح اليومي (+$${this.dailyPnL.toFixed(2)})`;
      this.isRunning = false;
      this.addLog('RISK', 'success', `🏆 قاطع الدائرة مفعل: ${this.circuitBreakerReason}. تم تأمين الأرباح.`);
    }

    this.persistState();
    this.notifyStatusChange();
  }

  private addLog(
    category: AutoTraderLog['category'],
    level: AutoTraderLog['level'],
    message: string
  ) {
    const entry: AutoTraderLog = {
      id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      timestamp: Date.now(),
      level,
      message,
      category,
    };
    this.logs.push(entry);
    if (this.logs.length > 100) this.logs.shift();

    if (this.onBroadcast) {
      this.onBroadcast('autotrader_log', entry);
    }
  }

  private notifyStatusChange() {
    if (this.onBroadcast) {
      this.onBroadcast('autotrader_status', this.getStatus());
    }
  }

  private persistState() {
    if (!this.persistToDisk) return;
    try {
      const dir = path.dirname(this.stateFilePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

      const stateData = {
        config: this.config,
        isRunning: this.isRunning,
        isEmergencyStopped: this.isEmergencyStopped,
        dailyPnL: this.dailyPnL,
        totalTrades: this.totalTrades,
        winningTrades: this.winningTrades,
        losingTrades: this.losingTrades,
        circuitBreakerTripped: this.circuitBreakerTripped,
        circuitBreakerReason: this.circuitBreakerReason,
        statsDate: this.statsDate,
        savedAt: new Date().toISOString(),
      };
      fs.writeFileSync(this.stateFilePath, JSON.stringify(stateData, null, 2), 'utf-8');
      fs.writeFileSync(this.tradesFilePath, JSON.stringify(this.trades.slice(-500), null, 2), 'utf-8');
    } catch (err) {
      console.error('[AutoTraderEngine] Error persisting state:', err);
    }
  }

  private loadPersistedState() {
    if (!this.persistToDisk) return;
    try {
      if (fs.existsSync(this.stateFilePath)) {
        const raw = fs.readFileSync(this.stateFilePath, 'utf-8');
        const data = JSON.parse(raw);
        if (data.config) {
          const loaded = { ...data.config };
          delete loaded.aiCode;
          delete loaded.isAiActivated;
          delete loaded.selectedAiModel;
          if (loaded.strategyId === 'sbaa_ai' || loaded.strategyId === 'sbaa-ai' || loaded.strategyId === 'ai') {
            loaded.strategyId = 'sbaa';
          }
          loaded.isDemo = false;

          this.config = {
            ...this.config,
            ...loaded,
            maxAmount: Math.max(1000.0, Number(loaded.maxAmount) || 1000.0, Number(loaded.baseAmount) || 1.0),
          };
        }
        const today = new Date().toISOString().slice(0, 10);
        const persistedDate =
          typeof data.statsDate === 'string'
            ? data.statsDate
            : typeof data.savedAt === 'string'
            ? data.savedAt.slice(0, 10)
            : today;
        this.statsDate = persistedDate;

        this.dailyPnL = data.dailyPnL ?? 0;
        this.totalTrades = data.totalTrades ?? 0;
        this.winningTrades = data.winningTrades ?? 0;
        this.losingTrades = data.losingTrades ?? 0;
        this.circuitBreakerTripped = Boolean(data.circuitBreakerTripped);
        this.circuitBreakerReason = data.circuitBreakerReason ?? '';
        this.isEmergencyStopped = Boolean(data.isEmergencyStopped);
        // By safety default, bot is stopped on server restart until explicitly resumed
        this.isRunning = false;
        this.ensureDailyRollover();
        console.log('[AutoTraderEngine] Restored persisted bot state and config from disk.');
      }

      if (fs.existsSync(this.tradesFilePath)) {
        const tradesRaw = fs.readFileSync(this.tradesFilePath, 'utf-8');
        const parsedTrades = JSON.parse(tradesRaw);
        if (Array.isArray(parsedTrades)) {
          this.trades = parsedTrades.slice(-500);
          console.log(`[AutoTraderEngine] Restored ${this.trades.length} persisted trades from disk.`);
        }
      }
    } catch (err) {
      console.warn('[AutoTraderEngine] Could not load persisted state, starting fresh.');
    }
  }
}
