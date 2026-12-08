import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Header } from './components/Header';
import { NavigationTabs } from './components/NavigationTabs';
import { AssetSelector } from './components/AssetSelector';
import { CandlestickChart } from './components/CandlestickChart';
import { SignalPanel } from './components/SignalPanel';
import { SignalHistoryTable } from './components/SignalHistoryTable';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { SettingsModal } from './components/SettingsModal';
import { AppUpdateDialog } from './components/AppUpdateDialog';
import { AndroidInstallModal } from './components/AndroidInstallModal';
import { MobileInstallBanner } from './components/MobileInstallBanner';
import { appUpdateService, AppVersionInfo } from './services/AppUpdateService';
import { useAndroidLifecycle } from './hooks/useAndroidLifecycle';
import { MarketRegimeCard } from './components/MarketRegimeCard';
import { StrategyScoreTable } from './components/StrategyScoreTable';
import { PerformancePanel } from './components/PerformancePanel';
import { StrategiesConfigPanel } from './components/StrategiesConfigPanel';
import { StrategiesView } from './components/StrategiesView';
import { MarketBrowser } from './components/MarketBrowser';
import { SignalDetailModal } from './components/SignalDetailModal';
import { LandingPage } from './components/LandingPage';
import { RiskManagementView } from './components/RiskManagementView';
import { MarketScannerView } from './components/MarketScannerView';
import { AdminPanel } from './components/AdminPanel';
import { AutoTraderView } from './components/AutoTraderView';
import { SbaaStrategyView } from './components/SbaaStrategyView';
import { SbaaAuditDashboard } from './components/SbaaAuditDashboard';
import { BookmapView } from './components/BookmapView';
import { IndicatorsView } from './components/IndicatorsView';
import { usePersistentSignal } from './hooks/usePersistentSignal';
import { LoginPage } from './components/LoginPage';
import { ActivationScreen } from './components/ActivationScreen';
import { AdminLoginModal } from './components/admin/AdminLoginModal';
import { AdminChangePasswordModal } from './components/admin/AdminChangePasswordModal';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { KeyGenerationRoomModal } from './components/admin/KeyGenerationRoomModal';
import { TelegramSettingsModal } from './components/TelegramSettingsModal';
import { UserApiKeySection } from './components/UserApiKeySection';
import { useAuth } from './hooks/useAuth';
import { authStore } from './services/AuthStore';
import { safeStorage } from './lib/safeStorage';
import { authFetch } from './lib/installAuthenticatedFetch';
import {
  auth,
  saveUserConnectionConfig,
  getUserConnectionConfig,
  saveUserSsdConnectionToFirestore,
  saveTradeOrderToFirestore,
} from './lib/firebase';
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { tradeHistoryStorage } from './services/TradeHistoryStorage';

import {
  AssetInfo,
  Candle,
  DiagnosticsInfo,
  Signal,
  StrategyName,
  StrategySettings,
  ViewTab,
  IndicatorMetrics,
  PerformanceMetrics,
  Position,
  TradeOrder,
  MarketTick,
  VolatilityAlertState,
  buildCandleId,
  TurtleTradingProConfig,
  PtjProConfig,
} from './types';
import { DEFAULT_TURTLE_CONFIG } from './utils/turtleProEngine';
import { DEFAULT_PTJ_CONFIG } from './utils/ptjProEngine';
import { candleStore } from './services/CandleStore';
import { accountStore } from './services/AccountStore';
import { pocketOptionConnectionService } from './services/PocketOptionConnectionService';
import { pocketOptionSessionStore, PocketOptionSessionSnapshot } from './services/PocketOptionSessionStore';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cpu,
  Eye,
  Key,
  Radio,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  User,
  TrendingUp,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { useLanguage } from './i18n/LanguageContext';

// Local candle persistence helpers backed by authoritative candleStore
const loadStoredCandles = (asset: string, timeframe: number): Candle[] => {
  return candleStore.getCandles(asset, timeframe);
};

const saveStoredCandles = (asset: string, timeframe: number, candles: Candle[]) => {
  if (Array.isArray(candles) && candles.length > 0) {
    candleStore.upsertCandles(candles, false);
  }
};

const mergeCandles = (existingList: Candle[], incomingList: Candle[]): Candle[] => {
  if (!incomingList || incomingList.length === 0) return existingList;
  return candleStore.upsertCandles(incomingList, false);
};

