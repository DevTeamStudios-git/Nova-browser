'use strict';

const { normalizeHost, isValidHostname, escapeRegExp } = require('./util');

// ─────────────────────────────────────────────────────────────────────────────
// Curated allowlist for global cosmetic rules (`##selector` with no hostname).
// Only unambiguously ad-specific selectors may hide elements on every site.
// ─────────────────────────────────────────────────────────────────────────────
const GLOBAL_COSMETIC_ALLOWLIST = new Set([
  '.adsbox', '#ad-banner', '.ad-banner', '.ad-placement', '.adsbygoogle',
  'ins.adsbygoogle', '.advertisement', '.ad-slot', '.ad-container', '.ad-wrapper',
  '.ad-unit', '.ad-box', '.ad-label', '.ad-overlay', '.sponsored', '.sponsored-ad',
  '.sponsored-content', '.ads', '#ads', '.ads-container', '.ads-wrapper', '.google-ads',
  '[id^="google_ads_iframe"]', 'iframe[id^="google_ads_iframe"]',
  'iframe[name^="google_ads_iframe"]', '[data-ad-slot]', '[data-ad-client]',
  '[id^="div-gpt-ad"]', '.ad-slot-container', 'div[id^="google_ads_iframe"]',
  // Common ad container naming conventions
  '.ad-holder', '.ad-space', '.ad-zone', '.ad-area', '.ad-section', '.ad-inline',
  '.ad-incontent', '.ad-rectangle', '.ad-leaderboard', '.ad-skyscraper', '.ad-mpu',
  '.ad-native', '.ad-promo', '.ad-sponsored', '.ad-widget', '.ad-header', '.ad-footer',
  '.ad-side', '.ad-sidebar', '.ad-left', '.ad-right', '.ad-center', '.ad-banner-wrap',
  '.adbox', '.advert', '.adverts', '.advert-container', '.advert-wrapper', '.adv-banner',
  '.adsense', '.ads-banner', '.ads-top', '.ads-bottom', '.ads-sidebar', '.ads-holder',
  '.ads-space', '.ads-zone', '.ads-section', '.ads-inline', '.adsense-container',
  '.google-ad', '.google-ads-container', '.google-ad-container', '.google-ad-wrapper',
  '.sponsored-label', '.sponsored-post', '.sponsored-box', '.sponsored-banner',
  '.promoted', '.promoted-content', '.promoted-post', '.native-ad', '.native-advertisement',
  '.banner-ad', '.banner-ads', '.banner-advert', '.banner-advertisement',
  '.top-ad', '.bottom-ad', '.sidebar-ad', '.incontent-ad', '.inline-ad',
  '.leaderboard-ad', '.mpu-ad', '.rectangle-ad', '.skyscraper-ad', '.sticky-ad',
  '.floating-ad', '.overlay-ad', '.text-ad', '.text-ads', '.text-advertisement',
  '.image-ad', '.video-ad', '.video-ads',
  // Native ad widgets / iframes from known ad networks
  '.taboola-container', '.trc_related_container', '.OUTBRAIN', '.outbrain-widget',
  '.mgid-widget', '.zergnet',
  '[id^="taboola-"]', '[id^="outbrain_widget"]', '[id^="mgid_"]', '[id^="zergnet-widget"]',
  '[data-ad]', '[data-google-query-id]', 'div[id^="div-gpt-ad"]',
  'iframe[src*="doubleclick.net"]', 'iframe[src*="googlesyndication.com"]',
  'iframe[src*="googleadservices.com"]', 'iframe[src*="amazon-adsystem.com"]',
  'iframe[src*="taboola.com"]', 'iframe[src*="outbrain.com"]',
  'iframe[src*="criteo"]', 'iframe[src*="adnxs.com"]', 'iframe[src*="pubmatic.com"]',
  '[aria-label="Advertisement"]',
]);

const RESOURCE_TYPE_ALIASES = {
  script: ['script'],
  image: ['image'],
  stylesheet: ['stylesheet'],
  css: ['stylesheet'],
  xmlhttprequest: ['xhr', 'fetch'],
  xhr: ['xhr', 'fetch'],
  fetch: ['xhr', 'fetch'],
  subdocument: ['subdocument'],
  frame: ['subdocument'],
  document: ['document'],
  doc: ['document'],
  font: ['font'],
  media: ['media'],
  websocket: ['websocket'],
  other: ['other'],
  object: ['other'],
  ping: ['ping'],
  beacon: ['ping'],
};

