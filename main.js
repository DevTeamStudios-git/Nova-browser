// ── Pre-app setup ─────────────────────────────────────────────────────────────
// Must be before app import calls
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = '1';

const { app, BrowserWindow, ipcMain, session, WebContentsView, Menu, shell, dialog, net, safeStorage, protocol: _protocol } = require('electron');
const APP_VERSION = (() => { try { return require('./package.json').version; } catch(e) { return '1.4.1'; } })();
const path  = require('path');
const fs    = require('fs');
const { requestAI } = require('./ai-request');
const agentGuard = require('./agent-guard');
const sitePermissions = require('./site-permissions');
const adblock = require('./adblock');
const { hostOfURL, hostMatches } = require('./adblock/util');
const { createMcp } = require('./mcp');
const { startUIServer } = require('./ui-server');
const { pathToFileURL, fileURLToPath } = require('url');

// Set custom cache path to avoid access denied errors
app.commandLine.appendSwitch('disk-cache-dir', path.join(app.getPath('userData'), 'Cache2'));

// ── Register privileged schemes BEFORE app is ready (WebAuthn requirement) ────
// nova:// treated as secure context so WebAuthn/passkeys work in BrowserViews
const { protocol: _proto } = require('electron');
_proto.registerSchemesAsPrivileged([
  { scheme: 'nova', privileges: { secure: true, standard: true,
      allowServiceWorkers: true, supportFetchAPI: true, corsEnabled: true } },
]);

// Prevent multiple Electron instances from conflicting on same userData
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  console.log('[Nova] Another instance is running — quitting this one.');
  app.quit();
  process.exit(0);
}

// Clean up stale Chromium lock files from crashed instances
// These cause: SandboxOriginDatabase LOCK: File currently in use
app.on('will-finish-launching', () => {
  try {
    const lockFiles = [
      path.join(app.getPath('userData'), 'File System', 'Origins', 'LOCK'),
      path.join(app.getPath('userData'), 'File System', '000', 'LOCK'),
      path.join(app.getPath('userData'), 'LOCK'),
      path.join(app.getPath('userData'), 'SingletonLock'),
    ];
    lockFiles.forEach(f => {
      try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch(e) {}
    });
  } catch(e) {}
});
app.on('second-instance', (e, argv) => {
  // If someone launches a second Nova, focus the existing window
  windowContexts.forEach(ctx => {
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
      if (ctx.mainWindow.isMinimized()) ctx.mainWindow.restore();
      ctx.mainWindow.focus();
    }
  });
});

// Fix Google sign-in: spoof Chrome command-line flags
// NOTE: CrossOriginOpenerPolicy must NOT be disabled — YouTube needs it
// We strip COOP headers at the network layer instead (see webRequest below)
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
// The Chromium sandbox and site isolation stay ON. `--no-sandbox` and
// `disable-features=IsolateOrigins` used to be set here; both remove the
// protection between web pages and the computer, which matters most once an
// AI drives Nova to arbitrary sites. If one site breaks, fix that site narrowly
// (headers, partition) instead of turning them off for every tab.
app.enableSandbox();

// ── Fix cache/GPU errors (Images 1 & 2 in bug report) ────────────────────────
// Prevents: "Unable to move the cache: Access is denied"
// Prevents: "Gpu Cache Creation failed"
// Prevents: "Failed to reset the quota database"
// disk-cache-size=1 removed — causes 'Invalid cache size' error
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache'); // no GPU shader cache
// REMOVED: disable-background-networking  ← breaks YouTube media manifest fetching
app.commandLine.appendSwitch('disable-client-side-phishing-detection');
app.commandLine.appendSwitch('disable-default-apps');
// Prevent multiple instances locking the same profile
app.commandLine.appendSwitch('disable-session-crashed-bubble');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('allow-insecure-localhost');
// ── YouTube / media playback fixes ───────────────────────────────────────────
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('enable-features',
  'NetworkServiceInProcess2,' +
  'WebRtcHideLocalIpsWithMdns,' +
  'WebAuthnCableExtension,' +       // Passkey/FIDO2 cable transport
  'WebAuthenticationPasskeysInProfile,' +  // Passkey sync
  'AutofillEnablePasswordManagerPasskeys'  // Password manager passkeys
);
// Hardware video: use Chromium defaults — manual GPU flags cause crashes
// enable-gpu-rasterization and ignore-gpu-blocklist removed (caused GPU state invalid error)
// enable-zero-copy removed — caused 'GPU state invalid after WaitForGetOffsetInRange' crash

// Tab pages are WebContentsViews in the window's contentView. Adding a view
// that is already there moves it to the top, like Chrome's z-order.
const attachedViews = win => win.contentView.children;
const attachView = (win, v) => win.contentView.addChildView(v);
const detachView = (win, v) => { if (win.contentView.children.includes(v)) win.contentView.removeChildView(v); };
// Unlike BrowserView, a WebContentsView's page lives until it is closed.
const closeView = v => { try { if (v.webContents && !v.webContents.isDestroyed()) v.webContents.close(); } catch {} };

// Electron 36+ moved extension loading to session.extensions.
const extensionsOf = ses => ses.extensions || ses;

// ── Storage ───────────────────────────────────────────────────────────────────
const DATA_DIR  = app.getPath('userData');
const HIST_FILE = path.join(DATA_DIR, 'history.json');
const BM_FILE   = path.join(DATA_DIR, 'bookmarks.json');
const EXT_FILE  = path.join(DATA_DIR, 'extensions.json');
const EXT_DIR   = path.join(DATA_DIR, 'extensions');
const DL_DIR    = app.getPath('downloads');
// UI files live in src/ in the original layout, but at the project root in this one.
const UI_DIR    = fs.existsSync(path.join(__dirname, 'src', 'index.html')) ? path.join(__dirname, 'src') : __dirname;
[EXT_DIR].forEach(d => { try { fs.mkdirSync(d, { recursive: true }); } catch {} });

const readJ  = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJ = (f, d) => { try { fs.writeFileSync(f, JSON.stringify(d, null, 2)); } catch {} };

let history      = readJ(HIST_FILE, []);
let bookmarks    = readJ(BM_FILE,   []);
let savedExts    = readJ(EXT_FILE,  []);
let loadedExts   = [];
const dlMap      = new Map();
let dlId         = 0;
const dlItems    = new Map();                      // id → DownloadItem while it runs (cancel)
const dlEvents   = new (require('events'))();      // 'started' / 'done' for AI apps waiting on downloads
let blockedCount = 0;

// ── Native adblocker (Nova Shield) ────────────────────────────────────────────
// Built-in, stealth, customizable blocker (adblock/). No extension is loaded.
// WHITELIST (media CDNs, auth endpoints) is shared with the engine.
const { WHITELIST } = adblock;
const wcViews = new Map(); // webContents.id → { ctx, tabId, view }
const adblockManager = adblock.createManager({
  dataDir: DATA_DIR,
  // Chromium's network stack handles decompression, redirects and timeouts
  // reliably for large filter lists (Node's global fetch can stall/crash).
  fetchImpl: (url, opts) => net.fetch(url, opts),
  onStats: stats => onAdblockStats(stats),
  onStateChange: info => onAdblockStateChange(info),
});
try { adblockManager.init(); }
catch (e) { console.warn('[Nova Shield] init failed:', e && e.message); }

function onAdblockStats(stats) {
  blockedCount = stats.total.blocked;
  broadcast('blocked-count', blockedCount);
  windowContexts.forEach(ctx => {
    if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
    const tabs = {};
    for (const id of Object.keys(stats.tabs || {})) {
      const entry = wcViews.get(Number(id));
      if (entry && entry.ctx === ctx) tabs[entry.tabId] = { ...stats.tabs[id] };
    }
    try { ctx.mainWindow.webContents.send('adblock-stats', { total: { ...stats.total }, tabs }); } catch {}
  });
}

function pushAdblockConfig(info) {
  const stealthChanged = !!(info && info.stealthChanged);
  const reason = info && info.reason;
  windowContexts.forEach(ctx => {
    if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) return;
    ctx.views.forEach(v => {
      const wc = v && v.webContents;
      if (!wc || wc.isDestroyed()) return;
      const url = wc.getURL();
      if (!/^https?:/i.test(url)) return;
      if (stealthChanged) {
        // Stealth injection happens at document_start: reload affected pages.
        if (reason !== 'siteMode' || !info.host || hostMatches(hostOfURL(url), info.host)) {
          try { wc.reload(); } catch {}
        }
        return;
      }
      try { wc.send('adblock-config-update', adblockManager.getPageConfig(url)); } catch {}
    });
  });
}

function onAdblockStateChange(info) {
  try { broadcast('adblock-state', adblockManager.getStateForUI()); } catch {}
  pushAdblockConfig(info);
}

// ── Native adblocker IPC ──────────────────────────────────────────────────────
const adblockFromUI = e => !!getCtx(e.sender);
const ADBLOCK_MAX_RULES_TEXT = 512 * 1024;
const ADBLOCK_EMPTY_PAGE_CONFIG = Object.freeze({
  revision: 0, host: '', mode: 'off', enabled: false, stealth: false, stealthScript: '',
  pageScript: '', cosmetic: { css: '', selectors: [], chains: [] },
});

// Synchronous config fetch from preload-page.js at document_start (page views).
ipcMain.on('adblock-page-config', e => {
  try {
    const wc = e.sender;
    const url = wc && !wc.isDestroyed() ? wc.getURL() : '';
    e.returnValue = adblockManager.getPageConfig(url);
  } catch {
    e.returnValue = ADBLOCK_EMPTY_PAGE_CONFIG;
  }
});

// Element picker confirmation from the page's isolated world preload.
ipcMain.handle('adblock-picker-result', (e, payload) => {
  try {
    const wc = e.sender;
    const entry = wcViews.get(wc.id);
    let host = entry && entry.view?.webContents && !entry.view.webContents.isDestroyed()
      ? hostOfURL(entry.view.webContents.getURL()) : '';
    if (!host && wc && !wc.isDestroyed()) host = hostOfURL(wc.getURL());
    if (!host) return { ok: false, error: 'No site to attach the rule to' };
    const selector = payload && typeof payload.selector === 'string' ? payload.selector.slice(0, 2048) : '';
    return adblockManager.addPickerRule(host, selector);
  } catch {
    return { ok: false, error: 'Picker failed' };
  }
});

ipcMain.handle('adblock-get-state', e => {
  if (!adblockFromUI(e)) return null;
  return adblockManager.getStateForUI();
});

ipcMain.handle('adblock-get-stats', (e, payload) => {
  const ctx = getCtx(e.sender);
  if (!ctx) return null;
  const out = { total: adblockManager.getTotalStats(), tab: { blocked: 0, surrogated: 0 } };
  const tabId = payload && (typeof payload.tabId === 'number' || typeof payload.tabId === 'string') ? payload.tabId : null;
  const v = tabId != null ? ctx.views.get(tabId) : null;
  if (v && v.webContents && !v.webContents.isDestroyed()) out.tab = adblockManager.getTabStats(v.webContents.id);
  return out;
});

ipcMain.handle('adblock-set-enabled', (e, payload) => {
  if (!adblockFromUI(e)) return { ok: false, error: 'Unauthorized' };
  return adblockManager.setEnabled(!!(payload && payload.enabled === true));
});

ipcMain.handle('adblock-set-site-mode', (e, payload) => {
  if (!adblockFromUI(e)) return { ok: false, error: 'Unauthorized' };
  const host = payload && typeof payload.host === 'string' ? payload.host.slice(0, 253) : '';
  const mode = payload && typeof payload.mode === 'string' && payload.mode.length <= 16 ? payload.mode : '';
  return adblockManager.setSiteMode(host, mode);
});

ipcMain.handle('adblock-set-list-enabled', (e, payload) => {
  if (!adblockFromUI(e)) return { ok: false, error: 'Unauthorized' };
  const id = payload && typeof payload.id === 'string' ? payload.id.slice(0, 80) : '';
  return adblockManager.setListEnabled(id, !!(payload && payload.enabled === true));
});

ipcMain.handle('adblock-add-list', async (e, payload) => {
  if (!adblockFromUI(e)) return { ok: false, error: 'Unauthorized' };
  const url = payload && typeof payload.url === 'string' ? payload.url.slice(0, 2048) : '';
  try { return await adblockManager.addUserList(url); }
  catch { return { ok: false, error: 'Could not add filter list' }; }
});

ipcMain.handle('adblock-remove-list', (e, payload) => {
  if (!adblockFromUI(e)) return { ok: false, error: 'Unauthorized' };
  const id = payload && typeof payload.id === 'string' ? payload.id.slice(0, 80) : '';
  return adblockManager.removeList(id);
});

ipcMain.handle('adblock-update-lists', async e => {
  if (!adblockFromUI(e)) return { ok: false, error: 'Unauthorized', results: [], errors: [] };
  try { return await adblockManager.updateAllLists(); }
  catch { return { ok: false, error: 'Update failed', results: [], errors: [] }; }
});

ipcMain.handle('adblock-validate-custom', (e, payload) => {
  if (!adblockFromUI(e)) return { ok: false, errors: [{ line: 0, message: 'Unauthorized' }], count: 0 };
  const kind = payload && payload.kind;
  if (kind !== 'network' && kind !== 'cosmetic') return { ok: false, errors: [{ line: 0, message: 'Unknown rule type' }], count: 0 };
  const text = payload && typeof payload.text === 'string' ? payload.text : '';
  if (text.length > ADBLOCK_MAX_RULES_TEXT) return { ok: false, errors: [{ line: 0, message: 'Rules text is too large' }], count: 0 };
  return adblockManager.validateCustom(kind, text);
});

ipcMain.handle('adblock-set-custom', (e, payload) => {
  if (!adblockFromUI(e)) return { ok: false, error: 'Unauthorized', errors: [] };
  const kind = payload && payload.kind;
  if (kind !== 'network' && kind !== 'cosmetic') return { ok: false, error: 'Unknown rule type', errors: [] };
  const text = payload && typeof payload.text === 'string' ? payload.text : null;
  if (text == null) return { ok: false, error: 'Invalid rules payload', errors: [] };
  if (text.length > ADBLOCK_MAX_RULES_TEXT) return { ok: false, error: 'Rules text is too large', errors: [] };
  return adblockManager.setCustomRules(kind, text);
});

ipcMain.handle('adblock-picker-start', (e, payload) => {
  const ctx = getCtx(e.sender);
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  const tabId = payload && (typeof payload.tabId === 'number' || typeof payload.tabId === 'string') ? payload.tabId : null;
  const v = tabId != null ? ctx.views.get(tabId) : null;
  if (!v || !v.webContents || v.webContents.isDestroyed()) return { ok: false, error: 'Open a web page first' };
  const url = v.webContents.getURL();
  const host = hostOfURL(url);
  if (!host || !/^https?:/i.test(url)) return { ok: false, error: 'Element picker works on web pages only' };
  try { v.webContents.send('adblock-picker-start'); } catch { return { ok: false, error: 'Could not start element picker' }; }
  return { ok: true, host };
});

ipcMain.handle('adblock-clear-picker', (e, payload) => {
  if (!adblockFromUI(e)) return { ok: false, error: 'Unauthorized' };
  const host = payload && typeof payload.host === 'string' ? payload.host.slice(0, 253) : '';
  return adblockManager.clearPickerRules(host);
});

// Report the engine actually rendering the page so sites select supported features.
const CHROME_UA = app.userAgentFallback
  .replace(/\sElectron\/\S+/g, '')
  .replace(/\snova-browser\/\S+/gi, '');

// Client hints: a real Chrome lists a "Google Chrome" brand next to "Chromium".
// Without it, OAuth providers (Google, Microsoft…) treat Nova as an unknown,
// possibly embedded browser. preload-page.js patches navigator.userAgentData to match.
// Overriding the UA string makes Chromium stop sending UA client hints, while
// navigator.userAgentData still exists — a mismatch that bot checks flag. Send
// the low-entropy hints exactly as Chrome does (secure origins only).
const CHROME_MAJOR = String(process.versions.chrome || '').split('.')[0];
const SEC_CH_UA = `"Chromium";v="${CHROME_MAJOR}", "Not(A:Brand";v="24", "Google Chrome";v="${CHROME_MAJOR}"`;
const SEC_CH_UA_PLATFORM = process.platform === 'win32' ? '"Windows"' : process.platform === 'darwin' ? '"macOS"' : '"Linux"';
const isTrustworthyURL = url => { try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'wss:' || isLocalHost(u.hostname); } catch { return false; } };
function withChromeBrand(value) {
  if (!value || /Google Chrome/.test(value)) return value;
  const m = value.match(/"Chromium";v="([^"]+)"/);
  return m ? `${value}, "Google Chrome";v="${m[1]}"` : value;
}
// Google refuses sign-in from Chromium-based apps it does not recognise ("This
// browser or app may not be secure"), whatever the UA says. Like other independent
// browsers, Nova presents itself as Firefox on Google's sign-in host only.
const FIREFOX_UA = process.platform === 'darwin'
  ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0'
  : process.platform === 'linux'
  ? 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'
  : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
// Note: the UA string is never changed mid-navigation — Chromium restarts the
// navigation when it does (redirect loops). Headers (below) and the page's own
// view of navigator (preload-page.js) carry the Firefox identity instead.
const isGoogleSignIn = url => { try { return new URL(url).hostname === 'accounts.google.com'; } catch { return false; } };
// Every request a Google sign-in page makes must carry the same identity as the
// page itself (Google compares them), so decide by the page, not only the URL.
function wantsFirefoxIdentity(details) {
  if (isGoogleSignIn(details.url)) return true;
  try {
    const wc = details.webContentsId != null && require('electron').webContents.fromId(details.webContentsId);
    return !!(wc && !wc.isDestroyed() && isGoogleSignIn(wc.getURL()));
  } catch { return false; }
}

// ── Session hooks ─────────────────────────────────────────────────────────────
// Electron keeps ONE listener per webRequest event per session: registering a
// second onBeforeRequest silently replaces the first (that is how enabling
// HTTPS-Only used to switch off the tracker blocker). So every rule lives here,
// installed exactly once per session.
const _hookedSessions = new WeakSet();
const isLocalHost = h => h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.local');

function installSessionHooks(ses) {
  if (_hookedSessions.has(ses)) return;
  _hookedSessions.add(ses);
  try { ses.setUserAgent(CHROME_UA); } catch {}

  ses.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, cb) => {
    const url = details.url;
    // Block the Nova dev secret URL at network level
    if (url.toLowerCase().includes('nova-d.access')) return cb({ cancel: true });
    // HTTPS-Only: upgrade plain HTTP (except local hosts)
    if (_httpsOnly && url.startsWith('http://')) {
      let host = '';
      try { host = new URL(url).hostname; } catch {}
      if (!isLocalHost(host)) return cb({ redirectURL: 'https://' + url.slice('http://'.length) });
    }
    // "Show images" off: block page images (never the Nova UI's own images).
    // Kept ahead of the adblocker so its cancel always wins over a surrogate.
    if (_blockImages && details.resourceType === 'image' && !windowContexts.has(details.webContentsId))
      return cb({ cancel: true });
    // Native adblocker (Nova Shield): filter lists, custom rules, surrogates
    try {
      if (adblockManager.ready) {
        const entry = details.webContentsId != null ? wcViews.get(details.webContentsId) : null;
        let pageHost = '';
        if (entry && entry.view && entry.view.webContents && !entry.view.webContents.isDestroyed()) {
          pageHost = hostOfURL(entry.view.webContents.getURL());
        } else if (details.webContentsId != null) {
          try {
            const wc = require('electron').webContents.fromId(details.webContentsId);
            if (wc && !wc.isDestroyed()) pageHost = hostOfURL(wc.getURL());
          } catch {}
        }
        const decision = adblockManager.handleRequest(details, { pageHost });
        if (decision) return cb(decision);
      }
    } catch {}
    cb({});
  });

  ses.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, (details, cb) => {
    const h = { ...details.requestHeaders };
    // Strip Electron from the UA (keeps per-tab overrides such as device emulation)
    h['User-Agent'] = h['User-Agent'] ? h['User-Agent'].replace(/\s*Electron\/[\d.]+/g, '') : CHROME_UA;
    if (wantsFirefoxIdentity(details)) {
      h['User-Agent'] = FIREFOX_UA;
      for (const k of Object.keys(h)) if (/^sec-ch-ua/i.test(k)) delete h[k];
    } else {
      for (const k of Object.keys(h)) {
        if (/^sec-ch-ua$/i.test(k) || /^sec-ch-ua-full-version-list$/i.test(k)) h[k] = withChromeBrand(h[k]);
      }
      const has = name => Object.keys(h).some(k => k.toLowerCase() === name);
      if (CHROME_MAJOR && !has('sec-ch-ua') && isTrustworthyURL(details.url) && !/Firefox\//.test(h['User-Agent'] || '')
          && !/Mobile|Android|iPhone/.test(h['User-Agent'] || '')) {
        h['sec-ch-ua'] = SEC_CH_UA;
        h['sec-ch-ua-mobile'] = '?0';
        h['sec-ch-ua-platform'] = SEC_CH_UA_PLATFORM;
      }
    }
    if (_gpcEnabled) h['Sec-GPC'] = '1'; else delete h['Sec-GPC'];
    cb({ requestHeaders: h });
  });

  // Response security headers (COOP/COEP/X-Frame-Options) are left intact: they
  // enable cross-origin-isolated features and protect against clickjacking.

  // Dev-mode network log (onCompleted / onErrorOccurred only)
  _hookNetworkMonitor(ses);

  // Downloads — every session (private windows/tabs included) saves to the downloads folder
  ses.on('will-download', (e, item) => {
    const id = ++dlId, filename = item.getFilename(), savePath = uniqueDownloadPath(filename);
    item.setSavePath(savePath);
    const info = { id, filename: path.basename(savePath), url: item.getURL(), path: savePath, size: item.getTotalBytes(), received: 0, state: 'progressing',
                   mime: item.getMimeType(), started: Date.now(), isPrivate: !ses.isPersistent() };
    dlMap.set(id, info);
    dlItems.set(id, item);
    broadcast('download-started', info);
    dlEvents.emit('started', info);
    item.on('updated', () => {
      info.received = item.getReceivedBytes();
      info.size = item.getTotalBytes() || info.size;
      const percent = info.size ? (info.received / info.size) * 100 : 0;
      broadcast('download-progress', { id, received: info.received, size: info.size, filename: info.filename, percent });
    });
    item.on('done', (e, state) => {
      info.state = state; info.received = item.getReceivedBytes();
      dlItems.delete(id);
      dlEvents.emit('done', info);
      broadcast('download-complete', { id, state, path: savePath, filename: info.filename });
      broadcast(state === 'completed' ? 'download-done' : 'download-error', { id, state, path: savePath, filename: info.filename });
    });
  });
}

