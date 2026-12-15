# Handoff: Nova MCP connector

Dec 14, 2026 (updated after Phase 2). Read this first, then `Nova MCP connector plan.md` (in the user's Downloads folder), which is the plan being followed.

## Where things stand

- **Phase 0 (hardening): done.** Branch `mcp/phase-0-hardening`, 8 commits on top of `main` (`8d16b9d`, Nova 1.3.1).
- **Phase 1 (local core): done and tested with Claude Code by the user.** Branch `mcp/phase-1-local-core`, branched from phase 0, 7 commits.
- **Phase 2 (relay, forms, dialogs, downloads): built and tested locally.** Branch `mcp/phase-2-relay`, branched from phase 1. **Not deployed**: the relay is not on Railway yet, so the "Claude web drives your local Nova" check is still to do (see *Phase 2: what is left*).
- **Nothing is pushed or merged.** The user commits through Claude, never pushes; they push and open PRs themselves.

Repo root is the *nested* folder `C:\Users\gabet\Downloads\Nova-browser-main\Nova-browser-main` (remote `DevTeamStudios-git/Nova-browser`).

## Decisions the user made (don't re-ask)

| Topic | Decision |
| --- | --- |
| Order | Phase 0 fully before MCP code |
| Old branch `origin/security/phase-1-electron-hardening` | Ideas ported by hand, not merged |
| Main window | Sandboxed too |
| Local transport | `127.0.0.1` Streamable HTTP + bearer token, one token per app |
| SDK | `@modelcontextprotocol/sdk` 1.32 + `zod` 4. No SDK supports the 2026-07-28 spec yet (v1 and the v2 `@modelcontextprotocol/server` 2.5 stop at 2025-11-25); revisit when one does |
| Relay host (Phase 2) | Railway; Supabase stays the account/OAuth source |
| Git | One branch per phase, Claude commits, never pushes |
| Testing | Windows only on this machine |
| UI style | **Nova's own bubble UI, never native Windows dialogs** for prompts the user sees (see `permission-prompt.html`) |

## What was built

### Phase 0
- Chromium sandbox and site isolation back on (`app.enableSandbox()`); the UI window is sandboxed; the sidebar `<webview>` is checked on attach (no preload, http(s), `persist:sidebar` only).
- Electron 29 → 45.7.0, electron-builder 26; `BrowserView` → `WebContentsView` (`attachView`/`detachView`/`closeView` helpers in `main.js`). A closed tab's page is closed with its window.
- `execute-script` only with `--dev`; Read Aloud/Summarize use the fixed `get-page-text` IPC.
- Agent safety in main: `agent-guard.js` (risky labels in 6 languages, `confirmStep`). A caller's `confirmed` flag is ignored.
- Site permissions (`site-permissions.js`): sites must ask; low-risk ones auto-allowed; Allow/Block remembered per host (`permissions.json`), never in private sessions; USB/HID/serial/Bluetooth refused. Tabs ask in a bubble under the address-bar lock (`permission-prompt.html` + `preload-prompt.js`, a `WebContentsView` above the page); sidebar and sign-in windows fall back to a native dialog.

### Phase 1 (`mcp/`)
| File | Role |
| --- | --- |
| `mcp/index.js` | HTTP server (stateless, one `McpServer` per request), Host/Origin/token checks, the **gate** (Allow/Ask/Block, 5-min grant per app+type+host, risky asked every time), pause/Stop, screenshot store, activity |
| `mcp/settings.js` | `mcp.json` in userData: enabled, port (default 47532), policy per action type, clients (sha256 of token + 9-char hint) |
| `mcp/tools.js` | The 62 Phase 1 tools (session, tabs, navigation, reading, mouse/keyboard) with zod schemas and risky checks |
| `mcp/browser.js` | Executor: tabs via the UI, isolated-world page calls, `sendInputEvent` input, waits, screenshots (window shot cuts out the control bar; red + at the AI pointer) |
| `mcp/page-lib.js` | Code run in pages (world 1339): snapshot with refs `eN` through open shadow roots and same-origin iframes, text/Markdown/HTML/forms/tables, `focusedInfo` (search/GET forms are not risky) |
| `mcp/log.js` | `mcp-log.jsonl`, typed text and tokens masked |
| `mcp/text.js` | Bubble text for Ask and takeover in 6 languages |
| `mcp-ui.js` | UI side: tab commands from main (`mcp-ui-command`), control bar, Settings → AI Assistant → AI apps |

Tab ids given to AI apps are `"<ctx.id>.<tabId>"` (`ctx.id`, not the `windowContexts` key). Private windows/tabs are never listed or touched.

Fixed rules: no typing into password/payment/one-time-code fields or cross-origin frames; their values are never returned; page content is prefixed as untrusted data.

### Phase 2
| File | Role |
| --- | --- |
| `relay/` | The public relay (own `package.json`, deploy root on Railway). `relay.js` OAuth server + `/mcp` + WebSocket `/device`; `tokens.js` signed tokens (no database); `supabase.js` sign-in and token checks; `pages.js` sign-in and "Approve in Nova" pages; `tools.json` the tool list served while Nova is offline (`node relay/make-tools.js`). Read `relay/README.md` |
| `mcp/relay-client.js` | Nova's outbound WebSocket: links with the signed-in account once, then a device key; pairing bubble; runs relay requests through `handleMessage` (in-memory MCP transport in `mcp/index.js`) so the gate, pause and log apply |
| `mcp/tools.js` | +24 tools (86): forms and files, dialogs and site permissions, downloads and documents |
| `mcp/pdf.js` | PDF text with pdf.js in main |
| `mcp/page-lib.js` | + `setField`, `clearField`, `submitForm`, `fillLogin`, `markUpload`; errors now come back as `{ error }` (before, thrown errors reached the AI app as "Script failed to execute") |

Changed behaviour in Nova itself:
- **Page dialogs (alert/confirm/prompt) show in Nova's bubble**, not native windows: `preload-page.js` replaces them in the page with a synchronous IPC call, `main.js requestPageDialog` shows the bubble (`permission-prompt.html` has message and text-field modes). `prompt()` works now (Electron had none). Pop-up windows outside tabs still use a native box. CDP was tried for dialogs and rejected: Electron leaves its native dialog on screen after CDP answers it.
- **"Leave site?" while an AI app navigates** shows nothing and keeps the page; the app sees it and answers with `respond_dialog` (accepting asks as a risky step). The user's own navigations keep the native dialog.
- Settings → AI apps: "Let AI apps on the web use Nova" switch, connector address, approved web apps. Upload/private policy rows now describe real tools.

Rules added: `upload_file` only takes files inside the Downloads folder; `autofill_login` fills from the unlocked vault for the page's own https origin and never returns the password; with Ask, the user answers page dialogs, risky confirms and site permission requests in the bubble (the AI app is told to wait), and an earlier upload approval never grants a site permission.

## Phase 2: what is left
1. **Deploy the relay to Railway** (needs the user's go-ahead): service root `relay`, variables in `relay/README.md` (`RELAY_SECRET` random, `PUBLIC_URL` = the Railway domain). Then set `DEFAULT_RELAY_URL` in `mcp/relay-client.js` to that domain (currently a guess: `https://nova-relay-production.up.railway.app`) and regenerate nothing else.
2. Google sign-in on the relay: add `<PUBLIC_URL>/auth/callback` to Supabase Redirect URLs, then `GOOGLE_SIGN_IN=1`.
3. The "done" check: in Claude web, add the custom connector `<PUBLIC_URL>/mcp`, sign in, Allow in Nova, run a search-and-read task.
4. Before Phase 3: security review of the relay, privacy policy page, quotas.

## Run, test, connect

```powershell
npm ci        # npm 11: Electron's install script is approved in package.json "allowScripts"
npm start     # dev profile: %APPDATA%\nova-browser (the installed app uses %APPDATA%\Nova Browser)
npm test      # 23 tests; launches Electron with temp profiles (about 6 minutes)
```

- `tests/mcp-smoke.cjs` drives real Nova with the SDK's own MCP client (auth, tools, policy, bubble, pause, private windows, pixel checks on screenshots).
- `tests/mcp-phase2-smoke.cjs` covers the 24 Phase 2 tools (downloads go to a temp folder via `app.setPath('downloads')`).
- `tests/relay.test.js` tests the relay alone (OAuth, pairing, routing, offline, kill switches); `tests/relay-smoke.cjs` runs real Nova against an in-process relay with a fake account service (`NOVA_RELAY_URL`).
- **Any extra Nova instance you start (scripts, probes) must set `NOVA_UI_PORT=0`**, otherwise it collides with the user's running Nova on port 47531 and shows "Nova could not start".
- The user's Claude Code has `nova` in **user scope** (`~/.claude.json`), key hint `nova_UTu-…`. A second unused entry `nova_KHnO…` may still exist in Nova. Nova only answers while it runs; a session only loads servers at start.
- `.mcp.json` is git-ignored (it holds a key).

## Known issues and limits

- Electron warns that `safeStorage.isEncryptionAvailable`/`decryptString` are deprecated (password vault, `password-vault.js`). Left alone: changing it touches stored passwords.
- Notifications: Electron's check handler is yes/no, so an undecided site reads `Notification.permission === 'denied'` until it asks.
- Site settings' JavaScript/Images/Pop-ups/Ads/Sound menus are stored but not enforced (pre-existing).
- Not built yet: per-site policy overrides; tools for the `scripts` type and for cookies/storage/history (`private`); a stdio shim; Claude Desktop (chat) is untested and probably needs the relay.
- Relay: refresh tokens are not rotated with reuse detection, and `/revoke` is remembered only until the relay restarts (removing the app in Nova is the real revocation). Sign-in pages are English only.
- Dialogs: a page can still reach the native dialog through a fresh same-origin iframe's `alert`; Nova's preload only runs in the top frame.
- MCP Ask waits for the user; clients with short request timeouts (the SDK client defaults to 60 s) can time out while the bubble is open.
- macOS/Linux untested.

## Next: Phase 2 (from the plan)

Public relay on Railway (HTTPS, Streamable HTTP), OAuth via Supabase accounts, Nova opening an outbound WebSocket to the relay, per-device pairing approved in Nova, a clear "Nova is offline" error, plus forms, dialogs and downloads tools. Done when Claude web drives the local Nova. Main risks: a relay breach reaching many browsers (short-lived tokens, per-device pairing, kill switch, security review) and page content passing through the relay (don't store it; privacy policy).

## Working notes

- Files use CRLF in the working tree; scripted edits should match `\r?\n`.
- The i18n test fails if a Settings `sp-row-title`/`sp-row-desc` text has no row in `i18n.js` (6 columns: en|fr|es|de|ja|pt).
- New files the packaged app needs must be added to `build.files` in `package.json`.
- Use the scratchpad for probes, never the repo.
