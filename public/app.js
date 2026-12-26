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

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!(t instanceof Element)) return;

    var copy = t.closest('[data-copy]');
    if (copy) {
      navigator.clipboard.writeText(copy.getAttribute('data-copy')).then(function () {
        copy.classList.add('ok');
        copy.textContent = '✓';
        setTimeout(function () { copy.classList.remove('ok'); copy.textContent = '⧉'; }, 1200);
      });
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
      fetch('/labels/' + id + '/vote', {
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

  // "/" focuses search
  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      var s = document.querySelector('.search input');
      if (s) { e.preventDefault(); s.focus(); }
    }
  });
})();
