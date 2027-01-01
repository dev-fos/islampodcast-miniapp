# البنية الداخلية — إسلام بودكاست

## نظرة عامة

التطبيق صفحة ثابتة واحدة (SPA بسيطة) بلا إطار عمل وبلا خطوة بناء:

```
GitHub Actions (repository_dispatch عند تحديث OPML + يومي احتياطي) ──► scripts/build-catalog.mjs ──► catalog.json + search-index.json + sync-report.json
GitHub Actions (يوميًا) ──► scripts/build-stats.mjs ──GET──► Abacus (عدّادات مجهولة) ──► stats.json
                                                              │
GitHub Pages ◄── index.html + theme.js + styles.css + app.js + share-links.js + rss.js + stats-keys.js + sw.js + catalog.json + search-index.json + stats.json + assets/ + fonts/
                                                              │
المستخدم في تيليجرام ──► sw.js (Service Worker: قوقعة التطبيق والكتالوج والخطوط والصور في Cache Storage؛ شبكة أولًا ثم الكاش)
                              └──► app.js ──► fetch XML من raw.githubusercontent.com ──► rss.js (DOMParser)
                              ├──► share-links.js (روابط المشاركة وstartapp — نقي بلا DOM)
                              ├──► fetch search-index.json (عند أول بحث فقط)
                              ├──► fetch stats.json + Abacus hit/get (الإحصاءات المجهولة)
                              │
                              ├──► <audio> (روابط الصوت الأصلية على خوادم المصدر أو blob: من الكاش المحلي)
                              ├──► fetch الصوت (CORS) ──► Cache Storage (ملفات محفوظة للاستماع دون اتصال)
                              ├──► localStorage (السمة، الإعدادات، المفضلة، الاستئناف، وقت آخر زيارة، فهرس المحفوظات دون اتصال)
                              └──► Telegram.WebApp.CloudStorage (مزامنة المفضلة/الإعدادات/الاستئناف — بدون الملفات المحفوظة)
```

- **لا خادم خاص ولا قاعدة بيانات**: كل الحالة على الجهاز + سحابة تيليجرام الاختيارية.
- **الكتالوج** ثابت بجانب الصفحة ويُحدَّث عبر GitHub Actions: حدث `repository_dispatch` (نوع `opml-updated`) يرسله سير عمل `notify-catalog.yml` في مستودع المصدر عند `push` يعدّل أي `**.opml` (إضافةً إلى فحص يومي احتياطي 03:17 UTC وتشغيل يدوي)، ثم دفع مباشر إلى `main` عند تغيّر المحتوى.
- **الحلقات** لا تُخزَّن في الكتالوج؛ تُجلب XML القائمة عند فتحها وتُحلَّل في المتصفح.
- **فهرس البحث** ملف ثابت منفصل فيه عناوين الحلقات فقط، يُحمَّل مرة واحدة عند أول بحث ثم يبقى في الذاكرة؛ لا يُحمَّل عند فتح التطبيق.
- **الإحصاءات**: الزيارات والاتصال والاستماع تُرسل كعدّادات (hit) إلى Abacus بمفاتيح مجزّأة من `stats-keys.js`؛ `stats.json` الثابت يُبنى يوميًا من قراءات GET لنفس العدّادات (شخصيات + قوائم + زيارات + ملفات أكثر 10 قوائم) ويقرأه التطبيق عند فتح الإعدادات.

## الملفات الرئيسية

