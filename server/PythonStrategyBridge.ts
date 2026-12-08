import { ChildProcessWithoutNullStreams, execFileSync, spawn } from 'child_process';
import * as path from 'path';
import { Candle, StrategyCondition, StrategyEvidence, StrategyResult } from './types';

export const TREND_FOLLOWING_PRO_ID = 'trend_following_pro';
export const TREND_FOLLOWING_PRO_NAME = 'TREND FOLLOWING PRO – استراتيجية التداول مع الترند';

export function isTrendFollowingProStrategy(id?: string | null): boolean {
  if (!id) return false;
  const raw = String(id).trim().toLowerCase();
  const norm = raw.replace(/[^a-z0-9]/g, '');
  return (
    raw === TREND_FOLLOWING_PRO_ID ||
    raw === 'trend_following' ||
    raw === 'tf_pro' ||
    norm === 'trendfollowingpro' ||
    norm === 'trendfollowing' ||
    norm === 'tfpro' ||
    raw.includes('تداول مع الترند')
  );
}

export interface PythonEngineStatus {
  engine: 'python';
  strategyId: string;
  strategyName: string;
  healthy: boolean;
  running: boolean;
  workerStopped: boolean;
  pid: number | null;
  startedAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  consecutiveFailures: number;
  pythonVersion?: string;
}

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  timer: NodeJS.Timeout;
  command: string;
}

export class PythonStrategyBridge {
  private static instance: PythonStrategyBridge;
  private worker: ChildProcessWithoutNullStreams | null = null;
  private workerStopped = false;
  private stdoutBuffer = '';
  private reqCounter = 0;
  private pending = new Map<string, PendingRequest>();

  private pid: number | null = null;
  private startedAt: number | null = null;
  private lastSuccessAt: number | null = null;
  private lastError: string | null = null;
  private consecutiveFailures = 0;
  private pythonVersion: string | undefined;

  private readonly workerScriptPath: string;

  private constructor() {
    this.workerScriptPath = path.resolve(process.cwd(), 'python', 'trend_following_pro', 'worker.py');
  }

  public static getInstance(): PythonStrategyBridge {
    if (!PythonStrategyBridge.instance) {
      PythonStrategyBridge.instance = new PythonStrategyBridge();
    }
    return PythonStrategyBridge.instance;
  }

  private ensureWorker(): ChildProcessWithoutNullStreams {
    if (this.workerStopped) {
      throw new Error('Python strategy worker is explicitly stopped');
    }
    if (this.worker && !this.worker.killed && this.worker.exitCode === null) {
      return this.worker;
    }

    const child = spawn('python3', ['-u', this.workerScriptPath], {
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
      },
    });

    this.worker = child;
    this.pid = child.pid ?? null;
    this.startedAt = Date.now();
    this.stdoutBuffer = '';

    child.stdout.on('data', (chunk: Buffer) => {
      this.stdoutBuffer += chunk.toString('utf8');
      let newlineIdx = this.stdoutBuffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = this.stdoutBuffer.slice(0, newlineIdx).trim();
        this.stdoutBuffer = this.stdoutBuffer.slice(newlineIdx + 1);
        newlineIdx = this.stdoutBuffer.indexOf('\n');
        if (!line) continue;
        this.handleStdoutLine(line);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const errMsg = chunk.toString('utf8').trim();
      if (errMsg) {
        this.lastError = errMsg.slice(0, 500);
      }
    });

    child.on('error', (err) => {
      this.lastError = err.message;
      this.consecutiveFailures++;
      this.rejectAllPending(new Error(`Python worker process error: ${err.message}`));
    });

    child.on('exit', (code, signal) => {
      if (this.worker === child) {
        this.worker = null;
        this.pid = null;
      }
      if (!this.workerStopped && code !== 0) {
        this.lastError = `Python worker exited unexpectedly (code=${code}, signal=${signal})`;
        this.consecutiveFailures++;
      }
      this.rejectAllPending(new Error(this.lastError || `Python worker exited (${code ?? signal})`));
    });

