'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { pageScriptFor, buildYouTubeScriptlet } = require('../adblock/scriptlets');
const { createManager } = require('../adblock');
const { parseRules } = require('../adblock/parser');
const { SEED_RULES } = require('../adblock/builtin-lists');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'nova-adblock-scriptlets-'));
}

function youtubeSandbox({ initialPlayerResponse } = {}) {
  const intervals = [];
  const fetchCalls = [];
  class FakeXHR {
    open(method, url) { this._method = method; this._url = url; }
    get responseText() { return this._text || ''; }
    get response() { return this._resp; }
  }
  const sandbox = {
    console,
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    Headers,
    Response,
    Request,
    XMLHttpRequest: FakeXHR,
    document: {
      readyState: 'complete',
      querySelector: () => null,
      addEventListener: () => {},
    },
    fetch: async input => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      fetchCalls.push(url);
      return new Response(JSON.stringify({
        adPlacements: [{ adPlacementRenderer: { id: 'ad-1' } }],
        adSlots: [{ adSlotRenderer: {} }],
        playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
        adBreakHeartbeatParams: 'heartbeat',
        videoDetails: { videoId: 'vid123', title: 'Real video' },
        playabilityStatus: { status: 'OK' },
      }), { status: 200, headers: { 'content-type': 'application/json', 'content-length': '12345' } });
    },
  };
  if (initialPlayerResponse !== undefined) sandbox.ytInitialPlayerResponse = initialPlayerResponse;
  const context = vm.createContext(sandbox);
  vm.runInContext('globalThis.window = globalThis;', context);
  vm.runInContext(buildYouTubeScriptlet(), context, { timeout: 2000 });
  return { context, sandbox, intervals, fetchCalls, FakeXHR };
}

test('pageScriptFor is scoped to YouTube hosts', () => {
  for (const host of ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.youtube-nocookie.com']) {
    const script = pageScriptFor(host);
    assert.ok(script.length > 100, `${host} should get the YouTube page scriptlet`);
    assert.match(script, /ytInitialPlayerResponse/);
    assert.match(script, /adPlacements/);
  }
  for (const host of ['', 'example.com', 'notyoutube.com', 'youtube.com.evil.example', 'google.com']) {
    assert.equal(pageScriptFor(host), '', `${host} must not get the YouTube scriptlet`);
  }
});

test('YouTube scriptlet strips ad payloads from ytInitialPlayerResponse, XHR and fetch', async () => {
  const { context, intervals, fetchCalls } = youtubeSandbox({
    initialPlayerResponse: {
      adPlacements: [{ id: 'a' }], adSlots: [{ id: 'b' }], playerAds: [{ id: 'c' }],
      adBreakHeartbeatParams: 'hb',
      videoDetails: { videoId: 'pre-existing' }, playabilityStatus: { status: 'OK' },
    },
  });

  // Pre-existing inline response is cleaned immediately.
  const pre = context.ytInitialPlayerResponse;
  assert.equal('adPlacements' in pre, false);
  assert.equal('adSlots' in pre, false);
  assert.equal('playerAds' in pre, false);
  assert.equal('adBreakHeartbeatParams' in pre, false);
  assert.equal(pre.videoDetails.videoId, 'pre-existing');

  // Later assignments (e.g. inline script after document_start) are trapped.
  context.ytInitialPlayerResponse = {
    adPlacements: [{ id: 'x' }], adSlots: [], playerAds: [], adBreakHeartbeatParams: 'z',
    videoDetails: { videoId: 'assigned' }, playabilityStatus: { status: 'OK' },
  };
  const assigned = context.ytInitialPlayerResponse;
  assert.deepEqual(JSON.parse(JSON.stringify(assigned)), {
    videoDetails: { videoId: 'assigned' }, playabilityStatus: { status: 'OK' },
  });

  // XMLHttpRequest responseText/response getters strip player responses only.
  const xhr = new context.XMLHttpRequest();
  xhr.open('POST', '/youtubei/v1/player?prettyPrint=false');
  xhr._text = JSON.stringify({ adPlacements: [{ id: 'p' }], videoDetails: { videoId: 'xhr' } });
  xhr._resp = { adSlots: [{ id: 's' }], playerAds: [{ id: 'p' }], videoDetails: { videoId: 'xhr' } };
  assert.deepEqual(JSON.parse(xhr.responseText), { videoDetails: { videoId: 'xhr' } });
  assert.deepEqual(JSON.parse(JSON.stringify(xhr.response)), { videoDetails: { videoId: 'xhr' } });

  const other = new context.XMLHttpRequest();
  other.open('GET', '/api/other');
  other._text = JSON.stringify({ adPlacements: [{ id: 'keep' }], value: 1 });
  assert.deepEqual(JSON.parse(other.responseText), { adPlacements: [{ id: 'keep' }], value: 1 });

  // fetch() player responses have ad fields removed while keeping status/meta.
  const res = await context.fetch('/youtubei/v1/player?prettyPrint=false');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-length'), null);
  const playerBody = JSON.parse(await res.text());
  assert.deepEqual(playerBody, {
    videoDetails: { videoId: 'vid123', title: 'Real video' },
    playabilityStatus: { status: 'OK' },
  });
  const playerText = JSON.stringify(playerBody);
  assert.doesNotMatch(playerText, /adPlacements|adSlots|playerAds|adBreakHeartbeatParams/);

  // Non-player fetches are passed through untouched.
  const otherRes = await context.fetch('/youtubei/v1/next?prettyPrint=false');
  const otherBody = JSON.parse(await otherRes.text());
  assert.ok(Array.isArray(otherBody.adPlacements));
  assert.equal(fetchCalls.length, 2);

  // Ad-skip fallback poll is installed.
  assert.ok(intervals.length >= 1);
  assert.equal(typeof intervals[0].fn, 'function');
});

