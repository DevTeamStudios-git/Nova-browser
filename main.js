// ── Pre-app setup ─────────────────────────────────────────────────────────────
// Must be before app import calls
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = '1';

const { app, BrowserWindow, ipcMain, session, BrowserView, Menu, shell, dialog, net, safeStorage, protocol: _protocol } = require('electron');
const APP_VERSION = (() => { try { return require('./package.json').version; } catch(e) { return '1.1.0'; } })();
const path  = require('path');
const fs    = require('fs');
const { requestAI } = require('./ai-request');
const { startUIServer } = require('./ui-server');
const { pathToFileURL } = require('url');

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
app.commandLine.appendSwitch('disable-features', 'IsolateOrigins');
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
app.commandLine.appendSwitch('no-sandbox');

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
app.commandLine.appendSwitch('ignore-certificate-errors');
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
let blockedCount = 0;

// ── Tracker blocking ──────────────────────────────────────────────────────────
const TRACKERS = [
  'doubleclick.net','googleadservices.com','googlesyndication.com',
  'google-analytics.com','googletagmanager.com','googletagservices.com',
  'adnxs.com','adsrvr.org','rubiconproject.com','pubmatic.com',
  'openx.net','criteo.com','scorecardresearch.com','comscore.com',
  'quantserve.com','taboola.com','outbrain.com','hotjar.com',
  'mouseflow.com','fullstory.com','mixpanel.com','segment.io',
  'amplitude.com','facebook.net','connect.facebook.net',
  'ads.twitter.com','analytics.tiktok.com','px.ads.linkedin.com',
  'adform.net','moatads.com','statcounter.com',
];
// Domains that should NEVER be blocked (media CDNs, auth endpoints)
const WHITELIST = new Set([
  // YouTube + Google CDN (never block)
  'youtube.com','youtu.be','ytimg.com','googlevideo.com','yt3.ggpht.com',
  'i.ytimg.com','s.ytimg.com','yt3.googleusercontent.com',
  'youtube-nocookie.com','youtubei.googleapis.com',
  // Google auth + Firebase
  'accounts.google.com','oauth2.googleapis.com','apis.google.com',
  'firebase.google.com','firebaseapp.com','firestore.googleapis.com',
  'identitytoolkit.googleapis.com','securetoken.googleapis.com',
  'firebase.googleapis.com','fcm.googleapis.com',
  // Microsoft OAuth
  'login.microsoftonline.com','login.live.com','microsoftonline.com',
  'microsoft.com','live.com','outlook.com','office.com',
  // Puter.js — requires cookies and scripts to function (free AI)
  'puter.com','js.puter.com','api.puter.com','cdn.puter.com',
  // CDN
  'cdn.jsdelivr.net','cdnjs.cloudflare.com','unpkg.com',
  'fonts.googleapis.com','fonts.gstatic.com',
  // Dev tools + Nova
  'github.com','githubusercontent.com','ghcr.io',
  'cloudflare.com','cloudflareinsights.com',
  // AI providers
  'api.groq.com','api.anthropic.com','api.openai.com',
  'generativelanguage.googleapis.com','openrouter.ai','api.together.xyz',
  // Utilities
  'ipapi.co','ip-api.com','ipify.org','wttr.in',
  'hacker-news.firebaseio.com',
]);
const isBlocked = url => {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '');
    // Never block whitelisted domains
    if (WHITELIST.has(h)) return false;
    for (const w of WHITELIST) { if (h.endsWith('.' + w)) return false; }
    return TRACKERS.some(t => h === t || h.endsWith('.' + t));
  } catch { return false; }
};

