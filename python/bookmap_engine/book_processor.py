from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Tuple


def normalize_timestamp_ms(ts: Any) -> int:
    """Normalize seconds / milliseconds / microseconds / ISO strings into epoch milliseconds."""
    if ts is None:
        return 0
    if isinstance(ts, (int, float)):
        val = float(ts)
        if not math.isfinite(val) or val <= 0:
            return 0
        if val > 1e14:  # microseconds or nanoseconds
            return int(val / 1000) if val < 1e17 else int(val / 1_000_000)
        if val < 1e11:  # seconds
            return int(val * 1000)
        return int(val)
    if isinstance(ts, str):
        s = ts.strip()
        if not s:
            return 0
        try:
            return normalize_timestamp_ms(float(s))
        except Exception:
            pass
        try:
            from datetime import datetime, timezone

            iso = s.replace("Z", "+00:00")
            dt = datetime.fromisoformat(iso)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return int(dt.timestamp() * 1000)
        except Exception:
            return 0
    return 0


def validate_price(price: Any) -> Optional[float]:
    try:
        val = float(price)
        if not math.isfinite(val) or val <= 0:
            return None
        return val
    except Exception:
        return None


def validate_size(qty: Any) -> Optional[float]:
    try:
        val = float(qty)
        if not math.isfinite(val) or val < 0:
            return None
        return val
    except Exception:
        return None


