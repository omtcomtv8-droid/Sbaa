from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Tuple

try:
    import numpy as np  # type: ignore

    HAS_NUMPY = True
except Exception:
    np = None  # type: ignore
    HAS_NUMPY = False

from .auto_analysis_bot import SBAAAutoAnalysisBot
from .book_processor import (
    OrderBookProcessor,
    normalize_timestamp_ms,
    sanitize_and_sort_candles,
    sanitize_and_sort_trades,
    validate_price,
    validate_size,
)
from .capabilities import assess_feed_capabilities, inspect_python_capabilities
from .integrity import DataIntegrityValidator


def _auto_bin_size(prices: List[float], digits: int = 5, target_bins: int = 28) -> float:
    if not prices:
        return 10 ** (-digits)
    p_min = min(prices)
    p_max = max(prices)
    span = p_max - p_min
    pip = 0.01 if digits <= 3 else 0.0001
    if span <= 0:
        return pip * 0.5
    raw_step = span / max(8, target_bins)
    step = max(pip * 0.25, raw_step)
    return round(step, max(digits, 6))


def compute_volume_profile(
    *,
    trades: List[Dict[str, Any]],
    candles: List[Dict[str, Any]],
    digits: int = 5,
    num_bins: int = 28,
) -> Dict[str, Any]:
    """
    Computes Volume Profile, POC, VAH, VAL (70% Value Area), and HVN/LVN.
    Strictly requires real Executed Trade Volume OR OHLC bars with genuine non-zero volume.
    Never fabricates Volume Profile from zero-volume OHLC (e.g. Yahoo FX =X).
    """
    real_vol_candles = [c for c in candles if float(c.get("volume") or 0.0) > 0.0]
    use_trades = len(trades) >= 5
    if use_trades:
        prices = [t["price"] for t in trades]
        basis = "EXECUTED_TRADE_VOLUME"
    elif len(real_vol_candles) >= 5:
        prices = []
        for c in real_vol_candles:
            prices.extend([c["high"], c["low"], c["close"]])
        basis = "REAL_OHLC_VOLUME"
    else:
        return {
            "available": False,
            "volumeBasis": "NO_REAL_VOLUME" if len(candles) >= 5 else "INSUFFICIENT_DATA",
            "poc": None,
            "vah": None,
            "val": None,
            "totalVolume": 0.0,
            "bins": [],
        }

    p_min = min(prices)
    p_max = max(prices)
    if p_max <= p_min:
        p_max = p_min + _auto_bin_size(prices, digits, num_bins)

    bin_size = (p_max - p_min) / max(10, num_bins)
    if bin_size <= 0:
        bin_size = 10 ** (-digits)

    bins: List[Dict[str, Any]] = []
    for i in range(num_bins):
        low_p = p_min + i * bin_size
        high_p = low_p + bin_size
        mid_p = (low_p + high_p) / 2.0
        bins.append(
            {
                "priceLow": round(low_p, digits),
                "priceHigh": round(high_p, digits),
                "priceMid": round(mid_p, digits),
                "buyVolume": 0.0,
                "sellVolume": 0.0,
                "totalVolume": 0.0,
                "delta": 0.0,
                "tpoCount": 0,
            }
        )

    def _bin_index(p: float) -> int:
        idx = int((p - p_min) / bin_size)
        return max(0, min(num_bins - 1, idx))

    if use_trades:
        for t in trades:
            idx = _bin_index(t["price"])
            q = float(t["qty"])
            bins[idx]["totalVolume"] += q
            if t["side"] == "buy":
                bins[idx]["buyVolume"] += q
            elif t["side"] == "sell":
                bins[idx]["sellVolume"] += q
    else:
        for c in real_vol_candles:
            v = float(c["volume"])
            i_low = _bin_index(c["low"])
            i_high = _bin_index(c["high"])
            span_bins = max(1, i_high - i_low + 1)
            per_bin_vol = v / span_bins
            for b in range(i_low, i_high + 1):
                bins[b]["totalVolume"] += per_bin_vol
                bins[b]["tpoCount"] += 1

    for b in bins:
        b["buyVolume"] = round(b["buyVolume"], 4)
        b["sellVolume"] = round(b["sellVolume"], 4)
        b["totalVolume"] = round(b["totalVolume"], 4)
        b["delta"] = round(b["buyVolume"] - b["sellVolume"], 4) if use_trades else None

    total_vol = sum(b["totalVolume"] for b in bins)
    if total_vol <= 0:
        return {
            "available": False,
            "volumeBasis": basis,
            "poc": None,
            "vah": None,
            "val": None,
            "totalVolume": 0.0,
            "bins": [],
        }

    poc_idx = max(range(len(bins)), key=lambda i: bins[i]["totalVolume"])
    poc_price = bins[poc_idx]["priceMid"]

    # Standard 70% Value Area expansion around POC
    target_va = total_vol * 0.70
    acc_vol = bins[poc_idx]["totalVolume"]
    up_idx = poc_idx
    down_idx = poc_idx
    while acc_vol < target_va and (up_idx + 1 < len(bins) or down_idx - 1 >= 0):
        up_vol = bins[up_idx + 1]["totalVolume"] if up_idx + 1 < len(bins) else -1.0
        down_vol = bins[down_idx - 1]["totalVolume"] if down_idx - 1 >= 0 else -1.0
        if up_vol >= down_vol and up_idx + 1 < len(bins):
            up_idx += 1
            acc_vol += bins[up_idx]["totalVolume"]
        elif down_idx - 1 >= 0:
            down_idx -= 1
            acc_vol += bins[down_idx]["totalVolume"]
        else:
            break

    vah = bins[up_idx]["priceHigh"]
    val = bins[down_idx]["priceLow"]

    avg_bin_vol = total_vol / len(bins)
    high_activity_nodes = [
        {"price": b["priceMid"], "volume": b["totalVolume"]}
        for b in bins
        if b["totalVolume"] >= avg_bin_vol * 1.45
    ]

    return {
        "available": True,
        "volumeBasis": basis,
        "poc": poc_price,
        "pocVolume": bins[poc_idx]["totalVolume"],
        "vah": vah,
        "val": val,
        "totalVolume": round(total_vol, 4),
        "highActivityNodes": high_activity_nodes,
        "bins": bins,
    }


