import React, { useState, useEffect, useCallback } from 'react';
import {
  Key,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Trash2,
  ShieldCheck,
  Eye,
  EyeOff,
  PowerOff,
  DollarSign,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { safeFetchJson } from '../utils/safeFetch';
import { parsePocketOptionTokenInput } from '../lib/pocketOptionTokenParser';
import { deleteUserSsdConnectionFromFirestore, saveUserSsdConnectionToFirestore } from '../lib/firebase';

interface UserSsdConnectionView {
  id: string;
  user_id: string;
  provider: 'pocket_option';
  account_reference?: string;
  connection_status: 'CONNECTED' | 'DISCONNECTED' | 'FAILED' | 'CONNECTING';
  account_type: 'REAL' | 'DEMO';
  created_at: string;
  updated_at: string;
  last_verified_at?: string | null;
  endpoint?: string;
  session_masked?: string;
  demo_balance?: number | null;
}

interface UserApiKeySectionProps {
  onConnectionChanged?: () => void;
}

export const UserApiKeySection: React.FC<UserApiKeySectionProps> = ({ onConnectionChanged }) => {
  const { sessionToken, user } = useAuth();
  const { isRTL } = useLanguage();

  const [platformToken, setPlatformToken] = useState('');
  const [accountUid, setAccountUid] = useState('');
  const [endpoint, setEndpoint] = useState('wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket');
  const [showToken, setShowToken] = useState(false);

  const [connection, setConnection] = useState<UserSsdConnectionView | null>(null);
  const [demoBalance, setDemoBalance] = useState<number | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshingBalance, setIsRefreshingBalance] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const fetchConnectionState = useCallback(async () => {
    if (!sessionToken) {
      setConnection(null);
      setDemoBalance(null);
      setAccountUid('');
      setPlatformToken('');
      return;
    }
    setIsLoading(true);
    try {
      const res = await safeFetchJson<any>('/api/ssd/connection', {
        headers: { 'x-session-token': sessionToken },
      });
      if (res.ok && res.data?.success && res.data?.connection) {
        const conn = res.data.connection as UserSsdConnectionView;
        setConnection(conn);
        if (conn.account_reference && /^\d+$/.test(String(conn.account_reference).trim())) {
          setAccountUid(String(conn.account_reference).trim());
        }
        if (conn.endpoint) setEndpoint(conn.endpoint);
        const bal =
          typeof res.data?.diagnostics?.account?.balance === 'number'
            ? res.data.diagnostics.account.balance
            : typeof conn.demo_balance === 'number'
            ? conn.demo_balance
            : null;
        setDemoBalance(conn.connection_status === 'CONNECTED' ? bal : null);
        setBalanceError(
          conn.connection_status === 'CONNECTED' ? null : 'يرجى ربط حساب SSD الخاص بك أولًا'
        );
      } else {
        setConnection(null);
        setDemoBalance(null);
        setBalanceError('يرجى ربط حساب SSD الخاص بك أولًا');
      }
    } catch {
      // keep clean state
    } finally {
      setIsLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    setConnection(null);
    setDemoBalance(null);
    setBalanceError(null);
    setPlatformToken('');
    setAccountUid('');
    setMessage(null);
    setConfirmingDelete(false);
    void fetchConnectionState();
  }, [sessionToken, user?.uid, fetchConnectionState]);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken) return;
    if (!platformToken.trim()) {
      setMessage({
        text: isRTL ? 'يرجى إدخال رمز جلسة SSD الخاص بحسابك أولًا.' : 'Please enter your SSD session token.',
        type: 'error',
      });
      return;
    }

    const cleanFieldUid = /^\d+$/.test(accountUid.trim()) ? accountUid.trim() : '';
    const parsed = parsePocketOptionTokenInput(platformToken, cleanFieldUid);
    const cleanToken = platformToken.trim() || parsed.cleanSession;
    const effectiveUid = cleanFieldUid || (parsed.detectedUid ? String(parsed.detectedUid) : '');

    setIsSaving(true);
    setMessage(null);

    try {
      const res = await safeFetchJson<any>('/api/ssd/connect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-session-token': sessionToken,
        },
        body: JSON.stringify({
          sessionToken: cleanToken,
          endpoint,
          uid: effectiveUid || undefined,
          isDemo: false,
          mode: 'REAL',
        }),
      });

      setIsSaving(false);

      if (res.ok && res.data?.success) {
        const conn = res.data.connection as UserSsdConnectionView | undefined;
        if (conn) {
          setConnection(conn);
          if (user?.uid) {
            void saveUserSsdConnectionToFirestore(user.uid, conn).catch(() => {});
          }
        }
        const bal =
          typeof res.data.balance === 'number'
            ? res.data.balance
            : typeof conn?.demo_balance === 'number'
            ? conn.demo_balance
            : null;
        setDemoBalance(bal);
        setBalanceError(null);
        setPlatformToken('');
        setMessage({
          text: isRTL
            ? 'تم التحقق من ربط حساب SSD الشخصي وحفظه بنجاح لحسابك فقط.'
            : 'Your isolated personal SSD account has been verified and connected.',
          type: 'success',
        });
        onConnectionChanged?.();
      } else {
        setMessage({
          text:
            res.data?.error ||
            res.error ||
            (isRTL ? 'تعذر التحقق من اتصال SSD الخاص بك.' : 'Failed to verify SSD connection.'),
          type: 'error',
        });
        void fetchConnectionState();
      }
    } catch (err: any) {
      setIsSaving(false);
      setMessage({
        text: err?.message || (isRTL ? 'خطأ في الاتصال بالخادم' : 'Connection error'),
        type: 'error',
      });
    }
  };

  const handleRefreshBalance = async () => {
    if (!sessionToken) return;
    setIsRefreshingBalance(true);
    setBalanceError(null);
    try {
      const res = await safeFetchJson<any>('/api/ssd/balance', {
        headers: { 'x-session-token': sessionToken },
      });
      if (res.ok && res.data?.success && typeof res.data?.balance === 'number') {
        setDemoBalance(res.data.balance);
        setBalanceError(null);
        if (res.data.connection) {
          setConnection(res.data.connection);
        }
      } else {
        setDemoBalance(null);
        setBalanceError(res.data?.error || res.error || 'يرجى ربط حساب SSD الخاص بك أولًا');
      }
    } catch (err: any) {
      setBalanceError(err?.message || 'تعذر جلب رصيد الحساب.');
    } finally {
      setIsRefreshingBalance(false);
    }
  };

  const handleDisconnect = async () => {
    if (!sessionToken) return;
    setIsDisconnecting(true);
    setMessage(null);
    try {
      const res = await safeFetchJson<any>('/api/ssd/disconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-session-token': sessionToken,
        },
        body: JSON.stringify({ deleteRecord: false }),
      });
      if (res.ok && res.data?.success) {
        setConnection(res.data.connection || null);
        setDemoBalance(null);
        setBalanceError('يرجى ربط حساب SSD الخاص بك أولًا');
        if (user?.uid && res.data.connection) {
          void saveUserSsdConnectionToFirestore(user.uid, res.data.connection).catch(() => {});
        }
        setMessage({
          text: isRTL ? 'تم قطع اتصال حساب SSD الخاص بك بأمان.' : 'Your SSD connection has been disconnected.',
          type: 'success',
        });
        onConnectionChanged?.();
      }
    } finally {
      setIsDisconnecting(false);
    }
  };

  const handleDelete = async () => {
    if (!sessionToken) return;
    try {
      const res = await safeFetchJson<any>('/api/ssd/connection', {
        method: 'DELETE',
        headers: { 'x-session-token': sessionToken },
      });
      if (res.ok && res.data?.success) {
        setConnection(null);
        setDemoBalance(null);
        setBalanceError('يرجى ربط حساب SSD الخاص بك أولًا');
        setPlatformToken('');
        setAccountUid('');
        setConfirmingDelete(false);
        if (user?.uid) {
          void deleteUserSsdConnectionFromFirestore(user.uid).catch(() => {});
        }
        setMessage({
          text: isRTL ? 'تم حذف ربط حساب SSD الخاص بك نهائياً.' : 'Your SSD connection record was removed.',
          type: 'success',
        });
        onConnectionChanged?.();
      } else {
        setMessage({
          text: res.data?.error || res.error || (isRTL ? 'فشل حذف البيانات' : 'Failed to remove connection'),
          type: 'error',
        });
      }
    } catch (err: any) {
      setMessage({
        text: err?.message || (isRTL ? 'خطأ أثناء الحذف' : 'Error removing connection'),
        type: 'error',
      });
    }
  };

  const isConnected = connection?.connection_status === 'CONNECTED';

  return (
    <div
      className="p-4 sm:p-6 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-5 text-slate-200 text-xs"
      dir={isRTL ? 'rtl' : 'ltr'}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
            <Key className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-black text-slate-100">
              {isRTL ? 'ربط حساب SSD الشخصي المعزول' : 'Isolated Personal SSD Connection'}
            </h3>
            <p className="text-[11px] text-slate-400">
              {isRTL
                ? 'كل مستخدم يمتلك اتصال SSD مشفّر ومستقل تماماً مرتبطاً برصيده الحقيقي المباشر'
                : 'Each user owns an independent encrypted SSD connection bound to their own live balance'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isLoading && <RefreshCw className="w-3.5 h-3.5 animate-spin text-slate-400" />}
          <span
            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border flex items-center gap-1.5 ${
              isConnected
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                : 'bg-slate-800 text-slate-300 border-slate-700'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>
              {isConnected
                ? isRTL
                  ? 'متصل (REAL)'
                  : 'CONNECTED (REAL)'
                : isRTL
                ? 'غير مربوط'
                : 'UNLINKED'}
            </span>
          </span>
        </div>
      </div>

      {message && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
            message.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
          }`}
        >
          {message.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{message.text}</span>
        </div>
      )}

      {/* Unlinked / Disconnected Prompt (Zero fake $10,000 balance) */}
      {!isConnected && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <div className="font-bold text-xs">{balanceError || 'يرجى ربط حساب SSD الخاص بك أولًا'}</div>
              <div className="text-[11px] text-amber-200/75 mt-0.5">
                {isRTL
                  ? 'لا يتم استخدام أي حساب مشترك أو رصيد وهمي؛ يجب ربط رمز SSD الخاص بك لعرض رصيدك الفعلي.'
                  : 'No shared or synthetic balance is used; link your own SSD token to fetch your live balance.'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Existing User SSD Connection Metadata Card */}
      {connection && (
        <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] font-mono">
            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
              <span className="text-slate-400">{isRTL ? 'الرمز المقنّع:' : 'Masked Token:'}</span>
              <span className="text-amber-400 font-bold">{connection.session_masked || '********'}</span>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
              <span className="text-slate-400">{isRTL ? 'نوع الحساب:' : 'Account Type:'}</span>
              <span className="font-bold text-amber-300">
                REAL LIVE
              </span>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
              <span className="text-slate-400">{isRTL ? 'مرجع الحساب:' : 'Account Ref:'}</span>
              <span className="text-slate-200 font-bold">{connection.account_reference || 'N/A'}</span>
            </div>
            <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
              <span className="text-slate-400">{isRTL ? 'الرصيد الفعلي:' : 'Live Balance:'}</span>
              <span className="text-emerald-400 font-bold tabular-nums">
                {isConnected && demoBalance !== null ? `$${demoBalance.toFixed(2)}` : '--'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[10px] text-slate-500 font-mono">
              {connection.last_verified_at
                ? `${isRTL ? 'آخر تحقق:' : 'Last verified:'} ${new Date(connection.last_verified_at).toLocaleString()}`
                : ''}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRefreshBalance}
                disabled={isRefreshingBalance}
                className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <DollarSign className="w-3.5 h-3.5" />
                <span>
                  {isRefreshingBalance
                    ? isRTL
                      ? 'جاري الجلب...'
                      : 'Fetching...'
                    : isRTL
                    ? 'تحديث الرصيد الفعلي'
                    : 'Refresh Live Balance'}
                </span>
              </button>

              {isConnected && (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={isDisconnecting}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <PowerOff className="w-3.5 h-3.5" />
                  <span>{isRTL ? 'قطع الاتصال' : 'Disconnect'}</span>
                </button>
              )}

              {confirmingDelete ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                  >
                    {isRTL ? 'تأكيد الحذف' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                  >
                    {isRTL ? 'إلغاء' : 'Cancel'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(true)}
                  className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isRTL ? 'حذف الربط' : 'Delete Link'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Connect / Reconnect Form */}
      <form onSubmit={handleConnect} className="space-y-4">
        <div>
          <label className="block font-bold text-slate-300 mb-1">
            {isRTL ? 'توكن جلسة Pocket Option (SSD Session):' : 'Pocket Option Session Token (SSD):'}
          </label>
          <div className="relative">
            <input
              type={showToken ? 'text' : 'password'}
              dir="ltr"
              value={platformToken}
              onChange={(e) => {
                const val = e.target.value;
                setPlatformToken(val);
                const parsed = parsePocketOptionTokenInput(val, null);
                if (parsed.detectedUid && parsed.detectedUid > 0) {
                  setAccountUid(String(parsed.detectedUid));
                }
              }}
              placeholder='42["auth",{"session":"...","isDemo":0,"uid":...}]'
              className="w-full py-2.5 px-3 bg-slate-950 border border-slate-700 rounded-xl text-xs sm:text-sm text-slate-200 focus:outline-none focus:border-amber-500 font-mono"
            />
            <button
              type="button"
              onClick={() => setShowToken(!showToken)}
              className={`absolute top-2.5 p-1 text-slate-400 hover:text-slate-200 cursor-pointer ${
                isRTL ? 'left-2.5' : 'right-2.5'
              }`}
            >
              {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block font-bold text-slate-300 mb-1">
              {isRTL ? 'معرف الحساب (UID اختياري):' : 'Account UID (Optional):'}
            </label>
            <input
              type="text"
              dir="ltr"
              inputMode="numeric"
              value={accountUid}
              onChange={(e) => setAccountUid(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="e.g. 98148605"
              className="w-full py-2 px-3 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200 font-mono"
            />
          </div>

          <div>
            <label className="block font-bold text-slate-300 mb-1">
              {isRTL ? 'وضع التشغيل:' : 'Account Mode:'}
            </label>
            <div className="py-2 px-3 rounded-xl border text-xs font-mono font-bold bg-amber-500/20 border-amber-500/50 text-amber-300 text-center">
              REAL LIVE
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={isSaving}
          className="w-full py-3 rounded-xl sabaa-btn-gold text-xs sm:text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
        >
          {isSaving ? (
            <div className="w-4 h-4 border-2 border-slate-900 border-t-transparent rounded-full animate-spin" />
          ) : (
            <>
              <ShieldCheck className="w-4 h-4" />
              <span>
                {isConnected
                  ? isRTL
                    ? 'إعادة ربط وتحديث SSD الخاص بك'
                    : 'Reconnect & Update Your SSD'
                  : isRTL
                  ? 'ربط والتحقق من حساب SSD الخاص بك'
                  : 'Connect & Verify Your SSD'}
              </span>
            </>
          )}
        </button>
      </form>
    </div>
  );
};
