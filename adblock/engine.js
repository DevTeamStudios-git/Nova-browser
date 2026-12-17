'use strict';

const {
  normalizeHost, hostMatches, hostSuffixes, isThirdParty, hostOfURL,
} = require('./util');
const { mapResourceType, validateSelector } = require('./parser');
const { isWhitelistedHost } = require('./whitelist');

// ─────────────────────────────────────────────────────────────────────────────
// Surrogate payloads (200 OK data: URLs with the right MIME, so onerror and
// network-error detectors never observe ERR_BLOCKED_BY_CLIENT).
// ─────────────────────────────────────────────────────────────────────────────
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';

const SURROGATES = {
  script: {
    mime: 'application/javascript',
    body: '/* surrogate */\n(function(){})();\n',
  },
  stylesheet: {
    mime: 'text/css',
    body: '/* surrogate */\n',
  },
  xhr: {
    mime: 'application/json',
    body: '{}',
  },
  image: {
    mime: 'image/png',
    body: null,
    base64: PNG_1X1,
  },
};

const SURROGATE_TYPES = new Set(['script', 'image', 'stylesheet', 'xhr', 'fetch']);

function dataURLFor(resourceType) {
  const kind = resourceType === 'fetch' ? 'xhr' : resourceType;
  const s = SURROGATES[kind];
  if (!s) return null;
  if (s.base64) return `data:${s.mime};base64,${s.base64}`;
  return `data:${s.mime};charset=utf-8,${encodeURIComponent(s.body)}`;
}

function surrogateFor(resourceType) {
  if (!SURROGATE_TYPES.has(resourceType)) return null;
  const kind = resourceType === 'fetch' ? 'xhr' : resourceType;
  const s = SURROGATES[kind];
  if (!s) return null;
  return { mime: s.mime, body: s.body, dataUrl: dataURLFor(resourceType) };
}

const CANONICAL_TYPES = new Set(['document', 'subdocument', 'script', 'image', 'stylesheet', 'font',
  'media', 'websocket', 'xhr', 'fetch', 'ping', 'other']);

function canonicalType(t) {
  if (CANONICAL_TYPES.has(t)) return t;
  return mapResourceType(t);
}

// ─────────────────────────────────────────────────────────────────────────────
// Indexed network ruleset (trie-like hostname suffix map + token map + small
// fallback bucket). Per-request checks never scan the raw rule list.
// ─────────────────────────────────────────────────────────────────────────────
const GENERIC_TOKENS = new Set(['http', 'https', 'www', 'com', 'net', 'org', 'html', 'index', 'php', 'css']);

function indexTokenFor(pattern) {
  let p = String(pattern || '').toLowerCase();
  p = p.replace(/^\|\|/, '').replace(/^\|/, '');
  p = p.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  const tokens = p.match(/[a-z0-9]{3,}/g) || [];
  let best = '';
  for (const t of tokens) {
    if (GENERIC_TOKENS.has(t)) continue;
    if (t.length > best.length) best = t;
  }
  if (best.length >= 4) return best;
  if (best.length === 3 && tokens.length <= 2) return best;
  return '';
}

class NetworkRuleset {
  constructor(plainRules = [], { listId = '' } = {}) {
    this.listId = listId;
    this.rules = plainRules.map((r, i) => ({
      ...r,
      index: i,
      re: r.re || new RegExp(r.regexSource, r.regexFlags || ''),
    }));
    this.hostMap = new Map();
    this.tokenMap = new Map();
    this.fallback = [];
    this._seen = new Int32Array(this.rules.length);
    this._tick = 0;
    for (const rule of this.rules) {
      if (rule.domainHost && rule.literalHost) {
        let arr = this.hostMap.get(rule.domainHost);
        if (!arr) { arr = []; this.hostMap.set(rule.domainHost, arr); }
        arr.push(rule.index);
        continue;
      }
      const token = indexTokenFor(rule.pattern);
      if (token) {
        let arr = this.tokenMap.get(token);
        if (!arr) { arr = []; this.tokenMap.set(token, arr); }
        arr.push(rule.index);
      } else {
        this.fallback.push(rule.index);
      }
    }
  }

