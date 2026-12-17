# Nova Shield — Native Adblocker Summary

A native, customizable, stealth-oriented adblocker integrated into Nova itself. It does **not** load an extension, has no extension ID, and makes no `chrome-extension://` requests. The old `nova-adblocker` extension auto-load path and packaging entries were removed.

## Architecture

### 1. Network layer (`main.js` + `adblock/`)

- `installSessionHooks(ses)` owns `ses.webRequest.onBeforeRequest` and now calls `adblockManager.handleRequest(details, { pageHost })`.
- Order of checks inside the hook preserves existing behaviour:
  1. `nova-d.access` dev-secret URL cancel.
  2. `_httpsOnly` HTTP→HTTPS upgrade (localhost/private names excluded).
  3. `_blockImages`: image cancel always wins over adblock surrogates.
  4. Adblock decision: `{ cancel: true }` or `{ redirectURL: 'data:...' }` for surrogate responses, otherwise pass-through.
- Page host is resolved from `webContents.id → { ctx, tabId, view }` (`wcViews`), falling back to `webContents.fromId`. This covers normal tabs, private windows, `getPrivateTabSession(ctx)` tabs, and new sessions via `app.on('session-created', ...)`.
- Existing UA/Client Hints, `_gpcEnabled`, `_hookNetworkMonitor`, and `will-download` logic are untouched. `WHITELIST` now lives in `adblock/whitelist.js` and is shared with the engine.
- Decisions come from an indexed `AdblockEngine`:
  - Parsed ABP/uBO network rules: `||domain^`, `|prefix`, `|suffix|`, `@@` exceptions, `$script/image/stylesheet/xhr/fetch/xmlhttprequest/...`, `$domain=`, `$third-party`/`$first-party`, `$match-case`, negated options.
  - Domain/host and token/hash indices keep checks fast.
  - Surrogate eligibility requires all three: rule matched, resource type is `script|image|stylesheet|xhr|fetch`, and the matched rule/host classifies into an eligible category (Google Analytics/Tag/Syndication, DoubleClick, Criteo, Prebid, common ad-tech beacons). Eligible responses use `data:` URLs with matching MIME types (`application/javascript`, `text/css`, `application/json`, `image/png` 1×1 transparent). Everything else is cancelled.
- Counters: per-tab (`webContents.id`) and global `blocked`/`surrogated`; surrogates count in both. Stats are debounced and broadcast to renderer windows keyed by `tabId`; per-tab counters reset on `did-navigate`, tab close, or `destroyView`.

### 2. Cosmetic + site scriptlets + picker (`preload-page.js` + `adblock/`)

- Sandboxed `preload-page.js` performs one synchronous IPC call (`adblock-page-config`) at `document_start` to receive host-specific config: revision, mode, enabled state, stealth script, host-scoped page scriptlet, cosmetic CSS/selectors, and picker chains.
- Cosmetic engine compiles hostname-scoped `domain##selector` rules, curated generic `##selector` allowlist entries, and `#@#` exceptions into CSS: `display:none!important;height:0!important;overflow:hidden!important`. Compiled CSS is cached per hostname/revision.
- Visual-ad coverage goes beyond network blocking:
  - Curated global-safe allowlist expanded (common ad containers, native-ad/Taboola/Outbrain/Zergnet widgets, ad-network iframes, `[data-ad]`, etc.).
  - Bundled seed lists include host-scoped visual rules for YouTube player/feed/search/shorts ads, Google Search text/shopping ads across TLDs, Reddit promoted posts, X/Twitter promoted posts, Facebook/Instagram/LinkedIn, Amazon sponsored slots, and Twitch video/display ads.
  - Built-in seed rules are always compiled **alongside** the downloaded upstream lists (not replaced by them), so fast-changing SPA ad UIs keep working after list updates; upstream exceptions in the same list still apply.
  - uBlock/AdGuard procedural/scriptlet cosmetic syntax (`+js(...)`, `:has-text`, `:upward`, `:style`, etc.) is skipped during parsing instead of being injected as invalid CSS.
- Host-scoped page scriptlets (`adblock/scriptlets.js`) are injected into the page main world at `document_start` via `webFrame.executeJavaScript`:
  - YouTube (`youtube.com`, `youtube-nocookie.com`): traps `ytInitialPlayerResponse` and strips `adPlacements`/`adSlots`/`playerAds`/`adBreakHeartbeatParams`; wraps XHR `responseText`/`response` and `fetch()` for `/youtubei/v1/player` responses; masks patched functions with native-looking `Function.prototype.toString`; adds a fallback that clicks skip buttons and finishes remaining in-player ads. Runs whenever enabled and site mode is not Off (even though YouTube is whitelisted for stealth).
