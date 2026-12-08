# الفحص التقني الشامل لمحرك استراتيجيات سبع (SBAA – Comprehensive Strategy Engine Audit)

## 1. ملخص التدقيق الهندسي والبرمجي

تم إجراء فحص تقني ورياضي شامل لجميع مكونات استراتيجية **سبع (SBAA)** والمحركات الداعمة لها عبر طبقات **TypeScript (Node.js)** و **Python 3** وواجهة المستخدم **React + Vite**.

- **بيئة التنفيذ المرصودة**:
  - `Node.js`: `v22.23.5`
  - `Python`: `3.11.2` (المكتبة القياسية فقط `math`, `json`, `sys` — لا توجد حزم طرف ثالث مثل `numpy` أو `pandas` أو `talib` أو `pandas_ta` أو `scipy`، ولا يوجد `pip` داخل حاوية التشغيل).
  - `TypeScript`: `~5.8.2` — حسابات كمية مكتوبة يدويًا داخل `server/indicators.ts` بدون مكتبات مؤشرات خارجية؛ تُستخدم `lightweight-charts` (`^5.2.1`) للرسم البصري فقط في الواجهة.

- **موقع النسخ الاحتياطي (Pre-Fix Backups)**:
  تم حفظ نسخة أصلية كاملة قبل التعديل داخل المجلد المحمي:
  `/.backups/sbaa_audit_pre_fix/`

---

## 2. تدقيق مصادر البيانات، قيود التصفح، والـ Volume

| المصدر | الملف المسؤول | نوع البيانات | الحجم (`volume`) | ملاحظات القيود والاستخدام |
| :--- | :--- | :--- | :--- | :--- |
| **Pocket Option WebSocket (OTC / Real)** | `server/PocketOptionService.ts`, `server/OTCCandleStore.ts` | نبضات لحظية وتاريخ شموع الوسيط | **عدّاد نبضات (`volume += 1` لكل تيك)** | ليس حجم سيولة أو أوامر من دفتر أوامر مركزي؛ يتطلب ملف جلسة/SSID مستقل لكل مستخدم. |
| **Binance REST (`/api/v3/klines`)** | `server/HistoricalCandleService.ts` | شموع عملات رقمية تاريخية | **حجم تداول فعلي من المنصة** | يخضع لقيود HTTP Rate Limit للوصول العام دون مفتاح. |
| **Yahoo Finance v8 (`/v8/finance/chart`)** | `server/HistoricalCandleService.ts` | شموع أزواج عملات ومؤشرات عالمية غير OTC | **مفقود/صفري في الفوركس (يُستبدل بقيمة `1`)** | مُعرّض لرفض `429 Too Many Requests` ومخصص للاستخدام الشخصي غير التجاري في الشروط العامة. |
| **Golden Deterministic Fixture** | `tests/fixtures/eurusd_otc_5s_fixture.json` | 100 شمعة تاريخية مخزنة للاختبار فقط | عددي (10–25) | يُستخدم حصرًا في الاختبارات الآلية وفي المختبر التعليمي عندما لا يكون الوسيط متصلًا ويُوسَم صراحةً بـ `HISTORICAL_FIXTURE`. |

---

## 3. قائمة الأخطاء والغموض التي تم كشفها ومعالجتها

1. **خطأ صامت في `SbaaScoringEngine` (`EMA 200`)**: كان الكود يحسب `Math.min(200, closes.length)` ويُظهره كأنه `EMA (200)` حتى مع 40 شمعة. **الإصلاح**: لا يُحسب `EMA 200` إلا عند توفر `closes.length >= 200`، وبغير ذلك يعود `null` وتُطبق قاعدة `EMA 9/21/50` بوضوح.
2. **ثغرة `cooldownCandles` في `SbaaStrategyEngine`**: كان يخزن `candleIndex: 0` دائمًا مما يُعطل فترة التبريد لـ 3 شموع. **الإصلاح**: تخزين `candleIndex` و `candleTimestamp` الفعليين وفحص المسافة الزمنية على الشموع.
3. **تبسيط مضلل في `mtf` وحالة البيانات المتقادمة**: كان `isStaleData` مثبتًا على `false` وغياب بيانات الإطار الأعلى يمنح `RANGING` و `5` نقاط مجانية. **الإصلاح**: حساب تقادم البيانات فعليًا، وإضافة حالة `'INSUFFICIENT'` تعطي `0` نقطة عند نقص بيانات الإطار الأعلى.
4. **اختبار تقليص المصفوفة في `SbaaScoringEngine`**: استبدال فحص نقطتين ضعيفين ودرجة مجانية `5` نقاط بنافذة `12` شمعة لـ `HH/HL` و `LH/LL` ودرجة `0` عند السطحية.
5. **عتبة البولينجر الثابتة `<= 0.008` في `SbaaPatternDetector`**: كانت تتحقق دائمًا تقريبًا في الفوركس العادي. **الإصلاح**: ربط العتبة بمتوسط ATR ونسبة التوسع مقابل الشمعة السابقة، مع إزالة المعامل المهمل `rsiValues`.
6. **ثغرات `NaN`/`Infinity` في `server/indicators.ts` و `python/indicator_engine.py`**: إضافة حراس التحقق المسبق على المدخلات والفترات السالبة/الصفرية وأخطاء `high < low` وإضافة 7 مؤشرات مفقودة في Python (`ParabolicSAR`, `Ichimoku`, `PivotPoints`, `Fibonacci`, `OBV`, `VWAP`, `SuperTrend`) للتطابق الكامل.
7. **خلط `SMA 20` و `SMA 50` في `IndicatorsView.tsx`**: كان يعرض `indicators.sma` (وهي `SMA 20`) تحت عنوان `SMA (50)`. **الإصلاح**: ربط `SMA (50)` بـ `indicators.sma50` وإظهار `SMA (20)` بشكل صريح.
8. **تمثيلات خاطئة في محاكي الواجهة `StrategyScoreTable.tsx`**: كان `macd` و `stochastic` ينفذان `rsi < 36`، و `supertrend` ينفذ `ema9 > ema21`، و `calcEma` يبدأ من `values[0]` بدل `SMA(period)`. **الإصلاح**: استبدالها بالمعادلات الأصلية الدقيقة.
9. **تضليل وصفي في `StrategiesView.tsx` و `VolumeFlowStrategy.ts`**: تحديث وصف `price_action` ليعكس الواقع البرمجي (رفض الفتائل وسحب سيولة 10 شموع) وتمييز حجم `OTC Tick-Count` عن حجم البورصة الحقيقي وبديل النطاق السعري.