| الملف | المسؤولية |
|---|---|
| `index.html` | الهيكل الثابت: CSP، سبايت أيقونات SVG، الشريط العلوي (المفضلة/الإعدادات/المظهر)، المشغّل المصغّر، ورقة المشغّل، ورقة مؤقّت النوم، ورقة الإعدادات، التوست |
| `theme.js` | قراءة السمة من `localStorage` قبل تحميل CSS (يمنع وميض الثيم) |
| `styles.css` | كل التنسيق: متغيرات CSS للسمتين، RTL، استجابة، أوضاع العرض الثلاثة (`mode-large`/`mode-medium`/`mode-list`)، ورقة الإعدادات والإحصاءات، فقاعة التلميح `.longpress-tip`، `@supports` لبدائل `color-mix` و`aspect-ratio`، `prefers-reduced-motion`، `html.low-fx` |
| `app.js` | كل منطق التطبيق داخل IIFE واحد: الحالة، التوجيه بالـ hash، العرض والقوالب، المشغّل الصوتي، البحث، المفضلة (حلقات/شخصيات/قوائم)، الاستئناف المتعدد، الاستماع دون اتصال (Cache Storage + فهرس محلي)، الإعدادات، الإحصاءات، المشاركة وتلميح الضغط المطوّل، تسجيل Service Worker وشريط النسخة المحفوظة (`registerShellWorker`/`setNetworkBanner`/`refreshCatalog`)، المزامنة، تكامل تيليجرام |
| `sw.js` | Service Worker لقوقعة التطبيق دون اتصال: تثبيت مسبق لملفات القوقعة والكتالوج وكل الخطوط والصور، استراتيجيات الشبكة/الكاش، ترويسة `X-Islam-Offline`، تنظيف الكاشات القديمة |
| `stats-keys.js` | مولّد مفاتيح الإحصاءات المجزّأة (UMD: `globalThis.IslamStatsKeys`) — يُحمَّل قبل `app.js` ويستورده `scripts/build-stats.mjs` |
| `share-links.js` | روابط المشاركة وstartapp (UMD: `globalThis.IslamShareLinks` بلا DOM): `tmeStartapp`، `shareUrl`، `playlistParam`، `episodeParam` (بصيغة `pl_<sha>_<index>`)، `resolveStartappParam` — يُحمَّل قبل `app.js` ويستورده اختبار `share-links.test.mjs` |
| `rss.js` | محلّل خلاصات RSS 2.0 / Atom / RDF عبر `DOMParser` مع تعقيم الروابط، وتسجيل `window.IslamRss` و`globalThis.IslamRss` |
| `serve.mjs` | سيرفر معاينة محلي (Node 18+، بلا حزم): قائمة سماح للملفات المنشورة + رؤوس أمان |
| `catalog.json` | الكتالوج المولَّد (شجرة الشخصية + شجرة القرآن + إحصاءات) |
| `search-index.json` | فهرس مولَّد لعناوين الحلقات لكل قائمة (للبحث الفوري دون تحميل الخلاصات كلها) |
| `stats.json` | مولَّد يوميًا: `{version, generatedAt, totals:{today,week,month,total}, personalities:[10], playlists:[10], files:[10]}` وأسماء/عناوين مجمّعة فقط |
| `catalog.config.json` | إعدادات البناء (المستودع المصدر، الشخصيات، الأسماء الرسمية، الصور، القرآن) |
| `scripts/build-catalog.mjs` | المولّد: GitHub API + ETag/SHA + تحليل XML/OPML (بما فيه عناوين الحلقات) + مقارنة + كتابة الكتالوج وفهرس البحث والتقرير |
| `scripts/check-catalog.mjs` | فحص سلامة `catalog.json` و`search-index.json` و`catalog.config.json` و`sync-report.json` (يخرج 1 عند أي خطأ) |
| `scripts/sync-summary.mjs` | ملخص Markdown لمخرجات GitHub Actions من `sync-report.json` |
| `scripts/build-stats.mjs` | مدقّق الإحصاءات اليومي: GET من Abacus لكل الشخصيات والقوائم وزيارات الفترات + ملفات أكثر 10 قوائم (أول 30 ملفًا)، ثم كتابة `stats.json` |

## نموذج البيانات

### `catalog.json`

```jsonc
{
  "version": 1,
  "generatedAt": "2026-12-25T18:08:13.326Z",
  "source": { "repo": "dev-fos/islampodcast", "branch": "main", "url": "...", "license": "MIT", "channelUrl": "...", "treeSha": "...", "opmlSha": "..." },
  "stats": { "personalities": 16, "personalityPlaylists": 801, "personalityEpisodes": 20370, "personalityDurationSec": 41555221, "quranReaders": 14, "quranSurahs": 1511 },
  "personalities": [ /* عقدة شخصية: children = تصنيفات → قوائم، أو قوائم مباشرة إذا كانت XML في جذر مجلد الشخصية */ ],
  "quran": { "type": "entity", "children": [ /* قرّاء → سور */ ] }
}
```

- عقدة قائمة الشخصية (`kind: "feed"`): `id` (مسار داخل المستودع المصدر)، `title`، `cover`، `sha` (بصمة blob في git)، `episodeCount`، `durationSec`.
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

- مفاتيح `tracks` هي `id` كل قائمة في الكتالوج (مسارات XML للشخصيات، و`quran:<slug>` للقرّاء)، والقيم عناوين الحلقات **بالترتيب الأصلي نفسه** الذي يعرضه التطبيق (مع تجاهل العناصر بلا رابط صوت كما في `rss.js`).
- الملف مبني من نفس الخلاصات التي تُبنى منها بيانات الكتالوج؛ عند إعادة استخدام خلاصة لم تتغيّر `sha` تُعاد عناوينها من الفهرس السابق، وإن لم تكن متاحة تُعاد قراءة الخلاصة.
- القيمة `[]` تعني أن العناوين غير متاحة مؤقتًا (فشل جلب الخلاصة)؛ يقبلها الفحص وتُملأ في التشغيل التالي، ولا تُحسب عنوانًا.
- في التطبيق: يُجلب الفهرس مرة واحدة عند أول كتابة في البحث، وتُطابق الأقسام/القوائم/الشخصيات/القرّاء من الكتالوج، بينما تُطابق الحلقات على **عنوان الحلقة فقط** (مع تطبيع عربي) وتُعرض بعد نتائج المكتبة مع تنويع بين الشخصيات/القرّاء داخل كل درجة ترتيب. اختيار حلقة يحفظ `pendingEpisode` ثم يفتح مسار القائمة، وبعد جهوزية الحلقات يُنتقل إلى الحلقة المطابقة (بالفهرس مع تحقق من العنوان ثم البحث بالعنوان) وتُشغَّل.
- ترتيب قوائم التشغيل داخل كل قسم/شخصية يُستخدم فيه مفتاح ترتيب طبيعي (`naturalTitleKey`) يحوّل «الموسم/الجزء الأول، الثاني… العاشر» والأرقام إلى قيم مرقّمة، فتجري المواسم والأجزاء بالترتيب الصحيح.
- `check-catalog.mjs` يتحقق من: الإصدار، التاريخ، تطابق المصدر مع الإعدادات، تفرد المعرفات، صحة الأنواع والعدّادات والروابط (https للأغلفة والخلاصات، مسارات `assets/` للصور المحلية)، صحة `sha`، واتساق الإحصاءات، ومن `search-index.json`: الإصدار والتاريخ وأن كل قائمة في الكتالوج لها مصفوفة عناوين بطول `episodeCount` (أو `[]` مؤقتًا) بلا عناوين فارغة وبلا مفاتيح غريبة.

