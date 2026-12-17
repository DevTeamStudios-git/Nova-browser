'use strict';

const { normalizeHost, hostMatches, hostOfURL } = require('./util');

// Domains that should never be blocked by default (media CDNs, auth endpoints).
// Per the precedence table these sit below user custom rules, site mode Off and
// filter-list matches, and above the default-allow fallback.
const WHITELIST_ENTRIES = [
  // YouTube + Google CDN (never block)
  'youtube.com', 'youtu.be', 'ytimg.com', 'googlevideo.com', 'yt3.ggpht.com',
  'i.ytimg.com', 's.ytimg.com', 'yt3.googleusercontent.com',
  'youtube-nocookie.com', 'youtubei.googleapis.com',
  // Google auth + Supabase (Nova accounts, Live sessions)
  'accounts.google.com', 'oauth2.googleapis.com', 'apis.google.com',
  'supabase.co', 'supabase.com',
  // Microsoft OAuth
  'login.microsoftonline.com', 'login.live.com', 'microsoftonline.com',
  'microsoft.com', 'live.com', 'outlook.com', 'office.com',
  // Puter.js — requires cookies and scripts to function (free AI)
  'puter.com', 'js.puter.com', 'api.puter.com', 'cdn.puter.com',
  // CDN
  'cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'unpkg.com',
  'fonts.googleapis.com', 'fonts.gstatic.com',
  // Dev tools + Nova
  'github.com', 'githubusercontent.com', 'ghcr.io',
  'cloudflare.com', 'cloudflareinsights.com',
  // AI providers
  'api.groq.com', 'api.anthropic.com', 'api.openai.com',
  'generativelanguage.googleapis.com', 'openrouter.ai', 'api.together.xyz',
  // Utilities
  'ipapi.co', 'ip-api.com', 'ipify.org', 'wttr.in',
  'hacker-news.firebaseio.com',
];

const WHITELIST = new Set(WHITELIST_ENTRIES);

function isWhitelistedHost(host) {
  const h = normalizeHost(host);
  if (!h) return false;
  for (const w of WHITELIST) {
    if (hostMatches(h, w)) return true;
  }
  return false;
}

function isWhitelistedURL(url) {
  return isWhitelistedHost(hostOfURL(url));
}

module.exports = { WHITELIST, WHITELIST_ENTRIES, isWhitelistedHost, isWhitelistedURL };
