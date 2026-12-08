import express, { Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { PocketOptionService } from './server/PocketOptionService';
import { HistoricalCandleService } from './server/HistoricalCandleService';
import { createAdminRouter } from './server/routes/adminRoutes';
import { createActivationRouter } from './server/routes/activationRoutes';
import { createTelegramRouter } from './server/routes/telegramRoutes';
import { telegramBotService } from './server/services/TelegramBotService';
import { activationManager } from './server/services/ActivationManager';
import { extractRequestTokens, verifyFirebaseIdToken } from './server/utils/authVerifier';
import { workspaceManager, UserWorkspace } from './server/services/UserWorkspaceManager';
import {
  CROSS_USER_FORBIDDEN_MESSAGE,
  NO_SSD_MESSAGE,
  userSsdConnectionService,
} from './server/services/UserSsdConnectionService';
import { isTrendFollowingProStrategy, pythonStrategyBridge } from './server/PythonStrategyBridge';
import { SbaaAuditService } from './server/sbaa/SbaaAuditService';
import { QuantStrategySelector } from './server/sbaa/QuantStrategySelector';

// Prevent process crash from unhandled socket drops or transient network rejections
process.on('uncaughtException', (err) => {
  console.error('[SERVER UNCAUGHT EXCEPTION]:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[SERVER UNHANDLED REJECTION]:', reason);
});

function extractCrossUserTarget(req: Request): string | null {
  const candidates = [
    req.body?.userId,
    req.body?.user_id,
    req.body?.targetUserId,
    req.body?.appUserId,
    req.query?.userId,
    req.query?.user_id,
    req.params?.userId,
    req.headers['x-target-user-id'],
  ];
  for (const cand of candidates) {
    if (typeof cand === 'string' && cand.trim().length > 0) {
      return cand.trim();
    }
  }
  return null;
}

async function resolveUserWorkspace(
  req: Request,
  res: Response,
  opts?: { skipRestore?: boolean }
): Promise<{ ws: UserWorkspace; firebaseIdToken?: string } | null> {
  const { sessionToken, deviceToken, firebaseIdToken } = extractRequestTokens(req);

  if (!sessionToken) {
    res.status(401).json({
      success: false,
      ok: false,
      errorCode: 'AUTHENTICATION_REQUIRED',
      error: 'يرجى تسجيل الدخول بحساب Google وتفعيل اشتراكك أولاً.',
    });
    return null;
  }

  const validation = await activationManager.validateUserSession(
    sessionToken,
    deviceToken,
    undefined,
    firebaseIdToken
  );

  if (!validation.valid || !validation.user?.uid) {
    res.status(401).json({
      success: false,
      ok: false,
      errorCode: validation.errorCode || 'SESSION_INVALID',
      error: validation.error || 'انتهت صلاحية الجلسة أو الترخيص. يرجى إعادة تسجيل الدخول.',
    });
    return null;
  }

  const verifiedUid = validation.user.uid;
  if (firebaseIdToken) {
    const fbCheck = await verifyFirebaseIdToken(firebaseIdToken);
    if (fbCheck.ok && fbCheck.user && fbCheck.user.uid !== verifiedUid) {
      res.status(403).json({
        success: false,
        ok: false,
        errorCode: 'FORBIDDEN_CROSS_USER_ACCESS',
        error: CROSS_USER_FORBIDDEN_MESSAGE,
      });
      return null;
    }
  }

  const requestedTarget = extractCrossUserTarget(req);
  if (requestedTarget && requestedTarget !== verifiedUid) {
    res.status(403).json({
      success: false,
      ok: false,
      errorCode: 'FORBIDDEN_CROSS_USER_ACCESS',
      error: CROSS_USER_FORBIDDEN_MESSAGE,
    });
    return null;
  }

  const ws = workspaceManager.getOrCreateWorkspace(verifiedUid, validation.user.email);
  if (!opts?.skipRestore) {
    await userSsdConnectionService.restoreUserWorkspaceIfNeeded(ws, firebaseIdToken).catch(() => {});
  }
  return { ws, firebaseIdToken };
}

export async function createServerApp(options?: { enableVite?: boolean }) {
  const app = express();
  app.set('trust proxy', 1);

  // Support large base64 image uploads for chart computer vision analysis
  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));
  app.use(cookieParser());

  // Mount Admin, Authentication and Telegram Routes
  app.use('/api/admin', createAdminRouter());
  app.use('/api/auth', createActivationRouter());
  app.use('/api/telegram', createTelegramRouter());

  // Public unauthenticated market feed (no user SSD/credentials/balances ever stored here)
  const publicFeed = workspaceManager.getPublicMarketFeed();

  // Wire Telegram Bot ONLY to the platform owner's workspace if active
  telegramBotService.setPocketOptionService(() => workspaceManager.getOwnerWorkspace()?.poService || null);

  // Automatic server-side license expiration sweep (kicks only the expired user's workspace)
  const sweepTimer = setInterval(() => {
    activationManager
      .sweepExpiredLicenses()
      .then((expired) => {
        for (const item of expired) {
          workspaceManager.broadcastLicenseExpired(item);
        }
      })
      .catch((err) => {
        console.warn('[SERVER] License sweep error:', err);
      });
  }, 5000);
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

  // ==================== ISOLATED PER-USER TRADING & TERMINAL API ROUTES ====================

  // Dedicated Per-User SSD Connection Management Routes (ZERO admin/global fallback)
  app.get('/api/ssd/connection', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res, { skipRestore: true });
    if (!resolved) return;
    const { ws, firebaseIdToken } = resolved;

    try {
      const connection = await userSsdConnectionService.getUserConnection(ws.userId, firebaseIdToken);
      const hasSecret = userSsdConnectionService.hasEncryptedSecret(ws.userId);
      const connected = Boolean(
        connection &&
          connection.connection_status === 'CONNECTED' &&
          hasSecret
      );
      const diag = ws.getDiagnosticsWithSimulation();
      const accountType: 'REAL' | 'DEMO' =
        connection?.account_type === 'DEMO' ||
        (!connection?.account_type && (diag?.account?.accountMode === 'DEMO' || diag?.account?.isDemo === true))
          ? 'DEMO'
          : 'REAL';
      res.json({
        success: true,
        connected,
        accountType,
        connection,
        diagnostics: diag,
        message: !connection || !hasSecret || connection.connection_status === 'DISCONNECTED'
          ? NO_SSD_MESSAGE
          : undefined,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({
        success: false,
        error: err?.message || 'تعذر جلب حالة اتصال SSD',
      });
    }
  });

  app.post('/api/ssd/connect', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res, { skipRestore: true });
    if (!resolved) return;
    const { ws, firebaseIdToken } = resolved;

    try {
      const { sessionToken, session, endpoint, uid, attemptId, timeoutMs, isDemo, mode } = req.body || {};
      const tokenStr =
        typeof sessionToken === 'string' && sessionToken.trim()
          ? sessionToken.trim()
          : typeof session === 'string' && session.trim()
          ? session.trim()
          : '';

      if (!tokenStr) {
        return res.status(400).json({
          success: false,
          ok: false,
          errorCode: 'SSD_NOT_LINKED',
          error: NO_SSD_MESSAGE,
        });
      }

      const result = await userSsdConnectionService.connectUserSsd({
        userId: ws.userId,
        userEmail: ws.userEmail,
        sessionToken: tokenStr,
        endpoint: typeof endpoint === 'string' ? endpoint : undefined,
        uid,
        isDemo: typeof isDemo === 'boolean' ? isDemo : undefined,
        mode: mode === 'DEMO' || mode === 'REAL' ? mode : undefined,
        attemptId,
        timeoutMs: timeoutMs ? Number(timeoutMs) : 15000,
        firebaseIdToken,
      });

      if (!result.success) {
        return res.status(400).json(result);
      }
      return res.json(result);
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        success: false,
        ok: false,
        error: err?.message || 'فشل ربط حساب SSD الخاص بك.',
      });
    }
  });

  app.get('/api/ssd/balance', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res, { skipRestore: true });
    if (!resolved) return;
    const { ws, firebaseIdToken } = resolved;

    try {
      const balRes = await userSsdConnectionService.fetchUserBalance(ws.userId, {
        userEmail: ws.userEmail,
        firebaseIdToken,
        timeoutMs: req.query.timeoutMs ? Number(req.query.timeoutMs) : undefined,
      });

      if (!balRes.ok) {
        return res.status(balRes.statusCode).json({
          success: false,
          ok: false,
          errorCode: balRes.errorCode,
          error: balRes.error,
          balance: null,
          accountType: balRes.accountType || 'REAL',
          connectionStatus: balRes.connectionStatus,
          connection: balRes.connection,
        });
      }

      return res.json({
        success: true,
        ok: true,
        balance: balRes.balance,
        accountType: balRes.accountType || 'REAL',
        connectionStatus: balRes.connectionStatus,
        connection: balRes.connection,
        diagnostics: ws.getDiagnosticsWithSimulation(),
      });
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        success: false,
        ok: false,
        balance: null,
        error: err?.message || 'تعذر جلب الرصيد',
      });
    }
  });

  app.post('/api/ssd/disconnect', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res, { skipRestore: true });
    if (!resolved) return;
    const { ws, firebaseIdToken } = resolved;

    try {
      const result = await userSsdConnectionService.disconnectUserSsd(ws.userId, {
        deleteRecord: false,
        firebaseIdToken,
      });
      res.json(result);
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ success: false, error: err?.message });
    }
  });

  app.delete('/api/ssd/connection', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res, { skipRestore: true });
    if (!resolved) return;
    const { ws, firebaseIdToken } = resolved;

    try {
      const result = await userSsdConnectionService.disconnectUserSsd(ws.userId, {
        deleteRecord: true,
        firebaseIdToken,
      });
      res.json(result);
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ success: false, error: err?.message });
    }
  });

  app.get('/api/status', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const asset = ws.poService.getActiveAsset();
      const timeframe = ws.poService.getTimeframe();
      const signal = ws.strategyEngine.getActiveSignal(asset, timeframe, ws.getUpstreamGate());
      const indicators = ws.strategyEngine.calculateIndicators(asset, timeframe);
      const performance = ws.strategyEngine.getPerformanceMetrics();
      const marketDiagnostics = ws.marketDataStore.getDiagnostics();

      res.json({
        diagnostics: {
          ...ws.getDiagnosticsWithSimulation(),
          marketStore: marketDiagnostics,
        },
        marketDiagnostics,
        activeAsset: asset,
        timeframe,
        isAnalyzing: ws.strategyEngine.isAnalyzing(),
        strategySettings: ws.strategyEngine.getSettings(),
        activeSignal: signal,
        indicators,
        performance,
      });
    } catch (err: any) {
      console.error('[API] /api/status error:', err);
      res.status(200).json({
        diagnostics: ws.getDiagnosticsWithSimulation(),
        activeAsset: ws.poService.getActiveAsset(),
        timeframe: ws.poService.getTimeframe(),
        isAnalyzing: ws.strategyEngine.isAnalyzing(),
        strategySettings: ws.strategyEngine.getSettings(),
        activeSignal: null,
        indicators: null,
        performance: ws.strategyEngine.getPerformanceMetrics(),
        error: err?.message || 'Status calculation error',
      });
    }
  });

  app.get('/api/assets', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const assets = ws.poService.getAssets();
      res.json(assets || []);
    } catch (err: any) {
      console.error('[API] /api/assets error:', err);
      res.json([]);
    }
  });

  app.get('/api/candles', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const asset = (req.query.asset as string) || ws.poService.getActiveAsset();
      const tf = Number(req.query.timeframe) || ws.poService.getTimeframe();
      let candles = ws.marketDataStore.getCandles(asset, tf);
      if (candles.length === 0 && ws.marketDataStore.getActiveAsset() === asset) {
        candles = ws.marketDataStore.getAllCandles();
      }
      if (candles.length === 0) {
        candles = ws.candleBuilder.getCandles(asset, tf);
      }
      if (candles.length === 0 && HistoricalCandleService.isOtcAsset(asset)) {
        candles = ws.otcCandleStore.getAllCandles(asset, tf);
      }

      if (candles.length < 25) {
        if (HistoricalCandleService.isOtcAsset(asset)) {
          ws.poService.requestHistoricalCandles(asset, tf);
          const otcCandles = ws.otcCandleStore.getAllCandles(asset, tf);
          if (otcCandles.length > 0) {
            candles = otcCandles;
          }
        } else {
          await ws.marketDataStore.initHistoricalData(asset, tf);
          candles = ws.marketDataStore.getCandles(asset, tf);
          if (candles.length === 0) {
            candles = ws.marketDataStore.getAllCandles();
          }
        }
      }

      res.json(candles || []);
    } catch (err: any) {
      console.error('[API] /api/candles error:', err);
      res.json([]);
    }
  });

  app.get('/api/indicators', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const asset = (req.query.asset as string) || ws.poService.getActiveAsset();
      const tf = Number(req.query.timeframe) || ws.poService.getTimeframe();
      const indicators = ws.strategyEngine.calculateIndicators(asset, tf);
      const diagnostics = ws.marketDataStore.getDiagnostics();
      res.json({
        indicators,
        diagnostics,
      });
    } catch (err: any) {
      console.error('[API] /api/indicators error:', err);
      res.status(500).json({ error: err?.message || 'Indicator error' });
    }
  });

  app.get('/api/signals', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const asset = ws.poService.getActiveAsset();
      const timeframe = ws.poService.getTimeframe();
      const activeSignal = ws.strategyEngine.getActiveSignal(asset, timeframe, ws.getUpstreamGate());

      res.json({
        activeSignal,
        history: ws.strategyEngine.getSignalHistory(),
        performance: ws.strategyEngine.getPerformanceMetrics(),
      });
    } catch (err: any) {
      console.error('[API] /api/signals error:', err);
      res.status(200).json({
        activeSignal: null,
        history: ws.strategyEngine.getSignalHistory(),
        performance: ws.strategyEngine.getPerformanceMetrics(),
        error: err?.message || 'Signal generation error',
      });
    }
  });

  app.get('/api/history', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      res.json({
        history: ws.strategyEngine.getSignalHistory(),
        performance: ws.strategyEngine.getPerformanceMetrics(),
      });
    } catch (err: any) {
      console.error('[API] /api/history error:', err);
      res.json({ history: [], performance: ws.strategyEngine.getPerformanceMetrics() });
    }
  });

  app.post('/api/history/clear', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const result = ws.strategyEngine.clearSignalHistory();
      res.json({
        ...result,
        history: [],
        performance: ws.strategyEngine.getPerformanceMetrics(),
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Failed to clear signal history' });
    }
  });

  app.get('/api/performance', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      res.json(ws.strategyEngine.getPerformanceMetrics());
    } catch (err: any) {
      console.error('[API] /api/performance error:', err);
      res.json({ totalSignals: 0, winRate: 0, profitFactor: 0 });
    }
  });

  const getClosedCandlesForPython = (ws: UserWorkspace, asset: string, timeframe: number) => {
    const storeClosed = ws.marketDataStore.getClosedCandlesFor(asset, timeframe) || [];
    if (storeClosed.length > 0) return storeClosed.filter((c) => c.isClosed !== false);
    const builderClosed = ws.candleBuilder.getClosedCandles(asset, timeframe) || [];
    if (builderClosed.length > 0) return builderClosed.filter((c) => c.isClosed !== false);
    return (ws.marketDataStore.getCandles(asset, timeframe) || []).filter((c) => c.isClosed !== false);
  };

  const getHtfClosedCandlesForPython = (ws: UserWorkspace, asset: string, timeframe: number) => {
    const htfTf =
      timeframe === 5 ? 60 :
      timeframe === 15 ? 60 :
      timeframe === 30 ? 300 :
      timeframe === 60 ? 300 :
      timeframe === 300 ? 900 :
      timeframe === 900 ? 3600 :
      timeframe === 1800 ? 14400 :
      timeframe === 3600 ? 14400 :
      timeframe === 14400 ? 86400 : undefined;
    if (!htfTf) return { htfCandles: undefined, htfTimeframe: undefined };
    const htfCandles = ws.marketDataStore.getClosedCandlesFor(asset, htfTf) || [];
    if (htfCandles.length >= 55) {
      return { htfCandles, htfTimeframe: htfTf };
    }
    return { htfCandles: undefined, htfTimeframe: undefined };
  };

  app.get('/api/strategies', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const asset = ws.poService.getActiveAsset();
      const timeframe = ws.poService.getTimeframe();
      const closedCandles = getClosedCandlesForPython(ws, asset, timeframe);
      const { htfCandles, htfTimeframe } = getHtfClosedCandlesForPython(ws, asset, timeframe);
      const latestClosedTs = closedCandles.length > 0 ? closedCandles[closedCandles.length - 1].time : 0;

      let pyResult = ws.strategyEngine.getPythonStrategyResult(asset, timeframe);
      if (!pyResult || (latestClosedTs > 0 && pyResult.candleTimestamp !== latestClosedTs)) {
        const evalRes = await pythonStrategyBridge.analyzeCandles({
          asset,
          timeframe,
          candles: closedCandles,
          htfCandles,
          htfTimeframe,
          checkFreshness: false,
          stripTrailingUnclosed: false,
        });
        pyResult = evalRes.result;
        ws.strategyEngine.updatePythonStrategyResult(asset, timeframe, pyResult);
      }

      const signal = ws.strategyEngine.generateSignal(asset, timeframe, ws.getUpstreamGate());
      res.json({
        settings: ws.strategyEngine.getSettings(),
        strategies: signal.strategies || [],
        pythonStrategies: pyResult ? [pyResult] : [],
        pythonEngineStatus: pythonStrategyBridge.getStatus(),
        turtleData: signal.turtleData || null,
        ptjData: signal.ptjData || null,
      });
    } catch (err: any) {
      console.error('[API] /api/strategies error:', err);
      res.json({
        settings: ws.strategyEngine.getSettings(),
        strategies: [],
        pythonStrategies: [],
        pythonEngineStatus: pythonStrategyBridge.getStatus(),
        turtleData: null,
        ptjData: null,
      });
    }
  });

  app.get('/api/turtle/state', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const asset = String(req.query?.asset || ws.poService.getActiveAsset());
    const timeframe = Number(req.query?.timeframe || ws.poService.getTimeframe());
    const signal = ws.strategyEngine.generateSignal(asset, timeframe, ws.getUpstreamGate());
    res.json({
      success: true,
      settings: ws.strategyEngine.getSettings().turtlePro,
      turtleData: signal.turtleData || null,
      signal,
    });
  });

  app.post('/api/turtle/settings', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const incoming = req.body?.turtlePro || req.body || {};
      const currentTurtle = ws.strategyEngine.getSettings().turtlePro || {};
      ws.strategyEngine.updateSettings({
        turtlePro: {
          ...currentTurtle,
          ...incoming,
        },
      });
      const asset = ws.poService.getActiveAsset();
      const timeframe = ws.poService.getTimeframe();
      const signal = ws.strategyEngine.generateSignal(asset, timeframe, ws.getUpstreamGate());
      const indicators = ws.strategyEngine.calculateIndicators(asset, timeframe);
      const performance = ws.strategyEngine.getPerformanceMetrics();

      ws.broadcastSSE('analysis', {
        isAnalyzing: ws.strategyEngine.isAnalyzing(),
        activeAsset: asset,
        timeframe,
        signal,
        indicators,
        performance,
      });

      res.json({
        success: true,
        settings: ws.strategyEngine.getSettings().turtlePro,
        turtleData: signal.turtleData || null,
        signal,
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Error updating Turtle Pro settings',
      });
    }
  });

  app.get('/api/ptj/state', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const asset = String(req.query?.asset || ws.poService.getActiveAsset());
    const timeframe = Number(req.query?.timeframe || ws.poService.getTimeframe());
    const signal = ws.strategyEngine.generateSignal(asset, timeframe, ws.getUpstreamGate());
    res.json({
      success: true,
      settings: ws.strategyEngine.getSettings().ptjPro,
      ptjData: signal.ptjData || null,
      signal,
    });
  });

  app.post('/api/ptj/settings', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const incoming = req.body?.ptjPro || req.body || {};
      const currentPtj = ws.strategyEngine.getSettings().ptjPro || {};
      ws.strategyEngine.updateSettings({
        ptjPro: {
          ...currentPtj,
          ...incoming,
        },
      });
      const asset = ws.poService.getActiveAsset();
      const timeframe = ws.poService.getTimeframe();
      const signal = ws.strategyEngine.generateSignal(asset, timeframe, ws.getUpstreamGate());
      const indicators = ws.strategyEngine.calculateIndicators(asset, timeframe);
      const performance = ws.strategyEngine.getPerformanceMetrics();

      ws.broadcastSSE('analysis', {
        isAnalyzing: ws.strategyEngine.isAnalyzing(),
        activeAsset: asset,
        timeframe,
        signal,
        indicators,
        performance,
      });

      res.json({
        success: true,
        settings: ws.strategyEngine.getSettings().ptjPro,
        ptjData: signal.ptjData || null,
        signal,
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Error updating PTJ PRO settings',
      });
    }
  });

  app.get('/api/strategies/trend-following-pro/status', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const asset = ws.poService.getActiveAsset();
    const timeframe = ws.poService.getTimeframe();
    res.json({
      success: true,
      engineStatus: pythonStrategyBridge.getStatus(),
      cachedResult: ws.strategyEngine.getPythonStrategyResult(asset, timeframe) || null,
      stage1LiveAutotradingBlocked: true,
    });
  });

  app.post('/api/strategies/trend-following-pro/analyze', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const asset = String(req.body?.asset || ws.poService.getActiveAsset());
      const timeframe = Number(req.body?.timeframe || ws.poService.getTimeframe() || 300);
      const candles = Array.isArray(req.body?.candles) && req.body.candles.length > 0
        ? req.body.candles
        : getClosedCandlesForPython(ws, asset, timeframe);
      const { htfCandles, htfTimeframe } = getHtfClosedCandlesForPython(ws, asset, timeframe);

      const evalRes = await pythonStrategyBridge.analyzeCandles({
        asset,
        timeframe,
        candles,
        htfCandles: Array.isArray(req.body?.htfCandles) ? req.body.htfCandles : htfCandles,
        htfTimeframe: req.body?.htfTimeframe ? Number(req.body.htfTimeframe) : htfTimeframe,
        checkFreshness: Boolean(req.body?.checkFreshness),
        stripTrailingUnclosed: Boolean(req.body?.stripTrailingUnclosed),
      });

      ws.strategyEngine.updatePythonStrategyResult(asset, timeframe, evalRes.result);
      res.json({
        success: evalRes.ok,
        strategy: evalRes.result,
        raw: evalRes.raw || null,
        error: evalRes.error || null,
        engineStatus: pythonStrategyBridge.getStatus(),
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Python strategy analyze error',
        engineStatus: pythonStrategyBridge.getStatus(),
      });
    }
  });

  app.post('/api/strategies/trend-following-pro/backtest', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const targetAsset = String(req.body?.asset || ws.poService.getActiveAsset());
      const targetTf = Number(req.body?.timeframe || ws.poService.getTimeframe() || 300);
      const candles = Array.isArray(req.body?.candles) && req.body.candles.length > 0
        ? req.body.candles
        : getClosedCandlesForPython(ws, targetAsset, targetTf);
      const { htfCandles, htfTimeframe } = getHtfClosedCandlesForPython(ws, targetAsset, targetTf);

      const btRes = await pythonStrategyBridge.backtestAsync({
        asset: targetAsset,
        timeframe: targetTf,
        candles,
        stake: req.body?.stake ? Number(req.body.stake) : 10,
        payoutRatio: req.body?.payoutRatio ? Number(req.body.payoutRatio) : 0.88,
        htfCandles,
        htfTimeframe,
      });

      if (!btRes.ok) {
        return res.status(500).json({ success: false, error: btRes.error || 'Python backtest error' });
      }
      res.json({ success: true, engine: 'python', report: btRes.report });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Python backtest error' });
    }
  });

  app.post('/api/strategy/settings', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const settings = req.body;
    if (settings) {
      ws.strategyEngine.updateSettings(settings);
    }
    const asset = ws.poService.getActiveAsset();
    const timeframe = ws.poService.getTimeframe();
    const signal = ws.strategyEngine.generateSignal(asset, timeframe, ws.getUpstreamGate());
    res.json({
      success: true,
      settings: ws.strategyEngine.getSettings(),
      signal,
    });
  });

  app.post('/api/strategy/threshold', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const threshold = Number(req.body.threshold ?? req.body.selectedThreshold);
      if (isNaN(threshold) || threshold < 50 || threshold > 100) {
        return res.status(400).json({ error: 'Threshold must be a number between 50 and 100' });
      }
      ws.strategyEngine.updateSettings({
        selectedThreshold: threshold,
        global: {
          ...ws.strategyEngine.getSettings().global,
          selectedThreshold: threshold,
          minimumSignalConfidence: threshold,
        },
      });
      const asset = ws.poService.getActiveAsset();
      const timeframe = ws.poService.getTimeframe();
      const signal = ws.strategyEngine.generateSignal(asset, timeframe, ws.getUpstreamGate());
      res.json({
        success: true,
        selectedThreshold: threshold,
        settings: ws.strategyEngine.getSettings(),
        signal,
      });
    } catch (err: any) {
      console.error('[API] /api/strategy/threshold error:', err);
      res.status(500).json({ error: err?.message || 'Error updating threshold' });
    }
  });

  app.post('/api/strategy/select', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const { strategy } = req.body;
    ws.strategyEngine.updateSettings({ strategy, selectedStrategy: strategy });
    const asset = ws.poService.getActiveAsset();
    const timeframe = ws.poService.getTimeframe();

    let pyResult = ws.strategyEngine.getPythonStrategyResult(asset, timeframe);
    let hasClosedForPy = false;
    if (isTrendFollowingProStrategy(strategy)) {
      const closedCandles = getClosedCandlesForPython(ws, asset, timeframe);
      const { htfCandles, htfTimeframe } = getHtfClosedCandlesForPython(ws, asset, timeframe);
      const evalRes = await pythonStrategyBridge.analyzeCandles({
        asset,
        timeframe,
        candles: closedCandles,
        htfCandles,
        htfTimeframe,
        checkFreshness: false,
        stripTrailingUnclosed: false,
      });
      pyResult = evalRes.result;
      ws.strategyEngine.updatePythonStrategyResult(asset, timeframe, pyResult);
      hasClosedForPy = closedCandles.length >= 210 && evalRes.ok;
    }

    const signal = ws.strategyEngine.generateSignal(asset, timeframe, ws.getUpstreamGate(), hasClosedForPy);
    res.json({
      success: true,
      strategy,
      settings: ws.strategyEngine.getSettings(),
      signal,
      pythonStrategies: pyResult ? [pyResult] : [],
      pythonEngineStatus: pythonStrategyBridge.getStatus(),
    });
  });

  // START REAL-TIME ANALYSIS ENGINE
  app.post('/api/analysis/start', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const { asset, timeframe, strategy, enabledStrategies } = req.body;

    if (asset) {
      ws.poService.subscribeAsset(asset, timeframe ? Number(timeframe) : undefined);
    }
    if (strategy) {
      ws.strategyEngine.updateSettings({ strategy, selectedStrategy: strategy });
    }
    if (enabledStrategies) {
      ws.strategyEngine.updateSettings({ enabledStrategies });
    }

    ws.strategyEngine.startAnalysis();

    const activeAsset = ws.poService.getActiveAsset();
    const currentTf = ws.poService.getTimeframe();
    const signal = ws.strategyEngine.generateSignal(activeAsset, currentTf, ws.getUpstreamGate());
    const indicators = ws.strategyEngine.calculateIndicators(activeAsset, currentTf);
    const performance = ws.strategyEngine.getPerformanceMetrics();

    ws.broadcastSSE('analysis', {
      isAnalyzing: true,
      activeAsset,
      timeframe: currentTf,
      signal,
      indicators,
    });

    res.json({
      success: true,
      isAnalyzing: true,
      activeAsset,
      timeframe: currentTf,
      signal,
      indicators,
      performance,
    });
  });

  // STOP REAL-TIME ANALYSIS ENGINE
  app.post('/api/analysis/stop', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    ws.strategyEngine.stopAnalysis();

    const activeAsset = ws.poService.getActiveAsset();
    const currentTf = ws.poService.getTimeframe();
    const signal = ws.strategyEngine.generateSignal(activeAsset, currentTf, ws.getUpstreamGate());
    const indicators = ws.strategyEngine.calculateIndicators(activeAsset, currentTf);

    ws.broadcastSSE('analysis', {
      isAnalyzing: false,
      activeAsset,
      timeframe: currentTf,
      signal,
      indicators,
    });

    res.json({
      success: true,
      isAnalyzing: false,
      signal,
    });
  });

  app.get('/api/analysis/status', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    res.json({
      isAnalyzing: ws.strategyEngine.isAnalyzing(),
      stateMachineState: ws.strategyEngine.getStateMachineState(),
      latestSnapshot: ws.strategyEngine.getLatestCandleSnapshot(),
      activeAsset: ws.poService.getActiveAsset(),
      timeframe: ws.poService.getTimeframe(),
      strategySettings: ws.strategyEngine.getSettings(),
    });
  });

  app.get('/api/analysis/snapshots', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    res.json({
      stateMachineState: ws.strategyEngine.getStateMachineState(),
      latestSnapshot: ws.strategyEngine.getLatestCandleSnapshot(),
      snapshots: ws.strategyEngine.getRecentCandleSnapshots(),
    });
  });

  app.post('/api/analysis/evaluate-dataset', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const { candles, asset, timeframe } = req.body;
      const targetAsset = asset || ws.poService.getActiveAsset();
      const targetTf = Number(timeframe) || ws.poService.getTimeframe();
      const dataset =
        candles && Array.isArray(candles) && candles.length > 0
          ? candles
          : ws.marketDataStore.getClosedCandles().length > 0
          ? ws.marketDataStore.getClosedCandles()
          : ws.candleBuilder.getClosedCandles(targetAsset, targetTf);

      const result = ws.strategyEngine.evaluateCandleDataset(dataset, targetAsset, targetTf);
      res.json({
        success: true,
        asset: targetAsset,
        timeframe: targetTf,
        ...result,
      });
    } catch (err: any) {
      console.error('[API] /api/analysis/evaluate-dataset error:', err);
      res.status(500).json({ error: err?.message || 'Dataset evaluation failed' });
    }
  });

  app.post('/api/subscribe', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const { asset, timeframe } = req.body;
    if (asset) {
      ws.strategyEngine.resetActiveSignal();
      ws.poService.subscribeAsset(asset, timeframe);
      ws.sbaaEngine.setAsset(asset);
      if (!ws.autoTraderEngine.getStatus().isRunning) {
        ws.autoTraderEngine.setAsset(asset);
      }
      ws.marketDataStore.switchAsset(asset, timeframe ? Number(timeframe) : 60).then(() => {
        const closed = ws.marketDataStore.getClosedCandles();
        if (closed.length > 0) {
          ws.candleBuilder.loadHistoricalCandles(asset, timeframe ? Number(timeframe) : 60, closed);
        }
      });
    }
    res.json({ success: true, activeAsset: asset, timeframe });
  });

  app.post('/api/timeframe', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const rawTf = Number(req.body.timeframe);
      const VALID_TIMEFRAMES = [5, 15, 30, 60, 120, 180, 300, 900, 1800, 3600];
      const targetTf = VALID_TIMEFRAMES.includes(rawTf) ? rawTf : rawTf || 60;
      const activeAsset = ws.poService.getActiveAsset();
      const tfLabel =
        targetTf >= 3600
          ? `${Math.round(targetTf / 3600)}H`
          : targetTf >= 60
          ? `${Math.round(targetTf / 60)}M`
          : `${targetTf}s`;

      ws.strategyEngine.resetActiveSignal();
      ws.poService.setTimeframe(targetTf);
      ws.poService.subscribeAsset(activeAsset, targetTf);
      ws.autoTraderEngine.setTimeframe(targetTf);
      ws.sbaaEngine.setTimeframe(targetTf);

      await ws.marketDataStore.switchAsset(activeAsset, targetTf);

      const closed = ws.marketDataStore.getClosedCandles();
      if (closed.length > 0) {
        ws.candleBuilder.loadHistoricalCandles(activeAsset, targetTf, closed);
      }

      ws.broadcastSSE('timeframe_synced', {
        asset: activeAsset,
        timeframe: targetTf,
        timeframeLabel: tfLabel,
      });

      res.json({
        success: true,
        asset: activeAsset,
        timeframe: targetTf,
        timeframeLabel: tfLabel,
        candleCount: closed.length,
      });
    } catch (err: any) {
      console.error('[API] /api/timeframe error:', err);
      res.status(500).json({ success: false, error: err?.message || 'Failed to sync timeframe' });
    }
  });

  app.post('/api/settings', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws, firebaseIdToken } = resolved;

    let { endpoint, sessionToken, uid, settings } = req.body;

    if (typeof endpoint === 'object' && endpoint !== null) {
      sessionToken = endpoint.sessionToken || sessionToken;
      uid = endpoint.accountUid || endpoint.uid || uid;
      endpoint = endpoint.endpoint;
    }

    if (settings && typeof settings === 'object') {
      ws.strategyEngine.updateSettings(settings);
    }

    const requestedMode: 'REAL' = 'REAL';
    ws.marketDataStore.setAccountMode(requestedMode, ws.poService.getSessionGeneration());

    const safeEndpoint =
      typeof endpoint === 'string' && !endpoint.toLowerCase().includes('demo-api')
        ? endpoint
        : undefined;

    if (typeof sessionToken === 'string' && sessionToken.trim().length > 0) {
      const connResult = await userSsdConnectionService.connectUserSsd({
        userId: ws.userId,
        userEmail: ws.userEmail,
        sessionToken: sessionToken.trim(),
        endpoint: safeEndpoint,
        uid,
        isDemo: false,
        mode: 'REAL',
        timeoutMs: 12000,
        firebaseIdToken,
      });
      if (!connResult.success) {
        return res.status(400).json({
          success: false,
          error: connResult.error || 'فشل الاتصال والمصادقة مع Pocket Option.',
          strategySettings: ws.strategyEngine.getSettings(),
          diagnostics: connResult.diagnostics || ws.getDiagnosticsWithSimulation(),
        });
      }
    } else if (safeEndpoint) {
      ws.poService.updateConfig(safeEndpoint, undefined, false, uid);
    }

    res.json({
      success: true,
      strategySettings: ws.strategyEngine.getSettings(),
      diagnostics: ws.getDiagnosticsWithSimulation(),
    });
  });

  app.post('/api/strategies/toggle', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const { strategyId, enabled } = req.body;
    if (strategyId) {
      const updateObj: any = {};
      updateObj[strategyId] = { enabled: Boolean(enabled) };
      ws.strategyEngine.updateSettings(updateObj);
    }
    res.json({ success: true, settings: ws.strategyEngine.getSettings() });
  });

  app.post('/api/account/connect', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res, { skipRestore: true });
    if (!resolved) return;
    const { ws, firebaseIdToken } = resolved;

    try {
      const { endpoint, sessionToken, session, uid, attemptId, timeoutMs, isDemo, mode } = req.body || {};
      const effectiveSession =
        typeof sessionToken === 'string' && sessionToken.trim()
          ? sessionToken.trim()
          : typeof session === 'string' && session.trim()
          ? session.trim()
          : '';

      if (!effectiveSession) {
        res.status(400).json({
          success: false,
          ok: false,
          error: NO_SSD_MESSAGE,
          errorCode: 'SSD_NOT_LINKED',
        });
        return;
      }

      const result = await userSsdConnectionService.connectUserSsd({
        userId: ws.userId,
        userEmail: ws.userEmail,
        sessionToken: effectiveSession,
        endpoint: typeof endpoint === 'string' ? endpoint : undefined,
        uid,
        isDemo: typeof isDemo === 'boolean' ? isDemo : undefined,
        mode: mode === 'DEMO' || mode === 'REAL' ? mode : undefined,
        attemptId,
        timeoutMs: timeoutMs ? Number(timeoutMs) : 15000,
        firebaseIdToken,
      });

      if (result.success) {
        res.json(result);
      } else {
        res.status(200).json({
          success: false,
          ok: false,
          state: result.state || 'CONNECTION_ERROR',
          error: result.error || 'Connection failed',
          errorCode: result.errorCode || 'UNKNOWN_ERROR',
          connection: result.connection,
          diagnostics: result.diagnostics || ws.getDiagnosticsWithSimulation(),
          generation: result.generation,
        });
      }
    } catch (err: any) {
      console.error('[API] /api/account/connect error:', err);
      res.status(200).json({
        success: false,
        ok: false,
        error: err?.message || 'Internal connection error',
        errorCode: 'UNKNOWN_ERROR',
        diagnostics: ws.getDiagnosticsWithSimulation(),
      });
    }
  });

  app.post('/api/account/switch-mode', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const targetMode: 'REAL' = 'REAL';
    ws.poService.switchAccountMode(targetMode);
    ws.marketDataStore.setAccountMode(targetMode, ws.poService.getSessionGeneration());
    res.json({
      success: true,
      mode: targetMode,
      diagnostics: ws.getDiagnosticsWithSimulation(),
    });
  });

  app.post('/api/account/balance/refresh', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res, { skipRestore: true });
    if (!resolved) return;
    const { ws, firebaseIdToken } = resolved;

    const balRes = await userSsdConnectionService.fetchUserBalance(ws.userId, {
      userEmail: ws.userEmail,
      firebaseIdToken,
    });
    if (!balRes.ok) {
      return res.status(balRes.statusCode).json({
        success: false,
        ok: false,
        errorCode: balRes.errorCode,
        error: balRes.error,
        balance: null,
        diagnostics: balRes.diagnostics || ws.getDiagnosticsWithSimulation(),
      });
    }
    res.json({
      success: true,
      ok: true,
      balance: balRes.balance,
      accountType: balRes.accountType || 'REAL',
      connection: balRes.connection,
      message: 'Verified live balance updated',
      diagnostics: ws.getDiagnosticsWithSimulation(),
    });
  });

  app.post('/api/account/disconnect', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res, { skipRestore: true });
    if (!resolved) return;
    const { ws, firebaseIdToken } = resolved;

    const result = await userSsdConnectionService.disconnectUserSsd(ws.userId, {
      deleteRecord: Boolean(req.body?.deleteRecord),
      firebaseIdToken,
    });
    res.json({
      success: true,
      message: 'Account session disconnected and cleared',
      connection: result.connection,
      diagnostics: ws.getDiagnosticsWithSimulation(),
    });
  });

  app.post('/api/reconnect', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    ws.poService.reconnectExplicit();
    res.json({
      success: true,
      message: 'Reconnection evaluation initiated',
      diagnostics: ws.getDiagnosticsWithSimulation(),
    });
  });

  // Isolated Per-User Live Order Routes
  app.get('/api/orders', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const orders = ws.getSimulatedOrders();
      res.json({
        success: true,
        activeDeals: orders.activeDeals,
        history: orders.history,
        total: orders.total,
        accountType: ws.poService.getAccountMode(),
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Error fetching orders' });
    }
  });

  app.post('/api/orders', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const { symbol, asset, amount, action, side, time, duration, strategyName, reasons, confluenceScore } = req.body;
      const targetAsset = asset || symbol || ws.poService.getActiveAsset();
      const rawAction = String(action || side || 'call').toLowerCase();
      const targetAction: 'call' | 'put' =
        rawAction === 'sell' || rawAction === 'put' || rawAction === 'down' ? 'put' : 'call';
      const targetTime = Number(time || duration) || ws.poService.getTimeframe() || 60;

      const result = await ws.poService.openDeal({
        asset: targetAsset,
        amount: Number(amount),
        action: targetAction,
        time: targetTime,
        strategyName: strategyName || 'توافق الاستراتيجيات (Confluence Matrix)',
        reasons: Array.isArray(reasons) ? reasons : [],
        confluenceScore: typeof confluenceScore === 'number' ? confluenceScore : 0,
      });

      if (result.success) {
        res.json({
          success: true,
          deal: result.deal,
          message: 'تم فتح الصفقة بنجاح',
          requestId: result.requestId,
          accountType: ws.poService.getAccountMode(),
        });
      } else {
        res.status(400).json({
          success: false,
          errorCode: result.errorCode,
          error: result.error || 'فشل فتح الصفقة',
          requestId: result.requestId,
        });
      }
    } catch (err: any) {
      console.error('[API] /api/orders trade execution error:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'فشل تنفيذ الصفقة بسبب خطأ في الخادم',
      });
    }
  });

  // ==================== STEALTH AUTO-TRADER REST & CONTROL API (ISOLATED PER USER) ====================
  app.get('/api/autotrader/status', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      res.json({ success: true, ...ws.autoTraderEngine.getStatus() });
    } catch (err: any) {
      console.error('[API] /api/autotrader/status error:', err);
      res.status(500).json({ success: false, error: err?.message || 'Status error' });
    }
  });

  app.post('/api/autotrader/start', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    if (!ws.poService.isConnected() || !ws.poService.isAuthVerified()) {
      return res.status(400).json({
        success: false,
        errorCode: 'SSD_NOT_LINKED',
        error: NO_SSD_MESSAGE,
        message: NO_SSD_MESSAGE,
        status: ws.autoTraderEngine.getStatus(),
      });
    }

    const config = { ...req.body, isDemo: false };
    if (isTrendFollowingProStrategy(config.strategyId)) {
      const stage1Msg = 'المرحلة 1: استراتيجية TREND FOLLOWING PRO مخصصة لتحليل الإشارات والاختبار التاريخي فقط ويُمنع تفعيل التداول التلقائي بالمال الحقيقي عليها حالياً.';
      return res.status(403).json({
        success: false,
        stage1Blocked: true,
        error: stage1Msg,
        message: stage1Msg,
        status: ws.autoTraderEngine.getStatus(),
      });
    }

    const result = ws.autoTraderEngine.start(config);
    const activeCfg = ws.autoTraderEngine.getStatus().config;
    const syncAsset = activeCfg.asset || ws.poService.getActiveAsset();
    const syncTf = Number(activeCfg.timeframe) || ws.poService.getTimeframe();
    if (syncAsset && syncTf && (syncAsset !== ws.poService.getActiveAsset() || syncTf !== ws.poService.getTimeframe())) {
      ws.poService.setTimeframe(syncTf);
      ws.poService.subscribeAsset(syncAsset, syncTf);
      ws.sbaaEngine.setAsset(syncAsset);
      ws.sbaaEngine.setTimeframe(syncTf);
      ws.marketDataStore.switchAsset(syncAsset, syncTf).catch(() => {});
    }
    res.json({ ...result, status: ws.autoTraderEngine.getStatus() });
  });

  app.post('/api/autotrader/stop', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const result = ws.autoTraderEngine.stop();
    res.json({ ...result, status: ws.autoTraderEngine.getStatus() });
  });

  app.post('/api/autotrader/emergency-stop', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const result = ws.autoTraderEngine.emergencyStop();
    res.json({ ...result, status: ws.autoTraderEngine.getStatus() });
  });

  app.post('/api/autotrader/clear-emergency', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const result = ws.autoTraderEngine.clearEmergencyStop();
    res.json({ ...result, status: ws.autoTraderEngine.getStatus() });
  });

  app.post('/api/autotrader/test-connection', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const testResult = ws.autoTraderEngine.testConnection();
    res.json({ success: testResult.ok, ...testResult });
  });

  app.post('/api/autotrader/save-settings', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const result = ws.autoTraderEngine.saveSettings({ ...req.body, isDemo: false });
    const activeCfg = ws.autoTraderEngine.getStatus().config;
    const syncAsset = activeCfg.asset || ws.poService.getActiveAsset();
    const syncTf = Number(activeCfg.timeframe) || ws.poService.getTimeframe();
    if (syncAsset && syncTf && (syncAsset !== ws.poService.getActiveAsset() || syncTf !== ws.poService.getTimeframe())) {
      ws.poService.setTimeframe(syncTf);
      ws.poService.subscribeAsset(syncAsset, syncTf);
      ws.sbaaEngine.setAsset(syncAsset);
      ws.sbaaEngine.setTimeframe(syncTf);
      ws.marketDataStore.switchAsset(syncAsset, syncTf).catch(() => {});
    }
    res.json({ ...result, status: ws.autoTraderEngine.getStatus() });
  });

  app.post('/api/autotrader/reset-pnl', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const result = ws.autoTraderEngine.resetPnL();
    res.json({ ...result, status: ws.autoTraderEngine.getStatus() });
  });

  app.post('/api/autotrader/clear-trades', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const result = ws.autoTraderEngine.clearTradeList();
    res.json({ ...result, status: ws.autoTraderEngine.getStatus() });
  });

  app.post('/api/autotrader/clear-logs', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    const result = ws.autoTraderEngine.clearLogs();
    res.json({ ...result, status: ws.autoTraderEngine.getStatus() });
  });

  app.post('/api/autotrader/backtest', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const { strategyId, asset, timeframe, stake, payoutRatio } = req.body;
      const targetAsset = asset || ws.poService.getActiveAsset();
      const targetTf = Number(timeframe) || ws.poService.getTimeframe();

      let candles = ws.marketDataStore.getCandles(targetAsset, targetTf);
      if (candles.length === 0 && ws.marketDataStore.getActiveAsset() === targetAsset) {
        candles = ws.marketDataStore.getAllCandles();
      }
      if (candles.length === 0) {
        candles = ws.candleBuilder.getCandles(targetAsset, targetTf);
      }

      if (isTrendFollowingProStrategy(strategyId)) {
        const closedOnly = candles.filter((c) => c.isClosed !== false);
        const { htfCandles, htfTimeframe } = getHtfClosedCandlesForPython(ws, targetAsset, targetTf);
        const btRes = await pythonStrategyBridge.backtestAsync({
          asset: targetAsset,
          timeframe: targetTf,
          candles: closedOnly,
          stake: stake ? Number(stake) : 10,
          payoutRatio: payoutRatio ? Number(payoutRatio) : 0.88,
          htfCandles,
          htfTimeframe,
        });
        if (!btRes.ok) {
          return res.status(500).json({
            success: false,
            error: btRes.error || 'فشل تشغيل محرك الاختبار التاريخي في Python.',
          });
        }
        return res.json({ success: true, engine: 'python', report: btRes.report });
      }

      const report = ws.autoTraderEngine.runBacktest(
        strategyId || 'confluence',
        candles,
        stake ? Number(stake) : 10,
        payoutRatio ? Number(payoutRatio) : 0.88
      );

      res.json({ success: true, report });
    } catch (err: any) {
      console.error('[API] /api/autotrader/backtest error:', err);
      res.status(500).json({ success: false, error: err?.message || 'Backtest error' });
    }
  });

  app.get('/api/positions', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    res.json(ws.getSimulatedOrders().activeDeals);
  });

  // ==============================================================
  // SBAA STRATEGY ENGINE API (ISOLATED PER USER)
  // ==============================================================
  app.get('/api/sbaa/status', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      res.json(ws.sbaaEngine.getStatus());
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Error fetching SBAA status' });
    }
  });

  app.get('/api/sbaa/logs', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const limit = Number(req.query.limit) || 100;
      res.json(ws.sbaaEngine.getDetectionLogs(limit));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Error fetching SBAA logs' });
    }
  });

  app.post('/api/sbaa/config', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      ws.sbaaEngine.updateConfig(req.body);
      res.json({ success: true, status: ws.sbaaEngine.getStatus() });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message });
    }
  });

  app.post('/api/sbaa/toggle', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const { autoDemoExecution, enabled } = req.body;
      const update: any = {};
      if (autoDemoExecution !== undefined) update.autoDemoExecution = Boolean(autoDemoExecution);
      if (enabled !== undefined) update.enabled = Boolean(enabled);
      ws.sbaaEngine.updateConfig(update);
      res.json({ success: true, status: ws.sbaaEngine.getStatus() });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message });
    }
  });

  app.post('/api/sbaa/reset-stats', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      ws.sbaaEngine.resetStats();
      res.json({ success: true, status: ws.sbaaEngine.getStatus() });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message });
    }
  });

  app.post('/api/sbaa/clear-logs', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      ws.sbaaEngine.clearLogs();
      res.json({ success: true, logs: [] });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message });
    }
  });

  app.post('/api/sbaa/analyze', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const { asset, timeframe, candles } = req.body;
      const targetAsset = asset || ws.poService.getActiveAsset();
      const targetTf = Number(timeframe) || ws.poService.getTimeframe();
      const result = ws.sbaaEngine.evaluateMarket(targetAsset, targetTf, candles);
      res.json({ success: true, result, status: ws.sbaaEngine.getStatus() });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'SBAA analysis failed' });
    }
  });

  app.get('/api/sbaa/audit/status', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const targetAsset = typeof req.query.asset === 'string' && req.query.asset.trim()
        ? req.query.asset.trim()
        : ws.poService.getActiveAsset();
      const targetTf = Number(req.query.timeframe) || ws.poService.getTimeframe() || 60;
      const report = SbaaAuditService.getStatusReport(
        ws.marketDataStore,
        ws.candleBuilder,
        ws.sbaaEngine,
        targetAsset,
        targetTf
      );
      res.json({ success: true, ...report });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'SBAA audit status failed' });
    }
  });

  app.post('/api/sbaa/audit/run-tests', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const targetAsset = typeof req.body?.asset === 'string' && req.body.asset.trim()
        ? req.body.asset.trim()
        : ws.poService.getActiveAsset();
      const targetTf = Number(req.body?.timeframe) || ws.poService.getTimeframe() || 60;
      const results = SbaaAuditService.runSelfTests(
        ws.marketDataStore,
        ws.candleBuilder,
        targetAsset,
        targetTf
      );
      res.json({ success: true, ...results });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'SBAA self-tests failed' });
    }
  });

  app.post('/api/sbaa/audit/backtest', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const targetAsset = typeof req.body?.asset === 'string' && req.body.asset.trim()
        ? req.body.asset.trim()
        : ws.poService.getActiveAsset();
      const targetTf = Number(req.body?.timeframe) || ws.poService.getTimeframe() || 60;
      const stepLimit = typeof req.body?.stepLimit === 'number' ? req.body.stepLimit : undefined;
      const faultInjection = req.body?.faultInjection || 'none';
      const result = SbaaAuditService.runEducationalBacktest(ws.marketDataStore, ws.candleBuilder, {
        asset: targetAsset,
        timeframe: targetTf,
        stepLimit,
        faultInjection,
      });
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'SBAA educational backtest failed' });
    }
  });

  app.get('/api/sbaa/quant-selection', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;
    const userId = ws.userId;

    try {
      const targetAsset =
        typeof req.query.asset === 'string' && req.query.asset.trim()
          ? req.query.asset.trim()
          : ws.poService.getActiveAsset();
      const targetTf = Number(req.query.timeframe) || ws.poService.getTimeframe() || 60;
      const includePython = req.query.includePython === '1' || req.query.includePython === 'true';
      const useFixture = req.query.useFixture === '1' || req.query.useFixture === 'true';

      const storeClosed = ws.marketDataStore.getClosedCandlesFor(targetAsset, targetTf);
      const cbClosed = ws.candleBuilder.getClosedCandles(targetAsset, targetTf);
      let candles = storeClosed.length > 0 ? storeClosed : cbClosed;
      let dataOrigin: 'LIVE_BROKER_STORE' | 'CANDLE_BUILDER' | 'HISTORICAL_FIXTURE' | 'EMPTY' =
        storeClosed.length > 0 ? 'LIVE_BROKER_STORE' : cbClosed.length > 0 ? 'CANDLE_BUILDER' : 'EMPTY';
      let dataOriginLabel =
        storeClosed.length > 0
          ? `Pocket Option Live Feed (${targetAsset})`
          : cbClosed.length > 0
          ? `CandleBuilder Buffer (${targetAsset})`
          : `No live closed candles yet (${targetAsset})`;

      if (candles.length < 120 && useFixture) {
        try {
          const fixturePath = path.resolve(process.cwd(), 'tests', 'fixtures', 'eurusd_otc_5s_fixture.json');
          const parsed = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
          if (Array.isArray(parsed?.candles) && parsed.candles.length > 0) {
            candles = parsed.candles;
            dataOrigin = 'HISTORICAL_FIXTURE';
            dataOriginLabel = 'Verified Historical Fixture (tests/fixtures/eurusd_otc_5s_fixture.json)';
          }
        } catch {}
      }

      const report = ws.sbaaEngine.getQuantSelectionReport(targetAsset, targetTf, candles, {
        includePythonTrendPro: includePython,
        persistLog: false,
      });
      const logs = QuantStrategySelector.getDecisionLogs(userId, 20);

      res.json({
        success: true,
        dataOrigin,
        dataOriginLabel,
        report,
        logs,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Quant strategy selection check failed' });
    }
  });

  app.post('/api/sbaa/quant-selection/evaluate', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;
    const userId = ws.userId;

    try {
      const targetAsset =
        typeof req.body?.asset === 'string' && req.body.asset.trim()
          ? req.body.asset.trim()
          : ws.poService.getActiveAsset();
      const targetTf = Number(req.body?.timeframe) || ws.poService.getTimeframe() || 60;
      const includePythonTrendPro = Boolean(req.body?.includePythonTrendPro ?? true);
      const minCandles = typeof req.body?.minCandles === 'number' ? req.body.minCandles : undefined;
      const useFixture = Boolean(req.body?.useFixture);

      let candles = Array.isArray(req.body?.candles) ? req.body.candles : null;
      let dataOrigin = candles ? 'REQUEST_PAYLOAD' : 'EMPTY';
      let dataOriginLabel = candles ? `Custom Payload (${candles.length} bars)` : `No live closed candles yet (${targetAsset})`;

      if (!candles) {
        const storeClosed = ws.marketDataStore.getClosedCandlesFor(targetAsset, targetTf);
        const cbClosed = ws.candleBuilder.getClosedCandles(targetAsset, targetTf);
        if (storeClosed.length > 0) {
          candles = storeClosed;
          dataOrigin = 'LIVE_BROKER_STORE';
          dataOriginLabel = `Pocket Option Live Feed (${targetAsset})`;
        } else if (cbClosed.length > 0) {
          candles = cbClosed;
          dataOrigin = 'CANDLE_BUILDER';
          dataOriginLabel = `CandleBuilder Buffer (${targetAsset})`;
        } else if (useFixture) {
          const fixturePath = path.resolve(process.cwd(), 'tests', 'fixtures', 'eurusd_otc_5s_fixture.json');
          const parsed = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
          candles = Array.isArray(parsed?.candles) ? parsed.candles : [];
          dataOrigin = 'HISTORICAL_FIXTURE';
          dataOriginLabel = 'Verified Historical Fixture (tests/fixtures/eurusd_otc_5s_fixture.json)';
        } else {
          candles = [];
        }
      }

      const report = ws.sbaaEngine.getQuantSelectionReport(targetAsset, targetTf, candles, {
        includePythonTrendPro,
        persistLog: true,
        minCandles,
      });
      const logs = QuantStrategySelector.getDecisionLogs(userId, 20);

      res.json({
        success: true,
        dataOrigin,
        dataOriginLabel,
        report,
        logs,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Quant selection evaluation failed' });
    }
  });

  app.get('/api/sbaa/quant-selection/logs', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;
    const userId = ws.userId;

    try {
      const limit = Math.min(120, Math.max(1, Number(req.query.limit) || 30));
      const logs = QuantStrategySelector.getDecisionLogs(userId, limit);
      res.json({ success: true, logs });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Failed to read quant decision logs' });
    }
  });

  // ==================== SBAA BOOKMAP PRO (GLOBAL FOREX ONLY, PER-USER ISOLATED) ====================
  app.get('/api/bookmap/state', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const activeOnly = req.query.activeOnly === '1' || req.query.activeOnly === 'true';
      if (activeOnly) {
        const liveState = await ws.bookmapService.getActiveLiveState();
        res.json(liveState);
        return;
      }
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const state = await ws.bookmapService.getState(force);
      res.json(state);
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Bookmap state failed' });
    }
  });

  app.post('/api/bookmap/subscribe', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const { activePair, monitoredPairs, timeframe, externalL2Enabled } = req.body || {};
      const patch: Record<string, any> = {};
      if (typeof activePair === 'string' && activePair.trim()) {
        if (activePair.toLowerCase().includes('otc')) {
          return res.status(400).json({
            success: false,
            error: 'Bookmap strictly excludes OTC pairs. Select a Global Forex pair.',
          });
        }
        patch.activePair = activePair.trim();
      }
      if (Array.isArray(monitoredPairs)) {
        patch.monitoredPairs = monitoredPairs;
      }
      if (timeframe !== undefined) {
        patch.timeframe = Number(timeframe);
      }
      if (typeof externalL2Enabled === 'boolean') {
        patch.externalL2Enabled = externalL2Enabled;
      }
      ws.bookmapService.saveSettings(patch);
      const state = await ws.bookmapService.getState(true);
      res.json(state);
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Bookmap subscribe failed' });
    }
  });

  app.post('/api/bookmap/refresh', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const state = await ws.bookmapService.getState(true);
      res.json(state);
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Bookmap refresh failed' });
    }
  });

  app.post('/api/bookmap/settings', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const updated = ws.bookmapService.saveSettings(req.body || {});
      res.json({ success: true, settings: updated });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Failed to save Bookmap settings' });
    }
  });

  app.get('/api/bookmap/autotrader-check', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const asset = String(req.query.asset || ws.bookmapService.getSettings().activePair || 'EURUSD');
      const tf = Number(req.query.timeframe || ws.bookmapService.getSettings().timeframe || 60);
      const evalRes = await ws.bookmapService.evaluateForAutoTrader(asset, tf);
      res.json({ success: true, asset, timeframe: tf, evaluation: evalRes });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Bookmap auto-trader check failed' });
    }
  });

  app.get('/api/bookmap/audit', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    try {
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const report = await ws.bookmapService.getAuditReport(force);
      res.json(report);
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Bookmap audit report failed' });
    }
  });

  // Public Market Scanner (read-only spot/market feed, zero user credentials/balance)
  app.get('/api/scanner', async (_req: Request, res: Response) => {
    try {
      const scannerData = await publicFeed.sabaaService.getRealScannerData({
        poService: publicFeed.poService,
        marketDataStore: publicFeed.marketDataStore,
        candleBuilder: publicFeed.candleBuilder,
        strategyEngine: publicFeed.strategyEngine,
        historicalService: publicFeed.scannerHistoricalService,
      });
      res.json(scannerData);
    } catch (err: any) {
      console.error('[API] /api/scanner error:', err);
      res.json([]);
    }
  });

  // Public System Telemetry (unshadowed by /api/admin auth router)
  app.get('/api/telemetry/health', (_req: Request, res: Response) => {
    res.json(publicFeed.sabaaService.getHealthTelemetry(workspaceManager.getTotalSseClientCount(), process.memoryUsage()));
  });

  app.get('/api/telemetry/logs', (_req: Request, res: Response) => {
    res.json(publicFeed.sabaaService.getAuditLogs());
  });

  // Direct APK distribution and in-app update endpoints
  app.get(['/download', '/download/index.html'], (_req: Request, res: Response) => {
    const downloadPage = path.join(process.cwd(), 'public', 'download', 'index.html');
    if (fs.existsSync(downloadPage)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.sendFile(downloadPage);
    }
    res.send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>SABAA QUANT - Download</title></head><body style="background:#020617;color:white;text-align:center;padding:50px;font-family:sans-serif;"><h1>SABAA QUANT</h1><p>Android App</p><p><a href="/download/SABAA-AI.apk" style="background:#10b981;color:white;padding:15px 30px;border-radius:10px;text-decoration:none;font-weight:bold;display:inline-block;">Download APK</a></p></body></html>`);
  });

  const serveApkFile = (req: Request, res: Response, targetFilename?: string) => {
    const requested = targetFilename || req.params.filename || 'SABAA-AI.apk';
    const downloadFilename = requested.endsWith('.apk') ? requested : `${requested}.apk`;

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadFilename}"`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=3600, no-transform');

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }

    const externalUrl = process.env.APK_DOWNLOAD_URL || process.env.EXTERNAL_APK_URL;

    const candidates = [
      path.join(process.cwd(), 'public', 'download', requested),
      path.join(process.cwd(), 'public', 'download', 'SABAA-AI.apk'),
      path.join(process.cwd(), 'public', 'app', requested),
      path.join(process.cwd(), 'public', 'app', 'SABAA-AI.apk'),
      path.join(process.cwd(), 'public', 'app', 'Sabaa-AI-Solution-v1.0.0-release.apk'),
      path.join(process.cwd(), 'public', 'app', 'app-release.apk'),
      path.join(process.cwd(), 'android', 'app', 'src', 'main', 'assets', 'public', 'download', requested),
      path.join(process.cwd(), 'android', 'app', 'src', 'main', 'assets', 'public', 'download', 'SABAA-AI.apk'),
      path.join(process.cwd(), 'android', 'app', 'src', 'main', 'assets', 'public', 'app', requested),
      path.join(process.cwd(), 'android', 'app', 'src', 'main', 'assets', 'public', 'app', 'Sabaa-AI-Solution-v1.0.0-release.apk'),
      path.join(process.cwd(), 'android', 'app', 'src', 'main', 'assets', 'public', 'app', 'app-release.apk'),
      path.join(process.cwd(), 'android', 'app', 'build', 'outputs', 'apk', 'release', requested),
      path.join(process.cwd(), 'android', 'app', 'build', 'outputs', 'apk', 'release', 'Sabaa-AI-Solution-v1.0.0-release.apk'),
      path.join(process.cwd(), 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'),
    ];

    for (const filePath of candidates) {
      if (fs.existsSync(filePath)) {
        const stats = fs.statSync(filePath);
        if (stats.size > 0) {
          res.setHeader('Content-Length', stats.size.toString());

          if (req.method === 'HEAD') {
            return res.status(200).end();
          }
          return res.status(200).sendFile(filePath);
        }
      }
    }

    if (externalUrl) {
      return res.redirect(302, externalUrl);
    }

    return res.redirect(302, '/download');
  };

  app.all('/download/SABAA-AI.apk', (req: Request, res: Response) => {
    serveApkFile(req, res, 'SABAA-AI.apk');
  });

  app.all(['/download/:filename'], (req: Request, res: Response) => {
    serveApkFile(req, res, req.params.filename || 'SABAA-AI.apk');
  });

  app.all(['/app/:filename'], (req: Request, res: Response) => {
    const filename = req.params.filename;
    if (filename === 'version.json') {
      const versionFile = path.join(process.cwd(), 'public', 'app', 'version.json');
      if (fs.existsSync(versionFile)) {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.sendFile(versionFile);
      }
      return res.json({
        versionName: '1.0.0',
        versionCode: 1,
        apkUrl: '/download/SABAA-AI.apk',
        mandatory: false,
        releaseNotes: 'الإصدار الرسمي لتطبيق SABAA QUANT لمنصة أندرويد',
      });
    }
    serveApkFile(req, res, filename);
  });

  app.get('/app/version.json', (_req: Request, res: Response) => {
    const versionFile = path.join(process.cwd(), 'public', 'app', 'version.json');
    if (fs.existsSync(versionFile)) {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.sendFile(versionFile);
    }
    res.json({
      versionName: '1.0.0',
      versionCode: 1,
      apkUrl: '/download/SABAA-AI.apk',
      mandatory: false,
      releaseNotes: 'الإصدار الرسمي لتطبيق SABAA QUANT لمنصة أندرويد',
    });
  });

  // Server-Sent Events Live Stream (strictly isolated per authenticated user workspace)
  app.get('/api/live', async (req: Request, res: Response) => {
    const resolved = await resolveUserWorkspace(req, res);
    if (!resolved) return;
    const { ws } = resolved;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    ws.sseClients.push(res);

    const asset = ws.poService.getActiveAsset();
    const timeframe = ws.poService.getTimeframe();
    let candles = ws.marketDataStore.getCandles(asset, timeframe);
    if (candles.length === 0 && ws.marketDataStore.getActiveAsset() === asset) {
      candles = ws.marketDataStore.getAllCandles();
    }
    if (candles.length === 0) {
      candles = ws.candleBuilder.getCandles(asset, timeframe);
    }
    const signal = ws.strategyEngine.generateSignal(asset, timeframe, ws.getUpstreamGate());
    const indicators = ws.strategyEngine.calculateIndicators(asset, timeframe);
    const performance = ws.strategyEngine.getPerformanceMetrics();

    res.write(
      `event: init\ndata: ${JSON.stringify({
        diagnostics: { ...ws.getDiagnosticsWithSimulation(), ...ws.marketDataStore.getDiagnostics() },
        candles,
        signal,
        indicators,
        performance,
        positions: ws.sabaaService.getPositions(),
        orders: ws.getSimulatedOrders().activeDeals,
        strategySettings: ws.strategyEngine.getSettings(),
        activeAsset: asset,
        timeframe,
      })}\n\n`
    );

    req.on('close', () => {
      const idx = ws.sseClients.indexOf(res);
      if (idx !== -1) ws.sseClients.splice(idx, 1);
    });
  });

  // Ensure any API middleware error (e.g. malformed JSON body) returns clean JSON instead of HTML
  app.use('/api', (err: any, _req: Request, res: Response, _next: any) => {
    const status = typeof err?.status === 'number' ? err.status : 500;
    res.status(status).json({
      success: false,
      error: err?.message || 'Internal server error',
    });
  });

  // Vite middleware for development vs static build in production
  if (options?.enableVite !== false) {
    if (process.env.NODE_ENV !== 'production') {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.join(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  return app;
}

async function startServer() {
  const PORT = 3000;
  const app = await createServerApp({ enableVite: true });
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pocket Option Signal Engine server running on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.DISABLE_SERVER_LISTEN !== '1') {
  startServer();
}
