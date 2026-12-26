# دليل التطوير والاختبار

## المتطلبات

- Node.js 18 أو أحدث (بدون أي حزم npm).
- لا حاجة لمدير حزم؛ المشروع كله ملفات ثابتة + سكربتات Node مدمجة.
- للاختبار الحي في تيليجرام: نسخة منشورة على HTTPS (GitHub Pages) أو نفق HTTPS.

## تشغيل محلي

```bash
cd islam-podcast
node serve.mjs             # http://localhost:8090
node serve.mjs 8123        # منفذ مخصص
npm run serve              # نفس الأمر عبر package.json
```

`serve.mjs` يقدّم فقط: `index.html`, `theme.js`, `app.js`, `rss.js`, `styles.css`, `catalog.json`, `search-index.json` + `assets/*` + `fonts/*`. أي مسار آخر (مثل `/scripts/build-catalog.mjs` أو `/.git/config` أو `../`) يُرفض بـ 400/404، ويُتحقق من `realpath` ضد الروابط الرمزية.


## أوامر `package.json`

| الأمر | ماذا يفعل |
|---|---|
| `npm run serve` | يشغّل `serve.mjs` على 8090 |
| `npm run sync` | `node scripts/build-catalog.mjs` (تحديث تدريجي) |
| `npm run sync:fresh` | إعادة بناء كاملة للكتالوج |
| `npm run check` | `node scripts/check-catalog.mjs` |
| `npm test` | `node --test tests/*.test.mjs` |

## الاختبارات

### اختبارات Node المدمجة (`tests/`)

| الملف | التغطية |
|---|---|
| `build-catalog.test.mjs` | دوال المولّد النقية (تحليل الوسائط، decodeEntities، cleanTitle، duration، feed/OPML parsing، collectOldCatalog، comparableCore…) + سيناريوهات تكامل على مستودع بيانات وهمي |
| `check-catalog.test.mjs` | قبول كتالوج صالح ورفض كل نوع فساد (معرّفات مكررة، أنواع خاطئة، روابط غير https، شا غير صالح، إحصاءات متناقضة…) |
| `rss.test.mjs` | `parseDuration` (HH:MM:SS/ثوانٍ/ISO 8601)، `normalizeUrl` (ترقية http بلا حساسية لحالة الأحرف + الروابط النسبية)، `isHttpUrl`، ورفض المدخلات الفارغة |
| `serve.test.mjs` | قائمة السماح، رفض الخروج عن الجذر والملفات المخفية، المناهج، ترويسات الأمان، المنفذ غير الصالح |

```bash
npm test
node --test tests/rss.test.mjs
node scripts/check-catalog.mjs
node scripts/build-catalog.mjs --help
```

ملاحظة: `rss.js` يعتمد على `DOMParser` الخاص بالمتصفح في `parseFeed`؛ لذلك اختباراته في Node تغطي الدوال النقية فقط، وسلوك `parseFeed` الكامل يُختبر في المتصفح (Playwright أدناه).

### الاختبار في متصفح حقيقي (Playwright)

بيئة التطوير تستخدم `playwright-core` مع Chromium المحلي (بدون تنزيل متصفحات). اختبارات التكامل الخارجية موجودة في `/tmp/opencode/pwtest` (خارج المستودع، لأنها بيئة تطوير وليست جزءًا من التطبيق):

- `islam-e2e.mjs`: التصفّح، البحث، اللعب، الإيقاف، الأخطاء.
- `islam-v2.mjs`: المفضلة، الاستئناف، التحميل (بمحاكاة `Telegram.WebApp`)، المزامنة السحابية، الأخطاء.
- `islam-narrow.mjs`: الشاشات الضيقة 320px.
- `audit-ux/audit2.mjs`: تدقيق UX/إتاحة (تجاوز أفقي، ورقة المشغّل، حصر التركيز، تباين…).
- `audit-ux/fixes-probe.mjs`: فحوص الإصلاحات الأمنية/الوظيفية (استئناف، http fallback، تلف السحابة…).

طريقة المحاكاة: اعتراض `https://telegram.org/js/telegram-web-app.js*` وخدمة بديل يوفّر `Telegram.WebApp` وهمي (CloudStorage، downloadFile، BackButton، HapticFeedback)، واعتراض الخلاصات وملفات الصوت (WAV مولّد في الذاكرة مع دعم Range).

### الفحص اليدوي المقترح قبل الإصدار

1. افتح الرئيسية في تيليجرام (أو متصفح عادي): الوضع داكن افتراضيًا، بطاقتا الشيخ والقرآن، «كمّل سماعك» تظهر بعد سماع أي حلقة.
2. افتح تصنيفًا ← قائمة ← حلقة: شغّل، أوقف، انتقل للتمرير، غيّر السرعة، كرّر/عشوائي.
3. «تشغيل الكل» من قائمة طويلة (43 حلقة) وتحقّق من الترتيب والانتقال التالي.
4. أضف/أزل مفضلة من الصف ومن الورقة، افتح `#/favorites`، شغّل منها.
5. حمّل ملفًا داخل تيليجرام وخارجه (يفتح المتصفح عند فشل/غياب `downloadFile`).
6. مؤقّت النوم: اختر دقيقة/جرّب 15 دقيقة (أو عدّل الوقت يدويًا في devtools) وتحقّق من الإيقاف.
7. اخرج وأعد الدخول: السمة، المفضلة، الإعدادات، الاستئناف، المزامنة السحابية بين جهازين إن أمكن.
8. اقطع الشبكة: رسالة خطأ + إعادة المحاولة للقائمة، ورسالة + «افتح المصدر» للصوت.
9. جرّب الوضع الفاتح، وتكبير الخط، وقارئ الشاشة (VoiceOver/TalkBack)، والشاشة الأفقية، وجهازًا ضيقًا 320px.
10. روابط startapp: افتح `/?startapp=quran` و`/?startapp=sheikh_othmanalkhamees` و`/?startapp=sheikh_BelWahinhya` و`/?startapp=quran_ajm` (أو داخل تيليجرام `https://t.me/islampodcast_bot?startapp=...` بعد تفعيل Main Mini App) وتأكد من الوصول للوجهة الصحيحة، وأن قيمة غير معروفة تفتح الرئيسية، وأن زر الرجوع من صفحة وصلت عبر startapp يعود للرئيسية. جرّب أيضًا `--tg-safe-area-inset-*` و`--tg-content-safe-area-inset-*` في Full size على جهاز به نوتش.

