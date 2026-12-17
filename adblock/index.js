'use strict';

const path = require('node:path');
const {
  normalizeHost, isValidHostname, hostOfURL, safeURL,
} = require('./util');
const { AdblockEngine } = require('./engine');
const { buildStealthScript } = require('./stealth');
const { pageScriptFor } = require('./scriptlets');
const { parseRules, validateCustomLines, validateSelector, normalizeSelector } = require('./parser');
const {
  defaultState, validateState, loadState, saveState, statePathFor, validateListURL,
  MAX_CUSTOM_RULES, MAX_RULE_LENGTH, MAX_PICKER_PER_HOST,
} = require('./store');
const { ListManager } = require('./lists');
const { BUILTIN_LISTS, builtinById } = require('./builtin-lists');
const { isWhitelistedHost, WHITELIST } = require('./whitelist');

const DEFAULT_AUTO_REFRESH_MS = 6 * 60 * 60 * 1000;
const DEBOUNCE_MS = 150;

class AdblockManager {
  constructor(options = {}) {
    this.dataDir = options.dataDir;
    this.statePath = options.statePath || statePathFor(options.dataDir);
    this.now = options.now || (() => Date.now());
    this.debounceMs = options.debounceMs ?? DEBOUNCE_MS;
    this.onStats = options.onStats || null;
    this.onStateChange = options.onStateChange || null;
    this.whitelistCheck = options.whitelistCheck || isWhitelistedHost;
    this.engine = new AdblockEngine({ whitelistCheck: this.whitelistCheck });
    this.lists = new ListManager({
      dataDir: options.dataDir,
      fetchImpl: options.fetchImpl || null,
      now: this.now,
      allowLocalDev: options.allowLocalDev ?? (process.env.NOVA_ADBLOCK_ALLOW_LOCAL === '1'),
      devHostAllowlist: options.devHostAllowlist || (process.env.NOVA_ADBLOCK_DEV_HOSTS ? process.env.NOVA_ADBLOCK_DEV_HOSTS.split(',') : []),
      timeoutMs: options.listTimeoutMs || 15000,
    });
    this.state = defaultState();
    this.revision = 0;
    this.total = { blocked: 0, surrogated: 0 };
    this.tabs = new Map();
    this._statsTimer = null;
    this._autoTimer = null;
    this._updating = false;
    this._lastUpdateResult = null;
    this._pageConfigCache = new Map();
    this._stealthScripts = new Map();
    this._customCache = new Map();
    this.ready = false;
  }

  init() {
    const loaded = loadState(this.statePath);
    this.state = loaded.state;
    this.loadErrors = loaded.errors || [];
    this._rebuild('init');
    this.ready = true;
    return this;
  }

  _parseCustom(kind) {
    const lines = (this.state.custom && this.state.custom[kind]) || [];
    const key = kind + '\0' + lines.join('\n');
    if (this._customCache.has(key)) return this._customCache.get(key);
    let parsed;
    if (kind === 'network') parsed = parseRules(lines, { custom: true }).network.rules;
    else parsed = parseRules(lines, { custom: true }).cosmetic.rules;
    if (this._customCache.size > 20) this._customCache.clear();
    this._customCache.set(key, parsed);
    return parsed;
  }

  _rebuild(reason) {
    const compiled = this.lists.getCompiledLists(this.state);
    this.engine.rebuild({
      enabled: this.state.enabled,
      sites: this.state.sites,
      lists: compiled,
      customNetwork: this._parseCustom('network'),
      customCosmetic: this._parseCustom('cosmetic'),
      picker: this.state.picker,
    });
    this.revision++;
    this._pageConfigCache.clear();
    this._lastReason = reason;
    return compiled;
  }

  _commit(reason, meta = {}) {
    this._rebuild(reason);
    try { saveState(this.statePath, this.state); }
    catch (e) { this.lastSaveError = e && e.message; }
    if (typeof this.onStateChange === 'function') {
      try { this.onStateChange({ reason, revision: this.revision, ...meta }); } catch {}
    }
  }

