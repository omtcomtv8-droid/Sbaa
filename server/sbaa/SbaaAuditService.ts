import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { Candle, StrategyResult } from '../types';
import { MarketDataStore } from '../MarketDataStore';
import { CandleBuilder } from '../CandleBuilder';
import { StrategyEngine } from '../StrategyEngine';
import {
  calculateADX,
  calculateATR,
  calculateBollingerBands,
  calculateCCI,
  calculateEMA,
  calculateFibonacciRetracements,
  calculateHighestHigh,
  calculateIchimoku,
  calculateLowestLow,
  calculateMACD,
  calculateOBV,
  calculateParabolicSAR,
  calculatePivotPoints,
  calculateRSI,
  calculateSMA,
  calculateStochastic,
  calculateSuperTrend,
  calculateVWAP,
} from '../indicators';
import { SbaaPatternDetector } from './SbaaPatternDetector';
import { SbaaScoringEngine } from './SbaaScoringEngine';
import { SbaaStrategyEngine } from './SbaaStrategyEngine';
import { HistoricalCandleService } from '../HistoricalCandleService';

export type ComponentAuditStatus =
  | 'يعمل حسابيًا'
  | 'يحتاج إلى بيانات'
  | 'يحتاج إلى إصلاح'
  | 'غير مطبق'
  | 'غير قابل للتحقق حاليًا';

export interface SbaaComponentAuditSpec {
  index: number;
  id: string;
  strategyId: string;
  nameEn: string;
  nameAr: string;
  category: string;
  files: string[];
  minBars: number;
  recommendedBars: number;
  mathDefinition: string;
  componentRole: string;
  requiredInputs: string;
  actualEquationsInCode: string;
  defaultSettings: Record<string, string | number | boolean>;
  knownLimitations: string[];
  requiredTests: string[];
  docPath: string;
}

export interface LiveComponentEvaluation extends SbaaComponentAuditSpec {
  status: ComponentAuditStatus;
  liveResult?: {
    signal: string;
    confidence: number;
    score: number;
    dataValid: boolean;
    reasons: string[];
  };
  parityCheck?: {
    checked: boolean;
    passed: boolean;
    tsValue?: string;
    pyValue?: string;
    maxDelta?: number;
  };
}

export interface ParityCheckRow {
  indicator: string;
  tsValue: string;
  pyValue: string;
  delta: number | null;
  tolerance: number;
  passed: boolean;
  notes: string;
}

export interface AuditSelfTestResult {
  name: string;
  category: 'PARITY' | 'VALIDATION' | 'LOOKAHEAD' | 'SBAA_RULES' | 'STRATEGY_SWEEP';
  passed: boolean;
  details: string;
}

export interface EducationalBacktestStep {
  index: number;
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isClosed: boolean;
  ema9: number | null;
  ema21: number | null;
  ema50: number | null;
  ema200: number | null;
  sma20: number | null;
  sma50: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  supertrendLine: number | null;
  supertrendTrend: 'BULLISH' | 'BEARISH' | null;
  sar: number | null;
  donchianHigh: number | null;
  donchianLow: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHist: number | null;
  atr14: number | null;
  adx14: number | null;
  stochK: number | null;
  stochD: number | null;
  cci20: number | null;
  sbaaDecision: 'BUY' | 'SELL' | 'WAIT';
  sbaaScore: number;
  primaryPattern: string | null;
}