### حالة العميل (`app.js`)

- `state` كائن واحد: المسار الحالي و`routeToken` (لمنع تسابق الطلبات)، كاش الخلاصات `feeds` (Map من `Promise`)، `episodes`، قائمة الانتظار `queue` + `qIndex` + `queueKey`، أعلام التشغيل (`playing/loading/error/seeking`)، `pendingSeek`/`lastStartAt`/`httpTried`، البحث (`search` مع فهرس الحلقات المحمّل وأعلام التحميل/الفشل)، `pendingEpisode`، المفضلة `favs`/`favMap` (حلقات) و`favPersonalities`/`favPersonalitySet`/`favPersonalitiesAt` و`favPlaylists`/`favPlaylistMap`/`favPlaylistsAt`، الاستئناف `resumes`/`resumesAt`/`resumeReq`/`resumeDismissed`، الإعدادات (`speed`/`repeat`/`shuffle`/`timerEnd`/`timerMin`/`showImages`/`cardMode`)، الإحصاءات (`statsOpen`/كاش القراءة/طابور العدّادات)، والاستماع دون اتصال (`offlineItems`/`offlineMap`/`offlineSaving`/`offlineAbort`/`offlineEpoch`/`offlineJob`/`offlinePlayUrl`/`playSeq`/`offlineEstRev`/`offlineClearTimer`/`offlineClearArmed`)، وقوقعة التطبيق دون اتصال (`offlineCatalog`/`catalogRefreshing`).
- **الإعدادات (`showImages`, `cardMode`)**: الحالة الافتراضية `showImages=true` و`cardMode='large'`؛ `applySettingsToDom()` تضبط `html[data-card-mode]` و`home-grid.mode-*`، و`rerenderForDisplayPrefs()` تعيد رسم الرئيسية/المفضلة/صفحة الشخصية عند التغيير (داخل الورقة تُحدَّث شبكة الرئيسية عبر `refreshHomeGrid()` دون لمس حقل البحث). `setCardMode`/`setShowImages` تحفظان محليًا وتبدآن مزامنة سحابية.
- كل القوالب HTML تُبنى كنصوص وتُمرَّر عبر `esc()` (تهريب `& < > " '`). الروابط تُمرَّر عبر قائمة سماح `http/https`.

### مفاتيح التخزين

| المفتاح | المكان | القيمة |
|---|---|---|
| `islampodcast_theme_v1` | localStorage | `'dark'` أو `'light'` |
| `islampodcast_prefs_v1` | localStorage | `{v:2, speed, repeat, shuffle, showImages, cardMode, favs:[...], favPersonalities:[{folder,addedAt}], favPersonalitiesAt, favPlaylists:[{id,kind,title,subtitle,itemLabel,addedAt}], favPlaylistsAt, updatedAt}` |
| `islampodcast_resume_v1` | localStorage | `{v:2, resumes:[{url,title,...,t,ts}], resume, resumesAt, timerEnd, timerMin}` (يُقرأ القديم ذو `resume` المفرد أيضًا) |
| `islampodcast_visit_v1` | localStorage | طابع وقت آخر زيارة محتسبة (لمنع التكرار خلال 30 دقيقة) |
| `islampodcast_offline_v1` | localStorage | فهرس الملفات المحفوظة للاستماع دون اتصال: `[{url,title,playlistId,playlistKind,playlistTitle,index,size,mime,savedAt}]` (حتى 1000، الأحدث أولًا، لا يُزامن) |
| `islampodcast-audio-v1` | Cache Storage | استجابات الملفات الصوتية كاملة (بمفتاح الرابط المطبَّع `https`) مع `Content-Type`/`Content-Length` |
| `islampodcast-shell-v1` | Cache Storage | قوقعة التطبيق الثابتة (HTML/CSS/JS والكتالوج والخطوط والصور، و`search-index.json` بعد أول بحث ناجح) — يديرها `sw.js` فقط |
| `islampodcast_v1_meta` | CloudStorage | `{n, updatedAt, gen}` — عدد الأجزاء وآخر تعديل ووسم الجيل |
| `islampodcast_v1_p_<gen>_<i>` | CloudStorage | أجزاء الحمولة (JSON مُرمَّز بـ `encodeURIComponent`، كل جزء ≤ 3500 حرف) |
| `islampodcast_v1_part_<i>` | CloudStorage | التنسيق القديم (قراءة فقط للتوافق عند غياب `gen`) |