// Never overwrite an existing file: "file.pdf" → "file (1).pdf"
function uniqueDownloadPath(filename) {
  const safe = path.basename(filename || 'download') || 'download';
  const ext = path.extname(safe), base = safe.slice(0, safe.length - ext.length);
  let candidate = path.join(DL_DIR, safe);
  for (let n = 1; fs.existsSync(candidate) && n < 1000; n++) candidate = path.join(DL_DIR, `${base} (${n})${ext}`);
  return candidate;
}

// Private tabs opened inside a normal window share one in-memory session per window
function getPrivateTabSession(ctx) {
  if (!ctx.privateTabSession) {
    ctx.privateTabSession = session.fromPartition(`private-tabs:${ctx.id}`, { cache: false });
    installSessionHooks(ctx.privateTabSession);
    const vpn = vpnState.get(ctx.id);
    if (vpn?.active) ctx.privateTabSession.setProxy({ proxyRules: vpn.proxy, proxyBypassRules: 'localhost,127.0.0.1,::1' }).catch(() => {});
  }
  return ctx.privateTabSession;
}
const isPrivateTab = (ctx, tabId) => ctx.isPrivate || ctx.privateTabIds.has(tabId);

// ── Window contexts ───────────────────────────────────────────────────────────
const windowContexts = new Map();
let uiServer;
let legacyPreferences = {};
let starting = true;
let ctxIdCounter = 0;
const getCtx = sender => windowContexts.get(sender.id);

function broadcast(channel, data) {
  windowContexts.forEach(ctx => {
    if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send(channel, data);
  });
}

// ── Safe URL helper (handles about:, chrome:, view-source:, nova:) ─────────────
function isSafeURL(url) {
  if (!url) return false;
  const safe = /^(https?|ftp|file|about|data|blob|view-source):/i;
  return safe.test(url) || url === 'about:blank' || url === 'about:newtab';
}

// ── Documents: file:// PDFs and text files open in Nova's viewer/editor ────────
// The viewer (doc-viewer.html on the UI origin) gets the file only through a
// one-off token Nova itself created, so web pages cannot make it read local files.
const DOC_TEXT_EXT = /\.(txt|text|md|markdown|csv|tsv|log|json|jsonc|xml|ya?ml|ini|cfg|conf|toml|env|js|mjs|cjs|ts|tsx|jsx|css|scss|py|java|c|cc|cpp|h|hpp|cs|go|rs|rb|php|sh|ps1|bat|cmd|sql|lua|kt|swift)$/i;
const PDFJS_AVAILABLE = (() => { try { return fs.existsSync(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs')); } catch { return false; } })();
const _docTokens = new Map(); // token → { path, url, kind }
function docInfoFor(url) {
  if (typeof url !== 'string' || !/^file:/i.test(url)) return null;
  let p; try { p = fileURLToPath(url.split('#')[0]); } catch { return null; }
  if (/\.pdf$/i.test(p)) return PDFJS_AVAILABLE ? { kind: 'pdf', path: p } : null; // else Chromium's own PDF viewer
  if (DOC_TEXT_EXT.test(p)) return { kind: 'text', path: p };
  return null;
}
function docViewerURL(url) {
  const info = docInfoFor(url);
  if (!info || !uiServer) return null;
  const token = require('crypto').randomBytes(18).toString('hex');
  _docTokens.set(token, { ...info, url: url.split('#')[0] });
  return `${uiServer.origin}/doc-viewer.html?t=${token}`;
}
const resolveDocURL = url => docViewerURL(url) || url;
// Viewer URL → the file URL it shows (for the address bar and history)
function docFileForViewerURL(u) {
  if (!uiServer || typeof u !== 'string' || !u.startsWith(uiServer.origin + '/doc-viewer.html')) return null;
  try { return _docTokens.get(new URL(u).searchParams.get('t')) || null; } catch { return null; }
}
function docForSender(sender) {
  try { return docFileForViewerURL(sender.getURL()); } catch { return null; }
}
ipcMain.handle('doc-open', async e => {
  const doc = docForSender(e.sender); if (!doc) return null;
  try {
    const data = await fs.promises.readFile(doc.path);
    let writable = true; try { await fs.promises.access(doc.path, fs.constants.W_OK); } catch { writable = false; }
    return { name: path.basename(doc.path), path: doc.path, url: doc.url, kind: doc.kind, writable,
             data: doc.kind === 'text' ? data.toString('utf8') : new Uint8Array(data) };
  } catch (err) { return { error: err.code === 'ENOENT' ? 'This file no longer exists' : 'Nova could not open this file' }; }
});
const docPayload = data => typeof data === 'string' ? data : Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(data || []));
ipcMain.handle('doc-save', async (e, { data } = {}) => {
  const doc = docForSender(e.sender); if (!doc) return { ok: false };
  try { await fs.promises.writeFile(doc.path, docPayload(data)); return { ok: true }; }
  catch { return { ok: false, error: 'Nova could not save this file (it may be read-only or open in another app)' }; }
});
ipcMain.handle('doc-save-as', async (e, { data } = {}) => {
  const doc = docForSender(e.sender); if (!doc) return { ok: false };
  const win = BrowserWindow.fromWebContents(e.sender) || [...windowContexts.values()].find(c => [...c.views.values()].some(v => v.webContents === e.sender))?.mainWindow;
  const ext = path.extname(doc.path).slice(1) || 'txt';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: doc.path, filters: [{ name: ext.toUpperCase(), extensions: [ext] }, { name: 'All files', extensions: ['*'] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  try { await fs.promises.writeFile(filePath, docPayload(data)); return { ok: true, path: filePath }; }
  catch { return { ok: false, error: 'Nova could not save the file there' }; }
});
ipcMain.on('doc-summarize', (e, { text } = {}) => {
  if (!docForSender(e.sender) || typeof text !== 'string') return;
  for (const ctx of windowContexts.values()) {
    for (const [tabId, v] of ctx.views) if (v.webContents === e.sender && !ctx.mainWindow.isDestroyed())
      ctx.mainWindow.webContents.send('keyboard-shortcut', { action: 'ai-summarize', tabId, text: text.slice(0, 24000) });
  }
});

// ── Create Window ─────────────────────────────────────────────────────────────
async function readLegacyPreferences() {
  const migration = new BrowserWindow({ show: false, webPreferences: {
    nodeIntegration: false, contextIsolation: true, sandbox: true,
  } });
  try {
    await migration.loadURL(pathToFileURL(path.join(__dirname, 'storage-migration.html')).href);
    return await migration.webContents.executeJavaScript(`Object.fromEntries(
      Object.keys(localStorage).filter(key => key.startsWith('nova')).map(key => [key, localStorage.getItem(key)])
    )`);
  } catch { return {}; }
  finally { migration.destroy(); }
}
ipcMain.on('get-legacy-preferences', event => {
  const ctx = getCtx(event.sender);
  event.returnValue = ctx && !ctx.isPrivate ? legacyPreferences : {};
});

function createWindow(isPrivate = false, initialUrl = null, pos = null) {
  const ctxId   = ++ctxIdCounter;
  const privSes = isPrivate
    ? session.fromPartition(`private:${ctxId}`, { cache: false })
    : session.defaultSession;

  const winOpts = {
    width: 1280, height: 800, minWidth: 900, minHeight: 600,
    show: false, frame: false,
    backgroundColor: isPrivate ? '#1f1f23' : (require('electron').nativeTheme.shouldUseDarkColors ? '#202124' : '#dee1e6'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false,
      webviewTag: true,  webSecurity: true,  sandbox: true,
      session: privSes,
    },
  };
  if (pos) { winOpts.x = pos.x; winOpts.y = pos.y; }

  const win = new BrowserWindow(winOpts);

  // The only <webview> is the sidebar app panel. Each one is checked before it
  // attaches: no preload, sandboxed, isolated, web addresses only, and popups
  // open as Nova tabs instead of bare windows.
  win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    Object.assign(webPreferences, { nodeIntegration: false, nodeIntegrationInSubFrames: false,
                                    contextIsolation: true, sandbox: true, webSecurity: true });
    delete params.allowpopups;
    const src = String(params.src || '');
    if (params.partition !== 'persist:sidebar' || !(src === 'about:blank' || /^https?:\/\//i.test(src))) event.preventDefault();
  });
  win.webContents.on('did-attach-webview', (_event, guest) => {
    guest.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url) && !win.isDestroyed()) win.webContents.send('open-url-new-tab', { url });
      return { action: 'deny' };
    });
    guest.on('will-navigate', (e, url) => { if (!/^https?:\/\//i.test(url)) e.preventDefault(); });
  });

  // Strip Electron from outgoing UA for the UI window
  win.webContents.setUserAgent(CHROME_UA);

  const wcId = win.webContents.id; // cache before window can be destroyed (Bug #3 fix)
  const ctx = {
    id: ctxId, mainWindow: win, isPrivate, session: privSes,
    views: new Map(), activeViewId: null, viewExtraTop: 0, panelExtraTop: 0, sidebarWidth: 0,
    chromeHeight: 88, // dynamically updated by renderer via 'set-chrome-height'
    splitActive: false, splitSecondaryId: null, splitRatio: 0.5,
    detachedTabUrl: initialUrl,
    privateTabIds: new Set(), // private tabs inside a normal window
    privateTabSession: null,
  };
  windowContexts.set(wcId, ctx);

  win.once('ready-to-show', () => { win.show(); win.focus(); });
  setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) { win.show(); win.focus(); } }, 2000);

  win.webContents.on('did-finish-load', () => {
    win.webContents.send('init', {
      date: new Date().toLocaleDateString('en-US', { weekday:'long', month:'long', day:'numeric' }),
      appVersion: APP_VERSION,
      bookmarks, history: history.slice(0, 100), blocked: blockedCount,
      isPrivate, extensions: loadedExts,
      adblock: adblockManager.ready ? adblockManager.getStateForUI() : null,
      initialUrl,
    });
  });
  win.webContents.on('console-message', e => console.log(`[UI:${ctxId}]`, e.message));
  // Mouse back/forward buttons (Windows app-commands), as in Chrome
  win.on('app-command', (_e, cmd) => {
    const v = ctx.activeViewId && ctx.views.get(ctx.activeViewId);
    if (!v || v.webContents.isDestroyed()) return;
    if (cmd === 'browser-backward') goBackFromView(ctx, ctx.activeViewId, v);
    else if (cmd === 'browser-forward' && v.webContents.navigationHistory.canGoForward()) v.webContents.navigationHistory.goForward();
    else if (cmd === 'browser-refresh') v.webContents.reload();
  });
  win.on('resize', () => {
    if (ctx._popupOpen) {
      ctx._popupOpen = false; updateCover(ctx);
      win.webContents.send('close-browser-popups');
    }
    repositionView(ctx);
  });
  // Restoring from minimize: re-layout and force a repaint (twice — Windows
  // reports the final size a moment after 'restore')
  const refreshSoon = () => { refreshViews(ctx); setTimeout(() => refreshViews(ctx), 250); };
  win.on('restore',    refreshSoon);
  win.on('show',       refreshSoon);
  win.on('focus',      () => refreshViews(ctx));
  win.on('enter-full-screen', () => {
    // BrowserView fills entire window in fullscreen
    if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('fullscreen-change', { active: true });
    repositionView(ctx);
  });
  win.on('leave-full-screen', () => {
    if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('fullscreen-change', { active: false });
    repositionView(ctx);
  });
  win.on('maximize',   () => win.webContents.send('win-state', { maximized: true  }));
  win.on('unmaximize', () => win.webContents.send('win-state', { maximized: false }));
  win.on('closed',     () => { ctx.prompt?.done('dismiss'); if (ctx.promptView) closeView(ctx.promptView); ctx.views.forEach(closeView); ctx.views.clear(); windowContexts.delete(wcId); });

  // UA, tracker blocking, HTTPS-only, GPC rules for this session (one listener per event)
  installSessionHooks(privSes);

  // Preserve response policies: COOP/COEP enable cross-origin-isolated features.
  const htmlURL = uiServer.origin + '/index.html';
  win.webContents.on('will-navigate', (event, target) => {
    if (new URL(target).origin !== uiServer.origin) event.preventDefault();
  });
  // Auth SDKs own their popup URL, state and postMessage exchange.
  win.webContents.setWindowOpenHandler(({ url }) => ({
    action: url === 'about:blank' || /^https:\/\//i.test(url) ? 'allow' : 'deny',
    overrideBrowserWindowOptions: {
      width: 520, height: 720, autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload-page.js'),
        nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
      },
    },
  }));
  win.webContents.on('did-create-window', child => child.setMenu(null));
  win.loadURL(htmlURL).catch(err => console.error('[Nova] Load error:', err));

  // ── Close confirmation ─────────────────────────────────────────────────────
  win.on('close', async (e) => {
    // _cleanExit = whole app is quitting; ctx._closeConfirmed = this window only
    if (_cleanExit || ctx._closeConfirmed) return;
    e.preventDefault();
    saveSession(ctx);
    const confirmClose = () => {
      ctx._closeConfirmed = true;
      // Only mark the session clean when the last window closes
      if (windowContexts.size <= 1) markCleanExit();
      if (!win.isDestroyed()) win.close();
    };
    try {
      const { response } = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['Close Nova', 'Cancel'],
        defaultId: 0, cancelId: 1,
        title: 'Close Nova Browser',
        message: 'Close Nova Browser?',
        detail: 'Your open tabs will be saved and restored next time.',
      });
      if (response === 0) confirmClose();
    } catch(err) { confirmClose(); }
  });
  return ctx;
}

// ── View layout ───────────────────────────────────────────────────────────────
function getContentBounds(ctx, side = 'full', { auto = true } = {}) {
  const [w, h] = ctx.mainWindow.getContentSize();
  const fullscreen = ctx.mainWindow.isFullScreen();
  const top = fullscreen ? 0 : (ctx.chromeHeight ?? 88) + (ctx.viewExtraTop || 0) + (ctx.panelExtraTop || 0);
  const y = Math.min(h, Math.max(0, Math.ceil(top)));
  const x = fullscreen ? 0 : Math.min(w, Math.max(0, ctx.verticalTabWidth || 0));
  const width = Math.max(0, w - x - (fullscreen ? 0 : ctx.sidebarWidth || 0));
  let height = Math.max(0, h - y - (fullscreen ? 0 : ctx.statusBarHeight ?? 22));
  // Bars and toasts from the UI (password offer, find bar, toasts…) push the page
  // in from the top/bottom edge, like Chrome's infobars, so they are never hidden under it.
  let ay = y;
  if (auto && ctx.autoInset) {
    const t = Math.min(ctx.autoInset.top || 0, height), b = Math.min(ctx.autoInset.bottom || 0, height - t);
    ay = y + t; height = Math.max(0, height - t - b);
  }
  if (ctx.splitActive && side !== 'full') {
    const gap = Math.min(4, width);
    const leftWidth = Math.floor((width - gap) * (ctx.splitRatio ?? 0.5));
    if (side === 'left') return { x, y: ay, width: leftWidth, height };
    return { x: x + leftWidth + gap, y: ay, width: width - gap - leftWidth, height };
  }
  return { x, y: ay, width, height };
}
// The UI needs to know where pages sit (before UI insets) to keep its own
// prompts from ending up underneath them.
function sendPageArea(ctx) {
  if (ctx.mainWindow.isDestroyed() || ctx.mainWindow.isMinimized()) return;
  const bounds = ctx.activeViewId ? getContentBounds(ctx, 'full', { auto: false }) : null;
  const key = JSON.stringify(bounds);
  if (key === ctx._pageAreaKey) return;
  ctx._pageAreaKey = key;
  ctx.mainWindow.webContents.send('page-area', { bounds });
}
// A page that has not painted yet (Chrome-style paint holding) is parked just right
// of the window at its REAL size, so it lays out correctly before being revealed.
function parkedBounds(ctx, side) {
  const b = getContentBounds(ctx, side);
  const [w] = ctx.mainWindow.getContentSize();
  return { ...b, x: w + 100 + b.x };
}
function placeView(ctx, v, side) {
  if (!v || v.webContents.isDestroyed()) return;
  v.setBounds(v._awaitingPaint ? parkedBounds(ctx, side) : getContentBounds(ctx, side));
}
function repositionView(ctx) {
  if (ctx.mainWindow.isDestroyed()) return;
  // Minimized windows report a tiny/zero size — laying out now would collapse the page
  if (ctx.mainWindow.isMinimized()) return;
  sendPageArea(ctx);
  updatePrompt(ctx);
  // Pages are detached while an overlay/dialog/toolbar popup is showing
  // (except during a passkey request — see 'webauthn-state')
  if ((ctx._overlayOpen || ctx._popupOpen) && !ctx._webauthnHold) return;
  if (!ctx.activeViewId) return;
  if (ctx._heldView && !ctx._heldView.webContents.isDestroyed()) ctx._heldView.setBounds(getContentBounds(ctx));
  placeView(ctx, ctx.views.get(ctx.activeViewId), ctx.splitActive ? 'left' : 'full');
  if (ctx.splitActive && ctx.splitSecondaryId) placeView(ctx, ctx.views.get(ctx.splitSecondaryId), 'right');
}
// After minimize/restore (or a GPU reset) Windows can leave the page layer blank
// until something forces a repaint: re-apply bounds and invalidate the pages.
function refreshViews(ctx) {
  if (ctx.mainWindow.isDestroyed() || ctx.mainWindow.isMinimized()) return;
  repositionView(ctx);
  [ctx.activeViewId, ctx.splitActive ? ctx.splitSecondaryId : null].forEach(id => {
    const v = id && ctx.views.get(id);
    if (v && !v.webContents.isDestroyed()) { try { v.webContents.invalidate(); } catch {} }
  });
}
function sendNavState(ctx, tabId, view) {
  if (!view?.webContents || view.webContents.isDestroyed()) return;
  if (ctx.mainWindow.isDestroyed()) return;
  ctx.mainWindow.webContents.send('nav-state', {
    tabId,
    canGoBack:    view.webContents.navigationHistory.canGoBack(),
    canGoForward: view.webContents.navigationHistory.canGoForward(),
    isLoading:    view.webContents.isLoading(),
    url:          view._errorUrl || docFileForViewerURL(view.webContents.getURL())?.url || view.webContents.getURL(),
    zoom:         Math.round(view.webContents.getZoomFactor() * 100),
    isMuted:      view.webContents.isAudioMuted(),
  });
}

