/**
 * tests/userSsdIsolation.test.ts
 *
 * Comprehensive Multi-User SSD Connection Isolation & Live REAL Trading Test Suite:
 * Covers 3 accounts (User A, User B, Admin) against a real Express server (`createServerApp`)
 * and a multi-token Socket.IO WebSocket broker mock (`ws`):
 * 1. Unlinked User A -> GET /api/ssd/balance & POST /api/account/balance/refresh return 400 + exact Arabic prompt (no $10,000, no admin fallback)
 * 2. Admin links Admin REAL SSD ($9,120.00) -> User A & User B remain unlinked & rejected with Arabic prompt (zero Admin/Owner fallback)
 * 3. User A ($1,250.50) & User B ($4,800.75) connect independently in REAL mode -> masked connection records, zero plaintext secrets
 * 4. Page refresh / state re-read -> /api/ssd/connection & /api/status preserve isolated user state & balances
 * 5. Cross-user access rejection -> HTTP 403 FORBIDDEN_CROSS_USER_ACCESS
 * 6. Concurrent Promise.all balance & status requests across User A, User B, Admin -> zero cross-talk
 * 7. Per-user settings & AutoTrader config isolation
 * 8. Order stake validation guards (INVALID_AMOUNT / INSUFFICIENT_BALANCE) without fake 403 REAL_TRADING_DISABLED block
 * 9. Per-user isolated live REAL trade execution (`42["openOrder", ...]`) & broker balance sync (never leaking to User B)
 * 10. Independent disconnect -> disconnecting User A keeps User B connected with $4,800.75
 * 11. Simulated server restart -> reload encrypted vault + secrets from disk, seamlessly restoring User A & User B in REAL mode
 * 12. Missing/expired user session -> HTTP 401
 * 13. Failed broker auth (NotAuthorized) -> explicit failure without fallback or $10,000
 * 14. Delete SSD connection -> balance immediately reverts to "يرجى ربط حساب SSD الخاص بك أولًا"
 * 15. DEMO rejection (`NotAuthorized` + `41`) automatically recovers to REAL (`isDemo: 0`) + masked UID resilience
 */

import fs from 'fs';
import path from 'path';
import http from 'http';
import { WebSocketServer } from 'ws';

process.env.DISABLE_SERVER_LISTEN = '1';

function assert(condition: unknown, msg: string): asserts condition {
  if (!condition) {
    console.error(`  ✗ [FAIL] ${msg}`);
    throw new Error(`Assertion failed: ${msg}`);
  }
  console.log(`  ✓ [PASS] ${msg}`);
}

const DATA_DIR = path.resolve(process.cwd(), '.data');

interface DataSnapshot {
  files: Map<string, Buffer>;
  dirsExisted: Set<string>;
}

function captureDataSnapshot(): DataSnapshot {
  const files = new Map<string, Buffer>();
  const dirsExisted = new Set<string>();
  if (!fs.existsSync(DATA_DIR)) {
    return { files, dirsExisted };
  }
  const walk = (dir: string) => {
    dirsExisted.add(dir);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        files.set(full, fs.readFileSync(full));
      }
    }
  };
  walk(DATA_DIR);
  return { files, dirsExisted };
}

function restoreDataSnapshot(snap: DataSnapshot): void {
  if (!fs.existsSync(DATA_DIR)) return;
  const removeExtras = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        removeExtras(full);
        if (!snap.dirsExisted.has(full)) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } else if (entry.isFile()) {
        if (!snap.files.has(full)) {
          fs.rmSync(full, { force: true });
        }
      }
    }
  };
  removeExtras(DATA_DIR);
  for (const [filePath, buf] of snap.files.entries()) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, buf);
  }
}

