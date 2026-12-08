# 20. Volume & Liquidity (`volume_flow`)

## 1. التعريف الرياضي للمؤشر/الأداة
$$MFM = \frac{(Close - Low) - (High - Close)}{High - Low}$$
$$CMF_{14} = \frac{\sum_{i=1}^{14} (MFM_i \cdot Vol_i)}{\sum_{i=1}^{14} Vol_i}, \quad OBV_t = OBV_{t-1} + \text{sign}(\Delta Close_t) \cdot Vol_t$$

## 2. وظيفة العنصر داخل الاستراتيجية
قياس ضغط التراكم والتصريف المالي (`CMF > +0.10` للشراء، `CMF < -0.10` للبيع) المصاحب لاتجاه إغلاق الشمعة.

## 3. البيانات المطلوبة لتشغيله
- شموع OHLCV مغلقة (`>= 16` شمعة).

## 4. المعادلات الفعلية المستخدمة في الكود
- `VolumeFlowStrategy.ts` يحسب `CMF(14)`.
- **تم التحديث في التدقيق**: يميّز الآن صراحةً بين:
  1. `Exchange Volume` (حجم تداول بورصة فعلي مثل بيانات Binance)
  2. `OTC Tick-Count Proxy` (عدد النبضات في أزواج Pocket Option OTC)
  3. `Price-Range Proxy` ($\max(0.0001, \frac{H - L}{O} \cdot 10^5)$ عند غياب الحجم في Yahoo FX)
- كما تم إضافة `calculate_obv` و `calculate_vwap` في Python لمطابقة `server/indicators.ts`.

## 5. الإعدادات الافتراضية
- `period`: `14`
- `cmfThreshold`: `0.10`
- `weight`: `1.35`

## 6. القيود والمخاطر المعروفة
- **قيد مصدر البيانات الأساسي**: في عقود الخيارات الثنائية و **Pocket Option OTC** لا يوجد دفتر أوامر مركزي (Order Book Volume)؛ قيمة `volume` في الكود تزداد بمقدار `+1` عند كل نبضة تيك (`CandleBuilder.ts`)، لذلك فهي **مقياس نشاط نبضي (Tick-Count Proxy)** وليست حجم سيولة مؤسسية حقيقية.

## 7. الاختبارات المطلوبة
- التحقق من وسم `isOtcTickVolumeProxy` و `usedRangeProxy` بدقة دون إيهام.
- تطابق `OBV` و `VWAP` بين TypeScript و Python.

## 8. الحالة الفعلية في الكود
**يعمل حسابيًا** — يعمل مع الإفصاح الصريح عن طبيعة حجم التيك في OTC وبديل النطاق السعري.