// ── Create BrowserView ────────────────────────────────────────────────────────
function createView(ctx, tabId, url, zoom = 100, { holdPaint = false } = {}) {
  // Replacing a view for the same tab (e.g. after visiting the new tab page): destroy the old one
  if (ctx.views.has(tabId)) destroyView(ctx, tabId);
  const tabIsPrivate = isPrivateTab(ctx, tabId);
  const ses = ctx.isPrivate ? ctx.session
            : tabIsPrivate ? getPrivateTabSession(ctx)
            : session.defaultSession;
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload-page.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      sandbox: true,
      session: ses,
      javascript: _jsEnabled,
      plugins: true, // Chromium's PDF viewer (used when pdf.js isn't installed)
    },
  });
  // Kept for the tab's whole life: once a WebContentsView's page is closed,
  // view.webContents reads as undefined, but events can still arrive while it
  // tears down. This reference stays valid and reports isDestroyed().
  const pageWc = view.webContents;
  // Adblocker bookkeeping: per-tab counters + page host resolution.
  view._wcId = pageWc.id;
  wcViews.set(pageWc.id, { ctx, tabId, view });
  pageWc.once('destroyed', () => {
    try { wcViews.delete(pageWc.id); adblockManager.removeTabCounters(pageWc.id); } catch {}
  });
  // Tab handlers ignore events that arrive after the page was closed.
  const guarded = fn => (...args) => { if (!pageWc.isDestroyed()) return fn(...args); };
  const onPage = (event, fn) => pageWc.on(event, guarded(fn));
  const oncePage = (event, fn) => pageWc.once(event, guarded(fn));
  const initialZoom = zoom > 0 && zoom <= 3 ? zoom : zoom / 100;
  // Match Chromium's default page canvas instead of revealing Nova's placeholder.
  view.setBackgroundColor('#ffffff');
  pageWc.setZoomFactor(Number.isFinite(initialZoom) && initialZoom > 0 ? Math.max(0.3, Math.min(initialZoom, 3)) : 1);
  pageWc.setUserAgent(CHROME_UA);
  // YouTube checks session-level UA too
  ses.setUserAgent(CHROME_UA);
  // All bounds are managed by repositionView, including split panes and overlays.
  // Chrome-style "paint holding": the new page stays parked (the user keeps seeing
  // what was there — e.g. the New Tab page) until it has content, instead of an
  // empty placeholder while it loads.
  // Only when leaving the New Tab page (renderer asks via holdPaint); split panes,
  // restored tabs and tabs opened from links show immediately.
  view._awaitingPaint = !!holdPaint;
  view.setBounds(view._awaitingPaint ? parkedBounds(ctx, 'full') : getContentBounds(ctx));
  const reveal = () => {
    if (!view._awaitingPaint || pageWc.isDestroyed()) return;
    // Navigation that produced no page (e.g. a link that only starts a download)
    if (!pageWc.getURL()) {
      clearTimeout(view._revealTimer);
      if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('keyboard-shortcut', { action: 'go-newtab', tabId });
      return;
    }
    view._awaitingPaint = false;
    clearTimeout(view._revealTimer);
    // Drop the page that was held on screen while this one loaded
    const held = ctx._heldView;
    if (held && ctx.activeViewId === tabId) {
      ctx._heldView = null;
      try { if (!ctx.mainWindow.isDestroyed() && ctx.views.get(ctx.activeViewId) !== held) detachView(ctx.mainWindow, held); } catch {}
    }
    if (ctx.activeViewId === tabId || ctx.splitSecondaryId === tabId) repositionView(ctx);
    if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('tab-revealed', { tabId });
  };
  view._reveal = reveal;
  // Ctrl+wheel and touchpad pinch zoom, like Chrome
  onPage('zoom-changed', (_e, dir) => {
    const steps = [0.25,0.33,0.5,0.67,0.75,0.8,0.9,1,1.1,1.25,1.5,1.75,2,2.5,3,4,5];
    const cur = pageWc.getZoomFactor();
    const z = dir === 'in' ? (steps.find(s => s > cur + 0.001) ?? 5) : ([...steps].reverse().find(s => s < cur - 0.001) ?? 0.25);
    pageWc.setZoomFactor(z);
    if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('zoom-changed', { tabId, zoom: Math.round(z * 100) });
  });
  oncePage('did-finish-load', () => { try { pageWc.setVisualZoomLevelLimits(1, 3); } catch {} });
  // Hovered link → URL bubble at the bottom-left (Chrome's status bubble)
  onPage('update-target-url', (_e, u) => {
    if (!pageWc.isDestroyed()) pageWc.send('nova-link-bubble', u || '');
  });
  if (view._awaitingPaint) view._revealTimer = setTimeout(reveal, 15000); // never hold forever
  onPage('dom-ready', () => setTimeout(reveal, 60));         // first document is ready to paint
  onPage('did-navigate', () => {                             // committed: reveal soon even if dom-ready is slow
    clearTimeout(view._revealTimer); view._revealTimer = setTimeout(reveal, 700);
  });
  onPage('did-stop-loading', reveal);
  // No setAutoResize: bounds are always set explicitly (repositionView). Auto-resize
  // scaled the page down to nothing when the window was minimized.

  // Renderer killed (crash, out of memory, Windows reclaiming memory while minimized):
  // without this the tab stayed a blank placeholder until the user reloaded by hand.
  onPage('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit') return;
    console.warn(`[Nova] Tab ${tabId} renderer gone: ${details.reason} (${details.exitCode})`);
    const now = Date.now();
    view._crashTimes = (view._crashTimes || []).filter(t => now - t < 60000);
    view._crashTimes.push(now);
    if (view._crashTimes.length > 3) return; // crash loop — leave it for the user to reload
    if (ctx.activeViewId === tabId || ctx.splitSecondaryId === tabId) {
      setTimeout(() => { if (!pageWc.isDestroyed()) pageWc.reload(); }, 300);
    } else {
      view._needsReload = true; // reload when the user switches back to it
    }
  });

  const send = (ch, d) => { if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send(ch, d); };

  onPage('did-navigate', (e, u) => {
    // New document committed: reset the per-tab shield counters
    try { adblockManager.resetTabCounters(pageWc.id); } catch {}
    // Our own error page is a data: URL — keep showing the URL that failed, and keep it out of history
    if (u && u.startsWith('data:') && view._errorUrl) {
      send('tab-navigated', { tabId, url: view._errorUrl, title: 'Page unavailable' });
      sendNavState(ctx, tabId, view);
      return;
    }
    view._errorUrl = null;
    const doc = docFileForViewerURL(u);
    if (doc) u = doc.url; // show the document, not the viewer
    const title = pageWc.getTitle();
    send('tab-navigated', { tabId, url: u, title });
    sendNavState(ctx, tabId, view);
    if (!tabIsPrivate && u && !/^(about|chrome|devtools|data|blob):/i.test(u))
      pushHistory(u, title, null, tabIsPrivate);
  });
  onPage('did-navigate-in-page', (e, u, isMainFrame) => {
    if (!isMainFrame) return;
    send('tab-navigated', { tabId, url: u, title: pageWc.getTitle() });
    sendNavState(ctx, tabId, view);
  });
  onPage('page-title-updated', (e, t) => {
    if (view._errorUrl) return;
    send('tab-title-updated', { tabId, title: t });
    if (!tabIsPrivate) { const h = history.find(x => x.url === pageWc.getURL()); if (h) { h.title = t; writeJ(HIST_FILE, history); } }
  });
  onPage('page-favicon-updated', (e, favs) => {
    if (!favs[0]) return;
    send('tab-favicon-updated', { tabId, favicon: favs[0] });
    if (!tabIsPrivate) { const h = history.find(x => x.url === pageWc.getURL()); if (h) { h.favicon = favs[0]; writeJ(HIST_FILE, history); } }
  });
  onPage('did-start-loading',   ()    => send('tab-loading', { tabId, loading: true  }));
  onPage('did-stop-loading',    ()    => { send('tab-loading', { tabId, loading: false }); sendNavState(ctx, tabId, view); });
  onPage('did-fail-load', (e, code, desc, failUrl, isMainFrame) => {
    if (!isMainFrame) return; // A failed embed must not replace its parent page.
    // -3 = ERR_ABORTED (user nav/redirect), 0 = no error — ignore both
    if (code === -3 || code === 0) return;
    // Don't inject on internal protocols
    if (!failUrl || !/^https?:\/\//i.test(failUrl)) return;
    const errorPage = generateErrorPage(code, desc, failUrl);
    view._errorUrl = failUrl;
    pageWc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(errorPage)).catch(() => {});
    send('tab-navigated', { tabId, url: failUrl, title: 'Page unavailable' });
    send('tab-loading', { tabId, loading: false });
    // Dead VPN proxy: switch proxy (or go direct) and retry this tab automatically
    if (PROXY_ERROR_CODES.has(code) && vpnState.get(ctx.id)?.active) {
      (ctx._vpnFailedTabs ||= new Set()).add(tabId);
      vpnCheckOrFailover(ctx, vpnState.get(ctx.id));
    }
  });
  onPage('found-in-page', (e, r) => {
    send('find-result', { tabId, active: r.activeMatchOrdinal, total: r.matches });
  });
  onPage('audio-state-changed', () => {
    if (!pageWc.isDestroyed()) send('tab-audio', { tabId, audible: pageWc.isCurrentlyAudible(), muted: pageWc.isAudioMuted() });
  });

  // Context menu — same entries and order as Chrome
  onPage('context-menu', (e, p) => {
    const { clipboard } = require('electron');
    const wc = pageWc;
    const items = [];
    const sep = () => { if (items.length && items[items.length - 1].type !== 'separator') items.push({ type: 'separator' }); };
    // Media element under the pointer (p.x/p.y are in view pixels)
    const onMedia = js => wc.executeJavaScript(`(() => { const z = ${wc.getZoomFactor()}; const el = document.elementFromPoint(${p.x} / z, ${p.y} / z); const m = el && (el.closest('video,audio')); if (!m) return; ${js} })()`).catch(() => {});

    // Spelling
    if (p.misspelledWord) {
      (p.dictionarySuggestions || []).slice(0, 5).forEach(w => items.push({ label: w, click: () => wc.replaceMisspelling(w) }));
      if (!(p.dictionarySuggestions || []).length) items.push({ label: 'No spelling suggestions', enabled: false });
      items.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
      sep();
    }
    if (p.linkURL) {
      items.push({ label: 'Open link in new tab',            click: () => send('open-url-new-tab', { url: p.linkURL, background: true }) });
      items.push({ label: 'Open link in new window',         click: () => createWindow(ctx.isPrivate, p.linkURL) });
      items.push({ label: 'Open link in InPrivate window',   click: () => createWindow(true, p.linkURL) });
      sep();
      items.push({ label: 'Save link as…',                   click: () => wc.downloadURL(p.linkURL) });
      items.push({ label: 'Copy link address',               click: () => clipboard.writeText(p.linkURL) });
      if (p.linkText && p.mediaType !== 'image') items.push({ label: 'Copy link text', click: () => clipboard.writeText(p.linkText) });
      sep();
    }
    if (p.mediaType === 'image' && p.srcURL) {
      items.push({ label: 'Open image in new tab',  click: () => send('open-url-new-tab', { url: p.srcURL, background: true }) });
      items.push({ label: 'Save image as…',         click: () => wc.downloadURL(p.srcURL) });
      items.push({ label: 'Copy image',             click: () => wc.copyImageAt(p.x, p.y) });
      items.push({ label: 'Copy image address',     click: () => clipboard.writeText(p.srcURL) });
      sep();
    }
    if ((p.mediaType === 'video' || p.mediaType === 'audio') && p.srcURL !== undefined) {
      const f = p.mediaFlags || {};
      items.push({ label: f.isPaused ? 'Play' : 'Pause', click: () => onMedia('m.paused ? m.play() : m.pause()') });
      items.push({ label: f.isMuted ? 'Unmute' : 'Mute', click: () => onMedia('m.muted = !m.muted') });
      items.push({ label: 'Loop', type: 'checkbox', checked: !!f.isLooping, click: () => onMedia('m.loop = !m.loop') });
      items.push({ label: 'Show controls', type: 'checkbox', checked: !!f.isControlsVisible, click: () => onMedia('m.controls = !m.controls') });
      if (p.mediaType === 'video') items.push({ label: 'Picture in picture', click: () => onMedia('document.pictureInPictureElement ? document.exitPictureInPicture() : m.requestPictureInPicture()') });
      sep();
      if (p.srcURL && /^https?:/i.test(p.srcURL)) {
        items.push({ label: `Open ${p.mediaType} in new tab`, click: () => send('open-url-new-tab', { url: p.srcURL, background: true }) });
        items.push({ label: `Save ${p.mediaType} as…`,       click: () => wc.downloadURL(p.srcURL) });
        items.push({ label: `Copy ${p.mediaType} address`,   click: () => clipboard.writeText(p.srcURL) });
        sep();
      }
    }
    if (p.isEditable) {
      const ef = p.editFlags || {};
      items.push({ label: 'Emoji', click: () => app.showEmojiPanel() });
      sep();
      items.push({ label: 'Undo',  role: 'undo',  enabled: ef.canUndo !== false });
      items.push({ label: 'Redo',  role: 'redo',  enabled: ef.canRedo !== false });
      sep();
      items.push({ label: 'Cut',   role: 'cut',   enabled: ef.canCut !== false });
      items.push({ label: 'Copy',  role: 'copy',  enabled: ef.canCopy !== false });
      items.push({ label: 'Paste', role: 'paste', enabled: ef.canPaste !== false });
      items.push({ label: 'Paste as plain text', role: 'pasteAndMatchStyle', enabled: ef.canPaste !== false });
      items.push({ label: 'Select all', role: 'selectAll' });
      sep();
    } else if (p.selectionText && p.selectionText.trim()) {
      const q = p.selectionText.trim();
      items.push({ label: 'Copy', role: 'copy' });
      items.push({ label: `Search the web for “${q.length > 28 ? q.slice(0, 28) + '…' : q}”`, click: () => send('keyboard-shortcut', { action: 'search-text', text: q, tabId }) });
      items.push({ label: 'Print…', click: () => wc.print() });
      sep();
    }
    const plainPage = !p.linkURL && !p.isEditable && !(p.selectionText && p.selectionText.trim())
                      && (!p.mediaType || p.mediaType === 'none' || p.mediaType === 'canvas');
    if (plainPage) {
      {
        items.push({ label: 'Back',    enabled: wc.navigationHistory.canGoBack(),    click: () => wc.navigationHistory.goBack() });
        items.push({ label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() });
        items.push({ label: 'Reload',  click: () => wc.reload() });
        sep();
        items.push({ label: 'Save as…',   click: () => send('keyboard-shortcut', { action: 'save-page', tabId }) });
        items.push({ label: 'Print…',     click: () => wc.print() });
        items.push({ label: 'Screenshot', click: () => takeScreenshot(ctx, tabId) });
        items.push({ label: 'Immersive reader', click: () => send('keyboard-shortcut', { action: 'reader-mode', tabId }) });
        sep();
        items.push({ label: 'View page source', click: () => send('open-url-new-tab', { url: 'view-source:' + wc.getURL() }) });
      }
    }
    if (!p.isEditable) {
      items.push({ label: 'Block element…', click: () => { try { if (!wc.isDestroyed()) wc.send('adblock-picker-start'); } catch {} } });
    }
    sep();
    items.push({ label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) });
    Menu.buildFromTemplate(items).popup({ window: ctx.mainWindow });
  });

  // Keyboard, Chrome's model: a few browser shortcuts are reserved and never reach
  // the page; the rest go to the page first and come back through preload-page.js
  // ('page-shortcut') only when the page did not handle them.
  onPage('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    // Esc stops an AI app that is controlling Nova (not keys the AI itself sends)
    if (input.key === 'Escape' && mcp?.busy() && !mcpKeysInFlight) { mcp.control.pause(); e.preventDefault(); return; }
    const ctrl = input.control || input.meta;
    const key  = input.key;
    const lower = key.length === 1 ? key.toLowerCase() : key;
    const wc = pageWc;
    const fwd = () => { e.preventDefault(); send('forward-key', { key, code: input.code, ctrl: input.control, meta: input.meta, shift: input.shift, alt: input.alt, tabId }); };
    const zoomTo = z => { z = Math.max(0.25, Math.min(z, 5)); wc.setZoomFactor(z); send('zoom-changed', { tabId, zoom: Math.round(z * 100) }); };

    // Reserved (the page can't override these in Chrome either)
    if (ctrl && ['t', 'n', 'w'].includes(lower)) return fwd();
    if (ctrl && (key === 'Tab' || key === 'PageUp' || key === 'PageDown' || key === 'F4')) return fwd();
    if (ctrl && !input.alt && /^[1-9]$/.test(key)) return fwd();
    if (key === 'F11') return fwd(); // (browser keys/mouse buttons arrive as 'app-command')
    if (ctrl && input.shift && (lower === 'i' || lower === 'j' || lower === 'c') || key === 'F12') { e.preventDefault(); wc.toggleDevTools(); return; }
    if (key === 'F5' || (ctrl && lower === 'r')) {
      e.preventDefault();
      (ctrl && input.shift) || (input.shift && key === 'F5') || (ctrl && key === 'F5') ? wc.reloadIgnoringCache() : wc.reload();
      return;
    }
    if (ctrl && !input.alt && (key === '=' || key === '+')) { e.preventDefault(); zoomTo(wc.getZoomFactor() + 0.1); return; }
    if (ctrl && !input.alt && key === '-')                  { e.preventDefault(); zoomTo(wc.getZoomFactor() - 0.1); return; }
    if (ctrl && !input.alt && key === '0')                  { e.preventDefault(); zoomTo(1); return; }
    if (input.alt && !ctrl && key === 'ArrowLeft')  { e.preventDefault(); goBackFromView(ctx, tabId, view); return; }
    if (input.alt && !ctrl && key === 'ArrowRight') { e.preventDefault(); if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); return; }
    // Esc stops a page that is still loading, and still reaches the page
    if (key === 'Escape') { if (wc.isLoading()) wc.stop(); send('keyboard-shortcut', { action: 'escape', tabId }); }
  });

  // Handle about:blank and similar
  const loadUrl = (u) => {
    if (!u || u === 'nova://newtab') return;
    // Block the dev secret URL — never navigate to it, just ignore
    if (u.toLowerCase().includes('nova-d.access')) return;
    if (u === 'about:blank' || u.startsWith('about:')) {
      pageWc.loadURL(u).catch(() => {});
    } else if (u.startsWith('view-source:')) {
      pageWc.loadURL(u).catch(() => {});
    } else {
      pageWc.loadURL(resolveDocURL(u)).catch(() => {});
    }
  };
  // ── Allow YouTube age gates and auth to navigate freely ─────────────────
  onPage('will-navigate', (event, navUrl) => {
    // Links to local documents open in Nova's viewer/editor
    const viewer = docViewerURL(navUrl);
    if (viewer) { event.preventDefault(); pageWc.loadURL(viewer).catch(() => {}); }
    // All other blocking happens at the webRequest level via isBlocked()
  });

  // alert/confirm/prompt use Chromium's native dialogs (pages are context-isolated)

  // ── beforeunload / will-prevent-unload ───────────────────────────────────
  // The decision must be made synchronously: calling event.preventDefault()
  // ALLOWS the unload; doing nothing keeps the user on the page.
  onPage('will-prevent-unload', (event) => {
    if (ctx.mainWindow.isDestroyed()) { event.preventDefault(); return; }
    // An AI app's leave was confirmed through respond_dialog: leave once.
    if (pageWc._novaLeaveOnce) { pageWc._novaLeaveOnce = false; event.preventDefault(); return; }
    // An AI app is navigating: stay, and let it ask through respond_dialog (no blocking dialog).
    if (mcp?.isAiActing(pageWc)) { registerLeaveDialog(ctx, tabId, pageWc); return; }
    let host = '';
    try { host = new URL(pageWc.getURL()).hostname; } catch {}
    const choice = dialog.showMessageBoxSync(ctx.mainWindow, {
      type: 'question',
      buttons: ['Leave', 'Stay'],
      defaultId: 0, cancelId: 1,
      title: 'Leave site?',
      message: 'Leave site?',
      detail: `${host || 'This page'} says changes you made may not be saved.`,
    });
    if (choice === 0) event.preventDefault();
  });

  // ── New window / popup handler ────────────────────────────────────────────
  // YouTube and other sites may open auth flows in new windows
  // We intercept and open as a tab in Nova instead
  pageWc.setWindowOpenHandler(({ url, disposition, features }) => {
    // Script popups (window.open with a size, e.g. "Sign in with Google") need a real
    // window: the site talks to it through window.opener. Chrome does the same.
    if (disposition === 'new-window' && features) {
      return { action: 'allow', overrideBrowserWindowOptions: {
        autoHideMenuBar: true, backgroundColor: '#ffffff', minWidth: 200, minHeight: 150,
        webPreferences: { preload: path.join(__dirname, 'preload-page.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
      } };
    }
    if (disposition === 'new-window') { createWindow(ctx.isPrivate, url); return { action: 'deny' }; } // Shift+click
    // Ctrl/middle-click opens in the background; target=_blank opens in front
    send('open-url-new-tab', { url, background: disposition === 'background-tab' });
    return { action: 'deny' };
  });
  onPage('did-create-window', child => {
    child.setMenuBarVisibility(false);
    const cwc = child.webContents;
    cwc.setUserAgent(CHROME_UA);
    cwc.setWindowOpenHandler(({ url }) => { send('open-url-new-tab', { url }); return { action: 'deny' }; });
    cwc.on('certificate-error', (event, url, error, cert, callback) => {
      let host = ''; try { host = new URL(url).hostname; } catch {}
      if (isLocalHost(host)) { event.preventDefault(); callback(true); } else callback(false);
    });
  });

  // Sites ask before using the camera, location, notifications… (see installPermissions)
  installPermissions(ses);

  // ── Certificate error ─────────────────────────────────────────────────────
  // Like Chrome: an invalid certificate stops the load (Nova shows its error page).
  // Local development hosts are the only exception.
  onPage('certificate-error', (event, url, error, certificate, callback) => {
    let host = '';
    try { host = new URL(url).hostname; } catch {}
    if (isLocalHost(host)) { event.preventDefault(); callback(true); return; }
    callback(false);
    send('certificate-error', { url, error, tabId });
  });

  // ── Media playback state ──────────────────────────────────────────────────
  onPage('media-started-playing', () => {
    if (!pageWc.isDestroyed()) send('tab-audio', { tabId, audible: true,  muted: pageWc.isAudioMuted() });
  });
  onPage('media-paused', () => {
    if (!pageWc.isDestroyed()) send('tab-audio', { tabId, audible: false, muted: pageWc.isAudioMuted() });
  });

  // ── Cursor change (for status bar) ────────────────────────────────────────
  onPage('cursor-changed', (event, type, image) => {
    if (type === 'pointer') send('cursor-changed', { cursor: 'pointer', tabId });
    else if (type === 'default') send('cursor-changed', { cursor: 'default', tabId });
  });

  // ── Reader mode availability ──────────────────────────────────────────────
  onPage('did-stop-loading', () => {
    // Check if the page has readable content (article-like)
    pageWc.executeJavaScript(`
      (function(){
        const article = document.querySelector('article, [role="article"], .article, .post-content, main');
        const paragraphs = document.querySelectorAll('p');
        return !!(article || paragraphs.length > 3);
      })()
    `).then(readable => {
      send('reader-mode-changed', { tabId, available: readable });
    }).catch(() => {});
  });

  loadUrl(url);
  ctx.views.set(tabId, view);
  return view;
}

// ── Show / destroy ────────────────────────────────────────────────────────────
function showView(ctx, id) {
  setImmediate(() => { if (!ctx.mainWindow.isDestroyed()) sendPageArea(ctx); });
  // Chrome-style paint holding across tabs: when the page being shown has not
  // painted yet, keep the page that was on screen until it has (see reveal()).
  const prevId = ctx.activeViewId;
  const target = id && ctx.views.get(id);
  const prev = prevId && prevId !== id ? ctx.views.get(prevId) : null;
  const holdPrev = !!(target && target._awaitingPaint && prev && !prev._awaitingPaint && !prev.webContents.isDestroyed()
                      && !ctx._overlayOpen && !ctx._popupOpen && !ctx.splitActive);
  ctx.views.forEach(v => { if (!(holdPrev && v === prev)) detachView(ctx.mainWindow, v); });
  ctx._heldView = holdPrev ? prev : null;
  ctx.activeViewId = id && ctx.views.has(id) ? id : null;
  // While a dialog or toolbar popup is open the pages stay detached (re-attached on close)
  if ((ctx._overlayOpen || ctx._popupOpen) && !ctx._webauthnHold) return;
  if (id && ctx.views.has(id)) {
    attachView(ctx.mainWindow, ctx.views.get(id));
    ctx.activeViewId = id;
    const v = ctx.views.get(id);
    placeView(ctx, v, ctx.splitActive ? 'left' : 'full');
    sendNavState(ctx, id, v);
    // A page whose renderer died while in the background is reloaded when shown
    if (v._needsReload) { v._needsReload = false; v.webContents.reload(); }
  } else {
    ctx.activeViewId = null;
  }
  // Re-add secondary split view on top if active
  if (ctx.splitActive && ctx.splitSecondaryId && ctx.views.has(ctx.splitSecondaryId)) {
    const sv = ctx.views.get(ctx.splitSecondaryId);
    attachView(ctx.mainWindow, sv);
    placeView(ctx, sv, 'right');
  }
  updatePrompt(ctx);
}
function destroyView(ctx, id) {
  const v = ctx.views.get(id);
  if (!v) return;
  ctx.views.delete(id);
  if (ctx.activeViewId === id) ctx.activeViewId = null;
  if (ctx._heldView === v) ctx._heldView = null;
  if (v._wcId != null) {
    wcViews.delete(v._wcId);
    try { adblockManager.removeTabCounters(v._wcId); } catch {}
  }
  try { if (!ctx.mainWindow.isDestroyed()) detachView(ctx.mainWindow, v); } catch {}
  closeView(v);
}

// ── Screenshot ────────────────────────────────────────────────────────────────
async function takeScreenshot(ctx, tabId) {
  const v = ctx.views.get(tabId); if (!v) return;
  try {
    const img  = await v.webContents.capturePage();
    const ts   = new Date().toISOString().replace(/[:.]/g,'-').slice(0,-5);
    const file = path.join(DL_DIR, `nova-screenshot-${ts}.png`);
    fs.writeFileSync(file, img.toPNG());
    ctx.mainWindow.webContents.send('screenshot-saved', { path: file });
  } catch (err) { console.error('Screenshot error:', err); }
}

// ── History ───────────────────────────────────────────────────────────────────
function pushHistory(url, title, favicon, isPrivate = false) {
  // Never write history in incognito/private mode
  if (isPrivate) return;
  if (!url || url.startsWith('about:') || url.startsWith('chrome:') ||
      url.startsWith('devtools:') || url.startsWith('nova://')) return;
  history = history.filter(h => h.url !== url);
  history.unshift({ url, title: title || url, favicon, ts: Date.now() });
  if (history.length > 2000) history.length = 2000;
  writeJ(HIST_FILE, history);
  windowContexts.forEach(ctx => {
    if (!ctx.isPrivate && !ctx.mainWindow.isDestroyed())
      ctx.mainWindow.webContents.send('history-updated', history.slice(0, 100));
  });
}

// ── Extensions ────────────────────────────────────────────────────────────────
async function loadSavedExtensions() {
  loadedExts = [];
  for (const ext of savedExts) {
    try {
      const loaded = await extensionsOf(session.defaultSession).loadExtension(ext.path, { allowFileAccess: true });
      loadedExts.push({ id: loaded.id, name: loaded.name, version: loaded.version || '?', path: ext.path, enabled: true });
    } catch (err) { console.warn('[Nova] Failed to load ext:', ext.path, err.message); }
  }
}

// ── Reader mode ───────────────────────────────────────────────────────────────
ipcMain.on('reader-mode', async (e, { tabId }) => {
  const ctx = getCtx(e.sender); const v = ctx?.views.get(tabId); if (!v) return;
  if (v._readerMode) {
    v._readerMode = false;
    v.webContents.reload();
    ctx.mainWindow.webContents.send('reader-mode-changed', { tabId, on: false });
  } else {
    v._readerMode = true;
    ctx.mainWindow.webContents.send('reader-mode-changed', { tabId, on: true });
    await v.webContents.executeJavaScript(`
      (function(){
        const t=document.title;
        const content=(document.querySelector('article')||document.querySelector('[role="main"]')||document.querySelector('main')||document.querySelector('.content,.post,.article,.entry,#content,#main')||document.body);
        const html=content?content.innerHTML:document.body.innerHTML;
        document.open();document.write(\`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>\${t}</title>
        <style>*{box-sizing:border-box;margin:0;padding:0}body{background:#f9f6f0;color:#1a1a1a;font-family:Georgia,serif;font-size:18px;line-height:1.8;padding:56px 20px 40px;max-width:740px;margin:0 auto}h1,h2,h3{font-family:system-ui;line-height:1.3;margin:1.4em 0 .5em}h1{font-size:2em}p{margin-bottom:1.2em}img{max-width:100%;border-radius:6px;margin:1em 0}a{color:#1a73e8}blockquote{border-left:4px solid #ccc;padding-left:1em;color:#555;font-style:italic;margin:1em 0}pre,code{background:#f0f0f0;border-radius:4px;padding:2px 6px;font-family:monospace;font-size:.85em}pre{padding:1em;overflow-x:auto}ul,ol{padding-left:1.5em;margin-bottom:1em}#__nb{position:fixed;top:0;left:0;right:0;background:#f9f6f0;border-bottom:1px solid #ddd;padding:8px 20px;font-family:system-ui;font-size:13px;display:flex;align-items:center;gap:12px;z-index:9999}#__nb strong{font-size:13px}</style>
        </head><body><div id="__nb"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M8 3.5C6.5 2.5 4 2.3 2 2.8v9.5c2-.5 4.5-.3 6 .7 1.5-1 4-1.2 6-.7V2.8c-2-.5-4.5-.3-6 .7zM8 3.5V13"/></svg> <strong>Reader Mode</strong><span style="opacity:.4">·</span><span style="opacity:.6;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${t}</span></div>\${html}</body></html>\`);document.close();
      })();
    `).catch(() => {});
  }
});

// ── Picture-in-Picture ────────────────────────────────────────────────────────
ipcMain.on('picture-in-picture', async (e, { tabId }) => {
  const ctx = getCtx(e.sender); const v = ctx?.views.get(tabId); if (!v) return;
  await v.webContents.executeJavaScript(`(function(){const vid=document.querySelector('video');if(vid){if(document.pictureInPictureElement)document.exitPictureInPicture();else vid.requestPictureInPicture().catch(()=>alert('PiP not supported on this page'));}else alert('No video found on this page');})();`).catch(()=>{});
});

// ── Error page ───────────────────────────────────────────────────────────────
const escHtml = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
function generateErrorPage(code, desc, url) {
  let host = url; try { host = new URL(url).hostname; } catch {}
  const msgs = {
    '-2':   ['The page took too long to respond', 'ERR_FAILED'],
    '-6':   ['The connection was refused', 'ERR_CONNECTION_REFUSED'],
    '-7':   ['The connection was reset', 'ERR_CONNECTION_RESET'],
    '-15':  ['Could not resolve the host name', 'ERR_NAME_NOT_RESOLVED'],
    '-21':  ['Network change detected', 'ERR_NETWORK_CHANGED'],
    '-100': ['Connection refused', 'ERR_CONNECTION_REFUSED'],
    '-101': ['Connection reset', 'ERR_CONNECTION_RESET'],
    '-102': ['Connection refused', 'ERR_CONNECTION_REFUSED'],
    '-105': ['DNS lookup failed', 'ERR_NAME_NOT_RESOLVED'],
    '-106': ['Internet connection offline', 'ERR_INTERNET_DISCONNECTED'],
    '-109': ['Address unreachable', 'ERR_ADDRESS_UNREACHABLE'],
    '-118': ['Connection timed out', 'ERR_CONNECTION_TIMED_OUT'],
    '-137': ['Network access denied', 'ERR_NETWORK_ACCESS_DENIED'],
    '-200': ['Your connection is not private: the certificate does not match this site', 'ERR_CERT_COMMON_NAME_INVALID'],
    '-201': ['Your connection is not private: the certificate has expired or is not yet valid', 'ERR_CERT_DATE_INVALID'],
    '-202': ['Your connection is not private: the certificate is not trusted', 'ERR_CERT_AUTHORITY_INVALID'],
    '-207': ['Your connection is not private: the certificate is invalid', 'ERR_CERT_INVALID'],
    '-501': ['Insecure connection blocked', 'ERR_INSECURE_RESPONSE'],
    '-111': ['The VPN / proxy tunnel could not be opened', 'ERR_TUNNEL_CONNECTION_FAILED'],
    '-120': ['The VPN / proxy server is not responding', 'ERR_SOCKS_CONNECTION_FAILED'],
    '-121': ['The VPN / proxy server could not reach this site', 'ERR_SOCKS_CONNECTION_HOST_UNREACHABLE'],
    '-130': ['The VPN / proxy server is not responding', 'ERR_PROXY_CONNECTION_FAILED'],
  };
  const [friendly, errName] = msgs[String(code)] || ['This page could not be loaded', desc || 'ERR_FAILED'];
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Page unavailable</title>
<style>*{box-sizing:border-box;margin:0;padding:0}
:root{color-scheme:light dark;--bg:#fff;--txt:#1f1f1f;--muted:#5f6368;--code:#70757a;--acc:#1a73e8;--on-acc:#fff;--bdr:#dadce0}
@media (prefers-color-scheme:dark){:root{--bg:#202124;--txt:#e8eaed;--muted:#9aa0a6;--code:#9aa0a6;--acc:#8ab4f8;--on-acc:#202124;--bdr:#5f6368}}
body{background:var(--bg);color:var(--txt);font-family:'Segoe UI',system-ui,sans-serif;font-size:15px;min-height:100vh;display:flex;align-items:flex-start;justify-content:center;padding:14vh 24px 24px}
.card{max-width:600px;width:100%}
.ico{color:var(--muted);margin-bottom:28px}
h1{font-size:24px;font-weight:500;margin-bottom:14px}
.sub{color:var(--muted);line-height:1.6;margin-bottom:4px}
.host{font-weight:600;color:var(--txt)}
.err{font-size:12px;color:var(--code);margin:18px 0 32px;letter-spacing:.2px}
.btns{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap}
button{padding:8px 22px;border-radius:999px;border:1px solid var(--bdr);cursor:pointer;font-size:14px;font-weight:500;font-family:inherit;background:transparent;color:var(--acc)}
button:hover{background:color-mix(in srgb,var(--acc) 8%,transparent)}
.primary{background:var(--acc);color:var(--on-acc);border-color:var(--acc)}.primary:hover{background:color-mix(in srgb,var(--acc) 88%,#000)}
</style></head><body><div class="card">
<div class="ico"><svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="15" rx="2"/><line x1="3" y1="8" x2="21" y2="8"/><line x1="9.5" y1="11.5" x2="14.5" y2="16.5"/><line x1="14.5" y1="11.5" x2="9.5" y2="16.5"/></svg></div>
<h1>This site can’t be reached</h1>
<div class="sub"><span class="host">${escHtml(host)}</span> — ${escHtml(friendly)}</div>
<div class="err">${escHtml(errName)} (${escHtml(code)})</div>
<div class="btns">
  <button onclick="window.__novaErrorBack ? window.__novaErrorBack() : history.back()">Go back</button>
  <button class="primary" onclick="location.href=${escHtml(JSON.stringify(url))}">Reload</button>
</div></div></body></html>`;
}

// ══════════════════════════════════════════════════════════════════════════════
// IPC
// ══════════════════════════════════════════════════════════════════════════════

// Tabs
const isNewTabURL = url => !url || url === 'nova://newtab' || url === 'about:newtab';
// Renderer tells us whether a tab is private; remember it before any view is created
const notePrivate = (ctx, tabId, isPrivate) => { if (isPrivate) ctx.privateTabIds.add(tabId); };

ipcMain.on('tab-created',   (e, { tabId, url, isPrivate, zoom }) => {
  const ctx = getCtx(e.sender); if (!ctx) return;
  notePrivate(ctx, tabId, isPrivate);
  if (!isNewTabURL(url) && isSafeURL(url)) createView(ctx, tabId, url, zoom, { holdPaint: true });
});
ipcMain.on('tab-closed',    (e, { tabId }) => {
  const ctx=getCtx(e.sender); if(!ctx) return;
  destroyView(ctx,tabId); ctx.privateTabIds.delete(tabId);
});
ipcMain.on('tab-selected',  (e, { tabId, url, isPrivate }) => {
  const ctx=getCtx(e.sender); if(!ctx) return;
  notePrivate(ctx, tabId, isPrivate);
  if(isNewTabURL(url)) showView(ctx,null);
  else { if(!ctx.views.has(tabId)) createView(ctx,tabId,url,100,{ holdPaint: true }); showView(ctx,tabId); }
});
ipcMain.on('navigate', (e, { tabId, url, isPrivate, zoom, holdPaint }) => {
  const ctx=getCtx(e.sender); if(!ctx) return;
  notePrivate(ctx, tabId, isPrivate);
  // Back to the New Tab page: detach the page (kept, so Back history survives)
  if (isNewTabURL(url)) { showView(ctx, null); return; }
  if (!isSafeURL(url)) return;
  const v=ctx.views.get(tabId);
  if(!v) { createView(ctx,tabId,url,zoom,{ holdPaint }); showView(ctx,tabId); }
  else {
    // Leaving the New Tab page in a tab that already has a page: keep showing the NTP
    // until the new page paints, instead of flashing the old page first.
    if (holdPaint && v._reveal) {
      v._awaitingPaint = true;
      clearTimeout(v._revealTimer); v._revealTimer = setTimeout(v._reveal, 15000);
    }
    if(isSafeURL(url)) { v._errorUrl = null; v.webContents.loadURL(resolveDocURL(url)).catch(()=>{}); }
    showView(ctx,tabId);
  }
});
// Going back from the error page must skip both the error page and the failed
// URL's own history entry (going back once just showed the same error again).
// With no earlier page, the tab returns to the New Tab page.
function goBackFromView(ctx, tabId, v) {
  const wc = v.webContents;
  if (!v._errorUrl) { if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); return; }
  const nh = wc.navigationHistory;
  const failed = v._errorUrl.replace(/\/$/, '');
  let i = nh.getActiveIndex() - 1;
  while (i >= 0) {
    const u = (nh.getEntryAtIndex(i)?.url || '');
    if (u.startsWith('data:') || u.startsWith('chrome-error:') || u.replace(/\/$/, '') === failed) i--; else break;
  }
  if (i >= 0) { v._errorUrl = null; wc.navigationHistory.goToIndex(i); }
  else if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('keyboard-shortcut', { action: 'go-newtab', tabId });
}
ipcMain.on('go-back',      (e,{tabId}) => { const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(v) goBackFromView(ctx, tabId, v); });
// "Go Back" button on Nova's error page (sent by preload-page.js)
ipcMain.on('error-page-back', e => {
  windowContexts.forEach(ctx => ctx.views.forEach((v, tabId) => {
    if (v.webContents === e.sender && v._errorUrl) goBackFromView(ctx, tabId, v);
  }));
});
ipcMain.on('go-forward',   (e,{tabId}) => { const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(v?.webContents.navigationHistory.canGoForward()) v.webContents.navigationHistory.goForward(); });
// Reloading the error page should retry the URL that failed, not the data: page
const reloadView = (v, hard) => {
  if (v._errorUrl) { const u = v._errorUrl; v._errorUrl = null; v.webContents.loadURL(u).catch(()=>{}); }
  else if (hard) v.webContents.reloadIgnoringCache();
  else v.webContents.reload();
};
ipcMain.on('reload',       (e,{tabId}) => { const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(v) reloadView(v, false); });
ipcMain.on('reload-hard',  (e,{tabId}) => { const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(v) reloadView(v, true); });
ipcMain.on('stop-loading', (e,{tabId}) => { const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(v) v.webContents.stop(); });

// Window
ipcMain.on('win-minimize', e => { getCtx(e.sender)?.mainWindow.minimize(); });
ipcMain.on('win-maximize', e => { const w=getCtx(e.sender)?.mainWindow; if(w) w.isMaximized()?w.unmaximize():w.maximize(); });
ipcMain.on('win-close',    e => { getCtx(e.sender)?.mainWindow.close(); });
ipcMain.on('new-window',   (e, { isPrivate }) => createWindow(isPrivate||false));
// ── Split screen IPC ──────────────────────────────────────────────────────────
ipcMain.on('split-open', (e, { primaryTabId, secondaryTabId }) => {
  const ctx = getCtx(e.sender); if (!ctx) return;
  ctx.splitActive = true;
  ctx.splitSecondaryId = secondaryTabId;
  // Create secondary view if needed
  if (!ctx.views.has(secondaryTabId)) createView(ctx, secondaryTabId, 'nova://newtab');
  repositionView(ctx);
  showView(ctx, ctx.activeViewId);
});
ipcMain.on('split-close', (e) => {
  const ctx = getCtx(e.sender); if (!ctx) return;
  ctx.splitActive = false;
  ctx.splitSecondaryId = null;
  repositionView(ctx);
  showView(ctx, ctx.activeViewId);
});
ipcMain.on('split-resize', (e, { dx }) => {
  const ctx = getCtx(e.sender); if (!ctx || !ctx.splitActive) return;
  if (!Number.isFinite(dx)) return;
  const width = Math.max(1, getContentBounds(ctx).width - 4);
  const curLeftW = width * (ctx.splitRatio ?? 0.5);
  ctx.splitRatio = Math.max(0.2, Math.min(0.8, (curLeftW + dx) / width));
  repositionView(ctx);
});
ipcMain.on('split-navigate', (e, { url }) => {
  const ctx = getCtx(e.sender); if (!ctx || !ctx.splitSecondaryId) return;
  const sv = ctx.views.get(ctx.splitSecondaryId);
  if (sv && url) sv.webContents.loadURL(url).catch(() => {});
});
ipcMain.on('suspend-tab', (e, { tabId }) => {
  const ctx = getCtx(e.sender); const v = ctx?.views.get(tabId);
  if (v && tabId !== ctx.activeViewId) v.webContents.setBackgroundThrottling(true);
});
ipcMain.on('wake-tab', (e, { tabId }) => {
  const ctx = getCtx(e.sender); const v = ctx?.views.get(tabId);
  if (v) v.webContents.setBackgroundThrottling(false);
});

// Fullscreen toggle (F11)
ipcMain.on('toggle-fullscreen', (e) => {
  const ctx = getCtx(e.sender); if(!ctx) return;
  const win = ctx.mainWindow;
  const going = !win.isFullScreen();
  win.setFullScreen(going);
  // Notify renderer — handled by win events below
});


// ══════════════════════════════════════════════════════════════════════════════
// NOVA VPN — Proxy routing via Electron session.setProxy()
// Routes ALL BrowserView network traffic through the selected SOCKS5 proxy.
// Uses Electron's built-in Chromium proxy stack — no external libraries needed.
// ══════════════════════════════════════════════════════════════════════════════

// Track VPN state per window context
const vpnState = new Map(); // ctxId → { active, proxy, country, fallbacks, failing }

// Chromium net errors that mean "the proxy itself is broken", not the website
const PROXY_ERROR_CODES = new Set([
  -130, // ERR_PROXY_CONNECTION_FAILED
  -120, // ERR_SOCKS_CONNECTION_FAILED
  -121, // ERR_SOCKS_CONNECTION_HOST_UNREACHABLE
  -111, // ERR_TUNNEL_CONNECTION_FAILED
  -115, // ERR_PROXY_AUTH_REQUESTED
  -127, // ERR_PROXY_AUTH_UNSUPPORTED
  -131, // ERR_MANDATORY_PROXY_CONFIGURATION_FAILED
]);
const isValidProxy = p => typeof p === 'string' && /^socks5?:\/\/[^\s;]+$/i.test(p);
const vpnSessions = ctx => [ctx.isPrivate ? ctx.session : session.defaultSession, ctx.privateTabSession].filter(Boolean);

async function applyProxy(ctx, proxy) {
  // Chromium wants "socks5://host:port" as-is ("socks5=host:port" would proxy nothing)
  const cfg = proxy ? { proxyRules: proxy, proxyBypassRules: 'localhost,127.0.0.1,::1' } : { proxyRules: 'direct://' };
  for (const ses of vpnSessions(ctx)) {
    await ses.setProxy(cfg);
    try { await ses.closeAllConnections(); } catch {} // drop sockets still bound to the old route
  }
}

// A proxy only counts as working if it can fetch two unrelated sites
function probeProxy(ses, timeoutMs = 8000) {
  const one = url => new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      const req = net.request({ url, session: ses });
      req.on('response', res => { finish(res.statusCode >= 200 && res.statusCode < 400); res.on('data', () => {}); });
      req.on('error', () => finish(false));
      req.end();
    } catch { finish(false); }
  });
  return Promise.all([one('https://api.ipify.org?format=json'), one('https://www.gstatic.com/generate_204')])
    .then(r => r.every(Boolean));
}

function vpnNotify(ctx, data) {
  if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('vpn-state-changed', data);
}

// Called when pages fail because the proxy died: try the remaining proxies for
// this country, otherwise go back to a direct connection so browsing works again.
async function vpnFailover(ctx, failedTabId) {
  const st = vpnState.get(ctx.id);
  if (!st?.active) return;
  if (failedTabId != null) (ctx._vpnFailedTabs ||= new Set()).add(failedTabId);
  if (st.failing) return; // already switching
  st.failing = true;
  const deadProxy = st.proxy;
  console.warn(`[Nova VPN] Proxy ${deadProxy} stopped working — failing over`);
  let switched = false;
  try {
    while (st.fallbacks.length) {
      const next = st.fallbacks.shift();
      if (!isValidProxy(next)) continue;
      await applyProxy(ctx, next);
      if (await probeProxy(vpnSessions(ctx)[0])) { st.proxy = next; switched = true; break; }
    }
    if (switched) {
      console.log(`[Nova VPN] Switched to ${st.proxy} (${st.country})`);
      vpnNotify(ctx, { active: true, country: st.country, switched: true });
    } else {
      await applyProxy(ctx, null);
      vpnState.delete(ctx.id);
      console.warn('[Nova VPN] No working proxy left — direct connection restored');
      vpnNotify(ctx, { active: false, country: st.country,
        error: 'The VPN server stopped responding, so Nova switched back to your normal connection.' });
    }
  } catch (err) {
    try { await applyProxy(ctx, null); } catch {}
    vpnState.delete(ctx.id);
    vpnNotify(ctx, { active: false, country: st.country, error: 'VPN error: ' + err.message });
  } finally {
    st.failing = false;
    // Retry the tabs that failed on the dead proxy
    const failed = ctx._vpnFailedTabs || new Set(); ctx._vpnFailedTabs = new Set();
    failed.forEach(id => { const v = ctx.views.get(id); if (v && !v.webContents.isDestroyed()) reloadView(v, false); });
  }
}

// Any request (not just the page itself) failing because of the proxy → fail over.
// Bursts of timeouts/resets → check the proxy first, fail over only if it is dead.
const PROXY_ERROR_RE = /ERR_(PROXY_CONNECTION_FAILED|SOCKS_CONNECTION_FAILED|SOCKS_CONNECTION_HOST_UNREACHABLE|TUNNEL_CONNECTION_FAILED|PROXY_AUTH|MANDATORY_PROXY)/;
const FLAKY_ERROR_RE = /ERR_(TIMED_OUT|CONNECTION_TIMED_OUT|CONNECTION_RESET|CONNECTION_CLOSED|EMPTY_RESPONSE|SOCKET_NOT_CONNECTED)/;
function tabIdForWebContents(ctx, wcId) {
  for (const [tabId, v] of ctx.views) if (!v.webContents.isDestroyed() && v.webContents.id === wcId) return tabId;
  return null;
}
async function vpnCheckOrFailover(ctx, st) {
  if (st.checking || st.failing) return;
  st.checking = true;
  const ok = await probeProxy(vpnSessions(ctx)[0], 6000).catch(() => false);
  st.checking = false;
  if (vpnState.get(ctx.id) !== st) return;
  if (!ok) { vpnFailover(ctx); return; }
  // Proxy is alive after all: just retry the tabs whose page failed to load
  const failed = ctx._vpnFailedTabs || new Set(); ctx._vpnFailedTabs = new Set();
  failed.forEach(id => { const v = ctx.views.get(id); if (v && v._errorUrl && !v.webContents.isDestroyed()) reloadView(v, false); });
}
function vpnNoteError(ses, details) {
  if (!vpnState.size || !details?.error) return;  windowContexts.forEach(ctx => {
    const st = vpnState.get(ctx.id);
    if (!st?.active || st.failing || !vpnSessions(ctx).includes(ses)) return;
    const tabId = details.webContentsId != null ? tabIdForWebContents(ctx, details.webContentsId) : null;
    // Free proxies drop the odd request while still working: confirm it is dead
    // with a probe before switching (switching on one error caused false failovers)
    if (PROXY_ERROR_RE.test(details.error)) {
      if (tabId != null) (ctx._vpnFailedTabs ||= new Set()).add(tabId);
      vpnCheckOrFailover(ctx, st); return;
    }
    if (FLAKY_ERROR_RE.test(details.error)) {
      const now = Date.now();
      st.errs = (st.errs || []).filter(t => now - t < 10000); st.errs.push(now);
      if (tabId != null) (ctx._vpnFailedTabs ||= new Set()).add(tabId);
      if (st.errs.length >= 4) { st.errs = []; vpnCheckOrFailover(ctx, st); }
    }
  });
}
// While connected, health-check the proxy every 30s so a silently dead proxy is
// replaced before the user notices
setInterval(() => {
  windowContexts.forEach(ctx => { const st = vpnState.get(ctx.id); if (st?.active) vpnCheckOrFailover(ctx, st); });
}, 30000);

ipcMain.handle('vpn-connect', async (e, { proxy, country, fallbacks }) => {
  const ctx = getCtx(e.sender);
  if (!ctx) return { ok: false, error: 'No context' };
  if (!isValidProxy(proxy)) return { ok: false, error: 'Invalid proxy' };
  try {
    await applyProxy(ctx, proxy);
    if (!(await probeProxy(vpnSessions(ctx)[0]))) {
      await applyProxy(ctx, null);
      return { ok: false, error: 'Proxy unreachable' };
    }
    vpnState.set(ctx.id, { active: true, proxy, country,
      fallbacks: (Array.isArray(fallbacks) ? fallbacks : []).filter(isValidProxy), failing: false });
    vpnNotify(ctx, { active: true, country });
    console.log(`[Nova VPN] Connected via ${proxy} (${country})`);
    return { ok: true };
  } catch (err) {
    console.error('[Nova VPN] Error:', err.message);
    try { await applyProxy(ctx, null); } catch {}
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('vpn-disconnect', async (e) => {
  const ctx = getCtx(e.sender);
  if (!ctx) return { ok: false };
  try {
    await applyProxy(ctx, null);
    vpnState.delete(ctx.id);
    console.log('[Nova VPN] Disconnected — direct connection restored');
    vpnNotify(ctx, { active: false });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('vpn-get-state', (e) => {
  const ctx = getCtx(e.sender);
  if (!ctx) return { active: false };
  return vpnState.get(ctx.id) || { active: false };
});

// Ensure VPN is disconnected when window closes
// (handled by win.on('closed') → windowContexts.delete, but also reset proxy)
// ── Panel overlay IPC — push BrowserView down when HTML panels open ─────────
// BrowserView is a native layer above HTML; panels must be in uncovered area
// ── Page dialog from BrowserView (via preload-page.js) ────────────────────────
// Receives alert/confirm/prompt from web pages and forwards to renderer
// Each pending dialog is keyed by id so several tabs can have dialogs open at once.
const _pendingPageDialogs = new Map(); // id → { resolve, sender }
let _pageDialogSeq = 0;

// Tabs show alert/confirm/prompt in Nova's bubble under the address bar, tied to
// their tab like Chrome's tab-modal dialogs. The page waits (synchronous IPC from
// preload-page.js) until the user, or an AI app through respond_dialog, answers.
function requestPageDialog(sender, { type, msg, defaultVal }) {
  type = ['alert', 'confirm', 'prompt'].includes(type) ? type : 'alert';
  const fallback = type === 'confirm' ? false : null;
  let origin = '';
  try { origin = new URL(sender.getURL()).hostname; } catch {}
  const message = String(msg ?? '').slice(0, 4000);
  const def = defaultVal == null ? '' : String(defaultVal).slice(0, 2000);
  const owner = findViewOwner(sender);
  if (!owner || owner.ctx.mainWindow.isDestroyed()) {
    // Pages outside tabs (sign-in pop-ups) keep a dialog on their own window.
    const win = BrowserWindow.fromWebContents(sender);
    if (!win || win.isDestroyed() || type === 'prompt') return Promise.resolve(fallback);
    return dialog.showMessageBox(win, { type: type === 'confirm' ? 'question' : 'info', title: origin || 'Nova', message,
      buttons: type === 'confirm' ? ['OK', 'Cancel'] : ['OK'], defaultId: 0, cancelId: type === 'confirm' ? 1 : 0 })
      .then(r => type === 'confirm' ? r.response === 0 : null, () => fallback);
  }
  const { ctx, tabId } = owner;
  const id = 'pd_' + (++_pageDialogSeq);
  const ac = new AbortController();
  const entry = { id, type, message, defaultVal: def, origin, tabId, ctx, wc: sender, opened: Date.now(), answer: null, ac };
  _pendingPageDialogs.set(id, entry);
  let value = def;
  const lang = ctx._lang || 'en';
  return askInBubble(ctx, tabId, sender, {
    host: origin || 'This page', signal: ac.signal, onValue: v => { value = v; },
    makeText: l => require('./mcp/text').dialogText({ type, message, defaultVal: def, lang: l || lang }),
  }).then(choice => {
    _pendingPageDialogs.delete(id);
    const a = entry.answer || { accept: choice === 'allow', text: value };
    if (type === 'confirm') return !!a.accept;
    if (type === 'prompt') return a.accept ? String(a.text ?? '') : null;
    return null;
  });
}
// "Leave site?" while an AI app navigates: nothing is shown and the page stays;
// the AI app sees the pending question and answers it with respond_dialog.
function registerLeaveDialog(ctx, tabId, wc) {
  for (const e of _pendingPageDialogs.values()) if (e.wc === wc && e.type === 'beforeunload') return;
  let origin = ''; try { origin = new URL(wc.getURL()).hostname; } catch {}
  const id = 'pd_' + (++_pageDialogSeq);
  const entry = { id, type: 'beforeunload', message: 'Leave site? Changes you made may not be saved.', defaultVal: '', origin, tabId, ctx, wc, opened: Date.now(),
    retry: mcp?.lastNavigation(wc) || null };
  _pendingPageDialogs.set(id, entry);
  const clear = () => _pendingPageDialogs.delete(id);
  setTimeout(clear, 5 * 60000);
  wc.once('did-navigate', clear);
  wc.once('destroyed', clear);
}
// What AI apps may see and answer (mcp/ tools get_pending_dialog / respond_dialog)
const pageDialogs = {
  pending(wc) {
    for (const e of _pendingPageDialogs.values()) if (e.wc === wc && e.type) return { id: e.id, type: e.type, message: e.message, default_text: e.defaultVal, site: e.origin, opened: e.opened };
    return null;
  },
  respond(wc, { accept, text }) {
    const e = [..._pendingPageDialogs.values()].find(x => x.wc === wc && x.type);
    if (!e) return null;
    if (e.type === 'beforeunload') {
      _pendingPageDialogs.delete(e.id);
      if (accept && !wc.isDestroyed()) { wc._novaLeaveOnce = true; setTimeout(() => { wc._novaLeaveOnce = false; }, 10000); e.retry?.(); }
      return e;
    }
    e.answer = { accept: !!accept, text: text == null ? e.defaultVal : String(text) };
    e.ac.abort();
    return e;
  },
};

// Blocking alert/confirm/prompt: the page waits until returnValue is set
ipcMain.on('page-dialog-sync', (e, payload) => {
  requestPageDialog(e.sender, payload).then(result => {
    try { e.returnValue = result === undefined ? null : result; } catch {}
  });
});
ipcMain.handle('page-dialog-async', (e, payload) => requestPageDialog(e.sender, payload));


// ══════════════════════════════════════════════════════════════════════════════
// PASSKEY / WEBAUTHN — Windows Hello, Touch ID, FIDO2 security keys
// Chromium handles the actual cryptographic operations natively.
// We just need to ensure permissions are granted and show UI feedback.
// ══════════════════════════════════════════════════════════════════════════════
ipcMain.handle('passkey-check-support', async () => {
  return { supported: true, platform: process.platform };
});


// ══════════════════════════════════════════════════════════════════════════════
// DNS over HTTPS (DoH) — Encrypts DNS queries
// ══════════════════════════════════════════════════════════════════════════════
let _dohEnabled = false;
let _dohProvider = 'cloudflare'; // cloudflare | google | nextdns | quad9

const DOH_PROVIDERS = {
  cloudflare: 'https://cloudflare-dns.com/dns-query',
  google:     'https://dns.google/dns-query',
  nextdns:    'https://dns.nextdns.io/dns-query',
  quad9:      'https://dns.quad9.net/dns-query',
};

ipcMain.handle('set-doh', async (e, { enabled, provider }) => {
  // Note: this must NOT touch session proxies — that used to disconnect the VPN.
  const prov = DOH_PROVIDERS[provider] ? provider : 'cloudflare';
  try {
    if (enabled) {
      // 'automatic' = use DoH, fall back to normal DNS if the provider is unreachable
      // ('secure' made every site fail with ERR_NAME_NOT_RESOLVED on networks that block DoH)
      app.configureHostResolver({ secureDnsMode: 'automatic', secureDnsServers: [DOH_PROVIDERS[prov]] });
    } else {
      app.configureHostResolver({ secureDnsMode: 'off', secureDnsServers: [] });
    }
    _dohEnabled = !!enabled; _dohProvider = prov;
    return { ok: true, provider: prov, enabled: _dohEnabled };
  } catch (err) {
    return { ok: false, error: err.message, provider: _dohProvider, enabled: _dohEnabled };
  }
});

ipcMain.handle('get-doh', () => ({ enabled: _dohEnabled, provider: _dohProvider }));

// ── Global Privacy Control — add Sec-GPC header ───────────────────────────
let _gpcEnabled = true;
let _blockImages = false;  // Settings → "Show images" off
let _jsEnabled   = true;   // Settings → "JavaScript"

ipcMain.on('set-image-blocking', (e, { block } = {}) => {
  _blockImages = !!block; // enforced by installSessionHooks' onBeforeRequest
});

// Toggle JavaScript in every open tab (new tabs pick it up from webPreferences)
async function applyJsSetting(view) {
  const wc = view.webContents;
  if (wc.isDestroyed()) return;
  try {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Emulation.setScriptExecutionDisabled', { value: !_jsEnabled });
    wc.reload();
  } catch (err) { console.warn('[Nova] JS toggle failed:', err.message); }
}
ipcMain.on('set-javascript', (e, { enabled } = {}) => {
  const next = enabled !== false;
  if (next === _jsEnabled) return;
  _jsEnabled = next;
  windowContexts.forEach(ctx => ctx.views.forEach(v => applyJsSetting(v)));
});

ipcMain.handle('hard-reload', (e, { tabId } = {}) => {
  const ctx = getCtx(e.sender); const v = ctx?.views.get(tabId);
  if (v) reloadView(v, true);
  return { ok: !!v };
});

// Replace the whole bookmark list (bookmark-all-tabs, reordering, editing)
ipcMain.handle('save-bookmarks', (e, { bookmarks: list } = {}) => {
  if (!Array.isArray(list)) return { ok: false };
  bookmarks = list.filter(b => b && typeof b === 'object').map(b => ({ ...b, ts: b.ts || Date.now() }));
  writeJ(BM_FILE, bookmarks);
  broadcast('bookmarks-updated', bookmarks);
  return { ok: true };
});
ipcMain.on('set-gpc', (e, { enabled }) => {
  _gpcEnabled = !!enabled; // applied by installSessionHooks' onBeforeSendHeaders
});



// ══════════════════════════════════════════════════════════════════════════════
// HTTPS-Only Mode — Upgrade HTTP to HTTPS, block insecure pages
// ══════════════════════════════════════════════════════════════════════════════
let _httpsOnly = false;

ipcMain.handle('set-https-only', (e, { enabled }) => {
  _httpsOnly = !!enabled; // enforced by installSessionHooks' onBeforeRequest
  return { ok: true, enabled: _httpsOnly };
});

ipcMain.handle('get-https-only', () => ({ enabled: _httpsOnly }));


// ══════════════════════════════════════════════════════════════════════════════
// NETWORK THROTTLING — Developer feature, simulates slow connections
// Uses Electron session.enableNetworkEmulation()
// ══════════════════════════════════════════════════════════════════════════════
const THROTTLE_PRESETS = {
  'none':     null,
  'offline':  { offline: true },
  'slow3g':   { latency: 2000, downloadThroughput: 50*1024/8,  uploadThroughput: 50*1024/8 },
  'fast3g':   { latency: 562,  downloadThroughput: 1.44e6/8,   uploadThroughput: 750e3/8 },
  '4g':       { latency: 170,  downloadThroughput: 4e6/8,      uploadThroughput: 3e6/8 },
  'lte':      { latency: 70,   downloadThroughput: 20e6/8,     uploadThroughput: 10e6/8 },
};

ipcMain.handle('set-throttle', async (e, { preset }) => {
  const cfg = THROTTLE_PRESETS[preset] || null;
  const ctx = getCtx(e.sender);
  const ses = ctx?.isPrivate ? ctx.session : session.defaultSession;
  try {
    if (cfg) {
      await ses.enableNetworkEmulation(cfg);
    } else {
      await ses.disableNetworkEmulation();
    }
    return { ok: true, preset };
  } catch(err) {
    return { ok: false, error: err.message };
  }
});


// ══════════════════════════════════════════════════════════════════════════════
// MOBILE DEVICE EMULATION — Changes UA + viewport for responsive testing
// Uses webContents.debugger (CDP) to set device metrics override
// ══════════════════════════════════════════════════════════════════════════════
const DEVICE_PRESETS = {
  desktop:       { width:1280, height:800,  dpr:1, mobile:false, ua:null },
  'iphone-15':   { width:393,  height:852,  dpr:3, mobile:true,  ua:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  'iphone-se':   { width:375,  height:667,  dpr:2, mobile:true,  ua:'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1' },
  'pixel-8':     { width:412,  height:915,  dpr:2.6,mobile:true, ua:'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36' },
  'ipad-air':    { width:820,  height:1180, dpr:2, mobile:true,  ua:'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1' },
  'galaxy-s24':  { width:360,  height:780,  dpr:3, mobile:true,  ua:'Mozilla/5.0 (Linux; Android 14; Samsung Galaxy S24) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/24.0 Chrome/136.0.0.0 Mobile Safari/537.36' },
  'macbook-pro': { width:1440, height:900,  dpr:2, mobile:false, ua:null },
};

ipcMain.handle('set-device-emulation', async (e, { device }) => {
  const ctx = getCtx(e.sender); if (!ctx) return { ok: false };
  const preset = DEVICE_PRESETS[device] || DEVICE_PRESETS.desktop;
  const view = ctx.views.get(ctx.activeViewId); if (!view) return { ok: false };
  const wc = view.webContents;
  view._uaOverride = device !== 'desktop';

  try {
    // Use CDP debugger to set device metrics override
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    if (device === 'desktop') {
      await wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
      await wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false });
      await wc.debugger.sendCommand('Emulation.setUserAgentOverride', { userAgent: CHROME_UA });
      wc.setUserAgent(CHROME_UA);
    } else {
      await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: preset.width, height: preset.height,
        deviceScaleFactor: preset.dpr, mobile: preset.mobile,
        fitWindow: false,
      });
      await wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: preset.mobile });
      await wc.debugger.sendCommand('Emulation.setUserAgentOverride', { userAgent: preset.ua || CHROME_UA });
      wc.setUserAgent(preset.ua || CHROME_UA);
    }
    return { ok: true, device, preset };
  } catch(err) {
    return { ok: false, error: err.message };
  }
});


// ══════════════════════════════════════════════════════════════════════════════
// COOKIE MANAGER — View and delete cookies per site
// ══════════════════════════════════════════════════════════════════════════════
const sesFor = sender => { const ctx = getCtx(sender); return ctx?.isPrivate ? ctx.session : session.defaultSession; };
ipcMain.handle('get-cookies', async (e, { url } = {}) => {
  const ses = sesFor(e.sender);
  try {
    const cookies = url
      ? await ses.cookies.get({ url })
      : await ses.cookies.get({});
    return cookies.map(c => ({
      name: c.name, value: c.value, domain: c.domain, path: c.path,
      secure: c.secure, httpOnly: c.httpOnly, session: c.session,
      expirationDate: c.expirationDate,
    }));
  } catch(e) { return []; }
});

ipcMain.handle('delete-cookie', async (e, { url, name }) => {
  try {
    await sesFor(e.sender).cookies.remove(url, name);
    return { ok: true };
  } catch(err) { return { ok: false, error: err.message }; }
});

ipcMain.handle('clear-cookies', async (e, { domain } = {}) => {
  const ses = sesFor(e.sender);
  try {
    if (domain) {
      const cookies = await ses.cookies.get({ domain });
      for (const c of cookies) {
        const url = (c.secure ? 'https' : 'http') + '://' + c.domain.replace(/^\./,'') + c.path;
        await ses.cookies.remove(url, c.name);
      }
    } else {
      await ses.clearStorageData({ storages: ['cookies'] });
    }
    return { ok: true };
  } catch(err) { return { ok: false, error: err.message }; }
});


// ══════════════════════════════════════════════════════════════════════════════
// PERMISSION MANAGER — Store & retrieve per-site permission decisions
// ══════════════════════════════════════════════════════════════════════════════
const PERM_FILE = path.join(DATA_DIR, 'permissions.json');
let sitePerms = readJ(PERM_FILE, {}); // { 'github.com': { camera: 'granted', mic: 'denied' } }

function saveSitePerms() { writeJ(PERM_FILE, sitePerms); }

ipcMain.handle('get-site-permissions', (e, { origin }) => {
  return origin ? (sitePerms[origin] || {}) : sitePerms;
});

ipcMain.handle('set-site-permission', (e, { origin, permission, state } = {}) => {
  if (!getCtx(e.sender)) return { ok: false };
  if (typeof origin !== 'string' || !origin || typeof permission !== 'string' || !['granted', 'denied', 'ask'].includes(state)) return { ok: false };
  if (!Object.hasOwn(sitePerms, origin)) sitePerms[origin] = {};
  sitePerms[origin][permission] = state; // 'granted' | 'denied' | 'ask'
  saveSitePerms();
  return { ok: true };
});

// Every session (tabs, private windows, the sidebar, sign-in windows) gets the
// same rules. Decisions are saved per site, except in private sessions, where
// they last until the window closes.
const permissionManagers = new WeakMap();
function windowForContents(wc) {
  const owner = findViewOwner(wc);
  if (owner) return owner.ctx.mainWindow;
  return BrowserWindow.fromWebContents(wc.hostWebContents || wc) || BrowserWindow.getFocusedWindow();
}
function installPermissions(ses) {
  if (!ses || permissionManagers.has(ses)) return;
  const persistent = ses.isPersistent();
  const memory = {};
  const store = persistent
    ? { get: host => Object.hasOwn(sitePerms, host) ? sitePerms[host] : null,
        set: (host, id, state) => { if (!Object.hasOwn(sitePerms, host)) sitePerms[host] = {}; sitePerms[host][id] = state; saveSitePerms(); } }
    : { get: host => Object.hasOwn(memory, host) ? memory[host] : null,
        set: (host, id, state) => { if (!Object.hasOwn(memory, host)) memory[host] = {}; memory[host][id] = state; } };
  const manager = sitePermissions.createPermissionManager({
    store, canRemember: persistent,
    ask: async ({ webContents, host, ids, canRemember }) => {
      // Tabs get Nova's bubble under the address bar; other pages (sidebar apps,
      // sign-in windows) fall back to a native dialog.
      const owner = findViewOwner(webContents);
      if (owner && !owner.ctx.mainWindow.isDestroyed()) {
        const entry = { wc: webContents, host, ids, canRemember, decided: null, remember: true, ac: new AbortController() };
        pendingPermissionAsks.add(entry);
        try {
          const choice = await askInBubble(owner.ctx, owner.tabId, webContents, { host, signal: entry.ac.signal, makeText: lang => sitePermissions.promptText({ ids, lang }) });
          const c = entry.decided || choice;
          return { allow: c === 'allow', remember: c !== 'dismiss' && entry.remember };
        } finally { pendingPermissionAsks.delete(entry); }
      }
      const win = windowForContents(webContents);
      if (!win || win.isDestroyed()) return { allow: false };
      let lang = 'en';
      try { lang = String(await win.webContents.executeJavaScript('window.novaI18n?.getLanguage?.() || "en"')); } catch {}
      const r = await dialog.showMessageBox(win, sitePermissions.promptOptions({ host, ids, lang, canRemember }));
      return { allow: r.response === 1, remember: !!r.checkboxChecked };
    },
  });
  permissionManagers.set(ses, manager);
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    manager.request(wc, permission, details).then(callback, () => callback(false));
  });
  ses.setPermissionCheckHandler((wc, permission, origin, details) => manager.check(wc, permission, origin, details));
  ses.setDevicePermissionHandler?.(() => false); // no USB/HID/serial/Bluetooth chooser yet
}
app.on('session-created', ses => { installPermissions(ses); installSessionHooks(ses); });
// Site permission requests waiting in a tab's bubble, and stored choices, for AI apps.
const pendingPermissionAsks = new Set();
const SITE_PERMISSION_IDS = ['camera', 'microphone', 'geolocation', 'notifications', 'midi', 'clipboard', 'screen', 'idle', 'windows', 'external'];
const sitePermissionsApi = {
  ids: SITE_PERMISSION_IDS,
  pending(wc) { for (const e of pendingPermissionAsks) if (e.wc === wc) return { site: e.host, permissions: e.ids }; return null; },
  respond(wc, { allow, remember }) {
    for (const e of pendingPermissionAsks) if (e.wc === wc) { e.decided = allow ? 'allow' : 'block'; e.remember = remember !== false; e.ac.abort(); return true; }
    return false;
  },
  list(host) {
    const pick = h => Object.fromEntries(Object.entries(sitePerms[h] || {}).filter(([id]) => SITE_PERMISSION_IDS.includes(id)));
    if (host) return { [host]: pick(host) };
    return Object.fromEntries(Object.keys(sitePerms).map(h => [h, pick(h)]).filter(([, v]) => Object.keys(v).length));
  },
  set(host, id, state) {
    if (!SITE_PERMISSION_IDS.includes(id) || !['granted', 'denied', 'ask'].includes(state)) throw new Error('Unknown permission or state');
    if (!Object.hasOwn(sitePerms, host)) sitePerms[host] = {};
    if (state === 'ask') delete sitePerms[host][id]; else sitePerms[host][id] = state;
    saveSitePerms();
  },
  reset(host) { if (sitePerms[host]) for (const id of SITE_PERMISSION_IDS) delete sitePerms[host][id]; saveSitePerms(); },
};

// ── Permission bubble ─────────────────────────────────────────────────────────
// Like Chrome/Edge: a bubble hangs under the address bar's lock while the tab that
// asked is on screen. It is its own view above the page, so the page can neither
// see it nor click it. Close (×), Esc, navigating away or closing the tab dismiss
// it without saving a decision; Allow and Block are remembered for the site.
const PROMPT_MARGIN = 18;          // room for the bubble's shadow
const PROMPT_WIDTH = 360 + PROMPT_MARGIN * 2;
let promptSeq = 0;
function getPromptView(ctx) {
  if (ctx.promptView && !ctx.promptView.webContents.isDestroyed()) return ctx.promptView;
  const v = new WebContentsView({ webPreferences: {
    preload: path.join(__dirname, 'preload-prompt.js'), contextIsolation: true, nodeIntegration: false,
    sandbox: true, webSecurity: true, session: session.fromPartition('nova-prompt'),
  } });
  v.setBackgroundColor('#00000000');
  v._height = 200;
  v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  v.webContents.on('will-navigate', e => e.preventDefault());
  v._ready = new Promise(r => v.webContents.once('did-finish-load', r));
  v.webContents.loadFile(path.join(__dirname, 'permission-prompt.html'));
  ctx.promptView = v;
  return v;
}
const LOCK_ANCHOR = `(() => { const r = document.getElementById('lockbtn')?.getBoundingClientRect();
  return r && r.width ? { x: Math.round(r.left), y: Math.round(r.bottom) } : null; })()`;
function promptBounds(ctx) {
  const v = ctx.promptView;
  const [w, h] = ctx.mainWindow.getContentSize();
  const page = getContentBounds(ctx, 'full', { auto: false });
  const a = ctx._promptAnchor || { x: page.x + 8, y: page.y };
  const x = Math.max(0, Math.min(a.x - PROMPT_MARGIN - 4, w - PROMPT_WIDTH));
  const y = Math.max(0, a.y);
  return { x, y, width: Math.min(PROMPT_WIDTH, w), height: Math.max(0, Math.min(v._height, h - y)) };
}
function updatePrompt(ctx) {
  const v = ctx.promptView;
  if (!v || v.webContents.isDestroyed() || ctx.mainWindow.isDestroyed()) return;
  const p = ctx.prompt;
  const visible = !!p && !ctx._covered && !ctx.mainWindow.isMinimized()
    && (p.tabId == null || ctx.activeViewId === p.tabId || (ctx.splitActive && ctx.splitSecondaryId === p.tabId));
  if (!visible) { detachView(ctx.mainWindow, v); return; }
  attachView(ctx.mainWindow, v); // on top of the pages
  v.setBounds(promptBounds(ctx));
  // The lock moves with the layout (vertical tabs, compact mode, fullscreen)
  ctx.mainWindow.webContents.executeJavaScript(LOCK_ANCHOR).then(a => {
    if (JSON.stringify(a) === JSON.stringify(ctx._promptAnchor)) return;
    ctx._promptAnchor = a;
    if (ctx.prompt === p && !v.webContents.isDestroyed()) v.setBounds(promptBounds(ctx));
  }, () => {});
}
// One bubble per window at a time; later requests wait their turn.
// makeText(lang) builds the text in the interface language. Navigating away,
// closing the tab or the window, or an abort signal dismisses it.
function askInBubble(ctx, tabId, wc, { host, makeText, dismissOnNavigate = true, signal, onValue } = {}) {
  const turn = (ctx._promptQueue || Promise.resolve()).then(() => showBubble(ctx, tabId, wc, { host, makeText, dismissOnNavigate, signal, onValue }));
  ctx._promptQueue = turn.then(() => {}, () => {});
  return turn;
}
function showBubble(ctx, tabId, wc, { host, makeText, dismissOnNavigate, signal, onValue }) {
  const id = ++promptSeq;
  if (signal?.aborted || wc.isDestroyed() || ctx.mainWindow.isDestroyed()) return Promise.resolve('dismiss');
  return new Promise(resolve => {
    const onNavigate = e => { if (e.isMainFrame && !e.isSameDocument) done('dismiss'); };
    const onGone = () => done('dismiss');
    const onAbort = () => done('dismiss');
    function done(choice, value) {
      if (ctx.prompt?.id !== id) return;
      if (value !== undefined) onValue?.(value);
      ctx.prompt = null;
      if (!wc.isDestroyed()) { wc.removeListener('did-start-navigation', onNavigate); wc.removeListener('destroyed', onGone); }
      signal?.removeEventListener('abort', onAbort);
      updatePrompt(ctx);
      resolve(choice);
    }
    ctx.prompt = { id, tabId, host, done };
    if (dismissOnNavigate) wc.on('did-start-navigation', onNavigate);
    wc.once('destroyed', onGone);
    signal?.addEventListener('abort', onAbort, { once: true });
    const view = getPromptView(ctx);
    view._ready.then(async () => {
      let ui = { theme: 'dark', lang: 'en' };
      try { ui = await ctx.mainWindow.webContents.executeJavaScript('({ theme: document.documentElement.dataset.theme, lang: window.novaI18n?.getLanguage?.() || "en" })'); ctx._lang = ui.lang; } catch {}
      if (ctx.prompt?.id !== id || view.webContents.isDestroyed()) return;
      const text = makeText(ui.lang);
      view.webContents.send('permission-prompt-show', { id, host, theme: ui.theme, private: isPrivateTab(ctx, tabId), text });
      updatePrompt(ctx);
      if (typeof text.message === 'string') view.webContents.focus(); // page dialogs take the keyboard, like the built-in ones
    });
  });
}
const promptOwner = sender => [...windowContexts.values()].find(c => c.promptView?.webContents === sender);
ipcMain.on('permission-prompt-answer', (e, { id, choice, value } = {}) => {
  const ctx = promptOwner(e.sender);
  if (!ctx?.prompt || ctx.prompt.id !== id || !['allow', 'block', 'dismiss'].includes(choice)) return;
  ctx.prompt.done(choice, typeof value === 'string' ? value.slice(0, 2000) : undefined);
});
// ── MCP connector (mcp/) ──────────────────────────────────────────────────────
// AI apps on this computer drive Nova through mcp/. This is the glue: tab
// commands handled by the UI (mcp-ui.js), the AI cursor, and Settings.
let mcp = null, mcpKeysInFlight = false, uiCommandSeq = 0;
const uiPending = new Map();
function uiCommand(ctx, op, args = {}) {
  return new Promise((resolve, reject) => {
    if (ctx.mainWindow.isDestroyed()) return reject(new Error('The window is closed'));
    const id = ++uiCommandSeq;
    const timer = setTimeout(() => { uiPending.delete(id); reject(new Error('Nova did not answer')); }, 8000);
    uiPending.set(id, { ctx, resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
    ctx.mainWindow.webContents.send('mcp-ui-command', { id, op, args });
  });
}
ipcMain.on('mcp-ui-result', (e, { id, result, error } = {}) => {
  const p = uiPending.get(id);
  if (!p || p.ctx.mainWindow.webContents !== e.sender) return;
  uiPending.delete(id);
  if (error) p.reject(Object.assign(new Error(String(error)), { code: 'user_error' })); else p.resolve(result);
});
function startMcp() {
  mcp = createMcp({
    windowContexts, isPrivateTab, uiCommand, askInBubble, dataDir: DATA_DIR, version: APP_VERSION,
    pageDialogs, sitePermissions: sitePermissionsApi, downloadsDir: DL_DIR, docFileFor: u => docFileForViewerURL(u)?.path || null,
    downloads: { list: () => [...dlMap.values()].filter(d => !d.isPrivate), get: id => { const d = dlMap.get(id); return d && !d.isPrivate ? d : null; },
                 cancel: id => { const it = dlItems.get(id); if (!it || dlMap.get(id)?.isPrivate) return false; it.cancel(); return true; }, events: dlEvents },
    // The vault's login for the page's own origin, only while the vault is unlocked. Never sent to AI apps.
    loginFor(wc, username) {
      let origin = null;
      try { const u = new URL(wc.getURL()); if (u.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) origin = u.origin.toLowerCase(); } catch {}
      if (!origin) return { error: 'Saved passwords are only filled on https pages.' };
      if (!vault.exists()) return { error: 'Nova has no saved passwords.' };
      if (!vault.isUnlocked()) return { error: 'The password vault is locked. Use request_user_takeover to ask the user to unlock it (Settings → Passwords) or sign in themselves.' };
      const found = vault.findForOrigin(origin);
      if (!found.length) return { error: 'No saved password for this site.' };
      const pick = username ? found.find(m => m.username === username) : found.length === 1 ? found[0] : null;
      if (!pick) return { error: 'Several accounts are saved for this site. Call again with username.', usernames: found.map(m => m.username) };
      const entry = vault.get(pick.id);
      if (!entry || !originsMatch(entry.origin, origin)) return { error: 'No saved password for this site.' };
      pmTouch();
      return { username: entry.username, password: entry.password };
    },
    goBack: goBackFromView,
    cursor: (v, type, x, y) => { try { if (!v.webContents.isDestroyed()) v.webContents.send('nova-overlay', { type, x, y }); } catch {} },
    keysInFlight: on => { mcpKeysInFlight = on; },
    notifyUI: (channel, data) => windowContexts.forEach(c => { if (!c.isPrivate && !c.mainWindow.isDestroyed()) c.mainWindow.webContents.send(channel, data); }),
  });
  if (mcp.settings.enabled) mcp.start();
  mcp.startRelay();
}
// Settings → AI Assistant → AI apps. Only Nova's own (non-private) windows may change them.
const mcpUi = (channel, fn) => ipcMain.handle(channel, async (e, arg) => {
  const ctx = getCtx(e.sender);
  if (!ctx || ctx.isPrivate || !mcp) throw new Error('Not available here');
  return fn(arg || {});
});
mcpUi('mcp-status', () => mcp.status());
mcpUi('mcp-set-enabled', ({ enabled }) => mcp.setEnabled(!!enabled));
mcpUi('mcp-set-port', ({ port }) => mcp.setPort(port));
mcpUi('mcp-set-policy', ({ type, value }) => { mcp.settings.setPolicy(type, value); return mcp.status(); });
mcpUi('mcp-add-client', ({ name }) => { const r = mcp.settings.addClient(name); return { ...r, status: mcp.status() }; });
mcpUi('mcp-remove-client', ({ id }) => { mcp.settings.removeClient(String(id)); return mcp.status(); });
mcpUi('mcp-pause', () => { mcp.control.pause(); return mcp.status(); });
mcpUi('mcp-resume', () => { mcp.control.resume(); return mcp.status(); });
mcpUi('mcp-log', () => mcp.log.recent({ limit: 100 }));
// AI apps on the web (the relay): on/off, the signed-in account's session from the UI, approved apps
mcpUi('mcp-relay-enabled', ({ enabled }) => mcp.setRelayEnabled(!!enabled));
// Every window reports the account session; private windows' reports are ignored.
ipcMain.handle('mcp-relay-session', (e, { session: s, event } = {}) => {
  const ctx = getCtx(e.sender);
  if (!ctx || ctx.isPrivate || !mcp) return null;
  return mcp.relaySession(s && typeof s === 'object' ? s : null, String(event || ''));
});
mcpUi('mcp-remove-app', ({ id }) => mcp.removeGrant(String(id)));

ipcMain.on('permission-prompt-resize', (e, { height } = {}) => {
  const ctx = promptOwner(e.sender);
  if (!ctx) return;
  ctx.promptView._height = Math.max(60, Math.min(480, Number(height) || 200));
  updatePrompt(ctx);
});
app.whenReady().then(() => installPermissions(session.defaultSession));

ipcMain.handle('clear-site-permissions', (e, { origin } = {}) => {
  if (!getCtx(e.sender)) return { ok: false };
  if (origin) delete sitePerms[origin];
  else sitePerms = {};
  saveSitePerms();
  return { ok: true };
});


// ══ safeStorage — Encrypt API keys at rest ═══════════════════════════════════
ipcMain.handle('encrypt-key', async (e, plaintext) => {
  try {
    if (safeStorage.isEncryptionAvailable())
      return safeStorage.encryptString(plaintext).toString('base64');
  } catch(err) {}
  return plaintext; // fallback: store plain if OS keychain unavailable
});
ipcMain.handle('decrypt-key', async (e, ciphertext) => {
  try {
    if (safeStorage.isEncryptionAvailable() && ciphertext && !ciphertext.startsWith('sk-') && !ciphertext.startsWith('gsk_') && !ciphertext.startsWith('AI'))
      return safeStorage.decryptString(Buffer.from(ciphertext, 'base64'));
  } catch(err) {}
  return ciphertext; // fallback or already plain text
});


// ══ New keyboard shortcuts IPC ════════════════════════════════════════════════
// Ctrl+O — open local file
ipcMain.handle('open-local-file', async (e) => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Open File',
    properties: ['openFile'],
    filters: [
      { name: 'Web Files', extensions: ['html','htm','xhtml','xml','mhtml','svg'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });
  if (!canceled && filePaths[0]) return 'file://' + filePaths[0].replace(/\\/g, '/');
  return null;
});

// Shift+Esc — Task Manager (process memory info)
ipcMain.handle('get-task-manager', async (e) => {
  const ctx = getCtx(e.sender);
  const tasks = [];
  // Main process
  tasks.push({
    type: 'browser', name: 'Nova Browser', pid: process.pid,
    memory: Math.round(process.memoryUsage().rss / 1024 / 1024),
    cpu: 0, tabId: null
  });
  // Each BrowserView
  if (ctx) {
    for (const [tabId, view] of ctx.views) {
      try {
        const mi = await view.webContents.getProcessMemoryInfo();
        const t = ctx._tabs ? ctx._tabs.find(x => x.id === tabId) : null;
        tasks.push({
          type: 'tab', name: view.webContents.getTitle() || view.webContents.getURL() || 'Tab',
          pid: view.webContents.getOSProcessId?.() || 0,
          memory: Math.round((mi.residentSet || mi.private || 0) / 1024),
          cpu: 0, tabId,
          url: view.webContents.getURL()
        });
      } catch(err) {}
    }
  }
  return tasks;
});

// F7 — Caret browsing toggle
ipcMain.on('toggle-caret-browsing', (e) => {
  const ctx = getCtx(e.sender);
  const view = ctx?.views.get(ctx.activeViewId);
  if (view) {
    view.webContents.executeJavaScript(`
      document.documentElement.classList.toggle('caret-browsing');
      const on = document.documentElement.classList.contains('caret-browsing');
      if(on) {
        const st = document.createElement('style'); st.id='_caret_style';
        st.textContent = '* { caret-color: #1a73e8 !important; }'; document.head.appendChild(st);
      } else {
        document.getElementById('_caret_style')?.remove();
      }
    `).catch(() => {});
  }
});


// ══ Web Print API ════════════════════════════════════════════════════════════
ipcMain.handle('print-page', async (e) => {
  const ctx = getCtx(e.sender);
  const v   = ctx?.views.get(ctx.activeViewId);
  if (!v) return { ok: false };
  return new Promise(resolve => {
    v.webContents.print({
      silent: false,
      printBackground: true,
      margins: { marginType: 'default' },
    }, (success, errorType) => {
      resolve({ ok: success, error: errorType });
    });
  });
});

// Print to PDF
ipcMain.handle('print-to-pdf', async (e, opts = {}) => {
  const ctx = getCtx(e.sender);
  const v   = ctx?.views.get(ctx.activeViewId);
  if (!v) return { ok: false };
  try {
    const data = await v.webContents.printToPDF({
      printBackground: opts.printBackground !== false,
      pageSize: opts.pageSize || 'A4',
      landscape: opts.landscape || false,
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
    });
    const ts   = new Date().toISOString().replace(/[:.]/g,'-').slice(0,-5);
    const file = path.join(DL_DIR, `nova-print-${ts}.pdf`);
    fs.writeFileSync(file, data);
    shell.openPath(file);
    return { ok: true, file };
  } catch(err) { return { ok: false, error: err.message }; }
});


// ══ DEV MODE: Network Request Monitor ════════════════════════════════════════
let _networkLog = []; // Recent requests, max 500
const MAX_NET_LOG = 500;

function _hookNetworkMonitor(ses) {
  // Do NOT register onBeforeRequest here: it would replace the tracker blocker
  // installed by installSessionHooks (one listener per event per session).
  ses.webRequest.onCompleted({ urls: ['*://*/*'] }, (details) => {
    if (_networkLog.length >= MAX_NET_LOG) _networkLog.shift();
    _networkLog.push({
      id:         details.id,
      method:     details.method || 'GET',
      url:        details.url,
      status:     details.statusCode || 0,
      type:       details.resourceType || 'other',
      size:       details.responseHeaders?.['content-length']?.[0] || 0,
      time:       Date.now(),
      duration:   0,
    });
  });
  // The ONLY onErrorOccurred listener for this session (a second one would replace it):
  // it feeds both the dev network log and VPN failover.
  ses.webRequest.onErrorOccurred({ urls: ['*://*/*'] }, (details) => {
    // Background requests failing through a dead VPN proxy (YouTube then shows "offline")
    vpnNoteError(ses, details);
    if (_networkLog.length >= MAX_NET_LOG) _networkLog.shift();
    _networkLog.push({
      id: details.id, method: details.method || 'GET', url: details.url,
      status: 0, error: details.error, type: details.resourceType || 'other',
      time: Date.now(), duration: 0,
    });
  });
}

ipcMain.handle('get-network-log', () => _networkLog.slice(-200));
ipcMain.handle('clear-network-log', () => { _networkLog = []; return { ok: true }; });

// ══ DEV MODE: Storage Explorer ════════════════════════════════════════════════
ipcMain.handle('get-storage-data', async (e, { type }) => {
  const ctx = getCtx(e.sender);
  const v   = ctx?.views.get(ctx.activeViewId);
  if (!v) return {};
  try {
    if (type === 'localStorage') {
      return await v.webContents.executeJavaScript(
        `(function(){const r={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);r[k]=localStorage.getItem(k);}return r;})()`
      );
    } else if (type === 'sessionStorage') {
      return await v.webContents.executeJavaScript(
        `(function(){const r={};for(let i=0;i<sessionStorage.length;i++){const k=sessionStorage.key(i);r[k]=sessionStorage.getItem(k);}return r;})()`
      );
    } else if (type === 'cookies') {
      const url = v.webContents.getURL();
      return await session.defaultSession.cookies.get({ url });
    }
  } catch(err) { return { error: err.message }; }
  return {};
});

ipcMain.handle('set-storage-data', async (e, { type, key, value }) => {
  const ctx = getCtx(e.sender);
  const v   = ctx?.views.get(ctx.activeViewId);
  if (!v) return { ok: false };
  try {
    if (type === 'localStorage')
      await v.webContents.executeJavaScript(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)})`);
    else if (type === 'sessionStorage')
      await v.webContents.executeJavaScript(`sessionStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)})`);
    return { ok: true };
  } catch(err) { return { ok: false, error: err.message }; }
});

ipcMain.handle('delete-storage-item', async (e, { type, key, url, name }) => {
  const ctx = getCtx(e.sender);
  const v   = ctx?.views.get(ctx.activeViewId);
  if (!v) return { ok: false };
  try {
    if (type === 'localStorage')
      await v.webContents.executeJavaScript(`localStorage.removeItem(${JSON.stringify(key)})`);
    else if (type === 'sessionStorage')
      await v.webContents.executeJavaScript(`sessionStorage.removeItem(${JSON.stringify(key)})`);
    else if (type === 'cookie' && url && name)
      await session.defaultSession.cookies.remove(url, name);
    return { ok: true };
  } catch(err) { return { ok: false, error: err.message }; }
});

// ══ DEV MODE: Memory Stats ════════════════════════════════════════════════════
ipcMain.handle('get-memory-stats', async (e) => {
  const ctx = getCtx(e.sender);
  const stats = [];
  stats.push({ label: 'Browser', memory: Math.round(process.memoryUsage().rss / 1024 / 1024) });
  if (ctx) {
    for (const [tabId, view] of ctx.views) {
      try {
        if (!view.webContents.isDestroyed()) {
          const mi = await view.webContents.getProcessMemoryInfo();
          stats.push({
            label: view.webContents.getTitle() || view.webContents.getURL() || `Tab ${tabId}`,
            memory: Math.round((mi.residentSet || mi.private || 0) / 1024),
            tabId
          });
        }
      } catch(e) {}
    }
  }
  return stats;
});


// ══ Session persistence for crash detection ══════════════════════════════════
const SESSION_FILE = path.join(DATA_DIR, 'session.json');
let _cleanExit = false;

function saveSession(ctx) {
  try {
    if (!ctx?.views || ctx.isPrivate) return; // private windows are never written to disk
    const tabs = [];
    ctx.views.forEach((v, id) => {
      if (ctx.privateTabIds.has(id)) return;
      try {
        if (!v.webContents.isDestroyed()) {
          const url = v._errorUrl || v.webContents.getURL(); // never persist the data: error page
          const title = v.webContents.getTitle();
          if (url && !/^(devtools|data):/i.test(url)) tabs.push({ id, url, title });
        }
      } catch(e) {}
    });
    writeJ(SESSION_FILE, { tabs, activeId: ctx.activeViewId, savedAt: Date.now(), cleanExit: false });
  } catch(e) {}
}

function markCleanExit() {
  try { const s = readJ(SESSION_FILE, {}); s.cleanExit = true; writeJ(SESSION_FILE, s); } catch(e) {}
}

ipcMain.handle('get-crash-session', () => {
  try {
    const s = readJ(SESSION_FILE, null);
    if (!s || s.cleanExit || !s.tabs?.length) return null;
    if (Date.now() - s.savedAt > 86400000) { markCleanExit(); return null; }
    return s;
  } catch(e) { return null; }
});
ipcMain.handle('clear-crash-session', () => { markCleanExit(); return { ok: true }; });

// Autosave session every 30 seconds
setInterval(() => { windowContexts.forEach(ctx => saveSession(ctx)); }, 30000);

// ══ Split screen divider drag ════════════════════════════════════════════════
ipcMain.on('split-divider-drag', (e, { ratio }) => {
  const ctx = getCtx(e.sender); if (!ctx) return;
  ctx.splitRatio = Math.max(0.2, Math.min(0.8, ratio || 0.5));
  repositionView(ctx);
});

// ── Covering the page: toolbar popups and dialogs ─────────────────────────────
// BrowserView surfaces sit above all HTML. To show HTML on top, the page's last
// frame is painted into the UI at the same place, THEN the native view is
// detached. The renderer keeps the popup/dialog hidden until 'popup-detached',
// so it never animates underneath the page.
function captureFrames(ctx) {
  const views = attachedViews(ctx.mainWindow).filter(v => !v._awaitingPaint && !v.webContents.isDestroyed());
  // capturePage() can hang when the window isn't painting (occluded / just restored)
  const capture = view => Promise.race([view.webContents.capturePage(), new Promise(r => setTimeout(() => r(null), 400))])
    .then(img => (img && !img.isEmpty()) ? { bounds: view.getBounds(), image: img.toDataURL() } : null)
    .catch(() => null);
  return Promise.all(views.map(capture)).then(f => f.filter(Boolean));
}
function detachForCover(ctx, revision) {
  if (ctx.mainWindow.isDestroyed()) return;
  if (ctx._webauthnHold) return; // a passkey dialog needs the page attached
  ctx.views.forEach(view => detachView(ctx.mainWindow, view));
  ctx.mainWindow.webContents.send('popup-detached', { revision });
}
async function updateCover(ctx, { instant = false } = {}) {
  if (ctx.mainWindow.isDestroyed()) return;
  const covered = !!(ctx._popupOpen || ctx._overlayOpen);
  const ui = ctx.mainWindow.webContents;
  if (covered === !!ctx._covered) {
    // Already covered (e.g. a dialog opened from a popup): the page is already detached
    if (covered && ctx._coverDetached) ui.send('popup-detached', { revision: ctx._popupRevision });
    return;
  }
  ctx._covered = covered;
  ctx._coverDetached = false;
  updatePrompt(ctx); // dialogs and toolbar popups hide the permission bubble
  const revision = ctx._popupRevision = (ctx._popupRevision || 0) + 1;
  if (!covered) {
    showView(ctx, ctx.activeViewId);           // re-attach first…
    ui.send('popup-frame', { revision, frames: [] }); // …then drop the painted copy
    return;
  }
  if (instant) { ctx._coverDetached = true; detachForCover(ctx, revision); return; }
  const pre = ctx._prewarm; ctx._prewarm = null;
  const frames = (pre && Date.now() - pre.at < 900) ? pre.frames : await captureFrames(ctx);
  if (ctx.mainWindow.isDestroyed() || revision !== ctx._popupRevision) return;
  if (!frames.length) { ctx._coverDetached = true; detachForCover(ctx, revision); return; }
  ui.send('popup-frame', { revision, frames });
}
ipcMain.on('popup-visible', (e, { visible }) => {
  const ctx = getCtx(e.sender); if (!ctx) return;
  if (!!ctx._popupOpen === (visible === true)) return;
  ctx._popupOpen = visible === true;
  updateCover(ctx);
});
// Pointer went down on the toolbar: a popup is likely next. Grab the frame now so
// the popup can appear without waiting for a capture.
ipcMain.on('popup-prewarm', async e => {
  const ctx = getCtx(e.sender); if (!ctx || ctx._covered) return;
  const at = Date.now();
  const frames = await captureFrames(ctx);
  if (!ctx._covered && frames.length) ctx._prewarm = { at, frames };
});
ipcMain.on('popup-frame-ready', (e, { revision }) => {
  const ctx = getCtx(e.sender);
  if (!ctx?._covered || revision !== ctx._popupRevision) return;
  // The renderer has painted the copy: now the native views can go.
  ctx._coverDetached = true;
  detachForCover(ctx, revision);
});

// Dialogs. Opaque full pages (settings) detach at once; dimmed dialogs keep the
// page visible behind them through the painted copy.
const OPAQUE_OVERLAYS = new Set(['settings']);
ipcMain.on('overlay-show', (e, { owner = 'legacy' } = {}) => {
  const ctx = getCtx(e.sender); if (!ctx) return;
  if (!ctx._overlayOwners) ctx._overlayOwners = new Set();
  ctx._overlayOwners.add(owner);
  ctx._overlayOpen = true;
  updateCover(ctx, { instant: OPAQUE_OVERLAYS.has(owner) });
});
ipcMain.on('overlay-hide', (e, { owner = 'legacy' } = {}) => {
  const ctx = getCtx(e.sender); if (!ctx) return;
  ctx._overlayOwners?.delete(owner);
  ctx._overlayOpen = !!ctx._overlayOwners?.size;
  updateCover(ctx);
});

// ── Nova account OAuth (Supabase PKCE) ────────────────────────────────────────
// Opens the provider page in a separate sandboxed window and returns the auth code
// when it redirects back to the UI server's /auth/callback. Only Nova's own
// Supabase project may start this flow.
const SUPABASE_AUTH_PREFIX = 'https://rcwomdhphtlfjayxgpas.supabase.co/auth/v1/authorize';
ipcMain.handle('oauth-window', (e, url) => {
  const ctx = getCtx(e.sender);
  if (!ctx || typeof url !== 'string' || !url.startsWith(SUPABASE_AUTH_PREFIX + '?')) return null;
  const callback = `${uiServer?.origin || 'http://localhost:47531'}/auth/callback`;
  return new Promise(resolve => {
    let done = false;
    const authWin = new BrowserWindow({
      width: 520, height: 700, parent: ctx.mainWindow, modal: true, show: false,
      title: 'Sign in to Nova', autoHideMenuBar: true, backgroundColor: '#ffffff',
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true,
                        // Same page script as tabs: gives Google's sign-in page a consistent identity
                        preload: path.join(__dirname, 'preload-page.js'),
                        partition: ctx.isPrivate ? `oauth:${Date.now()}` : 'persist:nova-oauth' },
    });
    installSessionHooks(authWin.webContents.session);
    authWin.webContents.setUserAgent(CHROME_UA);
    const finish = result => {
      if (done) return; done = true; resolve(result);
      if (!authWin.isDestroyed()) authWin.destroy();
    };
    const check = (event, target) => {
      if (!target || !target.startsWith(callback)) return;
      event?.preventDefault?.();
      const u = new URL(target);
      const code = u.searchParams.get('code');
      const error = u.searchParams.get('error_description') || u.searchParams.get('error');
      finish(code ? { code } : { error: error || 'Sign-in did not complete' });
    };
    authWin.webContents.on('will-redirect', check);
    authWin.webContents.on('will-navigate', check);
    authWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    authWin.on('closed', () => finish(null));
    authWin.once('ready-to-show', () => authWin.show());
    authWin.loadURL(url).catch(() => finish({ error: 'Could not open the sign-in page' }));
  });
});

// ── Page overlay: Live cursors, the AI cursor and pointer capture ─────────────
// The overlay lives in preload-page.js (isolated world), so page scripts can't
// read or fake it. Pointer capture only runs while this window is in a Live session.
// A shortcut the page did not handle (preload-page.js) → Nova's UI
ipcMain.on('page-shortcut', (e, k) => {
  const o = findViewOwner(e.sender);
  if (!o || !k || typeof k.key !== 'string' || o.ctx.mainWindow.isDestroyed()) return;
  o.ctx.mainWindow.webContents.send('forward-key', {
    key: k.key, code: String(k.code || ''), ctrl: !!k.ctrl, meta: !!k.meta, shift: !!k.shift, alt: !!k.alt, tabId: o.tabId,
  });
});
// ── Passkeys / WebAuthn ───────────────────────────────────────────────────────
// Windows shows its passkey dialog (Windows Hello, security key, phone) for the
// window that holds the page. A page Nova has detached — under a toolbar popup
// or one of Nova's own prompts — has no window, so the request just hangs
// ("Waiting for input from browser interaction" on GitHub). preload-page.js
// reports each request; for its duration the page is attached, in front and
// focused, as in Chrome. Nova's prompt (if any) comes back afterwards.
ipcMain.handle('webauthn-state', (e, on) => {
  const o = findViewOwner(e.sender);
  if (!o || o.ctx.mainWindow.isDestroyed()) return false;
  const { ctx, tabId, v } = o;
  const win = ctx.mainWindow;
  if (on === true) {
    // Background tabs can't ask (Chrome refuses those too)
    if (ctx.activeViewId !== tabId && ctx.splitSecondaryId !== tabId) return false;
    ctx._webauthnHold = (ctx._webauthnHold || 0) + 1;
    if (ctx._popupOpen) win.webContents.send('close-browser-popups');
    attachView(win, v);
    v.setBounds(getContentBounds(ctx, ctx.splitActive ? (tabId === ctx.splitSecondaryId ? 'right' : 'left') : 'full'));
    if (win.isMinimized()) win.restore();
    win.focus(); v.webContents.focus();
    return true;
  }
  ctx._webauthnHold = Math.max(0, (ctx._webauthnHold || 1) - 1);
  if (!ctx._webauthnHold) {
    // Re-evaluate: a Nova dialog that is still open covers the page again
    ctx._covered = false; ctx._coverDetached = false;
    if (ctx._overlayOpen || ctx._popupOpen) updateCover(ctx); else repositionView(ctx);
  }
  return true;
});
function findViewOwner(sender) {
  for (const ctx of windowContexts.values())
    for (const [tabId, v] of ctx.views) if (v.webContents === sender) return { ctx, tabId, v };
  return null;
}
const clampNum = (n, lo, hi) => Math.min(hi, Math.max(lo, Number(n) || 0));
ipcMain.on('live-pointer', (e, p) => {
  const o = findViewOwner(e.sender);
  if (!o || !o.ctx.livePointer || !p || typeof p !== 'object' || o.ctx.mainWindow.isDestroyed()) return;
  o.ctx.mainWindow.webContents.send('live-pointer', {
    tabId: o.tabId, x: clampNum(p.x, 0, 1), y: clampNum(p.y, 0, 1), docY: clampNum(p.docY, 0, 1e7),
    click: !!p.click, url: o.v.webContents.getURL(),
  });
});
ipcMain.handle('live-capture-state', e => !!findViewOwner(e.sender)?.ctx.livePointer);
ipcMain.on('live-capture', (e, on) => {
  const ctx = getCtx(e.sender); if (!ctx) return;
  ctx.livePointer = !!on;
  ctx.views.forEach(v => { try { v.webContents.send('nova-live-capture', !!on); } catch {} });
});
ipcMain.on('page-overlay', (e, { tabId, msg } = {}) => {
  const v = getCtx(e.sender)?.views.get(tabId);
  if (v && msg && typeof msg === 'object') { try { v.webContents.send('nova-overlay', msg); } catch {} }
});

// ── AI browser control (agent.js) ─────────────────────────────────────────────
// The renderer only enables this after the user turned it on in Settings and
// approved the plan. Main still enforces the hard rules: no typing into password
// or payment fields, and risky clicks come back as needsConfirm.
const AGENT_WORLD = 1337;
const AGENT_SNAPSHOT = `(() => {
  const refs = window.__novaRefs = [];
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[role=combobox],[role=searchbox],[contenteditable=""],[contenteditable=true]';
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    if (out.length >= 160) break;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
    const type = (el.getAttribute('type') || '').toLowerCase();
    const label = (el.getAttribute('aria-label') || el.innerText || (type === 'password' ? '' : el.value) || el.placeholder || el.title || el.alt || el.name || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
    const sensitive = type === 'password' || /cc-|card|cvc|cvv|iban|ssn|security.?code/i.test((el.autocomplete || '') + ' ' + (el.name || '') + ' ' + (el.id || ''));
    refs.push(el);
    out.push({ ref: refs.length - 1, tag: el.tagName.toLowerCase(), role: el.getAttribute('role') || '', type, label,
               href: el.href ? String(el.href).slice(0, 160) : '', sensitive });
  }
  const text = (document.body ? document.body.innerText : '').replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').slice(0, 5000);
  return { url: location.href, title: document.title, elements: out, text,
           scrollY: Math.round(scrollY), scrollHeight: document.documentElement.scrollHeight, viewportHeight: innerHeight };
})()`;
const agentLocate = ref => `(() => {
  const el = (window.__novaRefs || [])[${Number(ref) | 0}];
  if (!el || !el.isConnected) return null;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const type = (el.getAttribute('type') || '').toLowerCase();
  const sensitive = type === 'password' || /cc-|card|cvc|cvv|iban|ssn|security.?code/i.test((el.autocomplete || '') + ' ' + (el.name || '') + ' ' + (el.id || ''));
  const label = (el.getAttribute('aria-label') || el.innerText || el.value || el.title || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
  const submits = type === 'submit' || (el.tagName === 'BUTTON' && !!el.form && (type || 'submit') === 'submit');
  const editable = el.matches('input,textarea,[contenteditable=""],[contenteditable=true]');
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, sensitive, submits, label, editable };
})()`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function agentPoint(v, x, y, click) {
  v.webContents.send('nova-overlay', { type: 'ai-move', x, y });
  await sleep(520);
  if (!click) return;
  const z = v.webContents.getZoomFactor() || 1;
  const X = Math.round(x * z), Y = Math.round(y * z);
  v.webContents.sendInputEvent({ type: 'mouseMove', x: X, y: Y });
  v.webContents.sendInputEvent({ type: 'mouseDown', x: X, y: Y, button: 'left', clickCount: 1 });
  v.webContents.sendInputEvent({ type: 'mouseUp', x: X, y: Y, button: 'left', clickCount: 1 });
  v.webContents.send('nova-overlay', { type: 'ai-click', x, y });
}
const AGENT_KEYS = new Set(['Enter', 'Tab', 'Escape', 'Backspace', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp', 'Home', 'End', 'Space']);
ipcMain.handle('agent-snapshot', async (e, { tabId } = {}) => {
  const v = getCtx(e.sender)?.views.get(tabId);
  if (!v) return { error: 'This tab has no web page to control. Open a site first.' };
  try { return await v.webContents.executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code: AGENT_SNAPSHOT }]); }
  catch (err) { return { error: 'Could not read this page: ' + err.message }; }
});
// Risky steps are confirmed by the user in a native dialog owned by main; a
// `confirmed` flag from the caller is never trusted.
async function agentAllowed(ctx, wc, kind, label) {
  let lang = 'en';
  try { lang = String(await ctx.mainWindow.webContents.executeJavaScript('window.novaI18n?.getLanguage?.() || "en"')); } catch {}
  return agentGuard.confirmStep({ showMessageBox: (...a) => dialog.showMessageBox(...a), window: ctx.mainWindow,
                                  lang, kind, label, url: wc.getURL() });
}
const AGENT_DECLINED = { ok: false, declined: true, error: 'You did not allow this step' };
ipcMain.handle('agent-act', async (e, { tabId, action } = {}) => {
  const ctx = getCtx(e.sender);
  const v = getCtx(e.sender)?.views.get(tabId);
  if (!v || !action) return { ok: false, error: 'No page to act on' };
  const wc = v.webContents;
  try {
    if (action.type === 'click' || action.type === 'type') {
      const el = await wc.executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code: agentLocate(action.ref) }]);
      if (!el) return { ok: false, error: `Element ${action.ref} is gone. Take a new look at the page.` };
      if (action.type === 'type') {
        if (el.sensitive) return { ok: false, blocked: true, error: 'Nova AI never types into password or payment fields. Fill that in yourself.' };
        if (!el.editable) return { ok: false, error: `Element ${action.ref} is not a text field` };
        await agentPoint(v, el.x, el.y, true);
        await sleep(80);
        if (action.clear !== false) await wc.executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code: `(() => { const el = document.activeElement; if (el && el.select) el.select(); else document.execCommand('selectAll'); })()` }]);
        await wc.insertText(String(action.text || '').slice(0, 2000));
        return { ok: true };
      }
      if ((el.submits || agentGuard.isRiskyLabel(el.label)) && !(await agentAllowed(ctx, wc, 'click', el.label || 'this button'))) return AGENT_DECLINED;
      if (wc.isDestroyed()) return { ok: false, error: 'The tab was closed' };
      await agentPoint(v, el.x, el.y, true);
      return { ok: true };
    }
    if (action.type === 'press') {
      const key = String(action.key || '');
      if (!AGENT_KEYS.has(key)) return { ok: false, error: 'Unsupported key ' + key };
      const keyCode = key === 'Space' ? ' ' : key;
      if (key === 'Enter') {
        const inForm = await wc.executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code: `!!(document.activeElement && document.activeElement.form && !/search/i.test((document.activeElement.type||'')+(document.activeElement.name||'')+(document.activeElement.form.getAttribute('role')||'')+(document.activeElement.form.action||'')))` }]);
        if (inForm && !(await agentAllowed(ctx, wc, 'enter'))) return AGENT_DECLINED;
        if (wc.isDestroyed()) return { ok: false, error: 'The tab was closed' };
      }
      wc.sendInputEvent({ type: 'keyDown', keyCode });
      // Chromium acts on the character event: Enter submits forms through '\r'.
      if (key === 'Space' || key === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: key === 'Enter' ? '\r' : ' ' });
      wc.sendInputEvent({ type: 'keyUp', keyCode });
      return { ok: true };
    }
    if (action.type === 'scroll') {
      const dir = action.direction === 'up' ? -1 : 1;
      await wc.executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code: `window.scrollBy({ top: ${dir} * Math.round(innerHeight * 0.8), behavior: 'smooth' })` }]);
      await sleep(450);
      return { ok: true };
    }
    if (action.type === 'cursor-hide') { wc.send('nova-overlay', { type: 'ai-hide' }); return { ok: true }; }
    return { ok: false, error: 'Unknown action ' + action.type };
  } catch (err) { return { ok: false, error: err.message }; }
});

