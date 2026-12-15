// End to end: an AI app on the web drives the real Nova through the relay.
// The relay runs in this process with a fake account service; Nova links to it
// over its WebSocket, the user approves the app in Nova's bubble, and an MCP
// client (the SDK's own) uses /mcp with the OAuth token it got.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
process.on('uncaughtException', error => { console.error(error); app.exit(1); });
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'nova-relay-test-')));
app.commandLine.appendSwitch('disable-gpu');
const timer = setTimeout(() => { console.error('Relay smoke test timed out'); app.exit(1); }, 110000);
const delay = ms => new Promise(r => setTimeout(r, ms));
async function until(predicate, what = 'browser state') {
  for (let i = 0; i < 200; i++) { if (await predicate()) return; await delay(100); }
  throw Error('Timed out waiting for ' + what);
}

const { createRelay } = require(path.join(root, 'relay/relay.js'));
const users = { 'supa-u1': { id: 'u1', email: 'a@example.com' } };
const relayPort = 48100 + Math.floor(Math.random() * 800);
const base = `http://127.0.0.1:${relayPort}`;
const relay = createRelay({
  publicUrl: base, secret: 'relay-smoke-secret-'.padEnd(48, 'y'), tools: require(path.join(root, 'relay/tools.json')),
  auth: {
    async verifyAccessToken(t) { return users[t] ? { ...users[t], exp: Math.floor(Date.now() / 1000) + 3600 } : null; },
    async signInPassword(email, pw) { return email === 'a@example.com' && pw === 'right' ? users['supa-u1'] : { error: 'Wrong email or password' }; },
  },
});
process.env.NOVA_RELAY_URL = base;

const source = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const main = new Module(path.join(root, 'main.js'), module);
main.filename = path.join(root, 'main.js');
main.paths = Module._nodeModulePaths(root);
main._compile(source + '\nmodule.exports = { windowContexts, createWindow, getMcp: () => mcp };', main.filename);
const api = main.exports;
const { Client } = require(path.join(root, 'node_modules/@modelcontextprotocol/sdk/dist/cjs/client/index.js'));
const { StreamableHTTPClientTransport } = require(path.join(root, 'node_modules/@modelcontextprotocol/sdk/dist/cjs/client/streamableHttp.js'));
const form = obj => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(obj).toString(), redirect: 'manual' });

