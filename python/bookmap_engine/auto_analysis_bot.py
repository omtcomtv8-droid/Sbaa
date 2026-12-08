from __future__ import annotations

from typing import Any, Dict, List, Optional


class SBAAAutoAnalysisBot:
    """
    Dedicated SBAA AUTO ANALYSIS BOT running strictly inside Bookmap on verified
    market/liquidity streams. Zero fake estimates, halts cleanly on disconnect,
    stale data, desync, or missing volume.
    """

    @staticmethod
    def evaluate(
        *,
        symbol: str,
        provider_label: str,
        integrity: Dict[str, Any],
        capabilities: Dict[str, Any],
        depth: Dict[str, Any],
        volume_profile: Dict[str, Any],
        vwap_data: Dict[str, Any],
        delta_data: Dict[str, Any],
        liquidity_zones: Dict[str, Any],
        level_lifecycles: List[Dict[str, Any]],
        recent_changes: List[Dict[str, Any]],
        current_price: Optional[float],
    ) -> Dict[str, Any]:
        bot_state = str(integrity.get("botState") or "CONNECTION LOST")
        halt = bool(integrity.get("haltAnalysis", True))
        checks = integrity.get("checks") or {}
        violations = list(integrity.get("violations") or [])
        digits = 3 if "JPY" in symbol.upper() else 5

        if halt:
            return {
                "botName": "SBAA AUTO ANALYSIS BOT",
                "symbol": symbol,
                "providerLabel": provider_label,
                "status": bot_state,
                "running": False,
                "decision": "REJECT",
                "accepted": False,
                "rejectReasons": violations or [bot_state],
                "acceptReasons": [],
                "level2Verified": bool(checks.get("l2Available") and checks.get("bookSynced")),
                "liquidityDataVerified": False,
                "summaryAr": f"توقف محرك التحليل التلقائي لـ {symbol} — السبب: {', '.join(violations or [bot_state])}. لا يتم استخدام أي بيانات بديلة.",
                "summaryEn": f"Auto Analysis Bot halted on {symbol} — Reason: {', '.join(violations or [bot_state])}. No synthetic fallback permitted.",
                "observations": [],
                "metrics": {
                    "restingBidTotal": 0.0,
                    "restingAskTotal": 0.0,
                    "l2ImbalanceRatio": None,
                    "executedDelta": None,
                    "cvdShift": None,
                    "persistentWallsCount": 0,
                    "pulledOrdersCount": 0,
                    "divergenceDetected": False,
                },
            }

        has_l2 = bool(capabilities.get("hasL2Depth"))
        has_exec = bool(capabilities.get("hasExecutedTrades"))
        has_real_vol = bool(checks.get("hasRealVolume"))
        checksum_ok = bool(checks.get("checksumVerified"))

        accept_reasons: List[str] = ["Real-time provider connected and timestamps verified"]
        reject_reasons: List[str] = []
        observations: List[Dict[str, str]] = []

        if has_l2 and checks.get("bookSynced"):
            accept_reasons.append(
                "Level 2 order book verified (CRC32 checksum valid)"
                if checksum_ok
                else "Level 2 order book depth synced"
            )
        else:
            reject_reasons.append("LEVEL 2 NOT AVAILABLE from active provider for this symbol")

        if has_exec:
            accept_reasons.append("Executed Time & Sales tape verified with buyer/seller aggressor side")
        else:
            reject_reasons.append("Executed trade flow (Delta / CVD / Footprint) unavailable on this provider")

        if not has_real_vol:
            reject_reasons.append("No real trade volume reported (Volume Profile / VWAP / POC gated)")

        # Analytical observations ONLY from verified live data
        total_bid = float(depth.get("totalBidLiquidity") or 0.0)
        total_ask = float(depth.get("totalAskLiquidity") or 0.0)
        imb_ratio = float(depth.get("imbalanceRatio") or 0.0)
        exec_delta = delta_data.get("currentDelta") if delta_data.get("available") else None
        cvd_shift = delta_data.get("recentCvdShift") if delta_data.get("available") else None

        persistent_walls = [
            lc for lc in (level_lifecycles or [])
            if float(lc.get("persistenceMs") or 0) >= 3000
        ]
        pulled_count = sum(
            1 for ev in (recent_changes or []) if bool(ev.get("isUnfilledPull"))
        ) + len(liquidity_zones.get("pulledEvents") or [])

        # Detect resting-book vs executed-tape divergence when both exist
        divergence_detected = False
        if has_l2 and delta_data.get("available") and exec_delta is not None:
            if (imb_ratio > 0.15 and float(exec_delta) < 0) or (imb_ratio < -0.15 and float(exec_delta) > 0):
                divergence_detected = True

        if has_l2:
            observations.append({
                "key": "liquidity_density",
                "titleAr": "كثافة وتوازن دفتر الأوامر (Level 2)",
                "titleEn": "L2 Liquidity Density & Depth Imbalance",
                "detailAr": f"سيولة العرض Bid: {total_bid:.2f} | الطلب Ask: {total_ask:.2f} | اختلال التوازن: {imb_ratio:+.1%}",
                "detailEn": f"Resting Bid: {total_bid:.2f} | Ask: {total_ask:.2f} | Book Imbalance: {imb_ratio:+.1%}",
            })
            observations.append({
                "key": "order_persistence",
                "titleAr": "استقرار السيولة والأوامر المسحوبة",
                "titleEn": "Order Persistence & Pulled Liquidity",
                "detailAr": f"مستويات صامدة (>=3ث): {len(persistent_walls)} | عمليات سحب/إلغاء مرصودة: {pulled_count}",
                "detailEn": f"Persistent levels (>=3s): {len(persistent_walls)} | Unfilled pulls detected: {pulled_count}",
            })

        if delta_data.get("available"):
            observations.append({
                "key": "executed_flow",
                "titleAr": "تدفق الصفقات المنفذة (Delta & CVD)",
                "titleEn": "Executed Flow (Delta & CVD)",
                "detailAr": (
                    f"صافي Delta المنفذ: {exec_delta:+} | تحول CVD: {cvd_shift:+}"
                    + (" | تنبيه تباعد بين الدفتر والتنفيذ!" if divergence_detected else "")
                ),
                "detailEn": (
                    f"Net Executed Delta: {exec_delta:+} | CVD Shift: {cvd_shift:+}"
                    + (" | Resting vs Executed Divergence Detected!" if divergence_detected else "")
                ),
            })

        if volume_profile.get("available") and current_price is not None:
            poc = volume_profile.get("poc")
            vwap = vwap_data.get("currentVwap") if vwap_data.get("available") else None
            rel_poc = "فوق POC" if current_price >= float(poc) else "تحت POC"
            rel_poc_en = "above POC" if current_price >= float(poc) else "below POC"
            vwap_txt = f" | VWAP: {float(vwap):.{digits}f}" if vwap is not None else ""
            observations.append({
                "key": "cluster_reaction",
                "titleAr": "تفاعل السعر مع مناطق النشاط العالي",
                "titleEn": "Price Reaction Around High-Activity Zones",
                "detailAr": f"السعر الحالي ({current_price:.{digits}f}) يتحرك {rel_poc} ({float(poc):.{digits}f}){vwap_txt}",
                "detailEn": f"Price ({current_price:.{digits}f}) trading {rel_poc_en} ({float(poc):.{digits}f}){vwap_txt}",
            })

        liquidity_verified = bool(has_l2 and has_exec and has_real_vol and checks.get("bookSynced"))
        running = bool(checks.get("connected") and checks.get("notStale"))

        if liquidity_verified:
            final_status = "ANALYSIS RUNNING" if observations else "LIQUIDITY DATA VERIFIED"
            decision = "ACCEPT"
        elif has_l2 and checks.get("bookSynced"):
            final_status = "LEVEL 2 VERIFIED"
            decision = "ACCEPT"
        else:
            final_status = "DATA CONNECTED"
            decision = "REJECT"

        return {
            "botName": "SBAA AUTO ANALYSIS BOT",
            "symbol": symbol,
            "providerLabel": provider_label,
            "status": final_status,
            "running": running,
            "decision": decision,
            "accepted": decision == "ACCEPT",
            "acceptReasons": accept_reasons,
            "rejectReasons": reject_reasons,
            "level2Verified": bool(has_l2 and checks.get("bookSynced")),
            "liquidityDataVerified": liquidity_verified,
            "summaryAr": (
                f"التحليل الكمي للسيولة يعمل على {symbol} عبر {provider_label} (بيانات حقيقية 100%)."
                if liquidity_verified
                else f"{symbol} متصل عبر {provider_label} ولكن بدون عمق Level 2 أو حجم تنفيذ حقيقي."
            ),
            "summaryEn": (
                f"Quantitative liquidity bot active on {symbol} via {provider_label} (100% verified L2 + Tape)."
                if liquidity_verified
                else f"{symbol} connected via {provider_label} without full L2 book & executed flow."
            ),
            "observations": observations,
            "metrics": {
                "restingBidTotal": round(total_bid, 4),
                "restingAskTotal": round(total_ask, 4),
                "l2ImbalanceRatio": round(imb_ratio, 4) if has_l2 else None,
                "executedDelta": exec_delta,
                "cvdShift": cvd_shift,
                "persistentWallsCount": len(persistent_walls),
                "pulledOrdersCount": pulled_count,
                "divergenceDetected": divergence_detected,
            },
        }
