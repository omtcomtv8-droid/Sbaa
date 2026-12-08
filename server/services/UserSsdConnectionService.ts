import fs from 'fs';
import path from 'path';
import {
  UserSsdConnectionRecord,
  UserSsdConnectionStatus,
  UserSsdSecretRecord,
} from '../types/authSystemTypes';
import {
  decryptSecret,
  encryptSecret,
  extractSsdMetadata,
  maskSecret,
  maskUid,
} from '../utils/cryptoVault';
import { PocketOptionService } from '../PocketOptionService';
import { dbService } from './DatabaseService';
import { firestoreRest } from './FirestoreRestService';
import { workspaceManager, UserWorkspace } from './UserWorkspaceManager';

export const NO_SSD_MESSAGE = 'يرجى ربط حساب SSD الخاص بك أولًا';
export const CROSS_USER_FORBIDDEN_MESSAGE = 'غير مصرح بالوصول إلى بيانات مستخدم آخر.';

const CONNECTIONS_FILE_PATH = path.resolve(process.cwd(), '.data', 'user_ssd_connections.json');
const SECRETS_FILE_PATH = path.resolve(process.cwd(), '.data', 'user_ssd_secrets.json');
const DEFAULT_PO_ENDPOINT = 'wss://api-eu.po.market/socket.io/?EIO=4&transport=websocket';

function sanitizeConnectionRecord(
  raw: any,
  verifiedUserId: string
): UserSsdConnectionRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const uid = String(raw.user_id || raw.id || '').trim();
  if (!uid || uid !== verifiedUserId) return null;

  const allowedStatuses: UserSsdConnectionStatus[] = [
    'CONNECTED',
    'CONNECTING',
    'DISCONNECTED',
    'FAILED',
    'EXPIRED',
  ];
  const status = allowedStatuses.includes(raw.connection_status)
    ? (raw.connection_status as UserSsdConnectionStatus)
    : 'DISCONNECTED';

  const bal =
    raw.demo_balance !== null &&
    raw.demo_balance !== undefined &&
    Number.isFinite(Number(raw.demo_balance))
      ? Math.round(Number(raw.demo_balance) * 100) / 100
      : null;

  return {
    id: verifiedUserId,
    user_id: verifiedUserId,
    provider: 'pocket_option',
    account_reference: String(raw.account_reference || '****').slice(0, 64),
    connection_status: status,
    account_type: raw.account_type === 'DEMO' ? 'DEMO' : 'REAL',
    endpoint: String(raw.endpoint || DEFAULT_PO_ENDPOINT).slice(0, 256),
    session_token_masked: String(raw.session_token_masked || '****').slice(0, 64),
    demo_balance: bal,
    last_error: raw.last_error ? String(raw.last_error).slice(0, 300) : null,
    created_at: String(raw.created_at || new Date().toISOString()),
    updated_at: String(raw.updated_at || new Date().toISOString()),
    last_verified_at: raw.last_verified_at ? String(raw.last_verified_at) : null,
  };
}

export class CrossUserAccessError extends Error {
  public readonly statusCode = 403;
  public readonly errorCode = 'FORBIDDEN_CROSS_USER_ACCESS';

  constructor(message = CROSS_USER_FORBIDDEN_MESSAGE) {
    super(message);
    this.name = 'CrossUserAccessError';
  }
}

export class UserSsdConnectionService {
  private static instance: UserSsdConnectionService;
  private connections = new Map<string, UserSsdConnectionRecord>();
  private secrets = new Map<string, UserSsdSecretRecord>();
  private restorePromises = new Map<string, Promise<UserSsdConnectionRecord | null>>();

  private constructor() {
    this.loadFromDisk();
  }

  public static getInstance(): UserSsdConnectionService {
    if (!UserSsdConnectionService.instance) {
      UserSsdConnectionService.instance = new UserSsdConnectionService();
    }
    return UserSsdConnectionService.instance;
  }

  public reloadFromDisk(): void {
    this.connections.clear();
    this.secrets.clear();
    this.restorePromises.clear();
    this.loadFromDisk();
  }