async function startMockBrokerWsServer(): Promise<{
  port: number;
  endpoint: string;
  close: () => Promise<void>;
}> {
  const accountBalances: Record<number, number> = {
    100001: 1250.5,
    200002: 4800.75,
    900009: 9120.0,
    98148605: 550.25,
    777777: 0,
  };

  const tokenMap: Record<string, { uid: number; valid: boolean; requireIsDemoZero?: boolean }> = {
    tok_user_a_1234567890: { uid: 100001, valid: true },
    tok_user_b_0987654321: { uid: 200002, valid: true },
    tok_admin_9999999999: { uid: 900009, valid: true },
    tok_bridge_only_isdemo0_12: { uid: 98148605, valid: true, requireIsDemoZero: true },
    tok_invalid_expired_00: { uid: 777777, valid: false },
  };

  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
  const addr = wss.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  wss.on('connection', (socket) => {
    let authedAccount: { uid: number; isDemo: 0 | 1 } | null = null;
    socket.send('0{"sid":"mock_eio_sid","upgrades":[],"pingInterval":25000,"pingTimeout":20000}');

    socket.on('message', (raw) => {
      const msg = raw.toString('utf8');
      if (msg === '2') {
        socket.send('3');
        return;
      }
      if (msg === '40') {
        socket.send('40{"sid":"mock_sio_sid"}');
        return;
      }
      if (msg.startsWith('42[')) {
        try {
          const parsed = JSON.parse(msg.slice(2));
          const ev = parsed[0];
          const payload = parsed[1];
          if (ev === 'auth') {
            const tok = String(payload?.session || '').trim();
            const match = tokenMap[tok];
            if (!match || !match.valid) {
              socket.send('42["NotAuthorized",{"reason":"Invalid or expired session"}]');
              socket.send('41');
              return;
            }
            if (match.requireIsDemoZero && (payload?.isDemo !== 0 || Number(payload?.uid) !== match.uid)) {
              // Simulate exact Pocket Option api-eu rejection: NotAuthorized + immediate 41 + close
              socket.send('42["NotAuthorized"]');
              socket.send('41');
              socket.close(1005);
              return;
            }
            const reqIsDemo: 0 | 1 = payload?.isDemo === 1 ? 1 : 0;
            authedAccount = { uid: match.uid, isDemo: reqIsDemo };
            const curBal = accountBalances[match.uid] ?? 0;
            if (match.requireIsDemoZero) {
              socket.send('451-["successauth",{"_placeholder":true,"num":0}]');
              socket.send(JSON.stringify({ serverName: 'api-eu MOCK' }));
              socket.send('451-["successupdateBalance",{"_placeholder":true,"num":0}]');
              socket.send(JSON.stringify({ uid: match.uid, login: 114351716, isDemo: 0, balance: curBal }));
              return;
            }
            socket.send(`42["successauth",{"uid":${match.uid},"isDemo":${reqIsDemo}}]`);
            socket.send(
              `42["updateBalance",{"balance":${curBal},"isDemo":${reqIsDemo},"uid":${match.uid},"currency":"USD"}]`
            );
            return;
          }
          if (authedAccount && ev === 'openOrder') {
            const amt = Number(payload?.amount || 0);
            const curBal = accountBalances[authedAccount.uid] ?? 0;
            if (!Number.isFinite(amt) || amt <= 0 || amt > curBal) {
              socket.send(
                `42["failopenOrder",{"requestId":${Number(payload?.requestId || 0)},"error":"Insufficient balance"}]`
              );
              return;
            }
            const nextBal = Math.round((curBal - amt) * 100) / 100;
            accountBalances[authedAccount.uid] = nextBal;
            const nowSec = Math.floor(Date.now() / 1000);
            const duration = Number(payload?.time || 60);
            const reqId = Number(payload?.requestId || Date.now());
            const dealId = `deal_${authedAccount.uid}_${reqId}`;
            socket.send(
              `42["successopenOrder",${JSON.stringify({
                id: dealId,
                requestId: reqId,
                asset: payload?.asset || 'EURUSD_otc',
                amount: amt,
                command: payload?.action === 'put' ? 1 : 0,
                openPrice: 1.085,
                openTimestamp: nowSec,
                closeTimestamp: nowSec + duration,
                isDemo: authedAccount.isDemo,
                percentProfit: 88,
              })}]`
            );
            socket.send(
              `42["updateBalance",{"balance":${nextBal},"isDemo":${authedAccount.isDemo},"uid":${authedAccount.uid},"currency":"USD"}]`
            );
            return;
          }
          if (
            authedAccount &&
            (ev === 'change-account' ||
              ev === 'change_account' ||
              ev === 'update_balance' ||
              ev === 'updateBalance' ||
              ev === 'getBalance' ||
              ev === 'get_balance' ||
              ev === 'balance')
          ) {
            const curBal = accountBalances[authedAccount.uid] ?? 0;
            socket.send(
              `42["updateBalance",{"balance":${curBal},"isDemo":${authedAccount.isDemo},"uid":${authedAccount.uid},"currency":"USD"}]`
            );
          }
        } catch {
          // ignore malformed client frame
        }
      }
    });
  });

  return {
    port,
    endpoint: `ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`,
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) {
          try {
            client.terminate();
          } catch {}
        }
        wss.close(() => resolve());
      }),
  };
}