### الاستماع دون اتصال

- **التخزين**: ملفات الصوت تُجلب بـ `fetch(url, {mode:'cors', credentials:'omit'})` مع `AbortController` ومهلة خمول 60 ثانية (`OFFLINE_IDLE_MS` تُجدَّد مع كل جزء يصل)، ثم تُخزَّن عبر `cache.put(url, new Response(blob, {headers:{'Content-Type','Content-Length'}}))` في كاش `islampodcast-audio-v1`. الفهرس في `islampodcast_offline_v1` (بحد `MAX_OFFLINE=1000`)؛ أي فشل في حفظ الفهرس (نفاد `localStorage`) يُتجاهل بهدوء والكاش يبقى المرجع عند التشغيل. لا يُزامن أي شيء منه سحابيًا.
- **الحفظ**: `offlineSaveItem(item, opts)` للحلقة المفردة (مع منع التكرار عبر `offlineSaving[url]` وإلغاء عبر `offlineAbort[url]`)، و`offlineTogglePlaylist()` يحفظ القائمة الكاملة تسلسليًا (`state.offlineJob` مع `done/total/failed/failReason/cancel/abortCurrent`) ويتخطى المحفوظ مسبقًا؛ الضغط أثناء الحفظ يلغي الطلب الجاري، و`offlineEpoch` يزيد عند «حذف الكل» فيُبطل أي حفظ جارٍ حتى لا يُكتب ملف بعد الحذف. الحذف الفردي `offlineDelete(url)` يزيل من الفهرس والكاش ويُلغي أي طلب جارٍ لنفس الرابط.
- **تصنيف الأخطاء** (`offlineReasonFromError`): `unsupported` (لا Cache Storage/Response/URL.createObjectURL)، `invalid`، `busy`، `limit`، `http` (رد غير ناجح)، `timeout`، `quota` (QuotaExceededError)، `empty`، `aborted`، وإلا `cors`/`network` — ولكل حالة رسالة عربية في `offlineErrorMessage` تُعرض في توست مع `haptic('error')`، ولا يبقى أثر جزئي (يُحذف مفتاح الكاش عند الفشل). ملفات المصادر التي لا ترسل `Access-Control-Allow-Origin` تفشل هنا فقط؛ تشغيلها المباشر بالشبكة يبقى يعمل كما هو.
- **الواجهة**: `#offlinePlaylistBtn` في رأس القائمة (حالات `idle/partial/saving/cached` عبر `data-offline-state` وتحديث `syncOfflineButtons`)، وزر `.ep-offline` في كل صف حلقة (`aria-pressed` + أيقونتا `#i-offline`/`#i-check` + دوران أثناء الحفظ)، و`#sheetOfflineBtn` في ورقة المشغّل (`updateSheetOffline`)، وقسم `#offlineTitle` في الإعدادات (`syncOfflineSettings` يعرض الملخص والحجم و`navigator.storage.estimate` عند توفّره والقائمة وأزرار الحذف و`#offlineClearAll` بتأكيد خطوتين داخل الزر نفسه دون `window.confirm`).
- **التشغيل**: في `playIndex` إن كان الرابط محفوظًا يُقرأ الـ Blob من الكاش (`offlineGetBlob`) ويُشتق له `blob:` URL عبر `URL.createObjectURL` مع حماية تسابق بـ `state.playSeq`؛ يبقى الرابط الأصلي في `audio.dataset.src` بينما يُحفظ الـ blob URL في `state.offlinePlayUrl` ويُحرَّر بـ `URL.revokeObjectURL` عند تغيير المصدر (`setAudioSource`) أو `stopPlayback`. إن غاب الكاش/تلف أو فشل تشغيل الـ blob يرجع المشغّل تلقائيًا إلى رابط الشبكة ثم إلى مسار ترقية http → https المعتاد.

### قوقعة التطبيق دون اتصال (`sw.js`)

