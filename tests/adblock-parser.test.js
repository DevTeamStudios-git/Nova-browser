'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  parseNetworkRule, parseCosmeticRule, parseRules, classifyLine,
  validateCustomLines, validateSelector,
} = require('../adblock/parser');
const { AdblockEngine, NetworkRuleset } = require('../adblock/engine');

function ctxFor(url, pageHost, resourceType = 'script', host) {
  const u = new URL(url);
  const h = host || u.hostname.toLowerCase();
  const { isThirdParty } = require('../adblock/util');
  return {
    url, host: h, pageHost, resourceType,
    thirdParty: isThirdParty(h, pageHost), isMainFrame: resourceType === 'document',
  };
}

test('network anchors, exceptions, and regex semantics', () => {
  const domain = parseNetworkRule('||ads.example.com^');
  assert.equal(domain.ok, true);
  assert.equal(domain.rule.domainAnchor, true);
  assert.equal(domain.rule.exception, false);
  assert.equal(domain.rule.surrogateCategory, null);
  const re = new RegExp(domain.rule.regexSource, domain.rule.regexFlags);
  assert.match('https://ads.example.com/banner.js', re);
  assert.match('https://sub.ads.example.com/banner.js', re);
  assert.doesNotMatch('https://notads.example.com/banner.js', re);
  assert.doesNotMatch('https://example.com/ads.example.com', re);

  const prefix = parseNetworkRule('|https://tracker.example/pixel');
  assert.equal(prefix.ok, true);
  const pre = new RegExp(prefix.rule.regexSource, prefix.rule.regexFlags);
  assert.match('https://tracker.example/pixel.gif', pre);
  assert.doesNotMatch('https://cdn.example/?u=https://tracker.example/pixel', pre);

  const suffix = parseNetworkRule('|https://cdn.example/ad.js|');
  assert.equal(suffix.ok, true);
  const suf = new RegExp(suffix.rule.regexSource, suffix.rule.regexFlags);
  assert.match('https://cdn.example/ad.js', suf);
  assert.doesNotMatch('https://cdn.example/ad.js?x=1', suf);

  const ex = parseNetworkRule('@@||example.com^$script');
  assert.equal(ex.ok, true);
  assert.equal(ex.rule.exception, true);
  assert.deepEqual(ex.rule.options.types, ['script']);

  const bad = parseNetworkRule('||example.com^$redirect=noopjs');
  assert.equal(bad.ok, false);
  assert.equal(bad.skipped, true);
});

test('resource-type, party and domain options filter matches', () => {
  const scriptOnly = parseNetworkRule('||cdn.example^$script,third-party');
  assert.equal(scriptOnly.ok, true);
  const ruleset = new NetworkRuleset([scriptOnly.rule]);
  assert.ok(ruleset.match(ctxFor('https://cdn.example/a.js', 'news.example', 'script')));
  assert.equal(ruleset.match(ctxFor('https://cdn.example/a.js', 'news.example', 'image')), null);
  assert.equal(ruleset.match(ctxFor('https://cdn.example/a.js', 'cdn.example', 'script')), null);

  const negated = parseNetworkRule('||cdn.example^$~script,~image');
  const negSet = new NetworkRuleset([negated.rule]);
  assert.equal(negSet.match(ctxFor('https://cdn.example/a.js', 'news.example', 'script')), null);
  assert.equal(negSet.match(ctxFor('https://cdn.example/a.js', 'news.example', 'image')), null);
  assert.ok(negSet.match(ctxFor('https://cdn.example/a.css', 'news.example', 'stylesheet')));

  const firstParty = parseNetworkRule('||cdn.example^$first-party');
  const fpSet = new NetworkRuleset([firstParty.rule]);
  assert.ok(fpSet.match(ctxFor('https://cdn.example/a.js', 'cdn.example', 'script')));
  assert.equal(fpSet.match(ctxFor('https://cdn.example/a.js', 'news.example', 'script')), null);

  const scoped = parseNetworkRule('||ads.example^$domain=news.example|~sub.news.example');
  assert.equal(scoped.ok, true);
  assert.deepEqual(scoped.rule.options.domains.include, ['news.example']);
  assert.deepEqual(scoped.rule.options.domains.exclude, ['sub.news.example']);
  const scopedSet = new NetworkRuleset([scoped.rule]);
  assert.ok(scopedSet.match(ctxFor('https://ads.example/x.js', 'news.example', 'script')));
  assert.equal(scopedSet.match(ctxFor('https://ads.example/x.js', 'sub.news.example', 'script')), null);
  assert.equal(scopedSet.match(ctxFor('https://ads.example/x.js', 'other.example', 'script')), null);

  const xhrAlias = parseNetworkRule('||api.example^$xmlhttprequest');
  assert.equal(xhrAlias.ok, true);
  assert.deepEqual(xhrAlias.rule.options.types, ['xhr', 'fetch']);
  const xhrSet = new NetworkRuleset([xhrAlias.rule]);
  assert.ok(xhrSet.match(ctxFor('https://api.example/x', 'news.example', 'xhr')));
  assert.ok(xhrSet.match(ctxFor('https://api.example/x', 'news.example', 'fetch')));
  assert.equal(xhrSet.match(ctxFor('https://api.example/x', 'news.example', 'script')), null);

  const caseRule = parseNetworkRule('||cdn.example/Ad.JS$match-case');
  const caseSet = new NetworkRuleset([caseRule.rule]);
  assert.ok(caseSet.match(ctxFor('https://cdn.example/Ad.JS', 'news.example', 'script')));
  assert.equal(caseSet.match(ctxFor('https://cdn.example/ad.js', 'news.example', 'script')), null);
});

