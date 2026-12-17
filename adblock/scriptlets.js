'use strict';

// Host-scoped page scriptlets that run in the page's main world at document_start
// (separate from the generic stealth script, since whitelisted sites such as
// YouTube opt out of stealth but still need site-specific ad handling).
//
// YouTube: strip ad breaks from player responses (ytInitialPlayerResponse,
// XMLHttpRequest and fetch) and skip any remaining in-player ad UI.

const { normalizeHost, hostMatches } = require('./util');

function youtubeScriptlet() {
  'use strict';
  try {
    const win = window;
    const doc = document;
    const nativeToString = Function.prototype.toString;
    const masked = new WeakMap();
    const mark = (fn, source) => { try { masked.set(fn, source); } catch {} return fn; };
    const patchedToString = mark(function toString() {
      const saved = masked.get(this);
      return typeof saved === 'string' ? saved : nativeToString.call(this);
    }, 'function toString() { [native code] }');
    try {
      Object.defineProperty(Function.prototype, 'toString', {
        value: patchedToString, writable: true, enumerable: false, configurable: true,
      });
    } catch {}

    const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];
    const hasOwn = Object.prototype.hasOwnProperty;

    const stripObject = obj => {
      if (!obj || typeof obj !== 'object') return obj;
      let out = obj, changed = false, cloned = false;
      for (let i = 0; i < AD_KEYS.length; i++) {
        const k = AD_KEYS[i];
        if (!hasOwn.call(obj, k)) continue;
        if (!cloned) {
          try { out = { ...obj }; cloned = true; } catch { out = obj; cloned = true; }
        }
        try { delete out[k]; changed = true; } catch {}
      }
      return changed ? out : obj;
    };

    const stripText = text => {
      if (typeof text !== 'string' || !text) return text;
      if (text.indexOf('"adPlacements"') < 0 && text.indexOf('"adSlots"') < 0 &&
          text.indexOf('"playerAds"') < 0 && text.indexOf('"adBreakHeartbeatParams"') < 0) return text;
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object') return text;
        const cleaned = stripObject(parsed);
        return cleaned === parsed ? text : JSON.stringify(cleaned);
      } catch { return text; }
    };

    const isPlayerUrl = url => {
      const u = String(url || '');
      return /\/youtubei\/v1\/player(?:[/?#]|$)/i.test(u);
    };

    // 1. Inline initial player response (watch page HTML).
    try {
      let initialValue;
      try {
        const existing = win.ytInitialPlayerResponse;
        if (existing && typeof existing === 'object') initialValue = stripObject(existing);
      } catch {}
      Object.defineProperty(win, 'ytInitialPlayerResponse', {
        configurable: true,
        enumerable: true,
        get() { return initialValue; },
        set(v) { initialValue = stripObject(v); },
      });
    } catch {}

    // 2. XMLHttpRequest responses (SPA navigations / older player clients).
    try {
      const XHR = win.XMLHttpRequest && win.XMLHttpRequest.prototype;
      if (XHR) {
        const urls = new WeakMap();
        const origOpen = XHR.open;
        if (typeof origOpen === 'function') {
          const wrappedOpen = mark(function open() {
            try { urls.set(this, String(arguments[1])); } catch {}
            return origOpen.apply(this, arguments);
          }, 'function open() { [native code] }');
          try { XHR.open = wrappedOpen; } catch {}
        }
        const descText = Object.getOwnPropertyDescriptor(XHR, 'responseText');
        if (descText && typeof descText.get === 'function') {
          const getText = descText.get;
          try {
            Object.defineProperty(XHR, 'responseText', {
              configurable: descText.configurable !== false,
              enumerable: descText.enumerable,
              get: mark(function get() {
                const v = getText.call(this);
                try {
                  return isPlayerUrl(urls.get(this) || '') ? stripText(v) : v;
                } catch { return v; }
              }, 'function get responseText() { [native code] }'),
            });
          } catch {}
        }
        const descResp = Object.getOwnPropertyDescriptor(XHR, 'response');
        if (descResp && typeof descResp.get === 'function') {
          const getResp = descResp.get;
          try {
            Object.defineProperty(XHR, 'response', {
              configurable: descResp.configurable !== false,
              enumerable: descResp.enumerable,
              get: mark(function get() {
                const v = getResp.call(this);
                try {
                  if (!isPlayerUrl(urls.get(this) || '')) return v;
                  if (typeof v === 'string') return stripText(v);
                  return v && typeof v === 'object' ? stripObject(v) : v;
                } catch { return v; }
              }, 'function get response() { [native code] }'),
            });
          } catch {}
        }
      }
    } catch {}

    // 3. fetch() responses.
    try {
      const origFetch = win.fetch;
      if (typeof origFetch === 'function') {
        const wrappedFetch = mark(function fetch() {
          const args = arguments;
          let url = '';
          try {
            const input = args[0];
            url = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : String(input || ''));
          } catch {}
          const promise = origFetch.apply(this, args);
          if (!isPlayerUrl(url) || !promise || typeof promise.then !== 'function') return promise;
          return promise.then(res => {
            if (!res || !res.ok) return res;
            try {
              return res.clone().text().then(text => {
                const cleaned = stripText(text);
                if (cleaned === text) return res;
                let headers;
                try {
                  headers = new Headers(res.headers);
                  ['content-length', 'content-encoding', 'transfer-encoding'].forEach(h => {
                    try { headers.delete(h); } catch {}
                  });
                } catch { headers = res.headers; }
                const out = new Response(cleaned, {
                  status: res.status, statusText: res.statusText, headers,
                });
                try { Object.defineProperty(out, 'url', { value: res.url, configurable: true }); } catch {}
                return out;
              }).catch(() => res);
            } catch { return res; }
          });
        }, 'function fetch() { [native code] }');
        try { win.fetch = wrappedFetch; } catch {}
      }
    } catch {}

    // 4. Fallback: skip any ad that still reaches the player.
    try {
      const SKIP_SELECTOR = '.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-ad-survey-answer-button';
      const poll = () => {
        try {
          const player = doc.querySelector('.html5-video-player.ad-showing');
          if (!player) return;
          const btn = player.querySelector(SKIP_SELECTOR);
          if (btn && typeof btn.click === 'function') btn.click();
          const video = player.querySelector('video');
          if (video && isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.1) {
            try { video.currentTime = video.duration; } catch {}
          }
        } catch {}
      };
      setInterval(poll, 400);
      if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', poll, { once: true });
      else poll();
    } catch {}
  } catch {}
}

let cachedYoutubeScript = '';

function buildYouTubeScriptlet() {
  if (!cachedYoutubeScript) cachedYoutubeScript = `(${youtubeScriptlet.toString()})();`;
  return cachedYoutubeScript;
}

function pageScriptFor(rawHost) {
  const host = normalizeHost(rawHost);
  if (!host) return '';
  if (hostMatches(host, 'youtube.com') || hostMatches(host, 'youtube-nocookie.com')) return buildYouTubeScriptlet();
  return '';
}

module.exports = { pageScriptFor, buildYouTubeScriptlet };
