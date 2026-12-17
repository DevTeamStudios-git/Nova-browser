'use strict';

// Builds the page-world stealth script. `installStealth` MUST stay fully
// self-contained: its source is serialized with Function#toString and executed
// in the page's main world at document_start (no closure references, no
// require, no Electron APIs), and it must never leave a global marker.

function installStealth(cfg) {
  'use strict';
  var W = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
  if (!W) return;
  var aggressive = !!(cfg && cfg.mode === 'aggressive');
  var functionProto = Function.prototype;
  var originalToString = functionProto.toString;
  var nativeMap = new WeakMap();
  var hasWeakMap = typeof WeakMap === 'function';

  function markNative(fn, src) {
    try { if (hasWeakMap && typeof fn === 'function') nativeMap.set(fn, src); } catch (e) {}
    return fn;
  }
  function defineProp(obj, key, desc) {
    try { Object.defineProperty(obj, key, desc); return true; } catch (e) { return false; }
  }
  function nativeFn(fn, name) {
    var src = name ? ('function ' + name + '() { [native code] }') : 'function () { [native code] }';
    return markNative(fn, src);
  }
  function nativeGetter(fn, name) {
    return markNative(fn, 'function get ' + name + '() { [native code] }');
  }
  function noop() { return undefined; }
  function makeNoop(name) { return nativeFn(function () { return undefined; }, name || ''); }

  // ── Bait element detection ────────────────────────────────────────────────
  var BAIT_CLASS_RE = /(^|\s)(adsbox|adsbygoogle|ad-banner|ad-placement|advertisement|ad-slot|ad-container|ad-wrapper|ad-unit|ad-box|ad-label|ad-overlay|sponsored-ad|google-ads|ads-container)(\s|$)/;
  var BAIT_ID_RE = /^(ad-banner|ad-placement|ad-slot|ad-box|ads|google_ads_iframe|div-gpt-ad|ad-container|ad-wrapper)/i;

  function isBait(el) {
    if (!el || typeof el !== 'object' || el.nodeType !== 1) return false;
    try {
      var cls = typeof el.className === 'string' ? el.className : (el.getAttribute ? (el.getAttribute('class') || '') : '');
      if (cls && BAIT_CLASS_RE.test(cls)) return true;
      var id = typeof el.id === 'string' && el.id ? el.id : (el.getAttribute ? (el.getAttribute('id') || '') : '');
      if (id && BAIT_ID_RE.test(id)) return true;
      if (el.getAttribute) {
        if (el.getAttribute('data-ad-slot') != null || el.getAttribute('data-ad-client') != null) return true;
        var ifrTitle = el.getAttribute('aria-label');
        if (ifrTitle && /^advertisement$/i.test(ifrTitle)) return true;
      }
      if (el.tagName && String(el.tagName).toLowerCase() === 'ins' && cls && /\badsbygoogle\b/.test(cls)) return true;
    } catch (e) {}
    return false;
  }

  // ── Detector 1: bait elements must not look hidden ────────────────────────
  try {
    var HE = typeof HTMLElement !== 'undefined' ? HTMLElement.prototype : (typeof Element !== 'undefined' ? Element.prototype : null);
    if (HE) {
      ['offsetHeight', 'offsetWidth', 'clientHeight', 'clientWidth'].forEach(function (prop) {
        try {
          var desc = Object.getOwnPropertyDescriptor(HE, prop);
          if (!desc || typeof desc.get !== 'function') return;
          var nativeGet = desc.get;
          var patched = function () {
            var v = nativeGet.call(this);
            if ((v === 0 || v == null) && isBait(this)) return 10;
            return v;
          };
          var next = {};
          for (var k in desc) next[k] = desc[k];
          next.get = nativeGetter(patched, prop);
          defineProp(HE, prop, next);
        } catch (e) {}
      });

      try {
        var descRect = Object.getOwnPropertyDescriptor(HE, 'getBoundingClientRect');
        if (descRect && typeof descRect.value === 'function') {
          var nativeRect = descRect.value;
          var patchedRect = function () {
            var r = nativeRect.call(this);
            if (r && (r.width === 0 || r.height === 0) && isBait(this)) {
              try {
                var w = r.width || 10, h = r.height || 10;
                var fake = Object.create(Object.getPrototypeOf(r) || Object.prototype);
                try {
                  Object.defineProperties(fake, {
                    x: { value: r.x, enumerable: true }, y: { value: r.y, enumerable: true },
                    width: { value: w, enumerable: true }, height: { value: h, enumerable: true },
                    top: { value: r.top, enumerable: true }, left: { value: r.left, enumerable: true },
                    right: { value: r.left + w, enumerable: true }, bottom: { value: r.top + h, enumerable: true },
                  });
                } catch (e2) {
                  fake.x = r.x; fake.y = r.y; fake.width = w; fake.height = h;
                  fake.top = r.top; fake.left = r.left; fake.right = r.left + w; fake.bottom = r.top + h;
                }
                return fake;
              } catch (e3) {}
            }
            return r;
          };
          var nextRect = {};
          for (var k2 in descRect) nextRect[k2] = descRect[k2];
          nextRect.value = nativeFn(patchedRect, 'getBoundingClientRect');
          defineProp(HE, 'getBoundingClientRect', nextRect);
        }
      } catch (e) {}
    }
  } catch (e) {}

  // ── Detector 2: ad globals behave as harmless no-ops ──────────────────────
  function defineGlobal(name, value) {
    try {
      var d = Object.getOwnPropertyDescriptor(W, name);
      if (d && d.configurable === false) {
        if ('value' in d && d.writable) { try { W[name] = value; } catch (e) {} }
        return false;
      }
      Object.defineProperty(W, name, { value: value, writable: true, enumerable: true, configurable: true });
      return true;
    } catch (e) { return false; }
  }
  function noopArray() {
    var arr = [];
    try {
      Object.defineProperty(arr, 'push', {
        value: nativeFn(function () { return arr.length; }, 'push'),
        writable: true, enumerable: false, configurable: true,
      });
    } catch (e) {}
    return arr;
  }
  function stubObject(methods, result) {
    var o = {};
    for (var i = 0; i < methods.length; i++) {
      var name = methods[i];
      (function (n) {
        try {
          Object.defineProperty(o, n, {
            value: nativeFn(function () { return result === undefined ? undefined : result; }, n),
            writable: true, enumerable: true, configurable: true,
          });
        } catch (e) {}
      })(name);
    }
    return o;
  }

  try { defineGlobal('dataLayer', noopArray()); } catch (e) {}
  try { defineGlobal('_gaq', noopArray()); } catch (e) {}

  try {
    var ga = nativeFn(function () { return undefined; }, 'ga');
    ga.q = [];
    ga.l = Date.now ? Date.now() : 0;
    ga.create = makeNoop('create');
    ga.getByName = makeNoop('getByName');
    ga.getAll = nativeFn(function () { return []; }, 'getAll');
    ga.remove = makeNoop('remove');
    defineGlobal('ga', ga);
  } catch (e) {}

  try {
    var gtag = nativeFn(function () { return undefined; }, 'gtag');
    defineGlobal('gtag', gtag);
  } catch (e) {}

  try {
    var adsbygoogle = { loaded: true, push: makeNoop('push'), length: 0 };
    defineGlobal('adsbygoogle', adsbygoogle);
  } catch (e) {}

  try {
    var cmd = noopArray();
    var slotStub = stubObject(['addService', 'setTargeting', 'clearTargeting', 'setCollapseEmptyDiv',
      'defineSizeMapping', 'setCategoryExclusion', 'setTagForChildDirectedTreatment',
      'setForceSafeFrame', 'setSafeFrameConfig', 'getAdUnitPath', 'getSlotElementId',
      'getResponseInformation', 'getTargeting', 'getTargetingKeys', 'updateTargetingFromMap'], undefined);
    var pubadsStub = stubObject(['addEventListener', 'removeEventListener', 'refresh', 'setTargeting',
      'clearTargeting', 'clearTagForChildDirectedTreatment', 'enableSingleRequest', 'disableInitialLoad',
      'getSlots', 'getTargeting', 'getTargetingKeys', 'setPrivacySettings', 'setRequestNonPersonalizedAds',
      'setCookieOptions', 'setForceSafeFrame', 'setSafeFrameConfig', 'updateCorrelator',
      'getCorrelator', 'setCentering', 'setVideoContent', 'set', 'get', 'getAttributeKeys'], undefined);
    pubadsStub.getSlots = nativeFn(function () { return []; }, 'getSlots');
    pubadsStub.getTargeting = nativeFn(function () { return []; }, 'getTargeting');
    pubadsStub.getTargetingKeys = nativeFn(function () { return []; }, 'getTargetingKeys');
    var sizeMappingStub = {
      addSize: nativeFn(function () { return sizeMappingStub; }, 'addSize'),
      build: nativeFn(function () { return []; }, 'build'),
    };
    var googletag = {
      apiReady: true,
      pubadsReady: true,
      cmd: cmd,
      pubads: nativeFn(function () { return pubadsStub; }, 'pubads'),
      defineSlot: nativeFn(function () { return slotStub; }, 'defineSlot'),
      defineOutOfPageSlot: nativeFn(function () { return slotStub; }, 'defineOutOfPageSlot'),
      defineUnit: nativeFn(function () { return slotStub; }, 'defineUnit'),
      display: makeNoop('display'),
      destroySlots: makeNoop('destroySlots'),
      enableServices: makeNoop('enableServices'),
      disableServices: makeNoop('disableServices'),
      setConfig: makeNoop('setConfig'),
      getConfig: nativeFn(function () { return {}; }, 'getConfig'),
      setAdIframeTitle: makeNoop('setAdIframeTitle'),
      sizeMapping: nativeFn(function () { return sizeMappingStub; }, 'sizeMapping'),
      enums: {
        OutOfPageFormat: { BOTTOM_ANCHOR: 3, TOP_ANCHOR: 2, INTERSTITIAL: 5, REWARDED: 4 },
        ServiceMode: { DISABLED: 0, ENABLED: 1, CONSENT: 2 },
        TrafficSource: { ORGANIC: 0, PURCHASED: 2 },
      },
    };
    googletag.secureSignalProviders = noopArray();
    defineGlobal('googletag', googletag);
  } catch (e) {}

  // ── Detector 4 (Aggressive): extra stubs and computed-style neutralization ─
  if (aggressive) {
    try {
      var fbq = nativeFn(function () { return undefined; }, 'fbq');
      fbq.callMethod = makeNoop('callMethod');
      fbq.push = makeNoop('push');
      fbq.loaded = true;
      fbq.version = '2.0';
      fbq.queue = [];
      fbq.disablePush = true;
      defineGlobal('fbq', fbq);
      defineGlobal('_fbq', fbq);
    } catch (e) {}
    try {
      var FB = stubObject(['api', 'init', 'login', 'logout', 'getLoginStatus', 'getAuthResponse',
        'AppEvents', 'Event', 'getAccessToken', 'getUserID', 'ui'], undefined);
      FB.getLoginStatus = nativeFn(function () { return undefined; }, 'getLoginStatus');
      defineGlobal('FB', FB);
    } catch (e) {}
    try {
      var pintrk = nativeFn(function () { return undefined; }, 'pintrk');
      pintrk.queue = [];
      pintrk.loaded = true;
      pintrk.version = '1.0';
      defineGlobal('pintrk', pintrk);
    } catch (e) {}
    try {
      var ttq = {
        page: makeNoop('page'), track: makeNoop('track'), identify: makeNoop('identify'),
        load: makeNoop('load'), ready: makeNoop('ready'), instance: makeNoop('instance'),
        methods: [], setRegion: makeNoop('setRegion'), holdConsent: makeNoop('holdConsent'),
        revokeConsent: makeNoop('revokeConsent'), grantConsent: makeNoop('grantConsent'),
      };
      defineGlobal('ttq', ttq);
    } catch (e) {}
    try {
      var clarity = nativeFn(function () { return undefined; }, 'clarity');
      clarity.q = [];
      defineGlobal('clarity', clarity);
    } catch (e) {}
    try {
      var hj = nativeFn(function () { return undefined; }, 'hj');
      hj.q = [];
      defineGlobal('hj', hj);
    } catch (e) {}
    try { defineGlobal('_linkedin_data_partner_ids', noopArray()); } catch (e) {}
    try {
      var tcf = nativeFn(function (type, version, callback) {
        try { if (typeof callback === 'function') callback({ gdprApplies: false, tcString: '', listenerId: null }, true); } catch (e) {}
      }, '__tcfapi');
      defineGlobal('__tcfapi', tcf);
      var cmp = nativeFn(function () { return undefined; }, '__cmp');
      cmp.hasInitialResponse = true;
      defineGlobal('__cmp', cmp);
      defineGlobal('__gpp', nativeFn(function (cmd, version, callback) {
        try { if (typeof callback === 'function') callback({ gppVersion: '1.1', cmpStatus: 'loaded', gdprApplies: false }, true); } catch (e) {}
      }, '__gpp'));
    } catch (e) {}
    try {
      defineGlobal('OneSignal', {
        push: nativeFn(function () { return 0; }, 'push'),
        deferred: { promise: typeof Promise !== 'undefined' ? Promise.resolve() : undefined },
        isPushNotificationsSupported: nativeFn(function () { return true; }, 'isPushNotificationsSupported'),
      });
    } catch (e) {}
    try {
      var nativeGCS = W.getComputedStyle;
      if (typeof nativeGCS === 'function') {
        var patchedGCS = function (el, pseudo) {
          var cs = nativeGCS.call(W, el, pseudo);
          if (cs && !pseudo && isBait(el)) {
            try {
              return new Proxy(cs, {
                get: function (target, prop) {
                  var v = target[prop];
                  if (typeof v === 'function') return v.bind(target);
                  if (prop === 'display' && v === 'none') return 'block';
                  if (prop === 'visibility' && v === 'hidden') return 'visible';
                  if (prop === 'opacity' && v === '0') return '1';
                  return v;
                },
              });
            } catch (e2) { return cs; }
          }
          return cs;
        };
        defineProp(W, 'getComputedStyle', {
          value: nativeFn(patchedGCS, 'getComputedStyle'),
          writable: true, enumerable: true, configurable: true,
        });
      }
    } catch (e) {}
  }

  // ── Detector 3: patched functions / getters look native ───────────────────
  try {
    var toStringPatched = function toString() {
      try {
        var src = nativeMap.get(this);
        if (src !== undefined) return src;
      } catch (e) {}
      return originalToString.call(this);
    };
    markNative(toStringPatched, 'function toString() { [native code] }');
    var descToString = Object.getOwnPropertyDescriptor(functionProto, 'toString') || {
      writable: true, enumerable: false, configurable: true,
    };
    var nextToString = {};
    for (var tk in descToString) nextToString[tk] = descToString[tk];
    nextToString.value = toStringPatched;
    defineProp(functionProto, 'toString', nextToString);
  } catch (e) {}
}

// Wrap in an IIFE so no local binding ever leaks into the page's global scope.
function buildStealthScript(cfg) {
  const options = {
    mode: cfg && cfg.mode === 'aggressive' ? 'aggressive' : 'standard',
  };
  return `(${installStealth.toString()})(${JSON.stringify(options)});`;
}

module.exports = { installStealth, buildStealthScript };