test('cosmetic rules: host scoping, global allowlist, exceptions and unsafe selectors', () => {
  const host = parseCosmeticRule('example.com##.ad-slot');
  assert.equal(host.ok, true);
  assert.equal(host.rule.exception, false);
  assert.deepEqual(host.rule.domains.include, ['example.com']);
  assert.equal(host.rule.selector, '.ad-slot');

  const negated = parseCosmeticRule('example.com,~sub.example.com##.promo-box');
  assert.equal(negated.ok, true);
  assert.deepEqual(negated.rule.domains.include, ['example.com']);
  assert.deepEqual(negated.rule.domains.exclude, ['sub.example.com']);

  const exception = parseCosmeticRule('example.com#@#.ad-slot');
  assert.equal(exception.ok, true);
  assert.equal(exception.rule.exception, true);

  // Generic global selector in a remote list is only accepted if allowlisted.
  const genericBlocked = parseCosmeticRule('##.totally-random-thing');
  assert.equal(genericBlocked.ok, false);
  assert.equal(genericBlocked.skipped, true);
  const genericAllowed = parseCosmeticRule('##.adsbox');
  assert.equal(genericAllowed.ok, true);
  assert.equal(genericAllowed.rule.domains.global, true);

  // User custom rules may opt into global selectors, but never unsafe CSS.
  const customGlobal = parseCosmeticRule('##.my-custom-ad', { custom: true });
  assert.equal(customGlobal.ok, true);
  const unsafe = parseCosmeticRule('example.com##body', { custom: true });
  assert.equal(unsafe.ok, false);
  assert.match(unsafe.error, /broad/i);
  const braces = parseCosmeticRule('example.com##div{color:red}', { custom: true });
  assert.equal(braces.ok, false);
  const jscript = parseCosmeticRule('example.com##a[href="javascript:alert(1)"]', { custom: true });
  assert.equal(jscript.ok, false);

  // Picker chain syntax is accepted for plain/shadow/iframe segments.
  assert.equal(validateSelector('div.ad >>> shadow(.inner)'), '');
  assert.equal(validateSelector('#a >>> iframe(#f) >>> shadow(.x)'), '');
  assert.equal(validateSelector('div > .ad'), '');
  assert.notEqual(validateSelector('div >>> '), '');
  assert.notEqual(validateSelector('div##{{{'), '');
});

test('classifyLine and parseRules classify comments, network and cosmetic lines', () => {
  assert.equal(classifyLine('').type, 'blank');
  assert.equal(classifyLine('! comment').type, 'comment');
  assert.equal(classifyLine('[Adblock Plus 2.0]').type, 'comment');
  assert.equal(classifyLine('@@||example.com^').type, 'network');
  assert.equal(classifyLine('example.com##.ad').type, 'cosmetic');
  assert.equal(classifyLine('example.com#@#.ad').type, 'cosmetic');
  assert.equal(classifyLine('example.com#?#.ad:has(> a)').type, 'unsupported-cosmetic');

  const parsed = parseRules([
    '! title',
    '||ads.example^$script',
    '@@||ads.example/ok.js$script',
    'news.example##.ad-box',
    '##.random-not-allowed',
    'example.com#?#.x:has(a)',
  ], { custom: false });
  assert.equal(parsed.network.rules.length, 2);
  assert.equal(parsed.network.rules[1].exception, true);
  assert.equal(parsed.cosmetic.rules.length, 1);
  assert.equal(parsed.errors.length, 0);
});

test('validateCustomLines reports errors with 1-based line numbers', () => {
  const net = validateCustomLines('network', '||ads.example^\nnot a valid $option=1\n||tracker.example^$third-party');
  assert.equal(net.ok, false);
  assert.equal(net.errors.length, 1);
  assert.equal(net.errors[0].line, 2);
  assert.match(net.errors[0].message, /Line 2/);
  assert.equal(net.count, 2);

  const cosmetic = validateCustomLines('cosmetic', 'example.com##.ad-slot\n\nbadselector##div[');
  assert.equal(cosmetic.ok, false);
  assert.equal(cosmetic.errors[0].line, 3);
  assert.equal(cosmetic.count, 1);

  const ok = validateCustomLines('cosmetic', 'example.com##.ad-slot\n##.my-ad');
  assert.equal(ok.ok, true);
  assert.equal(ok.count, 2);
});

test('engine rebuild compiles list rules and cosmetic lists for the given host', () => {
  const parsed = parseRules(['||ads.example^', 'news.example##.ad-box', 'news.example#@#.ad-box']);
  const engine = new AdblockEngine();
  engine.rebuild({
    enabled: true,
    sites: {},
    lists: [{
      id: 'test', enabled: true, version: 'v1',
      networkRules: parsed.network.rules,
      cosmeticRules: parsed.cosmetic.rules,
    }],
  });
  const d = engine.decideNetwork({ url: 'https://ads.example/a.js', host: 'ads.example', pageHost: 'news.example', resourceType: 'script' });
  assert.equal(d.action, 'cancel');
  assert.equal(d.source, 'list');
  const cosmetic = engine.getCosmetic('news.example');
  assert.equal(cosmetic.selectors.length, 0);
  assert.equal(cosmetic.css, '');
});
