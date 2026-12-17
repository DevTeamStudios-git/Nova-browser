'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  normalizeHost, isValidHostname, clampInt, isLocalHostname,
} = require('./util');
const { defaultLists } = require('./builtin-lists');
const { parseNetworkRule, parseCosmeticRule, validateSelector, normalizeSelector } = require('./parser');

const STATE_VERSION = 1;
const MAX_CUSTOM_RULES = 2000;
const MAX_RULE_LENGTH = 2048;
const MAX_LISTS = 50;
const MAX_SITES = 5000;
const MAX_PICKER_HOSTS = 1000;
const MAX_PICKER_PER_HOST = 300;
const MAX_RULE_COUNT = 2_000_000;
const LIST_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

function defaultState() {
  return {
    version: STATE_VERSION,
    enabled: true,
    lists: defaultLists(),
    sites: {},
    custom: { network: [], cosmetic: [] },
    picker: {},
  };
}

function cloneState(s) {
  return JSON.parse(JSON.stringify(s));
}

function validateCustomArray(kind, arr, errors) {
  const out = [];
  if (!Array.isArray(arr)) {
    if (arr !== undefined) errors.push(`custom.${kind} must be an array`);
    return out;
  }
  const seen = new Set();
  for (const raw of arr.slice(0, MAX_CUSTOM_RULES * 2)) {
    if (typeof raw !== 'string') { errors.push(`custom.${kind} entry is not a string`); continue; }
    const line = raw.replace(/^\uFEFF/, '').trim();
    if (!line) continue;
    if (line.length > MAX_RULE_LENGTH) { errors.push(`custom.${kind} rule too long`); continue; }
    if (line.startsWith('!')) { if (out.length < MAX_CUSTOM_RULES) out.push(line); continue; }
    const res = kind === 'network'
      ? parseNetworkRule(line, { custom: true })
      : parseCosmeticRule(line, { custom: true });
    if (!res.ok) { errors.push(`custom.${kind}: ${res.error || 'invalid rule'}`); continue; }
    if (seen.has(line)) continue;
    seen.add(line);
    if (out.length < MAX_CUSTOM_RULES) out.push(line);
    else { errors.push(`custom.${kind} exceeds ${MAX_CUSTOM_RULES} rules`); break; }
  }
  return out;
}

// Validate + sanitize a persisted state object. Top-level structural problems
// reject the whole state (caller falls back to defaults); malformed entries are
// dropped and reported in `errors`.
function validateState(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, state: defaultState(), errors: ['state is not an object'] };
  }
  if (raw.version !== STATE_VERSION) {
    return { ok: false, state: defaultState(), errors: [`unsupported state version: ${String(raw.version)}`] };
  }
  const state = defaultState();

  if (typeof raw.enabled === 'boolean') state.enabled = raw.enabled;
  else if (raw.enabled !== undefined) errors.push('enabled must be a boolean');

  // Lists
  const lists = [];
  const seenIds = new Set();
  if (Array.isArray(raw.lists)) {
    for (const item of raw.lists.slice(0, MAX_LISTS * 2)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push('list entry is not an object'); continue; }
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      if (!LIST_ID_RE.test(id) || seenIds.has(id)) { errors.push('list id is invalid or duplicated'); continue; }
      const urlCheck = validateListURL(item.url);
      if (!urlCheck.ok) { errors.push(`list ${id}: ${urlCheck.error}`); continue; }
      seenIds.add(id);
      if (lists.length >= MAX_LISTS) { errors.push(`lists exceeds ${MAX_LISTS} entries`); continue; }
      lists.push({
        id,
        url: urlCheck.url,
        enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
        lastUpdated: Number.isFinite(item.lastUpdated) && item.lastUpdated >= 0 ? Math.trunc(item.lastUpdated) : 0,
        ruleCount: clampInt(item.ruleCount, 0, MAX_RULE_COUNT, 0),
        ...(typeof item.name === 'string' && item.name.trim() ? { name: item.name.trim().slice(0, 80) } : {}),
        ...(typeof item.custom === 'boolean' && item.custom ? { custom: true } : {}),
      });
    }
  } else if (raw.lists !== undefined) errors.push('lists must be an array');
  else lists.push(...defaultLists());
  state.lists = lists;

  // Sites
  if (raw.sites && typeof raw.sites === 'object' && !Array.isArray(raw.sites)) {
    let count = 0;
    for (const [k, v] of Object.entries(raw.sites)) {
      if (count >= MAX_SITES) { errors.push(`sites exceeds ${MAX_SITES} entries`); break; }
      const host = normalizeHost(k);
      if (!isValidHostname(host)) { errors.push(`invalid site host: ${k}`); continue; }
      const mode = v && typeof v === 'object' ? v.mode : null;
      if (mode !== 'standard' && mode !== 'aggressive' && mode !== 'off') { errors.push(`invalid site mode for ${host}`); continue; }
      state.sites[host] = { mode };
      count++;
    }
  } else if (raw.sites !== undefined) errors.push('sites must be an object');

  // Custom rules
  const custom = raw.custom && typeof raw.custom === 'object' && !Array.isArray(raw.custom) ? raw.custom : {};
  state.custom.network = validateCustomArray('network', custom.network, errors);
  state.custom.cosmetic = validateCustomArray('cosmetic', custom.cosmetic, errors);

  // Picker rules
  if (raw.picker && typeof raw.picker === 'object' && !Array.isArray(raw.picker)) {
    let hosts = 0;
    for (const [k, v] of Object.entries(raw.picker)) {
      if (hosts >= MAX_PICKER_HOSTS) { errors.push(`picker exceeds ${MAX_PICKER_HOSTS} hosts`); break; }
      const host = normalizeHost(k);
      if (!isValidHostname(host) || !Array.isArray(v)) { errors.push(`invalid picker host: ${k}`); continue; }
      const seen = new Set();
      const rules = [];
      for (const sel of v) {
        if (typeof sel !== 'string') { errors.push(`picker ${host}: non-string selector`); continue; }
        const norm = normalizeSelector(sel);
        if (!norm || seen.has(norm)) continue;
        const err = validateSelector(norm);
        if (err) { errors.push(`picker ${host}: ${err}`); continue; }
        seen.add(norm);
        if (rules.length < MAX_PICKER_PER_HOST) rules.push(norm);
      }
      if (rules.length) { state.picker[host] = rules; hosts++; }
    }
  } else if (raw.picker !== undefined) errors.push('picker must be an object');

  return { ok: true, state, errors };
}