- CSS is inserted with `webFrame.insertCSS(css, { cssOrigin: 'user' })` and replaced via `removeInsertedCSS`.
- Picker chains (`plain >>> shadow(sel) >>> iframe(sel)`) are applied by a DOM walker for open shadow roots and same-origin iframes (inline hide with saved-style restore map; `MutationObserver` + interval while chains exist).
- Element picker:
  - Triggered from Shield UI (`#sh-pick-btn`, Settings `#sp-adblock-pick-btn`) or the page context menu (“Block element…”).
  - Overlay is hosted in the isolated preload world inside a closed shadow root, with hover highlight and click selection.
  - Smart targeting climbs from the clicked leaf to the nearest ad-like container (ad/sponsor/promoted/taboola/outbrain/ad-network tokens in id, class, data-* or aria-label); ArrowUp widens to the parent, ArrowDown narrows back, Escape cancels.
  - Generates a hostname-scoped selector; shows an in-page preview/confirm dialog; saves via `adblock-picker-result`; rules persist and hot-reload on the host and subdomains.
  - Cross-origin iframes are intentionally out of scope for v1.
- Hot reload: main pushes `adblock-config-update` to open page views. Changes affecting stealth (`enabled`, site mode) reload affected http(s) views; cosmetic/custom/picker/list changes apply live without restart.

### 3. Filter list manager (`adblock/lists.js`, `adblock/store.js`, `adblock/builtin-lists.js`)