- **التسجيل**: `registerShellWorker()` في `boot()` يسجّل `sw.js` بنطاق `./` عند توفّر `navigator.serviceWorker` وفي سياق آمن فقط، بصمت ودون تعطيل التطبيق عند الفشل. العامل ينشط فورًا (`skipWaiting`) ويستحوذ على الصفحات المفتوحة (`clients.claim`).
- **التثبيت المسبق**: `SHELL_FILES` (`index.html`, `styles.css`, `theme.js`, `rss.js`, `stats-keys.js`, `share-links.js`, `app.js`, `catalog.json`) + `FONT_FILES` (10 خطوط woff2) + `IMAGE_FILES` (21 صورة في `assets/`) عبر `fetch(new Request(url, {cache:'reload', credentials:'omit'}))`، ويفشل التثبيت كله إذا فشل أي ملف من `CORE_FILES` (`index.html`, `styles.css`, `app.js`, `catalog.json`) حتى لا تُحفظ قوقعة ناقصة. `search-index.json` ليس ضمن التثبيت المسبق بل يُحفظ وقت التشغيل عند أول جلب ناجح.
- **الكاشات**: `CACHE_PREFIX = 'islampodcast-shell-'` و`CACHE_NAME = CACHE_PREFIX + 'v1'`. عند التفعيل تُحذف الكاشات التي تبدأ بالبادئة فقط وليست الحالية؛ لا يلمس العامل `islampodcast-audio-v1` ولا أي كاش آخر (تغيير إصدار القوقعة = رفع `v1` في `sw.js`).
- **الاستراتيجيات** (طلبات GET فقط، ضمن نطاق العامل، ونفس الأصل فقط — الطلبات الخارجية و`Range` تُترك للمتصفح):
  - تنقّل الصفحة (`request.mode === 'navigate'` أو `index.html`): شبكة أولًا بمهلة 4.5 ثانية ثم `index.html` من الكاش.
  - `catalog.json`: شبكة أولًا بمهلة 3.5 ثانية؛ عند الرجوع للكاش يُعاد بناء الرد بترويسة `X-Islam-Offline: 1`؛ الشبكة الفاشلة مع كاش تُحدَّث في الخلفية عبر `event.waitUntil` إن نجحت لاحقًا.
  - `search-index.json`: شبكة أولًا بمهلة 5 ثوانٍ ثم الكاش مع حفظ النسخة الجديدة عند النجاح.
  - ملفات القوقعة (JS/CSS): شبكة أولًا بمهلة 3 ثوانٍ ثم الكاش.
  - `assets/*` و`fonts/*`: كاش أولًا مع إعادة تحقق خلفية (`stale-while-revalidate`).
  - `stats.json` و`sync-report.json` وطلبات غير GET: لا يتدخّل فيها العامل إطلاقًا.
  - بلا كاش وفشل شبكة: رد `503 Offline` فارغ بدل خطأ غير معالَج.
- **الجانب التطبيقي**: `fetchCatalog()` يعيد `{cat, fromCache}` حيث `fromCache` من ترويسة `X-Islam-Offline`؛ `state.offlineCatalog` يحفظ الحالة و`setNetworkBanner('stale'|'offline'|'retrying'|'')` يضبط `#offlineBanner` و`#offlineBannerText`. زر `#offlineRetry` وحدث `online` يستدعيان `refreshCatalog()` الذي يعيد جلب الكتالوج ويعيد رسم الرئيسية (ما لم يكن حقل البحث مركَّزًا) ويخفي الشريط برسالة «تم تحديث المكتبة»، وعند الفشل يبقى الشريط. التسمية تُضبط بـ `textContent` (لا HTML).

### المزامنة السحابية (نسخ-عند-الكتابة)

1. **قراءة عند الإقلاع** (`initCloud`): تقرأ `meta`؛ إن وُجد `gen` تقرأ أجزاء `p_<gen>_<i>` (دفعة واحدة عبر `getItems` إن توفّرت)، وإلا تقرأ `part_<i>` القديمة. أي جزء ناقص/زائد الطول/حمولة تالفة ⇒ البيانات معتبرة تالفة، ويُعاد رفع المحلي إن وُجد.
2. **دمج**: توحيد الحلقات المفضلة بلا تكرار (بحد 500)؛ قائمتا الشخصيات والقوائم المفضلة آخر-تعديل-يفوز بمقارنة `favPersonalitiesAt`/`favPlaylistsAt` (والحذف ينتشر لأن الطابع الزمني يُكتب مع القائمة الفارغة)؛ الإعدادات (بما فيها `showImages`/`cardMode`) الأحدث `updatedAt` يفوز؛ الاستئناف الأحدث `resumesAt` يفوز (والحمولة تُبقي `resume: resumes[0]` لتوافق الإصدارات القديمة). إن كان المحلي أحدث أو اندمجت إضافات يُجدول رفع.
3. **كتابة** (`cloudSaveNow`): تُنشأ أجزاء بمفاتيح جيل جديد أولًا، ثم تُكتب `meta` أخيرًا؛ وعند النجاح فقط تُحذف أجزاء الجيل السابق (والقديمة `part_*`) ثم تُنظَّف الأجزاء اليتيمة عبر `getKeys` إن توفّرت. فشل جزئي ⇒ النسخة القديمة تبقى سليمة ومُشارًا إليها من `meta`.
4. `cloudBusy` يمنع أي كتابة أثناء القراءة/الدمج في الإقلاع، ثم يُرفع أي حفظ مؤجَّل في `finally`.
5. التحديث بعد الدمج يجري **في المكان** (`applyCloudUpdateInPlace`) دون إعادة بناء الرئيسية، حتى لا يُفقد تركيز حقل البحث أو الكتابة؛ وتُحدَّث ورقة الإعدادات وزر الشخصية/القائمة المفضّلين وشريط الاستئناف.

## الإعدادات والإحصاءات

### ورقة الإعدادات

