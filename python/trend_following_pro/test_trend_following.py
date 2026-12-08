#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
test_trend_following.py - اختبارات الوحدة الشاملة لمحرك TREND FOLLOWING PRO
"""

import json
import math
import os
import sys
import unittest
from typing import Any, Dict, List

PYTHON_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PYTHON_DIR not in sys.path:
    sys.path.insert(0, PYTHON_DIR)

from trend_following_pro.indicators import select_higher_timeframe, synthesize_htf_candles
from trend_following_pro.market_data_validator import CandleBar, MarketDataValidator
from trend_following_pro.trend_following import TrendFollowingProStrategy
from trend_following_pro.trend_backtesting import run_trend_backtest
from trend_following_pro.worker import handle_request


def _make_uptrend_pullback_series(count: int = 300, tf: int = 300) -> List[Dict[str, Any]]:
    """
    Build a realistic uptrend series (EMA50 > EMA200, positive EMA200 slope, ADX > 22, +DI > -DI)
    with natural two-way waves (healthy RSI ~52-64) ending in a real pullback into EMA20
    and a clean bullish confirmation close.
    """
    base_ts = 1_700_000_000
    candles: List[Dict[str, Any]] = []
    price = 1.05000

    # Natural wavy uptrend: 3 up bars (+0.00022), 2 down bars (-0.00018) -> net +0.00030 per 5 bars
    for i in range(count - 6):
        mod = i % 5
        step = 0.00024 if mod in (0, 1, 2) else -0.00019
        open_p = price
        close_p = round(open_p + step, 5)
        high_p = round(max(open_p, close_p) + 0.00010, 5)
        low_p = round(min(open_p, close_p) - 0.00010, 5)
        candles.append({
            "timestamp": base_ts + i * tf,
            "open": open_p,
            "high": high_p,
            "low": low_p,
            "close": close_p,
            "volume": 100.0,
            "is_closed": True,
        })
        price = close_p

    # Push modestly above EMA20 for 2 bars, then pull back cleanly into EMA20 over 3 bars
    for k, step in enumerate((0.00025, 0.00020, -0.00032, -0.00032, -0.00026)):
        idx = count - 6 + k
        open_p = price
        close_p = round(open_p + step, 5)
        high_p = round(max(open_p, close_p) + 0.00008, 5)
        low_p = round(min(open_p, close_p) - 0.00012, 5)
        candles.append({
            "timestamp": base_ts + idx * tf,
            "open": open_p,
            "high": high_p,
            "low": low_p,
            "close": close_p,
            "volume": 115.0,
            "is_closed": True,
        })
        price = close_p

    # Final bullish confirmation candle closing slightly above EMA20 cleanly
    open_p = price
    close_p = round(open_p + 0.00042, 5)
    high_p = round(close_p + 0.00005, 5)
    low_p = round(open_p - 0.00006, 5)
    candles.append({
        "timestamp": base_ts + (count - 1) * tf,
        "open": open_p,
        "high": high_p,
        "low": low_p,
        "close": close_p,
        "volume": 150.0,
        "is_closed": True,
    })
    return candles


def _make_downtrend_pullback_series(count: int = 300, tf: int = 300) -> List[Dict[str, Any]]:
    """
    Build a realistic downtrend series with natural two-way waves ending in a real upward pullback
    into EMA20 and a clean bearish confirmation close.
    """
    base_ts = 1_700_000_000
    candles: List[Dict[str, Any]] = []
    price = 1.15000

    for i in range(count - 6):
        mod = i % 5
        step = -0.00024 if mod in (0, 1, 2) else 0.00019
        open_p = price
        close_p = round(open_p + step, 5)
        high_p = round(max(open_p, close_p) + 0.00010, 5)
        low_p = round(min(open_p, close_p) - 0.00010, 5)
        candles.append({
            "timestamp": base_ts + i * tf,
            "open": open_p,
            "high": high_p,
            "low": low_p,
            "close": close_p,
            "volume": 100.0,
            "is_closed": True,
        })
        price = close_p

    for k, step in enumerate((-0.00025, -0.00020, 0.00032, 0.00032, 0.00026)):
        idx = count - 6 + k
        open_p = price
        close_p = round(open_p + step, 5)
        high_p = round(max(open_p, close_p) + 0.00012, 5)
        low_p = round(min(open_p, close_p) - 0.00008, 5)
        candles.append({
            "timestamp": base_ts + idx * tf,
            "open": open_p,
            "high": high_p,
            "low": low_p,
            "close": close_p,
            "volume": 115.0,
            "is_closed": True,
        })
        price = close_p

    # Final bearish confirmation candle
    open_p = price
    close_p = round(open_p - 0.00042, 5)
    high_p = round(open_p + 0.00006, 5)
    low_p = round(close_p - 0.00005, 5)
    candles.append({
        "timestamp": base_ts + (count - 1) * tf,
        "open": open_p,
        "high": high_p,
        "low": low_p,
        "close": close_p,
        "volume": 150.0,
        "is_closed": True,
    })
    return candles


def _make_sideways_chop_series(count: int = 260, tf: int = 300) -> List[Dict[str, Any]]:
    base_ts = 1_700_000_000
    candles: List[Dict[str, Any]] = []
    for i in range(count):
        mid = 1.09000 + 0.00040 * math.sin(i * 0.65)
        next_mid = 1.09000 + 0.00040 * math.sin((i + 1) * 0.65)
        open_p = round(mid, 5)
        close_p = round(next_mid, 5)
        high_p = round(max(open_p, close_p) + 0.00015, 5)
        low_p = round(min(open_p, close_p) - 0.00015, 5)
        candles.append({
            "timestamp": base_ts + i * tf,
            "open": open_p,
            "high": high_p,
            "low": low_p,
            "close": close_p,
            "volume": 100.0,
            "is_closed": True,
        })
    return candles


class TrendFollowingProTests(unittest.TestCase):
    def test_01_uptrend_pullback_generates_buy_signal(self):
        strat = TrendFollowingProStrategy()
        candles = _make_uptrend_pullback_series(300, tf=300)
        res = strat.evaluate_payload(candles, symbol="EURUSD", timeframe_sec=300)
        self.assertTrue(res["data_valid"])
        self.assertEqual(res["trend_state"], "UPTREND")
        self.assertEqual(res["htf_trend_state"], "UPTREND")
        self.assertEqual(res["decision"], "BUY", f"Expected BUY, got {res}")
        self.assertEqual(res["signal"], "UP")
        self.assertEqual(len(res["unmet_conditions"]), 0)
        self.assertEqual(len(res["met_conditions"]), 10)
        self.assertGreater(res["indicators"]["adx"], 22.0)
        self.assertGreater(res["indicators"]["ema50"], res["indicators"]["ema200"])

    def test_02_downtrend_pullback_generates_sell_signal(self):
        strat = TrendFollowingProStrategy()
        candles = _make_downtrend_pullback_series(300, tf=300)
        res = strat.evaluate_payload(candles, symbol="GBPUSD", timeframe_sec=300)
        self.assertTrue(res["data_valid"])
        self.assertEqual(res["trend_state"], "DOWNTREND")
        self.assertEqual(res["htf_trend_state"], "DOWNTREND")
        self.assertEqual(res["decision"], "SELL", f"Expected SELL, got {res}")
        self.assertEqual(res["signal"], "DOWN")
        self.assertEqual(len(res["unmet_conditions"]), 0)
        self.assertEqual(len(res["met_conditions"]), 10)
        self.assertGreater(res["indicators"]["minus_di"], res["indicators"]["plus_di"])

    def test_03_sideways_chop_returns_wait(self):
        strat = TrendFollowingProStrategy()
        candles = _make_sideways_chop_series(260, tf=300)
        res = strat.evaluate_payload(candles, symbol="EURUSD", timeframe_sec=300)
        self.assertTrue(res["data_valid"])
        self.assertEqual(res["decision"], "WAIT")
        self.assertEqual(res["signal"], "WAIT")
        self.assertEqual(res["trend_state"], "SIDEWAYS")

    def test_04_never_emits_counter_trend_signal(self):
        strat = TrendFollowingProStrategy()
        # Start with full downtrend series, make last candle huge bullish candle (still EMA50 < EMA200)
        candles = _make_downtrend_pullback_series(300, tf=300)
        candles[-1]["close"] = round(candles[-1]["open"] + 0.0012, 5)
        candles[-1]["high"] = round(candles[-1]["close"] + 0.0001, 5)
        res = strat.evaluate_payload(candles, symbol="EURUSD", timeframe_sec=300)
        self.assertNotEqual(res["decision"], "BUY")
        self.assertEqual(res["decision"], "WAIT")

    def test_05_htf_conflict_blocks_trade(self):
        strat = TrendFollowingProStrategy()
        entry_up = _make_uptrend_pullback_series(300, tf=300)
        # Explicit HTF bars in DOWNTREND aligned prior to last entry close
        htf_down = _make_downtrend_pullback_series(90, tf=900)
        # Shift timestamps so they precede entry close
        last_entry_end = entry_up[-1]["timestamp"] + 300
        start_htf = last_entry_end - 90 * 900
        for idx, b in enumerate(htf_down):
            b["timestamp"] = start_htf + idx * 900
        res = strat.evaluate_payload(
            entry_up,
            symbol="EURUSD",
            timeframe_sec=300,
            htf_candles_raw=htf_down,
            htf_timeframe_sec=900,
        )
        self.assertEqual(res["decision"], "WAIT")
        self.assertEqual(res["htf_trend_state"], "DOWNTREND")
        self.assertIn("HTF_ALIGNMENT_REJECTED", res.get("filter_blocks", []))

    def test_06_zero_lookahead_htf_synthesis(self):
        self.assertEqual(select_higher_timeframe(300), 900)
        self.assertEqual(select_higher_timeframe(900), 3600)
        self.assertEqual(select_higher_timeframe(3600), 14400)

        # Build 7 bars of 5m starting exactly on a 15m boundary:
        # bars 0,1,2 -> completed bucket 0
        # bars 3,4,5 -> completed bucket 1
        # bar 6 -> incomplete bucket 2 -> MUST BE EXCLUDED
        base_ts = 1_700_000_100  # multiple of 900? 1700000100 % 900 == 0
        bars = [
            CandleBar(timestamp=base_ts + i * 300, open=1.1, high=1.11, low=1.09, close=1.105)
            for i in range(7)
        ]
        htf, htf_sec = synthesize_htf_candles(bars, entry_tf_sec=300, htf_sec=900)
        self.assertEqual(htf_sec, 900)
        self.assertEqual(len(htf), 2)
        self.assertEqual(htf[-1].timestamp, base_ts + 900)

    def test_07_validation_rejects_unclosed_insufficient_duplicate_frozen_stale(self):
        strat = TrendFollowingProStrategy()
        candles = _make_uptrend_pullback_series(260, tf=300)

        # Unclosed last bar
        bad_unclosed = [dict(c) for c in candles]
        bad_unclosed[-1]["is_closed"] = False
        res_unclosed = strat.evaluate_payload(bad_unclosed, timeframe_sec=300)
        self.assertFalse(res_unclosed["data_valid"])
        self.assertEqual(res_unclosed["decision"], "WAIT")
        self.assertTrue(any("UNCLOSED_CANDLE_DETECTED" in e for e in res_unclosed["unmet_conditions"]))

        # Insufficient (< 210)
        res_short = strat.evaluate_payload(candles[:150], timeframe_sec=300)
        self.assertFalse(res_short["data_valid"])
        self.assertTrue(any("INSUFFICIENT_CLOSED_CANDLES" in e for e in res_short["unmet_conditions"]))

        # Duplicate timestamp
        bad_dup = [dict(c) for c in candles]
        bad_dup[-1]["timestamp"] = bad_dup[-2]["timestamp"]
        res_dup = strat.evaluate_payload(bad_dup, timeframe_sec=300)
        self.assertFalse(res_dup["data_valid"])
        self.assertTrue(any("DUPLICATE_CANDLE_TIMESTAMP" in e for e in res_dup["unmet_conditions"]))

        # Frozen feed
        bad_frozen = [dict(c) for c in candles]
        for k in range(-10, 0):
            bad_frozen[k]["close"] = 1.12000
            bad_frozen[k]["open"] = 1.12000
            bad_frozen[k]["high"] = 1.12010
            bad_frozen[k]["low"] = 1.11990
        res_frozen = strat.evaluate_payload(bad_frozen, timeframe_sec=300)
        self.assertFalse(res_frozen["data_valid"])
        self.assertTrue(any("FROZEN_PRICE_FEED" in e for e in res_frozen["unmet_conditions"]))

        # Stale check when now_timestamp is way ahead
        res_stale = strat.evaluate_payload(
            candles,
            timeframe_sec=300,
            check_freshness=True,
            now_timestamp=candles[-1]["timestamp"] + 10_000,
        )
        self.assertFalse(res_stale["data_valid"])
        self.assertTrue(any("STALE_MARKET_DATA" in e for e in res_stale["unmet_conditions"]))

    def test_08_duplicate_signal_suppression_same_candle(self):
        strat = TrendFollowingProStrategy()
        candles = _make_uptrend_pullback_series(300, tf=300)
        first = strat.evaluate_payload(candles, symbol="EURUSD", timeframe_sec=300, suppress_duplicates=True)
        self.assertEqual(first["decision"], "BUY")
        second = strat.evaluate_payload(candles, symbol="EURUSD", timeframe_sec=300, suppress_duplicates=True)
        self.assertEqual(second["decision"], "WAIT")
        self.assertTrue(second["duplicate_suppressed"])

    def test_09_volatility_spike_and_overextension_filtered(self):
        strat = TrendFollowingProStrategy()
        candles = _make_uptrend_pullback_series(300, tf=300)
        # Inject abnormal volatility spike on final closed candle
        candles[-1]["high"] = round(candles[-1]["open"] + 0.0200, 5)
        candles[-1]["close"] = round(candles[-1]["open"] + 0.0150, 5)
        res = strat.evaluate_payload(candles, symbol="EURUSD", timeframe_sec=300)
        self.assertEqual(res["decision"], "WAIT")
        self.assertIn("C10_VOLATILITY_NO_SPIKE", res.get("filter_blocks", []))

    def test_10_worker_rpc_and_backtest(self):
        ping = handle_request({"id": "1", "command": "ping"})
        self.assertTrue(ping["ok"])

        candles = _make_uptrend_pullback_series(320, tf=300)
        bt = run_trend_backtest(candles, symbol="EURUSD", timeframe_sec=300, stake=10.0, payout_ratio=0.88)
        self.assertEqual(bt["strategyId"], "trend_following_pro")
        self.assertGreater(bt["evaluatedCandles"], 50)
        self.assertIn("spot_atr_1_5r_summary", bt)

        rpc_analyze = handle_request({
            "id": "2",
            "command": "analyze",
            "payload": {"candles": candles, "symbol": "EURUSD", "timeframe": 300},
        })
        self.assertTrue(rpc_analyze["ok"])
        self.assertEqual(rpc_analyze["result"]["decision"], "BUY")


if __name__ == "__main__":
    unittest.main(verbosity=2)