// Report the engine actually rendering the page so sites select supported features.
const CHROME_UA = app.userAgentFallback
  .replace(/\sElectron\/\S+/g, '')
  .replace(/\snova-browser\/\S+/gi, '');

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
    if (isBlocked(url)) { blockedCount++; broadcast('blocked-count', blockedCount); return cb({ cancel: true }); }
    // "Show images" off: block page images (never the Nova UI's own images)
    if (_blockImages && details.resourceType === 'image' && !windowContexts.has(details.webContentsId))
      return cb({ cancel: true });
    cb({});
  });

  ses.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, (details, cb) => {
    const h = { ...details.requestHeaders };
    // Strip Electron from the UA (keeps per-tab overrides such as device emulation)
    h['User-Agent'] = h['User-Agent'] ? h['User-Agent'].replace(/\s*Electron\/[\d.]+/g, '') : CHROME_UA;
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
    const info = { id, filename: path.basename(savePath), url: item.getURL(), path: savePath, size: item.getTotalBytes(), received: 0, state: 'progressing' };
    dlMap.set(id, info);
    broadcast('download-started', info);
    item.on('updated', () => {
      info.received = item.getReceivedBytes();
      info.size = item.getTotalBytes() || info.size;
      const percent = info.size ? (info.received / info.size) * 100 : 0;
      broadcast('download-progress', { id, received: info.received, size: info.size, filename: info.filename, percent });
    });
    item.on('done', (e, state) => {
      info.state = state; info.received = item.getReceivedBytes();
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
    backgroundColor: isPrivate ? '#0e0b1a' : '#13131a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false,
      webviewTag: true,  webSecurity: true,  sandbox: false,
      session: privSes,
    },
  };
  if (pos) { winOpts.x = pos.x; winOpts.y = pos.y; }

  const win = new BrowserWindow(winOpts);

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
      initialUrl,
    });
  });
  win.webContents.on('console-message', (_e, _l, m) => console.log(`[UI:${ctxId}]`, m));
  win.on('resize', () => {
    if (ctx._popupOpen) {
      setPopupVisible(ctx, false);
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
  win.on('closed',     () => { windowContexts.delete(wcId); });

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
function getContentBounds(ctx, side = 'full') {
  const [w, h] = ctx.mainWindow.getContentSize();
  const fullscreen = ctx.mainWindow.isFullScreen();
  const top = fullscreen ? 0 : (ctx.chromeHeight ?? 88) + (ctx.viewExtraTop || 0) + (ctx.panelExtraTop || 0);
  const y = Math.min(h, Math.max(0, Math.ceil(top)));
  const x = fullscreen ? 0 : Math.min(w, Math.max(0, ctx.verticalTabWidth || 0));
  const width = Math.max(0, w - x - (fullscreen ? 0 : ctx.sidebarWidth || 0));
  const height = Math.max(0, h - y - (fullscreen ? 0 : ctx.statusBarHeight ?? 22));
  if (ctx.splitActive && side !== 'full') {
    const gap = Math.min(4, width);
    const leftWidth = Math.floor((width - gap) * (ctx.splitRatio ?? 0.5));
    if (side === 'left') return { x, y, width: leftWidth, height };
    return { x: x + leftWidth + gap, y, width: width - gap - leftWidth, height };
  }
  return { x, y, width, height };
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
  // Pages are detached while an overlay/dialog/toolbar popup is showing
  if (ctx._overlayOpen || ctx._popupOpen) return;
  if (!ctx.activeViewId) return;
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
  if (ctx.mainWindow.isDestroyed()) return;
  ctx.mainWindow.webContents.send('nav-state', {
    tabId,
    canGoBack:    view.webContents.canGoBack(),
    canGoForward: view.webContents.canGoForward(),
    isLoading:    view.webContents.isLoading(),
    url:          view._errorUrl || view.webContents.getURL(),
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
  const view = new BrowserView({
    webPreferences: {
      preload: path.join(__dirname, 'preload-page.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      sandbox: true,
      session: ses,
      javascript: _jsEnabled,
    },
  });
  const initialZoom = zoom > 0 && zoom <= 3 ? zoom : zoom / 100;
  // Match Chromium's default page canvas instead of revealing Nova's placeholder.
  view.setBackgroundColor('#ffffff');
  view.webContents.setZoomFactor(Number.isFinite(initialZoom) && initialZoom > 0 ? Math.max(0.3, Math.min(initialZoom, 3)) : 1);
  view.webContents.setUserAgent(CHROME_UA);
  // YouTube checks session-level UA too
  ses.setUserAgent(CHROME_UA);
  // All bounds are managed by repositionView, including split panes and overlays.
  view.setAutoResize({ width: false, height: false });
  // Chrome-style "paint holding": the new page stays parked (the user keeps seeing
  // what was there — e.g. the New Tab page) until it has content, instead of an
  // empty placeholder while it loads.
  // Only when leaving the New Tab page (renderer asks via holdPaint); split panes,
  // restored tabs and tabs opened from links show immediately.
  view._awaitingPaint = !!holdPaint;
  view.setBounds(view._awaitingPaint ? parkedBounds(ctx, 'full') : getContentBounds(ctx));
  const reveal = () => {
    if (!view._awaitingPaint || view.webContents.isDestroyed()) return;
    // Navigation that produced no page (e.g. a link that only starts a download)
    if (!view.webContents.getURL()) {
      clearTimeout(view._revealTimer);
      if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('keyboard-shortcut', { action: 'go-newtab', tabId });
      return;
    }
    view._awaitingPaint = false;
    clearTimeout(view._revealTimer);
    if (ctx.activeViewId === tabId || ctx.splitSecondaryId === tabId) repositionView(ctx);
    if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('tab-revealed', { tabId });
  };
  view._reveal = reveal;
  if (view._awaitingPaint) view._revealTimer = setTimeout(reveal, 15000); // never hold forever
  view.webContents.on('dom-ready', () => setTimeout(reveal, 60));         // first document is ready to paint
  view.webContents.on('did-navigate', () => {                             // committed: reveal soon even if dom-ready is slow
    clearTimeout(view._revealTimer); view._revealTimer = setTimeout(reveal, 700);
  });
  view.webContents.on('did-stop-loading', reveal);
  // No setAutoResize: bounds are always set explicitly (repositionView). Auto-resize
  // scaled the page down to nothing when the window was minimized.

  // Renderer killed (crash, out of memory, Windows reclaiming memory while minimized):
  // without this the tab stayed a blank placeholder until the user reloaded by hand.
  view.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit') return;
    console.warn(`[Nova] Tab ${tabId} renderer gone: ${details.reason} (${details.exitCode})`);
    const now = Date.now();
    view._crashTimes = (view._crashTimes || []).filter(t => now - t < 60000);
    view._crashTimes.push(now);
    if (view._crashTimes.length > 3) return; // crash loop — leave it for the user to reload
    if (ctx.activeViewId === tabId || ctx.splitSecondaryId === tabId) {
      setTimeout(() => { if (!view.webContents.isDestroyed()) view.webContents.reload(); }, 300);
    } else {
      view._needsReload = true; // reload when the user switches back to it
    }
  });

  const send = (ch, d) => { if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send(ch, d); };

  view.webContents.on('did-navigate', (e, u) => {
    // Our own error page is a data: URL — keep showing the URL that failed, and keep it out of history
    if (u && u.startsWith('data:') && view._errorUrl) {
      send('tab-navigated', { tabId, url: view._errorUrl, title: 'Page unavailable' });
      sendNavState(ctx, tabId, view);
      return;
    }
    view._errorUrl = null;
    const title = view.webContents.getTitle();
    send('tab-navigated', { tabId, url: u, title });
    sendNavState(ctx, tabId, view);
    if (!tabIsPrivate && u && !/^(about|chrome|devtools|data|blob):/i.test(u))
      pushHistory(u, title, null, tabIsPrivate);
  });
  view.webContents.on('did-navigate-in-page', (e, u, isMainFrame) => {
    if (!isMainFrame) return;
    send('tab-navigated', { tabId, url: u, title: view.webContents.getTitle() });
    sendNavState(ctx, tabId, view);
  });
  view.webContents.on('page-title-updated', (e, t) => {
    if (view._errorUrl) return;
    send('tab-title-updated', { tabId, title: t });
    if (!tabIsPrivate) { const h = history.find(x => x.url === view.webContents.getURL()); if (h) { h.title = t; writeJ(HIST_FILE, history); } }
  });
  view.webContents.on('page-favicon-updated', (e, favs) => {
    if (!favs[0]) return;
    send('tab-favicon-updated', { tabId, favicon: favs[0] });
    if (!tabIsPrivate) { const h = history.find(x => x.url === view.webContents.getURL()); if (h) { h.favicon = favs[0]; writeJ(HIST_FILE, history); } }
  });
  view.webContents.on('did-start-loading',   ()    => send('tab-loading', { tabId, loading: true  }));
  view.webContents.on('did-stop-loading',    ()    => { send('tab-loading', { tabId, loading: false }); sendNavState(ctx, tabId, view); });
  view.webContents.on('did-fail-load', (e, code, desc, failUrl, isMainFrame) => {
    if (!isMainFrame) return; // A failed embed must not replace its parent page.
    // -3 = ERR_ABORTED (user nav/redirect), 0 = no error — ignore both
    if (code === -3 || code === 0) return;
    // Don't inject on internal protocols
    if (!failUrl || !/^https?:\/\//i.test(failUrl)) return;
    const errorPage = generateErrorPage(code, desc, failUrl);
    view._errorUrl = failUrl;
    view.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(errorPage)).catch(() => {});
    send('tab-navigated', { tabId, url: failUrl, title: 'Page unavailable' });
    send('tab-loading', { tabId, loading: false });
    // Dead VPN proxy: switch proxy (or go direct) and retry this tab automatically
    if (PROXY_ERROR_CODES.has(code) && vpnState.get(ctx.id)?.active) {
      (ctx._vpnFailedTabs ||= new Set()).add(tabId);
      vpnCheckOrFailover(ctx, vpnState.get(ctx.id));
    }
  });
  view.webContents.on('found-in-page', (e, r) => {
    send('find-result', { tabId, active: r.activeMatchOrdinal, total: r.matches });
  });
  view.webContents.on('audio-state-changed', () => {
    send('tab-audio', { tabId, audible: view.webContents.isCurrentlyAudible(), muted: view.webContents.isAudioMuted() });
  });

  // Context menu
  view.webContents.on('context-menu', (e, p) => {
    const { clipboard } = require('electron');
    const items = [];
    if (p.canGoBack)    items.push({ label: 'Back',    click: () => view.webContents.goBack()    });
    if (p.canGoForward) items.push({ label: 'Forward', click: () => view.webContents.goForward() });
    items.push({ label: 'Refresh', accelerator: 'CmdOrCtrl+R', click: () => view.webContents.reload() });
    if (p.canGoBack || p.canGoForward) items.push({ type: 'separator' });
    if (p.linkURL) {
      items.push({ label: 'Open Link in New Tab',     click: () => send('open-url-new-tab', { url: p.linkURL }) });
      items.push({ label: 'Open Link in Private Tab', click: () => send('open-url-private-tab', { url: p.linkURL }) });
      items.push({ label: 'Copy Link Address',        click: () => clipboard.writeText(p.linkURL) });
      items.push({ type: 'separator' });
    }
    if (p.selectionText) {
      items.push({ label: `Search for "${p.selectionText.slice(0,30)}"`,
        click: () => send('open-url-new-tab', { url: `https://www.google.com/search?q=${encodeURIComponent(p.selectionText)}` }) });
      items.push({ label: 'Copy', role: 'copy' });
      items.push({ type: 'separator' });
    }
    if (p.isEditable) {
      items.push({ label: 'Cut', role: 'cut' }, { label: 'Copy', role: 'copy' }, { label: 'Paste', role: 'paste' });
      items.push({ type: 'separator' });
    }
    if (p.srcURL && p.mediaType === 'image') {
      items.push({ label: 'Open Image in New Tab', click: () => send('open-url-new-tab', { url: p.srcURL }) });
      items.push({ label: 'Copy Image URL',        click: () => clipboard.writeText(p.srcURL) });
      items.push({ type: 'separator' });
    }
    items.push({ label: 'Save As…',      click: () => view.webContents.downloadURL(view.webContents.getURL()) });
    items.push({ label: 'Print…',        click: () => view.webContents.print() });
    items.push({ label: 'Screenshot',    click: () => takeScreenshot(ctx, tabId) });
    items.push({ label: 'Reader Mode',   click: () => send('keyboard-shortcut', { action: 'reader-mode', tabId }) });
    items.push({ type: 'separator' });
    items.push({ label: 'View Page Source', click: () => send('open-url-new-tab', { url: 'view-source:' + view.webContents.getURL() }) });
    items.push({ label: 'Inspect Element',  click: () => view.webContents.inspectElement(p.x, p.y) });
    Menu.buildFromTemplate(items).popup({ window: ctx.mainWindow });
  });

  // Keyboard shortcuts from BrowserView
  view.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    const key  = input.key;
    const ks   = (action, extra={}) => { e.preventDefault(); send('keyboard-shortcut', { action, tabId, ...extra }); };

    if (ctrl && key === 't')                  ks('new-tab');
    if (ctrl && input.shift && key === 'N')   ks('new-private-tab');
    if (ctrl && key === 'n' && !input.shift)  ks('new-window');
    if (ctrl && key === 'w')                  ks('close-tab');
    if (ctrl && key === 'l')                  ks('focus-omnibar');
    if (ctrl && key === 'f')                  ks('find');
    if (ctrl && key === 'd')                  ks('bookmark', { url: view.webContents.getURL(), title: view.webContents.getTitle() });
    if (ctrl && key === 'h')                  ks('history');
    if (ctrl && key === 'j')                  ks('downloads');
    if (ctrl && key === 'm')                  ks('mute-tab');
    if (ctrl && key === 'p')                  ks('pin-tab');
    if (ctrl && key === 'u')                  ks('reader-mode');
    // Escape must still reach the page (close modals, exit video fullscreen) — notify only
    if (key === 'Escape')                     send('keyboard-shortcut', { action: 'escape', tabId });
    if (key === 'F12')                        view.webContents.toggleDevTools();
    if (key === 'F5' || (ctrl && key === 'r')) { e.preventDefault(); view.webContents.reload(); }
    if (ctrl && input.shift && key === 'R')   { e.preventDefault(); view.webContents.reloadIgnoringCache(); }

    if (ctrl && (key === '=' || key === '+')) { e.preventDefault(); const z=Math.min(view.webContents.getZoomFactor()+0.1,3); view.webContents.setZoomFactor(z); send('zoom-changed',{tabId,zoom:Math.round(z*100)}); }
    if (ctrl && key === '-')                  { e.preventDefault(); const z=Math.max(view.webContents.getZoomFactor()-0.1,0.3); view.webContents.setZoomFactor(z); send('zoom-changed',{tabId,zoom:Math.round(z*100)}); }
    if (ctrl && key === '0')                  { e.preventDefault(); view.webContents.setZoomFactor(1); send('zoom-changed',{tabId,zoom:100}); }
    if (ctrl && key>='1'&&key<='9')           ks('switch-tab', { index: parseInt(key)-1 });
    if (ctrl && key==='Tab'&&!input.shift)    ks('next-tab');
    if (ctrl && input.shift && key==='Tab')   ks('prev-tab');
    if (input.alt && key==='ArrowLeft'  && view.webContents.canGoBack())    { e.preventDefault(); view.webContents.goBack();    }
    if (input.alt && key==='ArrowRight' && view.webContents.canGoForward()) { e.preventDefault(); view.webContents.goForward(); }
  });

  // Handle about:blank and similar
  const loadUrl = (u) => {
    if (!u || u === 'nova://newtab') return;
    // Block the dev secret URL — never navigate to it, just ignore
    if (u.toLowerCase().includes('nova-d.access')) return;
    if (u === 'about:blank' || u.startsWith('about:')) {
      view.webContents.loadURL(u).catch(() => {});
    } else if (u.startsWith('view-source:')) {
      view.webContents.loadURL(u).catch(() => {});
    } else if (/^https?:\/\//i.test(u) || /^ftp:\/\//i.test(u)) {
      view.webContents.loadURL(u).catch(() => {});
    } else {
      view.webContents.loadURL(u).catch(() => {});
    }
  };
  // ── Allow YouTube age gates and auth to navigate freely ─────────────────
  view.webContents.on('will-navigate', (event, navUrl) => {
    // Never block YouTube navigations (age gates, sign-in flows, etc.)
    // All blocking happens at the webRequest level via isBlocked()
  });

  // alert/confirm/prompt use Chromium's native dialogs (pages are context-isolated)

  // ── beforeunload / will-prevent-unload ───────────────────────────────────
  // The decision must be made synchronously: calling event.preventDefault()
  // ALLOWS the unload; doing nothing keeps the user on the page.
  view.webContents.on('will-prevent-unload', (event) => {
    if (ctx.mainWindow.isDestroyed()) { event.preventDefault(); return; }
    let host = '';
    try { host = new URL(view.webContents.getURL()).hostname; } catch {}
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
  view.webContents.setWindowOpenHandler(({ url, disposition }) => {
    if (disposition === 'new-tab' || disposition === 'foreground-tab') {
      send('open-url-new-tab', { url });
    } else if (disposition === 'background-tab') {
      send('open-url-new-tab', { url });
    } else {
      // popup — open as a new tab in Nova
      send('open-url-new-tab', { url });
    }
    return { action: 'deny' }; // always deny native popup, handle in renderer
  });

  // ── Permission request + check handlers ─────────────────────────────────────
  // setPermissionRequestHandler: called when site requests a permission
  // setPermissionCheckHandler:   called when site checks if permission is granted
  // Both are needed for YouTube autoplay, WebAuthn/passkeys, etc.
  const permSes = ses;

  // Grant ALL permissions — Nova is a full browser, sites manage their own UI
  permSes.setPermissionRequestHandler((wc, permission, callback) => callback(true));
  permSes.setPermissionCheckHandler(() => true);
  // Device permissions (WebBluetooth, WebUSB, WebHID)
  if (permSes.setDevicePermissionHandler) permSes.setDevicePermissionHandler(() => true);

  // ── Certificate error ─────────────────────────────────────────────────────
  view.webContents.on('certificate-error', (event, url, error, certificate, callback) => {
    event.preventDefault();
    // For non-critical errors (expired certs, mismatched names), allow through
    // YouTube and many CDNs use wildcard/intermediate certs that Electron rejects
    const nonCritical = [
      'net::ERR_CERT_DATE_INVALID',
      'net::ERR_CERT_COMMON_NAME_INVALID',
      'net::ERR_CERT_AUTHORITY_INVALID',
      'net::ERR_CERT_WEAK_SIGNATURE_ALGORITHM',
    ];
    if (nonCritical.includes(error)) {
      callback(true); // allow — same as ignore-certificate-errors flag
    } else {
      send('certificate-error', { url, error, tabId });
      callback(true); // allow and notify renderer
    }
  });

  // ── Media playback state ──────────────────────────────────────────────────
  view.webContents.on('media-started-playing', () => {
    send('tab-audio', { tabId, audible: true,  muted: view.webContents.isAudioMuted() });
  });
  view.webContents.on('media-paused', () => {
    send('tab-audio', { tabId, audible: false, muted: view.webContents.isAudioMuted() });
  });

  // ── Cursor change (for status bar) ────────────────────────────────────────
  view.webContents.on('cursor-changed', (event, type, image) => {
    if (type === 'pointer') send('cursor-changed', { cursor: 'pointer', tabId });
    else if (type === 'default') send('cursor-changed', { cursor: 'default', tabId });
  });

  // ── Reader mode availability ──────────────────────────────────────────────
  view.webContents.on('did-stop-loading', () => {
    // Check if the page has readable content (article-like)
    view.webContents.executeJavaScript(`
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
  ctx.views.forEach(v => ctx.mainWindow.removeBrowserView(v));
  ctx.activeViewId = id && ctx.views.has(id) ? id : null;
  // While a dialog or toolbar popup is open the pages stay detached (re-attached on close)
  if (ctx._overlayOpen || ctx._popupOpen) return;
  if (id && ctx.views.has(id)) {
    ctx.mainWindow.addBrowserView(ctx.views.get(id));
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
    ctx.mainWindow.addBrowserView(sv);
    placeView(ctx, sv, 'right');
  }
}
function destroyView(ctx, id) {
  const v = ctx.views.get(id);
  if (!v) return;
  ctx.views.delete(id);
  if (ctx.activeViewId === id) ctx.activeViewId = null;
  try { if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.removeBrowserView(v); } catch {}
  try { if (!v.webContents.isDestroyed()) v.webContents.destroy(); } catch {}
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
      const loaded = await session.defaultSession.loadExtension(ext.path, { allowFileAccess: true });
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
        <style>*{box-sizing:border-box;margin:0;padding:0}body{background:#f9f6f0;color:#1a1a1a;font-family:Georgia,serif;font-size:18px;line-height:1.8;padding:56px 20px 40px;max-width:740px;margin:0 auto}h1,h2,h3{font-family:system-ui;line-height:1.3;margin:1.4em 0 .5em}h1{font-size:2em}p{margin-bottom:1.2em}img{max-width:100%;border-radius:6px;margin:1em 0}a{color:#4f46e5}blockquote{border-left:4px solid #ccc;padding-left:1em;color:#555;font-style:italic;margin:1em 0}pre,code{background:#f0f0f0;border-radius:4px;padding:2px 6px;font-family:monospace;font-size:.85em}pre{padding:1em;overflow-x:auto}ul,ol{padding-left:1.5em;margin-bottom:1em}#__nb{position:fixed;top:0;left:0;right:0;background:#f9f6f0;border-bottom:1px solid #ddd;padding:8px 20px;font-family:system-ui;font-size:13px;display:flex;align-items:center;gap:12px;z-index:9999}#__nb strong{font-size:13px}</style>
        </head><body><div id="__nb">📖 <strong>Reader Mode</strong><span style="opacity:.4">·</span><span style="opacity:.6;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${t}</span></div>\${html}</body></html>\`);document.close();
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
    '-200': ['Certificate error', 'ERR_CERT_COMMON_NAME_INVALID'],
    '-501': ['Insecure connection blocked', 'ERR_INSECURE_RESPONSE'],
    '-111': ['The VPN / proxy tunnel could not be opened', 'ERR_TUNNEL_CONNECTION_FAILED'],
    '-120': ['The VPN / proxy server is not responding', 'ERR_SOCKS_CONNECTION_FAILED'],
    '-121': ['The VPN / proxy server could not reach this site', 'ERR_SOCKS_CONNECTION_HOST_UNREACHABLE'],
    '-130': ['The VPN / proxy server is not responding', 'ERR_PROXY_CONNECTION_FAILED'],
  };
  const [friendly, errName] = msgs[String(code)] || ['This page could not be loaded', desc || 'ERR_FAILED'];
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Page unavailable</title>
<style>*{box-sizing:border-box;margin:0;padding:0}
body{background:#13131a;color:#e2e8f0;font-family:'Segoe UI',system-ui,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}
.card{max-width:520px;width:100%;text-align:center}
.orb{width:72px;height:72px;border-radius:20px;background:linear-gradient(135deg,rgba(239,68,68,.25),rgba(239,68,68,.1));border:1px solid rgba(239,68,68,.3);display:flex;align-items:center;justify-content:center;margin:0 auto 24px}
h1{font-size:22px;font-weight:700;margin-bottom:8px;color:#f1f5f9}
.sub{font-size:14px;color:#94a3b8;margin-bottom:6px;line-height:1.6}
.host{font-size:13px;font-weight:600;color:#818cf8;margin-bottom:24px;word-break:break-all}
.err{font-size:11px;font-family:monospace;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:8px 14px;color:#64748b;margin-bottom:24px;display:inline-block}
.btns{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
button{padding:9px 20px;border-radius:9px;border:1px solid rgba(255,255,255,.12);cursor:pointer;font-size:13px;font-weight:600;font-family:inherit;transition:.15s}
.primary{background:#818cf8;color:#fff;border-color:#818cf8}.primary:hover{opacity:.88}
.secondary{background:rgba(255,255,255,.07);color:#94a3b8}.secondary:hover{background:rgba(255,255,255,.12);color:#e2e8f0}
</style></head><body><div class="card">
<div class="orb"><svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="#ef4444" stroke-width="2" stroke-linecap="round"><circle cx="16" cy="16" r="13"/><line x1="16" y1="9" x2="16" y2="17"/><circle cx="16" cy="22" r="1.2" fill="#ef4444" stroke="none"/></svg></div>
<h1>Page unavailable</h1>
<div class="sub">${escHtml(friendly)}</div>
<div class="host">${escHtml(host)}</div>
<div class="err">Error code: ${escHtml(errName)} (${escHtml(code)})</div>
<div class="btns">
  <button class="primary" onclick="window.__novaErrorBack ? window.__novaErrorBack() : history.back()">← Go Back</button>
  <button class="secondary" onclick="location.href=${escHtml(JSON.stringify(url))}">↻ Try Again</button>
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
  if (!isNewTabURL(url) && isSafeURL(url)) createView(ctx, tabId, url, zoom);
});
ipcMain.on('tab-closed',    (e, { tabId }) => {
  const ctx=getCtx(e.sender); if(!ctx) return;
  destroyView(ctx,tabId); ctx.privateTabIds.delete(tabId);
});
ipcMain.on('tab-selected',  (e, { tabId, url, isPrivate }) => {
  const ctx=getCtx(e.sender); if(!ctx) return;
  notePrivate(ctx, tabId, isPrivate);
  if(isNewTabURL(url)) showView(ctx,null);
  else { if(!ctx.views.has(tabId)) createView(ctx,tabId,url); showView(ctx,tabId); }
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
    if(isSafeURL(url)) { v._errorUrl = null; v.webContents.loadURL(url).catch(()=>{}); }
    showView(ctx,tabId);
  }
});
// Going back from the error page must skip both the error page and the failed
// URL's own history entry (going back once just showed the same error again).
// With no earlier page, the tab returns to the New Tab page.
function goBackFromView(ctx, tabId, v) {
  const wc = v.webContents;
  if (!v._errorUrl) { if (wc.canGoBack()) wc.goBack(); return; }
  const nh = wc.navigationHistory;
  const failed = v._errorUrl.replace(/\/$/, '');
  let i = nh.getActiveIndex() - 1;
  while (i >= 0) {
    const u = (nh.getEntryAtIndex(i)?.url || '');
    if (u.startsWith('data:') || u.startsWith('chrome-error:') || u.replace(/\/$/, '') === failed) i--; else break;
  }
  if (i >= 0) { v._errorUrl = null; wc.goToIndex(i); }
  else if (!ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.send('keyboard-shortcut', { action: 'go-newtab', tabId });
}
ipcMain.on('go-back',      (e,{tabId}) => { const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(v) goBackFromView(ctx, tabId, v); });
// "Go Back" button on Nova's error page (sent by preload-page.js)
ipcMain.on('error-page-back', e => {
  windowContexts.forEach(ctx => ctx.views.forEach((v, tabId) => {
    if (v.webContents === e.sender && v._errorUrl) goBackFromView(ctx, tabId, v);
  }));
});
ipcMain.on('go-forward',   (e,{tabId}) => { const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(v?.webContents.canGoForward()) v.webContents.goForward(); });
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

function requestPageDialog(sender, { type, msg, defaultVal }) {
  const fallback = type === 'confirm' ? false : null;
  let ctx = null, tabId = null;
  windowContexts.forEach(c => {
    c.views.forEach((v, tid) => { if (v.webContents === sender) { ctx = c; tabId = tid; } });
  });
  if (!ctx || ctx.mainWindow.isDestroyed()) return Promise.resolve(fallback);

  let origin = '';
  try { origin = new URL(sender.getURL()).hostname; } catch {}

  const id = 'pd_' + (++_pageDialogSeq);
  return new Promise(resolve => {
    _pendingPageDialogs.set(id, { resolve, sender });
    // If the tab goes away before the user answers, release the waiting page
    sender.once('destroyed', () => {
      if (_pendingPageDialogs.has(id)) { _pendingPageDialogs.delete(id); resolve(fallback); }
    });
    ctx.mainWindow.webContents.send('page-dialog-show', { id, type, msg, defaultVal, origin, tabId });
  });
}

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

ipcMain.handle('set-site-permission', (e, { origin, permission, state }) => {
  if (!sitePerms[origin]) sitePerms[origin] = {};
  sitePerms[origin][permission] = state; // 'granted' | 'denied' | 'ask'
  saveSitePerms();
  return { ok: true };
});

ipcMain.handle('clear-site-permissions', (e, { origin }) => {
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
        st.textContent = '* { caret-color: #818cf8 !important; }'; document.head.appendChild(st);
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

// ── Dialog visibility: hide BrowserView while dialog is showing ──────────────
// BrowserView surfaces sit above HTML. Hold their last painted frame under a
// toolbar popup, without moving the page or changing its viewport and scroll.
async function setPopupVisible(ctx, visible) {
  if (!!ctx._popupOpen === visible) return;
  ctx._popupOpen = visible;
  const revision = ctx._popupRevision = (ctx._popupRevision || 0) + 1;
  const ui = ctx.mainWindow.webContents;
  if (!visible) {
    showView(ctx, ctx.activeViewId);
    ui.send('popup-frame', { revision, frames: [] });
    return;
  }
  const views = ctx.mainWindow.getBrowserViews().filter(v => !v._awaitingPaint);
  // capturePage() can hang when the window isn't painting (occluded / just restored):
  // never let it block the popup.
  const capture = view => Promise.race([view.webContents.capturePage(), new Promise(r => setTimeout(() => r(null), 400))])
    .then(img => (img && !img.isEmpty()) ? { bounds: view.getBounds(), image: img.toDataURL() } : null)
    .catch(() => null);
  const frames = (await Promise.all(views.map(capture))).filter(Boolean);
  if (ctx.mainWindow.isDestroyed() || revision !== ctx._popupRevision) return;
  if (!frames.length) {
    // No preview available: still detach the page so the popup stays visible.
    // (Closing the popup here made menus flash open and shut.)
    ctx.views.forEach(view => ctx.mainWindow.removeBrowserView(view));
    return;
  }
  ui.send('popup-frame', { revision, frames });
}
ipcMain.on('popup-visible', (e, { visible }) => {
  const ctx = getCtx(e.sender);
  if (ctx) setPopupVisible(ctx, visible === true);
});
ipcMain.on('popup-frame-ready', (e, { revision }) => {
  const ctx = getCtx(e.sender);
  if (!ctx?._popupOpen || revision !== ctx._popupRevision) return;
  // Wait for the renderer to paint the replacement before detaching native views.
  ctx.views.forEach(view => ctx.mainWindow.removeBrowserView(view));
});

// Full-page dialogs can hide the web surface directly.
ipcMain.on('overlay-show', (e, { owner = 'legacy' } = {}) => {
  const ctx = getCtx(e.sender); if(!ctx) return;
  if (!ctx._overlayOwners) ctx._overlayOwners = new Set();
  ctx._overlayOwners.add(owner);
  ctx._overlayOpen = true;
  // Detach native surfaces without changing the page viewport or scroll layout.
  ctx.views.forEach(v => {
    ctx.mainWindow.removeBrowserView(v);
  });
});
ipcMain.on('overlay-hide', (e, { owner = 'legacy' } = {}) => {
  const ctx = getCtx(e.sender); if(!ctx) return;
  ctx._overlayOwners?.delete(owner);
  ctx._overlayOpen = !!ctx._overlayOwners?.size;
  showView(ctx, ctx.activeViewId);
});

ipcMain.handle('ai-request', (e, request) => {
  if (!getCtx(e.sender)) throw new Error('AI requests are only available in the browser interface.');
  return requestAI(request, (url, options) => net.fetch(url, options));
});

// ── Dialog response from renderer ────────────────────────────────────────────
ipcMain.on('dialog-response', (e, { id, result }) => {
  const pending = _pendingPageDialogs.get(id);
  if (!pending) return;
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
ipcMain.handle('execute-script', async (e,{tabId,code})=>{ const ctx=getCtx(e.sender); const v=ctx?.views.get(tabId); if(!v) return null; try{ return await v.webContents.executeJavaScript(code); }catch(err){ return null; } });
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
    const loaded = await session.defaultSession.loadExtension(extPath, { allowFileAccess: true });
    const extInfo = { id: loaded.id, name: loaded.name, version: loaded.version||'?', path: extPath, enabled: true };
    if (!savedExts.find(x=>x.path===extPath)) { savedExts.push({path:extPath}); writeJ(EXT_FILE,savedExts); }
    if (!loadedExts.find(x=>x.id===loaded.id)) loadedExts.push(extInfo);
    broadcast('extensions-updated', loadedExts);
    return { success: true, ext: extInfo };
  } catch (err) { return { success: false, error: err.message }; }
});
ipcMain.on('remove-extension', async (e, { extId, extPath }) => {
  try { await session.defaultSession.removeExtension(extId); } catch {}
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
    protocol.registerFileProtocol('nova', (request, callback) => {
      const url = decodeURIComponent(request.url.replace('nova://', '').split(/[?#]/)[0]).replace(/\/+$/, '');
      const filePath = path.resolve(UI_DIR, url === 'newtab' || url === '' ? 'index.html' : url);
      // Never serve files outside the UI folder (nova://../../secret)
      if (filePath !== UI_DIR && !filePath.startsWith(UI_DIR + path.sep)) return callback({ error: -10 }); // ACCESS_DENIED
      callback({ path: filePath });
    });
  } catch(e) { /* already registered */ }

  // Tracker blocking, HTTPS-only, GPC, UA and header rules for the default session
  // (also installs the downloads handler and the dev-mode network log)
  installSessionHooks(session.defaultSession);

  await loadSavedExtensions();

  // Auto-load Nova Shield if the folder exists next to main.js
  const ADBLOCKER_PATH = path.join(__dirname, 'nova-adblocker');
  if (fs.existsSync(path.join(ADBLOCKER_PATH, 'manifest.json'))) {
    try {
      const loaded = await session.defaultSession.loadExtension(ADBLOCKER_PATH, { allowFileAccess: true });
      if (!loadedExts.find(x => x.id === loaded.id))
        loadedExts.push({ id: loaded.id, name: loaded.name, version: loaded.version || '?', path: ADBLOCKER_PATH, enabled: true });
      console.log('[Nova Shield] Auto-loaded:', loaded.name);
    } catch (err) { console.warn('[Nova Shield] Auto-load failed:', err.message); }
  }

  createWindow(false);
  starting = false;
});
app.on('before-quit', () => { try { pmLock(); } catch {} });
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