export default function App() {
  const [activeTab, setActiveTab] = useState<ViewTab>('landing');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsInfo | null>(null);
  const [assets, setAssets] = useState<AssetInfo[]>([]);
  const [selectedAsset, setSelectedAsset] = useState<string>('EURUSD_otc');
  const [selectedTimeframe, setSelectedTimeframe] = useState<number>(60);
  const [selectedStrategy, setSelectedStrategy] = useState<StrategyName>('confluence');

  const selectedAssetRef = useRef(selectedAsset);
  selectedAssetRef.current = selectedAsset;

  const selectedTimeframeRef = useRef(selectedTimeframe);
  selectedTimeframeRef.current = selectedTimeframe;

  const [strategySettings, setStrategySettings] = useState<StrategySettings>({
    strategy: 'confluence',
    rsiPeriod: 14,
    rsiOverbought: 70,
    rsiOversold: 30,
    emaFastPeriod: 9,
    emaSlowPeriod: 21,
    bollingerPeriod: 20,
    bollingerStdDev: 2,
    confluenceThreshold: 3,
    minConfirmations: 3,
    minNetScore: 2.0,
    allowCounterTrend: false,
    minPayout: 70,
    turtlePro: DEFAULT_TURTLE_CONFIG,
    ptjPro: DEFAULT_PTJ_CONFIG,
  });

  const authInfo = useAuth();
  const {
    authState,
    activation,
    user: authUser,
    sessionToken,
    deviceToken,
    isInitializingAuth,
    firebaseUser: storeFirebaseUser,
    signInWithGoogle: storeSignInGoogle,
    logOut: storeLogOut,
    checkActivationStatus,
  } = authInfo;

  // Administrator State (Strictly in-memory per explicit password entry; never auto-restored)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [isAdminLoginOpen, setIsAdminLoginOpen] = useState(false);
  const [isAdminChangePasswordOpen, setIsAdminChangePasswordOpen] = useState(false);
  const [isAdminDashboardOpen, setIsAdminDashboardOpen] = useState(false);
  const [isKeyRoomOpen, setIsKeyRoomOpen] = useState(false);
  const [keyRoomBypassGate, setKeyRoomBypassGate] = useState(false);
  const [isTelegramModalOpen, setIsTelegramModalOpen] = useState(false);

  // Clear any legacy stored admin session keys on mount so entry always requires password
  useEffect(() => {
    safeStorage.removeSessionItem('sabaa_admin_token');
    safeStorage.removeSessionItem('sabaa_keyroom_unlocked');
  }, []);

  const lastLicenseVerifyRef = useRef<number>(0);

  // Periodic & window-focus license verification while terminal is active
  useEffect(() => {
    if (authState !== 'ACTIVE') {
      setIsSettingsOpen(false);
      setSelectedModalSignal(null);
      setIsTelegramModalOpen(false);
      setConfiguredSession('');
      setConfiguredUid(null);
      return;
    }
    const verifyLicense = (force = false) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const now = Date.now();
      if (!force && now - lastLicenseVerifyRef.current < 15000) {
        return;
      }
      lastLicenseVerifyRef.current = now;
      void checkActivationStatus();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        verifyLicense(false);
      }
    };
    const handleFocus = () => {
      verifyLicense(false);
    };
    const interval = setInterval(() => verifyLicense(true), 30000);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [authState, checkActivationStatus]);

  const [candles, setCandles] = useState<Candle[]>(() => loadStoredCandles('EURUSD_otc', 60));
  const signalStorageKey = authUser?.uid
    ? `pocket_option_persisted_active_signal_${authUser.uid}`
    : 'pocket_option_persisted_active_signal_guest';
  const [activeSignal, setActiveSignal] = usePersistentSignal(null, {
    storageKey: signalStorageKey,
  });
  const [signalHistory, setSignalHistory] = useState<Signal[]>([]);
  const [currentPrice, setCurrentPrice] = useState<number | null>(null);
  const [latestTick, setLatestTick] = useState<MarketTick | null>(null);
  const [indicators, setIndicators] = useState<IndicatorMetrics | null>(null);
  const [performance, setPerformance] = useState<PerformanceMetrics | null>(null);

  const prevAuthUidRef = useRef<string | null>(authUser?.uid || null);
  useEffect(() => {
    const currentUid = authUser?.uid || null;
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem('pocket_option_persisted_active_signal');
      } catch {}
    }
    if (authState === 'ACTIVE' && currentUid) {
      tradeHistoryStorage.setActiveUser(currentUid);
    } else {
      tradeHistoryStorage.setActiveUser(null);
    }
    if (prevAuthUidRef.current !== currentUid || authState !== 'ACTIVE') {
      prevAuthUidRef.current = currentUid;
      setDiagnostics(null);
      setAssets([]);
      setSignalHistory([]);
      setIndicators(null);
      setPerformance(null);
      setLatestTick(null);
      setBacktestOverlayTrades(null);
      setBacktestOverlayActive(false);
      setConfiguredSession('');
      setConfiguredUid(null);
      if (authState !== 'ACTIVE') {
        pocketOptionConnectionService.clearDiagnostics();
        pocketOptionSessionStore.disconnect();
        accountStore.resetConnection('DISCONNECTED');
      }
    }
  }, [authUser?.uid, authState]);

  const [selectedModalSignal, setSelectedModalSignal] = useState<Signal | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [configuredSession, setConfiguredSession] = useState<string>(() => pocketOptionSessionStore.getState().cachedSessionToken || '');
  const [configuredIsDemo, setConfiguredIsDemo] = useState<boolean>(false);
  const [configuredUid, setConfiguredUid] = useState<string | number | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const firebaseUserRef = useRef<FirebaseUser | null>(firebaseUser);
  firebaseUserRef.current = firebaseUser;
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(true);
  const { t, tTerm, isRTL } = useLanguage();

  // Backtest Historical Chart Overlay State
  const [backtestOverlayTrades, setBacktestOverlayTrades] = useState<any[] | null>(null);
  const [backtestOverlayActive, setBacktestOverlayActive] = useState<boolean>(false);

  // Authoritative Pocket Option Session Store Subscription
  const [poSession, setPoSession] = useState<PocketOptionSessionSnapshot>(() => pocketOptionSessionStore.getState());

  useEffect(() => {
    const unsub = pocketOptionSessionStore.subscribe((snap) => {
      setPoSession(snap);
      if (snap.diagnostics) {
        setDiagnostics(snap.diagnostics);
      }
      if (snap.cachedSessionToken && !configuredSession) {
        setConfiguredSession(snap.cachedSessionToken);
      } else if (!snap.cachedSessionToken && snap.connectionState === 'PO_CONNECTION_DISCONNECTED' && configuredSession) {
        setConfiguredSession('');
        setConfiguredUid(null);
      }
    });
    return unsub;
  }, [configuredSession]);

  const [signalToast, setSignalToast] = useState<{
    id: string;
    asset: string;
    timeframe: string;
    type: 'UP' | 'DOWN';
    confidence: number;
    timestamp: number;
  } | null>(null);
  const lastNotifiedSignalId = useRef<string | null>(null);

  // Android & Direct In-App Install States
  const [updateInfo, setUpdateInfo] = useState<AppVersionInfo | null>(null);
  const [isUpdateDialogOpen, setIsUpdateDialogOpen] = useState<boolean>(false);
  const [isAndroidInstallOpen, setIsAndroidInstallOpen] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const search = window.location.search || '';
      return search.includes('install=true') || search.includes('install=open');
    }
    return false;
  });

  // Native Android System UI & Hardware Back Button Handling
  useAndroidLifecycle({
    onBackPress: () => {
      if (isAndroidInstallOpen) {
        setIsAndroidInstallOpen(false);
        return true;
      }
      if (isUpdateDialogOpen && !updateInfo?.mandatory) {
        setIsUpdateDialogOpen(false);
        return true;
      }
      if (selectedModalSignal) {
        setSelectedModalSignal(null);
        return true;
      }
      if (isSettingsOpen) {
        setIsSettingsOpen(false);
        return true;
      }
      if (activeTab !== 'dashboard') {
        setActiveTab('dashboard');
        return true;
      }
      return false;
    },
  });

  // Automated In-App Update Checker on Startup
  useEffect(() => {
    const unsub = appUpdateService.onUpdateAvailable((info) => {
      setUpdateInfo(info);
      setIsUpdateDialogOpen(true);
    });

    appUpdateService.checkForUpdates().catch(console.warn);

    return () => {
      unsub();
    };
  }, []);

  // Monitor active signal for in-app alert notification
  useEffect(() => {
    if (
      activeSignal &&
      (activeSignal.type === 'UP' || activeSignal.type === 'DOWN') &&
      activeSignal.id !== lastNotifiedSignalId.current
    ) {
      lastNotifiedSignalId.current = activeSignal.id;

      const tfStr = activeSignal.timeframe < 60 ? `${activeSignal.timeframe}s` : `${Math.round(activeSignal.timeframe / 60)}m`;
      setSignalToast({
        id: activeSignal.id,
        asset: (activeSignal.asset || selectedAsset || 'EURUSD').toUpperCase().replace('_OTC', ''),
        timeframe: tfStr,
        type: activeSignal.type,
        confidence: activeSignal.confidence ?? Math.round(activeSignal.strength * 100),
        timestamp: Date.now(),
      });
      const timer = setTimeout(() => {
        setSignalToast((prev) => (prev?.id === activeSignal.id ? null : prev));
      }, 9000);
      return () => clearTimeout(timer);
    }
  }, [activeSignal, selectedAsset]);

  const sseRef = useRef<EventSource | null>(null);

  // 0. Firebase Authentication Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        try {
          const savedConfig = await getUserConnectionConfig(user.uid);
          if (savedConfig && savedConfig.endpoint) {
            setConfiguredIsDemo(false);
          }
          // Sync persistent trade records from Firestore (Problem 4 Requirement)
          await tradeHistoryStorage.loadFromFirestore(user.uid);
        } catch (err) {
          console.warn('Could not load user data from Firestore:', err);
        }
      } else {
        setConfiguredSession('');
        setConfiguredUid(null);
        pocketOptionConnectionService.clearDiagnostics();
        pocketOptionSessionStore.disconnect();
        accountStore.resetConnection('DISCONNECTED');
      }
    });
    return () => unsubscribe();
  }, []);

  // 1. Initial Status Fetch (also restores user's isolated SSD metadata from /api/ssd/connection)
  const fetchStatus = useCallback(async () => {
    try {
      const [statusRes, ssdRes] = await Promise.all([
        authFetch('/api/status'),
        authFetch('/api/ssd/connection').catch(() => null),
      ]);

      if (ssdRes && ssdRes.ok && ssdRes.headers.get('content-type')?.includes('application/json')) {
        const ssdData = await ssdRes.json().catch(() => null);
        const numericUid = ssdData?.diagnostics?.authDiagnostic?.uid;
        if (numericUid && /^\d+$/.test(String(numericUid)) && !configuredUid) {
          setConfiguredUid(String(numericUid));
        }
        if (ssdData?.diagnostics) {
          setDiagnostics(ssdData.diagnostics);
          pocketOptionSessionStore.updateFromDiagnostics(ssdData.diagnostics);
          accountStore.updateFromDiagnostics(ssdData.diagnostics);
        }
      }

      if (
        statusRes.ok &&
        statusRes.headers.get('content-type')?.includes('application/json')
      ) {
        const data = await statusRes.json();
        if (data.diagnostics) {
          setDiagnostics(data.diagnostics);
          pocketOptionSessionStore.updateFromDiagnostics(data.diagnostics);
          accountStore.updateFromDiagnostics(data.diagnostics);
        }
        if (data.activeAsset && !selectedAsset) setSelectedAsset(data.activeAsset);
        if (data.timeframe && !selectedTimeframe) setSelectedTimeframe(data.timeframe);
        if (data.isAnalyzing !== undefined) {
          setIsAnalyzing(data.isAnalyzing);
        }
        if (data.strategySettings) {
          setStrategySettings(data.strategySettings);
          if (data.strategySettings.strategy) {
            setSelectedStrategy(data.strategySettings.strategy);
          }
        }
        if (data.activeSignal) {
          setActiveSignal(data.activeSignal);
          if (data.activeSignal.indicators) {
            setIndicators(data.activeSignal.indicators);
          }
        }
        if (data.performance) {
          setPerformance(data.performance);
        }
      }
    } catch (err) {
      console.warn('Status fetch retry in progress:', err);
    }
  }, [selectedAsset, selectedTimeframe, configuredUid]);

  // START Real-Time Analysis Engine (Bug 108)
  const handleStartAnalysis = useCallback(async () => {
    try {
      setIsAnalyzing(true);
      const res = await authFetch('/api/analysis/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset: selectedAsset,
          timeframe: selectedTimeframe,
          strategy: selectedStrategy,
        }),
      });
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (data.signal) setActiveSignal(data.signal);
        if (data.indicators) setIndicators(data.indicators);
        if (data.performance) setPerformance(data.performance);
      }
    } catch (err) {
      console.warn('Notice starting analysis engine:', err);
    }
  }, [selectedAsset, selectedTimeframe, selectedStrategy]);

  // STOP Real-Time Analysis Engine (Bug 108)
  const handleStopAnalysis = useCallback(async () => {
    try {
      setIsAnalyzing(false);
      const res = await authFetch('/api/analysis/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (data.signal) setActiveSignal(data.signal);
      }
    } catch (err) {
      console.warn('Notice stopping analysis engine:', err);
    }
  }, []);

  // 2. Fetch Assets Catalog
  const fetchAssets = useCallback(async () => {
    try {
      const res = await authFetch('/api/assets');
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (Array.isArray(data)) setAssets(data);
      }
    } catch (err) {
      console.warn('Assets catalog fetch standby:', err);
    }
  }, []);

  // 3. Fetch Candles
  const fetchCandles = useCallback(async (asset: string, tf: number) => {
    try {
      const res = await authFetch(`/api/candles?asset=${encodeURIComponent(asset)}&timeframe=${tf}`);
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          const stampedData = data.map((c: Candle) => ({ ...c, asset, timeframe: tf }));
          candleStore.upsertCandles(stampedData);
          const all = candleStore.getCandles(asset, tf);
          setCandles(all);
          if (all.length > 0) {
            setCurrentPrice(all[all.length - 1].close);
          }
        }
      }
    } catch (err) {
      console.warn('Candle fetch standby:', err);
    }
  }, []);

  // 4. Fetch Signals & History
  const fetchSignals = useCallback(async () => {
    try {
      const res = await authFetch('/api/signals');
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (data.activeSignal) {
          setActiveSignal(data.activeSignal);
          if (data.activeSignal.indicators) {
            setIndicators(data.activeSignal.indicators);
          }
        }
        if (data.history) setSignalHistory(data.history);
        if (data.performance) setPerformance(data.performance);
      }
    } catch (err) {
      console.warn('Signal update standby:', err);
    }
  }, []);

  // 5. Initial Lifecycle Mount (Only run terminal polling once license is ACTIVE)
  useEffect(() => {
    if (authState !== 'ACTIVE') return;

    fetchStatus();
    fetchAssets();
    fetchSignals();

    // Polling fallback only when SSE is not actively open and tab is visible
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (sseRef.current && sseRef.current.readyState === EventSource.OPEN) return;
      fetchStatus();
      fetchSignals();
    }, 15000);

    return () => clearInterval(interval);
  }, [authState, fetchStatus, fetchAssets, fetchSignals]);

  // 5b. Fetch candles specifically on asset / timeframe change (only query server when ACTIVE)
  useEffect(() => {
    candleStore.loadFromPersistence(selectedAsset, selectedTimeframe).then((stored) => {
      if (stored.length > 0) {
        setCandles(stored);
        setCurrentPrice(stored[stored.length - 1].close);
      } else {
        setCandles([]);
      }
    });

    if (authState === 'ACTIVE') {
      fetchCandles(selectedAsset, selectedTimeframe);
    }
  }, [authState, selectedAsset, selectedTimeframe, fetchCandles]);

  // 6. SSE Real-Time Stream (Active authenticated user sessions only)
  useEffect(() => {
    if (sseRef.current) {
      sseRef.current.close();
      sseRef.current = null;
    }

    if (authState !== 'ACTIVE' || !sessionToken) {
      return;
    }

    const sseParams = new URLSearchParams({ sessionToken });
    if (deviceToken) {
      sseParams.set('deviceToken', deviceToken);
    }
    const sse = new EventSource(`/api/live?${sseParams.toString()}`);
    sseRef.current = sse;

    sse.addEventListener('init', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        const currentAsset = selectedAssetRef.current;
        const currentTf = selectedTimeframeRef.current;
        if (data.diagnostics) {
          setDiagnostics(data.diagnostics);
          pocketOptionSessionStore.updateFromDiagnostics(data.diagnostics);
        }
        if (Array.isArray(data.candles) && data.candles.length > 0) {
          const initAsset = data.activeAsset || currentAsset;
          const initTf = data.timeframe || currentTf;
          if (initAsset.toLowerCase() === currentAsset.toLowerCase() && Number(initTf) === Number(currentTf)) {
            const stampedData = data.candles.map((c: Candle) => ({ ...c, asset: currentAsset, timeframe: currentTf }));
            candleStore.upsertCandles(stampedData);
            const all = candleStore.getCandles(currentAsset, currentTf);
            setCandles(all);
            if (all.length > 0) {
              setCurrentPrice(all[all.length - 1].close);
            }
          }
        }
        if (data.signal) {
          setActiveSignal(data.signal);
          if (data.signal.indicators) setIndicators(data.signal.indicators);
        }
      } catch (err) {
        console.error('SSE init error:', err);
      }
    });

    sse.addEventListener('candles_loaded', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        const currentAsset = selectedAssetRef.current;
        const currentTf = selectedTimeframeRef.current;
        if (data.asset && data.asset.toLowerCase() !== currentAsset.toLowerCase()) return;
        if (data.timeframe && Number(data.timeframe) !== Number(currentTf)) return;
        if (Array.isArray(data.candles) && data.candles.length > 0) {
          const stampedData = data.candles.map((c: Candle) => ({ ...c, asset: currentAsset, timeframe: currentTf }));
          candleStore.upsertCandles(stampedData);
          const all = candleStore.getCandles(currentAsset, currentTf);
          setCandles(all);
          if (all.length > 0) {
            setCurrentPrice(all[all.length - 1].close);
          }
        }
      } catch (err) {
        console.error('SSE candles_loaded error:', err);
      }
    });

    sse.addEventListener('assets', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        if (Array.isArray(data) && data.length > 0) {
          setAssets(data);
        }
      } catch (err) {
        console.error('SSE assets error:', err);
      }
    });

    sse.addEventListener('candle_closed', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        const currentAsset = selectedAssetRef.current;
        const currentTf = selectedTimeframeRef.current;
        if (data.candle && typeof data.candle.time === 'number') {
          if (data.candle.asset && data.candle.asset.toLowerCase() !== currentAsset.toLowerCase()) return;
          const closedCandle = { ...data.candle, asset: currentAsset, timeframe: currentTf, isClosed: true };
          candleStore.upsertCandle(closedCandle);
          setCandles(candleStore.getCandles(currentAsset, currentTf));
        }
        if (data.signal) setActiveSignal(data.signal);
        if (data.indicators) setIndicators(data.indicators);
        if (data.performance) setPerformance(data.performance);
      } catch (err) {
        console.error('SSE candle_closed error:', err);
      }
    });

    sse.addEventListener('tick', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        if (data.tick) {
          const currentAsset = selectedAssetRef.current;
          const currentTf = selectedTimeframeRef.current;
          const tick = data.tick;

          if (tick.asset && tick.asset.toLowerCase() !== currentAsset.toLowerCase()) {
            return;
          }

          setCurrentPrice(tick.price);
          setLatestTick(tick);

          // Update forming candle or finalize previous in candleStore
          candleStore.ingestTick(tick, currentTf);

          // If server sent authoritative bulk candles, merge without overwriting
          if (Array.isArray(data.candles) && data.candles.length > 0) {
            const stampedData = data.candles.map((c: Candle) => ({ ...c, asset: currentAsset, timeframe: currentTf }));
            candleStore.upsertCandles(stampedData, false);
          }

          const currentCandles = candleStore.getCandles(currentAsset, currentTf);
          setCandles(currentCandles);
        }
        if (data.signal) {
          setActiveSignal(data.signal);
          if (data.signal.indicators) setIndicators(data.signal.indicators);
          if (data.signal.type !== 'WAIT') {
            setSignalHistory((prev) => {
              const exists = prev.some((s) => s.id === data.signal.id);
              if (!exists) return [data.signal, ...prev.slice(0, 49)];
              return prev;
            });
          }
        }
        setDiagnostics((prev) =>
          prev
            ? {
                ...prev,
                freshnessSeconds: data.freshness,
                isStale: data.isStale,
                ticksCount: prev.ticksCount + 1,
              }
            : null
        );
      } catch (err) {
        console.error('SSE tick error:', err);
      }
    });

    sse.addEventListener('balance', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        if (data && data.balance !== null && data.balance !== undefined) {
          const bal = Number(data.balance);
          const isDemoBal = false;
          const currentMode = 'REAL' as const;

          pocketOptionSessionStore.setVerifiedBalance({
            generation: data.generation || pocketOptionSessionStore.getState().generation,
            balance: bal,
            accountMode: currentMode,
            currency: data.currency || 'USD',
          });

          accountStore.setVerifiedAccountData({
            accountId: data.accountId || null,
            accountMode: currentMode,
            balance: bal,
            currency: data.currency || 'USD',
            connectionId: data.connectionId || null,
            generation: data.generation,
          });

          setDiagnostics((prev) => {
            if (!prev) {
              return {
                endpoint: '',
                status: 'connected',
                isStale: false,
                freshnessSeconds: 0,
                connectedSince: Date.now(),
                authVerified: true,
                subsystems: {
                  websocket: 'connected',
                  auth: 'success',
                  marketData: 'receiving',
                  account: 'LIVE',
                  overall: 'READY',
                },
                account: {
                  balance: bal,
                  isDemo: isDemoBal,
                  accountMode: currentMode,
                  currency: data.currency || 'USD',
                  uidMasked: data.accountId || null,
                  uid: null,
                },
                marketStore: null,
              } as any;
            }
            return {
              ...prev,
              account: {
                ...prev.account,
                balance: bal,
                isDemo: isDemoBal,
                accountMode: currentMode,
                uidMasked: data.accountId || prev.account?.uidMasked,
                currency: data.currency || prev.account?.currency || 'USD',
              },
              subsystems: {
                ...prev.subsystems,
                account: 'LIVE',
              },
            };
          });
        }
      } catch (err) {
        console.error('SSE balance error:', err);
      }
    });

    sse.addEventListener('status', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        if (data.diagnostics) {
          setDiagnostics(data.diagnostics);
          pocketOptionSessionStore.updateFromDiagnostics(data.diagnostics);
          accountStore.updateFromDiagnostics(data.diagnostics);
        }
      } catch (err) {
        console.error('SSE status error:', err);
      }
    });

    sse.addEventListener('analysis', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        if (data.isAnalyzing !== undefined) setIsAnalyzing(data.isAnalyzing);
        if (data.signal) setActiveSignal(data.signal);
        if (data.indicators) setIndicators(data.indicators);
      } catch (err) {
        console.error('SSE analysis error:', err);
      }
    });

    // Real-time Deal Tracking (Problem 4 Requirement)
    sse.addEventListener('deal_opened', (e: MessageEvent) => {
      try {
        const deal = JSON.parse(e.data);
        if (deal) {
          tradeHistoryStorage.addOrUpdateTrade(deal, firebaseUserRef.current?.uid);
        }
      } catch (err) {
        console.error('SSE deal_opened error:', err);
      }
    });

    sse.addEventListener('deal_closed', (e: MessageEvent) => {
      try {
        const deal = JSON.parse(e.data);
        if (deal) {
          tradeHistoryStorage.addOrUpdateTrade(deal, firebaseUserRef.current?.uid);
        }
      } catch (err) {
        console.error('SSE deal_closed error:', err);
      }
    });

    sse.addEventListener('license_expired', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        const snap = authStore.getState();
        if (
          snap.authState === 'ACTIVE' &&
          ((data?.userId && snap.user?.uid === data.userId) ||
            (data?.codeId && snap.activation?.id === data.codeId))
        ) {
          void authStore.checkActivationStatus();
        }
      } catch (err) {
        console.error('SSE license_expired error:', err);
      }
    });

    // Initial batch fetch of broker orders
    authFetch('/api/orders')
      .then((r) => r.json())
      .then((data) => {
        if (data && data.success) {
          const allDeals = [
            ...(Array.isArray(data.history) ? data.history : []),
            ...(Array.isArray(data.activeDeals) ? data.activeDeals : []),
          ];
          if (allDeals.length > 0) {
            tradeHistoryStorage.addOrUpdateBulkTrades(allDeals, firebaseUserRef.current?.uid);
          }
        }
      })
      .catch(() => {});

    return () => {
      sse.close();
      if (sseRef.current === sse) {
        sseRef.current = null;
      }
    };
  }, [authState, sessionToken, deviceToken]);

  // Asset switch
  const handleSelectAsset = async (asset: string) => {
    setSelectedAsset(asset);
    setLatestTick(null);
    const saved = await candleStore.loadFromPersistence(asset, selectedTimeframe);
    if (saved.length > 0) {
      setCandles(saved);
      setCurrentPrice(saved[saved.length - 1].close);
    } else {
      setCandles([]);
    }
    try {
      await authFetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset, timeframe: selectedTimeframe }),
      });
      fetchCandles(asset, selectedTimeframe);
    } catch (err) {
      console.error('Error switching asset:', err);
    }
  };

  // Timeframe switch (strictly synchronized: 1M=60s, 5M=300s, 15M=900s)
  const handleSelectTimeframe = async (tf: number) => {
    setSelectedTimeframe(tf);
    setLatestTick(null);
    const saved = await candleStore.loadFromPersistence(selectedAsset, tf);
    if (saved.length > 0) {
      setCandles(saved);
      setCurrentPrice(saved[saved.length - 1].close);
    } else {
      setCandles([]);
    }
    try {
      await authFetch('/api/timeframe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset: selectedAsset, timeframe: tf }),
      });
      fetchCandles(selectedAsset, tf);
    } catch (err) {
      console.error('Error switching timeframe:', err);
    }
  };

  // Strategy switch
  const handleSelectStrategy = async (strat: StrategyName) => {
    setSelectedStrategy(strat);
    const updated = { ...strategySettings, strategy: strat, selectedStrategy: strat };
    setStrategySettings(updated);
    try {
      const res = await authFetch('/api/strategy/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategy: strat }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.signal) {
          setActiveSignal(data.signal);
          if (data.signal.type === 'UP' || data.signal.type === 'DOWN') {
            setSignalHistory((prev) => {
              const exists = prev.some((s) => s.id === data.signal.id);
              if (!exists) return [data.signal, ...prev.slice(0, 49)];
              return prev;
            });
          }
        }
      }
      fetchSignals();
    } catch (err) {
      console.error('Error updating strategy:', err);
    }
  };

  // Strategy toggle
  const handleToggleStrategy = async (strategyId: string, enabled: boolean) => {
    try {
      await authFetch('/api/strategies/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategyId, enabled }),
      });
      fetchSignals();
    } catch (err) {
      console.error('Error toggling strategy:', err);
    }
  };

  // Update complete strategy settings from Config Panel or Settings Modal
  const handleSaveSettings = async (
    endpoint: string,
    session: string,
    _isDemo: boolean,
    settings: StrategySettings,
    uid?: string | number | null
  ) => {
    try {
      setIsReconnecting(true);
      const rawUid = uid !== undefined && uid !== null ? String(uid).trim() : '';
      const cleanUid = /^\d+$/.test(rawUid) && Number(rawUid) > 0 ? rawUid : '';

      const targetIsDemo = false;
      const res = await authFetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint,
          sessionToken: session,
          isDemo: targetIsDemo,
          mode: 'REAL',
          uid: cleanUid || undefined,
          settings,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.success === false) {
        console.warn('Settings save / SSD handshake returned error:', data?.error || res.status);
        setIsReconnecting(false);
        fetchStatus();
        return;
      }

      const resolvedIsDemo = false;
      const trimmedSession = (session || '').trim();
      setStrategySettings(settings);
      setSelectedStrategy(settings.strategy);
      setConfiguredSession(trimmedSession);
      if (trimmedSession) {
        pocketOptionSessionStore.setCachedSession(trimmedSession);
      }
      setConfiguredIsDemo(resolvedIsDemo);
      if (cleanUid) {
        setConfiguredUid(cleanUid);
      }

      // Sync user connection configuration to Firestore only when user entered a session
      if (firebaseUser && trimmedSession) {
        saveUserConnectionConfig(firebaseUser.uid, {
          endpoint,
          isDemo: resolvedIsDemo,
          status: 'connected',
          accountUid: cleanUid,
        }).catch((err) => console.warn('Could not sync connection config to Firestore:', err));
        saveUserSsdConnectionToFirestore(firebaseUser.uid, {
          endpoint,
          connection_status: 'CONNECTED',
          account_type: 'REAL',
          account_reference: cleanUid || undefined,
        }).catch(() => {});
      }

      setTimeout(() => {
        setIsReconnecting(false);
        fetchStatus();
        fetchAssets();
        fetchCandles(selectedAsset, selectedTimeframe);
      }, 1200);

      setTimeout(() => {
        fetchCandles(selectedAsset, selectedTimeframe);
        fetchAssets();
      }, 3000);
    } catch (err) {
      setIsReconnecting(false);
      console.error('Error saving settings:', err);
    }
  };

  const handleUpdateConfigSettings = async (settings: StrategySettings) => {
    setStrategySettings(settings);
    try {
      await authFetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings }),
      });
      fetchSignals();
    } catch (err) {
      console.error('Error updating strategy settings:', err);
    }
  };

  const handleUpdateTurtleSettings = useCallback(async (partial: Partial<TurtleTradingProConfig>) => {
    setStrategySettings((prev) => ({
      ...prev,
      turtlePro: {
        ...(prev.turtlePro || DEFAULT_TURTLE_CONFIG),
        ...partial,
      },
    }));
    try {
      const res = await authFetch('/api/turtle/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial),
      });
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (data.settings) {
          setStrategySettings((prev) => ({ ...prev, turtlePro: data.settings }));
        }
        if (data.signal) {
          setActiveSignal(data.signal);
        }
      }
    } catch (err) {
      console.error('Error updating Turtle Pro settings:', err);
    }
  }, [setActiveSignal]);

  const handleUpdatePtjSettings = useCallback(async (partial: Partial<PtjProConfig>) => {
    setStrategySettings((prev) => ({
      ...prev,
      ptjPro: {
        ...(prev.ptjPro || DEFAULT_PTJ_CONFIG),
        ...partial,
      },
    }));
    try {
      const res = await authFetch('/api/ptj/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial),
      });
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (data.settings) {
          setStrategySettings((prev) => ({ ...prev, ptjPro: data.settings }));
        }
        if (data.signal) {
          setActiveSignal(data.signal);
        }
      }
    } catch (err) {
      console.error('Error updating PTJ PRO settings:', err);
    }
  }, [setActiveSignal]);

  const handleUpdateThreshold = async (threshold: number) => {
    const updated = {
      ...strategySettings,
      selectedThreshold: threshold,
      global: {
        ...strategySettings.global,
        selectedThreshold: threshold,
        minimumSignalConfidence: threshold,
      },
    };
    setStrategySettings(updated);
    try {
      const res = await authFetch('/api/strategy/threshold', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threshold }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.signal) setActiveSignal(data.signal);
        if (data.settings) setStrategySettings(data.settings);
      }
    } catch (err) {
      console.error('Error updating strategy threshold:', err);
    }
  };

  // Manual reconnect
  const handleReconnect = async () => {
    setIsReconnecting(true);
    try {
      await authFetch('/api/reconnect', { method: 'POST' });
      setTimeout(() => {
        setIsReconnecting(false);
        fetchStatus();
        fetchAssets();
        fetchCandles(selectedAsset, selectedTimeframe);
      }, 1200);

      setTimeout(() => {
        fetchCandles(selectedAsset, selectedTimeframe);
        fetchAssets();
      }, 3000);
    } catch (err) {
      setIsReconnecting(false);
      console.error('Error reconnecting:', err);
    }
  };

  // Disconnect
  const handleDisconnect = async () => {
    try {
      await pocketOptionConnectionService.disconnect();
      setConfiguredSession('');
      setConfiguredUid(null);
      if (firebaseUser) {
        saveUserConnectionConfig(firebaseUser.uid, {
          endpoint: diagnostics?.endpoint || 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket',
          isDemo: false,
          status: 'disconnected',
          accountUid: '',
        }).catch(() => {});
        saveUserSsdConnectionToFirestore(firebaseUser.uid, {
          connection_status: 'DISCONNECTED',
          account_type: 'REAL',
        }).catch(() => {});
      }
      fetchStatus();
    } catch (err) {
      console.error('Error disconnecting:', err);
    }
  };

  // Connect & Verify from Gateway Onboarding Card
  const handleConnectAccount = async (params: {
    endpoint?: string;
    sessionToken: string;
    isDemo: boolean;
    uid?: number | null;
  }) => {
    try {
      setIsReconnecting(true);
      const targetEndpoint =
        params.endpoint || 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket';
      const targetDemo = false;

      const res = await pocketOptionConnectionService.connect({
        endpoint: targetEndpoint,
        sessionToken: params.sessionToken,
        isDemo: targetDemo,
        uid: params.uid,
      });

      if (res.ok) {
        const resolvedMode = 'REAL' as const;
        const resolvedIsDemo = false;
        setConfiguredSession(params.sessionToken);
        setConfiguredIsDemo(resolvedIsDemo);
        if (params.uid) {
          setConfiguredUid(params.uid);
        }

        const snap = pocketOptionSessionStore.getState();
        if (snap.diagnostics) setDiagnostics(snap.diagnostics);

        if (firebaseUser) {
          saveUserConnectionConfig(firebaseUser.uid, {
            endpoint: targetEndpoint,
            isDemo: resolvedIsDemo,
            status: 'connected',
            accountUid: String(params.uid || ''),
          }).catch(console.warn);
          saveUserSsdConnectionToFirestore(firebaseUser.uid, {
            endpoint: targetEndpoint,
            connection_status: 'CONNECTED',
            account_type: resolvedMode,
            account_reference: String(params.uid || ''),
            demo_balance: typeof res.balance === 'number' ? res.balance : undefined,
            last_verified_at: new Date().toISOString(),
          }).catch(() => {});
        }

        setTimeout(() => {
          fetchStatus();
          fetchAssets();
          fetchCandles(selectedAsset, selectedTimeframe);
          setIsReconnecting(false);
        }, 800);

        setTimeout(() => {
          fetchCandles(selectedAsset, selectedTimeframe);
          fetchAssets();
        }, 2500);

        return { success: true, diagnostics: snap.diagnostics || undefined };
      } else {
        setIsReconnecting(false);
        return { success: false, error: res.errorMessage || 'فشل الاتصال بالبوابة' };
      }
    } catch (err: any) {
      setIsReconnecting(false);
      return { success: false, error: err.message || 'خطأ في شبكة الاتصال' };
    }
  };

  const isConnected = diagnostics?.subsystems.websocket === 'connected';
  const signalType = activeSignal?.type ?? 'WAIT';
  const effectiveFirebaseUser = storeFirebaseUser || firebaseUser;

  const openAdminPortal = () => {
    setAdminToken(null);
    safeStorage.removeSessionItem('sabaa_admin_token');
    safeStorage.removeSessionItem('sabaa_keyroom_unlocked');
    setIsAdminDashboardOpen(false);
    setKeyRoomBypassGate(false);
    setIsAdminLoginOpen(true);
  };

  const openKeyGenerationRoom = () => {
    setAdminToken(null);
    safeStorage.removeSessionItem('sabaa_admin_token');
    safeStorage.removeSessionItem('sabaa_keyroom_unlocked');
    setKeyRoomBypassGate(false);
    setIsKeyRoomOpen(true);
  };

  const closeKeyRoom = () => {
    setIsKeyRoomOpen(false);
    setKeyRoomBypassGate(false);
    setAdminToken(null);
    safeStorage.removeSessionItem('sabaa_admin_token');
    safeStorage.removeSessionItem('sabaa_keyroom_unlocked');
  };

  const openDashboardFromKeyRoom = () => {
    setIsKeyRoomOpen(false);
    setKeyRoomBypassGate(false);
    setIsAdminDashboardOpen(true);
  };

  const handleAdminLogout = () => {
    if (adminToken) {
      void fetch('/api/admin/logout', {
        method: 'POST',
        headers: { 'x-admin-token': adminToken },
      }).catch(() => {});
    }
    setAdminToken(null);
    safeStorage.removeSessionItem('sabaa_admin_token');
    safeStorage.removeSessionItem('sabaa_keyroom_unlocked');
    setKeyRoomBypassGate(false);
    setIsAdminDashboardOpen(false);
  };

  const closeAdminDashboard = () => {
    handleAdminLogout();
  };

  // 1. If Administrator Dashboard is open, render Full Admin Command Center
  if (isAdminDashboardOpen && adminToken) {
    return (
      <AdminDashboard
        adminToken={adminToken}
        onLogout={handleAdminLogout}
        onClose={closeAdminDashboard}
        onOpenKeyRoom={() => {
          setIsAdminDashboardOpen(false);
          setKeyRoomBypassGate(true);
          setIsKeyRoomOpen(true);
        }}
      />
    );
  }

  // 2. Auth & License Initialization Splash
  if (isInitializingAuth) {
    return (
      <div className="min-h-screen sabaa-canvas text-slate-100 flex items-center justify-center p-4 font-sans">
        <div className="sabaa-panel-gold rounded-2xl p-8 flex flex-col items-center gap-4 text-center max-w-sm w-full">
          <div className="w-10 h-10 border-2 border-amber-400 border-t-transparent rounded-full animate-spin" />
          <div className="space-y-1">
            <p className="text-sm font-bold text-slate-100">
              {isRTL ? 'جاري التحقق من حساب Google والترخيص...' : 'Verifying Google account & license...'}
            </p>
            <p className="text-[11px] text-amber-300/80 font-mono tracking-wider uppercase">
              SABAA QUANT SECURITY GATE
            </p>
          </div>
        </div>
      </div>
    );
  }

  // 3. STEP 1 GATE: Mandatory Google Sign-In before Activation Code or Terminal
  if (!effectiveFirebaseUser || authState === 'UNAUTHENTICATED') {
    return (
      <>
        <LoginPage
          onOpenAdminLogin={openAdminPortal}
          onOpenKeyRoom={openKeyGenerationRoom}
        />
        <KeyGenerationRoomModal
          isOpen={isKeyRoomOpen}
          onClose={closeKeyRoom}
          adminToken={adminToken}
          bypassGate={keyRoomBypassGate}
          onAdminAuthenticated={(tok) => {
            setAdminToken(tok);
          }}
          onOpenAdminDashboard={openDashboardFromKeyRoom}
        />
        <AdminLoginModal
          isOpen={isAdminLoginOpen}
          onClose={() => setIsAdminLoginOpen(false)}
          onSuccess={(token) => {
            setAdminToken(token);
            setIsAdminLoginOpen(false);
            setIsAdminDashboardOpen(true);
          }}
        />
        <AdminChangePasswordModal
          isOpen={isAdminChangePasswordOpen}
          adminToken={adminToken || ''}
          onSuccess={() => {
            setIsAdminChangePasswordOpen(false);
            setIsAdminDashboardOpen(true);
          }}
        />
      </>
    );
  }

  // 4. STEP 2 GATE: Mandatory Activation Code issued from Admin Key Room
  if (authState !== 'ACTIVE') {
    return (
      <>
        <ActivationScreen
          onOpenAdminLogin={openAdminPortal}
          onOpenKeyRoom={openKeyGenerationRoom}
        />
        <KeyGenerationRoomModal
          isOpen={isKeyRoomOpen}
          onClose={closeKeyRoom}
          adminToken={adminToken}
          bypassGate={keyRoomBypassGate}
          onAdminAuthenticated={(tok) => {
            setAdminToken(tok);
          }}
          onOpenAdminDashboard={openDashboardFromKeyRoom}
        />
        <AdminLoginModal
          isOpen={isAdminLoginOpen}
          onClose={() => setIsAdminLoginOpen(false)}
          onSuccess={(token) => {
            setAdminToken(token);
            setIsAdminLoginOpen(false);
            setIsAdminDashboardOpen(true);
          }}
        />
        <AdminChangePasswordModal
          isOpen={isAdminChangePasswordOpen}
          adminToken={adminToken || ''}
          onSuccess={() => {
            setIsAdminChangePasswordOpen(false);
            setIsAdminDashboardOpen(true);
          }}
        />
      </>
    );
  }

  // 5. VIEW 0: INSTITUTIONAL LANDING PAGE (Only after Google + Active License verification)
  if (activeTab === 'landing') {
    return (
      <div className="min-h-screen sabaa-canvas text-slate-100 font-sans">
        <LandingPage
          onEnterTerminal={() => {
            setActiveTab('dashboard');
          }}
          onLaunchTerminal={() => {
            setActiveTab('dashboard');
          }}
          onOpenScanner={() => setActiveTab('scanner')}
          onOpenSettings={() => setIsSettingsOpen(true)}
          firebaseUser={effectiveFirebaseUser}
          onSignInGoogle={() => {
            void storeSignInGoogle();
          }}
          onSignOut={() => {
            void storeLogOut();
          }}
          diagnostics={diagnostics}
          onConnectAccount={handleConnectAccount}
          onDisconnectAccount={handleDisconnect}
          configuredSession={configuredSession}
          configuredIsDemo={false}
          configuredUid={configuredUid}
          isReconnecting={isReconnecting}
          onOpenAndroidInstall={() => setIsAndroidInstallOpen(true)}
          onOpenTelegram={() => setIsTelegramModalOpen(true)}
          onOpenAdmin={openAdminPortal}
          onOpenKeyRoom={openKeyGenerationRoom}
        />

        {/* Telegram Bot Settings Modal */}
        <TelegramSettingsModal
          isOpen={isTelegramModalOpen}
          onClose={() => setIsTelegramModalOpen(false)}
          adminToken={adminToken}
        />

        {/* Key Generation Room Modal */}
        <KeyGenerationRoomModal
          isOpen={isKeyRoomOpen}
          onClose={closeKeyRoom}
          adminToken={adminToken}
          bypassGate={keyRoomBypassGate}
          onAdminAuthenticated={(tok) => {
            setAdminToken(tok);
          }}
          onOpenAdminDashboard={openDashboardFromKeyRoom}
        />

        {/* Admin Login Modal */}
        <AdminLoginModal
          isOpen={isAdminLoginOpen}
          onClose={() => setIsAdminLoginOpen(false)}
          onSuccess={(token) => {
            setAdminToken(token);
            setIsAdminLoginOpen(false);
            setIsAdminDashboardOpen(true);
          }}
        />

        {/* Admin Change Password Modal */}
        <AdminChangePasswordModal
          isOpen={isAdminChangePasswordOpen}
          adminToken={adminToken || ''}
          onSuccess={() => {
            setIsAdminChangePasswordOpen(false);
            setIsAdminDashboardOpen(true);
          }}
        />

        {/* Settings Modal (Configurable from Landing if needed) */}
        {isSettingsOpen && (
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            onSave={handleSaveSettings}
            currentEndpoint={diagnostics?.endpoint || 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket'}
            currentSession={configuredSession}
            currentUid={configuredUid || ''}
            isDemo={false}
            strategySettings={strategySettings}
            diagnostics={diagnostics}
            onDisconnect={handleDisconnect}
          />
        )}

        {/* Android & Mobile App Direct Installation Wizard */}
        <AndroidInstallModal
          isOpen={isAndroidInstallOpen}
          onClose={() => setIsAndroidInstallOpen(false)}
        />

        {/* Mobile Install Sticky Banner */}
        <MobileInstallBanner onOpenModal={() => setIsAndroidInstallOpen(true)} />
      </div>
    );
  }

  return (
    <div className="min-h-screen sabaa-canvas text-slate-100 flex flex-col font-sans transition-colors selection:bg-amber-500/30 selection:text-amber-200">
      {/* 1. Header with Connection, Real Account Pill & Reconnect */}
      <Header
        diagnostics={diagnostics}
        activeSignal={activeSignal}
        onSelectSignal={(sig) => setSelectedModalSignal(sig)}
        selectedAsset={selectedAsset}
        selectedTimeframe={selectedTimeframe}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onReconnect={handleReconnect}
        isReconnecting={isReconnecting}
        firebaseUser={effectiveFirebaseUser}
        onSignInGoogle={() => {
          void storeSignInGoogle();
        }}
        onSignOut={() => {
          void storeLogOut();
        }}
        onOpenLanding={() => setActiveTab('landing')}
        onOpenAndroidInstall={() => setIsAndroidInstallOpen(true)}
        onOpenAdmin={openAdminPortal}
        onOpenKeyRoom={openKeyGenerationRoom}
        onOpenTelegramSettings={() => setIsTelegramModalOpen(true)}
        activation={activation}
      />

      {/* 2. Main Terminal Layout: Desktop Side Nav (Left) + Content (Center/Right) */}
      <div className="flex-1 flex w-full overflow-hidden">
        {/* NavigationTabs renders Side Nav on desktop (lg:), Top bar on tablet (md:), Bottom bar on mobile */}
        <NavigationTabs
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          signalType={signalType}
          isConnected={isConnected}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        />

        {/* Content Viewport */}
        <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
          {/* 3. Asset & Timeframe Bar (Rendered for analytical views) */}
          {['dashboard', 'chart', 'indicators', 'signals', 'strategies', 'history', 'performance'].includes(activeTab) && (
            <AssetSelector
              assets={assets}
              selectedAsset={selectedAsset}
              selectedTimeframe={selectedTimeframe}
              selectedStrategy={selectedStrategy}
              currentPrice={currentPrice}
              isAnalyzing={isAnalyzing}
              onStartAnalysis={handleStartAnalysis}
              onStopAnalysis={handleStopAnalysis}
              onSelectAsset={handleSelectAsset}
              onSelectTimeframe={handleSelectTimeframe}
              onSelectStrategy={handleSelectStrategy}
            />
          )}

          {/* Active Connection & Authentication In-Progress Banner */}
          {(poSession.connectionState === 'PO_CONNECTION_CONNECTING' || poSession.connectionState === 'PO_CONNECTION_AUTHENTICATING') && (
            <div className="max-w-7xl w-full mx-auto px-3 sm:px-4 lg:px-6 pt-4">
              <div className="p-3.5 rounded-xl sabaa-panel-gold flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <RefreshCw className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
                  <div>
                    <h5 className="text-xs font-bold text-amber-300">
                      {poSession.connectionState === 'PO_CONNECTION_AUTHENTICATING'
                        ? (isRTL ? 'جاري التحقق من رمز جلسة Pocket Option...' : 'Authenticating Pocket Option session...')
                        : (isRTL ? 'جاري الاتصال بخادم Pocket Option...' : 'Connecting to Pocket Option broker...')}
                    </h5>
                    <p className="text-[11px] text-amber-200/75">
                      {isRTL ? 'يرجى الانتظار، لا تغلق الصفحة أثناء إتمام الاتصال والتحقق.' : 'Please wait, establishing secure session connection...'}
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-mono px-2.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
                  {poSession.connectionState === 'PO_CONNECTION_AUTHENTICATING' ? 'AUTHENTICATING' : 'CONNECTING'}
                </span>
              </div>
            </div>
          )}

          {/* Authenticated Awaiting Balance Banner */}
          {poSession.connectionState === 'PO_CONNECTION_AUTHENTICATED' && poSession.balanceState === 'BALANCE_LOADING' && (
            <div className="max-w-7xl w-full mx-auto px-3 sm:px-4 lg:px-6 pt-4">
              <div className="p-3.5 rounded-xl sabaa-panel-emerald flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <h5 className="text-xs font-bold text-emerald-300">
                      {isRTL ? 'تم توثيق الاتصال بنجاح — بانتظار استلام بيانات الرصيد...' : 'Session authenticated — waiting for account balance...'}
                    </h5>
                    <p className="text-[11px] text-emerald-300/75">
                      {isRTL ? 'جلسة التداول نشطة ويتم استقبال الأسعار المباشرة.' : 'Session is active. Live market rates streaming.'}
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-mono px-2.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                  REAL ACCOUNT
                </span>
              </div>
            </div>
          )}

          {/* Auth Warning / Token Expired Banner */}
          {(poSession.connectionState === 'PO_CONNECTION_FAILED' || diagnostics?.subsystems.overall === 'AUTH_FAILED' || diagnostics?.subsystems.auth === 'failed') && (
            <div className="max-w-7xl w-full mx-auto px-3 sm:px-4 lg:px-6 pt-4">
              <div className="p-4 rounded-xl sabaa-panel border-rose-500/35 bg-gradient-to-b from-[#170B12] to-[#0A0E17] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-lg bg-rose-500/12 text-rose-400 border border-rose-500/25 mt-0.5">
                    <ShieldAlert className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-rose-200">
                      {isRTL
                        ? 'فشل التحقق من جلسة Pocket Option (انتهت صلاحية الجلسة أو الرمز غير صالح)'
                        : 'Pocket Option Authentication Failed (Session Expired / Invalid)'}
                    </h4>
                    <p className="text-xs text-rose-200/75 mt-0.5 leading-relaxed">
                      {isRTL
                        ? 'أعادت بوابة Pocket Option رفض جلسة الاتصال (NotAuthorized). يرجى تحديث رمز الجلسة / SSD الخاص بك لمتابعة الإشارات والتداول المباشر.'
                        : 'The Pocket Option gateway returned an authentication rejection (NotAuthorized). Please update your SSD / session token to continue.'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
                  <button
                    id="btn-update-token-banner"
                    type="button"
                    onClick={() => setIsSettingsOpen(true)}
                    className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white transition-colors cursor-pointer flex items-center gap-1.5 shadow-sm"
                  >
                    <Key className="w-3.5 h-3.5" />
                    <span>{isRTL ? 'تحديث رمز الجلسة' : 'Update Session'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 4. Tab Views Router */}
          <main className="flex-1 max-w-7xl 2xl:max-w-[1700px] w-full mx-auto p-2.5 sm:p-4 lg:p-6 space-y-4 sm:space-y-6 pb-[calc(5.5rem+var(--sab))] md:pb-8">

        {/* VIEW 1: MAIN DASHBOARD */}
        {(activeTab === 'dashboard' || activeTab === 'terminal' || activeTab === 'portfolio' || !['market', 'chart', 'indicators', 'strategies', 'signals', 'history', 'performance', 'connection', 'account', 'diagnostics', 'settings', 'scanner', 'risk', 'admin', 'autotrader', 'sbaa', 'sbaa_audit'].includes(activeTab)) && (
          <div className="space-y-4 sm:space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6">
              {/* Left Column (7-8 cols): Candlestick Chart + Signal Callout */}
              <div className="lg:col-span-7 xl:col-span-8 space-y-4 sm:space-y-6">
                <CandlestickChart
                  candles={candles}
                  activeAsset={selectedAsset}
                  timeframe={selectedTimeframe}
                  currentPrice={currentPrice}
                  digits={selectedAsset.includes('JPY') ? 3 : 5}
                  srLevels={activeSignal?.srLevels}
                  recentSignals={signalHistory}
                  activeSignal={activeSignal}
                  indicators={indicators}
                  dataStatus={diagnostics?.isStale ? 'STALE' : activeSignal?.dataStatus || 'LIVE'}
                  freshnessSeconds={diagnostics?.freshnessSeconds ?? 0}
                  onSelectTimeframe={handleSelectTimeframe}
                  onSelectSignal={(sig) => setSelectedModalSignal(sig)}
                  gannData={activeSignal?.gannData}
                  elliottData={activeSignal?.elliottData}
                  darvasData={activeSignal?.darvasData}
                  selectedStrategy={selectedStrategy}
                  backtestOverlayTrades={backtestOverlayActive ? backtestOverlayTrades : null}
                  onClearBacktestOverlay={() => setBacktestOverlayActive(false)}
                  turtleData={activeSignal?.turtleData}
                  turtleSettings={strategySettings.turtlePro || DEFAULT_TURTLE_CONFIG}
                  onUpdateTurtleSettings={handleUpdateTurtleSettings}
                  ptjData={activeSignal?.ptjData}
                  ptjSettings={strategySettings.ptjPro || DEFAULT_PTJ_CONFIG}
                  onUpdatePtjSettings={handleUpdatePtjSettings}
                  onSelectStrategy={(s) => void handleSelectStrategy(s as StrategyName)}
                />

                <SignalPanel
                  signal={activeSignal}
                  isStale={diagnostics?.isStale ?? false}
                  freshnessSeconds={diagnostics?.freshnessSeconds ?? 0}
                  isAnalyzing={isAnalyzing}
                  onStartAnalysis={handleStartAnalysis}
                  onStopAnalysis={handleStopAnalysis}
                  onOpenDetail={() => activeSignal && setSelectedModalSignal(activeSignal)}
                />
              </div>

              {/* Right Column (4-5 cols): Market Regime & Strategy Scores */}
              <div className="lg:col-span-5 xl:col-span-4 space-y-4 sm:space-y-6">
                <MarketRegimeCard regime={activeSignal?.regime ?? null} />
                <StrategyScoreTable
                  strategies={activeSignal?.strategies}
                  conflictProtectionActive={activeSignal?.conflictProtectionActive}
                  asset={selectedAsset}
                  timeframe={selectedTimeframe}
                  candles={candles}
                  onBacktestOverlayChange={(trades, _info, active) => {
                    setBacktestOverlayTrades(trades);
                    setBacktestOverlayActive(active);
                  }}
                  isOverlayActive={backtestOverlayActive}
                  currentBacktestTrades={backtestOverlayTrades}
                  onClearBacktestOverlay={() => {
                    setBacktestOverlayActive(false);
                    setBacktestOverlayTrades(null);
                  }}
                />
              </div>
            </div>

            {/* Bottom: Audited Signal History */}
            <SignalHistoryTable
              history={signalHistory}
              onSelectSignal={(sig) => setSelectedModalSignal(sig)}
              onClearSignals={(perf) => {
                setSignalHistory([]);
                if (perf) setPerformance(perf);
              }}
            />
          </div>
        )}

        {/* VIEW 2: FULL ASSET CATALOG BROWSER */}
        {activeTab === 'market' && (
          <MarketBrowser
            assets={assets}
            selectedAsset={selectedAsset}
            currentPrice={currentPrice}
            onSelectAsset={(asset) => {
              handleSelectAsset(asset);
              setActiveTab('dashboard');
            }}
          />
        )}

        {/* VIEW 3: FULL CANDLESTICK CHART */}
        {activeTab === 'chart' && (
          <div className="space-y-6">
            <CandlestickChart
              candles={candles}
              activeAsset={selectedAsset}
              timeframe={selectedTimeframe}
              currentPrice={currentPrice}
              digits={selectedAsset.includes('JPY') ? 3 : 5}
              srLevels={activeSignal?.srLevels}
              recentSignals={signalHistory}
              activeSignal={activeSignal}
              indicators={indicators}
              dataStatus={diagnostics?.isStale ? 'STALE' : activeSignal?.dataStatus || 'LIVE'}
              freshnessSeconds={diagnostics?.freshnessSeconds ?? 0}
              onSelectTimeframe={handleSelectTimeframe}
              onSelectSignal={(sig) => setSelectedModalSignal(sig)}
              gannData={activeSignal?.gannData}
              elliottData={activeSignal?.elliottData}
              darvasData={activeSignal?.darvasData}
              selectedStrategy={selectedStrategy}
              backtestOverlayTrades={backtestOverlayActive ? backtestOverlayTrades : null}
              onClearBacktestOverlay={() => setBacktestOverlayActive(false)}
              turtleData={activeSignal?.turtleData}
              turtleSettings={strategySettings.turtlePro || DEFAULT_TURTLE_CONFIG}
              onUpdateTurtleSettings={handleUpdateTurtleSettings}
              ptjData={activeSignal?.ptjData}
              ptjSettings={strategySettings.ptjPro || DEFAULT_PTJ_CONFIG}
              onUpdatePtjSettings={handleUpdatePtjSettings}
              onSelectStrategy={(s) => void handleSelectStrategy(s as StrategyName)}
            />

            <div>
              <MarketRegimeCard regime={activeSignal?.regime ?? null} />
            </div>
          </div>
        )}

        {/* VIEW 3.5: INDICATORS & MOVING AVERAGES DASHBOARD */}
        {activeTab === 'indicators' && (
          <IndicatorsView
            indicators={indicators}
            candles={candles}
            activeAsset={selectedAsset}
            timeframe={selectedTimeframe}
            currentPrice={currentPrice}
            srLevels={activeSignal?.srLevels}
          />
        )}

        {/* VIEW 4: STRATEGY LIST & REAL STRATEGY CARDS */}
        {activeTab === 'strategies' && (
          <StrategiesView
            strategies={activeSignal?.strategies}
            settings={strategySettings}
            activeAsset={selectedAsset}
            timeframe={selectedTimeframe}
            currentPrice={currentPrice}
            selectedStrategy={selectedStrategy}
            indicators={indicators}
            activeSignal={activeSignal}
            onSelectStrategy={handleSelectStrategy}
            onToggleStrategy={handleToggleStrategy}
            onUpdateSettings={handleUpdateConfigSettings}
          />
        )}

        {/* VIEW 5: LIVE SIGNALS DEEP DIVE */}
        {activeTab === 'signals' && (
          <div className="space-y-6">
            <SignalPanel
              signal={activeSignal}
              isStale={diagnostics?.isStale ?? false}
              freshnessSeconds={diagnostics?.freshnessSeconds ?? 0}
              isAnalyzing={isAnalyzing}
              onStartAnalysis={handleStartAnalysis}
              onStopAnalysis={handleStopAnalysis}
              onOpenDetail={() => activeSignal && setSelectedModalSignal(activeSignal)}
            />

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <StrategyScoreTable
                strategies={activeSignal?.strategies}
                conflictProtectionActive={activeSignal?.conflictProtectionActive}
                asset={selectedAsset}
                timeframe={selectedTimeframe}
                candles={candles}
                onBacktestOverlayChange={(trades, _info, active) => {
                  setBacktestOverlayTrades(trades);
                  setBacktestOverlayActive(active);
                }}
                isOverlayActive={backtestOverlayActive}
                currentBacktestTrades={backtestOverlayTrades}
                onClearBacktestOverlay={() => {
                  setBacktestOverlayActive(false);
                  setBacktestOverlayTrades(null);
                }}
              />
              <MarketRegimeCard regime={activeSignal?.regime ?? null} />
            </div>
          </div>
        )}

        {/* VIEW 6: AUDITED SIGNAL HISTORY */}
        {activeTab === 'history' && (
          <div className="space-y-6">
            <SignalHistoryTable
              history={signalHistory}
              onSelectSignal={(sig) => setSelectedModalSignal(sig)}
              onClearSignals={(perf) => {
                setSignalHistory([]);
                if (perf) setPerformance(perf);
              }}
            />
          </div>
        )}

        {/* VIEW 7: PERFORMANCE METRICS */}
        {activeTab === 'performance' && (
          <PerformancePanel performance={performance} history={signalHistory} />
        )}

        {/* VIEW 8: CONNECTION & WEBSOCKET TELEMETRY */}
        {activeTab === 'connection' && (
          <div className="space-y-6">
            <div className="p-6 rounded-2xl sabaa-panel space-y-4">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3.5">
                <div className="flex items-center gap-2.5">
                  <Activity className="w-5 h-5 text-amber-400" />
                  <h3 className="font-bold text-sm text-slate-100 uppercase tracking-wider">
                    Pocket Option WebSocket Protocol Stream
                  </h3>
                </div>
                <button
                  onClick={handleReconnect}
                  disabled={isReconnecting}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-xl sabaa-btn-gold text-xs cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isReconnecting ? 'animate-spin' : ''}`} />
                  <span>Reconnect WebSocket</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 font-mono text-xs tabular-nums">
                <div className="p-3.5 rounded-xl sabaa-well space-y-1">
                  <div className="text-slate-400 text-[11px] font-sans">Endpoint Host</div>
                  <div className="text-slate-100 font-bold break-all">
                    {diagnostics?.endpoint || 'api-eu.po.market'}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl sabaa-well space-y-1">
                  <div className="text-slate-400 text-[11px] font-sans">Transport Status</div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-rose-500'
                      }`}
                    />
                    <span className="font-bold uppercase text-slate-100">
                      {diagnostics?.subsystems.websocket || 'DISCONNECTED'}
                    </span>
                  </div>
                </div>
                <div className="p-3.5 rounded-xl sabaa-well space-y-1">
                  <div className="text-slate-400 text-[11px] font-sans">Packet Counter</div>
                  <div className="text-slate-100 font-bold">
                    {diagnostics?.packetCount ?? 0} packets received
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 font-mono text-xs tabular-nums">
                <div className="p-3.5 rounded-xl sabaa-well space-y-1">
                  <div className="text-slate-400 text-[11px] font-sans">Tick Ingestion</div>
                  <div className="text-slate-100 font-bold">
                    {diagnostics?.ticksCount ?? 0} ticks ({diagnostics?.freshnessSeconds ?? 0}s freshness)
                  </div>
                </div>
                <div className="p-3.5 rounded-xl sabaa-well space-y-1">
                  <div className="text-slate-400 text-[11px] font-sans">Latency / Ping</div>
                  <div className="text-slate-100 font-bold">
                    {diagnostics?.latencyMs ?? 0} ms
                  </div>
                </div>
                <div className="p-3.5 rounded-xl sabaa-well space-y-1">
                  <div className="text-slate-400 text-[11px] font-sans">Active Candle Buffer</div>
                  <div className="text-slate-100 font-bold">
                    {candles.length} bars ({selectedTimeframe}s timeframe)
                  </div>
                </div>
              </div>
            </div>

            <DiagnosticsPanel
              diagnostics={diagnostics}
              onOpenSettings={() => setIsSettingsOpen(true)}
            />
          </div>
        )}

        {/* VIEW 9: ACCOUNT OVERVIEW */}
        {activeTab === 'account' && (
          <div className="max-w-2xl mx-auto space-y-6">
            <div className="p-6 rounded-2xl sabaa-panel-gold space-y-4">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3.5">
                <div className="flex items-center gap-2.5">
                  <User className="w-5 h-5 text-amber-400" />
                  <h3 className="font-bold text-sm text-slate-100 uppercase tracking-wider">
                    Pocket Option Account Session Status
                  </h3>
                </div>
                <button
                  onClick={() => setIsSettingsOpen(true)}
                  className="px-3.5 py-2 rounded-xl sabaa-btn-gold text-xs cursor-pointer"
                >
                  Configure SSD
                </button>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between p-3 rounded-xl sabaa-well">
                  <span className="text-slate-400">Connection:</span>
                  <span className="font-bold font-mono">
                    {diagnostics?.subsystems.websocket === 'connected' ? (
                      <span className="text-emerald-400 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                        CONNECTED
                      </span>
                    ) : diagnostics?.subsystems.websocket === 'connecting' ? (
                      <span className="text-amber-400 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
                        CONNECTING...
                      </span>
                    ) : diagnostics?.subsystems.overall === 'AUTH_FAILED' || (diagnostics?.subsystems.overall as string) === 'TIMEOUT' ? (
                      <span className="text-rose-400 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-rose-500" />
                        FAILED ({diagnostics.subsystems.overall})
                      </span>
                    ) : (
                      <span className="text-slate-400 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-slate-600" />
                        DISCONNECTED
                      </span>
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl sabaa-well">
                  <span className="text-slate-400">Authentication:</span>
                  <span className="font-bold">
                    {diagnostics?.authVerified ? (
                      <span className="text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4" /> AUTHENTICATED
                      </span>
                    ) : (
                      <span className="text-amber-400 flex items-center gap-1">
                        <AlertTriangle className="w-4 h-4" /> NOT AUTHENTICATED
                      </span>
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl sabaa-well">
                  <span className="text-slate-400">Account:</span>
                  <span className="font-mono font-bold">
                    {diagnostics?.account.status === 'LIVE' ? (
                      <span className="text-emerald-400">READY</span>
                    ) : diagnostics?.subsystems.account === 'LOADING' ? (
                      <span className="text-amber-400 animate-pulse">LOADING...</span>
                    ) : (
                      <span className="text-slate-400">UNAVAILABLE</span>
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl sabaa-well">
                  <span className="text-slate-400">Mode:</span>
                  <span className="font-mono font-bold">
                    {diagnostics?.authVerified ? (
                      <span className="text-amber-300">REAL LIVE</span>
                    ) : (
                      <span className="text-slate-400">UNLINKED</span>
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl sabaa-well">
                  <span className="text-slate-400">Balance:</span>
                  <span className="font-mono font-bold text-base tabular-nums">
                    {diagnostics?.authVerified && diagnostics?.account.balance !== null && diagnostics?.account.balance !== undefined ? (
                      <span className="text-emerald-400">
                        ${diagnostics.account.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    ) : diagnostics?.subsystems.account === 'LOADING' ? (
                      <span className="text-xs text-amber-400 font-sans animate-pulse">Loading balance...</span>
                    ) : (
                      <span className="text-xs text-amber-300 font-sans">يرجى ربط حساب SSD الخاص بك أولًا</span>
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl sabaa-well">
                  <span className="text-slate-400">Last update:</span>
                  <span className="font-mono text-slate-300 tabular-nums">
                    {diagnostics?.account.lastUpdated
                      ? new Date(diagnostics.account.lastUpdated).toLocaleTimeString()
                      : diagnostics?.lastTickTime
                      ? new Date(diagnostics.lastTickTime).toLocaleTimeString()
                      : 'None recorded'}
                  </span>
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl sabaa-well">
                  <span className="text-slate-400">Masked Account UID:</span>
                  <span className="font-mono text-slate-300 tabular-nums">
                    {diagnostics?.account.uidMasked || 'N/A'}
                  </span>
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl sabaa-well">
                  <span className="text-slate-400">Active SSD Session:</span>
                  <span className="font-mono text-slate-300">
                    {diagnostics?.sessionMasked || 'None configured'}
                  </span>
                </div>
              </div>

              {diagnostics?.hasSession && (
                <div className="pt-2 flex justify-end">
                  <button
                    onClick={handleDisconnect}
                    className="px-3.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Disconnect Account Session
                  </button>
                </div>
              )}
            </div>

            <UserApiKeySection onConnectionChanged={() => void fetchStatus()} />
          </div>
        )}

        {/* VIEW 10: SUBSYSTEM DIAGNOSTICS & LOGS */}
        {activeTab === 'diagnostics' && (
          <DiagnosticsPanel
            diagnostics={diagnostics}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}

        {/* VIEW 11: SETTINGS */}
        {activeTab === 'settings' && (
          <div className="space-y-6">
            <UserApiKeySection onConnectionChanged={() => void fetchStatus()} />
            <StrategiesConfigPanel
              settings={strategySettings}
              onUpdateSettings={handleUpdateConfigSettings}
            />
          </div>
        )}

        {/* VIEW 14: MARKET SCANNER */}
        {activeTab === 'scanner' && (
          <MarketScannerView
            onSelectAsset={(sym) => {
              handleSelectAsset(sym);
              setActiveTab('dashboard');
            }}
          />
        )}

        {/* VIEW: SBAA INTEGRATED IN AUTO-TRADER */}
        {activeTab === 'sbaa' && (
          <AutoTraderView
            currentAsset={selectedAsset}
            currentTimeframe={selectedTimeframe}
            accountBalance={diagnostics?.account?.balance ?? null}
            isDemoAccount={false}
          />
        )}

        {/* VIEW: SBAA ENGINEERING AUDIT & EDUCATIONAL LAB */}
        {activeTab === 'sbaa_audit' && (
          <SbaaAuditDashboard
            activeAsset={selectedAsset}
            timeframe={selectedTimeframe}
          />
        )}

        {/* VIEW 16: STEALTH AUTO-TRADER */}
        {activeTab === 'autotrader' && (
          <AutoTraderView
            currentAsset={selectedAsset}
            currentTimeframe={selectedTimeframe}
            accountBalance={diagnostics?.account?.balance ?? null}
            isDemoAccount={false}
          />
        )}

        {/* VIEW 16B: SBAA BOOKMAP PRO – GLOBAL FOREX ONLY */}
        {activeTab === 'bookmap' && (
          <BookmapView onNavigateTab={(tab) => setActiveTab(tab)} />
        )}

        {/* VIEW 17: RISK MANAGEMENT GUARDIAN */}
        {activeTab === 'risk' && (
          <RiskManagementView
            initialBalance={diagnostics?.account?.balance}
            isDemo={false}
          />
        )}

        {/* VIEW 18: ADMIN & TELEMETRY */}
        {activeTab === 'admin' && <AdminPanel />}
      </main>
    </div>
  </div>

      {/* 5. Account & SSD Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        currentEndpoint={diagnostics?.endpoint || 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket'}
        currentSession={configuredSession}
        currentUid={configuredUid || ''}
        isDemo={false}
        strategySettings={strategySettings}
        diagnostics={diagnostics}
        onSave={handleSaveSettings}
        onDisconnect={handleDisconnect}
      />

      {/* 6. Audited Signal Detail Modal */}
      <SignalDetailModal
        signal={selectedModalSignal}
        onClose={() => setSelectedModalSignal(null)}
      />

      {/* 7. Android In-App Direct Update Dialog */}
      <AppUpdateDialog
        versionInfo={updateInfo}
        isOpen={isUpdateDialogOpen}
        onClose={() => setIsUpdateDialogOpen(false)}
      />

      {/* 8. Android APK & Mobile PWA Install Modal */}
      <AndroidInstallModal
        isOpen={isAndroidInstallOpen}
        onClose={() => setIsAndroidInstallOpen(false)}
      />

      {/* Mobile Install Sticky Banner */}
      <MobileInstallBanner onOpenModal={() => setIsAndroidInstallOpen(true)} />

      {/* Admin Portals */}
      <AdminLoginModal
        isOpen={isAdminLoginOpen}
        onClose={() => setIsAdminLoginOpen(false)}
        onSuccess={(token) => {
          setAdminToken(token);
          setIsAdminLoginOpen(false);
          setIsAdminDashboardOpen(true);
        }}
      />
      <AdminChangePasswordModal
        isOpen={isAdminChangePasswordOpen}
        adminToken={adminToken || ''}
        onSuccess={() => {
          setIsAdminChangePasswordOpen(false);
          setIsAdminDashboardOpen(true);
        }}
      />

      {/* Telegram Bot Settings Modal */}
      <TelegramSettingsModal
        isOpen={isTelegramModalOpen}
        onClose={() => setIsTelegramModalOpen(false)}
        adminToken={adminToken}
      />

      {/* Key Generation Room Modal */}
      <KeyGenerationRoomModal
        isOpen={isKeyRoomOpen}
        onClose={closeKeyRoom}
        adminToken={adminToken}
        bypassGate={keyRoomBypassGate}
        onAdminAuthenticated={(tok) => {
          setAdminToken(tok);
        }}
        onOpenAdminDashboard={openDashboardFromKeyRoom}
      />

      {/* SECTION 43: REAL IN-APP SIGNAL NOTIFICATION */}
      {signalToast && (
        <div
          id="toast-new-signal"
          onClick={() => {
            if (activeSignal) setSelectedModalSignal(activeSignal);
            setSignalToast(null);
          }}
          className={`fixed bottom-6 right-6 z-50 max-w-sm p-4 rounded-2xl border shadow-2xl backdrop-blur-md cursor-pointer transition-all duration-300 animate-in fade-in slide-in-from-bottom-5 ${
            signalToast.type === 'UP'
              ? 'sabaa-panel-emerald text-emerald-400'
              : 'sabaa-panel border-rose-500/45 bg-gradient-to-b from-[#170B12] to-[#080C15] text-rose-400'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div
                className={`p-2 rounded-xl ${
                  signalToast.type === 'UP' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'
                }`}
              >
                {signalToast.type === 'UP' ? <ArrowUp className="w-5 h-5 stroke-[3]" /> : <ArrowDown className="w-5 h-5 stroke-[3]" />}
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {t('signals.newSignalNotification', 'NEW CONFIRMED SIGNAL')}
                </div>
                <div className="text-sm font-black text-slate-100 flex items-center gap-1.5 font-mono tabular-nums">
                  <span>{signalToast.asset}</span>
                  <span className="text-slate-600">·</span>
                  <span>{signalToast.timeframe}</span>
                  <span className="text-slate-600">·</span>
                  <span className={signalToast.type === 'UP' ? 'text-emerald-400' : 'text-rose-400'}>
                    {tTerm(signalToast.type)}
                  </span>
                  <span className="text-slate-600">·</span>
                  <span className="text-amber-300">{signalToast.confidence}%</span>
                </div>
              </div>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                setSignalToast(null);
              }}
              className="text-slate-500 hover:text-slate-200 p-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="mt-2.5 pt-2 border-t border-white/[0.08] flex items-center justify-between text-[11px]">
            <span className="text-slate-400">{t('signals.clickToInspectEvidence', 'Tap to inspect 21-strategy evidence')}</span>
            <span className="text-amber-300 font-bold flex items-center gap-0.5">
              {t('signals.inspect', 'Inspect')} →
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
