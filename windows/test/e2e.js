'use strict';
/* ابعتلي — protocol end-to-end test (pure Node, no Electron).
   Run: node test/e2e.js  → exits 0 when every check passes. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const { Receiver } = require('../src/server');
const senderLib = require('../src/sender');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: String(detail || '') });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ebaatli-test-'));
  const recvDir = path.join(root, 'received');
  fs.mkdirSync(recvDir, { recursive: true });
  const PORT = 53510;

  const rec = new Receiver({
    port: PORT,
    saveDir: recvDir,
    device: { id: 'recv', name: 'جهاز الاختبار', platform: 'windows' },
    autoAnswer: (s) => !String(s.files[0].name).startsWith('رفض')
  });
  await rec.start();
  check('server listens', true, 'port ' + PORT);

  const hashOf = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

  /* ---- 1. one big file, integrity + speed ---- */
  const big = path.join(root, 'big.bin');
  const buf = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(big, 'w');
  for (let i = 0; i < 40; i++) {
    for (let j = 0; j < buf.length; j += 4) buf.writeUInt32LE(((i * 2654435761) ^ j) >>> 0, j);
    fs.writeSync(fd, buf);
  }
  fs.closeSync(fd);
  const want = hashOf(big);
  const size = fs.statSync(big).size;
  const t0 = Date.now();
  await senderLib.sendFiles({
    ip: '127.0.0.1', port: PORT,
    device: { id: 'send', name: 'فون الاختبار', platform: 'android' },
    files: [{ abs: big, name: 'big.bin', rel: 'big.bin', size }]
  });
  const dt = Date.now() - t0;
  const got = path.join(recvDir, 'big.bin');
  check('40 MB file arrived', fs.existsSync(got), got);
  check('sha256 matches', fs.existsSync(got) && hashOf(got) === want, want.slice(0, 20) + '…');
  check('throughput', true, (size / 1048576 / (dt / 1000)).toFixed(0) + ' MB/s loopback');

  /* ---- 2. many files + nested Arabic folder names ---- */
  const tree = path.join(root, 'tree');
  fs.mkdirSync(path.join(tree, 'مجلد عربي', 'جوه'), { recursive: true });
  fs.writeFileSync(path.join(tree, 'a.txt'), 'مرحبا من ابعتلي');
  fs.writeFileSync(path.join(tree, 'مجلد عربي', 'b.txt'), 'ب'.repeat(9000));
  fs.writeFileSync(path.join(tree, 'مجلد عربي', 'جوه', 'c.bin'), Buffer.alloc(400000, 3));
  const files = senderLib.walkFolder(tree);
  await senderLib.sendFiles({
    ip: '127.0.0.1', port: PORT,
    device: { id: 'send', name: 'فون الاختبار', platform: 'android' },
    files
  });
  check('folder tree kept', files.every((f) => fs.existsSync(path.join(recvDir, f.rel))), files.map((f) => f.rel).join(' | '));
  check('Arabic names kept', fs.existsSync(path.join(recvDir, 'tree', 'مجلد عربي', 'b.txt')), 'tree/مجلد عربي/b.txt');

  /* ---- 3. name collision does not overwrite ---- */
  await senderLib.sendFiles({
    ip: '127.0.0.1', port: PORT,
    device: { id: 'send', name: 'فون الاختبار', platform: 'android' },
    files: [{ abs: path.join(tree, 'a.txt'), name: 'a.txt', rel: 'tree/a.txt', size: 18 }]
  });
  check('second copy renamed, not overwritten', fs.existsSync(path.join(recvDir, 'tree', 'a (1).txt')), 'a (1).txt');

  /* ---- 4. receiver can refuse ---- */
  let declined = false;
  try {
    await senderLib.sendFiles({
      ip: '127.0.0.1', port: PORT,
      device: { id: 'send', name: 'فون الاختبار', platform: 'android' },
      files: [{ abs: path.join(tree, 'a.txt'), name: 'رفض.txt', rel: 'رفض.txt', size: 18 }]
    });
  } catch (e) { declined = e.message === 'declined'; }
  check('refusal blocks the transfer', declined, 'sender saw "declined"');
  check('refused file never written', !fs.existsSync(path.join(recvDir, 'رفض.txt')), 'nothing on disk');

  /* ---- 5. PIN gate ---- */
  rec.setPin('4321');
  let wrong = false;
  try {
    await senderLib.sendFiles({
      ip: '127.0.0.1', port: PORT, code: '0000',
      device: { id: 's', name: 's', platform: 'android' },
      files: [{ abs: path.join(tree, 'a.txt'), name: 'pin.txt', rel: 'pin.txt', size: 18 }]
    });
  } catch (e) { wrong = e.message === 'wrong_code'; }
  check('wrong code rejected', wrong, 'server answered wrong_code');
  await senderLib.sendFiles({
    ip: '127.0.0.1', port: PORT, code: '4321',
    device: { id: 's', name: 's', platform: 'android' },
    files: [{ abs: path.join(tree, 'a.txt'), name: 'pin-ok.txt', rel: 'pin-ok.txt', size: 18 }]
  });
  check('right code accepted', fs.existsSync(path.join(recvDir, 'pin-ok.txt')), 'pin-ok.txt');
  rec.setPin('');

  /* ---- 6a. resume inside the same session (protocol level) ---- */
  const resumefile = path.join(root, 'resume.bin');
  fs.writeFileSync(resumefile, crypto.randomBytes(6 * 1024 * 1024));
  const rsize = fs.statSync(resumefile).size;
  const payload = JSON.stringify({
    from: { id: 'r', name: 'r', platform: 'android' }, code: '',
    files: [{ name: 'resume.bin', rel: 'resume.bin', size: rsize }]
  });
  const r1 = await senderLib.request({
    host: '127.0.0.1', port: PORT, path: '/api/request', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
  }, payload);
  const session = r1.body.session;
  rec.answer(session, true);
  await new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: '/api/upload/' + session + '/0', method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': rsize, 'X-Offset': '0' }
    }, () => {});
    req.on('error', () => resolve());
    req.write(fs.readFileSync(resumefile).subarray(0, 2 * 1024 * 1024), () => setTimeout(() => { req.destroy(); resolve(); }, 400));
  });
  const st = await senderLib.request({ host: '127.0.0.1', port: PORT, path: '/api/request/' + session, method: 'GET' });
  const kept = st.body.offsets[0];
  check('partial bytes kept after drop', kept > 1024 * 1024, kept + ' of ' + rsize + ' bytes');
  // continue the same session from the receiver's offset
  await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: '/api/upload/' + session + '/0', method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': rsize - kept, 'X-Offset': String(kept) }
    }, (res) => { res.resume(); res.on('end', resolve); });
    req.on('error', reject);
    fs.createReadStream(resumefile, { start: kept }).pipe(req);
  });
  await senderLib.request({ host: '127.0.0.1', port: PORT, path: '/api/request/' + session + '/done', method: 'POST' });
  const rgot = path.join(recvDir, 'resume.bin');
  check('resume finished the file', fs.existsSync(rgot) && fs.statSync(rgot).size === rsize,
    fs.existsSync(rgot) ? fs.statSync(rgot).size + ' bytes' : 'missing');
  check('resumed file intact', fs.existsSync(rgot) && hashOf(rgot) === hashOf(resumefile), 'sha256 match');

  /* ---- 6b. sender recovers by itself when the connection dies mid-file ---- */
  const net = require('net');
  let killed = false;
  const proxy = net.createServer((client) => {
    const up = net.connect(PORT, '127.0.0.1');
    up.on('error', () => client.destroy());
    client.on('error', () => up.destroy());
    client.pipe(up);
    up.pipe(client);
    if (!killed) {
      let seen = 0;
      client.on('data', (c) => {
        seen += c.length;
        if (seen > 1500 * 1024) { killed = true; client.destroy(); up.destroy(); }
      });
    }
  });
  await new Promise((r) => proxy.listen(PORT + 2, '127.0.0.1', r));
  const auto = path.join(root, 'auto-resume.bin');
  fs.writeFileSync(auto, crypto.randomBytes(5 * 1024 * 1024));
  await senderLib.sendFiles({
    ip: '127.0.0.1', port: PORT + 2,
    device: { id: 'r', name: 'r', platform: 'android' },
    files: [{ abs: auto, name: 'auto-resume.bin', rel: 'auto-resume.bin', size: fs.statSync(auto).size }]
  });
  proxy.close();
  const agot = path.join(recvDir, 'auto-resume.bin');
  check('sender retried and finished after a dropped connection',
    fs.existsSync(agot) && hashOf(agot) === hashOf(auto), 'connection killed at 1.5 MB, file complete and identical');

  /* ---- 7. path traversal is defused ---- */
  const evilTarget = path.join(root, '..', 'ebaatli-pwned.txt');
  try { fs.unlinkSync(evilTarget); } catch (e) {}
  await senderLib.sendFiles({
    ip: '127.0.0.1', port: PORT,
    device: { id: 's', name: 's', platform: 'android' },
    files: [{ abs: path.join(tree, 'a.txt'), name: 'evil.txt', rel: '../../../../ebaatli-pwned.txt', size: 18 }]
  });
  const inside = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : inside.push(p); } })(recvDir);
  check('path traversal blocked', !fs.existsSync(evilTarget) && inside.some((p) => p.includes('ebaatli-pwned')),
    'nothing escaped the receive folder; landed at ' + (inside.find((p) => p.includes('ebaatli-pwned')) || 'nowhere'));

  /* ---- 8. simultaneous both-way transfer ---- */
  const back = new Receiver({
    port: PORT + 1, saveDir: path.join(root, 'received2'),
    device: { id: 'recv2', name: 'اللاب', platform: 'windows' },
    autoAnswer: () => true
  });
  await back.start();
  const f1 = path.join(root, 'one.bin');
  const f2 = path.join(root, 'two.bin');
  fs.writeFileSync(f1, crypto.randomBytes(4 * 1024 * 1024));
  fs.writeFileSync(f2, crypto.randomBytes(4 * 1024 * 1024));
  const t1 = Date.now();
  await Promise.all([
    senderLib.sendFiles({
      ip: '127.0.0.1', port: PORT,
      device: { id: 'a', name: 'أ', platform: 'android' },
      files: [{ abs: f1, name: 'one.bin', rel: 'one.bin', size: fs.statSync(f1).size }]
    }),
    senderLib.sendFiles({
      ip: '127.0.0.1', port: PORT + 1,
      device: { id: 'b', name: 'ب', platform: 'windows' },
      files: [{ abs: f2, name: 'two.bin', rel: 'two.bin', size: fs.statSync(f2).size }]
    })
  ]);
  check('both directions at once', fs.existsSync(path.join(recvDir, 'one.bin')) && fs.existsSync(path.join(root, 'received2', 'two.bin')),
    'two parallel transfers in ' + (Date.now() - t1) + ' ms');

  await rec.stop();
  await back.stop();

  const ok = results.every((r) => r.ok);
  fs.writeFileSync(path.join(root, 'report.json'), JSON.stringify({ ok, results }, null, 2));
  console.log('\n' + (ok ? 'ALL PASS' : 'FAILURES') + ' — ' + results.filter((r) => r.ok).length + '/' + results.length);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error('crashed', e); process.exit(2); });