test('YouTube scriptlet keeps native-looking Function.prototype.toString', async () => {
  const { context } = youtubeSandbox();
  assert.equal(context.fetch.toString(), 'function fetch() { [native code] }');
  assert.equal(context.XMLHttpRequest.prototype.open.toString(), 'function open() { [native code] }');
  vm.runInContext('function userFn(a) { return a + 1; }', context);
  assert.match(vm.runInContext('userFn.toString()', context), /function userFn\(a\)/);
  assert.equal(vm.runInContext('Function.prototype.toString.toString()', context), 'function toString() { [native code] }');
});

test('seed lists bundle host-scoped visual ad rules for YouTube, Google, Reddit, X and global safe selectors', () => {
  for (const [id, text] of Object.entries(SEED_RULES)) {
    const parsed = parseRules(text, { custom: false });
    assert.equal(parsed.errors.length, 0, `${id} seed list must parse without errors`);
  }
  const dir = tmpDir();
  try {
    const manager = createManager({ dataDir: dir, debounceMs: 0 }).init();

    const yt = manager.getPageConfig('https://www.youtube.com/watch?v=abc');
    assert.equal(yt.stealth, false, 'YouTube is on the media/CDN whitelist so stealth stays off');
    assert.ok(yt.pageScript.includes('ytInitialPlayerResponse'), 'YouTube gets the player scriptlet');
    assert.ok(yt.cosmetic.selectors.includes('.video-ads'));
    assert.ok(yt.cosmetic.selectors.includes('.ytp-ad-player-overlay'));
    assert.ok(yt.cosmetic.selectors.includes('ytd-ad-slot-renderer'));
    assert.ok(yt.cosmetic.selectors.includes('ytd-promoted-video-renderer'));
    assert.ok(yt.cosmetic.selectors.includes('ytd-rich-item-renderer:has(ytd-ad-slot-renderer)'));
    assert.match(yt.cosmetic.css, /\.video-ads\{display:none!important;height:0!important;overflow:hidden!important;\}/);
    // youtube-nocookie embeds get player UI rules too.
    const embed = manager.getPageConfig('https://www.youtube-nocookie.com/embed/abc');
    assert.ok(embed.cosmetic.selectors.includes('.ytp-ad-player-overlay'));

    const google = manager.getPageConfig('https://www.google.com/search?q=test');
    assert.ok(google.cosmetic.selectors.includes('.uEierd'));
    assert.ok(google.cosmetic.selectors.includes('#tads'));
    assert.ok(google.cosmetic.selectors.includes('[data-text-ad]'));
    assert.ok(google.cosmetic.selectors.includes('.commercial-unit-desktop-top'));
    const googleDe = manager.getPageConfig('https://www.google.de/search?q=test');
    assert.ok(googleDe.cosmetic.selectors.includes('.uEierd'));

    const reddit = manager.getPageConfig('https://www.reddit.com/r/all/');
    assert.ok(reddit.cosmetic.selectors.includes('shreddit-ad-post'));
    assert.ok(reddit.cosmetic.selectors.includes('article:has(shreddit-ad-post)'));

    const x = manager.getPageConfig('https://x.com/home');
    assert.ok(x.cosmetic.selectors.includes('[data-testid="placementTracking"]:has([data-testid="adBadge"])'));

    const normal = manager.getPageConfig('https://news.example/article');
    assert.ok(normal.cosmetic.selectors.includes('.adsbox'));
    assert.ok(normal.cosmetic.selectors.includes('.video-ads'));
    assert.ok(normal.cosmetic.selectors.includes('iframe[src*="doubleclick.net"]'));
    assert.ok(normal.cosmetic.selectors.includes('[aria-label="Advertisement"]'));
    assert.equal(normal.cosmetic.selectors.includes('#tads'), false, 'host-scoped rules must not leak');
    assert.equal(normal.cosmetic.selectors.includes('ytd-ad-slot-renderer'), false);
    assert.equal(normal.pageScript, '');

    // Global selectors outside the curated allowlist are still ignored in lists.
    const outside = parseRules(['##.random-not-allowed', '##.adsbox'], { custom: false });
    assert.equal(outside.cosmetic.rules.length, 1);
    assert.equal(outside.cosmetic.rules[0].selector, '.adsbox');

    // uBlock procedural/scriptlet selectors are skipped instead of becoming invalid CSS.
    const procedural = parseRules([
      'youtube.com##+js(set, ytInitialPlayerResponse.playerAds, undefined)',
      'x.com##div:has-text(/Promoted/)',
      'example.com##div:upward(2)',
      'example.com##:style(height: 0)',
      'example.com##.valid-selector',
    ], { custom: false });
    assert.equal(procedural.cosmetic.rules.length, 1);
    assert.equal(procedural.cosmetic.rules[0].selector, '.valid-selector');
    assert.equal(procedural.cosmetic.errors.length, 0);

    // Site Off disables list cosmetic rules and the page scriptlet, while custom rules still apply.
    manager.setCustomRules('cosmetic', 'youtube.com##.custom-off-yt-ad');
    manager.setSiteMode('youtube.com', 'off');
    const off = manager.getPageConfig('https://www.youtube.com/watch?v=abc');
    assert.equal(off.mode, 'off');
    assert.equal(off.pageScript, '');
    assert.equal(off.cosmetic.selectors.includes('ytd-ad-slot-renderer'), false);
    assert.equal(off.cosmetic.selectors.includes('.video-ads'), false);
    assert.match(off.cosmetic.css, /\.custom-off-yt-ad\{/);

    // Restoring standard mode re-enables the page scriptlet and list rules.
    manager.setSiteMode('youtube.com', 'default');
    const restored = manager.getPageConfig('https://www.youtube.com/watch?v=abc');
    assert.equal(restored.mode, 'standard');
    assert.ok(restored.pageScript.includes('ytInitialPlayerResponse'));
    assert.ok(restored.cosmetic.selectors.includes('ytd-ad-slot-renderer'));

    // Global disable turns everything off.
    manager.setEnabled(false);
    const disabled = manager.getPageConfig('https://www.youtube.com/watch?v=abc');
    assert.equal(disabled.pageScript, '');
    assert.equal(disabled.cosmetic.css, '');
    manager.setEnabled(true);
    assert.ok(manager.getPageConfig('https://www.youtube.com/watch?v=abc').pageScript.length > 0);

    manager.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('startAutoRefresh fetches stale lists automatically shortly after startup', async () => {
  const dir = tmpDir();
  try {
    let fetchCount = 0;
    const manager = createManager({
      dataDir: dir,
      debounceMs: 0,
      fetchImpl: async url => {
        fetchCount++;
        const text = '[Adblock Plus 2.0]\n||seed.auto.test^\n';
        return {
          ok: true, status: 200, url,
          headers: { get: () => null },
          arrayBuffer: async () => Buffer.from(text, 'utf8'),
        };
      },
    }).init();
    try {
      assert.ok(manager.getStateForUI().lists.every(l => l.lastUpdated === 0));
      manager.startAutoRefresh(60000, { initialDelayMs: 10 });
      const end = Date.now() + 5000;
      while (Date.now() < end) {
        const lists = manager.getStateForUI().lists;
        if (fetchCount >= 4 && lists.every(l => l.lastUpdated > 0)) break;
        await new Promise(r => setTimeout(r, 25));
      }
      const lists = manager.getStateForUI().lists;
      assert.equal(fetchCount, 4);
      assert.ok(lists.every(l => l.lastUpdated > 0), 'all enabled built-in lists should be updated');
      assert.ok(lists.every(l => l.ruleCount > 0));
      const decision = manager.handleRequest({
        url: 'https://seed.auto.test/ad.js', resourceType: 'script', webContentsId: 7,
      }, { pageHost: 'news.example' });
      assert.deepEqual(decision, { cancel: true });
      const ytAfter = manager.getPageConfig('https://www.youtube.com/');
      assert.ok(ytAfter.cosmetic.selectors.includes('.video-ads'),
        'built-in seed cosmetic rules stay bundled with the downloaded list');
      assert.ok(ytAfter.cosmetic.selectors.includes('ytd-ad-slot-renderer'));
      assert.ok(ytAfter.cosmetic.selectors.includes('ytd-promoted-video-renderer'));
    } finally {
      manager.stopAutoRefresh();
      manager.dispose();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
