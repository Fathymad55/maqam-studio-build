'use strict';
/* ابعتلي — shared protocol constants and helpers (Node side) */

const MC_GROUP = '239.255.42.99';
const UDP_PORT = 53311;
const TCP_PORT = 53310;
const APP_TAG = 'ebaatli';
const PROTO = 1;

function sanitizeSegment(seg) {
  let s = String(seg == null ? '' : seg);
  s = s.replace(/[\u0000-\u001f\u007f]/g, '');
  s = s.replace(/[\\/]+/g, '_');
  s = s.replace(/^\.+$/, '_');
  s = s.trim();
  if (s === '' || s === '.' || s === '..') s = 'file';
  if (s.length > 120) {
    const dot = s.lastIndexOf('.');
    if (dot > 0 && s.length - dot <= 12) s = s.slice(0, 112) + s.slice(dot);
    else s = s.slice(0, 120);
  }
  return s;
}

/* "folder/sub/file.txt" -> ["folder","sub","file.txt"] sanitized */
function sanitizeRelPath(rel, fallbackName) {
  const raw = String(rel || fallbackName || 'file');
  const parts = raw.split(/[\\/]+/).filter(Boolean).map(sanitizeSegment);
  if (!parts.length) parts.push(sanitizeSegment(fallbackName));
  return parts;
}

function shortId() {
  return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

module.exports = { MC_GROUP, UDP_PORT, TCP_PORT, APP_TAG, PROTO, sanitizeSegment, sanitizeRelPath, shortId };