ipcMain.handle('ai-request', (e, request) => {
  if (!getCtx(e.sender)) throw new Error('AI requests are only available in the browser interface.');
  return requestAI(request, (url, options) => net.fetch(url, options));
});

// ── Dialog response from renderer ────────────────────────────────────────────
ipcMain.on('dialog-response', (e, { id, result }) => {
  const pending = _pendingPageDialogs.get(id);
  if (!pending?.resolve) return;
  _pendingPageDialogs.delete(id);
  pending.resolve(result);
});

// ── Permission response ───────────────────────────────────────────────────────
ipcMain.on('permission-response', (e, { permission, granted }) => {
  // Future: map back to pending permission callbacks
});

ipcMain.on('resize-sidebar', (e, { sidebarWidth }) => {
  const ctx = getCtx(e.sender); if(!ctx) return;
  ctx.sidebarWidth = Math.max(0, sidebarWidth || 0);
  repositionView(ctx);
});

ipcMain.on('panel-open',  (e, { height }) => {
  const ctx = getCtx(e.sender); if(!ctx) return;
  ctx.panelExtraTop = Math.max(0, (height||0) + 4);
  repositionView(ctx);
});
ipcMain.on('panel-close', (e) => {
  const ctx = getCtx(e.sender); if(!ctx) return;
  ctx.panelExtraTop = 0;
  repositionView(ctx);
});
ipcMain.on('page-insets', (e, { top = 0, bottom = 0 } = {}) => {
  const ctx = getCtx(e.sender); if (!ctx) return;
  const clamp = v => Math.max(0, Math.min(400, Math.round(Number(v) || 0)));
  const next = { top: clamp(top), bottom: clamp(bottom) };
  if (ctx.autoInset && ctx.autoInset.top === next.top && ctx.autoInset.bottom === next.bottom) return;
  ctx.autoInset = next;
  repositionView(ctx);
});
ipcMain.on('resize-view',    (e, { extraTop }) => { const ctx=getCtx(e.sender); if(!ctx) return; ctx.viewExtraTop=extraTop||0; repositionView(ctx); });
ipcMain.on('set-chrome-height', (e, { height, left = 0, statusBarHeight = 22 }) => {
  const ctx = getCtx(e.sender); if (!ctx) return;
  if (![height, left, statusBarHeight].every(Number.isFinite)) return;
  ctx.chromeHeight = Math.max(0, height);
  ctx.verticalTabWidth = Math.max(0, left);
  ctx.statusBarHeight = Math.max(0, statusBarHeight);
  repositionView(ctx);
});

