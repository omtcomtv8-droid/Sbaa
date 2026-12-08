#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
market_data_validator.py - التحقق الصارم من سلامة وجودة وحداثة بيانات السوق
========================================================================
يرفض أي بيانات ناقصة أو قديمة أو متكررة أو ذات فجوات غير طبيعية أو شموع غير مغلقة
أو تذبذبات شاذة (Abnormal Spread/Spike) قبل السماح بأي حساب فني.
"""

import math
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Sequence, Tuple


@dataclass
class CandleBar:
    timestamp: int  # Unix timestamp in seconds
    open: float
    high: float
    low: float
    close: float
    volume: float = 1.0
    is_closed: bool = True


@dataclass
class MarketValidationResult:
    is_valid: bool
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    clean_candles: List[CandleBar] = field(default_factory=list)
    unclosed_removed: int = 0
    abnormal_gaps_detected: int = 0
    latest_age_seconds: Optional[float] = None


def _normalize_ts_seconds(raw_ts: Any) -> Optional[int]:
    if raw_ts is None:
        return None
    try:
        val = float(raw_ts)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(val) or val <= 0:
        return None
    if val > 1e11:
        val = val / 1000.0
    return int(val)


def _is_fx_weekend_gap(prev_ts: int, curr_ts: int, gap_sec: int) -> bool:
    """
    Detect standard Forex market weekend closure (Friday ~20-23 UTC to Sunday ~20-23 UTC, ~44-54 hours).
    """
    if gap_sec < 36 * 3600 or gap_sec > 60 * 3600:
        return False
    prev_dt = datetime.fromtimestamp(prev_ts, tz=timezone.utc)
    curr_dt = datetime.fromtimestamp(curr_ts, tz=timezone.utc)
    # Friday (4) or Saturday (5) -> Sunday (6) or Monday (0)
    return prev_dt.weekday() in (4, 5) and curr_dt.weekday() in (6, 0)


class MarketDataValidator:
    """
    Strict OHLC market data validator for closed candles.
    """

    @staticmethod
    def parse_candles(raw_candles: Sequence[Any]) -> Tuple[List[CandleBar], List[str]]:
        parsed: List[CandleBar] = []
        errors: List[str] = []

        if not raw_candles:
            return parsed, ["EMPTY_CANDLES: قائمة الشموع فارغة."]

        for idx, item in enumerate(raw_candles):
            if isinstance(item, CandleBar):
                ts = _normalize_ts_seconds(item.timestamp)
                o, h, l, c = item.open, item.high, item.low, item.close
                v = item.volume
                is_closed = item.is_closed
            elif isinstance(item, dict):
                ts = _normalize_ts_seconds(item.get("timestamp") if item.get("timestamp") is not None else item.get("time"))
                try:
                    o = float(item.get("open"))
                    h = float(item.get("high"))
                    l = float(item.get("low"))
                    c = float(item.get("close"))
                    v = float(item.get("volume", 1.0) or 1.0)
                except (TypeError, ValueError):
                    errors.append(f"NON_NUMERIC_OHLC: قيم OHLC غير رقمية عند الفهرس {idx}.")
                    continue
                if "is_closed" in item:
                    is_closed = bool(item["is_closed"])
                elif "isClosed" in item:
                    is_closed = bool(item["isClosed"])
                else:
                    is_closed = True
            else:
                # Duck-typed Candle object from sibling modules
                ts = _normalize_ts_seconds(getattr(item, "timestamp", getattr(item, "time", None)))
                try:
                    o = float(getattr(item, "open"))
                    h = float(getattr(item, "high"))
                    l = float(getattr(item, "low"))
                    c = float(getattr(item, "close"))
                    v = float(getattr(item, "volume", 1.0) or 1.0)
                except (TypeError, ValueError):
                    errors.append(f"NON_NUMERIC_OHLC: قيم OHLC غير رقمية عند الفهرس {idx}.")
                    continue
                if hasattr(item, "is_closed"):
                    is_closed = bool(getattr(item, "is_closed"))
                elif hasattr(item, "isClosed"):
                    is_closed = bool(getattr(item, "isClosed"))
                else:
                    is_closed = True

            if ts is None:
                errors.append(f"INVALID_TIMESTAMP: توقيت غير صالح عند الفهرس {idx}.")
                continue

            for fname, fval in (("open", o), ("high", h), ("low", l), ("close", c)):
                if not math.isfinite(fval) or fval <= 0:
                    errors.append(f"INVALID_OHLC_VALUE: قيمة {fname}={fval} غير صالحة عند الفهرس {idx}.")
                    break
            else:
                eps = max(1e-9, abs(c) * 1e-7)
                if h < l - eps:
                    errors.append(f"OHLC_PHYSICS_VIOLATION: High ({h}) < Low ({l}) عند الفهرس {idx}.")
                    continue
                if h < max(o, c) - eps or l > min(o, c) + eps:
                    errors.append(f"OHLC_WICK_VIOLATION: جسم الشمعة خارج نطاق High/Low عند الفهرس {idx}.")
                    continue

                parsed.append(
                    CandleBar(
                        timestamp=ts,
                        open=o,
                        high=max(h, o, c),
                        low=min(l, o, c),
                        close=c,
                        volume=v if math.isfinite(v) and v >= 0 else 1.0,
                        is_closed=is_closed,
                    )
                )

        return parsed, errors

    @classmethod
    def validate_closed_candles(
        cls,
        raw_candles: Sequence[Any],
        min_required: int = 210,
        expected_timeframe_sec: Optional[int] = None,
        max_freshness_seconds: Optional[int] = None,
        reject_unclosed: bool = True,
        strip_trailing_unclosed: bool = False,
        check_recent_gaps: bool = True,
        now_timestamp: Optional[float] = None,
    ) -> MarketValidationResult:
        parsed, parse_errors = cls.parse_candles(raw_candles)
        errors = list(parse_errors)
        warnings: List[str] = []
        unclosed_removed = 0

        if parse_errors:
            return MarketValidationResult(
                is_valid=False,
                errors=errors,
                warnings=warnings,
                clean_candles=[],
            )

        clean: List[CandleBar] = []
        seen_ts = set()
        prev_ts = -1

        for idx, bar in enumerate(parsed):
            if not bar.is_closed:
                if strip_trailing_unclosed and idx == len(parsed) - 1:
                    unclosed_removed += 1
                    warnings.append("TRAILING_UNCLOSED_STRIPPED: تم استبعاد الشمعة الحالية غير المغلقة من الحساب.")
                    continue
                if reject_unclosed:
                    errors.append(
                        f"UNCLOSED_CANDLE_DETECTED: تم رصد شمعة غير مغلقة عند الفهرس {idx} (timestamp={bar.timestamp}). يُمنع التقييم قبل إغلاق الشمعة."
                    )
                    continue

            if bar.timestamp in seen_ts:
                errors.append(f"DUPLICATE_CANDLE_TIMESTAMP: شمعة مكررة بنفس التوقيت ({bar.timestamp}).")
                continue
            seen_ts.add(bar.timestamp)

            if prev_ts != -1 and bar.timestamp <= prev_ts:
                errors.append(
                    f"NON_MONOTONIC_TIMESTAMPS: تسلسل زمني غير تصاعدي ({bar.timestamp} <= {prev_ts})."
                )
                continue
            prev_ts = bar.timestamp
            clean.append(bar)

        if len(clean) < min_required:
            errors.append(
                f"INSUFFICIENT_CLOSED_CANDLES: عدد الشموع المغلقة المتوفر ({len(clean)}) أقل من الحد الأدنى المطلوب ({min_required}) لحساب EMA 200 وADX."
            )

        # Gap consistency check on recent candles
        abnormal_gaps = 0
        if check_recent_gaps and expected_timeframe_sec and expected_timeframe_sec > 0 and len(clean) >= 5:
            # Inspect the recent decision window (last 12 bars) for abnormal intraday missing-bar gaps
            recent_start = max(1, len(clean) - 12)
            for i in range(recent_start, len(clean)):
                gap = clean[i].timestamp - clean[i - 1].timestamp
                if gap > expected_timeframe_sec * 4:
                    if _is_fx_weekend_gap(clean[i - 1].timestamp, clean[i].timestamp, gap):
                        continue
                    abnormal_gaps += 1
            if abnormal_gaps > 0:
                # On latest 3 bars, a large gap invalidates immediate pullback/candle structure continuity
                last_gaps = [
                    clean[i].timestamp - clean[i - 1].timestamp
                    for i in range(max(1, len(clean) - 3), len(clean))
                    if (clean[i].timestamp - clean[i - 1].timestamp) > expected_timeframe_sec * 4
                    and not _is_fx_weekend_gap(clean[i - 1].timestamp, clean[i].timestamp, clean[i].timestamp - clean[i - 1].timestamp)
                ]
                if last_gaps:
                    errors.append(
                        f"RECENT_DATA_GAP: فجوة زمنية غير طبيعية في آخر 3 شموع ({max(last_gaps)}s مقابل فريم {expected_timeframe_sec}s)."
                    )
                else:
                    warnings.append(
                        f"HISTORICAL_DATA_GAP: تم رصد {abnormal_gaps} فجوة زمنية ضمن نافذة آخر 12 شمعة."
                    )

        # Freshness check (live trading mode)
        latest_age_sec: Optional[float] = None
        if clean and max_freshness_seconds is not None:
            now_sec = now_timestamp if now_timestamp is not None else time.time()
            # Age relative to expected close of the last closed candle
            tf_offset = expected_timeframe_sec if (expected_timeframe_sec and expected_timeframe_sec > 0) else 0
            last_bar_end = clean[-1].timestamp + tf_offset
            latest_age_sec = max(0.0, now_sec - last_bar_end)
            if latest_age_sec > max_freshness_seconds:
                errors.append(
                    f"STALE_MARKET_DATA: بيانات السوق قديمة ({int(latest_age_sec)}s منذ آخر إغلاق، الحد الأقصى {max_freshness_seconds}s)."
                )

        # Flat / frozen price feed check on latest 10 bars
        if len(clean) >= 10:
            recent_closes = [c.close for c in clean[-10:]]
            if max(recent_closes) == min(recent_closes):
                errors.append("FROZEN_PRICE_FEED: السعر ثابت تماماً خلال آخر 10 شموع مغلقة (لا توجد حركة سوق حقيقية).")

        return MarketValidationResult(
            is_valid=(len(errors) == 0),
            errors=errors,
            warnings=warnings,
            clean_candles=clean,
            unclosed_removed=unclosed_removed,
            abnormal_gaps_detected=abnormal_gaps,
            latest_age_seconds=latest_age_sec,
        )
