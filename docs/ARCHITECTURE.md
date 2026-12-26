# البنية الداخلية — إسلام بودكاست

## نظرة عامة

التطبيق صفحة ثابتة واحدة (SPA بسيطة) بلا إطار عمل وبلا خطوة بناء:

```
GitHub Actions (يوميًا) ──► scripts/build-catalog.mjs ──► catalog.json + search-index.json + sync-report.json
                                                              │
GitHub Pages ◄── index.html + theme.js + styles.css + app.js + rss.js + catalog.json + search-index.json + assets/ + fonts/
                                                              │
المستخدم في تيليجرام ──► app.js ──► fetch XML من raw.githubusercontent.com ──► rss.js (DOMParser)
                              ├──► fetch search-index.json (عند أول بحث فقط)
                              │
                              ├──► <audio> (روابط الصوت الأصلية على خوادم المصدر)
                              ├──► localStorage (السمة، الإعدادات، المفضلة، الاستئناف)
                              └──► Telegram.WebApp.CloudStorage (مزامنة المفضلة/الإعدادات/الاستئناف)
```

- **لا خادم خاص ولا قاعدة بيانات**: كل الحالة على الجهاز + سحابة تيليجرام الاختيارية.
- **الكتالوج** ثابت بجانب الصفحة ويُحدَّث يوميًا عبر دفعة مباشرة من GitHub Actions.
- **الحلقات** لا تُخزَّن في الكتالوج؛ تُجلب XML القائمة عند فتحها وتُحلَّل في المتصفح.
- **فهرس البحث** ملف ثابت منفصل فيه عناوين الحلقات فقط، يُحمَّل مرة واحدة عند أول بحث ثم يبقى في الذاكرة؛ لا يُحمَّل عند فتح التطبيق.

## الملفات الرئيسية

| الملف | المسؤولية |
|---|---|
| `index.html` | الهيكل الثابت: CSP، سبايت أيقونات SVG، الشريط العلوي، المشغّل المصغّر، ورقة المشغّل، ورقة مؤقّت النوم، التوست |
| `theme.js` | قراءة السمة من `localStorage` قبل تحميل CSS (يمنع وميض الثيم) |
| `styles.css` | كل التنسيق: متغيرات CSS للسمتين، RTL، استجابة، `@supports` لبدائل `color-mix` و`aspect-ratio`، `prefers-reduced-motion`، `html.low-fx` |
| `app.js` | كل منطق التطبيق داخل IIFE واحد: الحالة، التوجيه بالـ hash، العرض والقوالب، المشغّل الصوتي، البحث، المفضلة، الاستئناف، المزامنة، تكامل تيليجرام |
| `rss.js` | محلّل خلاصات RSS 2.0 / Atom / RDF عبر `DOMParser` مع تعقيم الروابط، وتسجيل `window.IslamRss` و`globalThis.IslamRss` |
| `serve.mjs` | سيرفر معاينة محلي (Node 18+، بلا حزم): قائمة سماح للملفات المنشورة + رؤوس أمان |
| `catalog.json` | الكتالوج المولَّد (شجرة الشيخ + شجرة القرآن + إحصاءات) |
| `search-index.json` | فهرس مولَّد لعناوين الحلقات لكل قائمة (للبحث الفوري دون تحميل الخلاصات كلها) |
| `catalog.config.json` | إعدادات البناء (المستودع المصدر، الشيوخ، الأسماء الرسمية، الصور، القرآن) |
| `scripts/build-catalog.mjs` | المولّد: GitHub API + ETag/SHA + تحليل XML/OPML (بما فيه عناوين الحلقات) + مقارنة + كتابة الكتالوج وفهرس البحث والتقرير |
| `scripts/check-catalog.mjs` | فحص سلامة `catalog.json` و`search-index.json` و`catalog.config.json` و`sync-report.json` (يخرج 1 عند أي خطأ) |
| `scripts/sync-summary.mjs` | ملخص Markdown لمخرجات GitHub Actions من `sync-report.json` |

## نموذج البيانات

### `catalog.json`

```jsonc
{
  "version": 1,
  "generatedAt": "2026-12-25T18:08:13.326Z",
  "source": { "repo": "dev-fos/islampodcast", "branch": "main", "url": "...", "license": "MIT", "channelUrl": "...", "treeSha": "...", "opmlSha": "..." },
  "stats": { "sheikhs": 16, "sheikhPlaylists": 634, "sheikhEpisodes": 17402, "sheikhDurationSec": 29034190, "quranReaders": 14, "quranSurahs": 1511 },
  "sheikhs": [ /* عقدة شيخ: children = تصنيفات → قوائم، أو قوائم مباشرة إذا كانت XML في جذر مجلد الشيخ */ ],
  "quran": { "type": "entity", "children": [ /* قرّاء → سور */ ] }
}
```