async function apiReq(
  baseUrl: string,
  method: string,
  urlPath: string,
  auth?: { sessionToken: string; deviceToken: string } | null,
  body?: any
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {};
  if (auth) {
    headers['x-session-token'] = auth.sessionToken;
    headers['x-device-token'] = auth.deviceToken;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

async function run() {
  const dataSnap = captureDataSnapshot();
  const mockWs = await startMockBrokerWsServer();
  let httpServer: http.Server | null = null;
  let cleanupRefs: {
    workspaceManager: any;
    userSsdConnectionService: any;
  } | null = null;

  try {
    console.log('\n=== SBAA Per-User SSD Isolation & Live REAL Trading Verification ===\n');

    const { createServerApp } = await import('../serverMain');
    const { dbService } = await import('../server/services/DatabaseService');
    const { workspaceManager } = await import('../server/services/UserWorkspaceManager');
    const { userSsdConnectionService } = await import('../server/services/UserSsdConnectionService');
    cleanupRefs = { workspaceManager, userSsdConnectionService };

    const app = await createServerApp({ enableVite: false });
    httpServer = http.createServer(app);
    await new Promise<void>((resolve) => httpServer!.listen(0, '127.0.0.1', () => resolve()));
    const serverAddr = httpServer.address();
    const basePort = typeof serverAddr === 'object' && serverAddr ? serverAddr.port : 0;
    const baseUrl = `http://127.0.0.1:${basePort}`;

    // Provision 3 isolated active test users (User A, User B, Admin) in local store
    const nowIso = new Date().toISOString();
    const expIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const makeAuthActor = async (tag: string, email: string, role: 'trader' | 'admin') => {
      const uid = `test_uid_${tag}_${Date.now()}`;
      const codeId = `test_code_${tag}`;
      const codeStr = `SBAA-${tag.toUpperCase()}-9999`;
      const deviceToken = `dev_tok_${tag}_${Date.now()}`;
      const sessionToken = `sess_tok_${tag}_${Date.now()}`;

      await dbService.saveActivationCode({
        id: codeId,
        code: codeStr,
        status: 'ACTIVE',
        durationHours: 24,
        durationLabel: '24 Hours',
        maxDevices: 2,
        activeDevicesCount: 1,
        boundUserId: uid,
        boundUserEmail: email,
        createdAt: nowIso,
        createdBy: 'test',
        updatedAt: nowIso,
        activatedAt: nowIso,
        expiresAt: expIso,
      });

      await dbService.saveUser({
        uid,
        email,
        displayName: `Test ${tag}`,
        role,
        status: 'ACTIVE',
        activeActivationId: codeId,
        activeExpiresAt: expIso,
        activeCode: codeStr,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastLoginAt: nowIso,
      });

      await dbService.saveDevice({
        id: `dev_${tag}`,
        deviceId: `dev_${tag}`,
        userId: uid,
        userEmail: email,
        codeId,
        code: codeStr,
        deviceToken,
        status: 'ACTIVE',
        createdAt: nowIso,
        lastSeenAt: nowIso,
      });

      await dbService.saveSession({
        id: `sess_${tag}`,
        sessionToken,
        userId: uid,
        userEmail: email,
        deviceId: `dev_${tag}`,
        deviceToken,
        codeId,
        code: codeStr,
        status: 'ACTIVE',
        expiresAt: expIso,
        createdAt: nowIso,
        lastVerifiedAt: nowIso,
      });

      return { uid, email, sessionToken, deviceToken };
    };

    const userA = await makeAuthActor('user_a', 'usera.isolation@test.local', 'trader');
    const userB = await makeAuthActor('user_b', 'userb.isolation@test.local', 'trader');
    const adminUser = await makeAuthActor('admin', 'admin.isolation@test.local', 'admin');

    // Scenario 1: Unlinked user gets exact Arabic prompt & no fake $10,000 balance
    console.log('1. Testing unlinked user balance rejection (zero $10,000 default)...');
    const unlinkedBalA = await apiReq(baseUrl, 'GET', '/api/ssd/balance', userA);
    assert(unlinkedBalA.status === 400, 'Unlinked User A /api/ssd/balance returns HTTP 400');
    assert(
      unlinkedBalA.json?.error === 'يرجى ربط حساب SSD الخاص بك أولًا',
      'Unlinked User A receives exact Arabic prompt'
    );
    assert(unlinkedBalA.json?.balance === null, 'Unlinked User A balance is null (no $10,000)');

    const unlinkedRefreshA = await apiReq(baseUrl, 'POST', '/api/account/balance/refresh', userA, {});
    assert(unlinkedRefreshA.status === 400, 'Unlinked User A balance refresh returns HTTP 400');
    assert(
      unlinkedRefreshA.json?.error === 'يرجى ربط حساب SSD الخاص بك أولًا',
      'Unlinked User A refresh returns exact Arabic prompt'
    );

    // Scenario 2: Admin links Admin REAL SSD; User A & User B still have ZERO fallback to Admin
    console.log('2. Testing Admin REAL link never leaks or falls back to User A or User B...');
    const adminConnect = await apiReq(baseUrl, 'POST', '/api/ssd/connect', adminUser, {
      sessionToken: `42["auth",{"session":"tok_admin_9999999999","isDemo":0,"uid":900009,"platform":2}]`,
      endpoint: mockWs.endpoint,
    });
    assert(adminConnect.status === 200 && adminConnect.json?.success === true, 'Admin connects own REAL SSD cleanly');
    assert(adminConnect.json?.accountMode === 'REAL', `Admin defaults cleanly to REAL mode (got ${adminConnect.json?.accountMode})`);
    assert(adminConnect.json?.balance === 9120.0, `Admin balance is 9120.00 (got ${adminConnect.json?.balance})`);

    const stillUnlinkedA = await apiReq(baseUrl, 'GET', '/api/ssd/balance', userA);
    const stillUnlinkedB = await apiReq(baseUrl, 'GET', '/api/ssd/balance', userB);
    assert(
      stillUnlinkedA.status === 400 && stillUnlinkedA.json?.error === 'يرجى ربط حساب SSD الخاص بك أولًا',
      'User A has ZERO fallback to Admin SSD'
    );
    assert(
      stillUnlinkedB.status === 400 && stillUnlinkedB.json?.error === 'يرجى ربط حساب SSD الخاص بك أولًا',
      'User B has ZERO fallback to Admin SSD'
    );

    // Scenario 3: User A & User B link their own independent REAL SSD sessions
    console.log('3. Testing User A and User B independent REAL SSD connection & masked storage...');
    const connA = await apiReq(baseUrl, 'POST', '/api/ssd/connect', userA, {
      sessionToken: `42["auth",{"session":"tok_user_a_1234567890","isDemo":0,"uid":100001,"platform":2}]`,
      endpoint: mockWs.endpoint,
      isDemo: false,
    });
    assert(connA.status === 200 && connA.json?.success === true, 'User A REAL SSD connect succeeded');
    assert(connA.json?.accountMode === 'REAL', `User A accountMode is REAL (got ${connA.json?.accountMode})`);
    assert(connA.json?.balance === 1250.5, `User A balance is 1250.50 (got ${connA.json?.balance})`);
    assert(
      !JSON.stringify(connA.json).includes('tok_user_a_1234567890'),
      'Plaintext SSD secret of User A is never returned in API response'
    );

    const connB = await apiReq(baseUrl, 'POST', '/api/ssd/connect', userB, {
      sessionToken: `42["auth",{"session":"tok_user_b_0987654321","isDemo":0,"uid":200002,"platform":2}]`,
      endpoint: mockWs.endpoint,
    });
    assert(connB.status === 200 && connB.json?.success === true, 'User B REAL SSD connect succeeded');
    assert(connB.json?.accountMode === 'REAL', `User B accountMode is REAL (got ${connB.json?.accountMode})`);
    assert(connB.json?.balance === 4800.75, `User B balance is 4800.75 (got ${connB.json?.balance})`);
    assert(
      !JSON.stringify(connB.json).includes('tok_user_b_0987654321'),
      'Plaintext SSD secret of User B is never returned in API response'
    );

    // Scenario 4: Page refresh / metadata & status isolation
    console.log('4. Testing page-refresh persistence & isolated status per user...');
    const metaA = await apiReq(baseUrl, 'GET', '/api/ssd/connection', userA);
    const metaB = await apiReq(baseUrl, 'GET', '/api/ssd/connection', userB);
    assert(metaA.json?.connection?.user_id === userA.uid, 'User A metadata belongs strictly to User A');
    assert(metaB.json?.connection?.user_id === userB.uid, 'User B metadata belongs strictly to User B');
    assert(metaA.json?.connection?.account_type === 'REAL', 'User A metadata persisted as REAL');
    assert(metaB.json?.connection?.account_type === 'REAL', 'User B metadata persisted as REAL');
    assert(metaA.json?.connection?.demo_balance === 1250.5, 'User A connection record reflects $1250.50');
    assert(metaB.json?.connection?.demo_balance === 4800.75, 'User B connection record reflects $4800.75');

    // Scenario 5: Cross-user access rejection (HTTP 403)
    console.log('5. Testing cross-user access rejection (HTTP 403)...');
    const crossGet = await apiReq(baseUrl, 'GET', `/api/ssd/connection?userId=${encodeURIComponent(userB.uid)}`, userA);
    assert(crossGet.status === 403, `User A querying User B connection rejected with 403 (got ${crossGet.status})`);
    const crossPost = await apiReq(baseUrl, 'POST', '/api/ssd/balance', userA, { userId: userB.uid });
    assert(crossPost.status === 403 || crossPost.status === 404, 'Cross-user target rejected');
    const crossDel = await apiReq(baseUrl, 'DELETE', `/api/ssd/connection?userId=${encodeURIComponent(userB.uid)}`, userA);
    assert(crossDel.status === 403, `User A deleting User B connection rejected with 403 (got ${crossDel.status})`);

    // Scenario 6: Concurrent requests across all 3 accounts
    console.log('6. Testing concurrent requests (Promise.all) across User A, User B, Admin...');
    const [concA, concB, concAdm] = await Promise.all([
      apiReq(baseUrl, 'GET', '/api/ssd/balance', userA),
      apiReq(baseUrl, 'GET', '/api/ssd/balance', userB),
      apiReq(baseUrl, 'GET', '/api/ssd/balance', adminUser),
    ]);
    assert(concA.json?.balance === 1250.5, `Concurrent User A balance === 1250.5 (got ${concA.json?.balance})`);
    assert(concB.json?.balance === 4800.75, `Concurrent User B balance === 4800.75 (got ${concB.json?.balance})`);
    assert(concAdm.json?.balance === 9120.0, `Concurrent Admin balance === 9120.0 (got ${concAdm.json?.balance})`);

    // Scenario 7: Settings & AutoTrader configuration isolation
    console.log('7. Testing per-user strategy & AutoTrader settings isolation...');
    const threshA = await apiReq(baseUrl, 'POST', '/api/strategy/threshold', userA, { threshold: 90 });
    assert(threshA.status === 200 && threshA.json?.selectedThreshold === 90, 'User A threshold updated to 90');
    const autoA = await apiReq(baseUrl, 'POST', '/api/autotrader/save-settings', userA, { amount: 25, maxDailyTrades: 3 });
    assert(autoA.status === 200 && autoA.json?.status?.config?.amount === 25, 'User A AutoTrader amount updated to 25');

    const statusB = await apiReq(baseUrl, 'GET', '/api/status', userB);
    const autoB = await apiReq(baseUrl, 'GET', '/api/autotrader/status', userB);
    assert(
      statusB.json?.strategySettings?.selectedThreshold !== 90,
      `User B threshold unaffected by User A (got ${statusB.json?.strategySettings?.selectedThreshold})`
    );
    assert(
      autoB.json?.config?.amount !== 25,
      `User B AutoTrader amount unaffected by User A (got ${autoB.json?.config?.amount})`
    );

    // Scenario 8: Order stake bounds & balance guards (no fake 403 REAL_TRADING_DISABLED block)
    console.log('8. Testing live order amount & insufficient balance guards...');
    const invalidAmtOrder = await apiReq(baseUrl, 'POST', '/api/orders', userA, {
      asset: 'EURUSD_otc',
      amount: 0,
      action: 'call',
      mode: 'REAL',
    });
    const tooLargeOrder = await apiReq(baseUrl, 'POST', '/api/orders', userA, {
      asset: 'EURUSD_otc',
      amount: 5000,
      action: 'call',
    });
    assert(
      invalidAmtOrder.status === 400 && invalidAmtOrder.json?.errorCode === 'INVALID_AMOUNT',
      `Zero/invalid stake rejected with INVALID_AMOUNT (got ${invalidAmtOrder.status} / ${invalidAmtOrder.json?.errorCode})`
    );
    assert(
      tooLargeOrder.status === 400 && tooLargeOrder.json?.errorCode === 'INVALID_AMOUNT',
      `Stake > $1000 rejected cleanly without touching balance (got ${tooLargeOrder.status} / ${tooLargeOrder.json?.errorCode})`
    );

    // Scenario 9: Isolated live REAL trade execution for User A (does not leak to User B)
    console.log('9. Testing isolated live REAL trade execution (`42["openOrder", ...]`)...');
    const liveOrderA = await apiReq(baseUrl, 'POST', '/api/orders', userA, {
      asset: 'EURUSD_otc',
      amount: 50,
      action: 'call',
      time: 60,
    });
    assert(liveOrderA.status === 200 && liveOrderA.json?.success === true, 'User A live REAL trade opened');
    assert(liveOrderA.json?.accountType === 'REAL', `Live order reports accountType=REAL (got ${liveOrderA.json?.accountType})`);
    assert(liveOrderA.json?.simulationOnly === undefined, 'Order has no simulationOnly=true flag');

    // Allow immediate broker updateBalance frame to sync
    await new Promise((r) => setTimeout(r, 60));

    const ordersA = await apiReq(baseUrl, 'GET', '/api/orders', userA);
    const ordersB = await apiReq(baseUrl, 'GET', '/api/orders', userB);
    const balAfterTradeA = await apiReq(baseUrl, 'GET', '/api/ssd/balance', userA);
    const balAfterTradeB = await apiReq(baseUrl, 'GET', '/api/ssd/balance', userB);
    assert(ordersA.json?.activeDeals?.length === 1, 'User A sees own live active deal');
    assert(ordersB.json?.activeDeals?.length === 0, 'User B active deals remain 0');
    assert(balAfterTradeA.json?.balance === 1200.5, `User A balance reflects live broker deduction (1200.50, got ${balAfterTradeA.json?.balance})`);
    assert(balAfterTradeB.json?.balance === 4800.75, `User B balance untouched (4800.75, got ${balAfterTradeB.json?.balance})`);

    // Scenario 10: Independent disconnect
    console.log('10. Testing independent disconnect (User A disconnects, User B stays live)...');
    const discA = await apiReq(baseUrl, 'POST', '/api/ssd/disconnect', userA, { deleteRecord: false });
    assert(discA.status === 200 && discA.json?.success === true, 'User A disconnected');
    const postDiscBalA = await apiReq(baseUrl, 'GET', '/api/ssd/balance', userA);
    const postDiscBalB = await apiReq(baseUrl, 'GET', '/api/ssd/balance', userB);
    assert(
      postDiscBalA.status === 400 && postDiscBalA.json?.error === 'يرجى ربط حساب SSD الخاص بك أولًا',
      'Disconnected User A returns Arabic prompt'
    );
    assert(postDiscBalB.status === 200 && postDiscBalB.json?.balance === 4800.75, 'User B remains connected with $4800.75');

    // Scenario 11: Reconnect User A, open a live trade, & simulate full server restart (encrypted vault reload)
    console.log('11. Testing server restart persistence & encrypted REAL SSD restoration...');
    const reconnA = await apiReq(baseUrl, 'POST', '/api/ssd/connect', userA, {
      sessionToken: `42["auth",{"session":"tok_user_a_1234567890","isDemo":0,"uid":100001,"platform":2}]`,
      endpoint: mockWs.endpoint,
    });
    assert(reconnA.status === 200 && reconnA.json?.success === true, 'User A reconnected before restart simulation');
    assert(reconnA.json?.accountMode === 'REAL', 'Reconnected User A preserves REAL mode');

    const liveBeforeRestart = await apiReq(baseUrl, 'POST', '/api/orders', userA, {
      asset: 'EURUSD_otc',
      amount: 50,
      action: 'call',
      time: 60,
    });
    assert(liveBeforeRestart.status === 200 && liveBeforeRestart.json?.success === true, 'User A live trade opened prior to restart');

    // Clear in-memory workspaces & reload encrypted SSD vault from disk
    workspaceManager.resetAllWorkspacesForTests();
    userSsdConnectionService.reloadFromDisk();

    const [restoredA, restoredB] = await Promise.all([
      apiReq(baseUrl, 'GET', '/api/ssd/balance', userA),
      apiReq(baseUrl, 'GET', '/api/ssd/balance', userB),
    ]);
    assert(
      restoredA.status === 200 && restoredA.json?.balance === 1150.5 && restoredA.json?.accountType === 'REAL',
      `User A seamlessly restored from encrypted vault in REAL mode with live broker balance 1150.50 (got ${restoredA.json?.balance} / ${restoredA.json?.accountType})`
    );
    assert(
      restoredB.status === 200 && restoredB.json?.balance === 4800.75 && restoredB.json?.accountType === 'REAL',
      `User B seamlessly restored from encrypted vault in REAL mode with balance 4800.75 (got ${restoredB.json?.balance} / ${restoredB.json?.accountType})`
    );

    // Scenario 12: Missing / invalid session -> HTTP 401
    console.log('12. Testing unauthenticated / expired session rejection (HTTP 401)...');
    const unauthRes = await apiReq(baseUrl, 'GET', '/api/ssd/balance', null);
    assert(unauthRes.status === 401, `Unauthenticated request returns HTTP 401 (got ${unauthRes.status})`);

    // Scenario 13: Failed broker auth (NotAuthorized) -> explicit failure without fallback or $10,000
    console.log('13. Testing failed WebSocket auth (NotAuthorized) handling...');
    const badConn = await apiReq(baseUrl, 'POST', '/api/ssd/connect', userA, {
      sessionToken: `42["auth",{"session":"tok_invalid_expired_00","isDemo":0,"uid":777777,"platform":2}]`,
      endpoint: mockWs.endpoint,
    });
    assert(badConn.status === 400 && badConn.json?.success === false, 'Invalid broker SSD rejected cleanly with 400');
    assert(badConn.json?.balance === null, 'Failed auth returns null balance (never $10,000)');

    // Scenario 14: Delete connection -> cleanly removes link & reverts to Arabic prompt
    console.log('14. Testing DELETE /api/ssd/connection...');
    const delB = await apiReq(baseUrl, 'DELETE', '/api/ssd/connection', userB);
    assert(delB.status === 200 && delB.json?.success === true, 'User B SSD connection deleted');
    const afterDelB = await apiReq(baseUrl, 'GET', '/api/ssd/balance', userB);
    assert(
      afterDelB.status === 400 && afterDelB.json?.error === 'يرجى ربط حساب SSD الخاص بك أولًا',
      'Deleted User B returns Arabic prompt'
    );

    // Scenario 15: Pocket Option NotAuthorized + 41 (ServerDisconnect) fresh-socket DEMO->REAL recovery + masked UID resilience
    console.log('15. Testing NotAuthorized + 41 ServerDisconnect DEMO->REAL recovery & masked UID resilience...');
    const bridgeConn = await apiReq(baseUrl, 'POST', '/api/ssd/connect', userB, {
      sessionToken: 'tok_bridge_only_isdemo0_12',
      uid: 98148605,
      endpoint: mockWs.endpoint,
      isDemo: true,
    });
    assert(
      bridgeConn.status === 200 && bridgeConn.json?.success === true,
      'Session rejected in DEMO mode recovered cleanly onto REAL account from NotAuthorized + 41 ServerDisconnect'
    );
    assert(
      bridgeConn.json?.balance === 550.25,
      `Recovered REAL account displays exact live balance 550.25 (got ${bridgeConn.json?.balance})`
    );
    assert(
      bridgeConn.json?.accountMode === 'REAL',
      `Account mode truthfully switches to REAL (got ${bridgeConn.json?.accountMode})`
    );

    // Reconnect sending a masked UID string (simulating old UI state "98***05") — backend must preserve 98148605
    const maskedUidReconn = await apiReq(baseUrl, 'POST', '/api/ssd/connect', userB, {
      sessionToken: 'tok_bridge_only_isdemo0_12',
      uid: '98***05',
      endpoint: mockWs.endpoint,
    });
    assert(
      maskedUidReconn.status === 200 && maskedUidReconn.json?.success === true,
      'Masked UID string ignored cleanly while preserving stored numeric UID 98148605'
    );
    assert(
      maskedUidReconn.json?.accountMode === 'REAL',
      `Reconnected session stays in REAL mode (got ${maskedUidReconn.json?.accountMode})`
    );

    // Scenario 16: Concurrent /api/live SSE stream isolation, cross-user endpoint 403s, and REAL enforcement on /api/settings
    console.log('16. Testing SSE /api/live isolation, cross-user 403s on status/orders, and /api/settings REAL enforcement...');
    const sseConnA = await apiReq(baseUrl, 'POST', '/api/ssd/connect', userA, {
      sessionToken: `42["auth",{"session":"tok_user_a_1234567890","isDemo":0,"uid":100001,"platform":2}]`,
      endpoint: mockWs.endpoint,
    });
    const sseConnB = await apiReq(baseUrl, 'POST', '/api/ssd/connect', userB, {
      sessionToken: `42["auth",{"session":"tok_user_b_0987654321","isDemo":0,"uid":200002,"platform":2}]`,
      endpoint: mockWs.endpoint,
    });
    assert(sseConnA.status === 200 && sseConnA.json?.success === true, 'User A connected for SSE isolation check');
    assert(sseConnB.status === 200 && sseConnB.json?.success === true, 'User B connected for SSE isolation check');

    const readSseInit = (sessionTok: string, devTok: string): Promise<string> =>
      new Promise((resolve, reject) => {
        const req = http.get(
          `${baseUrl}/api/live`,
          {
            headers: {
              'x-session-token': sessionTok,
              'x-device-token': devTok,
            },
          },
          (res) => {
            if (res.statusCode !== 200) {
              req.destroy();
              reject(new Error(`Expected SSE 200, got ${res.statusCode}`));
              return;
            }
            let buf = '';
            const timer = setTimeout(() => {
              req.destroy();
              reject(new Error('Timed out waiting for SSE init event'));
            }, 4000);
            res.on('data', (chunk) => {
              buf += chunk.toString('utf8');
              if (buf.includes('event: init') && buf.includes('\n\n')) {
                clearTimeout(timer);
                req.destroy();
                resolve(buf);
              }
            });
            res.on('error', (err) => {
              clearTimeout(timer);
              reject(err);
            });
          }
        );
        req.on('error', reject);
      });

    const [sseA, sseB] = await Promise.all([
      readSseInit(userA.sessionToken, userA.deviceToken),
      readSseInit(userB.sessionToken, userB.deviceToken),
    ]);
    assert(
      sseA.includes('"balance":1150.5') && sseA.includes('10***01') && !sseA.includes('4800.75') && !sseA.includes('20***02'),
      'User A SSE /api/live stream contains only User A balance/UID and zero User B data'
    );
    assert(
      sseB.includes('"balance":4800.75') && sseB.includes('20***02') && !sseB.includes('1150.5') && !sseB.includes('10***01'),
      'User B SSE /api/live stream contains only User B balance/UID and zero User A data'
    );

    const [crossAutoB, crossSbaaB, crossOrdersB, crossHeaderB] = await Promise.all([
      apiReq(baseUrl, 'GET', `/api/autotrader/status?userId=${encodeURIComponent(userA.uid)}`, userB),
      apiReq(baseUrl, 'GET', `/api/sbaa/status?userId=${encodeURIComponent(userA.uid)}`, userB),
      apiReq(baseUrl, 'GET', `/api/orders?userId=${encodeURIComponent(userA.uid)}`, userB),
      fetch(`${baseUrl}/api/status`, {
        headers: {
          'x-session-token': userB.sessionToken,
          'x-device-token': userB.deviceToken,
          'x-target-user-id': userA.uid,
        },
      }).then((r) => ({ status: r.status })),
    ]);
    assert(
      crossAutoB.status === 403 && crossAutoB.json?.errorCode === 'FORBIDDEN_CROSS_USER_ACCESS',
      `User B blocked from User A /api/autotrader/status with 403 (got ${crossAutoB.status})`
    );
    assert(
      crossSbaaB.status === 403 && crossSbaaB.json?.errorCode === 'FORBIDDEN_CROSS_USER_ACCESS',
      `User B blocked from User A /api/sbaa/status with 403 (got ${crossSbaaB.status})`
    );
    assert(
      crossOrdersB.status === 403 && crossOrdersB.json?.errorCode === 'FORBIDDEN_CROSS_USER_ACCESS',
      `User B blocked from User A /api/orders with 403 (got ${crossOrdersB.status})`
    );
    assert(
      crossHeaderB.status === 403,
      `User B blocked from x-target-user-id cross-access with 403 (got ${crossHeaderB.status})`
    );

    const settingsForceReal = await apiReq(baseUrl, 'POST', '/api/settings', userA, {
      endpoint: mockWs.endpoint,
      sessionToken: `42["auth",{"session":"tok_user_a_1234567890","isDemo":1,"uid":100001,"platform":2}]`,
      isDemo: true,
      mode: 'DEMO',
    });
    assert(
      settingsForceReal.status === 200 &&
        settingsForceReal.json?.success === true &&
        settingsForceReal.json?.diagnostics?.account?.accountMode === 'REAL' &&
        settingsForceReal.json?.diagnostics?.account?.isDemo === false,
      'POST /api/settings enforces REAL mode even if legacy DEMO flags are supplied'
    );

    // Scenario 17: Verify encrypted vault files on disk never contain plaintext SSD tokens and maintain separate user records
    console.log('17. Testing encrypted vault storage isolation on disk...');
    const diskConnsRaw = fs.readFileSync(path.join(DATA_DIR, 'user_ssd_connections.json'), 'utf8');
    const diskSecretsRaw = fs.readFileSync(path.join(DATA_DIR, 'user_ssd_secrets.json'), 'utf8');
    const diskSecretsJson = JSON.parse(diskSecretsRaw);
    for (const secretToken of ['tok_user_a_1234567890', 'tok_user_b_0987654321', 'tok_admin_9999999999']) {
      assert(!diskConnsRaw.includes(secretToken), `Plaintext token absent from user_ssd_connections.json (${secretToken.slice(0, 12)}...)`);
      assert(!diskSecretsRaw.includes(secretToken), `Plaintext token absent from user_ssd_secrets.json (${secretToken.slice(0, 12)}...)`);
    }
    assert(
      diskSecretsJson[userA.uid]?.encrypted_ssd &&
        diskSecretsJson[userB.uid]?.encrypted_ssd &&
        diskSecretsJson[userA.uid].encrypted_ssd !== diskSecretsJson[userB.uid].encrypted_ssd,
      'User A and User B store completely distinct AES-encrypted SSD records under their own user IDs'
    );

    console.log('\n✅ All 17 multi-user SSD isolation & live REAL trading tests PASSED!\n');
  } finally {
    try {
      cleanupRefs?.workspaceManager?.resetAllWorkspacesForTests();
    } catch {}
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    }
    await mockWs.close();
    restoreDataSnapshot(dataSnap);
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
