#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
entry_conditions.py - شروط الدخول العشرة وفلاتر منع الإشارات الوهمية
====================================================================
يتحقق من جميع شروط الصعود (10 شروط) وجميع شروط الهبوط (10 شروط)
ويفصل درجة جودة الإعداد الداخلي (signal_quality) عن احتمال الفوز الحقيقي (بدون تضليل).
"""

from dataclasses import dataclass, field
from typing import Any, Dict, List

from .trend_detector import TrendAssessment


@dataclass
class EntryEvaluation:
    decision: str                      # "BUY" | "SELL" | "WAIT"
    trend_state: str                   # "UPTREND" | "DOWNTREND" | "SIDEWAYS"
    htf_trend_state: str
    signal_quality: float              # Internal condition quality 0..100 (NOT win probability!)
    met_conditions: List[str] = field(default_factory=list)
    unmet_conditions: List[str] = field(default_factory=list)
    filter_blocks: List[str] = field(default_factory=list)
    condition_breakdown: List[Dict[str, Any]] = field(default_factory=list)
    reason: str = ""


def _build_side_check(
    cond_id: str,
    label: str,
    passed: bool,
    detail: str,
    weight: float = 10.0,
) -> Dict[str, Any]:
    return {
        "id": cond_id,
        "label": label,
        "passed": bool(passed),
        "detail": detail,
        "weight": weight,
    }


def evaluate_entry_conditions(
    bundle: Dict[str, Any],
    entry_trend: TrendAssessment,
    htf_eval: Dict[str, Any],
) -> EntryEvaluation:
    """
    Strictly evaluate BUY (when UPTREND), SELL (when DOWNTREND), or return WAIT (SIDEWAYS/Conflict/Unmet).
    Never produces counter-trend signals.
    """
    close = float(bundle["close"])
    ema50 = bundle.get("ema50")
    ema200 = bundle.get("ema200")
    ema200_slope = bundle.get("ema200_slope") or {"diff": 0.0, "pct": 0.0}
    adx = bundle.get("adx")
    plus_di = bundle.get("plus_di")
    minus_di = bundle.get("minus_di")
    rsi = bundle.get("rsi")
    atr = float(bundle.get("atr") or 0.0)
    atr_ratio = float(bundle.get("atr_ratio") or 1.0)
    swing = bundle.get("swing") or {}
    pullback = bundle.get("pullback") or {}
    candle_metrics = pullback.get("candle_metrics") or {}
    range_atr_ratio = float(candle_metrics.get("range_atr_ratio") or 1.0)

    htf_dir = str(htf_eval.get("direction", "UNCONFIRMED"))
    htf_confirmed = bool(htf_eval.get("confirmed", False))

    # Global False-Signal Volatility Filter
    normal_volatility = (atr > 0) and (0.55 <= atr_ratio <= 2.35) and (range_atr_ratio <= 2.9)

    # First check HTF hard gates & conflict protection
    if entry_trend.direction == "SIDEWAYS":
        unmet = list(entry_trend.reasons_failed)
        if not htf_confirmed:
            unmet.append(htf_eval.get("reason", "الفريم الأعلى غير مؤكد"))
        return EntryEvaluation(
            decision="WAIT",
            trend_state="SIDEWAYS",
            htf_trend_state=htf_dir,
            signal_quality=round(min(40.0, (adx or 0.0) * 1.5), 1),
            met_conditions=list(entry_trend.reasons_passed),
            unmet_conditions=unmet or ["الاتجاه العام غير واضح أو السوق عرضي (ADX < 18 أو شروط غير متوافقة)."],
            filter_blocks=["SIDEWAYS_OR_UNCLEAR_TREND"],
            reason="انتظار: السوق في حالة تذبذب عرضي أو لم تتطابق شروط الاتجاه العام.",
        )

    # Reject if HTF conflicts or is unconfirmed
    if not htf_confirmed or htf_dir != entry_trend.direction:
        return EntryEvaluation(
            decision="WAIT",
            trend_state=entry_trend.direction,
            htf_trend_state=htf_dir,
            signal_quality=35.0,
            met_conditions=list(entry_trend.reasons_passed),
            unmet_conditions=[
                htf_eval.get("reason")
                or f"تعارض أو عدم تأكيد الفريم الأعلى ({htf_dir}) مع الفريم الحالي ({entry_trend.direction})."
            ],
            filter_blocks=["HTF_ALIGNMENT_REJECTED"],
            reason=f"انتظار: الفريم الأعلى ({htf_dir}) لا يؤكد الاتجاه الحالي ({entry_trend.direction}).",
        )

    # Determine candidate side strictly from confirmed trend alignment
    if entry_trend.direction == "UPTREND":
        is_borderline_adx = entry_trend.adx_state == "BORDERLINE_CONFIRMATION_REQUIRED"
        rsi_ok = rsi is not None and (46.0 <= rsi <= 68.0) if not is_borderline_adx else (rsi is not None and 48.0 <= rsi <= 65.0)
        adx_ok = adx is not None and (
            adx > 22.0
            or (
                18.0 <= adx <= 22.0
                and bool(pullback.get("buy_strong_candle"))
                and bool(pullback.get("buy_tight_pullback"))
                and bool(htf_eval.get("strong_alignment"))
            )
        )
        vol_and_chase_ok = normal_volatility and not bool(pullback.get("buy_overextended"))

        checks = [
            _build_side_check(
                "C1_HTF_UP",
                "توافق الفريم الأعلى (HTF) مع الاتجاه الصاعد",
                htf_confirmed and htf_dir == "UPTREND",
                htf_eval.get("reason", ""),
            ),
            _build_side_check(
                "C2_EMA_ORDER_PRICE",
                "EMA 50 أعلى من EMA 200 والسعر أعلى EMA 50",
                bool(ema50 and ema200 and ema50 > ema200 and close > ema50),
                f"EMA50={ema50:.5f}, EMA200={ema200:.5f}, Close={close:.5f}",
            ),
            _build_side_check(
                "C3_EMA200_SLOPE_POS",
                "ميل EMA 200 إيجابي صاعد",
                float(ema200_slope.get("diff", 0.0)) > 0,
                f"EMA200 Slope={ema200_slope.get('pct', 0.0):+.4f}%",
            ),
            _build_side_check(
                "C4_ADX_STRENGTH",
                "فلتر قوة الاتجاه ADX (> 22 أو تأكيد إضافي بين 18–22)",
                adx_ok,
                f"ADX={adx:.2f} ({entry_trend.adx_state})",
            ),
            _build_side_check(
                "C5_DI_DOMINANCE",
                "سيطرة المشترين (+DI أعلى من -DI)",
                bool(plus_di is not None and minus_di is not None and plus_di > minus_di),
                f"+DI={plus_di:.2f}, -DI={minus_di:.2f}",
            ),
            _build_side_check(
                "C6_PULLBACK_TO_EMA",
                "تصحيح سعري طبيعي نحو EMA 20 أو EMA 50",
                bool(pullback.get("buy_pullback_to_ema")),
                f"منطقة التصحيح={pullback.get('pullback_zone')} (المسافة من EMA20={pullback.get('distance_from_ema20_atr', 0):.2f} ATR)",
            ),
            _build_side_check(
                "C7_STRUCTURE_INTACT",
                "بقاء هيكل القمم والقيعان صاعداً وعدم كسر الدعم",
                bool(swing.get("uptrend_structure_intact")),
                f"آخر قاع رئيسي={swing.get('last_swing_low')} مقابل الإغلاق={close:.5f}",
            ),
            _build_side_check(
                "C8_CANDLE_CONFIRM",
                "شمعة إغلاق صاعدة تؤكد استئناف الترند",
                bool(pullback.get("buy_candle_confirmed")),
                f"نسبة جسم الشمعة={candle_metrics.get('body_ratio', 0):.2f}, الاتجاه={candle_metrics.get('direction')}",
            ),
            _build_side_check(
                "C9_RSI_CONTINUATION",
                "مؤشر RSI ضمن نطاق استمرارية الترند الصاعد (46–68)",
                rsi_ok,
                f"RSI(14)={rsi if rsi is not None else 'N/A'}",
            ),
            _build_side_check(
                "C10_VOLATILITY_NO_SPIKE",
                "تذبذب ATR طبيعي بدون انفجار شاذ أو تمدد سعري مفرط",
                vol_and_chase_ok,
                f"ATR Ratio={atr_ratio:.2f}, Range/ATR={range_atr_ratio:.2f}, Overextended={pullback.get('buy_overextended')}",
            ),
        ]

        met = [f"{c['label']} ({c['detail']})" for c in checks if c["passed"]]
        unmet = [f"{c['label']} ({c['detail']})" for c in checks if not c["passed"]]
        blocks = [c["id"] for c in checks if not c["passed"]]
        quality = round((sum(c["weight"] for c in checks if c["passed"]) / 100.0) * 100.0, 1)

        if len(unmet) == 0:
            return EntryEvaluation(
                decision="BUY",
                trend_state="UPTREND",
                htf_trend_state=htf_dir,
                signal_quality=quality,
                met_conditions=met,
                unmet_conditions=[],
                filter_blocks=[],
                condition_breakdown=checks,
                reason=f"إشارة شراء BUY/CALL مكتملة: تحققت جميع شروط التداول مع الترند الصاعد (10/10 | ADX={adx:.1f} | RSI={rsi:.1f}).",
            )

        return EntryEvaluation(
            decision="WAIT",
            trend_state="UPTREND",
            htf_trend_state=htf_dir,
            signal_quality=quality,
            met_conditions=met,
            unmet_conditions=unmet,
            filter_blocks=blocks,
            condition_breakdown=checks,
            reason=f"انتظار (ترند صاعد): تحقق {len(met)}/10 شروط؛ غير مكتمل: {unmet[0]}",
        )

    # DOWNTREND -> SELL / PUT candidate
    is_borderline_adx = entry_trend.adx_state == "BORDERLINE_CONFIRMATION_REQUIRED"
    rsi_ok = rsi is not None and (32.0 <= rsi <= 54.0) if not is_borderline_adx else (rsi is not None and 35.0 <= rsi <= 52.0)
    adx_ok = adx is not None and (
        adx > 22.0
        or (
            18.0 <= adx <= 22.0
            and bool(pullback.get("sell_strong_candle"))
            and bool(pullback.get("sell_tight_pullback"))
            and bool(htf_eval.get("strong_alignment"))
        )
    )
    vol_and_chase_ok = normal_volatility and not bool(pullback.get("sell_overextended"))

    checks = [
        _build_side_check(
            "C1_HTF_DOWN",
            "توافق الفريم الأعلى (HTF) مع الاتجاه الهابط",
            htf_confirmed and htf_dir == "DOWNTREND",
            htf_eval.get("reason", ""),
        ),
        _build_side_check(
            "C2_EMA_ORDER_PRICE",
            "EMA 50 أسفل من EMA 200 والسعر أسفل EMA 50",
            bool(ema50 and ema200 and ema50 < ema200 and close < ema50),
            f"EMA50={ema50:.5f}, EMA200={ema200:.5f}, Close={close:.5f}",
        ),
        _build_side_check(
            "C3_EMA200_SLOPE_NEG",
            "ميل EMA 200 سلبي هابط",
            float(ema200_slope.get("diff", 0.0)) < 0,
            f"EMA200 Slope={ema200_slope.get('pct', 0.0):+.4f}%",
        ),
        _build_side_check(
            "C4_ADX_STRENGTH",
            "فلتر قوة الاتجاه ADX (> 22 أو تأكيد إضافي بين 18–22)",
            adx_ok,
            f"ADX={adx:.2f} ({entry_trend.adx_state})",
        ),
        _build_side_check(
            "C5_DI_DOMINANCE",
            "سيطرة البائعين (-DI أعلى من +DI)",
            bool(plus_di is not None and minus_di is not None and minus_di > plus_di),
            f"-DI={minus_di:.2f}, +DI={plus_di:.2f}",
        ),
        _build_side_check(
            "C6_PULLBACK_TO_EMA",
            "تصحيح صاعد نحو EMA 20 أو EMA 50",
            bool(pullback.get("sell_pullback_to_ema")),
            f"منطقة التصحيح={pullback.get('pullback_zone')} (المسافة من EMA20={pullback.get('distance_from_ema20_atr', 0):.2f} ATR)",
        ),
        _build_side_check(
            "C7_STRUCTURE_INTACT",
            "بقاء هيكل القمم والقيعان هابطاً وعدم اختراق المقاومة",
            bool(swing.get("downtrend_structure_intact")),
            f"آخر قمة رئيسية={swing.get('last_swing_high')} مقابل الإغلاق={close:.5f}",
        ),
        _build_side_check(
            "C8_CANDLE_CONFIRM",
            "شمعة إغلاق هابطة تؤكد استئناف البيع",
            bool(pullback.get("sell_candle_confirmed")),
            f"نسبة جسم الشمعة={candle_metrics.get('body_ratio', 0):.2f}, الاتجاه={candle_metrics.get('direction')}",
        ),
        _build_side_check(
            "C9_RSI_CONTINUATION",
            "مؤشر RSI ضمن نطاق استمرارية الترند الهابط (32–54)",
            rsi_ok,
            f"RSI(14)={rsi if rsi is not None else 'N/A'}",
        ),
        _build_side_check(
            "C10_VOLATILITY_NO_SPIKE",
            "تذبذب ATR طبيعي بدون انفجار شاذ أو هبوط متمدد مفرط",
            vol_and_chase_ok,
            f"ATR Ratio={atr_ratio:.2f}, Range/ATR={range_atr_ratio:.2f}, Overextended={pullback.get('sell_overextended')}",
        ),
    ]

    met = [f"{c['label']} ({c['detail']})" for c in checks if c["passed"]]
    unmet = [f"{c['label']} ({c['detail']})" for c in checks if not c["passed"]]
    blocks = [c["id"] for c in checks if not c["passed"]]
    quality = round((sum(c["weight"] for c in checks if c["passed"]) / 100.0) * 100.0, 1)

    if len(unmet) == 0:
        return EntryEvaluation(
            decision="SELL",
            trend_state="DOWNTREND",
            htf_trend_state=htf_dir,
            signal_quality=quality,
            met_conditions=met,
            unmet_conditions=[],
            filter_blocks=[],
            condition_breakdown=checks,
            reason=f"إشارة بيع SELL/PUT مكتملة: تحققت جميع شروط التداول مع الترند الهابط (10/10 | ADX={adx:.1f} | RSI={rsi:.1f}).",
        )

    return EntryEvaluation(
        decision="WAIT",
        trend_state="DOWNTREND",
        htf_trend_state=htf_dir,
        signal_quality=quality,
        met_conditions=met,
        unmet_conditions=unmet,
        filter_blocks=blocks,
        condition_breakdown=checks,
        reason=f"انتظار (ترند هابط): تحقق {len(met)}/10 شروط؛ غير مكتمل: {unmet[0]}",
    )
