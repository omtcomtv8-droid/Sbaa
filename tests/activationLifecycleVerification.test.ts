/**
 * tests/activationLifecycleVerification.test.ts
 *
 * Comprehensive 15-Scenario End-to-End Activation Code Lifecycle Verification:
 * 1. Admin creates code -> verified cloudSynced: true & HTTP 200
 * 2. Immediate Admin Live DB Inspector check (GET /api/admin/codes/inspect)
 * 3. Cross-instance / fresh server parity (Dev -> Shared/Prod shared Firestore)
 * 4. Verified Google user activates code atomically (HTTP 200)
 * 5. Page refresh persistence (POST /api/auth/verify & GET /api/subscription/status)
 * 6. Logout & Google re-login restores active subscription without re-entering code
 * 7. Non-existent / invalid-format code -> HTTP 404 CODE_NOT_FOUND
 * 8. Expired code (status EXPIRED or past expiration date) -> HTTP 400 CODE_EXPIRED
 * 9. Revoked / disabled code -> HTTP 400 CODE_REVOKED
 * 10. Code used by Account A, attempted by Account B -> HTTP 409 CODE_ALREADY_USED
 * 11. Simultaneous two-account activation race (HTTP Promise.all + Firestore :commit updateTime race)
 * 12. Same-user double-click / repeat activation idempotency -> CODE_ALREADY_ACTIVATED
 * 13. Format normalization across spaces, case, dashes, Unicode dashes, Arabic digits, Telegram deep links
 * 14. DB write failure (500 / PERMISSION_DENIED) & plain-text Rate Exceeded resilience
 * 15. Config / database parity & untouched workspace .data/ cleanliness
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import express from 'express';
import cookieParser from 'cookie-parser';

function assert(condition: unknown, msg: string): asserts condition {
  if (!condition) {
    console.error(`  ✗ [FAIL] ${msg}`);
    throw new Error(`Assertion failed: ${msg}`);
  }
  console.log(`  ✓ [PASS] ${msg}`);
}

interface MockUserIdentity {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  emailVerified?: boolean;
}

interface StoredDoc {
  fields: Record<string, any>;
  updateTime: string;
}

function toJsValue(val: any): any {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map((item: any) => toJsValue(item))
      : [];
  }
  if ('mapValue' in val) {
    return fieldsToJs(val.mapValue?.fields || {});
  }
  return null;
}

function fieldsToJs(fields: Record<string, any> | undefined): Record<string, any> {
  const out: Record<string, any> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = toJsValue(v);
  }
  return out;
}

function jsToValue(val: any): Record<string, any> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map((x) => jsToValue(x)) } };
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = jsToValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function jsToFields(obj: Record<string, any>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = jsToValue(v);
  }
  return fields;
}

function makeFakeJwt(uid: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const payload = Buffer.from(JSON.stringify({ sub: uid, exp })).toString('base64url');
  const sig = crypto.createHash('sha256').update(uid).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

async function httpRequest(
  baseUrl: string,
  method: string,
  urlPath: string,
  options?: { headers?: Record<string, string>; body?: any }
): Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any; rawText: string }> {
  const res = await originalFetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options?.headers || {}),
    },
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const rawText = await res.text();
  let json: any = null;
  try {
    json = rawText ? JSON.parse(rawText) : null;
  } catch {
    json = null;
  }
  const hdrs: http.IncomingHttpHeaders = {};
  res.headers.forEach((v, k) => {
    hdrs[k] = v;
  });
  return { status: res.status, headers: hdrs, json, rawText };
}

const originalFetch = globalThis.fetch.bind(globalThis);

async function runVerificationSuite() {
  const originalCwd = process.cwd();
  const originalDataDir = path.resolve(originalCwd, '.data');
  const originalCodesPath = path.join(originalDataDir, 'activation_codes.json');
  const originalCodesSnapshot = fs.existsSync(originalCodesPath)
    ? fs.readFileSync(originalCodesPath, 'utf8')
    : '';
  const workspaceConfigPath = path.resolve(originalCwd, 'firebase-applet-config.json');
  const workspaceConfigRaw = JSON.parse(fs.readFileSync(workspaceConfigPath, 'utf8'));

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbaa-activation-test-'));
  fs.writeFileSync(
    path.join(tempDir, 'firebase-applet-config.json'),
    JSON.stringify(workspaceConfigRaw, null, 2),
    'utf8'
  );

  // Shared In-Memory Transactional Firestore Store + Rules Simulator
  const firestoreCollections = new Map<string, Map<string, StoredDoc>>();
  let versionCounter = 1;
  const nextUpdateTime = () => {
    const seq = versionCounter++;
    return `2026-11-23T12:00:${String(Math.floor(seq / 1000)).padStart(2, '0')}.${String(seq % 1000).padStart(3, '0')}000Z`;
  };

  const OWNER_EMAIL = 'zakurmahmut@gmail.com';
  const OWNER_EMAIL_2 = 'mrh494352@gmail.com';
  const tokensToUsers = new Map<string, MockUserIdentity>();
  const ownerToken = makeFakeJwt('uid_owner_admin');
  const owner2Token = makeFakeJwt('uid_owner_admin_2');
  const userAToken = makeFakeJwt('uid_user_a');
  const userBToken = makeFakeJwt('uid_user_b');
  const preboundUserToken = makeFakeJwt('uid_prebound_target');
  const unverifiedOwnerToken = makeFakeJwt('uid_unverified_owner');
  const expiredToken = 'expired.jwt.token';
  const rateLimitedToken = 'ratelimited.jwt.token';

  tokensToUsers.set(ownerToken, {
    uid: 'uid_owner_admin',
    email: OWNER_EMAIL,
    displayName: 'SBAA Owner 1',
  });
  tokensToUsers.set(owner2Token, {
    uid: 'uid_owner_admin_2',
    email: OWNER_EMAIL_2,
    displayName: 'SBAA Owner 2',
  });
  tokensToUsers.set(userAToken, {
    uid: 'uid_user_a',
    email: 'trader.alpha@gmail.com',
    displayName: 'Trader Alpha',
  });
  tokensToUsers.set(userBToken, {
    uid: 'uid_user_b',
    email: 'trader.beta@gmail.com',
    displayName: 'Trader Beta',
  });
  tokensToUsers.set(preboundUserToken, {
    uid: 'uid_prebound_target',
    email: '0777005041a@gmail.com',
    displayName: 'Target Subscriber',
  });
  tokensToUsers.set(unverifiedOwnerToken, {
    uid: 'uid_unverified_owner',
    email: OWNER_EMAIL,
    displayName: 'Unverified Owner',
    emailVerified: false,
  });

  // Injectable failure flags for Scenario 14
  let injectFirestoreFailure: null | 'ERROR_500' | 'PERMISSION_DENIED' = null;
  let injectCommitFailure: null | 'ERROR_500' = null;

  function getCollectionMap(col: string): Map<string, StoredDoc> {
    let map = firestoreCollections.get(col);
    if (!map) {
      map = new Map<string, StoredDoc>();
      firestoreCollections.set(col, map);
    }
    return map;
  }

  function isMockAdmin(user: MockUserIdentity): boolean {
    const email = user.email.toLowerCase();
    return email === OWNER_EMAIL || email === OWNER_EMAIL_2;
  }

  function canReadActivationCode(user: MockUserIdentity, doc: StoredDoc | undefined): boolean {
    if (isMockAdmin(user)) return true;
    if (!doc) return true; // firestore.rules allows get when resource == null
    const d = doc.fields;
    if (d.boundUserId && d.boundUserId === user.uid) return true;
    const unboundId = !d.boundUserId;
    const allowedEmail =
      !d.boundUserEmail || String(d.boundUserEmail).toLowerCase() === user.email.toLowerCase();
    return unboundId && allowedEmail;
  }

  function canWriteDoc(
    col: string,
    docId: string,
    newData: Record<string, any>,
    existing: StoredDoc | undefined,
    user: MockUserIdentity
  ): { ok: boolean; error?: string } {
    const admin = isMockAdmin(user);
    if (col === 'activation_codes') {
      if (admin) return { ok: true };
      if (!existing) return { ok: false, error: 'PERMISSION_DENIED: only admin creates codes' };
      const cur = existing.fields;
      if (cur.status === 'EXPIRED' || cur.status === 'REVOKED' || cur.status === 'DISABLED') {
        return { ok: false, error: 'PERMISSION_DENIED: terminal code immutable for non-admin' };
      }
      if (
        cur.status === 'UNUSED' &&
        !cur.activatedAt &&
        !cur.boundUserId &&
        (!cur.boundUserEmail || String(cur.boundUserEmail).toLowerCase() === user.email.toLowerCase()) &&
        newData.status === 'ACTIVE' &&
        newData.boundUserId === user.uid
      ) {
        return { ok: true };
      }
      if (
        cur.status === 'ACTIVE' &&
        cur.boundUserId === user.uid &&
        newData.boundUserId === user.uid &&
        (newData.status === 'ACTIVE' || newData.status === 'EXPIRED')
      ) {
        return { ok: true };
      }
      return { ok: false, error: 'PERMISSION_DENIED: cannot overwrite another user code' };
    }
    if (col === 'users') {
      if (existing && existing.fields.createdAt && newData.createdAt !== existing.fields.createdAt) {
        return { ok: false, error: 'PERMISSION_DENIED: createdAt immutable' };
      }
      if (admin || docId === user.uid) return { ok: true };
      return { ok: false, error: 'PERMISSION_DENIED: users/{uid} mismatch' };
    }
    if (col === 'devices' || col === 'sessions') {
      if (admin || newData.userId === user.uid) return { ok: true };
      return { ok: false, error: 'PERMISSION_DENIED: owner mismatch' };
    }
    if (col === 'audit_logs') {
      return { ok: true };
    }
    return { ok: false, error: 'PERMISSION_DENIED' };
  }

  function makeResponse(status: number, body: any, contentType = 'application/json') {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(text, {
      status,
      headers: { 'Content-Type': contentType },
    });
  }

  let server: http.Server | null = null;

  try {
    process.chdir(tempDir);

    // Install fetch interceptor ONLY for Google APIs (pass localhost HTTP test traffic through)
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      // 1. Firebase Identity Toolkit lookup mock
      if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const token = String(body.idToken || '');
        if (token === rateLimitedToken) {
          return new Response('Rate exceeded.', {
            status: 429,
            headers: { 'Content-Type': 'text/plain', 'Retry-After': '12' },
          });
        }
        const user = tokensToUsers.get(token);
        if (!user) {
          return makeResponse(400, { error: { code: 400, message: 'INVALID_ID_TOKEN' } });
        }
        return makeResponse(200, {
          users: [
            {
              localId: user.uid,
              email: user.email,
              emailVerified: user.emailVerified !== false,
              displayName: user.displayName,
              photoUrl: user.photoURL || '',
            },
          ],
        });
      }

      // 2. Firestore REST API mock
      const firestorePrefix = `https://firestore.googleapis.com/v1/projects/${workspaceConfigRaw.projectId}/databases/${encodeURIComponent(
        workspaceConfigRaw.firestoreDatabaseId
      )}/documents`;
      const rawDocNamePrefix = `projects/${workspaceConfigRaw.projectId}/databases/${workspaceConfigRaw.firestoreDatabaseId}/documents/`;

      if (url.startsWith(firestorePrefix)) {
        const authHeader =
          (init?.headers as Record<string, string>)?.Authorization ||
          (init?.headers as Record<string, string>)?.authorization ||
          '';
        const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const caller = tokensToUsers.get(bearer);
        if (!caller) {
          return makeResponse(401, { error: { status: 'UNAUTHENTICATED', message: 'Invalid auth' } });
        }

        if (injectFirestoreFailure === 'ERROR_500') {
          return makeResponse(500, { error: { status: 'INTERNAL', message: 'Injected Firestore outage' } });
        }
        if (injectFirestoreFailure === 'PERMISSION_DENIED') {
          return makeResponse(403, { error: { status: 'PERMISSION_DENIED', message: 'Injected permission denied' } });
        }

        const rel = url.slice(firestorePrefix.length);
        const [pathPart, queryPart] = rel.split('?');
        const method = (init?.method || 'GET').toUpperCase();

        // :commit atomic transaction
        if (pathPart === ':commit' && method === 'POST') {
          if (injectCommitFailure === 'ERROR_500') {
            return makeResponse(500, { error: { status: 'INTERNAL', message: 'Injected commit 500 failure' } });
          }

          const payload = JSON.parse(String(init?.body || '{}'));
          const writes = Array.isArray(payload.writes) ? payload.writes : [];
          const staged: Array<{ col: string; docId: string; fields: Record<string, any>; updateTime: string }> = [];

          for (const w of writes) {
            const fullName = String(w?.update?.name || '');
            if (!fullName.startsWith(rawDocNamePrefix)) {
              return makeResponse(400, { error: { message: 'Invalid resource name' } });
            }
            const [col, docId] = fullName.slice(rawDocNamePrefix.length).split('/');
            const map = getCollectionMap(col);
            const existing = map.get(docId);

            // Enforce preconditions atomically
            if (w.currentDocument?.updateTime) {
              if (!existing || existing.updateTime !== w.currentDocument.updateTime) {
                return makeResponse(409, {
                  error: {
                    code: 409,
                    status: 'FAILED_PRECONDITION',
                    message: `updateTime mismatch for ${col}/${docId}`,
                  },
                });
              }
            } else if (w.currentDocument?.exists === true && !existing) {
              return makeResponse(409, {
                error: { code: 409, status: 'FAILED_PRECONDITION', message: `${col}/${docId} missing` },
              });
            }

            const newJs = fieldsToJs(w.update.fields);
            const perm = canWriteDoc(col, docId, newJs, existing, caller);
            if (!perm.ok) {
              return makeResponse(403, {
                error: { code: 403, status: 'PERMISSION_DENIED', message: perm.error },
              });
            }

            staged.push({ col, docId, fields: newJs, updateTime: nextUpdateTime() });
          }

          // Commit all writes together
          const writeResults = staged.map((item) => {
            getCollectionMap(item.col).set(item.docId, {
              fields: item.fields,
              updateTime: item.updateTime,
            });
            return { updateTime: item.updateTime };
          });
          return makeResponse(200, { writeResults });
        }

        // :runQuery
        if (pathPart === ':runQuery' && method === 'POST') {
          const payload = JSON.parse(String(init?.body || '{}'));
          const sq = payload.structuredQuery || {};
          const col = sq.from?.[0]?.collectionId;
          const fieldPath = sq.where?.fieldFilter?.field?.fieldPath;
          const val = sq.where?.fieldFilter?.value?.stringValue;
          const map = getCollectionMap(col);
          const rows: any[] = [];
          for (const [docId, doc] of map.entries()) {
            if (col === 'activation_codes' && !canReadActivationCode(caller, doc)) continue;
            if ((col === 'devices' || col === 'sessions') && !isMockAdmin(caller) && doc.fields.userId !== caller.uid) {
              continue;
            }
            if (!fieldPath || doc.fields[fieldPath] === val) {
              rows.push({
                document: {
                  name: `${rawDocNamePrefix}${col}/${docId}`,
                  fields: jsToFields(doc.fields),
                  updateTime: doc.updateTime,
                },
              });
            }
          }
          return makeResponse(200, rows.length > 0 ? rows : [{ readTime: new Date().toISOString() }]);
        }

        const segments = pathPart.split('/').filter(Boolean).map(decodeURIComponent);
        // Collection list GET /{col}
        if (segments.length === 1 && method === 'GET') {
          const col = segments[0];
          if ((col === 'activation_codes' || col === 'users' || col === 'audit_logs') && !isMockAdmin(caller)) {
            return makeResponse(403, { error: { status: 'PERMISSION_DENIED', message: 'Admin list required' } });
          }
          const map = getCollectionMap(col);
          const documents: any[] = [];
          for (const [docId, doc] of map.entries()) {
            if ((col === 'devices' || col === 'sessions') && !isMockAdmin(caller) && doc.fields.userId !== caller.uid) {
              continue;
            }
            documents.push({
              name: `${rawDocNamePrefix}${col}/${docId}`,
              fields: jsToFields(doc.fields),
              updateTime: doc.updateTime,
            });
          }
          return makeResponse(200, { documents });
        }

        // Single doc GET/PATCH/DELETE /{col}/{docId}
        if (segments.length === 2) {
          const [col, docId] = segments;
          const map = getCollectionMap(col);
          const existing = map.get(docId);

          if (method === 'GET') {
            if (col === 'activation_codes' && !canReadActivationCode(caller, existing)) {
              return makeResponse(403, { error: { status: 'PERMISSION_DENIED', message: 'Bound to other user' } });
            }
            if (col === 'users' && !isMockAdmin(caller) && docId !== caller.uid) {
              return makeResponse(403, { error: { status: 'PERMISSION_DENIED', message: 'Not owner' } });
            }
            if ((col === 'devices' || col === 'sessions') && existing && !isMockAdmin(caller) && existing.fields.userId !== caller.uid) {
              return makeResponse(403, { error: { status: 'PERMISSION_DENIED', message: 'Not owner' } });
            }
            if (!existing) {
              return makeResponse(404, { error: { status: 'NOT_FOUND', message: 'Document not found' } });
            }
            return makeResponse(200, {
              name: `${rawDocNamePrefix}${col}/${docId}`,
              fields: jsToFields(existing.fields),
              updateTime: existing.updateTime,
            });
          }

          if (method === 'PATCH') {
            const params = new URLSearchParams(queryPart || '');
            const expectedUt = params.get('currentDocument.updateTime');
            if (expectedUt && (!existing || existing.updateTime !== expectedUt)) {
              return makeResponse(409, { error: { status: 'FAILED_PRECONDITION', message: 'updateTime conflict' } });
            }
            const body = JSON.parse(String(init?.body || '{}'));
            const newJs = fieldsToJs(body.fields);
            const perm = canWriteDoc(col, docId, newJs, existing, caller);
            if (!perm.ok) {
              return makeResponse(403, { error: { status: 'PERMISSION_DENIED', message: perm.error } });
            }
            const ut = nextUpdateTime();
            map.set(docId, { fields: newJs, updateTime: ut });
            return makeResponse(200, {
              name: `${rawDocNamePrefix}${col}/${docId}`,
              fields: jsToFields(newJs),
              updateTime: ut,
            });
          }

          if (method === 'DELETE') {
            if (!isMockAdmin(caller)) {
              return makeResponse(403, { error: { status: 'PERMISSION_DENIED', message: 'Admin required' } });
            }
            map.delete(docId);
            return makeResponse(200, {});
          }
        }
      }

      return originalFetch(input, init);
    }) as typeof fetch;

    // Dynamically import server modules AFTER process.chdir(tempDir)
    const { dbService, toCleanActivationCode } = await import('../server/services/DatabaseService');
    const { adminAuthService } = await import('../server/services/AdminAuthService');
    const { ActivationManager } = await import('../server/services/ActivationManager');
    const { firestoreRest } = await import('../server/services/FirestoreRestService');
    const { getFirebaseApiKey } = await import('../server/utils/authVerifier');
    const { normalizeActivationCode } = await import('../server/utils/codeNormalizer');
    const { sanitizeActivationCodeInput } = await import('../src/utils/codeNormalizer');
    const { createAdminRouter } = await import('../server/routes/adminRoutes');
    const { createActivationRouter } = await import('../server/routes/activationRoutes');

    await adminAuthService.ensureRootAdminAccount();
    const activationManager = ActivationManager.getInstance();

    function simulateFreshContainerInstance() {
      // Wipe all local container memory & temp .data/*.json files while leaving shared Firestore intact
      (dbService as any).codesCache.clear();
      (dbService as any).usersCache.clear();
      (dbService as any).devicesCache.clear();
      (dbService as any).sessionsCache.clear();
      (dbService as any).cloudCreatedAtByUid.clear();
      dbService.ensureMasterCode();
      const tempDataDir = path.join(tempDir, '.data');
      if (fs.existsSync(tempDataDir)) {
        for (const f of fs.readdirSync(tempDataDir)) {
          if (f.endsWith('.json') && f !== 'admins.json' && f !== 'admin_sessions.json') {
            fs.unlinkSync(path.join(tempDataDir, f));
          }
        }
      }
    }

    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/admin', createAdminRouter());
    app.use('/api/auth', createActivationRouter());
    app.use('/api', createActivationRouter());

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server!.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    // Admin password login
    const loginRes = await httpRequest(baseUrl, 'POST', '/api/admin/login', {
      body: { username: 'admin', password: process.env.ADMIN_INITIAL_PASSWORD || 'sbaa0000' },
    });
    assert(loginRes.status === 200 && loginRes.json?.token, 'Admin login succeeded');
    const adminToken: string = loginRes.json.token;

    const adminHeaders = {
      'x-admin-token': adminToken,
      'x-firebase-id-token': ownerToken,
    };

    console.log('===================================================================');
    console.log('--- 15-SCENARIO ACTIVATION CODE LIFECYCLE END-TO-END SUITE ---');
    console.log('===================================================================');

    // =========================================================================
    // SCENARIO 1: Admin creates code & verifies database persistence
    // =========================================================================
    console.log('\n[SCENARIO 1] Admin creates activation code with verified cloud persistence');
    const genRes = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      headers: adminHeaders,
      body: { count: 1, durationHours: 72, maxDevices: 1 },
    });
    assert(genRes.status === 200, `POST /api/admin/codes/generate returned HTTP ${genRes.status}`);
    assert(genRes.json?.success === true && genRes.json?.cloudSynced === true, 'Response indicates cloudSynced=true');
    assert(Array.isArray(genRes.json?.codes) && genRes.json.codes.length === 1, 'Returned 1 generated code');
    const code1 = genRes.json.codes[0];
    assert(code1.status === 'UNUSED' && code1.boundUserId === null, 'Code starts UNUSED and unbound');
    assert(code1.expiresAt === null && code1.durationHours === 72, 'Code has accurate durationHours & empty expiresAt');
    const docKey1 = normalizeActivationCode(code1.code).firestoreDocId;
    assert(getCollectionMap('activation_codes').has(docKey1), 'Code exists directly in shared Firestore collection');

    // =========================================================================
    // SCENARIO 2: Admin Live DB Code Inspector immediate verification
    // =========================================================================
    console.log('\n[SCENARIO 2] Admin Live DB Code Inspector returns persisted code');
    const inspect1 = await httpRequest(
      baseUrl,
      'GET',
      `/api/admin/codes/inspect?code=${encodeURIComponent(code1.code)}`,
      { headers: adminHeaders }
    );
    assert(inspect1.status === 200 && inspect1.json?.exists === true, 'Inspector confirms code exists');
    assert(inspect1.json?.persistedInCloud === true && inspect1.json?.persistedInDatabase === true, 'Inspector confirms cloud DB persistence');
    assert(inspect1.json?.status === 'EXISTS_UNUSED', 'Inspector reports EXISTS_UNUSED status');
    assert(inspect1.json?.projectId === workspaceConfigRaw.projectId, 'Inspector reports matching Firebase projectId');
    assert(inspect1.json?.databaseId === workspaceConfigRaw.firestoreDatabaseId, 'Inspector reports matching Firestore databaseId');

    // =========================================================================
    // SCENARIO 3: Fresh / Second Server Instance parity (Dev -> Shared/Prod)
    // =========================================================================
    console.log('\n[SCENARIO 3] Fresh/second server instance parity via shared Firestore');
    simulateFreshContainerInstance();
    const inspectFresh = await httpRequest(
      baseUrl,
      'GET',
      `/api/admin/codes/inspect?code=${encodeURIComponent(code1.code)}`,
      { headers: adminHeaders }
    );
    assert(inspectFresh.status === 200 && inspectFresh.json?.persistedInCloud === true, 'Fresh server reads newly created code from shared Firestore');
    assert(inspectFresh.json?.status === 'EXISTS_UNUSED', 'Fresh server reports EXISTS_UNUSED cleanly');

    // =========================================================================
    // SCENARIO 4: Verified Google User A activates code atomically
    // =========================================================================
    console.log('\n[SCENARIO 4] Google User A activates code cleanly');
    const actResA = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      headers: { 'x-device-fingerprint': 'fp_device_alpha_1' },
      body: { idToken: userAToken, code: code1.code, deviceFingerprint: 'fp_device_alpha_1' },
    });
    assert(actResA.status === 200 && actResA.json?.success === true, `User A activation HTTP 200 (got ${actResA.status})`);
    assert(typeof actResA.json?.sessionToken === 'string' && actResA.json.sessionToken.startsWith('sess_'), 'Session token issued');
    assert(typeof actResA.json?.deviceToken === 'string' && actResA.json.deviceToken.startsWith('dev_'), 'Device token issued');
    assert(Boolean(actResA.json?.expiresAt), 'Expiration date calculated on activation');
    const storedCode1 = getCollectionMap('activation_codes').get(docKey1)?.fields;
    assert(storedCode1?.status === 'ACTIVE' && storedCode1?.boundUserId === 'uid_user_a', 'Firestore code bound to User A and ACTIVE');
    assert(getCollectionMap('users').get('uid_user_a')?.fields?.activeActivationId === code1.id, 'Firestore users/{uid} updated');
    assert(getCollectionMap('sessions').get(actResA.json.sessionToken)?.fields?.code === code1.code, 'Firestore session stores code reference');

    // =========================================================================
    // SCENARIO 5: Page refresh persistence retains subscription
    // =========================================================================
    console.log('\n[SCENARIO 5] Refresh persistence (/verify & /subscription/status)');
    simulateFreshContainerInstance();
    const verifyRes = await httpRequest(baseUrl, 'POST', '/api/auth/verify', {
      body: {
        sessionToken: actResA.json.sessionToken,
        deviceToken: actResA.json.deviceToken,
        idToken: userAToken,
      },
    });
    assert(verifyRes.status === 200 && verifyRes.json?.valid === true, 'POST /api/auth/verify validates session after refresh/restart');
    assert(verifyRes.json?.state === 'ACTIVE', 'Verify returns ACTIVE state');

    const statusRes = await httpRequest(baseUrl, 'GET', '/api/subscription/status', {
      headers: {
        'x-firebase-id-token': userAToken,
        'x-session-token': actResA.json.sessionToken,
        'x-device-token': actResA.json.deviceToken,
        'x-device-fingerprint': 'fp_device_alpha_1',
      },
    });
    assert(statusRes.status === 200 && statusRes.json?.hasActiveSubscription === true, 'GET /api/subscription/status confirms active subscription');
    assert(statusRes.json?.expiresAt === actResA.json.expiresAt, 'Subscription expiresAt preserved across refresh');

    // =========================================================================
    // SCENARIO 6: Logout & Google re-login restores subscription without code re-entry
    // =========================================================================
    console.log('\n[SCENARIO 6] Logout & Google re-login restores active subscription automatically');
    const logoutRes = await httpRequest(baseUrl, 'POST', '/api/auth/logout', {
      body: { sessionToken: actResA.json.sessionToken, idToken: userAToken },
    });
    assert(logoutRes.status === 200 && logoutRes.json?.success === true, 'Logout succeeded');

    const reloginRes = await httpRequest(baseUrl, 'POST', '/api/auth/google-session', {
      body: { idToken: userAToken, deviceFingerprint: 'fp_device_alpha_1' },
    });
    assert(reloginRes.status === 200 && reloginRes.json?.hasActiveLicense === true, 'Google re-login detects bound active license');
    assert(reloginRes.json?.state === 'ACTIVE' && Boolean(reloginRes.json?.sessionToken), 'Fresh session restored automatically without entering code');

    // =========================================================================
    // SCENARIO 7: Non-existent code -> HTTP 404 CODE_NOT_FOUND
    // =========================================================================
    console.log('\n[SCENARIO 7] Non-existent & malformed codes return CODE_NOT_FOUND');
    const notFound1 = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: userBToken, code: 'SABAA-9999-8888-7777', deviceFingerprint: 'fp_b' },
    });
    assert(notFound1.status === 404 && notFound1.json?.errorCode === 'CODE_NOT_FOUND', `Missing SABAA code returned 404 CODE_NOT_FOUND (got ${notFound1.status} ${notFound1.json?.errorCode})`);

    const notFound2 = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: userBToken, code: 'WRONG-FORMAT', deviceFingerprint: 'fp_b' },
    });
    assert(notFound2.status === 404 && notFound2.json?.errorCode === 'CODE_NOT_FOUND', 'Malformed code returned 404 CODE_NOT_FOUND');

    // =========================================================================
    // SCENARIO 8: Expired code -> HTTP 400 CODE_EXPIRED
    // =========================================================================
    console.log('\n[SCENARIO 8] Expired code returns CODE_EXPIRED');
    const genExp = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      headers: adminHeaders,
      body: { count: 1, durationHours: 24, maxDevices: 1 },
    });
    const expCode = genExp.json.codes[0];
    const expDocKey = normalizeActivationCode(expCode.code).firestoreDocId;
    const expDoc = getCollectionMap('activation_codes').get(expDocKey)!;
    expDoc.fields.status = 'EXPIRED';
    expDoc.fields.expiresAt = new Date(Date.now() - 3600_000).toISOString();
    expDoc.updateTime = nextUpdateTime();

    const expAct = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: userBToken, code: expCode.code, deviceFingerprint: 'fp_b' },
    });
    assert(expAct.status === 400 && expAct.json?.errorCode === 'CODE_EXPIRED', `Expired code returned 400 CODE_EXPIRED (got ${expAct.status} ${expAct.json?.errorCode})`);

    // =========================================================================
    // SCENARIO 9: Revoked & Disabled codes -> HTTP 400 CODE_REVOKED
    // =========================================================================
    console.log('\n[SCENARIO 9] Revoked and disabled codes return CODE_REVOKED');
    const genRev = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      headers: adminHeaders,
      body: { count: 2, durationHours: 24, maxDevices: 1 },
    });
    const revokedCode = genRev.json.codes[0];
    const disabledCode = genRev.json.codes[1];

    const revApi = await httpRequest(baseUrl, 'POST', `/api/admin/codes/${revokedCode.id}/revoke`, {
      headers: adminHeaders,
      body: { reason: 'Test revoke' },
    });
    assert(revApi.status === 200 && revApi.json?.success === true, 'Admin revoke succeeded');

    const disApi = await httpRequest(baseUrl, 'POST', `/api/admin/codes/${disabledCode.id}/toggle`, {
      headers: adminHeaders,
      body: { enabled: false },
    });
    assert(disApi.status === 200 && disApi.json?.success === true, 'Admin toggle disable succeeded');

    const tryRev = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: userBToken, code: revokedCode.code, deviceFingerprint: 'fp_b' },
    });
    assert(tryRev.status === 400 && tryRev.json?.errorCode === 'CODE_REVOKED', `Revoked code returned 400 CODE_REVOKED (got ${tryRev.json?.errorCode})`);

    const tryDis = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: userBToken, code: disabledCode.code, deviceFingerprint: 'fp_b' },
    });
    assert(tryDis.status === 400 && tryDis.json?.errorCode === 'CODE_REVOKED', `Disabled code returned 400 CODE_REVOKED (got ${tryDis.json?.errorCode})`);

    // =========================================================================
    // SCENARIO 10: Code already used by Account A attempted by Account B -> CODE_ALREADY_USED
    // =========================================================================
    console.log('\n[SCENARIO 10] Code used by Account A rejected for Account B with CODE_ALREADY_USED');
    simulateFreshContainerInstance();
    const stealAttempt = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: userBToken, code: code1.code, deviceFingerprint: 'fp_b' },
    });
    assert(stealAttempt.status === 409 && stealAttempt.json?.errorCode === 'CODE_ALREADY_USED', `Account B got 409 CODE_ALREADY_USED (got ${stealAttempt.status} ${stealAttempt.json?.errorCode})`);

    // =========================================================================
    // SCENARIO 11: Simultaneous two-account activation race condition
    // =========================================================================
    console.log('\n[SCENARIO 11] Simultaneous two-account activation race allows exactly 1 winner');
    const genRace = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      headers: adminHeaders,
      body: { count: 1, durationHours: 48, maxDevices: 1 },
    });
    const raceCode = genRace.json.codes[0];

    // 11a. HTTP concurrent race across Account A & Account B
    const [raceA, raceB] = await Promise.all([
      httpRequest(baseUrl, 'POST', '/api/auth/activate', {
        body: { idToken: userAToken, code: raceCode.code, deviceFingerprint: 'fp_race_a' },
      }),
      httpRequest(baseUrl, 'POST', '/api/auth/activate', {
        body: { idToken: userBToken, code: raceCode.code, deviceFingerprint: 'fp_race_b' },
      }),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    assert(raceStatuses[0] === 200 && raceStatuses[1] === 409, `Concurrent HTTP race yielded [200, 409] (got ${JSON.stringify(raceStatuses)})`);
    const loser = raceA.status === 409 ? raceA : raceB;
    assert(loser.json?.errorCode === 'CODE_ALREADY_USED', 'HTTP race loser received CODE_ALREADY_USED');

    // 11b. Direct cross-instance Firestore :commit updateTime precondition race
    const genCrossRace = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      headers: adminHeaders,
      body: { count: 1, durationHours: 24, maxDevices: 1 },
    });
    const crossCode = genCrossRace.json.codes[0];
    const crossDocKey = normalizeActivationCode(crossCode.code).firestoreDocId;
    const sharedDocBefore = await firestoreRest.getDocument<any>('activation_codes', crossDocKey, ownerToken);
    assert(sharedDocBefore.status === 'OK' && Boolean(sharedDocBefore.updateTime), 'Fetched shared doc updateTime');

    const nowIsoRace = new Date().toISOString();
    const txPromise1 = dbService.persistActivationAtomicTransaction({
      idToken: userAToken,
      codeRecord: { ...crossCode, status: 'ACTIVE', boundUserId: 'uid_user_a', activatedAt: nowIsoRace, updatedAt: nowIsoRace },
      codeUpdateTime: sharedDocBefore.updateTime,
      isMasterAdmin: false,
      deviceRecord: {
        id: 'dev_race_1', deviceId: 'dev_race_1', userId: 'uid_user_a', userEmail: 'trader.alpha@gmail.com',
        codeId: crossCode.id, code: crossCode.code, deviceToken: 'dev_tok_1', status: 'ACTIVE',
        createdAt: nowIsoRace, lastActiveAt: nowIsoRace,
      },
      userRecord: {
        uid: 'uid_user_a', email: 'trader.alpha@gmail.com', displayName: 'Trader Alpha', role: 'trader', status: 'ACTIVE',
        activeActivationId: crossCode.id, activeCode: crossCode.code, activeExpiresAt: nowIsoRace,
        createdAt: nowIsoRace, updatedAt: nowIsoRace,
      },
    });
    const txPromise2 = dbService.persistActivationAtomicTransaction({
      idToken: userBToken,
      codeRecord: { ...crossCode, status: 'ACTIVE', boundUserId: 'uid_user_b', activatedAt: nowIsoRace, updatedAt: nowIsoRace },
      codeUpdateTime: sharedDocBefore.updateTime,
      isMasterAdmin: false,
      deviceRecord: {
        id: 'dev_race_2', deviceId: 'dev_race_2', userId: 'uid_user_b', userEmail: 'trader.beta@gmail.com',
        codeId: crossCode.id, code: crossCode.code, deviceToken: 'dev_tok_2', status: 'ACTIVE',
        createdAt: nowIsoRace, lastActiveAt: nowIsoRace,
      },
      userRecord: {
        uid: 'uid_user_b', email: 'trader.beta@gmail.com', displayName: 'Trader Beta', role: 'trader', status: 'ACTIVE',
        activeActivationId: crossCode.id, activeCode: crossCode.code, activeExpiresAt: nowIsoRace,
        createdAt: nowIsoRace, updatedAt: nowIsoRace,
      },
    });
    const [tx1, tx2] = await Promise.all([txPromise1, txPromise2]);
    const txWinners = [tx1, tx2].filter((r) => r.ok === true);
    const txRejected = [tx1, tx2].filter((r) => !r.ok && (r.conflict || r.permissionDenied));
    assert(txWinners.length === 1 && txRejected.length === 1, 'Cross-instance :commit updateTime precondition allowed exactly 1 transaction and blocked rival');

    // =========================================================================
    // SCENARIO 12: Same-user double-click / repeat activation idempotency
    // =========================================================================
    console.log('\n[SCENARIO 12] Same-user repeat / double-click returns CODE_ALREADY_ACTIVATED safely');
    const devicesBeforeRepeat = Array.from(getCollectionMap('devices').values()).filter(
      (d) => d.fields.codeId === code1.id && d.fields.userId === 'uid_user_a'
    ).length;

    const [repeat1, repeat2] = await Promise.all([
      httpRequest(baseUrl, 'POST', '/api/auth/activate', {
        body: { idToken: userAToken, code: code1.code, deviceFingerprint: 'fp_device_alpha_1' },
      }),
      httpRequest(baseUrl, 'POST', '/api/auth/activate', {
        body: { idToken: userAToken, code: code1.code, deviceFingerprint: 'fp_device_alpha_1' },
      }),
    ]);
    assert(repeat1.status === 200 && repeat2.status === 200, 'Both repeat attempts returned HTTP 200');
    assert(repeat1.json?.alreadyActivated === true && repeat1.json?.errorCode === 'CODE_ALREADY_ACTIVATED', 'Repeat returns alreadyActivated=true & CODE_ALREADY_ACTIVATED');
    assert(repeat1.json?.expiresAt === actResA.json.expiresAt, 'Original expiresAt preserved without extension/corruption');
    assert(getCollectionMap('activation_codes').has(docKey1), 'Code was NOT deleted on retry');
    const devicesAfterRepeat = Array.from(getCollectionMap('devices').values()).filter(
      (d) => d.fields.codeId === code1.id && d.fields.userId === 'uid_user_a'
    ).length;
    assert(devicesAfterRepeat === devicesBeforeRepeat, 'No duplicate device records created on repeat');

    // =========================================================================
    // SCENARIO 13: Normalization consistency & live formatted code activation
    // =========================================================================
    console.log('\n[SCENARIO 13] Normalization formats preserve letters/digits & resolve cleanly');
    const expectedNorm = 'SABAA-1234-ABCD-56EF';
    const variants = [
      'sabaa-1234-abcd-56ef',
      '  SABAA - 1234 - abcd - 56ef  ',
      'sabaa1234abcd56ef',
      'SABAA—1234–abcd−56ef',
      'SABAA-١٢٣٤-abcd-۵۶EF',
      'S A B A A - 1 2 3 4 - A B C D - 5 6 E F',
      'https://t.me/sbaa_bot?start=SABAA-1234-ABCD-56EF',
      '\u200FSABAA-1234-ABCD-56EF\u200E',
    ];
    for (const v of variants) {
      const serverNorm = normalizeActivationCode(v);
      const clientNorm = sanitizeActivationCodeInput(v);
      assert(serverNorm.formatted === expectedNorm && serverNorm.isValidFormat, `Server normalized "${v}" -> ${serverNorm.formatted}`);
      assert(clientNorm === expectedNorm, `Client normalized "${v}" -> ${clientNorm}`);
    }

    // End-to-end activation using messy Telegram link + whitespace + lowercase of a freshly created code
    const genNorm = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      headers: adminHeaders,
      body: { count: 1, durationHours: 24, maxDevices: 1 },
    });
    const normCodeObj = genNorm.json.codes[0];
    const messyInput = `  https://t.me/sbaa_quant_bot?start=${normCodeObj.code.toLowerCase().replace(/-/g, ' — ')}  `;
    const messyAct = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: userBToken, code: messyInput, deviceFingerprint: 'fp_norm_b' },
    });
    assert(messyAct.status === 200 && messyAct.json?.code === normCodeObj.code, 'Normalized messy Telegram/Unicode code activated exact canonical DB code');

    // =========================================================================
    // SCENARIO 14: DB failures & plain-text Rate Exceeded resilience
    // =========================================================================
    console.log('\n[SCENARIO 14] DB failures & Rate Exceeded never produce phantom codes or JSON crashes');
    const codeCountBeforeFail = getCollectionMap('activation_codes').size;

    // 14a. Admin generation during Firestore 500 error
    injectFirestoreFailure = 'ERROR_500';
    const failGen500 = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      headers: adminHeaders,
      body: { count: 1, durationHours: 24, maxDevices: 1 },
    });
    injectFirestoreFailure = null;
    assert(failGen500.status === 500 && failGen500.json?.errorCode === 'DATABASE_ERROR', 'Admin generate returns 500 DATABASE_ERROR on DB outage');
    assert(failGen500.json?.cloudSynced === false, 'cloudSynced is false on DB failure');
    assert(getCollectionMap('activation_codes').size === codeCountBeforeFail, 'Zero phantom codes saved on DB outage');

    // 14b. Admin generation during PERMISSION_DENIED
    injectFirestoreFailure = 'PERMISSION_DENIED';
    const failGenPerm = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      headers: adminHeaders,
      body: { count: 1, durationHours: 24, maxDevices: 1 },
    });
    injectFirestoreFailure = null;
    assert(failGenPerm.status >= 400 && failGenPerm.json?.errorCode === 'AUTH_ERROR', 'Admin generate returns AUTH_ERROR on permission denial');
    assert(getCollectionMap('activation_codes').size === codeCountBeforeFail, 'Zero phantom codes saved on permission denial');

    // 14c. User activation fails on atomic :commit 500 -> code stays UNUSED!
    const genTxFail = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      headers: adminHeaders,
      body: { count: 1, durationHours: 24, maxDevices: 1 },
    });
    const txFailCode = genTxFail.json.codes[0];
    const txFailDocKey = normalizeActivationCode(txFailCode.code).firestoreDocId;

    injectCommitFailure = 'ERROR_500';
    const actFailRes = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: userBToken, code: txFailCode.code, deviceFingerprint: 'fp_tx_fail' },
    });
    injectCommitFailure = null;
    assert(actFailRes.status === 500 && actFailRes.json?.errorCode === 'DATABASE_ERROR', 'Failed commit returns 500 DATABASE_ERROR');
    const afterFailCode = getCollectionMap('activation_codes').get(txFailDocKey)?.fields;
    assert(afterFailCode?.status === 'UNUSED' && afterFailCode?.boundUserId === null, 'Code remains UNUSED and unbound when DB commit fails');

    // 14d. Upstream Identity Toolkit plain-text "Rate exceeded." returns valid JSON 429
    const rateRes = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: rateLimitedToken, code: txFailCode.code, deviceFingerprint: 'fp_rate' },
    });
    assert(rateRes.status === 429 && rateRes.json?.errorCode === 'RATE_LIMITED', 'Plain-text upstream "Rate exceeded." returns valid JSON 429 RATE_LIMITED');
    const authFailRes = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: expiredToken, code: txFailCode.code, deviceFingerprint: 'fp_exp_tok' },
    });
    assert(authFailRes.status === 401 && authFailRes.json?.errorCode === 'AUTH_ERROR', 'Expired/invalid Google token returns 401 AUTH_ERROR');

    // =========================================================================
    // SCENARIO 15: Environment / DB parity & workspace .data cleanliness
    // =========================================================================
    console.log('\n[SCENARIO 15] Environment config parity & workspace .data preservation');
    const restCfg = firestoreRest.getProjectConfig();
    const dbSummary = dbService.getCloudConfigSummary();
    const apiKeyResolved = getFirebaseApiKey();
    assert(restCfg?.projectId === 'dogwood-jigsaw-tlkcn', 'FirestoreRestService targets dogwood-jigsaw-tlkcn');
    assert(restCfg?.firestoreDatabaseId === workspaceConfigRaw.firestoreDatabaseId, 'FirestoreRestService targets exact firestoreDatabaseId');
    assert(dbSummary.projectId === restCfg?.projectId && dbSummary.databaseId === restCfg?.firestoreDatabaseId, 'DatabaseService cloud summary matches config');
    assert(apiKeyResolved === workspaceConfigRaw.apiKey, 'authVerifier resolves exact apiKey from firebase-applet-config.json');

    const afterWorkspaceCodes = fs.existsSync(originalCodesPath)
      ? fs.readFileSync(originalCodesPath, 'utf8')
      : '';
    assert(afterWorkspaceCodes === originalCodesSnapshot, 'Workspace .data/activation_codes.json is 100% untouched');

    const parsedOriginal = JSON.parse(afterWorkspaceCodes);
    const originalKeys = Object.keys(parsedOriginal);
    assert(
      originalKeys.includes('code_master_sbaa0000') &&
        parsedOriginal['code_1791106560861_c0290f63']?.code === 'SABAA-B75E-B878-8AEF' &&
        parsedOriginal['code_1791106560959_4270f89d']?.code === 'SABAA-6731-539C-BAFF' &&
        parsedOriginal['code_1791106863323_b2ef7636']?.code === 'SABAA-09BA-39F0-59C2',
      'All 3 legitimate activation codes and code_master_sbaa0000 remain intact'
    );

    // =========================================================================
    // SCENARIO 16: Dual owner account, pre-bound email, honest cloud status & cross-instance codeId action
    // =========================================================================
    console.log('\n[SCENARIO 16] Second owner account, pre-bound email, honest cloudConnected, and sanitized 403');
    const owner2Headers = {
      'x-admin-token': adminToken,
      'x-firebase-id-token': owner2Token,
    };
    const nonAdminHeaders = {
      'x-admin-token': adminToken,
      'x-firebase-id-token': userAToken,
    };

    // 16a. Non-owner Google account gets honest cloudConnected=false, cloudPermissionDenied=true & sanitized 403 error (no raw JSON!)
    const nonAdminList = await httpRequest(baseUrl, 'GET', '/api/admin/codes', { headers: nonAdminHeaders });
    assert(
      nonAdminList.status === 200 &&
        nonAdminList.json?.cloudConnected === false &&
        nonAdminList.json?.cloudPermissionDenied === true,
      'GET /api/admin/codes returns cloudConnected=false & cloudPermissionDenied=true for non-owner Google account'
    );

    const nonAdminSync = await httpRequest(baseUrl, 'POST', '/api/admin/codes/sync-cloud', {
      headers: nonAdminHeaders,
    });
    assert(
      nonAdminSync.status === 403 &&
        nonAdminSync.json?.errorCode === 'AUTH_ERROR' &&
        nonAdminSync.json?.cloudPermissionDenied === true &&
        !String(nonAdminSync.json?.error || '').includes('"status"'),
      'POST /api/admin/codes/sync-cloud returns 403 AUTH_ERROR with clean message (no raw Firestore JSON)'
    );

    const nonAdminGen = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      headers: nonAdminHeaders,
      body: { count: 1, durationHours: 720, maxDevices: 10, boundUserEmail: '0777005041a@gmail.com' },
    });
    assert(
      nonAdminGen.status === 403 &&
        nonAdminGen.json?.errorCode === 'AUTH_ERROR' &&
        nonAdminGen.json?.cloudPermissionDenied === true &&
        !String(nonAdminGen.json?.error || '').includes('"PERMISSION_DENIED"'),
      'POST /api/admin/codes/generate returns 403 AUTH_ERROR with clean Arabic error (no raw JSON)'
    );

    // 16b. Owner 2 (mrh494352@gmail.com) gets cloudConnected=true & generates pre-bound code
    const owner2List = await httpRequest(baseUrl, 'GET', '/api/admin/codes', { headers: owner2Headers });
    assert(owner2List.status === 200 && owner2List.json?.cloudConnected === true, 'Owner 2 GET /api/admin/codes returns cloudConnected=true');

    const genPrebound = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      headers: owner2Headers,
      body: { count: 1, durationHours: 720, maxDevices: 10, boundUserEmail: '0777005041a@gmail.com' },
    });
    assert(genPrebound.status === 200 && genPrebound.json?.cloudSynced === true, 'Owner 2 generated pre-bound code cleanly');
    const preboundCode = genPrebound.json.codes[0];

    // Wrong user rejected, intended pre-bound email activates cleanly
    const wrongUserAct = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: userBToken, code: preboundCode.code, deviceFingerprint: 'fp_wrong' },
    });
    assert(wrongUserAct.status === 409 && wrongUserAct.json?.errorCode === 'CODE_ALREADY_USED', 'Wrong Google user rejected for pre-bound code');

    const rightUserAct = await httpRequest(baseUrl, 'POST', '/api/auth/activate', {
      body: { idToken: preboundUserToken, code: preboundCode.code, deviceFingerprint: 'fp_right' },
    });
    assert(rightUserAct.status === 200 && rightUserAct.json?.success === true, 'Target pre-bound user activated code cleanly');

    // 16c. Fresh container admin revoke by codeId (code_...) resolves via Firestore queryByField
    simulateFreshContainerInstance();
    const freshRevoke = await httpRequest(baseUrl, 'POST', `/api/admin/codes/${preboundCode.id}/revoke`, {
      headers: owner2Headers,
      body: { reason: 'Cross-container codeId revoke check' },
    });
    assert(freshRevoke.status === 200 && freshRevoke.json?.success === true, 'Fresh container revoked code by canonical code_id via Firestore lookup');

    // =========================================================================
    // SCENARIO 17: Body token fallback, unverified email 403, NaN sanitization & revoke/toggle PERMISSION_DENIED
    // =========================================================================
    console.log('\n[SCENARIO 17] Body token fallback, emailVerified=false 403, NaN sanitization & PERMISSION_DENIED propagation');

    // 17a. Proxy header-strip resilience: POST sync-cloud and generate with tokens ONLY in JSON body
    const bodySync = await httpRequest(baseUrl, 'POST', '/api/admin/codes/sync-cloud', {
      body: { adminToken, firebaseIdToken: ownerToken },
    });
    assert(bodySync.status === 200 && bodySync.json?.success === true && bodySync.json?.cloudConnected === true, 'POST /api/admin/codes/sync-cloud succeeds via JSON body adminToken + firebaseIdToken');

    const bodyGen = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      body: {
        adminToken,
        firebaseIdToken: ownerToken,
        count: 1,
        durationHours: 48,
        maxDevices: 2,
      },
    });
    assert(bodyGen.status === 200 && bodyGen.json?.success === true && bodyGen.json?.cloudSynced === true, 'POST /api/admin/codes/generate succeeds via JSON body tokens');
    const bodyGenCode = bodyGen.json.codes[0];

    // 17b. emailVerified: false returns clean 403 AUTH_ERROR JSON
    const unverifiedSync = await httpRequest(baseUrl, 'POST', '/api/admin/codes/sync-cloud', {
      body: { adminToken, firebaseIdToken: unverifiedOwnerToken },
    });
    assert(unverifiedSync.status === 403 && unverifiedSync.json?.errorCode === 'AUTH_ERROR' && unverifiedSync.json?.cloudPermissionDenied === true, 'Unverified Google email rejected with structured 403 AUTH_ERROR on sync-cloud');

    const unverifiedGen = await httpRequest(baseUrl, 'POST', '/api/admin/codes/generate', {
      body: {
        adminToken,
        firebaseIdToken: unverifiedOwnerToken,
        count: 1,
        durationHours: 24,
        maxDevices: 1,
      },
    });
    assert(unverifiedGen.status === 403 && unverifiedGen.json?.errorCode === 'AUTH_ERROR' && unverifiedGen.json?.cloudSynced === false, 'Unverified Google email rejected with structured 403 AUTH_ERROR on generate');

    // 17c. toCleanActivationCode sanitizes NaN / invalid numbers safely
    const sanitizedCode = toCleanActivationCode({
      ...bodyGenCode,
      durationHours: Number.NaN,
      maxDevices: Number.NaN,
      activeDevicesCount: -5,
    });
    assert(sanitizedCode.durationHours === 0 && sanitizedCode.maxDevices === 1 && sanitizedCode.activeDevicesCount === 0, 'toCleanActivationCode safely clamps NaN/negative numeric values');

    // 17d. Non-owner Google account attempting revoke/user-toggle propagates clean 403 AUTH_ERROR
    const nonAdminRevoke = await httpRequest(baseUrl, 'POST', `/api/admin/codes/${bodyGenCode.id}/revoke`, {
      body: { adminToken, firebaseIdToken: userAToken, reason: 'Unauthorized test' },
    });
    assert(nonAdminRevoke.status === 403 && nonAdminRevoke.json?.errorCode === 'AUTH_ERROR', 'Non-owner revoke propagates structured 403 AUTH_ERROR');

    const nonAdminUserToggle = await httpRequest(baseUrl, 'POST', '/api/admin/users/uid_user_a/toggle', {
      body: { adminToken, firebaseIdToken: userBToken, active: false },
    });
    assert(nonAdminUserToggle.status === 403 && nonAdminUserToggle.json?.errorCode === 'AUTH_ERROR', 'Non-owner user toggle propagates structured 403 AUTH_ERROR');

    console.log('\n===================================================================');
    console.log('✓✓✓ ALL 17 ACTIVATION LIFECYCLE SCENARIOS PASSED 100%! ✓✓✓');
    console.log('===================================================================');
  } finally {
    globalThis.fetch = originalFetch;
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    process.chdir(originalCwd);
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

runVerificationSuite().catch((err) => {
  console.error('\nVerification suite FAILED:', err);
  process.exit(1);
});
