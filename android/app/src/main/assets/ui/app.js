/* ابعتلي — shared UI logic (Windows/Electron + Android/WebView) */
(function () {
  'use strict';

  var isAndroid = !!window.EbaatliAndroid;
  var state = null;
  var lastIncomingKey = '';

  /* ---------------- bridge ---------------- */
  function call(name, args) {
    args = args || [];
    if (isAndroid) {
      try {
        var raw = window.EbaatliAndroid[name].apply(window.EbaatliAndroid, args);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        console.error('bridge error', name, e);
        return null;
      }
    }
    if (window.ebaatli && window.ebaatli[name]) return window.ebaatli[name].apply(null, args);
    return null;
  }

  window.__ebaatliEvent = function (json) {
    var ev;
    try { ev = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { return; }
    if (!ev) return;
    if (ev.type === 'state') { state = ev.state; render(); }
    else if (ev.type === 'toast') toast(ev.text);
  };

  /* ---------------- helpers ---------------- */
  function $(id) { return document.getElementById(id); }

  function fmtSize(b) {
    b = Number(b) || 0;
    if (b < 1024) return b + ' بايت';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' كيلو';
    if (b < 1024 * 1024 * 1024) return (b / 1048576).toFixed(1) + ' ميجا';
    return (b / 1073741824).toFixed(2) + ' جيجا';
  }
  function fmtSpeed(bps) {
    bps = Number(bps) || 0;
    if (bps <= 0) return '';
    if (bps < 1048576) return (bps / 1024).toFixed(0) + ' ك/ث';
    return (bps / 1048576).toFixed(1) + ' م/ث';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function iconFor(platform) {
    return platform === 'android' ? '📱' : platform === 'windows' ? '💻' : '🖥️';
  }

  var toastTimer = null;
  function toast(text) {
    var box = $('toasts');
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = text;
    box.appendChild(el);
    setTimeout(function () { el.remove(); }, 3200);
  }

  /* ---------------- render ---------------- */
  function render() {
    if (!state) return;
    var d = state.device || {};

    $('devName').textContent = d.name || 'ابعتلي';
    $('ipText').textContent = d.ip ? d.ip + ':' + d.port : 'مفيش شبكة';
    $('verText').textContent = 'ابعتلي ' + (state.version || '1.0.0') + ' · ' + (d.platform === 'android' ? 'أندرويد' : 'ويندوز');

    var netDot = $('netDot');
    netDot.className = 'dot ' + (d.ip ? 'on' : 'off');
    $('netText').textContent = d.ip ? 'متصل بالشبكة' : 'مش متصل بأي شبكة';

    // receive toggle
    var on = !!state.receiveEnabled;
    $('receiveToggle').checked = on;
    $('receiveCard').classList.toggle('off', !on);
    $('receiveHint').textContent = on ? 'جاهز لاستقبال أي حاجة' : 'الاستقبال متوقف';
    $('receiveDir').textContent = state.receiveDir || '—';
    $('settingsDir').textContent = state.receiveDir || '—';

    // devices
    var devices = state.devices || [];
    var dv = $('devices');
    dv.innerHTML = devices.map(function (dev) {
      return '<div class="device" data-device="' + esc(dev.id) + '">' +
        '<div class="dev-icon">' + iconFor(dev.platform) + '</div>' +
        '<div class="dev-info"><div class="dev-name">' + esc(dev.name) + '</div>' +
        '<div class="dev-meta">' + esc(dev.ip) + ' · ' + (dev.platform === 'android' ? 'موبايل' : 'كمبيوتر') + '</div></div>' +
        '<div class="dev-go">ابعت</div></div>';
    }).join('');
    $('devicesEmpty').hidden = devices.length > 0;

    // transfers
    var transfers = state.transfers || [];
    $('transfersSection').hidden = transfers.length === 0;
    $('transfers').innerHTML = transfers.map(function (t) {
      var pct = t.total > 0 ? Math.min(100, Math.round(t.done * 100 / t.total)) : 0;
      var cls = t.status === 'done' ? 'done' : (t.status === 'error' ? 'error' : '');
      var label = t.status === 'done' ? 'خلص' : (t.status === 'error' ? (t.error || 'وقف') : (pct + '%'));
      var dir = t.direction === 'in' ? 'جاي من' : 'رايح لـ';
      var meta = dir + ' ' + esc(t.peer || '') + ' · ' + fmtSize(t.done) + ' من ' + fmtSize(t.total);
      if (t.speed > 0 && t.status === 'active') meta += ' · ' + fmtSpeed(t.speed);
      return '<div class="transfer ' + cls + '">' +
        '<div class="transfer-top"><div><div class="transfer-title">' + esc(t.title || '') + '</div>' +
        '<div class="transfer-meta">' + meta + '</div></div><div class="transfer-title">' + esc(label) + '</div></div>' +
        '<div class="bar"><i style="width:' + pct + '%"></i></div></div>';
    }).join('');

    // received
    var received = state.received || [];
    $('receivedSection').hidden = received.length === 0;
    $('received').innerHTML = received.slice(0, 30).map(function (r, i) {
      return '<div class="received-item" data-received="' + i + '">' +
        '<div class="r-icon">📄</div>' +
        '<div class="r-info"><div class="r-name">' + esc(r.name) + '</div>' +
        '<div class="r-meta">' + fmtSize(r.size) + (r.when ? ' · ' + esc(r.when) : '') + '</div></div>' +
        '<div class="dev-go">افتح</div></div>';
    }).join('');

    renderIncoming();
  }

  function renderIncoming() {
    var inc = (state && state.incoming) || [];
    var modal = $('incomingModal');
    if (!inc.length) { modal.hidden = true; lastIncomingKey = ''; return; }
    var req = inc[0];
    var key = req.session;
    modal.hidden = false;
    if (key !== lastIncomingKey) {
      lastIncomingKey = key;
      $('incomingFrom').textContent = (req.from && req.from.name) || 'جهاز';
      $('incomingCount').textContent = (req.files || []).length;
      $('incomingFiles').innerHTML = (req.files || []).slice(0, 40).map(function (f) {
        return '<div class="incoming-file"><span>' + esc(f.name) + '</span><span>' + fmtSize(f.size) + '</span></div>';
      }).join('');
      var codeBox = $('codeBox');
      if (req.code) { codeBox.hidden = false; $('incomingCode').textContent = req.code; }
      else { codeBox.hidden = true; }
    }
  }

  /* ---------------- events ---------------- */
  function bind() {
    $('receiveToggle').addEventListener('change', function (e) {
      call('setReceive', [e.target.checked ? 'true' : 'false']);
    });

    $('devices').addEventListener('click', function (e) {
      var el = e.target.closest('[data-device]');
      if (!el) return;
      var id = el.getAttribute('data-device');
      var dev = (state.devices || []).filter(function (d) { return d.id === id; })[0];
      if (!dev) return;
      pickMenu(dev);
    });

    $('received').addEventListener('click', function (e) {
      var el = e.target.closest('[data-received]');
      if (!el) return;
      call('openItem', [el.getAttribute('data-received')]);
    });

    $('btnOpenFolder').addEventListener('click', function () { call('openFolder', []); });

    $('btnAccept').addEventListener('click', function () {
      var inc = (state.incoming || [])[0];
      if (inc) call('answer', [inc.session, 'true', '']);
      $('incomingModal').hidden = true;
    });
    $('btnDecline').addEventListener('click', function () {
      var inc = (state.incoming || [])[0];
      if (inc) call('answer', [inc.session, 'false', '']);
      $('incomingModal').hidden = true;
    });

    $('btnSettings').addEventListener('click', function () {
      $('nameInput').value = (state.device && state.device.name) || '';
      $('pinToggle').checked = !!state.pinEnabled;
      $('settingsModal').hidden = false;
    });
    $('btnSaveSettings').addEventListener('click', function () {
      var name = ($('nameInput').value || '').trim();
      if (name) call('setName', [name]);
      call('setPin', [$('pinToggle').checked ? 'true' : 'false']);
      $('settingsModal').hidden = true;
      toast('اتحفظ');
    });

    $('btnManual').addEventListener('click', function () { $('manualModal').hidden = false; });
    $('btnManualClose').addEventListener('click', function () { $('manualModal').hidden = true; });
    $('btnManualAdd').addEventListener('click', function () {
      var ip = ($('manualIp').value || '').trim();
      if (!ip) return;
      call('addDevice', [ip]);
      $('manualModal').hidden = true;
      toast('بندوّر على ' + ip);
    });

    document.querySelectorAll('.modal-wrap').forEach(function (w) {
      w.addEventListener('click', function (e) {
        if (e.target === w && w.id !== 'incomingModal') w.hidden = true;
      });
    });
  }

  function pickMenu(dev) {
    var wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = '<div class="modal">' +
      '<h2>ابعت لـ ' + esc(dev.name) + '</h2>' +
      '<p class="modal-sub">اختار إيه اللي عايز تبعته</p>' +
      '<div class="modal-actions" style="flex-direction:column">' +
      '<button class="primary-btn" id="pmFiles">ملفات</button>' +
      '<button class="ghost-btn" id="pmFolder">مجلد كامل</button>' +
      '<button class="ghost-btn" id="pmCancel">إلغاء</button></div></div>';
    document.body.appendChild(wrap);
    function close() { wrap.remove(); }
    wrap.querySelector('#pmFiles').onclick = function () { close(); call('pickAndSend', [dev.id]); };
    wrap.querySelector('#pmFolder').onclick = function () { close(); call('pickFolderAndSend', [dev.id]); };
    wrap.querySelector('#pmCancel').onclick = close;
    wrap.onclick = function (e) { if (e.target === wrap) close(); };
  }

  /* ---------------- boot ---------------- */
  bind();
  var initial = call('getState', []);
  if (initial) { state = initial; render(); }
  else { $('netText').textContent = 'بنشغّل البرنامج…'; }
  setInterval(function () {
    // safety refresh in case an event was missed
    if (!state) { var s = call('getState', []); if (s) { state = s; render(); } }
  }, 4000);
})();
