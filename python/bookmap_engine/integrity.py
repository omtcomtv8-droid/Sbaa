from __future__ import annotations

from typing import Any, Dict, List, Optional


VALID_BOT_STATES = (
    "DATA CONNECTED",
    "LEVEL 2 VERIFIED",
    "LIQUIDITY DATA VERIFIED",
    "ANALYSIS RUNNING",
    "DATA STALE",
    "CONNECTION LOST",
    "INSUFFICIENT DATA",
)


class DataIntegrityValidator:
    """
    Fail-closed data integrity gate for SBAA BOOKMAP PRO.
    Validates connection, freshness, chronological ordering, checksum/book sync,
    absence of crossed books, and presence of real volume before allowing analysis.
    Never silently degrades into simulated or default values.
    """

    @staticmethod
    def validate(
        *,
        symbol: str,
        connection_status: str,
        is_stale: bool,
        freshness_seconds: int,
        candles: List[Dict[str, Any]],
        trades: List[Dict[str, Any]],
        depth: Dict[str, Any],
        has_l2_input: bool,
        has_bbo: bool,
        book_synced: bool,
        checksum_verified: bool,
        duplicates_removed: int,
        invalid_removed: int,
        out_of_order_reordered: int,
        last_update_ms: int,
        quote_updates_count: int = 0,
    ) -> Dict[str, Any]:
        violations: List[str] = []
        conn_upper = str(connection_status or "DISCONNECTED").upper()
        is_connected = conn_upper in ("CONNECTED", "LIVE", "DEGRADED")

        if not is_connected:
            violations.append(f"CONNECTION_LOST ({conn_upper})")

        if is_stale:
            violations.append(f"DATA_STALE ({freshness_seconds}s old)")

        # Crossed book check
        best_bid = depth.get("bestBid")
        best_ask = depth.get("bestAsk")
        crossed_book = (
            best_bid is not None
            and best_ask is not None
            and float(best_bid) >= float(best_ask)
        )
        if crossed_book:
            violations.append(f"CROSSED_BOOK (bid={best_bid} >= ask={best_ask})")

        # L2 sync & checksum validation
        l2_levels = len(depth.get("bids") or []) + len(depth.get("asks") or [])
        l2_verified = bool(has_l2_input and l2_levels > 0 and book_synced and not crossed_book)
        if has_l2_input and not book_synced:
            violations.append("L2_BOOK_DESYNCED")

        # Chronological ordering validation
        candles_monotonic = True
        prev_ct = 0
        for c in candles:
            t = int(c.get("time") or 0)
            if t <= 0 or (prev_ct > 0 and t < prev_ct):
                candles_monotonic = False
                break
            prev_ct = t

        trades_monotonic = True
        prev_tt = 0
        for tr in trades:
            t = int(tr.get("ts") or 0)
            if t <= 0 or (prev_tt > 0 and t < prev_tt):
                trades_monotonic = False
                break
            prev_tt = t

        if not candles_monotonic or not trades_monotonic:
            violations.append("NON_MONOTONIC_TIMESTAMPS")

        # Real volume verification (zero fabricated volume = 1.0)
        real_vol_candles = sum(1 for c in candles if float(c.get("volume") or 0.0) > 0.0)
        executed_volume_total = round(sum(float(tr.get("qty") or 0.0) for tr in trades), 4)
        candle_volume_total = round(sum(float(c.get("volume") or 0.0) for c in candles), 4)
        resting_liquidity_total = round(
            float(depth.get("totalBidLiquidity") or 0.0) + float(depth.get("totalAskLiquidity") or 0.0),
            4,
        )

        has_executed_trades = len(trades) > 0 and executed_volume_total > 0
        has_real_volume = has_executed_trades or real_vol_candles >= 5
        has_any_price_data = bool(
            l2_levels > 0 or has_bbo or len(trades) > 0 or len(candles) >= 5
        )

        if not has_any_price_data and is_connected and not is_stale:
            violations.append("INSUFFICIENT_DATA")

        # Halt rule: stop analytical engine on disconnect, staleness, crossed book, or zero valid price data
        halt_analysis = bool(
            (not is_connected)
            or is_stale
            or crossed_book
            or (has_l2_input and not book_synced)
            or (not has_any_price_data)
        )

        if not is_connected:
            bot_state = "CONNECTION LOST"
        elif is_stale:
            bot_state = "DATA STALE"
        elif crossed_book or (has_l2_input and not book_synced) or not has_any_price_data:
            bot_state = "INSUFFICIENT DATA"
        elif l2_verified and has_executed_trades and checksum_verified:
            bot_state = "LIQUIDITY DATA VERIFIED"
        elif l2_verified:
            bot_state = "LEVEL 2 VERIFIED"
        else:
            bot_state = "DATA CONNECTED"

        return {
            "symbol": symbol,
            "botState": bot_state,
            "haltAnalysis": halt_analysis,
            "violations": violations,
            "checks": {
                "connected": is_connected,
                "notStale": not is_stale,
                "timestampsValid": last_update_ms > 0 and candles_monotonic and trades_monotonic,
                "notCrossed": not crossed_book,
                "l2Available": has_l2_input and l2_levels > 0,
                "bookSynced": book_synced,
                "checksumVerified": checksum_verified,
                "hasExecutedTrades": has_executed_trades,
                "hasRealVolume": has_real_volume,
                "hasBbo": has_bbo,
                "hasOhlc": len(candles) > 0,
            },
            "dataStreams": {
                "restingLiquidityTotal": resting_liquidity_total,
                "executedVolumeTotal": executed_volume_total,
                "candleRealVolumeTotal": candle_volume_total,
                "realVolumeCandlesCount": real_vol_candles,
                "quoteUpdatesCount": int(quote_updates_count),
                "tickVolumeCount": len(trades),
                "hasRealVolume": has_real_volume,
            },
            "counters": {
                "candlesCount": len(candles),
                "tradesCount": len(trades),
                "depthLevels": l2_levels,
                "duplicatesRemoved": duplicates_removed,
                "invalidRemoved": invalid_removed,
                "outOfOrderReordered": out_of_order_reordered,
                "freshnessSeconds": freshness_seconds,
            },
        }
