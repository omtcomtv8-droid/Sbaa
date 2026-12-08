export const TURTLE_PRO_PINESCRIPT_V6 = `//@version=6
// ============================================================================
// RICHARD DENNIS TURTLE TRADING PRO [Pine Script v6]
// Faithful Original System 1 (20/10) + System 2 (55/20) + Whipsaw Filter
// + Wilder N ATR(20) Volatility Sizing + 0.5N Pyramiding (Max 4 Units)
// + Protective Monotonic Trailing SL + Optional Trend/Momentum Filters (OFF by default)
// Strictly Non-Repainting: [1] Historical Channel Offsets + barstate.isconfirmed
// ============================================================================
strategy(
     title = "Richard Dennis Turtle Trading Pro [v6]",
     shorttitle = "Turtle Pro v6",
     overlay = true,
     initial_capital = 10000,
     default_qty_type = strategy.fixed,
     default_qty_value = 1,
     currency = currency.USD,
     pyramiding = 4,
     commission_type = strategy.commission.percent,
     commission_value = 0.04,
     slippage = 2,
     calc_on_every_tick = false,
     process_orders_on_close = false,
     max_lines_count = 250,
     max_labels_count = 250,
     max_boxes_count = 50
 )

// ============================================================================
// 1. INPUT PARAMETERS
// ============================================================================
grpSys1 = "System 1 — Breakout 20 (Original)"
enableS1          = input.bool(true,  "Enable System 1 (20/10)", group=grpSys1)
s1EntryLen        = input.int(20,     "S1 Entry Breakout Length", minval=5, maxval=200, group=grpSys1)
s1ExitLen         = input.int(10,     "S1 Exit Channel Length",   minval=3, maxval=100, group=grpSys1)
useWhipsawFilter  = input.bool(true,  "Enable Original Whipsaw Filter (Skip S1 after S1 Win)", group=grpSys1)

grpSys2 = "System 2 — Breakout 55 (Fail-Safe)"
enableS2          = input.bool(true,  "Enable System 2 (55/20)", group=grpSys2)
s2EntryLen        = input.int(55,     "S2 Entry Breakout Length", minval=20, maxval=300, group=grpSys2)
s2ExitLen         = input.int(20,     "S2 Exit Channel Length",   minval=5,  maxval=150, group=grpSys2)

grpRisk = "Volatility (N = ATR 20), Stop Loss & Risk Sizing"
atrLen            = input.int(20,     "ATR (N) Period (Wilder)", minval=5, maxval=100, group=grpRisk)
slAtrMult         = input.float(2.0,  "Stop Loss Multiplier (x N)", minval=0.5, maxval=6.0, step=0.25, group=grpRisk)
riskPct           = input.float(1.0,  "Risk Per Unit (% Equity)", minval=0.1, maxval=10.0, step=0.1, group=grpRisk)
maxDailyLossPct   = input.float(3.0,  "Max Daily Drawdown Limit (%)", minval=0.5, maxval=25.0, step=0.5, group=grpRisk)
usePointValSizing = input.bool(true,  "Use Instrument PointValue for Sizing", group=grpRisk)
fallbackLotSize   = input.float(1.0,  "Fallback Fixed Units (if sizing disabled)", minval=0.01, step=0.01, group=grpRisk)

grpPyr = "Pyramiding (Adding Winning Units)"
enablePyramiding  = input.bool(true,  "Enable Turtle Pyramiding", group=grpPyr)
maxUnits          = input.int(4,      "Maximum Units Per Trade", minval=1, maxval=4, group=grpPyr)
pyramidStepN      = input.float(0.5,  "Pyramid Spacing (x N)", minval=0.25, maxval=2.0, step=0.25, group=grpPyr)

grpExit = "Exit & Optional Take Profit"
exitMode          = input.string("Original Donchian Exit", "Exit Management Mode", options=["Original Donchian Exit", "Fixed R-Multiple", "Hybrid (Donchian + R Target)"], group=grpExit)
fixedTpMode       = input.string("OFF", "Optional Fixed Take Profit", options=["OFF", "1R", "2R", "3R"], group=grpExit)

grpFilt = "Optional Market Filters (OFF by Default to Preserve Original Rules)"
useEma50Filter    = input.bool(false, "Require Price vs EMA 50 Alignment", group=grpFilt)
useSma200Filter   = input.bool(false, "Require Price vs SMA 200 Macro Trend", group=grpFilt)
useRsiFilter      = input.bool(false, "Require RSI (14) Momentum Window", group=grpFilt)
rsiBuyMin         = input.float(50.0, "RSI Min for BUY",  minval=20, maxval=70, group=grpFilt)
rsiBuyMax         = input.float(75.0, "RSI Max for BUY",  minval=55, maxval=95, group=grpFilt)
rsiSellMax        = input.float(50.0, "RSI Max for SELL", minval=30, maxval=80, group=grpFilt)
rsiSellMin        = input.float(25.0, "RSI Min for SELL", minval=5,  maxval=45, group=grpFilt)
useAtrVolFilter   = input.bool(false, "Require Minimum Volatility (N >= AvgATR * Mult)", group=grpFilt)
atrVolMult        = input.float(0.8,  "Min ATR Ratio Multiplier", minval=0.2, maxval=2.0, step=0.1, group=grpFilt)
useMtfFilter      = input.bool(false, "Enable Higher-Timeframe (MTF) Trend Alignment", group=grpFilt)
htfTimeframe      = input.timeframe("240", "Higher Timeframe (Non-Repainting)", group=grpFilt)

grpVis = "Chart Overlays & Dynamic Cleanup"
showDonchian20    = input.bool(true,  "Plot Donchian 20 Channel", group=grpVis)
showDonchian55    = input.bool(true,  "Plot Donchian 55 Channel", group=grpVis)
showExitChannels  = input.bool(true,  "Plot Dynamic Exit Channel", group=grpVis)
showTradeLines    = input.bool(true,  "Draw Active Entry / SL / TP / Unit Lines", group=grpVis)
showSignalLabels  = input.bool(true,  "Draw Clean Non-Overlapping Signal Labels", group=grpVis)
maxActiveLineSets = input.int(15,     "Max Historical Line/Label Objects Kept", minval=5, maxval=40, group=grpVis)
labelOffsetMult   = input.float(0.45, "Label Vertical Offset (x ATR)", minval=0.1, maxval=2.0, step=0.05, group=grpVis)

grpDash = "On-Chart Turtle Pro Dashboard"
showDashboard     = input.bool(true,  "Show Dashboard Table", group=grpDash)
dashPosition      = input.string("Top Right", "Dashboard Position", options=["Top Right", "Bottom Right", "Top Left", "Bottom Left"], group=grpDash)
dashTheme         = input.string("Dark Pro", "Dashboard Theme", options=["Dark Pro", "Classic Slate"], group=grpDash)
dashTextSize      = input.string("Small", "Dashboard Font Size", options=["Tiny", "Small", "Normal"], group=grpDash)

// ============================================================================
// 2. NON-REPAINTING INDICATORS & STRICT [1] DONCHIAN CHANNELS
// ============================================================================
nVal       = ta.atr(atrLen)
nPrev      = nVal[1]
avgAtr50   = ta.sma(nVal, 50)[1]

dc20High   = ta.highest(high, s1EntryLen)[1]
dc20Low    = ta.lowest(low, s1EntryLen)[1]
dc55High   = ta.highest(high, s2EntryLen)[1]
dc55Low    = ta.lowest(low, s2EntryLen)[1]

exit10Low  = ta.lowest(low, s1ExitLen)[1]
exit10High = ta.highest(high, s1ExitLen)[1]
exit20Low  = ta.lowest(low, s2ExitLen)[1]
exit20High = ta.highest(high, s2ExitLen)[1]

ema50Val   = ta.ema(close, 50)
sma200Val  = ta.sma(close, 200)
rsi14Val   = ta.rsi(close, 14)

[htfEma50, htfSma200] = request.security(
     syminfo.tickerid,
     htfTimeframe,
     [ta.ema(close, 50)[1], ta.sma(close, 200)[1]],
     gaps = barmerge.gaps_off,
     lookahead = barmerge.lookahead_off
 )

isUptrend   = close > nz(dc55Low) and ema50Val > nz(sma200Val, ema50Val)
isDowntrend = close < nz(dc55High) and ema50Val < nz(sma200Val, ema50Val)
marketRegimeStr = not na(dc55High) and close > dc20High ? "BULL BREAKOUT" :
     not na(dc55Low) and close < dc20Low ? "BEAR BREAKDOWN" :
     isUptrend ? "UPTREND" :
     isDowntrend ? "DOWNTREND" : "RANGING"

bool passBuyFilters = true
bool passSellFilters = true

if useEma50Filter
    passBuyFilters  := passBuyFilters  and (not na(ema50Val) and close > ema50Val)
    passSellFilters := passSellFilters and (not na(ema50Val) and close < ema50Val)

if useSma200Filter
    passBuyFilters  := passBuyFilters  and (not na(sma200Val) and close > sma200Val)
    passSellFilters := passSellFilters and (not na(sma200Val) and close < sma200Val)

if useRsiFilter
    passBuyFilters  := passBuyFilters  and (not na(rsi14Val) and rsi14Val >= rsiBuyMin and rsi14Val <= rsiBuyMax)
    passSellFilters := passSellFilters and (not na(rsi14Val) and rsi14Val <= rsiSellMax and rsi14Val >= rsiSellMin)

if useAtrVolFilter
    bool volOk = not na(nVal) and not na(avgAtr50) and nVal >= (avgAtr50 * atrVolMult)
    passBuyFilters  := passBuyFilters  and volOk
    passSellFilters := passSellFilters and volOk

if useMtfFilter
    bool htfBull = not na(htfEma50) and not na(htfSma200) and htfEma50 > htfSma200
    bool htfBear = not na(htfEma50) and not na(htfSma200) and htfEma50 < htfSma200
    passBuyFilters  := passBuyFilters  and htfBull
    passSellFilters := passSellFilters and htfBear

// ============================================================================
// 3. DAILY DRAWDOWN SAFETY GUARD
// ============================================================================
var float dayStartEquity = strategy.equity
int currentDay = dayofweek(time)
var int lastTrackedDay = -1

if currentDay != lastTrackedDay
    lastTrackedDay := currentDay
    dayStartEquity := strategy.equity

float dailyDrawdownPct = dayStartEquity > 0 ? math.max(0.0, ((dayStartEquity - strategy.equity) / dayStartEquity) * 100.0) : 0.0
bool dailyLossLocked   = dailyDrawdownPct >= maxDailyLossPct

// ============================================================================
// 4. VIRTUAL SYSTEM 1 TRACKER (FAITHFUL RICHARD DENNIS WHIPSAW FILTER)
// ============================================================================
var int   virtDir        = 0
var float virtEntryPrice = na
var float virtStopPrice  = na
var bool  lastS1WasWin   = false

if barstate.isconfirmed and not na(dc20High) and not na(dc20Low) and not na(nVal) and nVal > 0
    if virtDir == 1
        bool hitVirtSL   = low <= virtStopPrice
        bool hitVirtExit = not na(exit10Low) and close < exit10Low
        if hitVirtSL or hitVirtExit
            float virtClosePx = hitVirtSL ? virtStopPrice : close
            lastS1WasWin   := virtClosePx > virtEntryPrice
            virtDir        := 0
            virtEntryPrice := na
            virtStopPrice  := na
    else if virtDir == -1
        bool hitVirtSL   = high >= virtStopPrice
        bool hitVirtExit = not na(exit10High) and close > exit10High
        if hitVirtSL or hitVirtExit
            float virtClosePx = hitVirtSL ? virtStopPrice : close
            lastS1WasWin   := virtClosePx < virtEntryPrice
            virtDir        := 0
            virtEntryPrice := na
            virtStopPrice  := na

    if virtDir == 0
        if close > dc20High
            virtDir        := 1
            virtEntryPrice := close
            virtStopPrice  := close - (slAtrMult * nVal)
        else if close < dc20Low
            virtDir        := -1
            virtEntryPrice := close
            virtStopPrice  := close + (slAtrMult * nVal)

bool whipsawSkipS1 = useWhipsawFilter and lastS1WasWin

// ============================================================================
// 5. POSITION SIZING HELPER (RISK % / 2N STOP DISTANCE)
// ============================================================================
f_calcUnitSize(_nValue) =>
    float equityBase  = math.max(100.0, strategy.equity)
    float riskAmount  = equityBase * (riskPct / 100.0)
    float stopDist    = math.max(_nValue * slAtrMult, syminfo.mintick * 10.0)
    float pointVal    = usePointValSizing ? math.max(1.0, syminfo.pointvalue) : 1.0
    float rawQty      = riskAmount / (stopDist * pointVal)
    float minQty      = math.max(0.01, syminfo.mincontract)
    usePointValSizing ? math.max(minQty, math.round(rawQty * 100.0) / 100.0) : fallbackLotSize

// ============================================================================
// 6. ACTIVE TRADE STATE, PYRAMIDING & S1/S2 PERFORMANCE TRACKING
// ============================================================================
var int   activeSys       = 0
var int   activeDir       = 0
var int   unitsOpen       = 0
var float lastUnitEntry   = na
var float activeSL        = na
var float activeTP        = na
var float entryN          = na
var int   lastPyramidBar  = -1
var string lastSignalStr  = "WAIT"

var int   s1TotalTrades   = 0
var int   s1WinningTrades = 0
var float s1NetProfitUsd  = 0.0
var int   s2TotalTrades   = 0
var int   s2WinningTrades = 0
var float s2NetProfitUsd  = 0.0
var int   prevClosedCount = 0
var int   closingSysTag   = 0

if strategy.closedtrades > prevClosedCount
    int diff = strategy.closedtrades - prevClosedCount
    for idx = 0 to diff - 1
        int tradeIdx = prevClosedCount + idx
        float trProfit = strategy.closedtrades.profit(tradeIdx)
        int sysRef = closingSysTag != 0 ? closingSysTag : activeSys
        if sysRef == 1
            s1TotalTrades   += 1
            s1NetProfitUsd  += trProfit
            if trProfit > 0
                s1WinningTrades += 1
        else if sysRef == 2
            s2TotalTrades   += 1
            s2NetProfitUsd  += trProfit
            if trProfit > 0
                s2WinningTrades += 1
    prevClosedCount := strategy.closedtrades

if strategy.position_size == 0 and activeDir != 0
    activeDir      := 0
    activeSys      := 0
    unitsOpen      := 0
    lastUnitEntry  := na
    activeSL       := na
    activeTP       := na
    entryN         := na
    closingSysTag  := 0

var array<line>  managedLines  = array.new<line>()
var array<label> managedLabels = array.new<label>()
var line activeEntryLine   = na
var line activeSlLine      = na
var line activeTpLine      = na
var line activePyramidLine = na

f_pushManagedLine(_ln) =>
    array.push(managedLines, _ln)
    if array.size(managedLines) > maxActiveLineSets * 4
        line oldest = array.shift(managedLines)
        line.delete(oldest)

f_pushManagedLabel(_lb) =>
    array.push(managedLabels, _lb)
    if array.size(managedLabels) > maxActiveLineSets * 3
        label oldest = array.shift(managedLabels)
        label.delete(oldest)

// ============================================================================
// 7. ENTRY, PYRAMIDING & EXIT EXECUTION (CONFIRMED BARS ONLY)
// ============================================================================
float tpMult = fixedTpMode == "1R" ? 1.0 : fixedTpMode == "2R" ? 2.0 : fixedTpMode == "3R" ? 3.0 : 0.0
bool useFixedTp  = (exitMode == "Fixed R-Multiple" or exitMode == "Hybrid (Donchian + R Target)") and tpMult > 0.0
bool useDonchExit = exitMode == "Original Donchian Exit" or exitMode == "Hybrid (Donchian + R Target)"

float activeExitChanLong  = activeSys == 1 ? exit10Low  : exit20Low
float activeExitChanShort = activeSys == 1 ? exit10High : exit20High

bool canEvaluate = barstate.isconfirmed and not na(nVal) and nVal > 0 and not na(dc20High) and not na(dc20Low)

if canEvaluate
    if strategy.position_size > 0
        bool donchExitLong = useDonchExit and not na(activeExitChanLong) and close < activeExitChanLong
        bool tpHitLong     = useFixedTp and not na(activeTP) and close >= activeTP
        bool slHitLong     = not na(activeSL) and close <= activeSL

        if slHitLong or donchExitLong or tpHitLong
            closingSysTag := activeSys
            string exitReason = slHitLong ? "SL 2N" : tpHitLong ? ("TP " + fixedTpMode) : (activeSys == 1 ? "Exit 10" : "Exit 20")
            strategy.close_all(comment = exitReason)
            lastSignalStr := "EXIT LONG (" + exitReason + ")"
            if showSignalLabels
                label lbExit = label.new(bar_index, high + nVal * labelOffsetMult, exitReason, color = slHitLong ? color.new(#e11d48, 15) : color.new(#0284c7, 15), textcolor = color.white, style = label.style_label_down, size = size.tiny)
                f_pushManagedLabel(lbExit)

    else if strategy.position_size < 0
        bool donchExitShort = useDonchExit and not na(activeExitChanShort) and close > activeExitChanShort
        bool tpHitShort     = useFixedTp and not na(activeTP) and close <= activeTP
        bool slHitShort     = not na(activeSL) and close >= activeSL

        if slHitShort or donchExitShort or tpHitShort
            closingSysTag := activeSys
            string exitReason = slHitShort ? "SL 2N" : tpHitShort ? ("TP " + fixedTpMode) : (activeSys == 1 ? "Exit 10" : "Exit 20")
            strategy.close_all(comment = exitReason)
            lastSignalStr := "EXIT SHORT (" + exitReason + ")"
            if showSignalLabels
                label lbExit = label.new(bar_index, low - nVal * labelOffsetMult, exitReason, color = slHitShort ? color.new(#e11d48, 15) : color.new(#0284c7, 15), textcolor = color.white, style = label.style_label_up, size = size.tiny)
                f_pushManagedLabel(lbExit)

    if enablePyramiding and strategy.position_size > 0 and activeDir == 1 and unitsOpen < maxUnits and bar_index > lastPyramidBar and not dailyLossLocked
        float nextAddLong = lastUnitEntry + (pyramidStepN * nz(entryN, nVal))
        bool isProfitable = strategy.openprofit > 0 and close > strategy.position_avg_price
        if close >= nextAddLong and isProfitable
            float addQty = f_calcUnitSize(nVal)
            int nextUnitNum = unitsOpen + 1
            string uid = "L_U" + str.tostring(nextUnitNum)
            strategy.entry(uid, strategy.long, qty = addQty, comment = "Add Unit " + str.tostring(nextUnitNum))
            unitsOpen      := nextUnitNum
            lastUnitEntry  := close
            lastPyramidBar := bar_index
            float candidateSL = close - (slAtrMult * nVal)
            activeSL       := math.max(nz(activeSL, candidateSL), candidateSL)
            if useFixedTp
                activeTP := strategy.position_avg_price + (tpMult * slAtrMult * nz(entryN, nVal))
            for u = 1 to nextUnitNum
                string uName = "L_U" + str.tostring(u)
                strategy.exit("SL_" + uName, from_entry = uName, stop = activeSL, limit = useFixedTp ? activeTP : na)
            lastSignalStr := "BUY ADD U" + str.tostring(nextUnitNum)
            if showSignalLabels
                label lbU = label.new(bar_index, low - nVal * labelOffsetMult, "U" + str.tostring(nextUnitNum), color = color.new(#059669, 10), textcolor = color.white, style = label.style_label_up, size = size.tiny)
                f_pushManagedLabel(lbU)

    else if enablePyramiding and strategy.position_size < 0 and activeDir == -1 and unitsOpen < maxUnits and bar_index > lastPyramidBar and not dailyLossLocked
        float nextAddShort = lastUnitEntry - (pyramidStepN * nz(entryN, nVal))
        bool isProfitable  = strategy.openprofit > 0 and close < strategy.position_avg_price
        if close <= nextAddShort and isProfitable
            float addQty = f_calcUnitSize(nVal)
            int nextUnitNum = unitsOpen + 1
            string uid = "S_U" + str.tostring(nextUnitNum)
            strategy.entry(uid, strategy.short, qty = addQty, comment = "Add Unit " + str.tostring(nextUnitNum))
            unitsOpen      := nextUnitNum
            lastUnitEntry  := close
            lastPyramidBar := bar_index
            float candidateSL = close + (slAtrMult * nVal)
            activeSL       := math.min(nz(activeSL, candidateSL), candidateSL)
            if useFixedTp
                activeTP := strategy.position_avg_price - (tpMult * slAtrMult * nz(entryN, nVal))
            for u = 1 to nextUnitNum
                string uName = "S_U" + str.tostring(u)
                strategy.exit("SL_" + uName, from_entry = uName, stop = activeSL, limit = useFixedTp ? activeTP : na)
            lastSignalStr := "SELL ADD U" + str.tostring(nextUnitNum)
            if showSignalLabels
                label lbU = label.new(bar_index, high + nVal * labelOffsetMult, "U" + str.tostring(nextUnitNum), color = color.new(#e11d48, 10), textcolor = color.white, style = label.style_label_down, size = size.tiny)
                f_pushManagedLabel(lbU)

    if strategy.position_size == 0 and not dailyLossLocked
        bool s1BuyBreak  = enableS1 and not whipsawSkipS1 and not na(dc20High) and close > dc20High and close > open
        bool s2BuyBreak  = enableS2 and not na(dc55High) and close > dc55High and close > open
        bool s1SellBreak = enableS1 and not whipsawSkipS1 and not na(dc20Low)  and close < dc20Low  and close < open
        bool s2SellBreak = enableS2 and not na(dc55Low)  and close < dc55Low  and close < open

        bool triggerBuy  = (s1BuyBreak or s2BuyBreak) and passBuyFilters
        bool triggerSell = (s1SellBreak or s2SellBreak) and passSellFilters and not triggerBuy

        if triggerBuy
            int sysChosen = s2BuyBreak and not s1BuyBreak ? 2 : 1
            float unitQty = f_calcUnitSize(nVal)
            float initSL  = close - (slAtrMult * nVal)
            float initTP  = useFixedTp ? (close + (tpMult * slAtrMult * nVal)) : na

            activeSys      := sysChosen
            activeDir      := 1
            unitsOpen      := 1
            lastUnitEntry  := close
            activeSL       := initSL
            activeTP       := initTP
            entryN         := nVal
            lastPyramidBar := bar_index
            closingSysTag  := sysChosen
            lastSignalStr  := sysChosen == 1 ? "BUY (S1-20)" : "BUY (S2-55)"

            strategy.entry("L_U1", strategy.long, qty = unitQty, comment = lastSignalStr)
            strategy.exit("SL_L_U1", from_entry = "L_U1", stop = initSL, limit = useFixedTp ? initTP : na)

            if showSignalLabels
                label lbBuy = label.new(bar_index, low - nVal * labelOffsetMult, sysChosen == 1 ? "BUY S1" : "BUY S2", color = color.new(#10b981, 0), textcolor = color.white, style = label.style_label_up, size = size.small)
                f_pushManagedLabel(lbBuy)

            if showTradeLines
                activeEntryLine := line.new(bar_index, close, bar_index + 5, close, color = color.new(#38bdf8, 10), width = 2, style = line.style_solid)
                activeSlLine    := line.new(bar_index, initSL, bar_index + 5, initSL, color = color.new(#f43f5e, 10), width = 2, style = line.style_dashed)
                f_pushManagedLine(activeEntryLine)
                f_pushManagedLine(activeSlLine)
                if useFixedTp and not na(initTP)
                    activeTpLine := line.new(bar_index, initTP, bar_index + 5, initTP, color = color.new(#10b981, 15), width = 1, style = line.style_dotted)
                    f_pushManagedLine(activeTpLine)
                if enablePyramiding and maxUnits > 1
                    float nextPyrPx = close + (pyramidStepN * nVal)
                    activePyramidLine := line.new(bar_index, nextPyrPx, bar_index + 5, nextPyrPx, color = color.new(#f59e0b, 20), width = 1, style = line.style_dashed)
                    f_pushManagedLine(activePyramidLine)

        else if triggerSell
            int sysChosen = s2SellBreak and not s1SellBreak ? 2 : 1
            float unitQty = f_calcUnitSize(nVal)
            float initSL  = close + (slAtrMult * nVal)
            float initTP  = useFixedTp ? (close - (tpMult * slAtrMult * nVal)) : na

            activeSys      := sysChosen
            activeDir      := -1
            unitsOpen      := 1
            lastUnitEntry  := close
            activeSL       := initSL
            activeTP       := initTP
            entryN         := nVal
            lastPyramidBar := bar_index
            closingSysTag  := sysChosen
            lastSignalStr  := sysChosen == 1 ? "SELL (S1-20)" : "SELL (S2-55)"

            strategy.entry("S_U1", strategy.short, qty = unitQty, comment = lastSignalStr)
            strategy.exit("SL_S_U1", from_entry = "S_U1", stop = initSL, limit = useFixedTp ? initTP : na)

            if showSignalLabels
                label lbSell = label.new(bar_index, high + nVal * labelOffsetMult, sysChosen == 1 ? "SELL S1" : "SELL S2", color = color.new(#f43f5e, 0), textcolor = color.white, style = label.style_label_down, size = size.small)
                f_pushManagedLabel(lbSell)

            if showTradeLines
                activeEntryLine := line.new(bar_index, close, bar_index + 5, close, color = color.new(#38bdf8, 10), width = 2, style = line.style_solid)
                activeSlLine    := line.new(bar_index, initSL, bar_index + 5, initSL, color = color.new(#f43f5e, 10), width = 2, style = line.style_dashed)
                f_pushManagedLine(activeEntryLine)
                f_pushManagedLine(activeSlLine)
                if useFixedTp and not na(initTP)
                    activeTpLine := line.new(bar_index, initTP, bar_index + 5, initTP, color = color.new(#10b981, 15), width = 1, style = line.style_dotted)
                    f_pushManagedLine(activeTpLine)
                if enablePyramiding and maxUnits > 1
                    float nextPyrPx = close - (pyramidStepN * nVal)
                    activePyramidLine := line.new(bar_index, nextPyrPx, bar_index + 5, nextPyrPx, color = color.new(#f59e0b, 20), width = 1, style = line.style_dashed)
                    f_pushManagedLine(activePyramidLine)

if showTradeLines and strategy.position_size != 0
    if not na(activeEntryLine)
        line.set_xy1(activeEntryLine, line.get_x1(activeEntryLine), strategy.position_avg_price)
        line.set_xy2(activeEntryLine, bar_index + 3, strategy.position_avg_price)
    if not na(activeSlLine) and not na(activeSL)
        line.set_xy1(activeSlLine, line.get_x1(activeSlLine), activeSL)
        line.set_xy2(activeSlLine, bar_index + 3, activeSL)
    if not na(activeTpLine) and not na(activeTP)
        line.set_xy1(activeTpLine, line.get_x1(activeTpLine), activeTP)
        line.set_xy2(activeTpLine, bar_index + 3, activeTP)
    if not na(activePyramidLine) and not na(lastUnitEntry) and unitsOpen < maxUnits
        float nextPx = activeDir == 1 ? (lastUnitEntry + pyramidStepN * nz(entryN, nVal)) : (lastUnitEntry - pyramidStepN * nz(entryN, nVal))
        line.set_xy1(activePyramidLine, line.get_x1(activePyramidLine), nextPx)
        line.set_xy2(activePyramidLine, bar_index + 3, nextPx)

// ============================================================================
// 8. GLOBAL CHANNEL PLOTS (STRICTLY GLOBAL SCOPE FOR PINE v6)
// ============================================================================
plot(showDonchian20 and enableS1 ? dc20High : na, "Donchian 20 Upper", color = color.new(#10b981, 35), linewidth = 1)
plot(showDonchian20 and enableS1 ? dc20Low  : na, "Donchian 20 Lower", color = color.new(#f43f5e, 35), linewidth = 1)

plot(showDonchian55 and enableS2 ? dc55High : na, "Donchian 55 Upper", color = color.new(#38bdf8, 45), linewidth = 2)
plot(showDonchian55 and enableS2 ? dc55Low  : na, "Donchian 55 Lower", color = color.new(#f59e0b, 45), linewidth = 2)

float plottedExit = strategy.position_size > 0 ? activeExitChanLong : strategy.position_size < 0 ? activeExitChanShort : na
plot(showExitChannels ? plottedExit : na, "Active Turtle Exit Channel", color = color.new(#a855f7, 20), linewidth = 2, style = plot.style_stepline)

// ============================================================================
// 9. NON-REPAINTING ALERTS
// ============================================================================
bool isLongEntryBar  = strategy.position_size > 0 and strategy.position_size[1] == 0
bool isShortEntryBar = strategy.position_size < 0 and strategy.position_size[1] == 0
bool isPyramidAddBar = unitsOpen > nz(unitsOpen[1], 0) and unitsOpen > 1
bool isExitBar       = strategy.position_size == 0 and strategy.position_size[1] != 0

alertcondition(isLongEntryBar,  title="Turtle BUY Breakout",   message="TURTLE PRO: Confirmed BUY breakout entry on {{ticker}} ({{interval}})")
alertcondition(isShortEntryBar, title="Turtle SELL Breakout",  message="TURTLE PRO: Confirmed SELL breakout entry on {{ticker}} ({{interval}})")
alertcondition(isPyramidAddBar, title="Turtle Pyramid Unit",   message="TURTLE PRO: Added Pyramid Unit on {{ticker}} ({{interval}})")
alertcondition(isExitBar,       title="Turtle Exit / SL",      message="TURTLE PRO: Position closed (Exit Channel / SL) on {{ticker}}")

if barstate.isconfirmed
    if isLongEntryBar
        alert("TURTLE PRO BUY " + syminfo.ticker + " @ " + str.tostring(close, format.mintick) + " | SL: " + str.tostring(activeSL, format.mintick), alert.freq_once_per_bar_close)
    else if isShortEntryBar
        alert("TURTLE PRO SELL " + syminfo.ticker + " @ " + str.tostring(close, format.mintick) + " | SL: " + str.tostring(activeSL, format.mintick), alert.freq_once_per_bar_close)
    else if isPyramidAddBar
        alert("TURTLE PRO ADD UNIT " + str.tostring(unitsOpen) + " on " + syminfo.ticker + " | Trailing SL: " + str.tostring(activeSL, format.mintick), alert.freq_once_per_bar_close)
    else if isExitBar
        alert("TURTLE PRO EXIT on " + syminfo.ticker + " @ " + str.tostring(close, format.mintick), alert.freq_once_per_bar_close)

// ============================================================================
// 10. ON-CHART TURTLE DASHBOARD TABLE
// ============================================================================
string tblPos = switch dashPosition
    "Bottom Right" => position.bottom_right
    "Top Left"     => position.top_left
    "Bottom Left"  => position.bottom_left
    => position.top_right

string tblTxtSize = switch dashTextSize
    "Tiny"   => size.tiny
    "Normal" => size.normal
    => size.small

color bgHeader = dashTheme == "Dark Pro" ? color.new(#0b1220, 5) : color.new(#1e293b, 5)
color bgRow    = dashTheme == "Dark Pro" ? color.new(#060a12, 8) : color.new(#0f172a, 8)
color borderC  = color.new(#334155, 45)

var table dash = table.new(tblPos, 2, 14, bgcolor = bgRow, border_width = 1, border_color = borderC, frame_color = color.new(#f59e0b, 40), frame_width = 1)

if showDashboard and barstate.islast
    float s1WR = s1TotalTrades > 0 ? (float(s1WinningTrades) / float(s1TotalTrades)) * 100.0 : 0.0
    float s2WR = s2TotalTrades > 0 ? (float(s2WinningTrades) / float(s2TotalTrades)) * 100.0 : 0.0
    string tradeStatusTxt = strategy.position_size > 0 ? "OPEN LONG" : strategy.position_size < 0 ? "OPEN SHORT" : "FLAT (WAIT)"
    color tradeStatusCol  = strategy.position_size > 0 ? #10b981 : strategy.position_size < 0 ? #f43f5e : #94a3b8
    string entrySysTxt    = activeSys == 1 ? "System 1 (20)" : activeSys == 2 ? "System 2 (55)" : (whipsawSkipS1 ? "S1 Skipped -> S2 Watch" : "Standby (S1/S2)")
    string entryPxTxt     = strategy.position_size != 0 ? str.tostring(strategy.position_avg_price, format.mintick) : "—"
    string slPxTxt        = strategy.position_size != 0 and not na(activeSL) ? str.tostring(activeSL, format.mintick) : "—"
    float floatPnl        = strategy.position_size != 0 ? strategy.openprofit : 0.0
    color pnlCol          = floatPnl > 0 ? #10b981 : floatPnl < 0 ? #f43f5e : #cbd5e1

    table.cell(dash, 0, 0, "RICHARD DENNIS TURTLE PRO", text_color = #fbbf24, bgcolor = bgHeader, text_size = tblTxtSize)
    table.cell(dash, 1, 0, syminfo.ticker, text_color = color.white, bgcolor = bgHeader, text_size = tblTxtSize)
    table.cell(dash, 0, 1, "Market State", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 1, marketRegimeStr, text_color = color.white, text_size = tblTxtSize)
    table.cell(dash, 0, 2, "Trade Status", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 2, tradeStatusTxt, text_color = tradeStatusCol, text_size = tblTxtSize)
    table.cell(dash, 0, 3, "Last Signal", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 3, lastSignalStr, text_color = #e2e8f0, text_size = tblTxtSize)
    table.cell(dash, 0, 4, "Entry System", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 4, entrySysTxt, text_color = #38bdf8, text_size = tblTxtSize)
    table.cell(dash, 0, 5, "N (ATR " + str.tostring(atrLen) + ")", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 5, str.tostring(nVal, format.mintick), text_color = #fbbf24, text_size = tblTxtSize)
    table.cell(dash, 0, 6, "Entry / Avg Price", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 6, entryPxTxt, text_color = color.white, text_size = tblTxtSize)
    table.cell(dash, 0, 7, "Stop Loss (2N)", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 7, slPxTxt, text_color = #fb7185, text_size = tblTxtSize)
    table.cell(dash, 0, 8, "Open Units", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 8, str.tostring(unitsOpen) + " / " + str.tostring(maxUnits), text_color = #34d399, text_size = tblTxtSize)
    table.cell(dash, 0, 9, "Floating PnL", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 9, (floatPnl >= 0 ? "+" : "") + "$" + str.tostring(floatPnl, "#.##"), text_color = pnlCol, text_size = tblTxtSize)
    table.cell(dash, 0, 10, "Risk / Unit Size", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 10, str.tostring(riskPct, "#.#") + "% (" + str.tostring(f_calcUnitSize(nVal), "#.##") + ")", text_color = #e2e8f0, text_size = tblTxtSize)
    table.cell(dash, 0, 11, "Whipsaw / Exit", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 11, (whipsawSkipS1 ? "S1 SKIP" : "S1 READY") + " · " + exitMode, text_color = whipsawSkipS1 ? #fbbf24 : #34d399, text_size = tblTxtSize)
    table.cell(dash, 0, 12, "System 1 (20) Stats", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 12, str.tostring(s1TotalTrades) + "T · WR " + str.tostring(s1WR, "#.#") + "% · $" + str.tostring(s1NetProfitUsd, "#.##"), text_color = s1NetProfitUsd >= 0 ? #34d399 : #fb7185, text_size = tblTxtSize)
    table.cell(dash, 0, 13, "System 2 (55) Stats", text_color = #94a3b8, text_size = tblTxtSize)
    table.cell(dash, 1, 13, str.tostring(s2TotalTrades) + "T · WR " + str.tostring(s2WR, "#.#") + "% · $" + str.tostring(s2NetProfitUsd, "#.##"), text_color = s2NetProfitUsd >= 0 ? #34d399 : #fb7185, text_size = tblTxtSize)
`;
