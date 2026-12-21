'use strict';
/* ابعتلي — receiving side (HTTP server). Pure Node, no Electron dependency. */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { TCP_PORT, PROTO, sanitizeRelPath, shortId } = require('./protocol');

class Receiver extends EventEmitter {
  constructor(opts) {
    super();
    this.port = opts.port || TCP_PORT;
    this.saveDir = opts.saveDir;
    this.device = opts.device;               // {id, name, platform}
    this.autoAnswer = opts.autoAnswer || null; // for tests: (session) => true/false
    this.pin = opts.pin || '';                // '' = no code required
    this.sessions = new Map();
    this.server = null;
    this.sockets = new Set();
  }

  start() {
    if (this.server) return Promise.resolve(this.port);
    fs.mkdirSync(this.saveDir, { recursive: true });
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => this._handle(req, res));
      srv.on('connection', (s) => {
        this.sockets.add(s);
        s.on('close', () => this.sockets.delete(s));
      });
      srv.on('error', (err) => { this.emit('error', err); reject(err); });
      srv.listen(this.port, '0.0.0.0', () => {
        this.server = srv;
        resolve(this.port);
      });
    });
  }

  stop() {
    return new Promise((resolve) => {
      for (const s of this.sockets) { try { s.destroy(); } catch (e) {} }
      this.sockets.clear();
      if (!this.server) return resolve();
      this.server.close(() => { this.server = null; resolve(); });
      setTimeout(() => { this.server = null; resolve(); }, 800);
    });
  }

  setPin(pin) { this.pin = pin || ''; }

  answer(sessionId, accept) {
    const s = this.sessions.get(sessionId);
    if (!s) return { ok: false, error: 'no_session' };
    if (s.status !== 'pending') return { ok: true, status: s.status };
    s.status = accept ? 'accepted' : 'declined';
    this.emit('session', s);
    return { ok: true, status: s.status };
  }

  cancel(sessionId) {
    const s = this.sessions.get(sessionId);
    if (!s) return { ok: false };
    s.status = 'canceled';
    for (const f of s.files) { try { if (f.fd != null) fs.closeSync(f.fd); f.fd = null; } catch (e) {} }
    this.emit('session', s);
    return { ok: true };
  }

  /* ---------- http ---------- */
  _json(res, code, obj) {
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Access-Control-Allow-Origin': '*'
    });
    res.end(body);
  }

  _handle(req, res) {
    let url;
    try { url = new URL(req.url, 'http://x'); } catch (e) { return this._json(res, 400, { error: 'bad_url' }); }
    const parts = url.pathname.split('/').filter(Boolean);

    if (req.method === 'GET' && url.pathname === '/api/info') {
      return this._json(res, 200, {
        app: 'ebaatli', proto: PROTO, id: this.device.id, name: this.device.name,
        platform: this.device.platform, port: this.port, pinRequired: !!this.pin
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/request') {
      return this._readJson(req, (err, body) => {
        if (err) return this._json(res, 400, { error: 'bad_body' });
        this._createSession(body, res);
      });
    }

    if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'request' && parts[2]) {
      const s = this.sessions.get(parts[2]);
      if (!s) return this._json(res, 404, { error: 'no_session' });
      return this._json(res, 200, {
        status: s.status,
        offsets: s.files.map((f) => f.written || 0),
        sizes: s.files.map((f) => f.size)
      });
    }

    if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'request' && parts[2] && parts[3] === 'done') {
      const s = this.sessions.get(parts[2]);
      if (!s) return this._json(res, 404, { error: 'no_session' });
      const complete = s.files.every((f) => (f.written || 0) >= f.size);
      if (!complete) return this._json(res, 409, { error: 'incomplete', offsets: s.files.map((f) => f.written || 0) });
      s.status = 'done';
      for (const f of s.files) { try { if (f.fd != null) fs.closeSync(f.fd); f.fd = null; } catch (e) {} }
      this.emit('session', s);
      this.emit('done', s);
      return this._json(res, 200, { ok: true, files: s.files.map((f) => ({ name: f.rel, path: f.path, size: f.size })) });
    }

    if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'request' && parts[2] && parts[3] === 'cancel') {
      this.cancel(parts[2]);
      return this._json(res, 200, { ok: true });
    }

    if (req.method === 'PUT' && parts[0] === 'api' && parts[1] === 'upload' && parts[2] != null && parts[3] != null) {
      return this._upload(req, res, parts[2], parseInt(parts[3], 10));
    }

    return this._json(res, 404, { error: 'not_found' });
  }

  _readJson(req, cb) {
    let data = '';
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1024 * 1024) { req.destroy(); return cb(new Error('too_large')); }
      data += c.toString('utf8');
    });
    req.on('end', () => {
      try { cb(null, JSON.parse(data || '{}')); } catch (e) { cb(e); }
    });
    req.on('error', cb);
  }

  _createSession(body, res) {
    const files = Array.isArray(body.files) ? body.files : [];
    if (!files.length) return this._json(res, 400, { error: 'no_files' });
    if (files.length > 5000) return this._json(res, 400, { error: 'too_many_files' });

    if (this.pin) {
      if (String(body.code || '') !== String(this.pin)) {
        return this._json(res, 403, { error: 'wrong_code' });
      }
    }

    const id = shortId();
    const session = {
      id,
      from: body.from || { name: 'جهاز', platform: 'unknown', id: 'unknown' },
      status: 'pending',
      createdAt: Date.now(),
      total: 0,
      code: this.pin ? String(this.pin) : '',
      files: []
    };

    for (const f of files) {
      const size = Math.max(0, Math.min(Number(f.size) || 0, 2 ** 42));
      const relParts = sanitizeRelPath(f.rel || f.name, f.name);
      const target = this._uniquePath(path.join(this.saveDir, ...relParts));
      session.files.push({
        name: String(f.name || relParts[relParts.length - 1]),
        rel: relParts.join('/'),
        path: target,
        size,
        written: 0,
        fd: null
      });
      session.total += size;
    }

    this.sessions.set(id, session);
    this.emit('session', session);
    this.emit('request', session);
    this._json(res, 200, { session: id, status: 'pending' });

    if (this.autoAnswer) {
      const accept = !!this.autoAnswer(session);
      setImmediate(() => this.answer(id, accept));
    }

    // pending requests expire
    session.timer = setTimeout(() => {
      if (session.status === 'pending') {
        session.status = 'declined';
        this.emit('session', session);
      }
    }, 180000);
  }

  _uniquePath(p) {
    if (!fs.existsSync(p)) return p;
    const dir = path.dirname(p);
    const ext = path.extname(p);
    const base = path.basename(p, ext);
    for (let i = 1; i < 10000; i++) {
      const cand = path.join(dir, base + ' (' + i + ')' + ext);
      if (!fs.existsSync(cand)) return cand;
    }
    return path.join(dir, base + '-' + Date.now() + ext);
  }

  _upload(req, res, sessionId, index) {
    const s = this.sessions.get(sessionId);
    if (!s) return this._json(res, 404, { error: 'no_session' });
    if (s.status === 'declined' || s.status === 'canceled') return this._json(res, 403, { error: s.status });
    if (s.status === 'pending') return this._json(res, 425, { error: 'pending' });
    const f = s.files[index];
    if (!f) return this._json(res, 400, { error: 'bad_index' });

    let offset = parseInt(req.headers['x-offset'] || '0', 10);
    if (!Number.isFinite(offset) || offset < 0) offset = 0;
    if (offset > f.written) {
      // gap: tell the sender where we really are
      req.resume();
      return this._json(res, 409, { error: 'offset_mismatch', offset: f.written });
    }

    try {
      fs.mkdirSync(path.dirname(f.path), { recursive: true });
      if (f.fd == null) {
        // truncate to the real size so a resume from 0 is clean
        if (offset === 0) fs.writeFileSync(f.path, Buffer.alloc(0));
        f.fd = fs.openSync(f.path, fs.existsSync(f.path) ? 'r+' : 'w+');
      }
      f.written = offset;
    } catch (e) {
      return this._json(res, 500, { error: 'open_failed', detail: String(e.message) });
    }

    let closed = false;
    const finish = () => { if (!closed) { closed = true; } };

    req.on('data', (chunk) => {
      if (s.status !== 'accepted' && s.status !== 'done') return;
      try {
        fs.writeSync(f.fd, chunk, 0, chunk.length, f.written);
        f.written += chunk.length;
        if (f.written > f.size) f.written = f.size;
      } catch (e) {
        this.emit('error', e);
      }
      s.progressDirty = true;
    });

    req.on('end', () => {
      finish();
      this._json(res, 200, { ok: true, offset: f.written, size: f.size });
    });

    req.on('aborted', () => {
      finish();
      // keep partial data on disk for resume
    });

    req.on('error', () => { finish(); });
  }
}

module.exports = { Receiver };
