'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { buildStealthScript } = require('../adblock/stealth');

function makePageContext() {
  const ctx = {
    console, Date, Promise, WeakMap,
  };
  vm.createContext(ctx);
  vm.runInContext(`
    this.window = this;
    this.self = this;
    class HTMLElement {
      constructor() {
        this.nodeType = 1;
        this.className = '';
        this.id = '';
        this.tagName = 'DIV';
        this._attrs = {};
      }
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null;
      }
      get offsetHeight() { return 0; }
      get offsetWidth() { return 0; }
      get clientHeight() { return 0; }
      get clientWidth() { return 0; }
      getBoundingClientRect() {
        return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
      }
    }
    this.HTMLElement = HTMLElement;
    this.__nativeGCS = function(el, pseudo) {
      return { display: 'none', visibility: 'hidden', opacity: '0' };
    };
    this.getComputedStyle = this.__nativeGCS;
  `, ctx);
  return ctx;
}

function runStealth(ctx, mode) {
  vm.runInContext(buildStealthScript({ mode }), ctx);
}

test('standard stealth makes bait elements look visible without hiding real elements', () => {
  const ctx = makePageContext();
  runStealth(ctx, 'standard');
  const out = vm.runInContext(`(() => {
    const bait1 = new HTMLElement(); bait1.className = 'adsbox';
    const bait2 = new HTMLElement(); bait2.id = 'ad-banner';
    const bait3 = new HTMLElement(); bait3.tagName = 'INS'; bait3.className = 'adsbygoogle';
    bait3._attrs['data-ad-slot'] = '123';
    const plain = new HTMLElement(); plain.className = 'article-body';
    const rect1 = bait1.getBoundingClientRect(), rect2 = plain.getBoundingClientRect();
    return {
      bait1: [bait1.offsetHeight, bait1.clientHeight, bait1.offsetWidth, bait1.clientWidth],
      bait2: [bait2.offsetHeight, bait2.clientHeight],
      bait3: [bait3.offsetHeight, bait3.clientHeight],
      plain: [plain.offsetHeight, plain.clientHeight, plain.offsetWidth, plain.clientWidth],
      rect1: [rect1.width, rect1.height],
      rect2: [rect2.width, rect2.height],
      computedStandard: getComputedStyle(bait1).display,
    };
  })()`, ctx);
  assert.deepEqual([...out.bait1], [10, 10, 10, 10]);
  assert.deepEqual([...out.bait2], [10, 10]);
  assert.deepEqual([...out.bait3], [10, 10]);
  assert.deepEqual([...out.plain], [0, 0, 0, 0]);
  assert.deepEqual([...out.rect1], [10, 10]);
  assert.deepEqual([...out.rect2], [0, 0]);
  assert.equal(out.computedStandard, 'none');
});