- عقدة قائمة الشيخ (`kind: "feed"`): `id` (مسار داخل المستودع المصدر)، `title`، `cover`، `sha` (بصمة blob في git)، `episodeCount`، `durationSec`.
- عقدة قائمة القرآن (`kind: "quran"`): `feedUrl`، `itemLabel: "سورة"`، `episodeCount`، `etag`.
- عناوين الحلقات وروابط الصوت والمدة التفصيلية لا تُخزَّن في الكتالوج؛ مصدرها XML القائمة وقت التشغيل، وعناوين الحلقات وحدها تُخزَّن في `search-index.json` للبحث.

### `search-index.json`

```jsonc
{
  "version": 1,
  "generatedAt": "2026-12-25T18:08:13.326Z",
  "tracks": {
    "عثمان-الخميس/…xml": ["عنوان الحلقة الأولى", "عنوان الحلقة الثانية"],
    "quran:ajm": ["001 - سورة الفاتحة", "…"]
  }
}
```

- مفاتيح `tracks` هي `id` كل قائمة في الكتالوج (مسارات XML للشيوخ، و`quran:<slug>` للقرّاء)، والقيم عناوين الحلقات **بالترتيب الأصلي نفسه** الذي يعرضه التطبيق (مع تجاهل العناصر بلا رابط صوت كما في `rss.js`).
- الملف مبني من نفس الخلاصات التي تُبنى منها بيانات الكتالوج؛ عند إعادة استخدام خلاصة لم تتغيّر `sha` تُعاد عناوينها من الفهرس السابق، وإن لم تكن متاحة تُعاد قراءة الخلاصة.
- القيمة `[]` تعني أن العناوين غير متاحة مؤقتًا (فشل جلب الخلاصة)؛ يقبلها الفحص وتُملأ في التشغيل التالي، ولا تُحسب عنوانًا.
- في التطبيق: يُجلب الفهرس مرة واحدة عند أول كتابة في البحث، وتُطابق الأقسام/القوائم/الشيوخ/القرّاء من الكتالوج، بينما تُطابق الحلقات على **عنوان الحلقة فقط** (مع تطبيع عربي) وتُعرض بعد نتائج المكتبة مع تنويع بين الشيوخ/القرّاء داخل كل درجة ترتيب. اختيار حلقة يحفظ `pendingEpisode` ثم يفتح مسار القائمة، وبعد جهوزية الحلقات يُنتقل إلى الحلقة المطابقة (بالفهرس مع تحقق من العنوان ثم البحث بالعنوان) وتُشغَّل.
- ترتيب قوائم التشغيل داخل كل قسم/شيخ يُستخدم فيه مفتاح ترتيب طبيعي (`naturalTitleKey`) يحوّل «الموسم/الجزء الأول، الثاني… العاشر» والأرقام إلى قيم مرقّمة، فتجري المواسم والأجزاء بالترتيب الصحيح.
- `check-catalog.mjs` يتحقق من: الإصدار، التاريخ، تطابق المصدر مع الإعدادات، تفرد المعرفات، صحة الأنواع والعدّادات والروابط (https للأغلفة والخلاصات، مسارات `assets/` للصور المحلية)، صحة `sha`، واتساق الإحصاءات، ومن `search-index.json`: الإصدار والتاريخ وأن كل قائمة في الكتالوج لها مصفوفة عناوين بطول `episodeCount` (أو `[]` مؤقتًا) بلا عناوين فارغة وبلا مفاتيح غريبة.

### حالة العميل (`app.js`)

- `state` كائن واحد: المسار الحالي و`routeToken` (لمنع تسابق الطلبات)، كاش الخلاصات `feeds` (Map من `Promise`)، `episodes`، قائمة الانتظار `queue` + `qIndex` + `queueKey`، أعلام التشغيل (`playing/loading/error/seeking`)، `pendingSeek`/`lastStartAt`/`httpTried`، البحث (`search` مع فهرس الحلقات المحمّل وأعلام التحميل/الفشل)، `pendingEpisode` (الحلقة المطلوب تشغيلها بعد فتح قائمة من نتيجة بحث)، المفضلة `favs`/`favMap`، الاستئناف `resume`، الإعدادات (السرعة/التكرار/العشوائي/مؤقّت النوم).
- كل القوالب HTML تُبنى كنصوص وتُمرَّر عبر `esc()` (تهريب `& < > " '`). الروابط تُمرَّر عبر قائمة سماح `http/https`.

### مفاتيح التخزين

