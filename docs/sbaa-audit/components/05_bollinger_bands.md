# 05. Bollinger Bands (`bollinger_bounce`)

## 1. التعريف الرياضي للمؤشر/الأداة
$$Middle = SMA(N), \quad \sigma = \sqrt{\frac{1}{N} \sum_{i=0}^{N-1} (Close_{t-i} - Middle)^2}$$
$$Upper = Middle + k \cdot \sigma, \quad Lower = Middle - k \cdot \sigma$$
$$Bandwidth = \frac{Upper - Lower}{Middle}, \quad \%B = \frac{Close - Lower}{Upper - Lower}$$

## 2. وظيفة العنصر داخل الاستراتيجية
- في `BollingerBounceStrategy`: يلتقط الارتداد عند ملامسة الحدين العلوي والسفلي مع تأكيد الشمعة.
- في `SbaaPatternDetector`: يكشف الانضغاط السعري (Bollinger Squeeze) متبوعًا بانفجار سعري خارج النطاق.

## 3. البيانات المطلوبة لتشغيله
- شموع OHLC مغلقة (`>= 22` شمعة للفحص المزدوج).

## 4. المعادلات الفعلية المستخدمة في الكود
- `server/indicators.ts` و `python/indicator_engine.py`: يحسبان الانحراف المعياري للمجتمع (القسمة على `N`).
- `server/sbaa/SbaaPatternDetector.ts`: بعد الإصلاح، يتحقق من انضغاط الشمعة السابقة مقارنة بسقف متكيف مع نسبة ATR إلى السعر (`min(0.008, max(0.0008, (atr/close)*3.5))`) ثم توسع `bb.bandwidth > prevBb.bandwidth` مع كسر الحد العلوي أو السفلي.

## 5. الإعدادات الافتراضية
- `period`: `20`
- `stdDevMultiplier`: `2`
- `weight`: `1.25`

## 6. القيود والمخاطر المعروفة
- استخدام التباين بالقسمة على `N` يطابق TradingView ولكنه يختلف عن دوال pandas الافتراضية (`ddof=1`).
- تم إصلاح الثغرة السابقة التي كانت تعتبر `bandwidth <= 0.008` انضغاطًا دائمًا على أزواج الفوركس منخفضة التقلب.

## 7. الاختبارات المطلوبة
- تطابق `upper`, `middle`, `lower`, `bandwidth`, `percentB` بين TypeScript و Python.
- كشف `BOLLINGER_SQUEEZE_BUY`/`SELL` بعد تجميع ضيق وانفجار سعري، وعدم إطلاقه في التذبذب العادي.

## 8. الحالة الفعلية في الكود
**يعمل حسابيًا** — تم إصلاح عتبة السكويز وتوحيد المعادلات بين محركي TS و Python.
