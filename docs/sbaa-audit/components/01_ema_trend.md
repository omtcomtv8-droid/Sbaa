# 01. EMA 9/21/200 (`ema_trend`)

## 1. التعريف الرياضي للمؤشر/الأداة
المتوسط المتحرك الأسي (Exponential Moving Average):
$$EMA_t = P_t \cdot k + EMA_{t-1} \cdot (1 - k), \quad k = \frac{2}{N + 1}$$
حيث تُحسب القيمة الابتدائية عند $t = N$ كمتوسط حسابي بسيط $SMA(P_{1..N})$ لأول $N$ إغلاق.

## 2. وظيفة العنصر داخل الاستراتيجية
- يحدد اتجاه الزخم قصير ومتوسط الأمد عبر تقاطع `EMA 9` مع `EMA 21` وموقع الإغلاق فوقهما/تحتهما.
- يُستخدم `EMA 200` داخل `EmaTrendStrategy` و `SbaaScoringEngine` كمرشح لاتجاه الماكرو العام (Bullish Bias عندما `Close > EMA 200`، Bearish Bias عندما `Close < EMA 200`).

## 3. البيانات المطلوبة لتشغيله
- سلسلة أسعار الإغلاق (`close`) لشموع مغلقة (`isClosed !== false`).
- الحد الأدنى لـ `EMA 9/21`: `25` شمعة مغلقة (`slowPeriod + 4`).
- الحد الأدنى لـ `EMA 200`: `200` شمعة مغلقة صالحة خالية من `NaN`/`Infinity`.

## 4. المعادلات الفعلية المستخدمة في الكود
- في `server/indicators.ts`: دالتا `calculateEMASeries(values, period)` و `calculateEMA(values, period)` تستخدمان البذرة `SMA(period)` ثم التكرار الأسي، مع تقريب المخرج النهائي إلى 5 منازل عشرية (`toFixed(5)`).
- في `python/indicator_engine.py`: دالة `calculate_ema_series` مطابقة رياضيًا وبذريًا لنظيرتها في TypeScript.
- في `server/strategies/EmaTrendStrategy.ts`: تفحص التقاطع بين `EMA 9` و `EMA 21`، وفارق الفصل النسبي `>= 0.01%`، وميل المتوسطين.
- في `server/sbaa/SbaaScoringEngine.ts`: يتحقق من وجود `>= 200` شمعة قبل احتساب `EMA 200` (بعد إصلاح السلوك السابق الذي كان يخفض الفترة صمتًا).

## 5. الإعدادات الافتراضية
- `fastPeriod`: `9`
- `slowPeriod`: `21`
- `baselinePeriod`: `200` (عند توفر 200+ شمعة)
- `weight`: `1.5`

## 6. القيود والمخاطر المعروفة
- مؤشر متأخر (Lagging Indicator) قد يعطي إشارة متأخرة بعد انعكاس سريع في السعر.
- في النطاقات العرضية الضيقة تتكرر التقاطعات الكاذبة إذا لم يُدمج مع ADX أو مرشح السكويز.
- عند عدم توفر 200 شمعة مغلقة يتوقف فلتر `EMA 200` عن منح درجات مجانية أو حساب فترة منقوصة.

## 7. الاختبارات المطلوبة
- تطابق رقمي بين `calculateEMA` في TypeScript و `calculate_ema` في Python على فترات 9 و 21 و 50 و 200.
- التحقق من إرجاع `null` عند نقص الشموع (`< N`) أو وجود `NaN` أو `period <= 0`.
- التحقق من استقرار الإشارة وتوليد `UP`/`DOWN` عند التقاطع المؤكد بإغلاق الشمعة.

## 8. الحالة الفعلية في الكود
**يعمل حسابيًا** — تنفيذ برمجي كامل في `server/strategies/EmaTrendStrategy.ts`، `server/indicators.ts`، و `python/indicator_engine.py` مع تطابق تم التحقق منه.
