/* MAVY NEWS admin page: review stories, approve journalists, manage sub-admins. No secrets in this file. */
(function () {
  'use strict';
  var API = '/api/v1';
  var ADMIN_ROLES = ['SUPER_ADMIN', 'MANAGING_EDITOR', 'DISTRICT_EDITOR'];
  var $ = function (id) { return document.getElementById(id); };
  var state = { me: null, tab: 'review', states: [], objectUrls: [] };

  // ---------- helpers ----------
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') el.className = attrs[k];
      else if (k === 'text') el.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]);
      else el.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return el;
  }
  function show(id, on) { $(id).classList.toggle('hidden', !on); }
  function msg(id, text, ok) { var box = $(id); box.innerHTML = ''; if (text) box.appendChild(h('div', { class: 'msg ' + (ok ? 'ok' : 'err'), text: text })); }
  function ago(iso) {
    if (!iso) return '';
    var m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return 'just now'; if (m < 60) return m + ' min ago';
    var hr = Math.round(m / 60); if (hr < 24) return hr + (hr === 1 ? ' hour ago' : ' hours ago');
    return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  }
  var STATUS = { DRAFT: 'Draft', SUBMITTED: 'Waiting', IN_REVIEW: 'In review', CHANGES_REQUESTED: 'Changes requested', APPROVED: 'Approved', SCHEDULED: 'Scheduled', PUBLISHED: 'Published', REJECTED: 'Rejected', ARCHIVED: 'Taken down' };
  var LEVEL = { JUNIOR: 'Junior Journalist', JOURNALIST: 'Journalist', SENIOR: '⭐ Senior Journalist' };
  var ROLE = { SUPER_ADMIN: 'Super Admin', MANAGING_EDITOR: 'Managing Editor', DISTRICT_EDITOR: 'Sub-admin', SUB_EDITOR: 'Sub-editor', REPORTER: 'Reporter', VIDEO_JOURNALIST: 'Video journalist', MARKETING_MANAGER: 'Marketing' };
  function lvl(level) { return level ? h('span', { class: 'lvl ' + level, text: LEVEL[level] }) : null; }
  function tel(phone) { return phone ? h('a', { class: 'tel', href: 'tel:' + phone, text: '📞 ' + phone.replace(/^\+91/, '') }) : null; }
  function placeName(p) { return p ? p.nameEn : ''; }
  function ask(question) { var a = prompt(question); return a && a.trim() ? a.trim() : null; }

  // ---------- API with automatic token refresh (same login as the newsroom page) ----------
  function tokens() { try { return JSON.parse(localStorage.getItem('mavyNewsroom') || 'null'); } catch (e) { return null; } }
  function saveTokens(t) { if (t) localStorage.setItem('mavyNewsroom', JSON.stringify(t)); else localStorage.removeItem('mavyNewsroom'); }
  function refresh() {
    var t = tokens();
    if (!t || !t.refreshToken) return Promise.reject(new Error('expired'));
    return fetch(API + '/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: t.refreshToken }) })
      .then(function (r) { if (!r.ok) throw new Error('expired'); return r.json(); })
      .then(function (n) { saveTokens({ accessToken: n.accessToken, refreshToken: n.refreshToken, name: t.name, role: t.role }); });
  }
  function expired() { saveTokens(null); start(); return new Error('Your session has ended. Please log in again.'); }
  function raw(method, path, body, retried) {
    var t = tokens();
    var opts = { method: method, headers: {} };
    if (t) opts.headers.Authorization = 'Bearer ' + t.accessToken;
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(API + path, opts).then(function (res) {
      if (res.status === 401 && t && !retried) return refresh().then(function () { return raw(method, path, body, true); }, function () { throw expired(); });
      return res;
    }, function () { throw new Error('No connection'); });
  }
  function call(method, path, body) {
    return raw(method, path, body).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok) { var m = data && data.message; throw Object.assign(new Error(Array.isArray(m) ? m.join(', ') : (m || 'Error ' + res.status)), { status: res.status }); }
        return data;
      });
    });
  }

  // ---------- login ----------
  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault(); msg('loginMsg', '');
    call('POST', '/auth/staff/login', { email: $('email').value.trim(), password: $('password').value })
      .then(function (r) { saveTokens({ accessToken: r.accessToken, refreshToken: r.refreshToken, name: r.name, role: r.role }); $('password').value = ''; start(); })
      .catch(function (err) { msg('loginMsg', err.message); });
  });
  $('logout').addEventListener('click', function () {
    var t = tokens();
    if (t) fetch(API + '/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: t.refreshToken }) });
    saveTokens(null); start();
  });

  function start() {
    var t = tokens();
    state.me = t;
    var allowed = !!t && ADMIN_ROLES.indexOf(t.role) >= 0;
    show('loginView', !t); show('noAccess', !!t && !allowed); show('appView', allowed); show('logout', !!t);
    $('who').textContent = t ? (t.name || '') + (t.role ? ' · ' + (ROLE[t.role] || t.role) : '') : '';
    show('tabSubs', !!t && t.role === 'SUPER_ADMIN');
    show('tabAuto', !!t && t.role === 'SUPER_ADMIN');
    show('tabAds', !!t && (t.role === 'SUPER_ADMIN' || t.role === 'MANAGING_EDITOR'));
    show('tabDash', !!t && t.role === 'SUPER_ADMIN');
    show('tabUsers', !!t && t.role === 'SUPER_ADMIN');
    if (allowed && !state.started) { state.started = true; if (t.role === 'SUPER_ADMIN') state.tab = 'dash'; }
    if (allowed) { switchTab(state.tab); counts(); }
  }

  // ---------- counts + "something new is waiting" signs (checked every 30 seconds) ----------
  var pending = { stories: null, requests: null };
  function setDot(tab, n) {
    var b = document.querySelector('.tabs button[data-tab="' + tab + '"]'); if (!b) return;
    var d = b.querySelector('.dot');
    if (!n) { if (d) d.remove(); return; }
    if (!d) { d = h('span', { class: 'dot' }); b.appendChild(d); }
    d.textContent = n > 99 ? '99+' : String(n);
  }
  function beep() {
    try {
      var A = window.AudioContext || window.webkitAudioContext; if (!A) return;
      var c = new A(), o = c.createOscillator(), g = c.createGain();
      o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.value = 0.08;
      o.start(); o.frequency.setValueAtTime(1175, c.currentTime + 0.12); o.stop(c.currentTime + 0.28);
    } catch (e) { /* sound is optional */ }
  }
  function toast(text, tab) {
    var old = document.querySelector('.toast'); if (old) old.remove();
    var t = h('div', { class: 'toast', role: 'status' }, h('span', { text: text }),
      h('button', { class: 'go', text: 'Open', onclick: function () { t.remove(); switchTab(tab); } }),
      h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: function () { t.remove(); } }));
    document.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.remove(); }, 20000);
  }
  function showPending() {
    var s = pending.stories || 0, r = pending.requests || 0;
    setDot('review', s); setDot('apps', r);
    document.title = (s + r ? '(' + (s + r) + ') ' : '') + 'MAVY NEWS · Admin';
    var box = $('dAlert'); if (!box) return;
    box.innerHTML = '';
    if (!s && !r) return;
    var bar = h('div', { class: 'alertbar' }, h('span', { text: '🔔 Waiting for you:' }));
    if (r) bar.appendChild(h('button', { text: '📋 ' + r + (r === 1 ? ' journalist request' : ' journalist requests'), onclick: function () { switchTab('apps'); } }));
    if (s) bar.appendChild(h('button', { text: '📝 ' + s + (s === 1 ? ' story to review' : ' stories to review'), onclick: function () { switchTab('review'); } }));
    box.appendChild(bar);
  }
  function counts() {
    if (!state.me || ADMIN_ROLES.indexOf(state.me.role) < 0) return;
    Promise.all([
      call('GET', '/newsroom/articles?limit=1&source=journalist&statuses=SUBMITTED,IN_REVIEW').then(function (r) { return r.total; }).catch(function () { return null; }),
      call('GET', '/admin/journalist-applications?status=PENDING').then(function (r) { return r.length; }).catch(function () { return null; }),
      call('GET', '/admin/journalists').then(function (r) { return r.length; }).catch(function () { return null; }),
    ]).then(function (v) {
      var stories = v[0], requests = v[1];
      if (stories !== null) $('cWaiting').textContent = stories;
      if (requests !== null) $('cApps').textContent = requests;
      if (v[2] !== null) $('cJournalists').textContent = v[2];
      var moreReq = pending.requests !== null && requests !== null && requests > pending.requests;
      var moreStory = pending.stories !== null && stories !== null && stories > pending.stories;
      if (requests !== null) pending.requests = requests;
      if (stories !== null) pending.stories = stories;
      showPending();
      if ((moreReq || moreStory) && state.tab === 'dash') loadDash();
      if (moreReq) { toast('🔔 New journalist request', 'apps'); beep(); if (state.tab === 'apps') loadApps(); }
      else if (moreStory) { toast('🔔 New story waiting for review', 'review'); beep(); if (state.tab === 'review') loadReview(); }
    });
  }
  setInterval(function () { if (!document.hidden) counts(); }, 30000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) counts(); });

  // ---------- tabs ----------
  Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) {
    b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
  });
  function switchTab(tab) {
    if (['subs', 'auto', 'dash', 'users'].indexOf(tab) >= 0 && (!state.me || state.me.role !== 'SUPER_ADMIN')) tab = 'review';
    if (tab === 'ads' && (!state.me || ['SUPER_ADMIN', 'MANAGING_EDITOR'].indexOf(state.me.role) < 0)) tab = 'review';
    state.tab = tab;
    Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === tab); });
    ['dash', 'users', 'review', 'apps', 'people', 'subs', 'auto', 'quick', 'alerts', 'ads'].forEach(function (id) { show(id, id === tab); });
    document.querySelector('main').classList.add('wide'); // same width on every tab, so the tab buttons never jump
    document.querySelector('#appView > .stats').classList.toggle('hidden', tab === 'dash' || tab === 'users');
    state.objectUrls.forEach(function (u) { URL.revokeObjectURL(u); }); state.objectUrls = [];
    ({ ads: loadAds, alerts: loadAlerts, dash: loadDash, users: loadUsers, review: loadReview, apps: loadApps, people: loadPeople, subs: loadSubs, auto: loadAuto, quick: loadQuick })[tab]();
    window.scrollTo(0, 0);
  }

  // ---------- 1. story review ----------
  function transition(id, action, note) { return call('POST', '/newsroom/articles/' + id + '/transition', note ? { action: action, note: note } : { action: action }); }
  function approveAndPublish(a) {
    var plan = { SUBMITTED: ['start_review', 'approve', 'publish'], IN_REVIEW: ['approve', 'publish'], APPROVED: ['publish'] }[a.status] || [];
    return plan.reduce(function (p, action) { return p.then(function () { return transition(a.id, action); }); }, Promise.resolve());
  }
  function loadReview() {
    var box = $('rList'); box.innerHTML = '';
    msg('rMsg', 'Loading…', true);
    var src = $('rSource').value;
    call('GET', '/newsroom/articles?limit=50&statuses=' + $('rStatus').value + (src ? '&source=' + src : '')).then(function (r) {
      msg('rMsg', r.total ? '' : '✔ Nothing here', true);
      r.items.forEach(function (a) { box.appendChild(storyCard(a)); });
    }).catch(function (e) { msg('rMsg', e.message); });
  }
  function storyCard(a) {
    var t = a.translations.filter(function (x) { return x.language === 'te'; })[0] || a.translations[0] || {};
    var author = a.author || {};
    var actions = h('div', { class: 'actions' });
    var done = function (text) { return function () { msg('rMsg', text, true); loadReview(); counts(); }; };
    var fail = function (e) { msg('rMsg', e.message); window.scrollTo(0, 0); };
    if (['SUBMITTED', 'IN_REVIEW', 'APPROVED'].indexOf(a.status) >= 0) {
      actions.appendChild(h('button', { class: 'btn small', type: 'button', text: '✔ Approve & publish', onclick: function (ev) {
        ev.target.disabled = true;
        approveAndPublish(a).then(done('✔ Published, points added'), fail).then(function () { ev.target.disabled = false; });
      } }));
      actions.appendChild(h('button', { class: 'btn out small', type: 'button', text: '↩ Send back', onclick: function () {
        var note = ask('What should they fix?'); if (!note) return;
        transition(a.id, 'request_changes', note).then(done('✔ Sent back'), fail);
      } }));
      if (a.status !== 'APPROVED') actions.appendChild(h('button', { class: 'btn red small', type: 'button', text: '✖ Reject', onclick: function () {
        var note = ask('Reason'); if (!note) return;
        (a.status === 'SUBMITTED' ? transition(a.id, 'start_review') : Promise.resolve()).then(function () { return transition(a.id, 'reject', note); }).then(done('✔ Rejected'), fail);
      } }));
    }
    if (a.status === 'PUBLISHED') {
      actions.appendChild(h('a', { class: 'btn out small', href: '/n/' + a.slug, target: '_blank', rel: 'noopener', text: '👁 View' }));
      if (state.me.role !== 'DISTRICT_EDITOR') actions.appendChild(h('button', { class: 'btn red small', type: 'button', text: 'Take down', onclick: function () {
        var why = ask('Reason for taking it down? (The journalist loses this story\'s points.)'); if (!why) return;
        transition(a.id, 'archive', why).then(done('✔ Taken down'), fail);
      } }));
    }
    var live = a.status === 'PUBLISHED' || a.status === 'SCHEDULED';
    if (state.me.role !== 'DISTRICT_EDITOR' || !live)
      actions.appendChild(h('button', { class: 'btn red small', type: 'button', text: '🗑 Delete', onclick: function () {
        var t2 = (a.translations[0] || {}).headline || '';
        if (!confirm('Delete this story for good? This cannot be undone.\n\n' + t2)) return;
        var why = live ? ask('Reason') : '';
        if (live && !why) return;
        call('DELETE', '/newsroom/articles/' + a.id + (why ? '?reason=' + encodeURIComponent(why) : ''))
          .then(done('✔ Deleted'), fail);
      } }));
    var places = (a.locations || []).map(function (l) { return l.location.nameEn; }).join(', ');
    return h('div', { class: 'story' },
      h('div', { class: 'meta' }, h('span', { class: 'badge ' + a.status, text: STATUS[a.status] || a.status }),
        (a.category ? a.category.nameEn : '') + (places ? ' · 📍 ' + places : '') + ' · ' + ago(a.updatedAt)),
      h('h3', { text: (a.isBreaking ? '🔴 ' : '') + (t.headline || '') }),
      a.heroImageUrl ? h('img', { class: 'hero', src: a.heroImageUrl, alt: '' }) : null,
      h('p', { text: t.body || t.summary || '' }),
      h('div', { class: 'meta' }, '✍ ' + (author.name || '—'), lvl(author.contributorLevel), ' ', tel(author.phone)),
      actions);
  }
  $('rStatus').addEventListener('change', loadReview);
  $('rSource').addEventListener('change', loadReview);
  $('rRefresh').addEventListener('click', function () { loadReview(); counts(); });

  // ---------- 2. journalist requests ----------
  function loadApps() {
    var box = $('aList'); box.innerHTML = '';
    msg('aMsg', 'Loading…', true);
    var st = $('aStatus').value;
    call('GET', '/admin/journalist-applications?status=' + st).then(function (list) {
      msg('aMsg', list.length ? '' : '✔ No requests', true);
      list.forEach(function (x) { box.appendChild(appCard(x)); });
    }).catch(function (e) { msg('aMsg', e.message); });
  }
  function appCard(x) {
    var imgBox = h('div');
    var actions = h('div', { class: 'actions' });
    var done = function (text) { return function () { msg('aMsg', text, true); loadApps(); counts(); window.scrollTo(0, 0); }; };
    var fail = function (e) { msg('aMsg', e.message); window.scrollTo(0, 0); };
    if (x.status === 'PENDING') {
      if (x.hasAadhaar) actions.appendChild(h('button', { class: 'btn out small', type: 'button', text: '🪪 View Aadhaar', onclick: function (ev) {
        ev.target.disabled = true;
        raw('GET', '/admin/journalist-applications/' + x.id + '/aadhaar').then(function (res) {
          if (!res.ok) throw new Error('Aadhaar photo not available (' + res.status + ')');
          return res.blob();
        }).then(function (b) {
          var u = URL.createObjectURL(b); state.objectUrls.push(u);
          imgBox.innerHTML = ''; imgBox.appendChild(h('img', { class: 'aadhaar', src: u, alt: 'Aadhaar' }));
        }).catch(fail).then(function () { ev.target.disabled = false; });
      } }));
      actions.appendChild(h('button', { class: 'btn small', type: 'button', text: '✔ Approve', onclick: function () {
        if (!confirm('Approve ' + x.name + ' as a Junior Journalist?')) return;
        call('POST', '/admin/journalist-applications/' + x.id + '/decision', { decision: 'approve' }).then(done('✔ ' + x.name + ' is now a Junior Journalist and can send stories from the app.'), fail);
      } }));
      actions.appendChild(h('button', { class: 'btn red small', type: 'button', text: '✖ Reject', onclick: function () {
        var note = ask('Reason, shown to the person'); if (!note) return;
        call('POST', '/admin/journalist-applications/' + x.id + '/decision', { decision: 'reject', note: note }).then(done('✔ Rejected'), fail);
      } }));
    }
    return h('div', { class: 'story' },
      h('div', { class: 'meta' }, ago(x.createdAt) + (x.reviewedAt ? ' · decided ' + ago(x.reviewedAt) : '')),
      h('h3', { text: x.name }),
      h('div', {}, '📍 ' + placeName(x.place), '  ', tel(x.phone)),
      x.note ? h('p', { class: 'help', text: 'Note: ' + x.note }) : null,
      imgBox, actions);
  }
  $('aStatus').addEventListener('change', loadApps);
  $('aRefresh').addEventListener('click', function () { loadApps(); counts(); });

  // ---------- 3. journalists ----------
  function loadPeople() {
    var box = $('pList'); box.innerHTML = '';
    msg('pMsg', 'Loading…', true);
    call('GET', '/admin/journalists').then(function (list) {
      msg('pMsg', list.length ? '' : 'No journalists yet', true);
      list.forEach(function (j, i) {
        var act = j.suspendedAt
          ? h('button', { class: 'btn small', type: 'button', text: 'Reactivate', onclick: function () {
            call('PATCH', '/admin/journalists/' + j.id, { action: 'reactivate' }).then(loadPeople, function (e) { msg('pMsg', e.message); });
          } })
          : h('button', { class: 'btn out small', type: 'button', text: '⏸ Suspend', onclick: function () {
            var why = ask('Reason'); if (!why) return;
            call('PATCH', '/admin/journalists/' + j.id, { action: 'suspend', reason: why }).then(loadPeople, function (e) { msg('pMsg', e.message); });
          } });
        box.appendChild(h('div', { class: 'person' },
          h('div', {}, h('b', { text: (i + 1) + '. ' + (j.name || '—') }), lvl(j.level), j.suspendedAt ? h('span', { class: 'badge REJECTED', text: 'Suspended' }) : null,
            h('div', { class: 'meta' }, '📍 ' + placeName(j.place) + ' · ' + j.approvedPosts + ' stories · ', h('b', { text: j.points + ' points' }), ' ', tel(j.phone))),
          act));
      });
    }).catch(function (e) { msg('pMsg', e.message); });
  }

  // ---------- 4. sub-admins (Super Admin only) ----------
  function fillSelect(sel, items, first) {
    sel.innerHTML = '';
    if (first) sel.appendChild(h('option', { value: '', text: first }));
    items.forEach(function (x) { sel.appendChild(h('option', { value: x.id, text: x.nameEn })); });
  }
  function loadDistricts() {
    return call('GET', '/locations?parentId=' + $('sState').value).then(function (ds) {
      fillSelect($('sDistrict'), ds, '— Choose district —'); fillSelect($('sMandal'), [], '— Whole district —');
    });
  }
  $('sState').addEventListener('change', loadDistricts);
  $('sDistrict').addEventListener('change', function () {
    if (!$('sDistrict').value) return fillSelect($('sMandal'), [], '— Whole district —');
    call('GET', '/locations?parentId=' + $('sDistrict').value).then(function (list) {
      fillSelect($('sMandal'), list.filter(function (x) { return x.type === 'MANDAL' || x.type === 'MUNICIPALITY'; }), '— Whole district —');
    });
  });
  $('genPass').addEventListener('click', function () {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789', out = '', r = new Uint32Array(12);
    crypto.getRandomValues(r); for (var i = 0; i < 12; i++) out += chars[r[i] % chars.length];
    $('sPass').value = 'Mavy-' + out + '-7';
  });
  $('subForm').addEventListener('submit', function (e) {
    e.preventDefault(); msg('sMsg', '');
    var loc = $('sMandal').value || $('sDistrict').value;
    if (!loc) return msg('sMsg', 'Choose a district');
    var area = ($('sMandal').value ? $('sMandal') : $('sDistrict')).selectedOptions[0].textContent;
    var body = { name: $('sName').value.trim(), email: $('sEmail').value.trim(), password: $('sPass').value, role: 'DISTRICT_EDITOR', designation: 'Sub-admin · ' + area, locationIds: [loc] };
    if ($('sPhone').value.trim()) body.phone = $('sPhone').value.trim();
    call('POST', '/admin/staff', body).then(function () {
      msg('sMsg', '✔ Created. Give them these login details — Login: ' + location.origin + '/admin · ' + body.email + ' · ' + body.password, true);
      $('sName').value = ''; $('sEmail').value = ''; $('sPhone').value = ''; $('sPass').value = '';
      loadSubList();
    }).catch(function (err) { msg('sMsg', err.message); });
  });
  function loadSubs() {
    var ready = state.states.length ? Promise.resolve() : call('GET', '/locations').then(function (s) {
      state.states = s; fillSelect($('sState'), s); return loadDistricts();
    });
    ready.then(loadSubList).catch(function (e) { msg('subMsg', e.message); });
  }
  function loadSubList() {
    var box = $('subList'); box.innerHTML = '';
    call('GET', '/admin/staff').then(function (list) {
      list.forEach(function (s) {
        var u = s.user; var off = s.suspendedAt || s.revokedAt;
        var act = u.id === (state.me && state.me.userId) ? null : off
          ? h('button', { class: 'btn small', type: 'button', text: 'Reactivate', onclick: function () { call('PATCH', '/admin/staff/' + u.id, { action: 'reactivate' }).then(loadSubList, function (e) { msg('subMsg', e.message); }); } })
          : u.role === 'SUPER_ADMIN' ? null
          : h('button', { class: 'btn out small', type: 'button', text: '⏸ Suspend', onclick: function () {
            var why = ask('Reason'); if (!why) return;
            call('PATCH', '/admin/staff/' + u.id, { action: 'suspend', reason: why }).then(loadSubList, function (e) { msg('subMsg', e.message); });
          } });
        var areas = s.assignments.map(function (l) { return l.nameEn; }).join(', ') || (u.role === 'SUPER_ADMIN' || u.role === 'MANAGING_EDITOR' ? 'All areas' : '—');
        box.appendChild(h('div', { class: 'person' },
          h('div', {}, h('b', { text: u.name || u.email }), ' ', h('span', { class: 'badge', text: ROLE[u.role] || u.role }), off ? h('span', { class: 'badge REJECTED', text: 'Suspended' }) : null,
            h('div', { class: 'meta' }, '📍 ' + areas + ' · ' + (u.email || ''), ' ', tel(u.phone))),
          act));
      });
    }).catch(function (e) { msg('subMsg', e.message); });
  }

  // ---------- forgotten / change password: OTP to the account's registered mobile ----------
  if ($('forgotPw')) $('forgotPw').addEventListener('click', function () {
    var login = prompt('Username / email', $('email').value.trim() || 'admin');
    if (!login) return;
    fetch(API + '/auth/staff/password/otp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: login.trim() }) })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d && d.message || 'Error'); return d; }); })
      .then(function (d) {
        var code = prompt('OTP sent to ' + d.to + ' — enter the 6-digit OTP');
        if (!code) return;
        var pw = prompt('New password: 10+ characters with numbers');
        if (!pw) return;
        if (prompt('Type it again') !== pw) throw new Error('Passwords do not match');
        return fetch(API + '/auth/staff/password/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: login.trim(), code: code.trim(), newPassword: pw }) })
          .then(function (r) { return r.json().then(function (x) { if (!r.ok) throw new Error(x && x.message || 'Error'); }); })
          .then(function () { saveTokens(null); msg('loginMsg', '✔ Password changed', true); start(); });
      })
      .catch(function (e) { msg('loginMsg', e.message); });
  });

  start();

  // ---------- 5. Auto News (master admin only) ----------
  var KIND = { PRESS_RELEASE: 'Press releases', OFFICIAL_ALERT: 'Official alerts', RSS: 'RSS feed', TIP_ONLY: 'Tip only' };
  function loadAuto() {
    msg('anMsg', ''); msg('anSrcMsg', '');
    call('GET', '/admin/auto-news').then(function (r) {
      var s = r.settings;
      $('anEnabled').checked = s.enabled; $('anTest').checked = s.testMode;
      $('anInterval').value = String(s.intervalMinutes); $('anLimit').value = String(s.dailyCostLimitInr);
      var ks = $('anKeyState'); ks.innerHTML = '';
      ks.appendChild(h('div', { class: 'msg ' + (r.keyConfigured ? 'ok' : 'err'), text: r.keyConfigured
        ? '✔ Key saved — ends with …' + r.key.last4 + (r.key.where === 'server' ? ' (server setting)' : '') + ' · spent today ₹' + r.today.spentInr.toFixed(2) + ' / ₹' + r.settings.dailyCostLimitInr
        : '✖ No key yet. Create one at platform.claude.com → API Keys → Create Key, then paste it below.' }));
      show('anKeyRemove', r.keyConfigured && r.key.where === 'saved');
      renderSources(r.sources);
      $('anFound').textContent = r.today.found; $('anNew').textContent = r.today.new;
      $('anDup').textContent = r.today.duplicates; $('anTips').textContent = r.today.tips;
      loadItems(); loadRuns();
    }).catch(function (e) { msg('anMsg', e.message); });
  }
  var ITEM = { NEW: 'New', DUPLICATE: 'Duplicate', TIP: 'Tip', SKIPPED: 'Skipped' };
  function loadItems() {
    var box = $('anItems'); box.innerHTML = '';
    var st = $('anItemStatus').value;
    call('GET', '/admin/auto-news/items?limit=60' + (st ? '&status=' + st : '')).then(function (list) {
      if (!list.length) { box.appendChild(h('p', { class: 'help', text: 'Nothing yet — press "Check now".' })); return; }
      list.forEach(function (x) {
        box.appendChild(h('div', { class: 'item' },
          h('div', { style: 'flex:1;min-width:0' },
            h('div', null, h('span', { class: 'badge ist ' + x.status, text: ITEM[x.status] || x.status }),
              x.alert ? h('span', { class: 'badge ist ALERT', text: '⚠ ' + x.alert.event + (x.alert.severity ? ' · ' + x.alert.severity : '') }) : null),
            h('h3', { text: x.title }),
            x.alert && x.alert.headlineTe ? h('div', { class: 'help', text: x.alert.headlineTe }) : null,
            x.summary ? h('div', { class: 'help', text: x.summary.length > 220 ? x.summary.slice(0, 220) + '…' : x.summary }) : null,
            h('div', { class: 'meta', text: '📡 ' + x.sourceName + (x.area ? ' · 📍 ' + x.area : '') + ' · ' + ago(x.publishedAt || x.createdAt)
              + (x.alert && x.alert.expires ? ' · ⏳ ' + new Date(x.alert.expires).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' }) + ' until' : '') }),
            h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer', style: 'font-size:13px;color:#2563EB;word-break:break-all', text: '🔗 Original' }))));
      });
    }).catch(function (e) { box.appendChild(h('div', { class: 'msg err', text: e.message })); });
  }
  function loadRuns() {
    var box = $('anRuns'); box.innerHTML = '';
    call('GET', '/admin/auto-news/runs?limit=20').then(function (list) {
      if (!list.length) { box.appendChild(h('p', { class: 'help', text: 'No checks yet.' })); return; }
      list.forEach(function (r) {
        box.appendChild(h('div', { class: 'item' }, h('div', { style: 'flex:1' },
          h('div', { style: 'font-weight:700;font-size:14px', text: (r.error ? '⚠ ' : '✔ ') + r.sourceName }),
          h('div', { class: 'meta', text: ago(r.startedAt) + ' · ' + (r.trigger === 'manual' ? 'manual' : 'automatic')
            + ' · found ' + r.found + ' · new ' + r.added + ' · duplicates ' + r.duplicates + ' · skipped ' + r.skipped }),
          r.error ? h('div', { class: 'msg err', style: 'margin:6px 0 0', text: r.error }) : null)));
      });
    }).catch(function (e) { box.appendChild(h('div', { class: 'msg err', text: e.message })); });
  }
  function renderSources(list) {
    var box = $('anSources'); box.innerHTML = '';
    if (!list.length) { box.appendChild(h('p', { class: 'help', text: 'No sources yet — add one below.' })); return; }
    list.forEach(function (x) {
      function toggle(field, label, allowed, help) {
        var cb = h('input', { type: 'checkbox' }); cb.checked = !!x[field]; if (!allowed) cb.disabled = true;
        cb.addEventListener('change', function () {
          var body = {}; body[field] = cb.checked;
          if (field === 'autoPublish' && cb.checked && !confirm('Posts from this source will go live WITHOUT approval. Are you sure?')) { cb.checked = false; return; }
          call('PATCH', '/admin/auto-news/sources/' + x.id, body).then(function () { msg('anSrcMsg', '✔ Saved', true); loadAuto(); },
            function (e) { cb.checked = !cb.checked; msg('anSrcMsg', e.message); });
        });
        return h('label', { title: help || '' }, cb, label);
      }
      var gov = x.isGovernment;
      box.appendChild(h('div', { class: 'src' },
        h('h3', null, h('span', { class: 'badge kind ' + x.kind, text: KIND[x.kind] || x.kind }), x.name),
        h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer', text: x.url }),
        x.note ? h('div', { class: 'meta', text: '📝 ' + x.note }) : null,
        h('div', { class: 'meta', text: (x.lastCheckedAt ? 'Last checked: ' + ago(x.lastCheckedAt) : 'Not checked yet') + (gov ? ' · 🏛 Government site' : '') }),
        x.lastError ? h('div', { class: 'msg err', text: '⚠ ' + x.lastError }) : null,
        h('div', { class: 'toggles' },
          toggle('enabled', 'On', true),
          toggle('photosAllowed', 'Use photos', gov && x.kind !== 'TIP_ONLY', 'Government sites only'),
          x.kind === 'OFFICIAL_ALERT' ? toggle('autoPublish', 'Publish without approval', gov, 'Official government alerts only') : null),
        h('div', { class: 'actions' }, h('button', { class: 'btn out small', type: 'button', text: '🗑 Remove', onclick: function () {
          if (!confirm('Remove the source "' + x.name + '"?')) return;
          call('DELETE', '/admin/auto-news/sources/' + x.id).then(function () { msg('anSrcMsg', '✔ Removed', true); loadAuto(); }, function (e) { msg('anSrcMsg', e.message); });
        } }))));
    });
  }
  $('anSave').addEventListener('click', function () {
    var limit = Number(String($('anLimit').value).replace(/[₹,\s]/g, ''));
    if (!(limit >= 0 && limit <= 10000 && Math.floor(limit) === limit)) { msg('anMsg', 'Limit must be whole rupees, 0 to 10,000'); return; }
    if ($('anEnabled').checked && !$('anTest').checked && !confirm('Test mode OFF — approved posts will be visible to everyone. Continue?')) return;
    $('anSave').disabled = true;
    call('PATCH', '/admin/auto-news/settings', { enabled: $('anEnabled').checked, testMode: $('anTest').checked, intervalMinutes: Number($('anInterval').value), dailyCostLimitInr: limit })
      .then(function () { msg('anMsg', '✔ Settings saved', true); loadAuto(); })
      .catch(function (e) { msg('anMsg', e.message); })
      .then(function () { $('anSave').disabled = false; });
  });
  $('anAdd').addEventListener('submit', function (e) {
    e.preventDefault(); msg('anAddMsg', '');
    var body = { name: $('anName').value.trim(), url: $('anUrl').value.trim(), kind: $('anKind').value, photosAllowed: $('anPhotos').checked };
    if ($('anNote').value.trim()) body.note = $('anNote').value.trim();
    call('POST', '/admin/auto-news/sources', body).then(function (r) {
      ['anName', 'anUrl', 'anNote'].forEach(function (id) { $(id).value = ''; }); $('anPhotos').checked = false;
      msg('anAddMsg', '✔ Added' + (r.notes && r.notes.length ? ' — ' + r.notes.join(' ') : ''), true); loadAuto();
    }).catch(function (err) { msg('anAddMsg', err.message); });
  });
  $('anItemStatus').addEventListener('change', loadItems);
  $('anCheck').addEventListener('click', function () {
    var b = $('anCheck'); b.disabled = true; b.textContent = '⏳ Checking — up to 1 minute'; msg('anCheckMsg', '');
    call('POST', '/admin/auto-news/check-now', {}).then(function (r) {
      var added = r.results.reduce(function (a, x) { return a + x.added; }, 0);
      var errs = r.results.filter(function (x) { return x.error; }).length;
      msg('anCheckMsg', '✔ ' + r.results.length + ' sources checked, ' + added + ' new items' + (errs ? ' · ⚠ problems in ' + errs + ' — see the check log' : ''), !errs);
      loadAuto();
    }).catch(function (e) { msg('anCheckMsg', e.message); })
      .then(function () { b.disabled = false; b.textContent = '🔄 Check now'; });
  });

  // ---------- Claude key (master admin) ----------
  $('anKeyForm').addEventListener('submit', function (e) {
    e.preventDefault(); msg('anKeyMsg', '');
    var k = $('anKeyInput').value.trim();
    if (!k) { msg('anKeyMsg', 'Paste the key'); return; }
    msg('anKeyMsg', '⏳ Checking the key with Claude…', true);
    call('PUT', '/admin/auto-news/api-key', { key: k }).then(function (r) {
      $('anKeyInput').value = '';
      msg('anKeyMsg', '✔ Key works and is saved — …' + r.last4, true); loadAuto();
    }).catch(function (err) { $('anKeyInput').value = ''; msg('anKeyMsg', err.message); });
  });
  $('anKeyRemove').addEventListener('click', function () {
    if (!confirm('Remove the Claude key? Quick news will stop working.')) return;
    call('DELETE', '/admin/auto-news/api-key').then(function () { msg('anKeyMsg', '✔ Removed', true); loadAuto(); }, function (e) { msg('anKeyMsg', e.message); });
  });

  // ---------- 6. Quick news (paste from WhatsApp → Claude → waiting for approval) ----------
  function upload(path, form, retried) {
    var t = tokens();
    return fetch(API + path, { method: 'POST', headers: t ? { Authorization: 'Bearer ' + t.accessToken } : {}, body: form }).then(function (res) {
      if (res.status === 401 && t && !retried) return refresh().then(function () { return upload(path, form, true); }, function () { throw expired(); });
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok) { var m = data && data.message; throw new Error(Array.isArray(m) ? m.join(', ') : (m || 'Error ' + res.status)); }
        return data;
      });
    }, function () { throw new Error('No connection'); });
  }
  function loadQuick() {
    msg('qMsg', '');
    call('GET', '/admin/quick-news/usage').then(function (u) {
      $('qUsage').textContent = u.keyConfigured
        ? '💰 Today: ₹' + u.spentTodayInr.toFixed(2) + ' / ₹' + u.limitInr + ' · about ₹1.5–2 per post'
        : '🔑 Claude key not set yet — the master admin adds it in the Auto News tab.';
    }).catch(function () {});
  }
  function syncPhotoBox() {
    var unverified = $('qKind').value === 'UNVERIFIED';
    $('qUsePhoto').disabled = unverified; if (unverified) $('qUsePhoto').checked = false;
  }
  $('qKind').addEventListener('change', function () {
    syncPhotoBox();
    if ($('qKind').value === 'UNVERIFIED' && !$('qSource').value.trim()) $('qSource').value = 'WhatsApp group forward';
  });
  $('qForm').addEventListener('submit', function (e) {
    e.preventDefault(); msg('qMsg', '');
    var files = $('qPhotos').files;
    if (!$('qText').value.trim() && !files.length) { msg('qMsg', 'Paste the text or add a photo'); return; }
    if (files.length > 4) { msg('qMsg', 'Up to 4 photos'); return; }
    var f = new FormData();
    f.append('text', $('qText').value); f.append('sourceKind', $('qKind').value); f.append('sourceName', $('qSource').value.trim());
    if ($('qUrl').value.trim()) f.append('sourceUrl', $('qUrl').value.trim());
    f.append('usePhoto', $('qUsePhoto').checked ? 'true' : 'false');
    var b = $('qGo'); b.disabled = true; b.textContent = '⏳ Claude is writing — about 10–30 seconds';
    show('qResult', false);
    Promise.all(Array.prototype.map.call(files, shrink)).then(function (blobs) {
      blobs.forEach(function (bl, i) { f.append('photos', bl, 'photo' + (i + 1) + '.jpg'); });
      return upload('/admin/quick-news', f);
    }).then(function (r) {
      if (r.notNews) { msg('qMsg', 'ℹ Claude says this is not news — no post made. Cost ₹' + r.costInr.toFixed(2)); return; }
      $('qText').value = ''; $('qUrl').value = ''; $('qPhotos').value = ''; $('qUsePhoto').checked = false;
      showDraft(r);
    }).catch(function (err) { msg('qMsg', err.message); })
      .then(function () { b.disabled = false; b.textContent = '✨ Make news'; loadQuick(); counts(); });
  });
  /** Make a phone photo small (longest side 1600 px, JPEG) before sending: faster, and under the 12 MB upload limit. */
  function shrink(file) {
    if (!window.createImageBitmap || !/^image\//.test(file.type)) return Promise.resolve(file);
    return createImageBitmap(file).then(function (img) {
      var k = Math.min(1, 1600 / Math.max(img.width, img.height));
      var c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return new Promise(function (res) { c.toBlob(function (b) { res(b || file); }, 'image/jpeg', 0.85); });
    }).catch(function () { return file; });
  }
  function words(s) { return s.trim().split(/\s+/).filter(Boolean).length; }
  function clip(s, n) { var w = s.trim().split(/\s+/); return w.length <= n ? s.trim() : w.slice(0, n).join(' ') + '…'; }
  function showDraft(r) {
    var box = $('qResult'); box.innerHTML = ''; show('qResult', true);
    var teH = h('input', { type: 'text', maxlength: '160' }); teH.value = r.te.headline;
    var teS = h('textarea', { maxlength: '2000' }); teS.value = r.te.story;
    var enH = h('input', { type: 'text', maxlength: '160' }); enH.value = r.en.headline;
    var enS = h('textarea', { maxlength: '2000' }); enS.value = r.en.story;
    var cnt = function (ta) { var c = h('div', { class: 'count' }); var upd = function () { c.textContent = words(ta.value) + ' words'; }; ta.addEventListener('input', upd); upd(); return c; };
    var resMsg = h('div');
    var flags = [];
    if (r.needsVerification) flags.push(h('div', { class: 'msg err', text: '⚠ Needs verification: ' + (r.verificationReason || '') + ' — Check by phone before approving.' }));
    if (r.missingInfo) flags.push(h('div', { class: 'msg err', style: 'background:#FFF6E0;color:#7A4D00', text: 'ℹ Unclear / missing: ' + r.missingInfo }));
    (r.notes || []).filter(function (n) { return !/^NEEDS VERIFICATION|^Missing/.test(n); }).forEach(function (n) { flags.push(h('div', { class: 'msg err', style: 'background:#FFF6E0;color:#7A4D00', text: '📍 ' + n })); });
    function editedTranslations() {
      return [
        { language: 'te', headline: teH.value.trim(), summary: clip(teS.value, 100), body: teS.value.trim() },
        { language: 'en', headline: enH.value.trim(), summary: clip(enS.value, 100), body: enS.value.trim() },
      ];
    }
    function changed() { return teH.value !== r.te.headline || teS.value !== r.te.story || enH.value !== r.en.headline || enS.value !== r.en.story; }
    function saveEdits() {
      if (!changed()) return Promise.resolve();
      var t = editedTranslations();
      if (t.some(function (x) { return x.headline.length < 5 || x.body.length < 10; })) return Promise.reject(new Error('Headline and story cannot be empty'));
      return call('PATCH', '/newsroom/articles/' + r.articleId, { translations: t }).then(function () {
        r.te = { headline: teH.value, story: teS.value }; r.en = { headline: enH.value, story: enS.value };
      });
    }
    var busy = function (on) { Array.prototype.forEach.call(box.querySelectorAll('button'), function (x) { x.disabled = on; }); };
    box.appendChild(h('h2', { style: 'margin-top:0', text: '📝 Draft ready — waiting for your approval' }));
    box.appendChild(h('div', { class: 'meta', text: '✍ MAVY Desk · 🏷 ' + r.category.nameEn + ' · 📍 ' + r.place + ' · Source: ' + r.sourceName + ' · cost ₹' + r.costInr.toFixed(2) }));
    flags.forEach(function (f) { box.appendChild(f); });
    if (r.heroImageUrl) box.appendChild(h('img', { class: 'photo', src: r.heroImageUrl, alt: '' }));
    box.appendChild(h('label', { text: 'Telugu headline' })); box.appendChild(teH);
    box.appendChild(h('label', { text: 'Telugu story' })); box.appendChild(teS); box.appendChild(cnt(teS));
    box.appendChild(h('label', { text: 'English headline' })); box.appendChild(enH);
    box.appendChild(h('label', { text: 'English story' })); box.appendChild(enS); box.appendChild(cnt(enS));
    box.appendChild(resMsg);
    box.appendChild(h('div', { class: 'actions', style: 'margin-top:14px' },
      h('button', { class: 'btn', type: 'button', text: '✅ Approve & publish', onclick: function () {
        if (r.needsVerification && !confirm('Have you verified this news?')) return;
        if (!r.placeFound && !confirm('No place found — publish at state level?')) return;
        busy(true); msg(resMsg.id = 'qResMsg', '');
        saveEdits().then(function () { return approveAndPublish({ id: r.articleId, status: 'SUBMITTED' }); })
          .then(function () { box.innerHTML = ''; box.appendChild(h('div', { class: 'msg ok', text: '✔ Published — now visible in the app and on www.mavynews.com as "MAVY Desk".' })); counts(); })
          .catch(function (err) { busy(false); msg('qResMsg', err.message); });
      } }),
      h('button', { class: 'btn out', type: 'button', text: '💾 Save edits only', onclick: function () {
        busy(true); msg(resMsg.id = 'qResMsg', '');
        saveEdits().then(function () { busy(false); msg('qResMsg', '✔ Saved — it waits in the Review stories tab under "Newsroom staff".', true); })
          .catch(function (err) { busy(false); msg('qResMsg', err.message); });
      } }),
      h('button', { class: 'btn red', type: 'button', text: '✖ Reject', onclick: function () {
        var why = ask('Why reject?'); if (!why) return;
        busy(true); msg(resMsg.id = 'qResMsg', '');
        transition(r.articleId, 'reject', why).then(function () { box.innerHTML = ''; box.appendChild(h('div', { class: 'msg ok', text: '✔ Rejected' })); counts(); })
          .catch(function (err) { busy(false); msg('qResMsg', err.message); });
      } })));
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  // ================= Dashboard (master admin) =================
  function num(n) { return (n == null ? 0 : Number(n)).toLocaleString('en-IN'); }
  function day(iso) { return iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'; }
  function tile(value, label, note, onclick) {
    return h('div', { class: 'tile' + (onclick ? ' click' : ''), onclick: onclick || null, title: onclick ? 'Open the list' : '' },
      h('b', { text: num(value) }), h('span', { text: label }), note ? h('small', { text: note }) : null);
  }
  function secHead(title, note) { return h('div', { class: 'sec-h' }, h('h2', { text: title }), note ? h('span', { text: note }) : null); }
  function card(title, child) { var c = h('div', { class: 'card' }, h('h2', { style: 'margin:0 0 6px;font-size:16px', text: title })); c.appendChild(child); return c; }
  var SVGNS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs) { var el = document.createElementNS(SVGNS, tag); Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); }); return el; }
  /** one small bar chart: 30 days, one measure, hover a bar to see the day and number */
  function barChart(title, series, key) {
    var W = 300, H = 96, n = series.length, gap = 2, bw = (W - gap * (n - 1)) / n;
    var max = Math.max(1, Math.max.apply(null, series.map(function (d) { return d[key] || 0; })));
    var total = series.reduce(function (a, d) { return a + (d[key] || 0); }, 0);
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + (H + 16), role: 'img', 'aria-label': title + ', last 30 days' });
    s.appendChild(svg('line', { x1: 0, x2: W, y1: H + 0.5, y2: H + 0.5, stroke: '#E3E7EE' }));
    series.forEach(function (d, i) {
      var v = d[key] || 0, bh = v ? Math.max(3, (v / max) * (H - 4)) : 0, x = i * (bw + gap);
      var g = svg('g', { class: 'bar' });
      var t = svg('title', {}); t.textContent = day(d.day + 'T12:00:00') + ': ' + num(v); g.appendChild(t);
      if (bh) g.appendChild(svg('rect', { class: 'mark', x: x, y: H - bh, width: bw, height: bh, rx: Math.min(3, bw / 2), fill: '#0B1F3A' }));
      g.appendChild(svg('rect', { class: 'hit', x: x - gap / 2, y: 0, width: bw + gap, height: H }));
      s.appendChild(g);
    });
    var first = svg('text', { x: 0, y: H + 13, class: 'axis' }); first.textContent = day(series[0].day + 'T12:00:00').replace(/ \d{4}$/, ''); s.appendChild(first);
    var last = svg('text', { x: W, y: H + 13, class: 'axis', 'text-anchor': 'end' }); last.textContent = 'Today'; s.appendChild(last);
    var c = h('div', { class: 'chart' }, h('h3', { text: title }), h('div', { class: 'total', text: num(total) + ' in the last 30 days · best day ' + num(max) }));
    c.appendChild(s); return c;
  }
  function rankList(rows, label, value, onclick) {
    var box = h('div');
    if (!rows.length) { box.appendChild(h('p', { class: 'help', text: 'Nothing yet.' })); return box; }
    var max = Math.max.apply(null, rows.map(value)) || 1;
    rows.forEach(function (r) {
      var bar = h('span', { class: 'barbg' }); bar.appendChild(h('i', { style: 'width:' + Math.round(value(r) / max * 100) + '%' }));
      box.appendChild(h('div', { class: 'rank' + (onclick ? ' click' : ''), onclick: onclick ? function () { onclick(r); } : null },
        h('span', { class: 'nm', text: label(r) }), bar, h('span', { class: 'n', text: num(value(r)) })));
    });
    return box;
  }
  function openUsers(filter) {
    $('uQ').value = ''; $('uKind').value = filter.kind || 'all'; $('uSort').value = filter.sort || 'new';
    state.uDistrictWanted = filter.districtId || ''; $('uDistrict').value = filter.districtId || '';
    state.uPage = 1; switchTab('users');
  }
  function loadDash() {
    msg('dMsg', ''); loadPush(); $('dUpdated').textContent = 'Loading…';
    call('GET', '/admin/dashboard').then(function (d) {
      state.dash = d;
      var b = $('dBody'); b.innerHTML = '';
      var since = d.trackingSince ? day(d.trackingSince) : 'today';
      $('dUpdated').textContent = 'Updated ' + new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

      b.appendChild(secHead('📱 App', 'Phones counted from ' + since));
      var t1 = h('div', { class: 'tiles' });
      t1.appendChild(tile(d.app.installs, 'Phones with the app', '+' + num(d.app.new_today) + ' today'));
      t1.appendChild(tile(d.app.new_7d, 'New phones, 7 days'));
      t1.appendChild(tile(d.app.active.today, 'Opened the app today'));
      t1.appendChild(tile(d.app.active.week, 'Active, last 7 days'));
      t1.appendChild(tile(d.app.active.month, 'Active, last 30 days'));
      t1.appendChild(tile(d.app.logged_in, 'Logged in with mobile'));
      b.appendChild(t1);
      b.appendChild(h('p', { class: 'help', style: 'margin:-8px 2px 18px' },
        'Total Play Store downloads (including phones from before ' + since + ') are in ',
        h('a', { href: d.playConsoleUrl, target: '_blank', rel: 'noopener', text: 'Play Console → Statistics' }), '.'));

      b.appendChild(secHead('👥 Users'));
      var t2 = h('div', { class: 'tiles' });
      t2.appendChild(tile(d.users.readers, 'Registered readers', '+' + num(d.users.today) + ' today', function () { openUsers({ kind: 'all' }); }));
      t2.appendChild(tile(d.users.week, 'Joined, 7 days', null, function () { openUsers({ kind: 'all', sort: 'new' }); }));
      t2.appendChild(tile(d.users.month, 'Joined, 30 days', null, function () { openUsers({ kind: 'all', sort: 'new' }); }));
      t2.appendChild(tile(d.users.journalists, 'Citizen journalists', null, function () { openUsers({ kind: 'journalists', sort: 'points' }); }));
      t2.appendChild(tile(d.users.pending_requests, 'Journalist requests waiting', null, function () { switchTab('apps'); }));
      t2.appendChild(tile(d.users.staff, 'Staff & sub-admins', null, function () { openUsers({ kind: 'staff' }); }));
      if (d.users.suspended) t2.appendChild(tile(d.users.suspended, 'Blocked', null, function () { openUsers({ kind: 'suspended' }); }));
      b.appendChild(t2);

      b.appendChild(secHead('📰 News'));
      var t3 = h('div', { class: 'tiles' });
      t3.appendChild(tile(d.content.published, 'Stories published', '+' + num(d.content.published_today) + ' today'));
      t3.appendChild(tile(d.content.waiting, 'Waiting for review', null, function () { switchTab('review'); }));
      t3.appendChild(tile(d.content.by_journalists, 'From citizen journalists'));
      t3.appendChild(tile(d.content.views, 'Story views'));
      t3.appendChild(tile(d.content.reads.today, 'Stories read today'));
      t3.appendChild(tile(d.content.likes, 'Likes'));
      t3.appendChild(tile(d.content.shares, 'Shares'));
      t3.appendChild(tile(d.content.comments, 'Comments'));
      b.appendChild(t3);

      b.appendChild(secHead('📈 Last 30 days'));
      var ch = h('div', { class: 'charts' });
      ch.appendChild(barChart('New phones', d.series, 'installs'));
      ch.appendChild(barChart('Phones that opened the app', d.series, 'active'));
      ch.appendChild(barChart('New registered readers', d.series, 'new_users'));
      ch.appendChild(barChart('Stories published', d.series, 'published'));
      b.appendChild(ch);

      var two = h('div', { class: 'cols2' });
      two.appendChild(card('Readers by district', rankList(d.users.districts, function (r) { return r.name; }, function (r) { return r.n; },
        function (r) { openUsers({ districtId: r.id }); })));
      var right = h('div');
      right.appendChild(card('Language', rankList(d.users.languages.map(function (l) { return { name: l.l === 'en' ? 'English' : 'Telugu', n: l.n }; }),
        function (r) { return r.name; }, function (r) { return r.n; })));
      right.appendChild(card('App versions in use (30 days)', rankList(d.app.versions, function (r) { return r.v === 'older' ? 'Older (before version tracking)' : r.v; }, function (r) { return r.n; })));
      two.appendChild(right);
      b.appendChild(two);
      if (d.users.noPlace) b.appendChild(h('p', { class: 'help', text: num(d.users.noPlace) + ' registered readers have not chosen a place yet. Districts also count phones that have not logged in.' }));

      var three = h('div', { class: 'cols2', style: 'margin-top:4px' });
      var top = h('div');
      if (!d.topStories.length) top.appendChild(h('p', { class: 'help', text: 'No stories published in the last 7 days.' }));
      d.topStories.forEach(function (a) {
        top.appendChild(h('div', { class: 'mini' },
          h('a', { href: '/n/' + a.slug, target: '_blank', rel: 'noopener', style: 'color:var(--text);font-weight:700;text-decoration:none', text: a.headline || a.slug }),
          h('div', { class: 'meta', text: '👁 ' + num(a.views) + ' · 👍 ' + num(a.likes) + ' · ↗ ' + num(a.shares) + ' · 💬 ' + num(a.comments) + (a.places ? ' · ' + a.places : '') + (a.author ? ' · ' + a.author : '') })));
      });
      three.appendChild(card('Most read stories, last 7 days', top));
      three.appendChild(card('Top citizen journalists', rankList(d.topJournalists, function (r) { return (r.name || r.phone || '—') + ' · ' + (LEVEL[r.level] || ''); },
        function (r) { return r.approved_posts; }, function (r) { showUser(r.id); })));
      b.appendChild(three);
      fillDistricts(d.users.districts);
    }).catch(function (err) { $('dUpdated').textContent = ''; msg('dMsg', err.message); });
  }
  $('dRefresh').addEventListener('click', loadDash);

  // ---------- phone notifications key (Firebase) ----------
  function showPush(p) {
    $('pushState').textContent = p.configured
      ? '✔ On — Firebase project "' + p.project + '". ' + num(p.phones) + ' phones can get notifications (' + num(p.logged_in) + ' logged in).'
      : 'Off — upload the Firebase key file to turn on notifications (journalist approved / not approved).';
    show('pushForm', !p.configured); show('pushRemove', p.configured && p.where === 'saved');
  }
  function showSms(x) {
    $('smsState').textContent = x.on
      ? '✔ On — OTPs go by SMS (sender ' + x.sender + ').' + (x.balance ? ' Fast2SMS balance: ₹' + x.balance + '.' : '')
      : '⚠ Off — every number logs in with the testing code 1234. Anyone can log in as anyone. Add the Fast2SMS key to fix this.';
    $('smsState').style.color = x.on ? '' : 'var(--red)';
    show('smsForm', !x.on); show('smsRemove', x.on && x.where === 'saved');
  }
  function loadSms() { call('GET', '/admin/sms').then(showSms).catch(function (err) { $('smsState').textContent = err.message; }); }
  $('smsForm').addEventListener('submit', function (e) {
    e.preventDefault(); var k = $('smsKey').value.trim(); if (!k) return;
    msg('smsMsg', 'Checking with Fast2SMS…', true);
    call('PUT', '/admin/sms/key', { key: k }).then(function (x) { $('smsKey').value = ''; msg('smsMsg', '✔ Saved. Login OTPs now go by SMS.', true); showSms(x); })
      .catch(function (err) { msg('smsMsg', err.message); });
  });
  $('smsRemove').addEventListener('click', function () {
    if (!confirm('Remove the SMS key? Logins go back to the testing code 1234 (not safe).')) return;
    call('DELETE', '/admin/sms/key').then(function (x) { msg('smsMsg', 'Removed.', true); showSms(x); }).catch(function (err) { msg('smsMsg', err.message); });
  });
  function loadVer() { call('GET', '/app/version').then(function (v) { $('verLatest').value = v.latest || ''; $('verForce').checked = !!v.minimum && v.minimum >= v.latest; }).catch(function () {}); }
  $('verSave').addEventListener('click', function () {
    var n = parseInt($('verLatest').value, 10); if (!(n > 0)) return msg('verMsg', 'Type the version number, e.g. 58903');
    var force = $('verForce').checked;
    if (force && !confirm('Force update: readers on older versions cannot use the app until they update from the Play Store. Only do this after Google has approved version ' + n + '. Continue?')) return;
    call('PUT', '/admin/app-version', { latest: n, minimum: force ? n : 0 }).then(function (v) {
      msg('verMsg', '✔ Saved. Readers on versions older than ' + v.latest + (force ? ' must update before using the app.' : ' will be asked to update (they can choose Later).'), true); })
      .catch(function (e) { msg('verMsg', e.message); });
  });
  function loadPush() { loadSms(); loadVer(); call('GET', '/admin/push').then(showPush).catch(function (err) { $('pushState').textContent = err.message; }); }
  $('pushFile').addEventListener('change', function () {
    var f = this.files && this.files[0]; if (!f) return;
    msg('pushMsg', 'Checking with Google…', true);
    f.text().then(function (text) { return call('PUT', '/admin/push/key', { json: text }); })
      .then(function (p) { msg('pushMsg', '✔ Saved. Notifications are on.', true); showPush(p); })
      .catch(function (err) { msg('pushMsg', err.message); })
      .then(function () { $('pushFile').value = ''; });
  });
  $('pushRemove').addEventListener('click', function () {
    if (!confirm('Remove the Firebase key? Phone notifications will stop.')) return;
    call('DELETE', '/admin/push/key').then(function (p) { msg('pushMsg', 'Removed.', true); showPush(p); }).catch(function (err) { msg('pushMsg', err.message); });
  });

  // ================= Users (master admin) =================
  function fillDistricts(list) {
    var sel = $('uDistrict'), keep = state.uDistrictWanted || sel.value;
    sel.innerHTML = ''; sel.appendChild(h('option', { value: '', text: 'All districts' }));
    (list || []).forEach(function (dd) { sel.appendChild(h('option', { value: dd.id, text: dd.name + ' (' + dd.users + ')' })); });
    sel.value = keep || '';
  }
  function userQuery(all) {
    var p = ['kind=' + $('uKind').value, 'sort=' + $('uSort').value];
    if ($('uQ').value.trim()) p.push('q=' + encodeURIComponent($('uQ').value.trim()));
    if ($('uDistrict').value) p.push('districtId=' + $('uDistrict').value);
    if (all) p.push('all=1'); else p.push('page=' + (state.uPage || 1), 'limit=50');
    return '/admin/users?' + p.join('&');
  }
  function typeOf(u) {
    if (u.status === 'SUSPENDED') return h('span', { class: 'pill blocked', text: 'Blocked' });
    if (u.role !== 'READER') return h('span', { class: 'pill staff', text: ROLE[u.role] || u.role });
    if (u.contributor_level) return lvl(u.contributor_level);
    return h('span', { class: 'pill', text: 'Reader' });
  }
  function appText(u) { return u.platform ? (u.platform === 'web' ? 'Website' : u.platform === 'ios' ? 'iPhone' : 'Android') + (u.app_version ? ' ' + u.app_version : '') : '—'; }
  function loadUsers() {
    msg('uMsg', '');
    if (!state.dash) call('GET', '/admin/dashboard').then(function (d) { state.dash = d; fillDistricts(d.users.districts); }).catch(function () {});
    state.uDistrictWanted = '';
    var rows = $('uRows'); rows.innerHTML = '';
    rows.appendChild(h('tr', {}, h('td', { colspan: '11', class: 'help', text: 'Loading…' })));
    call('GET', userQuery(false)).then(function (r) {
      rows.innerHTML = '';
      $('uCount').textContent = num(r.total) + (r.total === 1 ? ' person' : ' people');
      if (!r.items.length) rows.appendChild(h('tr', {}, h('td', { colspan: '11', class: 'help', text: 'Nobody matches. Try another search or filter.' })));
      r.items.forEach(function (u) {
        rows.appendChild(h('tr', { onclick: function () { showUser(u.id); } },
          h('td', {}, h('div', { style: 'font-weight:700', text: u.name || '(no name yet)' }), h('div', { class: 'sub', text: u.language === 'en' ? 'English' : 'Telugu' })),
          h('td', {}, h('div', { text: u.phone ? u.phone.replace(/^\+91/, '') : (u.username || u.email || '—') }), u.phone && (u.username || u.email) ? h('div', { class: 'sub', text: u.username || u.email }) : null),
          h('td', {}, typeOf(u)),
          h('td', { text: u.places || '—' }),
          h('td', { text: day(u.created_at) }),
          h('td', { text: u.last_active ? ago(u.last_active) : '—' }),
          h('td', { class: 'num', text: num(u.reads) }),
          h('td', { class: 'num', text: num(u.likes) }),
          h('td', { class: 'num', text: num(u.comments) }),
          h('td', { class: 'num', text: num(u.stories) }),
          h('td', { class: 'sub', text: appText(u) })));
      });
      var pages = Math.max(1, Math.ceil(r.total / r.limit));
      $('uPage').textContent = 'Page ' + r.page + ' of ' + pages;
      $('uPrev').disabled = r.page <= 1; $('uNext').disabled = r.page >= pages;
    }).catch(function (err) { rows.innerHTML = ''; msg('uMsg', err.message); });
  }
  var uTimer = null;
  $('uQ').addEventListener('input', function () { clearTimeout(uTimer); uTimer = setTimeout(function () { state.uPage = 1; loadUsers(); }, 350); });
  ['uKind', 'uDistrict', 'uSort'].forEach(function (id) { $(id).addEventListener('change', function () { state.uPage = 1; loadUsers(); }); });
  $('uPrev').addEventListener('click', function () { state.uPage = Math.max(1, (state.uPage || 1) - 1); loadUsers(); });
  $('uNext').addEventListener('click', function () { state.uPage = (state.uPage || 1) + 1; loadUsers(); });
  $('uCsv').addEventListener('click', function () {
    var btn = $('uCsv'); btn.disabled = true; btn.textContent = 'Preparing…';
    call('GET', userQuery(true)).then(function (r) {
      var head = ['Name', 'Mobile', 'Email / login', 'Type', 'Level', 'Status', 'Language', 'Places', 'Joined', 'Last active', 'Reads', 'Likes', 'Bookmarks', 'Comments', 'Stories', 'Points', 'Approved stories', 'Days active', 'App'];
      var lines = [head].concat(r.items.map(function (u) {
        return [u.name, u.phone, u.username || u.email, u.role === 'READER' ? 'Reader' : (ROLE[u.role] || u.role), LEVEL[u.contributor_level] || '', u.status, u.language === 'en' ? 'English' : 'Telugu',
          u.places, u.created_at ? new Date(u.created_at).toLocaleString('en-IN') : '', u.last_active ? new Date(u.last_active).toLocaleString('en-IN') : '',
          u.reads, u.likes, u.bookmarks, u.comments, u.stories, u.points, u.approved_posts, u.days_active, appText(u)];
      })).map(function (row) { return row.map(function (v) { var t = v == null ? '' : String(v); if (/^[=+\-@]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; }).join(','); });
      var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      var a = h('a', { href: URL.createObjectURL(blob), download: 'mavy-news-users-' + new Date().toISOString().slice(0, 10) + '.csv' });
      document.body.appendChild(a); a.click(); a.remove();
    }).catch(function (err) { msg('uMsg', err.message); })
      .then(function () { btn.disabled = false; btn.textContent = '⬇ Download Excel'; });
  });

  function showUser(id) {
    var ov = h('div', { class: 'overlay', onclick: function (e) { if (e.target === ov) close(); } });
    var dr = h('div', { class: 'drawer' }, h('p', { class: 'help', text: 'Loading…' }));
    ov.appendChild(dr); document.body.appendChild(ov);
    function close() { ov.remove(); document.removeEventListener('keydown', esc); }
    function esc(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', esc);
    call('GET', '/admin/users/' + id).then(function (u) {
      dr.innerHTML = '';
      dr.appendChild(h('div', { class: 'row', style: 'margin-bottom:10px' },
        h('h2', { style: 'margin:0', text: u.name || '(no name yet)' }),
        h('button', { class: 'btn out small', style: 'flex:none', text: '✕ Close', onclick: close })));
      function kv(pairs) {
        var dl = h('dl', { class: 'kv' });
        pairs.forEach(function (p) { if (p[1] === null || p[1] === undefined || p[1] === '') return; dl.appendChild(h('dt', { text: p[0] })); var dd = h('dd'); dd.appendChild(typeof p[1] === 'string' || typeof p[1] === 'number' ? document.createTextNode(String(p[1])) : p[1]); dl.appendChild(dd); });
        return dl;
      }
      dr.appendChild(card('Profile', kv([
        ['Type', typeOf(u)], ['Mobile', u.phone ? tel(u.phone) : null], ['Login name', u.username || u.email], ['Language', u.language === 'en' ? 'English' : 'Telugu'],
        ['Joined', day(u.created_at)], ['Last active', u.last_active ? ago(u.last_active) : '—'],
        ['Places', u.placesList.length ? u.placesList.map(function (p) { return p.name + (p.district && p.type !== 'DISTRICT' ? ' (' + p.district + ')' : '') + (p.primary ? ' ★' : ''); }).join(', ') : 'Not chosen'],
        ['Sections', u.sections.length ? u.sections.join(', ') : 'All'],
        ['Notifications', (u.notify_breaking ? 'Breaking ✔' : 'Breaking ✖') + ' · ' + (u.notify_district ? 'District ✔' : 'District ✖')],
      ])));
      dr.appendChild(card('Activity', kv([
        ['Stories read', num(u.reads)], ['Likes', num(u.likes)], ['Saved stories', num(u.bookmarks)], ['Comments', num(u.comments)],
        ['Stories written', num(u.stories)], ['Points', u.contributor_level ? num(u.points) + ' · ' + num(u.approved_posts) + ' approved' : null],
        ['Days in the app', u.days_active ? num(u.days_active) + ' (counted from ' + day(u.app_first_seen) + ')' : null],
        ['App', appText(u)], ['Logins', num(u.logins) + (u.sessions.last_login ? ' · last ' + ago(u.sessions.last_login) : '') + (u.sessions.active ? ' · logged in now on ' + u.sessions.active + (u.sessions.active === 1 ? ' device' : ' devices') : '')],
      ])));
      if (u.application) dr.appendChild(card('Journalist request', kv([
        ['Status', u.application.status === 'PENDING' ? 'Waiting' : u.application.status === 'APPROVED' ? 'Approved' : 'Rejected'],
        ['Reporting from', u.application.place], ['Sent', day(u.application.created_at)], ['Note', u.application.note]])));
      function list(title, items, render) {
        if (!items.length) return;
        var box = h('div'); items.forEach(function (it) { box.appendChild(render(it)); }); dr.appendChild(card(title, box));
      }
      list('Stories written', u.stories, function (a) {
        return h('div', { class: 'mini' }, h('span', { class: 'badge ' + a.status, text: STATUS[a.status] || a.status }), a.headline || '',
          h('div', { class: 'meta', text: day(a.created_at) + (a.status === 'PUBLISHED' ? ' · 👁 ' + num(a.views) + ' · 👍 ' + num(a.likes) : '') }));
      });
      list('Recently read', u.recentReads, function (r) { return h('div', { class: 'mini' }, r.headline || r.slug, h('div', { class: 'meta', text: ago(r.read_at) })); });
      list('Recent comments', u.recentComments, function (c) { return h('div', { class: 'mini' }, '“' + c.body + '”', h('div', { class: 'meta', text: (c.headline || '') + ' · ' + ago(c.created_at) + (c.status === 'HIDDEN' ? ' · hidden' : '') })); });
      if (u.role === 'READER') {
        var blocked = u.status === 'SUSPENDED', bmsg = h('div', { id: 'udMsg' });
        dr.appendChild(h('div', { class: 'card' }, bmsg,
          h('button', { class: 'btn ' + (blocked ? '' : 'red'), style: 'width:100%', text: blocked ? '✔ Allow this person again' : '⛔ Block this person',
            onclick: function () {
              if (!blocked && !confirm('Block ' + (u.name || u.phone) + '? They are logged out at once and cannot log in, comment or post until you allow them again.')) return;
              call('PATCH', '/admin/users/' + u.id + '/status', { status: blocked ? 'ACTIVE' : 'SUSPENDED' })
                .then(function () { close(); if (state.tab === 'users') loadUsers(); showUser(u.id); })
                .catch(function (err) { msg('udMsg', err.message); });
            } })));
      }
    }).catch(function (err) { dr.innerHTML = ''; dr.appendChild(h('div', { class: 'msg err', text: err.message })); dr.appendChild(h('button', { class: 'btn out', text: 'Close', onclick: close })); });
  }
  // ================= Breaking alerts =================
  function alPlaces(first) {
    var go = state.states.length ? Promise.resolve(state.states) : call('GET', '/locations').then(function (s) { state.states = s; return s; });
    return go.then(function (s) {
      if (first) { fillSelect($('alState'), s); var ap = s.filter(function (x) { return /Andhra/.test(x.nameEn); })[0]; if (ap) $('alState').value = ap.id; }
      return call('GET', '/locations?parentId=' + $('alState').value);
    }).then(function (ds) {
      var sub = state.me && state.me.role === 'DISTRICT_EDITOR';
      fillSelect($('alDistrict'), ds.sort(function (a, b) { return a.nameEn.localeCompare(b.nameEn); }), sub ? '— Choose district —' : '— All districts (whole state) —');
      fillSelect($('alMandal'), [], '— All mandals —');
    });
  }
  $('alState').addEventListener('change', function () { alPlaces(false); });
  $('alDistrict').addEventListener('change', function () {
    if (!$('alDistrict').value) return fillSelect($('alMandal'), [], '— All mandals —');
    call('GET', '/locations?parentId=' + $('alDistrict').value).then(function (list) {
      fillSelect($('alMandal'), list.filter(function (x) { return x.type === 'MANDAL' || x.type === 'MUNICIPALITY'; }).sort(function (a, b) { return a.nameEn.localeCompare(b.nameEn); }), '— All mandals —');
    });
  });
  $('alBody').addEventListener('input', function () { $('alCount').textContent = this.value.length + ' / 240'; });
  $('alStory').addEventListener('change', function () {
    var o = this.options[this.selectedIndex];
    if (this.value && !$('alTitle').value.trim()) $('alTitle').value = '🔴 ' + o.textContent.slice(0, 110);
    if (this.value && !$('alBody').value.trim()) { $('alBody').value = o.getAttribute('data-summary') || ''; $('alCount').textContent = $('alBody').value.length + ' / 240'; }
  });
  function loadAlerts() {
    msg('alMsg', '');
    if (!$('alState').options.length) alPlaces(true).catch(function (e) { msg('alMsg', e.message); });
    call('GET', '/newsroom/articles?limit=30&statuses=PUBLISHED').then(function (r) {
      var sel = $('alStory'), keep = sel.value; sel.innerHTML = ''; sel.appendChild(h('option', { value: '', text: '— No story, just a message —' }));
      r.items.forEach(function (a) {
        var t = a.translations.filter(function (x) { return x.language === 'te'; })[0] || a.translations[0] || {};
        var o = h('option', { value: a.id, text: t.headline || a.slug }); o.setAttribute('data-summary', (t.summary || '').slice(0, 240)); sel.appendChild(o);
      });
      sel.value = keep;
    }).catch(function () {});
    var box = $('alList'); box.innerHTML = '';
    call('GET', '/admin/alerts').then(function (list) {
      if (!list.length) box.appendChild(h('p', { class: 'help', text: 'No alerts sent yet.' }));
      list.forEach(function (a) {
        box.appendChild(h('div', { class: 'mini' }, h('b', { text: a.title }), h('div', { text: a.body }),
          h('div', { class: 'meta', text: ago(a.created_at) + ' · ' + (a.place || 'Everyone') + ' · sent to ' + num(a.sent) + ' of ' + num(a.phones) + ' phones' + (a.by_name ? ' · by ' + a.by_name : '') })));
      });
    }).catch(function (e) { box.appendChild(h('div', { class: 'msg err', text: e.message })); });
  }
  $('alForm').addEventListener('submit', function (e) {
    e.preventDefault(); msg('alMsg', '');
    var place = $('alMandal').value || $('alDistrict').value;
    var where = $('alMandal').value ? $('alMandal').options[$('alMandal').selectedIndex].text
      : $('alDistrict').value ? $('alDistrict').options[$('alDistrict').selectedIndex].text + ' district' : 'EVERY reader in the app';
    var body = { title: $('alTitle').value.trim(), body: $('alBody').value.trim() };
    if ($('alStory').value) body.articleId = $('alStory').value;
    if (place) body.locationId = place;
    if (!confirm('Send this alert now to ' + where + '?\n\n' + body.title + '\n' + body.body)) return;
    var b = $('alGo'); b.disabled = true; b.textContent = 'Sending…';
    call('POST', '/admin/alerts', body).then(function (r) {
      msg('alMsg', '✔ Sent to ' + num(r.sent) + ' of ' + num(r.phones) + ' phones.', true);
      $('alTitle').value = ''; $('alBody').value = ''; $('alStory').value = ''; $('alCount').textContent = '0 / 240';
      loadAlerts();
    }).catch(function (err) { msg('alMsg', err.message); })
      .then(function () { b.disabled = false; b.textContent = '🔔 Send alert'; });
  });
  // ================= Ads =================
  var adPhoto = null;
  $('adFile').addEventListener('change', function () {
    var f = this.files && this.files[0]; if (!f) return;
    msg('adMsg', 'Uploading picture…', true);
    shrink(f).then(function (b) { var fd = new FormData(); fd.append('file', b, 'ad.jpg'); return upload('/newsroom/media', fd); })
      .then(function (r) { adPhoto = r.url; $('adPreview').src = r.url; show('adPreview', true); msg('adMsg', ''); })
      .catch(function (e) { msg('adMsg', e.message); });
  });
  function loadAds() {
    msg('adMsg', '');
    if (!$('adDistrict').options.length) {
      var go = state.states.length ? Promise.resolve(state.states) : call('GET', '/locations').then(function (s) { state.states = s; return s; });
      go.then(function (s) {
        var ap = s.filter(function (x) { return /Andhra/.test(x.nameEn); })[0];
        return call('GET', '/locations?parentId=' + ap.id);
      }).then(function (ds) { fillSelect($('adDistrict'), ds.sort(function (a, b) { return a.nameEn.localeCompare(b.nameEn); }), '— Everyone (all places) —'); }).catch(function () {});
    }
    var box = $('adList'); box.innerHTML = '';
    call('GET', '/admin/ads').then(function (list) {
      if (!list.length) box.appendChild(h('p', { class: 'help', text: 'No ads yet.' }));
      list.forEach(function (a) {
        var row = h('div', { class: 'mini', style: 'display:flex;gap:12px;align-items:flex-start' },
          h('img', { src: a.imageUrl, alt: '', style: 'width:72px;height:72px;object-fit:cover;border-radius:8px;flex:none' }),
          h('div', { style: 'flex:1;min-width:0' },
            h('b', { text: a.advertiser }), ' ', h('span', { class: 'pill' + (a.running ? '' : ' blocked'), text: a.running ? 'Running' : (a.active ? 'Not running (dates)' : 'Paused') }),
            h('div', { class: 'meta', text: (a.place || 'Everyone') + ' · ' + num(a.views) + ' views · ' + num(a.clicks) + ' taps' + (a.endsAt ? ' · until ' + day(a.endsAt) : '') }),
            a.linkUrl ? h('div', { class: 'meta', text: '↗ ' + a.linkUrl }) : null),
          h('div', { style: 'display:flex;flex-direction:column;gap:6px;flex:none' },
            h('button', { class: 'btn out small', type: 'button', text: a.active ? 'Pause' : 'Resume', onclick: function () {
              call('PATCH', '/admin/ads/' + a.id, { active: !a.active }).then(loadAds).catch(function (e) { msg('adMsg', e.message); }); } }),
            h('button', { class: 'btn out small', type: 'button', text: 'Delete', onclick: function () {
              if (confirm('Delete the ad "' + a.advertiser + '"?')) call('DELETE', '/admin/ads/' + a.id).then(loadAds).catch(function (e) { msg('adMsg', e.message); }); } })));
        box.appendChild(row);
      });
    }).catch(function (e) { box.appendChild(h('div', { class: 'msg err', text: e.message })); });
  }
  $('adForm').addEventListener('submit', function (e) {
    e.preventDefault(); msg('adMsg', '');
    if (!adPhoto) return msg('adMsg', 'Choose the ad picture first.');
    var body = { advertiser: $('adName').value.trim(), imageUrl: adPhoto, linkUrl: $('adLink').value.trim() || null, cta: $('adCta').value.trim() || null };
    if ($('adDistrict').value) body.locationId = $('adDistrict').value;
    if ($('adFrom').value) body.startsAt = new Date($('adFrom').value + 'T00:00:00+05:30').toISOString();
    if ($('adTo').value) body.endsAt = new Date($('adTo').value + 'T23:59:59+05:30').toISOString();
    var b = $('adGo'); b.disabled = true;
    call('POST', '/admin/ads', body).then(function () {
      msg('adMsg', '✔ Ad saved. It shows in the app within a few minutes.', true);
      $('adForm').reset(); adPhoto = null; show('adPreview', false); loadAds();
    }).catch(function (err) { msg('adMsg', err.message); }).then(function () { b.disabled = false; });
  });
})();
