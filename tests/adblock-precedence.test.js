'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseRules } = require('../adblock/parser');
const { AdblockEngine } = require('../adblock/engine');
const { createManager, WHITELIST } = require('../adblock');

function list(id, lines, enabled = true) {
  const parsed = parseRules(lines);
  return {
    id, enabled, version: 'v1',
    networkRules: parsed.network.rules,
    cosmeticRules: parsed.cosmetic.rules,
  };
}

function custom(lines) {
  const parsed = parseRules(lines, { custom: true });
  return { network: parsed.network.rules, cosmetic: parsed.cosmetic.rules };
}

function decide(engine, url, pageHost, resourceType = 'script', host) {
  const u = new URL(url);
  return engine.decideNetwork({
    url, host: host || u.hostname.toLowerCase(), pageHost,
    resourceType, isMainFrame: resourceType === 'document',
  });
}

test('full precedence order: custom > site Off > filter lists > WHITELIST > default allow', () => {
  const c = custom(['||custom-blocked.example^', '@@||list-blocked.example^']);
  const engine = new AdblockEngine({ whitelistCheck: h => ['youtube.com', 'cdn.jsdelivr.net'].includes(h) || h.endsWith('.youtube.com') });
  engine.rebuild({
    enabled: true,
    sites: {
      'off-site.example': { mode: 'off' },
      'custom-off-site.example': { mode: 'off' },
    },
    lists: [
      list('ads', [
        '||list-blocked.example^',
        '||shared.example^',
        '@@||shared.example/allowed.js',
        '||youtube.com^',
        '||custom-blocked.example^',
      ]),
    ],
    customNetwork: c.network,
    customCosmetic: c.cosmetic,
  });

  // Rank 1: explicit custom block beats even site mode Off.
  let d = decide(engine, 'https://custom-blocked.example/ad.js', 'custom-off-site.example', 'script');
  assert.equal(d.action, 'cancel');
  assert.equal(d.reason, undefined);
  assert.equal(d.source, 'custom');

  // Rank 1 exception: custom @@ allow beats a matching filter-list block.
  d = decide(engine, 'https://list-blocked.example/ad.js', 'off-site.example', 'script');
  // Site Off is below custom, but custom exception returns allow before Off is checked.
  assert.equal(d.action, 'allow');
  assert.equal(d.reason, 'custom-exception');
  d = decide(engine, 'https://list-blocked.example/ad.js', 'news.example', 'script');
  assert.equal(d.action, 'allow');
  assert.equal(d.reason, 'custom-exception');

  // Rank 2: site mode Off short-circuits filter lists, even whitelisted misses.
  d = decide(engine, 'https://list-blocked.example/ad.js', 'off-site.example', 'script');
  // custom exception matched first above; test a URL with no custom rule.
  d = decide(engine, 'https://shared.example/tracker.js', 'off-site.example', 'script');
  assert.equal(d.action, 'allow');
  assert.equal(d.reason, 'site-off');
  // Off also overrides an otherwise whitelisted request and an otherwise default-allowed request.
  d = decide(engine, 'https://cdn.jsdelivr.net/pkg.js', 'off-site.example', 'script');
  assert.equal(d.action, 'allow');
  assert.equal(d.reason, 'site-off');
  d = decide(engine, 'https://random.example/x.js', 'off-site.example', 'script');
  assert.equal(d.action, 'allow');
  assert.equal(d.reason, 'site-off');

  // Rank 3/4: site mode (non-Off) applies list rules; @@ exception overrides within same list.
  d = decide(engine, 'https://shared.example/tracker.js', 'news.example', 'script');
  assert.equal(d.action, 'cancel');
  assert.equal(d.listId, 'ads');
  d = decide(engine, 'https://shared.example/allowed.js', 'news.example', 'script');
  assert.equal(d.action, 'allow');
  assert.equal(d.reason, 'list-exception');
  assert.equal(d.listId, 'ads');

  // Rank 4 before rank 5: an explicit list rule still matches a WHITELIST host;
  // WHITELIST only wins when no rule matched.
  d = decide(engine, 'https://youtube.com/watch', 'news.example', 'script');
  assert.equal(d.action, 'cancel');
  d = decide(engine, 'https://cdn.jsdelivr.net/pkg.js', 'news.example', 'script');
  assert.equal(d.action, 'allow');
  assert.equal(d.reason, 'whitelist');

  // Rank 6: default allow for unmatched, non-whitelisted requests.
  d = decide(engine, 'https://random.example/x.js', 'news.example', 'script');
  assert.equal(d.action, 'allow');
  assert.equal(d.reason, 'default');
});

