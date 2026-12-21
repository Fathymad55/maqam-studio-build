'use strict';
/* ابعتلي — local network discovery (UDP multicast + broadcast). Pure Node. */

const dgram = require('dgram');
const os = require('os');
const { EventEmitter } = require('events');
const { MC_GROUP, UDP_PORT, APP_TAG, PROTO } = require('./protocol');

function lanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const ni of ifaces[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push({ name, address: ni.address, mask: ni.netmask });
    }
  }
  return out;
}

function primaryAddress() {
  const list = lanAddresses();
  const pref = list.find((a) => /^192\.168\./.test(a.address)) ||
    list.find((a) => /^10\./.test(a.address)) ||
    list.find((a) => /^172\.(1[6-9]|2\d|3[01])\./.test(a.address)) ||
    list[0];
  return pref ? pref.address : '';
}

class Discovery extends EventEmitter {
  constructor(opts) {
    super();
    this.device = opts.device; // {id, name, platform, port}
    this.devices = new Map();
    this.sock = null;
    this.timer = null;
  }

  start() {
    if (this.sock) return;
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.sock = sock;

    sock.on('error', (err) => this.emit('error', err));

    sock.on('message', (buf, rinfo) => {
      let msg;
      try { msg = JSON.parse(buf.toString('utf8')); } catch (e) { return; }
      if (!msg || msg.app !== APP_TAG || !msg.id) return;
      if (msg.id === this.device.id) return;
      const prev = this.devices.get(msg.id);
      this.devices.set(msg.id, {
        id: msg.id,
        name: String(msg.name || 'جهاز'),
        platform: String(msg.platform || 'unknown'),
        ip: rinfo.address,
        port: Number(msg.port) || 53310,
        lastSeen: Date.now()
      });
      if (!prev) this.emit('change');
      else if (prev.name !== msg.name || prev.ip !== rinfo.address) this.emit('change');
    });

    sock.bind(UDP_PORT, () => {
      try { sock.setBroadcast(true); } catch (e) {}
      try { sock.setMulticastTTL(1); } catch (e) {}
      try { sock.setMulticastLoopback(true); } catch (e) {}
      try { sock.addMembership(MC_GROUP); } catch (e) {
        for (const a of lanAddresses()) {
          try { sock.addMembership(MC_GROUP, a.address); } catch (e2) {}
        }
      }
      this.announce();
      this.timer = setInterval(() => this.announce(), 2500);
      this.prune = setInterval(() => this._prune(), 2000);
    });
  }

  announce() {
    if (!this.sock) return;
    const payload = Buffer.from(JSON.stringify({
      app: APP_TAG,
      proto: PROTO,
      id: this.device.id,
      name: this.device.name,
      platform: this.device.platform,
      port: this.device.port
    }), 'utf8');
    try { this.sock.send(payload, 0, payload.length, UDP_PORT, MC_GROUP); } catch (e) {}
    try { this.sock.send(payload, 0, payload.length, UDP_PORT, '255.255.255.255'); } catch (e) {}
  }

  _prune() {
    const now = Date.now();
    let changed = false;
    for (const [id, d] of this.devices) {
      if (now - d.lastSeen > 9000) { this.devices.delete(id); changed = true; }
    }
    if (changed) this.emit('change');
  }

  list() {
    return Array.from(this.devices.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }

  addManual(ip, port) {
    const id = 'manual:' + ip + ':' + (port || 53310);
    if (this.devices.has(id)) return this.devices.get(id);
    this.devices.set(id, {
      id, name: 'جهاز ' + ip, platform: 'unknown', ip, port: port || 53310, lastSeen: Date.now()
    });
    this.emit('change');
    return this.devices.get(id);
  }

  updateManualName(ip, name, platform) {
    for (const d of this.devices.values()) {
      if (d.ip === ip) { d.name = name; d.platform = platform; this.emit('change'); return; }
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.prune) clearInterval(this.prune);
    if (this.sock) { try { this.sock.close(); } catch (e) {} this.sock = null; }
  }
}

module.exports = { Discovery, lanAddresses, primaryAddress };
