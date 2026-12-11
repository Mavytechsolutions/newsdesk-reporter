// Added by ZENZIQ to paid online tools: access bar, keeps a copy of every PDF the buyer makes.
(function () {
  var Z = window.__ZQ; if (!Z) return;
  var until = Date.parse(Z.until);
  var css = document.createElement('style');
  css.textContent = '#zqbar{position:fixed;top:0;left:0;right:0;z-index:99999;background:#0A0E1A;color:#EEF1F8;font:600 13px/1.3 system-ui,sans-serif;display:flex;align-items:center;gap:10px;padding:8px 12px;box-shadow:0 2px 10px rgba(0,0,0,.3)}' +
    '#zqbar b{background:linear-gradient(135deg,#FF3B47,#FFB020);-webkit-background-clip:text;background-clip:text;color:transparent;font-size:15px}' +
    '#zqbar a{margin-left:auto;background:#FFB020;color:#1a0a00;text-decoration:none;padding:7px 12px;border-radius:9px;white-space:nowrap}' +
    '#zqbar small{color:#9AA4BF;font-weight:500}' +
    'body{padding-top:48px!important}' +
    '#zqtoast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:99999;background:#123d26;color:#bff5d4;font:600 14px system-ui,sans-serif;padding:11px 16px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.3);display:none;max-width:92vw;text-align:center}' +
    '#zqover{position:fixed;inset:0;z-index:100000;background:rgba(10,14,26,.96);color:#fff;display:none;align-items:center;justify-content:center;text-align:center;padding:24px;font:17px/1.6 system-ui,sans-serif}#zqover a{color:#FFB020}' +
    '@media print{#zqbar,#zqtoast,#zqover{display:none!important}}';
  document.head.appendChild(css);
  var page = '/tool/' + Z.tool + '#t=' + Z.t;
  var bar = document.createElement('div'); bar.id = 'zqbar';
  bar.innerHTML = '<b>ZENZIQ</b><small id="zqleft"></small><a href="' + page + '" target="_blank" rel="noopener">My PDFs / నా PDFలు</a>';
  var toast = document.createElement('div'); toast.id = 'zqtoast';
  var over = document.createElement('div'); over.id = 'zqover';
  over.innerHTML = '<div>మీ యాక్సెస్ సమయం ముగిసింది / Your access time is over.<br><br>మీరు తయారు చేసిన PDFలు సురక్షితంగా ఉన్నాయి:<br><a href="' + page + '">My PDFs / నా PDFలు</a></div>';
  document.body.append(bar, toast, over);

  function left() {
    var ms = until - Date.now();
    if (ms <= 0) { over.style.display = 'flex'; document.getElementById('zqleft').textContent = 'Access over'; return; }
    var h = Math.floor(ms / 3600e3), m = Math.floor(ms % 3600e3 / 60000), d = Math.ceil(ms / 864e5);
    document.getElementById('zqleft').textContent = 'Access: ' + (d >= 2 ? d + ' days' : (h ? h + 'h ' : '') + m + 'm') + ' left';
  }
  left(); setInterval(left, 30000);

  function say(t, bad) { toast.textContent = t; toast.style.background = bad ? '#4a1a1f' : '#123d26'; toast.style.color = bad ? '#ffc9ce' : '#bff5d4'; toast.style.display = 'block'; clearTimeout(say.t); say.t = setTimeout(function () { toast.style.display = 'none'; }, 6000); }

  // Save a copy of each PDF on the server (pieces under 1 MB), so the buyer never loses it.
  async function keep(blob, name) {
    var u = Date.now().toString(36) + Math.random().toString(36).slice(2, 8), C = 700 * 1024, base = '/api/pdf/' + Z.t + '?u=' + u;
    for (var tries = 0; tries < 3; tries++) {
      try {
        for (var i = 0, off = 0; off < blob.size; i++, off += C) {
          var r = await fetch(base + '&i=' + i, { method: 'POST', body: blob.slice(off, off + C) }); if (!r.ok) throw new Error((await r.json()).error);
        }
        var d = await fetch(base + '&done=1&size=' + blob.size + '&name=' + encodeURIComponent(name), { method: 'POST' });
        if (!d.ok) throw new Error((await d.json()).error);
        say('✓ PDF సేవ్ అయ్యింది – "My PDFs" లో ఎప్పుడైనా మళ్ళీ డౌన్‌లోడ్ చేసుకోవచ్చు'); return;
      } catch (e) { if (tries === 2) say('PDF copy could not be saved online (' + (e.message || 'network') + '). Please keep the downloaded file.', true); }
    }
  }
  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try {
      if (this.download && /^blob:/.test(this.href) && /\.pdf$/i.test(this.download)) {
        var name = this.download;
        fetch(this.href).then(function (r) { return r.blob(); }).then(function (b) { keep(b, name); });
      }
    } catch (e) {}
    return click.apply(this, arguments);
  };
  // The tool is for use here, not for saving/copying the page.
  document.addEventListener('contextmenu', function (e) { if (!/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) e.preventDefault(); });
  document.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && /^[su]$/i.test(e.key)) e.preventDefault(); });
})();