test('standard stealth defines ad globals as harmless no-ops that never throw', () => {
  const ctx = makePageContext();
  runStealth(ctx, 'standard');
  assert.doesNotThrow(() => vm.runInContext(`(() => {
    const a = window.adsbygoogle.push({});
    const b = window.adsbygoogle.push(['enableads']);
    window.ga('create', 'UA-1', 'auto');
    window.ga('send', 'pageview');
    window.gtag('config', 'G-1');
    window.gtag('event', 'test');
    window._gaq.push(['_setAccount', 'UA-1']);
    window._gaq.push(['_trackPageview']);
    window.dataLayer.push({ event: 'conversion' });
    window.googletag.cmd.push(function() {});
    const slot = window.googletag.defineSlot('/1/ad', [300, 250], 'div');
    slot.addService(window.googletag.pubads());
    window.googletag.pubads().refresh();
    window.googletag.display('div');
    window.googletag.enableServices();
    window.googletag.sizeMapping().addSize([0, 0], [300, 250]).build();
    if (a !== undefined || b !== undefined) throw new Error('push returned a value');
  })()`, ctx));
  const checks = vm.runInContext(`({
    adsbygooglePush: typeof window.adsbygoogle.push,
    ga: typeof window.ga,
    gtag: typeof window.gtag,
    gaqPush: typeof window._gaq.push,
    dataLayerPush: typeof window.dataLayer.push,
    dataLayerLength: window.dataLayer.length,
    gaqLength: window._gaq.length,
    googletag: typeof window.googletag,
    googletagCmd: typeof window.googletag.cmd.push,
    googletagPubads: typeof window.googletag.pubads().refresh,
    standardNoFbq: typeof window.fbq,
    standardNoClarity: typeof window.clarity,
  })`, ctx);
  assert.equal(checks.adsbygooglePush, 'function');
  assert.equal(checks.ga, 'function');
  assert.equal(checks.gtag, 'function');
  assert.equal(checks.gaqPush, 'function');
  assert.equal(checks.dataLayerPush, 'function');
  assert.equal(checks.dataLayerLength, 0);
  assert.equal(checks.gaqLength, 0);
  assert.equal(checks.googletag, 'object');
  assert.equal(checks.googletagCmd, 'function');
  assert.equal(checks.googletagPubads, 'function');
  assert.equal(checks.standardNoFbq, 'undefined');
  assert.equal(checks.standardNoClarity, 'undefined');
});

test('patched functions, getters and descriptors look native', () => {
  const ctx = makePageContext();
  runStealth(ctx, 'standard');
  const out = vm.runInContext(`(() => {
    const descH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    const descRect = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect');
    const descTS = Object.getOwnPropertyDescriptor(Function.prototype, 'toString');
    const el = new HTMLElement(); el.className = 'adsbox';
    const getterSrc = descH.get.toString();
    const rectSrc = descRect.value.toString();
    const tsSrc = Function.prototype.toString.toString();
    const gaSrc = window.ga.toString();
    const gtagSrc = window.gtag.toString();
    const normalSrc = Function.prototype.toString.call(Math.max);
    const err = new Error('test');
    return {
      descH: { enumerable: descH.enumerable, configurable: descH.configurable, hasGet: typeof descH.get === 'function', hasSet: !!descH.set },
      descRect: { enumerable: descRect.enumerable, configurable: descRect.configurable, writable: descRect.writable },
      descTS: { enumerable: descTS.enumerable, configurable: descTS.configurable, writable: descTS.writable },
      getterSrc, rectSrc, tsSrc, gaSrc, gtagSrc, normalSrc,
      stack: String(err.stack || ''),
    };
  })()`, ctx);

  assert.equal(out.descH.enumerable, false);
  assert.equal(out.descH.configurable, true);
  assert.equal(out.descH.hasGet, true);
  assert.equal(out.descH.hasSet, false);
  assert.equal(out.descRect.enumerable, false);
  assert.equal(out.descRect.configurable, true);
  assert.equal(out.descRect.writable, true);
  assert.equal(out.descTS.enumerable, false);
  assert.equal(out.descTS.configurable, true);
  assert.equal(out.descTS.writable, true);

  const nativeGetterRe = /^function get [A-Za-z0-9_$]+\(\) \{ \[native code\] \}$/;
  const nativeFnRe = /^function(?: [A-Za-z0-9_$]+)?\(\) \{ \[native code\] \}$/;
  assert.match(out.getterSrc, nativeGetterRe);
  assert.match(out.rectSrc, nativeFnRe);
  assert.match(out.tsSrc, nativeFnRe);
  assert.match(out.gaSrc, nativeFnRe);
  assert.match(out.gtagSrc, nativeFnRe);
  assert.equal(out.normalSrc, 'function max() { [native code] }');
  for (const src of [out.getterSrc, out.rectSrc, out.tsSrc, out.gaSrc, out.gtagSrc]) {
    assert.doesNotMatch(src, /installStealth|isBait|nativeMap|preload|nova|evalmachine/i);
  }
  assert.doesNotMatch(out.stack, /stealth\.js|preload-page|nova-adblock/i);
});

