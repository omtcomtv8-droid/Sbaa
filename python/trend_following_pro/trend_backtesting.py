#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
trend_backtesting.py - محرك الاختبار التاريخي الحقيقي (Walk-Forward + Out-of-Sample + Regime Audit)
====================================================================================================
يجري اختبارات تاريخية حقيقية بدون أي بيانات مستقبلية (Zero Lookahead) على:
- نتائج Spot بنظام ATR Stop-Loss / Take-Profit (1.5R) مع مراعاة أسوأ سيناريو داخل الشمعة (SL قبل TP إذا تلامسا معاً)
- نتائج انتهاء الصلاحية الثابتة (1-bar و 3-bar close)
- تقسيم الحالات السوقية (UPTREND, DOWNTREND, SIDEWAYS_CHOP, REVERSAL, PULLBACK, HIGH_VOLATILITY)
- تقسيم زمني Train/Test (60% / 40%) و Walk-Forward Rolling Windows
"""

import json
import math
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Sequence

from indicator_engine import calculate_adx, calculate_atr, calculate_ema_series
from .market_data_validator import CandleBar, MarketDataValidator
from .trend_following import TrendFollowingProStrategy


YF_INTERVAL_MAP = {
    60: "1m",
    300: "5m",
    900: "15m",
    1800: "30m",
    3600: "1h",
}


def fetch_yahoo_fx_candles(
    symbol: str = "EURUSD=X",
    interval: str = "15m",
    range_str: str = "1mo",
    timeout: int = 15,
    max_retries: int = 4,
) -> List[Dict[str, Any]]:
    """
    Fetch real historical OHLC candles directly from Yahoo Finance chart API.
    Handles HTTP 429 rate-limits via exponential backoff and query1/query2 host rotation.
    Returns strictly closed historical bars (drops trailing potentially incomplete bar).
    """
    hosts = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]
    last_exc: Optional[Exception] = None
    data: Optional[Dict[str, Any]] = None

    for attempt in range(max_retries):
        host = hosts[attempt % len(hosts)]
        url = f"https://{host}/v8/finance/chart/{symbol}?interval={interval}&range={range_str}"
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
                "Accept": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as exc:
            last_exc = exc
            if exc.code == 429 and attempt < max_retries - 1:
                time.sleep(2.5 * (2 ** attempt))
                continue
            raise
        except Exception as exc:
            last_exc = exc
            if attempt < max_retries - 1:
                time.sleep(1.5 * (attempt + 1))
                continue
            raise

    if data is None:
        raise RuntimeError(f"Failed fetching Yahoo Finance data for {symbol}: {last_exc}")

    chart = (data.get("chart") or {}).get("result") or []
    if not chart:
        raise RuntimeError(f"Yahoo Finance returned empty result for {symbol} ({interval}/{range_str})")

    entry = chart[0]
    timestamps = entry.get("timestamp") or []
    quote = ((entry.get("indicators") or {}).get("quote") or [{}])[0]
    opens = quote.get("open") or []
    highs = quote.get("high") or []
    lows = quote.get("low") or []
    closes = quote.get("close") or []
    volumes = quote.get("volume") or []

    bars: List[Dict[str, Any]] = []
    for i, ts in enumerate(timestamps):
        if i >= len(opens) or i >= len(highs) or i >= len(lows) or i >= len(closes):
            continue
        o, h, l, c = opens[i], highs[i], lows[i], closes[i]
        if o is None or h is None or l is None or c is None:
            continue
        if not (math.isfinite(o) and math.isfinite(h) and math.isfinite(l) and math.isfinite(c)):
            continue
        if min(o, h, l, c) <= 0:
            continue
        vol = volumes[i] if (i < len(volumes) and volumes[i] is not None) else 1.0
        bars.append(
            {
                "timestamp": int(ts),
                "open": float(o),
                "high": float(max(h, o, c)),
                "low": float(min(l, o, c)),
                "close": float(c),
                "volume": float(vol) if vol >= 0 else 1.0,
                "is_closed": True,
            }
        )

    # Drop final bar on live Yahoo feed to guarantee strictly closed historical dataset
    if len(bars) > 1:
        bars = bars[:-1]
    return bars


def _classify_past_regime(
    candles_slice: Sequence[CandleBar],
    ema20: Optional[float],
    ema50: Optional[float],
    ema200: Optional[float],
    adx: Optional[float],
    atr_ratio: float,
    pullback_zone: str,
) -> str:
    """
    Classify market regime strictly using already-closed bars at evaluation bar i (zero lookahead).
    """
    if atr_ratio > 1.75:
        return "HIGH_VOLATILITY"
    if adx is not None and adx < 18.0:
        return "SIDEWAYS_CHOP"
    if ema50 is not None and ema200 is not None and len(candles_slice) >= 35:
        closes = [c.close for c in candles_slice]
        ema50_hist = calculate_ema_series(closes, 50)
        ema200_hist = calculate_ema_series(closes, 200)
        if len(ema50_hist) >= 10 and len(ema200_hist) >= 10:
            prev_diff = ema50_hist[-10] - ema200_hist[-10]
            curr_diff = ema50_hist[-1] - ema200_hist[-1]
            if (prev_diff > 0 and curr_diff < 0) or (prev_diff < 0 and curr_diff > 0):
                return "REVERSAL"
    if pullback_zone in ("EMA20", "EMA50") and adx is not None and adx >= 18.0:
        return "PULLBACK"
    if ema50 is not None and ema200 is not None:
        if ema50 > ema200 and candles_slice[-1].close > ema50:
            return "UPTREND"
        if ema50 < ema200 and candles_slice[-1].close < ema50:
            return "DOWNTREND"
    return "SIDEWAYS_CHOP"


def _compute_metrics_from_trades(
    trades: List[Dict[str, Any]],
    initial_balance: float = 1000.0,
) -> Dict[str, Any]:
    balance = float(initial_balance)
    peak = balance
    max_dd_usd = 0.0
    max_dd_pct = 0.0
    gross_profit = 0.0
    gross_loss = 0.0
    wins = 0
    losses = 0
    draws = 0
    curr_loss_streak = 0
    max_loss_streak = 0

    for t in trades:
        pnl = float(t["pnl"])
        balance += pnl
        if pnl > 0:
            wins += 1
            gross_profit += pnl
            curr_loss_streak = 0
        elif pnl < 0:
            losses += 1
            gross_loss += abs(pnl)
            curr_loss_streak += 1
            if curr_loss_streak > max_loss_streak:
                max_loss_streak = curr_loss_streak
        else:
            draws += 1

        if balance > peak:
            peak = balance
        dd_usd = peak - balance
        dd_pct = (dd_usd / peak * 100.0) if peak > 0 else 0.0
        if dd_usd > max_dd_usd:
            max_dd_usd = dd_usd
        if dd_pct > max_dd_pct:
            max_dd_pct = dd_pct

    total = len(trades)
    decisive = wins + losses
    win_rate = round((wins / decisive) * 100.0, 2) if decisive > 0 else 0.0
    if gross_loss > 0:
        pf = round(gross_profit / gross_loss, 2)
    elif gross_profit > 0:
        pf = 99.0
    else:
        pf = 0.0

    avg_win = round(gross_profit / wins, 2) if wins > 0 else 0.0
    avg_loss = round(gross_loss / losses, 2) if losses > 0 else 0.0

    return {
        "total_trades": total,
        "winning_trades": wins,
        "losing_trades": losses,
        "draw_trades": draws,
        "win_rate": win_rate,
        "net_profit": round(balance - initial_balance, 2),
        "profit_factor": pf,
        "max_drawdown_usd": round(max_dd_usd, 2),
        "max_drawdown_percent": round(max_dd_pct, 2),
        "max_consecutive_losses": max_loss_streak,
        "avg_win": avg_win,
        "avg_loss": avg_loss,
    }


def run_trend_backtest(
    candles_raw: Sequence[Any],
    symbol: str = "EURUSD=X",
    timeframe_sec: int = 900,
    stake: float = 10.0,
    payout_ratio: float = 0.88,
    initial_balance: float = 1000.0,
    htf_candles_raw: Optional[Sequence[Any]] = None,
    htf_timeframe_sec: Optional[int] = None,
    eval_start_index: Optional[int] = None,
    eval_end_index: Optional[int] = None,
    min_cooldown_bars: int = 2,
) -> Dict[str, Any]:
    """
    Chronological, zero-lookahead historical backtest for TREND FOLLOWING PRO.
    Evaluates:
      1. Binary fixed-horizon 1-bar & 3-bar outcomes (stake / payout_ratio)
      2. Spot ATR Stop-Loss (1.5*ATR) / Take-Profit (2.25*ATR, 1.5R) outcomes
      3. Market regime breakdown & Train/Test / Walk-Forward readiness
    """
    val = MarketDataValidator.validate_closed_candles(
        raw_candles=candles_raw,
        min_required=215,
        expected_timeframe_sec=int(timeframe_sec or 900),
        max_freshness_seconds=None,
        reject_unclosed=True,
        strip_trailing_unclosed=False,
        check_recent_gaps=False,
    )
    if not val.is_valid:
        return {
            "mode": "SINGLE",
            "strategyId": "trend_following_pro",
            "strategyName": "TREND FOLLOWING PRO – استراتيجية التداول مع الترند",
            "asset": symbol,
            "timeframe": int(timeframe_sec or 900),
            "rejected_invalid_data": True,
            "errors": val.errors,
            "totalCandles": len(candles_raw or []),
            "totalTrades": 0,
            "winningTrades": 0,
            "losingTrades": 0,
            "drawTrades": 0,
            "winRate": 0.0,
            "netProfit": 0.0,
            "profitFactor": 0.0,
            "maxDrawdownPercent": 0.0,
            "maxDrawdownUsd": 0.0,
            "maxConsecutiveLosses": 0,
            "avgWin": 0.0,
            "avgLoss": 0.0,
            "disclaimer": val.errors[0] if val.errors else "البيانات التاريخية غير كافية أو غير صالحة.",
            "trades": [],
            "spot_summary": {},
            "regime_breakdown": {},
        }

    candles = val.clean_candles
    clean_htf: Optional[List[CandleBar]] = None
    if htf_candles_raw is not None:
        htf_val = MarketDataValidator.validate_closed_candles(
            raw_candles=htf_candles_raw,
            min_required=55,
            expected_timeframe_sec=htf_timeframe_sec,
            max_freshness_seconds=None,
            reject_unclosed=True,
            strip_trailing_unclosed=False,
            check_recent_gaps=False,
        )
        if htf_val.is_valid:
            clean_htf = htf_val.clean_candles

    strategy = TrendFollowingProStrategy()
    tf = int(timeframe_sec or 900)

    # Ensure at least 210 bars history and room for HTF warmup (if 5m->15m, 55*3=165 bars < 210; if 15m->1h, 55*4=220 bars)
    default_start = 225 if len(candles) > 235 else 210
    start_idx = max(210, eval_start_index if eval_start_index is not None else default_start)
    end_idx = min(len(candles) - 4, eval_end_index if eval_end_index is not None else len(candles) - 4)

    if start_idx >= end_idx:
        return {
            "mode": "SINGLE",
            "strategyId": "trend_following_pro",
            "strategyName": strategy.name,
            "asset": symbol,
            "timeframe": tf,
            "totalCandles": len(candles),
            "totalTrades": 0,
            "winningTrades": 0,
            "losingTrades": 0,
            "drawTrades": 0,
            "winRate": 0.0,
            "netProfit": 0.0,
            "profitFactor": 0.0,
            "maxDrawdownPercent": 0.0,
            "maxDrawdownUsd": 0.0,
            "maxConsecutiveLosses": 0,
            "avgWin": 0.0,
            "avgLoss": 0.0,
            "disclaimer": "نافذة الاختبار غير كافية بعد فترة التسخين المطلوبة (210+ شمعة + الفريم الأعلى).",
            "trades": [],
            "spot_summary": {},
            "regime_breakdown": {},
        }

    binary_1bar_trades: List[Dict[str, Any]] = []
    binary_3bar_trades: List[Dict[str, Any]] = []
    spot_atr_trades: List[Dict[str, Any]] = []
    regime_stats: Dict[str, Dict[str, Any]] = {}
    signals_raw_count = 0
    buy_count = 0
    sell_count = 0
    sideways_bars = 0

    last_trade_idx = -999
    spot_open_until_idx = -1

    for i in range(start_idx, end_idx + 1):
        # Strictly pass historical prefix candles[:i+1] — zero lookahead
        hist_slice = candles[:i + 1]
        res = strategy.evaluate_payload(
            candles_raw=hist_slice,
            symbol=symbol,
            timeframe_sec=tf,
            htf_candles_raw=clean_htf,
            htf_timeframe_sec=htf_timeframe_sec,
            check_freshness=False,
            strip_trailing_unclosed=False,
            suppress_duplicates=False,
        )

        ind = res.get("indicators") or {}
        regime = _classify_past_regime(
            candles_slice=hist_slice,
            ema20=ind.get("ema20"),
            ema50=ind.get("ema50"),
            ema200=ind.get("ema200"),
            adx=ind.get("adx"),
            atr_ratio=float(ind.get("atr_ratio") or 1.0),
            pullback_zone=str(ind.get("pullback_zone") or "NONE"),
        )
        reg_bucket = regime_stats.setdefault(
            regime,
            {"bars_seen": 0, "trades_1bar": 0, "wins_1bar": 0, "trades_3bar": 0, "wins_3bar": 0, "spot_trades": 0, "spot_wins": 0, "spot_r_sum": 0.0},
        )
        reg_bucket["bars_seen"] += 1

        if res.get("trend_state") == "SIDEWAYS":
            sideways_bars += 1

        decision = res.get("decision", "WAIT")
        if decision not in ("BUY", "SELL"):
            continue

        signals_raw_count += 1
        if i - last_trade_idx < min_cooldown_bars:
            continue
        last_trade_idx = i

        if decision == "BUY":
            buy_count += 1
        else:
            sell_count += 1

        entry_bar = candles[i]
        entry_price = float(entry_bar.close)
        action = "call" if decision == "BUY" else "put"

        # 1. Fixed-horizon 1-bar outcome
        exit_1 = candles[i + 1]
        if decision == "BUY":
            win_1 = exit_1.close > entry_price
            draw_1 = exit_1.close == entry_price
        else:
            win_1 = exit_1.close < entry_price
            draw_1 = exit_1.close == entry_price
        pnl_1 = round(stake * payout_ratio, 2) if win_1 else (0.0 if draw_1 else -round(stake, 2))
        binary_1bar_trades.append({
            "entryTime": entry_bar.timestamp,
            "exitTime": exit_1.timestamp,
            "action": action,
            "entryPrice": entry_price,
            "exitPrice": float(exit_1.close),
            "stake": stake,
            "pnl": pnl_1,
            "isWin": win_1,
            "isDraw": draw_1,
            "regime": regime,
            "signal_quality": res.get("signal_quality"),
        })
        reg_bucket["trades_1bar"] += 1
        if win_1:
            reg_bucket["wins_1bar"] += 1

        # 2. Fixed-horizon 3-bar outcome
        exit_3 = candles[i + 3]
        if decision == "BUY":
            win_3 = exit_3.close > entry_price
            draw_3 = exit_3.close == entry_price
        else:
            win_3 = exit_3.close < entry_price
            draw_3 = exit_3.close == entry_price
        pnl_3 = round(stake * payout_ratio, 2) if win_3 else (0.0 if draw_3 else -round(stake, 2))
        binary_3bar_trades.append({
            "entryTime": entry_bar.timestamp,
            "exitTime": exit_3.timestamp,
            "action": action,
            "entryPrice": entry_price,
            "exitPrice": float(exit_3.close),
            "stake": stake,
            "pnl": pnl_3,
            "isWin": win_3,
            "isDraw": draw_3,
            "regime": regime,
        })
        reg_bucket["trades_3bar"] += 1
        if win_3:
            reg_bucket["wins_3bar"] += 1

        # 3. Spot ATR Stop-Loss / Take-Profit (1.5R) simulation (non-overlapping)
        atr = float(ind.get("atr") or 0.0)
        if atr > 0 and i > spot_open_until_idx:
            sl_dist = 1.5 * atr
            tp_dist = 2.25 * atr  # 1.5R reward-to-risk
            if decision == "BUY":
                sl_price = entry_price - sl_dist
                tp_price = entry_price + tp_dist
            else:
                sl_price = entry_price + sl_dist
                tp_price = entry_price - tp_dist

            exit_idx = min(len(candles) - 1, i + 24)
            r_mult = 0.0
            exit_bar = candles[exit_idx]
            exit_px = float(exit_bar.close)
            hit_type = "TIME_EXIT"

            for j in range(i + 1, exit_idx + 1):
                bar_j = candles[j]
                if decision == "BUY":
                    sl_hit = bar_j.low <= sl_price
                    tp_hit = bar_j.high >= tp_price
                    # Conservative intrabar rule: if both hit in same bar, assume SL hit first
                    if sl_hit:
                        r_mult = -1.0
                        exit_px = sl_price
                        exit_bar = bar_j
                        exit_idx = j
                        hit_type = "SL"
                        break
                    if tp_hit:
                        r_mult = 1.5
                        exit_px = tp_price
                        exit_bar = bar_j
                        exit_idx = j
                        hit_type = "TP"
                        break
                else:
                    sl_hit = bar_j.high >= sl_price
                    tp_hit = bar_j.low <= tp_price
                    if sl_hit:
                        r_mult = -1.0
                        exit_px = sl_price
                        exit_bar = bar_j
                        exit_idx = j
                        hit_type = "SL"
                        break
                    if tp_hit:
                        r_mult = 1.5
                        exit_px = tp_price
                        exit_bar = bar_j
                        exit_idx = j
                        hit_type = "TP"
                        break

            if hit_type == "TIME_EXIT":
                raw_diff = (exit_px - entry_price) if decision == "BUY" else (entry_price - exit_px)
                r_mult = round(raw_diff / sl_dist, 3) if sl_dist > 0 else 0.0

            spot_pnl = round(stake * r_mult, 2)
            spot_open_until_idx = exit_idx
            spot_atr_trades.append({
                "entryTime": entry_bar.timestamp,
                "exitTime": exit_bar.timestamp,
                "action": decision,
                "entryPrice": entry_price,
                "exitPrice": round(exit_px, 6),
                "r_multiple": round(r_mult, 3),
                "pnl": spot_pnl,
                "hit": hit_type,
                "regime": regime,
            })
            reg_bucket["spot_trades"] += 1
            reg_bucket["spot_r_sum"] = round(reg_bucket["spot_r_sum"] + r_mult, 3)
            if spot_pnl > 0:
                reg_bucket["spot_wins"] += 1

    b1 = _compute_metrics_from_trades(binary_1bar_trades, initial_balance)
    b3 = _compute_metrics_from_trades(binary_3bar_trades, initial_balance)
    spot = _compute_metrics_from_trades(spot_atr_trades, initial_balance)
    spot_avg_r = round(sum(t["r_multiple"] for t in spot_atr_trades) / len(spot_atr_trades), 3) if spot_atr_trades else 0.0

    # Format regime breakdown clearly
    regime_summary: Dict[str, Any] = {}
    for reg, data in regime_stats.items():
        t1 = data["trades_1bar"]
        t3 = data["trades_3bar"]
        st = data["spot_trades"]
        regime_summary[reg] = {
            "bars_seen": data["bars_seen"],
            "trades_1bar": t1,
            "win_rate_1bar": round((data["wins_1bar"] / t1) * 100.0, 2) if t1 > 0 else None,
            "trades_3bar": t3,
            "win_rate_3bar": round((data["wins_3bar"] / t3) * 100.0, 2) if t3 > 0 else None,
            "spot_trades": st,
            "spot_win_rate": round((data["spot_wins"] / st) * 100.0, 2) if st > 0 else None,
            "spot_total_r": round(data["spot_r_sum"], 2),
        }

    evaluated_bars = (end_idx - start_idx + 1)
    selectivity_pct = round((len(binary_1bar_trades) / evaluated_bars) * 100.0, 2) if evaluated_bars > 0 else 0.0

    # Expose 3-bar or 1-bar metrics cleanly; keep 1-bar as primary AutoTrader BacktestReport fields with 3-bar & Spot included
    return {
        "mode": "SINGLE",
        "strategyId": "trend_following_pro",
        "strategyName": strategy.name,
        "asset": symbol,
        "timeframe": tf,
        "totalCandles": len(candles),
        "evaluatedCandles": evaluated_bars,
        "signalsRawCount": signals_raw_count,
        "buySignals": buy_count,
        "sellSignals": sell_count,
        "sidewaysBarsFiltered": sideways_bars,
        "selectivityPercent": selectivity_pct,
        # Primary AutoTrader BacktestReport compatible fields (1-bar expiry benchmark)
        "totalTrades": b1["total_trades"],
        "winningTrades": b1["winning_trades"],
        "losingTrades": b1["losing_trades"],
        "drawTrades": b1["draw_trades"],
        "maxConsecutiveLosses": b1["max_consecutive_losses"],
        "winRate": b1["win_rate"],
        "netProfit": b1["net_profit"],
        "profitFactor": b1["profit_factor"],
        "maxDrawdownPercent": b1["max_drawdown_percent"],
        "maxDrawdownUsd": b1["max_drawdown_usd"],
        "avgWin": b1["avg_win"],
        "avgLoss": b1["avg_loss"],
        "disclaimer": (
            "تنبيه: نتائج اختبار حقيقي متسلسل زمنياً بدون بيانات مستقبلية (Python Engine). "
            f"ملخص إضافي — 3 شموع: {b3['total_trades']} صفقة (فوز {b3['win_rate']}%), "
            f"Spot 1.5R: {spot['total_trades']} صفقة (فوز {spot['win_rate']}%, متوسط R={spot_avg_r:+.2f}). "
            "المرحلة 1 مخصصة لاختبار الإشارات والاختبار التاريخي ولا تشكل ضماناً للأرباح."
        ),
        "trades": binary_1bar_trades[-200:],
        "horizon_3bar_summary": b3,
        "spot_atr_1_5r_summary": {
            **spot,
            "avg_r": spot_avg_r,
            "total_r": round(sum(t["r_multiple"] for t in spot_atr_trades), 2),
        },
        "regime_breakdown": regime_summary,
    }


def run_walk_forward_validation(
    candles_raw: Sequence[Any],
    symbol: str = "EURUSD=X",
    timeframe_sec: int = 900,
    stake: float = 10.0,
    payout_ratio: float = 0.88,
) -> Dict[str, Any]:
    """
    Execute Out-of-Sample Chronological Split (60% Train / 40% Test) + 3 Rolling Walk-Forward Folds.
    """
    val = MarketDataValidator.validate_closed_candles(
        raw_candles=candles_raw,
        min_required=450,
        expected_timeframe_sec=timeframe_sec,
        max_freshness_seconds=None,
        reject_unclosed=True,
        check_recent_gaps=False,
    )
    if not val.is_valid:
        return {"error": val.errors, "symbol": symbol, "timeframe": timeframe_sec}

    candles = val.clean_candles
    n = len(candles)
    warmup = 225
    usable = n - warmup - 4
    if usable < 180:
        return {"error": ["Not enough usable bars beyond 225 warmup for split"], "symbol": symbol}

    split_idx = warmup + int(usable * 0.60)
    train_res = run_trend_backtest(
        candles_raw=candles,
        symbol=symbol,
        timeframe_sec=timeframe_sec,
        stake=stake,
        payout_ratio=payout_ratio,
        eval_start_index=warmup,
        eval_end_index=split_idx,
    )
    test_res = run_trend_backtest(
        candles_raw=candles,
        symbol=symbol,
        timeframe_sec=timeframe_sec,
        stake=stake,
        payout_ratio=payout_ratio,
        eval_start_index=split_idx + 1,
        eval_end_index=n - 4,
    )

    fold_len = usable // 3
    folds: List[Dict[str, Any]] = []
    for f in range(3):
        f_start = warmup + f * fold_len
        f_end = (n - 4) if f == 2 else (warmup + (f + 1) * fold_len - 1)
        f_res = run_trend_backtest(
            candles_raw=candles,
            symbol=symbol,
            timeframe_sec=timeframe_sec,
            stake=stake,
            payout_ratio=payout_ratio,
            eval_start_index=f_start,
            eval_end_index=f_end,
        )
        folds.append({
            "fold": f + 1,
            "start_ts": candles[f_start].timestamp,
            "end_ts": candles[f_end].timestamp,
            "evaluated_bars": f_res.get("evaluatedCandles", 0),
            "trades_1bar": f_res.get("totalTrades", 0),
            "win_rate_1bar": f_res.get("winRate", 0.0),
            "trades_3bar": (f_res.get("horizon_3bar_summary") or {}).get("total_trades", 0),
            "win_rate_3bar": (f_res.get("horizon_3bar_summary") or {}).get("win_rate", 0.0),
            "spot_trades": (f_res.get("spot_atr_1_5r_summary") or {}).get("total_trades", 0),
            "spot_win_rate": (f_res.get("spot_atr_1_5r_summary") or {}).get("win_rate", 0.0),
            "spot_total_r": (f_res.get("spot_atr_1_5r_summary") or {}).get("total_r", 0.0),
        })

    return {
        "symbol": symbol,
        "timeframe_sec": timeframe_sec,
        "total_candles": n,
        "train_60": {
            "evaluated_bars": train_res.get("evaluatedCandles", 0),
            "trades_1bar": train_res.get("totalTrades", 0),
            "win_rate_1bar": train_res.get("winRate", 0.0),
            "horizon_3bar": train_res.get("horizon_3bar_summary"),
            "spot_1_5r": train_res.get("spot_atr_1_5r_summary"),
        },
        "out_of_sample_40": {
            "evaluated_bars": test_res.get("evaluatedCandles", 0),
            "trades_1bar": test_res.get("totalTrades", 0),
            "win_rate_1bar": test_res.get("winRate", 0.0),
            "horizon_3bar": test_res.get("horizon_3bar_summary"),
            "spot_1_5r": test_res.get("spot_atr_1_5r_summary"),
        },
        "walk_forward_folds": folds,
        "full_regime_breakdown": run_trend_backtest(
            candles_raw=candles,
            symbol=symbol,
            timeframe_sec=timeframe_sec,
            stake=stake,
            payout_ratio=payout_ratio,
        ).get("regime_breakdown", {}),
    }


def run_real_fx_audit_suite() -> Dict[str, Any]:
    """
    Run comprehensive real Yahoo Finance FX benchmark across EURUSD, GBPUSD, USDJPY, AUDUSD
    on 5m (1mo), 15m (1mo), and 1h (6mo) datasets.
    """
    pairs = ["EURUSD=X", "GBPUSD=X", "USDJPY=X", "AUDUSD=X"]
    configs = [
        ("5m", 300, "1mo"),
        ("15m", 900, "1mo"),
        ("1h", 3600, "6mo"),
    ]

    reports: List[Dict[str, Any]] = []
    started = time.time()
    req_idx = 0
    for interval_str, tf_sec, range_str in configs:
        for pair in pairs:
            if req_idx > 0:
                time.sleep(2.0)
            req_idx += 1
            try:
                bars = fetch_yahoo_fx_candles(pair, interval_str, range_str)
                wf = run_walk_forward_validation(bars, symbol=pair, timeframe_sec=tf_sec)
                full = run_trend_backtest(bars, symbol=pair, timeframe_sec=tf_sec)
                reports.append({
                    "pair": pair,
                    "interval": interval_str,
                    "timeframe_sec": tf_sec,
                    "bars_loaded": len(bars),
                    "full_summary": {
                        "evaluated_bars": full.get("evaluatedCandles", 0),
                        "selectivity_pct": full.get("selectivityPercent", 0.0),
                        "buy_signals": full.get("buySignals", 0),
                        "sell_signals": full.get("sellSignals", 0),
                        "sideways_filtered": full.get("sidewaysBarsFiltered", 0),
                        "binary_1bar": {
                            "trades": full.get("totalTrades", 0),
                            "wins": full.get("winningTrades", 0),
                            "losses": full.get("losingTrades", 0),
                            "win_rate": full.get("winRate", 0.0),
                            "net_profit": full.get("netProfit", 0.0),
                            "profit_factor": full.get("profitFactor", 0.0),
                            "max_dd_pct": full.get("maxDrawdownPercent", 0.0),
                            "max_consec_losses": full.get("maxConsecutiveLosses", 0),
                        },
                        "binary_3bar": full.get("horizon_3bar_summary"),
                        "spot_1_5r": full.get("spot_atr_1_5r_summary"),
                        "regime_breakdown": full.get("regime_breakdown"),
                    },
                    "train_vs_oos": {
                        "train_60": wf.get("train_60"),
                        "out_of_sample_40": wf.get("out_of_sample_40"),
                        "walk_forward_folds": wf.get("walk_forward_folds"),
                    },
                })
            except Exception as exc:
                reports.append({
                    "pair": pair,
                    "interval": interval_str,
                    "error": str(exc),
                })

    return {
        "benchmark": "TREND FOLLOWING PRO Real Forex Multi-Pair Audit",
        "duration_sec": round(time.time() - started, 2),
        "reports": reports,
    }


if __name__ == "__main__":
    summary = run_real_fx_audit_suite()
    print(json.dumps(summary, ensure_ascii=False, indent=2))
