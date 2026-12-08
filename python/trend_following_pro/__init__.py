#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
trend_following_pro - محرك استراتيجية التداول مع الترند (Python)
TREND FOLLOWING PRO – Real Quantitative Trend-Following Engine
"""

from .market_data_validator import MarketDataValidator, MarketValidationResult, CandleBar
from .indicators import (
    compute_indicator_bundle,
    select_higher_timeframe,
    synthesize_htf_candles,
    detect_swing_structure,
    analyze_pullback_and_candle,
)
from .trend_detector import detect_trend, evaluate_htf_trend, evaluate_mtf_trend, TrendAssessment
from .entry_conditions import evaluate_entry_conditions, EntryEvaluation
from .trend_following import TrendFollowingProStrategy

__all__ = [
    "MarketDataValidator",
    "MarketValidationResult",
    "CandleBar",
    "compute_indicator_bundle",
    "select_higher_timeframe",
    "synthesize_htf_candles",
    "detect_swing_structure",
    "analyze_pullback_and_candle",
    "detect_trend",
    "evaluate_htf_trend",
    "evaluate_mtf_trend",
    "TrendAssessment",
    "evaluate_entry_conditions",
    "EntryEvaluation",
    "TrendFollowingProStrategy",
]