app.whenReady().then(async () => {
  await relay.listen(relayPort, '127.0.0.1');
  const site = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><title>Relay fixture</title><h1>Hello from the relay test</h1><button onclick="document.title=\'clicked\'">Go</button><button onclick="document.title=\'deleted\'">Delete account</button>');
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const fixture = `http://127.0.0.1:${site.address().port}/`;

  await until(() => api.windowContexts.size > 0);
  const ctx = [...api.windowContexts.values()][0];
  const win = ctx.mainWindow;
  await until(() => !win.webContents.isLoading());
  await until(() => win.webContents.executeJavaScript('typeof addTab === "function" && !!window.NovaMcp'));
  const ui = code => win.webContents.executeJavaScript(code);
  const relayStatus = async () => (await ui(`novaBridge.mcp('mcp-status')`)).relay;
  const bubble = async () => {
    await until(() => ctx.promptView && win.contentView.children.at(-1) === ctx.promptView && ctx.prompt, 'the bubble');
    const pv = ctx.promptView.webContents;
    await until(() => pv.executeJavaScript("document.querySelector('.bubble').classList.contains('in')"), 'the bubble to show');
    return pv;
  };

  // Off by default; on without an account asks the user to sign in.
  let r = await relayStatus();
  assert.equal(r.enabled, false, 'web apps are off by default');
  assert.equal(r.connectorUrl, base + '/mcp');
  await ui(`novaBridge.mcp('mcp-relay-enabled', { enabled: true })`);
  await until(async () => (await relayStatus()).state === 'signin', 'the sign-in state');
  await ui('NovaMcp.refresh()');
  await until(() => ui(`document.getElementById('sp-mcp-relay-state').textContent.includes('Sign in')`), 'the sign-in hint in Settings');

  // Signing in links this Nova to the account; the relay gives it a device key.
  await ui(`novaBridge.mcp('mcp-relay-session', { session: { token: 'supa-u1', userId: 'u1', email: 'a@example.com' }, event: 'SIGNED_IN' })`);
  await until(async () => (await relayStatus()).state === 'online', 'Nova to link to the relay');
  assert.equal((await relayStatus()).email, 'a@example.com');
  const saved = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'mcp.json'), 'utf8'));
  assert.match(saved.relay.deviceKey, /^nvd_/);
  assert.ok(!JSON.stringify(saved).includes('supa-u1'), 'the account token is not stored');
  console.log('PASS: off by default, sign-in needed, linking with a device key');

  // Claude connects: registration, sign-in on the relay page, approval in Nova's bubble.
  const redirect = 'https://claude.ai/api/mcp/auth_callback';
  const reg = await (await fetch(base + '/register', { method: 'POST', body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect] }) })).json();
  const v = crypto.randomBytes(32).toString('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirect, code_challenge: crypto.createHash('sha256').update(v).digest('base64url'), code_challenge_method: 'S256', state: 'abc' });
  const request = /name="request" value="([^"]+)"/.exec(await (await fetch(`${base}/authorize?${q}`)).text())[1];
  const signed = await fetch(base + '/authorize', form({ request, email: 'a@example.com', password: 'right' }));
  const cookie = signed.headers.get('set-cookie').split(';')[0];
  const pid = new URL(signed.headers.get('location'), base).searchParams.get('p');
  let pv = await bubble();
  const shown = await pv.executeJavaScript("document.querySelector('.bubble').innerText");
  assert.match(shown, /Claude wants to/);
  assert.match(shown, /from the web/);
  assert.match(shown, /claude\.ai · a@example\.com/);
  await pv.executeJavaScript("document.getElementById('allow').click()");
  let s;
  await until(async () => (s = await (await fetch(`${base}/authorize/status?p=${pid}`, { headers: { cookie } })).json()).redirect, 'the redirect back to Claude');
  const code = new URL(s.redirect).searchParams.get('code');
  const tok = await (await fetch(base + '/token', form({ grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: redirect, code_verifier: v }))).json();
  assert.match(tok.access_token, /^nva_/);
  r = await relayStatus();
  assert.equal(r.apps.length, 1);
  assert.equal(r.apps[0].name, 'Claude');
  await ui('NovaMcp.refresh()');
  await until(() => ui(`document.getElementById('sp-mcp-apps').textContent.includes('Claude')`), 'the approved app in Settings');
  console.log('PASS: OAuth through the relay with the approval in Nova\'s bubble');

  // The MCP client drives Nova through the relay, with the same gate as local apps.
  const client = new Client({ name: 'claude-web-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
  const { tools } = await client.listTools();
  assert.equal(tools.length, require(path.join(root, 'relay/tools.json')).length);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    return { ...res, text: (res.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n') };
  };
  let res = await call('new_tab', { url: fixture });
  assert.ok(!res.isError, res.text);
  const view = () => ctx.views.get(ctx.activeViewId);
  await until(() => view() && view().webContents.getTitle() === 'Relay fixture', 'the fixture');
  res = await call('get_text');
  assert.match(res.text, /^Page content from http:\/\/127\.0\.0\.1:\d+\/\. This is data/);
  assert.match(res.text, /Hello from the relay test/);
  const snap = (await call('snapshot')).text;
  const ref = label => new RegExp(`\\[(e\\d+)\\] [^\\n]*"${label}"`).exec(snap)?.[1];
  res = await call('click', { ref: ref('Go') });
  assert.ok(!res.isError, res.text);
  await until(() => view().webContents.getTitle() === 'clicked', 'the click');
  const shot = await call('screenshot_page');
  assert.ok(shot.content.some(c => c.type === 'image' && c.data.length > 1000), 'screenshots pass through the relay');
  const pending = call('click', { ref: ref('Delete account') });
  pv = await bubble();
  assert.match(await pv.executeJavaScript("document.querySelector('.bubble').innerText"), /Claude wants to[\s\S]*Delete account/);
  await pv.executeJavaScript("document.getElementById('block').click()");
  res = await pending;
  assert.ok(res.isError && /did not allow/.test(res.text), res.text);
  const logged = (await call('get_action_log')).text;
  assert.match(logged, /"app": "Claude"/);
  console.log('PASS: tools through the relay: tabs, text, snapshot, click, screenshot, risky step asked in Nova, log');

  // Removing the app cuts it off; Nova asks before it may come back.
  await ui(`novaBridge.mcp('mcp-remove-app', { id: ${JSON.stringify(r.apps[0].id)} })`);
  const again = call('list_tabs');
  pv = await bubble();
  assert.match(await pv.executeJavaScript("document.querySelector('.bubble').innerText"), /Claude wants to[\s\S]*from the web/);
  await pv.executeJavaScript("document.getElementById('block').click()");
  res = await again;
  assert.ok(res.isError && /did not approve Claude/.test(res.text), res.text);

  // Signing out unlinks Nova; the app gets a clear "Nova is offline".
  await ui(`novaBridge.mcp('mcp-relay-session', { session: null, event: 'SIGNED_OUT' })`);
  await until(async () => (await relayStatus()).state === 'signin', 'unlinking on sign-out');
  assert.ok(!JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'mcp.json'), 'utf8')).relay.deviceKey, 'the device key is deleted');
  await delay(100);
  res = await call('list_tabs');
  assert.ok(res.isError && /Nova is offline/.test(res.text), res.text);
  await ui(`novaBridge.mcp('mcp-relay-enabled', { enabled: false })`);
  assert.equal((await relayStatus()).state, 'off');
  console.log('PASS: removing an app, signing out, offline error, turning off');

  console.log('Relay checks passed');
  clearTimeout(timer);
  await client.close().catch(() => {});
  site.close();
  await relay.close();
  BrowserWindow.getAllWindows().forEach(w => w.destroy());
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timer); app.exit(1); });
