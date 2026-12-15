// The MCP connector's view of Nova: tabs, pages, input and screenshots.
// Built on what main.js already has (windows, tab views, the AI cursor) and
// passed in as `nova`, so this file has no Electron window bookkeeping itself.
// Private windows and private tabs are never listed, read or controlled.
const { desktopCapturer, nativeImage } = require('electron');
const { pageCall, PAGE_WORLD } = require('./page-lib');

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(stopped());
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(stopped()); }, { once: true });
});
const stopped = () => Object.assign(new Error('Stopped by the user'), { code: 'stopped' });
const fail = msg => Object.assign(new Error(msg), { code: 'user_error' });

function createBrowser(nova) {
  let currentTab = null; // tab id string the AI last selected
  let lastWc = null;     // the page the AI last worked on ("Leave site?" while it navigates)
  const navigations = new WeakMap(); // page → how to repeat the AI's last navigation
  // Where the AI's pointer is in each page (CSS pixels from the page's top-left).
  const pointers = new WeakMap();
  const pointerOf = v => pointers.get(v.webContents) || null;

  const tabKey = (ctx, tabId) => `${ctx.id}.${tabId}`;
  const contexts = () => [...nova.windowContexts.values()].filter(c => !c.isPrivate && !c.mainWindow.isDestroyed());
  const focusedCtx = () => contexts().find(c => c.mainWindow.isFocused()) || contexts()[0] || null;

  async function listTabs() {
    const out = [];
    for (const ctx of contexts()) {
      let tabs = [];
      try { tabs = await nova.uiCommand(ctx, 'list-tabs'); } catch { continue; }
      for (const t of tabs) {
        if (t.isPrivate || nova.isPrivateTab(ctx, t.id)) continue;
        out.push({ tab_id: tabKey(ctx, t.id), title: t.title, url: t.url, active: t.active, pinned: t.pinned,
                   muted: t.muted, loading: t.loading, sleeping: t.sleeping, window: ctx.id, focused_window: ctx.mainWindow.isFocused() });
      }
    }
    return out;
  }

  // Resolves a tab id (or the current one) to { ctx, tabId, key }.
  async function tab(tabIdArg) {
    const key = tabIdArg || currentTab;
    if (key) {
      const [w, t] = String(key).split('.').map(Number);
      const ctx = [...nova.windowContexts.values()].find(c => c.id === w);
      if (!ctx || ctx.isPrivate || ctx.mainWindow.isDestroyed() || nova.isPrivateTab(ctx, t)) throw fail(`No tab ${key}. Call list_tabs.`);
      const tabs = await nova.uiCommand(ctx, 'list-tabs');
      if (!tabs.some(x => x.id === t)) {
        if (!tabIdArg) currentTab = null; else throw fail(`No tab ${key}. Call list_tabs.`);
      } else return { ctx, tabId: t, key: tabKey(ctx, t) };
    }
    const ctx = focusedCtx();
    if (!ctx) throw fail('Nova has no open window.');
    const tabs = await nova.uiCommand(ctx, 'list-tabs');
    const active = tabs.find(x => x.active) || tabs[0];
    if (!active || active.isPrivate || nova.isPrivateTab(ctx, active.id)) throw fail('The current tab is private. Select another tab.');
    return { ctx, tabId: active.id, key: tabKey(ctx, active.id) };
  }
  const setCurrent = key => { currentTab = key; };

  function view(t) {
    const v = t.ctx.views.get(t.tabId);
    if (!v || v.webContents.isDestroyed()) throw fail('This tab shows the New Tab page. Use navigate first.');
    lastWc = v.webContents;
    return v;
  }
  const dialogNote = d => `The page shows a dialog (${d.type}): "${String(d.message).slice(0, 300)}". Answer it with respond_dialog (or read it with get_pending_dialog).`;
  // Input only reaches a page that is on screen: bring its tab to the front.
  async function front(t) {
    if (t.ctx.mainWindow.isMinimized()) t.ctx.mainWindow.restore();
    if (t.ctx.activeViewId !== t.tabId && t.ctx.splitSecondaryId !== t.tabId) {
      await nova.uiCommand(t.ctx, 'select-tab', { tabId: t.tabId });
      for (let i = 0; i < 40 && t.ctx.activeViewId !== t.tabId; i++) await sleep(50);
    }
    return view(t);
  }

  async function page(v, fn, args) {
    // A page waiting on alert/confirm/prompt runs no script until it is answered.
    const d = nova.pageDialogs?.pending(v.webContents);
    if (d && d.type !== 'beforeunload') throw fail(dialogNote(d));
    let r;
    try { r = await v.webContents.executeJavaScriptInIsolatedWorld(PAGE_WORLD, [{ code: pageCall(fn, args) }]); }
    catch (err) { throw fail(String(err?.message || err).replace(/^(Uncaught )?Error: /, '')); }
    if (r?.error) throw fail(r.error);
    return r?.value;
  }

  // ── Input ────────────────────────────────────────────────────────────────
  async function pointer(v, x, y, { click = 0, button = 'left', move = true } = {}) {
    const wc = v.webContents;
    nova.cursor(v, 'ai-move', x, y);
    if (move) await sleep(380);
    const z = wc.getZoomFactor() || 1;
    const X = Math.round(x * z), Y = Math.round(y * z);
    pointers.set(wc, { x, y });
    wc.sendInputEvent({ type: 'mouseMove', x: X, y: Y });
    // Held about as long as a person's click: canvas games and boards that read
    // input once per frame miss a press and release sent in the same instant.
    for (let i = 1; i <= click; i++) {
      if (i > 1) await sleep(40);
      wc.sendInputEvent({ type: 'mouseDown', x: X, y: Y, button, clickCount: i });
      await sleep(70);
      wc.sendInputEvent({ type: 'mouseUp', x: X, y: Y, button, clickCount: i });
    }
    if (click) nova.cursor(v, 'ai-click', x, y);
  }
  async function drag(v, from, to) {
    const wc = v.webContents, z = wc.getZoomFactor() || 1;
    const P = p => ({ x: Math.round(p.x * z), y: Math.round(p.y * z) });
    nova.cursor(v, 'ai-move', from.x, from.y);
    await sleep(300);
    wc.sendInputEvent({ type: 'mouseMove', ...P(from) });
    wc.sendInputEvent({ type: 'mouseDown', ...P(from), button: 'left', clickCount: 1 });
    await sleep(70);
    for (let i = 1; i <= 12; i++) {
      const p = { x: from.x + (to.x - from.x) * i / 12, y: from.y + (to.y - from.y) * i / 12 };
      wc.sendInputEvent({ type: 'mouseMove', ...P(p), button: 'left', modifiers: ['leftButtonDown'] });
      nova.cursor(v, 'ai-move', p.x, p.y);
      await sleep(25);
    }
    await sleep(40);
    wc.sendInputEvent({ type: 'mouseUp', ...P(to), button: 'left', clickCount: 1 });
    pointers.set(wc, { x: to.x, y: to.y });
  }
  const KEY_NAMES = { enter: 'Enter', return: 'Enter', tab: 'Tab', escape: 'Escape', esc: 'Escape', backspace: 'Backspace', delete: 'Delete',
    del: 'Delete', space: 'Space', ' ': 'Space', arrowup: 'Up', up: 'Up', arrowdown: 'Down', down: 'Down', arrowleft: 'Left', left: 'Left',
    arrowright: 'Right', right: 'Right', pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End', insert: 'Insert' };
  const MODIFIERS = { control: 'control', ctrl: 'control', shift: 'shift', alt: 'alt', option: 'alt', meta: 'meta', cmd: 'meta', command: 'meta', super: 'meta' };
  function parseKey(combo) {
    const parts = String(combo || '').split('+').map(s => s.trim()).filter(Boolean);
    if (!parts.length) throw fail('Give a key, such as Enter or Control+A');
    const modifiers = [];
    let key = null;
    for (const p of parts) {
      const low = p.toLowerCase();
      if (MODIFIERS[low] && parts.length > 1 && p !== parts[parts.length - 1]) { modifiers.push(MODIFIERS[low]); continue; }
      if (KEY_NAMES[low]) key = KEY_NAMES[low];
      else if (/^f([1-9]|1[0-2])$/i.test(p)) key = p.toUpperCase();
      else if ([...p].length === 1) key = p;
      else throw fail(`Unknown key ${p}`);
    }
    if (!key) throw fail('Give a key after the modifiers, such as Control+A');
    return { key, modifiers };
  }
  function sendKey(v, { key, modifiers }) {
    const wc = v.webContents;
    nova.keysInFlight(true);
    try {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key === 'Space' ? ' ' : key, modifiers });
      // Chromium acts on the character event: Enter submits forms through '\r'.
      if ((key === 'Space' || key === 'Enter' || [...key].length === 1) && !modifiers.some(m => m === 'control' || m === 'meta' || m === 'alt'))
        wc.sendInputEvent({ type: 'char', keyCode: key === 'Space' ? ' ' : key === 'Enter' ? '\r' : key, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key === 'Space' ? ' ' : key, modifiers });
    } finally { nova.keysInFlight(false); }
  }
  async function typeKeys(v, text, signal) {
    nova.keysInFlight(true);
    try {
      for (const ch of text) {
        if (signal?.aborted) throw stopped();
        if (ch === '\n') { sendKey(v, { key: 'Enter', modifiers: [] }); continue; }
        v.webContents.sendInputEvent({ type: 'keyDown', keyCode: ch });
        v.webContents.sendInputEvent({ type: 'char', keyCode: ch });
        v.webContents.sendInputEvent({ type: 'keyUp', keyCode: ch });
        await sleep(12);
      }
    } finally { nova.keysInFlight(false); }
  }

  // ── Waiting ──────────────────────────────────────────────────────────────
  async function until(check, { timeout = 15000, interval = 200, signal, what = 'the page' } = {}) {
    const end = Date.now() + Math.max(100, Math.min(120000, timeout));
    for (;;) {
      if (await check().catch(() => false)) return true;
      if (Date.now() > end) throw fail(`Timed out after ${Math.round(timeout / 1000)} s waiting for ${what}`);
      await sleep(interval, signal);
    }
  }
  const loaded = v => !v.webContents.isLoading() && !v.webContents.isWaitingForResponse();
  // After a click or Enter, a navigation may start a moment later: give it up to
  // `navStart` ms to begin, then wait for the load to finish.
  async function waitForLoad(t, opts = {}) {
    const v0 = t.ctx.views.get(t.tabId);
    if (opts.navStart && v0 && !v0.webContents.isDestroyed() && !v0.webContents.isLoading()) {
      await new Promise(resolve => {
        const wc = v0.webContents;
        const done = () => { clearTimeout(timer); wc.removeListener('did-start-navigation', onNav); resolve(); };
        const onNav = e => { if (e.isMainFrame && !e.isSameDocument) done(); };
        const timer = setTimeout(done, opts.navStart);
        wc.on('did-start-navigation', onNav);
        opts.signal?.addEventListener('abort', done, { once: true });
      });
    }
    await sleep(100, opts.signal);
    await until(async () => { const v = t.ctx.views.get(t.tabId); return !!v && !v.webContents.isDestroyed() && loaded(v); }, { ...opts, what: 'the page to load' });
  }
  async function waitForNetworkIdle(t, { idle = 500, ...opts } = {}) {
    let last = -1, since = Date.now();
    await until(async () => {
      const v = view(t);
      if (!loaded(v)) { since = Date.now(); return false; }
      const n = await page(v, 'resources');
      if (n !== last) { last = n; since = Date.now(); return false; }
      return Date.now() - since >= idle;
    }, { ...opts, interval: 150, what: 'the network to be idle' });
  }

  // ── Screenshots ──────────────────────────────────────────────────────────
  function encode(image, maxWidth = 1600) {
    let img = image;
    const { width } = img.getSize();
    if (width > maxWidth) img = img.resize({ width: maxWidth, quality: 'good' });
    const jpeg = img.toJPEG(82);
    const png = img.toPNG();
    return png.length <= jpeg.length * 1.5 ? { data: png.toString('base64'), mimeType: 'image/png' } : { data: jpeg.toString('base64'), mimeType: 'image/jpeg' };
  }
  // Screenshots are edited as plain pixel buffers (BGRA, one representation).
  function pixels(image) {
    const img = nativeImage.createFromBuffer(image.toPNG()); // one 1x representation at full pixel size
    const { width, height } = img.getSize();
    return { width, height, data: Buffer.from(img.toBitmap()) };
  }
  const fromPixels = p => nativeImage.createFromBitmap(p.data, { width: p.width, height: p.height });
  // A red + where the AI's pointer is, with a thin white edge so it shows on any page.
  function drawCross(p, cx, cy, scale = 1) {
    const arm = Math.round(9 * scale), half = Math.max(1, Math.round(1 * scale)), edge = Math.max(1, Math.round(scale));
    const put = (x, y, r, g, b) => {
      if (x < 0 || y < 0 || x >= p.width || y >= p.height) return;
      const i = (y * p.width + x) * 4; p.data[i] = b; p.data[i + 1] = g; p.data[i + 2] = r; p.data[i + 3] = 255;
    };
    const X = Math.round(cx), Y = Math.round(cy);
    for (const [w, r, g, b] of [[half + edge, 255, 255, 255], [half, 230, 0, 0]])
      for (let d = -arm - (w > half ? edge : 0); d <= arm + (w > half ? edge : 0); d++)
        for (let k = -w; k <= w; k++) { put(X + d, Y + k, r, g, b); put(X + k, Y + d, r, g, b); }
  }
  // Removes rows [top, top + height) — used to cut Nova's control bar out of window shots.
  function cutRows(p, top, height) {
    const t = Math.max(0, Math.min(p.height, Math.round(top))), h = Math.max(0, Math.min(p.height - t, Math.round(height)));
    if (!h) return p;
    const row = p.width * 4;
    return { width: p.width, height: p.height - h, data: Buffer.concat([p.data.subarray(0, t * row), p.data.subarray((t + h) * row)]) };
  }
  const pointerNote = (v, where) => {
    const pt = pointerOf(v);
    return pt ? `Red + = your pointer, at x=${Math.round(pt.x)}, y=${Math.round(pt.y)} in page CSS pixels${where ? ' ' + where : ''}.` : 'Your pointer has not been placed in this tab yet.';
  };
  // Page screenshots are scaled to CSS pixels, so a point read off the image is
  // the point click_at and mouse_move take (not 125% or 150% larger on scaled
  // displays). Pages wider than 1600 CSS px are shrunk, and the note says so.
  async function capturePage(v, rect) {
    const z = v.webContents.getZoomFactor() || 1;
    const img = rect ? await v.webContents.capturePage({ x: Math.max(0, Math.round(rect.x * z)), y: Math.max(0, Math.round(rect.y * z)),
      width: Math.max(1, Math.round(rect.width * z)), height: Math.max(1, Math.round(rect.height * z)) }) : await v.webContents.capturePage();
    if (img.isEmpty()) throw fail('The page has not painted anything yet');
    const cssW = Math.max(1, Math.round((rect ? rect.width : v.getBounds().width / z)));
    const outW = Math.min(cssW, 1600);
    const raw = nativeImage.createFromBuffer(img.toPNG()); // real pixels, whatever the display scale
    const sized = raw.getSize().width === outW ? raw : raw.resize({ width: outW, quality: 'good' });
    if (rect) return encode(sized);
    const p = pixels(sized);
    const s = outW / cssW; // CSS px → image px (1 unless the page is wider than 1600)
    const pt = pointerOf(v);
    if (pt) drawCross(p, pt.x * s, pt.y * s, 1);
    const scaleNote = s < 1 ? ` This image is shrunk to ${Math.round(s * 100)}%: divide what you read off it by ${+s.toFixed(4)} to get page coordinates.`
      : ' One image pixel is one page CSS pixel, the unit click_at and mouse_move use.';
    return { ...encode(fromPixels(p)), note: pointerNote(v) + scaleNote };
  }
  // The whole Nova window as it is on screen: tabs, address bar, panels and page.
  async function captureWindow(ctx) {
    const win = ctx.mainWindow;
    if (ctx.isPrivate) throw fail('Private windows are never captured');
    if (win.isMinimized() || !win.isVisible()) throw fail('The Nova window is minimized. Ask the user to restore it.');
    const [w, h] = win.getContentSize();
    const scale = require('electron').screen.getDisplayMatching(win.getBounds()).scaleFactor || 1;
    const id = win.getMediaSourceId();
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: Math.round(w * scale), height: Math.round(h * scale) } });
    const src = sources.find(s => s.id === id);
    if (!src || src.thumbnail.isEmpty()) throw fail('Could not capture the Nova window');
    let p = pixels(src.thumbnail);
    const s = p.width / w; // window DIP → image px
    // Where Nova's control bar ("… is controlling Nova") is, so the AI doesn't see it.
    let bar = null;
    try { bar = await win.webContents.executeJavaScript("(() => { const b = document.getElementById('agent-bar'); if (!b || !b.classList.contains('show')) return null; const r = b.getBoundingClientRect(); return r.height ? { top: r.top, height: r.height } : null; })()"); } catch {}
    const v = ctx.activeViewId != null ? ctx.views.get(ctx.activeViewId) : null;
    const pt = v && !v.webContents.isDestroyed() ? pointerOf(v) : null;
    if (pt) {
      const b = v.getBounds(), z = v.webContents.getZoomFactor() || 1;
      drawCross(p, (b.x + pt.x * z) * s, (b.y + pt.y * z) * s, s);
    }
    if (bar) p = cutRows(p, bar.top * s, bar.height * s);
    return { ...encode(fromPixels(p)), note: v ? pointerNote(v, '(the page starts below the address bar)') : '' };
  }
  async function captureFullPage(v) {
    const dbg = v.webContents.debugger;
    const attached = dbg.isAttached();
    try {
      if (!attached) dbg.attach('1.3');
      const { contentSize } = await dbg.sendCommand('Page.getLayoutMetrics');
      const width = Math.ceil(contentSize.width), height = Math.min(16000, Math.ceil(contentSize.height));
      const { data } = await dbg.sendCommand('Page.captureScreenshot', { format: 'jpeg', quality: 80, captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height, scale: width > 1600 ? 1600 / width : 1 } });
      return { data, mimeType: 'image/jpeg', truncated: contentSize.height > 16000 };
    } finally { if (!attached && dbg.isAttached()) dbg.detach(); }
  }

  function findInPage(v, text, signal) {
    return new Promise((resolve, reject) => {
      const wc = v.webContents;
      const timer = setTimeout(() => { wc.removeListener('found-in-page', onFound); resolve({ matches: 0 }); }, 3000);
      const onFound = (_e, r) => {
        if (!r.finalUpdate) return;
        clearTimeout(timer); wc.removeListener('found-in-page', onFound);
        resolve({ matches: r.matches, active: r.activeMatchOrdinal });
      };
      signal?.addEventListener('abort', () => { clearTimeout(timer); wc.removeListener('found-in-page', onFound); reject(stopped()); }, { once: true });
      wc.on('found-in-page', onFound);
      wc.findInPage(String(text));
    });
  }

  function frames(v) {
    return v.webContents.mainFrame.framesInSubtree.map((f, i) => ({ index: i, url: f.url, name: f.name, top: f === v.webContents.mainFrame,
      sameOriginAsTop: (() => { try { return new URL(f.url).origin === new URL(v.webContents.getURL()).origin; } catch { return false; } })() }));
  }
  // Text of any frame, including cross-origin ones. Runs a read-only script in the frame.
  async function frameText(v, index, max = 20000) {
    const f = v.webContents.mainFrame.framesInSubtree[index];
    if (!f) throw fail(`No frame ${index}. Call list_frames.`);
    const text = await f.executeJavaScript('document.body ? document.body.innerText : ""');
    const s = String(text || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return { url: f.url, text: s.slice(0, max), truncated: s.length > max };
  }

  // Sets files on a file field tagged by page-lib's markUpload, through the DevTools protocol.
  async function setInputFiles(v, token, files) {
    const dbg = v.webContents.debugger;
    const attached = dbg.isAttached();
    try {
      if (!attached) dbg.attach('1.3');
      const find = `(() => { const seek = root => { const el = root.querySelector('[data-nova-upload="${token}"]'); if (el) return el;
        for (const n of root.querySelectorAll('*')) { if (n.shadowRoot) { const f = seek(n.shadowRoot); if (f) return f; }
          if (n.tagName === 'IFRAME') { try { const f = n.contentDocument && seek(n.contentDocument); if (f) return f; } catch {} } } return null; };
        return seek(document); })()`;
      const { result } = await dbg.sendCommand('Runtime.evaluate', { expression: find });
      if (!result?.objectId) throw fail('The file field is gone. Take a new snapshot.');
      try {
        await dbg.sendCommand('DOM.setFileInputFiles', { files, objectId: result.objectId });
        await dbg.sendCommand('Runtime.callFunctionOn', { objectId: result.objectId, functionDeclaration: 'function () { this.removeAttribute("data-nova-upload"); }' });
      } finally { dbg.sendCommand('Runtime.releaseObject', { objectId: result.objectId }).catch(() => {}); }
    } finally { if (!attached && dbg.isAttached()) dbg.detach(); }
  }
  const noteNav = (wc, repeat) => navigations.set(wc, repeat);

  return { pointerOf, listTabs, setInputFiles, noteNav, lastNavigation: wc => navigations.get(wc) || null, lastWc: () => lastWc, dialogNote, tab, setCurrent, view, front, page, pointer, drag, parseKey, sendKey, typeKeys, until, waitForLoad,
           waitForNetworkIdle, capturePage, captureWindow, captureFullPage, findInPage, frames, frameText, tabKey, focusedCtx, sleep, fail };
}

module.exports = { createBrowser, stopped, fail };
