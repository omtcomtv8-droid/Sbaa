#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
worker.py - خادم Python المستمر (JSON-Line RPC Worker) لاستراتيجية TREND FOLLOWING PRO
========================================================================================
يعمل كعملية خلفية دائمة يتواصل معها محرك Node.js عبر stdin/stdout بدون تأخير بدء التشغيل،
ويدعم أيضاً التشغيل لمرة واحدة (--oneshot) أو فحص الحالة.
"""

import json
import os
import sys
import time
import traceback
from typing import Any, Dict

# Ensure /python is on sys.path whether invoked via `-m` or direct script path
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PYTHON_ROOT = os.path.dirname(SCRIPT_DIR)
if PYTHON_ROOT not in sys.path:
    sys.path.insert(0, PYTHON_ROOT)

from trend_following_pro.trend_following import TrendFollowingProStrategy  # noqa: E402
from trend_following_pro.trend_backtesting import run_trend_backtest  # noqa: E402


STRATEGY = TrendFollowingProStrategy()
STARTED_AT = int(time.time())


def handle_request(req: Dict[str, Any]) -> Dict[str, Any]:
    req_id = req.get("id")
    cmd = str(req.get("command") or "").strip().lower()
    payload = req.get("payload") if isinstance(req.get("payload"), dict) else req

    try:
        if cmd == "ping":
            return {
                "id": req_id,
                "ok": True,
                "pid": os.getpid(),
                "started_at": STARTED_AT,
                "python_version": sys.version.split()[0],
            }

        if cmd == "status":
            return {
                "id": req_id,
                "ok": True,
                "pid": os.getpid(),
                "started_at": STARTED_AT,
                "engine": "python",
                "metadata": STRATEGY.get_metadata(),
            }

        if cmd == "analyze":
            candles = payload.get("candles") or []
            symbol = str(payload.get("symbol") or "EURUSD")
            timeframe = int(payload.get("timeframe") or 300)
            htf_candles = payload.get("htf_candles")
            htf_tf = payload.get("htf_timeframe")
            check_freshness = bool(payload.get("check_freshness", False))
            strip_unclosed = bool(payload.get("strip_trailing_unclosed", False))
            suppress_dup = bool(payload.get("suppress_duplicates", False))

            result = STRATEGY.evaluate_payload(
                candles_raw=candles,
                symbol=symbol,
                timeframe_sec=timeframe,
                htf_candles_raw=htf_candles,
                htf_timeframe_sec=int(htf_tf) if htf_tf else None,
                check_freshness=check_freshness,
                strip_trailing_unclosed=strip_unclosed,
                suppress_duplicates=suppress_dup,
            )
            return {
                "id": req_id,
                "ok": True,
                "result": result,
            }

        if cmd == "backtest":
            candles = payload.get("candles") or []
            symbol = str(payload.get("symbol") or payload.get("asset") or "EURUSD")
            timeframe = int(payload.get("timeframe") or 300)
            stake = float(payload.get("stake") or 10.0)
            payout = float(payload.get("payoutRatio") or payload.get("payout") or 0.88)
            initial_balance = float(payload.get("initial_balance") or 1000.0)
            htf_candles = payload.get("htf_candles")
            htf_tf = payload.get("htf_timeframe")

            report = run_trend_backtest(
                candles_raw=candles,
                symbol=symbol,
                timeframe_sec=timeframe,
                stake=stake,
                payout_ratio=payout,
                initial_balance=initial_balance,
                htf_candles_raw=htf_candles,
                htf_timeframe_sec=int(htf_tf) if htf_tf else None,
            )
            return {
                "id": req_id,
                "ok": True,
                "report": report,
            }

        return {
            "id": req_id,
            "ok": False,
            "error": f"Unknown command: {cmd}",
        }
    except Exception as exc:
        return {
            "id": req_id,
            "ok": False,
            "error": str(exc),
            "traceback": traceback.format_exc(),
        }


def main() -> None:
    if len(sys.argv) > 1 and sys.argv[1] == "--oneshot":
        raw = sys.stdin.read().strip()
        if not raw:
            print(json.dumps({"ok": False, "error": "Empty stdin"}))
            return
        req = json.loads(raw)
        print(json.dumps(handle_request(req), ensure_ascii=False), flush=True)
        return

    # Persistent line-delimited JSON RPC loop
    while True:
        line = sys.stdin.readline()
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            resp = handle_request(req)
        except Exception as exc:
            resp = {"id": None, "ok": False, "error": f"Invalid JSON request: {exc}"}
        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
