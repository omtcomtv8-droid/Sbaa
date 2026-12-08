"""
indicator_engine.py - Verified Python Mathematical Indicator Engine
Authoritative technical analysis calculations for Pocket Option OTC & Real Feeds.
Strict parity with TypeScript mathematical implementations.
"""

import json
import math
from typing import Dict, List, Optional, Tuple, Any

try:
    import numpy as np
    import pandas as pd
    HAS_NUMPY = True
except ImportError:
    HAS_NUMPY = False

def _is_finite_num(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(float(val))

def _has_valid_closes(closes: List[float]) -> bool:
    if not isinstance(closes, list) or not closes:
        return False
    return all(_is_finite_num(v) for v in closes)

def _has_valid_candles(candles: List[Dict[str, Any]]) -> bool:
    if not isinstance(candles, list) or not candles:
        return False
    for c in candles:
        if not isinstance(c, dict):
            return False
        o = c.get('open')
        h = c.get('high')
        l = c.get('low')
        cl = c.get('close')
        if not (_is_finite_num(o) and _is_finite_num(h) and _is_finite_num(l) and _is_finite_num(cl)):
            return False
        if float(o) <= 0 or float(h) <= 0 or float(l) <= 0 or float(cl) <= 0:
            return False
        if float(h) < max(float(o), float(cl)) - 1e-8 or float(l) > min(float(o), float(cl)) + 1e-8 or float(h) < float(l) - 1e-8:
            return False
    return True

def calculate_sma(closes: List[float], period: int) -> Optional[float]:
    if not isinstance(period, int) or period < 1 or len(closes) < period or not _has_valid_closes(closes):
        return None
    return round(sum(closes[-period:]) / period, 5)

def calculate_ema_series(values: List[float], period: int) -> List[float]:
    if not isinstance(period, int) or period < 1 or len(values) < period or not _has_valid_closes(values):
        return []
    k = 2.0 / (period + 1)
    # Initial SMA
    prev_ema = sum(values[:period]) / period
    result = [prev_ema]
    for val in values[period:]:
        curr_ema = val * k + prev_ema * (1.0 - k)
        result.append(curr_ema)
        prev_ema = curr_ema
    return result

def calculate_ema(values: List[float], period: int) -> Optional[float]:
    series = calculate_ema_series(values, period)
    if not series:
        return None
    return round(series[-1], 5)

def calculate_wma(values: List[float], period: int) -> Optional[float]:
    if not isinstance(period, int) or period < 1 or len(values) < period or not _has_valid_closes(values):
        return None
    sub = values[-period:]
    weighted_sum = sum(val * (i + 1) for i, val in enumerate(sub))
    weight_sum = sum(range(1, period + 1))
    return round(weighted_sum / weight_sum, 5)

def calculate_hma(values: List[float], period: int) -> Optional[float]:
    if not isinstance(period, int) or period < 2 or not _has_valid_closes(values):
        return None
    sqrt_period = round(math.sqrt(period))
    half_period = period // 2
    if len(values) < period + sqrt_period:
        return None
    
    raw_diff = []
    for i in range(len(values) - sqrt_period, len(values)):
        sub_vals = values[:i + 1]
        wma_half = calculate_wma(sub_vals, half_period)
        wma_full = calculate_wma(sub_vals, period)
        if wma_half is None or wma_full is None:
            return None
        raw_diff.append(2 * wma_half - wma_full)
    
    return calculate_wma(raw_diff, sqrt_period)

def calculate_rsi(closes: List[float], period: int = 14) -> Optional[float]:
    if not isinstance(period, int) or period < 1 or len(closes) <= period or not _has_valid_closes(closes):
        return None
    
    gains = 0.0
    losses = 0.0
    for i in range(1, period + 1):
        diff = closes[i] - closes[i - 1]
        if diff >= 0:
            gains += diff
        else:
            losses += abs(diff)
            
    avg_gain = gains / period
    avg_loss = losses / period
    
    for i in range(period + 1, len(closes)):
        diff = closes[i] - closes[i - 1]
        if diff >= 0:
            avg_gain = (avg_gain * (period - 1) + diff) / period
            avg_loss = (avg_loss * (period - 1)) / period
        else:
            avg_gain = (avg_gain * (period - 1)) / period
            avg_loss = (avg_loss * (period - 1) + abs(diff)) / period
            
    if avg_loss == 0:
        return 100.0
    if avg_gain == 0:
        return 0.0
    rs = avg_gain / avg_loss
    return round(100.0 - (100.0 / (1.0 + rs)), 2)

def calculate_bollinger_bands(closes: List[float], period: int = 20, multiplier: float = 2.0) -> Optional[Dict[str, float]]:
    if not isinstance(period, int) or period < 1 or not _is_finite_num(multiplier) or multiplier <= 0 or len(closes) < period or not _has_valid_closes(closes):
        return None
    sub = closes[-period:]
    mean = sum(sub) / period
    variance = sum((x - mean) ** 2 for x in sub) / period
    std_dev = math.sqrt(variance)
    
    upper = mean + multiplier * std_dev
    lower = mean - multiplier * std_dev
    last_close = closes[-1]
    band_range = upper - lower
    bandwidth = band_range / mean if mean > 0 else 0.0
    percent_b = (last_close - lower) / band_range if band_range > 0 else 0.5
    
    return {
        'upper': round(upper, 5),
        'middle': round(mean, 5),
        'lower': round(lower, 5),
        'bandwidth': round(bandwidth, 5),
        'percentB': round(percent_b, 4)
    }

def calculate_macd(closes: List[float], fast: int = 12, slow: int = 26, signal_p: int = 9) -> Optional[Dict[str, float]]:
    if not isinstance(fast, int) or not isinstance(slow, int) or not isinstance(signal_p, int) or fast < 1 or slow <= fast or signal_p < 1 or len(closes) < slow + signal_p or not _has_valid_closes(closes):
        return None
    fast_series = calculate_ema_series(closes, fast)
    slow_series = calculate_ema_series(closes, slow)
    offset = slow - fast
    macd_line = []
    for i in range(len(slow_series)):
        macd_line.append(fast_series[i + offset] - slow_series[i])
        
    signal_series = calculate_ema_series(macd_line, signal_p)
    if not signal_series:
        return None
    
    latest_macd = macd_line[-1]
    latest_signal = signal_series[-1]
    histogram = latest_macd - latest_signal
    
    return {
        'macd': round(latest_macd, 5),
        'signal': round(latest_signal, 5),
        'histogram': round(histogram, 5)
    }

def calculate_atr(candles: List[Dict[str, Any]], period: int = 14) -> Optional[Dict[str, Any]]:
    if not isinstance(period, int) or period < 1 or len(candles) <= period or not _has_valid_candles(candles):
        return None
    trs = []
    for i in range(1, len(candles)):
        curr = candles[i]
        prev = candles[i - 1]
        tr = max(
            curr['high'] - curr['low'],
            abs(curr['high'] - prev['close']),
            abs(curr['low'] - prev['close'])
        )
        trs.append(tr)
        
    if len(trs) < period:
        return None
        
    atr = sum(trs[:period]) / period
    atr_hist = [atr]
    for i in range(period, len(trs)):
        atr = (atr * (period - 1) + trs[i]) / period
        atr_hist.append(atr)
        
    benchmark = min(20, len(atr_hist))
    avg_atr = sum(atr_hist[-benchmark:]) / benchmark
    
    curr_atr = round(atr, 5)
    average_atr = round(avg_atr, 5)
    
    vol_state = 'NORMAL'
    if curr_atr > average_atr * 1.35:
        vol_state = 'HIGH'
    elif curr_atr < average_atr * 0.7:
        vol_state = 'LOW'
        
    return {
        'currentATR': curr_atr,
        'averageATR': average_atr,
        'volatilityState': vol_state
    }

def calculate_adx(candles: List[Dict[str, Any]], period: int = 14) -> Optional[Dict[str, Any]]:
    if not isinstance(period, int) or period < 1 or len(candles) <= period * 2 or not _has_valid_candles(candles):
        return None
        
    trs = []
    plus_dms = []
    minus_dms = []
    
    for i in range(1, len(candles)):
        curr = candles[i]
        prev = candles[i - 1]
        up_move = curr['high'] - prev['high']
        down_move = prev['low'] - curr['low']
        
        plus_dms.append(up_move if (up_move > down_move and up_move > 0) else 0.0)
        minus_dms.append(down_move if (down_move > up_move and down_move > 0) else 0.0)
        
        tr = max(
            curr['high'] - curr['low'],
            abs(curr['high'] - prev['close']),
            abs(curr['low'] - prev['close'])
        )
        trs.append(tr)
        
    smooth_tr = sum(trs[:period])
    smooth_plus = sum(plus_dms[:period])
    smooth_minus = sum(minus_dms[:period])
    
    dx_list = []
    for i in range(period, len(trs)):
        smooth_tr = smooth_tr - (smooth_tr / period) + trs[i]
        smooth_plus = smooth_plus - (smooth_plus / period) + plus_dms[i]
        smooth_minus = smooth_minus - (smooth_minus / period) + minus_dms[i]

        dm_eps = smooth_tr * 1e-6
        eff_plus = 0.0 if smooth_plus <= dm_eps else smooth_plus
        eff_minus = 0.0 if smooth_minus <= dm_eps else smooth_minus

        plus_di = (eff_plus / smooth_tr * 100) if smooth_tr > 0 else 0.0
        minus_di = (eff_minus / smooth_tr * 100) if smooth_tr > 0 else 0.0
        di_sum = plus_di + minus_di
        dx = (abs(plus_di - minus_di) / di_sum * 100) if di_sum >= 1.0 else 0.0
        dx_list.append(dx)

    if len(dx_list) < period:
        return None

    adx_val_raw = sum(dx_list[:period]) / period
    for dx in dx_list[period:]:
        adx_val_raw = (adx_val_raw * (period - 1) + dx) / period

    adx_val = round(adx_val_raw, 2)
    final_dm_eps = smooth_tr * 1e-6
    plus_di_val = round((smooth_plus / smooth_tr * 100) if (smooth_tr > 0 and smooth_plus > final_dm_eps) else 0.0, 2)
    minus_di_val = round((smooth_minus / smooth_tr * 100) if (smooth_tr > 0 and smooth_minus > final_dm_eps) else 0.0, 2)
    
    trend_str = 'RANGING'
    if adx_val >= 25:
        trend_str = 'TRENDING'
    elif adx_val >= 20:
        trend_str = 'WEAK_TREND'
        
    return {
        'adx': adx_val,
        'plusDI': plus_di_val,
        'minusDI': minus_di_val,
        'trendStrength': trend_str
    }

def calculate_stochastic(candles: List[Dict[str, Any]], k_period: int = 14, d_period: int = 3) -> Optional[Dict[str, float]]:
    if not isinstance(k_period, int) or not isinstance(d_period, int) or k_period < 1 or d_period < 1 or len(candles) < k_period + d_period or not _has_valid_candles(candles):
        return None
    k_vals = []
    for i in range(k_period - 1, len(candles)):
        window = candles[i - k_period + 1: i + 1]
        highest = max(c['high'] for c in window)
        lowest = min(c['low'] for c in window)
        close = candles[i]['close']
        k = ((close - lowest) / (highest - lowest) * 100) if highest > lowest else 50.0
        k_vals.append(k)
        
    if len(k_vals) < d_period:
        return None
    d_val = sum(k_vals[-d_period:]) / d_period
    return {
        'k': round(k_vals[-1], 2),
        'd': round(d_val, 2)
    }

def calculate_cci(candles: List[Dict[str, Any]], period: int = 20) -> Optional[float]:
    if not isinstance(period, int) or period < 1 or len(candles) < period or not _has_valid_candles(candles):
        return None
    sub = candles[-period:]
    tps = [(c['high'] + c['low'] + c['close']) / 3.0 for c in sub]
    sma_tp = sum(tps) / period
    mean_dev = sum(abs(tp - sma_tp) for tp in tps) / period
    if mean_dev == 0:
        return 0.0
    return round((tps[-1] - sma_tp) / (0.015 * mean_dev), 2)

def calculate_williams_r(candles: List[Dict[str, Any]], period: int = 14) -> Optional[float]:
    if not isinstance(period, int) or period < 1 or len(candles) < period or not _has_valid_candles(candles):
        return None
    sub = candles[-period:]
    highest = max(c['high'] for c in sub)
    lowest = min(c['low'] for c in sub)
    close = sub[-1]['close']
    rng = highest - lowest
    if rng == 0:
        return -50.0
    return round(((highest - close) / rng) * -100.0, 2)

def calculate_roc(closes: List[float], period: int = 12) -> Optional[float]:
    if not isinstance(period, int) or period < 1 or len(closes) <= period or not _has_valid_closes(closes):
        return None
    curr = closes[-1]
    prev = closes[-1 - period]
    if prev == 0:
        return None
    return round(((curr - prev) / prev) * 100.0, 3)

def calculate_parabolic_sar(candles: List[Dict[str, Any]], step: float = 0.02, max_step: float = 0.2) -> Optional[Dict[str, Any]]:
    if len(candles) < 5 or not _has_valid_candles(candles) or not _is_finite_num(step) or not _is_finite_num(max_step) or step <= 0 or max_step <= 0:
        return None
    is_up = candles[1]['close'] > candles[0]['close']
    ep = candles[0]['high'] if is_up else candles[0]['low']
    sar = candles[0]['low'] if is_up else candles[0]['high']
    af = step
    for i in range(1, len(candles)):
        prev_c = candles[i - 1]
        curr_c = candles[i]
        sar = sar + af * (ep - sar)
        if is_up:
            sar = min(sar, prev_c['low'], candles[i - 2]['low']) if i >= 2 else min(sar, prev_c['low'])
            if curr_c['low'] < sar:
                is_up = False
                sar = ep
                ep = curr_c['low']
                af = step
            else:
                if curr_c['high'] > ep:
                    ep = curr_c['high']
                    af = min(af + step, max_step)
        else:
            sar = max(sar, prev_c['high'], candles[i - 2]['high']) if i >= 2 else max(sar, prev_c['high'])
            if curr_c['high'] > sar:
                is_up = True
                sar = ep
                ep = curr_c['high']
                af = step
            else:
                if curr_c['low'] < ep:
                    ep = curr_c['low']
                    af = min(af + step, max_step)
    return {'sar': round(sar, 5), 'trend': 'UP' if is_up else 'DOWN'}

def calculate_ichimoku(candles: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if len(candles) < 52 or not _has_valid_candles(candles):
        return None
    def _mid(sub: List[Dict[str, Any]]) -> float:
        return (max(c['high'] for c in sub) + min(c['low'] for c in sub)) / 2.0
    tenkan = _mid(candles[-9:])
    kijun = _mid(candles[-26:])
    span_a = (tenkan + kijun) / 2.0
    span_b = _mid(candles[-52:])
    return {
        'tenkan': round(tenkan, 5),
        'kijun': round(kijun, 5),
        'senkouSpanA': round(span_a, 5),
        'senkouSpanB': round(span_b, 5),
        'cloudColor': 'BULLISH' if span_a >= span_b else 'BEARISH'
    }

def calculate_pivot_points(candles: List[Dict[str, Any]]) -> Optional[Dict[str, float]]:
    if len(candles) < 2 or not _has_valid_candles(candles):
        return None
    prev = candles[-2]
    h, l, c = prev['high'], prev['low'], prev['close']
    pivot = (h + l + c) / 3.0
    return {
        'pivot': round(pivot, 5),
        'r1': round(2 * pivot - l, 5),
        's1': round(2 * pivot - h, 5),
        'r2': round(pivot + (h - l), 5),
        's2': round(pivot - (h - l), 5),
        'r3': round(h + 2 * (pivot - l), 5),
        's3': round(l - 2 * (h - pivot), 5)
    }

def calculate_fibonacci_retracements(high: float, low: float) -> Optional[Dict[str, float]]:
    if not (_is_finite_num(high) and _is_finite_num(low)):
        return None
    diff = high - low
    return {
        'level0': round(high, 5),
        'level236': round(high - 0.236 * diff, 5),
        'level382': round(high - 0.382 * diff, 5),
        'level500': round(high - 0.5 * diff, 5),
        'level618': round(high - 0.618 * diff, 5),
        'level786': round(high - 0.786 * diff, 5),
        'level100': round(low, 5)
    }

def calculate_obv(candles: List[Dict[str, Any]]) -> Optional[float]:
    if not candles or not _has_valid_candles(candles):
        return None
    obv = 0.0
    for i in range(1, len(candles)):
        vol = candles[i].get('volume', 0)
        vol_num = float(vol) if _is_finite_num(vol) else 0.0
        if candles[i]['close'] > candles[i - 1]['close']:
            obv += vol_num
        elif candles[i]['close'] < candles[i - 1]['close']:
            obv -= vol_num
    return obv

def calculate_vwap(candles: List[Dict[str, Any]]) -> Optional[float]:
    if not candles or not _has_valid_candles(candles):
        return None
    cum_tv = 0.0
    cum_v = 0.0
    for c in candles:
        vol = c.get('volume', 0)
        vol_num = float(vol) if _is_finite_num(vol) and float(vol) > 0 else 0.0
        tp = (c['high'] + c['low'] + c['close']) / 3.0
        cum_tv += tp * vol_num
        cum_v += vol_num
    if cum_v == 0:
        return None
    return round(cum_tv / cum_v, 5)

def calculate_supertrend(candles: List[Dict[str, Any]], period: int = 10, multiplier: float = 3.0) -> Optional[Dict[str, Any]]:
    if not isinstance(period, int) or period < 2 or not _is_finite_num(multiplier) or multiplier <= 0:
        return None
    if len(candles) < period + 2 or not _has_valid_candles(candles):
        return None
    trs = []
    for i in range(1, len(candles)):
        c = candles[i]
        p = candles[i - 1]
        trs.append(max(c['high'] - c['low'], abs(c['high'] - p['close']), abs(c['low'] - p['close'])))
    if len(trs) < period:
        return None
    atr = sum(trs[:period]) / period
    init_c = candles[period]
    init_hl2 = (init_c['high'] + init_c['low']) / 2.0
    final_upper = init_hl2 + multiplier * atr
    final_lower = init_hl2 - multiplier * atr
    trend = 1 if init_c['close'] >= init_hl2 else -1
    bars_since_flip = period
    for idx in range(period + 1, len(candles)):
        c = candles[idx]
        p = candles[idx - 1]
        tr = trs[idx - 1]
        atr = (atr * (period - 1) + tr) / period
        hl2 = (c['high'] + c['low']) / 2.0
        basic_upper = hl2 + multiplier * atr
        basic_lower = hl2 - multiplier * atr
        final_upper = basic_upper if (basic_upper < final_upper or p['close'] > final_upper) else final_upper
        final_lower = basic_lower if (basic_lower > final_lower or p['close'] < final_lower) else final_lower
        if trend == 1:
            if c['close'] < final_lower:
                trend = -1
                bars_since_flip = 0
            else:
                bars_since_flip += 1
        else:
            if c['close'] > final_upper:
                trend = 1
                bars_since_flip = 0
            else:
                bars_since_flip += 1
    return {
        'value': round(final_lower if trend == 1 else final_upper, 5),
        'upperBand': round(final_upper, 5),
        'lowerBand': round(final_lower, 5),
        'trend': 'UP' if trend == 1 else 'DOWN',
        'barsSinceFlip': bars_since_flip
    }

def compute_all_indicators(candles: List[Dict[str, Any]]) -> Dict[str, Any]:
    if not _has_valid_candles(candles):
        return {'valid': False, 'error': 'Invalid or non-finite OHLC candles'}
    closes = [c['close'] for c in candles]
    swing_high = max(c['high'] for c in candles[-20:]) if len(candles) >= 20 else max(c['high'] for c in candles)
    swing_low = min(c['low'] for c in candles[-20:]) if len(candles) >= 20 else min(c['low'] for c in candles)
    return {
        'valid': True,
        'sma20': calculate_sma(closes, 20),
        'sma50': calculate_sma(closes, 50),
        'ema9': calculate_ema(closes, 9),
        'ema21': calculate_ema(closes, 21),
        'ema50': calculate_ema(closes, 50),
        'ema200': calculate_ema(closes, 200),
        'wma20': calculate_wma(closes, 20),
        'hma20': calculate_hma(closes, 20),
        'rsi14': calculate_rsi(closes, 14),
        'bollinger': calculate_bollinger_bands(closes, 20, 2.0),
        'macd': calculate_macd(closes, 12, 26, 9),
        'atr14': calculate_atr(candles, 14),
        'adx14': calculate_adx(candles, 14),
        'stochastic': calculate_stochastic(candles, 14, 3),
        'cci20': calculate_cci(candles, 20),
        'williamsR14': calculate_williams_r(candles, 14),
        'roc12': calculate_roc(closes, 12),
        'parabolicSar': calculate_parabolic_sar(candles, 0.02, 0.2),
        'ichimoku': calculate_ichimoku(candles),
        'pivots': calculate_pivot_points(candles),
        'fibonacci': calculate_fibonacci_retracements(swing_high, swing_low),
        'obv': calculate_obv(candles),
        'vwap': calculate_vwap(candles),
        'supertrend': calculate_supertrend(candles, 10, 3.0)
    }

def get_engine_metadata() -> Dict[str, Any]:
    return {
        'engine': 'Python Mathematical Parity Engine',
        'has_numpy': HAS_NUMPY,
        'version': '1.1.0',
        'supported_indicators': [
            'SMA', 'EMA', 'WMA', 'HMA', 'RSI', 'BollingerBands',
            'MACD', 'ATR', 'ADX', 'Stochastic', 'CCI', 'Williams%R', 'ROC'
        ],
        'extended_indicators': [
            'ParabolicSAR', 'IchimokuCloud', 'PivotPoints', 'FibonacciRetracements',
            'OBV', 'VWAP', 'SuperTrend'
        ]
    }


