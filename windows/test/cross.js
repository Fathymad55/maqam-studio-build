'use strict';
/* ابعتلي — cross-implementation test.
   Runs the *Android* receiver (its real Java classes, on the JVM) and sends to it
   with the *Windows* sender (Node). Proves both builds speak the same protocol.

   Usage: node test/cross.js /path/to/java /path/to/classpath-dir [json-lib.jar] */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const senderLib = require('../src/sender');

const JAVA = process.argv[2] || 'java';
const CP = process.argv[3] || '/tmp/jvmout';
const JSON_JAR = process.argv[4] || '/tmp/json.jar';

function waitFor(child, marker, timeoutMs) {
  return new Promise((resolve, reject) => {
    let out = '';
    const t = setTimeout(() => reject(new Error('timeout waiting for ' + marker + '\n' + out)), timeoutMs);
    child.stdout.on('data', (d) => {
      out += d.toString();
      if (out.includes(marker)) { clearTimeout(t); resolve(out); }
    });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('exit', (code) => { clearTimeout(t); reject(new Error('java exited ' + code + '\n' + out)); });
  });
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ebaatli-cross-'));
  const port = 53711;
  const java = spawn(JAVA, ['-Dfile.encoding=UTF-8', '-Dsun.jnu.encoding=UTF-8', '-cp', CP + ':' + JSON_JAR,
    'com.fathymad55.ebaatli.ProtocolTest', 'serve', String(port), root],
    { stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }) });

  let ok = true;
  const check = (name, cond, detail) => {
    if (!cond) ok = false;
    console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
  };

  try {
    const banner = await waitFor(java, 'READY', 25000);
    const serveRoot = (banner.match(/READY \d+ (\S+)/) || [])[1];
    check('android receiver is up', !!serveRoot, 'port ' + port);

    const info = await senderLib.info('127.0.0.1', port);
    check('windows sees the android device', info && info.app === 'ebaatli', info && (info.name + ' / ' + info.platform));

    // three real files, one inside a folder with an Arabic name
    const dir = path.join(root, 'send');
    fs.mkdirSync(path.join(dir, 'مجلد'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'photo.jpg'), crypto.randomBytes(2 * 1024 * 1024));
    fs.writeFileSync(path.join(dir, 'مجلد', 'تقرير.pdf'), crypto.randomBytes(1500000));
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ابعتلي — من اللابتوب للفون');
    const files = senderLib.walkFolder(dir);
    const t0 = Date.now();
    await senderLib.sendFiles({
      ip: '127.0.0.1', port,
      device: { id: 'win-test', name: 'لابتوب فتحي', platform: 'windows' },
      files
    });
    const dt = Date.now() - t0;
    const savedRoot = path.join(serveRoot, 'saved');
    let allGood = true;
    for (const f of files) {
      const p = path.join(savedRoot, f.rel);
      if (!fs.existsSync(p)) { allGood = false; console.log('   missing ' + f.rel); continue; }
      const a = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
      const b = crypto.createHash('sha256').update(fs.readFileSync(f.abs)).digest('hex');
      if (a !== b) { allGood = false; console.log('   hash mismatch ' + f.rel); }
    }
    check('windows → android: every file byte-identical', allGood,
      files.length + ' files, ' + (files.reduce((a, f) => a + f.size, 0) / 1048576).toFixed(1) + ' MB in ' + dt + ' ms');
    check('android kept the Arabic folder path', fs.existsSync(path.join(savedRoot, 'send', 'مجلد', 'تقرير.pdf')), 'مجلد/تقرير.pdf');

    // a 30 MB single file for throughput
    const big = path.join(root, 'big.bin');
    fs.writeFileSync(big, crypto.randomBytes(30 * 1024 * 1024));
    const t1 = Date.now();
    await senderLib.sendFiles({
      ip: '127.0.0.1', port,
      device: { id: 'win-test', name: 'لابتوب فتحي', platform: 'windows' },
      files: [{ abs: big, name: 'big.bin', rel: 'big.bin', size: fs.statSync(big).size }]
    });
    const got = path.join(savedRoot, 'big.bin');
    check('30 MB file intact through the java receiver', fs.existsSync(got) &&
      crypto.createHash('sha256').update(fs.readFileSync(got)).digest('hex') ===
      crypto.createHash('sha256').update(fs.readFileSync(big)).digest('hex'),
      (30 / ((Date.now() - t1) / 1000)).toFixed(0) + ' MB/s');
  } catch (e) {
    ok = false;
    console.log('FAIL cross test crashed — ' + e.message);
  } finally {
    java.kill('SIGKILL');
  }

  console.log('\n' + (ok ? 'ALL PASS' : 'FAILURES'));
  process.exit(ok ? 0 : 1);
}

main();
