// Small progressive-enhancement layer. Every page works without it.
(function () {
  function ago(ts) {
    var s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    var d = Math.floor(s / 86400);
    if (d < 60) return d + 'd ago';
    if (d < 730) return Math.floor(d / 30) + 'mo ago';
    return (d / 365).toFixed(1) + 'y ago';
  }
  function tick() {
    document.querySelectorAll('[data-ago]').forEach(function (el) {
      el.textContent = ago(Number(el.getAttribute('data-ago')));
    });
  }
  setInterval(tick, 30000);

  // "time since" counters and next-block progress bars, every second
  function dur(s) {
    if (s < 60) return s + 's';
    if (s < 3600) return Math.floor(s / 60) + 'm ' + (s % 60) + 's';
    return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm';
  }
  function secTick() {
    var now = Date.now() / 1000;
    document.querySelectorAll('[data-since]').forEach(function (el) {
      el.textContent = dur(Math.max(0, Math.floor(now - Number(el.getAttribute('data-since')))));
    });
    document.querySelectorAll('[data-nb]').forEach(function (el) {
      var f = (now - Number(el.getAttribute('data-nb'))) / Number(el.getAttribute('data-target'));
      el.firstElementChild.style.width = Math.min(100, Math.max(0, f * 100)) + '%';
      el.classList.toggle('late', f > 1);
    });
  }
  secTick();
  setInterval(secTick, 1000);

  // Live blocks: re-fetch this page and swap the block section when a new block arrives.
  var live = document.querySelector('[data-live-blocks]');
  if (live) {
    var tip = Number(live.getAttribute('data-tip'));
    var status = document.querySelector('[data-live-status]');
    var fails = 0, busy = false;
    var poll = function () {
      if (document.hidden || busy) return;
      busy = true;
      fetch(location.pathname, { headers: { accept: 'text/html' }, cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
        .then(function (html) {
          fails = 0;
          if (status) status.classList.remove('off');
          var next = new DOMParser().parseFromString(html, 'text/html').querySelector('[data-live-blocks]');
          if (!next) return;
          var nt = Number(next.getAttribute('data-tip'));
          if (nt <= tip) return;
          var fresh = document.importNode(next, true);
          live.replaceWith(fresh);
          fresh.querySelectorAll('[data-h]').forEach(function (el) {
            if (Number(el.getAttribute('data-h')) > tip) el.classList.add('fresh');
          });
          live = fresh; tip = nt;
          tick(); secTick();
        })
        .catch(function () { if (++fails >= 3 && status) status.classList.add('off'); })
        .then(function () { busy = false; });
    };
    setInterval(poll, Math.min(30000, Math.max(10000, Number(live.getAttribute('data-interval')) * 100)));
    document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(); });
  }

  // Invoice: ask the server to look for the payment, reload when anything changes.
  var invEl = document.querySelector('[data-invoice]');
  if (invEl) {
    var invId = invEl.getAttribute('data-invoice');
    var seen = !!document.querySelector('a[href*="/tx/"]');
    setInterval(function () {
      if (document.hidden) return;
      fetch('/pay/' + invId + '/status', { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j.status !== 'pending' || j.seen !== seen) location.reload(); })
        .catch(function () {});
    }, 15000);
  }

  // Small status toast ("Copied"), announced to screen readers.
  var toastEl = null, toastT = 0;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(function () { toastEl.classList.remove('on'); }, 1600);
  }

  // Close the "More" menus and QR popovers on outside click or Escape.
  var POPS = 'details.more[open], details.qr-pop[open]';
  document.addEventListener('click', function (e) {
    document.querySelectorAll(POPS).forEach(function (d) { if (!d.contains(e.target)) d.removeAttribute('open'); });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') document.querySelectorAll(POPS).forEach(function (d) { d.removeAttribute('open'); });
  });

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!(t instanceof Element)) return;

    var copy = t.closest('[data-copy]');
    if (copy) {
      navigator.clipboard.writeText(copy.getAttribute('data-copy')).then(function () {
        if (!copy.dataset.orig) copy.dataset.orig = copy.innerHTML;
        copy.classList.add('ok');
        copy.innerHTML = copy.querySelector('svg')
          ? '<svg class="ic" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
          : '\u2713';
        toast('Copied');
        clearTimeout(copy._t);
        copy._t = setTimeout(function () { copy.classList.remove('ok'); copy.innerHTML = copy.dataset.orig; }, 1400);
      }, function () { toast('Copy failed: select the text instead'); });
      return;
    }

    if (t.closest('[data-theme-toggle]')) {
      var root = document.documentElement;
      var dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
      root.dataset.theme = dark ? 'light' : 'dark';
      try { localStorage.setItem('theme', root.dataset.theme); } catch (err) {}
      return;
    }

    var v = t.closest('[data-vote]');
    if (v) {
      var row = v.closest('[data-label-id]');
      var id = row.getAttribute('data-label-id');
      fetch((document.documentElement.dataset.base || '') + '/labels/' + id + '/vote', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ value: Number(v.getAttribute('data-vote')) }),
      })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (j.error) return alert(j.error);
          row.querySelector('.score').textContent = j.score;
          row.querySelectorAll('[data-vote]').forEach(function (b) {
            b.classList.toggle('on', Number(b.getAttribute('data-vote')) === j.mine);
          });
        });
      return;
    }

    var ed = t.closest('[data-edit]');
    if (ed) {
      var d = JSON.parse(ed.getAttribute('data-edit'));
      var f = document.querySelector('[data-label-form]');
      if (!f) return;
      f.name.value = d.name;
      f.category.value = d.category === 'cluster' ? 'other' : d.category;
      f.url.value = d.url;
      f.note.value = d.note;
      f.replaces.value = d.id;
      f.querySelector('h3').textContent = 'Suggest a correction';
      f.name.focus();
      f.name.select();
      return;
    }

    var fb = t.closest('[data-tx-filter] button');
    if (fb) {
      var mode = fb.getAttribute('data-f');
      fb.parentElement.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b === fb); });
      document.querySelectorAll('[data-dir]').forEach(function (el) {
        el.style.display = mode === 'all' || el.getAttribute('data-dir') === mode ? '' : 'none';
      });
      return;
    }

    var c = t.closest('[data-confirm]');
    if (c && !confirm(c.getAttribute('data-confirm'))) e.preventDefault();
  });

  // chart crosshair + tooltip (charts render fully without this)
  document.querySelectorAll('[data-tc]').forEach(function (fig) {
    var d;
    try { d = JSON.parse(fig.getAttribute('data-tc')); } catch (e) { return; }
    var plot = fig.querySelector('.tc-plot');
    if (!plot || !d.p || d.p.length < 2) return;
    var cross = document.createElement('div'); cross.className = 'tc-cross';
    var tip = document.createElement('div'); tip.className = 'tc-tip';
    plot.appendChild(cross); plot.appendChild(tip);
    // one dot per line series, riding the line under the crosshair
    var dots = d.s.map(function (s) {
      if (!s.y) return null;
      var el = document.createElement('div'); el.className = 'tc-dot'; el.style.color = 'var(--' + s.c + ')';
      plot.appendChild(el); return el;
    });
    function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function show(clientX) {
      var r = plot.getBoundingClientRect();
      var f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
      var lo = 0, hi = d.p.length - 1;
      while (hi - lo > 1) { var m = (lo + hi) >> 1; if (d.p[m] < f) lo = m; else hi = m; }
      var i = Math.abs(d.p[lo] - f) <= Math.abs(d.p[hi] - f) ? lo : hi;
      var x = d.p[i] * r.width;
      cross.style.left = x + 'px'; cross.style.display = 'block';
      d.s.forEach(function (s, k) {
        var el = dots[k];
        if (!el) return;
        var y = s.y[i];
        if (y === null || y === undefined) { el.style.display = 'none'; return; }
        el.style.left = x + 'px'; el.style.top = y * r.height + 'px'; el.style.display = 'block';
      });
      var h = '<b>' + esc(d.t[i]) + '</b>';
      d.s.forEach(function (s) { h += '<div><i class="key" style="background:var(--' + s.c + ')"></i><span>' + esc(s.n) + '</span><span>' + esc(s.v[i]) + '</span></div>'; });
      tip.innerHTML = h; tip.style.display = 'block';
      var w = tip.offsetWidth;
      tip.style.left = (x + 12 + w > r.width ? Math.max(0, x - 12 - w) : x + 12) + 'px';
    }
    function hide() { cross.style.display = 'none'; tip.style.display = 'none'; dots.forEach(function (el) { if (el) el.style.display = 'none'; }); }
    plot.addEventListener('mousemove', function (e) { show(e.clientX); });
    plot.addEventListener('mouseleave', hide);
    plot.addEventListener('touchstart', function (e) { show(e.touches[0].clientX); }, { passive: true });
    plot.addEventListener('touchmove', function (e) { show(e.touches[0].clientX); }, { passive: true });
    plot.addEventListener('touchend', function () { setTimeout(hide, 1500); });
  });

  // "/" focuses search
  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      var s = document.querySelector('[data-hero-search]') || document.querySelector('.search input');
      if (s) { e.preventDefault(); s.focus(); }
    }
  });
})();
