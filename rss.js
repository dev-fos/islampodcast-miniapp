/* إسلام بودكاست — قارئ خلاصات RSS 2.0 / Atom / RDF بسيط (بدون مكتبات) */
(function () {
  'use strict';

  // كيانات HTML شائعة قد تظهر في خلاصات XML رغم أن XML لا يعرفها (مثل &nbsp;)
  var NAMED_ENTITIES = {
    nbsp: 160, iexcl: 161, cent: 162, pound: 163, curren: 164, yen: 165, brvbar: 166,
    sect: 167, uml: 168, copy: 169, ordf: 170, laquo: 171, not: 172, shy: 173, reg: 174,
    macr: 175, deg: 176, plusmn: 177, sup2: 178, sup3: 179, acute: 180, micro: 181,
    para: 182, middot: 183, cedil: 184, sup1: 185, ordm: 186, raquo: 187, frac14: 188,
    frac12: 189, frac34: 190, iquest: 191, times: 215, divide: 247, euro: 8364,
    bull: 8226, hellip: 8230, ndash: 8211, mdash: 8212, lsquo: 8216, rsquo: 8217,
    sbquo: 8218, ldquo: 8220, rdquo: 8221, bdquo: 8222, dagger: 8224, permil: 8240,
    zwnj: 8204, zwj: 8205, lrm: 8206, rlm: 8207, thinsp: 8201, ensp: 8194, emsp: 8195
  };

  function preEscapeHtmlEntities(text) {
    return text.replace(/&([a-zA-Z][a-zA-Z0-9]{1,15});/g, function (m, name) {
      var low = name.toLowerCase();
      if (low === 'amp' || low === 'lt' || low === 'gt' || low === 'quot' || low === 'apos') return m;
      var code = NAMED_ENTITIES[low];
      return code ? '&#' + code + ';' : m;
    });
  }

  function parseDuration(value) {
    if (value == null) return 0;
    var t = String(value).trim();
    if (!t) return 0;
    if (/^\d+(\.\d+)?$/.test(t)) return Math.round(parseFloat(t));
    // صيغة ISO 8601: PT1H2M3S / PT45M / P1DT2H
    var iso = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(t);
    if (iso && (iso[1] || iso[2] || iso[3] || iso[4])) {
      return Math.round((Number(iso[1]) || 0) * 86400 + (Number(iso[2]) || 0) * 3600 + (Number(iso[3]) || 0) * 60 + (Number(iso[4]) || 0));
    }
    var parts = t.split(':').map(Number);
    if (parts.some(function (n) { return !Number.isFinite(n); })) return 0;
    if (parts.length === 3) return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
    if (parts.length === 2) return Math.round(parts[0] * 60 + parts[1]);
    return 0;
  }

  function isHttpUrl(url) {
    return /^https?:\/\//i.test(String(url == null ? '' : url).trim());
  }

  // ترقية http إلى https (بدون حساسية لحالة الأحرف). الروابط النسبية تُحلّ أولًا عبر resolveUrl إن مُرّر base.
  function normalizeUrl(url, base) {
    if (url == null) return '';
    var u = String(url).trim();
    if (!u) return '';
    if (base && !/^[a-z][a-z0-9+.-]*:/i.test(u)) {
      try { u = new URL(u, base).href; } catch (e) { return ''; }
    }
    var m = /^http:\/\/(.+)$/i.exec(u);
    return m ? 'https://' + m[1] : u;
  }

  // يحلّ الرابط النسبي مقابل رابط الخلاصة، ويُرجع '' لأي مخطط غير http/https (javascript: / data: …)
  function resolveHttpUrl(raw, base) {
    var u = String(raw == null ? '' : raw).trim();
    if (!u) return '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) {
      if (!base) return '';
      try { u = new URL(u, base).href; } catch (e) { return ''; }
    }
    return /^https?:\/\//i.test(u) ? u : '';
  }

  function textOf(el) {
    return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }

  function directChild(el, local) {
    if (!el || !el.children) return null;
    for (var i = 0; i < el.children.length; i++) {
      var c = el.children[i];
      if ((c.localName || String(c.nodeName || '').replace(/^.*:/, '')) === local) return c;
    }
    return null;
  }

  function firstByTagNs(el, ns, local) {
    if (!el) return null;
    var byQName = el.getElementsByTagName(ns + ':' + local);
    if (byQName && byQName.length) return byQName[0];
    var byNs = el.getElementsByTagNameNS('*', local);
    return byNs && byNs.length ? byNs[0] : null;
  }

  function atomEntry(entry, base) {
    var title = textOf(entry.getElementsByTagName('title')[0]);
    var enc = '', alt = '', desc = '';
    var links = entry.getElementsByTagName('link');
    for (var i = 0; i < links.length; i++) {
      var rel = String(links[i].getAttribute('rel') || 'alternate').toLowerCase();
      var href = resolveHttpUrl(links[i].getAttribute('href') || '', base);
      if (!href) continue;
      if (rel === 'enclosure' && !enc) enc = href;
      else if (rel === 'alternate' && !alt) alt = href;
    }
    if (!enc) {
      var media = firstByTagNs(entry, 'media', 'content');
      if (media) enc = resolveHttpUrl(media.getAttribute('url') || '', base);
    }
    if (!enc) return null;
    var durEl = firstByTagNs(entry, 'itunes', 'duration');
    var descEl = entry.getElementsByTagName('summary')[0] || entry.getElementsByTagName('content')[0];
    desc = descEl ? textOf(descEl) : '';
    return {
      title: title || 'بدون عنوان',
      url: normalizeUrl(enc),
      httpUrl: /^http:\/\//i.test(enc) ? enc : '',
      link: alt ? normalizeUrl(alt) : normalizeUrl(enc),
      durationSec: durEl ? parseDuration(durEl.textContent) : 0,
      pubDate: textOf(entry.getElementsByTagName('updated')[0] || entry.getElementsByTagName('published')[0]),
      description: desc
    };
  }

  function parseFeed(xmlText, feedUrl) {
    if (!xmlText || typeof xmlText !== 'string') throw new Error('ملف القائمة فارغ');
    var base = isHttpUrl(feedUrl) ? String(feedUrl).trim() : '';
    var cleaned = preEscapeHtmlEntities(xmlText.replace(/^\uFEFF/, '').trimStart());
    var doc = new DOMParser().parseFromString(cleaned, 'application/xml');
    var perr = doc.getElementsByTagName('parsererror');
    var channel = doc.getElementsByTagName('channel')[0] || null;
    var feed = doc.getElementsByTagName('feed')[0] || null;
    if (perr && perr.length && !channel && !feed && !doc.getElementsByTagName('item').length) {
      throw new Error('تعذّر قراءة ملف القائمة (XML غير صالح)');
    }
    if (!channel && feed) {
      // بعض الخلاصات Atom
      var entries = Array.prototype.slice.call(feed.getElementsByTagName('entry'));
      var items = [];
      for (var e = 0; e < entries.length; e++) {
        var it = atomEntry(entries[e], base);
        if (it) items.push(it);
      }
      if (perr && perr.length && !items.length) throw new Error('تعذّر قراءة ملف القائمة (XML غير صالح)');
      var atomLink = '';
      var feedLinks = feed.children || [];
      for (var li = 0; li < feedLinks.length; li++) {
        var lc = feedLinks[li];
        if ((lc.localName || String(lc.nodeName || '')) === 'link' && (lc.getAttribute('rel') || 'alternate') === 'alternate') {
          atomLink = resolveHttpUrl(lc.getAttribute('href') || '', base);
          if (atomLink) break;
        }
      }
      var atomCover = '';
      var feedImg = feed.getElementsByTagName('logo')[0] || feed.getElementsByTagName('icon')[0];
      if (feedImg) atomCover = resolveHttpUrl(textOf(feedImg), base);
      return {
        title: textOf(feed.getElementsByTagName('title')[0]),
        fullTitle: textOf(feed.getElementsByTagName('title')[0]),
        link: normalizeUrl(atomLink), description: '', cover: normalizeUrl(atomCover), items: items
      };
    }
    // RDF (RSS 1.0): العناصر قد تكون خارج <channel> تحت الجذر مباشرة
    if (!channel) channel = doc.getElementsByTagName('item').length ? doc.documentElement : null;
    if (!channel) throw new Error('الملف ليس خلاصة RSS صالحة');

    var title = '';
    var chTitle = channel.getElementsByTagName('title')[0];
    if (chTitle) title = textOf(chTitle);
    var cover = '';
    var itImg = firstByTagNs(channel, 'itunes', 'image');
    if (itImg) cover = itImg.getAttribute('href') || '';
    if (!cover) {
      var image = channel.getElementsByTagName('image')[0];
      if (image) {
        var imgUrl = image.getElementsByTagName('url')[0];
        if (imgUrl) cover = textOf(imgUrl);
      }
    }
    cover = normalizeUrl(resolveHttpUrl(cover, base));

    var itemEls = Array.prototype.slice.call(channel.getElementsByTagName('item'));
    if (!itemEls.length && channel !== doc.documentElement) itemEls = Array.prototype.slice.call(doc.getElementsByTagName('item'));
    var items = [];
    for (var i = 0; i < itemEls.length; i++) {
      var item = itemEls[i];
      var enc = item.getElementsByTagName('enclosure')[0] || null;
      var rawUrl = enc ? (enc.getAttribute('url') || '') : '';
      if (!rawUrl) {
        var media = firstByTagNs(item, 'media', 'content');
        if (media) rawUrl = media.getAttribute('url') || '';
      }
      var resolved = resolveHttpUrl(rawUrl, base);
      if (!resolved) continue;
      var url = normalizeUrl(resolved);
      var tEl = item.getElementsByTagName('title')[0];
      var epTitle = textOf(tEl);
      if (!epTitle) {
        var itTitle = firstByTagNs(item, 'itunes', 'title');
        epTitle = textOf(itTitle);
      }
      var linkEl2 = item.getElementsByTagName('link')[0];
      var durEl2 = firstByTagNs(item, 'itunes', 'duration');
      var descEl = item.getElementsByTagName('description')[0];
      items.push({
        title: epTitle || ('الحلقة ' + (items.length + 1)),
        url: url,
        httpUrl: /^http:\/\//i.test(resolved) ? resolved : '',
        type: (enc && enc.getAttribute('type')) || '',
        link: normalizeUrl(resolveHttpUrl(linkEl2 ? textOf(linkEl2) : '', base)),
        durationSec: durEl2 ? parseDuration(durEl2.textContent) : 0,
        pubDate: textOf(item.getElementsByTagName('pubDate')[0]),
        description: descEl ? textOf(descEl) : ''
      });
    }
    if (perr && perr.length && !items.length) throw new Error('تعذّر قراءة ملف القائمة (XML غير صالح)');

    var descEl2 = directChild(channel, 'description') || firstByTagNs(channel, 'itunes', 'summary');
    // رابط صفحة قائمة التشغيل في المصدر (الوسم <link> المباشر داخل channel وليس رابط الصورة)
    var channelLink = normalizeUrl(resolveHttpUrl(textOf(directChild(channel, 'link')), base));
    return {
      title: title,
      fullTitle: title,
      link: channelLink,
      description: textOf(descEl2),
      cover: cover,
      items: items
    };
  }

  var api = {
    parseFeed: parseFeed,
    parseDuration: parseDuration,
    normalizeUrl: normalizeUrl,
    isHttpUrl: isHttpUrl
  };
  if (typeof window !== 'undefined') window.IslamRss = api;
  if (typeof globalThis !== 'undefined') globalThis.IslamRss = api;
})();