  private ensureDataDir(): void {
    const dir = path.resolve(process.cwd(), '.data');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private loadFromDisk(): void {
    try {
      if (fs.existsSync(CONNECTIONS_FILE_PATH)) {
        const raw = fs.readFileSync(CONNECTIONS_FILE_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (const [uid, rec] of Object.entries<any>(parsed)) {
            const clean = sanitizeConnectionRecord(rec, uid);
            if (clean) {
              this.connections.set(uid, clean);
            }
          }
        }
      }
    } catch (err) {
      console.warn('[UserSsdConnectionService] Notice loading connections:', err);
    }

    try {
      if (fs.existsSync(SECRETS_FILE_PATH)) {
        const raw = fs.readFileSync(SECRETS_FILE_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          for (const [uid, rec] of Object.entries<any>(parsed)) {
            if (
              rec &&
              typeof rec === 'object' &&
              rec.user_id === uid &&
              typeof rec.encrypted_ssd === 'string' &&
              rec.encrypted_ssd.trim().length > 0
            ) {
              this.secrets.set(uid, {
                user_id: uid,
                encrypted_ssd: rec.encrypted_ssd,
                endpoint: String(rec.endpoint || DEFAULT_PO_ENDPOINT),
                account_uid: String(rec.account_uid || ''),
                provider: 'pocket_option',
                updated_at: String(rec.updated_at || new Date().toISOString()),
              });
            }
          }
        }
      }
    } catch (err) {
      console.warn('[UserSsdConnectionService] Notice loading secrets:', err);
    }
  }

  private persistConnections(): void {
    try {
      this.ensureDataDir();
      const tmp = `${CONNECTIONS_FILE_PATH}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify(Object.fromEntries(this.connections.entries()), null, 2),
        'utf8'
      );
      fs.renameSync(tmp, CONNECTIONS_FILE_PATH);
    } catch (err) {
      console.warn('[UserSsdConnectionService] Persist connections warning:', err);
    }
  }

  private persistSecrets(): void {
    try {
      this.ensureDataDir();
      const tmp = `${SECRETS_FILE_PATH}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify(Object.fromEntries(this.secrets.entries()), null, 2),
        { encoding: 'utf8', mode: 0o600 }
      );
      fs.renameSync(tmp, SECRETS_FILE_PATH);
    } catch (err) {
      console.warn('[UserSsdConnectionService] Persist secrets warning:', err);
    }
  }

  /**
   * Verifies that the authenticated user is not trying to inspect or mutate another user's records.
   */
  public assertOwnership(verifiedUid: string, targetUserId?: string | null): void {
    if (!verifiedUid) {
      throw new CrossUserAccessError('Authenticated user is required');
    }
    if (targetUserId !== undefined && targetUserId !== null && String(targetUserId).trim() !== '') {
      if (String(targetUserId).trim() !== verifiedUid) {
        throw new CrossUserAccessError(CROSS_USER_FORBIDDEN_MESSAGE);
      }
    }
  }

  private async syncConnectionToFirestore(
    record: UserSsdConnectionRecord,
    firebaseIdToken?: string
  ): Promise<void> {
    if (!firebaseIdToken) return;
    try {
      await firestoreRest.setDocument(
        'user_ssd_connections',
        record.user_id,
        {
          id: record.id,
          user_id: record.user_id,
          provider: record.provider,
          account_reference: record.account_reference,
          connection_status: record.connection_status,
          account_type: record.account_type,
          endpoint: record.endpoint,
          session_token_masked: record.session_token_masked,
          demo_balance: record.demo_balance,
          last_error: record.last_error,
          created_at: record.created_at,
          updated_at: record.updated_at,
          last_verified_at: record.last_verified_at,
        },
        firebaseIdToken
      );
    } catch {
      // Firestore cloud sync is best-effort alongside local verified store
    }
  }

