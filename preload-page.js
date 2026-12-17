/**
 * Keep this preload isolated from the page's JavaScript world.
 *
 * alert, confirm and prompt open in Nova's own bubble (main.js requestPageDialog)
 * instead of a native window. They stay synchronous: the page waits on a
 * synchronous IPC call until the user (or an AI app, through respond_dialog)
 * answers, exactly as with the built-in dialogs.
 */
const { contextBridge, ipcRenderer, webFrame } = require('electron');

// ════════════════════════════════════════════════════════════════════════════
// NOVA SHIELD — native adblocker page bootstrap (document_start, isolated world)
// - Fetches the host's stealth + cosmetic config synchronously from main.
// - Injects the stealth script into the page's main world via executeJavaScript
//   (no globals, no Electron APIs, no markers).
// - Injects compiled cosmetic CSS through webFrame.insertCSS (user origin) and
//   applies picker shadow/iframe chain rules with a DOM walker.
// - Hosts the element picker overlay in a closed shadow root.
// ════════════════════════════════════════════════════════════════════════════
(function novaShield() {
  let config = null;
  let cssKey = null, appliedCss = '', lastStealth = '', lastPageScript = '';
  let hiddenEls = new Map();
  let chainTimer = 0, chainObserver = null, chainApplyT = 0;

  function fetchConfig() {
    try { return ipcRenderer.sendSync('adblock-page-config') || null; } catch { return null; }
  }
  function runStealth(script) {
    if (typeof script !== 'string' || !script || script === lastStealth) return;
    lastStealth = script;
    try {
      const p = webFrame.executeJavaScript(script);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
  }
  function runPageScript(script) {
    if (typeof script !== 'string' || !script || script === lastPageScript) return;
    lastPageScript = script;
    try {
      const p = webFrame.executeJavaScript(script);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
  }
  function applyCss(css) {
    css = typeof css === 'string' ? css : '';
    if (css === appliedCss) return;
    appliedCss = css;
    const oldKey = cssKey; cssKey = null;
    if (oldKey) { try { webFrame.removeInsertedCSS(oldKey); } catch {} }
    if (!css) return;
    try {
      const res = webFrame.insertCSS(css, { cssOrigin: 'user' });
      if (res && typeof res.then === 'function') {
        res.then(k => {
          if (appliedCss === css) cssKey = k;
          else { try { webFrame.removeInsertedCSS(k); } catch {} }
        }).catch(() => {});
      } else cssKey = res;
    } catch {}
  }

  // ── Picker chains (shadow roots + same-origin iframes) ────────────────────
  const SEG_IFRAME = /^iframe\(([\s\S]+)\)$/;
  const SEG_SHADOW = /^shadow\(([\s\S]+)\)$/;
  function parseChain(chain) {
    return String(chain).split('>>>').map(s => s.trim()).filter(Boolean).map(seg => {
      let m = seg.match(SEG_IFRAME); if (m) return { kind: 'iframe', sel: m[1].trim() };
      m = seg.match(SEG_SHADOW); if (m) return { kind: 'shadow', sel: m[1].trim() };
      return { kind: 'plain', sel: seg };
    });
  }
  function queryAll(root, sel) {
    try { return root && typeof root.querySelectorAll === 'function' ? Array.from(root.querySelectorAll(sel)) : []; }
    catch { return []; }
  }
  function resolveChain(doc, chain) {
    let segs;
    try { segs = parseChain(chain); } catch { return []; }
    if (!segs.length) return [];
    let roots = [doc];
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i], next = [];
      for (const root of roots) {
        for (const el of queryAll(root, seg.sel)) {
          try {
            if (seg.kind === 'iframe') {
              const idoc = el.contentDocument;
              if (idoc) next.push(idoc);
            } else if (seg.kind === 'shadow') {
              if (el.shadowRoot) next.push(el.shadowRoot);
            } else {
              if (el.shadowRoot) next.push(el.shadowRoot);
              else if (el.contentDocument) next.push(el.contentDocument);
            }
          } catch {}
        }
      }
      roots = next;
      if (!roots.length) return [];
    }
    const last = segs[segs.length - 1], out = [];
    for (const root of roots) for (const el of queryAll(root, last.sel)) out.push(el);
    return out;
  }
  function snapshotStyle(el) {
    const out = {};
    for (const prop of ['display', 'height', 'overflow']) {
      const v = el.style.getPropertyValue(prop);
      out[prop] = v ? { value: v, priority: el.style.getPropertyPriority(prop) } : null;
    }
    return out;
  }
  function hideEl(el) {
    try {
      el.style.setProperty('display', 'none', 'important');
      el.style.setProperty('height', '0', 'important');
      el.style.setProperty('overflow', 'hidden', 'important');
    } catch {}
  }
  function restoreEl(el, saved) {
    try {
      for (const prop of ['display', 'height', 'overflow']) {
        const s = saved && saved[prop];
        if (s) el.style.setProperty(prop, s.value, s.priority);
        else el.style.removeProperty(prop);
      }
    } catch {}
  }
  function hasChains() {
    return !!(config && config.cosmetic && Array.isArray(config.cosmetic.chains) && config.cosmetic.chains.length);
  }
  function applyChains() {
    const chains = hasChains() ? config.cosmetic.chains : [];
    const next = new Map();
    for (const chain of chains) {
      if (typeof chain !== 'string') continue;
      let els;
      try { els = resolveChain(document, chain); } catch { els = []; }
      for (const el of els) {
        if (!el || el.nodeType !== 1 || next.has(el)) continue;
        if (hiddenEls.has(el)) { next.set(el, hiddenEls.get(el)); continue; }
        next.set(el, snapshotStyle(el));
        hideEl(el);
      }
    }
    for (const [el, saved] of hiddenEls) {
      if (!next.has(el)) restoreEl(el, saved);
    }
    hiddenEls = next;
  }
  function scheduleChains() {
    if (chainApplyT || !hasChains()) return;
    chainApplyT = setTimeout(() => { chainApplyT = 0; applyChains(); }, 30);
  }
  function ensureChainWatchers() {
    if (!hasChains()) {
      if (chainObserver) { try { chainObserver.disconnect(); } catch {} chainObserver = null; }
      if (chainTimer) { clearInterval(chainTimer); chainTimer = 0; }
      if (hiddenEls.size) applyChains();
      return;
    }
    if (!chainObserver) {
      try {
        chainObserver = new MutationObserver(() => scheduleChains());
        chainObserver.observe(document, { childList: true, subtree: true });
      } catch {}
    }
    if (!chainTimer) chainTimer = setInterval(() => { if (hasChains()) applyChains(); else ensureChainWatchers(); }, 1200);
    scheduleChains();
  }

  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    config = cfg;
    runPageScript(typeof cfg.pageScript === 'string' ? cfg.pageScript : '');
    runStealth(typeof cfg.stealthScript === 'string' ? cfg.stealthScript : '');
    applyCss(cfg.cosmetic && cfg.cosmetic.css);
    ensureChainWatchers();
  }

  if (window.top === window) {
    config = fetchConfig();
    if (config) applyConfig(config);
    ipcRenderer.on('adblock-config-update', (_e, cfg) => { try { applyConfig(cfg); } catch {} });
    document.addEventListener('DOMContentLoaded', () => { if (hasChains()) scheduleChains(); });
  }

  // ── Element picker overlay (closed shadow root, isolated world) ───────────
  const PICK_STYLE = `
    .hl{position:fixed;pointer-events:none;border:2px solid #4f8cff;background:rgba(79,140,255,.16);box-sizing:border-box;z-index:2147483646;border-radius:2px;display:none}
    .bar{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);pointer-events:auto;display:flex;align-items:center;gap:10px;
      max-width:min(92vw,760px);padding:10px 12px;background:#1c1c26;color:#e2e8f0;border:1px solid rgba(255,255,255,.16);
      border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.45);font:13px system-ui,'Segoe UI',sans-serif;z-index:2147483647;box-sizing:border-box}
    .txt{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
    .ttl{font-weight:600;font-size:12px;white-space:nowrap}
    .sel{font:11px ui-monospace,Consolas,monospace;color:#93c5fd;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:420px}
    button{font:600 12px system-ui,'Segoe UI',sans-serif;padding:6px 12px;border-radius:7px;cursor:pointer;border:1px solid rgba(255,255,255,.14);
      background:rgba(255,255,255,.08);color:#e2e8f0;white-space:nowrap}
    button:hover:not(:disabled){background:rgba(255,255,255,.16)}
    button.pri{background:#4f8cff;border-color:#4f8cff;color:#fff}
    button:disabled{opacity:.45;cursor:default}
    .toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);padding:9px 16px;border-radius:9px;background:#1c1c26;color:#e2e8f0;
      border:1px solid rgba(255,255,255,.16);box-shadow:0 10px 28px rgba(0,0,0,.45);font:600 12px system-ui,'Segoe UI',sans-serif;z-index:2147483647}
  `;

  let picking = false, pickHost = null, pickRoot = null, pickBox = null, pickBar = null;
  let pickTitle = null, pickSel = null, pickOk = null;
  let pickHover = null, pickFrozen = null, pickSelector = '', pickStack = [];

  function cssEscape(s) {
    try { if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(s); } catch {}
    return String(s).replace(/[^a-zA-Z0-9_-]/g, c => '\\' + c);
  }
  function uniqueMatch(doc, sel, el) {
    try { const list = doc.querySelectorAll(sel); return list.length === 1 && list[0] === el; } catch { return false; }
  }
  function nthOfType(el) {
    const tag = el.localName;
    let n = 1, sib = el;
    while ((sib = sib.previousElementSibling)) if (sib.localName === tag) n++;
    return ':nth-of-type(' + n + ')';
  }
  // Builds a stable selector for `el` within `doc` (Document, ShadowRoot or iframe doc).
  function selectorFor(el, doc) {
    if (!el || el.nodeType !== 1) return '';
    const tag = /^[a-z][a-z0-9-]*$/.test(el.localName || '') ? el.localName : 'div';
    if (el.id) {
      const byId = '#' + cssEscape(String(el.id));
      if (byId.length <= 200 && uniqueMatch(doc, byId, el)) return byId;
    }
    const classes = [];
    try {
      for (const c of Array.from(el.classList || [])) {
        if (classes.length >= 2) break;
        if (typeof c === 'string' && /^[A-Za-z_-][A-Za-z0-9_-]{0,39}$/.test(c)) classes.push('.' + cssEscape(c));
      }
    } catch {}
    let cur = tag + classes.join('');
    if (uniqueMatch(doc, cur, el)) return cur;
    const withNth = cur + nthOfType(el);
    if (uniqueMatch(doc, withNth, el) && withNth.length <= 300) return withNth;
    cur = withNth;
    let node = el;
    for (let depth = 0; depth < 5 && node && node.nodeType === 1; depth++) {
      const pn = node.parentNode;
      if (!pn || pn.nodeType === 9 || pn.nodeType === 11) break;
      const parent = node.parentElement;
      if (!parent || parent === doc.documentElement || parent.nodeType !== 1) break;
      if (parent === doc.body) { cur = 'body > ' + cur; break; }
      const ptag = /^[a-z][a-z0-9-]*$/.test(parent.localName || '') ? parent.localName : 'div';
      let psel = ptag;
      if (parent.id) {
        const pid = '#' + cssEscape(String(parent.id));
        if (uniqueMatch(doc, pid, parent)) { cur = pid + ' > ' + cur; break; }
      }
      const pcls = [];
      try {
        for (const c of Array.from(parent.classList || [])) {
          if (pcls.length >= 1) break;
          if (typeof c === 'string' && /^[A-Za-z_-][A-Za-z0-9_-]{0,39}$/.test(c)) pcls.push('.' + cssEscape(c));
        }
      } catch {}
      psel += pcls.join('') + nthOfType(parent);
      cur = psel + ' > ' + cur;
      if (cur.length > 900) break;
      if (uniqueMatch(doc, cur, el)) return cur;
      node = parent;
    }
    return cur.length <= 1000 ? cur : (tag + nthOfType(el));
  }

  // Smart target: when the clicked leaf sits inside an ad-like container
  // (e.g. a YouTube feed ad card or promoted post), prefer the nearest
  // ancestor whose id/class/attributes carry an ad-ish token. The user can
  // still widen/narrow the selection with ArrowUp / ArrowDown.
  const AD_TOKENS = new Set([
    'ad', 'ads', 'advert', 'adverts', 'advertisement', 'advertisements',
    'advertising', 'advertiser', 'sponsor', 'sponsored', 'sponsorship',
    'promoted', 'adsbygoogle', 'taboola', 'outbrain', 'mgid', 'zergnet',
  ]);
  function tokenizeAdText(value) {
    if (typeof value !== 'string' || !value) return [];
    return value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
      .split(/[^a-z0-9]+/).filter(Boolean);
  }
  function classString(el) {
    const c = el.className;
    if (typeof c === 'string') return c;
    try { if (c && typeof c.baseVal === 'string') return c.baseVal; } catch {}
    return '';
  }
  function isAdLikeEl(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.localName;
    if (tag === 'html' || tag === 'body') return false;
    const attrs = [];
    try { if (el.id) attrs.push(String(el.id)); } catch {}
    attrs.push(classString(el));
    for (const a of ['data-testid', 'data-ad', 'data-ad-slot', 'data-ad-client', 'data-pagelet', 'data-component-type', 'aria-label']) {
      try {
        const v = el.getAttribute && el.getAttribute(a);
        if (v) attrs.push(v);
      } catch {}
    }
    try {
      if (el.hasAttribute && (el.hasAttribute('data-ad') || el.hasAttribute('data-ad-slot') || el.hasAttribute('data-ad-client'))) return true;
    } catch {}
    for (const text of attrs) {
      for (const token of tokenizeAdText(text)) {
        if (AD_TOKENS.has(token)) return true;
      }
    }
    return false;
  }
  function smartTarget(hit) {
    if (!hit || !hit.el || !hit.doc || hit.el.nodeType !== 1) return hit;
    const doc = hit.doc;
    let cur = hit.el, best = hit.el;
    for (let depth = 0; depth < 8 && cur && cur.nodeType === 1; depth++) {
      if (isAdLikeEl(cur)) { best = cur; break; }
      const parent = cur.parentElement;
      if (!parent || parent === doc.body || parent === doc.documentElement) break;
      cur = parent;
    }
    return best === hit.el ? hit : { ...hit, el: best };
  }

  // Pierces open shadow roots and same-origin iframes from a top-document point.
  function deepHit(x, y) {
    let doc = document, cx = x, cy = y, offX = 0, offY = 0;
    let el = doc.elementFromPoint(cx, cy);
    if (!el) return null;
    const chain = [];
    for (let guard = 0; guard < 24 && el; guard++) {
      let sr = null;
      try { sr = el.shadowRoot; } catch {}
      if (sr) {
        let inner = null;
        try { inner = sr.elementFromPoint(cx, cy); } catch {}
        if (inner && inner !== el) {
          chain.push({ kind: 'shadow', sel: selectorFor(el, doc) });
          doc = sr; el = inner; continue;
        }
      }
      if (el.localName === 'iframe' || el.localName === 'frame') {
        let idoc = null;
        try { idoc = el.contentDocument; } catch {}
        if (idoc) {
          const frameEl = el;
          const r = frameEl.getBoundingClientRect();
          const ix = cx - r.left - frameEl.clientLeft, iy = cy - r.top - frameEl.clientTop;
          let inner = null;
          try { inner = idoc.elementFromPoint(ix, iy); } catch {}
          if (inner) {
            chain.push({ kind: 'iframe', sel: selectorFor(frameEl, doc) });
            offX += r.left + frameEl.clientLeft; offY += r.top + frameEl.clientTop;
            doc = idoc; el = inner;
            cx = ix; cy = iy;
            continue;
          }
        }
      }
      break;
    }
    return { el, doc, chain, offX, offY };
  }
  function selectorFromHit(hit) {
    if (!hit || !hit.el) return '';
    const parts = [];
    for (const c of hit.chain || []) {
      if (!c.sel) return '';
      parts.push((c.kind === 'shadow' ? 'shadow(' : 'iframe(') + c.sel + ')');
    }
    const leaf = selectorFor(hit.el, hit.doc);
    if (!leaf) return '';
    parts.push(leaf);
    return parts.join(' >>> ').slice(0, 2000);
  }
  function placeHighlight(hit) {
    if (!pickBox) return;
    if (!hit || !hit.el || !hit.el.isConnected) { pickBox.style.display = 'none'; return; }
    let r;
    try { r = hit.el.getBoundingClientRect(); } catch { pickBox.style.display = 'none'; return; }
    if (!r || (r.width <= 0 && r.height <= 0)) { pickBox.style.display = 'none'; return; }
    pickBox.style.display = 'block';
    pickBox.style.left = Math.max(0, r.left + (hit.offX || 0)) + 'px';
    pickBox.style.top = Math.max(0, r.top + (hit.offY || 0)) + 'px';
    pickBox.style.width = Math.max(1, r.width) + 'px';
    pickBox.style.height = Math.max(1, r.height) + 'px';
  }
  function updateBar() {
    if (!pickTitle || !pickSel || !pickOk) return;
    if (pickFrozen) {
      pickTitle.textContent = 'Hide this element on this site? · ↑/↓ adjust';
      pickSel.textContent = pickSelector || '—';
      pickOk.disabled = !pickSelector;
    } else {
      pickTitle.textContent = 'Element picker: click the element to hide';
      pickSel.textContent = pickSelector || 'Hover a page element · Esc to cancel';
      pickOk.disabled = true;
    }
  }
  function inPickerUi(e) {
    if (!pickHost) return false;
    if (e.target === pickHost) return true;
    try { return !!(e.composedPath && e.composedPath()[0] === pickHost); } catch { return false; }
  }
  function onPickMove(e) {
    if (!picking || pickFrozen) return;
    if (inPickerUi(e)) return;
    const raw = deepHit(e.clientX, e.clientY);
    if (!raw) return;
    const hit = smartTarget(raw);
    pickHover = hit;
    pickSelector = selectorFromHit(hit);
    placeHighlight(hit);
    updateBar();
  }
  function setFrozenTarget(hit) {
    pickFrozen = hit;
    pickSelector = selectorFromHit(hit);
    if (!pickSelector) return false;
    placeHighlight(hit);
    updateBar();
    return true;
  }
  function widenPick() {
    if (!picking || !pickFrozen || !pickFrozen.el) return;
    const doc = pickFrozen.doc || document;
    const parent = pickFrozen.el.parentElement;
    if (!parent || parent === doc.body || parent === doc.documentElement) return;
    const next = { ...pickFrozen, el: parent };
    pickStack.push(parent);
    setFrozenTarget(next);
  }
  function narrowPick() {
    if (!picking || !pickFrozen || pickStack.length <= 1) return;
    pickStack.pop();
    const next = { ...pickFrozen, el: pickStack[pickStack.length - 1] };
    setFrozenTarget(next);
  }
  function showToast(text) {
    try {
      const host = document.createElement('nova-shield-toast');
      host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
      const root = host.attachShadow({ mode: 'closed' });
      const st = document.createElement('style'); st.textContent = PICK_STYLE;
      const d = document.createElement('div'); d.className = 'toast'; d.textContent = String(text || '');
      root.append(st, d);
      document.documentElement.appendChild(host);
      setTimeout(() => { try { host.remove(); } catch {} }, 2400);
    } catch {}
  }
  function stopPicker() {
    picking = false; pickFrozen = null; pickHover = null; pickSelector = ''; pickStack = [];
    try { pickHost?.remove(); } catch {}
    pickHost = pickRoot = pickBox = pickBar = pickTitle = pickSel = pickOk = null;
  }
  function confirmPick() {
    if (!picking || !pickFrozen || !pickSelector) return;
    const selector = pickSelector;
    stopPicker();
    ipcRenderer.invoke('adblock-picker-result', { selector }).then(res => {
      if (res && res.ok) showToast('Element hidden on ' + (res.host || 'this site'));
      else showToast((res && res.error) || 'Could not hide that element');
    }).catch(() => showToast('Could not hide that element'));
  }
  function startPicker() {
    if (window.top !== window) return;
    if (picking) stopPicker();
    if (!document.documentElement) { setTimeout(startPicker, 50); return; }
    picking = true; pickFrozen = null; pickHover = null; pickSelector = ''; pickStack = [];
    pickHost = document.createElement('nova-shield-picker');
    pickHost.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    pickRoot = pickHost.attachShadow({ mode: 'closed' });
    const st = document.createElement('style'); st.textContent = PICK_STYLE;
    pickBox = document.createElement('div'); pickBox.className = 'hl';
    pickBar = document.createElement('div'); pickBar.className = 'bar';
    const txt = document.createElement('div'); txt.className = 'txt';
    pickTitle = document.createElement('div'); pickTitle.className = 'ttl';
    pickSel = document.createElement('div'); pickSel.className = 'sel';
    txt.append(pickTitle, pickSel);
    pickOk = document.createElement('button'); pickOk.className = 'pri'; pickOk.textContent = 'Block element'; pickOk.disabled = true;
    pickOk.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); confirmPick(); });
    const cancel = document.createElement('button'); cancel.textContent = 'Cancel';
    cancel.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); stopPicker(); });
    pickBar.addEventListener('mousedown', e => e.stopPropagation());
    pickBar.addEventListener('click', e => e.stopPropagation());
    pickBar.append(txt, pickOk, cancel);
    pickRoot.append(st, pickBox, pickBar);
    document.documentElement.appendChild(pickHost);
    updateBar();
  }
  function pickerBlockEvent(e) {
    if (!picking) return false;
    e.preventDefault();
    e.stopPropagation();
    try { e.stopImmediatePropagation(); } catch {}
    return true;
  }
  window.addEventListener('mousemove', e => {
    if (!picking) return;
    if (inPickerUi(e)) return;
    onPickMove(e);
  }, true);
  window.addEventListener('mousedown', e => {
    if (!picking) return;
    if (inPickerUi(e)) return; // our own bar buttons
    pickerBlockEvent(e);
  }, true);
  window.addEventListener('click', e => {
    if (!picking) return;
    if (inPickerUi(e)) return; // handled by the bar button listeners
    if (!pickerBlockEvent(e)) return;
    if (pickFrozen) return;
    const raw = deepHit(e.clientX, e.clientY);
    if (!raw) return;
    const hit = smartTarget(raw);
    const sel = selectorFromHit(hit);
    if (!sel) return;
    pickStack = [hit.el];
    pickFrozen = hit; pickSelector = sel;
    placeHighlight(hit);
    updateBar();
  }, true);
  window.addEventListener('dblclick', e => { if (picking && !inPickerUi(e)) pickerBlockEvent(e); }, true);
  window.addEventListener('contextmenu', e => { if (picking && !inPickerUi(e)) pickerBlockEvent(e); }, true);
  window.addEventListener('keydown', e => {
    if (!picking) return;
    pickerBlockEvent(e);
    if (e.key === 'Escape') { stopPicker(); return; }
    if (e.key === 'ArrowUp') { widenPick(); return; }
    if (e.key === 'ArrowDown') { narrowPick(); return; }
  }, true);
  const pickerReposition = () => { if (picking && pickFrozen) placeHighlight(pickFrozen); };
  window.addEventListener('scroll', pickerReposition, true);
  window.addEventListener('resize', pickerReposition, true);
  ipcRenderer.on('adblock-picker-start', () => { try { startPicker(); } catch {} });
})();