| المفتاح | المكان | القيمة |
|---|---|---|
| `islampodcast_theme_v1` | localStorage | `'dark'` أو `'light'` |
| `islampodcast_prefs_v1` | localStorage | `{v:2, speed, repeat, shuffle, favs:[...], updatedAt}` |
| `islampodcast_resume_v1` | localStorage | `{resume:{...}|null, timerEnd, timerMin}` |
| `islampodcast_v1_meta` | CloudStorage | `{n, updatedAt, gen}` — عدد الأجزاء وآخر تعديل ووسم الجيل |
| `islampodcast_v1_p_<gen>_<i>` | CloudStorage | أجزاء الحمولة (JSON مُرمَّز بـ `encodeURIComponent`، كل جزء ≤ 3500 حرف) |
| `islampodcast_v1_part_<i>` | CloudStorage | التنسيق القديم (قراءة فقط للتوافق عند غياب `gen`) |

### المزامنة السحابية (نسخ-عند-الكتابة)

1. **قراءة عند الإقلاع** (`initCloud`): تقرأ `meta`؛ إن وُجد `gen` تقرأ أجزاء `p_<gen>_<i>` (دفعة واحدة عبر `getItems` إن توفّرت)، وإلا تقرأ `part_<i>` القديمة. أي جزء ناقص/زائد الطول/حمولة تالفة ⇒ البيانات معتبرة تالفة، ويُعاد رفع المحلي إن وُجد.
2. **دمج**: توحيد المفضلة بلا تكرار (بحد 500)، والأحدث `updatedAt` يفوز بالإعدادات، والأحدث `ts` يفوز بالاستئناف. إن كان المحلي أحدث أو اندمجت إضافات يُجدول رفع.
3. **كتابة** (`cloudSaveNow`): تُنشأ أجزاء بمفاتيح جيل جديد أولًا، ثم تُكتب `meta` أخيرًا؛ وعند النجاح فقط تُحذف أجزاء الجيل السابق (والقديمة `part_*`) ثم تُنظَّف الأجزاء اليتيمة عبر `getKeys` إن توفّرت. فشل جزئي ⇒ النسخة القديمة تبقى سليمة ومُشارًا إليها من `meta`.
4. `cloudBusy` يمنع أي كتابة أثناء القراءة/الدمج في الإقلاع، ثم يُرفع أي حفظ مؤجَّل في `finally`.
5. التحديث بعد الدمج يجري **في المكان** (تحديث المشغّل والمفضلة وبطاقة الاستئناف) دون إعادة بناء الرئيسية، حتى لا يُفقد تركيز حقل البحث أو الكتابة.

## المشغّل الصوتي

- عنصر `<audio id="audio">` واحد يُدار من `app.js`.
- `playIndex(i, startAt)`: يضبط `state.qIndex`، يجهّز المصدر إن تغيّر (`dataset.src` + `src`)، يضبط `pendingSeek`/`lastStartAt`، يعيد `httpTried=false`، ثم `attemptPlay`.
- **الاستئناف المؤجَّل** (`applyPendingSeek`): يُطبَّق عند `loadedmetadata`/`durationchange`/`canplay`؛ إن كانت المدة `Infinity` (بثّ مجزّأ) يُضبط الموضع مباشرة بدل إسقاطه، وإن كان الموضع بعد نهاية الملف تقريبًا يُلغى.
- **ترقية http → https**: رابط `http` يُرقّى إلى `https` للعرض، مع حفظ الأصل في `httpUrl`؛ إذا فشل تحميل `https` يُعاد المحاولة مرة واحدة بالرابط الأصلي (`retryViaHttpIfNeeded`)، ثم `markPlaybackError` عند الفشل.
- **كتابة الاستئناف** (`writeResume`): لا تُكتب إطلاقًا والحالة خطأ، وفي حدث `pause` لا تُكتب إلا إذا كان `currentTime ≥ 0.2`؛ وتُكتب أيضًا دوريًا أثناء التشغيل وعند الإيقاف اليدوي.
- **أحداث `<audio>`**: `playing/play/pause/ended/timeupdate/durationchange/loadedmetadata/canplay/progress/waiting/stalled/error` + `Media Session` (play/pause/stop/prev/next/seekto/seekforward/seekbackward، مع تحقق من صحة `seekTime`).
- **مؤقّت النوم**: `setInterval` كل ثانية، وتحديث DOM فقط عند تغيّر التوقيع `(active|timerMin|text)`، وإعادة فحص عند `visibilitychange`. عند الانتهاء: إيقاف التشغيل + رسالة.
- **تحميل الملف**: `downloadFile` داخل تيليجرام (8.0+) مع مؤقّت احتياطي 12 ثانية ثم `openExternal` مرة واحدة، أو فتح الرابط مباشرة خارج تيليجرام.
- **ورقة المشغّل** (`<dialog>`-شكل): فتح/إغلاق مع `inert` + `aria-hidden` على الخلفية، حصر التركيز (Tab/Shift+Tab)، إغلاق بـ Escape، وإعادة التركيز للعنصر السابق.

## التوجيه والتنقّل

