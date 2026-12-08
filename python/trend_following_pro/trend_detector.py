#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
trend_detector.py - وحدة تحديد الاتجاه العام والفريم الأعلى (TREND DETECTION + ADX/DI)
======================================================================================
يمنع الدخول عكس الاتجاه أو في السوق العرضي، ويلزم تطابق EMA 50 و EMA 200 وADX و+DI/-DI
مع الفريم الأعلى (HTF) المبني من الشموع المكتملة فقط.
"""

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence

from indicator_engine import calculate_adx, calculate_ema_series
from .indicators import calculate_ema_slope
from .market_data_validator import CandleBar


@dataclass
class TrendAssessment:
    direction: str          # "UPTREND" | "DOWNTREND" | "SIDEWAYS"
    adx_state: str          # "WEAK_SIDEWAYS" | "BORDERLINE_CONFIRMATION_REQUIRED" | "STRONG" | "UNAVAILABLE"
    adx: Optional[float]
    plus_di: Optional[float]
    minus_di: Optional[float]
    ema50: Optional[float]
    ema200: Optional[float]
    ema200_slope_pct: float
    di_aligned_up: bool
    di_aligned_down: bool
    reasons_passed: List[str] = field(default_factory=list)
    reasons_failed: List[str] = field(default_factory=list)
    mode: str = "FULL_EMA200"


def detect_trend(bundle: Dict[str, Any]) -> TrendAssessment:
    """
    Determine primary market trend on Entry Timeframe using real EMA 50, EMA 200,
    EMA 200 slope, closed candle confirmation, ADX, and +DI / -DI.
    """
    close = bundle.get("close")
    open_p = bundle.get("open")
    ema50 = bundle.get("ema50")
    ema200 = bundle.get("ema200")
    ema200_slope = bundle.get("ema200_slope") or {"diff": 0.0, "pct": 0.0, "direction": "FLAT"}
    adx = bundle.get("adx")
    plus_di = bundle.get("plus_di")
    minus_di = bundle.get("minus_di")
    pullback = bundle.get("pullback") or {}

    passed: List[str] = []
    failed: List[str] = []

    if ema50 is None or ema200 is None or adx is None or plus_di is None or minus_di is None or close is None:
        return TrendAssessment(
            direction="SIDEWAYS",
            adx_state="UNAVAILABLE",
            adx=adx,
            plus_di=plus_di,
            minus_di=minus_di,
            ema50=ema50,
            ema200=ema200,
            ema200_slope_pct=0.0,
            di_aligned_up=False,
            di_aligned_down=False,
            reasons_passed=[],
            reasons_failed=["المؤشرات الأساسية (EMA 50 / EMA 200 / ADX) غير مكتملة الحساب."],
        )

    slope_diff = float(ema200_slope.get("diff", 0.0))
    slope_pct = float(ema200_slope.get("pct", 0.0))

    # ADX Regime Classification
    if adx < 18.0:
        adx_state = "WEAK_SIDEWAYS"
        failed.append(f"قيمة ADX ({adx:.2f}) أقل من 18: السوق عرضي أو ضعيف الزخم.")
    elif adx <= 22.0:
        adx_state = "BORDERLINE_CONFIRMATION_REQUIRED"
        passed.append(f"قيمة ADX ({adx:.2f}) ضمن النطاق الحرج (18–22): يتطلب تأكيداً إضافياً صارماً.")
    else:
        adx_state = "STRONG"
        passed.append(f"قيمة ADX ({adx:.2f}) أعلى من 22: قوة اتجاه مؤكدة.")

    di_up = plus_di > minus_di
    di_down = minus_di > plus_di

    up_ema_order = ema50 > ema200
    up_price_pos = close > ema50
    up_slope = slope_diff > 0
    up_candle = (close > open_p) or bool(pullback.get("buy_candle_confirmed"))

    down_ema_order = ema50 < ema200
    down_price_pos = close < ema50
    down_slope = slope_diff < 0
    down_candle = (close < open_p) or bool(pullback.get("sell_candle_confirmed"))

    if adx_state == "WEAK_SIDEWAYS":
        return TrendAssessment(
            direction="SIDEWAYS",
            adx_state=adx_state,
            adx=adx,
            plus_di=plus_di,
            minus_di=minus_di,
            ema50=ema50,
            ema200=ema200,
            ema200_slope_pct=slope_pct,
            di_aligned_up=di_up,
            di_aligned_down=di_down,
            reasons_passed=passed,
            reasons_failed=failed,
        )

    if up_ema_order and up_price_pos and up_slope and up_candle and di_up:
        passed.extend([
            f"EMA 50 ({ema50:.5f}) أعلى من EMA 200 ({ema200:.5f})",
            f"السعر ({close:.5f}) يتداول أعلى EMA 50",
            f"ميل EMA 200 إيجابي (+{slope_pct:.4f}%)",
            f"توافق الزخم الاتجاهي: +DI ({plus_di:.2f}) > -DI ({minus_di:.2f})",
        ])
        return TrendAssessment(
            direction="UPTREND",
            adx_state=adx_state,
            adx=adx,
            plus_di=plus_di,
            minus_di=minus_di,
            ema50=ema50,
            ema200=ema200,
            ema200_slope_pct=slope_pct,
            di_aligned_up=True,
            di_aligned_down=False,
            reasons_passed=passed,
            reasons_failed=failed,
        )

    if down_ema_order and down_price_pos and down_slope and down_candle and di_down:
        passed.extend([
            f"EMA 50 ({ema50:.5f}) أسفل EMA 200 ({ema200:.5f})",
            f"السعر ({close:.5f}) يتداول أسفل EMA 50",
            f"ميل EMA 200 سلبي ({slope_pct:.4f}%)",
            f"توافق الزخم الاتجاهي: -DI ({minus_di:.2f}) > +DI ({plus_di:.2f})",
        ])
        return TrendAssessment(
            direction="DOWNTREND",
            adx_state=adx_state,
            adx=adx,
            plus_di=plus_di,
            minus_di=minus_di,
            ema50=ema50,
            ema200=ema200,
            ema200_slope_pct=slope_pct,
            di_aligned_up=False,
            di_aligned_down=True,
            reasons_passed=passed,
            reasons_failed=failed,
        )

    # Otherwise unclear / mixed conditions -> SIDEWAYS
    if not up_ema_order and not down_ema_order:
        failed.append("تساوي EMA 50 و EMA 200 يدل على تذبذب عرضي.")
    elif up_ema_order:
        if not up_price_pos:
            failed.append("EMA 50 > EMA 200 لكن السعر لم يثبت فوق EMA 50.")
        if not up_slope:
            failed.append("ميل EMA 200 غير إيجابي رغم تقاطع المتوسطات.")
        if not di_up:
            failed.append(f"سيطرة المشترين غير متحققة: +DI ({plus_di:.2f}) <= -DI ({minus_di:.2f}).")
        if not up_candle:
            failed.append("إغلاق الشمعة الأخيرة لا يؤكد الاتجاه الصاعد.")
    elif down_ema_order:
        if not down_price_pos:
            failed.append("EMA 50 < EMA 200 لكن السعر لم يثبت أسفل EMA 50.")
        if not down_slope:
            failed.append("ميل EMA 200 غير سلبي رغم تقاطع المتوسطات.")
        if not di_down:
            failed.append(f"سيطرة البائعين غير متحققة: -DI ({minus_di:.2f}) <= +DI ({plus_di:.2f}).")
        if not down_candle:
            failed.append("إغلاق الشمعة الأخيرة لا يؤكد الاتجاه الهابط.")

    return TrendAssessment(
        direction="SIDEWAYS",
        adx_state=adx_state,
        adx=adx,
        plus_di=plus_di,
        minus_di=minus_di,
        ema50=ema50,
        ema200=ema200,
        ema200_slope_pct=slope_pct,
        di_aligned_up=di_up,
        di_aligned_down=di_down,
        reasons_passed=passed,
        reasons_failed=failed,
    )


def evaluate_htf_trend(
    htf_candles: Sequence[CandleBar],
    htf_tf_sec: int,
) -> Dict[str, Any]:
    """
    Evaluate Higher Timeframe (HTF) direction strictly from completed HTF bars.
    - >= 205 HTF bars: Full EMA 50 vs EMA 200 + EMA 200 slope + ADX + DI
    - 55..204 HTF bars: EMA 50 warmup alignment (close vs EMA 50 + EMA 50 slope + ADX + DI)
    - < 55 HTF bars: UNCONFIRMED (blocks signals safely)
    """
    count = len(htf_candles)
    if count < 55:
        return {
            "confirmed": False,
            "direction": "UNCONFIRMED",
            "htf_tf_sec": htf_tf_sec,
            "htf_bars": count,
            "mode": "INSUFFICIENT_HTF_BARS",
            "adx": None,
            "plus_di": None,
            "minus_di": None,
            "ema50": None,
            "ema200": None,
            "strong_alignment": False,
            "reason": f"عدد شموع الفريم الأعلى ({htf_tf_sec}s) غير كافٍ ({count}/55 شمعة مكتملة على الأقل).",
        }

    closes = [b.close for b in htf_candles]
    dicts = [
        {"timestamp": b.timestamp, "open": b.open, "high": b.high, "low": b.low, "close": b.close}
        for b in htf_candles
    ]
    ema50_series = calculate_ema_series(closes, 50)
    adx_data = calculate_adx(dicts, 14)

    if not ema50_series or not adx_data:
        return {
            "confirmed": False,
            "direction": "UNCONFIRMED",
            "htf_tf_sec": htf_tf_sec,
            "htf_bars": count,
            "mode": "HTF_CALC_INCOMPLETE",
            "adx": None,
            "plus_di": None,
            "minus_di": None,
            "ema50": None,
            "ema200": None,
            "strong_alignment": False,
            "reason": "تعذر حساب EMA 50 أو ADX على الفريم الأعلى.",
        }

    ema50 = float(ema50_series[-1])
    ema50_slope = calculate_ema_slope(ema50_series, lookback=3)
    last_close = closes[-1]
    adx = float(adx_data["adx"])
    plus_di = float(adx_data["plusDI"])
    minus_di = float(adx_data["minusDI"])

    if count >= 205:
        ema200_series = calculate_ema_series(closes, 200)
        ema200 = float(ema200_series[-1]) if ema200_series else None
        ema200_slope = calculate_ema_slope(ema200_series, lookback=3)
        mode = "FULL_EMA200"

        if ema200 is not None and adx >= 18.0:
            if ema50 > ema200 and last_close > ema50 and ema200_slope["diff"] > 0 and plus_di > minus_di:
                return {
                    "confirmed": True,
                    "direction": "UPTREND",
                    "htf_tf_sec": htf_tf_sec,
                    "htf_bars": count,
                    "mode": mode,
                    "adx": adx,
                    "plus_di": plus_di,
                    "minus_di": minus_di,
                    "ema50": round(ema50, 6),
                    "ema200": round(ema200, 6),
                    "strong_alignment": adx >= 20.0,
                    "reason": f"الفريم الأعلى ({htf_tf_sec}s) صاعد مؤكد بـ EMA 50 > EMA 200 و ADX={adx:.1f}.",
                }
            if ema50 < ema200 and last_close < ema50 and ema200_slope["diff"] < 0 and minus_di > plus_di:
                return {
                    "confirmed": True,
                    "direction": "DOWNTREND",
                    "htf_tf_sec": htf_tf_sec,
                    "htf_bars": count,
                    "mode": mode,
                    "adx": adx,
                    "plus_di": plus_di,
                    "minus_di": minus_di,
                    "ema50": round(ema50, 6),
                    "ema200": round(ema200, 6),
                    "strong_alignment": adx >= 20.0,
                    "reason": f"الفريم الأعلى ({htf_tf_sec}s) هابط مؤكد بـ EMA 50 < EMA 200 و ADX={adx:.1f}.",
                }

        return {
            "confirmed": False,
            "direction": "SIDEWAYS",
            "htf_tf_sec": htf_tf_sec,
            "htf_bars": count,
            "mode": mode,
            "adx": adx,
            "plus_di": plus_di,
            "minus_di": minus_di,
            "ema50": round(ema50, 6),
            "ema200": round(ema200, 6) if ema200 is not None else None,
            "strong_alignment": False,
            "reason": f"الفريم الأعلى ({htf_tf_sec}s) عرضي أو غير حاسم (ADX={adx:.1f}).",
        }

    # Warmup HTF mode (55..204 HTF bars) using EMA 50 + slope + ADX + DI
    mode = "EMA50_WARMUP"
    if adx >= 18.0:
        if last_close > ema50 and ema50_slope["diff"] > 0 and plus_di > minus_di:
            return {
                "confirmed": True,
                "direction": "UPTREND",
                "htf_tf_sec": htf_tf_sec,
                "htf_bars": count,
                "mode": mode,
                "adx": adx,
                "plus_di": plus_di,
                "minus_di": minus_di,
                "ema50": round(ema50, 6),
                "ema200": None,
                "strong_alignment": adx >= 21.0,
                "reason": f"الفريم الأعلى ({htf_tf_sec}s) صاعد مؤكد (EMA 50 + ميل إيجابي + ADX={adx:.1f}).",
            }
        if last_close < ema50 and ema50_slope["diff"] < 0 and minus_di > plus_di:
            return {
                "confirmed": True,
                "direction": "DOWNTREND",
                "htf_tf_sec": htf_tf_sec,
                "htf_bars": count,
                "mode": mode,
                "adx": adx,
                "plus_di": plus_di,
                "minus_di": minus_di,
                "ema50": round(ema50, 6),
                "ema200": None,
                "strong_alignment": adx >= 21.0,
                "reason": f"الفريم الأعلى ({htf_tf_sec}s) هابط مؤكد (EMA 50 + ميل سلبي + ADX={adx:.1f}).",
            }

    return {
        "confirmed": False,
        "direction": "SIDEWAYS",
        "htf_tf_sec": htf_tf_sec,
        "htf_bars": count,
        "mode": mode,
        "adx": adx,
        "plus_di": plus_di,
        "minus_di": minus_di,
        "ema50": round(ema50, 6),
        "ema200": None,
        "strong_alignment": False,
        "reason": f"الفريم الأعلى ({htf_tf_sec}s) لا يظهر اتجاهاً واضحاً حالياً (ADX={adx:.1f}).",
    }


evaluate_mtf_trend = evaluate_htf_trend
