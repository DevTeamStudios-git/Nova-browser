'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseRules } = require('./parser');
const { seedTextFor, builtinById, BUILTIN_LISTS } = require('./builtin-lists');
const { atomicWriteFileSync, atomicWriteJSONSync, validateListURL } = require('./store');

const COMPILED_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_LIST_BYTES = 6 * 1024 * 1024;
const MAX_LIST_LINES = 250000;
const MAX_PARSED_RULES = 400000;

function sha1(text) {
  return crypto.createHash('sha1').update(text).digest('hex');
}

function validCompiledCache(data, hash) {
  if (!data || typeof data !== 'object' || data.version !== COMPILED_VERSION || data.hash !== hash) return false;
  if (!Array.isArray(data.networkRules) || !Array.isArray(data.cosmeticRules)) return false;
  if (data.networkRules.length + data.cosmeticRules.length > MAX_PARSED_RULES) return false;
  for (let i = 0; i < data.networkRules.length; i++) {
    const r = data.networkRules[i];
    if (!r || typeof r !== 'object' || typeof r.regexSource !== 'string' || typeof r.pattern !== 'string') return false;
    if (r.surrogateEligible === undefined) return false;
    if (!r.options || typeof r.options !== 'object') return false;
  }
  for (const r of data.cosmeticRules) {
    if (!r || typeof r !== 'object' || typeof r.selector !== 'string' || !r.domains) return false;
  }
  // Verify regexes compile before trusting the cache.
  try {
    for (const r of data.networkRules) new RegExp(r.regexSource, r.regexFlags || '');
  } catch { return false; }
  return true;
}

class ListManager {
  constructor({ dataDir, fetchImpl = null, now = () => Date.now(), allowLocalDev = false, devHostAllowlist = [], timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.dataDir = dataDir;
    this.cacheDir = path.join(dataDir, 'adblock-cache');
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.allowLocalDev = !!allowLocalDev;
    this.devHostAllowlist = Array.isArray(devHostAllowlist) ? devHostAllowlist : [];
    this.timeoutMs = timeoutMs;
    this._texts = new Map();     // id → source text
    this._compiled = new Map();  // id → { hash, networkRules, cosmeticRules, ruleCount }
  }

  _urlOptions() {
    return { allowLocalDev: this.allowLocalDev, allowlist: this.devHostAllowlist };
  }

  validateURL(url) {
    return validateListURL(url, this._urlOptions());
  }

  _files(id) {
    const safe = String(id).replace(/[^a-z0-9_-]/gi, '_');
    return {
      text: path.join(this.cacheDir, `list-${safe}.txt`),
      compiled: path.join(this.cacheDir, `list-${safe}.compiled.json`),
    };
  }

  _seedText(entry) {
    const builtin = builtinById(entry.id);
    if (builtin && builtin.url === entry.url) return seedTextFor(entry.id);
    return '';
  }

  // Built-in seed rules are always kept alongside the downloaded list. The
  // upstream lists replace the seed wholesale otherwise, and their coverage
  // for fast-changing SPA ad UIs (YouTube, Google, Reddit, X, ...) lags or
  // relies on scriptlet syntax this engine does not execute. Keeping both
  // means visual-ad selectors and critical network seeds never disappear after
  // an update, while upstream exceptions in the same list still apply.
  _effectiveText(entry, rawText) {
    const seed = this._seedText(entry);
    if (!seed) return rawText;
    if (!rawText) return seed;
    if (rawText === seed) return seed;
    return rawText + '\n' + seed;
  }

  _sourceText(entry) {
    if (this._texts.has(entry.id)) return this._texts.get(entry.id);
    const files = this._files(entry.id);
    let raw = '';
    try {
      if (fs.existsSync(files.text)) raw = fs.readFileSync(files.text, 'utf8');
    } catch {}
    const text = raw ? this._effectiveText(entry, raw) : this._seedText(entry);
    this._texts.set(entry.id, text);
    return text;
  }

  _compileText(entry, text) {
    const hash = sha1(text);
    const mem = this._compiled.get(entry.id);
    if (mem && mem.hash === hash) return mem;
    const files = this._files(entry.id);
    // Try the compiled cache first (offline + fast startup).
    try {
      if (fs.existsSync(files.compiled)) {
        const cached = JSON.parse(fs.readFileSync(files.compiled, 'utf8'));
        if (validCompiledCache(cached, hash)) {
          const result = {
            hash,
            networkRules: cached.networkRules,
            cosmeticRules: cached.cosmeticRules,
            ruleCount: cached.networkRules.length + cached.cosmeticRules.length,
          };
          this._compiled.set(entry.id, result);
          return result;
        }
      }
    } catch {}
    const lines = String(text).split(/\r?\n/).slice(0, MAX_LIST_LINES);
    const parsed = parseRules(lines, { custom: false });
    let networkRules = parsed.network.rules;
    let cosmeticRules = parsed.cosmetic.rules;
    if (networkRules.length + cosmeticRules.length > MAX_PARSED_RULES) {
      const room = MAX_PARSED_RULES;
      if (networkRules.length > room) { networkRules = networkRules.slice(0, room); cosmeticRules = []; }
      else cosmeticRules = cosmeticRules.slice(0, room - networkRules.length);
    }
    const result = {
      hash,
      networkRules,
      cosmeticRules,
      ruleCount: networkRules.length + cosmeticRules.length,
    };
    this._compiled.set(entry.id, result);
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      atomicWriteJSONSync(files.compiled, {
        version: COMPILED_VERSION, hash, ruleCount: result.ruleCount,
        networkRules, cosmeticRules,
      });
    } catch {}
    return result;
  }