- تُفتح من `#settingsBtn`؛ الحالة `state.settingsOpen`، والخلفية `#sheetBackdrop` مشتركة مع ورقة المشغّل. عند الفتح: `document.body.classList.add('sheet-open')`، `inert` على `#topbar` و`#view` و`#miniPlayer`، نقل التركيز إلى `#settingsClose`، عرض زر رجوع تيليجرام.
- الحصر: `anySheetOpen()`/`activeSheetEl()` يتعاملان مع الورقتين، `trapSheetFocus()` يحصر Tab/Shift+Tab داخل الورقة النشطة، و`onSystemBack()`/`goBack()`/Escape/الخلفية يغلقون الورقة أولًا ثم يعيدون التركيز إلى العنصر الذي فتحها.
- مجموعة أزرار طريقة العرض (`[role="radiogroup"]` مع `button[role="radio"][data-card-mode]`) تدعم الأسهم (RTL: يسار = التالي) وHome/End، مع `aria-checked` محدَّث في `syncSettingsUi()`. المفتاح `#showImagesToggle` هو `role="switch"` مع `aria-checked`.

### الإحصاءات (Abacus + `stats.json`)

- **المفاتيح** (`stats-keys.js`): مساحة الأسماء `islampodcast-miniapp` على `https://abacus.jasoncameron.dev`. `hashKey(s)` = hash 32-بت (FNV-1a) بصيغة base36 مبطَّنة إلى 14 حرفًا. مفاتيح: `s_<hash(folder)>` للشخصية، `p_<hash(id)>` للقائمة/القارئ، `f_<hash(id)>_<index>` للملف، `day_YYYYMMDD` و`week_YYYYMMDD` (بداية الاثنين) و`month_YYYYMM` بتوقيت UTC+3، `visits_total` للإجمالي، و`online_<base36(bucket)>` لنافذة 5 دقائق (تُقرأ آخر 3 نوافذ = 15 دقيقة).
- **الكتابة من العميل** (`statsHit` → طابور تسلسلي `statsFlushHits` بفاصل ~220ms، و`statsSendHit` للإرسال الفوري، وأخطاء الشبكة لا تُعطّل التطبيق): `statsBoot()` يرسل نبضة اتصال فورًا ثم كل 4 دقائق (وعند `visibilitychange`)، و`statsRecordVisit()` يحتسب زيارة (اليوم/الأسبوع/الشهر + `visits_total`) إن مضى 30 دقيقة على آخر زيارة محفوظة في `islampodcast_visit_v1` ويرسل **النابضات الأربع فورًا وبالتوازي** عبر `fetch` بخيار `keepalive: true` مع إعادة محاولة قصيرة (حتى مرتين، بتباعد `STATS_HIT_RETRY_MS` تصاعدي) عند خطأ الشبكة/429/5xx؛ والطابور العادي (`statsFlushHits`) يستخدم `keepalive: true` أيضًا. `statsRecordPlay(item)` يُستدعى من `playIndex` ويحتسب مرة واحدة لكل جلسة لكل من القائمة والشخصية (من بادئة مجلد القائمة إن لم تكن قرآنًا) والملف (إن عُرفت القائمة والفهرس). لا يُرسل أي معرّف مستخدم.
- **اتساق الإجمالي** (`normalizeVisitTotals`): قبل عرض بطاقات الزيارات (أو حفظ `stats.json`) يُرفع `total` إلى `max(total, today, week, month)` حتى لا تظهر «زوار الشهر» أكبر من «إجمالي الزيارات» لو تأخّرت/ضاعت نبضة سابقة.
- **القراءة في الورقة** (`loadStats`): عند فتح الورقة أو ضغط التحديث/إعادة المحاولة، وبكاش `STATS_CACHE_MS=60s`: `GET /get/<ns>/<key>` لزيارات اليوم/الأسبوع/الشهر/الإجمالي ولنوافذ الاتصال الثلاث (404 = 0)، و`GET stats.json` (بـ `cache: 'no-cache'`) للقوائم. الحالات: (أ) الكل نجح ⇒ 5 بطاقات + 3 قوائم مرتبة + وقت التجميع بتوقيت مكة؛ (ب) فشل `stats.json` ⇒ البطاقات المباشرة + ملاحظة تعذّر القوائم؛ (ج) فشل Abacus ⇒ بطاقات وآخر تجميع من `stats.json` + ملاحظة + القوائم؛ (د) فشل الاثنان ⇒ رسالة خطأ وزر إعادة محاولة. تُحفظ آخر نتيجة ناجحة في الذاكرة لعرضها عند الفشل اللاحق.
- **المدقّق** (`scripts/build-stats.mjs`): يقرأ الكتالوج وفهرس البحث لبناء المرشحين (16 شخصية + 815 قائمة/قارئًا)، ثم يقرأ `visits_total` وفترات اليوم/الأسبوع/الشهر وكل مفاتيح الشخصيات والقوائم عبر عميل GET متسلسل بفاصل 350ms يقرأ ترويسات Abacus: عند `ratelimit-remaining: 0` ينتظر ~10.5 ثانية (`RATE_PAUSE_MS`) قبل الطلب التالي، وعند 429 ينتظر حسب `Retry-After` أو `ratelimit-reset` ثم يعيد المحاولة (4 إعادات)، ويرمي خطأً إن استمر 429 أو بعد 25 خطأ متتاليًا حتى لا تُكتب أصفار كاذبة (يبقى `stats.json` السابق). ثم أول 30 ملفًا لكل من أكثر 10 قوائم استماعًا، ويكتب `stats.json` بأعلى 10 في كل فئة و`totals` (مع رفع `total` إلى `max(total, today, week, month)`) و`generatedAt`. سير العمل `update-stats.yml` (03:47 UTC، مهلة 45 دقيقة) يلتزم الملف عند تغيّره مع 3 محاولات دفع.

