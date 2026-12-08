export const PTJ_PRO_PINESCRIPT_V6 = `//@version=6
// ============================================================================
// PAUL TUDOR JONES PRO TRADING SYSTEM [Pine Script v6]
// Inspired by Paul Tudor Jones Principles + Deterministic Quantitative Rules
// - Macro Trend (SMA 200) & Medium Trend (EMA 50) + Optional Daily MTF Filter
// - Pullback Continuation + Non-Repainting Confirmed Swings & S/R Structure
// - 10-Point BUY/SELL Confirmation + 100-Point Weighted Rule Compliance Score
// - Swing SL with ATR Buffer + R-Multiple Targets (1R, 2R, 3R, 5R)
// - Monotonic Trailing Stop (BE at 1R, Profit Lock at 2R, Trail at 3R / ATR)
// - Institutional Risk Sizing, Daily Drawdown Guard & Anti-Martingale
// Strictly Non-Repainting: Confirmed Bars + Non-Lookahead Pivots & MTF
// ============================================================================
strategy(
     title = "Paul Tudor Jones PRO Trading System [v6]",
     shorttitle = "PTJ PRO v6",
     overlay = true,
     initial_capital = 10000,
     default_qty_type = strategy.fixed,
     default_qty_value = 1,
     currency = currency.USD,
     pyramiding = 1,
     commission_type = strategy.commission.percent,
     commission_value = 0.04,
     slippage = 2,
     calc_on_every_tick = false,
     process_orders_on_close = false,
     max_lines_count = 300,
     max_labels_count = 300,
     max_boxes_count = 60
 )

// ============================================================================
// 1. CONFIGURABLE INPUTS (ALL PARAMETERS CUSTOMIZABLE)
// ============================================================================
grpTrend = "1. Trend & Indicators (SMA 200 / EMA 50 / RSI 14 / ATR 14)"
smaLen           = input.int(200,   "SMA Trend Length", minval=50, maxval=500, group=grpTrend)
emaLen           = input.int(50,    "EMA Pullback Length", minval=10, maxval=200, group=grpTrend)
rsiLen           = input.int(14,    "RSI Length", minval=5, maxval=50, group=grpTrend)
rsiMidLevel      = input.float(50.0,"RSI Momentum Midline", minval=35.0, maxval=65.0, step=1.0, group=grpTrend)
atrLen           = input.int(14,    "ATR Length", minval=5, maxval=50, group=grpTrend)
swingLen         = input.int(5,     "Swing High/Low Left & Right Bars", minval=2, maxval=20, group=grpTrend)
useDailyFilter   = input.bool(false,"Enable Daily (1D) Macro Trend Filter (Non-Repainting)", group=grpTrend)

grpEntry = "2. Entry & Optional Technical Filters"
enableTrendFilter   = input.bool(true,  "Require Main Trend Alignment (BULLISH/BEARISH)", group=grpEntry)
enableMomentumFilt  = input.bool(true,  "Require RSI 50 Momentum Reclaim", group=grpEntry)
enableVolFilter     = input.bool(true,  "Require Adequate Volatility (ATR Filter)", group=grpEntry)
enableCandleFilter  = input.bool(true,  "Require Candle Confirmation Above/Below Prior Bar", group=grpEntry)
requireEngulfing    = input.bool(false, "Strictly Require Engulfing Pattern (Optional)", group=grpEntry)
enableSidewaysFilt  = input.bool(true,  "Reject Sideways / Overlapping MA Chop", group=grpEntry)
manualNewsBlock     = input.bool(false, "Manual News Blackout (Pause New Entries)", group=grpEntry)
pullbackLookback    = input.int(6,      "Pullback Touch Lookback Bars", minval=2, maxval=20, group=grpEntry)
pullbackZoneAtr     = input.float(0.65, "Pullback Proximity to EMA 50 (x ATR)", minval=0.1, maxval=2.5, step=0.05, group=grpEntry)
maxCandleAtr        = input.float(2.4,  "Max Entry Candle Range (Anti-Chase x ATR)", minval=1.0, maxval=5.0, step=0.1, group=grpEntry)
maxDistEmaAtr       = input.float(3.0,  "Max Price Distance from EMA 50 (x ATR)", minval=1.0, maxval=6.0, step=0.2, group=grpEntry)
sidewaysOverlapAtr  = input.float(0.35, "Min |EMA50 - SMA200| Separation (x ATR)", minval=0.05, maxval=2.0, step=0.05, group=grpEntry)

grpRisk = "3. Risk Management & Stop Loss"
riskPreset       = input.string("0.5%", "Risk Per Trade Preset", options=["0.25%", "0.5%", "1.0%", "Custom"], group=grpRisk)
customRiskPct    = input.float(0.5,  "Custom Risk % (if Preset = Custom)", minval=0.1, maxval=5.0, step=0.05, group=grpRisk)
slMethod         = input.string("Swing + ATR Buffer", "Stop Loss Calculation Method", options=["Swing + ATR Buffer", "Pure ATR (2x)", "Tighter of Swing / 2.5 ATR"], group=grpRisk)
slAtrBuffer      = input.float(0.2,  "ATR Stop Loss Buffer (Default 0.2 ATR)", minval=0.0, maxval=2.0, step=0.05, group=grpRisk)
maxSlAtrMult     = input.float(3.5,  "Reject Trade if SL Distance > (x ATR)", minval=1.0, maxval=8.0, step=0.25, group=grpRisk)
maxDailyLossPct  = input.float(2.5,  "Max Daily Drawdown Limit (%)", minval=0.5, maxval=20.0, step=0.5, group=grpRisk)
maxDailyTrades   = input.int(5,      "Max Trades Per Day", minval=1, maxval=30, group=grpRisk)
maxOpenTrades    = input.int(1,      "Max Open Trades (No Averaging Down)", minval=1, maxval=3, group=grpRisk)
usePointValSize  = input.bool(true,  "Auto Size Position Using Tick/PointValue", group=grpRisk)
costBufferAtr    = input.float(0.05, "Breakeven Cost Cushion (x ATR)", minval=0.0, maxval=0.5, step=0.01, group=grpRisk)

grpExit = "4. R-Multiple Take Profits & Trailing Stop"
exitMode         = input.string("Partial Targets + Trailing", "Trade Exit Mode", options=["Partial Targets + Trailing", "Full Trailing Runner"], group=grpExit)
tp1R             = input.float(1.0,  "TP1 R-Multiple", minval=0.5, maxval=3.0, step=0.25, group=grpExit)
tp2R             = input.float(2.0,  "TP2 R-Multiple", minval=1.0, maxval=5.0, step=0.25, group=grpExit)
tp3R             = input.float(3.0,  "TP3 R-Multiple", minval=1.5, maxval=8.0, step=0.25, group=grpExit)
tp4R             = input.float(5.0,  "TP4 Runner R-Multiple", minval=2.0, maxval=12.0, step=0.5, group=grpExit)
allowConditional5R = input.bool(true, "Allow TP4 (5R) Only in Strong Trend Expansion", group=grpExit)
tp1Pct           = input.int(30,     "TP1 Close % (Partial Mode)", minval=10, maxval=70, group=grpExit)
tp2Pct           = input.int(30,     "TP2 Close % (Partial Mode)", minval=10, maxval=70, group=grpExit)
tp3Pct           = input.int(25,     "TP3 Close % (Partial Mode)", minval=5,  maxval=60, group=grpExit)
useBeAt1R        = input.bool(true,  "Move SL to Breakeven at 1R", group=grpExit)
useLockAt2R      = input.bool(true,  "Lock +1R Profit at 2R", group=grpExit)
useTrailAt3R     = input.bool(true,  "Trail Profit at 3R (2R Lock + Swings)", group=grpExit)
useAtrTrail      = input.bool(true,  "Use Monotonic ATR Trailing Stop After 2R", group=grpExit)
atrTrailMult     = input.float(1.5,  "ATR Trailing Multiplier", minval=0.5, maxval=4.0, step=0.1, group=grpExit)

grpScore = "5. 100-Point Signal Compliance Score (Weights Customizable)"
minSignalScore   = input.int(70, "Minimum Signal Score to Enter (0-100)", minval=40, maxval=95, group=grpScore)
wSma200          = input.int(20, "Weight: SMA 200 Trend Alignment", minval=0, maxval=40, group=grpScore)
wEma50           = input.int(15, "Weight: EMA 50 Alignment", minval=0, maxval=30, group=grpScore)
wPullback        = input.int(15, "Weight: Pullback Quality", minval=0, maxval=30, group=grpScore)
wRsi             = input.int(15, "Weight: RSI Momentum Reclaim", minval=0, maxval=30, group=grpScore)
wCandle          = input.int(15, "Weight: Confirmation Candle Quality", minval=0, maxval=30, group=grpScore)
wStructure       = input.int(10, "Weight: Swing High/Low Structure", minval=0, maxval=25, group=grpScore)
wAtrFit          = input.int(10, "Weight: ATR Volatility Suitability", minval=0, maxval=25, group=grpScore)

grpVis = "6. Chart Drawings & Dashboard Customization"
showSma200       = input.bool(true,  "Plot SMA 200", group=grpVis)
showEma50        = input.bool(true,  "Plot EMA 50", group=grpVis)
showSwings       = input.bool(true,  "Plot Confirmed Swing High/Low & S/R Levels", group=grpVis)
showPullbackMark = input.bool(true,  "Highlight Pullback Zones", group=grpVis)
showTradeLines   = input.bool(true,  "Draw Entry / SL / TP1-TP4 Lines on Active Trades", group=grpVis)
showLabels       = input.bool(true,  "Draw BUY / SELL Signals", group=grpVis)
showRsiPanel     = input.bool(false, "Include RSI Info in Dashboard Telemetry", group=grpVis)
maxHistoryObjs   = input.int(18,     "Max Historical Drawings Kept", minval=5, maxval=50, group=grpVis)
showDashboard    = input.bool(true,  "Show PTJ PRO Dashboard", group=grpVis)
dashPos          = input.string("Top Right", "Dashboard Position", options=["Top Right", "Bottom Right", "Top Left", "Bottom Left"], group=grpVis)
dashSize         = input.string("Small", "Dashboard Font Size", options=["Tiny", "Small", "Normal"], group=grpVis)
dashTheme        = input.string("Obsidian Gold", "Dashboard Color Theme", options=["Obsidian Gold", "Classic Dark", "Slate Blue"], group=grpVis)

// ============================================================================
// 2. NON-REPAINTING INDICATORS & CONFIRMED SWINGS / S&R
// ============================================================================
sma200    = ta.sma(close, smaLen)
ema50     = ta.ema(close, emaLen)
rsi14     = ta.rsi(close, rsiLen)
atr14     = ta.atr(atrLen)
atrAvg50  = ta.sma(atr14, 50)

// Higher Timeframe Daily Filter (Strict non-repainting: [1] + lookahead_off)
[dClose, dSma200, dEma50] = request.security(
     syminfo.tickerid,
     "D",
     [close[1], ta.sma(close, smaLen)[1], ta.ema(close, emaLen)[1]],
     gaps = barmerge.gaps_off,
     lookahead = barmerge.lookahead_off
 )

// Confirmed Pivot Swing High / Swing Low (Confirmed strictly after swingLen right bars close)
phPrice = ta.pivothigh(high, swingLen, swingLen)
plPrice = ta.pivotlow(low, swingLen, swingLen)

var float lastSwingHigh     = na
var float prevSwingHigh     = na
var int   lastSwingHighBar  = na
var float lastSwingLow      = na
var float prevSwingLow      = na
var int   lastSwingLowBar   = na

if barstate.isconfirmed
    if not na(phPrice)
        prevSwingHigh    := lastSwingHigh
        lastSwingHigh    := phPrice
        lastSwingHighBar := bar_index - swingLen
    if not na(plPrice)
        prevSwingLow     := lastSwingLow
        lastSwingLow     := plPrice
        lastSwingLowBar  := bar_index - swingLen

// ============================================================================
// 3. TREND DETECTION (BULLISH / BEARISH / NEUTRAL)
// ============================================================================
bool smaRising  = not na(sma200) and not na(sma200[5]) and sma200 > sma200[5]
bool smaFalling = not na(sma200) and not na(sma200[5]) and sma200 < sma200[5]
float maSpread  = not na(ema50) and not na(sma200) ? math.abs(ema50 - sma200) : 0.0
bool isChoppyMA = not na(atr14) and atr14 > 0 and enableSidewaysFilt and maSpread < (sidewaysOverlapAtr * atr14)

bool isBullRegime = not na(sma200) and not na(ema50) and close > sma200 and ema50 > sma200 and not isChoppyMA
bool isBearRegime = not na(sma200) and not na(ema50) and close < sma200 and ema50 < sma200 and not isChoppyMA
string trendState = isBullRegime ? "BULLISH" : isBearRegime ? "BEARISH" : "NEUTRAL"

bool dailyBullOk = not useDailyFilter or (not na(dClose) and not na(dSma200) and not na(dEma50) and dClose > dSma200 and dEma50 > dSma200)
bool dailyBearOk = not useDailyFilter or (not na(dClose) and not na(dSma200) and not na(dEma50) and dClose < dSma200 and dEma50 < dSma200)

// ============================================================================
// 4. PULLBACK, CANDLESTICK & ANTI-OVEREXTENSION CHECKS
// ============================================================================
bool recentPullbackLong = false
bool recentPullbackShort = false
if not na(ema50) and not na(atr14) and atr14 > 0
    for k = 0 to pullbackLookback - 1
        if not na(ema50[k]) and not na(atr14[k])
            if low[k] <= (ema50[k] + pullbackZoneAtr * atr14[k]) and close[k] >= (ema50[k] - 1.5 * atr14[k])
                recentPullbackLong := true
            if high[k] >= (ema50[k] - pullbackZoneAtr * atr14[k]) and close[k] <= (ema50[k] + 1.5 * atr14[k])
                recentPullbackShort := true

float candleRange = high - low
float candleBody  = math.abs(close - open)
bool bullEngulf   = close > open and close[1] < open[1] and close >= open[1] and open <= close[1]
bool bearEngulf   = close < open and close[1] > open[1] and close <= open[1] and open >= close[1]
bool strongBull   = close > open and (candleRange > 0 ? (candleBody / candleRange) >= 0.45 : false)
bool strongBear   = close < open and (candleRange > 0 ? (candleBody / candleRange) >= 0.45 : false)

bool bullCandleConfirm = (requireEngulfing ? bullEngulf : (bullEngulf or strongBull)) and (not enableCandleFilter or close > high[1])
bool bearCandleConfirm = (requireEngulfing ? bearEngulf : (bearEngulf or strongBear)) and (not enableCandleFilter or close < low[1])

bool notOverextendedBull = not na(atr14) and atr14 > 0 and candleRange <= (maxCandleAtr * atr14) and (not na(ema50) ? (close - ema50) <= (maxDistEmaAtr * atr14) : true)
bool notOverextendedBear = not na(atr14) and atr14 > 0 and candleRange <= (maxCandleAtr * atr14) and (not na(ema50) ? (ema50 - close) <= (maxDistEmaAtr * atr14) : true)

bool rsiBullOk = not enableMomentumFilt or (not na(rsi14) and rsi14 >= rsiMidLevel and (rsi14[1] <= rsiMidLevel + 3.0 or rsi14 > rsi14[1]))
bool rsiBearOk = not enableMomentumFilt or (not na(rsi14) and rsi14 <= rsiMidLevel and (rsi14[1] >= rsiMidLevel - 3.0 or rsi14 < rsi14[1]))

bool volSuitable = not enableVolFilter or (not na(atr14) and not na(atrAvg50) and atr14 >= atrAvg50 * 0.65 and atr14 <= atrAvg50 * 2.75)

bool swingLowIntact  = not na(lastSwingLow) and close > lastSwingLow and low >= (lastSwingLow - slAtrBuffer * nz(atr14, 0))
bool swingHighIntact = not na(lastSwingHigh) and close < lastSwingHigh and high <= (lastSwingHigh + slAtrBuffer * nz(atr14, 0))

// ============================================================================
// 5. 100-POINT WEIGHTED SIGNAL COMPLIANCE SCORE
// ============================================================================
float totalWeight = math.max(1.0, float(wSma200 + wEma50 + wPullback + wRsi + wCandle + wStructure + wAtrFit))

// Buy Score Components
float buyRaw = 0.0
buyRaw += (not na(sma200) and close > sma200 ? (smaRising ? wSma200 : wSma200 * 0.7) : 0.0)
buyRaw += (not na(ema50) and not na(sma200) and ema50 > sma200 and close > ema50 ? wEma50 : 0.0)
buyRaw += (recentPullbackLong ? wPullback : 0.0)
buyRaw += (not na(rsi14) and rsi14 >= rsiMidLevel and rsi14 <= 72 ? wRsi : 0.0)
buyRaw += (bullEngulf ? wCandle : strongBull and close > high[1] ? wCandle * 0.85 : 0.0)
buyRaw += (swingLowIntact ? wStructure : 0.0)
buyRaw += (volSuitable and notOverextendedBull ? wAtrFit : 0.0)
int buyScore = int(math.round((buyRaw / totalWeight) * 100.0))

// Sell Score Components
float sellRaw = 0.0
sellRaw += (not na(sma200) and close < sma200 ? (smaFalling ? wSma200 : wSma200 * 0.7) : 0.0)
sellRaw += (not na(ema50) and not na(sma200) and ema50 < sma200 and close < ema50 ? wEma50 : 0.0)
sellRaw += (recentPullbackShort ? wPullback : 0.0)
sellRaw += (not na(rsi14) and rsi14 <= rsiMidLevel and rsi14 >= 28 ? wRsi : 0.0)
sellRaw += (bearEngulf ? wCandle : strongBear and close < low[1] ? wCandle * 0.85 : 0.0)
sellRaw += (swingHighIntact ? wStructure : 0.0)
sellRaw += (volSuitable and notOverextendedBear ? wAtrFit : 0.0)
int sellScore = int(math.round((sellRaw / totalWeight) * 100.0))

int activeSignalScore = isBullRegime ? buyScore : isBearRegime ? sellScore : math.max(buyScore, sellScore)
string scoreGrade = activeSignalScore >= 90 ? "VERY STRONG" : activeSignalScore >= 80 ? "STRONG" : activeSignalScore >= 70 ? "MODERATE" : "REJECT (<70)"

// ============================================================================
// 6. RISK MANAGEMENT, DAILY GUARD & SIZING (NO MARTINGALE!)
// ============================================================================
float riskPctEff = switch riskPreset
    "0.25%" => 0.25
    "0.5%"  => 0.5
    "1.0%"  => 1.0
    => customRiskPct

var float dayStartEq    = strategy.equity
var int   dayTracker    = -1
var int   tradesToday   = 0

int curDay = dayofweek(time)
if curDay != dayTracker
    dayTracker  := curDay
    dayStartEq  := strategy.equity
    tradesToday := 0

float dailyLossPct = dayStartEq > 0 ? math.max(0.0, ((dayStartEq - strategy.equity) / dayStartEq) * 100.0) : 0.0
bool  dailyGuardHit = dailyLossPct >= maxDailyLossPct or tradesToday >= maxDailyTrades

f_calcStopLoss(_isBuy) =>
    float atrNow = nz(atr14, syminfo.mintick * 20)
    float swingSL = _isBuy ? (nz(lastSwingLow, low) - atrNow * slAtrBuffer) : (nz(lastSwingHigh, high) + atrNow * slAtrBuffer)
    float atr2SL  = _isBuy ? (close - 2.0 * atrNow) : (close + 2.0 * atrNow)
    float atr25SL = _isBuy ? (close - 2.5 * atrNow) : (close + 2.5 * atrNow)
    switch slMethod
        "Pure ATR (2x)" => atr2SL
        "Tighter of Swing / 2.5 ATR" => _isBuy ? math.max(swingSL, atr25SL) : math.min(swingSL, atr25SL)
        => swingSL

f_calcQty(_entry, _sl) =>
    float riskUsd = math.max(10.0, strategy.equity) * (riskPctEff / 100.0)
    float dist    = math.max(math.abs(_entry - _sl), syminfo.mintick * 5.0)
    float pv      = usePointValSize ? math.max(1.0, syminfo.pointvalue) : 1.0
    float rawQty  = riskUsd / (dist * pv)
    float minC    = math.max(0.01, syminfo.mincontract)
    math.max(minC, math.round(rawQty * 100.0) / 100.0)

// ============================================================================
// 7. POSITION TRACKING, PARTIAL TP / TRAILING STOP & PERFORMANCE COUNTERS
// ============================================================================
var int   posDir       = 0
var float posEntry     = na
var float posInitSL    = na
var float posCurSL     = na
var float posR         = na
var float posTP1       = na
var float posTP2       = na
var float posTP3       = na
var float posTP4       = na
var bool  posAllow5R   = false
var float posQty       = 0.0
var int   lastSignalBar = -1
var string lastSigTxt  = "WAIT"

var bool hitTP1 = false
var bool hitTP2 = false
var bool hitTP3 = false
var bool hitTP4 = false

// Real Closed Backtest Metrics by Direction & R-Milestone
var int   buyTradesCnt    = 0
var int   buyWinsCnt      = 0
var float buyNetProfit    = 0.0
var int   sellTradesCnt   = 0
var int   sellWinsCnt     = 0
var float sellNetProfit   = 0.0
var int   countHit1R      = 0
var int   countHit2R      = 0
var int   countHit3R      = 0
var int   countHit5R      = 0
var float sumRealizedR    = 0.0
var int   closedTradeRef  = 0
var int   prevPosDirTag   = 0
var float prevTradeRUnit  = 0.0
var float prevTradeQtyRef = 0.0

// Alert event flags for current confirmed bar
bool evBuy       = false
bool evSell      = false
bool evHitTP1    = false
bool evHitTP2    = false
bool evHitTP3    = false
bool evHitTP4    = false
bool evHitSL     = false
bool evTrailMove = false
bool evClosed    = false
bool evTrendFlip = barstate.isconfirmed and trendState != nz(trendState[1], "NEUTRAL")

if strategy.closedtrades > closedTradeRef
    int diff = strategy.closedtrades - closedTradeRef
    float batchPnl = 0.0
    for j = 0 to diff - 1
        batchPnl += strategy.closedtrades.profit(closedTradeRef + j)
    closedTradeRef := strategy.closedtrades

    if strategy.position_size == 0
        evClosed := true
        if prevPosDirTag == 1
            buyTradesCnt += 1
            buyNetProfit += batchPnl
            if batchPnl > 0
                buyWinsCnt += 1
        else if prevPosDirTag == -1
            sellTradesCnt += 1
            sellNetProfit += batchPnl
            if batchPnl > 0
                sellWinsCnt += 1

        float pv = usePointValSize ? math.max(1.0, syminfo.pointvalue) : 1.0
        float dollarRisk = math.max(1.0, prevTradeRUnit * prevTradeQtyRef * pv)
        sumRealizedR += (batchPnl / dollarRisk)

// Reset cleanly when flat
if strategy.position_size == 0 and posDir != 0
    if hitTP1
        countHit1R += 1
    if hitTP2
        countHit2R += 1
    if hitTP3
        countHit3R += 1
    if hitTP4
        countHit5R += 1
    if not hitTP1 and strategy.closedtrades > 0 and strategy.closedtrades.profit(strategy.closedtrades - 1) < 0
        evHitSL := true
    posDir     := 0
    posEntry   := na
    posInitSL  := na
    posCurSL   := na
    posR       := na
    posTP1     := na
    posTP2     := na
    posTP3     := na
    posTP4     := na
    hitTP1     := false
    hitTP2     := false
    hitTP3     := false
    hitTP4     := false

// ============================================================================
// 8. DYNAMIC DRAWING CLEANUP ARRAYS
// ============================================================================
var array<line>  ptjLines  = array.new<line>()
var array<label> ptjLabels = array.new<label>()
var line lnEntry = na
var line lnSL    = na
var line lnTP1   = na
var line lnTP2   = na
var line lnTP3   = na
var line lnTP4   = na

f_addLine(_l) =>
    array.push(ptjLines, _l)
    if array.size(ptjLines) > maxHistoryObjs * 6
        line.delete(array.shift(ptjLines))

f_addLabel(_lb) =>
    array.push(ptjLabels, _lb)
    if array.size(ptjLabels) > maxHistoryObjs * 3
        label.delete(array.shift(ptjLabels))

// ============================================================================
// 9. TRADE MANAGEMENT (R-TARGETS + MONOTONIC TRAILING STOP)
// ============================================================================
if barstate.isconfirmed and strategy.position_size != 0 and posDir != 0 and not na(posEntry) and not na(posR) and posR > 0
    float prevSLTrack = posCurSL

    if posDir == 1
        float maxHighR = (high - posEntry) / posR
        if not hitTP1 and maxHighR >= tp1R
            hitTP1   := true
            evHitTP1 := true
        if not hitTP2 and maxHighR >= tp2R
            hitTP2   := true
            evHitTP2 := true
        if not hitTP3 and maxHighR >= tp3R
            hitTP3   := true
            evHitTP3 := true
        if posAllow5R and not hitTP4 and maxHighR >= tp4R
            hitTP4   := true
            evHitTP4 := true

        float candSL = posCurSL
        if useBeAt1R and hitTP1
            candSL := math.max(candSL, posEntry + costBufferAtr * nz(atr14, 0))
        if useLockAt2R and hitTP2
            candSL := math.max(candSL, posEntry + 1.0 * posR)
        if useTrailAt3R and hitTP3
            candSL := math.max(candSL, posEntry + 2.0 * posR)
        if useAtrTrail and hitTP2 and not na(atr14)
            candSL := math.max(candSL, close - atrTrailMult * atr14)
        if hitTP2 and not na(lastSwingLow) and lastSwingLow > posEntry
            candSL := math.max(candSL, lastSwingLow - slAtrBuffer * nz(atr14, 0))

        // Monotonic rule: SL NEVER moves lower on a BUY trade
        posCurSL := math.max(posCurSL, candSL)

    else if posDir == -1
        float maxLowR = (posEntry - low) / posR
        if not hitTP1 and maxLowR >= tp1R
            hitTP1   := true
            evHitTP1 := true
        if not hitTP2 and maxLowR >= tp2R
            hitTP2   := true
            evHitTP2 := true
        if not hitTP3 and maxLowR >= tp3R
            hitTP3   := true
            evHitTP3 := true
        if posAllow5R and not hitTP4 and maxLowR >= tp4R
            hitTP4   := true
            evHitTP4 := true

        float candSL = posCurSL
        if useBeAt1R and hitTP1
            candSL := math.min(candSL, posEntry - costBufferAtr * nz(atr14, 0))
        if useLockAt2R and hitTP2
            candSL := math.min(candSL, posEntry - 1.0 * posR)
        if useTrailAt3R and hitTP3
            candSL := math.min(candSL, posEntry - 2.0 * posR)
        if useAtrTrail and hitTP2 and not na(atr14)
            candSL := math.min(candSL, close + atrTrailMult * atr14)
        if hitTP2 and not na(lastSwingHigh) and lastSwingHigh < posEntry
            candSL := math.min(candSL, lastSwingHigh + slAtrBuffer * nz(atr14, 0))

        // Monotonic rule: SL NEVER moves higher on a SELL trade
        posCurSL := math.min(posCurSL, candSL)

    if posCurSL != prevSLTrack
        evTrailMove := true
        string entId = posDir == 1 ? "PTJ_BUY" : "PTJ_SELL"
        if exitMode == "Partial Targets + Trailing"
            if not hitTP1
                strategy.exit("PTJ_TP1", from_entry = entId, qty_percent = tp1Pct, stop = posCurSL, limit = posTP1)
            if not hitTP2
                strategy.exit("PTJ_TP2", from_entry = entId, qty_percent = tp2Pct, stop = posCurSL, limit = posTP2)
            if not hitTP3
                strategy.exit("PTJ_TP3", from_entry = entId, qty_percent = tp3Pct, stop = posCurSL, limit = posTP3)
            strategy.exit("PTJ_RUN", from_entry = entId, stop = posCurSL, limit = posAllow5R ? posTP4 : na)
        else
            strategy.exit("PTJ_TRAIL", from_entry = entId, stop = posCurSL, limit = posAllow5R ? posTP4 : na)

// ============================================================================
// 10. ENTRY EXECUTION (STRICTLY CONFIRMED BARS & RULE CHECKLIST)
// ============================================================================
bool canEnterNew = barstate.isconfirmed and not manualNewsBlock and not dailyGuardHit and strategy.opentrades < maxOpenTrades and strategy.position_size == 0 and bar_index > lastSignalBar and not na(atr14) and atr14 > 0

if canEnterNew
    bool buyTrendOk  = (not enableTrendFilter or isBullRegime) and dailyBullOk
    bool sellTrendOk = (not enableTrendFilter or isBearRegime) and dailyBearOk

    bool rawBuyCond  = buyTrendOk  and recentPullbackLong  and swingLowIntact  and rsiBullOk and bullCandleConfirm and notOverextendedBull and volSuitable and buyScore  >= minSignalScore
    bool rawSellCond = sellTrendOk and recentPullbackShort and swingHighIntact and rsiBearOk and bearCandleConfirm and notOverextendedBear and volSuitable and sellScore >= minSignalScore

    if rawBuyCond and not rawSellCond
        float candSL = f_calcStopLoss(true)
        float dist   = close - candSL
        bool  slValid = dist > (syminfo.mintick * 5.0) and dist <= (maxSlAtrMult * atr14)
        if slValid
            float qty    = f_calcQty(close, candSL)
            bool  allow5 = not allowConditional5R or (smaRising and ema50 > sma200 and buyScore >= 80)
            float t1     = close + dist * tp1R
            float t2     = close + dist * tp2R
            float t3     = close + dist * tp3R
            float t4     = close + dist * tp4R

            posDir        := 1
            prevPosDirTag := 1
            posEntry      := close
            posInitSL     := candSL
            posCurSL      := candSL
            posR          := dist
            prevTradeRUnit  := dist
            prevTradeQtyRef := qty
            posTP1        := t1
            posTP2        := t2
            posTP3        := t3
            posTP4        := allow5 ? t4 : na
            posAllow5R    := allow5
            posQty        := qty
            lastSignalBar := bar_index
            tradesToday   += 1
            lastSigTxt    := "BUY (" + str.tostring(buyScore) + ")"
            evBuy         := true

            strategy.entry("PTJ_BUY", strategy.long, qty = qty, comment = lastSigTxt)
            if exitMode == "Partial Targets + Trailing"
                strategy.exit("PTJ_TP1", from_entry = "PTJ_BUY", qty_percent = tp1Pct, stop = candSL, limit = t1)
                strategy.exit("PTJ_TP2", from_entry = "PTJ_BUY", qty_percent = tp2Pct, stop = candSL, limit = t2)
                strategy.exit("PTJ_TP3", from_entry = "PTJ_BUY", qty_percent = tp3Pct, stop = candSL, limit = t3)
                strategy.exit("PTJ_RUN", from_entry = "PTJ_BUY", stop = candSL, limit = allow5 ? t4 : na)
            else
                strategy.exit("PTJ_TRAIL", from_entry = "PTJ_BUY", stop = candSL, limit = allow5 ? t4 : na)

            if showLabels
                label lbB = label.new(bar_index, low - atr14 * 0.45, "BUY\\n" + str.tostring(buyScore) + "/100", color = color.new(#10b981, 0), textcolor = color.white, style = label.style_label_up, size = size.small)
                f_addLabel(lbB)

            if showTradeLines
                lnEntry := line.new(bar_index, close, bar_index + 5, close, color = color.new(#38bdf8, 5), width = 2)
                lnSL    := line.new(bar_index, candSL, bar_index + 5, candSL, color = color.new(#f43f5e, 5), width = 2, style = line.style_dashed)
                lnTP1   := line.new(bar_index, t1, bar_index + 5, t1, color = color.new(#10b981, 20), width = 1, style = line.style_dotted)
                lnTP2   := line.new(bar_index, t2, bar_index + 5, t2, color = color.new(#10b981, 15), width = 1, style = line.style_dotted)
                lnTP3   := line.new(bar_index, t3, bar_index + 5, t3, color = color.new(#10b981, 10), width = 1, style = line.style_dotted)
                f_addLine(lnEntry), f_addLine(lnSL), f_addLine(lnTP1), f_addLine(lnTP2), f_addLine(lnTP3)
                if allow5
                    lnTP4 := line.new(bar_index, t4, bar_index + 5, t4, color = color.new(#f59e0b, 15), width = 1, style = line.style_dashed)
                    f_addLine(lnTP4)

    else if rawSellCond and not rawBuyCond
        float candSL = f_calcStopLoss(false)
        float dist   = candSL - close
        bool  slValid = dist > (syminfo.mintick * 5.0) and dist <= (maxSlAtrMult * atr14)
        if slValid
            float qty    = f_calcQty(close, candSL)
            bool  allow5 = not allowConditional5R or (smaFalling and ema50 < sma200 and sellScore >= 80)
            float t1     = close - dist * tp1R
            float t2     = close - dist * tp2R
            float t3     = close - dist * tp3R
            float t4     = close - dist * tp4R

            posDir        := -1
            prevPosDirTag := -1
            posEntry      := close
            posInitSL     := candSL
            posCurSL      := candSL
            posR          := dist
            prevTradeRUnit  := dist
            prevTradeQtyRef := qty
            posTP1        := t1
            posTP2        := t2
            posTP3        := t3
            posTP4        := allow5 ? t4 : na
            posAllow5R    := allow5
            posQty        := qty
            lastSignalBar := bar_index
            tradesToday   += 1
            lastSigTxt    := "SELL (" + str.tostring(sellScore) + ")"
            evSell        := true

            strategy.entry("PTJ_SELL", strategy.short, qty = qty, comment = lastSigTxt)
            if exitMode == "Partial Targets + Trailing"
                strategy.exit("PTJ_TP1", from_entry = "PTJ_SELL", qty_percent = tp1Pct, stop = candSL, limit = t1)
                strategy.exit("PTJ_TP2", from_entry = "PTJ_SELL", qty_percent = tp2Pct, stop = candSL, limit = t2)
                strategy.exit("PTJ_TP3", from_entry = "PTJ_SELL", qty_percent = tp3Pct, stop = candSL, limit = t3)
                strategy.exit("PTJ_RUN", from_entry = "PTJ_SELL", stop = candSL, limit = allow5 ? t4 : na)
            else
                strategy.exit("PTJ_TRAIL", from_entry = "PTJ_SELL", stop = candSL, limit = allow5 ? t4 : na)

            if showLabels
                label lbS = label.new(bar_index, high + atr14 * 0.45, "SELL\\n" + str.tostring(sellScore) + "/100", color = color.new(#f43f5e, 0), textcolor = color.white, style = label.style_label_down, size = size.small)
                f_addLabel(lbS)

            if showTradeLines
                lnEntry := line.new(bar_index, close, bar_index + 5, close, color = color.new(#38bdf8, 5), width = 2)
                lnSL    := line.new(bar_index, candSL, bar_index + 5, candSL, color = color.new(#f43f5e, 5), width = 2, style = line.style_dashed)
                lnTP1   := line.new(bar_index, t1, bar_index + 5, t1, color = color.new(#10b981, 20), width = 1, style = line.style_dotted)
                lnTP2   := line.new(bar_index, t2, bar_index + 5, t2, color = color.new(#10b981, 15), width = 1, style = line.style_dotted)
                lnTP3   := line.new(bar_index, t3, bar_index + 5, t3, color = color.new(#10b981, 10), width = 1, style = line.style_dotted)
                f_addLine(lnEntry), f_addLine(lnSL), f_addLine(lnTP1), f_addLine(lnTP2), f_addLine(lnTP3)
                if allow5
                    lnTP4 := line.new(bar_index, t4, bar_index + 5, t4, color = color.new(#f59e0b, 15), width = 1, style = line.style_dashed)
                    f_addLine(lnTP4)

// Extend active lines strictly while position is open
if showTradeLines and strategy.position_size != 0
    if not na(lnEntry) and not na(posEntry)
        line.set_xy2(lnEntry, bar_index + 3, posEntry)
    if not na(lnSL) and not na(posCurSL)
        line.set_xy1(lnSL, line.get_x1(lnSL), posCurSL)
        line.set_xy2(lnSL, bar_index + 3, posCurSL)
    if not na(lnTP1) and not na(posTP1)
        line.set_xy2(lnTP1, bar_index + 3, posTP1)
    if not na(lnTP2) and not na(posTP2)
        line.set_xy2(lnTP2, bar_index + 3, posTP2)
    if not na(lnTP3) and not na(posTP3)
        line.set_xy2(lnTP3, bar_index + 3, posTP3)
    if not na(lnTP4) and not na(posTP4)
        line.set_xy2(lnTP4, bar_index + 3, posTP4)

// ============================================================================
// 11. GLOBAL PLOTS (STRICTLY GLOBAL SCOPE FOR PINE v6)
// ============================================================================
plot(showSma200 ? sma200 : na, "SMA 200 (Macro Trend)", color = color.new(#f59e0b, 15), linewidth = 2)
plot(showEma50  ? ema50  : na, "EMA 50 (Pullback Zone)", color = color.new(#38bdf8, 15), linewidth = 2)
plot(showSwings ? lastSwingHigh : na, "Confirmed Swing High (Resistance)", color = color.new(#f43f5e, 55), linewidth = 1, style = plot.style_stepline)
plot(showSwings ? lastSwingLow  : na, "Confirmed Swing Low (Support)",    color = color.new(#10b981, 55), linewidth = 1, style = plot.style_stepline)

bgcolor(showPullbackMark and (recentPullbackLong and isBullRegime) ? color.new(#10b981, 93) : showPullbackMark and (recentPullbackShort and isBearRegime) ? color.new(#f43f5e, 93) : na, title="Pullback Opportunity Zone")

// ============================================================================
// 12. NON-REPAINTING ALERTS (ALL 10 EVENTS)
// ============================================================================
alertcondition(evBuy,       title="PTJ BUY Signal",        message="PTJ PRO BUY on {{ticker}} ({{interval}}) @ {{close}}")
alertcondition(evSell,      title="PTJ SELL Signal",       message="PTJ PRO SELL on {{ticker}} ({{interval}}) @ {{close}}")
alertcondition(evHitTP1,    title="PTJ TP1 (1R) Reached",  message="PTJ PRO TP1 reached on {{ticker}} ({{interval}})")
alertcondition(evHitTP2,    title="PTJ TP2 (2R) Reached",  message="PTJ PRO TP2 reached on {{ticker}} ({{interval}})")
alertcondition(evHitTP3,    title="PTJ TP3 (3R) Reached",  message="PTJ PRO TP3 reached on {{ticker}} ({{interval}})")
alertcondition(evHitTP4,    title="PTJ TP4 (5R) Reached",  message="PTJ PRO TP4 (5R) reached on {{ticker}} ({{interval}})")
alertcondition(evHitSL,     title="PTJ Stop Loss Hit",     message="PTJ PRO Stop Loss triggered on {{ticker}} ({{interval}})")
alertcondition(evTrailMove, title="PTJ Trailing SL Moved", message="PTJ PRO Stop Loss moved monotonically on {{ticker}}")
alertcondition(evTrendFlip, title="PTJ Trend State Change",message="PTJ PRO Market Trend Changed on {{ticker}} ({{interval}})")
alertcondition(evClosed,    title="PTJ Trade Closed",      message="PTJ PRO Position Closed on {{ticker}} ({{interval}})")

if barstate.isconfirmed
    string tpStr = not na(posTP1) ? (str.tostring(posTP1, format.mintick) + " / " + str.tostring(posTP2, format.mintick) + " / " + str.tostring(posTP3, format.mintick) + (not na(posTP4) ? " / " + str.tostring(posTP4, format.mintick) : "")) : "—"
    string baseMeta = syminfo.ticker + " | TF: " + timeframe.period + " | Entry: " + str.tostring(nz(posEntry, close), format.mintick) + " | SL: " + str.tostring(nz(posCurSL, close), format.mintick) + " | TPs: " + tpStr + " | Score: " + str.tostring(activeSignalScore) + "/100"
    if evBuy
        alert("BUY SIGNAL | " + baseMeta, alert.freq_once_per_bar_close)
    else if evSell
        alert("SELL SIGNAL | " + baseMeta, alert.freq_once_per_bar_close)
    else if evHitTP4
        alert("TP4 (5R) REACHED | " + baseMeta, alert.freq_once_per_bar_close)
    else if evHitTP3
        alert("TP3 (3R) REACHED | " + baseMeta, alert.freq_once_per_bar_close)
    else if evHitTP2
        alert("TP2 (2R) REACHED | " + baseMeta, alert.freq_once_per_bar_close)
    else if evHitTP1
        alert("TP1 (1R) REACHED | " + baseMeta, alert.freq_once_per_bar_close)
    else if evHitSL
        alert("STOP LOSS HIT | " + baseMeta, alert.freq_once_per_bar_close)
    else if evTrailMove
        alert("TRAILING SL MOVED | " + baseMeta, alert.freq_once_per_bar_close)
    else if evTrendFlip
        alert("TREND CHANGED -> " + trendState + " | " + syminfo.ticker + " (" + timeframe.period + ")", alert.freq_once_per_bar_close)
    else if evClosed
        alert("TRADE CLOSED | " + syminfo.ticker + " (" + timeframe.period + ")", alert.freq_once_per_bar_close)

// ============================================================================
// 13. ON-CHART DASHBOARD (TELEMETRY + REAL BACKTEST SUMMARY)
// ============================================================================
string tblPos = switch dashPos
    "Bottom Right" => position.bottom_right
    "Top Left"     => position.top_left
    "Bottom Left"  => position.bottom_left
    => position.top_right

string tblSz = switch dashSize
    "Tiny"   => size.tiny
    "Normal" => size.normal
    => size.small

color colHdr = dashTheme == "Slate Blue" ? color.new(#0f172a, 5) : dashTheme == "Classic Dark" ? color.new(#111827, 5) : color.new(#090d16, 4)
color colBg  = dashTheme == "Slate Blue" ? color.new(#1e293b, 8) : color.new(#060a12, 6)
color colBdr = dashTheme == "Slate Blue" ? color.new(#475569, 40) : color.new(#f59e0b, 40)

var table dash = table.new(tblPos, 2, 19, bgcolor = colBg, border_width = 1, border_color = color.new(#334155, 45), frame_color = colBdr, frame_width = 1)

if showDashboard and barstate.islast
    string posStatusStr = strategy.position_size > 0 ? "OPEN LONG" : strategy.position_size < 0 ? "OPEN SHORT" : "FLAT"
    color  posStatusCol = strategy.position_size > 0 ? #10b981 : strategy.position_size < 0 ? #f43f5e : #94a3b8
    float  openPnl      = strategy.position_size != 0 ? strategy.openprofit : 0.0
    int    totClosed    = strategy.closedtrades
    float  totWR        = totClosed > 0 ? (float(strategy.wintrades) / float(totClosed)) * 100.0 : 0.0
    float  avgR         = totClosed > 0 ? (sumRealizedR / float(totClosed)) : 0.0
    float  pf           = strategy.grossloss != 0 ? (strategy.grossprofit / math.abs(strategy.grossloss)) : (strategy.grossprofit > 0 ? 99.0 : 0.0)
    string riskStatus   = manualNewsBlock ? "PAUSED (NEWS)" : dailyGuardHit ? "DAILY LIMIT LOCKED" : "ACTIVE GUARD"

    table.cell(dash, 0, 0,  "PAUL TUDOR JONES PRO", text_color = #fbbf24, bgcolor = colHdr, text_size = tblSz)
    table.cell(dash, 1, 0,  syminfo.ticker + " · " + timeframe.period, text_color = color.white, bgcolor = colHdr, text_size = tblSz)

    table.cell(dash, 0, 1,  "Market Trend", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 1,  trendState + (useDailyFilter ? (dailyBullOk ? " (1D↑)" : dailyBearOk ? " (1D↓)" : " (1D×)") : ""), text_color = trendState == "BULLISH" ? #10b981 : trendState == "BEARISH" ? #f43f5e : #fbbf24, text_size = tblSz)

    table.cell(dash, 0, 2,  "Last Signal / Status", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 2,  lastSigTxt + " · " + posStatusStr, text_color = posStatusCol, text_size = tblSz)

    table.cell(dash, 0, 3,  "Rule Score (0-100)", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 3,  str.tostring(activeSignalScore) + "/100 (" + scoreGrade + ")", text_color = activeSignalScore >= minSignalScore ? #34d399 : #94a3b8, text_size = tblSz)

    table.cell(dash, 0, 4,  "SMA " + str.tostring(smaLen), text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 4,  str.tostring(sma200, format.mintick), text_color = #fbbf24, text_size = tblSz)

    table.cell(dash, 0, 5,  "EMA " + str.tostring(emaLen), text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 5,  str.tostring(ema50, format.mintick), text_color = #38bdf8, text_size = tblSz)

    table.cell(dash, 0, 6,  "RSI (" + str.tostring(rsiLen) + ") / ATR (" + str.tostring(atrLen) + ")", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 6,  str.tostring(rsi14, "#.#") + " / " + str.tostring(atr14, format.mintick), text_color = color.white, text_size = tblSz)

    table.cell(dash, 0, 7,  "Entry Price", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 7,  strategy.position_size != 0 and not na(posEntry) ? str.tostring(posEntry, format.mintick) : "—", text_color = #38bdf8, text_size = tblSz)

    table.cell(dash, 0, 8,  "Stop Loss (Active)", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 8,  strategy.position_size != 0 and not na(posCurSL) ? str.tostring(posCurSL, format.mintick) : "—", text_color = #fb7185, text_size = tblSz)

    table.cell(dash, 0, 9,  "TP1 / TP2 / TP3", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 9,  strategy.position_size != 0 and not na(posTP1) ? (str.tostring(posTP1, format.mintick) + " / " + str.tostring(posTP2, format.mintick) + " / " + str.tostring(posTP3, format.mintick)) : "—", text_color = #34d399, text_size = tblSz)

    table.cell(dash, 0, 10, "TP4 (5R Runner)", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 10, strategy.position_size != 0 and not na(posTP4) ? str.tostring(posTP4, format.mintick) : "—", text_color = #fbbf24, text_size = tblSz)

    table.cell(dash, 0, 11, "Risk % / Size", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 11, str.tostring(riskPctEff, "#.##") + "% (" + (strategy.position_size != 0 ? str.tostring(posQty, "#.##") : "—") + ")", text_color = color.white, text_size = tblSz)

    table.cell(dash, 0, 12, "Floating PnL", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 12, (openPnl >= 0 ? "+" : "") + "$" + str.tostring(openPnl, "#.##"), text_color = openPnl >= 0 ? #10b981 : #f43f5e, text_size = tblSz)

    table.cell(dash, 0, 13, "Daily Trades / Risk Guard", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 13, str.tostring(tradesToday) + "/" + str.tostring(maxDailyTrades) + " · " + riskStatus, text_color = dailyGuardHit ? #f43f5e : #34d399, text_size = tblSz)

    table.cell(dash, 0, 14, "Backtest Trades / WR", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 14, str.tostring(totClosed) + "T (" + str.tostring(strategy.wintrades) + "W/" + str.tostring(strategy.losstrades) + "L) · " + str.tostring(totWR, "#.#") + "%", text_color = color.white, text_size = tblSz)

    table.cell(dash, 0, 15, "Net Profit / PF / MaxDD", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 15, "$" + str.tostring(strategy.netprofit, "#.##") + " · PF " + str.tostring(pf, "#.##") + " · DD $" + str.tostring(strategy.max_drawdown, "#.##"), text_color = strategy.netprofit >= 0 ? #34d399 : #fb7185, text_size = tblSz)

    table.cell(dash, 0, 16, "Avg R / R-Hits (1-5R)", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 16, str.tostring(avgR, "#.##") + "R · " + str.tostring(countHit1R) + "/" + str.tostring(countHit2R) + "/" + str.tostring(countHit3R) + "/" + str.tostring(countHit5R), text_color = #fbbf24, text_size = tblSz)

    table.cell(dash, 0, 17, "BUY Perf / SELL Perf", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 17, "B:" + str.tostring(buyTradesCnt) + "T($" + str.tostring(buyNetProfit, "#.#") + ") | S:" + str.tostring(sellTradesCnt) + "T($" + str.tostring(sellNetProfit, "#.#") + ")", text_color = #e2e8f0, text_size = tblSz)

    table.cell(dash, 0, 18, "Evaluation Mode", text_color = #94a3b8, text_size = tblSz)
    table.cell(dash, 1, 18, showRsiPanel ? ("Confirmed Close · RSI " + str.tostring(rsi14, "#.#")) : "Confirmed Close Only (No Repaint)", text_color = #94a3b8, text_size = tblSz)
`;
