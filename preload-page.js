/**
 * Keep this preload isolated from the page's JavaScript world.
 *
 * alert, confirm and prompt open in Nova's own bubble (main.js requestPageDialog)
 * instead of a native window. They stay synchronous: the page waits on a
 * synchronous IPC call until the user (or an AI app, through respond_dialog)
 * answers, exactly as with the built-in dialogs.
 */
const { contextBridge, ipcRenderer, webFrame } = require('electron');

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