def compute_vwap(
    *,
    trades: List[Dict[str, Any]],
    candles: List[Dict[str, Any]],
    digits: int = 5,
) -> Dict[str, Any]:
    """Compute VWAP + ±1σ / ±2σ bands strictly from real executed trades or real non-zero volume OHLC."""
    series: List[Dict[str, Any]] = []
    real_vol_candles = [c for c in candles if float(c.get("volume") or 0.0) > 0.0]
    use_trades = len(trades) >= 3

    if use_trades:
        basis = "EXECUTED_TRADE_VWAP"
        pts: List[Tuple[int, float, float]] = [(t["ts"], t["price"], t["qty"]) for t in trades]
    elif len(real_vol_candles) >= 5:
        basis = "REAL_OHLC_VWAP"
        pts = [
            (c["time"], (c["high"] + c["low"] + c["close"]) / 3.0, float(c["volume"]))
            for c in real_vol_candles
        ]
    else:
        return {
            "available": False,
            "volumeBasis": "NO_REAL_VOLUME" if len(candles) >= 5 else "INSUFFICIENT_DATA",
            "currentVwap": None,
            "series": [],
        }

    cum_pv = 0.0
    cum_v = 0.0
    cum_pv2 = 0.0

    for ts, price, vol in pts:
        cum_pv += price * vol
        cum_v += vol
        cum_pv2 += (price * price) * vol
        vwap = cum_pv / cum_v if cum_v > 0 else price
        variance = max(0.0, (cum_pv2 / cum_v) - (vwap * vwap)) if cum_v > 0 else 0.0
        std = math.sqrt(variance)
        series.append(
            {
                "ts": ts,
                "price": round(price, digits),
                "vwap": round(vwap, digits),
                "upper1": round(vwap + std, digits),
                "lower1": round(vwap - std, digits),
                "upper2": round(vwap + 2 * std, digits),
                "lower2": round(vwap - 2 * std, digits),
            }
        )

    latest = series[-1]
    return {
        "available": True,
        "volumeBasis": basis,
        "currentVwap": latest["vwap"],
        "upper1": latest["upper1"],
        "lower1": latest["lower1"],
        "upper2": latest["upper2"],
        "lower2": latest["lower2"],
        "series": series[-120:],
    }