  // ── Persistence / state accessors ─────────────────────────────────────────
  getStateForUI() {
    return {
      version: this.state.version,
      enabled: this.state.enabled,
      revision: this.revision,
      lists: (this.state.lists || []).map(l => {
        const builtin = builtinById(l.id);
        return {
          ...l,
          builtin: !!(builtin && builtin.url === l.url),
          name: l.name || (builtin ? builtin.name : l.id),
          categoryLabel: builtin ? builtin.categoryLabel : 'Custom',
        };
      }),
      catalog: BUILTIN_LISTS.map(l => ({ ...l })),
      sites: { ...this.state.sites },
      custom: {
        network: [...(this.state.custom.network || [])],
        cosmetic: [...(this.state.custom.cosmetic || [])],
      },
      picker: Object.fromEntries(Object.entries(this.state.picker || {}).map(([k, v]) => [k, [...v]])),
      stats: this.getStats(),
      updating: this._updating,
      lastUpdateResult: this._lastUpdateResult,
      loadErrors: this.loadErrors || [],
    };
  }

  getTotalStats() { return { ...this.total }; }

  getTabStats(wcId) {
    const t = this.tabs.get(wcId);
    return t ? { ...t } : { blocked: 0, surrogated: 0 };
  }

  getStats() {
    const tabs = {};
    for (const [id, s] of this.tabs) tabs[String(id)] = { ...s };
    return { total: { ...this.total }, tabs };
  }

  resetTabCounters(wcId) {
    if (wcId == null) return;
    if (!this.tabs.has(wcId)) return;
    this.tabs.delete(wcId);
    this._scheduleStats();
  }

  removeTabCounters(wcId) {
    if (wcId == null) return;
    if (!this.tabs.has(wcId)) return;
    this.tabs.delete(wcId);
    this._scheduleStats();
  }

  _count(wcId, blocked, surrogated) {
    if (blocked) {
      this.total.blocked += blocked;
      if (wcId != null) {
        const s = this.tabs.get(wcId) || { blocked: 0, surrogated: 0 };
        s.blocked += blocked; this.tabs.set(wcId, s);
      }
    }
    if (surrogated) {
      this.total.surrogated += surrogated;
      if (wcId != null) {
        const s = this.tabs.get(wcId) || { blocked: 0, surrogated: 0 };
        s.surrogated += surrogated; this.tabs.set(wcId, s);
      }
    }
    this._scheduleStats();
  }

  _scheduleStats() {
    if (this._statsTimer) return;
    const fire = () => {
      this._statsTimer = null;
      if (typeof this.onStats === 'function') {
        try { this.onStats(this.getStats()); } catch {}
      }
    };
    if (!this.debounceMs) { this._statsTimer = setTimeout(fire, 0); if (this._statsTimer.unref) this._statsTimer.unref(); }
    else { this._statsTimer = setTimeout(fire, this.debounceMs); if (this._statsTimer.unref) this._statsTimer.unref(); }
  }

  flushStats() {
    if (this._statsTimer) { clearTimeout(this._statsTimer); this._statsTimer = null; }
    if (typeof this.onStats === 'function') {
      try { this.onStats(this.getStats()); } catch {}
    }
  }

