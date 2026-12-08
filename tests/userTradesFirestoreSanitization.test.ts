import assert from 'node:assert/strict';
import {
  tradeHistoryStorage,
  buildFirestoreUserTradePayload,
  calculatePerformanceStats,
} from '../src/services/TradeHistoryStorage';

const ALLOWED_KEYS = new Set([
  'id',
  'ticketId',
  'userId',
  'asset',
  'accountMode',
  'timeframe',
  'strategyName',
  'action',
  'amount',
  'openTime',
  'closeTime',
  'openPrice',
  'entryPrice',
  'closePrice',
  'exitPrice',
  'profit',
  'payout',
  'result',
  'durationSec',
  'reasons',
  'confluenceScore',
  'updatedAt',
]);

const REQUIRED_KEYS = ['id', 'userId', 'asset', 'action', 'amount', 'openTime', 'result', 'updatedAt'];
const ALLOWED_RESULTS = new Set(['WIN', 'LOSS', 'DRAW', 'PENDING', 'WON', 'LOST', 'FAILED', 'CANCELLED', 'REFUND']);

function assertMatchesIsValidUserTrade(payload: Record<string, any>, uid: string) {
  const tradeId = `${uid}_${payload.id}`;
  assert.ok(tradeId.length > 0 && tradeId.length <= 128, `tradeId length out of range: ${tradeId.length}`);
  assert.ok(!/[/\\]/.test(tradeId), `tradeId contains illegal slash: ${tradeId}`);
  assert.ok(tradeId.startsWith(`${uid}_`), 'tradeId must start with uid_');

  for (const k of REQUIRED_KEYS) {
    assert.ok(k in payload && payload[k] !== undefined, `Missing required key: ${k}`);
  }
  for (const k of Object.keys(payload)) {
    assert.ok(ALLOWED_KEYS.has(k), `Unexpected shadow key: ${k}`);
    assert.notEqual(payload[k], undefined, `Key ${k} is undefined`);
    if (typeof payload[k] === 'number') {
      assert.ok(Number.isFinite(payload[k]), `Numeric key ${k} is not finite: ${payload[k]}`);
    }
  }

  assert.equal(payload.userId, uid);
  assert.ok(typeof payload.id === 'string' && payload.id.length > 0 && payload.id.length <= 128);
  assert.ok(typeof payload.asset === 'string' && payload.asset.length > 0 && payload.asset.length <= 64);
  assert.ok(payload.action === 'call' || payload.action === 'put');
  assert.ok(typeof payload.amount === 'number' && payload.amount > 0 && payload.amount <= 100000);
  assert.ok(typeof payload.openTime === 'number' && Number.isFinite(payload.openTime));
  assert.ok(ALLOWED_RESULTS.has(payload.result), `Invalid result: ${payload.result}`);
  assert.ok(typeof payload.updatedAt === 'string' && payload.updatedAt.length > 0 && payload.updatedAt.length <= 64);

  if ('timeframe' in payload) {
    assert.ok(typeof payload.timeframe === 'number' && payload.timeframe > 0 && payload.timeframe <= 86400);
  }
  if ('strategyName' in payload) {
    assert.ok(typeof payload.strategyName === 'string' && payload.strategyName.length <= 200);
  }
  if ('reasons' in payload) {
    assert.ok(Array.isArray(payload.reasons) && payload.reasons.length <= 20);
    if (payload.reasons.length > 0) {
      assert.equal(typeof payload.reasons[0], 'string');
    }
  }
}

const uid = 'BpeQkvDc01MI9rCxWfmQJLtTfyx1';

// 1. Exact reproducer from error 0: deal_opened with UUID id and status: 'OPEN', no result field
const openedDeal = {
  id: 'c0060422-49fe-4169-bcec-7dcc51ac04d9',
  ticketId: 'c0060422-49fe-4169-bcec-7dcc51ac04d9',
  asset: 'EURUSD_otc',
  amount: 5,
  action: 'call',
  isDemo: false,
  accountMode: 'REAL',
  timeframe: 60,
  strategyName: 'TREND FOLLOWING PRO',
  reasons: [],
  confluenceScore: 88,
  openPrice: 1.08421,
  entryPrice: 1.08421,
  openTime: 1733050000,
  closeTime: 1733050060,
  status: 'OPEN',
  profit: 0,
  payout: 92,
  raw: { sensitiveBrokerBlob: true },
};

const rec1 = tradeHistoryStorage.formatTradeRecord(openedDeal);
assert.equal(rec1.result, 'PENDING');
const payload1 = buildFirestoreUserTradePayload(rec1, uid);
assertMatchesIsValidUserTrade(payload1, uid);
assert.equal('raw' in payload1, false);
assert.equal('isDemo' in payload1, false);

// 2. Closed deal with REFUND (profit === 0)
const refundDeal = {
  id: 'c0060422-49fe-4169-bcec-7dcc51ac04d9',
  asset: 'EURUSD_otc',
  amount: 5,
  action: 'call',
  status: 'REFUND',
  result: 'REFUND',
  profit: 0,
  closePrice: 1.08421,
  openTime: 1733050000,
  closeTime: 1733050060,
};
const rec2 = tradeHistoryStorage.formatTradeRecord(refundDeal);
assert.equal(rec2.result, 'DRAW');
const payload2 = buildFirestoreUserTradePayload(rec2, uid);
assertMatchesIsValidUserTrade(payload2, uid);

// 3. Pathological payload: slashes in ID, huge strategyName, ISO timestamps, NaN closePrice, amount 0, timeframe in ms
const nastyDeal = {
  id: 'dir/sub\\very_' + 'x'.repeat(150),
  ticketId: 't/123',
  asset: 'GBPUSD_otc_' + 'A'.repeat(100),
  amount: 0,
  action: 'SELL',
  timeframe: 60000,
  strategyName: 'S'.repeat(300),
  openTime: '2026-12-01T10:00:00Z',
  closeTime: 'invalid-date',
  closePrice: Number.NaN,
  profit: null,
  payout: '92%',
  status: 'SETTLING',
  reasons: Array.from({ length: 30 }, (_, i) => `Reason ${i}`),
};
const rec3 = tradeHistoryStorage.formatTradeRecord(nastyDeal);
assert.equal(rec3.result, 'PENDING');
assert.equal(rec3.action, 'put');
const payload3 = buildFirestoreUserTradePayload(rec3, uid);
assertMatchesIsValidUserTrade(payload3, uid);
assert.equal('closeTime' in payload3, false);
assert.equal('closePrice' in payload3, false);
assert.equal('profit' in payload3, false);
assert.equal(payload3.payout, 92);

// 4. Stats calculation handles WIN / LOSS / DRAW / PENDING cleanly
const stats = calculatePerformanceStats([
  { ...rec1, result: 'WIN', profit: 4.6, openTime: Math.floor(Date.now() / 1000) },
  { ...rec2, result: 'DRAW', profit: 0, openTime: Math.floor(Date.now() / 1000) },
  { ...rec1, id: 'p1', result: 'PENDING', openTime: Math.floor(Date.now() / 1000) },
]);
assert.equal(stats.wonCount, 1);
assert.equal(stats.drawCount, 1);
assert.equal(stats.pendingCount, 1);

console.log('✅ userTradesFirestoreSanitization.test.ts passed all assertions');
