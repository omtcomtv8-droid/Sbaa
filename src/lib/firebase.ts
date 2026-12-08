import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onIdTokenChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  deleteDoc,
  getDocFromServer,
  Firestore,
} from 'firebase/firestore';
import configJson from '../../firebase-applet-config.json';
import { safeStorage } from './safeStorage';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const app = getApps().length === 0 ? initializeApp(configJson) : getApp();

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let firestoreDb: Firestore | null = null;
try {
  const dbId =
    configJson.firestoreDatabaseId && configJson.firestoreDatabaseId !== '(default)'
      ? configJson.firestoreDatabaseId
      : undefined;
  firestoreDb = dbId ? getFirestore(app, dbId) : getFirestore(app);
} catch (e) {
  console.warn('[Firebase] Firestore init warning:', e);
}

export const db = firestoreDb;

export async function testConnection(): Promise<void> {
  if (!firestoreDb) return;
  try {
    await getDocFromServer(doc(firestoreDb, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration. Firestore client is offline.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

function formatFirebaseAuthError(err: any): string {
  const code = String(err?.code || '');
  const rawMsg = String(err?.message || '');
  if (code === 'auth/popup-blocked') {
    return 'تم حظر نافذة تسجيل الدخول المنبثقة من المتصفح. يرجى السماح بالنوافذ المنبثقة لهذا الموقع ثم إعادة المحاولة.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'تم إغلاق نافذة اختيار حساب Google قبل إتمام تسجيل الدخول.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'هذا النطاق غير مضاف في قائمة النطاقات المصرح بها في إعدادات Firebase Auth (Authorized Domains).';
  }
  if (code === 'auth/network-request-failed') {
    return 'تعذر الاتصال بخدمة المصادقة. يرجى التحقق من اتصال الإنترنت والمحاولة مجدداً.';
  }
  return rawMsg || 'تعذر إتمام تسجيل الدخول بحساب Google.';
}

export async function signInWithGoogle(): Promise<{ user?: FirebaseUser; error?: string }> {
  try {
    googleProvider.setCustomParameters({ prompt: 'select_account' });
    const result = await signInWithPopup(auth, googleProvider);
    return { user: result.user };
  } catch (err: any) {
    console.warn('[Firebase Auth] signInWithPopup error or popup closed:', err?.code || err?.message);
    return { error: formatFirebaseAuthError(err) };
  }
}

export async function switchGoogleAccount(): Promise<{ user?: FirebaseUser; error?: string }> {
  try {
    googleProvider.setCustomParameters({ prompt: 'select_account' });
    const result = await signInWithPopup(auth, googleProvider);
    return { user: result.user };
  } catch (err: any) {
    console.warn('[Firebase Auth] switchGoogleAccount error:', err?.code || err?.message);
    return { error: formatFirebaseAuthError(err) };
  }
}

export async function logOut(): Promise<void> {
  try {
    await signOut(auth);
  } catch (err) {
    console.warn('[Firebase Auth] signOut error:', err);
  }
}

export interface UserConnectionConfig {
  session?: string;
  isDemo?: boolean;
  endpoint?: string;
  poUid?: string;
  accountUid?: string;
  status?: string;
  [key: string]: any;
}

export async function saveUserConnectionConfig(
  uid: string,
  config: UserConnectionConfig
): Promise<void> {
  if (!uid) return;
  if (auth.currentUser && auth.currentUser.uid !== uid) return;

  const validStatuses = ['connected', 'disconnected', 'connecting', 'failed'] as const;
  const rawStatus = String(config.status || 'connected');
  const safeStatus = (validStatuses as readonly string[]).includes(rawStatus) ? rawStatus : 'connected';
  const safeEndpoint = String(
    config.endpoint || 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket'
  ).slice(0, 500);
  const safeAccountUid = String(config.accountUid || '').slice(0, 128);
  const safeIsDemo = Boolean(config.isDemo);

  const sanitizedLocal: UserConnectionConfig = {
    endpoint: safeEndpoint,
    isDemo: safeIsDemo,
    accountUid: safeAccountUid,
    sessionTokenMasked: config.sessionTokenMasked ? String(config.sessionTokenMasked).slice(0, 64) : undefined,
    demoBalance:
      typeof config.demoBalance === 'number' && Number.isFinite(config.demoBalance) && config.demoBalance >= 0
        ? Math.min(config.demoBalance, 10000000)
        : undefined,
    status: safeStatus,
    updatedAt: new Date().toISOString(),
  };

  safeStorage.setLocalItem(`po_config_${uid}`, JSON.stringify(sanitizedLocal));
  if (!firestoreDb || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const path = `users/${uid}/connections/pocket_option`;
  try {
    const ref = doc(firestoreDb, 'users', uid, 'connections', 'pocket_option');
    const firestorePayload: Record<string, any> = {
      userId: uid,
      endpoint: sanitizedLocal.endpoint,
      isDemo: safeIsDemo,
      accountUid: sanitizedLocal.accountUid,
      status: sanitizedLocal.status,
      updatedAt: sanitizedLocal.updatedAt,
    };
    if (sanitizedLocal.sessionTokenMasked) {
      firestorePayload.sessionTokenMasked = sanitizedLocal.sessionTokenMasked;
    }
    if (typeof sanitizedLocal.demoBalance === 'number') {
      firestorePayload.demoBalance = sanitizedLocal.demoBalance;
    }
    await setDoc(ref, firestorePayload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function getUserConnectionConfig(
  uid: string
): Promise<UserConnectionConfig | null> {
  if (!uid) return null;
  if (auth.currentUser && auth.currentUser.uid !== uid) return null;
  const local = safeStorage.getLocalItem(`po_config_${uid}`);
  if (local) {
    try {
      const parsed = JSON.parse(local);
      if (parsed && typeof parsed === 'object') {
        const { session: _droppedSession, ...safeParsed } = parsed;
        return safeParsed as UserConnectionConfig;
      }
    } catch {}
  }
  if (!firestoreDb || !auth.currentUser || auth.currentUser.uid !== uid) return null;
  const path = `users/${uid}/connections/pocket_option`;
  try {
    const ref = doc(firestoreDb, 'users', uid, 'connections', 'pocket_option');
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as any;
      if (data.userId && data.userId !== uid) return null;
      const { session: _droppedSession, ...safeData } = data;
      return safeData as UserConnectionConfig;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
  return null;
}

export async function getCurrentIdToken(forceRefresh = false): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch (err) {
    console.warn('[Firebase Auth] getIdToken warning:', err);
    return null;
  }
}

export function onFirebaseIdTokenChanged(cb: (token: string | null) => void): () => void {
  return onIdTokenChanged(auth, async (fbUser) => {
    if (!fbUser) {
      cb(null);
      return;
    }
    try {
      const tok = await fbUser.getIdToken();
      cb(tok || null);
    } catch {
      cb(null);
    }
  });
}

export interface FirestoreUserProfileInput {
  email?: string;
  displayName?: string;
  role?: 'trader' | 'admin' | 'guest';
  status?: 'ACTIVE' | 'DISABLED';
  activeActivationId?: string | null;
  activeExpiresAt?: string | null;
  activeCode?: string | null;
  lastLoginAt?: string;
}

export async function syncUserProfileToFirestore(
  uid: string,
  profile: FirestoreUserProfileInput
): Promise<void> {
  if (!uid || !firestoreDb || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const path = `users/${uid}`;
  const ref = doc(firestoreDb, 'users', uid);

  let existingCreatedAt: string | undefined;
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      if (typeof data?.createdAt === 'string' && data.createdAt.length > 0) {
        existingCreatedAt = data.createdAt;
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  const nowIso = new Date().toISOString();
  const payload: Record<string, string> = {
    uid,
    createdAt: existingCreatedAt || nowIso,
    updatedAt: nowIso,
  };

  if (profile.email && typeof profile.email === 'string') {
    payload.email = profile.email.slice(0, 254);
  }
  if (profile.displayName && typeof profile.displayName === 'string') {
    payload.displayName = profile.displayName.slice(0, 128);
  }
  if (profile.role === 'trader' || profile.role === 'admin' || profile.role === 'guest') {
    payload.role = profile.role;
  }
  if (profile.status === 'ACTIVE' || profile.status === 'DISABLED') {
    payload.status = profile.status;
  }
  if (profile.activeActivationId && typeof profile.activeActivationId === 'string') {
    payload.activeActivationId = profile.activeActivationId.slice(0, 128);
  }
  if (profile.activeExpiresAt && typeof profile.activeExpiresAt === 'string') {
    payload.activeExpiresAt = profile.activeExpiresAt.slice(0, 64);
  }
  if (profile.activeCode && typeof profile.activeCode === 'string') {
    payload.activeCode = profile.activeCode.slice(0, 64);
  }
  if (profile.lastLoginAt && typeof profile.lastLoginAt === 'string') {
    payload.lastLoginAt = profile.lastLoginAt.slice(0, 64);
  } else {
    payload.lastLoginAt = nowIso;
  }

  try {
    await setDoc(ref, payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveTradeOrderToFirestore(uid: string, order: any): Promise<void> {
  if (!uid || !firestoreDb || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const orderId =
    String(order?.id || order?.orderId || `order_${Date.now()}`)
      .replace(/[/\\\x00-\x1f\x7f]/g, '_')
      .trim()
      .slice(0, 128) || `order_${Date.now()}`;
  const path = `users/${uid}/orders/${orderId}`;
  try {
    const ref = doc(firestoreDb, 'users', uid, 'orders', orderId);
    const rawDir = String(order?.direction || (order?.action === 'put' || order?.action === 'sell' ? 'SELL' : 'BUY')).toUpperCase();
    const direction = rawDir === 'SELL' ? 'SELL' : 'BUY';
    const rawAmt = Number(order?.amount);
    const amount = Number.isFinite(rawAmt) && rawAmt > 0 ? Math.min(100000, Math.round(rawAmt * 100) / 100) : 1;
    const rawStatus = String(order?.status || 'EXECUTED').toUpperCase();
    const status = (['PENDING', 'EXECUTED', 'CLOSED', 'REJECTED'] as const).includes(rawStatus as any)
      ? rawStatus
      : 'EXECUTED';
    const cleanPayload: Record<string, any> = {
      orderId,
      userId: uid,
      symbol: (String(order?.symbol || order?.asset || 'EURUSD_otc').trim() || 'EURUSD_otc').slice(0, 64),
      direction,
      amount,
      status,
      timestamp: String(order?.timestamp || new Date().toISOString()).slice(0, 64),
    };
    const entryPrice = Number(order?.entryPrice);
    if (order?.entryPrice !== undefined && Number.isFinite(entryPrice)) {
      cleanPayload.entryPrice = entryPrice;
    }
    const timeframe = Number(order?.timeframe);
    if (order?.timeframe !== undefined && Number.isFinite(timeframe) && timeframe > 0 && timeframe <= 86400) {
      cleanPayload.timeframe = Math.round(timeframe);
    }
    await setDoc(ref, cleanPayload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export interface UserSsdConnectionMetadata {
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
  session_token_masked?: string;
  session_masked?: string;
  demo_balance?: number | null;
}

export async function saveUserSsdConnectionToFirestore(
  uid: string,
  metadata: Partial<UserSsdConnectionMetadata>
): Promise<void> {
  if (!uid || !firestoreDb || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const path = `user_ssd_connections/${uid}`;
  const ref = doc(firestoreDb, 'user_ssd_connections', uid);

  let existingCreatedAt: string | undefined;
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      if (typeof data?.created_at === 'string' && data.created_at.length > 0) {
        existingCreatedAt = data.created_at;
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  const nowIso = new Date().toISOString();
  const validStatuses = ['CONNECTED', 'DISCONNECTED', 'FAILED', 'CONNECTING'] as const;
  const statusRaw = String(metadata.connection_status || 'CONNECTED').toUpperCase();
  const safeStatus = (validStatuses as readonly string[]).includes(statusRaw)
    ? (statusRaw as UserSsdConnectionMetadata['connection_status'])
    : 'CONNECTED';
  const safeAccountType: 'REAL' | 'DEMO' = metadata.account_type === 'DEMO' ? 'DEMO' : 'REAL';
  const rawAccountRef =
    typeof metadata.account_reference === 'string' && metadata.account_reference.trim().length > 0
      ? metadata.account_reference.trim()
      : uid.slice(0, 16);

  const payload: Record<string, any> = {
    id: uid,
    user_id: uid,
    provider: 'pocket_option',
    account_reference: rawAccountRef.slice(0, 64),
    connection_status: safeStatus,
    account_type: safeAccountType,
    created_at: existingCreatedAt || metadata.created_at || nowIso,
    updated_at: nowIso,
  };

  if (metadata.last_verified_at && typeof metadata.last_verified_at === 'string') {
    payload.last_verified_at = metadata.last_verified_at.slice(0, 64);
  }
  if (metadata.endpoint && typeof metadata.endpoint === 'string') {
    payload.endpoint = metadata.endpoint.slice(0, 256);
  }
  const maskedPreview = metadata.session_token_masked || metadata.session_masked;
  if (maskedPreview && typeof maskedPreview === 'string') {
    payload.session_token_masked = maskedPreview.slice(0, 64);
  }
  if (typeof metadata.demo_balance === 'number' && Number.isFinite(metadata.demo_balance) && metadata.demo_balance >= 0) {
    payload.demo_balance = Math.min(metadata.demo_balance, 10000000);
  }

  try {
    await setDoc(ref, payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function getUserSsdConnectionFromFirestore(
  uid: string
): Promise<UserSsdConnectionMetadata | null> {
  if (!uid || !firestoreDb || !auth.currentUser || auth.currentUser.uid !== uid) return null;
  const path = `user_ssd_connections/${uid}`;
  try {
    const ref = doc(firestoreDb, 'user_ssd_connections', uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as any;
    if (data?.user_id && data.user_id !== uid) return null;
    return data as UserSsdConnectionMetadata;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function deleteUserSsdConnectionFromFirestore(uid: string): Promise<void> {
  if (!uid || !firestoreDb || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const path = `user_ssd_connections/${uid}`;
  try {
    const ref = doc(firestoreDb, 'user_ssd_connections', uid);
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