try {
  contextBridge.executeInMainWorld({
    func: ask => {
      const make = (name, fn) => {
        const f = { [name](...args) { return fn(...args); } }[name];
        Object.defineProperty(f, 'toString', { value: () => `function ${name}() { [native code] }` });
        return f;
      };
      const text = v => (v === undefined ? '' : String(v));
      window.alert = make('alert', m => { ask('alert', text(m), null); });
      window.confirm = make('confirm', m => !!ask('confirm', text(m), null));
      window.prompt = make('prompt', (m, d) => { const r = ask('prompt', text(m), text(d)); return r == null ? null : String(r); });
    },
    args: [(type, msg, defaultVal) => ipcRenderer.sendSync('page-dialog-sync', { type, msg, defaultVal })],
  });
} catch {}

// Client hints in the page's own world must match the Sec-CH-UA headers main.js
// sends: Chrome lists "Google Chrome" next to "Chromium". On Google's sign-in host
// Nova presents itself as Firefox, which has no navigator.userAgentData at all.
try {
  webFrame.executeJavaScript(`(() => { try {
    if (location.hostname !== 'accounts.google.com' && !('userAgentData' in navigator)) return;
    if (location.hostname === 'accounts.google.com') {
      // Nova presents itself as Firefox here (see main.js): match what Firefox exposes
      const def = (obj, k, v) => { try { Object.defineProperty(obj, k, { get: () => v, configurable: true }); } catch {} };
      const ffPlat = /Win/.test(navigator.platform) ? 'Windows NT 10.0; Win64; x64' : /Mac/.test(navigator.platform) ? 'Macintosh; Intel Mac OS X 10.15' : 'X11; Linux x86_64';
      def(Navigator.prototype, 'userAgent', 'Mozilla/5.0 (' + ffPlat + '; rv:133.0) Gecko/20100101 Firefox/133.0');
      def(Navigator.prototype, 'appVersion', '5.0 (' + (/Win/.test(navigator.platform) ? 'Windows' : /Mac/.test(navigator.platform) ? 'Macintosh' : 'X11') + ')');
      def(Navigator.prototype, 'userAgentData', undefined);
      def(Navigator.prototype, 'vendor', '');
      def(Navigator.prototype, 'productSub', '20100101');
      def(Navigator.prototype, 'oscpu', ffPlat.replace('Macintosh; ', ''));
      def(Navigator.prototype, 'buildID', '20181001000000');
      try { delete window.chrome; } catch {}
      try { Object.defineProperty(window, 'chrome', { get: () => undefined, configurable: true }); } catch {}
      return;
    }
    const uad = navigator.userAgentData;
    const proto = Object.getPrototypeOf(uad);
    const add = list => {
      if (!Array.isArray(list) || list.some(b => b.brand === 'Google Chrome')) return list;
      const c = list.find(b => b.brand === 'Chromium');
      return c ? [...list.map(b => ({ ...b })), { brand: 'Google Chrome', version: c.version }] : list;
    };
    const brandsDesc = Object.getOwnPropertyDescriptor(proto, 'brands');
    if (brandsDesc && brandsDesc.get) {
      const get = brandsDesc.get;
      Object.defineProperty(proto, 'brands', { ...brandsDesc, get() { return add(get.call(this)); } });
    }
    const he = proto.getHighEntropyValues;
    if (he) proto.getHighEntropyValues = function (hints) {
      return he.call(this, hints).then(v => {
        if (v.brands) v.brands = add(v.brands);
        if (v.fullVersionList) v.fullVersionList = add(v.fullVersionList);
        return v;
      });
    };
    const tj = proto.toJSON;
    if (tj) proto.toJSON = function () { const v = tj.call(this); if (v && v.brands) v.brands = add(v.brands); return v; };
  } catch {} })();`);
} catch {}

