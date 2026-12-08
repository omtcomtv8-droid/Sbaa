#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
indicators.py - محرك المؤشرات الفنية والتحليل متعدد الفريمات لاستراتيجية TREND FOLLOWING PRO
===========================================================================================
يحسب المؤشرات الفنية الحقيقية من الشموع المغلقة فقط (Closed Candles Only)
مع إعادة استخدام محرك indicator_engine.py المعتمد، ودعم الفريم الأعلى (MTF) بدون أي بيانات مستقبلية.
"""

import os
import sys
from typing import Any, Dict, List, Optional, Sequence, Tuple

# Reuse canonical indicator calculations from /python/indicator_engine.py
PYTHON_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PYTHON_ROOT not in sys.path:
    sys.path.insert(0, PYTHON_ROOT)

from indicator_engine import (  # noqa: E402
    calculate_adx,
    calculate_atr,
    calculate_ema_series,
    calculate_rsi,
)
from .market_data_validator import CandleBar  # noqa: E402


HTF_MAPPING_SECONDS: Dict[int, int] = {
    5: 60,       # 5s -> 1m
    15: 60,      # 15s -> 1m
    30: 300,     # 30s -> 5m
    60: 300,     # 1m -> 5m
    120: 900,    # 2m -> 15m
    180: 900,    # 3m -> 15m
    300: 900,    # 5m -> 15m
    900: 3600,   # 15m -> 1h
    1800: 14400, # 30m -> 4h
    3600: 14400, # 1h -> 4h
    14400: 86400,# 4h -> 1d
}


def select_higher_timeframe(entry_timeframe_sec: int) -> int:
    """Automatic Higher Timeframe (HTF) selection based on entry timeframe."""
    tf = int(entry_timeframe_sec or 300)
    if tf in HTF_MAPPING_SECONDS:
        return HTF_MAPPING_SECONDS[tf]
    if tf < 60:
        return 300
    if tf < 300:
        return 900
    if tf < 900:
        return 3600
    if tf < 14400:
        return 14400
    return 86400


def _to_dicts(candles: Sequence[CandleBar]) -> List[Dict[str, Any]]:
    return [
        {
            "timestamp": int(c.timestamp),
            "open": float(c.open),
            "high": float(c.high),
            "low": float(c.low),
            "close": float(c.close),
            "volume": float(c.volume),
        }
        for c in candles
    ]


def synthesize_htf_candles(
    entry_candles: Sequence[CandleBar],
    entry_tf_sec: int,
    htf_sec: Optional[int] = None,
) -> Tuple[List[CandleBar], int]:
    """
    Aggregate closed entry-timeframe candles into STRICTLY COMPLETED HTF candles.
    Zero lookahead bias: a higher-timeframe bucket is emitted ONLY when
    (bucket_start + htf_sec) <= (last_entry_candle.timestamp + entry_tf_sec).
    """
    target_htf = int(htf_sec or select_higher_timeframe(entry_tf_sec))
    if not entry_candles or entry_tf_sec <= 0 or target_htf <= entry_tf_sec:
        return [], target_htf

    last_entry_close_ts = int(entry_candles[-1].timestamp) + int(entry_tf_sec)
    buckets: Dict[int, List[CandleBar]] = {}

    for bar in entry_candles:
        b_start = (int(bar.timestamp) // target_htf) * target_htf
        buckets.setdefault(b_start, []).append(bar)

    htf_bars: List[CandleBar] = []
    for b_start in sorted(buckets.keys()):
        b_end = b_start + target_htf
        # Strictly exclude any uncompleted/forming HTF candle
        if b_end > last_entry_close_ts:
            continue
        group = buckets[b_start]
        if not group:
            continue
        htf_bars.append(
            CandleBar(
                timestamp=b_start,
                open=group[0].open,
                high=max(g.high for g in group),
                low=min(g.low for g in group),
                close=group[-1].close,
                volume=sum(g.volume for g in group),
                is_closed=True,
            )
        )

    return htf_bars, target_htf


def filter_completed_explicit_htf(
    htf_candles: Sequence[CandleBar],
    htf_tf_sec: int,
    last_entry_close_ts: int,
) -> List[CandleBar]:
    """Ensure explicit HTF candles never leak future information past last closed entry bar."""
    completed: List[CandleBar] = []
    for bar in htf_candles:
        if not bar.is_closed:
            continue
        bar_end = int(bar.timestamp) + int(htf_tf_sec)
        if bar_end <= last_entry_close_ts:
            completed.append(bar)
    return completed


def calculate_ema_slope(ema_series: Sequence[float], lookback: int = 5) -> Dict[str, Any]:
    if len(ema_series) <= lookback:
        return {"diff": 0.0, "pct": 0.0, "direction": "FLAT"}
    curr = float(ema_series[-1])
    prev = float(ema_series[-1 - lookback])
    diff = curr - prev
    pct = ((diff / prev) * 100.0) if prev > 0 else 0.0
    if diff > 0:
        direction = "POSITIVE"
    elif diff < 0:
        direction = "NEGATIVE"
    else:
        direction = "FLAT"
    return {
        "diff": round(diff, 7),
        "pct": round(pct, 5),
        "direction": direction,
    }


def detect_swing_structure(
    candles: Sequence[CandleBar],
    lookback: int = 24,
    pivot_radius: int = 2,
) -> Dict[str, Any]:
    """
    Identify recent swing highs and swing lows inside the closed history window.
    Verifies whether price has preserved uptrend support (swing lows) or downtrend resistance (swing highs).
    """
    window = list(candles[-max(lookback, 10):])
    if len(window) < pivot_radius * 2 + 3:
        return {
            "swing_highs": [],
            "swing_lows": [],
            "last_swing_high": None,
            "prev_swing_high": None,
            "last_swing_low": None,
            "prev_swing_low": None,
            "higher_low": False,
            "lower_high": False,
            "uptrend_structure_intact": False,
            "downtrend_structure_intact": False,
        }

    swing_highs: List[float] = []
    swing_lows: List[float] = []

    # Do not treat the very last candle as a confirmed right-pivot until right bars close
    end_idx = len(window) - pivot_radius
    for i in range(pivot_radius, end_idx):
        h_val = window[i].high
        l_val = window[i].low
        left = window[i - pivot_radius:i]
        right = window[i + 1:i + 1 + pivot_radius]
        if all(h_val >= b.high for b in left) and all(h_val > b.high for b in right):
            swing_highs.append(h_val)
        if all(l_val <= b.low for b in left) and all(l_val < b.low for b in right):
            swing_lows.append(l_val)

    last_sh = swing_highs[-1] if swing_highs else max(b.high for b in window[:-1])
    prev_sh = swing_highs[-2] if len(swing_highs) >= 2 else None
    last_sl = swing_lows[-1] if swing_lows else min(b.low for b in window[:-1])
    prev_sl = swing_lows[-2] if len(swing_lows) >= 2 else None

    last_close = window[-1].close
    higher_low = bool(prev_sl is not None and last_sl >= prev_sl)
    lower_high = bool(prev_sh is not None and last_sh <= prev_sh)

    # Support intact: close holds above most recent confirmed swing low (allow tiny noise tolerance)
    uptrend_structure_intact = last_close > last_sl
    # Resistance intact: close holds below most recent confirmed swing high
    downtrend_structure_intact = last_close < last_sh

    return {
        "swing_highs": [round(x, 6) for x in swing_highs[-4:]],
        "swing_lows": [round(x, 6) for x in swing_lows[-4:]],
        "last_swing_high": round(last_sh, 6) if last_sh is not None else None,
        "prev_swing_high": round(prev_sh, 6) if prev_sh is not None else None,
        "last_swing_low": round(last_sl, 6) if last_sl is not None else None,
        "prev_swing_low": round(prev_sl, 6) if prev_sl is not None else None,
        "higher_low": higher_low,
        "lower_high": lower_high,
        "uptrend_structure_intact": uptrend_structure_intact,
        "downtrend_structure_intact": downtrend_structure_intact,
    }


def analyze_candle_metrics(bar: CandleBar, atr_val: float) -> Dict[str, Any]:
    body = abs(bar.close - bar.open)
    total_range = max(0.0, bar.high - bar.low)
    upper_wick = max(0.0, bar.high - max(bar.open, bar.close))
    lower_wick = max(0.0, min(bar.open, bar.close) - bar.low)
    body_ratio = (body / total_range) if total_range > 0 else 0.0
    upper_wick_ratio = (upper_wick / total_range) if total_range > 0 else 0.0
    lower_wick_ratio = (lower_wick / total_range) if total_range > 0 else 0.0
    direction = "BULLISH" if bar.close > bar.open else "BEARISH" if bar.close < bar.open else "DOJI"
    range_atr_ratio = (total_range / atr_val) if atr_val > 0 else 1.0

    is_bullish_pin = lower_wick >= max(body * 1.4, total_range * 0.45) and bar.close >= bar.open
    is_bearish_pin = upper_wick >= max(body * 1.4, total_range * 0.45) and bar.close <= bar.open

    return {
        "direction": direction,
        "body": round(body, 6),
        "total_range": round(total_range, 6),
        "body_ratio": round(body_ratio, 3),
        "upper_wick_ratio": round(upper_wick_ratio, 3),
        "lower_wick_ratio": round(lower_wick_ratio, 3),
        "range_atr_ratio": round(range_atr_ratio, 3),
        "is_bullish_pin": is_bullish_pin,
        "is_bearish_pin": is_bearish_pin,
    }


def analyze_pullback_and_candle(
    candles: Sequence[CandleBar],
    ema20_series: Sequence[float],
    ema50_series: Sequence[float],
    atr_val: float,
) -> Dict[str, Any]:
    """
    Evaluate whether price recently completed a natural pullback to EMA 20 or EMA 50
    and closed with a confirmation candle without overextension.
    """
    if len(candles) < 5 or len(ema20_series) < 5 or len(ema50_series) < 5 or atr_val <= 0:
        return {
            "buy_pullback_to_ema": False,
            "sell_pullback_to_ema": False,
            "buy_tight_pullback": False,
            "sell_tight_pullback": False,
            "pullback_zone": "NONE",
            "distance_from_ema20_atr": 0.0,
            "distance_from_ema50_atr": 0.0,
            "buy_overextended": False,
            "sell_overextended": False,
            "buy_candle_confirmed": False,
            "sell_candle_confirmed": False,
            "buy_strong_candle": False,
            "sell_strong_candle": False,
        }

    # Align tail window of last 5 closed bars with EMA20 & EMA50 series
    look = 5
    recent_bars = candles[-look:]
    recent_ema20 = ema20_series[-look:]
    recent_ema50 = ema50_series[-look:]

    last_bar = recent_bars[-1]
    prev_bar = recent_bars[-2]
    ema20_curr = float(recent_ema20[-1])
    ema50_curr = float(recent_ema50[-1])

    tolerance = atr_val * 0.55
    tight_tolerance = atr_val * 0.30

    # Natural BUY pullback: within recent bars (or current bar's low), price dipped into/near EMA20 or EMA50
    # without collapsing cleanly far below EMA50, and now closed above EMA20 (or bouncing cleanly off EMA50 above EMA50)
    buy_touched_ema20 = any(
        (b.low <= e20 + tolerance and b.high >= e20 - atr_val * 0.8)
        for b, e20 in zip(recent_bars, recent_ema20)
    )
    buy_touched_ema50 = any(
        (b.low <= e50 + tolerance and b.high >= e50 - atr_val * 0.8)
        for b, e50 in zip(recent_bars, recent_ema50)
    )
    buy_pullback_to_ema = (buy_touched_ema20 or buy_touched_ema50) and last_bar.close > ema50_curr

    buy_tight_pullback = any(
        (b.low <= e20 + tight_tolerance and b.low >= e50 - tight_tolerance)
        for b, e20, e50 in zip(recent_bars[-3:], recent_ema20[-3:], recent_ema50[-3:])
    )

    # Natural SELL pullback: price rallied up into/near EMA20 or EMA50 recently and closes back below EMA50 (ideally <= EMA20)
    sell_touched_ema20 = any(
        (b.high >= e20 - tolerance and b.low <= e20 + atr_val * 0.8)
        for b, e20 in zip(recent_bars, recent_ema20)
    )
    sell_touched_ema50 = any(
        (b.high >= e50 - tolerance and b.low <= e50 + atr_val * 0.8)
        for b, e50 in zip(recent_bars, recent_ema50)
    )
    sell_pullback_to_ema = (sell_touched_ema20 or sell_touched_ema50) and last_bar.close < ema50_curr

    sell_tight_pullback = any(
        (b.high >= e20 - tight_tolerance and b.high <= e50 + tight_tolerance)
        for b, e20, e50 in zip(recent_bars[-3:], recent_ema20[-3:], recent_ema50[-3:])
    )

    pullback_zone = "NONE"
    if buy_touched_ema20 or sell_touched_ema20:
        pullback_zone = "EMA20"
    elif buy_touched_ema50 or sell_touched_ema50:
        pullback_zone = "EMA50"

    dist_ema20_atr = (last_bar.close - ema20_curr) / atr_val
    dist_ema50_atr = (last_bar.close - ema50_curr) / atr_val

    # Overextension check: too far away from EMA20 after a runaway impulse -> chase protection
    buy_overextended = dist_ema20_atr > 2.2
    sell_overextended = dist_ema20_atr < -2.2

    cm = analyze_candle_metrics(last_bar, atr_val)
    prev_body = abs(prev_bar.close - prev_bar.open)
    bullish_engulf = (
        last_bar.close > last_bar.open
        and prev_bar.close < prev_bar.open
        and cm["body"] >= prev_body * 0.85
        and last_bar.close >= prev_bar.open
    )
    bearish_engulf = (
        last_bar.close < last_bar.open
        and prev_bar.close > prev_bar.open
        and cm["body"] >= prev_body * 0.85
        and last_bar.close <= prev_bar.open
    )

    # Candle confirmation on closed bar
    buy_candle_confirmed = (
        last_bar.close > last_bar.open
        and cm["body_ratio"] >= 0.32
        and last_bar.close >= ema20_curr - atr_val * 0.15
        and cm["upper_wick_ratio"] <= 0.45
    ) or cm["is_bullish_pin"] or bullish_engulf

    sell_candle_confirmed = (
        last_bar.close < last_bar.open
        and cm["body_ratio"] >= 0.32
        and last_bar.close <= ema20_curr + atr_val * 0.15
        and cm["lower_wick_ratio"] <= 0.45
    ) or cm["is_bearish_pin"] or bearish_engulf

    buy_strong_candle = (
        last_bar.close > last_bar.open
        and cm["body_ratio"] >= 0.48
        and last_bar.close > ema20_curr
    ) or bullish_engulf

    sell_strong_candle = (
        last_bar.close < last_bar.open
        and cm["body_ratio"] >= 0.48
        and last_bar.close < ema20_curr
    ) or bearish_engulf

    return {
        "buy_pullback_to_ema": buy_pullback_to_ema,
        "sell_pullback_to_ema": sell_pullback_to_ema,
        "buy_tight_pullback": buy_tight_pullback,
        "sell_tight_pullback": sell_tight_pullback,
        "pullback_zone": pullback_zone,
        "distance_from_ema20_atr": round(dist_ema20_atr, 3),
        "distance_from_ema50_atr": round(dist_ema50_atr, 3),
        "buy_overextended": buy_overextended,
        "sell_overextended": sell_overextended,
        "buy_candle_confirmed": buy_candle_confirmed,
        "sell_candle_confirmed": sell_candle_confirmed,
        "buy_strong_candle": buy_strong_candle,
        "sell_strong_candle": sell_strong_candle,
        "bullish_engulfing": bullish_engulf,
        "bearish_engulfing": bearish_engulf,
        "candle_metrics": cm,
    }


def compute_indicator_bundle(
    candles: Sequence[CandleBar],
    entry_tf_sec: int = 300,
    htf_candles: Optional[Sequence[CandleBar]] = None,
    htf_tf_sec: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Compute all real technical indicators on closed candles for TREND FOLLOWING PRO.
    """
    candle_dicts = _to_dicts(candles)
    closes = [c.close for c in candles]

    ema20_series = calculate_ema_series(closes, 20)
    ema50_series = calculate_ema_series(closes, 50)
    ema200_series = calculate_ema_series(closes, 200)

    rsi14 = calculate_rsi(closes, 14)
    atr_data = calculate_atr(candle_dicts, 14)
    adx_data = calculate_adx(candle_dicts, 14)

    ema20 = ema20_series[-1] if ema20_series else None
    ema50 = ema50_series[-1] if ema50_series else None
    ema200 = ema200_series[-1] if ema200_series else None

    ema200_slope = calculate_ema_slope(ema200_series, lookback=5)
    ema50_slope = calculate_ema_slope(ema50_series, lookback=5)

    atr_val = float(atr_data["currentATR"]) if atr_data else 0.0
    atr_avg = float(atr_data["averageATR"]) if atr_data else 0.0
    atr_ratio = (atr_val / atr_avg) if atr_avg > 0 else 1.0

    swing = detect_swing_structure(candles, lookback=24, pivot_radius=2)
    pullback = analyze_pullback_and_candle(candles, ema20_series, ema50_series, atr_val)

    last_bar = candles[-1]
    last_entry_close_ts = int(last_bar.timestamp) + int(entry_tf_sec or 300)
    target_htf = int(htf_tf_sec or select_higher_timeframe(entry_tf_sec))

    if htf_candles is not None:
        resolved_htf_bars = filter_completed_explicit_htf(htf_candles, target_htf, last_entry_close_ts)
    else:
        resolved_htf_bars, target_htf = synthesize_htf_candles(candles, entry_tf_sec, target_htf)

    return {
        "close": round(last_bar.close, 6),
        "open": round(last_bar.open, 6),
        "high": round(last_bar.high, 6),
        "low": round(last_bar.low, 6),
        "last_timestamp": int(last_bar.timestamp),
        "candles_count": len(candles),
        "ema20": round(ema20, 6) if ema20 is not None else None,
        "ema50": round(ema50, 6) if ema50 is not None else None,
        "ema200": round(ema200, 6) if ema200 is not None else None,
        "ema50_slope": ema50_slope,
        "ema200_slope": ema200_slope,
        "rsi": rsi14,
        "atr": atr_val,
        "atr_avg": atr_avg,
        "atr_ratio": round(atr_ratio, 3),
        "volatility_state": atr_data["volatilityState"] if atr_data else "UNKNOWN",
        "adx": float(adx_data["adx"]) if adx_data else None,
        "plus_di": float(adx_data["plusDI"]) if adx_data else None,
        "minus_di": float(adx_data["minusDI"]) if adx_data else None,
        "adx_trend_strength": adx_data["trendStrength"] if adx_data else "UNKNOWN",
        "swing": swing,
        "pullback": pullback,
        "htf_candles": resolved_htf_bars,
        "htf_tf_sec": target_htf,
    }
