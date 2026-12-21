'use strict';
/* ابعتلي — Electron main process (Windows) */

const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const { Receiver } = require('./src/server');
const { Discovery, primaryAddress } = require('./src/discovery');
const senderLib = require('./src/sender');
const { TCP_PORT } = require('./src/protocol');

const VERSION = '1.0.0';
const SELFTEST = process.argv.includes('--selftest');

let win = null;
let receiver = null;
let discovery = null;
let tray = null;

const paths = {};
let settings = { name: '', pin: '', receiveEnabled: true, deviceId: '' };
let received = [];
const transfers = new Map(); // id -> transfer
const incoming = new Map();  // session -> request
let pushTimer = null;

/* ---------------- storage ---------------- */
function initPaths() {
  const dir = app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true });
  paths.dir = dir;
  paths.settings = path.join(dir, 'settings.json');
  paths.received = path.join(dir, 'received.json');
  paths.downloads = path.join(app.getPath('downloads'), 'Ebaatli');
  fs.mkdirSync(paths.downloads, { recursive: true });
}

function loadJson(p, def) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return def; }
}
function saveJson(p, obj) {
  try { fs.writeFileSync(p, JSON.stringify(obj, null, 2)); } catch (e) {}
}

function defaultName() {
  const host = os.hostname().replace(/\.local$/i, '');
  return host ? 'لابتوب ' + host : 'لابتوب';
}

function loadSettings() {
  const s = loadJson(paths.settings, {});
  settings = Object.assign({ name: '', pin: '', receiveEnabled: true, deviceId: '' }, s);
  if (!settings.deviceId) settings.deviceId = 'win-' + Math.random().toString(36).slice(2, 10);
  if (!settings.name) settings.name = defaultName();
  saveJson(paths.settings, settings);
  received = loadJson(paths.received, []);
  if (!Array.isArray(received)) received = [];
}

/* ---------------- state ---------------- */
function buildState() {
  const list = transfers.size ? Array.from(transfers.values()) : [];
  return {
    version: VERSION,
    device: {
      id: settings.deviceId,
      name: settings.name,
      platform: 'windows',
      ip: primaryAddress(),
      port: receiver ? receiver.port : TCP_PORT
    },
    receiveEnabled: !!settings.receiveEnabled,
    pinEnabled: !!settings.pin,
    receiveDir: paths.downloads,
    devices: discovery ? discovery.list() : [],
    incoming: Array.from(incoming.values()),
    transfers: list.sort((a, b) => b.startedAt - a.startedAt).slice(0, 12),
    received: received.slice(0, 60)
  };
}

function push() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    if (win && !win.isDestroyed()) win.webContents.send('ebaatli:event', { type: 'state', state: buildState() });
  }, 180);
}

function toast(text) {
  if (win && !win.isDestroyed()) win.webContents.send('ebaatli:event', { type: 'toast', text });
}

/* ---------------- receiver ---------------- */
async function startReceiver() {
  if (receiver) return;
  let port = TCP_PORT;
  for (let i = 0; i < 12; i++) {
    try {
      const r = new Receiver({
        port: port + i,
        saveDir: paths.downloads,
        device: { id: settings.deviceId, name: settings.name, platform: 'windows' },
        pin: settings.pin
      });
      r.on('request', (session) => {
        incoming.set(session.id, {
          session: session.id,
          from: session.from,
          files: session.files.map((f) => ({ name: f.rel, size: f.size })),
          total: session.total,
          code: session.code,
          at: Date.now()
        });
        transfers.set(session.id, {
          id: session.id, direction: 'in', peer: session.from.name, title: 'استقبال ' + session.files.length + ' ملف',
          total: session.total, done: 0, status: 'waiting', speed: 0, startedAt: Date.now()
        });
        if (win && !win.isDestroyed()) { win.show(); win.focus(); }
        push();
      });
      r.on('session', (session) => {
        const t = transfers.get(session.id);
        if (t) {
          if (session.status === 'accepted') t.status = 'active';
          if (session.status === 'declined') { t.status = 'error'; t.error = 'مرفوض'; incoming.delete(session.id); }
          if (session.status === 'canceled') { t.status = 'error'; t.error = 'ملغي'; incoming.delete(session.id); }
          if (session.status === 'done') { t.status = 'done'; t.done = t.total; incoming.delete(session.id); }
        }
        push();
      });
      r.on('done', (session) => {
        const t = transfers.get(session.id);
        if (t) { t.status = 'done'; t.done = t.total; }
        for (const f of session.files) {
          received.unshift({
            name: f.rel, size: f.size, path: f.path,
            when: new Date().toLocaleString('ar-EG', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })
          });
        }
        received = received.slice(0, 300);
        saveJson(paths.received, received);
        toast('وصل ' + session.files.length + ' ملف في مجلد Ebaatli');
        push();
      });
      r.on('error', (e) => console.error('receiver', e));
      await r.start();
      receiver = r;
      break;
    } catch (e) {
      if (i === 11) console.error('could not bind receiver', e);
    }
  }
  if (receiver) {
    receiver.pin = settings.pin;
    startDiscovery();
  }
}

