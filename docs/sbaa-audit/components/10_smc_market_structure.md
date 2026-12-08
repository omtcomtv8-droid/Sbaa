# 10. Smart Money Concepts (SMC) (`market_structure`)

## 1. التعريف الرياضي للمؤشر/الأداة
- كسر الهيكل (BOS): إغلاق الشمعة فوق قمة التأرجح السابقة ($Close_t > SwingHigh$) أو أسفل قاع التأرجح السابق ($Close_t < SwingLow$).
- فجوة القيمة العادلة (FVG في Python SMC): فجوة 3 شموع ($Low_t > High_{t-2}$ للصعود، $High_t < Low_{t-2}$ للهبوط).
- سحب السيولة (Liquidity Sweep): اختراق القمة/القاع بالذيل متبوعًا بإغلاق عكسي داخل النطاق.

## 2. وظيفة العنصر داخل الاستراتيجية
تحديد البنية المؤسسية للسوق (`HH/HL` مقابل `LH/LL`) وتأكيد كسر الهيكل وسحب السيولة في كل من StrategyEngine و SBAA و Python SMC Engine.

## 3. البيانات المطلوبة لتشغيله
- شموع OHLC مغلقة (`>= 30` شمعة؛ يُفضل `50–100` شمعة لاستخراج القمم والقيعان الهيكلية).

## 4. المعادلات الفعلية المستخدمة في الكود
تعمل هذه المنظومة عبر ثلاث وحدات حقيقية:
1. `server/strategies/MarketStructureStrategy.ts`: تفحص `HH/HL` و `LH/LL` وكسر التأرجح.
2. `server/sbaa/SbaaPatternDetector.ts`: تمسح نافذة `34` شمعة سابقة لكشف `LIQUIDITY_SWEEP_HIGH/LOW` و `BOS_BULLISH/BEARISH` مع جسم لا يقل عن 45%، بالإضافة إلى تحسين مصفوفة `SbaaScoringEngine` لتستخدم نافذة 12 شمعة بدل فحص نقطتين ضعيفين.
3. `python/strategy_engine/strategies/smc.py`: تطبق فركتال 5 شموع (`2` يسار و `2` يمين) مع كشف الفجوات `FVG`.

## 5. الإعدادات الافتراضية
- `swingLookback` (SBAA): `34`
- `fractalOrder` (Python): `2` (5-bar window)
- `minBodyRatio` (BOS): `0.45`
- `weight`: `1.5`

## 6. القيود والمخاطر المعروفة
- **إيضاح تقني صريح**: تعريفات القمم والقيعان في `MarketStructureStrategy` و `SbaaPatternDetector` (نافذة 34 شمعة) و `python/strategy_engine/strategies/smc.py` (فركتال خماسي) هي **تقريبات خوارزمية (Heuristic Approximations)** مختلفة الدقة وليست مطابقة حرفيًا من حيث الطول الزمني؛ كما تم إزالة الدرجة المجانية `5` نقاط التي كان يمنحها `SbaaScoringEngine` عند تسطح الهيكل.

## 7. الاختبارات المطلوبة
- اختبار كشف `BOS_BULLISH` و `LIQUIDITY_SWEEP_HIGH` في `SbaaPatternDetector`.
- اختبار فركتال Python SMC و FVG في `tests/test_python_strategies.py`.
- التحقق من منح `0` نقاط هيكلية في `SbaaScoringEngine` عندما يكون السوق مسطحًا.

## 8. الحالة الفعلية في الكود
**يعمل حسابيًا** — مكونات حقيقية تعمل في TypeScript و Python مع توثيق التقدير الخوارزمي.
