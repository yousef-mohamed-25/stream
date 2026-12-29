(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var video = $('video');
  var input = $('url');
  var statusBox = $('status');
  var results = $('results');
  var savedBox = $('saved');
  var playerCard = $('playerCard');
  var bigPlay = $('bigPlay');
  var nowPlaying = $('nowPlaying');

  var hls = null;
  var KEY = 'streams.v2';
  var currentUrl = '';

  /* ---------- storage ---------- */
  function loadList() {
    try { var v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : []; }
    catch (e) { return []; }
  }
  function saveList(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 80))); } catch (e) {}
  }
  function remember(url, label, ok, note) {
    var list = loadList();
    var i = -1;
    for (var k = 0; k < list.length; k++) { if (list[k].url === url) { i = k; break; } }
    var entry = (i >= 0) ? list[i] : { url: url, label: '', ok: null, note: '', ts: 0 };
    entry.url = url;
    if (label) entry.label = label;
    if (typeof ok === 'boolean') { entry.ok = ok; entry.note = note || ''; }
    entry.ts = Date.now();
    if (i >= 0) list.splice(i, 1);
    list.unshift(entry);
    saveList(list);
    renderSaved();
  }
  function forget(url) {
    var list = loadList().filter(function (x) { return x.url !== url; });
    saveList(list);
    renderSaved();
  }

  function hostOf(u) {
    try { return new URL(u).host; } catch (e) { return u; }
  }

  function shortUrl(u) {
    try {
      var p = new URL(u);
      var segs = p.pathname.split('/').filter(Boolean);
      var last = segs.length ? segs[segs.length - 1] : '';
      if (last.length > 22) last = last.slice(0, 20) + '…';
      return p.host + (last ? '/' + last : '');
    } catch (e) { return u; }
  }

  function renderSaved() {
    var list = loadList();
    savedBox.innerHTML = '';
    list.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'srow';

      var main = document.createElement('button');
      main.type = 'button';
      main.className = 'smain';
      var name = document.createElement('span');
      name.className = 'n';
      name.textContent = item.label || shortUrl(item.url);
      main.appendChild(name);
      if (item.label) {
        var u = document.createElement('span');
        u.className = 'u';
        u.textContent = hostOf(item.url);
        main.appendChild(u);
      }
      main.addEventListener('click', function () { play(item.url, item.label || ''); });

      var mark = document.createElement('span');
      if (item.ok === true) { mark.className = 'mark ok'; mark.textContent = 'شغال'; }
      else if (item.ok === false) { mark.className = 'mark bad'; mark.textContent = 'مش شغال'; }
      else { mark.className = 'mark new'; mark.textContent = 'لسه'; }

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.setAttribute('aria-label', 'امسح');
      del.textContent = '✕';
      del.addEventListener('click', function () { forget(item.url); });

      row.appendChild(main);
      row.appendChild(mark);
      row.appendChild(del);
      savedBox.appendChild(row);
    });
  }

  /* ---------- status ---------- */
  function setStatus(text, kind) {
    statusBox.textContent = text || '';
    statusBox.className = 'status' + (kind ? ' ' + kind : '');
  }
  function clearResults() {
    results.innerHTML = '';
    results.hidden = true;
  }

  function httpMessage(code) {
    if (code === 401 || code === 403) return 'السيرفر رفض الوصول (كود ' + code + ') — اللينك محتاج صلاحية، أو متاح لدولة تانية.';
    if (code === 404) return 'اللينك مش موجود على السيرفر (كود 404).';
    if (code === 410) return 'اللينك اتشال من السيرفر (كود 410).';
    if (code >= 500) return 'السيرفر نفسه واقع دلوقتي (كود ' + code + ').';
    return 'السيرفر رد بكود ' + code + '.';
  }

  /* ---------- playlist parsing ---------- */
  function absUrl(u, base) {
    try { return new URL(u, base).href; } catch (e) { return u; }
  }

  function qualityLabel(attrs) {
    var res = /RESOLUTION=(\d+)x(\d+)/i.exec(attrs);
    var bw = /BANDWIDTH=(\d+)/i.exec(attrs);
    var name = /NAME="([^"]+)"/i.exec(attrs);
    var out = '';
    if (res) out = res[2] + 'p';
    else if (name) out = name[1];
    if (bw) {
      var mb = Math.round(parseInt(bw[1], 10) / 1000);
      out += (out ? ' · ' : '') + mb + ' kbps';
    }
    return out || 'جودة';
  }

  function variantHeight(attrs) {
    var res = /RESOLUTION=(\d+)x(\d+)/i.exec(attrs);
    return res ? parseInt(res[2], 10) : 0;
  }

  function variantBandwidth(attrs) {
    var bw = /BANDWIDTH=(\d+)/i.exec(attrs);
    return bw ? parseInt(bw[1], 10) : 0;
  }

  function parsePlaylist(text, base) {
    var lines = text.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    var isM3U = lines.length > 0 && lines[0].indexOf('#EXTM3U') === 0;
    var variants = [];
    var channels = [];

    if (isM3U) {
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        if (line.indexOf('#EXT-X-STREAM-INF') === 0) {
          var j = i + 1;
          while (j < lines.length && lines[j].charAt(0) === '#') j++;
          if (j < lines.length) {
            variants.push({
              label: qualityLabel(line),
              url: absUrl(lines[j], base),
              h: variantHeight(line),
              bw: variantBandwidth(line)
            });
            i = j;
          }
          continue;
        }
        if (line.indexOf('#EXTINF') === 0) {
          var name = line.split(',').slice(1).join(',').trim();
          var k = i + 1;
          while (k < lines.length && lines[k].charAt(0) === '#') k++;
          if (k < lines.length) {
            channels.push({ label: name || ('قناة ' + (channels.length + 1)), url: absUrl(lines[k], base) });
            i = k;
          }
          continue;
        }
      }
    }

    // لو الرد مش m3u بس فيه لينكات في السطور، نعرضها كقنوات
    if (!isM3U) {
      lines.forEach(function (line) {
        var m = /(https?:\/\/[^\s"']+)/.exec(line);
        if (m) channels.push({ label: line.replace(m[1], '').replace(/^[-–—|,\s]+|[-–—|,\s]+$/g, '') || ('لينك ' + (channels.length + 1)), url: m[1] });
      });
    }

    return { isM3U: isM3U, variants: variants, channels: channels };
  }

  function renderChoices(title, items, kindOf) {
    clearResults();
    if (!items.length) return;
    var t = document.createElement('div');
    t.className = 'rtitle';
    t.textContent = title;
    results.appendChild(t);
    items.slice(0, 200).forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'item';
      var span = document.createElement('span');
      span.textContent = it.label;
      b.appendChild(span);
      if (it.tag) {
        var tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = it.tag;
        b.appendChild(tag);
      }
      b.addEventListener('click', function () {
        play(it.url, it.label);
        setStatus('بيشغّل: ' + it.label, 'busy');
      });
      results.appendChild(b);
    });
    results.hidden = false;
  }

  /* ---------- playback ---------- */
  function destroyPlayer() {
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
    try { video.pause(); } catch (e) {}
    video.removeAttribute('src');
    try { video.load(); } catch (e) {}
  }

  function videoErrorText() {
    var err = video.error;
    if (!err) return '';
    if (err.code === 1) return 'التشغيل اتوقف.';
    if (err.code === 2) return 'مشكلة شبكة أثناء التشغيل — اللينك مش واصل.';
    if (err.code === 3) return 'الملف تالف أو الصيغة مش مفهومة.';
    if (err.code === 4) return 'سفاري مش عارف يشغّل الصيغة دي. لو اللينك m3u8 جرّب تفتحه في سفاري نفسه، ولو mp4 اتأكد إن اللينك مباشر.';
    return 'حصلت مشكلة في التشغيل.';
  }

  function play(url, label) {
    if (!url) { setStatus('الصق لينك الأول.', 'warn'); return; }
    if (url.indexOf('http://') === 0 && location.protocol === 'https:') {
      setStatus('اللينك ده http والموقع https — سفاري هيمنعه. محتاج نسخة https من اللينك.', 'bad');
      return;
    }
    currentUrl = url;
    playerCard.hidden = false;
    nowPlaying.textContent = (label ? label + ' — ' : '') + url;
    destroyPlayer();

    var looksHls = /\.m3u8(\?|#|$)/i.test(url) || /m3u8/i.test(url);
    var nativeHls = video.canPlayType('application/vnd.apple.mpegurl');

    if (looksHls && !nativeHls && window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls({ enableWorker: true, lowLatencyMode: false });
      hls.loadSource(url);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.ERROR, function (_e, data) {
        if (!data || !data.fatal) return;
        var msg = 'مش عارف يشغّل الستريم ده.';
        if (data.type === 'networkError') msg = 'الستريم مش واصل — السيرفر رفض أو اللينك وقف.';
        if (data.type === 'mediaError') msg = 'الستريم واصل بس الصيغة مش مفهومة.';
        setStatus(msg, 'bad');
        bigPlay.hidden = false;
      });
    } else {
      video.src = url;
    }

    var p = video.play();
    if (p && typeof p.then === 'function') {
      p.then(function () { bigPlay.hidden = true; setStatus('', ''); })
       .catch(function () {
         bigPlay.hidden = false;
         setStatus('دوس على الزرار الكبير ▶ عشان يبدأ التشغيل.', 'warn');
       });
    }
    remember(url, label || '', null, '');
    setTimeout(function () {
      if (playerCard.getBoundingClientRect().top > 120) {
        playerCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  }

  /* ---------- testing ---------- */
  function test(url) {
    if (!url) { setStatus('الصق لينك الأول.', 'warn'); return; }
    if (!/^https?:\/\//i.test(url)) { setStatus('اللينك لازم يبدأ بـ https://', 'bad'); return; }
    if (url.indexOf('http://') === 0 && location.protocol === 'https:') {
      setStatus('اللينك ده http والموقع https — سفاري هيمنعه. محتاج نسخة https من اللينك.', 'bad');
      remember(url, '', false, 'http');
      return;
    }

    setStatus('بجرّب اللينك…', 'busy');
    clearResults();

    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 20000);

    fetch(url, { method: 'GET', mode: 'cors', cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (res) {
        return res.text().then(function (body) { return { res: res, body: body }; });
      })
      .then(function (out) {
        clearTimeout(timer);
        var res = out.res;
        var body = out.body || '';

        if (!res.ok) {
          setStatus(httpMessage(res.status), 'bad');
          remember(url, '', false, 'HTTP ' + res.status);
          return;
        }

        var parsed = parsePlaylist(body, res.url || url);

        if (parsed.variants.length) {
          setStatus('شغال ✓ — ماستر فيه ' + parsed.variants.length + ' جودة. اختار جودة عشان يشغّل:', 'ok');
          remember(url, '', true, parsed.variants.length + ' جودة');
          var sorted = parsed.variants.slice().sort(function (a, b) {
            return (b.h - a.h) || (b.bw - a.bw);
          });
          renderChoices('الجودات المتاحة', sorted.map(function (v, i) {
            return { label: v.label, url: v.url, tag: i === 0 ? 'أعلى جودة' : '' };
          }));
          return;
        }

        if (parsed.channels.length) {
          setStatus('شغال ✓ — القائمة فيها ' + parsed.channels.length + ' قناة. دوس على أي واحدة تشتغل:', 'ok');
          remember(url, '', true, parsed.channels.length + ' قناة');
          renderChoices('القنوات', parsed.channels.map(function (c) { return { label: c.label, url: c.url }; }));
          return;
        }

        if (parsed.isM3U) {
          setStatus('شغال ✓ — بس الملف قائمة فاضية مفيهاش قنوات ولا جودات.', 'warn');
          remember(url, '', true, 'قائمة فاضية');
          return;
        }

        var ctype = (res.headers.get('content-type') || '').toLowerCase();
        if (/mp4|mpegurl|video\/|octet-stream|mp2t/.test(ctype) || /\.(mp4|ts|m4v|webm)(\?|#|$)/i.test(url)) {
          setStatus('شغال ✓ — ده فيديو مباشر (' + (ctype || 'فيديو') + '). دوس «شغّل».', 'ok');
          remember(url, '', true, 'فيديو مباشر');
          return;
        }

        setStatus('الرد مش ملف ستريم — نوعه: ' + (ctype || 'مش معروف') + '. غالبًا صفحة ويب أو اللينك غلط.', 'bad');
        remember(url, '', false, 'مش ستريم');
      })
      .catch(function (err) {
        clearTimeout(timer);
        if (err && err.name === 'AbortError') {
          setStatus('السيرفر خد وقت طويل ومردش (٢٠ ثانية). بجرّب أشغّله على طول…', 'busy');
        } else {
          setStatus('المتصفح منع يقرا اللينك (CORS). بجرّب أشغّله على طول…', 'busy');
        }
        probeThen(url);
      });
  }

  function probePlayable(url) {
    return new Promise(function (resolve) {
      var v = document.createElement('video');
      v.muted = true;
      v.setAttribute('playsinline', '');
      v.setAttribute('webkit-playsinline', '');
      v.preload = 'metadata';
      var done = false;
      function finish(ok, why) {
        if (done) return;
        done = true;
        clearTimeout(t);
        v.removeAttribute('src');
        try { v.load(); } catch (e) {}
        resolve({ ok: ok, why: why || '' });
      }
      var t = setTimeout(function () { finish(false, 'timeout'); }, 12000);
      v.addEventListener('loadedmetadata', function () { finish(true); });
      v.addEventListener('canplay', function () { finish(true); });
      v.addEventListener('error', function () { finish(false, 'error'); });
      v.src = url;
      try { v.load(); } catch (e) {}
    });
  }

  function probeThen(url) {
    var nativeHls = video.canPlayType('application/vnd.apple.mpegurl');
    if (!nativeHls) {
      setStatus('المتصفح منع يقرا اللينك (CORS) أو مفيش اتصال. مش معناها إنه مش شغال — دوس «جرّب تشغيله على طول».', 'warn');
      remember(url, '', null, 'CORS');
      offerDirectPlay(url);
      return;
    }
    probePlayable(url).then(function (r) {
      if (r.ok) {
        setStatus('شغال ✓ — الستريم بيحمّل في سفاري. (المتصفح منع قراءة قائمة الجودات عشان CORS، بس التشغيل نفسه شغال.)', 'ok');
        remember(url, '', true, 'بيتشغل');
        offerDirectPlay(url, 'شغّله ▶');
      } else {
        setStatus('اللينك مردش على سفاري (' + (r.why === 'timeout' ? 'خد وقت طويل' : 'فشل التحميل') + '). جرّب تشغّله على طول يمكن يشتغل.', 'warn');
        remember(url, '', false, 'فشل التحميل');
        offerDirectPlay(url);
      }
    });
  }

  function offerDirectPlay(url, label) {
    clearResults();
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'item';
    var s = document.createElement('span');
    s.textContent = label || 'جرّب تشغيله على طول ▶';
    b.appendChild(s);
    b.addEventListener('click', function () { play(url, ''); });
    results.appendChild(b);
    results.hidden = false;
  }

  /* ---------- wiring ---------- */
  $('playBtn').addEventListener('click', function () { play(input.value.trim(), ''); });
  $('testBtn').addEventListener('click', function () { test(input.value.trim()); });

  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); play(input.value.trim(), ''); }
  });

  bigPlay.addEventListener('click', function () {
    bigPlay.hidden = true;
    var p = video.play();
    if (p && p.catch) p.catch(function () { bigPlay.hidden = false; setStatus(videoErrorText() || 'مش عارف يبدأ التشغيل.', 'bad'); });
  });

  $('toggleBtn').addEventListener('click', function () {
    if (video.paused) {
      var p = video.play();
      if (p && p.catch) p.catch(function () { bigPlay.hidden = false; });
    } else {
      video.pause();
      bigPlay.hidden = false;
    }
  });

  $('fullBtn').addEventListener('click', function () {
    var wrap = $('videoWrap');
    if (video.webkitEnterFullscreen) { try { video.webkitEnterFullscreen(); return; } catch (e) {} }
    if (wrap.requestFullscreen) { wrap.requestFullscreen().catch(function () {}); return; }
    if (wrap.webkitRequestFullscreen) { wrap.webkitRequestFullscreen(); }
  });

  video.addEventListener('play', function () { bigPlay.hidden = true; });
  video.addEventListener('pause', function () { if (!video.ended) bigPlay.hidden = false; });
  video.addEventListener('playing', function () {
    setStatus('', '');
    if (currentUrl) remember(currentUrl, '', true, 'بيتشغل');
  });
  video.addEventListener('error', function () {
    var t = videoErrorText();
    if (t) setStatus(t, 'bad');
    bigPlay.hidden = false;
  });

  $('clearBtn').addEventListener('click', function () {
    if (confirm('تمسح كل اللينكات المحفوظة؟')) { saveList([]); renderSaved(); }
  });

  /* ---------- deep link: ?u= or #u= ---------- */
  function fromLink() {
    var q = new URLSearchParams(location.search);
    var u = q.get('u') || q.get('url');
    if (!u && location.hash.indexOf('#u=') === 0) u = decodeURIComponent(location.hash.slice(3));
    if (u) { input.value = u; test(u); }
  }

  renderSaved();
  fromLink();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
})();