  private async syncLegacyCredentialView(
    record: UserSsdConnectionRecord,
    secretRecord: UserSsdSecretRecord | null
  ): Promise<void> {
    const existingCred = await dbService.getCredentials(record.user_id);
    if (!secretRecord) {
      await dbService.deleteCredentials(record.user_id);
      return;
    }

    const mappedStatus =
      record.connection_status === 'CONNECTED' || record.connection_status === 'CONNECTING'
        ? ('CONNECTED' as const)
        : record.connection_status === 'DISCONNECTED'
        ? ('DISCONNECTED' as const)
        : ('ERROR' as const);

    await dbService.saveCredentials({
      id: existingCred?.id || `cred_${record.user_id}`,
      userId: record.user_id,
      platform: 'pocket_option',
      sessionTokenMasked: record.session_token_masked,
      sessionTokenEncrypted: secretRecord.encrypted_ssd,
      hasToken: Boolean(secretRecord.encrypted_ssd),
      endpoint: record.endpoint,
      accountUid: record.account_reference,
      isDemo: record.account_type === 'DEMO',
      status: mappedStatus,
      lastTestedAt: record.last_verified_at || record.updated_at,
      lastError: record.last_error || undefined,
      createdAt: existingCred?.createdAt || record.created_at,
      updatedAt: record.updated_at,
    });
  }

  /**
   * Central resolver: returns ONLY the verified authenticated user's own SSD record.
   * ZERO fallback to admin, owner, global connection, or another user's record.
   */
  public async getUserConnection(
    verifiedUid: string,
    firebaseIdToken?: string
  ): Promise<UserSsdConnectionRecord | null> {
    const uid = String(verifiedUid || '').trim();
    if (!uid) return null;

    let record = this.connections.get(uid) || null;
    if (!record && firebaseIdToken) {
      const cloudRes = await firestoreRest.getDocument<UserSsdConnectionRecord>(
        'user_ssd_connections',
        uid,
        firebaseIdToken
      );
      if (cloudRes.status === 'OK') {
        const clean = sanitizeConnectionRecord(cloudRes.data, uid);
        if (clean) {
          this.connections.set(uid, clean);
          this.persistConnections();
          record = clean;
        }
      }
    }

    if (!record) return null;
    if (record.user_id !== uid) {
      throw new CrossUserAccessError(CROSS_USER_FORBIDDEN_MESSAGE);
    }

    const secret = this.secrets.get(uid);
    if (!secret || !secret.encrypted_ssd) {
      // No encrypted secret in vault => cannot act as an active linked connection
      if (record.connection_status === 'CONNECTED' || record.connection_status === 'CONNECTING') {
        record = {
          ...record,
          connection_status: 'DISCONNECTED',
          demo_balance: null,
          updated_at: new Date().toISOString(),
        };
        this.connections.set(uid, record);
        this.persistConnections();
      }
    }

    return { ...record };
  }

  public hasEncryptedSecret(verifiedUid: string): boolean {
    const sec = this.secrets.get(verifiedUid);
    if (!sec || !sec.encrypted_ssd) return false;
    return Boolean(decryptSecret(sec.encrypted_ssd));
  }

  private resolveEffectiveEndpoint(rawEndpoint?: string | null): string {
    const trimmed = typeof rawEndpoint === 'string' ? rawEndpoint.trim() : '';
    if (!trimmed) return DEFAULT_PO_ENDPOINT;
    if (trimmed.includes('demo-api-')) {
      return PocketOptionService.cleanEndpoint(trimmed.replace('demo-api-', 'api-'));
    }
    return PocketOptionService.cleanEndpoint(trimmed);
  }