// Tab detach: create new window with the tab's URL
ipcMain.on('detach-tab', (e, { url, x, y }) => {
  if (!url || url === 'nova://newtab') return;
  const ctx = getCtx(e.sender);
  const newCtx = createWindow(ctx?.isPrivate||false, url, { x: Math.round(x)-100, y: Math.round(y)-15 });
  // The new window gets its own tab — detach is now complete
  // Re-attach is handled by the renderer drag-back mechanism (future)
});

// Merge a tab from another window back into this one
ipcMain.handle('merge-tab', async (e, { url, title }) => {
  const ctx = getCtx(e.sender);
  if (!ctx || !url) return { ok: false };
  // Signal the renderer to open the URL as a new tab
  ctx.mainWindow.webContents.send('open-url-new-tab', { url, title });
  return { ok: true };
});

// Mute
ipcMain.on('mute-tab', (e, { tabId, muted }) => {
  const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(!v) return;
  v.webContents.setAudioMuted(muted);
  ctx.mainWindow.webContents.send('nav-state', { tabId, isMuted: muted });
});

// Screenshot
ipcMain.on('screenshot', (e, { tabId }) => { const ctx=getCtx(e.sender); if(ctx) takeScreenshot(ctx,tabId); });

// Site info for lock popup
ipcMain.handle('get-site-info', (e, { tabId }) => {
  const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(!v) return null;
  const url = v.webContents.getURL();
  try {
    const u = new URL(url);
    return { url, host: u.hostname, protocol: u.protocol, secure: u.protocol==='https:', origin: u.origin };
  } catch { return { url, host: url, protocol: '', secure: false, origin: url }; }
});