class OrderBookProcessor:
    """
    Validates chronological ordering, prevents duplicate events, tracks real resting L2 Bid/Ask levels,
    computes depth deltas, and detects pulled/modified resting liquidity separately from executed volume.
    """

    def __init__(self, symbol: str) -> None:
        self.symbol = symbol
        self.bids: Dict[float, float] = {}
        self.asks: Dict[float, float] = {}
        self.last_book_ts_ms: int = 0
        self.last_trade_ts_ms: int = 0
        self.seen_trade_keys: set[str] = set()
        self.seen_book_keys: set[str] = set()
        self.duplicates_blocked: int = 0
        self.out_of_order_blocked: int = 0
        self.invalid_events_blocked: int = 0
        self.pulled_liquidity_events: List[Dict[str, Any]] = []
        self.connected: bool = False
        self.disconnect_count: int = 0

    def mark_connected(self) -> None:
        self.connected = True

    def mark_disconnected(self, clear_stale_book: bool = True) -> None:
        self.connected = False
        self.disconnect_count += 1
        if clear_stale_book:
            self.bids.clear()
            self.asks.clear()

    def apply_l2_snapshot(
        self,
        bids: List[Tuple[float, float]],
        asks: List[Tuple[float, float]],
        timestamp_ms: int,
        event_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        ts = normalize_timestamp_ms(timestamp_ms)
        if ts <= 0:
            self.invalid_events_blocked += 1
            return {"accepted": False, "reason": "INVALID_TIMESTAMP"}

        if event_key and event_key in self.seen_book_keys:
            self.duplicates_blocked += 1
            return {"accepted": False, "reason": "DUPLICATE_BOOK_EVENT"}

        if self.last_book_ts_ms > 0 and ts < self.last_book_ts_ms:
            self.out_of_order_blocked += 1
            return {"accepted": False, "reason": "OUT_OF_ORDER"}

        new_bids: Dict[float, float] = {}
        new_asks: Dict[float, float] = {}
        for p_raw, q_raw in bids or []:
            p = validate_price(p_raw)
            q = validate_size(q_raw)
            if p is not None and q is not None and q > 0:
                new_bids[p] = q
        for p_raw, q_raw in asks or []:
            p = validate_price(p_raw)
            q = validate_size(q_raw)
            if p is not None and q is not None and q > 0:
                new_asks[p] = q

        if new_bids and new_asks and max(new_bids.keys()) >= min(new_asks.keys()):
            self.invalid_events_blocked += 1
            return {"accepted": False, "reason": "CROSSED_BOOK"}

        pulled = self._detect_pulled_liquidity(new_bids, new_asks, ts, executed_at_price={})
        self.bids = new_bids
        self.asks = new_asks
        self.last_book_ts_ms = ts
        if event_key:
            self.seen_book_keys.add(event_key)
            if len(self.seen_book_keys) > 4000:
                self.seen_book_keys.clear()
        return {"accepted": True, "pulledEvents": pulled, "bidCount": len(self.bids), "askCount": len(self.asks)}

    def apply_l2_delta(
        self,
        bids: List[Tuple[float, float]],
        asks: List[Tuple[float, float]],
        timestamp_ms: int,
        executed_trades_since_last: Optional[List[Dict[str, Any]]] = None,
        event_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        ts = normalize_timestamp_ms(timestamp_ms)
        if ts <= 0:
            self.invalid_events_blocked += 1
            return {"accepted": False, "reason": "INVALID_TIMESTAMP"}

        if event_key and event_key in self.seen_book_keys:
            self.duplicates_blocked += 1
            return {"accepted": False, "reason": "DUPLICATE_BOOK_EVENT"}

        if self.last_book_ts_ms > 0 and ts < self.last_book_ts_ms:
            self.out_of_order_blocked += 1
            return {"accepted": False, "reason": "OUT_OF_ORDER"}

        exec_map: Dict[float, float] = {}
        for tr in executed_trades_since_last or []:
            p = validate_price(tr.get("price"))
            q = validate_size(tr.get("qty"))
            if p is not None and q is not None:
                exec_map[p] = exec_map.get(p, 0.0) + q

        cand_bids = dict(self.bids)
        cand_asks = dict(self.asks)

        for p_raw, q_raw in bids or []:
            p = validate_price(p_raw)
            q = validate_size(q_raw)
            if p is None or q is None:
                self.invalid_events_blocked += 1
                continue
            if q == 0:
                cand_bids.pop(p, None)
            else:
                cand_bids[p] = q

        for p_raw, q_raw in asks or []:
            p = validate_price(p_raw)
            q = validate_size(q_raw)
            if p is None or q is None:
                self.invalid_events_blocked += 1
                continue
            if q == 0:
                cand_asks.pop(p, None)
            else:
                cand_asks[p] = q

        if cand_bids and cand_asks and max(cand_bids.keys()) >= min(cand_asks.keys()):
            self.invalid_events_blocked += 1
            return {"accepted": False, "reason": "CROSSED_BOOK"}

        pulled = self._detect_pulled_liquidity(cand_bids, cand_asks, ts, executed_at_price=exec_map)
        self.bids = cand_bids
        self.asks = cand_asks
        self.last_book_ts_ms = ts
        if event_key:
            self.seen_book_keys.add(event_key)
            if len(self.seen_book_keys) > 4000:
                self.seen_book_keys.clear()
        return {"accepted": True, "pulledEvents": pulled}

    def _detect_pulled_liquidity(
        self,
        next_bids: Dict[float, float],
        next_asks: Dict[float, float],
        ts_ms: int,
        executed_at_price: Dict[float, float],
    ) -> List[Dict[str, Any]]:
        pulled: List[Dict[str, Any]] = []
        avg_bid = (sum(self.bids.values()) / len(self.bids)) if self.bids else 0.0
        avg_ask = (sum(self.asks.values()) / len(self.asks)) if self.asks else 0.0

        for p, prev_q in self.bids.items():
            new_q = next_bids.get(p, 0.0)
            drop = prev_q - new_q
            exec_q = executed_at_price.get(p, 0.0)
            unexecuted_drop = drop - exec_q
            if drop > 0 and unexecuted_drop > max(prev_q * 0.45, avg_bid * 1.15) and prev_q > 0:
                evt = {
                    "ts": ts_ms,
                    "side": "BID",
                    "price": p,
                    "previousSize": round(prev_q, 4),
                    "newSize": round(new_q, 4),
                    "pulledSize": round(unexecuted_drop, 4),
                    "executedAtLevel": round(exec_q, 4),
                    "classification": "CANCELLED_OR_PULLED_RESTING_LIMIT",
                }
                pulled.append(evt)

        for p, prev_q in self.asks.items():
            new_q = next_asks.get(p, 0.0)
            drop = prev_q - new_q
            exec_q = executed_at_price.get(p, 0.0)
            unexecuted_drop = drop - exec_q
            if drop > 0 and unexecuted_drop > max(prev_q * 0.45, avg_ask * 1.15) and prev_q > 0:
                evt = {
                    "ts": ts_ms,
                    "side": "ASK",
                    "price": p,
                    "previousSize": round(prev_q, 4),
                    "newSize": round(new_q, 4),
                    "pulledSize": round(unexecuted_drop, 4),
                    "executedAtLevel": round(exec_q, 4),
                    "classification": "CANCELLED_OR_PULLED_RESTING_LIMIT",
                }
                pulled.append(evt)

        if pulled:
            self.pulled_liquidity_events.extend(pulled)
            self.pulled_liquidity_events = self.pulled_liquidity_events[-60:]
        return pulled

    def get_sorted_depth(self, max_levels: int = 25) -> Dict[str, Any]:
        bids_sorted = sorted(self.bids.items(), key=lambda x: x[0], reverse=True)[:max_levels]
        asks_sorted = sorted(self.asks.items(), key=lambda x: x[0])[:max_levels]
        best_bid = bids_sorted[0][0] if bids_sorted else None
        best_ask = asks_sorted[0][0] if asks_sorted else None
        spread = (best_ask - best_bid) if (best_bid is not None and best_ask is not None) else None
        total_bid_vol = sum(q for _, q in bids_sorted)
        total_ask_vol = sum(q for _, q in asks_sorted)
        denom = total_bid_vol + total_ask_vol
        imbalance = ((total_bid_vol - total_ask_vol) / denom) if denom > 0 else 0.0

        return {
            "bestBid": best_bid,
            "bestAsk": best_ask,
            "spread": round(spread, 6) if spread is not None else None,
            "totalBidLiquidity": round(total_bid_vol, 4),
            "totalAskLiquidity": round(total_ask_vol, 4),
            "imbalanceRatio": round(imbalance, 4),
            "bids": [{"price": p, "size": round(q, 4)} for p, q in bids_sorted],
            "asks": [{"price": p, "size": round(q, 4)} for p, q in asks_sorted],
        }


def sanitize_and_sort_trades(raw_trades: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Validate, deduplicate, and chronologically sort executed Time & Sales trades.
    Returns exact cleaned list + diagnostics counts.
    """
    seen: set[str] = set()
    valid: List[Dict[str, Any]] = []
    duplicates = 0
    invalid = 0
    out_of_order_fixed = 0
    prev_ts = 0

    for idx, t in enumerate(raw_trades or []):
        price = validate_price(t.get("price"))
        qty = validate_size(t.get("qty"))
        ts = normalize_timestamp_ms(t.get("ts") or t.get("timestamp"))
        side_raw = str(t.get("side") or "").strip().lower()
        if side_raw in ("b", "buy", "bid"):
            side = "buy"
        elif side_raw in ("s", "sell", "ask"):
            side = "sell"
        else:
            side = "unknown"

        if price is None or qty is None or qty <= 0 or ts <= 0:
            invalid += 1
            continue

        trade_id = str(t.get("tradeId") or t.get("trade_id") or "")
        dedup_key = f"id:{trade_id}" if trade_id else f"{ts}:{side}:{price:.6f}:{qty:.8f}"
        if dedup_key in seen:
            duplicates += 1
            continue
        seen.add(dedup_key)

        if prev_ts > 0 and ts < prev_ts:
            out_of_order_fixed += 1
        prev_ts = max(prev_ts, ts)

        valid.append(
            {
                "tradeId": trade_id or f"t_{ts}_{idx}",
                "ts": ts,
                "price": price,
                "qty": qty,
                "side": side,
                "ordType": str(t.get("ordType") or t.get("ord_type") or "limit"),
            }
        )

    valid.sort(key=lambda x: (x["ts"], str(x["tradeId"])))
    return {
        "trades": valid,
        "duplicatesRemoved": duplicates,
        "invalidRemoved": invalid,
        "outOfOrderReordered": out_of_order_fixed,
    }


def sanitize_and_sort_candles(raw_candles: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Validate, deduplicate by timestamp, and sort OHLC candles chronologically without fabricating volume."""
    by_ts: Dict[int, Dict[str, Any]] = {}
    duplicates = 0
    invalid = 0

    for c in raw_candles or []:
        ts = normalize_timestamp_ms(c.get("time") or c.get("ts"))
        o = validate_price(c.get("open"))
        h = validate_price(c.get("high"))
        l = validate_price(c.get("low"))
        cl = validate_price(c.get("close"))
        raw_vol = c.get("volume")
        v = validate_size(raw_vol if raw_vol is not None else 0.0)
        if ts <= 0 or o is None or h is None or l is None or cl is None or v is None:
            invalid += 1
            continue
        if h < l:
            h, l = l, h
        if ts in by_ts:
            duplicates += 1
        by_ts[ts] = {
            "time": ts,
            "open": o,
            "high": max(h, o, cl),
            "low": min(l, o, cl),
            "close": cl,
            "volume": float(v),
            "hasRealVolume": float(v) > 0.0,
            "isClosed": bool(c.get("isClosed", True)),
        }

    ordered = [by_ts[k] for k in sorted(by_ts.keys())]
    return {
        "candles": ordered,
        "duplicatesRemoved": duplicates,
        "invalidRemoved": invalid,
    }
