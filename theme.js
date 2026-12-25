// الوضع الافتراضي داكن، والفاتح اختياري ويُحفظ محليًا — يُحمَّل قبل CSS حتى لا تومض الواجهة
(function () {
  try {
    var t = localStorage.getItem('islampodcast_theme_v1');
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  } catch (e) {}
})();