  _optionsMatch(rule, ctx) {
    const o = rule.options || {};
    const type = ctx.resourceType;
    if (o.types && !o.types.includes(type)) return false;
    if (o.notTypes && o.notTypes.includes(type)) return false;
    if (o.thirdParty === true && !ctx.thirdParty) return false;
    if (o.thirdParty === false && ctx.thirdParty) return false;
    const dom = o.domains;
    if (dom && (dom.include.length || dom.exclude.length)) {
      const pageHost = ctx.pageHost || '';
      if (!pageHost) {
        if (dom.include.length) return false;
      } else {
        if (dom.include.length && !dom.include.some(d => hostMatches(pageHost, d) || hostMatches(ctx.host, d) && ctx.isMainFrame)) return false;
        if (dom.exclude.length && dom.exclude.some(d => hostMatches(pageHost, d))) return false;
      }
    }
    return true;
  }

  match(ctx) {
    if (!this.rules.length) return null;
    const url = ctx.url;
    if (typeof url !== 'string') return null;
    const host = ctx.host || '';
    const tick = (this._tick = (this._tick + 1) | 0);
    if (tick === 0) { this._seen.fill(0); this._tick = 1; }
    const seen = this._seen;
    const candidates = [];
    const add = i => { if (seen[i] !== tick) { seen[i] = tick; candidates.push(i); } };

    // 1. Hostname suffix map (literal domain-anchored rules)
    for (const suffix of hostSuffixes(host)) {
      const arr = this.hostMap.get(suffix);
      if (arr) for (let k = 0; k < arr.length; k++) add(arr[k]);
    }
    // 2. Token map (looked up from alphanumeric segments of the URL)
    if (this.tokenMap.size) {
      const lower = url.toLowerCase();
      const segs = lower.match(/[a-z0-9]+/g);
      if (segs) {
        for (let s = 0; s < segs.length; s++) {
          const arr = this.tokenMap.get(segs[s]);
          if (arr) for (let k = 0; k < arr.length; k++) add(arr[k]);
        }
      }
    }
    // 3. Fallback (rules with no usable literal)
    for (let k = 0; k < this.fallback.length; k++) add(this.fallback[k]);

    let blockRule = null;
    for (let c = 0; c < candidates.length; c++) {
      const rule = this.rules[candidates[c]];
      if (!rule.re.test(url)) continue;
      if (!this._optionsMatch(rule, ctx)) continue;
      if (rule.exception) return { matched: true, exception: true, rule };
      if (!blockRule) blockRule = rule;
    }
    if (blockRule) return { matched: true, exception: false, rule: blockRule };
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Cosmetic rules
// ─────────────────────────────────────────────────────────────────────────────
function cosmeticApplies(rule, host) {
  const d = rule.domains;
  if (d.exclude && d.exclude.some(x => hostMatches(host, x))) return false;
  if (d.include && d.include.length && !d.include.some(x => hostMatches(host, x))) return false;
  return true;
}

class CosmeticList {
  constructor(rules = [], listId = '') {
    this.listId = listId;
    this.rules = rules;
  }
  forHost(host) {
    const hides = new Set(), exceptions = new Set();
    for (const rule of this.rules) {
      if (!cosmeticApplies(rule, host)) continue;
      (rule.exception ? exceptions : hides).add(rule.selector);
    }
    return { hides, exceptions };
  }
}

function cssForSelectors(selectors) {
  // `display:none !important` hides the node; height:0 + overflow:hidden collapse
  // empty ad slots so their reserved whitespace disappears too.
  const decl = 'display:none!important;height:0!important;overflow:hidden!important;';
  return selectors.map(s => `${s}{${decl}}`).join('\n');
}

const MAX_COSMETIC_CACHE = 1500;

// ─────────────────────────────────────────────────────────────────────────────
// Engine
// ─────────────────────────────────────────────────────────────────────────────
class AdblockEngine {
  constructor({ whitelistCheck = isWhitelistedHost } = {}) {
    this.whitelistCheck = whitelistCheck;
    this.revision = 0;
    this.enabled = true;
    this.sites = {};
    this.lists = [];
    this.customNetwork = new NetworkRuleset([]);
    this.customCosmetic = new CosmeticList([]);
    this.picker = {};
    this._compiledLists = new Map(); // cache key → { ruleset, cosmetic }
    this._cosmeticCache = new Map();
  }

  // lists: [{ id, enabled, version, networkRules, cosmeticRules }] in UI order
  rebuild({ enabled = true, sites = {}, lists = [], customNetwork = [], customCosmetic = [], picker = {} } = {}) {
    this.enabled = enabled !== false;
    this.sites = sites || {};
    this.picker = picker || {};
    this.revision++;
    this._cosmeticCache.clear();
    this.customNetwork = new NetworkRuleset(customNetwork, { listId: 'custom' });
    this.customCosmetic = new CosmeticList(customCosmetic, 'custom');
    const nextLists = [];
    const nextCache = new Map();
    for (const l of lists) {
      const key = `${l.id}:${l.version}`;
      let compiled = this._compiledLists.get(key) || nextCache.get(key);
      if (!compiled) {
        compiled = {
          ruleset: new NetworkRuleset(l.networkRules || [], { listId: l.id }),
          cosmetic: new CosmeticList(l.cosmeticRules || [], l.id),
        };
      }
      nextCache.set(key, compiled);
      nextLists.push({ id: l.id, enabled: l.enabled !== false, ...compiled });
    }
    this._compiledLists = nextCache;
    this.lists = nextLists;
  }

  getSiteOverride(host) {
    const h = normalizeHost(host);
    if (!h) return null;
    for (const suffix of hostSuffixes(h)) {
      const entry = this.sites[suffix];
      if (entry && (entry.mode === 'standard' || entry.mode === 'aggressive' || entry.mode === 'off')) return { host: suffix, mode: entry.mode };
    }
    return null;
  }

  getSiteMode(host) {
    if (!this.enabled) return 'off';
    const ov = this.getSiteOverride(host);
    return ov ? ov.mode : 'standard';
  }

  // Stealth runs for active, non-allowlisted sites.
  getStealth(host) {
    const h = normalizeHost(host);
    if (!this.enabled || !h) return { mode: 'off', enabled: false };
    const mode = this.getSiteMode(h);
    if (mode === 'off') return { mode: 'off', enabled: false };
    if (this.whitelistCheck(h)) return { mode: 'off', enabled: false, whitelisted: true };
    return { mode, enabled: true };
  }

  isWhitelisted(host) { return this.whitelistCheck(normalizeHost(host)); }

  decideNetwork(input) {
    const url = input && typeof input.url === 'string' ? input.url : '';
    if (!url) return { action: 'allow', reason: 'invalid' };
    if (!this.enabled) return { action: 'allow', reason: 'disabled' };
    const parsedHost = hostOfURL(url);
    const host = normalizeHost(input.host || parsedHost);
    const resourceType = canonicalType(input.resourceType || 'other');
    const isMainFrame = resourceType === 'document';
    const pageHost = normalizeHost(input.pageHost || (isMainFrame ? host : ''));
    const ctx = {
      url, host, pageHost, resourceType,
      thirdParty: isThirdParty(host, pageHost),
      isMainFrame,
    };
    const mode = this.getSiteMode(pageHost || host);

    // Rank 1: explicit user custom rules always win.
    const cm = this.customNetwork.match(ctx);
    if (cm) {
      if (cm.exception) return { action: 'allow', reason: 'custom-exception', source: 'custom', rule: cm.rule, mode };
      return this._blockDecision(cm.rule, { source: 'custom', listId: 'custom', mode, resourceType });
    }

    // Rank 2: site mode Off short-circuits everything below (lists + WHITELIST).
    if (mode === 'off') return { action: 'allow', reason: 'site-off', mode };

    // Rank 4: enabled filter lists in UI order; exceptions override within a list.
    for (const l of this.lists) {
      if (!l.enabled) continue;
      const m = l.ruleset.match(ctx);
      if (m) {
        if (m.exception) return { action: 'allow', reason: 'list-exception', source: 'list', listId: l.id, rule: m.rule, mode };
        return this._blockDecision(m.rule, { source: 'list', listId: l.id, mode, resourceType });
      }
    }

    // Rank 5: default whitelist allows.
    if (this.whitelistCheck(host)) return { action: 'allow', reason: 'whitelist', mode };

    // Rank 6: fallback allow.
    return { action: 'allow', reason: 'default', mode };
  }

  _blockDecision(rule, { source, listId, mode, resourceType }) {
    const base = { source, listId, rule, mode, resourceType, category: rule.surrogateCategory || null };
    if (rule.surrogateEligible && SURROGATE_TYPES.has(resourceType)) {
      const surrogate = surrogateFor(resourceType);
      if (surrogate) return { ...base, action: 'surrogate', surrogate };
    }
    return { ...base, action: 'cancel' };
  }

  // Returns { css, selectors, chains } for the given host and effective mode.
  getCosmetic(host, mode) {
    const h = normalizeHost(host);
    if (!h || !this.enabled) return { css: '', selectors: [], chains: [] };
    const m = mode || this.getSiteMode(h);
    const cacheKey = `${this.revision}:${m}:${h}`;
    const cached = this._cosmeticCache.get(cacheKey);
    if (cached) return cached;

    // Custom cosmetic rules (always win, even in Off mode).
    const custom = this.customCosmetic.forHost(h);
    const blockedByCustomException = new Set(custom.exceptions);

    let active = new Set();
    if (m !== 'off') {
      const blockedByListException = new Set();
      // Lists in UI order; an exception in a higher-priority list removes the
      // selector and prevents lower-priority lists from re-adding it.
      for (const l of this.lists) {
        if (!l.enabled) continue;
        const { hides, exceptions } = l.cosmetic.forHost(h);
        for (const ex of exceptions) {
          blockedByListException.add(ex);
          active.delete(ex);
        }
        for (const sel of hides) {
          if (!blockedByListException.has(sel)) active.add(sel);
        }
      }
    }
    // Custom exceptions also remove list hides; custom hides re-add unless
    // explicitly excepted by a custom exception.
    for (const ex of custom.exceptions) active.delete(ex);
    for (const sel of custom.hides) if (!blockedByCustomException.has(sel)) active.add(sel);
    // Picker-generated rules are explicit user rules: applied on their host (and
    // subdomains) unless a custom cosmetic exception removes that selector.
    for (const [key, list] of Object.entries(this.picker || {})) {
      if (!hostMatches(h, key) || !Array.isArray(list)) continue;
      for (const sel of list) {
        if (typeof sel !== 'string') continue;
        if (!blockedByCustomException.has(sel)) active.add(sel);
      }
    }

    const selectors = [];
    const chains = [];
    for (const sel of active) {
      if (typeof sel !== 'string') continue;
      if (validateSelector(sel)) continue;
      if (sel.includes('>>>')) chains.push(sel);
      else selectors.push(sel);
      if (selectors.length >= 2500) break;
    }
    const result = { css: cssForSelectors(selectors), selectors, chains };
    if (this._cosmeticCache.size >= MAX_COSMETIC_CACHE) this._cosmeticCache.clear();
    this._cosmeticCache.set(cacheKey, result);
    return result;
  }
}

module.exports = {
  AdblockEngine, NetworkRuleset, CosmeticList, SURROGATE_TYPES, SURROGATES,
  surrogateFor, dataURLFor, cssForSelectors, indexTokenFor, PNG_1X1,
};
