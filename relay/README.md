# Nova relay

Lets AI apps on the web (Claude on the web and on phones) use Nova on the user's computer. Claude connects to custom connectors from Anthropic's cloud, so it cannot reach `127.0.0.1`: the relay is the public HTTPS MCP endpoint, and Nova opens an outbound WebSocket to it.

```
AI app ──HTTPS /mcp (OAuth)──▶ relay ◀──WebSocket /device── Nova on the computer
```

The relay runs no browser and has no database. It passes each MCP request to the user's Nova and the answer back, in memory only.

## Flow

1. The user turns on **Settings → AI Assistant → AI apps → Let AI apps on the web use Nova** while signed in to their Nova account. Nova links once with the account's Supabase access token; the relay answers with a **device key** (30 days) that Nova uses from then on.
2. In Claude, the user adds a custom connector with `https://<relay>/mcp`. Claude registers (`/register`, or a Client ID Metadata Document), then opens `/authorize`.
3. The user signs in with their Nova account on the relay page (email and password, or Google when enabled).
4. Nova shows a bubble: *Claude wants to use Nova on this computer from the web*. Allow gives Nova a signed **proof** for this app (the grant), and Claude gets its code.
5. Claude's requests go to `/mcp` with a 1-hour access token. The relay sends them only to Nova devices of the same account that hold the grant's proof. Nova checks the grant again and runs the request through the same tools, Allow / Ask / Block settings, pause and log as local apps.
6. If Nova is closed, `tools/list` still answers (from `tools.json`) and every call returns *Nova is offline…* with what to do.

## Security model

| Risk | Answer |
| --- | --- |
| A stolen Nova password | Not enough: each app must also be approved in Nova on the computer. |
| A token of one kind used as another | One HMAC key per token kind (`tokens.js`). |
| Replay of an authorization code | Codes last 2 minutes, work once, need the PKCE verifier. |
| A device pretending to be another | Device keys and proofs are bound to the device id and the account. |
| Page content | Passes through memory only; logs carry ids, never content, tokens or emails. |
| Relay breach | Short-lived tokens, per-device pairing, kill switches below. A security review is still needed before a public launch (Phase 3). |
| Supabase tokens | Sent once per device to link; never stored by the relay. |

Not yet: rotation detection for refresh tokens (a revoked refresh token is only remembered until the relay restarts), per-user quotas beyond a request rate limit, and a privacy policy page (Phase 3).

## Configuration (Railway variables)

| Variable | |
| --- | --- |
| `PUBLIC_URL` | The relay's https origin, such as `https://relay-production-b6b3070c.up.railway.app` |
| `RELAY_SECRET` | 32+ random characters. Changing it signs everyone out |
| `SUPABASE_URL` | `https://rcwomdhphtlfjayxgpas.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | The publishable key (the one in `nova-cloud.js`) |
| `GOOGLE_SIGN_IN` | `1` to offer Google. First add `<PUBLIC_URL>/auth/callback` in Supabase → Authentication → URL Configuration → Redirect URLs |
| `RELAY_DISABLED` | `1` refuses all traffic (kill switch) |
| `TOKENS_VALID_AFTER` | Unix seconds: tokens, device keys and proofs issued earlier are refused (kill switch) |

Railway: set the service's root directory to `relay`. `railway.json` sets the start command and the `/health` check. Nova's built-in relay address is `DEFAULT_RELAY_URL` in `mcp/relay-client.js`; `NOVA_RELAY_URL` overrides it for development (http only to localhost).

## Development

```powershell
node relay/make-tools.js      # after changing mcp/tools.js; tests/relay.test.js checks it
node --test tests/relay.test.js tests/relay-e2e.test.js
```
