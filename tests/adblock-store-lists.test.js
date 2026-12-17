'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const {
  validateListURL, validateState, loadState, saveState, defaultState,
  atomicWriteFileSync, statePathFor,
} = require('../adblock/store');
const { ListManager } = require('../adblock/lists');
const { parseRules } = require('../adblock/parser');
const { AdblockEngine } = require('../adblock/engine');
const { BUILTIN_LISTS, SEED_RULES } = require('../adblock/builtin-lists');
const { createManager } = require('../adblock');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'nova-adblock-store-'));
}
function fakeResponse(text, { status = 200, url = '', headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: { get: k => headers[String(k).toLowerCase()] ?? null },
    arrayBuffer: async () => Buffer.from(text, 'utf8'),
    text: async () => text,
  };
}

test('filter list URL policy: https only, no credentials, no localhost/private hosts', () => {
  assert.equal(validateListURL('https://lists.example.com/adblock.txt').ok, true);
  assert.equal(validateListURL('  https://lists.example.com/adblock.txt  ').ok, true);

  for (const bad of [
    '', 'not a url', 'http://lists.example.com/adblock.txt', 'file:///C:/filters.txt',
    'ftp://lists.example.com/x.txt', 'data:text/plain,abc', 'https://localhost/filters.txt',
    'https://127.0.0.1/filters.txt', 'https://192.168.1.5/filters.txt', 'https://10.0.0.2/x.txt',
    'https://[::1]/x.txt', 'https://user:pass@lists.example.com/x.txt',
    'https://' + 'a'.repeat(2050) + '.com/x.txt',
  ]) {
    const r = validateListURL(bad);
    assert.equal(r.ok, false, `should reject ${bad}`);
    assert.ok(r.error);
  }
  assert.equal(validateListURL(123).ok, false);

  // Local dev allowlist is explicit and opt-in.
  assert.equal(validateListURL('https://localhost:8443/test.txt').ok, false);
  assert.equal(validateListURL('https://localhost:8443/test.txt', { allowLocalDev: true, allowlist: ['localhost'] }).ok, true);
  assert.equal(validateListURL('https://dev.localhost.test/x.txt', { allowLocalDev: true, allowlist: ['localhost'] }).ok, true);
  assert.equal(validateListURL('https://127.0.0.1/x.txt', { allowLocalDev: true, allowlist: ['localhost'] }).ok, false);
  assert.equal(validateListURL('https://127.0.0.1/x.txt', { allowLocalDev: true, allowlist: ['127.0.0.1'] }).ok, true);
});

