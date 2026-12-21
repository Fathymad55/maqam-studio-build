'use strict';
/* ابعتلي — sending side (HTTP client). Pure Node, no Electron dependency. */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { PROTO } = require('./protocol');

function request(opts, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(opts, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (e) {}
        resolve({ status: res.statusCode, body: json, text });
      });
    });
    req.on('error', reject);
    req.setTimeout(opts.timeout || 20000, () => req.destroy(new Error('timeout')));
    if (body) req.end(body); else req.end();
  });
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function info(ip, port) {
  const res = await request({ host: ip, port: port || 53310, path: '/api/info', method: 'GET', timeout: 6000 });
  if (res.status !== 200 || !res.body) throw new Error('not_ebaatli');
  return res.body;
}

/* files: [{abs, name, rel, size}] */
async function sendFiles(opts) {
  const { ip, port = 53310, device, files, onProgress, code = '', cancelSignal } = opts;
  if (!files.length) throw new Error('no_files');
  const total = files.reduce((a, f) => a + f.size, 0);
  const report = (done, extra) => { if (onProgress) onProgress(Object.assign({ done, total }, extra || {})); };

  const payload = JSON.stringify({
    from: device,
    code: code || '',
    total,
    files: files.map((f) => ({ name: f.name, rel: f.rel || f.name, size: f.size }))
  });

  let res;
  try {
    res = await request({
      host: ip, port, path: '/api/request', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      timeout: 15000
    }, payload);
  } catch (e) {
    throw new Error('unreachable');
  }
  if (res.status === 403 && res.body && res.body.error === 'wrong_code') throw new Error('wrong_code');
  if (res.status !== 200 || !res.body || !res.body.session) throw new Error('refused');
  const session = res.body.session;

  // wait for the receiver's answer
  let state = null;
  const deadline = Date.now() + 185000;
  while (Date.now() < deadline) {
    if (cancelSignal && cancelSignal.aborted) {
      await request({ host: ip, port, path: '/api/request/' + session + '/cancel', method: 'POST', timeout: 5000 }).catch(() => {});
      throw new Error('canceled');
    }
    const st = await request({ host: ip, port, path: '/api/request/' + session, method: 'GET', timeout: 8000 });
    state = st.body;
    if (!state) throw new Error('lost');
    if (state.status === 'declined') throw new Error('declined');
    if (state.status === 'canceled') throw new Error('canceled');
    if (state.status === 'accepted') break;
    await sleep(400);
  }
  if (!state || state.status !== 'accepted') throw new Error('timeout');

  const offsets = state.offsets || files.map(() => 0);
  let baseDone = 0;              // bytes of files already fully sent
  let lastTick = Date.now();
  let lastBytes = 0;

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    let offset = offsets[i] || 0;
    let attempts = 0;
    while (offset < f.size) {
      if (cancelSignal && cancelSignal.aborted) throw new Error('canceled');
      try {
        offset = await uploadOne({ ip, port, session, index: i, file: f, offset, onBytes: (n) => {
          const now = Date.now();
          const totalNow = baseDone + n;
          if (now - lastTick > 250) {
            const speed = Math.round((totalNow - lastBytes) * 1000 / (now - lastTick));
            lastTick = now; lastBytes = totalNow;
            report(totalNow, { speed, file: f.name });
          }
        } });
      } catch (e) {
        if (e && e.status === 409 && e.body && typeof e.body.offset === 'number') {
          offset = e.body.offset;
          continue;
        }
        attempts++;
        if (attempts > 4) throw e;
        await sleep(400 * attempts);
        // ask the receiver where it actually is, then resume
        try {
          const st = await request({ host: ip, port, path: '/api/request/' + session, method: 'GET', timeout: 8000 });
          if (st.body && st.body.offsets) offset = st.body.offsets[i] || 0;
        } catch (e2) { /* keep current offset */ }
      }
    }
    baseDone += f.size;
    report(baseDone, { speed: 0, file: f.name });
  }

  const fin = await request({ host: ip, port, path: '/api/request/' + session + '/done', method: 'POST', timeout: 15000 });
  if (fin.status !== 200) throw new Error('finish_failed');
  report(total, { speed: 0, finished: true });
  return { session, files: fin.body && fin.body.files };
}

function uploadOne({ ip, port, session, index, file, offset, onBytes }) {
  return new Promise((resolve, reject) => {
    const remaining = file.size - offset;
    const req = http.request({
      host: ip, port,
      path: '/api/upload/' + session + '/' + index,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': remaining,
        'X-Offset': String(offset)
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let body = null;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) {}
        if (res.statusCode === 200 && body) return resolve(body.offset);
        const err = new Error('upload_' + res.statusCode);
        err.status = res.statusCode;
        err.body = body;
        reject(err);
      });
    });
    req.on('error', reject);

    if (file.size === 0) { req.end(); return; }
    const stream = fs.createReadStream(file.abs, { start: offset, end: file.size - 1, highWaterMark: 256 * 1024 });
    let sent = 0;
    stream.on('data', (chunk) => {
      sent += chunk.length;
      onBytes(offset + sent);
    });
    stream.on('error', (e) => { try { req.destroy(); } catch (e2) {} reject(e); });
    stream.pipe(req);
  });
}

function walkFolder(root) {
  const out = [];
  const stack = [{ dir: root, rel: path.basename(root) }];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur.dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      const abs = path.join(cur.dir, ent.name);
      const rel = cur.rel + '/' + ent.name;
      if (ent.isDirectory()) stack.push({ dir: abs, rel });
      else if (ent.isFile()) {
        try {
          const st = fs.statSync(abs);
          out.push({ abs, name: ent.name, rel, size: st.size });
        } catch (e) {}
      }
    }
  }
  return out;
}

module.exports = { sendFiles, info, walkFolder, request };
