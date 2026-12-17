'use strict';

// Shared, dependency-free helpers for the native adblocker. Everything in this
// folder is pure Node so it can be unit-tested without Electron.

function normalizeHost(host) {
  if (typeof host !== 'string') return '';
  let h = host.trim().toLowerCase();
  if (!h) return '';
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

const LABEL_RE = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i;

function isValidHostname(host) {
  const h = normalizeHost(host);
  if (!h || h.length > 253) return false;
  if (h.includes('..') || h.startsWith('.') || h.endsWith('-')) return false;
  const labels = h.split('.');
  return labels.every(l => l.length >= 1 && l.length <= 63 && LABEL_RE.test(l));
}

// Does `host` equal `pattern` or is it a subdomain of it?
function hostMatches(host, pattern) {
  const h = normalizeHost(host);
  let p = normalizeHost(pattern);
  if (!h || !p) return false;
  if (p.startsWith('*.')) p = p.slice(2);
  if (p.startsWith('.')) p = p.slice(1);
  if (!p) return false;
  return h === p || h.endsWith('.' + p);
}

// a.b.example.com -> ['a.b.example.com', 'b.example.com', 'example.com', 'com']
function hostSuffixes(host) {
  const h = normalizeHost(host);
  const out = [];
  if (!h) return out;
  let cur = h;
  for (;;) {
    out.push(cur);
    const dot = cur.indexOf('.');
    if (dot < 0) break;
    cur = cur.slice(dot + 1);
    if (!cur) break;
  }
  return out;
}

// Small public-suffix approximation good enough for first/third-party checks.
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'mil', 'nic', 'or', 'ne', 'go']);
function siteDomain(host) {
  const h = normalizeHost(host);
  if (!h) return '';
  const parts = h.split('.');
  if (parts.length <= 2) return h;
  const last = parts[parts.length - 1];
  const second = parts[parts.length - 2];
  if (last.length === 2 && SECOND_LEVEL.has(second) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

function isThirdParty(requestHost, pageHost) {
  const r = normalizeHost(requestHost);
  const p = normalizeHost(pageHost);
  if (!r || !p) return false;
  return siteDomain(r) !== siteDomain(p);
}

function safeURL(url) {
  if (typeof url !== 'string' || url.length > 8192) return null;
  try { return new URL(url); } catch { return null; }
}

function hostOfURL(url) {
  const u = safeURL(url);
  return u ? normalizeHost(u.hostname) : '';
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function clampInt(n, min, max, dflt) {
  const v = Number(n);
  if (!Number.isFinite(v)) return dflt;
  return Math.max(min, Math.min(max, Math.trunc(v)));
}

function isLocalHostname(host) {
  const h = normalizeHost(host);
  if (!h) return false;
  return h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.localhost')
    || h.endsWith('.local') || h === '127.0.0.1' || /^127\.\d+\.\d+\.\d+$/.test(h);
}

module.exports = {
  normalizeHost, isValidHostname, hostMatches, hostSuffixes, siteDomain, isThirdParty,
  safeURL, hostOfURL, escapeRegExp, clampInt, isLocalHostname,
};