// Nova's error page "Go Back" button. Pages are context-isolated, so the hook is
// exposed through contextBridge (main ignores it unless this tab shows the error page).
// Passkeys: before a WebAuthn dialog request, Nova makes sure this page is attached,
// in front and focused (Windows needs a window to show its passkey dialog).
// Silent autofill requests (mediation: 'conditional') show no dialog and are left alone.
try {
  contextBridge.exposeInMainWorld('__novaWebAuthn', on => ipcRenderer.invoke('webauthn-state', on === true).catch(() => false));
  webFrame.executeJavaScript(`(() => { try {
    const bridge = window.__novaWebAuthn;
    const proto = window.CredentialsContainer && CredentialsContainer.prototype;
    if (!bridge || !proto) return;
    for (const name of ['get', 'create']) {
      const original = proto[name];
      if (typeof original !== 'function') continue;
      const wrapped = { [name](options) {
        if (!options || !options.publicKey || options.mediation === 'conditional') return original.call(this, options);
        const self = this;
        return Promise.resolve(bridge(true)).catch(() => {}).then(() => original.call(self, options))
          .finally(() => { bridge(false); });
      } }[name];
      Object.defineProperty(proto, name, { value: wrapped, writable: true, configurable: true, enumerable: true });
    }
    try { delete window.__novaWebAuthn; } catch {}
  } catch {} })();`);
} catch {}