- Built-in lists shipped with seed rules and update URLs: Ads (EasyList), Privacy / Trackers (EasyPrivacy), Annoyances / Cookie Notices (Fanboy Annoyance), Anti-Adblock / uBlock filters.
- User lists must be `https://`; `http://`, `file://`, data, credentials, localhost/private IPs are rejected unless explicitly enabled for local dev (`NOVA_ADBLOCK_ALLOW_LOCAL=1` plus host allowlist). Redirect targets are re-validated.
- Downloads clamp size (6 MB), lines (250k), parsed rules (400k), and timeout (15 s). List text and compiled rules are cached under `DATA_DIR/adblock-cache/` with atomic temp+rename writes; compiled cache is validated by SHA-1 and version. Offline restarts use cached/seed rules.
- “Update Now” and periodic auto-refresh (6 h default) update timestamps and per-list rule counts. On startup, if any enabled list is stale/empty (`lastUpdated === 0` or older than the interval), an initial refresh runs shortly after launch (~3 s delay) and then schedules the periodic refresh.
- In Electron main, downloads use `net.fetch` (Chromium's network stack) because Node's global `fetch`/undici can stall or crash on multi-MB filter lists; tests inject a fake `fetchImpl`.
- Seed rules for built-in lists are merged with downloaded list text (`raw + seed`) and hashed/compiled together, so cached startup and offline use preserve Nova's curated visual rules.
- Persistence: `DATA_DIR/adblock.json` schema:
  `{ version: 1, enabled, lists: [...], sites: { domain: { mode } }, custom: { network: [], cosmetic: [] }, picker: { domain: [] } }`.
  Load validates types, hosts, modes, URL policy, and clamps counts/sizes; malformed entries are dropped with errors recorded; no `eval` is used. Saves are atomic.

### 4. Stealth scriptlets (`adblock/stealth.js`) + site scriptlets (`adblock/scriptlets.js`)

- Injected at `document_start` into the page main world via `webFrame.executeJavaScript`, only when the script string changes, with no `window.__novaAdblock*` markers.
- Scoped detectors:
  1. Bait elements look visible (`offsetHeight`/`clientHeight`/rects) while mode is not Off; real non-bait elements are untouched.
  2. `adsbygoogle`, `ga`, `gtag`, `_gaq`, `dataLayer.push`, `googletag` are harmless no-ops that never throw.
  3. Patched functions/getters stringify as native code through a patched `Function.prototype.toString`.
  4. Patched descriptors have native shape; errors/stacks do not reference internal files.
- Standard = detectors 1–3; Aggressive = all 4 plus extra stubs (`fbq`, `FB`, `pintrk`, `ttq`, `clarity`, `hj`, `_linkedin_data_partner_ids`, `__cmp`, `__tcfapi`, `__gpp`, `OneSignal`) and bait computed-style neutralization.
- Stealth is gated off when the adblocker is disabled, site mode is Off, or host context is unavailable; cosmetic and custom/picker rules still apply in Off.

### 5. UI

- **Nova Shield panel** (replaces the old Privacy panel content): global protection toggle, badge, current-site host/state, site-mode selector (Default/Standard/Aggressive/Off), this-tab and total blocked/surrogated counters, Element Picker and Clear picked buttons, Settings shortcut, tracker bar.
- **Settings → Privacy & Adblocker**: global toggle, Element Picker trigger/info/clear, Update Now, add user list (URL + message), filter-list rows (toggle, name, rule count, last updated, remove for user lists, per-list state), custom network/cosmetic rule editors with live validation error line and save buttons.
- All static labels in `.sp-page-title / .sp-page-sub / .sp-row-title / .sp-row-desc` are translated in all six UI languages (en/fr/es/de/ja/pt) in `i18n.js`.
- `preload.js` exposes `novaBridge` adblock methods; all `ipcMain` payloads validate sender context, types, sizes, host/mode values, and rule-text length.

## Files

### Created
- `adblock/util.js` — host/URL helpers, third-party check.
- `adblock/whitelist.js` — shared `WHITELIST` and matcher.
- `adblock/parser.js` — ABP/uBO network/cosmetic parsing, validation, surrogate category classification.
- `adblock/engine.js` — indexed network ruleset, list-order precedence, cosmetic compiler, surrogate payloads.
- `adblock/stealth.js` — Standard/Aggressive stealth script build.
- `adblock/scriptlets.js` — host-scoped page scriptlets (YouTube ad-stripping/skip scriptlet).
- `adblock/builtin-lists.js` — built-in list catalog and expanded seed rules (global-safe + host-scoped visual ad rules).
- `adblock/store.js` — schema validation, atomic save/load, list URL policy.
- `adblock/lists.js` — download/cache/compile/update manager.
- `adblock/index.js` — `AdblockManager` facade, counters, hot reload hooks, IPC-facing API.
- `tests/adblock-parser.test.js`
- `tests/adblock-precedence.test.js`
- `tests/adblock-surrogate.test.js`
- `tests/adblock-hotreload.test.js`
- `tests/adblock-stealth.test.js`
- `tests/adblock-store-lists.test.js`
- `tests/adblock-scriptlets.test.js` — YouTube scriptlet VM tests, pageScript gating, seed visual rules, auto-refresh test.
- `ADBLOCK_SUMMARY.md` (this document)

### Modified
- `main.js` — adblock manager init/IPC, session hooks integration, per-tab stats/context menu picker, session-created wiring, removed old tracker list and `nova-adblocker` extension auto-load.
- `preload-page.js` — config fetch, page-scriptlet/stealth injection, cosmetic CSS, smart-target picker overlay/dialog, picker chain walker, hot-reload listener.
- `preload.js` — `novaBridge` adblock methods and event subscriptions.
- `index.html` — Shield panel, Settings → Privacy & Adblocker UI, CSS, renderer UI script; removed old privacy placeholder counters.
- `i18n.js` — 14 new translation rows with six languages.
- `package.json` — `adblock/**/*` added to `build.files`; `nova-adblocker` files/extraResources removed.

## Precedence Table

Highest to lowest for network requests:

| Rank | Source | Rule | Notes |
| --- | --- | --- | --- |
| 1 | Explicit custom rule | Custom block wins even over site Off; custom `@@` allow wins over list/exceptions | Custom rules always win |
| 2 | Site mode `off` | Short-circuits to allow for non-custom requests; stealth disabled | Cosmetic/picker custom rules still apply |
| 3 | Site mode | `standard` / `aggressive` applies list rules and matching stealth depth | Unknown modes fall back to standard |
| 4 | Built-in filter lists (UI order) | First matching list wins; `@@` exceptions override within the same list; disabled lists skipped | `@@` allow stops lower lists |
| 5 | `WHITELIST` | Allow when no network rule matched | Media/auth/CDN defaults |
| 6 | Default | Allow | Unmatched traffic passes |

Cosmetic precedence:

1. Custom hides and picker rules (picker applies to host + subdomains) always apply, including in Off mode, minus custom `#@#` exceptions.
2. In non-Off modes, filter-list cosmetic rules apply in UI order with exceptions blocking lower-list hides.
3. In Off mode, filter-list cosmetic hides are skipped.
4. Compiled CSS is cached per host + revision.

## Performance

Final full `npm test` run diagnostic (`tests/adblock-store-lists.test.js`, N=4000 network lookups over 4 built-in seeded lists plus 3000 synthetic rules with indexed matchers):

- **p50: 0.0181 ms**
- **p99: 0.1932 ms**
- **p99.9: 7.1478 ms** (single GC/scheduling outlier in a busy full-suite run)

Isolated adblock test run:

- p50: ~0.0165 ms, p99: ~0.0950 ms, p99.9: ~0.6924 ms

Both p50 and p99 remain well under the 1 ms target, and the test asserts `< 1 ms`.

## Verification

- `npm test`: **57 tests, 57 pass, 0 fail** (including existing Electron rendering/MCP/relay tests and all adblock/i18n tests).
- With full downloaded EasyList/EasyPrivacy/Fanboy/uBlock lists + merged seeds: Ads 65,314+ rules; `www.youtube.com` resolves ~228 cosmetic selectors (including `ytd-ad-slot-renderer`, `.ytp-ad-player-overlay`, promoted/feed selectors) plus the YouTube page scriptlet; `www.google.com` includes `#tads` and `[data-text-ad]`; startup from compiled cache ~2.3 s.
- Real Electron smoke (temporary profile, `NOVA_UI_PORT=0`):
  - Local fixture with the YouTube host config: `ytInitialPlayerResponse` stripped, `fetch('/youtubei/v1/player')` response stripped, `fetch`/`XMLHttpRequest.open` stringify as native code, `.adsbox`/`.ad-banner`/`ytd-ad-slot-renderer`/`.ytp-ad-player-overlay`/`.video-ads`/`ytd-promoted-video-renderer` computed `display:none` height 0 while normal content stays visible.
  - Element picker start, hover, click (smart container climb), ArrowUp/ArrowDown and Escape run without renderer errors and remove the overlay.
  - Startup auto-refresh with `net.fetch`: real built-in lists updated automatically in ~12.8 s (ads 65,320 / privacy 57,042 / annoyances 21,868 / uBlock 2,248 rules, `lastUpdated` set) and the updated YouTube/Google page configs still include the bundled visual rules and page scriptlet.
- `package.json`: parsed as valid JSON; `build.files` includes `adblock/**/*`; `extraResources` absent.
- Electron boot check with `NOVA_UI_PORT=0` and a temporary profile: main UI loaded, `novaBridge.getAdblockState()` returned version 1 state with 4 enabled lists, `novaShieldUI` present, settings toggle/panel rendered, and `adblock.json` persisted.
- No `loadExtension` or `nova-adblocker` auto-load remains; no `chrome-extension://` references for the adblocker.

## Known Edge Cases / Follow-ups

- **Cross-origin iframes**: element picker and cosmetic chain hiding only traverse open shadow roots and same-origin iframes; cross-origin frames are out of scope for v1.
- **Closed shadow roots**: intentionally not traversed by the picker or chain walker.
- **Stealth scope**: detector coverage is scoped to the enumerated bait/global/toString/descriptor checks, not a guarantee against all advanced fingerprinting.
- **Stealth changes require reload**: toggling global protection or changing site mode reloads affected http(s) views because stealth must inject at `document_start`; cosmetic/custom/list edits hot-apply without reload.
- **Preload config timing**: `adblock-page-config` resolves the URL from the page `webContents` at `document_start`; non-http(s) pages and pages without a resolvable host receive the inert off/empty config.
- **Filter downloads** use Electron `net.fetch` in main (Node global `fetch` is injectable for tests/offline runs) with redirect, size, line, rule-count, and timeout validation. Local-dev list URLs require explicit opt-in (`NOVA_ADBLOCK_ALLOW_LOCAL=1` plus `NOVA_ADBLOCK_DEV_HOSTS`). If all downloads fail, offline seed rules (including the bundled visual-ad rules) remain active.
- **YouTube page scriptlet race**: it installs at `document_start`, traps later assignments to `ytInitialPlayerResponse`, and also strips any pre-existing value at install time; if a page has already initialized its player before the scriptlet could run, the CSS rules and skip-button/duration fallback still mitigate visible ads.
- **EasyList `.video-ads` exception on YouTube**: upstream EasyList contains `ads.google.com,youtube.com#@#.video-ads`; the cosmetic exception is respected, while other bundled YouTube player/feed selectors and the YouTube page scriptlet remain active.
- **Picker chain watcher** uses a 1.2 s interval alongside a `MutationObserver` for dynamically inserted shadow/iframe content; this is intentionally lightweight but not instantaneous for all dynamically created nested roots.
- **Subdomain site overrides**: site mode lookup matches exact host and parent domains via `hostMatches`; state entries are hostname-validated and clamped.
