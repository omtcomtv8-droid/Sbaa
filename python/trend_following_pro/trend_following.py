#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
trend_following.py - الاستراتيجية الرئيسية TREND FOLLOWING PRO – استراتيجية التداول مع الترند
=============================================================================================
استراتيجية انتقائية تعتمد على:
- تحليل الشموع المغلقة فقط (Closed Candles Only)
- التحقق من الفريم الأعلى (HTF) بدون بيانات مستقبلية
- تطابق EMA 50 و EMA 200 وميل EMA 200
- فلتر قوة الاتجاه ADX (+DI / -DI)
- التصحيح الطبيعي نحو EMA 20 / EMA 50 مع شمعة تأكيد
- منع الإشارات المكررة على نفس الشمعة
"""

import os
import sys
import time
from typing import Any, Dict, List, Optional, Sequence

STRATEGY_ENGINE_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "strategy_engine")
if STRATEGY_ENGINE_DIR not in sys.path:
    sys.path.insert(0, STRATEGY_ENGINE_DIR)

from base_strategy import BaseStrategy, Candle, DecisionType, StrategyDecision  # noqa: E402
from .entry_conditions import evaluate_entry_conditions  # noqa: E402
from .indicators import compute_indicator_bundle  # noqa: E402
from .market_data_validator import CandleBar, MarketDataValidator  # noqa: E402
from .trend_detector import detect_trend, evaluate_htf_trend  # noqa: E402


class TrendFollowingProStrategy(BaseStrategy):
    """
    TREND FOLLOWING PRO – استراتيجية التداول مع الترند
    """

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        super().__init__(
            name="TREND FOLLOWING PRO – استراتيجية التداول مع الترند",
            version="1.0.0",
            config=config,
        )
        # Prevent duplicate directional emissions for the exact same (symbol, timeframe, candle_ts)
        self._last_emitted_keys: Dict[str, int] = {}

    def min_candles_required(self) -> int:
        return 210

    def reset_duplicate_cache(self) -> None:
        self._last_emitted_keys.clear()

    def evaluate_payload(
        self,
        candles_raw: Sequence[Any],
        symbol: str = "EURUSD",
        timeframe_sec: int = 300,
        htf_candles_raw: Optional[Sequence[Any]] = None,
        htf_timeframe_sec: Optional[int] = None,
        check_freshness: bool = False,
        strip_trailing_unclosed: bool = False,
        suppress_duplicates: bool = True,
        now_timestamp: Optional[float] = None,
    ) -> Dict[str, Any]:
        """
        Full structured evaluation returning JSON-ready analytical output.
        """
        tf_sec = int(timeframe_sec or 300)
        max_fresh = max(180, tf_sec * 6) if check_freshness else None

        validation = MarketDataValidator.validate_closed_candles(
            raw_candles=candles_raw,
            min_required=self.min_candles_required(),
            expected_timeframe_sec=tf_sec,
            max_freshness_seconds=max_fresh,
            reject_unclosed=True,
            strip_trailing_unclosed=strip_trailing_unclosed,
            check_recent_gaps=True,
            now_timestamp=now_timestamp,
        )

        if not validation.is_valid:
            return {
                "strategy_id": "trend_following_pro",
                "strategy_name": self.name,
                "strategy_version": self.version,
                "engine": "python",
                "symbol": symbol,
                "timeframe": tf_sec,
                "decision": "WAIT",
                "signal": "WAIT",
                "data_valid": False,
                "trend_state": "UNKNOWN",
                "htf_trend_state": "UNCONFIRMED",
                "signal_quality": 0.0,
                "reason": validation.errors[0] if validation.errors else "بيانات السوق غير صالحة أو غير مكتملة.",
                "met_conditions": [],
                "unmet_conditions": validation.errors,
                "rejection_reasons": validation.errors,
                "warnings": validation.warnings,
                "indicators": {},
                "candles_analyzed": len(validation.clean_candles),
                "last_candle_timestamp": validation.clean_candles[-1].timestamp if validation.clean_candles else None,
                "evaluated_at": int(now_timestamp if now_timestamp is not None else time.time()),
            }

        clean_htf: Optional[List[CandleBar]] = None
        if htf_candles_raw is not None:
            htf_tf = int(htf_timeframe_sec or 0) or None
            htf_val = MarketDataValidator.validate_closed_candles(
                raw_candles=htf_candles_raw,
                min_required=55,
                expected_timeframe_sec=htf_tf,
                max_freshness_seconds=None,
                reject_unclosed=True,
                strip_trailing_unclosed=strip_trailing_unclosed,
                check_recent_gaps=False,
            )
            clean_htf = htf_val.clean_candles if htf_val.is_valid else []

        bundle = compute_indicator_bundle(
            candles=validation.clean_candles,
            entry_tf_sec=tf_sec,
            htf_candles=clean_htf,
            htf_tf_sec=htf_timeframe_sec,
        )
        entry_trend = detect_trend(bundle)
        htf_eval = evaluate_htf_trend(
            htf_candles=bundle["htf_candles"],
            htf_tf_sec=bundle["htf_tf_sec"],
        )
        evaluation = evaluate_entry_conditions(bundle, entry_trend, htf_eval)

        last_ts = int(bundle["last_timestamp"])
        dedup_key = f"{symbol}:{tf_sec}"
        duplicate_suppressed = False
        final_decision = evaluation.decision

        if suppress_duplicates and final_decision in ("BUY", "SELL"):
            if self._last_emitted_keys.get(dedup_key) == last_ts:
                final_decision = "WAIT"
                duplicate_suppressed = True
            else:
                self._last_emitted_keys[dedup_key] = last_ts

        unmet = list(evaluation.unmet_conditions)
        reason = evaluation.reason
        if duplicate_suppressed:
            unmet.append(f"DUPLICATE_SIGNAL_SUPPRESSED: تم إصدار إشارة مسبقة على نفس الشمعة المغلقة ({last_ts}).")
            reason = "انتظار: منع تكرار نفس الإشارة على نفس الشمعة المغلقة."

        indicators_summary = {
            "close": bundle["close"],
            "ema20": bundle["ema20"],
            "ema50": bundle["ema50"],
            "ema200": bundle["ema200"],
            "ema200_slope_pct": bundle["ema200_slope"]["pct"],
            "adx": bundle["adx"],
            "plus_di": bundle["plus_di"],
            "minus_di": bundle["minus_di"],
            "rsi": bundle["rsi"],
            "atr": bundle["atr"],
            "atr_avg": bundle["atr_avg"],
            "atr_ratio": bundle["atr_ratio"],
            "volatility_state": bundle["volatility_state"],
            "pullback_zone": bundle["pullback"].get("pullback_zone"),
            "distance_from_ema20_atr": bundle["pullback"].get("distance_from_ema20_atr"),
            "last_swing_high": bundle["swing"].get("last_swing_high"),
            "last_swing_low": bundle["swing"].get("last_swing_low"),
            "htf_tf_sec": htf_eval.get("htf_tf_sec"),
            "htf_bars": htf_eval.get("htf_bars"),
            "htf_mode": htf_eval.get("mode"),
            "htf_adx": htf_eval.get("adx"),
        }

        return {
            "strategy_id": "trend_following_pro",
            "strategy_name": self.name,
            "strategy_version": self.version,
            "engine": "python",
            "symbol": symbol,
            "timeframe": tf_sec,
            "decision": final_decision,
            "signal": "UP" if final_decision == "BUY" else "DOWN" if final_decision == "SELL" else "WAIT",
            "data_valid": True,
            "trend_state": evaluation.trend_state,
            "htf_trend_state": evaluation.htf_trend_state,
            "signal_quality": evaluation.signal_quality,
            "reason": reason,
            "met_conditions": evaluation.met_conditions,
            "unmet_conditions": unmet,
            "rejection_reasons": unmet if final_decision == "WAIT" else [],
            "filter_blocks": evaluation.filter_blocks,
            "condition_breakdown": evaluation.condition_breakdown,
            "warnings": validation.warnings,
            "indicators": indicators_summary,
            "candles_analyzed": len(validation.clean_candles),
            "last_candle_timestamp": last_ts,
            "duplicate_suppressed": duplicate_suppressed,
            "evaluated_at": int(now_timestamp if now_timestamp is not None else time.time()),
        }

    def evaluate(
        self,
        candles: List[Candle],
        symbol: str = "EURUSD",
        timeframe: int = 300,
    ) -> StrategyDecision:
        """
        BaseStrategy interface implementation for TradingEngine / StrategyBacktester compatibility.
        """
        res = self.evaluate_payload(
            candles_raw=candles,
            symbol=symbol,
            timeframe_sec=timeframe,
            check_freshness=False,
            strip_trailing_unclosed=False,
            suppress_duplicates=False,
        )
        dec_str = res["decision"]
        dec = (
            DecisionType.BUY
            if dec_str == "BUY"
            else DecisionType.SELL
            if dec_str == "SELL"
            else DecisionType.WAIT
        )
        return StrategyDecision(
            decision=dec,
            confidence=float(res.get("signal_quality") or 0.0),
            reason=str(res.get("reason") or ""),
            indicators=res.get("indicators") or {},
            rejection_reasons=res.get("rejection_reasons") or [],
            strategy_name=self.name,
            strategy_version=self.version,
        )

    def get_metadata(self) -> Dict[str, Any]:
        return {
            "id": "trend_following_pro",
            "name": self.name,
            "version": self.version,
            "engine": "python",
            "min_candles": self.min_candles_required(),
            "indicators": ["EMA20", "EMA50", "EMA200", "ADX14", "+DI/-DI", "RSI14", "ATR14", "MTF_HTF"],
            "stage1_live_autotrading_blocked": True,
        }