  // Builds the list input for the engine (UI order preserved) and refreshes
  // in-memory rule counts on the state's list entries.
  getCompiledLists(state) {
    const out = [];
    for (const entry of state.lists || []) {
      let text = this._sourceText(entry);
      let compiled;
      try { compiled = this._compileText(entry, text); }
      catch { compiled = { hash: 'error', networkRules: [], cosmeticRules: [], ruleCount: 0 }; }
      entry.ruleCount = compiled.ruleCount;
      out.push({
        id: entry.id,
        enabled: entry.enabled !== false,
        version: compiled.hash,
        networkRules: compiled.networkRules,
        cosmeticRules: compiled.cosmeticRules,
      });
    }
    return out;
  }

  // Fetch text with timeout + size clamps. Injectable fetch for tests.
  async fetchListText(url) {
    const check = this.validateURL(url);
    if (!check.ok) throw new Error(check.error);
    const fetchFn = this.fetchImpl || globalThis.fetch;
    if (typeof fetchFn !== 'function') throw new Error('No fetch implementation available');
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        try { controller?.abort(); } catch {}
        reject(new Error('Download timed out'));
      }, this.timeoutMs);
      if (timer && timer.unref) timer.unref();
    });
    try {
      const res = await Promise.race([
        fetchFn(check.url, {
          method: 'GET', redirect: 'follow', signal: controller?.signal,
          headers: { Accept: 'text/plain,*/*', 'User-Agent': 'NovaBrowser-Adblock' },
        }),
        timeout,
      ]);
      if (!res) throw new Error('Empty response');
      if (res.status && (res.status < 200 || res.status >= 300)) throw new Error(`HTTP ${res.status}`);
      if (res.ok === false) throw new Error(`HTTP ${res.status || 'error'}`);
      if (res.url) {
        const finalCheck = this.validateURL(res.url);
        if (!finalCheck.ok) throw new Error(`redirected to disallowed URL: ${finalCheck.error}`);
      }
      const headers = res.headers;
      const cl = headers && typeof headers.get === 'function' ? headers.get('content-length') : (headers ? headers['content-length'] : null);
      if (cl != null && Number(cl) > MAX_LIST_BYTES) throw new Error('Filter list is too large');
      let text = '';
      if (typeof res.arrayBuffer === 'function') {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > MAX_LIST_BYTES) throw new Error('Filter list is too large');
        text = buf.toString('utf8');
      } else if (typeof res.text === 'function') {
        text = await res.text();
        if (Buffer.byteLength(text, 'utf8') > MAX_LIST_BYTES) throw new Error('Filter list is too large');
      } else throw new Error('Unsupported fetch response');
      if (text.includes('\u0000')) throw new Error('Filter list is not text');
      text = text.replace(/^\uFEFF/, '');
      const lines = text.split(/\r?\n/);
      if (lines.length > MAX_LIST_LINES) text = lines.slice(0, MAX_LIST_LINES).join('\n');
      return text;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async downloadList(entry) {
    const rawText = await this.fetchListText(entry.url);
    const text = this._effectiveText(entry, rawText);
    const lines = text.split(/\r?\n/).slice(0, MAX_LIST_LINES);
    const parsed = parseRules(lines, { custom: false });
    let networkRules = parsed.network.rules;
    let cosmeticRules = parsed.cosmetic.rules;
    if (networkRules.length + cosmeticRules.length > MAX_PARSED_RULES) {
      if (networkRules.length > MAX_PARSED_RULES) { networkRules = networkRules.slice(0, MAX_PARSED_RULES); cosmeticRules = []; }
      else cosmeticRules = cosmeticRules.slice(0, MAX_PARSED_RULES - networkRules.length);
    }
    const hash = sha1(text);
    const files = this._files(entry.id);
    fs.mkdirSync(this.cacheDir, { recursive: true });
    atomicWriteFileSync(files.text, rawText);
    atomicWriteJSONSync(files.compiled, {
      version: COMPILED_VERSION, hash, ruleCount: networkRules.length + cosmeticRules.length,
      networkRules, cosmeticRules,
    });
    this._texts.set(entry.id, text);
    this._compiled.set(entry.id, {
      hash, networkRules, cosmeticRules, ruleCount: networkRules.length + cosmeticRules.length,
    });
    entry.lastUpdated = this.now();
    entry.ruleCount = networkRules.length + cosmeticRules.length;
    return { ok: true, id: entry.id, ruleCount: entry.ruleCount, lastUpdated: entry.lastUpdated };
  }

  async updateList(state, id) {
    const entry = (state.lists || []).find(l => l.id === id);
    if (!entry) return { ok: false, id, error: 'List not found' };
    try {
      return await this.downloadList(entry);
    } catch (e) {
      return { ok: false, id, error: e.message || String(e) };
    }
  }

  async updateAll(state) {
    const results = [];
    for (const entry of state.lists || []) {
      if (entry.enabled === false) continue;
      results.push(await this.updateList(state, entry.id));
    }
    return results;
  }

  async addUserList(state, rawUrl) {
    const check = this.validateURL(rawUrl);
    if (!check.ok) return { ok: false, error: check.error };
    const url = check.url;
    if (!Array.isArray(state.lists)) state.lists = [];
    const existing = state.lists.find(l => l.url === url);
    if (existing) return { ok: true, entry: existing, existing: true };
    if (state.lists.length >= 50) return { ok: false, error: 'Too many filter lists' };
    const id = 'user-' + sha1(url).slice(0, 12);
    const host = (() => { try { return new URL(url).hostname.slice(0, 60); } catch { return 'custom'; } })();
    const entry = { id, url, enabled: true, lastUpdated: 0, ruleCount: 0, custom: true, name: host };
    state.lists.push(entry);
    const res = await this.updateList(state, id);
    if (!res.ok) return { ok: true, entry, warning: res.error || 'Download failed; the list will be fetched on Update Now' };
    return { ok: true, entry };
  }

  removeList(state, id) {
    const entry = (state.lists || []).find(l => l.id === id);
    if (!entry) return { ok: false, error: 'List not found' };
    if (builtinById(id) && builtinById(id).url === entry.url) return { ok: false, error: 'Built-in lists cannot be removed' };
    state.lists = state.lists.filter(l => l.id !== id);
    this._texts.delete(id);
    this._compiled.delete(id);
    try {
      const files = this._files(id);
      for (const f of [files.text, files.compiled]) { try { fs.unlinkSync(f); } catch {} }
    } catch {}
    return { ok: true };
  }

  // Drop cache files for lists no longer present in state.
  pruneCache(state) {
    try {
      const keep = new Set((state.lists || []).map(l => String(l.id).replace(/[^a-z0-9_-]/gi, '_')));
      if (!fs.existsSync(this.cacheDir)) return;
      for (const f of fs.readdirSync(this.cacheDir)) {
        const m = f.match(/^list-(.+?)(?:\.compiled\.json|\.txt)$/);
        if (m && !keep.has(m[1])) { try { fs.unlinkSync(path.join(this.cacheDir, f)); } catch {} }
      }
    } catch {}
  }
}

module.exports = {
  ListManager, BUILTIN_LISTS, COMPILED_VERSION, MAX_LIST_BYTES, MAX_LIST_LINES, MAX_PARSED_RULES,
};
