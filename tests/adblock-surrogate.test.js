'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseRules } = require('../adblock/parser');
const { AdblockEngine, SURROGATE_TYPES, surrogateFor, dataURLFor } = require('../adblock/engine');
const { createManager } = require('../adblock');

function engineWith(lines, extra = {}) {
  const parsed = parseRules(lines, { custom: true });
  const engine = new AdblockEngine({ whitelistCheck: extra.whitelistCheck || (() => false) });
  engine.rebuild({
    enabled: extra.enabled !== false,
    sites: extra.sites || {},
    customNetwork: parsed.network.rules,
    customCosmetic: parsed.cosmetic.rules,
  });
  return engine;
}

test('surrogate vs cancel decision table for eligible resource types', () => {
  const engine = engineWith(['||doubleclick.net^']);
  const eligible = ['script', 'image', 'stylesheet', 'xhr', 'fetch'];
  const ineligible = ['document', 'subdocument', 'ping', 'font', 'media', 'websocket', 'other'];

  for (const type of eligible) {
    const d = engine.decideNetwork({
      url: 'https://doubleclick.net/ad-resource', host: 'doubleclick.net',
      pageHost: 'news.example', resourceType: type,
    });
    assert.equal(d.action, 'surrogate', `expected surrogate for ${type}`);
    assert.equal(d.category, 'doubleclick');
    assert.ok(d.surrogate && d.surrogate.dataUrl.startsWith('data:'));
  }
  for (const type of ineligible) {
    const d = engine.decideNetwork({
      url: 'https://doubleclick.net/ad-resource', host: 'doubleclick.net',
      pageHost: 'news.example', resourceType: type,
    });
    assert.equal(d.action, 'cancel', `expected cancel for ${type}`);
  }
});

test('surrogate MIME types and payloads match resource type', () => {
  assert.deepEqual([...SURROGATE_TYPES].sort(), ['fetch', 'image', 'script', 'stylesheet', 'xhr']);

  const script = dataURLFor('script');
  assert.ok(script.startsWith('data:application/javascript;charset=utf-8,'));
  assert.match(decodeURIComponent(script.split(',').slice(1).join(',')), /surrogate/);

  const css = dataURLFor('stylesheet');
  assert.ok(css.startsWith('data:text/css;charset=utf-8,'));

  const xhr = dataURLFor('xhr');
  assert.ok(xhr.startsWith('data:application/json;charset=utf-8,'));
  assert.equal(decodeURIComponent(xhr.slice(xhr.indexOf(',') + 1)), '{}');
  assert.equal(dataURLFor('fetch'), xhr);

  const image = dataURLFor('image');
  assert.ok(image.startsWith('data:image/png;base64,'));
  const png = Buffer.from(image.split(',')[1], 'base64');
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.length, 68); // 1x1 transparent PNG

  assert.equal(surrogateFor('ping'), null);
  assert.equal(dataURLFor('ping'), null);
});

test('matched rules only get surrogates in surrogate-eligible categories', () => {
  const eligibleHosts = [
    'www.google-analytics.com',
    'www.googletagmanager.com',
    'pagead2.googlesyndication.com',
    'ad.doubleclick.net',
    'static.criteo.net',
    'cdn.prebid.org',
    'ib.adnxs.com',
    'match.adsrvr.org',
  ];
  const engine = engineWith(eligibleHosts.map(h => `||${h}^`));
  for (const host of eligibleHosts) {
    const d = engine.decideNetwork({
      url: `https://${host}/ad.js`, host, pageHost: 'news.example', resourceType: 'script',
    });
    assert.equal(d.action, 'surrogate', host);
  }

  // Matching rule but non-surrogate host/category -> cancel for every type.
  const plain = engineWith(['||ads.plain-example.test^']);
  for (const type of ['script', 'image', 'stylesheet', 'xhr', 'fetch']) {
    const d = plain.decideNetwork({
      url: 'https://ads.plain-example.test/ad.js', host: 'ads.plain-example.test',
      pageHost: 'news.example', resourceType: type,
    });
    assert.equal(d.action, 'cancel', type);
  }

  // A path pattern with a surrogate hint still classifies by category.
  const pathRule = engineWith(['||analytics.example.test/google-analytics/collect']);
  const pd = pathRule.decideNetwork({
    url: 'https://analytics.example.test/google-analytics/collect?v=1', host: 'analytics.example.test',
    pageHost: 'news.example', resourceType: 'xhr',
  });
  assert.equal(pd.action, 'surrogate');
  assert.equal(pd.category, 'google-analytics');
});