function loadState(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) {
    if (e && e.code === 'ENOENT') return { state: defaultState(), errors: [], loaded: false };
    return { state: defaultState(), errors: [`cannot read state: ${e.message}`], loaded: false };
  }
  let raw;
  try { raw = JSON.parse(text); }
  catch (e) { return { state: defaultState(), errors: ['state JSON is malformed'], loaded: false }; }
  const res = validateState(raw);
  if (!res.ok) return { state: defaultState(), errors: res.errors, loaded: false };
  return { state: res.state, errors: res.errors, loaded: true };
}

// Atomic write: temp file in the same directory + rename.
function atomicWriteFileSync(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, data);
    try {
      fs.renameSync(tmp, file);
    } catch (e) {
      try { fs.unlinkSync(file); } catch {}
      fs.renameSync(tmp, file);
    }
  } finally {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
}

function atomicWriteJSONSync(file, obj) {
  atomicWriteFileSync(file, JSON.stringify(obj, null, 2));
}

function saveState(file, state) {
  atomicWriteJSONSync(file, state);
}

// ── Filter list URL policy: https:// only, no localhost/private hosts unless ──
// explicitly allowlisted for local development.
function isPrivateHost(host) {
  const h = normalizeHost(host);
  if (!h) return true;
  if (isLocalHostname(h)) return true;
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true;
  return false;
}

function validateListURL(rawUrl, { allowLocalDev = false, allowlist = [] } = {}) {
  if (typeof rawUrl !== 'string') return { ok: false, error: 'URL must be a string' };
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return { ok: false, error: 'URL is empty or too long' };
  let u;
  try { u = new URL(trimmed); } catch { return { ok: false, error: 'URL is not valid' }; }
  if (u.protocol !== 'https:') return { ok: false, error: 'only https:// filter list URLs are allowed' };
  if (u.username || u.password) return { ok: false, error: 'URL must not contain credentials' };
  const host = normalizeHost(u.hostname);
  const devAllowed = allowLocalDev && (allowlist.length === 0 || allowlist.some(h => host === normalizeHost(h) || host.endsWith('.' + normalizeHost(h))));
  if (isPrivateHost(host) && !devAllowed) return { ok: false, error: 'localhost and private hosts are not allowed' };
  if (!host) return { ok: false, error: 'URL has no host' };
  return { ok: true, url: u.href };
}

function statePathFor(dataDir) {
  return path.join(dataDir, 'adblock.json');
}

module.exports = {
  STATE_VERSION, MAX_CUSTOM_RULES, MAX_RULE_LENGTH, MAX_LISTS, MAX_PICKER_PER_HOST,
  defaultState, cloneState, validateState, loadState, saveState, atomicWriteFileSync,
  atomicWriteJSONSync, validateListURL, statePathFor, isPrivateHost,
};