def compute_delta_and_cvd(trades: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Strictly requires real executed trades with aggressor side ('buy' / 'sell').
    Never fabricates delta from candle direction.
    """
    if len(trades) < 3:
        return {
            "available": False,
            "reason": "Executed trade tape unavailable or insufficient (< 3 prints)",
            "currentDelta": None,
            "currentCvd": None,
            "buyVolume": 0.0,
            "sellVolume": 0.0,
            "deltaRatio": None,
            "cvdSlope": None,
            "series": [],
            "bubbles": [],
        }

    cvd = 0.0
    buy_vol_total = 0.0
    sell_vol_total = 0.0
    series: List[Dict[str, Any]] = []
    qtys = [t["qty"] for t in trades]
    mean_qty = (float(np.mean(qtys)) if HAS_NUMPY and len(qtys) > 0 else sum(qtys) / len(qtys))
    std_qty = (
        float(np.std(qtys))
        if HAS_NUMPY and len(qtys) > 1
        else math.sqrt(sum((q - mean_qty) ** 2 for q in qtys) / max(1, len(qtys)))
    )
    bubble_threshold = mean_qty + max(std_qty * 0.85, mean_qty * 0.4)

    bubbles: List[Dict[str, Any]] = []
    bucket_delta_map: Dict[int, Dict[str, Any]] = {}

    for t in trades:
        q = float(t["qty"])
        if t["side"] == "buy":
            d = q
            buy_vol_total += q
        elif t["side"] == "sell":
            d = -q
            sell_vol_total += q
        else:
            d = 0.0
        cvd += d

        sec_bucket = int(t["ts"] // 5000) * 5000
        if sec_bucket not in bucket_delta_map:
            bucket_delta_map[sec_bucket] = {
                "ts": sec_bucket,
                "delta": 0.0,
                "buyVolume": 0.0,
                "sellVolume": 0.0,
                "cvd": cvd,
                "price": t["price"],
            }
        b = bucket_delta_map[sec_bucket]
        b["delta"] += d
        if d > 0:
            b["buyVolume"] += q
        elif d < 0:
            b["sellVolume"] += q
        b["cvd"] = cvd
        b["price"] = t["price"]

        if q >= bubble_threshold:
            bubbles.append(
                {
                    "ts": t["ts"],
                    "price": t["price"],
                    "qty": round(q, 4),
                    "side": t["side"],
                    "intensity": round(q / max(mean_qty, 1e-9), 2),
                }
            )

    for k in sorted(bucket_delta_map.keys())[-80:]:
        row = bucket_delta_map[k]
        series.append(
            {
                "ts": row["ts"],
                "delta": round(row["delta"], 4),
                "buyVolume": round(row["buyVolume"], 4),
                "sellVolume": round(row["sellVolume"], 4),
                "cvd": round(row["cvd"], 4),
                "price": row["price"],
            }
        )

    net_delta = buy_vol_total - sell_vol_total
    total_vol = buy_vol_total + sell_vol_total
    delta_ratio = (net_delta / total_vol) if total_vol > 0 else 0.0

    # Recent CVD shift comparing second half vs first half of tape
    mid_idx = max(1, len(series) // 2)
    recent_cvd_shift = (series[-1]["cvd"] - series[mid_idx - 1]["cvd"]) if len(series) >= 2 else net_delta

    return {
        "available": True,
        "currentDelta": round(net_delta, 4),
        "currentCvd": round(cvd, 4),
        "recentCvdShift": round(recent_cvd_shift, 4),
        "buyVolume": round(buy_vol_total, 4),
        "sellVolume": round(sell_vol_total, 4),
        "deltaRatio": round(delta_ratio, 4),
        "series": series,
        "bubbles": bubbles[-60:],
    }


def compute_footprint_bars(
    trades: List[Dict[str, Any]],
    timeframe_sec: int = 60,
    digits: int = 5,
    max_bars: int = 12,
) -> Dict[str, Any]:
    """
    Build real Footprint Bid x Ask volume cluster bars strictly from executed Time & Sales trades.
    """
    if len(trades) < 5:
        return {"available": False, "bars": [], "reason": "Insufficient executed trades for Footprint"}

    tf_ms = max(5, int(timeframe_sec)) * 1000
    all_prices = [t["price"] for t in trades]
    step = _auto_bin_size(all_prices, digits, 16)

    bars_map: Dict[int, List[Dict[str, Any]]] = {}
    for t in trades:
        bucket_ts = (int(t["ts"]) // tf_ms) * tf_ms
        bars_map.setdefault(bucket_ts, []).append(t)

    bars: List[Dict[str, Any]] = []
    for b_ts in sorted(bars_map.keys())[-max_bars:]:
        b_trades = bars_map[b_ts]
        open_p = b_trades[0]["price"]
        close_p = b_trades[-1]["price"]
        high_p = max(x["price"] for x in b_trades)
        low_p = min(x["price"] for x in b_trades)

        levels_map: Dict[float, Dict[str, Any]] = {}
        bar_delta = 0.0
        bar_vol = 0.0
        bar_bid_exec = 0.0
        bar_ask_exec = 0.0
        for tr in b_trades:
            q_level = round(round(tr["price"] / step) * step, digits)
            if q_level not in levels_map:
                levels_map[q_level] = {
                    "price": q_level,
                    "bidVol": 0.0,
                    "askVol": 0.0,
                    "bidExecutedVolume": 0.0,
                    "askExecutedVolume": 0.0,
                    "delta": 0.0,
                    "imbalancePct": 0.0,
                    "tradeCount": 0,
                    "executionTimestamp": int(tr["ts"]),
                    "totalVol": 0.0,
                }
            lvl = levels_map[q_level]
            q = float(tr["qty"])
            bar_vol += q
            lvl["totalVol"] += q
            lvl["tradeCount"] += 1
            lvl["executionTimestamp"] = max(int(lvl["executionTimestamp"]), int(tr["ts"]))
            if tr["side"] == "sell":
                lvl["bidVol"] += q
                lvl["bidExecutedVolume"] += q
                lvl["delta"] -= q
                bar_delta -= q
                bar_bid_exec += q
            elif tr["side"] == "buy":
                lvl["askVol"] += q
                lvl["askExecutedVolume"] += q
                lvl["delta"] += q
                bar_delta += q
                bar_ask_exec += q

        levels = sorted(levels_map.values(), key=lambda x: x["price"], reverse=True)
        for l in levels:
            l["bidVol"] = round(l["bidVol"], 4)
            l["askVol"] = round(l["askVol"], 4)
            l["bidExecutedVolume"] = round(l["bidExecutedVolume"], 4)
            l["askExecutedVolume"] = round(l["askExecutedVolume"], 4)
            l["delta"] = round(l["delta"], 4)
            l["totalVol"] = round(l["totalVol"], 4)
            denom = l["bidExecutedVolume"] + l["askExecutedVolume"]
            l["imbalancePct"] = round(((l["askExecutedVolume"] - l["bidExecutedVolume"]) / denom) * 100.0, 2) if denom > 0 else 0.0

        bar_imb = round(((bar_ask_exec - bar_bid_exec) / bar_vol) * 100.0, 2) if bar_vol > 0 else 0.0
        poc_lvl = max(levels, key=lambda x: x["totalVol"])["price"] if levels else close_p
        bars.append(
            {
                "ts": b_ts,
                "executionTimestamp": int(b_trades[-1]["ts"]),
                "open": open_p,
                "high": high_p,
                "low": low_p,
                "close": close_p,
                "volume": round(bar_vol, 4),
                "bidExecutedVolume": round(bar_bid_exec, 4),
                "askExecutedVolume": round(bar_ask_exec, 4),
                "delta": round(bar_delta, 4),
                "imbalancePct": bar_imb,
                "tradeCount": len(b_trades),
                "poc": poc_lvl,
                "levels": levels,
            }
        )

    return {"available": True, "bars": bars}


def compute_tpo_profile(candles: List[Dict[str, Any]], digits: int = 5, num_bins: int = 24) -> Dict[str, Any]:
    """Compute Market Profile (TPO) from real chronological OHLC candles."""
    if len(candles) < 8:
        return {"available": False, "tpoPoc": None, "rows": []}

    lows = [c["low"] for c in candles]
    highs = [c["high"] for c in candles]
    p_min = min(lows)
    p_max = max(highs)
    if p_max <= p_min:
        return {"available": False, "tpoPoc": None, "rows": []}

    step = (p_max - p_min) / max(8, num_bins)
    letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
    rows = [
        {
            "price": round(p_min + (i + 0.5) * step, digits),
            "tpoCount": 0,
            "letters": "",
        }
        for i in range(num_bins)
    ]

    for c_idx, c in enumerate(candles[-len(letters):]):
        letter = letters[c_idx % len(letters)]
        i_low = max(0, min(num_bins - 1, int((c["low"] - p_min) / step)))
        i_high = max(0, min(num_bins - 1, int((c["high"] - p_min) / step)))
        for b in range(i_low, i_high + 1):
            rows[b]["tpoCount"] += 1
            if len(rows[b]["letters"]) < 24:
                rows[b]["letters"] += letter

    poc_row = max(rows, key=lambda r: r["tpoCount"])
    return {
        "available": True,
        "tpoPoc": poc_row["price"],
        "rows": list(reversed(rows)),
    }


def compute_liquidity_zones(
    *,
    depth: Dict[str, Any],
    volume_profile: Dict[str, Any],
    pulled_events: List[Dict[str, Any]],
    digits: int = 5,
) -> Dict[str, Any]:
    """Identify observed resting L2 liquidity concentrations and structural high-activity zones."""
    zones: List[Dict[str, Any]] = []
    bids = depth.get("bids") or []
    asks = depth.get("asks") or []

    if bids:
        avg_bid = sum(b["size"] for b in bids) / len(bids)
        for b in sorted(bids, key=lambda x: x["size"], reverse=True)[:5]:
            if b["size"] >= avg_bid * 1.25:
                zones.append(
                    {
                        "price": round(b["price"], digits),
                        "side": "BID_LIQUIDITY_WALL",
                        "size": b["size"],
                        "origin": "L2_RESTING_ORDERBOOK",
                        "strength": round(b["size"] / max(avg_bid, 1e-9), 2),
                    }
                )

    if asks:
        avg_ask = sum(a["size"] for a in asks) / len(asks)
        for a in sorted(asks, key=lambda x: x["size"], reverse=True)[:5]:
            if a["size"] >= avg_ask * 1.25:
                zones.append(
                    {
                        "price": round(a["price"], digits),
                        "side": "ASK_LIQUIDITY_WALL",
                        "size": a["size"],
                        "origin": "L2_RESTING_ORDERBOOK",
                        "strength": round(a["size"] / max(avg_ask, 1e-9), 2),
                    }
                )

    has_l2 = bool(bids or asks)
    return {
        "available": has_l2 and len(zones) > 0,
        "level2Available": has_l2,
        "level2Status": "AVAILABLE" if has_l2 else "LEVEL 2 NOT AVAILABLE",
        "zones": zones if has_l2 else [],
        "pulledEvents": pulled_events[-15:] if has_l2 else [],
        "note": (
            "Resting limit liquidity indicates displayed interest only, not confirmed execution."
            if has_l2
            else "LEVEL 2 NOT AVAILABLE — Active provider does not expose resting L2 order book depth."
        ),
    }


def build_educational_analysis(
    *,
    symbol: str,
    provider_label: str,
    capabilities: Dict[str, Any],
    depth: Dict[str, Any],
    volume_profile: Dict[str, Any],
    vwap_data: Dict[str, Any],
    delta_data: Dict[str, Any],
    liquidity_zones: Dict[str, Any],
    candles_count: int,
    trades_count: int,
) -> Dict[str, Any]:
    """
    Educational-only explanation covering the 6 user-required diagnostic prompts.
    Strictly contains ZERO trade recommendations or buy/sell prompts.
    """
    has_sufficient = bool(
        capabilities.get("hasL2Depth")
        or capabilities.get("hasExecutedTrades")
        or candles_count >= 15
    )

    zones = liquidity_zones.get("zones") or []
    if capabilities.get("hasL2Depth") and zones:
        top_zone = zones[0]
        conc_ar = (
            f"تتركز السيولة المعروضة المرصودة من ({provider_label}) قرب المستوى {top_zone['price']} "
            f"({top_zone['side']} بحجم معروض {top_zone['size']})؛ وهذه أوامر معلقة وليست صفقات منفذة بعد."
        )
        conc_en = (
            f"Observed resting liquidity on ({provider_label}) concentrates near {top_zone['price']} "
            f"({top_zone['side']}, displayed size {top_zone['size']}); resting orders represent interest, not execution."
        )
    elif volume_profile.get("available"):
        conc_ar = (
            f"لا يتوفر دفتر أوامر Level 2 لهذا المصدر؛ يظهر التركز الهيكلي للنشاط السعري حول مستوى {volume_profile.get('poc')}."
        )
        conc_en = (
            f"No Level 2 book is available on this feed; structural activity concentrates around {volume_profile.get('poc')}."
        )
    else:
        conc_ar = "البيانات الحالية غير كافية لتحديد مناطق تركز السيولة."
        conc_en = "Current data is insufficient to identify liquidity concentration zones."

    if capabilities.get("hasL2Depth"):
        imb = depth.get("imbalanceRatio", 0.0)
        pulled_cnt = len(liquidity_zones.get("pulledEvents") or [])
        bid_ask_ar = (
            f"إجمالي Bid المعروض: {depth.get('totalBidLiquidity')} مقابل Ask: {depth.get('totalAskLiquidity')} "
            f"(نسبة التوازن {imb:+.2%}). تم رصد {pulled_cnt} حالة سحب/تعديل لأوامر معلقة دون تنفيذ."
        )
        bid_ask_en = (
            f"Displayed Bid depth: {depth.get('totalBidLiquidity')} vs Ask depth: {depth.get('totalAskLiquidity')} "
            f"(imbalance {imb:+.2%}). Detected {pulled_cnt} unexecuted resting liquidity pull/modification events."
        )
    elif capabilities.get("hasBBO"):
        bid_ask_ar = f"عرض Bid/Ask اللحظي متاح ({depth.get('bestBid')} / {depth.get('bestAsk')})، بدون عمق دفتر أوامر Level 2."
        bid_ask_en = f"Top-of-book BBO Bid/Ask is live ({depth.get('bestBid')} / {depth.get('bestAsk')}) without Level 2 depth."
    else:
        bid_ask_ar = "بيانات عمق العرض والطلب غير متوفرة في هذا المزود."
        bid_ask_en = "Bid & Ask depth data is not exposed by the active feed."

    poc_val = volume_profile.get("poc")
    poc_ar = (
        f"مستوى نقطة التحكم POC: {poc_val} (منطقة القيمة 70%: {volume_profile.get('val')} – {volume_profile.get('vah')})."
        if poc_val is not None
        else "مستوى POC غير متاح لعدم كفاية العينات."
    )
    poc_en = (
        f"Point of Control (POC): {poc_val} (70% Value Area: {volume_profile.get('val')} – {volume_profile.get('vah')})."
        if poc_val is not None
        else "POC is unavailable due to insufficient sample bars."
    )

    if delta_data.get("available"):
        d_val = delta_data.get("currentDelta")
        cvd_shift = delta_data.get("recentCvdShift")
        delta_ar = f"صافي Delta المنفذ: {d_val:+}، وتغير CVD الأخير: {cvd_shift:+} بناءً على {trades_count} صفقة منفذة فعلياً."
        delta_en = f"Executed net Delta: {d_val:+}, recent CVD shift: {cvd_shift:+} across {trades_count} real executed trades."
        bubbles_cnt = len(delta_data.get("bubbles") or [])
        act_ar = (
            f"تم رصد {bubbles_cnt} موجة نشاط تداول مرتفع (Bubbles) في سجل Time & Sales."
            if bubbles_cnt > 0
            else "لم تظهر انفجارات حجم استثنائية في الصفقات المنفذة حالياً."
        )
        act_en = (
            f"Observed {bubbles_cnt} elevated trade-size bursts (Bubbles) in Time & Sales."
            if bubbles_cnt > 0
            else "No abnormal executed volume spikes detected in current window."
        )
    else:
        delta_ar = "بيانات Delta و CVD مخفية لأن المصدر الحالي لا ينشر الصفقات المنفذة واتجاه المبادر (Aggressor)."
        delta_en = "Delta & CVD are gated because the active feed does not publish executed trades with aggressor side."
        act_ar = f"النشاط المرصود يعتمد على {candles_count} شمعة سعرية فقط دون سجل صفقات منفذة."
        act_en = f"Observed activity relies on {candles_count} price bars only without an executed trade tape."

    suff_ar = (
        f"البيانات متحققة وكافية للتحليل التعليمي لزوج {symbol} ({provider_label}). تذكّر أن سوق الفوركس الفوري لا يمتلك دفتر أوامر عالميًا موحدًا."
        if has_sufficient
        else f"البيانات غير كافية حالياً لإجراء تحليل كامل على {symbol}."
    )
    suff_en = (
        f"Verified data is sufficient for educational inspection on {symbol} ({provider_label}). Spot FX has no single centralized global order book."
        if has_sufficient
        else f"Data is currently insufficient for full analysis on {symbol}."
    )

    return {
        "disclaimerAr": "تحليل تعليمي وصفي فقط — لا يمثل توصية تداول ولا يطلق أي أوامر تنفيذ.",
        "disclaimerEn": "Educational & descriptive analysis only — not investment advice and issues zero trade recommendations.",
        "isSufficientForAnalysis": has_sufficient,
        "questions": [
            {"id": "liquidity_concentration", "qAr": "أين تتركز السيولة المرصودة؟", "qEn": "Where does observed liquidity concentrate?", "aAr": conc_ar, "aEn": conc_en},
            {"id": "bid_ask_changes", "qAr": "كيف تغيرت أوامر العرض والطلب؟", "qEn": "How did Bid & Ask orders change?", "aAr": bid_ask_ar, "aEn": bid_ask_en},
            {"id": "poc_levels", "qAr": "ما مستويات POC؟", "qEn": "What are the POC levels?", "aAr": poc_ar, "aEn": poc_en},
            {"id": "delta_shift", "qAr": "هل حدث تغير في Delta؟", "qEn": "Did a shift occur in Delta?", "aAr": delta_ar, "aEn": delta_en},
            {"id": "activity_spike", "qAr": "هل ظهرت زيادة في النشاط؟", "qEn": "Was there an increase in activity?", "aAr": act_ar, "aEn": act_en},
            {"id": "data_sufficiency", "qAr": "هل البيانات كافية لإجراء التحليل؟", "qEn": "Is data sufficient for analysis?", "aAr": suff_ar, "aEn": suff_en},
        ],
    }


def evaluate_bookmap_autotrader_confluence(
    *,
    symbol: str,
    is_otc: bool,
    capabilities: Dict[str, Any],
    current_price: Optional[float],
    depth: Dict[str, Any],
    volume_profile: Dict[str, Any],
    vwap_data: Dict[str, Any],
    delta_data: Dict[str, Any],
    is_stale: bool,
) -> Dict[str, Any]:
    """
    Strictly evaluates Bookmap Auto-Trader conditions ONLY when verified Non-OTC Global Forex
    flow/L2/VWAP/POC conditions are met. Otherwise blocks entry with WAIT.
    """
    if is_otc or "otc" in symbol.lower():
        return {
            "signal": "WAIT",
            "eligible": False,
            "confidence": 0,
            "reasonAr": "محظور: استراتيجية Bookmap مخصصة لأزواج الفوركس العالمية الحقيقية وتستبعد OTC بالكامل.",
            "reasonEn": "Blocked: Bookmap strategy strictly excludes OTC assets.",
            "conditions": [],
        }

    if is_stale or current_price is None:
        return {
            "signal": "WAIT",
            "eligible": False,
            "confidence": 0,
            "reasonAr": "انتظار: تدفق أسعار الفوركس متوقف أو متأخر.",
            "reasonEn": "WAIT: Forex price feed is unavailable or stale.",
            "conditions": [],
        }

    has_l2 = bool(capabilities.get("hasL2Depth"))
    has_exec = bool(capabilities.get("hasExecutedTrades"))
    has_vwap = bool(vwap_data.get("available") and vwap_data.get("currentVwap") is not None)
    has_poc = bool(volume_profile.get("available") and volume_profile.get("poc") is not None)

    if not (has_l2 and has_exec and has_vwap and has_poc):
        missing = []
        if not has_l2:
            missing.append("Level 2 Depth")
        if not has_exec:
            missing.append("Executed Trade Flow (Delta/CVD)")
        if not has_vwap:
            missing.append("VWAP")
        if not has_poc:
            missing.append("POC")
        return {
            "signal": "WAIT",
            "eligible": False,
            "confidence": 0,
            "reasonAr": f"انتظار: شروط Bookmap غير مكتملة — يتطلب المزود بيانات حقيقية لـ ({', '.join(missing)}).",
            "reasonEn": f"WAIT: Bookmap requires verified {', '.join(missing)}.",
            "conditions": [],
        }

    vwap = float(vwap_data["currentVwap"])
    poc = float(volume_profile["poc"])
    imb = float(depth.get("imbalanceRatio") or 0.0)
    delta_ratio = float(delta_data.get("deltaRatio") or 0.0)
    cvd_shift = float(delta_data.get("recentCvdShift") or 0.0)

    bull_conditions = [
        {"name": "Price >= VWAP", "passed": current_price >= vwap},
        {"name": "Price >= POC Support", "passed": current_price >= poc},
        {"name": "Positive Order Book Imbalance (>= +12%)", "passed": imb >= 0.12},
        {"name": "Executed Buy Delta >= +10% & Rising CVD", "passed": delta_ratio >= 0.10 and cvd_shift > 0},
    ]
    bear_conditions = [
        {"name": "Price <= VWAP", "passed": current_price <= vwap},
        {"name": "Price <= POC Resistance", "passed": current_price <= poc},
        {"name": "Negative Order Book Imbalance (<= -12%)", "passed": imb <= -0.12},
        {"name": "Executed Sell Delta <= -10% & Falling CVD", "passed": delta_ratio <= -0.10 and cvd_shift < 0},
    ]

    bull_passed = sum(1 for c in bull_conditions if c["passed"])
    bear_passed = sum(1 for c in bear_conditions if c["passed"])

    if bull_passed == 4 and bear_passed <= 1:
        strength = min(96, round(72 + abs(imb) * 35 + abs(delta_ratio) * 30))
        return {
            "signal": "UP",
            "eligible": True,
            "confidence": strength,
            "reasonAr": f"توافق شروط Bookmap صاعداً (السعر فوق VWAP {vwap} وPOC {poc}، توازن L2 {imb:+.0%}، Delta منفذ {delta_ratio:+.0%})",
            "reasonEn": f"Bookmap Bullish Confluence (Price > VWAP {vwap} & POC {poc}, L2 Imb {imb:+.0%}, Exec Delta {delta_ratio:+.0%})",
            "conditions": bull_conditions,
        }

    if bear_passed == 4 and bull_passed <= 1:
        strength = min(96, round(72 + abs(imb) * 35 + abs(delta_ratio) * 30))
        return {
            "signal": "DOWN",
            "eligible": True,
            "confidence": strength,
            "reasonAr": f"توافق شروط Bookmap هابطاً (السعر تحت VWAP {vwap} وPOC {poc}، توازن L2 {imb:+.0%}، Delta منفذ {delta_ratio:+.0%})",
            "reasonEn": f"Bookmap Bearish Confluence (Price < VWAP {vwap} & POC {poc}, L2 Imb {imb:+.0%}, Exec Delta {delta_ratio:+.0%})",
            "conditions": bear_conditions,
        }

    return {
        "signal": "WAIT",
        "eligible": False,
        "confidence": max(bull_passed, bear_passed) * 20,
        "reasonAr": f"انتظار: لم تتطابق جميع شروط Bookmap الأربعة ({max(bull_passed, bear_passed)}/4 متحققة).",
        "reasonEn": f"WAIT: Bookmap confluence partial ({max(bull_passed, bear_passed)}/4 aligned).",
        "conditions": bull_conditions if bull_passed >= bear_passed else bear_conditions,
    }


def analyze_pair_snapshot(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Main entry point called by Python RPC worker to process a Forex pair's verified data."""
    symbol = str(payload.get("symbol") or "EURUSD").strip()
    is_otc = bool(payload.get("isOtc", False)) or ("otc" in symbol.lower())
    timeframe = int(payload.get("timeframe") or 60)
    digits = int(payload.get("digits") or (3 if "JPY" in symbol.upper() else 5))
    provider_label = str(payload.get("providerLabel") or "Unknown Source")
    connection_status = str(payload.get("connectionStatus") or "DISCONNECTED")
    is_stale = bool(payload.get("isStale", False))
    freshness_seconds = int(payload.get("freshnessSeconds") or 0)
    book_synced_input = bool(payload.get("bookSynced", False))
    checksum_verified = bool(payload.get("checksumVerified", False))
    resync_count = int(payload.get("resyncCount") or 0)
    quote_updates_count = int(payload.get("quoteUpdatesCount") or 0)
    level_lifecycles = list(payload.get("levelLifecycles") or [])
    recent_book_changes = list(payload.get("recentBookChanges") or [])

    if is_otc:
        return {
            "success": False,
            "error": "OTC_EXCLUDED",
            "message": "Bookmap strictly excludes OTC instruments.",
        }

    raw_candles = payload.get("candles") or []
    raw_trades = payload.get("trades") or []
    raw_bids = payload.get("bids") or []
    raw_asks = payload.get("asks") or []
    raw_bbo = payload.get("bbo") or None
    book_snapshots = payload.get("bookSnapshots") or []
    book_ts_ms = normalize_timestamp_ms(payload.get("bookTimestamp") or payload.get("lastUpdated"))

    clean_candles_res = sanitize_and_sort_candles(raw_candles)
    candles = clean_candles_res["candles"]

    clean_trades_res = sanitize_and_sort_trades(raw_trades)
    trades = clean_trades_res["trades"]

    processor = OrderBookProcessor(symbol)
    if connection_status in ("CONNECTED", "LIVE", "DEGRADED"):
        processor.mark_connected()

    has_l2_input = bool(raw_bids or raw_asks)
    book_apply_ok = False
    if has_l2_input:
        snap_ts = book_ts_ms or (trades[-1]["ts"] if trades else normalize_timestamp_ms(payload.get("nowMs")))
        apply_res = processor.apply_l2_snapshot(
            [(b.get("price") if isinstance(b, dict) else b[0], b.get("size") if isinstance(b, dict) else b[1]) for b in raw_bids],
            [(a.get("price") if isinstance(a, dict) else a[0], a.get("size") if isinstance(a, dict) else a[1]) for a in raw_asks],
            snap_ts,
        )
        book_apply_ok = bool(apply_res.get("accepted"))

    depth = processor.get_sorted_depth(max_levels=25)
    has_bbo = False
    if not has_l2_input and isinstance(raw_bbo, dict):
        b_bid = validate_price(raw_bbo.get("bid"))
        b_ask = validate_price(raw_bbo.get("ask"))
        if b_bid is not None and b_ask is not None and b_ask >= b_bid:
            has_bbo = True
            depth["bestBid"] = b_bid
            depth["bestAsk"] = b_ask
            depth["spread"] = round(b_ask - b_bid, max(digits + 1, 5))

    current_price = validate_price(payload.get("currentPrice"))
    if current_price is None and trades:
        current_price = trades[-1]["price"]
    elif current_price is None and depth.get("bestBid") and depth.get("bestAsk"):
        current_price = (depth["bestBid"] + depth["bestAsk"]) / 2.0
    elif current_price is None and candles:
        current_price = candles[-1]["close"]

    effective_book_synced = bool(has_l2_input and book_apply_ok and (book_synced_input or len(depth["bids"]) > 0))
    real_vol_candles_count = sum(1 for c in candles if float(c.get("volume") or 0.0) > 0.0)
    last_update_ms = max(
        book_ts_ms,
        trades[-1]["ts"] if trades else 0,
        candles[-1]["time"] if candles else 0,
    )

    integrity = DataIntegrityValidator.validate(
        symbol=symbol,
        connection_status=connection_status,
        is_stale=is_stale,
        freshness_seconds=freshness_seconds,
        candles=candles,
        trades=trades,
        depth=depth,
        has_l2_input=has_l2_input,
        has_bbo=has_bbo or (has_l2_input and effective_book_synced),
        book_synced=effective_book_synced,
        checksum_verified=checksum_verified,
        duplicates_removed=clean_candles_res["duplicatesRemoved"] + clean_trades_res["duplicatesRemoved"],
        invalid_removed=clean_candles_res["invalidRemoved"] + clean_trades_res["invalidRemoved"],
        out_of_order_reordered=clean_trades_res["outOfOrderReordered"],
        last_update_ms=last_update_ms,
        quote_updates_count=quote_updates_count,
    )

    has_l1 = current_price is not None
    halt_analysis = bool(integrity["haltAnalysis"])

    capabilities = assess_feed_capabilities(
        has_l1=has_l1 and not halt_analysis,
        has_bbo=(has_bbo or (has_l2_input and effective_book_synced)) and not halt_analysis,
        has_l2_depth=has_l2_input and not halt_analysis,
        book_synced=effective_book_synced and not halt_analysis,
        has_executed_trades=len(trades) > 0 and not halt_analysis,
        has_ohlc=len(candles) > 0 and not halt_analysis,
        has_real_volume_ohlc=real_vol_candles_count >= 5 and not halt_analysis,
        ohlc_count=len(candles) if not halt_analysis else 0,
        real_vol_ohlc_count=real_vol_candles_count if not halt_analysis else 0,
        trades_count=len(trades) if not halt_analysis else 0,
        depth_levels_count=(len(depth["bids"]) + len(depth["asks"])) if not halt_analysis else 0,
    )

    if halt_analysis:
        volume_profile = {"available": False, "volumeBasis": integrity["botState"], "poc": None, "vah": None, "val": None, "totalVolume": 0.0, "bins": []}
        vwap_data = {"available": False, "volumeBasis": integrity["botState"], "currentVwap": None, "series": []}
        delta_data = {"available": False, "reason": integrity["botState"], "currentDelta": None, "currentCvd": None, "buyVolume": 0.0, "sellVolume": 0.0, "deltaRatio": None, "series": [], "bubbles": []}
        footprint_data = {"available": False, "bars": [], "reason": integrity["botState"]}
        tpo_data = {"available": False, "tpoPoc": None, "rows": []}
        liquidity_zones = {"available": False, "zones": [], "pulledEvents": [], "note": f"Analysis halted: {integrity['botState']}"}
        heatmap_timeline: List[Dict[str, Any]] = []
    else:
        volume_profile = compute_volume_profile(trades=trades, candles=candles, digits=digits)
        vwap_data = compute_vwap(trades=trades, candles=candles, digits=digits)
        delta_data = compute_delta_and_cvd(trades)
        footprint_data = compute_footprint_bars(trades, timeframe_sec=timeframe, digits=digits)
        tpo_data = compute_tpo_profile(candles, digits=digits)
        liquidity_zones = compute_liquidity_zones(
            depth=depth,
            volume_profile=volume_profile,
            pulled_events=payload.get("pulledEvents") or processor.pulled_liquidity_events,
            digits=digits,
        )
        heatmap_timeline = book_snapshots[-60:] if capabilities["hasL2Depth"] else []

    educational_analysis = build_educational_analysis(
        symbol=symbol,
        provider_label=provider_label,
        capabilities=capabilities,
        depth=depth,
        volume_profile=volume_profile,
        vwap_data=vwap_data,
        delta_data=delta_data,
        liquidity_zones=liquidity_zones,
        candles_count=len(candles),
        trades_count=len(trades),
    )

    auto_analysis_bot = SBAAAutoAnalysisBot.evaluate(
        symbol=symbol,
        provider_label=provider_label,
        integrity=integrity,
        capabilities=capabilities,
        depth=depth,
        volume_profile=volume_profile,
        vwap_data=vwap_data,
        delta_data=delta_data,
        liquidity_zones=liquidity_zones,
        level_lifecycles=level_lifecycles,
        recent_changes=recent_book_changes,
        current_price=current_price,
    )

    autotrader_signal = evaluate_bookmap_autotrader_confluence(
        symbol=symbol,
        is_otc=is_otc,
        capabilities=capabilities,
        current_price=current_price,
        depth=depth,
        volume_profile=volume_profile,
        vwap_data=vwap_data,
        delta_data=delta_data,
        is_stale=is_stale or halt_analysis or (has_l2_input and not effective_book_synced),
    )

    return {
        "success": True,
        "symbol": symbol,
        "timeframe": timeframe,
        "digits": digits,
        "currentPrice": current_price,
        "providerLabel": provider_label,
        "level2Status": capabilities["level2Status"],
        "checksumVerified": checksum_verified,
        "bookSynced": effective_book_synced,
        "resyncCount": resync_count,
        "spotFxDisclaimer": "Spot FX is decentralized OTC with no single global order book. Liquidity shown reflects only the named provider venue.",
        "pythonRuntime": inspect_python_capabilities(),
        "capabilities": capabilities,
        "integrity": integrity,
        "dataStreams": integrity["dataStreams"],
        "dataIntegrity": {
            "candlesCount": len(candles),
            "tradesCount": len(trades),
            "depthLevels": len(depth["bids"]) + len(depth["asks"]),
            "duplicatesRemoved": clean_candles_res["duplicatesRemoved"] + clean_trades_res["duplicatesRemoved"],
            "invalidRemoved": clean_candles_res["invalidRemoved"] + clean_trades_res["invalidRemoved"],
            "outOfOrderReordered": clean_trades_res["outOfOrderReordered"],
        },
        "depth": depth,
        "heatmap": {
            "available": capabilities["hasL2Depth"],
            "level2Status": capabilities["level2Status"],
            "snapshots": heatmap_timeline,
            "levelLifecycles": level_lifecycles[:40] if capabilities["hasL2Depth"] else [],
            "recentBookChanges": recent_book_changes[-30:] if capabilities["hasL2Depth"] else [],
        },
        "footprint": footprint_data,
        "bubbles": {
            "available": delta_data["available"],
            "items": delta_data["bubbles"],
        },
        "liquidityZones": liquidity_zones,
        "vwap": vwap_data,
        "volumeProfile": volume_profile,
        "poc": {
            "available": volume_profile["available"],
            "poc": volume_profile.get("poc"),
            "vah": volume_profile.get("vah"),
            "val": volume_profile.get("val"),
            "tpoPoc": tpo_data.get("tpoPoc"),
            "volumeBasis": volume_profile.get("volumeBasis"),
        },
        "tpo": tpo_data,
        "delta": delta_data,
        "timeAndSales": {
            "available": capabilities["hasExecutedTrades"],
            "trades": list(reversed(trades[-80:])),
        },
        "candles": candles[-120:],
        "educationalAnalysis": educational_analysis,
        "autoAnalysisBot": auto_analysis_bot,
        "autoTraderSignal": autotrader_signal,
    }
