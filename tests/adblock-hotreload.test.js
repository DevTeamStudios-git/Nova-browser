'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createManager, loadState } = require('../adblock');
const { statePathFor } = require('../adblock/store');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'nova-adblock-hot-'));
}

test('custom network/cosmetic rules hot-reload across mocked sessions and persist atomically', () => {
  const dir = tmpDir();
  try {
    const changes = [];
    const manager = createManager({
      dataDir: dir, debounceMs: 0,
      onStateChange: info => changes.push(info),
    }).init();

    // Mock two browser sessions as separate webContents ids sharing the manager.
    const sessionA = { webContentsId: 101, pageHost: 'news.example' };
    const sessionB = { webContentsId: 202, pageHost: 'shop.example' };
    const request = (ses, url, resourceType = 'script') => manager.handleRequest({
      url, resourceType, webContentsId: ses.webContentsId,
    }, { pageHost: ses.pageHost });

    assert.equal(request(sessionA, 'https://ads.hotreload.test/banner.js'), null);
    assert.equal(request(sessionB, 'https://ads.hotreload.test/banner.js'), null);
    assert.equal(manager.getPageConfig('https://news.example/article').revision, 1);
    assert.doesNotMatch(manager.getPageConfig('https://news.example/article').cosmetic.css, /hot-picked/);

    // Add a custom network rule at runtime — both sessions see it on next request.
    const setNet = manager.setCustomRules('network', '||ads.hotreload.test^');
    assert.equal(setNet.ok, true);
    assert.deepEqual(request(sessionA, 'https://ads.hotreload.test/banner.js'), { cancel: true });
    assert.deepEqual(request(sessionB, 'https://ads.hotreload.test/banner.js'), { cancel: true });
    assert.equal(changes[changes.length - 1].reason, 'custom');
    assert.ok(manager.getPageConfig('https://news.example/article').revision > 1);

    // State file is written atomically and contains the rule.
    const saved = JSON.parse(fs.readFileSync(statePathFor(dir), 'utf8'));
    assert.equal(saved.version, 1);
    assert.deepEqual(saved.custom.network, ['||ads.hotreload.test^']);
    const leftovers = fs.readdirSync(dir).filter(f => f.endsWith('.tmp'));
    assert.deepEqual(leftovers, []);

    // A fresh manager (restart) loads the persisted state without reconfiguration.
    const restarted = createManager({ dataDir: dir, debounceMs: 0 }).init();
    assert.deepEqual(restarted.handleRequest({
      url: 'https://ads.hotreload.test/banner.js', resourceType: 'script', webContentsId: 303,
    }, { pageHost: 'fresh.example' }), { cancel: true });
    restarted.dispose();

    // Custom cosmetic rule appears immediately in page config CSS.
    const setCosmetic = manager.setCustomRules('cosmetic', 'news.example##.hot-ad');
    assert.equal(setCosmetic.ok, true);
    const cfg1 = manager.getPageConfig('https://news.example/article');
    assert.match(cfg1.cosmetic.css, /\.hot-ad\{display:none!important;height:0!important;overflow:hidden!important;\}/);
    assert.doesNotMatch(manager.getPageConfig('https://other.example/').cosmetic.css, /hot-ad/);

    // Picker rules hot-reload on the host and its subdomains.
    const pick = manager.addPickerRule('news.example', '.hot-picked');
    assert.equal(pick.ok, true);
    const cfg2 = manager.getPageConfig('https://news.example/article');
    assert.match(cfg2.cosmetic.css, /\.hot-picked\{/);
    assert.match(manager.getPageConfig('https://www.news.example/x').cosmetic.css, /\.hot-picked\{/);
    assert.notEqual(cfg2.revision, cfg1.revision);

    manager.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('site mode, list toggles and global toggle hot-reload page configs and decisions', () => {
  const dir = tmpDir();
  try {
    const manager = createManager({ dataDir: dir, debounceMs: 0 }).init();
    const url = 'https://news.example/page';
    const before = manager.getPageConfig(url);
    assert.equal(before.mode, 'standard');
    assert.equal(before.stealth, true);
    assert.ok(before.stealthScript.includes('installStealth') || before.stealthScript.includes('function installStealth'));

    // Aggressive mode changes stealth script immediately.
    manager.setSiteMode('news.example', 'aggressive');
    const aggressive = manager.getPageConfig(url);
    assert.equal(aggressive.mode, 'aggressive');
    assert.equal(aggressive.stealth, true);
    assert.ok(aggressive.stealthScript.includes('"aggressive"'));

    // Off mode disables stealth but keeps custom/picker cosmetic rules.
    manager.setCustomRules('cosmetic', 'news.example##.custom-off-ad');
    manager.setSiteMode('news.example', 'off');
    const off = manager.getPageConfig(url);
    assert.equal(off.mode, 'off');
    assert.equal(off.stealth, false);
    assert.equal(off.stealthScript, '');
    assert.match(off.cosmetic.css, /\.custom-off-ad\{/);

    // Back to default (delete override) returns to standard.
    manager.setSiteMode('news.example', 'default');
    assert.equal(manager.getPageConfig(url).mode, 'standard');

    // Disabling a filter list changes decisions immediately.
    const request = () => manager.handleRequest({
      url: 'https://ad.doubleclick.net/ad.js', resourceType: 'script', webContentsId: 1,
    }, { pageHost: 'news.example' });
    assert.ok(request());
    const lists = manager.getStateForUI().lists;
    for (const l of lists) manager.setListEnabled(l.id, false);
    assert.equal(request(), null);
    const first = lists[0];
    manager.setListEnabled(first.id, true);
    assert.ok(request());

    // Global disable makes getPageConfig report enabled=false and requests pass.
    manager.setEnabled(false);
    const disabled = manager.getPageConfig(url);
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.mode, 'off');
    assert.equal(disabled.stealth, false);
    assert.equal(manager.handleRequest({
      url: 'https://ad.doubleclick.net/ad.js', resourceType: 'script', webContentsId: 1,
    }, { pageHost: 'news.example' }), null);

    manager.setEnabled(true);
    assert.ok(manager.handleRequest({
      url: 'https://ad.doubleclick.net/ad.js', resourceType: 'script', webContentsId: 1,
    }, { pageHost: 'news.example' }));

    // loadState validates persisted JSON.
    const loaded = loadState(statePathFor(dir));
    assert.equal(loaded.loaded, true);
    assert.equal(loaded.errors.length, 0);
    manager.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