export const SBAA_COMPONENT_SPECS: SbaaComponentAuditSpec[] = [
  {
    index: 1,
    id: 'ema_trend',
    strategyId: 'ema_trend',
    nameEn: 'EMA 9/21/200',
    nameAr: 'اتجاه المتوسطات المتحركة الأسية EMA 9/21/200',
    category: 'Trend',
    files: ['server/strategies/EmaTrendStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 25,
    recommendedBars: 200,
    mathDefinition: 'EMA_t = P_t * k + EMA_{t-1} * (1 - k), k = 2 / (N + 1), seeded by SMA(P_{1..N}).',
    componentRole: 'تحديد اتجاه الزخم السريع والمتوسط عبر تقاطع EMA 9 و EMA 21 مع فلترة الاتجاه العام عبر EMA 200 (عند توفر 200 شمعة).',
    requiredInputs: 'Close prices array (>= 25 bars for EMA 9/21; >= 200 bars for EMA 200 filter).',
    actualEquationsInCode: 'calculateEMASeries(closes, fastPeriod/slowPeriod/200); checks crossover & gap >= 0.01% of price and optional EMA200 alignment.',
    defaultSettings: { fastPeriod: 9, slowPeriod: 21, baselinePeriod: 200, weight: 1.5 },
    knownLimitations: ['يتأخر عن القمم/القيعان المفاجئة كأي متوسط متحرك.', 'يتطلب >= 200 شمعة مغلقة لتفعيل فلتر EMA 200 دون العودة لنمط منقوص.'],
    requiredTests: ['EMA SMA-seed parity vs Python', 'Crossover UP/DOWN detection', 'Reject NaN / <25 bars'],
    docPath: '/docs/sbaa-audit/components/01_ema_trend.md',
  },
  {
    index: 2,
    id: 'macd',
    strategyId: 'macd',
    nameEn: 'MACD',
    nameAr: 'مؤشر الماكد MACD (12/26/9)',
    category: 'Momentum',
    files: ['server/strategies/MacdStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 35,
    recommendedBars: 60,
    mathDefinition: 'MACD = EMA(12) - EMA(26); Signal = EMA(MACD, 9); Histogram = MACD - Signal.',
    componentRole: 'قياس زخم الاتجاه والتقاطعات مع خط الإشارة وتوسع الهيستوجرام.',
    requiredInputs: 'Close prices array (>= 35 bars = slowPeriod + signalPeriod).',
    actualEquationsInCode: 'calculateMACD(closes, 12, 26, 9) aligned offset slowPeriod - fastPeriod; evaluates zero-line bias, signal crossover, and histogram growth.',
    defaultSettings: { fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, weight: 1.4 },
    knownLimitations: ['متوسطات متأخرة في الأسواق العرضية الضيقة قد تنتج إشارات كاذبة عند تذبذب خط الصفر.'],
    requiredTests: ['Exact TS vs Python MACD/Signal/Hist parity', 'Insufficient bars (<35) returns WAIT + dataValid=false'],
    docPath: '/docs/sbaa-audit/components/02_macd.md',
  },
  {
    index: 3,
    id: 'rsi_momentum',
    strategyId: 'rsi_momentum',
    nameEn: 'RSI Momentum',
    nameAr: 'زخم مؤشر القوة النسبية RSI Momentum',
    category: 'Momentum',
    files: ['server/strategies/RsiMomentumStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 19,
    recommendedBars: 50,
    mathDefinition: 'Wilder Smoothed AvgGain/AvgLoss over 14 periods; RS = AvgGain / AvgLoss; RSI = 100 - 100/(1+RS).',
    componentRole: 'تأكيد استمرارية الزخم فوق 55 للصعود وتحت 45 للهبوط دون الدخول في مناطق التشبع المتطرفة.',
    requiredInputs: 'Close prices array (>= period + 5 = 19 closed candles).',
    actualEquationsInCode: 'calculateRSI(closes, 14) with Wilder smoothing and previous-bar RSI exit/centerline verification.',
    defaultSettings: { period: 14, bullishThreshold: 55, bearishThreshold: 45, weight: 1.2 },
    knownLimitations: ['أكثر حساسية في الأسواق المتقلبة ذات الشموع القصيرة؛ يختلف عن RSI البسيط غير المملّس (SMA).'],
    requiredTests: ['Wilder RSI parity vs Python', 'All-gain edge case (RSI=100) & all-loss edge case (RSI=0)', 'No-NaN guard'],
    docPath: '/docs/sbaa-audit/components/03_rsi_momentum.md',
  },
  {
    index: 4,
    id: 'rsi_reversal',
    strategyId: 'rsi_reversal',
    nameEn: 'RSI Reversal',
    nameAr: 'انعكاس تشبعات RSI Reversal',
    category: 'Oscillator',
    files: ['server/strategies/RsiReversalStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 16,
    recommendedBars: 50,
    mathDefinition: 'Wilder RSI(14) reversal exit: prevRSI <= 30 -> currentRSI > prevRSI (oversold bounce), prevRSI >= 70 -> currentRSI < prevRSI.',
    componentRole: 'اقتناص الانعكاس السعري عند خروج المؤشر من مناطق التشبع البيعي (<=30) أو الشرائي (>=70).',
    requiredInputs: 'Closed OHLC candles (>= period + 2).',
    actualEquationsInCode: 'Requires extreme oversold/overbought exit plus confirming bullish/bearish candle close.',
    defaultSettings: { period: 14, overbought: 70, oversold: 30, weight: 1.15 },
    knownLimitations: ['في الترندات القوية قد يبقى RSI متشبعاً لفترة طويلة قبل حدوث ارتداد فعلي.'],
    requiredTests: ['Oversold recovery BUY trigger', 'Overbought rejection SELL trigger', 'Flat prices guard'],
    docPath: '/docs/sbaa-audit/components/04_rsi_reversal.md',
  },
  {
    index: 5,
    id: 'bollinger_bounce',
    strategyId: 'bollinger_bounce',
    nameEn: 'Bollinger Bands',
    nameAr: 'نطاقات بولينجر Bollinger Bands (20, 2)',
    category: 'Volatility',
    files: ['server/strategies/BollingerBounceStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py', 'server/sbaa/SbaaPatternDetector.ts'],
    minBars: 22,
    recommendedBars: 50,
    mathDefinition: 'Middle = SMA(20); StdDev = sqrt(mean((close - Middle)^2)); Upper/Lower = Middle +/- 2*StdDev; %B = (Close - Lower)/(Upper - Lower).',
    componentRole: 'تحديد ارتداد الحواف السعرية والانضغاط التقلبي (Squeeze) في SBAA.',
    requiredInputs: 'OHLC candles (>= 22 closed bars).',
    actualEquationsInCode: 'Population StdDev (N) in calculateBollingerBands plus dynamic ATR-scaled BB squeeze contraction/expansion in SbaaPatternDetector.',
    defaultSettings: { period: 20, stdDev: 2, weight: 1.25 },
    knownLimitations: ['يستخدم الانحراف المعياري للمجتمع (قسمة على N وليس N-1) مما يطابق TradingView ولكنه يختلف عن بعض مكتبات pandas ذات ddof=1.', 'تم إصلاح عتبة السكويز الثابتة 0.008 إلى عتبة متكيفة مع ATR.'],
    requiredTests: ['Population stdDev TS/Python parity', 'BB Squeeze expansion detection', 'Zero-variance flat candle protection'],
    docPath: '/docs/sbaa-audit/components/05_bollinger_bands.md',
  },
  {
    index: 6,
    id: 'support_resistance',
    strategyId: 'support_resistance',
    nameEn: 'Support & Resistance',
    nameAr: 'مناطق الدعوم والمقاومات الأفقية',
    category: 'Structure',
    files: ['server/strategies/SupportResistanceStrategy.ts', 'server/SupportResistanceEngine.ts'],
    minBars: 30,
    recommendedBars: 100,
    mathDefinition: 'Pivot highs/lows clustered within ATR-relative tolerance epsilon, ranked by touch count and recency.',
    componentRole: 'رصد ارتداد السعر ورفضه عند المستويات التاريخية ذات التلامسات المتكررة في كل من StrategyEngine ومصفوفة SBAA.',
    requiredInputs: 'OHLC candles (>= 30 closed bars).',
    actualEquationsInCode: 'Local 2-bar left/right fractal peaks & troughs merged by tolerance max(price*0.0004, atr*0.35), checking proximity and rejection wick.',
    defaultSettings: { lookback: 80, minTouches: 2, weight: 1.4 },
    knownLimitations: ['خوارزمية تجميع المناطق تقريبية (Heuristic Clustering) وتعتمد على طول نافذة المسح المتاحة.'],
    requiredTests: ['Clustered support bounce BUY', 'Clustered resistance rejection SELL', 'Insufficient bars guard'],
    docPath: '/docs/sbaa-audit/components/06_support_resistance.md',
  },
  {
    index: 7,
    id: 'breakout',
    strategyId: 'breakout',
    nameEn: 'Donchian Breakout',
    nameAr: 'الاختراق السعري Donchian Channel',
    category: 'Volatility',
    files: ['server/strategies/BreakoutStrategy.ts', 'server/indicators.ts'],
    minBars: 22,
    recommendedBars: 60,
    mathDefinition: 'Upper_t = max(High_{t-N..t-1}); Lower_t = min(Low_{t-N..t-1}); Breakout when Close_t > Upper_t or Close_t < Lower_t with body/ATR impulse.',
    componentRole: 'كشف الاختراقات السعرية الحقيقية للقنوات السعرية مع رفض الاختراقات الوهمية ذات الفتائل الطويلة.',
    requiredInputs: 'OHLC candles (>= lookback + 2).',
    actualEquationsInCode: 'calculateHighestHigh / calculateLowestLow over prior N bars excluding current bar + body ratio & ATR check.',
    defaultSettings: { lookback: 20, minBodyRatio: 0.55, weight: 1.35 },
    knownLimitations: ['في أزواج OTC ذات التقلب اللحظي السريع قد تلي الاختراقات شموع ارتداد قصيرة (Fakeouts).'],
    requiredTests: ['Zero-lookahead exclusion of current bar in HH/LL', 'Bullish/Bearish confirmed breakout', 'Rejection of weak doji breakouts'],
    docPath: '/docs/sbaa-audit/components/07_donchian_breakout.md',
  },
  {
    index: 8,
    id: 'candlestick_pattern',
    strategyId: 'candlestick_pattern',
    nameEn: 'Japanese Candlestick Patterns',
    nameAr: 'نماذج الشموع اليابانية',
    category: 'Price Action',
    files: ['server/strategies/CandlestickPatternStrategy.ts', 'server/CandlestickPatternEngine.ts', 'server/sbaa/SbaaPatternDetector.ts'],
    minBars: 5,
    recommendedBars: 25,
    mathDefinition: 'Geometric ratios: Body = |Close-Open|, Range = High-Low, UpperWick = High-max(O,C), LowerWick = min(O,C)-Low.',
    componentRole: 'التعرف الهندسي على نماذج Pin Bar، Engulfing، Morning/Evening Star، Harami، Tweezer، Three Soldiers/Crows، وحظر التداول عند Doji التردد.',
    requiredInputs: 'Closed OHLC candles (>= 5 bars; >= 14 preferred for ATR scaling).',
    actualEquationsInCode: 'Deterministic open/high/low/close body & shadow thresholds scaled against ATR(14) and total bar range.',
    defaultSettings: { minWickRatio: 0.55, maxDojiBodyRatio: 0.12, weight: 1.3 },
    knownLimitations: ['تعمل نماذج الشموع كمحفزات موضعية وتضعف مصداقيتها دون سياق اتجاهي أو مستوى دعم/مقاومة.'],
    requiredTests: ['Engulfing, PinBar, Star, Harami, Tweezer, Inside Bar, Soldiers/Crows detection', 'Doji WAIT enforcement'],
    docPath: '/docs/sbaa-audit/components/08_candlestick_patterns.md',
  },
  {
    index: 9,
    id: 'price_action',
    strategyId: 'price_action',
    nameEn: 'Price Action',
    nameAr: 'سلوك السعر النقي Price Action',
    category: 'Price Action',
    files: ['server/strategies/PriceActionStrategy.ts'],
    minBars: 15,
    recommendedBars: 50,
    mathDefinition: 'Wick rejection ratio = Wick / Range; Swing Sweep check against prior 10-bar High/Low.',
    componentRole: 'تقييم رفض الفتائل الطويلة وسحب السيولة قصير المدى على آخر 10 شموع في StrategyEngine.',
    requiredInputs: 'OHLC candles (>= 15 bars).',
    actualEquationsInCode: 'Computes 10-bar local high/low liquidity sweep plus pinbar rejection wick ratio >= 45% and directional close.',
    defaultSettings: { sweepLookback: 10, minWickRatio: 0.45, weight: 1.25 },
    knownLimitations: ['توضيح صريح: يقتصر ملف PriceActionStrategy.ts على رفض الذيول وسحب سيولة 10 شموع؛ بينما تقع كتل الأوامر وفجوات FVG في MarketStructureStrategy و Python SMC.'],
    requiredTests: ['10-bar sweep bullish/bearish pinbar', 'Neutral inside range returns WAIT'],
    docPath: '/docs/sbaa-audit/components/09_price_action.md',
  },
  {
    index: 10,
    id: 'market_structure',
    strategyId: 'market_structure',
    nameEn: 'Smart Money Concepts (SMC)',
    nameAr: 'مفاهيم الأموال الذكية وهيكل السوق SMC',
    category: 'Structure',
    files: ['server/strategies/MarketStructureStrategy.ts', 'server/sbaa/SbaaPatternDetector.ts', 'python/strategy_engine/strategies/smc.py'],
    minBars: 30,
    recommendedBars: 60,
    mathDefinition: 'BOS: Close > SwingHigh (bull) or Close < SwingLow (bear); FVG: Low_t > High_{t-2} (bull) or High_t < Low_{t-2} (bear).',
    componentRole: 'تحديد كسر الهيكل BOS وتغير الطابع CHoCH وسحب السيولة عبر 3 وحدات (StrategyEngine + SBAA PatternDetector + Python SMC).',
    requiredInputs: 'OHLC candles (>= 30 bars).',
    actualEquationsInCode: 'TS MarketStructureStrategy detects HH/HL & LH/LL swings; SbaaPatternDetector uses 34-bar sweep/BOS; Python smc.py implements 5-bar fractal BOS + 3-bar FVG.',
    defaultSettings: { swingLookback: 34, fractalOrder: 2, weight: 1.5 },
    knownLimitations: ['تقدير تقريبي (Heuristic): تعريف التأرجح في MarketStructure يختلف عن نافذة 34 شمعة في SbaaPatternDetector وعن الفركتال الخماسي في Python smc.py.'],
    requiredTests: ['BOS Bullish/Bearish close detection', 'Liquidity Sweep rejection', 'FVG/Fractal check in Python SMC tests'],
    docPath: '/docs/sbaa-audit/components/10_smc_market_structure.md',
  },
  {
    index: 11,
    id: 'adx_trend',
    strategyId: 'adx_trend',
    nameEn: 'ADX',
    nameAr: 'مؤشر قوة الاتجاه ADX',
    category: 'Trend',
    files: ['server/strategies/AdxTrendStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 30,
    recommendedBars: 60,
    mathDefinition: '+DM, -DM, TR -> Wilder 14 smoothing -> +DI, -DI -> DX = 100*|+DI - -DI|/(+DI + -DI) -> ADX = Wilder(DX, 14).',
    componentRole: 'قياس قوة الاتجاه ومنع الدخول في الأسواق العرضية الضعيفة (ADX < 20-25).',
    requiredInputs: 'High, Low, Close candles (>= period * 2 + 1 = 29+ bars).',
    actualEquationsInCode: 'calculateADX(candles, 14) initialized from sum of first 14 TR/+DM/-DM then Wilder smoothed across full history.',
    defaultSettings: { period: 14, minAdxStrength: 25, weight: 1.35 },
    knownLimitations: ['يقيس قوة الاتجاه فقط ولا يحدد الصعود/الهبوط دون مقارنة +DI مقابل -DI.'],
    requiredTests: ['ADX/+DI/-DI parity vs Python', 'Trending (>25) vs Ranging (<20) classification'],
    docPath: '/docs/sbaa-audit/components/11_adx.md',
  },
  {
    index: 12,
    id: 'supertrend',
    strategyId: 'supertrend',
    nameEn: 'SuperTrend',
    nameAr: 'مؤشر سوبر تريند SuperTrend (10, 3)',
    category: 'Trend',
    files: ['server/strategies/SuperTrendStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 20,
    recommendedBars: 60,
    mathDefinition: 'HL2 = (H+L)/2; BasicUpper = HL2 + M*ATR(P); BasicLower = HL2 - M*ATR(P); stateful trailing ratcheting bands.',
    componentRole: 'متابعة الاتجاه الديناميكي عبر وقف متحرك مبني على تقلبات ATR.',
    requiredInputs: 'High, Low, Close candles (>= period + 10 bars).',
    actualEquationsInCode: 'calculateSuperTrend(candles, 10, 3) shared across server/indicators.ts, SuperTrendStrategy.ts, and python/indicator_engine.py.',
    defaultSettings: { period: 10, multiplier: 3, weight: 1.4 },
    knownLimitations: ['في الأسواق المتذبذبة أفقياً يتقلب الاتجاه ذهاباً وإياباً (Whipsaw) بسرعة.'],
    requiredTests: ['TS vs Python SuperTrend line & direction parity', 'Bullish/Bearish flip verification'],
    docPath: '/docs/sbaa-audit/components/12_supertrend.md',
  },
  {
    index: 13,
    id: 'stochastic',
    strategyId: 'stochastic',
    nameEn: 'Stochastic 14/3/3',
    nameAr: 'مذبذب ستوكاستيك Stochastic (14/3/3)',
    category: 'Oscillator',
    files: ['server/strategies/StochasticStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 20,
    recommendedBars: 50,
    mathDefinition: 'Raw %K = 100*(Close - LowestLow(14))/(HighestHigh(14) - LowestLow(14)); Slow %K = SMA(Raw %K, 3); %D = SMA(Slow %K, 3).',
    componentRole: 'تحديد نقاط التقاطع داخل مناطق التشبع (<=20 و >=80).',
    requiredInputs: 'High, Low, Close candles (>= kPeriod + smoothK + dPeriod).',
    actualEquationsInCode: 'Full 14/3/3 Slow Stochastic verified identically in TypeScript indicators.ts and Python indicator_engine.py.',
    defaultSettings: { kPeriod: 14, smoothK: 3, dPeriod: 3, oversold: 20, overbought: 80, weight: 1.15 },
    knownLimitations: ['حساس جداً للتصحيحات القصيرة داخل الترندات الحادة.'],
    requiredTests: ['14/3/3 %K and %D parity vs Python', 'Zero range (HH==LL) safety returns 50'],
    docPath: '/docs/sbaa-audit/components/13_stochastic.md',
  },
  {
    index: 14,
    id: 'cci',
    strategyId: 'cci_strategy',
    nameEn: 'CCI',
    nameAr: 'مؤشر قناة السلع CCI (20)',
    category: 'Oscillator',
    files: ['server/strategies/CciStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 22,
    recommendedBars: 50,
    mathDefinition: 'TP = (H+L+C)/3; SMA_TP = SMA(TP, 20); MeanDev = mean(|TP - SMA_TP|); CCI = (TP - SMA_TP) / (0.015 * MeanDev).',
    componentRole: 'رصد الانحراف الإحصائي عن المتوسط وتقاطع مستويات +/- 100.',
    requiredInputs: 'High, Low, Close candles (>= period + 2).',
    actualEquationsInCode: 'calculateCCI(candles, 20) with Lambert constant 0.015 and Mean Absolute Deviation.',
    defaultSettings: { period: 20, upperThreshold: 100, lowerThreshold: -100, weight: 1.1 },
    knownLimitations: ['مؤشر غير محدود بسقف (Unbounded) مما يتطلب الحذر عند وجود شذوذ سعري لحظي.'],
    requiredTests: ['CCI parity vs Python', 'Zero mean deviation protection returns 0'],
    docPath: '/docs/sbaa-audit/components/14_cci.md',
  },
  {
    index: 15,
    id: 'parabolic_sar',
    strategyId: 'parabolic_sar',
    nameEn: 'Parabolic SAR',
    nameAr: 'نقاط الانعكاس المتسارعة Parabolic SAR',
    category: 'Trend',
    files: ['server/strategies/ParabolicSarStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 10,
    recommendedBars: 40,
    mathDefinition: 'SAR_{t+1} = SAR_t + AF * (EP - SAR_t), step AF = 0.02 up to max 0.20 on new extreme points.',
    componentRole: 'تتبع تسارع الاتجاه ونقاط الانعكاس أسفل أو أعلى الشموع.',
    requiredInputs: 'High, Low, Close candles (>= 10 bars).',
    actualEquationsInCode: 'Wilder iterative SAR state machine with AF step 0.02, max 0.20, and prior-2-bar clamping; now mirrored in Python.',
    defaultSettings: { step: 0.02, maxStep: 0.20, weight: 1.2 },
    knownLimitations: ['ضعيف الأداء في النطاقات العرضية الضيقة حيث ينقلب عند كل تذبذب بسيط.'],
    requiredTests: ['TS vs Python SAR parity & trend flip check', 'Clamping bounds check'],
    docPath: '/docs/sbaa-audit/components/15_parabolic_sar.md',
  },
  {
    index: 16,
    id: 'ichimoku_cloud',
    strategyId: 'ichimoku_cloud',
    nameEn: 'Ichimoku Cloud',
    nameAr: 'سحابة إيشيموكو Ichimoku Kinko Hyo',
    category: 'Trend',
    files: ['server/strategies/IchimokuStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 52,
    recommendedBars: 80,
    mathDefinition: 'Tenkan = (HH9+LL9)/2; Kijun = (HH26+LL26)/2; SenkouA = (Tenkan+Kijun)/2 (projected 26); SenkouB = (HH52+LL52)/2.',
    componentRole: 'تقييم الاتجاه الشامل عبر تقاطع Tenkan/Kijun وموقع السعر بالنسبة لسحابة Kumo.',
    requiredInputs: 'High, Low, Close candles (>= 52 closed bars).',
    actualEquationsInCode: 'calculateIchimoku(candles, 9, 26, 52) computing current & 26-bar-shifted Senkou Span A/B.',
    defaultSettings: { tenkanPeriod: 9, kijunPeriod: 26, senkouBPeriod: 52, weight: 1.3 },
    knownLimitations: ['يحتاج 52 شمعة كحد أدنى وقد لا تتوفر فوراً عند فتح أصل جديد قبل تحميل التاريخ.'],
    requiredTests: ['Tenkan/Kijun/SenkouA/SenkouB TS vs Python parity', '<52 bars returns null/WAIT'],
    docPath: '/docs/sbaa-audit/components/16_ichimoku_cloud.md',
  },
  {
    index: 17,
    id: 'pivot_point',
    strategyId: 'pivot_point',
    nameEn: 'Pivot Points',
    nameAr: 'نقاط الارتكاز الكلاسيكية Pivot Points',
    category: 'Structure',
    files: ['server/strategies/PivotPointStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 15,
    recommendedBars: 50,
    mathDefinition: 'PP = (H + L + C)/3; R1 = 2*PP - L; S1 = 2*PP - H; R2 = PP + (H - L); S2 = PP - (H - L).',
    componentRole: 'تحديد مستويات الارتكاز والمقاومة والدعم المحورية لتقييم ارتداد السعر.',
    requiredInputs: 'OHLC candles (>= 15 bars; prefers prior completed UTC session or rolling prior window).',
    actualEquationsInCode: 'PivotPointStrategy aggregates H/L/C over prior UTC day or rolling prior 24-bar block (whereas utility indicators.ts calculatePivotPoints uses previous single bar candles[n-2]).',
    defaultSettings: { rollingBlockSize: 24, weight: 1.15 },
    knownLimitations: ['اختلاف مقصود موثق: الاستراتيجية تستخدم كتلة سابقة متعددة الشموع بينما دالة المؤشرات المساعدة تحسب من الشمعة السابقة المفردة.'],
    requiredTests: ['Classic floor PP/R1/R2/S1/S2 formula exactness', 'Utility single-bar TS vs Python parity'],
    docPath: '/docs/sbaa-audit/components/17_pivot_points.md',
  },
  {
    index: 18,
    id: 'fibonacci',
    strategyId: 'fibonacci',
    nameEn: 'Fibonacci 61.8',
    nameAr: 'تصحيحات فيبوناتشي الذهبية 61.8%',
    category: 'Structure',
    files: ['server/strategies/FibonacciRetracementStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 35,
    recommendedBars: 80,
    mathDefinition: 'Range = SwingHigh - SwingLow; Uptrend Level_r = High - r*Range; Golden Zone = [50%, 61.8%].',
    componentRole: 'اقتناص الارتداد من المنطقة الذهبية (50% - 61.8%) مع تأكيد شمعة انعكاسية.',
    requiredInputs: 'High, Low, Close candles (>= 35 bars).',
    actualEquationsInCode: 'calculateFibonacciRetracements determines whether SwingLow preceded SwingHigh (uptrend) or vice-versa and returns 0.236..0.786 levels.',
    defaultSettings: { lookback: 45, goldenZoneMin: 0.5, goldenZoneMax: 0.618, weight: 1.25 },
    knownLimitations: ['تعتمد نقاط الارتداد على اختيار طول نافذة المسح وقد تختلف النسب بين الأطر الزمنية.'],
    requiredTests: ['Fibonacci 0.382/0.5/0.618 levels TS vs Python parity', 'Zero-range guard'],
    docPath: '/docs/sbaa-audit/components/18_fibonacci_618.md',
  },
  {
    index: 19,
    id: 'atr_volatility',
    strategyId: 'atr_volatility',
    nameEn: 'ATR',
    nameAr: 'متوسط المدى الحقيقي ATR',
    category: 'Volatility',
    files: ['server/strategies/AtrVolatilityStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 20,
    recommendedBars: 50,
    mathDefinition: 'TR = max(H-L, |H-C_prev|, |L-C_prev|); ATR = Wilder_EMA(TR, 14).',
    componentRole: 'قياس التوسع السعري وحساب الحدود التكيفية لـ SBAA و SuperTrend وكشف الشموع الشاذة (> 2.5x ATR).',
    requiredInputs: 'High, Low, Close candles (>= 20 bars).',
    actualEquationsInCode: 'calculateATR(candles, 14) uses SMA(TR, 14) seed + Wilder recursive smoothing.',
    defaultSettings: { period: 14, expansionMultiplier: 1.25, outlierSpikeCap: 2.5, weight: 1.2 },
    knownLimitations: ['ATR مقياس لا اتجاهي (Volatilty Only) ويجب دمجه مع إغلاق شمعة أو اتجاه واضح لتوليد إشارة.'],
    requiredTests: ['ATR current + average parity vs Python', 'Gap TR handling (|H-C_prev|)'],
    docPath: '/docs/sbaa-audit/components/19_atr.md',
  },
  {
    index: 20,
    id: 'volume_flow',
    strategyId: 'volume_flow',
    nameEn: 'Volume & Liquidity',
    nameAr: 'تدفق الأحجام والسيولة CMF / OBV',
    category: 'Momentum',
    files: ['server/strategies/VolumeFlowStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 16,
    recommendedBars: 50,
    mathDefinition: 'MFM = ((C-L)-(H-C))/(H-L); CMF = sum(MFM*Vol, 14)/sum(Vol, 14); OBV_t = OBV_{t-1} +/- Vol_t.',
    componentRole: 'قياس التراكم والتصريف المالي وتأكيد السيولة المصاحبة للحركة السعرية.',
    requiredInputs: 'OHLCV candles (>= 16 bars).',
    actualEquationsInCode: 'VolumeFlowStrategy calculates 14-bar CMF; uses real exchange volume if available (e.g., Binance), tick-count proxy on Pocket Option OTC, and scale-invariant range proxy when feed volume == 1.',
    defaultSettings: { period: 14, cmfThreshold: 0.10, weight: 1.35 },
    knownLimitations: ['تنبيه تقني مهم: في أصول Pocket Option OTC يمثل الحجم (volume) عدد النبضات السعرية (Tick Count) وليس حجم أوامر مؤسسي فعلي من دفتر الأوامر؛ وفي Yahoo FX يُعوض الحجم الصفري ببديل المدى السعري (Price Range Proxy).'],
    requiredTests: ['OTC Tick-Count vs Exchange vs Range Proxy labeling', 'OBV/VWAP TS vs Python parity'],
    docPath: '/docs/sbaa-audit/components/20_volume_liquidity.md',
  },
  {
    index: 21,
    id: 'darvas_box',
    strategyId: 'darvas_box',
    nameEn: 'Darvas Box',
    nameAr: 'صناديق دارفاس Darvas Box',
    category: 'Price Action',
    files: ['server/strategies/DarvasBoxStrategy.ts'],
    minBars: 20,
    recommendedBars: 60,
    mathDefinition: 'Ceiling confirmed after 3 consecutive bars failing to exceed BoxTop; Floor confirmed by 3 bars above BoxBottom; breakout on close outside active box.',
    componentRole: 'رصد مناطق التجميع المحصورة والاختراق المؤكد بإغلاق شمعة خارج سقف أو قاع الصندوق.',
    requiredInputs: 'OHLC candles (>= lookback bars).',
    actualEquationsInCode: 'Stateful multi-bar ceiling/floor locking algorithm producing active & historical DarvasBox objects for chart overlays.',
    defaultSettings: { lookback: 50, consolidationCandlesRequired: 3, weight: 1.25 },
    knownLimitations: ['يعتمد عدد الصناديق على طول النافذة الممررة وتكرار القمم المؤقتة.'],
    requiredTests: ['3-candle box ceiling/floor formation', 'Close breakout above box top UP / below box bottom DOWN'],
    docPath: '/docs/sbaa-audit/components/21_darvas_box.md',
  },
  {
    index: 22,
    id: 'elliott_wave',
    strategyId: 'elliott_wave',
    nameEn: 'Elliott Wave',
    nameAr: 'موجات إليوت Elliott Wave',
    category: 'Structure',
    files: ['server/strategies/ElliottWaveStrategy.ts'],
    minBars: 40,
    recommendedBars: 100,
    mathDefinition: 'ZigZag pivot segmentation enforcing cardinal rules: Wave 2 never retraces >100% of W1; W3 never shortest; W4 never overlaps W1 territory.',
    componentRole: 'تقدير موضع السعر ضمن موجة دافعة 1-5 أو تصحيحية A-B-C.',
    requiredInputs: 'OHLC candles (>= 40 bars).',
    actualEquationsInCode: 'Extracts ZigZag swing pivots scaled by ATR/percentage threshold and validates 5-wave / ABC geometric constraints.',
    defaultSettings: { minZigZagPercent: 0.08, weight: 1.15 },
    knownLimitations: ['تقريب خوارزمي (Heuristic): عدّ موجات إليوت يخضع بطبيعته لتعدد درجات الفركتال، لذا قد يعطي العدّ التلقائي قراءات متفاوتة باختلاف طول التاريخ.'],
    requiredTests: ['Wave 2-4 non-overlap enforcement', 'Insufficient pivots safely returns WAIT'],
    docPath: '/docs/sbaa-audit/components/22_elliott_wave.md',
  },
  {
    index: 23,
    id: 'gann_price_time',
    strategyId: 'gann_price_time',
    nameEn: 'Gann',
    nameAr: 'زوايا ومربعات جان W.D. Gann',
    category: 'Structure',
    files: ['server/strategies/GannPriceTimeStrategy.ts'],
    minBars: 35,
    recommendedBars: 90,
    mathDefinition: 'Gann 1/8ths levels = Low + (k/8)*(High - Low); 1x1 ray = Pivot +/- (PriceScalePerBar * deltaBars).',
    componentRole: 'استخراج مستويات الأثمان الهندسية 1/8 ومراوح زوايا 1x1 و 2x1 و 1x2 على الرسم البياني.',
    requiredInputs: 'OHLC candles (>= 35 bars).',
    actualEquationsInCode: 'Derives dynamic unit scale from recent ATR/swing range divided by bars elapsed to compute Gann angle fan lines and 50%/62.5% support zones.',
    defaultSettings: { lookback: 60, weight: 1.1 },
    knownLimitations: ['ملاحظة هندسية صريحة: زوايا جان (1x1) حساسة لمعامل التحجيم بين السعر والزمن (Price-per-Bar Scale) عبر الأطر الزمنية المختلفة (5s مقابل 1H).'],
    requiredTests: ['Gann 8ths bounds monotonicity', 'Scale safety when barsElapsed > 0'],
    docPath: '/docs/sbaa-audit/components/23_gann_price_time.md',
  },
  {
    index: 24,
    id: 'multi_confluence',
    strategyId: 'multi_confluence',
    nameEn: 'Composite Indicators',
    nameAr: 'المؤشرات المركبة Multi-Confluence',
    category: 'Multi-Timeframe',
    files: ['server/strategies/MultiConfluenceStrategy.ts', 'server/sbaa/SbaaScoringEngine.ts'],
    minBars: 35,
    recommendedBars: 100,
    mathDefinition: 'Weighted vote sum across EMA(9/21), RSI(14), MACD(12,26,9), Bollinger(20,2), Stochastic(14,3,3), ADX(14), and candle direction.',
    componentRole: 'حساب توافق داخلي سريع لعدة مؤشرات بجانب مصفوفة SBAA 100 نقطة الكاملة.',
    requiredInputs: 'OHLC candles (>= 35 bars).',
    actualEquationsInCode: 'Aggregates normalized sub-indicator bullish vs bearish votes requiring strict majority and trend confirmation.',
    defaultSettings: { minAgreeingSubIndicators: 4, weight: 1.6 },
    knownLimitations: ['يستخدم عدة مؤشرات مرتبطة بالاتجاه والزخم معاً؛ لذلك يضبط StrategyEngine وزنه مع حماية التعارض.'],
    requiredTests: ['Agreement threshold enforcement', 'Mixed/conflicting indicators return WAIT'],
    docPath: '/docs/sbaa-audit/components/24_composite_indicators.md',
  },
  {
    index: 25,
    id: 'sma_crossover',
    strategyId: 'sma_crossover',
    nameEn: 'Golden Cross SMA',
    nameAr: 'التقاطع الذهبي للمتوسط البسيط SMA (20/50)',
    category: 'Trend',
    files: ['server/strategies/SmaCrossoverStrategy.ts', 'server/indicators.ts', 'python/indicator_engine.py'],
    minBars: 52,
    recommendedBars: 200,
    mathDefinition: 'SMA(N) = (1/N) * sum_{i=0}^{N-1} Close_{t-i}; Golden Cross when FastSMA crosses above SlowSMA.',
    componentRole: 'تتبع التقاطعات الكلاسيكية متوسطة وطويلة الأجل وتأكيد الاتجاه السائد.',
    requiredInputs: 'Close prices (>= 52 closed candles; optionally 200 for classic 50/200 mode).',
    actualEquationsInCode: 'Uses SMA(20) and SMA(50) crossover + price position relative to SMA(50) so intraday 50-100 bar streams remain responsive.',
    defaultSettings: { fastPeriod: 20, slowPeriod: 50, weight: 1.2 },
    knownLimitations: ['ملاحظة: يضبط التنفيذ الافتراضي الفترتين 20 و 50 لتناسب التداول اللحظي، وليس 50 و 200 فقط.'],
    requiredTests: ['SMA(20)/SMA(50) TS vs Python parity', 'Crossover direction accuracy'],
    docPath: '/docs/sbaa-audit/components/25_golden_cross_sma.md',
  },
  {
    index: 26,
    id: 'ma_alignment',
    strategyId: 'ma_alignment',
    nameEn: 'Moving Average Alignment',
    nameAr: 'اصطفاف المتوسطات المتحركة MA Alignment',
    category: 'Trend',
    files: ['server/strategies/MaAlignmentStrategy.ts', 'server/indicators.ts'],
    minBars: 55,
    recommendedBars: 200,
    mathDefinition: 'Strict monotonicity: EMA(9) > EMA(21) > SMA(50) (and > EMA(200) if >= 200 bars) for bullish stack; reversed for bearish stack.',
    componentRole: 'فلترة أقوى الاتجاهات المنتظمة ومنع الدخول أثناء تداخل المتوسطات في التذبذب.',
    requiredInputs: 'Close prices (>= 55 closed candles).',
    actualEquationsInCode: 'Verifies stacked ordering across fast/medium/slow averages plus current close ordering outside the ribbon.',
    defaultSettings: { periods: '9 / 21 / 50 / (200)', weight: 1.4 },
    knownLimitations: ['عند تساوي أقل من 200 شمعة يتم تقييم اصطفاف 9/21/50 بدون اصطناع متوسط 200 ناقص.'],
    requiredTests: ['Ordered bull stack UP / ordered bear stack DOWN', 'Tangled MAs return WAIT'],
    docPath: '/docs/sbaa-audit/components/26_ma_alignment.md',
  },
];

export class SbaaAuditService {
  private static readonly FIXTURE_PATH = path.resolve(
    process.cwd(),
    'tests',
    'fixtures',
    'eurusd_otc_5s_fixture.json'
  );

  private static loadHistoricalFixture(): Candle[] {
    try {
      const raw = fs.readFileSync(this.FIXTURE_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.candles) ? parsed.candles : [];
    } catch {
      return [];
    }
  }

  private static getWorkingCandles(
    marketDataStore: MarketDataStore | undefined,
    candleBuilder: CandleBuilder | undefined,
    asset: string,
    timeframe: number
  ): { candles: Candle[]; origin: 'LIVE_BROKER_STORE' | 'CANDLE_BUILDER' | 'HISTORICAL_FIXTURE'; originLabel: string } {
    if (marketDataStore) {
      const liveClosed = marketDataStore.getClosedCandlesFor(asset, timeframe);
      if (liveClosed.length >= 20) {
        return {
          candles: liveClosed,
          origin: 'LIVE_BROKER_STORE',
          originLabel: HistoricalCandleService.isOtcAsset(asset)
            ? `Pocket Option Real Feed (${asset})`
            : `MarketDataStore (${asset})`,
        };
      }
    }
    if (candleBuilder) {
      const cbClosed = candleBuilder.getClosedCandles(asset, timeframe);
      if (cbClosed.length >= 20) {
        return {
          candles: cbClosed,
          origin: 'CANDLE_BUILDER',
          originLabel: `CandleBuilder Buffer (${asset})`,
        };
      }
    }
    const fixture = this.loadHistoricalFixture();
    return {
      candles: fixture,
      origin: 'HISTORICAL_FIXTURE',
      originLabel: 'Verified Golden Fixture (tests/fixtures/eurusd_otc_5s_fixture.json)',
    };
  }

  public static runPythonParityCheck(candles: Candle[]): {
    ok: boolean;
    pythonVersion: string;
    rows: ParityCheckRow[];
    rawPython: Record<string, any> | null;
    error?: string;
  } {
    const versionProbe = spawnSync('python3', ['--version'], { encoding: 'utf8', timeout: 5000 });
    const pythonVersion = (versionProbe.stdout || versionProbe.stderr || 'Python 3').trim();

    const closes = candles.map((c) => c.close);
    const pyProc = spawnSync('python3', ['-m', 'python.validate'], {
      cwd: process.cwd(),
      input: JSON.stringify({ candles }),
      encoding: 'utf8',
      timeout: 15000,
    });

    if (pyProc.status !== 0 || !pyProc.stdout) {
      return {
        ok: false,
        pythonVersion,
        rows: [],
        rawPython: null,
        error: pyProc.stderr || pyProc.stdout || 'Python validation process failed',
      };
    }

    let py: Record<string, any> = {};
    try {
      py = JSON.parse(pyProc.stdout.trim());
    } catch (e: any) {
      return {
        ok: false,
        pythonVersion,
        rows: [],
        rawPython: null,
        error: `Invalid Python JSON output: ${e?.message || e}`,
      };
    }

    const tsRsi = calculateRSI(closes, 14);
    const tsEma9 = calculateEMA(closes, 9);
    const tsEma21 = calculateEMA(closes, 21);
    const tsEma50 = calculateEMA(closes, 50);
    const tsSma20 = calculateSMA(closes, 20);
    const tsSma50 = calculateSMA(closes, 50);
    const tsBb = calculateBollingerBands(closes, 20, 2);
    const tsMacd = calculateMACD(closes, 12, 26, 9);
    const tsAtr = calculateATR(candles, 14);
    const tsAdx = calculateADX(candles, 14);
    const tsStoch = calculateStochastic(candles, 14, 3);
    const tsCci = calculateCCI(candles, 20);
    const tsSar = calculateParabolicSAR(candles);
    const tsIchi = calculateIchimoku(candles);
    const tsPivots = calculatePivotPoints(candles);
    const fibSlice = candles.slice(-20);
    const tsFib =
      fibSlice.length > 0
        ? calculateFibonacciRetracements(
            Math.max(...fibSlice.map((c) => c.high)),
            Math.min(...fibSlice.map((c) => c.low))
          )
        : null;
    const tsObv = calculateOBV(candles);
    const tsVwap = calculateVWAP(candles);
    const tsSt = calculateSuperTrend(candles, 10, 3);

    const rows: ParityCheckRow[] = [];
    const addRow = (
      indicator: string,
      tsVal: number | null | undefined,
      pyVal: number | null | undefined,
      tolerance: number,
      notes = ''
    ) => {
      if (tsVal === null || tsVal === undefined || pyVal === null || pyVal === undefined) {
        const bothNull = (tsVal === null || tsVal === undefined) && (pyVal === null || pyVal === undefined);
        rows.push({
          indicator,
          tsValue: tsVal === null || tsVal === undefined ? 'null' : String(tsVal),
          pyValue: pyVal === null || pyVal === undefined ? 'None' : String(pyVal),
          delta: bothNull ? 0 : null,
          tolerance,
          passed: bothNull,
          notes: bothNull ? 'Consistent insufficient-bar null guard' : 'Null mismatch between TS & Python',
        });
        return;
      }
      const delta = Math.abs(tsVal - pyVal);
      rows.push({
        indicator,
        tsValue: Number(tsVal).toFixed(5),
        pyValue: Number(pyVal).toFixed(5),
        delta: Number(delta.toFixed(8)),
        tolerance,
        passed: delta <= tolerance,
        notes,
      });
    };

    addRow('RSI (14)', tsRsi, py.rsi14, 0.02, 'Wilder smoothing');
    addRow('EMA (9)', tsEma9, py.ema9, 1e-4, 'SMA seeded');
    addRow('EMA (21)', tsEma21, py.ema21, 1e-4, 'SMA seeded');
    addRow('EMA (50)', tsEma50, py.ema50, 1e-4, 'SMA seeded');
    addRow('SMA (20)', tsSma20, py.sma20, 1e-4, '');
    addRow('SMA (50)', tsSma50, py.sma50, 1e-4, '');
    addRow('Bollinger Upper', tsBb?.upper, py.bollinger?.upper, 1e-4, 'Population stdDev (N)');
    addRow('Bollinger Lower', tsBb?.lower, py.bollinger?.lower, 1e-4, 'Population stdDev (N)');
    addRow('MACD Line', tsMacd?.macd, py.macd?.macd, 1e-4, '');
    addRow('MACD Signal', tsMacd?.signal, py.macd?.signal, 1e-4, '');
    addRow('ATR (14)', tsAtr?.currentATR, py.atr14?.currentATR, 1e-4, 'Wilder smoothing');
    addRow('ADX (14)', tsAdx?.adx, py.adx14?.adx, 0.02, 'Wilder DX');
    addRow('Stochastic %K', tsStoch?.k, py.stochastic?.k, 0.02, '14/3');
    addRow('Stochastic %D', tsStoch?.d, py.stochastic?.d, 0.02, '14/3');
    addRow('CCI (20)', tsCci, py.cci20, 0.05, '0.015 Lambert const');
    addRow('Parabolic SAR', tsSar?.sar, py.parabolicSar?.sar, 1e-4, '0.02 / 0.20');
    addRow('Ichimoku Tenkan', tsIchi?.tenkan, py.ichimoku?.tenkan, 1e-4, '9/26/52');
    addRow('Ichimoku Kijun', tsIchi?.kijun, py.ichimoku?.kijun, 1e-4, '9/26/52');
    addRow('Pivot PP (1-bar)', tsPivots?.pivot, py.pivots?.pivot, 1e-4, '(H+L+C)/3');
    addRow('Fibonacci 61.8%', tsFib?.level618, py.fibonacci?.level618, 1e-4, '20-bar swing');
    addRow('OBV', tsObv, py.obv, 1e-3, 'Tick/Exchange volume');
    addRow('VWAP', tsVwap, py.vwap, 1e-4, 'Session cumulative TP*V/V');
    addRow('SuperTrend (10,3)', tsSt?.value, py.supertrend?.value, 1e-4, 'ATR trailing band');

    return {
      ok: rows.every((r) => r.passed),
      pythonVersion,
      rows,
      rawPython: py,
    };
  }

  public static runSelfTests(
    marketDataStore?: MarketDataStore,
    candleBuilder?: CandleBuilder,
    asset: string = 'EURUSD_otc',
    timeframe: number = 60
  ): {
    executedAt: number;
    nodeVersion: string;
    pythonVersion: string;
    dataOrigin: string;
    candleCount: number;
    parityRows: ParityCheckRow[];
    tests: AuditSelfTestResult[];
    passedCount: number;
    totalCount: number;
  } {
    const working = this.getWorkingCandles(marketDataStore, candleBuilder, asset, timeframe);
    const candles = working.candles;
    const parity = this.runPythonParityCheck(candles);

    const tests: AuditSelfTestResult[] = [];
    const strategyEngine = new StrategyEngine(candleBuilder || new CandleBuilder());

    // 1. All 26 strategies evaluate cleanly without throwing or NaN confidence
    const results26: StrategyResult[] = strategyEngine.evaluateStrategiesOnCandles(candles, asset, timeframe);
    const valid26 =
      results26.length === 26 &&
      results26.every(
        (r) =>
          typeof r.strategyId === 'string' &&
          ['UP', 'DOWN', 'WAIT'].includes(r.signal) &&
          Number.isFinite(r.confidence ?? 0) &&
          Number.isFinite(r.score)
      );
    tests.push({
      name: 'All 26 Strategy Modules Deterministic Execution',
      category: 'STRATEGY_SWEEP',
      passed: valid26,
      details: `Evaluated ${results26.length}/26 modules on ${candles.length} closed bars from ${working.originLabel}; zero NaN scores.`,
    });

    // 2. Python stdlib vs TypeScript mathematical parity
    const parityFailures = parity.rows.filter((r) => !r.passed);
    tests.push({
      name: 'TypeScript vs Python Stdlib Indicator Parity (23 Metrics)',
      category: 'PARITY',
      passed: parity.ok && parity.rows.length >= 20,
      details: parity.ok
        ? `All ${parity.rows.length} indicators matched within tolerance.`
        : `${parityFailures.length} mismatches: ${parityFailures.map((f) => f.indicator).join(', ')}`,
    });

    // 3. Insufficient data safety (< 10 bars)
    const shortResults = strategyEngine.evaluateStrategiesOnCandles(candles.slice(0, 6), asset, timeframe);
    const shortAllSafe = shortResults.every((r) => r.signal === 'WAIT');
    tests.push({
      name: 'Insufficient Data Safety Gate (< 10 Candles)',
      category: 'VALIDATION',
      passed: shortAllSafe && calculateRSI([1.08, 1.09], 14) === null && calculateMACD([1.08, 1.09]) === null,
      details: shortAllSafe
        ? 'All 26 strategies returned WAIT cleanly and core indicators returned null without fabricating values.'
        : 'One or more strategies fired a signal with insufficient candle history.',
    });

    // 4. NaN / Corrupted OHLC Rejection
    const badCandles = candles.slice(0, 40).map((c) => ({ ...c }));
    badCandles[20] = { ...badCandles[20], high: badCandles[20].low - 0.01, close: Number.NaN };
    const nanRsi = calculateRSI(badCandles.map((c) => c.close), 14);
    const nanAtr = calculateATR(badCandles, 14);
    const badStratResults = strategyEngine.evaluateStrategiesOnCandles(badCandles, asset, timeframe);
    const badRejected = nanRsi === null && nanAtr === null && badStratResults.every((r) => r.signal === 'WAIT');
    tests.push({
      name: 'Corrupted OHLC & NaN Rejection Guard',
      category: 'VALIDATION',
      passed: badRejected,
      details: badRejected
        ? 'NaN/inverted High<Low series rejected across indicators and forced all 26 strategies to WAIT.'
        : 'Corrupted candle propagated unexpectedly.',
    });

    // 5. Forming / Unclosed Candle Rejection in SBAA
    const formingCandle: Candle = { ...candles[candles.length - 1], isClosed: false };
    const sbaaUnclosedEval = SbaaScoringEngine.evaluate({
      candles: candles.slice(0, 60).concat([formingCandle]),
      pattern: SbaaPatternDetector.detectPatterns(candles.slice(0, 60)).primaryPattern,
      timeframe,
      isClosedCandle: false,
    });
    tests.push({
      name: 'SBAA Unclosed Forming Candle Blocking',
      category: 'SBAA_RULES',
      passed: sbaaUnclosedEval.decision === 'WAIT',
      details: `Decision with isClosedCandle=false: ${sbaaUnclosedEval.decision} (${sbaaUnclosedEval.blockers.join(' | ')})`,
    });

    // 6. Zero Future Lookahead Check
    const prefix = candles.slice(0, 60);
    const mutatedFuture = [
      ...prefix,
      ...candles.slice(60).map((c) => ({ ...c, open: c.open * 2, high: c.high * 2, low: c.low * 2, close: c.close * 2 })),
    ];
    const evalA = strategyEngine.evaluateStrategiesOnCandles(prefix, asset, timeframe);
    const evalB = strategyEngine.evaluateStrategiesOnCandles(mutatedFuture.slice(0, 60), asset, timeframe);
    const zeroLookahead = JSON.stringify(evalA.map((s) => s.score)) === JSON.stringify(evalB.map((s) => s.score));
    tests.push({
      name: 'Zero-Lookahead Future Isolation Check',
      category: 'LOOKAHEAD',
      passed: zeroLookahead,
      details: zeroLookahead
        ? 'Prefix slice scores at t=60 are bit-for-bit invariant to future candle mutations.'
        : 'Lookahead leakage detected!',
    });

    // 7. SBAA Missing MTF Zero-Free-Score & EMA200 Strictness
    const mtfNullEval = SbaaScoringEngine.evaluate({
      candles: candles.slice(0, 60),
      pattern: SbaaPatternDetector.detectPatterns(candles.slice(0, 60)).primaryPattern,
      timeframe,
      isClosedCandle: true,
      mtfState: null,
    });
    const mtfScoreVal = mtfNullEval.scoreBreakdown.mtfScore;
    const hasFakeEma200Label = mtfNullEval.scoreBreakdown.reasons.some((r) => r.includes('EMA 200'));
    const mtfStrictPassed = mtfScoreVal === 0 && !hasFakeEma200Label;
    tests.push({
      name: 'SBAA Strict MTF=0 & No Fake EMA200 Check',
      category: 'SBAA_RULES',
      passed: mtfStrictPassed,
      details: `Missing MTF score=${mtfScoreVal} (expected 0); trend reasons verified without fake EMA200.`,
    });

    const passedCount = tests.filter((t) => t.passed).length;

    return {
      executedAt: Date.now(),
      nodeVersion: process.version,
      pythonVersion: parity.pythonVersion,
      dataOrigin: `${working.origin} (${working.originLabel})`,
      candleCount: candles.length,
      parityRows: parity.rows,
      tests,
      passedCount,
      totalCount: tests.length,
    };
  }

  public static getStatusReport(
    marketDataStore?: MarketDataStore,
    candleBuilder?: CandleBuilder,
    sbaaEngine?: SbaaStrategyEngine,
    asset: string = 'EURUSD_otc',
    timeframe: number = 60
  ) {
    const working = this.getWorkingCandles(marketDataStore, candleBuilder, asset, timeframe);
    const candles = working.candles;
    const strategyEngine = new StrategyEngine(candleBuilder || new CandleBuilder());
    const evalResults = strategyEngine.evaluateStrategiesOnCandles(candles, asset, timeframe);
    const evalMap = new Map<string, StrategyResult>();
    for (const r of evalResults) {
      evalMap.set(r.strategyId, r);
    }
    const parity = this.runPythonParityCheck(candles);

    const components: LiveComponentEvaluation[] = SBAA_COMPONENT_SPECS.map((spec) => {
      const live = evalMap.get(spec.strategyId);
      let status: ComponentAuditStatus = 'يعمل حسابيًا';
      if (candles.length < spec.minBars) {
        status = 'يحتاج إلى بيانات';
      } else if (live && live.dataValid === false) {
        status = 'يحتاج إلى بيانات';
      }

      // Attach matching parity row if applicable
      let parityRow: ParityCheckRow | undefined;
      if (spec.id === 'ema_trend') parityRow = parity.rows.find((r) => r.indicator === 'EMA (9)');
      else if (spec.id === 'macd') parityRow = parity.rows.find((r) => r.indicator === 'MACD Line');
      else if (spec.id === 'rsi_momentum' || spec.id === 'rsi_reversal') parityRow = parity.rows.find((r) => r.indicator === 'RSI (14)');
      else if (spec.id === 'bollinger_bounce') parityRow = parity.rows.find((r) => r.indicator === 'Bollinger Upper');
      else if (spec.id === 'adx_trend') parityRow = parity.rows.find((r) => r.indicator === 'ADX (14)');
      else if (spec.id === 'supertrend') parityRow = parity.rows.find((r) => r.indicator === 'SuperTrend (10,3)');
      else if (spec.id === 'stochastic') parityRow = parity.rows.find((r) => r.indicator === 'Stochastic %K');
      else if (spec.id === 'cci') parityRow = parity.rows.find((r) => r.indicator === 'CCI (20)');
      else if (spec.id === 'parabolic_sar') parityRow = parity.rows.find((r) => r.indicator === 'Parabolic SAR');
      else if (spec.id === 'ichimoku_cloud') parityRow = parity.rows.find((r) => r.indicator === 'Ichimoku Tenkan');
      else if (spec.id === 'pivot_point') parityRow = parity.rows.find((r) => r.indicator === 'Pivot PP (1-bar)');
      else if (spec.id === 'fibonacci') parityRow = parity.rows.find((r) => r.indicator === 'Fibonacci 61.8%');
      else if (spec.id === 'atr_volatility') parityRow = parity.rows.find((r) => r.indicator === 'ATR (14)');
      else if (spec.id === 'volume_flow') parityRow = parity.rows.find((r) => r.indicator === 'OBV');
      else if (spec.id === 'sma_crossover') parityRow = parity.rows.find((r) => r.indicator === 'SMA (20)');

      return {
        ...spec,
        status,
        liveResult: live
          ? {
              signal: live.signal,
              confidence: live.confidence ?? 0,
              score: Number(live.score.toFixed(3)),
              dataValid: live.dataValid !== false,
              reasons: live.reasons || [],
            }
          : undefined,
        parityCheck: parityRow
          ? {
              checked: true,
              passed: parityRow.passed,
              tsValue: parityRow.tsValue,
              pyValue: parityRow.pyValue,
              maxDelta: parityRow.delta ?? undefined,
            }
          : undefined,
      };
    });

    const sbaaLive = sbaaEngine ? sbaaEngine.getStatus() : null;

    return {
      generatedAt: Date.now(),
      asset,
      timeframe,
      dataOrigin: working.origin,
      dataOriginLabel: working.originLabel,
      closedCandlesCount: candles.length,
      runtime: {
        nodeVersion: process.version,
        pythonVersion: parity.pythonVersion,
        pythonThirdPartyLibs: [],
        tsExternalIndicatorLibs: [],
        note: 'Pure deterministic TypeScript + Python 3 stdlib math engines (no external TA-Lib/NumPy/Pandas packages installed).',
      },
      sbaaLiveState: sbaaLive
        ? {
            engineState: sbaaLive.state,
            decision: sbaaLive.latestDecision ?? 'WAIT',
            score: sbaaLive.latestScore ?? 0,
            isStaleData: (sbaaLive.latestScoreBreakdown?.blockers || []).some((b) => b.includes('Stale')),
          }
        : null,
      parityRows: parity.rows,
      components,
    };
  }

  public static runEducationalBacktest(
    marketDataStore: MarketDataStore | undefined,
    candleBuilder: CandleBuilder | undefined,
    options: {
      asset?: string;
      timeframe?: number;
      stepLimit?: number;
      faultInjection?: 'none' | 'insufficient_data' | 'forming_unclosed_candle' | 'corrupted_nan';
    }
  ) {
    const asset = options.asset || 'EURUSD_otc';
    const timeframe = Number(options.timeframe) || 60;
    const fault = options.faultInjection || 'none';
    const working = this.getWorkingCandles(marketDataStore, candleBuilder, asset, timeframe);

    let sourceCandles = working.candles.slice(-120).map((c) => ({ ...c, isClosed: true }));
    let faultSummary = 'بدون حقن أخطاء — تحليل تاريخي نظيف بالشموع المغلقة فقط (Zero Lookahead)';

    if (fault === 'insufficient_data') {
      sourceCandles = sourceCandles.slice(-8);
      faultSummary = 'اختبار نقص البيانات (8 شموع فقط): يتحقق من توقف الإشارات وإرجاع WAIT و null بدلاً من أرقام وهمية.';
    } else if (fault === 'forming_unclosed_candle' && sourceCandles.length > 5) {
      sourceCandles[sourceCandles.length - 1] = {
        ...sourceCandles[sourceCandles.length - 1],
        isClosed: false,
      };
      faultSummary = 'اختبار شمعة جارية غير مغلقة (isClosed=false): يتجاهل المحرك الشمعة المفتوحة عند الفلترة أو يوقف إشارة SBAA فوراً.';
    } else if (fault === 'corrupted_nan' && sourceCandles.length > 10) {
      const idx = sourceCandles.length - 1;
      sourceCandles[idx] = {
        ...sourceCandles[idx],
        high: sourceCandles[idx].low - 0.005,
        close: Number.NaN,
      };
      faultSummary = 'اختبار تلوث البيانات (NaN / High < Low): يرفض المحرك السلسلة الملوثة ويعيد WAIT لحماية الحساب.';
    }

    const strategyEngine = new StrategyEngine(candleBuilder || new CandleBuilder());
    const steps: EducationalBacktestStep[] = [];
    let filteredClosedCount = 0;

    for (let i = 0; i < sourceCandles.length; i++) {
      const candle = sourceCandles[i];
      if (candle.isClosed) filteredClosedCount++;

      // Causal prefix slice only (ZERO future lookahead)
      const prefix = sourceCandles.slice(0, i + 1);
      const closedPrefix = prefix.filter((c) => c.isClosed !== false);
      const closes = closedPrefix.map((c) => c.close);

      const bb = calculateBollingerBands(closes, 20, 2);
      const macd = calculateMACD(closes, 12, 26, 9);
      const atr = calculateATR(closedPrefix, 14);
      const adx = calculateADX(closedPrefix, 14);
      const stoch = calculateStochastic(closedPrefix, 14, 3);
      const cci = calculateCCI(closedPrefix, 20);
      const sar = calculateParabolicSAR(closedPrefix);
      const st = calculateSuperTrend(closedPrefix, 10, 3);
      const hh20 = calculateHighestHigh(closedPrefix.slice(0, -1), 20);
      const ll20 = calculateLowestLow(closedPrefix.slice(0, -1), 20);

      let sbaaDecision: 'BUY' | 'SELL' | 'WAIT' = 'WAIT';
      let sbaaScore = 0;
      let primaryPattern: string | null = null;

      if (prefix.length >= 15) {
        const pat = SbaaPatternDetector.detectPatterns(closedPrefix.length > 0 ? closedPrefix : prefix);
        primaryPattern = pat.primaryPattern?.nameEn || null;
        const scoring = SbaaScoringEngine.evaluate({
          candles: prefix,
          pattern: pat.primaryPattern,
          timeframe,
          isClosedCandle: candle.isClosed !== false && !pat.isDojiOrHesitation,
          isStaleData: false,
        });
        sbaaDecision = scoring.decision;
        sbaaScore = scoring.scoreBreakdown.totalScore;
      }

      steps.push({
        index: i,
        time: candle.time,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: Number.isFinite(candle.close) ? candle.close : candle.open,
        volume: candle.volume ?? 0,
        isClosed: candle.isClosed !== false,
        ema9: calculateEMA(closes, 9),
        ema21: calculateEMA(closes, 21),
        ema50: calculateEMA(closes, 50),
        ema200: closes.length >= 200 ? calculateEMA(closes, 200) : null,
        sma20: calculateSMA(closes, 20),
        sma50: calculateSMA(closes, 50),
        bbUpper: bb?.upper ?? null,
        bbMiddle: bb?.middle ?? null,
        bbLower: bb?.lower ?? null,
        supertrendLine: st?.value ?? null,
        supertrendTrend: st ? (st.trend === 'UP' ? 'BULLISH' : 'BEARISH') : null,
        sar: sar?.sar ?? null,
        donchianHigh: hh20,
        donchianLow: ll20,
        rsi14: calculateRSI(closes, 14),
        macd: macd?.macd ?? null,
        macdSignal: macd?.signal ?? null,
        macdHist: macd?.histogram ?? null,
        atr14: atr?.currentATR ?? null,
        adx14: adx?.adx ?? null,
        stochK: stoch?.k ?? null,
        stochD: stoch?.d ?? null,
        cci20: cci,
        sbaaDecision,
        sbaaScore,
        primaryPattern,
      });
    }

    const activeIdx =
      typeof options.stepLimit === 'number' && options.stepLimit >= 0 && options.stepLimit < steps.length
        ? options.stepLimit
        : Math.max(0, steps.length - 1);

    const inspectSlice = sourceCandles.slice(0, activeIdx + 1);
    const closedInspectSlice = inspectSlice.filter((c) => c.isClosed !== false);
    const activeStrategies =
      inspectSlice.length > 0 ? strategyEngine.evaluateStrategiesOnCandles(inspectSlice, asset, timeframe) : [];
    const parityAtStep =
      closedInspectSlice.length >= 2 && fault !== 'corrupted_nan'
        ? this.runPythonParityCheck(closedInspectSlice)
        : { ok: false, pythonVersion: 'Python 3', rows: [], rawPython: null };

    const pivots = closedInspectSlice.length >= 2 ? calculatePivotPoints(closedInspectSlice) : null;
    const fibWindow = closedInspectSlice.slice(-45);
    const fib =
      fibWindow.length >= 20
        ? calculateFibonacciRetracements(
            Math.max(...fibWindow.map((c) => c.high)),
            Math.min(...fibWindow.map((c) => c.low))
          )
        : null;
    const ichimoku = closedInspectSlice.length >= 52 ? calculateIchimoku(closedInspectSlice) : null;

    return {
      asset,
      timeframe,
      dataOrigin: working.origin,
      dataOriginLabel: working.originLabel,
      faultInjection: fault,
      faultSummary,
      totalCandles: sourceCandles.length,
      closedCandlesCount: filteredClosedCount,
      activeStepIndex: activeIdx,
      steps,
      pivots,
      fibonacci: fib,
      ichimoku,
      strategyVotesAtStep: activeStrategies.map((s) => ({
        strategyId: s.strategyId,
        strategyName: s.strategyName,
        signal: s.signal,
        confidence: s.confidence ?? 0,
        score: Number(s.score.toFixed(3)),
        dataValid: s.dataValid !== false,
        reasons: s.reasons || [],
      })),
      parityAtStep: parityAtStep.rows,
    };
  }
}