  /**
   * Connects and verifies ONLY the authenticated user's own SSD using the official Pocket Option WebSocket handshake.
   * Defaults to REAL mode (isDemo: 0) unless DEMO mode is explicitly requested.
   */
  public async connectUserSsd(params: {
    userId: string;
    userEmail?: string;
    sessionToken?: string;
    endpoint?: string;
    uid?: string | number | null;
    isDemo?: boolean;
    mode?: 'REAL' | 'DEMO';
    attemptId?: string;
    timeoutMs?: number;
    firebaseIdToken?: string;
  }): Promise<{
    success: boolean;
    ok: boolean;
    state?: string;
    account?: any;
    balance: number | null;
    accountMode: 'REAL' | 'DEMO';
    isDemo: boolean;
    connection: UserSsdConnectionRecord | null;
    diagnostics: any;
    generation?: number;
    connectionId?: string | null;
    error?: string;
    errorCode?: string;
  }> {
    const verifiedUid = String(params.userId || '').trim();
    const fallbackMode: 'REAL' | 'DEMO' =
      params.mode === 'DEMO' || params.isDemo === true ? 'DEMO' : 'REAL';
    if (!verifiedUid) {
      return {
        success: false,
        ok: false,
        balance: null,
        accountMode: fallbackMode,
        isDemo: fallbackMode === 'DEMO',
        connection: null,
        diagnostics: null,
        error: 'Authenticated userId is required',
        errorCode: 'AUTHENTICATION_REQUIRED',
      };
    }

    const existingRecord = await this.getUserConnection(verifiedUid, params.firebaseIdToken);
    const existingSecret = this.secrets.get(verifiedUid);
    const rawInput = typeof params.sessionToken === 'string' ? params.sessionToken.trim() : '';

    const rawParamUid =
      params.uid !== undefined && params.uid !== null ? String(params.uid).trim() : '';
    const cleanParamUid = /^\d+$/.test(rawParamUid) && Number(rawParamUid) > 0 ? rawParamUid : '';
    const cleanExistingUid =
      existingSecret?.account_uid &&
      /^\d+$/.test(String(existingSecret.account_uid).trim()) &&
      Number(existingSecret.account_uid) > 0
        ? String(existingSecret.account_uid).trim()
        : '';

    let plaintextSession = '';
    let accountUidFromPayload = '';

    if (rawInput && rawInput !== 'preserved') {
      const extracted = extractSsdMetadata(rawInput, cleanParamUid || undefined);
      if (!extracted.cleanSession || extracted.cleanSession.length < 8) {
        return {
          success: false,
          ok: false,
          balance: null,
          accountMode: fallbackMode,
          isDemo: fallbackMode === 'DEMO',
          connection: existingRecord,
          diagnostics: workspaceManager.getWorkspace(verifiedUid)?.poService.getDiagnostics() || null,
          error: 'صيغة رمز جلسة SSD غير صالحة (يجب أن لا يقل عن 8 أحرف).',
          errorCode: 'INVALID_SSD',
        };
      }
      plaintextSession = extracted.cleanSession;
      accountUidFromPayload =
        extracted.accountUid && /^\d+$/.test(extracted.accountUid) && Number(extracted.accountUid) > 0
          ? extracted.accountUid
          : '';
    } else if (existingSecret?.encrypted_ssd) {
      const decrypted = decryptSecret(existingSecret.encrypted_ssd);
      if (!decrypted) {
        return {
          success: false,
          ok: false,
          balance: null,
          accountMode: fallbackMode,
          isDemo: fallbackMode === 'DEMO',
          connection: existingRecord,
          diagnostics: workspaceManager.getWorkspace(verifiedUid)?.poService.getDiagnostics() || null,
          error: NO_SSD_MESSAGE,
          errorCode: 'SSD_NOT_LINKED',
        };
      }
      plaintextSession = decrypted;
      accountUidFromPayload = cleanExistingUid;
    } else {
      return {
        success: false,
        ok: false,
        balance: null,
        accountMode: fallbackMode,
        isDemo: fallbackMode === 'DEMO',
        connection: existingRecord,
        diagnostics: workspaceManager.getWorkspace(verifiedUid)?.poService.getDiagnostics() || null,
        error: NO_SSD_MESSAGE,
        errorCode: 'SSD_NOT_LINKED',
      };
    }

    const parsedCreds = PocketOptionService.parseCredentials(
      plaintextSession,
      fallbackMode === 'DEMO',
      cleanParamUid
        ? Number(cleanParamUid)
        : accountUidFromPayload
        ? Number(accountUidFromPayload)
        : undefined
    );

    const requestedMode: 'REAL' | 'DEMO' =
      params.mode === 'DEMO' || params.isDemo === true
        ? 'DEMO'
        : params.mode === 'REAL' || params.isDemo === false
        ? 'REAL'
        : parsedCreds.detectedModeFromPayload || existingRecord?.account_type || 'REAL';

    const resolvedPoUid =
      cleanParamUid ||
      accountUidFromPayload ||
      (parsedCreds.uid && parsedCreds.uid > 0 ? String(parsedCreds.uid) : '') ||
      cleanExistingUid ||
      '';

    const effectiveEndpoint = this.resolveEffectiveEndpoint(
      params.endpoint || existingRecord?.endpoint || existingSecret?.endpoint
    );
    const nowIso = new Date().toISOString();

    const encryptedSsd = encryptSecret(plaintextSession);
    const secretRecord: UserSsdSecretRecord = {
      user_id: verifiedUid,
      encrypted_ssd: encryptedSsd,
      endpoint: effectiveEndpoint,
      account_uid: resolvedPoUid,
      provider: 'pocket_option',
      updated_at: nowIso,
    };
    this.secrets.set(verifiedUid, secretRecord);
    this.persistSecrets();

    const connectingRecord: UserSsdConnectionRecord = {
      id: verifiedUid,
      user_id: verifiedUid,
      provider: 'pocket_option',
      account_reference: maskUid(resolvedPoUid) || maskSecret(plaintextSession),
      connection_status: 'CONNECTING',
      account_type: requestedMode,
      endpoint: effectiveEndpoint,
      session_token_masked: maskSecret(plaintextSession),
      demo_balance: null,
      last_error: null,
      created_at: existingRecord?.created_at || nowIso,
      updated_at: nowIso,
      last_verified_at: existingRecord?.last_verified_at || null,
    };
    this.connections.set(verifiedUid, connectingRecord);
    this.persistConnections();

    const ws = workspaceManager.getOrCreateWorkspace(verifiedUid, params.userEmail);
    ws.marketDataStore.setAccountMode(requestedMode, ws.poService.getSessionGeneration());

    const handshakeRes = await ws.poService.connectWithHandshake({
      sessionToken: plaintextSession,
      isDemo: requestedMode === 'DEMO',
      endpoint: effectiveEndpoint,
      uid: resolvedPoUid || undefined,
      attemptId: params.attemptId,
      timeoutMs: params.timeoutMs ? Number(params.timeoutMs) : 15000,
    });

    const activeModeAfterHandshake: 'REAL' | 'DEMO' =
      ws.poService.getAccountMode() === 'DEMO' ? 'DEMO' : 'REAL';
    ws.marketDataStore.setAccountMode(activeModeAfterHandshake, ws.poService.getSessionGeneration());

    const doneIso = new Date().toISOString();
    if (handshakeRes.success) {
      let diag = handshakeRes.diagnostics || ws.poService.getDiagnostics();
      let rawBrokerBalance =
        handshakeRes.balance !== null && handshakeRes.balance !== undefined
          ? Number(handshakeRes.balance)
          : diag?.account?.balance !== null && diag?.account?.balance !== undefined
          ? Number(diag.account.balance)
          : null;

      if (rawBrokerBalance === null || !Number.isFinite(rawBrokerBalance)) {
        const balDeadline = Date.now() + 1500;
        while (Date.now() < balDeadline) {
          await new Promise((r) => setTimeout(r, 80));
          diag = ws.poService.getDiagnostics();
          const b = diag?.account?.balance;
          if (b !== null && b !== undefined && Number.isFinite(Number(b))) {
            rawBrokerBalance = Number(b);
            break;
          }
          if (!ws.poService.isConnected() || diag?.subsystems?.auth === 'failed') {
            break;
          }
        }
      }

      const diagUid = diag?.account?.uidMasked || (diag?.authUid ? maskUid(diag.authUid) : null);
      const resolvedMode: 'REAL' | 'DEMO' = diag?.account?.isDemo ? 'DEMO' : activeModeAfterHandshake;
      const resolvedIsDemo = resolvedMode === 'DEMO';

      const finalBalance =
        rawBrokerBalance !== null && Number.isFinite(rawBrokerBalance)
          ? ws.getEffectiveDemoBalance(rawBrokerBalance)
          : null;

      const finalRecord: UserSsdConnectionRecord = {
        ...connectingRecord,
        account_reference: diagUid || connectingRecord.account_reference,
        connection_status: 'CONNECTED',
        account_type: resolvedMode,
        demo_balance: finalBalance,
        last_error: null,
        updated_at: doneIso,
        last_verified_at: doneIso,
      };
      this.connections.set(verifiedUid, finalRecord);
      this.persistConnections();
      await this.syncLegacyCredentialView(finalRecord, secretRecord);
      await this.syncConnectionToFirestore(finalRecord, params.firebaseIdToken);

      return {
        success: true,
        ok: true,
        state: handshakeRes.state,
        account: {
          ...(handshakeRes.account || diag?.account || {}),
          isDemo: resolvedIsDemo,
          accountMode: resolvedMode,
          balance: finalBalance,
        },
        balance: finalBalance,
        accountMode: resolvedMode,
        isDemo: resolvedIsDemo,
        connection: finalRecord,
        diagnostics: diag,
        generation: handshakeRes.generation,
        connectionId: handshakeRes.connectionId,
      };
    }

    const errCode = String(handshakeRes.errorCode || 'CONNECTION_ERROR');
    const isAuthExpired =
      errCode === 'AUTH_FAILED' ||
      errCode === 'SESSION_EXPIRED' ||
      String(handshakeRes.error || '').toLowerCase().includes('notauthorized');

    const failedRecord: UserSsdConnectionRecord = {
      ...connectingRecord,
      connection_status: isAuthExpired ? 'EXPIRED' : 'FAILED',
      account_type: requestedMode,
      demo_balance: null,
      last_error: handshakeRes.error || 'فشل المصادقة أو الاتصال بحساب SSD.',
      updated_at: doneIso,
    };
    this.connections.set(verifiedUid, failedRecord);
    this.persistConnections();
    await this.syncLegacyCredentialView(failedRecord, secretRecord);
    await this.syncConnectionToFirestore(failedRecord, params.firebaseIdToken);

    return {
      success: false,
      ok: false,
      state: handshakeRes.state || 'CONNECTION_ERROR',
      account: null,
      balance: null,
      accountMode: requestedMode,
      isDemo: requestedMode === 'DEMO',
      connection: failedRecord,
      diagnostics: handshakeRes.diagnostics || ws.poService.getDiagnostics(),
      generation: handshakeRes.generation,
      connectionId: handshakeRes.connectionId || null,
      error: failedRecord.last_error || 'فشل الاتصال بحساب SSD.',
      errorCode: errCode,
    };
  }

