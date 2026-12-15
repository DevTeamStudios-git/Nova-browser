# Handoff: Nova MCP connector

Dec 14, 2026. Read this first, then `Nova MCP connector plan.md` (in the user's Downloads folder), which is the plan being followed.

## Where things stand

- **Phase 0 (hardening): done.** Branch `mcp/phase-0-hardening`, 8 commits on top of `main` (`8d16b9d`, Nova 1.3.1).
- **Phase 1 (local core): done and tested with Claude Code by the user.** Branch `mcp/phase-1-local-core`, branched from phase 0, 7 commits.
- **Nothing is pushed or merged.** The user commits through Claude, never pushes; they push and open PRs themselves.
- **Next: Phase 2 (relay)**, see below.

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

## Run, test, connect

```powershell
npm ci        # npm 11: Electron's install script is approved in package.json "allowScripts"
npm start     # dev profile: %APPDATA%\nova-browser (the installed app uses %APPDATA%\Nova Browser)
npm test      # 18 tests; launches Electron with temp profiles
```

- `tests/mcp-smoke.cjs` drives real Nova with the SDK's own MCP client (auth, tools, policy, bubble, pause, private windows, pixel checks on screenshots).
- **Any extra Nova instance you start (scripts, probes) must set `NOVA_UI_PORT=0`**, otherwise it collides with the user's running Nova on port 47531 and shows "Nova could not start".
- The user's Claude Code has `nova` in **user scope** (`~/.claude.json`), key hint `nova_UTu-…`. A second unused entry `nova_KHnO…` may still exist in Nova. Nova only answers while it runs; a session only loads servers at start.
- `.mcp.json` is git-ignored (it holds a key).

## Known issues and limits

- Electron warns that `safeStorage.isEncryptionAvailable`/`decryptString` are deprecated (password vault, `password-vault.js`). Left alone: changing it touches stored passwords.
- Notifications: Electron's check handler is yes/no, so an undecided site reads `Notification.permission === 'denied'` until it asks.
- Site settings' JavaScript/Images/Pop-ups/Ads/Sound menus are stored but not enforced (pre-existing).
- Not built in Phase 1: per-site policy overrides; the `upload`/`private`/`scripts` action types have no tools yet; a stdio shim; Claude Desktop (chat) is untested and probably needs the relay.
- MCP Ask waits for the user; clients with short request timeouts (the SDK client defaults to 60 s) can time out while the bubble is open.
- macOS/Linux untested.

## Next: Phase 2 (from the plan)

Public relay on Railway (HTTPS, Streamable HTTP), OAuth via Supabase accounts, Nova opening an outbound WebSocket to the relay, per-device pairing approved in Nova, a clear "Nova is offline" error, plus forms, dialogs and downloads tools. Done when Claude web drives the local Nova. Main risks: a relay breach reaching many browsers (short-lived tokens, per-device pairing, kill switch, security review) and page content passing through the relay (don't store it; privacy policy).

## Working notes

- Files use CRLF in the working tree; scripted edits should match `\r?\n`.
- The i18n test fails if a Settings `sp-row-title`/`sp-row-desc` text has no row in `i18n.js` (6 columns: en|fr|es|de|ja|pt).
- New files the packaged app needs must be added to `build.files` in `package.json`.
- Use the scratchpad for probes, never the repo.