// Browser shortcuts the page did not handle go to Nova's UI (Chrome's model: the
// page gets the key first; preventDefault() keeps it). Reserved keys such as
// Ctrl+T never reach the page at all (main.js before-input-event).
(function novaShortcuts() {
  if (window.top !== window) return;
  const EDITING = new Set(['c','v','x','a','z','y','b','i','Backspace','Delete','Insert','Enter',' ',
    'ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','Control','Shift','Alt','Meta']);
  const ALT_KEYS = new Set(['Home','d','D','e','E','f','F']);
  window.addEventListener('keydown', e => {
    if (!e.isTrusted || e.repeat && !/^F\d+$/.test(e.key)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const shortcut = (ctrl && !e.altKey && (!EDITING.has(key) || (e.shiftKey && /^[a-z]$/.test(key) && !'zcv'.includes(key))))
      || (e.altKey && !ctrl && ALT_KEYS.has(e.key))
      || /^F(1|2|3|6|7|9|10)$/.test(e.key);
    if (!shortcut) return;
    // Decide after the page's own handlers have run
    setTimeout(() => {
      if (e.defaultPrevented) return;
      ipcRenderer.send('page-shortcut', { key: e.key, code: e.code, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey });
    }, 0);
  }, true);
})();

// Chrome's status bubble: hovered link address, bottom-left of the page. Drawn
// in a closed shadow root so the page can neither read nor restyle it.
(function novaLinkBubble() {
  if (window.top !== window) return;
  let host = null, bubble = null, hideT = 0;
  function ensure() {
    if (host && host.isConnected) return true;
    if (!document.documentElement) return false;
    host = document.createElement('nova-status');
    host.style.cssText = 'all:initial;position:fixed;left:0;bottom:0;z-index:2147483647;pointer-events:none';
    const root = host.attachShadow({ mode: 'closed' });
    const st = document.createElement('style');
    st.textContent = '.b{max-width:min(60vw,640px);overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font:12px "Segoe UI",system-ui,sans-serif;'
      + 'padding:3px 8px;background:#f1f3f4;color:#3c4043;border:1px solid #dadce0;border-left:0;border-bottom:0;border-top-right-radius:6px;'
      + 'opacity:0;transition:opacity .12s}.b.on{opacity:1}'
      + '@media (prefers-color-scheme:dark){.b{background:#35363a;color:#e8eaed;border-color:#5f6368}}';
    bubble = document.createElement('div'); bubble.className = 'b';
    root.append(st, bubble);
    document.documentElement.appendChild(host);
    return true;
  }
  ipcRenderer.on('nova-link-bubble', (_e, url) => {
    clearTimeout(hideT);
    if (!url) { if (bubble) hideT = setTimeout(() => bubble.classList.remove('on'), 150); return; }
    if (!ensure()) return;
    let shown = url;
    try { const u = new URL(url); shown = (u.protocol === 'https:' ? '' : u.protocol + '//') + u.host + (u.pathname === '/' ? '' : u.pathname) + u.search + u.hash; } catch {}
    bubble.textContent = shown;
    bubble.classList.add('on');
  });
})();

try { contextBridge.exposeInMainWorld('__novaErrorBack', () => ipcRenderer.send('error-page-back')); } catch {}

// Nova's document viewer/editor (doc-viewer.html on Nova's own UI origin).
// main.js checks every request against the token in the viewer's URL.
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.pathname === '/doc-viewer.html') {
  try {
    contextBridge.exposeInMainWorld('novaDoc', {
      open:      ()   => ipcRenderer.invoke('doc-open'),
      save:      data => ipcRenderer.invoke('doc-save', { data }),
      saveAs:    data => ipcRenderer.invoke('doc-save-as', { data }),
      summarize: text => ipcRenderer.send('doc-summarize', { text }),
    });
  } catch {}
}