test('site Off still short-circuits surrogates', () => {
  const parsed = parseRules(['||doubleclick.net^']);
  const engine = new AdblockEngine({ whitelistCheck: () => false });
  engine.rebuild({
    enabled: true,
    sites: { 'paused.example': { mode: 'off' } },
    lists: [{
      id: 'ads', enabled: true, version: 'v1',
      networkRules: parsed.network.rules,
      cosmeticRules: parsed.cosmetic.rules,
    }],
  });
  const d = engine.decideNetwork({
    url: 'https://doubleclick.net/ad.js', host: 'doubleclick.net',
    pageHost: 'paused.example', resourceType: 'script',
  });
  assert.equal(d.action, 'allow');
  assert.equal(d.reason, 'site-off');
});

test('manager handleRequest returns redirect/cancel decisions and updates tab + total counters', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-adblock-surr-'));
  try {
    const statsEvents = [];
    const manager = createManager({
      dataDir: dir, debounceMs: 1, onStats: s => statsEvents.push(s),
    }).init();
    const details = (url, resourceType, wcId = 42) => ({ url, resourceType, webContentsId: wcId });
    const opts = { pageHost: 'news.example' };

    // Surrogate: script from doubleclick -> redirectURL data:application/javascript.
    const r1 = manager.handleRequest(details('https://ad.doubleclick.net/banner.js', 'script'), opts);
    assert.ok(r1 && r1.redirectURL);
    assert.equal(r1.cancel, undefined);
    assert.ok(r1.redirectURL.startsWith('data:application/javascript'));
    assert.deepEqual(manager.getTabStats(42), { blocked: 1, surrogated: 1 });
    assert.deepEqual(manager.getTotalStats(), { blocked: 1, surrogated: 1 });

    // Surrogate xhr/fetch and image/stylesheet.
    const r2 = manager.handleRequest(details('https://www.google-analytics.com/collect', 'xhr'), opts);
    assert.ok(r2.redirectURL.startsWith('data:application/json'));
    const r3 = manager.handleRequest(details('https://www.google-analytics.com/collect', 'fetch'), opts);
    assert.ok(r3.redirectURL.startsWith('data:application/json'));
    const r4 = manager.handleRequest(details('https://ad.doubleclick.net/pixel.png', 'image'), opts);
    assert.ok(r4.redirectURL.startsWith('data:image/png;base64,'));
    const r5 = manager.handleRequest(details('https://ad.doubleclick.net/style.css', 'stylesheet'), opts);
    assert.ok(r5.redirectURL.startsWith('data:text/css'));
    assert.deepEqual(manager.getTabStats(42), { blocked: 5, surrogated: 5 });

    // Ineligible type -> cancel, blocked increments but not surrogated.
    const r6 = manager.handleRequest(details('https://ad.doubleclick.net/ping', 'ping'), opts);
    assert.deepEqual(r6, { cancel: true });
    assert.deepEqual(manager.getTabStats(42), { blocked: 6, surrogated: 5 });

    // Non-surrogate host -> cancel.
    manager.setCustomRules('network', '||ads.plain-example.test^');
    const r7 = manager.handleRequest(details('https://ads.plain-example.test/a.js', 'script'), opts);
    assert.deepEqual(r7, { cancel: true });
    assert.deepEqual(manager.getTabStats(42), { blocked: 7, surrogated: 5 });

    // Pass-through unmatched request.
    assert.equal(manager.handleRequest(details('https://news.example/app.js', 'script'), opts), null);

    // Separate webContents id gets its own per-tab counters.
    const r8 = manager.handleRequest(details('https://ad.doubleclick.net/x.js', 'script', 77), opts);
    assert.ok(r8.redirectURL);
    assert.deepEqual(manager.getTabStats(77), { blocked: 1, surrogated: 1 });
    assert.deepEqual(manager.getTabStats(42), { blocked: 7, surrogated: 5 });
    assert.deepEqual(manager.getTotalStats(), { blocked: 8, surrogated: 6 });

    // Reset tab counters clears that tab only.
    manager.resetTabCounters(42);
    assert.deepEqual(manager.getTabStats(42), { blocked: 0, surrogated: 0 });
    assert.deepEqual(manager.getTabStats(77), { blocked: 1, surrogated: 1 });

    manager.flushStats();
    assert.ok(statsEvents.length >= 1);
    const last = statsEvents[statsEvents.length - 1];
    assert.equal(last.total.blocked, 8);
    assert.equal(last.total.surrogated, 6);
    manager.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