  /**
   * Restores a user's workspace SSD connection after a backend restart using ONLY their encrypted vault entry.
   * Deduplicates concurrent restore requests per user. Never touches admin or other users.
   */
  public async restoreUserWorkspaceIfNeeded(
    ws: UserWorkspace,
    firebaseIdToken?: string
  ): Promise<UserSsdConnectionRecord | null> {
    const uid = ws.userId;
    if (ws.poService.isConnected() && ws.poService.isAuthVerified()) {
      return this.getUserConnection(uid, firebaseIdToken);
    }

    const existingPromise = this.restorePromises.get(uid);
    if (existingPromise) {
      return existingPromise;
    }

    const conn = await this.getUserConnection(uid, firebaseIdToken);
    const sec = this.secrets.get(uid);
    if (
      !conn ||
      !sec ||
      !sec.encrypted_ssd ||
      conn.connection_status === 'DISCONNECTED' ||
      conn.connection_status === 'EXPIRED'
    ) {
      return conn;
    }

    const plaintext = decryptSecret(sec.encrypted_ssd);
    if (!plaintext) {
      return conn;
    }

    const p = (async () => {
      try {
        const res = await this.connectUserSsd({
          userId: uid,
          userEmail: ws.userEmail,
          sessionToken: plaintext,
          endpoint: sec.endpoint || conn.endpoint,
          uid: sec.account_uid || undefined,
          mode: conn.account_type === 'DEMO' ? 'DEMO' : 'REAL',
          isDemo: conn.account_type === 'DEMO',
          timeoutMs: 8000,
          firebaseIdToken,
        });
        return res.connection;
      } finally {
        this.restorePromises.delete(uid);
      }
    })();

    this.restorePromises.set(uid, p);
    return p;
  }

