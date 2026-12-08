# 08. Japanese Candlestick Patterns (`candlestick_pattern`)

## 1. التعريف الرياضي للمؤشر/الأداة
النسب الهندسية للشمعة:
$$Body = |C - O|, \quad Range = H - L$$
$$UpperWick = H - \max(O, C), \quad LowerWick = \min(O, C) - L$$

## 2. وظيفة العنصر داخل الاستراتيجية
تمثّل نواة الزناد الأساسي في محرك **SBAA** لاكتشاف 14+ نموذجًا هندسيًا (Pin Bar, Engulfing, Morning/Evening Star, Tweezer, Harami, Inside Bar Breakout, Outside Bar, Three Soldiers/Crows) بالإضافة لحظر التداول الفوري عند تشكّل **Doji** تردد (`bodyRatio <= 0.12` مع فتيلتين طويلتين).

## 3. البيانات المطلوبة لتشغيله
- شموع OHLC مغلقة (`>= 5` شموع؛ يُفضل `>= 14` لحساب مرجعية `ATR`).

## 4. المعادلات الفعلية المستخدمة في الكود
- `SbaaPatternDetector.ts` و `CandlestickPatternEngine.ts` و `CandlestickPatternStrategy.ts`: تطبق نسبًا ثابتة للفتائل والأجسام مقابل المدى الكلي للشمعة ومتوسط `ATR(14)`، دون أي استباق لشموع غير مغلقة.

## 5. الإعدادات الافتراضية
- `minWickRatio` (Pin Bar): `0.55`
- `maxDojiBodyRatio`: `0.12`
- `weight`: `1.3`

## 6. القيود والمخاطر المعروفة
- تعتمد النماذج متعددة الشموع (مثل Morning Star) على غياب الفجوات في الفوركس المستمر، لذا جرى ضبط عتبات الاحتواء على شروط متصلة.
- قد تظهر أنماط متعاكسة في آنٍ واحد داخل التذبذب؛ يعالج `SbaaPatternDetector` ذلك بترتيب الثقة وتطبيق قاعدة تعارض Doji.

## 7. الاختبارات المطلوبة
- اختبار كشف كل نموذج على حدة (مغطى عبر `sbaaEngineVerification.test.ts` و `sbaaComprehensiveAudit.test.ts`).
- اختبار إجبار `decision = WAIT` عند ظهور شمعة Doji.

## 8. الحالة الفعلية في الكود
**يعمل حسابيًا** — منفذ ومختبر في `SbaaPatternDetector.ts` و `CandlestickPatternStrategy.ts`.
