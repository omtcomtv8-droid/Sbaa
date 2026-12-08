import { AccountMode, SessionFormatType } from './types';

export interface RawAuthInput {
  rawSession?: string;
  sessionToken?: string;
  rawUid?: string | number | null;
  uid?: string | number | null;
  isDemo?: boolean | number;
  expectedMode?: AccountMode;
  endpoint?: string;
  platform?: number;
}

export interface ParsedAuthData {
  session: string;
  uid: number;
  isDemo: 0 | 1;
  platform: number;
  accountMode: AccountMode;
  detectedModeFromPayload?: 'DEMO' | 'REAL' | null;
  format: SessionFormatType;
}

export interface AuthValidationResult {
  valid: boolean;
  isValid: boolean;
  error: string | null;
  errors: string[];
  warnings: string[];
  mode: AccountMode;
  packet?: string;
  payload?: any;
}

export class PocketOptionAuthManager {
  public static parse(input: RawAuthInput): ParsedAuthData {
    let raw = (input.sessionToken || input.rawSession || '').trim();
    // Unwrap JSON-stringified or quoted outer wrappers cleanly without harming inner JSON/PHP quotes
    if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
      try {
        const unwrapped = JSON.parse(raw);
        raw = typeof unwrapped === 'string' ? unwrapped.trim() : raw.slice(1, -1).trim();
      } catch {
        raw = raw.slice(1, -1).trim();
      }
    } else if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('`') && raw.endsWith('`'))) {
      raw = raw.slice(1, -1).trim();
    }

    if (raw.includes('%22') || raw.includes('%5B') || raw.includes('%7B') || raw.includes('%3A')) {
      try {
        raw = decodeURIComponent(raw).trim();
      } catch {
        // keep raw
      }
    }

    // Handle outer-escaped DevTools copies like 42[\"auth\",{\"session\":...}]
    if (/^(?:42)?\[\\?"auth\\?"/.test(raw) || /^\\?\{\\?"session/.test(raw)) {
      try {
        const candidate = raw.replace(/\\"/g, '"');
        const testJson = candidate.startsWith('42') ? candidate.slice(2) : candidate;
        JSON.parse(testJson.replace(/[\r\n]+/g, '').trim());
        raw = candidate;
      } catch {
        // keep raw
      }
    }

    let session = '';
    let uid = 0;
    let platform = input.platform !== undefined ? Number(input.platform) : 9;
    let detectedIsDemo: 0 | 1 | null = null;
    let format: SessionFormatType = 'RAW_SESSION';

    // 0. If raw is already a standalone PHP serialized SSD string (e.g. a:4:{s:10:"session_id";...}hash), keep it whole!
    if (/^a:\d+:\{[\s\S]*\}/.test(raw)) {
      session = raw.includes('\\"') ? raw.replace(/\\"/g, '"') : raw;
      format = 'RAW_SESSION';
    } else {
      // 1. Try to extract JSON object or array substring if raw contains { ... } or [ ... ]
      const jsonMatch = raw.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
      if (jsonMatch) {
        try {
          let jsonStr = jsonMatch[1].replace(/[\r\n]+/g, '').trim();
          if (jsonStr.startsWith('42')) jsonStr = jsonStr.slice(2);
          const parsed = JSON.parse(jsonStr);
          const data = Array.isArray(parsed) && parsed.length > 1 && typeof parsed[1] === 'object' ? parsed[1] : parsed;
          if (data && typeof data === 'object') {
            format = 'COMPLETE_AUTH_PACKET';
            if (data.session || data.sessionToken) {
              session = String(data.session || data.sessionToken).trim();
            }
            if (data.uid !== undefined && data.uid !== null) {
              const numUid = Number(data.uid);
              if (!isNaN(numUid) && numUid > 0) uid = numUid;
            }
            if (data.platform !== undefined) {
              const numPlatform = Number(data.platform);
              if (!isNaN(numPlatform)) platform = numPlatform;
            }
            if (data.isDemo !== undefined && data.isDemo !== null) {
              detectedIsDemo = (data.isDemo === 1 || data.isDemo === '1' || data.isDemo === true) ? 1 : 0;
            }
          }
        } catch {
          // Fall through to escaped-JSON regex extraction below if JSON was malformed or partial
        }
      }
    }

    // 2. Robust regex extraction for session token (supports escaped quotes inside JSON strings e.g. PHP serialized SSD)
    if (!session || session.length < 8) {
      const escapedJsonSess = raw.match(/"session(?:Token)?"\s*:\s*"((?:[^"\\]|\\.)+)"/i);
      if (escapedJsonSess && escapedJsonSess[1]) {
        try {
          session = JSON.parse(`"${escapedJsonSess[1]}"`).trim();
        } catch {
          session = escapedJsonSess[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
        }
        format = 'COMPLETE_AUTH_PACKET';
      } else {
        const sessionRegex = /"?session"?\s*[:=]\s*["']?([a-zA-Z0-9_\.-]{8,128})["']?/i;
        const sMatch = raw.match(sessionRegex);
        if (sMatch && sMatch[1]) {
          session = sMatch[1].trim();
          format = 'COMPLETE_AUTH_PACKET';
        } else {
          const cookieMatch = raw.match(/(?:SSID|PHPSESSID|auth|token)\s*=\s*["']?([^;\s"']{8,})["']?/i);
          if (cookieMatch && cookieMatch[1]) {
            session = cookieMatch[1].trim();
            format = 'RAW_SESSION';
          } else if (!raw.includes('{') && !raw.includes(':') && !raw.includes('[')) {
            session = raw.replace(/^(?:SSID|session|auth|PHPSESSID)=/i, '').replace(/[;\s]+$/, '').trim();
            format = 'RAW_SESSION';
          } else {
            session = raw.replace(/^(?:SSID|session|auth|PHPSESSID)=/i, '').replace(/[;\s]+$/, '').trim();
          }
        }
      }
    }

    // 3. Robust regex fallback for UID
    if (uid === 0) {
      const uidRegex = /"?(?:uid|user_id)"?\s*[:=]\s*"?(\d+)"?/i;
      const uMatch = raw.match(uidRegex) || raw.match(/(?:^|[;&,\s])(?:uid|user_id)\s*=\s*"?(\d+)"?/i);
      if (uMatch && uMatch[1]) {
        const num = Number(uMatch[1]);
        if (!isNaN(num) && num > 0) uid = num;
      }
    }

    // 4. Robust regex fallback for platform
    const platformRegex = /"?platform"?\s*[:=]\s*"?(\d+)"?/i;
    const pMatch = raw.match(platformRegex);
    if (pMatch && pMatch[1]) {
      const num = Number(pMatch[1]);
      if (!isNaN(num) && num > 0) platform = num;
    }

    // 5. Robust regex fallback for isDemo flag
    if (detectedIsDemo === null) {
      const demoRegex = /"?(?:isDemo|is_demo)"?\s*[:=]\s*"?([01]|true|false)"?/i;
      const dMatch = raw.match(demoRegex);
      if (dMatch && dMatch[1]) {
        detectedIsDemo = (dMatch[1] === '1' || dMatch[1].toLowerCase() === 'true') ? 1 : 0;
      }
    }

    // Clean any outer residual quotes without stripping valid PHP-serialized session structure
    if (
      (session.startsWith('"') && session.endsWith('"')) ||
      (session.startsWith("'") && session.endsWith("'")) ||
      (session.startsWith('`') && session.endsWith('`'))
    ) {
      session = session.slice(1, -1).trim();
    }
    session = session.trim();
    if (/^a:\d+:\{[\s\S]*\}/.test(session) && session.includes('\\"')) {
      session = session.replace(/\\"/g, '"');
    }

    // Priority: explicit input.uid overrides parsed uid
    if (input.uid !== undefined && input.uid !== null && String(input.uid).trim() !== '') {
      const explicitUid = Number(input.uid);
      if (!isNaN(explicitUid) && explicitUid > 0) uid = explicitUid;
    } else if (input.rawUid !== undefined && input.rawUid !== null && String(input.rawUid).trim() !== '') {
      const explicitUid = Number(input.rawUid);
      if (!isNaN(explicitUid) && explicitUid > 0) uid = explicitUid;
    }

    // Determine final isDemo:
    // Highest priority: User's explicitly requested expectedMode or explicit isDemo flag
    // Fallback: If not specified, use detectedIsDemo from payload if present (e.g. isDemo: 0 or 1 in frame)
    // Default: REAL mode (0)
    let isDemo: 0 | 1 = 0;
    if (input.expectedMode) {
      isDemo = input.expectedMode === 'DEMO' ? 1 : 0;
    } else if (input.isDemo !== undefined && input.isDemo !== null) {
      isDemo = input.isDemo === true || input.isDemo === 1 ? 1 : 0;
    } else if (detectedIsDemo !== null) {
      isDemo = detectedIsDemo;
    } else {
      isDemo = 0;
    }

    const accountMode: AccountMode = isDemo === 1 ? 'DEMO' : 'REAL';

    return {
      session,
      uid,
      isDemo,
      platform,
      accountMode,
      detectedModeFromPayload: detectedIsDemo === 1 ? 'DEMO' : detectedIsDemo === 0 ? 'REAL' : null,
      format,
    };
  }

  public static validate(
    parsed: ParsedAuthData,
    mode: AccountMode,
    options: { allowZeroUid?: boolean } = {}
  ): AuthValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!parsed.session || parsed.session.length < 8) {
      errors.push('رمز الجلسة غير صالح أو مفقود (أقل من 8 أحرف). يرجى نسخ رمز جلسة صحيح.');
    }

    if (mode === 'REAL' && !options.allowZeroUid && parsed.uid <= 0) {
      warnings.push('الحساب الحقيقي (REAL) يُفضل أن يتضمن معرّف المستخدم (UID) المسجل.');
    }

    if (mode === 'DEMO' && parsed.isDemo !== 1) {
      warnings.push('وضع الحساب DEMO لكن حقل isDemo كان 0. تم تعديله إلى 1.');
    }

    const canonical = this.buildCanonicalPayload(parsed.session, mode, parsed.uid, parsed.platform);
    const valid = errors.length === 0;

    return {
      valid,
      isValid: valid,
      error: errors.length > 0 ? errors[0] : null,
      errors,
      warnings,
      mode,
      packet: canonical.packet,
      payload: canonical.payload,
    };
  }

  public static buildCanonicalPayload(
    session: string,
    mode: AccountMode,
    uid: number,
    platform: number = 9,
    extraOptions?: { isFastHistory?: boolean; isOptimized?: boolean }
  ): { packet: string; payload: any; maskedPacket: string } {
    const isDemo = mode === 'DEMO' ? 1 : 0;
    const cleanSession = (session || '').trim().replace(/^["'`]|["'`]$/g, '');
    const cleanUid = typeof uid === 'number' && !isNaN(uid) && uid > 0 ? uid : 0;
    const cleanPlatform = typeof platform === 'number' && !isNaN(platform) && platform > 0 ? platform : 9;

    const authObject: any = {
      session: cleanSession,
      isDemo,
      uid: cleanUid,
      platform: cleanPlatform,
    };
    if (extraOptions?.isFastHistory !== undefined) {
      authObject.isFastHistory = extraOptions.isFastHistory;
    }
    if (extraOptions?.isOptimized !== undefined) {
      authObject.isOptimized = extraOptions.isOptimized;
    }

    const payload = ['auth', authObject];
    const maskedObject = {
      ...authObject,
      session: '••••••••',
    };

    return {
      packet: `42${JSON.stringify(payload)}`,
      payload: authObject,
      maskedPacket: `42${JSON.stringify(['auth', maskedObject])}`,
    };
  }

  public static validateAuthPayload(sessionToken: string, mode: AccountMode, uid: number): { isValid: boolean; errorReason: string } {
    const parsed = this.parse({ sessionToken, expectedMode: mode, uid });
    if (mode === 'REAL' && (!uid || uid <= 0)) {
      return { isValid: false, errorReason: 'REAL account requires valid numeric UID' };
    }
    const val = this.validate(parsed, mode, { allowZeroUid: mode === 'DEMO' });
    return { isValid: val.isValid, errorReason: val.error || '' };
  }

  public static parseSessionPayload(rawInput: string, fallbackMode: AccountMode, explicitUid?: number): { cleanSession: string; detectedUid: number; sessionFormat: string } {
    const parsed = this.parse({ sessionToken: rawInput, expectedMode: fallbackMode, uid: explicitUid });
    const sessionFormat = parsed.format === 'COMPLETE_AUTH_PACKET' ? 'Format B (Socket.IO DevTools Frame)' : 'Format A (Raw token / serialized)';
    return {
      cleanSession: parsed.session,
      detectedUid: parsed.uid,
      sessionFormat,
    };
  }

  public static getSafeDebugLog(parsed: ParsedAuthData, validation: AuthValidationResult, endpoint: string): string[] {
    const masked = this.maskSecret(parsed.session);
    return [
      `[PO-AUTH-AUDIT] Target Endpoint: ${endpoint}`,
      `[PO-AUTH-AUDIT] Account Mode: ${parsed.accountMode} (isDemo: ${parsed.isDemo})`,
      `[PO-AUTH-AUDIT] User UID: ${parsed.uid > 0 ? this.maskUid(parsed.uid) : '0 (DEMO/UNASSIGNED)'}`,
      `[PO-AUTH-AUDIT] Session Token (Masked): ${masked}`,
      `[PO-AUTH-AUDIT] Format Detected: ${parsed.format}`,
      `[PO-AUTH-AUDIT] Serialized Payload: 42["auth",{"session":"${masked}","isDemo":${parsed.isDemo},"uid":${parsed.uid},"platform":${parsed.platform}}]`,
      `[PO-AUTH-AUDIT] Pre-flight Validation: ${validation.isValid ? 'PASSED' : 'FAILED - ' + validation.error}`,
    ];
  }

  public static maskUid(uid: number | string | null | undefined): string {
    if (!uid) return '0';
    const s = String(uid);
    if (s.length <= 4) return s;
    return `${s.slice(0, 2)}***${s.slice(-2)}`;
  }

  public static maskSecret(token: string | null | undefined): string {
    if (!token) return 'MISSING';
    if (token.length <= 8) return '********';
    return `${token.slice(0, 4)}...${token.slice(-4)}`;
  }

  public static buildDiagnosticReport(input: any): any {
    const activeCtx = input?.activeCtx;
    const parsed = input?.parsed;
    const validation = input?.validation;
    const rawSession: string = String(parsed?.session || activeCtx?.sessionToken || '');
    const sessionMasked = rawSession ? this.maskSecret(rawSession) : 'MISSING';
    const uidVal: number | null =
      parsed?.uid && Number(parsed.uid) > 0
        ? Number(parsed.uid)
        : activeCtx?.uid && Number(activeCtx.uid) > 0
        ? Number(activeCtx.uid)
        : null;
    const uidMasked = uidVal ? this.maskUid(uidVal) : null;
    const mode: AccountMode =
      activeCtx?.mode === 'DEMO' || parsed?.accountMode === 'DEMO' ? 'DEMO' : 'REAL';
    const isDemoVal: 0 | 1 = mode === 'DEMO' ? 1 : 0;
    const platformVal = Number(parsed?.platform || activeCtx?.platform || 9);
    const endpoint = String(input?.endpoint || '');
    const regionMatch = endpoint.match(/api-([a-z0-9-]+)\.po\.market/i);
    const endpointRegion = regionMatch ? regionMatch[1].toUpperCase() : endpoint.includes('127.0.0.1') ? 'LOCAL' : 'CUSTOM';

    const packetSentMasked = `42["auth",{"session":"${sessionMasked}","isDemo":${isDemoVal},"uid":${uidVal || 0},"platform":${platformVal}}]`;

    return {
      timestamp: new Date().toISOString(),
      endpoint,
      endpointRegion,
      connectionState: input?.connectionState || 'disconnected',
      socketConnected: Boolean(input?.socketConnected),
      engineIoConnected: Boolean(input?.engineIoConnected),
      socketIoConnected: Boolean(input?.socketIoConnected),
      sessionPresent: Boolean(rawSession && rawSession.length >= 8),
      sessionFormat: parsed?.format || 'RAW_SESSION',
      sessionLength: rawSession.length,
      sessionMasked,
      uidPresent: Boolean(uidVal && uidVal > 0),
      uidValid: Boolean(uidVal && uidVal > 0),
      uidSupplied: Boolean(uidVal && uidVal > 0),
      uid: uidVal,
      uidMasked,
      isDemo: isDemoVal === 1,
      isDemoSent: isDemoVal,
      accountMode: mode,
      platform: platformVal,
      platformPresent: platformVal > 0,
      platformSent: platformVal,
      authPayloadValidated: Boolean(validation?.isValid),
      validationError: validation?.error || null,
      authEventSent: Boolean(input?.authEventSent),
      authResponse: input?.authResponse || 'NONE',
      authState: input?.authState || 'IDLE',
      reconnectState: input?.reconnectState || 'IDLE',
      failureReason: input?.failureReason || null,
      generation: Number(input?.generation || 1),
      canonicalPayloadPreview: packetSentMasked,
      packetSentMasked,
      preSendValid: Boolean(validation?.isValid),
    };
  }
}