// Search suggestions via Google Suggest
ipcMain.handle('get-suggestions', async (e, { query }) => {
  if (!query || query.length < 2) return [];
  return new Promise(resolve => {
    const req = net.request({
      method: 'GET',
      url: `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(query)}`,
    });
    let data = '';
    req.on('response', res => {
      res.on('data', chunk => { data += chunk.toString(); });
      res.on('end', () => {
        try { resolve(JSON.parse(data)[1].slice(0,6)); } catch { resolve([]); }
      });
    });
    req.on('error', () => resolve([]));
    req.end();
  });
});

// History
ipcMain.handle('get-history',       () => history.slice(0,500));
ipcMain.on('clear-history',         () => { history=[]; writeJ(HIST_FILE,[]); broadcast('history-updated',[]); });
ipcMain.on('delete-history-item',   (e,{url}) => { history=history.filter(h=>h.url!==url); writeJ(HIST_FILE,history); });

// Bookmarks
ipcMain.handle('get-bookmarks', () => bookmarks);
ipcMain.on('add-bookmark',    (e, { url, title, favicon }) => {
  if (!bookmarks.find(b=>b.url===url)) { bookmarks.unshift({url,title:title||url,favicon,ts:Date.now()}); writeJ(BM_FILE,bookmarks); broadcast('bookmarks-updated',bookmarks); }
});
ipcMain.on('remove-bookmark', (e, { url }) => { bookmarks=bookmarks.filter(b=>b.url!==url); writeJ(BM_FILE,bookmarks); broadcast('bookmarks-updated',bookmarks); });