// Electron webRequest resourceType → canonical type used by the engine.
function mapResourceType(t) {
  switch (t) {
    case 'mainFrame': return 'document';
    case 'subFrame': return 'subdocument';
    case 'stylesheet': return 'stylesheet';
    case 'script': return 'script';
    case 'image': return 'image';
    case 'font': return 'font';
    case 'object': return 'other';
    case 'xhr': return 'xhr';
    case 'ping': case 'cspReport': return 'ping';
    case 'media': return 'media';
    case 'webSocket': return 'websocket';
    default: return 'other';
  }
}

// Surrogate-eligible ad-tech / analytics endpoints. A matched rule is in the
// surrogate-eligible category when its target host (or pattern) belongs here.
const SURROGATE_HOSTS = [
  ['google-analytics.com', 'google-analytics'],
  ['googletagmanager.com', 'google-tag'],
  ['googletagservices.com', 'google-tag'],
  ['googlesyndication.com', 'google-syndication'],
  ['googleadservices.com', 'google-ads'],
  ['doubleclick.net', 'doubleclick'],
  ['criteo.com', 'criteo'], ['criteo.net', 'criteo'],
  ['prebid.org', 'prebid'], ['prebid.com', 'prebid'],
  ['adnxs.com', 'ad-tech-beacon'], ['adsrvr.org', 'ad-tech-beacon'],
  ['pubmatic.com', 'ad-tech-beacon'], ['rubiconproject.com', 'ad-tech-beacon'],
  ['openx.net', 'ad-tech-beacon'], ['taboola.com', 'ad-tech-beacon'],
  ['outbrain.com', 'ad-tech-beacon'], ['scorecardresearch.com', 'ad-tech-beacon'],
  ['comscore.com', 'ad-tech-beacon'], ['quantserve.com', 'ad-tech-beacon'],
  ['hotjar.com', 'ad-tech-beacon'], ['mixpanel.com', 'ad-tech-beacon'],
  ['segment.io', 'ad-tech-beacon'], ['amplitude.com', 'ad-tech-beacon'],
  ['amazon-adsystem.com', 'ad-tech-beacon'], ['adform.net', 'ad-tech-beacon'],
  ['moatads.com', 'ad-tech-beacon'], ['adsafeprotected.com', 'ad-tech-beacon'],
  ['adroll.com', 'ad-tech-beacon'], ['bidswitch.net', 'ad-tech-beacon'],
  ['casalemedia.com', 'ad-tech-beacon'], ['ads.twitter.com', 'ad-tech-beacon'],
  ['analytics.tiktok.com', 'ad-tech-beacon'], ['px.ads.linkedin.com', 'ad-tech-beacon'],
  ['connect.facebook.net', 'ad-tech-beacon'], ['facebook.net', 'ad-tech-beacon'],
];

const SURROGATE_PATH_HINTS = [
  ['adsbygoogle.js', 'google-syndication'],
  ['google-analytics.com', 'google-analytics'],
  ['google-analytics', 'google-analytics'],
  ['googletagmanager.com', 'google-tag'],
  ['doubleclick.net', 'doubleclick'],
  ['criteo', 'criteo'],
  ['prebid', 'prebid'],
];

function surrogateCategoryFor(host, rawPattern) {
  const h = normalizeHost(host || '');
  if (h) {
    for (const [suffix, cat] of SURROGATE_HOSTS) {
      if (h === suffix || h.endsWith('.' + suffix)) return cat;
    }
    if (h.split('.').some(l => l.startsWith('prebid'))) return 'prebid';
  }
  const p = String(rawPattern || '').toLowerCase();
  for (const [hint, cat] of SURROGATE_PATH_HINTS) {
    if (p.includes(hint)) return cat;
  }
  return null;
}