    return child;
  }

  private handleStdoutLine(line: string): void {
    try {
      const msg = JSON.parse(line);
      const id = msg?.id ? String(msg.id) : null;
      if (id && this.pending.has(id)) {
        const req = this.pending.get(id)!;
        clearTimeout(req.timer);
        this.pending.delete(id);
        if (msg.ok) {
          this.lastSuccessAt = Date.now();
          this.lastError = null;
          this.consecutiveFailures = 0;
          if (msg.python_version) {
            this.pythonVersion = String(msg.python_version);
          }
          req.resolve(msg);
        } else {
          this.lastError = String(msg.error || 'Python RPC failed');
          this.consecutiveFailures++;
          req.reject(new Error(this.lastError));
        }
      }
    } catch (err: any) {
      this.lastError = `Invalid JSON line from Python worker: ${err?.message || err}`;
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [id, req] of this.pending.entries()) {
      clearTimeout(req.timer);
      this.pending.delete(id);
      req.reject(err);
    }
  }

  private sendRpc(command: string, payload: Record<string, any>, timeoutMs: number): Promise<any> {
    return new Promise((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams;
      try {
        child = this.ensureWorker();
      } catch (err: any) {
        this.lastError = err?.message || 'Worker unavailable';
        this.consecutiveFailures++;
        return reject(err);
      }

      const id = `py_${Date.now()}_${++this.reqCounter}`;
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          this.consecutiveFailures++;
          this.lastError = `Python RPC timeout after ${timeoutMs}ms (${command})`;
          reject(new Error(this.lastError));
        }
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer, command });

      try {
        const line = JSON.stringify({ id, command, payload }) + '\n';
        child.stdin.write(line, 'utf8');
      } catch (err: any) {
        clearTimeout(timer);
        this.pending.delete(id);
        this.consecutiveFailures++;
        this.lastError = `Failed writing to Python worker stdin: ${err?.message || err}`;
        reject(new Error(this.lastError));
      }
    });
  }

  public stop(): void {
    this.workerStopped = true;
    this.rejectAllPending(new Error('Python strategy worker stopped'));
    if (this.worker) {
      try {
        this.worker.kill('SIGTERM');
      } catch {
        // Ignore kill error
      }
      this.worker = null;
    }
    this.pid = null;
  }

  public async restart(): Promise<PythonEngineStatus> {
    this.stop();
    this.workerStopped = false;
    this.lastError = null;
    this.consecutiveFailures = 0;
    try {
      await this.ping();
    } catch (err: any) {
      this.lastError = err?.message || 'Restart failed';
    }
    return this.getStatus();
  }

  public async ping(): Promise<any> {
    const resp = await this.sendRpc('ping', {}, 5000);
    return resp;
  }

  public getStatus(): PythonEngineStatus {
    const running = Boolean(!this.workerStopped && this.worker && this.worker.exitCode === null && !this.worker.killed);
    return {
      engine: 'python',
      strategyId: TREND_FOLLOWING_PRO_ID,
      strategyName: TREND_FOLLOWING_PRO_NAME,
      healthy: !this.workerStopped && this.consecutiveFailures < 3,
      running,
      workerStopped: this.workerStopped,
      pid: this.pid,
      startedAt: this.startedAt,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      consecutiveFailures: this.consecutiveFailures,
      pythonVersion: this.pythonVersion,
    };
  }

  public static serializeCandles(candles: Candle[]): Array<Record<string, any>> {
    return (candles || []).map((c) => ({
      timestamp: Number(c.time),
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
      volume: c.volume !== undefined && Number.isFinite(Number(c.volume)) ? Number(c.volume) : 1.0,
      is_closed: c.isClosed !== false,
    }));
  }

  public buildWaitResultFromError(
    asset: string,
    timeframe: number,
    candles: Candle[],
    reason: string,
    status: 'ERROR' | 'WAITING_FOR_DATA' | 'INSUFFICIENT_DATA' = 'ERROR'
  ): StrategyResult {
    const lastCandle = candles.length > 0 ? candles[candles.length - 1] : null;
    const candleTs = lastCandle ? lastCandle.time : 0;
    return {
      strategyId: TREND_FOLLOWING_PRO_ID,
      strategyName: TREND_FOLLOWING_PRO_NAME,
      symbol: asset,
      timeframe,
      engine: 'python',
      signal: 'WAIT',
      direction: 'WAIT',
      rawScore: 0,
      score: 0,
      normalizedScore: null,
      bullishScore: null,
      bearishScore: null,
      signalQuality: 0,
      qualified: false,
      mandatoryConditionsPassed: 0,
      mandatoryConditionsTotal: 10,
      supportingConditionsPassed: 0,
      supportingConditionsTotal: 0,
      weight: 2.0,
      reasons: [reason],
      blockerReasons: [reason],
      metConditions: [],
      unmetConditions: [reason],
      trendState: 'UNKNOWN',
      htfState: 'UNCONFIRMED',
      candleTimestamp: candleTs,
      calculationTimestamp: Date.now(),
      dataValid: false,
      status,
      confidence: null,
      percentage: null,
      conditions: [],
      evidence: [],
      indicatorValues: {},
      triggerCandle: lastCandle,
      enabled: true,
    };
  }

  public mapPythonAnalysisToStrategyResult(
    pyRes: any,
    symbol: string,
    timeframe: number,
    triggerCandle: Candle | null
  ): StrategyResult {
    const rawDecision = String(pyRes?.decision || 'WAIT').toUpperCase();
    const signal: 'UP' | 'DOWN' | 'WAIT' =
      rawDecision === 'BUY' ? 'UP' : rawDecision === 'SELL' ? 'DOWN' : 'WAIT';
    const dataValid = Boolean(pyRes?.data_valid);
    const qualified = dataValid && (signal === 'UP' || signal === 'DOWN');
    const quality = Number(pyRes?.signal_quality ?? 0);
    const normalizedScore = dataValid ? Number(quality.toFixed(1)) : null;

    const metConditions: string[] = Array.isArray(pyRes?.met_conditions) ? pyRes.met_conditions.map(String) : [];
    const unmetConditions: string[] = Array.isArray(pyRes?.unmet_conditions) ? pyRes.unmet_conditions.map(String) : [];
    const rejectionReasons: string[] = Array.isArray(pyRes?.rejection_reasons) ? pyRes.rejection_reasons.map(String) : unmetConditions;
    const breakdown: Record<string, any> = pyRes?.condition_breakdown && typeof pyRes.condition_breakdown === 'object'
      ? pyRes.condition_breakdown
      : {};

    const conditions: StrategyCondition[] = [];
    const evidence: StrategyEvidence[] = [];

    const breakdownEntries = Object.entries(breakdown);
    if (breakdownEntries.length > 0) {
      const perWeight = Math.round(100 / Math.max(1, breakdownEntries.length));
      for (const [key, item] of breakdownEntries) {
        const passed = Boolean((item as any)?.passed);
        const label = String((item as any)?.label || key);
        const detail = String((item as any)?.detail || (passed ? 'متحقق' : 'غير متحقق'));
        conditions.push({
          id: key,
          name: label,
          satisfied: passed,
          weight: perWeight,
          isMandatory: true,
          actual: detail,
        });
        evidence.push({
          condition: label,
          actual: detail,
          result: passed,
          direction: qualified ? (signal === 'UP' ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
          weight: perWeight,
        });
      }
    } else {
      for (const m of metConditions) {
        conditions.push({ name: m, satisfied: true, weight: 10, isMandatory: true, actual: 'متحقق' });
        evidence.push({ condition: m, actual: 'متحقق', result: true, direction: signal === 'UP' ? 'BULLISH' : signal === 'DOWN' ? 'BEARISH' : 'NEUTRAL', weight: 10 });
      }
      for (const u of unmetConditions) {
        conditions.push({ name: u, satisfied: false, weight: 10, isMandatory: true, actual: 'غير متحقق' });
        evidence.push({ condition: u, actual: 'غير متحقق', result: false, direction: 'NEUTRAL', weight: 10 });
      }
    }

    const totalCond = Math.max(1, conditions.length);
    const passedCond = conditions.filter((c) => c.satisfied).length;

    const rawInd = pyRes?.indicators || {};
    const indicatorValues: Record<string, number | string | null> = {
      ema20: rawInd.ema20 ?? null,
      ema50: rawInd.ema50 ?? null,
      ema200: rawInd.ema200 ?? null,
      ema200SlopePct: rawInd.ema200_slope_pct ?? null,
      adx: rawInd.adx ?? null,
      plusDI: rawInd.plus_di ?? null,
      minusDI: rawInd.minus_di ?? null,
      rsi: rawInd.rsi ?? null,
      atr: rawInd.atr ?? null,
      atrRatio: rawInd.atr_ratio ?? null,
      volatilityState: rawInd.volatility_state ?? null,
      pullbackZone: rawInd.pullback_zone ?? null,
      htfState: pyRes?.htf_trend_state ?? null,
      trendState: pyRes?.trend_state ?? null,
    };

    let bullishScore: number | null = null;
    let bearishScore: number | null = null;
    if (qualified && normalizedScore !== null) {
      bullishScore = signal === 'UP' ? normalizedScore : Number((100 - normalizedScore).toFixed(1));
      bearishScore = signal === 'DOWN' ? normalizedScore : Number((100 - normalizedScore).toFixed(1));
    } else if (dataValid && normalizedScore !== null) {
      bullishScore = Number((normalizedScore / 2).toFixed(1));
      bearishScore = Number((normalizedScore / 2).toFixed(1));
    }

    const candleTimestamp = Number(pyRes?.last_candle_timestamp || triggerCandle?.time || 0);
    const reasonStr = String(pyRes?.reason || (qualified ? 'توافق كامل للشروط مع الترند' : 'انتظار اكتمال شروط الاتجاه'));

    return {
      strategyId: TREND_FOLLOWING_PRO_ID,
      strategyName: TREND_FOLLOWING_PRO_NAME,
      symbol,
      timeframe,
      engine: 'python',
      signal,
      direction: signal,
      rawScore: normalizedScore ?? 0,
      score: qualified ? (signal === 'UP' ? (normalizedScore ?? 0) : -(normalizedScore ?? 0)) : 0,
      normalizedScore,
      bullishScore,
      bearishScore,
      signalQuality: quality,
      qualified,
      mandatoryConditionsPassed: passedCond,
      mandatoryConditionsTotal: totalCond,
      supportingConditionsPassed: 0,
      supportingConditionsTotal: 0,
      weight: 2.0,
      reasons: qualified ? [reasonStr, ...metConditions.slice(0, 3)] : [reasonStr, ...rejectionReasons.slice(0, 3)],
      blockerReasons: qualified ? [] : (rejectionReasons.length > 0 ? rejectionReasons : [reasonStr]),
      metConditions,
      unmetConditions,
      trendState: String(pyRes?.trend_state || 'UNKNOWN'),
      htfState: String(pyRes?.htf_trend_state || 'UNCONFIRMED'),
      candleTimestamp,
      calculationTimestamp: Date.now(),
      dataValid,
      status: !dataValid
        ? (candlesInsufficient(pyRes) ? 'INSUFFICIENT_DATA' : 'ERROR')
        : 'READY',
      confidence: qualified ? normalizedScore : null,
      percentage: normalizedScore,
      conditions,
      evidence,
      indicatorValues,
      triggerCandle,
      enabled: true,
    };
  }

  public async analyzeCandles(params: {
    asset: string;
    timeframe: number;
    candles: Candle[];
    htfCandles?: Candle[];
    htfTimeframe?: number;
    checkFreshness?: boolean;
    stripTrailingUnclosed?: boolean;
  }): Promise<{ ok: boolean; result: StrategyResult; raw?: any; error?: string }> {
    const { asset, timeframe, candles, htfCandles, htfTimeframe, checkFreshness, stripTrailingUnclosed } = params;
    const lastCandle = candles.length > 0 ? candles[candles.length - 1] : null;

    if (this.workerStopped) {
      const msg = 'محرك Python متوقف حالياً؛ حظر التحليل والرجوع إلى WAIT.';
      return {
        ok: false,
        error: msg,
        result: this.buildWaitResultFromError(asset, timeframe, candles, msg, 'ERROR'),
      };
    }

    if (!candles || candles.length < 210) {
      const msg = `بيانات غير كافية: يلزم 210+ شمعة مغلقة لحساب EMA 200 والفريم الأعلى (المتاح: ${candles?.length || 0}).`;
      return {
        ok: false,
        error: msg,
        result: this.buildWaitResultFromError(asset, timeframe, candles || [], msg, 'INSUFFICIENT_DATA'),
      };
    }

    try {
      const resp = await this.sendRpc(
        'analyze',
        {
          symbol: asset,
          timeframe,
          candles: PythonStrategyBridge.serializeCandles(candles),
          htf_candles: htfCandles && htfCandles.length > 0 ? PythonStrategyBridge.serializeCandles(htfCandles) : undefined,
          htf_timeframe: htfTimeframe,
          check_freshness: Boolean(checkFreshness),
          strip_trailing_unclosed: Boolean(stripTrailingUnclosed),
          suppress_duplicates: false,
        },
        8000
      );

      const mapped = this.mapPythonAnalysisToStrategyResult(resp.result, asset, timeframe, lastCandle);
      return { ok: true, result: mapped, raw: resp.result };
    } catch (err: any) {
      const errMsg = `فشل محرك Python: ${err?.message || 'خطأ غير معروف'}؛ العودة الآمنة إلى WAIT.`;
      return {
        ok: false,
        error: errMsg,
        result: this.buildWaitResultFromError(asset, timeframe, candles, errMsg, 'ERROR'),
      };
    }
  }

  public async backtestAsync(params: {
    asset: string;
    timeframe: number;
    candles: Candle[];
    stake?: number;
    payoutRatio?: number;
    htfCandles?: Candle[];
    htfTimeframe?: number;
  }): Promise<{ ok: boolean; report?: any; error?: string }> {
    if (this.workerStopped) {
      return { ok: false, error: 'محرك Python متوقف حالياً؛ لا يمكن تشغيل الاختبار التاريخي.' };
    }
    try {
      const resp = await this.sendRpc(
        'backtest',
        {
          symbol: params.asset,
          asset: params.asset,
          timeframe: params.timeframe,
          candles: PythonStrategyBridge.serializeCandles(params.candles),
          stake: params.stake ?? 10,
          payoutRatio: params.payoutRatio ?? 0.88,
          htf_candles: params.htfCandles?.length ? PythonStrategyBridge.serializeCandles(params.htfCandles) : undefined,
          htf_timeframe: params.htfTimeframe,
        },
        60000
      );
      return { ok: true, report: resp.report };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Python backtest failed' };
    }
  }

  public backtestSync(params: {
    asset: string;
    timeframe: number;
    candles: Candle[];
    stake?: number;
    payoutRatio?: number;
    htfCandles?: Candle[];
    htfTimeframe?: number;
  }): any {
    if (this.workerStopped) {
      return this.buildSyncErrorBacktestReport(
        params.asset,
        params.timeframe,
        params.candles?.length || 0,
        'محرك Python متوقف حالياً؛ تعذر تشغيل الاختبار التاريخي.'
      );
    }

    try {
      const payload = {
        id: `sync_${Date.now()}`,
        command: 'backtest',
        payload: {
          symbol: params.asset,
          asset: params.asset,
          timeframe: params.timeframe,
          candles: PythonStrategyBridge.serializeCandles(params.candles || []),
          stake: params.stake ?? 10,
          payoutRatio: params.payoutRatio ?? 0.88,
          htf_candles: params.htfCandles?.length ? PythonStrategyBridge.serializeCandles(params.htfCandles) : undefined,
          htf_timeframe: params.htfTimeframe,
        },
      };

      const stdout = execFileSync('python3', [this.workerScriptPath, '--oneshot'], {
        cwd: process.cwd(),
        input: JSON.stringify(payload),
        encoding: 'utf8',
        timeout: 45000,
        maxBuffer: 16 * 1024 * 1024,
      });

      const parsed = JSON.parse(String(stdout || '').trim());
      if (parsed?.ok && parsed.report) {
        this.lastSuccessAt = Date.now();
        return parsed.report;
      }
      const errMsg = parsed?.error || 'فشل اختبار Python التاريخي';
      this.lastError = errMsg;
      return this.buildSyncErrorBacktestReport(params.asset, params.timeframe, params.candles?.length || 0, errMsg);
    } catch (err: any) {
      const errMsg = `فشل تنفيذ محرك Python التاريخي: ${err?.message || err}`;
      this.lastError = errMsg;
      return this.buildSyncErrorBacktestReport(params.asset, params.timeframe, params.candles?.length || 0, errMsg);
    }
  }

  private buildSyncErrorBacktestReport(asset: string, timeframe: number, totalCandles: number, reason: string) {
    return {
      mode: 'SINGLE',
      strategyId: TREND_FOLLOWING_PRO_ID,
      strategyName: TREND_FOLLOWING_PRO_NAME,
      asset,
      timeframe,
      totalCandles,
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
      disclaimer: reason,
      trades: [],
      errors: [reason],
      rejected_invalid_data: true,
    };
  }
}

function candlesInsufficient(pyRes: any): boolean {
  const errStr = Array.isArray(pyRes?.unmet_conditions) ? pyRes.unmet_conditions.join(' ') : '';
  return errStr.includes('INSUFFICIENT') || errStr.includes('غير كافية') || (pyRes?.candles_analyzed ?? 0) < 210;
}

export const pythonStrategyBridge = PythonStrategyBridge.getInstance();