// Find
ipcMain.on('find-in-page', (e,{tabId,text,forward,findNext}) => { const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(v&&text) v.webContents.findInPage(text,{forward:forward!==false,findNext:!!findNext}); });
ipcMain.on('stop-finding', (e,{tabId}) => { const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(v) v.webContents.stopFindInPage('clearSelection'); });

// Zoom
ipcMain.on('set-zoom', (e, { tabId, factor, zoom }) => {
  const ctx = getCtx(e.sender); const v = ctx?.views.get(tabId); if (!v) return;
  const requested = factor ?? (zoom / 100);
  if (!Number.isFinite(requested) || requested <= 0) return;
  const value = Math.max(0.3, Math.min(requested, 3));
  v.webContents.setZoomFactor(value);
  ctx.mainWindow.webContents.send('zoom-changed', { tabId, zoom: Math.round(value * 100) });
});

// Downloads
ipcMain.on('open-devtools', (e, { tabId }) => {
  const ctx = getCtx(e.sender); const v = ctx?.views.get(tabId);
  if (v) v.webContents.openDevTools();
});
ipcMain.on('print-page',  (e,{tabId})=>{ const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(v) v.webContents.print(); });
ipcMain.on('save-page',   (e,{tabId})=>{ const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(v) v.webContents.savePage(require('path').join(DL_DIR,'page-'+Date.now()+'.html'),'HTMLComplete').catch(()=>{}); });
// Page text for Read Aloud and AI Summarize. Fixed extraction code runs in an
// isolated world, so the page's own scripts can't see or change it.
const PAGE_TEXT = {
  readaloud: `(() => {
    const sel = window.getSelection && window.getSelection();
    if (sel && sel.toString().trim().length > 20) return sel.toString().trim();
    const SKIP = new Set(['SCRIPT','STYLE','NOSCRIPT','IFRAME','HEADER','FOOTER','NAV']);
    const parts = [];
    const walk = node => {
      if (node.nodeType === 3 && node.textContent.trim()) parts.push(node.textContent.trim());
      if (node.nodeType === 1 && !SKIP.has(node.tagName)) node.childNodes.forEach(walk);
    };
    if (document.body) walk(document.body);
    return parts.join(' ');
  })()`,
  article: `(() => {
    const el = document.querySelector('article,main,[role="main"],.content,.post-content') || document.body;
    return el ? el.innerText.slice(0, 4000) : '';
  })()`,
};
const PAGE_TEXT_WORLD = 1338;
ipcMain.handle('get-page-text', async (e, { tabId, mode } = {}) => {
  const v = getCtx(e.sender)?.views.get(tabId);
  const code = Object.hasOwn(PAGE_TEXT, mode) ? PAGE_TEXT[mode] : null;
  if (!v || !code) return '';
  try { return String(await v.webContents.executeJavaScriptInIsolatedWorld(PAGE_TEXT_WORLD, [{ code }]) || ''); } catch { return ''; }
});
// Running arbitrary code in a tab is a developer tool only (`npm run dev`).
const DEV_MODE = process.argv.includes('--dev');
ipcMain.handle('execute-script', async (e, { tabId, code } = {}) => {
  if (!DEV_MODE) throw new Error('execute-script is only available in developer mode (npm run dev)');
  const v = getCtx(e.sender)?.views.get(tabId);
  if (!v) return null;
  try { return await v.webContents.executeJavaScript(String(code)); } catch { return null; }
});
ipcMain.on('open-external', (e, { url }) => { if(url && /^https?:\/\//i.test(url)) shell.openExternal(url).catch(()=>{}); });
ipcMain.on('open-downloads-folder', () => shell.openPath(DL_DIR));
ipcMain.on('quit-app', () => { markCleanExit(); _cleanExit = true; app.quit(); });

ipcMain.handle('choose-download-folder', async (e) => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    properties: ['openDirectory','createDirectory'],
    title: 'Choose Download Folder',
    defaultPath: DL_DIR,
  });
  if (!canceled && filePaths[0]) {
    const ctx = getCtx(e.sender); if (!ctx) return null;
    return filePaths[0];
  }
  return null;
});
ipcMain.on('open-file',             (e,{filePath}) => shell.openPath(filePath));
ipcMain.handle('get-downloads',     () => [...dlMap.values()]);