## المشغّل الصوتي

- عنصر `<audio id="audio">` واحد يُدار من `app.js`.
- `playIndex(i, startAt)`: يضبط `state.qIndex` ويزيد `state.playSeq`، ويستدعي `statsRecordPlay(item)` (يحتسب القائمة والشخصية والملف مرة واحدة لكل جلسة إن عُرفت بياناتها)، ويجهّز المصدر إن تغيّر (`dataset.src` = الرابط الأصلي + `src` إما رابط الكاش `blob:` إن كان محفوظًا أو رابط الشبكة عبر `setAudioSource`)، يضبط `pendingSeek`/`lastStartAt`، يعيد `httpTried=false`، ثم `attemptPlay`. التشغيل من الاستئناف (`playSingleFromResume`) ومن المفضلة يحمل بيانات القائمة والفهرس مع الحلقة حتى تُحتسب الملفات بدقة.
- **الاستئناف المؤجَّل** (`applyPendingSeek`): يُطبَّق عند `loadedmetadata`/`durationchange`/`canplay`؛ إن كانت المدة `Infinity` (بثّ مجزّأ) يُضبط الموضع مباشرة بدل إسقاطه، وإن كان الموضع بعد نهاية الملف تقريبًا يُلغى.
- **ترقية http → https**: رابط `http` يُرقّى إلى `https` للعرض، مع حفظ الأصل في `httpUrl`؛ إذا فشل تحميل `https` يُعاد المحاولة مرة واحدة بالرابط الأصلي (`retryViaHttpIfNeeded`)، ثم `markPlaybackError` عند الفشل. وإذا كان الفشل من نسخة محفوظة (`blob:`) يعود أولًا إلى رابط الشبكة الأصلي ثم إلى هذا المسار.
- **كتابة الاستئناف** (`writeResume`): لا تُكتب إطلاقًا والحالة خطأ، وفي حدث `pause` لا تُكتب إلا إذا كان `currentTime ≥ 0.2`؛ وتُكتب أيضًا دوريًا أثناء التشغيل وعند الإيقاف اليدوي.
- **أحداث `<audio>`**: `playing/play/pause/ended/timeupdate/durationchange/loadedmetadata/canplay/progress/waiting/stalled/error` + `Media Session` (play/pause/stop/prev/next/seekto/seekforward/seekbackward، مع تحقق من صحة `seekTime`).
- **مؤقّت النوم**: `setInterval` كل ثانية، وتحديث DOM فقط عند تغيّر التوقيع `(active|timerMin|text)`، وإعادة فحص عند `visibilitychange`. عند الانتهاء: إيقاف التشغيل + رسالة.
- **تحميل الملف**: `downloadFile` داخل تيليجرام (8.0+) مع مؤقّت احتياطي 12 ثانية ثم `openExternal` مرة واحدة، أو فتح الرابط مباشرة خارج تيليجرام.
- **ورقة المشغّل** (`<dialog>`-شكل): فتح/إغلاق مع `inert` + `aria-hidden` على الخلفية، حصر التركيز (Tab/Shift+Tab)، إغلاق بـ Escape، وإعادة التركيز للعنصر السابق.

## التوجيه والتنقّل

- توجيه بالـ hash: `hashchange` → `parseRoute` → `runRoute` مع `routeToken` متزايد يلغي نتائج المسارات القديمة.
- روابط **Main Mini App** (`startapp`): يُقرأ `start_param` من `Telegram.WebApp.initDataUnsafe` أو `tgWebAppStartParam` من الاستعلام/هاش الإقلاع قبل تنظيف الهاش في `boot()`، ثم يُحوَّل بعد تحميل الكتالوج عبر `resolveStartapp()` (الذي يفوّض إلى `IslamShareLinks.resolveStartappParam`) إلى مسار داخلي (`#/personality/...` عندما تكون القيمة اسم ملف OPML مباشرة بدون بادئة، `#/quran`، `#/quran/<key>` عبر `quran_`، `#/playlist/...` عبر `pl_` وبادئة `sha`، `#/favorites`، `#/about`، وأيضًا `pl_<sha40>_<index>` و`quran_<reader>_<index>` لفتح القائمة وتشغيل الحلقة تلقائيًا عبر `state.pendingEpisode` و`applyPendingEpisode` بعد جاهزية الحلقات) ويُثبَّت بـ `history.replaceState`؛ القيم غير المعروفة أو غير المطابقة لـ `A-Za-z0-9_-` (حتى 64 حرفًا) تُتجاهل وتُفتح الرئيسية، وأي `#/...` صريح يتقدّم على `startapp`. مفاتيح القرّاء قد تحوي شرطات سفلية (`a_jbr`)، لذا تُطابق أولًا كاملةً ثم يُفصل الجزء الرقمي الأخير فقط.
- زر رجوع تيليجرام (`BackButton`) يظهر خارج الرئيسية؛ إن كانت ورقة مفتوحة يُغلقها أولًا، وإلا يرجع للمسار الأب داخل التطبيق. يُخزَّن عمق التنقّل الداخلي في `history.state.ipDepth` (لأن مدخل الصفحة الأولى قد يكون صفحة startapp)؛ إذا كان العمق صفرًا ينتقل إلى `#/` بدل مغادرة التطبيق.
- التمرير يُعاد لأعلى الصفحة عند تغيير المسار، والتركيز ينتقل إلى العنوان الرئيسي للصفحة.
- مناطق الأمان: متغيرات CSS في `:root` (`--safe-*` = `max(env(safe-area-inset-*), var(--tg-safe-area-inset-*))`، و`--content-*` من `--tg-content-safe-area-inset-*`) تُستخدم في الشريط العلوي والمحتوى والمشغّل المصغّر والورقة والتنبيهات لوضع Full size.

