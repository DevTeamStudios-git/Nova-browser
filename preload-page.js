/**
 * preload-page.js — runs in every BrowserView (web page context)
 * Replaces window.alert / confirm / prompt with Nova's custom dialog UI.
 *
 * The page must block until the user answers (confirm() returning `true`
 * immediately made sites run "Delete this?" actions without asking), so we
 * use ipcRenderer.sendSync: the page's renderer waits while main.js shows the
 * dialog in the Nova UI and sets event.returnValue once the user responds.
 */
const { ipcRenderer } = require('electron');

function _dialogSync(type, msg, defaultVal) {
  try {
    return ipcRenderer.sendSync('page-dialog-sync', {
      type, msg: String(msg ?? ''), defaultVal: String(defaultVal ?? ''),
    });
  } catch (e) {
    return type === 'confirm' ? false : null;
  }
}

window.alert   = (msg)      => { _dialogSync('alert', msg, ''); };
window.confirm = (msg)      => _dialogSync('confirm', msg, '') === true;
window.prompt  = (msg, def) => {
  const r = _dialogSync('prompt', msg, def ?? '');
  return r === null || r === undefined ? null : String(r);
};

// Async versions for Nova-aware pages
const _dialogAsync = (type, msg, def) =>
  ipcRenderer.invoke('page-dialog-async', { type, msg: String(msg ?? ''), defaultVal: String(def ?? '') });
window.__novaAlert   = (msg)      => _dialogAsync('alert',   msg, '');
window.__novaConfirm = (msg)      => _dialogAsync('confirm', msg, '');
window.__novaPrompt  = (msg, def) => _dialogAsync('prompt',  msg, def ?? '');
// Nova's error page "Go Back" button (main ignores it unless this tab shows the error page)
window.__novaErrorBack = () => ipcRenderer.send('error-page-back');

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
    const hd = document.createElement('div'); hd.className = 'hd'; hd.textContent = '🔑 Nova Passwords'; box.appendChild(hd);
    if (res.locked) {
      box.appendChild(row('🔒 Unlock to use saved passwords', '', () => { ipcRenderer.send('pm-request-unlock'); hide(); }));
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