- توجيه بالـ hash: `hashchange` → `parseRoute` → `runRoute` مع `routeToken` متزايد يلغي نتائج المسارات القديمة.
- روابط **Main Mini App** (`startapp`): يُقرأ `start_param` من `Telegram.WebApp.initDataUnsafe` أو `tgWebAppStartParam` من الاستعلام/هاش الإقلاع قبل تنظيف الهاش في `boot()`، ثم يُحوَّل بعد تحميل الكتالوج عبر `resolveStartapp()` إلى مسار داخلي (`#/sheikh/...` عندما تكون القيمة اسم ملف OPML مباشرة بدون بادئة، `#/quran`، `#/quran/<key>` عبر `quran_`، `#/playlist/...` عبر `pl_` وبادئة `sha`، `#/favorites`، `#/about`) ويُثبَّت بـ `history.replaceState`؛ القيم غير المعروفة أو غير المطابقة لـ `A-Za-z0-9_-` (حتى 64 حرفًا) تُتجاهل وتُفتح الرئيسية، وأي `#/...` صريح يتقدّم على `startapp`.
- زر رجوع تيليجرام (`BackButton`) يظهر خارج الرئيسية؛ إن كانت ورقة مفتوحة يُغلقها أولًا، وإلا يرجع للمسار الأب داخل التطبيق. يُخزَّن عمق التنقّل الداخلي في `history.state.ipDepth` (لأن مدخل الصفحة الأولى قد يكون صفحة startapp)؛ إذا كان العمق صفرًا ينتقل إلى `#/` بدل مغادرة التطبيق.
- التمرير يُعاد لأعلى الصفحة عند تغيير المسار، والتركيز ينتقل إلى العنوان الرئيسي للصفحة.
- مناطق الأمان: متغيرات CSS في `:root` (`--safe-*` = `max(env(safe-area-inset-*), var(--tg-safe-area-inset-*))`، و`--content-*` من `--tg-content-safe-area-inset-*`) تُستخدم في الشريط العلوي والمحتوى والمشغّل المصغّر والورقة والتنبيهات لوضع Full size.

## المحلّل `rss.js`

- `parseFeed(xmlText, feedUrl)`:
  - يهرب كيانات HTML الشائعة (`&nbsp;` وأخواتها) إلى مراجع رقمية قبل `DOMParser` لأن XML لا يعرفها.
  - يرمي خطأ عند وجود `parsererror` بلا `channel`/`feed`/`item`.
  - يدعم RSS 2.0 وRDF (RSS 1.0 حيث العناصر قد تكون خارج `<channel>`) وAtom (يربط `link rel="alternate"` و`enclosure` و`media:content`، ويستخرج المدة من `itunes:duration` بصيغ `HH:MM:SS` أو الثواني أو ISO 8601).
  - `normalizeUrl` / `resolveHttpUrl`: يحلّ الروابط النسبية مقابل رابط الخلاصة، ويقبل `http/https` فقط (يرفض `javascript:` و`data:`)، ويرقّي `http` إلى `https` مع حفظ الأصل في `httpUrl`.
  - يعيد `{title, fullTitle, link, description, cover, items:[{title, url, httpUrl, type, link, durationSec, pubDate, description}]}`.

## الأمان باختصار

راجع [`SECURITY.md`](SECURITY.md) للنموذج الكامل. أهم الضوابط: CSP صارم في `index.html` (ورأس في `serve.mjs`)، بلا سكربتات أو معالجات أحداث مضمّنة، تهريب كل النصوص، قائمة سماح `http/https` للروابط والصور، `rel="noopener"`/`noopener` عند فتح الخارج، `referrerpolicy="no-referrer"` للصور، `X-Content-Type-Options: nosniff`، صلاحيات GitHub Actions بأقل قدر، وActions مثبّتة ببصمات SHA.

## التوافق

- **المتصفحات/WebView**: يعتمد على ميزات حديثة لكن مع بدائل: `color-mix` له بدائل متغيرات CSS، `aspect-ratio` له `@supports not`، `dvh` معه `vh` كسُلّم، `inert` يُضبط كخاصية DOM (يتجاهله المتصفح القديم بهدوء دون كسر)، `AbortController` و`getItems`/`getKeys` تُفحص قبل الاستخدام.
- **iOS/Android**: ملفات صوتية عبر `<audio>` القياسي، `playsinline` غير مطلوب للصوت، والاستئناف بعد `NotAllowedError` يعرض «اضغط زر التشغيل للمتابعة». أزرار الوسائط عبر `Media Session` حيث تتوفر.
- **روابط http**: عند فتح الموقع عبر HTTPS يمنع المتصفح المحتوى المختلط، لذا الترقية إلى https أساسية؛ والرجوع إلى http يفيد أساسًا في المعاينة المحلية أو إن سمح المتصفح.