// Extract a literal hostname from a network pattern, if it has one.
function extractPatternHost(pattern) {
  let p = pattern;
  let domainAnchor = false;
  if (p.startsWith('||')) { domainAnchor = true; p = p.slice(2); }
  else if (p.startsWith('|')) p = p.slice(1);
  p = p.replace(/^(?:[a-z][a-z0-9+.-]*:\/\/)?/i, '');
  if (!domainAnchor && !/^[a-z0-9*_.-]+\.[a-z]{2,}(?:[:\/^$|]|$)/i.test(p)) return { host: '', literalHost: false };
  const m = p.match(/^([a-z0-9*_.-]+)/i);
  if (!m) return { host: '', literalHost: false };
  let candidate = m[1].toLowerCase().replace(/\.$/, '');
  // A hostname must end at a host boundary (separator, wildcard, anchor, end, port, slash)
  const rest = p.slice(m[1].length);
  if (rest && !/^[\/^:$|*?#]/.test(rest)) return { host: '', literalHost: false };
  if (candidate.includes('*')) {
    candidate = candidate.replace(/^\*\./, '');
    if (candidate.includes('*') || !isValidHostname(candidate)) return { host: '', literalHost: false };
    return { host: candidate, literalHost: false };
  }
  if (!candidate.includes('.') || !isValidHostname(candidate)) return { host: '', literalHost: false };
  return { host: candidate, literalHost: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Network rule parsing
// ─────────────────────────────────────────────────────────────────────────────

const SUPPORTED_TYPE_OPTS = new Set(Object.keys(RESOURCE_TYPE_ALIASES));
// Options we understand well enough to keep the rule. Unknown options cause the
// rule to be skipped (safe: never over-blocks because of an option we ignored).
const PASS_OPTS = new Set(['important', 'match-case', 'all', 'third-party', '3p', 'first-party', '1p',
  '~third-party', '~first-party', '~3p', '~1p', 'domain', 'from', '~all']);
const SKIP_OPTS = new Set(['badfilter', 'redirect', 'redirect-rule', 'csp', 'removeparam', 'header', 'permissions',
  'method', 'denyallow', 'to', 'popup', 'elemhide', 'generichide', 'genericblock', 'specifichide',
  'empty', 'mp4', 'inline-script', 'inline-font', 'cname', 'rewrite', 'replace', 'uritransform', 'jsonprune']);

function buildPatternRegex(pattern, opts) {
  let p = pattern;
  let prefix = '';
  let suffix = '';
  let domainAnchor = false;
  if (p.startsWith('||')) { domainAnchor = true; p = p.slice(2); }
  else if (p.startsWith('|')) { p = p.slice(1); prefix = '^'; }
  if (p.endsWith('|') && !p.endsWith('\\|')) { p = p.slice(0, -1); suffix = '$'; }
  if (!p) return null;
  if (domainAnchor) prefix += '^[a-z][a-z0-9+.\\-]*:\\/\\/(?:[^\\/?#]*\\.)?';
  let body = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*') body += '.*';
    else if (c === '^') body += '(?:[^a-zA-Z0-9_.\\-%]|$)';
    else body += escapeRegExp(c);
  }
  return { source: prefix + body + suffix, flags: opts.matchCase ? '' : 'i', domainAnchor };
}

// Returns { ok, rule } or { ok:false, skipped, error }
function parseNetworkRule(rawLine, { lineNo = 0, custom = false } = {}) {
  const line = String(rawLine == null ? '' : rawLine).replace(/^\uFEFF/, '').trim();
  if (!line || line.startsWith('!') || line.startsWith('[')) return { ok: false, skipped: true, blank: true };
  if (line.length > 4096) return { ok: false, error: `Line ${lineNo}: rule is too long` };

  let body = line;
  let exception = false;
  if (body.startsWith('@@')) { exception = true; body = body.slice(2); }

  // Options: `$` followed by option-list characters at the end.
  let optionsPart = '';
  const dollar = body.lastIndexOf('$');
  if (dollar > 0) {
    const tail = body.slice(dollar + 1);
    if (tail && /^[a-z0-9~_,=|.\-]+$/i.test(tail) && body[dollar - 1] !== '\\') {
      optionsPart = tail;
      body = body.slice(0, dollar);
    }
  }
  if (!body) return { ok: false, error: `Line ${lineNo}: empty pattern` };
  if (body.startsWith('##') || body.startsWith('#@#') || body.includes('##')) {
    return { ok: false, error: `Line ${lineNo}: not a valid network rule` };
  }

  const opts = {
    types: null, notTypes: [], domains: { include: [], exclude: [] },
    thirdParty: null, matchCase: false, important: false,
  };

  if (optionsPart) {
    for (const rawOpt of optionsPart.split(',')) {
      const opt = rawOpt.trim().toLowerCase();
      if (!opt) continue;
      if (SKIP_OPTS.has(opt) || opt.startsWith('denyallow=')) return { ok: false, skipped: true, error: `Line ${lineNo}: unsupported option "${opt}"` };
      if (opt === 'domain' || opt.startsWith('domain=') || opt === 'from' || opt.startsWith('from=')) {
        const eq = opt.indexOf('=');
        if (eq < 0) return { ok: false, error: `Line ${lineNo}: option "${opt}" needs a value` };
        const val = rawOpt.trim().slice(eq + 1);
        if (!val) continue;
        for (const part of val.split('|')) {
          const neg = part.startsWith('~');
          const dom = normalizeHost(neg ? part.slice(1) : part);
          if (!dom) continue;
          if (dom.includes('*') || !isValidHostname(dom)) {
            if (custom) return { ok: false, error: `Line ${lineNo}: invalid domain "${part}"` };
            return { ok: false, skipped: true };
          }
          (neg ? opts.domains.exclude : opts.domains.include).push(dom);
        }
        if (!opts.domains.include.length && !opts.domains.exclude.length) {
          return { ok: false, error: `Line ${lineNo}: option "${opt}" has no valid domains` };
        }
        continue;
      }
      if (opt === 'third-party' || opt === '3p') { opts.thirdParty = true; continue; }
      if (opt === 'first-party' || opt === '1p' || opt === '~third-party') { opts.thirdParty = false; continue; }
      if (opt === 'important') { opts.important = true; continue; }
      if (opt === 'match-case') { opts.matchCase = true; continue; }
      if (opt === 'all') { opts.types = null; continue; }
      if (opt === '~all') { opts.notTypes.push(...['document', 'subdocument', 'script', 'image', 'stylesheet', 'font', 'media', 'websocket', 'xhr', 'fetch', 'ping', 'other']); continue; }
      const neg = opt.startsWith('~');
      const name = neg ? opt.slice(1) : opt;
      if (SUPPORTED_TYPE_OPTS.has(name)) {
        const types = RESOURCE_TYPE_ALIASES[name];
        if (neg) opts.notTypes.push(...types);
        else {
          if (!opts.types) opts.types = [];
          for (const t of types) if (!opts.types.includes(t)) opts.types.push(t);
        }
        continue;
      }
      if (PASS_OPTS.has(opt)) continue;
      // Unknown/unsupported option: skip the rule entirely (never over-block).
      if (custom) return { ok: false, error: `Line ${lineNo}: unsupported option "${opt}"` };
      return { ok: false, skipped: true };
    }
  }

  // Pattern syntax sanity: only `*`, `^`, and `|` anchors are special.
  const pattern = body;
  if (/[\x00-\x1f\x7f]/.test(pattern)) return { ok: false, error: `Line ${lineNo}: control character in pattern` };
  // Clean up empty type lists
  const types = opts.types && opts.types.length ? [...new Set(opts.types)] : null;
  if (types && opts.notTypes.length) {
    const not = new Set(opts.notTypes);
    const filtered = types.filter(t => !not.has(t));
    opts.types = filtered.length ? filtered : ['__never__'];
  } else {
    opts.types = types;
  }
  opts.notTypes = [...new Set(opts.notTypes)];

  const built = buildPatternRegex(pattern, { matchCase: opts.matchCase });
  if (!built) return { ok: false, error: `Line ${lineNo}: invalid pattern` };
  // Validate regex compiles
  try { new RegExp(built.source, built.flags); }
  catch { return { ok: false, error: `Line ${lineNo}: invalid rule pattern` }; }

  const hostInfo = extractPatternHost(pattern);
  const surrogateCategory = surrogateCategoryFor(hostInfo.host, pattern);

  return {
    ok: true,
    rule: {
      raw: line, exception, pattern, domainAnchor: built.domainAnchor,
      regexSource: built.source, regexFlags: built.flags,
      domainHost: hostInfo.host, literalHost: hostInfo.literalHost,
      options: opts, surrogateCategory, surrogateEligible: !!surrogateCategory,
      important: opts.important,
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Cosmetic rule parsing
// ─────────────────────────────────────────────────────────────────────────────

function normalizeSelector(sel) {
  return String(sel || '').trim().replace(/\s+/g, ' ');
}

function validateSelector(selector) {
  const s = normalizeSelector(selector);
  if (!s) return 'Empty selector';
  if (s.length > 1024) return 'Selector is too long';
  if (/[\x00-\x1f\x7f]/.test(s)) return 'Control character in selector';
  if (/[{}<]/.test(s)) return 'Unsupported characters in selector';
  if (/javascript:/i.test(s) || /expression\s*\(/i.test(s) || /url\s*\(/i.test(s)) return 'Unsafe selector';
  if (s.startsWith('@')) return 'At-rules are not allowed';
  // uBlock/AdGuard scriptlet & procedural cosmetic syntax is not valid CSS and
  // is never evaluated; skip it instead of injecting invalid CSS rules.
  if (s.startsWith('+js(') || s.startsWith('^')) return 'Unsupported selector syntax';
  if (/:(?:has-text|contains|upward|xpath|style|remove(?:-attr|-class)?|matches-(?:css(?:-before|-after)?|attr|descendants|media|path|prop)|min-text-length|others|watch-attr|nth-ancestor|shadow|if(?:-not)?|spath)\s*\(/i.test(s)) {
    return 'Unsupported selector syntax';
  }
  if (['*', 'html', 'body', ':root', 'html *', 'body *'].includes(s.toLowerCase())) return 'Selector is too broad';
  // Balanced brackets/parentheses/quotes
  let paren = 0, bracket = 0, quote = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '\\') { i++; continue; }
    if (c === '(') paren++;
    else if (c === ')') { if (--paren < 0) return 'Unbalanced parentheses'; }
    else if (c === '[') bracket++;
    else if (c === ']') { if (--bracket < 0) return 'Unbalanced brackets'; }
  }
  if (quote) return 'Unterminated string';
  if (paren !== 0) return 'Unbalanced parentheses';
  if (bracket !== 0) return 'Unbalanced brackets';
  if (/[#.,>+~:\s]$/.test(s) && !/\)$/.test(s)) return 'Incomplete selector';
  // Picker chain syntax: segments separated by `>>>`; each segment plain or
  // `iframe(sel)` / `shadow(sel)`.
  if (s.includes('>>>')) {
    for (const seg of s.split('>>>')) {
      const t = seg.trim();
      if (!t) return 'Empty chain segment';
      const m = t.match(/^(iframe|shadow)\(([\s\S]+)\)$/);
      if (m) {
        const inner = validateSelector(m[2]);
        if (inner) return inner;
        if (m[1] === 'shadow' && !/^[a-zA-Z#.\[]/.test(m[2].trim())) return 'Invalid shadow host selector';
      }
    }
  }
  return '';
}

function parseCosmeticDomains(prefix) {
  const include = [], exclude = [];
  if (!prefix) return { ok: true, include, exclude, global: true };
  for (const raw of prefix.split(',')) {
    const p = raw.trim();
    if (!p) continue;
    const neg = p.startsWith('~');
    const dom = (neg ? p.slice(1) : p).trim().toLowerCase();
    const bare = dom.startsWith('*.') ? dom.slice(2) : dom;
    if (!bare || !isValidHostname(bare)) return { ok: false, error: `Invalid domain "${raw}"` };
    (neg ? exclude : include).push(bare);
  }
  return { ok: true, include, exclude, global: include.length === 0 };
}

// Classify a raw line as blank/comment/network/cosmetic/unsupported-cosmetic.
function classifyLine(rawLine) {
  const line = String(rawLine == null ? '' : rawLine).replace(/^\uFEFF/, '').trim();
  if (!line) return { type: 'blank' };
  if (line.startsWith('!') || line.startsWith('[')) return { type: 'comment' };
  if (line.startsWith('@@')) return { type: 'network' };
  if (line.includes('#@#')) {
    const i = line.indexOf('#@#');
    const prefix = line.slice(0, i);
    if (/^[~*a-z0-9.,_-]*$/i.test(prefix)) return { type: 'cosmetic' };
  }
  if (line.includes('##')) {
    const i = line.indexOf('##');
    const prefix = line.slice(0, i);
    if (/^[~*a-z0-9.,_-]*$/i.test(prefix)) return { type: 'cosmetic' };
  }
  if (/#[?$%]#/.test(line)) return { type: 'unsupported-cosmetic' };
  return { type: 'network' };
}

// Returns { ok, rule } or { ok:false, error, skipped? }. `custom` allows global
// selectors outside the curated allowlist and reports errors instead of skipping.
function parseCosmeticRule(rawLine, { lineNo = 0, custom = false } = {}) {
  const line = String(rawLine == null ? '' : rawLine).replace(/^\uFEFF/, '').trim();
  if (!line) return { ok: false, skipped: true, blank: true };
  if (line.startsWith('!') || line.startsWith('[')) return { ok: false, skipped: true, blank: true };
  if (line.length > 2048) return { ok: false, error: `Line ${lineNo}: rule is too long` };
  let exception = false, sep = -1, sepLen = 0;
  const exIdx = line.indexOf('#@#');
  const hideIdx = line.indexOf('##');
  if (exIdx >= 0 && (hideIdx < 0 || exIdx < hideIdx)) { sep = exIdx; sepLen = 3; exception = true; }
  else if (hideIdx >= 0) { sep = hideIdx; sepLen = 2; }
  else {
    if (/#[?$%]#/.test(line)) return { ok: false, skipped: true, error: `Line ${lineNo}: unsupported cosmetic syntax` };
    return { ok: false, error: `Line ${lineNo}: not a cosmetic rule` };
  }
  const prefix = line.slice(0, sep);
  const selectorRaw = line.slice(sep + sepLen);
  if (/[|^$]/.test(prefix)) return { ok: false, error: `Line ${lineNo}: not a cosmetic rule` };
  const dom = parseCosmeticDomains(prefix);
  if (!dom.ok) return { ok: false, skipped: !custom, error: `Line ${lineNo}: ${dom.error}` };
  const selector = normalizeSelector(selectorRaw);
  const selErr = validateSelector(selector);
  if (selErr) return { ok: false, skipped: !custom, error: `Line ${lineNo}: ${selErr}` };
  if (dom.global && !custom && !GLOBAL_COSMETIC_ALLOWLIST.has(selector)) {
    return { ok: false, skipped: true, error: `Line ${lineNo}: global selector is not on the curated allowlist` };
  }
  return {
    ok: true,
    rule: {
      raw: line, exception, selector,
      domains: { include: dom.include, exclude: dom.exclude, global: dom.global },
    },
  };
}

// Parse a whole list/custom block. Returns:
// {
//   network: { rules: [], errors: [] },
//   cosmetic: { rules: [], errors: [] },
//   errors: [{ line, message }]
// }
function parseRules(lines, { custom = false } = {}) {
  const out = {
    network: { rules: [], errors: [] },
    cosmetic: { rules: [], errors: [] },
    errors: [],
  };
  if (!Array.isArray(lines)) lines = String(lines == null ? '' : lines).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const lineNo = i + 1;
    const cls = classifyLine(raw);
    if (cls.type === 'blank' || cls.type === 'comment') continue;
    if (cls.type === 'unsupported-cosmetic') {
      if (custom) {
        const err = { line: lineNo, message: `Line ${lineNo}: unsupported cosmetic or scriptlet syntax` };
        out.cosmetic.errors.push(err); out.errors.push(err);
      }
      continue;
    }
    if (cls.type === 'cosmetic') {
      const res = parseCosmeticRule(raw, { lineNo, custom });
      if (res.ok) out.cosmetic.rules.push(res.rule);
      else if (!res.skipped || (custom && res.error)) {
        const err = { line: lineNo, message: res.error || `Line ${lineNo}: invalid cosmetic rule` };
        out.cosmetic.errors.push(err); out.errors.push(err);
      }
      continue;
    }
    const res = parseNetworkRule(raw, { lineNo, custom });
    if (res.ok) out.network.rules.push(res.rule);
    else if (custom && res.error) {
      const err = { line: lineNo, message: res.error };
      out.network.errors.push(err); out.errors.push(err);
    }
  }
  return out;
}

function validateCustomLines(kind, textOrLines) {
  const lines = Array.isArray(textOrLines) ? textOrLines : String(textOrLines == null ? '' : textOrLines).split(/\r?\n/);
  const parsed = parseRules(lines, { custom: true });
  const errors = kind === 'cosmetic' ? parsed.cosmetic.errors : parsed.network.errors;
  const count = kind === 'cosmetic' ? parsed.cosmetic.rules.length : parsed.network.rules.length;
  return { ok: errors.length === 0, errors, count };
}

module.exports = {
  GLOBAL_COSMETIC_ALLOWLIST, SURROGATE_HOSTS, RESOURCE_TYPE_ALIASES,
  mapResourceType, surrogateCategoryFor, extractPatternHost, buildPatternRegex,
  parseNetworkRule, parseCosmeticRule, parseCosmeticDomains, classifyLine, parseRules,
  validateSelector, normalizeSelector, validateCustomLines,
};
