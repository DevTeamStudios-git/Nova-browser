# Nova Browser

Electron browser with tabs, split panes and sidebar apps.

The desktop interface uses a loopback-only HTTP server at `http://localhost:47531`
so authentication SDKs receive a usable origin. The port must be available when
Nova starts. Existing `nova*` preferences are imported once from the earlier file
origin; bookmarks and history continue using the existing profile files.

Settings → Languages switches the interface immediately between English, French,
Spanish, German, Japanese and Portuguese, and remembers the selection. Settings
labels/descriptions, core menus and tooltips are translated; web pages, user data
and AI responses keep their original language.

```powershell
npm ci
npm start
```

Run the rendering regression checks with `npm test`. They launch the installed
Electron runtime with a temporary profile and a local HTTP fixture, and cover
startup, CSS grid/flex layout, iframe failures/navigation, page isolation,
native dialogs, zoom settings, overlays, vertical tabs, compact mode, sidebars,
split panes, resizing, fullscreen bounds and New Tab navigation.

AI Assistant: select a provider under Settings → AI Assistant and save its API
key. You can override its model ID there. Together requires an explicit model ID
because its previous free model was retired. Puter uses the **Sign in to Puter**
button in the assistant instead of an API key. Provider access, quotas and billing
depend on your account.

AI regression checks use synthetic keys and mocked provider responses, covering
encrypted key save/restore, provider routing, chat submission, Puter sign-in,
errors and timeouts. They do not make billable inference requests.

Nova accounts run on Supabase (project `Nova-browser`). The schema and row-level
security live in `supabase/migrations/`. Sign-in offers email + password (new accounts
confirm through the link in Supabase's email) and Google through Supabase's PKCE flow in a
separate sign-in window. One-time setup in the Supabase dashboard:

- Authentication → URL Configuration → Redirect URLs: add `http://localhost:47531/auth/callback` and `http://localhost:47531/auth/confirmed`
- Authentication → Sign In / Providers → Google: enable it and paste a Google OAuth client ID and secret

**Live** (the button left of New Window) starts or joins a shared session by a
6-character code. Members see each other's named cursors on the same page; in
Follow mode, guests open the host's tabs. Sessions, members and chat are stored
in Supabase and visible only to members; presence, cursors and tab sync use a
private Realtime channel. Only URLs, tab titles and pointer positions are shared.

**Site permissions**: sites must ask before using the camera, microphone, location,
notifications, clipboard reading, screen capture or an app on your computer. Nova
asks in a bubble under the address bar's lock, like Chrome and Edge. Allow and Block
are remembered per site; closing the bubble, leaving the page or closing the tab
decides nothing. Private windows never save a decision. Change
or reset decisions in the site's Site settings. USB, HID, serial and Bluetooth
devices are refused for now.

**AI apps (MCP)** — Claude Code, Claude Desktop and other MCP apps on this
computer can drive Nova. It is off by default: Settings → AI Assistant → AI apps →
"Let AI apps control Nova", then "Connect an app". Nova shows the key once and the
command to run, for Claude Code:

```powershell
claude mcp add --transport http nova http://127.0.0.1:47532/mcp --header "Authorization: Bearer <key>"
```

Nova listens on 127.0.0.1 only and refuses requests from web pages. Each app has its
own key; removing the app revokes it. For each action type (reading, clicking and
typing, buying/sending/posting/deleting…) you choose Allow, Ask or Block; Ask shows
a bubble under the lock, and risky steps are asked every time. AI apps never see
private windows, never type into password, payment or one-time-code fields and never
receive their values. A bar shows when an app is controlling Nova; Stop or Esc
pauses it until you click Resume. Calls are logged on this computer with typed text
hidden (Settings → AI apps → Activity log).

**AI browser control** is off by default. Settings → AI Assistant → "Let Nova AI
control tabs" adds an Agent button to the AI panel. The model proposes a plan,
you approve it, and it then acts in the current tab with real clicks and typing
while its cursor is shown on the page. Stop (or Esc) halts it. It never types
into password or payment fields, and asks again before submitting forms, buying,
sending or deleting.

The checks use the project's Chromium engine; they do not establish compatibility
with every website or with APIs introduced in newer Chrome/Edge versions.