test('list UI order decides between conflicting lists and exceptions', () => {
  const firstWins = new AdblockEngine({ whitelistCheck: () => false });
  firstWins.rebuild({
    enabled: true, sites: {},
    lists: [
      list('ads', ['||shared.example^']),
      list('privacy', ['@@||shared.example^']),
    ],
  });
  let d = decide(firstWins, 'https://shared.example/a.js', 'news.example');
  assert.equal(d.action, 'cancel');
  assert.equal(d.listId, 'ads');

  const exceptionFirst = new AdblockEngine({ whitelistCheck: () => false });
  exceptionFirst.rebuild({
    enabled: true, sites: {},
    lists: [
      list('ads', ['@@||shared.example^']),
      list('privacy', ['||shared.example^']),
    ],
  });
  d = decide(exceptionFirst, 'https://shared.example/a.js', 'news.example');
  assert.equal(d.action, 'allow');
  assert.equal(d.reason, 'list-exception');
  assert.equal(d.listId, 'ads');

  // Disabled lists are skipped.
  const disabledFirst = new AdblockEngine({ whitelistCheck: () => false });
  disabledFirst.rebuild({
    enabled: true, sites: {},
    lists: [
      list('ads', ['||shared.example^'], false),
      list('privacy', ['||shared.example^']),
    ],
  });
  d = decide(disabledFirst, 'https://shared.example/a.js', 'news.example');
  assert.equal(d.action, 'cancel');
  assert.equal(d.listId, 'privacy');
});

test('cosmetic precedence: custom rules win, exceptions remove list hides, Off still allows custom and picker', () => {
  const c = custom(['example.test##.custom-ad', 'example.test##.list-ad', 'example.test#@#.except-ad', 'example.test#@#.custom-ad']);
  const engine = new AdblockEngine({ whitelistCheck: () => false });
  engine.rebuild({
    enabled: true,
    sites: { 'off.test': { mode: 'off' } },
    lists: [
      list('ads', [
        'example.test,off.test##.list-ad',
        'example.test,off.test##.except-ad',
        'example.test,off.test##.lower-ad',
      ]),
      list('privacy', ['example.test,off.test#@#.lower-ad']),
    ],
    customNetwork: c.network,
    customCosmetic: c.cosmetic,
    picker: { 'picker.test': ['.picked-ad'] },
  });
  const cosmetic = engine.getCosmetic('example.test');
  // .list-ad comes from list but is re-added by custom hide (custom wins);
  // .custom-ad is explicitly excepted by custom so it is hidden.
  assert.ok(cosmetic.selectors.includes('.list-ad'));
  assert.equal(cosmetic.selectors.includes('.custom-ad'), false);
  assert.equal(cosmetic.selectors.includes('.except-ad'), false);
  assert.equal(cosmetic.selectors.includes('.lower-ad'), false);
  assert.match(cosmetic.css, /\.list-ad\{display:none!important;height:0!important;overflow:hidden!important;\}/);

  const offCosmetic = engine.getCosmetic('off.test');
  // In Off mode list rules (including list hides) do not apply, but custom
  // cosmetic rules and picker rules for that host still apply.
  assert.equal(offCosmetic.selectors.includes('.list-ad'), false);
  assert.equal(offCosmetic.selectors.includes('.except-ad'), false);
  assert.equal(offCosmetic.selectors.includes('.lower-ad'), false);
  const offCustomOnly = new AdblockEngine({ whitelistCheck: () => false });
  offCustomOnly.rebuild({
    enabled: true,
    sites: { 'off.test': { mode: 'off' } },
    lists: [list('ads', ['off.test##.list-only'])],
    customCosmetic: custom(['off.test##.custom-only']).cosmetic,
    picker: { 'off.test': ['.picked-ad'] },
  });
  const oc = offCustomOnly.getCosmetic('off.test');
  assert.ok(oc.selectors.includes('.custom-only'));
  assert.ok(oc.selectors.includes('.picked-ad'));
  assert.equal(oc.selectors.includes('.list-only'), false);

  const picked = engine.getCosmetic('picker.test');
  assert.ok(picked.selectors.includes('.picked-ad'));
});