## مصفوفة التوافق

| المنصة/المتصفح | الحالة | ملاحظات |
|---|---|---|
| Telegram Android (WebView Chromium حديث) | مدعوم ومختبر جزئيًا عبر Chromium | `downloadFile` من 8.0، `CloudStorage`، `BackButton`، `HapticFeedback` |
| Telegram iOS (WKWebView) | مدعوم نظريًا (لم يُختبر حيًا في بيئة التطوير) | يعتمد على ميزات Safari 15+؛ `NotAllowedError` يعرض تلميح «اضغط زر التشغيل»؛ `inert` مدعوم من iOS 15.5 |
| Telegram Desktop (Windows/macOS/Linux) | مدعوم نظريًا | Chromium/WebKit مدمج؛ `downloadFile` قد يختلف فيفتح المتصفح كبديل |
| Telegram Web (A/K) في iframe | مدعوم | CSP يسمح بإطار `telegram.org`؛ التخزين السحابي يعمل |
| Chrome/Edge 105+ | مدعوم | كل الميزات |
| Firefox 110+ | مدعوم نظريًا (لم يُختبر حيًا) | `color-mix` من 113، وله بدائل متغيرات؛ `inert` من 112 |
| Safari 15.4+ (macOS/iOS) | مدعوم نظريًا | `inert` من 15.5، `aspect-ratio` من 15، وله بديل؛ `dvh` من 15.4 مع سُلّم `vh` |
| متصفح قديم بلا `color-mix`/`aspect-ratio`/`dvh`/`inert` | يعمل بواجهة مبسّطة | بدائل CSS في `@supports`/`:root`، وفحص `inert` في JS |
| بدون تيليجرام (متصفح عادي) | يعمل كاملًا | السحابة والتحميل داخل تيليجرام معطّلان بهدوء، ويفتح رابط التحميل/المصدر في تبويب جديد |

> لماذا لا توجد اختبارات Firefox/WebKit حية؟ بيئة Alpine/musl الحالية لا توفر مكتبات glibc اللازمة لهما؛ التحقق منهما يعتمد على المصفوفة أعلاه وبدائل CSS/JS المفحوصة يدويًا في الكود.

## الترحيلات والتوافق الخلفي

- **التنسيق السحابي**: `meta` بلا `gen` = تنسيق قديم `islampodcast_v1_part_<i>` ويُقرأ ثم يُرقّى تلقائيًا عند أول حفظ. لا تحذف قراءة التنسيق القديم قبل مرور إصدارين على الأقل.
- **`localStorage`**: `islampodcast_prefs_v1` يحمل `v:2`؛ الحقول الناقصة تُستكمل بقيم افتراضية عند القراءة.
- **الكتالوج**: `version: 1`؛ أي تغيير في الشكل يجب أن يرفع الإصدار ويحدّث `check-catalog.mjs` و`app.js` معًا.

## النشر

- الفرع `main` هو فرع النشر عبر GitHub Pages (legacy من `/`).
- دفع أي تغيير في `islam-podcast/` إلى `main` يعيد نشر الصفحة تلقائيًا.
- سير العمل اليومي `update-catalog.yml` يحتاج صلاحية `contents: write` (ممنوحة داخل الملف) ويستخدم `GITHUB_TOKEN` المدمج.
- أي إجراء خارجي (دفع، إنشاء PR، حذف) يتطلب تأكيد المستخدم قبل التنفيذ.

## استكشاف الأخطاء

| العَرَض | السبب المحتمل | الحل |
|---|---|---|
| «تعذّر تحميل القائمة» | XML المصدر تغيّر/الرابط غير متاح/CORS | جرّب «إعادة المحاولة»، تحقق من `raw.githubusercontent.com`، شغّل `node scripts/check-catalog.mjs` |
| «انتهت مهلة تحميل القائمة» | الشبكة بطيئة (>20 ثانية) | أعد المحاولة؛ الكاش `feeds` يُمسح عند الفشل |
| صوت لا يعمل على iOS | حظر التشغيل التلقائي بعد استئناف غير مباشر | اضغط زر التشغيل (التطبيق يعرض تلميحًا) |
| فشل `https` لملف قديم | الخادم بلا TLS | يُجرَّب `http` الأصلي تلقائيًا مرة واحدة |
| المزامنة لا تعمل | خارج تيليجرام أو إصدار قديم أو `getItems` غير متاح | تعمل تلقائيًا في بيئة تيليجرام 6.9+؛ التطبيق يعمل بدونها |
| `sync-report.json` تغيّر بلا تغيير في الكتالوج | تغيّر وقت الفحص فقط | طبيعي؛ سير العمل لا يدفع في هذه الحالة |
