from __future__ import annotations

import importlib
import importlib.metadata
import sys
from typing import Any, Dict, List


ALL_BOOKMAP_TABS: List[str] = [
    "Heatmap",
    "Candles",
    "Footprint",
    "Bubbles",
    "Liquidity Zones",
    "VWAP",
    "POC",
    "Volume Profile",
    "DOM / TPO",
    "Bid & Ask",
    "Delta",
    "CVD",
    "Time & Sales",
]


def _probe_module(mod_name: str, pkg_name: str | None = None) -> Dict[str, Any]:
    pkg = pkg_name or mod_name
    try:
        mod = importlib.import_module(mod_name)
        version = getattr(mod, "__version__", None)
        if not version:
            try:
                version = importlib.metadata.version(pkg)
            except Exception:
                version = "stdlib" if mod_name == "asyncio" else "installed"
        return {"available": True, "version": str(version), "reason": None}
    except Exception as exc:
        return {"available": False, "version": None, "reason": str(exc)}


def inspect_python_capabilities() -> Dict[str, Any]:
    """Accurately inspect installed Python libraries for data & WebSocket processing."""
    asyncio_info = _probe_module("asyncio")
    numpy_info = _probe_module("numpy")
    pandas_info = _probe_module("pandas")
    websockets_info = _probe_module("websockets")
    scipy_info = _probe_module("scipy")
    pandas_ta_info = _probe_module("pandas_ta")
    talib_info = _probe_module("talib", "TA-Lib")
    pytest_info = _probe_module("pytest")

    mode = (
        "NUMPY_PANDAS_ACCELERATED"
        if numpy_info["available"] and pandas_info["available"]
        else "PURE_PYTHON_STDLIB"
    )

    return {
        "pythonVersion": sys.version.split()[0],
        "engineMode": mode,
        "libraries": {
            "asyncio": asyncio_info,
            "numpy": numpy_info,
            "pandas": pandas_info,
            "websockets": websockets_info,
            "scipy": scipy_info,
            "pandas_ta": pandas_ta_info,
            "talib": talib_info,
            "pytest": pytest_info,
        },
        "websocketTransport": (
            "websockets" if websockets_info["available"] else "asyncio_tls_rfc6455_fallback"
        ),
    }