test('state validation drops malformed entries and rejects wrong versions / malformed JSON', () => {
  const bad = {
    version: 1,
    enabled: 'yes',
    lists: [
      { id: 'good', url: 'https://lists.example.com/a.txt', enabled: false, lastUpdated: 123, ruleCount: 5 },
      { id: 'http-list', url: 'http://lists.example.com/b.txt', enabled: true },
      { id: '../evil', url: 'https://lists.example.com/c.txt' },
      { id: 'good', url: 'https://lists.example.com/dup.txt' },
      { id: 'big-count', url: 'https://lists.example.com/d.txt', lastUpdated: -5, ruleCount: 9e99, enabled: true },
    ],
    sites: {
      'example.com': { mode: 'aggressive' },
      'bad host!': { mode: 'standard' },
      'invalid-mode.example': { mode: 'ultra' },
    },
    custom: {
      network: ['||ads.example^', 'bad network rule $unknown=1', 42, '||ok.example^$script'],
      cosmetic: ['example.com##.ad-slot', 'example.com##body', null],
    },
    picker: {
      'example.com': ['.good-ad', 'body', 123, '.good-ad', 'div >>> shadow(.x)'],
      'not a host': ['.x'],
    },
  };
  const res = validateState(bad);
  assert.equal(res.ok, true);
  assert.ok(res.errors.length > 0);
  assert.equal(res.state.enabled, true); // invalid boolean falls back to default
  assert.equal(res.state.lists.length, 2);
  assert.equal(res.state.lists[0].id, 'good');
  assert.equal(res.state.lists[0].enabled, false);
  assert.equal(res.state.lists[1].id, 'big-count');
  assert.equal(res.state.lists[1].ruleCount, 2_000_000);
  assert.equal(res.state.lists[1].lastUpdated, 0);
  assert.deepEqual(res.state.sites, { 'example.com': { mode: 'aggressive' } });
  assert.deepEqual(res.state.custom.network, ['||ads.example^', '||ok.example^$script']);
  assert.deepEqual(res.state.custom.cosmetic, ['example.com##.ad-slot']);
  assert.deepEqual(res.state.picker['example.com'], ['.good-ad', 'div >>> shadow(.x)']);
  assert.equal(res.state.picker['not a host'], undefined);

  const wrongVersion = validateState({ version: 2, enabled: true });
  assert.equal(wrongVersion.ok, false);
  assert.equal(wrongVersion.state.version, 1);
  assert.equal(validateState(null).ok, false);
  assert.equal(validateState([]).ok, false);

  const dir = tmpDir();
  try {
    const file = statePathFor(dir);
    fs.writeFileSync(file, '{ broken json');
    const loadedBad = loadState(file);
    assert.equal(loadedBad.loaded, false);
    assert.equal(loadedBad.state.version, 1);
    assert.ok(loadedBad.errors.length > 0);

    const loadedMissing = loadState(path.join(dir, 'missing.json'));
    assert.equal(loadedMissing.loaded, false);
    assert.equal(loadedMissing.errors.length, 0);

    const good = defaultState();
    good.enabled = false;
    good.sites['example.com'] = { mode: 'off' };
    good.custom.network = ['||ads.example^'];
    saveState(file, good);
    const loaded = loadState(file);
    assert.equal(loaded.loaded, true);
    assert.equal(loaded.errors.length, 0);
    assert.equal(loaded.state.enabled, false);
    assert.deepEqual(loaded.state.sites, { 'example.com': { mode: 'off' } });
    assert.deepEqual(loaded.state.custom.network, ['||ads.example^']);
    assert.equal(fs.readdirSync(dir).filter(f => f.endsWith('.tmp')).length, 0);

    // atomicWriteFileSync creates parent dirs and leaves no temp files.
    const nested = path.join(dir, 'a', 'b', 'file.txt');
    atomicWriteFileSync(nested, 'hello');
    assert.equal(fs.readFileSync(nested, 'utf8'), 'hello');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('list downloads validate redirected URLs and enforce size limits/timeouts', async () => {
  const dir = tmpDir();
  try {
    const lm = new ListManager({
      dataDir: dir,
      fetchImpl: async url => fakeResponse('||ads.example^\n', { url: 'http://evil.example/list.txt' }),
    });
    const state = defaultState();
    const r = await lm.addUserList(state, 'https://lists.example.com/redirect.txt');
    assert.equal(r.ok, true);
    assert.match(r.warning, /redirected to disallowed URL/i);
    assert.equal(r.entry.ruleCount, 0);

    const lmBig = new ListManager({
      dataDir: dir,
      fetchImpl: async () => fakeResponse('||x^\n', { headers: { 'content-length': String(10 * 1024 * 1024) } }),
    });
    const big = await lmBig.addUserList(defaultState(), 'https://lists.example.com/big.txt');
    assert.equal(big.ok, true);
    assert.match(big.warning, /too large/i);

    const lmTimeout = new ListManager({
      dataDir: dir, timeoutMs: 40,
      fetchImpl: () => new Promise(() => {}),
    });
    const to = await lmTimeout.addUserList(defaultState(), 'https://lists.example.com/slow.txt');
    assert.equal(to.ok, true);
    assert.match(to.warning, /timed out/i);

    // Rejects non-https URLs before fetching.
    let called = false;
    const lmHttp = new ListManager({ dataDir: dir, fetchImpl: async () => { called = true; return fakeResponse(''); } });
    const http = await lmHttp.addUserList(defaultState(), 'http://lists.example.com/http.txt');
    assert.equal(http.ok, false);
    assert.equal(called, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('downloaded lists are cached atomically and work offline from cache', async () => {
  const dir = tmpDir();
  try {
    const listText = '! custom offline list\n||offline-ads.example^\nnews.example##.offline-ad\n';
    const online = new ListManager({
      dataDir: dir, now: () => 1700000000000,
      fetchImpl: async url => fakeResponse(listText, { url }),
    });
    const state = defaultState();
    const added = await online.addUserList(state, 'https://lists.example.com/custom.txt');
    assert.equal(added.ok, true);
    assert.equal(added.entry.id, 'user-' + require('node:crypto').createHash('sha1').update('https://lists.example.com/custom.txt').digest('hex').slice(0, 12));
    assert.equal(added.entry.lastUpdated, 1700000000000);
    assert.equal(added.entry.ruleCount, 2);

    const cacheDir = path.join(dir, 'adblock-cache');
    const files = fs.readdirSync(cacheDir);
    assert.ok(files.includes(`list-${added.entry.id}.txt`));
    assert.ok(files.includes(`list-${added.entry.id}.compiled.json`));
    assert.equal(files.filter(f => f.endsWith('.tmp')).length, 0);

    // Offline manager compiles from the cached text + compiled cache.
    const offline = new ListManager({
      dataDir: dir,
      fetchImpl: async () => { throw new Error('network offline'); },
    });
    const compiled = offline.getCompiledLists(state);
    assert.equal(compiled.length, state.lists.length);
    const customCompiled = compiled.find(l => l.id === added.entry.id);
    assert.ok(customCompiled.networkRules.length >= 1);
    assert.ok(customCompiled.cosmeticRules.length >= 1);

    const engine = new AdblockEngine({ whitelistCheck: () => false });
    engine.rebuild({ enabled: true, sites: {}, lists: compiled });
    const d = engine.decideNetwork({
      url: 'https://offline-ads.example/a.js', host: 'offline-ads.example',
      pageHost: 'news.example', resourceType: 'script',
    });
    assert.equal(d.action, 'cancel');
    assert.ok(engine.getCosmetic('news.example').selectors.includes('.offline-ad'));

    const upd = await offline.updateAll(state);
    assert.equal(upd.length >= 1, true);
    assert.ok(upd.every(r => r.ok === false));

    // End-to-end manager survives restart offline using cached rules.
    const manager1 = createManager({
      dataDir: dir, debounceMs: 0,
      fetchImpl: async url => fakeResponse('||offline-restart.example^\n', { url }),
    }).init();
    const add2 = await manager1.addUserList('https://lists.example.com/restart.txt');
    assert.equal(add2.ok, true);
    assert.deepEqual(manager1.handleRequest({
      url: 'https://offline-restart.example/ad.js', resourceType: 'script', webContentsId: 1,
    }, { pageHost: 'news.example' }), { cancel: true });
    manager1.dispose();

    const manager2 = createManager({
      dataDir: dir, debounceMs: 0,
      fetchImpl: async () => { throw new Error('offline'); },
    }).init();
    assert.deepEqual(manager2.handleRequest({
      url: 'https://offline-restart.example/ad.js', resourceType: 'script', webContentsId: 2,
    }, { pageHost: 'news.example' }), { cancel: true });
    manager2.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('network check performance: p50 and p99 stay below 1 ms with indexed matchers', t => {
  const dir = tmpDir();
  try {
    const manager = createManager({ dataDir: dir, debounceMs: 0 }).init();
    const uiLists = manager.getStateForUI().lists;
    assert.ok(uiLists.length >= 4);
    assert.ok(uiLists.every(l => l.ruleCount > 0), 'seed lists have rules');
    assert.deepEqual(uiLists.map(l => l.categoryLabel), [
      'Ads', 'Privacy / Trackers', 'Annoyances / Cookie Notices', 'Anti-Adblock / uBlock filters',
    ]);

    // Build an engine with all built-in seeds plus a few thousand synthetic
    // rules to exercise the host/token indices under a realistic rule count.
    const syntheticLines = [];
    for (let i = 0; i < 3000; i++) {
      syntheticLines.push(`||adhost${i}.synthetic.example^$script,third-party`);
      if (i % 100 === 0) syntheticLines.push(`@@||adhost${i}.synthetic.example/ok.js$script`);
    }
    const synthetic = parseRules(syntheticLines);
    const lists = BUILTIN_LISTS.map(b => {
      const parsed = parseRules(SEED_RULES[b.id].split(/\r?\n/));
      return { id: b.id, enabled: true, version: 'seed', networkRules: parsed.network.rules, cosmeticRules: parsed.cosmetic.rules };
    });
    lists.push({ id: 'synthetic', enabled: true, version: 's1', networkRules: synthetic.network.rules, cosmeticRules: synthetic.cosmetic.rules });
    assert.ok(lists.reduce((n, l) => n + l.networkRules.length, 0) > 3000);

    const engine = new AdblockEngine({ whitelistCheck: () => false });
    engine.rebuild({ enabled: true, sites: {}, lists });

    const cases = [
      { url: 'https://ad.doubleclick.net/banner.js', host: 'ad.doubleclick.net', pageHost: 'news.example', resourceType: 'script' }, // surrogate
      { url: 'https://www.google-analytics.com/collect', host: 'www.google-analytics.com', pageHost: 'news.example', resourceType: 'xhr' }, // surrogate
      { url: 'https://ads.plain.example/a.js', host: 'ads.plain.example', pageHost: 'news.example', resourceType: 'script' }, // allow
      { url: 'https://cdn.news.example/app.js', host: 'cdn.news.example', pageHost: 'news.example', resourceType: 'script' }, // allow (first-party)
      { url: 'https://www.youtube.com/watch?v=1', host: 'www.youtube.com', pageHost: 'news.example', resourceType: 'script' }, // cancel
      { url: 'https://adhost1500.synthetic.example/ad.js', host: 'adhost1500.synthetic.example', pageHost: 'news.example', resourceType: 'script' }, // synthetic cancel
      { url: 'https://adhost1500.synthetic.example/ok.js', host: 'adhost1500.synthetic.example', pageHost: 'news.example', resourceType: 'script' }, // synthetic exception allow
      { url: 'https://www.googletagmanager.com/gtm.js?id=GTM-1', host: 'www.googletagmanager.com', pageHost: 'news.example', resourceType: 'script' }, // surrogate
    ];
    for (let i = 0; i < 300; i++) engine.decideNetwork(cases[i % cases.length]);

    const N = 4000;
    const samples = new Array(N);
    for (let i = 0; i < N; i++) {
      const c = cases[i % cases.length];
      const start = performance.now();
      engine.decideNetwork(c);
      samples[i] = performance.now() - start;
    }
    samples.sort((a, b) => a - b);
    const p50 = samples[Math.floor(N * 0.5)];
    const p99 = samples[Math.floor(N * 0.99)];
    const p999 = samples[Math.floor(N * 0.999)];
    t.diagnostic(`network check p50=${p50.toFixed(4)} ms p99=${p99.toFixed(4)} ms p99.9=${p999.toFixed(4)} ms (N=${N})`);
    assert.ok(p50 < 1, `p50 ${p50}ms must be < 1ms`);
    assert.ok(p99 < 1, `p99 ${p99}ms must be < 1ms`);

    // Cosmetic CSS is compiled once per hostname/revision and cached by reference.
    manager.setCustomRules('cosmetic', 'news.example##.ad-slot');
    const c1 = manager.getPageConfig('https://news.example/a');
    const c2 = manager.getPageConfig('https://news.example/b');
    assert.strictEqual(c1, c2);
    assert.match(c1.cosmetic.css, /\.ad-slot\{display:none!important;height:0!important;overflow:hidden!important;\}/);
    manager.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