function startDiscovery() {
  if (discovery || !receiver) return;
  discovery = new Discovery({
    device: { id: settings.deviceId, name: settings.name, platform: 'windows', port: receiver.port }
  });
  discovery.on('change', push);
  discovery.on('error', (e) => console.error('discovery', e));
  discovery.start();
  setInterval(() => {
    if (!discovery || !receiver) return;
    if (discovery.device.name !== settings.name || discovery.device.port !== receiver.port) {
      discovery.device.name = settings.name;
      discovery.device.port = receiver.port;
    }
  }, 5000);
  // progress ticker for incoming transfers
  setInterval(() => {
    if (!receiver) return;
    let dirty = false;
    for (const s of receiver.sessions.values()) {
      if (s.status !== 'accepted') continue;
      const t = transfers.get(s.id);
      if (!t) continue;
      const done = s.files.reduce((a, f) => a + (f.written || 0), 0);
      if (done !== t.done) {
        const dt = Date.now() - (t.tick || t.startedAt);
        if (dt > 300) { t.speed = Math.round((done - t.done) * 1000 / dt); t.tick = Date.now(); }
        t.done = done;
        dirty = true;
      }
    }
    if (dirty) push();
  }, 400);
}

/* ---------------- sending ---------------- */
async function sendToDevice(deviceId, mode) {
  const dev = discovery ? discovery.list().find((d) => d.id === deviceId) : null;
  if (!dev) return { ok: false, error: 'no_device' };

  let files = [];
  if (mode === 'folder') {
    const r = await dialog.showOpenDialog(win, {
      title: 'اختار مجلد تبعته',
      properties: ['openDirectory']
    });
    if (r.canceled || !r.filePaths.length) return { ok: false, error: 'canceled' };
    files = senderLib.walkFolder(r.filePaths[0]);
    if (!files.length) return { ok: false, error: 'empty_folder' };
  } else {
    const r = await dialog.showOpenDialog(win, {
      title: 'اختار الملفات اللي تبعتها',
      properties: ['openFile', 'multiSelections']
    });
    if (r.canceled || !r.filePaths.length) return { ok: false, error: 'canceled' };
    files = r.filePaths.map((p) => {
      let size = 0;
      try { size = fs.statSync(p).size; } catch (e) {}
      return { abs: p, name: path.basename(p), rel: path.basename(p), size };
    });
  }

  const id = 'out-' + Date.now().toString(36);
  const transfer = {
    id, direction: 'out', peer: dev.name,
    title: files.length > 1 ? ('إرسال ' + files.length + ' ملف') : ('إرسال ' + files[0].name),
    total: files.reduce((a, f) => a + f.size, 0), done: 0, status: 'active', speed: 0, startedAt: Date.now()
  };
  transfers.set(id, transfer);
  push();

  (async () => {
    try {
      await senderLib.sendFiles({
        ip: dev.ip,
        port: dev.port,
        device: { id: settings.deviceId, name: settings.name, platform: 'windows' },
        files,
        onProgress: (p) => {
          transfer.done = p.done;
          transfer.total = p.total || transfer.total;
          transfer.speed = p.speed || 0;
          push();
        }
      });
      transfer.status = 'done';
      transfer.done = transfer.total;
      transfer.speed = 0;
      toast('اتبعت لـ ' + dev.name);
    } catch (e) {
      transfer.status = 'error';
      transfer.error = e.message === 'declined' ? 'الجهاز التاني رفض'
        : e.message === 'wrong_code' ? 'كود غلط'
        : e.message === 'unreachable' ? 'الجهاز مش موجود'
        : e.message === 'timeout' ? 'مفيش رد'
        : (e.message || 'خطأ');
      toast('ما اتبعتش: ' + transfer.error);
    }
    push();
  })();

  return { ok: true, id };
}