def assess_feed_capabilities(
    *,
    has_l1: bool,
    has_bbo: bool,
    has_l2_depth: bool,
    book_synced: bool = True,
    has_executed_trades: bool,
    has_ohlc: bool,
    has_real_volume_ohlc: bool = False,
    ohlc_count: int = 0,
    real_vol_ohlc_count: int = 0,
    trades_count: int = 0,
    depth_levels_count: int = 0,
) -> Dict[str, Any]:
    """
    Strictly compute which Bookmap tabs are genuinely supported by the active data feed.
    Never claims Heatmap L2, Footprint, Volume Profile, VWAP, POC, or L2 DOM without genuine data.
    Zero-volume OHLC (e.g., Yahoo FX =X) NEVER unlocks Volume Profile, VWAP, or POC.
    """
    l2_ok = bool(has_l2_depth and depth_levels_count > 0 and book_synced)
    exec_ok = bool(has_executed_trades and trades_count >= 5)
    exec_min_ok = bool(has_executed_trades and trades_count >= 3)
    real_vol_ok = bool(exec_ok or (has_real_volume_ohlc and real_vol_ohlc_count >= 5))

    tab_support: Dict[str, Dict[str, Any]] = {
        "Heatmap": {
            "supported": l2_ok,
            "requires": "Level 2 Order Book Depth + Checksum Sync",
            "reason": (
                "Active synced Level 2 order book depth snapshots available"
                if l2_ok
                else "LEVEL 2 NOT AVAILABLE — Active provider does not expose verified Level 2 order book depth"
            ),
        },
        "Candles": {
            "supported": bool(has_ohlc and ohlc_count >= 1),
            "requires": "Real-time OHLC Candlesticks per Pair",
            "reason": (
                f"Live 1s-updated candlesticks ({ohlc_count} bars) from verified market feed"
                if (has_ohlc and ohlc_count >= 1)
                else "Insufficient OHLC bars for candlestick chart"
            ),
        },
        "Footprint": {
            "supported": exec_ok,
            "requires": "Executed Trade Tape (Time & Sales with aggressor side)",
            "reason": (
                "Real executed buy/sell trade prints available"
                if exec_ok
                else "Hidden: Executed trade volume & aggressor side not supplied by current feed"
            ),
        },
        "Bubbles": {
            "supported": exec_min_ok,
            "requires": "Executed Trade Size & Timestamp",
            "reason": (
                "Executed trade print sizes mapped to timeline"
                if exec_min_ok
                else "Hidden: Requires real executed trade sizes"
            ),
        },
        "Liquidity Zones": {
            "supported": l2_ok,
            "requires": "Verified Level 2 Resting Liquidity Book",
            "reason": (
                "Resting L2 liquidity walls + persistent/pulled order clusters"
                if l2_ok
                else "LEVEL 2 NOT AVAILABLE — L2 liquidity clusters require verified depth of book"
            ),
        },
        "VWAP": {
            "supported": bool(exec_min_ok or (has_real_volume_ohlc and real_vol_ohlc_count >= 5)),
            "requires": "Executed Trades or Real Non-Zero Volume OHLC",
            "reason": (
                "Trade-weighted VWAP (executed volume)"
                if exec_min_ok
                else "Real-volume OHLC weighted VWAP"
                if (has_real_volume_ohlc and real_vol_ohlc_count >= 5)
                else "Hidden: Provider reports zero/unavailable volume (no fake volume permitted)"
            ),
        },
        "POC": {
            "supported": real_vol_ok,
            "requires": "Executed Volume or Real Non-Zero Volume OHLC",
            "reason": (
                "Point of Control computed strictly from verified non-zero volume distribution"
                if real_vol_ok
                else "Hidden: No real trade volume supplied by active provider"
            ),
        },
        "Volume Profile": {
            "supported": real_vol_ok,
            "requires": "Executed Volume or Real Non-Zero Volume OHLC",
            "reason": (
                "Executed volume profile + VAH/VAL (70%)"
                if exec_ok
                else "Real-volume OHLC distribution profile"
                if (has_real_volume_ohlc and real_vol_ohlc_count >= 5)
                else "Hidden: Provider reports volume=0 — Volume Profile cannot be synthesized from price ticks"
            ),
        },
        "DOM / TPO": {
            "supported": bool(l2_ok or (has_ohlc and ohlc_count >= 10)),
            "requires": "Level 2 DOM and/or TPO Time-Price Profile",
            "reason": (
                "Full L2 Depth of Market + TPO Market Profile"
                if l2_ok
                else "TPO Time-Price Market Profile only (L2 DOM: LEVEL 2 NOT AVAILABLE)"
                if (has_ohlc and ohlc_count >= 10)
                else "Insufficient data for DOM / TPO"
            ),
        },
        "Bid & Ask": {
            "supported": bool(l2_ok or has_bbo),
            "requires": "Real BBO or L2 Bid/Ask Quotes",
            "reason": (
                "Live institutional Bid/Ask spread & top-of-book depth"
                if (l2_ok or has_bbo)
                else "Hidden: Active feed supplies OHLC/last ticks without Bid/Ask quotes"
            ),
        },
        "Delta": {
            "supported": exec_min_ok,
            "requires": "Executed Buy vs Sell Aggressor Volume",
            "reason": (
                "Executed buyer-initiated vs seller-initiated Delta"
                if exec_min_ok
                else "Hidden: Requires executed trade aggressor side"
            ),
        },
        "CVD": {
            "supported": exec_min_ok,
            "requires": "Chronological Executed Trades",
            "reason": (
                "Cumulative Volume Delta from verified Time & Sales"
                if exec_min_ok
                else "Hidden: Requires executed trade tape"
            ),
        },
        "Time & Sales": {
            "supported": bool(has_executed_trades and trades_count >= 1),
            "requires": "Executed Trade Stream",
            "reason": (
                "Real executed trade prints from venue tape"
                if (has_executed_trades and trades_count >= 1)
                else "Hidden: Venue does not publish executed trade tape"
            ),
        },
    }

    enabled_tabs = [tab for tab in ALL_BOOKMAP_TABS if tab_support[tab]["supported"]]
    hidden_tabs = [tab for tab in ALL_BOOKMAP_TABS if not tab_support[tab]["supported"]]

    return {
        "hasL1": bool(has_l1),
        "hasBBO": bool(has_bbo),
        "hasL2Depth": l2_ok,
        "level2Status": "AVAILABLE" if l2_ok else "LEVEL 2 NOT AVAILABLE",
        "hasExecutedTrades": bool(has_executed_trades and trades_count > 0),
        "hasRealVolume": real_vol_ok,
        "hasOHLC": bool(has_ohlc and ohlc_count > 0),
        "hasL2Dom": l2_ok,
        "hasTPO": bool(has_ohlc and ohlc_count >= 10),
        "enabledTabs": enabled_tabs,
        "hiddenTabs": hidden_tabs,
        "tabSupport": tab_support,
    }