// ════════════════════════════════════════════════════════════════════════════
// PASSWORD MANAGER — offer to save on sign-in, autofill picker on login fields.
// Runs before page scripts, so the DOM primitives below are captured untouched.
// main.js decides which credentials this page may see (its own origin only).
// ════════════════════════════════════════════════════════════════════════════
(function novaPasswords() {
  if (window.top !== window) return;
  const valueDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const getVal = el => valueDesc.get.call(el);
  const setVal = (el, v) => {
    el.focus();
    valueDesc.set.call(el, v);
    el.dispatchEvent(new Event('input',  { bubbles: true }));  // React / Vue / Angular listen to these
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const USER_TYPES = new Set(['text', 'email', 'tel', '']);
  const isVisible = el => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden';
  const isPw = el => el instanceof HTMLInputElement && el.type === 'password';
  const isUserField = el => el instanceof HTMLInputElement && USER_TYPES.has(el.type) &&
    /user|login|email|mail|account|name|identifier|phone/i.test((el.name || '') + (el.id || '') + (el.autocomplete || '') + (el.type || '') + (el.placeholder || ''));

  const scopeOf = el => el.closest('form') || document;
  const pwFields = scope => [...scope.querySelectorAll('input[type=password]')].filter(isVisible);
  // Username = nearest visible text/email input before the first password field
  function userFieldFor(scope, pw) {
    const inputs = [...scope.querySelectorAll('input')].filter(i => isVisible(i) && USER_TYPES.has(i.type));
    const before = inputs.filter(i => pw && (i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING));
    return before.reverse().find(isUserField) || before[0] || inputs.find(isUserField) || null;
  }

  // Multi-step sign-ins (username page, then password page) — remember the username
  let lastUsername = '';
  document.addEventListener('change', e => { if (isUserField(e.target) && getVal(e.target)) lastUsername = getVal(e.target); }, true);

  // ── Capture on sign-in ────────────────────────────────────────────────────
  let lastSent = '';
  function capture(scope) {
    const pws = pwFields(scope).map(getVal).filter(Boolean);
    if (!pws.length) return;
    // Sign-up / change-password forms: "new" + "confirm" are the last two and equal
    const password = pws.length >= 2 && pws[pws.length - 1] === pws[pws.length - 2] ? pws[pws.length - 1] : pws[0];
    const uf = userFieldFor(scope, pwFields(scope)[0]);
    const username = (uf && getVal(uf)) || lastUsername || '';
    const key = username + '\u0000' + password;
    if (key === lastSent) return;
    lastSent = key; setTimeout(() => { if (lastSent === key) lastSent = ''; }, 4000);
    try { ipcRenderer.send('pm-capture', { username, password }); } catch {}
  }
  document.addEventListener('submit', e => capture(e.target), true);
  // Many sites sign in with JS instead of a real form submit
  document.addEventListener('click', e => {
    const b = e.target instanceof Element && e.target.closest('button, input[type=submit], input[type=button], [role=button]');
    if (!b) return;
    const scope = scopeOf(b);
    if (pwFields(scope).some(p => getVal(p))) capture(scope);
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && isPw(e.target) && getVal(e.target)) capture(scopeOf(e.target)); }, true);

  // ── Autofill picker ───────────────────────────────────────────────────────
  let host = null, shadow = null, anchor = null, hideTimer = null, filledAt = 0;
  function ensureUi() {
    if (host) return;
    host = document.createElement('nova-password-picker');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;display:none';
    shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>
      .box{font:13px system-ui,'Segoe UI',sans-serif;background:#1c1c26;color:#e2e8f0;border:1px solid rgba(255,255,255,.14);
        border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.45);min-width:240px;max-width:340px;overflow:hidden}
      .hd{padding:7px 12px;font-size:11px;color:#94a3b8;border-bottom:1px solid rgba(255,255,255,.08)}
      .it{padding:9px 12px;cursor:pointer;display:flex;gap:8px;align-items:center}
      .it:hover,.it:focus{background:rgba(129,140,248,.2);outline:none}
      .u{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.d{color:#64748b;letter-spacing:2px}
    </style><div class="box" role="listbox"></div>`;
    host.addEventListener('mousedown', e => e.preventDefault()); // keep focus in the field
    document.documentElement.appendChild(host);
  }
  function hide() { if (host) host.style.display = 'none'; anchor = null; }
  function place(el) {
    const r = el.getBoundingClientRect();
    host.style.left = Math.max(4, Math.min(r.left, innerWidth - 344)) + 'px';
    host.style.top = (r.bottom + 4 + 200 > innerHeight && r.top > 220 ? r.top - 4 - host.offsetHeight : r.bottom + 4) + 'px';
  }
  function row(label, detail, onPick) {
    const d = document.createElement('div');
    d.className = 'it'; d.tabIndex = 0; d.setAttribute('role', 'option');
    const u = document.createElement('span'); u.className = 'u'; u.textContent = label; d.appendChild(u);
    if (detail) { const s = document.createElement('span'); s.className = 'd'; s.textContent = detail; d.appendChild(s); }
    d.addEventListener('click', onPick);
    d.addEventListener('keydown', e => { if (e.key === 'Enter') onPick(); });
    return d;
  }
  async function fill(id, scope, field) {
    const cred = await ipcRenderer.invoke('pm-fill', { id }).catch(() => null);
    if (!cred) return;
    const pw = pwFields(scope)[0] || (isPw(field) ? field : null);
    const uf = userFieldFor(scope, pw) || (isUserField(field) ? field : null);
    filledAt = Date.now();
    if (uf && cred.username) setVal(uf, cred.username);
    filledAt = Date.now();
    if (pw) setVal(pw, cred.password);
    hide();
  }
  async function show(field) {
    if (Date.now() - filledAt < 1500) return; // fields we just filled get focus — don't reopen
    const scope = scopeOf(field);
    if (!isPw(field) && !(isUserField(field) && pwFields(scope).length)) return;
    const res = await ipcRenderer.invoke('pm-query').catch(() => null);
    if (!res || !res.available || document.activeElement !== field) return;
    ensureUi();
    const box = shadow.querySelector('.box');
    box.textContent = '';
    const hd = document.createElement('div'); hd.className = 'hd'; hd.textContent = 'Nova Passwords'; box.appendChild(hd);
    if (res.locked) {
      box.appendChild(row('Unlock to use saved passwords', '', () => { ipcRenderer.send('pm-request-unlock'); hide(); }));
    } else if (res.accounts.length) {
      res.accounts.forEach(a => box.appendChild(row(a.username || '(no username)', '••••••', () => fill(a.id, scope, field))));
    } else return hide();
    anchor = field; host.style.display = 'block'; place(field);
  }
  document.addEventListener('focusin', e => { clearTimeout(hideTimer); if (e.target instanceof HTMLInputElement) show(e.target); }, true);
  document.addEventListener('focusout', () => { hideTimer = setTimeout(hide, 150); }, true);
  document.addEventListener('keydown', e => {
    if (!anchor) return;
    if (e.key === 'Escape') hide();
    if (e.key === 'ArrowDown' && e.target === anchor) { e.preventDefault(); shadow.querySelector('.it')?.focus(); clearTimeout(hideTimer); }
  }, true);
  addEventListener('scroll', () => { if (anchor) place(anchor); }, true);
  addEventListener('resize', hide);

  // Optional: fill automatically when the site has exactly one saved account (never submits)
  addEventListener('DOMContentLoaded', () => setTimeout(async () => {
    const pw = pwFields(document)[0]; if (!pw || getVal(pw)) return;
    const res = await ipcRenderer.invoke('pm-query').catch(() => null);
    if (res && !res.locked && res.autoFill && res.accounts?.length === 1) fill(res.accounts[0].id, scopeOf(pw), pw);
  }, 400));
})();

// ════════════════════════════════════════════════════════════════════════════
// PRESENCE OVERLAY — Live session cursors and the Nova AI cursor.
// Drawn in a closed shadow root from this isolated world; pointer-events:none,
// so it never blocks the page. Positions are smoothed with requestAnimationFrame.
// Pointer capture (for Live) only sends coordinates, never keys or input values.
// ════════════════════════════════════════════════════════════════════════════
(function novaPresence() {
  if (window.top !== window) return;
  let host = null, root = null, raf = 0;
  const cursors = new Map(); // id -> {el, x, y, tx, ty, seen}
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function ensureRoot() {
    if (host && host.isConnected) return root;
    host = document.createElement('nova-presence');
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;contain:strict;display:block';
    root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      .c{position:absolute;left:0;top:0;will-change:transform;transition:opacity .2s cubic-bezier(.2,.8,.2,1);opacity:0}
      .c.on{opacity:1}
      .c svg{display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))}
      .n{position:absolute;left:14px;top:18px;padding:2px 8px;border-radius:999px;font:500 11px/16px system-ui,'Segoe UI',sans-serif;
         color:#fff;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.25);transform-origin:left top;animation:in .2s cubic-bezier(.34,1.25,.64,1) both}
      .c.ai .n{color:#202124}
      .r{position:absolute;width:44px;height:44px;border-radius:50%;border:2px solid currentColor;transform:translate(-50%,-50%) scale(.2);opacity:.6;
         animation:rip .45s cubic-bezier(.2,.8,.2,1) forwards}
      @keyframes rip{to{transform:translate(-50%,-50%) scale(1);opacity:0}}
      @keyframes in{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}`;
    root.appendChild(style);
    (document.body || document.documentElement).appendChild(host);
    return root;
  }

  function pointerSvg(color) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '18'); svg.setAttribute('height', '22'); svg.setAttribute('viewBox', '0 0 18 22');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M1.5 1.5v17.2l4.6-4.4 3 6.4 3-1.4-3-6.3h6.4z');
    p.setAttribute('fill', color); p.setAttribute('stroke', '#fff'); p.setAttribute('stroke-width', '1.5'); p.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(p);
    return svg;
  }

  function cursorFor(id, name, color, isAi) {
    let c = cursors.get(id);
    if (c) {
      if (c.name !== name) { c.label.textContent = name; c.name = name; }
      return c;
    }
    const r = ensureRoot();
    const el = document.createElement('div'); el.className = 'c' + (isAi ? ' ai' : '');
    el.style.color = color;
    const label = document.createElement('div'); label.className = 'n'; label.textContent = name; label.style.background = color;
    el.append(pointerSvg(color), label);
    r.appendChild(el);
    c = { el, label, name, x: innerWidth / 2, y: innerHeight / 2, tx: innerWidth / 2, ty: innerHeight / 2, seen: Date.now(), first: true };
    cursors.set(id, c);
    return c;
  }

  function tick() {
    raf = 0;
    let moving = false;
    for (const c of cursors.values()) {
      const k = reduced() ? 1 : 0.22; // ease toward the target each frame
      c.x += (c.tx - c.x) * k; c.y += (c.ty - c.y) * k;
      if (Math.abs(c.tx - c.x) > 0.3 || Math.abs(c.ty - c.y) > 0.3) moving = true;
      c.el.style.transform = `translate(${c.x}px,${c.y}px)`;
    }
    if (moving) raf = requestAnimationFrame(tick);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };

  function ripple(x, y, color) {
    const r = ensureRoot();
    const d = document.createElement('div'); d.className = 'r';
    d.style.left = x + 'px'; d.style.top = y + 'px'; d.style.color = color;
    r.appendChild(d); setTimeout(() => d.remove(), 500);
  }

  function move(id, name, color, x, y, isAi) {
    const c = cursorFor(id, name, color, isAi);
    c.tx = x; c.ty = y; c.seen = Date.now();
    if (c.first) { c.x = x; c.y = y; c.first = false; }
    c.el.classList.add('on');
    kick();
  }
  function drop(id) {
    const c = cursors.get(id); if (!c) return;
    c.el.classList.remove('on'); cursors.delete(id); setTimeout(() => c.el.remove(), 220);
  }

  ipcRenderer.on('nova-overlay', (_e, m) => {
    if (!m || typeof m !== 'object') return;
    const safeColor = c => /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#1a73e8';
    const name = s => String(s || '').slice(0, 40);
    if (m.type === 'live-cursors') {
      const keep = new Set();
      for (const p of (Array.isArray(m.cursors) ? m.cursors : []).slice(0, 16)) {
        const id = 'u:' + String(p.id).slice(0, 64);
        keep.add(id);
        const x = Math.max(0, Math.min(1, +p.x || 0)) * innerWidth;
        const y = (+p.docY || 0) - scrollY;
        move(id, name(p.name), safeColor(p.color), x, y, false);
        const cc = cursors.get(id); if (cc) { cc.docY = +p.docY || 0; cc.fx = x / Math.max(1, innerWidth); }
        if (p.click) ripple(x, y, safeColor(p.color));
      }
      for (const id of [...cursors.keys()]) if (id.startsWith('u:') && !keep.has(id)) drop(id);
    } else if (m.type === 'live-clear') {
      for (const id of [...cursors.keys()]) if (id.startsWith('u:')) drop(id);
    } else if (m.type === 'ai-move') {
      move('ai', 'Nova AI', safeColor(m.color || '#8ab4f8'), +m.x || 0, +m.y || 0, true);
    } else if (m.type === 'ai-click') {
      ripple(+m.x || 0, +m.y || 0, safeColor(m.color || '#8ab4f8'));
    } else if (m.type === 'ai-hide') {
      drop('ai');
    }
  });

  // Remote cursors are anchored to the document, so they follow local scrolling.
  addEventListener('scroll', () => {
    for (const [id, c] of cursors) if (id.startsWith('u:') && c.docY != null) { c.ty = c.docY - scrollY; c.y = c.ty; }
    kick();
  }, { passive: true });

  // ── Pointer capture for Live (throttled to ~30 fps) ──
  let capture = false, last = 0, pending = null, timer = 0;
  const send = () => { timer = 0; if (pending) { ipcRenderer.send('live-pointer', pending); pending = null; last = Date.now(); } };
  function queue(e, click) {
    if (!capture) return;
    pending = { x: e.clientX / Math.max(1, innerWidth), y: e.clientY / Math.max(1, innerHeight), docY: e.clientY + scrollY, click };
    if (click) return send();
    const wait = 33 - (Date.now() - last);
    if (wait <= 0) send(); else if (!timer) timer = setTimeout(send, wait);
  }
  addEventListener('mousemove', e => queue(e, false), { capture: true, passive: true });
  addEventListener('mousedown', e => queue(e, true), { capture: true, passive: true });
  ipcRenderer.on('nova-live-capture', (_e, on) => { capture = !!on; });
  ipcRenderer.invoke('live-capture-state').then(on => { capture = !!on; }).catch(() => {});
})();