/* ---------------- window ---------------- */
function createWindow() {
  win = new BrowserWindow({
    width: 480,
    height: 820,
    minWidth: 380,
    minHeight: 560,
    show: false,
    backgroundColor: '#eef1f9',
    title: 'ابعتلي',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.once('ready-to-show', () => { if (!SELFTEST) win.show(); });
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

/* ---------------- ipc ---------------- */
function wireIpc() {
  ipcMain.handle('ebaatli:getState', () => buildState());

  ipcMain.handle('ebaatli:setReceive', (e, on) => {
    settings.receiveEnabled = !!on;
    saveJson(paths.settings, settings);
    if (settings.receiveEnabled) startReceiver();
    else if (receiver) { receiver.stop().then(() => { receiver = null; push(); }); }
    push();
    return buildState();
  });

  ipcMain.handle('ebaatli:setName', (e, name) => {
    const n = String(name || '').trim().slice(0, 40);
    if (n) { settings.name = n; saveJson(paths.settings, settings); }
    push();
    return buildState();
  });

  ipcMain.handle('ebaatli:setPin', (e, on) => {
    settings.pin = on ? String(Math.floor(1000 + Math.random() * 9000)) : '';
    saveJson(paths.settings, settings);
    if (receiver) receiver.setPin(settings.pin);
    push();
    return buildState();
  });

  ipcMain.handle('ebaatli:pickAndSend', (e, deviceId) => sendToDevice(deviceId, 'files'));
  ipcMain.handle('ebaatli:pickFolderAndSend', (e, deviceId) => sendToDevice(deviceId, 'folder'));

  ipcMain.handle('ebaatli:answer', (e, sessionId, accept) => {
    if (receiver) receiver.answer(sessionId, accept === true || accept === 'true');
    incoming.delete(sessionId);
    push();
    return true;
  });

  ipcMain.handle('ebaatli:cancel', (e, id) => {
    if (receiver) receiver.cancel(id);
    push();
    return true;
  });

  ipcMain.handle('ebaatli:openItem', (e, idx) => {
    const item = received[Number(idx)];
    if (!item) return false;
    if (item.path && fs.existsSync(item.path)) { shell.openPath(item.path); return true; }
    toast('الملف مش موجود');
    return false;
  });

  ipcMain.handle('ebaatli:openFolder', () => { shell.openPath(paths.downloads); return true; });

  ipcMain.handle('ebaatli:addDevice', async (e, ip) => {
    const clean = String(ip || '').trim().replace(/^https?:\/\//, '').replace(/:\d+$/, '');
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) return false;
    try {
      const inf = await senderLib.info(clean, TCP_PORT);
      if (discovery) {
        discovery.addManual(clean, inf.port || TCP_PORT);
        discovery.updateManualName(clean, inf.name, inf.platform);
      }
      return true;
    } catch (err) {
      toast('مفيش جهاز على ' + clean);
      return false;
    }
  });
}

/* ---------------- selftest (real transfer, no UI clicks) ---------------- */
async function runSelftest() {
  const outDir = process.env.EBAATLI_SELFTEST_DIR || path.join(os.tmpdir(), 'ebaatli-selftest');
  fs.mkdirSync(outDir, { recursive: true });
  const report = { version: VERSION, steps: [] };
  const step = (name, ok, detail) => { report.steps.push({ name, ok: !!ok, detail: String(detail || '') }); console.log((ok ? 'PASS ' : 'FAIL ') + name + ' - ' + detail); };

  // isolated ports for the test
  const testPort = 53410;
  const recvDir = path.join(outDir, 'received');
  fs.rmSync(recvDir, { recursive: true, force: true });
  fs.mkdirSync(recvDir, { recursive: true });

  const rec = new Receiver({
    port: testPort,
    saveDir: recvDir,
    device: { id: 'test-receiver', name: 'جهاز الاختبار', platform: 'windows' },
    autoAnswer: (s) => !String(s.files[0].name).startsWith('رفض')
  });
  await rec.start();
  step('server listening', true, 'port ' + testPort);

  // 1) real 24 MB file
  const big = path.join(outDir, 'test-big.bin');
  const buf = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(big, 'w');
  for (let i = 0; i < 24; i++) {
    for (let j = 0; j < buf.length; j += 4) buf.writeUInt32LE((i * 7919 + j) >>> 0, j);
    fs.writeSync(fd, buf);
  }
  fs.closeSync(fd);
  const crypto = require('crypto');
  const hashOf = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const wantHash = hashOf(big);

  // screenshot during transfer
  let shotTaken = false;
  const t0 = Date.now();
  const res1 = await senderLib.sendFiles({
    ip: '127.0.0.1', port: testPort,
    device: { id: 'test-sender', name: 'فون الاختبار', platform: 'android' },
    files: [{ abs: big, name: 'test-big.bin', rel: 'test-big.bin', size: fs.statSync(big).size }],
    onProgress: async (p) => {
      if (!shotTaken && p.done > p.total * 0.3 && win && !win.isDestroyed()) {
        shotTaken = true;
        try { await captureShot(path.join(outDir, 'windows-sending.png')); } catch (e) {}
      }
    }
  });
  const dt = Date.now() - t0;
  const got = path.join(recvDir, 'test-big.bin');
  step('big file arrived', fs.existsSync(got), got);
  step('sha256 identical', fs.existsSync(got) && hashOf(got) === wantHash, wantHash.slice(0, 16) + '…');
  step('transfer speed', true, (24 / (dt / 1000)).toFixed(1) + ' MB/s over loopback');

  // 2) several files + a folder tree in one go
  const multiDir = path.join(outDir, 'multi');
  fs.mkdirSync(path.join(multiDir, 'مجلد', 'جوه'), { recursive: true });
  fs.writeFileSync(path.join(multiDir, 'a.txt'), 'مرحبا من ابعتلي');
  fs.writeFileSync(path.join(multiDir, 'مجلد', 'b.txt'), 'b'.repeat(5000));
  fs.writeFileSync(path.join(multiDir, 'مجلد', 'جوه', 'c.bin'), Buffer.alloc(300000, 7));
  const tree = senderLib.walkFolder(multiDir);
  await senderLib.sendFiles({
    ip: '127.0.0.1', port: testPort,
    device: { id: 'test-sender', name: 'فون الاختبار', platform: 'android' },
    files: tree
  });
  const allThere = tree.every((f) => fs.existsSync(path.join(recvDir, f.rel)));
  step('folder tree preserved', allThere, tree.map((f) => f.rel).join(', '));
  step('arabic file names kept', fs.existsSync(path.join(recvDir, 'multi', 'مجلد', 'b.txt')), 'multi/مجلد/b.txt');

  // 3) decline is honoured
  let declined = false;
  try {
    await senderLib.sendFiles({
      ip: '127.0.0.1', port: testPort,
      device: { id: 'test-sender', name: 'فون الاختبار', platform: 'android' },
      files: [{ abs: path.join(multiDir, 'a.txt'), name: 'رفض.txt', rel: 'رفض.txt', size: 21 }]
    });
  } catch (e) { declined = e.message === 'declined'; }
  step('receiver can refuse', declined, 'sender got "declined"');

  // 4) PIN gate
  rec.setPin('4321');
  let wrongCode = false;
  try {
    await senderLib.sendFiles({
      ip: '127.0.0.1', port: testPort, code: '0000',
      device: { id: 's', name: 's', platform: 'android' },
      files: [{ abs: path.join(multiDir, 'a.txt'), name: 'pin.txt', rel: 'pin.txt', size: 21 }]
    });
  } catch (e) { wrongCode = e.message === 'wrong_code'; }
  step('wrong PIN rejected', wrongCode, 'server answered wrong_code');
  rec.setPin('');
  await senderLib.sendFiles({
    ip: '127.0.0.1', port: testPort, code: '',
    device: { id: 's', name: 's', platform: 'android' },
    files: [{ abs: path.join(multiDir, 'a.txt'), name: 'nocode.txt', rel: 'nocode.txt', size: 21 }]
  });
  step('no PIN when disabled', fs.existsSync(path.join(recvDir, 'nocode.txt')), 'sent without code');

  // 5) resume: upload half, break the socket, resume from the receiver's offset
  const resumeFile = path.join(outDir, 'resume.bin');
  fs.writeFileSync(resumeFile, crypto.randomBytes(3 * 1024 * 1024));
  const resumeSize = fs.statSync(resumeFile).size;
  const halfPayload = JSON.stringify({
    from: { id: 'r', name: 'r', platform: 'android' }, code: '',
    files: [{ name: 'resume.bin', rel: 'resume.bin', size: resumeSize }]
  });
  const r1 = await senderLib.request({
    host: '127.0.0.1', port: testPort, path: '/api/request', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(halfPayload) }
  }, halfPayload);
  const rs = r1.body.session;
  await senderLib.request({ host: '127.0.0.1', port: testPort, path: '/api/request/' + rs, method: 'GET' });
  rec.answer(rs, true);
  // push the first 1.5 MB then drop the connection
  await new Promise((resolve) => {
    const http = require('http');
    const req = http.request({
      host: '127.0.0.1', port: testPort, path: '/api/upload/' + rs + '/0', method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': resumeSize, 'X-Offset': '0' }
    }, () => {});
    req.on('error', () => resolve());
    req.write(fs.readFileSync(resumeFile).subarray(0, 1536 * 1024), () => {
      setTimeout(() => { req.destroy(); resolve(); }, 300);
    });
  });
  const st = await senderLib.request({ host: '127.0.0.1', port: testPort, path: '/api/request/' + rs, method: 'GET' });
  const resumeOffset = st.body.offsets[0];
  step('partial data kept for resume', resumeOffset > 0, resumeOffset + ' bytes on disk');
  await senderLib.sendFiles({
    ip: '127.0.0.1', port: testPort,
    device: { id: 'r', name: 'r', platform: 'android' },
    files: [{ abs: resumeFile, name: 'resume.bin', rel: 'resume.bin', size: resumeSize }]
  });
  const resumeGot = path.join(recvDir, 'resume.bin');
  step('resume completed file', fs.existsSync(resumeGot) && fs.statSync(resumeGot).size === resumeSize,
    fs.existsSync(resumeGot) ? fs.statSync(resumeGot).size + ' bytes' : 'missing');

  await rec.stop();
  report.ok = report.steps.every((s) => s.ok);
  fs.writeFileSync(path.join(outDir, 'selftest-report.json'), JSON.stringify(report, null, 2));
  return report.ok;
}

async function captureShot(file) {
  if (!win || win.isDestroyed()) return;
  const img = await win.webContents.capturePage();
  fs.writeFileSync(file, img.toPNG());
}

/* ---------------- boot ---------------- */
app.disableHardwareAcceleration && process.env.EBAATLI_SOFTWARE_GL ? app.disableHardwareAcceleration() : null;

app.whenReady().then(async () => {
  initPaths();
  loadSettings();
  wireIpc();
  createWindow();
  await startReceiver();

  if (SELFTEST) {
    win.webContents.once('did-finish-load', async () => {
      try {
        const ok = await runSelftest();
        setTimeout(() => app.exit(ok ? 0 : 1), 500);
      } catch (e) {
        console.error('selftest crashed', e);
        fs.writeFileSync(path.join(process.env.EBAATLI_SELFTEST_DIR || os.tmpdir(), 'selftest-error.txt'), String(e && e.stack || e));
        app.exit(1);
      }
    });
  }

  app.on('activate', () => { if (!win) createWindow(); });
});

app.on('window-all-closed', () => {
  if (SELFTEST) return;
  if (receiver) receiver.stop();
  if (discovery) discovery.stop();
  app.quit();
});