## المشاركة وتلميح الضغط المطوّل

- **`share-links.js`** (UMD بلا DOM): `BOT_USERNAME='islampodcast_bot'`، `tmeStartapp(v)` يبني `https://t.me/islampodcast_bot?startapp=<v>`، `shareUrl(param, text)` يبني `https://t.me/share/url?url=...&text=...`، `playlistParam(id, sha)` يعيد `pl_<sha>` لقوائم feed أو `quran_<slug>` للقرّاء، و`episodeParam(id, sha, index)` يضيف `_<index>`، و`resolveStartappParam(param, ctx)` يحلّل القيمة باستخدام دوال سياق من `app.js` (`personalityFolder`، `readerSlug`، `feedPlaylistByShaPrefix`) ويعيد `{hash, episode}` أو `null`.
- **أزرار المشاركة** (أيقونات بدون نص ظاهر، بأسماء `aria-label`): `.hero-share` في `.hero-tools` مع زر المفضلة في رأس صفحة الشخصية، `.pl-share-btn` في رأس القائمة، `.ep-share` في كل صف حلقة في `episodesListHtml`، و`.ep-share` في صفوف المفضلة. تستدعي `openShare(param, title)` الذي يستخدم `TG.openTelegramLink` عند توفّره ثم `window.open` كبديل؛ وفشل توليد الرابط يظهر توستًا.
- **`initLongPressTips()`** (تُستدعى في `boot()` بعد `bindUi()`): مستمعات `pointerdown/pointermove/pointerup/pointercancel` على `document`؛ بعد 450ms بلا حركة (>12px) على زر/رابط بلا نص ظاهر وله `aria-label` أو `title` تُنشأ فقاعة `.longpress-tip` (role=tooltip) في `body` وتوضع فوق الزر أو تحته إن ضاقت المساحة، وتختفي بعد 2.4s أو عند التمرير. تُلغى عند تحريك المؤشر أو `pointercancel`، وتُمنع `contextmenu` أثناء الضغط/العرض، ويُسجَّل الزر في `suppressEl` مع نافذة زمنية لاعتراض `click` في مرحلة الالتقاط ومنع تنفيذ إجراء الزر بعد التلميح. CSS يضيف `touch-callout`/`user-select: none` للأزرار الأيقونية.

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

- **المتصفحات/WebView**: يعتمد على ميزات حديثة لكن مع بدائل: `color-mix` له بدائل متغيرات CSS، `aspect-ratio` له `@supports not`، `dvh` معه `vh` كسُلّم، `inert` يُضبط كخاصية DOM (يتجاهله المتصفح القديم بهدوء دون كسر)، `AbortController` و`getItems`/`getKeys` تُفحص قبل الاستخدام. الاستماع دون اتصال يُفحص توفّره (`offlineSupported`: `caches` + `Response` + `URL.createObjectURL`) وتُخفى أزراره في البيئات غير المدعومة، ويعمل فقط في السياق الآمن (https) وفقط للخوادم التي تسمح بـ CORS. قوقعة التطبيق تُسجَّل فقط عند توفّر `navigator.serviceWorker` وفي السياق الآمن، وإن غاب Service Worker (WebView قديم أو نافذة خاصة) يعمل التطبيق عاديًا بالشبكة فقط دون شريط النسخة المحفوظة.
- **iOS/Android**: ملفات صوتية عبر `<audio>` القياسي، `playsinline` غير مطلوب للصوت، والاستئناف بعد `NotAllowedError` يعرض «اضغط زر التشغيل للمتابعة». أزرار الوسائط عبر `Media Session` حيث تتوفر.
- **روابط http**: عند فتح الموقع عبر HTTPS يمنع المتصفح المحتوى المختلط، لذا الترقية إلى https أساسية؛ والرجوع إلى http يفيد أساسًا في المعاينة المحلية أو إن سمح المتصفح.
