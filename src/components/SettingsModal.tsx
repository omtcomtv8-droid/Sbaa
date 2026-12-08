import React, { useState, useMemo, useEffect } from 'react';
import { X, Shield, Server, Key, Volume2, Save, RefreshCw, LogOut, CheckCircle2, AlertTriangle, Cpu } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { StrategySettings, DiagnosticsInfo } from '../types';
import { safeFetchJson } from '../utils/safeFetch';
import { parsePocketOptionTokenInput } from '../lib/pocketOptionTokenParser';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave?: ((endpoint: string, session: string, isDemo: boolean, settings: StrategySettings, uid?: string | number | null) => Promise<void> | void) | ((settings: any) => void);
  currentEndpoint?: string;
  currentSession?: string;
  currentUid?: string | number | null;
  isDemo?: boolean;
  strategySettings?: StrategySettings;
  diagnostics?: DiagnosticsInfo | null;
  onDisconnect?: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  onSave,
  currentEndpoint = 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket',
  currentSession = '',
  currentUid = '',
  isDemo = false,
  strategySettings,
  diagnostics,
  onDisconnect,
}) => {
  const { isRTL } = useLanguage();
  const [activeTab, setActiveTab] = useState<'connection' | 'audio' | 'risk'>('connection');
  const [endpoint, setEndpoint] = useState(
    currentEndpoint && !currentEndpoint.includes('demo-api-')
      ? currentEndpoint
      : 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket'
  );
  const [session, setSession] = useState(currentSession);
  const sanitizeNumericUid = (val: string | number | null | undefined): string => {
    const s = String(val ?? '').trim();
    return /^\d+$/.test(s) && Number(s) > 0 ? s : '';
  };

  const [uid, setUid] = useState(sanitizeNumericUid(currentUid));
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    state: string;
    error?: string;
    balance?: number | null;
    accountMode?: string;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setEndpoint(
        currentEndpoint && !currentEndpoint.includes('demo-api-')
          ? currentEndpoint
          : 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket'
      );
      setSession(currentSession || '');
      setUid(sanitizeNumericUid(currentUid));
      setTestResult(null);
      setSavedSuccess(false);
    }
  }, [isOpen, currentEndpoint, currentSession, currentUid, isDemo]);

  const parsedToken = useMemo(() => parsePocketOptionTokenInput(session, uid), [session, uid]);
  const isTokenRecognized = parsedToken.isValid;

  const handleTestConnection = async () => {
    if (!session || !session.trim()) return;
    setTestingConn(true);
    setTestResult(null);
    try {
      const effectiveEndpoint =
        endpoint?.trim() && !endpoint.includes('demo-api-')
          ? endpoint.trim()
          : 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket';
      const cleanNumericUid =
        sanitizeNumericUid(uid) || (parsedToken.detectedUid ? String(parsedToken.detectedUid) : '');
      const safeRes = await safeFetchJson<any>('/api/ssd/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionToken: session.trim(),
          endpoint: effectiveEndpoint,
          uid: cleanNumericUid,
          isDemo: false,
          mode: 'REAL',
          timeoutMs: 12000,
        }),
      });
      const data: any = safeRes.data || {
        success: false,
        error:
          safeRes.error ||
          (isRTL
            ? 'تعذر الاتصال بخادم Pocket Option. يرجى التأكد من اتصال الإنترنت وصحة رمز الجلسة.'
            : 'Pocket Option Gateway unreachable. Please check connection and session token.'),
      };

      const ok = Boolean(safeRes.ok && (data.success || data.ok));
      if (ok && data.diagnostics?.authDiagnostic?.uid) {
        setUid(sanitizeNumericUid(data.diagnostics.authDiagnostic.uid) || cleanNumericUid);
      }

      setTestResult({
        success: ok,
        state: data.state || (data.success ? 'CONNECTED' : 'FAILED'),
        error: data.error || safeRes.error || data.diagnostics?.authError || data.diagnostics?.error,
        balance: data.balance ?? data.account?.balance,
        accountMode: 'REAL',
      });
    } catch (err: any) {
      setTestResult({
        success: false,
        state: 'FAILED',
        error: isRTL ? 'خطأ في شبكة الاتصال، يرجى المحاولة مرة أخرى' : (err?.message || 'Connection error'),
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleSessionChange = (val: string) => {
    setSession(val);
    const parsed = parsePocketOptionTokenInput(val, null);
    if (parsed.detectedUid && parsed.detectedUid > 0) {
      setUid(String(parsed.detectedUid));
    }
  };

  if (!isOpen) return null;

  const handleSave = () => {
    const rawSess = session.trim() || parsedToken.cleanSession;
    const cleanUid = sanitizeNumericUid(uid) || (parsedToken.detectedUid ? String(parsedToken.detectedUid) : '');
    if (onSave) {
      if (onSave.length >= 3) {
        (onSave as any)(endpoint, rawSess, false, strategySettings || ({} as any), cleanUid);
      } else {
        (onSave as any)({
          endpoint,
          session: rawSess,
          uid: cleanUid,
          isDemo: false,
          audioEnabled,
        });
      }
    }
    setSavedSuccess(true);
    setTimeout(() => {
      setSavedSuccess(false);
      onClose();
    }, 600);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="relative w-full max-w-xl sabaa-panel-gold rounded-3xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="p-5 border-b border-white/[0.08] flex items-center justify-between bg-[#060A12]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/12 border border-amber-500/35 flex items-center justify-center text-amber-400">
              <Server className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-50">
                {isRTL ? 'إعدادات المنصة والاتصال' : 'Platform & Connection Settings'}
              </h2>
              <p className="text-xs text-slate-400">
                {isRTL ? 'تهيئة الاتصال المباشر مع Pocket Option وتفضيلات النظام' : 'Configure Pocket Option WebSocket & System Preferences'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-white/[0.07] bg-[#05080F] px-5 pt-3 gap-2">
          <button
            onClick={() => setActiveTab('connection')}
            className={`pb-2.5 px-3 text-xs font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'connection'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {isRTL ? 'الاتصال والوسيط' : 'Connection & Broker'}
          </button>
          <button
            onClick={() => setActiveTab('audio')}
            className={`pb-2.5 px-3 text-xs font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'audio'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {isRTL ? 'التنبيهات الصوتية' : 'Audio Alerts'}
          </button>
          <button
            onClick={() => setActiveTab('risk')}
            className={`pb-2.5 px-3 text-xs font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'risk'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {isRTL ? 'المخاطر والتداول' : 'Risk & Execution'}
          </button>
        </div>

        {/* Content */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1 bg-[#080C15]">
          {activeTab === 'connection' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border text-xs font-bold flex flex-wrap items-center justify-between gap-2 bg-amber-500/[0.08] border-amber-500/35 text-amber-300">
                <span>
                  {isRTL
                    ? 'وضع الحساب النشط: حساب حقيقي مباشر (REAL LIVE)'
                    : 'Active Mode: Live REAL Account'}
                </span>
                <span className="px-2.5 py-0.5 rounded font-mono text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/45">
                  REAL
                </span>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-slate-300">
                    {isRTL ? 'نقطة نهاية الـ WebSocket (خادم الاتصال)' : 'WebSocket Endpoint'}
                  </label>
                  <span className="text-[10px] text-amber-300 font-mono">
                    {endpoint.includes('api-eu') ? 'api-eu (الموصى به)' : endpoint.includes('api-us') ? 'api-us' : 'api-sc'}
                  </span>
                </div>
                <input
                  type="text"
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  placeholder="wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket"
                  className="w-full py-2.5 px-3.5 sabaa-well rounded-xl text-slate-100 font-mono text-xs focus:outline-none focus:border-amber-400"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  <button
                    type="button"
                    onClick={() => setEndpoint('wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket')}
                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-mono border transition-all cursor-pointer ${
                      endpoint.includes('api-eu.po.market')
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/45 font-bold'
                        : 'sabaa-well text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    ★ api-eu (أوروبا - رئيسي)
                  </button>
                  <button
                    type="button"
                    onClick={() => setEndpoint('wss://api-us-north.po.market/socket.io/?EIO=4&transport=websocket')}
                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-mono border transition-all cursor-pointer ${
                      endpoint.includes('api-us-north.po.market')
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/45 font-bold'
                        : 'sabaa-well text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    api-us-north (أمريكا)
                  </button>
                  <button
                    type="button"
                    onClick={() => setEndpoint('wss://api-sc.po.market/socket.io/?EIO=4&transport=websocket')}
                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-mono border transition-all cursor-pointer ${
                      endpoint.includes('api-sc.po.market')
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/45 font-bold'
                        : 'sabaa-well text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    api-sc (سيشيل)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  {isRTL ? 'معرّف الحساب (UID)' : 'Pocket Option UID'}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  inputMode="numeric"
                  value={uid}
                  onChange={(e) => setUid(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="e.g. 98148605"
                  className="w-full py-2.5 px-3.5 sabaa-well rounded-xl text-slate-100 font-mono tabular-nums text-xs focus:outline-none focus:border-amber-400"
                />
                {session.trim() && parsedToken.formatCode === 'PHP_SERIALIZED_SSD' && !sanitizeNumericUid(uid) && (
                  <p className="mt-1.5 text-[11px] text-amber-300/90 leading-relaxed">
                    {isRTL
                      ? 'تنبيه: الصيغة المختصرة (a:4:{...}) لا تتضمن UID — أدخل رقم UID أو الصق الحزمة الكاملة 42["auth",{...}] لضمان نجاح المصادقة.'
                      : 'Note: Raw a:4:{...} token does not embed your UID. Enter your numeric UID or paste the full 42["auth",{...}] frame.'}
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-slate-300">
                    {isRTL ? 'جلسة الاتصال (Session / SSD Token)' : 'Session / SSD Token'}
                  </label>
                  {isTokenRecognized && session.trim().length >= 8 && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded font-bold border bg-amber-500/15 text-amber-300 border-amber-500/35">
                      {isRTL ? 'جلسة صالحة (حساب حقيقي REAL)' : 'Valid Token (REAL Mode)'}
                    </span>
                  )}
                </div>
                <textarea
                  rows={4}
                  dir="ltr"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  value={session}
                  onChange={(e) => handleSessionChange(e.target.value)}
                  placeholder='Paste session token or 42["auth",{"session":"...","isDemo":0,"uid":...}]'
                  className="w-full py-2.5 px-3.5 sabaa-well rounded-xl text-slate-100 font-mono text-xs focus:outline-none focus:border-amber-400 resize-y break-all text-left"
                />
              </div>

              {/* Test Connection Button */}
              <div className="pt-1">
                <button
                  type="button"
                  disabled={testingConn || !session.trim()}
                  onClick={handleTestConnection}
                  className="w-full py-2.5 px-3 rounded-xl sabaa-well hover:bg-white/[0.06] disabled:opacity-50 text-slate-100 text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testingConn ? 'animate-spin text-amber-400' : 'text-amber-400/80'}`} />
                  <span>
                    {testingConn
                      ? (isRTL ? 'جاري فحص الاتصال والمصادقة...' : 'Testing Handshake & Auth...')
                      : (isRTL ? 'فحص الاتصال وتحديث الجلسة الآن' : 'Test Connection & Handshake Now')}
                  </span>
                </button>
              </div>

              {/* Test Connection Result Card */}
              {testResult && (
                <div className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                  testResult.success
                    ? 'bg-emerald-500/[0.08] border-emerald-500/35 text-emerald-300'
                    : 'bg-rose-500/[0.08] border-rose-500/35 text-rose-300'
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 font-bold">
                      {testResult.success ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-rose-400" />
                      )}
                      <span>
                        {testResult.success
                          ? (isRTL ? 'الاتصال والمصادقة ناجحة 100%' : 'Handshake & Auth Successful')
                          : (isRTL ? 'فشل الاتصال / المصادقة' : 'Handshake / Auth Failed')}
                      </span>
                    </div>
                    <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase ${
                      testResult.success ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                    }`}>
                      {testResult.state}
                    </span>
                  </div>

                  {testResult.success && testResult.balance !== null && testResult.balance !== undefined && (
                    <div className="flex justify-between items-center pt-1.5 border-t border-emerald-500/20 text-slate-300">
                      <span>{isRTL ? 'رصيد الحساب المؤكد:' : 'Verified Balance:'}</span>
                      <span className="font-mono tabular-nums font-bold text-emerald-400">${testResult.balance.toFixed(2)} ({testResult.accountMode})</span>
                    </div>
                  )}

                  {!testResult.success && testResult.error && (
                    <p className="text-[11px] text-rose-300 font-mono leading-relaxed pt-1.5 border-t border-rose-500/20">
                      ⚠️ {testResult.error}
                    </p>
                  )}
                </div>
              )}

              {/* Live Diagnostics Card */}
              {diagnostics && !testResult && (
                <div className="p-3.5 rounded-xl sabaa-well space-y-2 text-xs">
                  <div className="flex justify-between items-center text-slate-400">
                    <span>{isRTL ? 'حالة المقبس' : 'Socket Status'}:</span>
                    <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                      diagnostics.status === 'connected' || diagnostics.authVerified
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-rose-500/15 text-rose-400'
                    }`}>
                      {diagnostics.status === 'connected' || diagnostics.authVerified ? 'CONNECTED' : (diagnostics.status?.toUpperCase() || 'DISCONNECTED')}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-slate-400">
                    <span>{isRTL ? 'الرصيد' : 'Balance'}:</span>
                    <span className="text-amber-300 font-mono tabular-nums font-bold">
                      {diagnostics.account?.balance !== null && diagnostics.account?.balance !== undefined
                        ? `$${diagnostics.account.balance.toFixed(2)}`
                        : '--'}
                    </span>
                  </div>
                  {diagnostics.authError && (
                    <div className="pt-1 text-[11px] text-rose-400 font-mono">
                      ⚠️ {diagnostics.authError}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'audio' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-4 rounded-xl sabaa-well">
                <div className="flex items-center gap-3">
                  <Volume2 className="w-5 h-5 text-amber-400" />
                  <div>
                    <h4 className="text-xs font-bold text-slate-100">
                      {isRTL ? 'التنبيهات الصوتية الحية' : 'Live Voice & Sound Chimes'}
                    </h4>
                    <p className="text-[11px] text-slate-400">
                      {isRTL ? 'نطق فوري عند توليد إشارة صعود أو هبوط قوية' : 'Vocal callouts for high confidence UP / DOWN signals'}
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={audioEnabled}
                  onChange={(e) => setAudioEnabled(e.target.checked)}
                  className="w-4 h-4 accent-amber-500 rounded cursor-pointer"
                />
              </div>
            </div>
          )}

          {activeTab === 'risk' && (
            <div className="space-y-3 text-xs">
              <div className="p-4 rounded-xl sabaa-well space-y-2">
                <h4 className="font-bold text-slate-100">{isRTL ? 'إدارة رأس المال الذكية' : 'Smart Capital Preservation'}</h4>
                <p className="text-slate-400 text-[11px] leading-relaxed">
                  {isRTL ? 'حظر الصفقات في حال حدوث تقلبات عنيفة أو تضارب في مؤشرات الاتجاه' : 'Circuit breaker triggers when market regime exhibits high volatility or strategy divergence'}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-white/[0.08] bg-[#060A12] flex items-center justify-between gap-2">
          {onDisconnect ? (
            <button
              type="button"
              onClick={() => {
                setSession('');
                setUid('');
                setTestResult(null);
                onDisconnect();
              }}
              className="py-2.5 px-4 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-bold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{isRTL ? 'قطع الاتصال' : 'Disconnect'}</span>
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="py-2.5 px-4 rounded-xl sabaa-well hover:bg-white/[0.06] text-slate-300 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
            >
              {isRTL ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="sabaa-btn-gold py-2.5 px-5 rounded-xl text-xs flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              {savedSuccess ? (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isRTL ? 'تم الحفظ!' : 'Saved!'}</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>{isRTL ? 'حفظ الإعدادات' : 'Save Settings'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