  /**
   * Reads live broker balance strictly from the verified user's own connected Pocket Option workspace.
   * ZERO static $10,000 fallback, ZERO fallback to admin or another user.
   */
  public async fetchUserBalance(
    verifiedUid: string,
    opts?: {
      userEmail?: string;
      firebaseIdToken?: string;
      timeoutMs?: number;
    }
  ): Promise<{
    ok: boolean;
    statusCode: number;
    errorCode?: string;
    error?: string;
    balance: number | null;
    accountType: 'REAL' | 'DEMO';
    connectionStatus: UserSsdConnectionStatus | 'UNLINKED';
    connection: UserSsdConnectionRecord | null;
    diagnostics: any;
  }> {
    const uid = String(verifiedUid || '').trim();
    const conn = await this.getUserConnection(uid, opts?.firebaseIdToken);
    const secret = this.secrets.get(uid);
    const plaintext = secret?.encrypted_ssd ? decryptSecret(secret.encrypted_ssd) : null;
    const savedMode: 'REAL' | 'DEMO' = conn?.account_type === 'DEMO' ? 'DEMO' : 'REAL';

    if (!conn || !secret || !plaintext || conn.connection_status === 'DISCONNECTED') {
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'SSD_NOT_LINKED',
        error: NO_SSD_MESSAGE,
        balance: null,
        accountType: savedMode,
        connectionStatus: conn ? conn.connection_status : 'UNLINKED',
        connection: conn,
        diagnostics: workspaceManager.getWorkspace(uid)?.poService.getDiagnostics() || null,
      };
    }

