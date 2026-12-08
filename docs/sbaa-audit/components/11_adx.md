# 11. ADX (`adx_trend`)

## 1. التعريف الرياضي للمؤشر/الأداة
$$TR = \max(H - L, |H - C_{prev}|, |L - C_{prev}|)$$
$$+DI = 100 \cdot \frac{Wilder(+DM, 14)}{Wilder(TR, 14)}, \quad -DI = 100 \cdot \frac{Wilder(-DM, 14)}{Wilder(TR, 14)}$$
$$DX = 100 \cdot \frac{|+DI - (-DI)|}{+DI + (-DI)}, \quad ADX = Wilder(DX, 14)$$

## 2. وظيفة العنصر داخل الاستراتيجية
قياس قوة الترند وفصل السوق الاتجاهي القوي (`ADX >= 25`) عن التذبذب العرضي الضعيف (`ADX < 20`) في كل من `AdxTrendStrategy` و `SbaaScoringEngine` و `TREND FOLLOWING PRO`.

## 3. البيانات المطلوبة لتشغيله
- شموع OHLC مغلقة (`>= 2 * period + 1 = 29` شمعة على الأقل لتمليس +DI/-DI ثم DX).

## 4. المعادلات الفعلية المستخدمة في الكود
- `calculateADX(candles, 14)` في `server/indicators.ts` و `calculate_adx` في `python/indicator_engine.py`: يستخدمان تجميع وايلدر الأولي لأول 14 بار ثم التمليس التراكمي عبر كامل التاريخ، ويعيدان `{ adx, plusDI, minusDI, trendStrength }`.

## 5. الإعدادات الافتراضية
- `period`: `14`
- `minAdxStrength` (`AdxTrendStrategy`): `25` (`20` في `TREND FOLLOWING PRO`)
- `weight`: `1.35`

## 6. القيود والمخاطر المعروفة
- يعتمد على قيمة البذرة التاريخية؛ قد يختلف قليلًا حسب طول السلسلة الممررة عند الأرقام القريبة من البداية، ومؤشر ADX نفسه يقيس القوة لا الاتجاه دون +DI/-DI.

## 7. الاختبارات المطلوبة
- تطابق `adx`, `plusDI`, `minusDI` بين TypeScript و Python ضمن تسامح `0.02`.
- رفض سلاسل `< 29` شمعة وإرجاع `null`.

## 8. الحالة الفعلية في الكود
**يعمل حسابيًا** — تنفيذ كامل ومطابق عبر TypeScript و Python.