---

## 4. فهرس ملفات التوثيق الـ 26

| # | المكون | الحالة الفعلية | مسار الوثيقة |
|---:|---|---|---|
| 01 | EMA 9/21/200 | يعمل حسابيًا | [01_ema_trend.md](./components/01_ema_trend.md) |
| 02 | MACD | يعمل حسابيًا | [02_macd.md](./components/02_macd.md) |
| 03 | RSI Momentum | يعمل حسابيًا | [03_rsi_momentum.md](./components/03_rsi_momentum.md) |
| 04 | RSI Reversal | يعمل حسابيًا | [04_rsi_reversal.md](./components/04_rsi_reversal.md) |
| 05 | Bollinger Bands | يعمل حسابيًا | [05_bollinger_bands.md](./components/05_bollinger_bands.md) |
| 06 | Support & Resistance | يعمل حسابيًا | [06_support_resistance.md](./components/06_support_resistance.md) |
| 07 | Donchian Breakout | يعمل حسابيًا | [07_donchian_breakout.md](./components/07_donchian_breakout.md) |
| 08 | Japanese Candlestick Patterns | يعمل حسابيًا | [08_candlestick_patterns.md](./components/08_candlestick_patterns.md) |
| 09 | Price Action | يعمل حسابيًا | [09_price_action.md](./components/09_price_action.md) |
| 10 | Smart Money Concepts (SMC) | يعمل حسابيًا (تقريب خوارزمي) | [10_smc_market_structure.md](./components/10_smc_market_structure.md) |
| 11 | ADX | يعمل حسابيًا | [11_adx.md](./components/11_adx.md) |
| 12 | SuperTrend | يعمل حسابيًا | [12_supertrend.md](./components/12_supertrend.md) |
| 13 | Stochastic 14/3/3 | يعمل حسابيًا | [13_stochastic.md](./components/13_stochastic.md) |
| 14 | CCI | يعمل حسابيًا | [14_cci.md](./components/14_cci.md) |
| 15 | Parabolic SAR | يعمل حسابيًا | [15_parabolic_sar.md](./components/15_parabolic_sar.md) |
| 16 | Ichimoku Cloud | يعمل حسابيًا | [16_ichimoku_cloud.md](./components/16_ichimoku_cloud.md) |
| 17 | Pivot Points | يعمل حسابيًا | [17_pivot_points.md](./components/17_pivot_points.md) |
| 18 | Fibonacci 61.8 | يعمل حسابيًا | [18_fibonacci_618.md](./components/18_fibonacci_618.md) |
| 19 | ATR | يعمل حسابيًا | [19_atr.md](./components/19_atr.md) |
| 20 | Volume & Liquidity | يعمل حسابيًا (تقييد OTC Tick) | [20_volume_liquidity.md](./components/20_volume_liquidity.md) |
| 21 | Darvas Box | يعمل حسابيًا | [21_darvas_box.md](./components/21_darvas_box.md) |
| 22 | Elliott Wave | يعمل حسابيًا (تقريب خوارزمي) | [22_elliott_wave.md](./components/22_elliott_wave.md) |
| 23 | Gann | يعمل حسابيًا (حساسية التحجيم) | [23_gann_price_time.md](./components/23_gann_price_time.md) |
| 24 | Composite Indicators | يعمل حسابيًا | [24_composite_indicators.md](./components/24_composite_indicators.md) |
| 25 | Golden Cross SMA | يعمل حسابيًا | [25_golden_cross_sma.md](./components/25_golden_cross_sma.md) |
| 26 | Moving Average Alignment | يعمل حسابيًا | [26_ma_alignment.md](./components/26_ma_alignment.md) |