  // ── Request pipeline (called from installSessionHooks) ────────────────────
  handleRequest(details, opts = {}) {
    try {
      if (!details || !this.state.enabled) return null;
      const url = details.url;
      if (typeof url !== 'string' || !/^(https?|wss?):\/\//i.test(url)) return null;
      const u = safeURL(url);
      if (!u) return null;
      const host = normalizeHost(u.hostname);
      if (!host) return null;
      const isMainFrame = details.resourceType === 'mainFrame' || details.resourceType === 'document';
      const pageHost = isMainFrame ? host : normalizeHost(opts.pageHost || '');
      const decision = this.engine.decideNetwork({
        url, host, resourceType: details.resourceType || 'other', pageHost,
      });
      if (decision.action === 'cancel') {
        this._count(details.webContentsId, 1, 0);
        return { cancel: true };
      }
      if (decision.action === 'surrogate' && decision.surrogate && decision.surrogate.dataUrl) {
        this._count(details.webContentsId, 1, 1);
        return { redirectURL: decision.surrogate.dataUrl };
      }
      return null;
    } catch {
      return null;
    }
  }

  // ── Page config (stealth script + cosmetic CSS) ───────────────────────────
  getPageConfig(url) {
    const host = hostOfURL(url);
    const revision = this.revision;
    if (!host || !safeURL(url) || !/^https?:/i.test(url)) {
      return { revision, host: host || '', mode: 'off', enabled: false, stealth: false, stealthScript: '',
        pageScript: '', cosmetic: { css: '', selectors: [], chains: [] } };
    }
    const cacheKey = `${revision}:${host}`;
    const cached = this._pageConfigCache.get(cacheKey);
    if (cached) return cached;
    const mode = this.engine.getSiteMode(host);
    const stealthInfo = this.engine.getStealth(host);
    let stealthScript = '';
    if (stealthInfo.enabled) {
      if (!this._stealthScripts.has(stealthInfo.mode)) {
        this._stealthScripts.set(stealthInfo.mode, buildStealthScript({ mode: stealthInfo.mode }));
      }
      stealthScript = this._stealthScripts.get(stealthInfo.mode);
    }
    const cosmetic = this.engine.getCosmetic(host, mode);
    const config = {
      revision,
      host,
      mode,
      enabled: this.state.enabled,
      stealth: !!stealthInfo.enabled,
      stealthScript,
      pageScript: (this.state.enabled && mode !== 'off') ? pageScriptFor(host) : '',
      cosmetic: {
        css: cosmetic.css || '',
        selectors: cosmetic.selectors || [],
        chains: cosmetic.chains || [],
      },
    };
    if (this._pageConfigCache.size > 1500) this._pageConfigCache.clear();
    this._pageConfigCache.set(cacheKey, config);
    return config;
  }

  // ── Mutations (persist + hot reload) ──────────────────────────────────────
  setEnabled(enabled) {
    const next = enabled === true;
    this.state.enabled = next;
    this._commit('enabled', { stealthChanged: true });
    return { ok: true, revision: this.revision };
  }

  setSiteMode(host, mode) {
    const h = normalizeHost(host);
    if (!h || !isValidHostname(h)) return { ok: false, error: 'Invalid hostname' };
    if (mode == null || mode === 'default' || mode === '') delete this.state.sites[h];
    else if (mode === 'standard' || mode === 'aggressive' || mode === 'off') this.state.sites[h] = { mode };
    else return { ok: false, error: 'Invalid site mode' };
    this._commit('siteMode', { stealthChanged: true, host: h, mode: mode || 'default' });
    return { ok: true, revision: this.revision };
  }

  setListEnabled(id, enabled) {
    if (typeof id !== 'string') return { ok: false, error: 'Invalid list id' };
    const entry = (this.state.lists || []).find(l => l.id === id);
    if (!entry) return { ok: false, error: 'List not found' };
    entry.enabled = enabled === true;
    this._commit('lists', { stealthChanged: false });
    return { ok: true, revision: this.revision };
  }

  validateCustom(kind, textOrLines) {
    if (kind !== 'network' && kind !== 'cosmetic') return { ok: false, errors: [{ line: 0, message: 'Unknown rule type' }], count: 0 };
    return validateCustomLines(kind, textOrLines);
  }

  _normalizeCustomLines(lines) {
    const arr = Array.isArray(lines) ? lines : String(lines == null ? '' : lines).split(/\r?\n/);
    const out = [];
    const seen = new Set();
    for (const raw of arr) {
      if (typeof raw !== 'string') continue;
      const line = raw.replace(/^\uFEFF/, '').trim();
      if (!line) continue;
      if (line.length > MAX_RULE_LENGTH) continue;
      if (seen.has(line)) continue;
      seen.add(line);
      out.push(line);
      if (out.length >= MAX_CUSTOM_RULES) break;
    }
    return out;
  }

  setCustomRules(kind, lines) {
    if (kind !== 'network' && kind !== 'cosmetic') return { ok: false, error: 'Unknown rule type', errors: [] };
    if (lines != null && !Array.isArray(lines) && typeof lines !== 'string') return { ok: false, error: 'Invalid rules payload', errors: [] };
    const normalized = this._normalizeCustomLines(lines);
    if (normalized.length > MAX_CUSTOM_RULES) return { ok: false, error: `Maximum ${MAX_CUSTOM_RULES} rules`, errors: [] };
    const validation = validateCustomLines(kind, normalized);
    if (!validation.ok) return { ok: false, error: 'Invalid rules', errors: validation.errors };
    this.state.custom[kind] = normalized;
    this._commit('custom', { stealthChanged: false, kind });
    return { ok: true, revision: this.revision, count: normalized.length };
  }

  addPickerRule(host, rawSelector) {
    const h = normalizeHost(host);
    if (!h || !isValidHostname(h)) return { ok: false, error: 'Invalid hostname' };
    const selector = normalizeSelector(rawSelector);
    if (typeof rawSelector !== 'string' || rawSelector.length > 2048) return { ok: false, error: 'Invalid selector payload' };
    const err = validateSelector(selector);
    if (err) return { ok: false, error: err };
    const list = Array.isArray(this.state.picker[h]) ? this.state.picker[h] : [];
    if (!list.includes(selector)) {
      if (list.length >= MAX_PICKER_PER_HOST) return { ok: false, error: 'Too many picked rules for this site' };
      list.push(selector);
    }
    this.state.picker[h] = list;
    this._commit('picker', { stealthChanged: false, host: h });
    return { ok: true, selector, revision: this.revision };
  }

  clearPickerRules(host) {
    const h = normalizeHost(host);
    if (!h || !isValidHostname(h)) return { ok: false, error: 'Invalid hostname' };
    if (this.state.picker[h]) {
      delete this.state.picker[h];
      this._commit('picker', { stealthChanged: false, host: h });
    }
    return { ok: true, revision: this.revision };
  }

  async addUserList(url) {
    const res = await this.lists.addUserList(this.state, url);
    if (res.ok) {
      this.lists.pruneCache(this.state);
      this._commit('lists', { stealthChanged: false });
    }
    return res;
  }

  removeList(id) {
    const res = this.lists.removeList(this.state, id);
    if (res.ok) {
      this.lists.pruneCache(this.state);
      this._commit('lists', { stealthChanged: false });
    }
    return res;
  }

  async updateAllLists() {
    if (this._updating) return { ok: false, busy: true, results: [], errors: [] };
    this._updating = true;
    let results = [];
    try {
      results = await this.lists.updateAll(this.state);
    } finally {
      this._updating = false;
    }
    this._lastUpdateResult = { at: this.now(), results };
    this._commit('lists', { stealthChanged: false });
    return { ok: results.every(r => r.ok), results, errors: results.filter(r => !r.ok).map(r => ({ id: r.id, error: r.error })) };
  }

  startAutoRefresh(intervalMs = DEFAULT_AUTO_REFRESH_MS, options = {}) {
    this.stopAutoRefresh();
    const period = Math.max(60000, intervalMs);
    const initialDelayMs = Math.max(0, Number.isFinite(options.initialDelayMs) ? options.initialDelayMs : 3000);
    const startPeriodic = () => {
      if (this._autoTimer) clearInterval(this._autoTimer);
      this._autoTimer = setInterval(() => {
        this.updateAllLists().catch(() => {});
      }, period);
      if (this._autoTimer.unref) this._autoTimer.unref();
    };
    const stale = (this.state.lists || []).some(l => l.enabled !== false &&
      (!l.lastUpdated || (this.now() - l.lastUpdated) > intervalMs));
    if (stale) {
      // Fetch bundled list updates shortly after startup so full cosmetic and
      // network rules (not just the offline seed) become active automatically.
      this._autoInitialTimer = setTimeout(() => {
        this._autoInitialTimer = null;
        this.updateAllLists().catch(() => {}).finally(startPeriodic);
      }, initialDelayMs);
      if (this._autoInitialTimer.unref) this._autoInitialTimer.unref();
      return this._autoInitialTimer;
    }
    startPeriodic();
    return this._autoTimer;
  }

  stopAutoRefresh() {
    if (this._autoInitialTimer) { clearTimeout(this._autoInitialTimer); this._autoInitialTimer = null; }
    if (this._autoTimer) { clearInterval(this._autoTimer); this._autoTimer = null; }
  }

  dispose() {
    this.stopAutoRefresh();
    if (this._statsTimer) { clearTimeout(this._statsTimer); this._statsTimer = null; }
  }
}

function createManager(options) {
  return new AdblockManager(options);
}

module.exports = {
  AdblockManager, createManager, WHITELIST, isWhitelistedHost, BUILTIN_LISTS,
  AdblockEngine, ListManager, defaultState, validateState, loadState, saveState,
  validateListURL, buildStealthScript, parseRules, validateCustomLines,
};