// Extensions
ipcMain.handle('pick-extension-folder', async e => {
  const ctx=getCtx(e.sender);
  return dialog.showOpenDialog(ctx?.mainWindow, { properties:['openDirectory'], title:'Select Unpacked Extension Folder' });
});
ipcMain.handle('load-extension', async (e, { extPath } = {}) => {
  if (!extPath) {
    const ctx = getCtx(e.sender);
    const res = await dialog.showOpenDialog(ctx?.mainWindow, { properties:['openDirectory'], title:'Select Unpacked Extension Folder' });
    if (res.canceled || !res.filePaths[0]) return { success: false, error: 'cancelled' };
    extPath = res.filePaths[0];
  }
  try {
    const loaded = await extensionsOf(session.defaultSession).loadExtension(extPath, { allowFileAccess: true });
    const extInfo = { id: loaded.id, name: loaded.name, version: loaded.version||'?', path: extPath, enabled: true };
    if (!savedExts.find(x=>x.path===extPath)) { savedExts.push({path:extPath}); writeJ(EXT_FILE,savedExts); }
    if (!loadedExts.find(x=>x.id===loaded.id)) loadedExts.push(extInfo);
    broadcast('extensions-updated', loadedExts);
    return { success: true, ext: extInfo };
  } catch (err) { return { success: false, error: err.message }; }
});
ipcMain.on('remove-extension', async (e, { extId, extPath }) => {
  try { await extensionsOf(session.defaultSession).removeExtension(extId); } catch {}
  loadedExts = loadedExts.filter(x=>x.id!==extId);
  savedExts  = savedExts.filter(x=>x.path!==extPath);
  writeJ(EXT_FILE, savedExts);
  broadcast('extensions-updated', loadedExts);
});

// ══════════════════════════════════════════════════════════════════════════════
// PASSWORD MANAGER — encrypted vault (see password-vault.js for the crypto)
// Secrets stay in this process; pages only ever receive credentials for their
// own origin, one entry at a time, after the user picks it.
// ══════════════════════════════════════════════════════════════════════════════
const { PasswordVault, generatePassword, normalizeOrigin, originsMatch } = require('./password-vault');
const vault = new PasswordVault(path.join(DATA_DIR, 'passwords.nova'), { safeStorage });
const PM_SETTINGS_FILE = path.join(DATA_DIR, 'password-settings.json');
let pmSettings = { offerSave: true, autoFill: false, autoLockMin: 15, neverSave: [], ...readJ(PM_SETTINGS_FILE, {}) };
const pmPending = new Map(); // offerId → { origin, username, password, updateId, expires }
let _pmLockTimer = null, _pmOfferSeq = 0;

const pmStatus = () => ({ ...vault.status(), settings: { offerSave: pmSettings.offerSave, autoFill: pmSettings.autoFill, autoLockMin: pmSettings.autoLockMin } });
function pmBroadcast() { broadcast('pm-state', pmStatus()); }
function pmLock() {
  clearTimeout(_pmLockTimer); _pmLockTimer = null;
  if (vault.isUnlocked()) { vault.lock(); pmBroadcast(); }
}
// Auto-lock after N idle minutes (any vault use resets the timer)
function pmTouch() {
  clearTimeout(_pmLockTimer); _pmLockTimer = null;
  if (vault.isUnlocked() && pmSettings.autoLockMin > 0) _pmLockTimer = setTimeout(pmLock, pmSettings.autoLockMin * 60000);
}
// Which tab (BrowserView) sent this IPC, and is it the top-level page?
function pmViewFor(e) {
  let found = null;
  windowContexts.forEach(ctx => ctx.views.forEach((v, tabId) => { if (v.webContents === e.sender) found = { ctx, tabId }; }));
  if (!found) return null;
  if (e.senderFrame && e.sender.mainFrame && e.senderFrame !== e.sender.mainFrame) return null; // no iframes
  return found;
}
// Origin of the page as Nova sees it — never trust an origin sent by the page
function pmPageOrigin(e) {
  try {
    const u = new URL(e.sender.getURL());
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && local)) return u.origin.toLowerCase();
  } catch {}
  return null; // plain-HTTP and other schemes never get passwords
}
// UI-only handlers: the sender must be a Nova window, never a web page
const pmUi = (channel, fn) => ipcMain.handle(channel, async (e, arg) => {
  if (!getCtx(e.sender)) return { ok: false, error: 'Not allowed' };
  try { const r = await fn(arg || {}, e); pmTouch(); return r; }
  catch (err) { return { ok: false, error: err.message }; }
});

// ── Called from web pages (preload-page.js) ──────────────────────────────────
ipcMain.handle('pm-query', (e) => {
  const v = pmViewFor(e), origin = pmPageOrigin(e);
  if (!v || !origin || !vault.exists()) return { available: false };
  if (!vault.isUnlocked()) return { available: true, locked: true, accounts: [] };
  pmTouch();
  return { available: true, locked: false, autoFill: pmSettings.autoFill,
           accounts: vault.findForOrigin(origin).map(m => ({ id: m.id, username: m.username })) };
});
ipcMain.handle('pm-fill', (e, { id } = {}) => {
  const v = pmViewFor(e), origin = pmPageOrigin(e);
  if (!v || !origin || !vault.isUnlocked()) return null;
  const entry = vault.get(id);
  if (!entry || !originsMatch(entry.origin, origin)) return null; // only this site's own credentials
  pmTouch();
  return { username: entry.username, password: entry.password };
});
ipcMain.on('pm-request-unlock', (e) => {
  const v = pmViewFor(e); if (!v || v.ctx.mainWindow.isDestroyed()) return;
  v.ctx.mainWindow.webContents.send('pm-unlock-request', {});
});
ipcMain.on('pm-capture', (e, { username, password } = {}) => {
  const v = pmViewFor(e), origin = pmPageOrigin(e);
  if (!v || !origin || !pmSettings.offerSave || typeof password !== 'string' || !password || password.length > 512) return;
  if (pmSettings.neverSave.includes(origin)) return;
  username = typeof username === 'string' ? username.slice(0, 256) : '';
  let updateId = null;
  if (vault.isUnlocked()) {
    for (const m of vault.findForOrigin(origin)) {
      if (m.username !== username) continue;
      if (vault.get(m.id).password === password) return; // already saved
      updateId = m.id;
    }
  }
  for (const [k, p] of pmPending) if (p.origin === origin && p.username === username && p.password === password) return; // duplicate
  const id = 'pmo_' + (++_pmOfferSeq);
  pmPending.set(id, { origin, username, password, updateId, expires: Date.now() + 5 * 60000 });
  setTimeout(() => pmPending.delete(id), 5 * 60000);
  if (!v.ctx.mainWindow.isDestroyed())
    v.ctx.mainWindow.webContents.send('pm-offer-save', { id, origin, username, update: !!updateId, tabId: v.tabId });
});

// ── Called from the Nova UI ──────────────────────────────────────────────────
pmUi('pm-status', () => pmStatus());
pmUi('pm-setup', async ({ master }) => { await vault.create(master); pmBroadcast(); return { ok: true }; });
pmUi('pm-unlock', async ({ master }) => {
  const r = await vault.unlock(master);
  if (r.ok) pmBroadcast();
  return r;
});
pmUi('pm-lock', () => { pmLock(); return { ok: true }; });
pmUi('pm-list', () => ({ ok: true, items: vault.list() }));
pmUi('pm-reveal', ({ id }) => {
  const entry = vault.get(id); if (!entry) return { ok: false, error: 'Not found' };
  return { ok: true, password: entry.password, notes: entry.notes };
});
pmUi('pm-add', (d) => { const id = vault.add(d); pmBroadcast(); return { ok: true, id }; });
pmUi('pm-update', ({ id, ...patch }) => { vault.update(id, patch); pmBroadcast(); return { ok: true }; });
pmUi('pm-delete', ({ id }) => { vault.remove(id); pmBroadcast(); return { ok: true }; });
pmUi('pm-change-master', async ({ current, next }) => { await vault.changeMaster(current, next); return { ok: true }; });
pmUi('pm-generate', (opts) => ({ ok: true, password: generatePassword(opts) }));
pmUi('pm-reset', () => { pmLock(); vault.destroy(); pmPending.clear(); pmBroadcast(); return { ok: true }; });
pmUi('pm-settings', (s) => {
  if (typeof s.offerSave === 'boolean') pmSettings.offerSave = s.offerSave;
  if (typeof s.autoFill === 'boolean') pmSettings.autoFill = s.autoFill;
  if (Number.isFinite(s.autoLockMin)) pmSettings.autoLockMin = Math.max(0, Math.min(1440, s.autoLockMin | 0));
  writeJ(PM_SETTINGS_FILE, pmSettings);
  pmTouch();
  return { ok: true, settings: pmStatus().settings };
});
pmUi('pm-offer-respond', ({ id, action }) => {
  const p = pmPending.get(id);
  if (!p) return { ok: false, error: 'This save request expired.' };
  if (action === 'never') {
    if (!pmSettings.neverSave.includes(p.origin)) { pmSettings.neverSave.push(p.origin); writeJ(PM_SETTINGS_FILE, pmSettings); }
    pmPending.delete(id); return { ok: true };
  }
  if (action !== 'save') { pmPending.delete(id); return { ok: true }; }
  if (!vault.isUnlocked()) return { ok: false, error: 'locked' };
  // Re-check for an existing entry now that the vault is unlocked
  const existing = vault.findForOrigin(p.origin).find(m => m.username === p.username);
  if (existing) vault.update(existing.id, { password: p.password });
  else vault.add({ origin: p.origin, username: p.username, password: p.password });
  pmPending.delete(id);
  pmBroadcast();
  return { ok: true, updated: !!existing };
});
pmUi('pm-never-list', () => ({ ok: true, origins: [...pmSettings.neverSave] }));
pmUi('pm-never-remove', ({ origin }) => {
  pmSettings.neverSave = pmSettings.neverSave.filter(o => o !== origin); writeJ(PM_SETTINGS_FILE, pmSettings);
  return { ok: true };
});

// Breach check via Have I Been Pwned "range" API (k-anonymity): only the first
// 5 hex characters of the password's SHA-1 leave the machine, never the password.
function hibpCount(password) {
  const sha1 = require('crypto').createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  const prefix = sha1.slice(0, 5), suffix = sha1.slice(5);
  return new Promise((resolve, reject) => {
    const req = net.request({ url: `https://api.pwnedpasswords.com/range/${prefix}`, method: 'GET' });
    req.setHeader('Add-Padding', 'true'); // hide the real response size
    let body = '';
    const timer = setTimeout(() => { req.abort(); reject(new Error('timeout')); }, 15000);
    req.on('response', res => {
      res.on('data', c => { body += c.toString(); });
      res.on('end', () => {
        clearTimeout(timer);
        if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
        const line = body.split(/\r?\n/).find(l => l.startsWith(suffix + ':'));
        resolve(line ? parseInt(line.split(':')[1], 10) || 0 : 0);
      });
    });
    req.on('error', err => { clearTimeout(timer); reject(err); });
    req.end();
  });
}
pmUi('pm-breach-check', async () => {
  const results = [];
  for (const m of vault.list()) {
    try { results.push({ id: m.id, count: await hibpCount(vault.get(m.id).password) }); }
    catch (err) { results.push({ id: m.id, error: err.message }); }
  }
  return { ok: true, results };
});

// ── App lifecycle ─────────────────────────────────────────────────────────────
app.whenReady().then(async () => {
  legacyPreferences = await readLegacyPreferences();
  try {
    uiServer = await startUIServer(__dirname, Number(process.env.NOVA_UI_PORT ?? 47531));
  } catch (error) {
    dialog.showErrorBox('Nova could not start', 'The local interface port is unavailable. Close the application using port 47531 and try again.');
    app.exit(1); return;
  }
  // Lock the password vault when the computer locks or sleeps
  try {
    const { powerMonitor } = require('electron');
    powerMonitor.on('lock-screen', pmLock);
    powerMonitor.on('suspend', pmLock);
  } catch {}
  // Register nova:// as a privileged protocol (enables WebAuthn as a secure context)
  try {
    const { protocol } = require('electron');
    protocol.handle('nova', request => {
      const url = decodeURIComponent(request.url.replace('nova://', '').split(/[?#]/)[0]).replace(/\/+$/, '');
      const filePath = path.resolve(UI_DIR, url === 'newtab' || url === '' ? 'index.html' : url);
      // Never serve files outside the UI folder (nova://../../secret)
      if (filePath !== UI_DIR && !filePath.startsWith(UI_DIR + path.sep)) return new Response(null, { status: 403 });
      return net.fetch(pathToFileURL(filePath).toString());
    });
  } catch(e) { /* already registered */ }

  // Native adblocker: ensure state is loaded and start periodic list refresh
  try {
    if (!adblockManager.ready) adblockManager.init();
    adblockManager.startAutoRefresh();
  } catch (e) { console.warn('[Nova Shield] startup failed:', e && e.message); }

  // Tracker/ad blocking, HTTPS-only, GPC, UA and header rules for the default session
  // (also installs the downloads handler and the dev-mode network log)
  installSessionHooks(session.defaultSession);

  await loadSavedExtensions();

  createWindow(false);
  starting = false;
  startMcp();
});
app.on('before-quit', () => { try { pmLock(); } catch {} try { mcp?.close(); } catch {} try { adblockManager.dispose(); } catch {} });
// GPU process reset (common on Windows after sleep / long minimize): pages can stay
// blank until repainted, so re-layout and invalidate every window's pages.
app.on('child-process-gone', (_e, details) => {
  if (details.type !== 'GPU') return;
  console.warn('[Nova] GPU process gone:', details.reason, '— repainting pages');
  setTimeout(() => windowContexts.forEach(ctx => refreshViews(ctx)), 500);
});
app.on('will-quit', () => uiServer?.close());
app.on('window-all-closed', () => { if (!starting && process.platform !== 'darwin') app.quit(); });
app.on('activate',          () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(false); });
