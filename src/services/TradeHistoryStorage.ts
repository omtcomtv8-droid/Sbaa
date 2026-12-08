import { DetailedTradeRecord } from '../components/TradeDetailModal';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { collection, doc, setDoc, getDocs, query, where, limit, writeBatch } from 'firebase/firestore';

const LEGACY_STORAGE_KEY = 'sbaa_detailed_trades_history';
let activeUserId: string | null = null;

type TradeListener = (trades: DetailedTradeRecord[]) => void;
const listeners = new Set<TradeListener>();

function getStorageKeyForUser(uid: string | null): string | null {
  if (!uid) return null;
  return `${LEGACY_STORAGE_KEY}_${uid}`;
}

function loadLocalTrades(): DetailedTradeRecord[] {
  const key = getStorageKeyForUser(activeUserId);
  if (!key) return [];
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function saveLocalTrades(trades: DetailedTradeRecord[]): void {
  const key = getStorageKeyForUser(activeUserId);
  if (key) {
    try {
      localStorage.setItem(key, JSON.stringify(trades.slice(0, 200)));
    } catch {}
  }
  notify(trades);
}

function notify(trades: DetailedTradeRecord[]): void {
  listeners.forEach((fn) => {
    try {
      fn(trades);
    } catch {}
  });
}

function sanitizeIdSegment(raw: unknown, fallbackPrefix = 'deal'): string {
  const cleaned = String(raw ?? '')
    .replace(/[/\\\x00-\x1f\x7f]/g, '_')
    .trim()
    .slice(0, 90);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}_${Date.now()}`;
}

function toFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : undefined;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return undefined;
    const cleaned = trimmed.endsWith('%') ? trimmed.slice(0, -1).trim() : trimmed;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function toEpochSeconds(val: unknown, fallbackSec?: number): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return val > 1e11 ? Math.floor(val / 1000) : Math.floor(val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed) {
      const asNum = Number(trimmed);
      if (Number.isFinite(asNum) && asNum > 0) {
        return asNum > 1e11 ? Math.floor(asNum / 1000) : Math.floor(asNum);
      }
      const normalizedIso =
        trimmed.includes('T') || trimmed.endsWith('Z')
          ? trimmed
          : `${trimmed.replace(' ', 'T')}Z`;
      const parsedMs = Date.parse(normalizedIso);
      if (Number.isFinite(parsedMs) && parsedMs > 0) {
        return Math.floor(parsedMs / 1000);
      }
    }
  }
  return fallbackSec;
}

function normalizeTradeResult(
  rawResult: unknown,
  rawStatus: unknown,
  profit?: number
): DetailedTradeRecord['result'] {
  const candidates = [rawResult, rawStatus];
  for (const cand of candidates) {
    const token = String(cand ?? '')
      .trim()
      .toUpperCase();
    if (!token) continue;
    if (token === 'WIN' || token === 'WON') return 'WIN';
    if (token === 'LOSS' || token === 'LOST' || token === 'LOSE') return 'LOSS';
    if (token === 'DRAW' || token === 'REFUND' || token === 'TIE' || token === 'EVEN') return 'DRAW';
    if (token === 'CANCELLED' || token === 'CANCELED' || token === 'FAILED' || token === 'REJECTED' || token === 'ERROR') {
      return 'CANCELLED';
    }
    if (
      token === 'PENDING' ||
      token === 'OPEN' ||
      token === 'OPENED' ||
      token === 'ACTIVE' ||
      token === 'RUNNING' ||
      token === 'EXPIRING' ||
      token === 'SETTLING' ||
      token === 'SUBMITTED' ||
      token === 'ACCEPTED' ||
      token === 'CREATED' ||
      token === 'EXECUTED'
    ) {
      return 'PENDING';
    }
    if (token === 'COMPLETED' || token === 'CLOSED') {
      if (typeof profit === 'number' && Number.isFinite(profit)) {
        return profit > 0 ? 'WIN' : profit < 0 ? 'LOSS' : 'DRAW';
      }
      return 'DRAW';
    }
  }
  return 'PENDING';
}

function formatTradeRecord(deal: any): DetailedTradeRecord {
  const dealId = sanitizeIdSegment(deal?.id || deal?.ticketId || deal?.ticket || deal?.orderId, 'deal');
  const ticketId = sanitizeIdSegment(deal?.ticketId || deal?.ticket || deal?.id || dealId, 'deal');
  const nowSec = Math.floor(Date.now() / 1000);
  const openTimestamp = toEpochSeconds(deal?.openTime ?? deal?.openTimestamp, nowSec) ?? nowSec;
  const closeTimestamp = toEpochSeconds(deal?.closeTime ?? deal?.closeTimestamp);

  const rawTimeframe = toFiniteNumber(deal?.timeframe);
  let safeTimeframe = 60;
  if (rawTimeframe !== undefined && rawTimeframe > 0) {
    const inSec = rawTimeframe > 86400 ? Math.round(rawTimeframe / 1000) : Math.round(rawTimeframe);
    safeTimeframe = Math.min(86400, Math.max(1, inSec || 60));
  }

  const rawDuration = toFiniteNumber(deal?.durationSec);
  const duration =
    rawDuration !== undefined && rawDuration > 0
      ? Math.round(rawDuration)
      : closeTimestamp !== undefined
      ? Math.max(1, closeTimestamp - openTimestamp)
      : safeTimeframe;

  const rawAmount = toFiniteNumber(deal?.amount);
  const safeAmount =
    rawAmount !== undefined && rawAmount > 0
      ? Math.min(100000, Math.max(0.01, Math.round(rawAmount * 100) / 100))
      : 1;

  const rawProfit = toFiniteNumber(deal?.profit);
  const rawOpenPrice = toFiniteNumber(deal?.openPrice ?? deal?.entryPrice) ?? 0;
  const rawEntryPrice = toFiniteNumber(deal?.entryPrice ?? deal?.openPrice) ?? rawOpenPrice;
  const rawClosePrice = toFiniteNumber(deal?.closePrice ?? deal?.exitPrice);
  const rawExitPrice = toFiniteNumber(deal?.exitPrice ?? deal?.closePrice);
  const rawPayout = toFiniteNumber(deal?.payout ?? deal?.percentProfit) ?? 88;
  const rawConfluence = toFiniteNumber(deal?.confluenceScore) ?? 85;

  const strategyNameRaw = String(deal?.strategyName || 'توافق الاستراتيجيات (Confluence Matrix)').trim();
  const strategyName = (strategyNameRaw || 'توافق الاستراتيجيات (Confluence Matrix)').slice(0, 200);
  const assetRaw = String(deal?.asset || 'EURUSD_otc').trim();
  const asset = (assetRaw || 'EURUSD_otc').slice(0, 64);

  const rawReasons = Array.isArray(deal?.reasons)
    ? deal.reasons
        .filter((r: unknown) => r !== null && r !== undefined && String(r).trim().length > 0)
        .slice(0, 20)
        .map((r: unknown) => String(r).trim().slice(0, 250))
    : [
        `إشارة مؤكدة من استراتيجية ${strategyName}`.slice(0, 250),
        `فريم التحليل: ${safeTimeframe} ثانية`,
      ];

  const normalizedResult = normalizeTradeResult(deal?.result, deal?.status, rawProfit);
  const rawAction = String(deal?.action || deal?.command || 'call').trim().toLowerCase();
  const safeAction: 'call' | 'put' = rawAction === 'put' || rawAction === 'sell' || rawAction === 'down' ? 'put' : 'call';

  return {
    id: dealId,
    ticketId,
    asset,
    accountMode:
      deal?.isDemo === 1 || deal?.isDemo === true || deal?.accountMode === 'DEMO' || deal?.simulationOnly
        ? 'DEMO'
        : 'REAL',
    timeframe: safeTimeframe,
    strategyName,
    action: safeAction,
    amount: safeAmount,
    openTime: openTimestamp,
    closeTime: closeTimestamp,
    openPrice: rawOpenPrice,
    entryPrice: rawEntryPrice,
    closePrice: rawClosePrice,
    exitPrice: rawExitPrice,
    profit: rawProfit,
    payout: rawPayout,
    result: normalizedResult,
    durationSec: duration,
    reasons: rawReasons,
    confluenceScore: rawConfluence,
  };
}

export function buildFirestoreUserTradePayload(rec: DetailedTradeRecord, firebaseUid: string): Record<string, any> {
  const sanitized = formatTradeRecord(rec);
  const payload: Record<string, any> = {
    id: sanitized.id,
    ticketId: sanitized.ticketId,
    userId: firebaseUid,
    asset: sanitized.asset,
    accountMode: sanitized.accountMode,
    timeframe: sanitized.timeframe,
    strategyName: sanitized.strategyName,
    action: sanitized.action,
    amount: sanitized.amount,
    openTime: sanitized.openTime,
    openPrice: sanitized.openPrice,
    entryPrice: sanitized.entryPrice,
    payout: sanitized.payout,
    result: sanitized.result,
    durationSec: sanitized.durationSec,
    reasons: Array.isArray(sanitized.reasons) ? sanitized.reasons.slice(0, 20) : [],
    confluenceScore: sanitized.confluenceScore,
    updatedAt: new Date().toISOString(),
  };

  if (typeof sanitized.closeTime === 'number' && Number.isFinite(sanitized.closeTime)) {
    payload.closeTime = sanitized.closeTime;
  }
  if (typeof sanitized.closePrice === 'number' && Number.isFinite(sanitized.closePrice)) {
    payload.closePrice = sanitized.closePrice;
  }
  if (typeof sanitized.exitPrice === 'number' && Number.isFinite(sanitized.exitPrice)) {
    payload.exitPrice = sanitized.exitPrice;
  }
  if (typeof sanitized.profit === 'number' && Number.isFinite(sanitized.profit)) {
    payload.profit = sanitized.profit;
  }

  return payload;
}

export interface AuditedPerformanceStats {
  todayNetProfit: number;
  wonCount: number;
  lostCount: number;
  drawCount: number;
  pendingCount: number;
  evaluatedCount: number;
  totalTrades: number;
  winRate: number; // won / (won + lost) * 100
}

export function calculatePerformanceStats(trades: DetailedTradeRecord[]): AuditedPerformanceStats {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  let todayNetProfit = 0;
  let wonCount = 0;
  let lostCount = 0;
  let drawCount = 0;
  let pendingCount = 0;

  for (const t of trades) {
    const normalized = normalizeTradeResult(t.result, (t as any).status, t.profit);
    const isWon = normalized === 'WIN';
    const isLost = normalized === 'LOSS';
    const isDraw = normalized === 'DRAW';

    if (isWon) wonCount++;
    else if (isLost) lostCount++;
    else if (isDraw) drawCount++;
    else pendingCount++;

    // Only closed deals from today contribute to daily net profit
    const tradeTimestampMs = t.openTime ? (t.openTime > 1e11 ? t.openTime : t.openTime * 1000) : 0;
    if (tradeTimestampMs >= startOfDay) {
      if (isWon) {
        const profit = t.profit !== undefined ? t.profit : (t.amount * 0.88);
        todayNetProfit += profit;
      } else if (isLost) {
        const loss = t.profit !== undefined && t.profit < 0 ? Math.abs(t.profit) : t.amount;
        todayNetProfit -= loss;
      }
      // Draws (profit = 0) do not add or deduct
    }
  }

  const evaluatedCount = wonCount + lostCount;
  const winRate = evaluatedCount > 0 ? Number(((wonCount / evaluatedCount) * 100).toFixed(1)) : 0;

  return {
    todayNetProfit: Number(todayNetProfit.toFixed(2)),
    wonCount,
    lostCount,
    drawCount,
    pendingCount,
    evaluatedCount,
    totalTrades: trades.length,
    winRate,
  };
}

export const tradeHistoryStorage = {
  setActiveUser(uid: string | null): void {
    try {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {}
    const nextUid = uid || null;
    if (activeUserId === nextUid) return;
    activeUserId = nextUid;
    notify(loadLocalTrades());
  },

  clearMemoryOnly(): void {
    activeUserId = null;
    notify([]);
  },

  getTrades(): DetailedTradeRecord[] {
    return loadLocalTrades();
  },

  calculatePerformanceStats,

  subscribe(fn: TradeListener): () => void {
    listeners.add(fn);
    fn(loadLocalTrades());
    return () => listeners.delete(fn);
  },

  formatTradeRecord,

  addOrUpdateBulkTrades(deals: any[], firebaseUid?: string | null): DetailedTradeRecord[] {
    if (!Array.isArray(deals) || deals.length === 0) return loadLocalTrades();
    const current = loadLocalTrades();
    const map = new Map<string, DetailedTradeRecord>();

    // Load existing items first
    for (const item of current) {
      if (item && item.id) {
        map.set(item.id, item);
      }
    }

    // Merge incoming items in batch
    const newRecords: DetailedTradeRecord[] = [];
    for (const deal of deals) {
      if (!deal) continue;
      const record = formatTradeRecord(deal);
      const existing = map.get(record.id);
      const mergedRec: DetailedTradeRecord = existing
        ? {
            ...existing,
            ...record,
            strategyName:
              deal?.strategyName && String(deal.strategyName).trim()
                ? record.strategyName
                : existing.strategyName || record.strategyName,
            reasons:
              Array.isArray(deal?.reasons) && deal.reasons.length > 0
                ? record.reasons
                : existing.reasons && existing.reasons.length > 0
                ? existing.reasons
                : record.reasons,
            timeframe:
              deal?.timeframe && Number(deal.timeframe) > 0
                ? record.timeframe
                : existing.timeframe || record.timeframe,
            confluenceScore:
              typeof deal?.confluenceScore === 'number' && deal.confluenceScore > 0
                ? record.confluenceScore
                : existing.confluenceScore ?? record.confluenceScore,
          }
        : record;
      map.set(record.id, mergedRec);
      newRecords.push(mergedRec);
    }

    const merged = Array.from(map.values())
      .sort((a, b) => (b.openTime || 0) - (a.openTime || 0))
      .slice(0, 200);

    saveLocalTrades(merged);

    // Sync recent records asynchronously in background without UI blocking
    if (firebaseUid && db && auth.currentUser && auth.currentUser.uid === firebaseUid) {
      const firestoreInstance = db;
      const verifiedUid = auth.currentUser.uid;
      setTimeout(async () => {
        if (!auth.currentUser || auth.currentUser.uid !== verifiedUid) return;
        const sliceToSync = newRecords.slice(0, 5);
        for (const rec of sliceToSync) {
          const docId = `${verifiedUid}_${rec.id}`;
          try {
            const userTradeRef = doc(firestoreInstance, 'userTrades', docId);
            const payload = buildFirestoreUserTradePayload(rec, verifiedUid);
            await setDoc(userTradeRef, payload);
          } catch (err) {
            try {
              handleFirestoreError(err, OperationType.WRITE, `userTrades/${docId}`);
            } catch {
              // Structured error logged via handleFirestoreError
            }
          }
        }
      }, 50);
    }

    return merged;
  },

  async addOrUpdateTrade(deal: any, firebaseUid?: string | null): Promise<DetailedTradeRecord> {
    const record = formatTradeRecord(deal);
    this.addOrUpdateBulkTrades([deal], firebaseUid);
    return record;
  },

  async loadFromFirestore(firebaseUid: string): Promise<DetailedTradeRecord[]> {
    if (!firebaseUid || !db || !auth.currentUser || auth.currentUser.uid !== firebaseUid) {
      return loadLocalTrades();
    }
    if (activeUserId !== firebaseUid) {
      this.setActiveUser(firebaseUid);
    }
    try {
      const q = query(
        collection(db, 'userTrades'),
        where('userId', '==', firebaseUid),
        limit(50)
      );
      const snap = await getDocs(q);
      const remoteTrades: DetailedTradeRecord[] = [];
      snap.forEach((d) => {
        const data = d.data() as any;
        if (data.userId === firebaseUid) {
          remoteTrades.push(formatTradeRecord(data));
        }
      });

      if (remoteTrades.length > 0 && activeUserId === firebaseUid) {
        this.addOrUpdateBulkTrades(remoteTrades, null);
        return loadLocalTrades();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'userTrades');
    }
    return loadLocalTrades();
  },

  async clearTrades(firebaseUid?: string | null): Promise<void> {
    saveLocalTrades([]);
    const uid = auth.currentUser?.uid || firebaseUid;
    if (!uid || !db || !auth.currentUser || auth.currentUser.uid !== uid) return;
    try {
      const q = query(
        collection(db, 'userTrades'),
        where('userId', '==', auth.currentUser.uid),
        limit(200)
      );
      const snap = await getDocs(q);
      if (!snap.empty) {
        const batch = writeBatch(db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, 'userTrades');
      } catch {
        // Structured Firestore error already logged via handleFirestoreError
      }
    }
  },
};

