import asyncio
import unittest

from python.bookmap_engine.book_processor import (
    OrderBookProcessor,
    sanitize_and_sort_candles,
    sanitize_and_sort_trades,
    validate_price,
)
from python.bookmap_engine.capabilities import inspect_python_capabilities
from python.bookmap_engine.orderflow_analytics import (
    analyze_pair_snapshot,
    compute_delta_and_cvd,
    compute_footprint_bars,
    compute_volume_profile,
    compute_vwap,
)
from python.bookmap_engine.ws_fx_feed import AsyncForexWebSocketClient, probe_kraken_fx_ws


class TestBookmapEngine(unittest.TestCase):
    def test_1_websocket_framing_and_live_fx_probe(self):
        accept = AsyncForexWebSocketClient.compute_accept_key("dGhlIHNhbXBsZSBub25jZQ==")
        self.assertEqual(accept, "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")
        frame = AsyncForexWebSocketClient.build_client_frame("hello", mask_key=b"\x01\x02\x03\x04")
        self.assertEqual(frame[0], 0x81)
        self.assertEqual(frame[1], 0x85)

        probe_res = asyncio.run(probe_kraken_fx_ws("EUR/USD", timeout=6.0))
        self.assertTrue(probe_res.get("connected"), f"Live Kraken WS probe failed: {probe_res}")
        self.assertGreaterEqual(probe_res.get("messagesCount", 0), 1)

    def test_2_price_validity_and_invalid_filtering(self):
        self.assertIsNone(validate_price(-1.08))
        self.assertIsNone(validate_price(0))
        self.assertIsNone(validate_price("nan"))
        self.assertEqual(validate_price("1.08250"), 1.0825)

        cleaned = sanitize_and_sort_trades([
            {"tradeId": "bad1", "ts": 1700000000000, "price": -5, "qty": 10, "side": "buy"},
            {"tradeId": "bad2", "ts": 1700000001000, "price": 1.082, "qty": 0, "side": "buy"},
            {"tradeId": "good1", "ts": 1700000002000, "price": 1.0821, "qty": 25.0, "side": "buy"},
        ])
        self.assertEqual(len(cleaned["trades"]), 1)
        self.assertEqual(cleaned["invalidRemoved"], 2)

    def test_3_chronological_ordering(self):
        cleaned = sanitize_and_sort_trades([
            {"tradeId": "t3", "ts": 1700000030000, "price": 1.0823, "qty": 10, "side": "buy"},
            {"tradeId": "t1", "ts": 1700000010000, "price": 1.0820, "qty": 10, "side": "sell"},
            {"tradeId": "t2", "ts": 1700000020000, "price": 1.0822, "qty": 10, "side": "buy"},
        ])
        self.assertEqual([t["tradeId"] for t in cleaned["trades"]], ["t1", "t2", "t3"])
        self.assertGreaterEqual(cleaned["outOfOrderReordered"], 1)

    def test_4_order_book_updates_and_pulled_liquidity(self):
        ob = OrderBookProcessor("EURUSD")
        ob.mark_connected()
        snap_res = ob.apply_l2_snapshot(
            bids=[(1.0820, 100.0), (1.0819, 500.0)],
            asks=[(1.0821, 120.0), (1.0822, 400.0)],
            timestamp_ms=1700000000000,
            event_key="k1",
        )
        self.assertTrue(snap_res["accepted"])

        # Out-of-order delta must be rejected
        stale_delta = ob.apply_l2_delta(bids=[(1.0819, 10.0)], asks=[], timestamp_ms=1699999999000)
        self.assertFalse(stale_delta["accepted"])
        self.assertEqual(stale_delta["reason"], "OUT_OF_ORDER")

        # Cancel resting bid without executed trades at 1.0819 -> detected as pulled liquidity
        upd = ob.apply_l2_delta(
            bids=[(1.0819, 10.0)],
            asks=[],
            timestamp_ms=1700000002000,
            executed_trades_since_last=[],
            event_key="k2",
        )
        self.assertTrue(upd["accepted"])
        self.assertEqual(len(upd["pulledEvents"]), 1)
        self.assertEqual(upd["pulledEvents"][0]["side"], "BID")

    def test_5_disconnect_handling_clears_stale_book(self):
        ob = OrderBookProcessor("EURUSD")
        ob.mark_connected()
        ob.apply_l2_snapshot([(1.0820, 50)], [(1.0821, 50)], 1700000000000)
        ob.mark_disconnected(clear_stale_book=True)
        self.assertFalse(ob.connected)
        self.assertEqual(ob.disconnect_count, 1)
        depth = ob.get_sorted_depth()
        self.assertEqual(len(depth["bids"]), 0)
        self.assertEqual(len(depth["asks"]), 0)

    def test_6_duplicate_prevention(self):
        cleaned = sanitize_and_sort_trades([
            {"tradeId": "dup-1", "ts": 1700000010000, "price": 1.0820, "qty": 10, "side": "buy"},
            {"tradeId": "dup-1", "ts": 1700000010000, "price": 1.0820, "qty": 10, "side": "buy"},
        ])
        self.assertEqual(len(cleaned["trades"]), 1)
        self.assertEqual(cleaned["duplicatesRemoved"], 1)

    def test_7_volume_profile_poc_and_value_area(self):
        trades = [
            {"ts": 1700000001000, "price": 1.0810, "qty": 10.0, "side": "sell"},
            {"ts": 1700000002000, "price": 1.0820, "qty": 150.0, "side": "buy"},
            {"ts": 1700000003000, "price": 1.0820, "qty": 120.0, "side": "buy"},
            {"ts": 1700000004000, "price": 1.0830, "qty": 20.0, "side": "sell"},
            {"ts": 1700000005000, "price": 1.0840, "qty": 15.0, "side": "buy"},
        ]
        vp = compute_volume_profile(trades=trades, candles=[], digits=5, num_bins=12)
        self.assertTrue(vp["available"])
        self.assertEqual(vp["volumeBasis"], "EXECUTED_TRADE_VOLUME")
        self.assertAlmostEqual(vp["poc"], 1.0820, delta=0.0004)
        self.assertGreaterEqual(vp["vah"], vp["poc"])
        self.assertLessEqual(vp["val"], vp["poc"])

    def test_8_delta_and_cvd_math(self):
        trades = [
            {"ts": 1700000001000, "price": 1.0820, "qty": 40.0, "side": "buy"},
            {"ts": 1700000006000, "price": 1.0821, "qty": 15.0, "side": "sell"},
            {"ts": 1700000011000, "price": 1.0822, "qty": 25.0, "side": "buy"},
        ]
        dc = compute_delta_and_cvd(trades)
        self.assertTrue(dc["available"])
        self.assertAlmostEqual(dc["buyVolume"], 65.0)
        self.assertAlmostEqual(dc["sellVolume"], 15.0)
        self.assertAlmostEqual(dc["currentDelta"], 50.0)
        self.assertAlmostEqual(dc["currentCvd"], 50.0)

    def test_9_missing_level2_gating_and_otc_rejection(self):
        otc_res = analyze_pair_snapshot({"symbol": "EURUSD_otc", "isOtc": True})
        self.assertFalse(otc_res["success"])

        ohlc_only = analyze_pair_snapshot({
            "symbol": "NZDJPY",
            "isOtc": False,
            "providerLabel": "Yahoo FX Spot",
            "connectionStatus": "CONNECTED",
            "candles": [
                {"time": 1700000000 + i * 60, "open": 90.1, "high": 90.2, "low": 90.0, "close": 90.15, "volume": 10}
                for i in range(20)
            ],
            "bids": [],
            "asks": [],
            "trades": [],
        })
        self.assertTrue(ohlc_only["success"])
        caps = ohlc_only["capabilities"]
        self.assertFalse(caps["hasL2Depth"])
        self.assertEqual(caps["level2Status"], "LEVEL 2 NOT AVAILABLE")
        self.assertFalse(caps["hasExecutedTrades"])
        self.assertNotIn("Heatmap", caps["enabledTabs"])
        self.assertNotIn("Footprint", caps["enabledTabs"])
        self.assertNotIn("Delta", caps["enabledTabs"])
        self.assertNotIn("Time & Sales", caps["enabledTabs"])
        self.assertIn("Volume Profile", caps["enabledTabs"])
        self.assertFalse(ohlc_only["autoTraderSignal"]["eligible"])
        self.assertEqual(ohlc_only["autoTraderSignal"]["signal"], "WAIT")

        rt = inspect_python_capabilities()
        self.assertIn("asyncio", rt["libraries"])
        self.assertTrue(rt["libraries"]["asyncio"]["available"])

    def test_10_zero_volume_ohlc_rejects_fake_volume_profile_and_vwap(self):
        raw_candles = [
            {"time": 1700000000 + i * 60, "open": 1.081, "high": 1.083, "low": 1.080, "close": 1.082, "volume": 0}
            for i in range(20)
        ]
        cleaned = sanitize_and_sort_candles(raw_candles)["candles"]
        self.assertEqual(sum(c["volume"] for c in cleaned), 0.0)
        self.assertFalse(cleaned[0]["hasRealVolume"])

        vp = compute_volume_profile(trades=[], candles=cleaned, digits=5)
        self.assertFalse(vp["available"])
        self.assertEqual(vp["volumeBasis"], "NO_REAL_VOLUME")

        vw = compute_vwap(trades=[], candles=cleaned, digits=5)
        self.assertFalse(vw["available"])
        self.assertEqual(vw["volumeBasis"], "NO_REAL_VOLUME")

        res = analyze_pair_snapshot({
            "symbol": "AUDCAD",
            "isOtc": False,
            "providerLabel": "Yahoo Finance FX Spot (AUDCAD=X)",
            "connectionStatus": "CONNECTED",
            "candles": raw_candles,
            "bids": [],
            "asks": [],
            "trades": [],
        })
        self.assertEqual(res["level2Status"], "LEVEL 2 NOT AVAILABLE")
        self.assertNotIn("Volume Profile", res["capabilities"]["enabledTabs"])
        self.assertNotIn("VWAP", res["capabilities"]["enabledTabs"])
        self.assertNotIn("POC", res["capabilities"]["enabledTabs"])
        self.assertIn("DOM / TPO", res["capabilities"]["enabledTabs"])
        self.assertEqual(res["autoAnalysisBot"]["status"], "DATA CONNECTED")
        self.assertEqual(res["autoAnalysisBot"]["decision"], "REJECT")

    def test_11_footprint_imbalance_tradecount_and_timestamp(self):
        trades = [
            {"tradeId": "1", "ts": 1700000001000, "price": 1.0820, "qty": 60.0, "side": "buy"},
            {"tradeId": "2", "ts": 1700000002000, "price": 1.0820, "qty": 20.0, "side": "sell"},
            {"tradeId": "3", "ts": 1700000003000, "price": 1.0822, "qty": 40.0, "side": "buy"},
            {"tradeId": "4", "ts": 1700000004000, "price": 1.0822, "qty": 10.0, "side": "buy"},
            {"tradeId": "5", "ts": 1700000005000, "price": 1.0818, "qty": 30.0, "side": "sell"},
        ]
        fp = compute_footprint_bars(trades, timeframe_sec=60, digits=5)
        self.assertTrue(fp["available"])
        bar = fp["bars"][0]
        self.assertEqual(bar["tradeCount"], 5)
        self.assertEqual(bar["executionTimestamp"], 1700000005000)
        self.assertAlmostEqual(bar["askExecutedVolume"], 110.0)
        self.assertAlmostEqual(bar["bidExecutedVolume"], 50.0)
        self.assertAlmostEqual(bar["delta"], 60.0)
        self.assertAlmostEqual(bar["imbalancePct"], round((110.0 - 50.0) / 160.0 * 100.0, 2))

    def test_12_crossed_book_rejection(self):
        ob = OrderBookProcessor("EURUSD")
        ob.mark_connected()
        bad = ob.apply_l2_snapshot(
            bids=[(1.0850, 100.0)],
            asks=[(1.0840, 100.0)],
            timestamp_ms=1700000000000,
        )
        self.assertFalse(bad["accepted"])
        self.assertEqual(bad["reason"], "CROSSED_BOOK")

    def test_13_disconnect_and_stale_halt_auto_analysis_bot(self):
        disc = analyze_pair_snapshot({
            "symbol": "EURUSD",
            "connectionStatus": "DISCONNECTED",
            "isStale": False,
            "candles": [],
            "bids": [{"price": 1.0820, "size": 100}],
            "asks": [{"price": 1.0821, "size": 100}],
            "trades": [],
        })
        self.assertTrue(disc["integrity"]["haltAnalysis"])
        self.assertEqual(disc["autoAnalysisBot"]["status"], "CONNECTION LOST")
        self.assertFalse(disc["autoAnalysisBot"]["running"])
        self.assertEqual(disc["capabilities"]["enabledTabs"], [])

        stale = analyze_pair_snapshot({
            "symbol": "EURUSD",
            "connectionStatus": "DEGRADED",
            "isStale": True,
            "freshnessSeconds": 500,
            "candles": [],
            "bids": [{"price": 1.0820, "size": 100}],
            "asks": [{"price": 1.0821, "size": 100}],
            "trades": [],
        })
        self.assertTrue(stale["integrity"]["haltAnalysis"])
        self.assertEqual(stale["autoAnalysisBot"]["status"], "DATA STALE")
        self.assertFalse(stale["autoAnalysisBot"]["running"])

    def test_14_zero_future_data_leakage_in_prefix_evaluation(self):
        prefix_trades = [
            {"tradeId": "p1", "ts": 1700000001000, "price": 1.0820, "qty": 100.0, "side": "buy"},
            {"tradeId": "p2", "ts": 1700000002000, "price": 1.0821, "qty": 80.0, "side": "buy"},
            {"tradeId": "p3", "ts": 1700000003000, "price": 1.0822, "qty": 60.0, "side": "buy"},
            {"tradeId": "p4", "ts": 1700000004000, "price": 1.0823, "qty": 40.0, "side": "buy"},
            {"tradeId": "p5", "ts": 1700000005000, "price": 1.0824, "qty": 20.0, "side": "buy"},
        ]
        future_trades = prefix_trades + [
            {"tradeId": "f1", "ts": 1700000090000, "price": 1.0950, "qty": 5000.0, "side": "sell"},
        ]
        res_prefix = compute_delta_and_cvd(prefix_trades)
        res_with_future = compute_delta_and_cvd(future_trades[:5])
        self.assertEqual(res_prefix["currentDelta"], res_with_future["currentDelta"])
        self.assertEqual(res_prefix["currentCvd"], res_with_future["currentCvd"])
        self.assertNotAlmostEqual(res_prefix["currentDelta"], compute_delta_and_cvd(future_trades)["currentDelta"])


if __name__ == "__main__":
    unittest.main()