test('global disable and site overrides apply across hosts and subdomains', () => {
  const engine = new AdblockEngine({ whitelistCheck: () => false });
  engine.rebuild({
    enabled: true,
    sites: { 'example.com': { mode: 'argh' } },
    lists: [list('ads', ['||ads.example^'])],
  });
  // Invalid mode in engine config is ignored -> default standard applies.
  assert.equal(decide(engine, 'https://ads.example/x.js', 'www.example.com').action, 'cancel');

  engine.rebuild({
    enabled: true,
    sites: { 'example.com': { mode: 'off' } },
    lists: [list('ads', ['||ads.example^'])],
  });
  assert.equal(decide(engine, 'https://ads.example/x.js', 'www.example.com').action, 'allow');

  engine.rebuild({ enabled: false, sites: {}, lists: [list('ads', ['||ads.example^'])] });
  const d = decide(engine, 'https://ads.example/x.js', 'news.example');
  assert.equal(d.action, 'allow');
  assert.equal(d.reason, 'disabled');
});

test('manager Off short-circuit applies to requests and page config while custom rules stay active', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-adblock-prec-'));
  try {
    const manager = createManager({ dataDir: dir, debounceMs: 0 }).init();
    manager.setSiteMode('siteoff.test', 'off');
    assert.equal(manager.handleRequest({
      url: 'https://doubleclick.net/ad.js', resourceType: 'script', webContentsId: 1,
    }, { pageHost: 'siteoff.test' }), null);
    assert.equal(manager.getPageConfig('https://siteoff.test/page').mode, 'off');
    assert.equal(manager.getPageConfig('https://siteoff.test/page').stealth, false);
    assert.equal(manager.getPageConfig('https://siteoff.test/page').stealthScript, '');

    // Custom rule wins over site Off.
    const res = manager.setCustomRules('network', '||ads.custom-off.test^');
    assert.equal(res.ok, true);
    const decision = manager.handleRequest({
      url: 'https://ads.custom-off.test/ad.js', resourceType: 'script', webContentsId: 1,
    }, { pageHost: 'siteoff.test' });
    assert.ok(decision && decision.cancel === true);

    // Custom cosmetic rule applies in Off mode.
    manager.setCustomRules('cosmetic', 'siteoff.test##.custom-ad');
    assert.match(manager.getPageConfig('https://siteoff.test/page').cosmetic.css, /\.custom-ad/);
    manager.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('whitelist includes media/auth CDNs and built-in seed lists do not block them', () => {
  assert.equal(WHITELIST.has('youtube.com'), true);
  assert.equal(WHITELIST.has('accounts.google.com'), true);
  const { SEED_RULES } = require('../adblock/builtin-lists');
  for (const seed of Object.values(SEED_RULES)) {
    for (const domain of ['youtube.com', 'googlevideo.com', 'accounts.google.com', 'supabase.co', 'jsdelivr.net']) {
      assert.doesNotMatch(seed, new RegExp('\\|\\|(?:[a-z0-9-]+\\.)*' + domain.replace('.', '\\.') + '\\^'));
    }
  }
});