test('stealth injects no visible window markers or leaked globals', () => {
  const ctx = makePageContext();
  runStealth(ctx, 'standard');
  const keys = vm.runInContext('Object.getOwnPropertyNames(window)', ctx);
  for (const key of keys) {
    assert.doesNotMatch(key, /__nova|nova.*adblock|adblock.*nova|nova.*shield|installStealth|nativeMap|isBait/i, key);
  }
  const res = vm.runInContext(`({
    marker: typeof window.__novaAdblock,
    marker2: typeof window.__novaAdblockActive,
    marker3: typeof window.__novaShield,
    installStealth: typeof window.installStealth,
  })`, ctx);
  assert.equal(res.marker, 'undefined');
  assert.equal(res.marker2, 'undefined');
  assert.equal(res.marker3, 'undefined');
  assert.equal(res.installStealth, 'undefined');
});

test('aggressive mode adds extra stubs and bait computed-style neutralization', () => {
  const ctx = makePageContext();
  runStealth(ctx, 'aggressive');
  assert.doesNotThrow(() => vm.runInContext(`(() => {
    window.fbq('init', '123'); window.fbq('track', 'PageView'); window.fbq.callMethod.call(window.fbq, 'track', 'x');
    window.FB.init({ appId: '1' }); window.FB.api('/me'); window.FB.getLoginStatus();
    window.pintrk('track', 'PageVisit'); window.pintrk.queue.push({});
    window.ttq.load('1'); window.ttq.page(); window.ttq.track('x');
    window.clarity('identify', '1'); window.hj('trigger', 'x');
    window._linkedin_data_partner_ids.push('1');
    window.__cmp('getCmpData');
    window.OneSignal.push(['init', {}]);
    let tcfResult = null, gppResult = null;
    window.__tcfapi('addEventListener', 2, function(data, ok) { tcfResult = [data && data.gdprApplies, ok]; });
    window.__gpp('ping', null, function(data, ok) { gppResult = [data && data.gppVersion, ok]; });
    if (!tcfResult || tcfResult[0] !== false || !gppResult || gppResult[0] !== '1.1') throw new Error('cmp callback failed');
  })()`, ctx));

  const out = vm.runInContext(`(() => {
    const bait = new HTMLElement(); bait.className = 'adsbox';
    const plain = new HTMLElement(); plain.className = 'content';
    const cb = getComputedStyle(bait);
    const cp = getComputedStyle(plain);
    return {
      fbq: typeof window.fbq, FB: typeof window.FB, pintrk: typeof window.pintrk,
      ttq: typeof window.ttq, clarity: typeof window.clarity, hj: typeof window.hj,
      linkedin: Array.isArray(window._linkedin_data_partner_ids),
      tcf: typeof window.__tcfapi, cmp: typeof window.__cmp, gpp: typeof window.__gpp,
      onesignal: typeof window.OneSignal,
      baitStyle: [cb.display, cb.visibility, cb.opacity],
      plainStyle: [cp.display, cp.visibility, cp.opacity],
      gcsSrc: getComputedStyle.toString(),
      fbqSrc: window.fbq.toString(),
    };
  })()`, ctx);
  assert.equal(out.fbq, 'function');
  assert.equal(out.FB, 'object');
  assert.equal(out.pintrk, 'function');
  assert.equal(out.ttq, 'object');
  assert.equal(out.clarity, 'function');
  assert.equal(out.hj, 'function');
  assert.equal(out.linkedin, true);
  assert.equal(out.tcf, 'function');
  assert.equal(out.cmp, 'function');
  assert.equal(out.gpp, 'function');
  assert.equal(out.onesignal, 'object');
  assert.deepEqual([...out.baitStyle], ['block', 'visible', '1']);
  assert.deepEqual([...out.plainStyle], ['none', 'hidden', '0']);
  assert.equal(out.gcsSrc, 'function getComputedStyle() { [native code] }');
  assert.equal(out.fbqSrc, 'function fbq() { [native code] }');
});