    const ws = workspaceManager.getOrCreateWorkspace(uid, opts?.userEmail);

    if (!ws.poService.isConnected() || !ws.poService.isAuthVerified()) {
      // Attempt reconnect using strictly this user's own decrypted SSD
      const reconnectRes = await this.connectUserSsd({
        userId: uid,
        userEmail: opts?.userEmail,
        sessionToken: plaintext,
        endpoint: secret.endpoint || conn.endpoint,
        uid: secret.account_uid || undefined,
        mode: savedMode,
        isDemo: savedMode === 'DEMO',
        timeoutMs: opts?.timeoutMs || 8000,
        firebaseIdToken: opts?.firebaseIdToken,
      });

      if (!reconnectRes.success) {
        return {
          ok: false,
          statusCode: 400,
          errorCode: reconnectRes.errorCode || 'CONNECTION_FAILED',
          error: reconnectRes.error || 'فشل الاتصال بحساب SSD الخاص بك.',
          balance: null,
          accountType: reconnectRes.accountMode || savedMode,
          connectionStatus: reconnectRes.connection?.connection_status || 'FAILED',
          connection: reconnectRes.connection,
          diagnostics: reconnectRes.diagnostics,
        };
      }
    } else {
      ws.poService.requestBalance();
    }

    // Read verified broker balance strictly from this user's PocketOptionService
    let diag = ws.poService.getDiagnostics();
    const activeMode: 'REAL' | 'DEMO' = diag?.account?.isDemo ? 'DEMO' : 'REAL';
    if (
      diag?.account?.balance === null ||
      diag?.account?.balance === undefined
    ) {
      // Wait briefly for broker balance frame if just authenticated
      const deadline = Date.now() + Math.min(2500, opts?.timeoutMs || 2500);
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 120));
        diag = ws.poService.getDiagnostics();
        if (diag?.account?.balance !== null && diag?.account?.balance !== undefined) {
          break;
        }
        if (diag?.subsystems?.auth === 'failed') {
          break;
        }
      }
    }

    const finalMode: 'REAL' | 'DEMO' = diag?.account?.isDemo ? 'DEMO' : activeMode;

    if (!ws.poService.isAuthVerified()) {
      const reason = diag?.authError || conn.last_error || 'فشل التحقق من جلسة SSD.';
      return {
        ok: false,
        statusCode: 400,
        errorCode: 'AUTH_FAILED',
        error: reason,
        balance: null,
        accountType: finalMode,
        connectionStatus: 'EXPIRED',
        connection: conn,
        diagnostics: diag,
      };
    }

    const brokerBalance = diag?.account?.balance;
    if (brokerBalance === null || brokerBalance === undefined || !Number.isFinite(Number(brokerBalance))) {
      return {
        ok: false,
        statusCode: 503,
        errorCode: 'BALANCE_UNAVAILABLE',
        error: 'تعذر استلام الرصيد الفعلي من الخادم حتى الآن.',
        balance: null,
        accountType: finalMode,
        connectionStatus: 'CONNECTED',
        connection: conn,
        diagnostics: diag,
      };
    }

    const effectiveBalance = ws.getEffectiveDemoBalance(Number(brokerBalance));
    const nowIso = new Date().toISOString();
    const updated: UserSsdConnectionRecord = {
      ...conn,
      connection_status: 'CONNECTED',
      account_type: finalMode,
      demo_balance: effectiveBalance,
      last_error: null,
      updated_at: nowIso,
      last_verified_at: nowIso,
    };
    this.connections.set(uid, updated);
    this.persistConnections();
    await this.syncConnectionToFirestore(updated, opts?.firebaseIdToken);

    return {
      ok: true,
      statusCode: 200,
      balance: effectiveBalance,
      accountType: finalMode,
      connectionStatus: 'CONNECTED',
      connection: updated,
      diagnostics: diag,
    };
  }

  public async fetchUserDemoBalance(
    verifiedUid: string,
    opts?: {
      userEmail?: string;
      firebaseIdToken?: string;
      timeoutMs?: number;
    }
  ) {
    return this.fetchUserBalance(verifiedUid, opts);
  }

  /**
   * Disconnects and clears the authenticated user's own SSD session and encrypted credentials.
   * Does not affect any other user's connection or workspace.
   */
  public async disconnectUserSsd(
    verifiedUid: string,
    opts?: {
      deleteRecord?: boolean;
      firebaseIdToken?: string;
      reason?: 'DISCONNECTED' | 'EXPIRED';
    }
  ): Promise<{
    success: boolean;
    deleted: boolean;
    connection: UserSsdConnectionRecord | null;
    diagnostics: any;
  }> {
    const uid = String(verifiedUid || '').trim();
    const ws = workspaceManager.getWorkspace(uid);
    if (ws) {
      try {
        ws.autoTraderEngine.stop();
      } catch {}
      try {
        ws.poService.disconnect();
      } catch {}
      ws.clearSimulatedState();
      ws.broadcastSSE('status', {
        status: 'disconnected',
        diagnostics: ws.poService.getDiagnostics(),
        marketStore: ws.marketDataStore.getDiagnostics(),
      });
    }

    this.secrets.delete(uid);
    this.persistSecrets();
    await dbService.deleteCredentials(uid);

    if (opts?.deleteRecord) {
      this.connections.delete(uid);
      this.persistConnections();
      if (opts.firebaseIdToken) {
        await firestoreRest.deleteDocument('user_ssd_connections', uid, opts.firebaseIdToken).catch(() => {});
      }
      return {
        success: true,
        deleted: true,
        connection: null,
        diagnostics: ws?.poService.getDiagnostics() || null,
      };
    }

    const existing = this.connections.get(uid);
    let updated: UserSsdConnectionRecord | null = null;
    if (existing) {
      const nowIso = new Date().toISOString();
      updated = {
        ...existing,
        connection_status: opts?.reason === 'EXPIRED' ? 'EXPIRED' : 'DISCONNECTED',
        demo_balance: null,
        last_error: opts?.reason === 'EXPIRED' ? 'انتهت صلاحية الجلسة' : null,
        updated_at: nowIso,
      };
      this.connections.set(uid, updated);
      this.persistConnections();
      await this.syncConnectionToFirestore(updated, opts?.firebaseIdToken);
    }

    return {
      success: true,
      deleted: false,
      connection: updated,
      diagnostics: ws?.poService.getDiagnostics() || null,
    };
  }
}

export const userSsdConnectionService = UserSsdConnectionService.getInstance();
