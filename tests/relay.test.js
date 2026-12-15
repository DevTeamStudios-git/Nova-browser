// The Nova relay on its own: OAuth (registration, metadata documents, PKCE,
// refresh), sign-in and pairing, routing to Nova devices, offline answers and
// the kill switch. Nova devices are simulated with plain WebSocket clients.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const WebSocket = require('ws');
const { createRelay } = require('../relay/relay');
const { listTools, file: toolsFile } = require('../relay/make-tools');

const SECRET = 'test-secret-'.padEnd(48, 'x');
const users = { 'supa-u1': { id: 'u1', email: 'a@example.com' }, 'supa-u2': { id: 'u2', email: 'b@example.com' } };
const auth = {
  async verifyAccessToken(t) { return users[t] ? { ...users[t], exp: Math.floor(Date.now() / 1000) + 3600 } : null; },
  async signInPassword(email, pw) { const u = Object.values(users).find(x => x.email === email); return u && pw === 'right' ? u : { error: 'Wrong email or password' }; },
};
const delay = ms => new Promise(r => setTimeout(r, ms));
const verifier = () => crypto.randomBytes(32).toString('base64url');
const challenge = v => crypto.createHash('sha256').update(v).digest('base64url');

async function start(extra = {}) {
  const relay = createRelay({ publicUrl: 'http://127.0.0.1:1', secret: SECRET, auth, tools: [{ name: 'list_tabs', inputSchema: { type: 'object' } }], allowInsecureClientUrls: true, ...extra });
  const port = await relay.listen(0, '127.0.0.1');
  // The public URL must match the listening port: rebuild with it.
  await relay.close();
  const r2 = createRelay({ publicUrl: `http://127.0.0.1:${port}`, secret: SECRET, auth, tools: [{ name: 'list_tabs', inputSchema: { type: 'object' } }], allowInsecureClientUrls: true, ...extra });
  await r2.listen(port, '127.0.0.1');
  return { relay: r2, base: `http://127.0.0.1:${port}` };
}

// A simulated Nova device.
function device(base, hello, { answer } = {}) {
  const ws = new WebSocket(base.replace('http', 'ws') + '/device');
  const inbox = [];
  const waiters = [];
  ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.type === 'rpc') {
      const reply = answer ? answer(m) : { jsonrpc: '2.0', id: m.body.id, result: { content: [{ type: 'text', text: `device ${hello.device.id} ran ${m.body.params?.name || m.body.method}` }] } };
      ws.send(JSON.stringify({ type: 'rpc-result', id: m.id, status: 200, body: reply }));
    }
    inbox.push(m);
    for (const w of waiters.splice(0)) w();
  });
  const closed = new Promise(r => ws.on('close', (code, reason) => r({ code, reason: String(reason) })));
  const next = async (type, ms = 3000) => {
    const end = Date.now() + ms;
    for (;;) {
      const i = inbox.findIndex(m => m.type === type);
      if (i >= 0) return inbox.splice(i, 1)[0];
      if (Date.now() > end) throw new Error('No ' + type + ' message; got ' + JSON.stringify(inbox));
      await new Promise(r => { waiters.push(r); setTimeout(r, 100); });
    }
  };
  const opened = new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  opened.then(() => ws.send(JSON.stringify({ type: 'hello', ...hello })));
  return { ws, next, closed, send: m => ws.send(JSON.stringify(m)), close: () => ws.close() };
}

const form = obj => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(obj).toString(), redirect: 'manual' });
const rpc = (base, token, body) => fetch(base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', ...body }) });

// Walks the whole authorization: sign-in page, password, pairing approved by `approve`.
async function authorize(base, clientId, redirect, { approve } = {}) {
  const v = verifier();
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: challenge(v), code_challenge_method: 'S256', state: 'st8', resource: base + '/mcp' });
  const page = await fetch(`${base}/authorize?${q}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  const request = /name="request" value="([^"]+)"/.exec(html)[1];
  const wrong = await fetch(base + '/authorize', form({ request, email: 'a@example.com', password: 'nope' }));
  assert.equal(wrong.status, 401, 'a wrong password is refused');
  const signed = await fetch(base + '/authorize', form({ request, email: 'a@example.com', password: 'right' }));
  assert.equal(signed.status, 303);
  const cookie = signed.headers.get('set-cookie').split(';')[0];
  const pid = new URL(signed.headers.get('location'), base).searchParams.get('p');
  const status = async (retry) => (await fetch(`${base}/authorize/status?p=${pid}${retry ? '&retry=1' : ''}`, { headers: { cookie } })).json();
  assert.equal((await fetch(`${base}/authorize/status?p=${pid}`)).status, 200);
  assert.equal((await (await fetch(`${base}/authorize/status?p=${pid}`)).json()).state, 'expired', 'the status needs the browser cookie');
  if (approve) await approve(status);
  let s;
  for (let i = 0; i < 50; i++) { s = await status(); if (s.redirect) break; await delay(50); }
  return { s, v };
}

test('relay tools.json matches Nova\'s tool catalog', async () => {
  assert.deepEqual(JSON.parse(fs.readFileSync(toolsFile, 'utf8')), JSON.parse(JSON.stringify(await listTools())), 'run node relay/make-tools.js');
});

test('relay: OAuth, pairing in Nova, routing and offline answers', { timeout: 30000 }, async () => {
  const { relay, base } = await start();
  try {
    // Discovery
    const unauth = await rpc(base, null, { id: 1, method: 'initialize', params: {} });
    assert.equal(unauth.status, 401);
    assert.match(unauth.headers.get('www-authenticate'), /resource_metadata="http:\/\/127\.0\.0\.1:\d+\/\.well-known\/oauth-protected-resource\/mcp"/);
    const prm = await (await fetch(base + '/.well-known/oauth-protected-resource/mcp')).json();
    assert.equal(prm.resource, base + '/mcp');
    const asm = await (await fetch(base + '/.well-known/oauth-authorization-server')).json();
    assert.deepEqual(asm.code_challenge_methods_supported, ['S256']);
    assert.equal(asm.client_id_metadata_document_supported, true);

    // Dynamic registration
    assert.equal((await fetch(base + '/register', { method: 'POST', body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }) })).status, 400, 'plain http redirects are refused');
    const reg = await (await fetch(base + '/register', { method: 'POST', body: JSON.stringify({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none' }) })).json();
    assert.match(reg.client_id, /^nvc_/);
    const redirect = 'https://claude.ai/api/mcp/auth_callback';
    const bad = await fetch(`${base}/authorize?${new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'https://evil.example/cb', code_challenge: challenge(verifier()), code_challenge_method: 'S256' })}`);
    assert.equal(bad.status, 400, 'an unregistered redirect is refused, not followed');
    const noPkce = await fetch(`${base}/authorize?${new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirect })}`);
    assert.equal(noPkce.status, 400, 'PKCE is required');

    // Nova offline during sign-in: the page says so; a Nova coming online gets the request.
    let nova;
    const { s, v } = await authorize(base, reg.client_id, redirect, { approve: async status => {
      assert.equal((await status()).state, 'offline');
      const intruder = device(base, { token: 'stolen', device: { id: 'dev-intruder' } });
      assert.equal((await intruder.closed).code, 4001, 'a device must prove the account');
      nova = device(base, { token: 'supa-u1', device: { id: 'device-one', name: 'PC' }, grants: [] });
      const welcome = await nova.next('welcome');
      assert.equal(welcome.email, 'a@example.com');
      assert.match(welcome.device_key, /^nvd_/);
      nova.key = welcome.device_key;
      const pair = await nova.next('pair');
      assert.equal(pair.grant.name, 'Claude');
      assert.equal(pair.grant.host, 'claude.ai');
      nova.send({ type: 'pair-result', id: pair.id, allow: true });
      const paired = await nova.next('paired');
      assert.match(paired.grant.proof, /^nvp_/);
      nova.grant = paired.grant;
    } });
    const back = new URL(s.redirect);
    assert.equal(back.origin + back.pathname, redirect);
    assert.equal(back.searchParams.get('state'), 'st8');
    assert.equal(back.searchParams.get('iss'), base);
    const code = back.searchParams.get('code');

    // Token exchange with PKCE, single use
    assert.equal((await fetch(base + '/token', form({ grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: redirect, code_verifier: verifier() }))).status, 400, 'a wrong PKCE verifier fails');
    const tok = await (await fetch(base + '/token', form({ grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: redirect, code_verifier: v }))).json();
    assert.match(tok.access_token, /^nva_/);
    assert.equal(tok.expires_in, 3600);
    assert.equal((await fetch(base + '/token', form({ grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: redirect, code_verifier: v }))).status, 400, 'codes work once');

    // MCP through the relay
    const init = await (await rpc(base, tok.access_token, { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).json();
    assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.equal(init.result.serverInfo.name, 'nova');
    assert.equal((await rpc(base, tok.access_token, { method: 'notifications/initialized' })).status, 202);
    const called = await (await rpc(base, tok.access_token, { id: 2, method: 'tools/call', params: { name: 'list_tabs', arguments: {} } })).json();
    assert.equal(called.result.content[0].text, 'device device-one ran list_tabs', 'the call reached the paired Nova');
    assert.equal((await rpc(base, 'nva_forged.sig', { id: 3, method: 'tools/list' })).status, 401);

    // Offline: tools stay listed, calls explain what to do.
    nova.close();
    await nova.closed;
    await delay(50);
    const listed = await (await rpc(base, tok.access_token, { id: 4, method: 'tools/list' })).json();
    assert.equal(listed.result.tools[0].name, 'list_tabs');
    const offline = await (await rpc(base, tok.access_token, { id: 5, method: 'tools/call', params: { name: 'list_tabs', arguments: {} } })).json();
    assert.equal(offline.result.isError, true);
    assert.match(offline.result.content[0].text, /Nova is offline\. Open Nova on your computer, sign in as a@example\.com/);

    // Reconnecting with the device key and proof routes again; a proof for another device does not.
    const other = device(base, { device_key: nova.key, device: { id: 'device-two' }, grants: [{ id: nova.grant.id, proof: nova.grant.proof }] });
    assert.equal((await other.closed).code, 4001, 'a device key only works for its own device');
    const again = device(base, { device_key: nova.key, device: { id: 'device-one' }, grants: [{ id: nova.grant.id, proof: nova.grant.proof }] });
    assert.deepEqual((await again.next('welcome')).grants, [nova.grant.id]);
    const routed = await (await rpc(base, tok.access_token, { id: 6, method: 'tools/call', params: { name: 'snapshot', arguments: {} } })).json();
    assert.equal(routed.result.content[0].text, 'device device-one ran snapshot');

    // Removing the app in Nova stops routing at once.
    again.send({ type: 'grants', grants: [] });
    await delay(50);
    // The relay asks that Nova again; the user refuses.
    const removedCall = rpc(base, tok.access_token, { id: 7, method: 'tools/call', params: { name: 'snapshot', arguments: {} } });
    const pairAgain = await again.next('pair');
    again.send({ type: 'pair-result', id: pairAgain.id, allow: false });
    const removed = await (await removedCall).json();
    assert.equal(removed.result.isError, true);
    assert.match(removed.result.content[0].text, /did not approve Claude/);

    // Refresh tokens work for the same client only.
    const refreshed = await (await fetch(base + '/token', form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: reg.client_id }))).json();
    assert.match(refreshed.access_token, /^nva_/);
    const reg2 = await (await fetch(base + '/register', { method: 'POST', body: JSON.stringify({ client_name: 'Other', redirect_uris: ['https://other.example/cb'] }) })).json();
    assert.equal((await fetch(base + '/token', form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: reg2.client_id }))).status, 400);
    await fetch(base + '/revoke', form({ token: tok.refresh_token, client_id: reg.client_id }));
    assert.equal((await fetch(base + '/token', form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: reg.client_id }))).status, 400, 'a revoked refresh token stops working');

    // Confidential clients must send their secret.
    const conf = await (await fetch(base + '/register', { method: 'POST', body: JSON.stringify({ client_name: 'Conf', redirect_uris: ['https://c.example/cb'], token_endpoint_auth_method: 'client_secret_post' }) })).json();
    assert.match(conf.client_secret, /^nvs_/);
    assert.equal((await fetch(base + '/token', form({ grant_type: 'refresh_token', refresh_token: 'x', client_id: conf.client_id, client_secret: 'wrong' }))).status, 401);
    again.close();
  } finally { await relay.close(); }
});

test('relay: client metadata documents, a second Nova and the kill switch', { timeout: 30000 }, async () => {
  const meta = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ client_id: `http://127.0.0.1:${meta.address().port}/client.json`, client_name: 'Meta App', redirect_uris: ['http://127.0.0.1:9/cb'] }));
  });
  await new Promise(r => meta.listen(0, '127.0.0.1', r));
  const clientId = `http://127.0.0.1:${meta.address().port}/client.json`;
  const { relay, base } = await start();
  try {
    const one = device(base, { token: 'supa-u1', device: { id: 'device-one' } });
    await one.next('welcome');
    const { s, v } = await authorize(base, clientId, 'http://127.0.0.1:5555/cb', { approve: async () => {
      const pair = await one.next('pair');
      assert.equal(pair.grant.name, 'Meta App');
      one.send({ type: 'pair-result', id: pair.id, allow: true });
      await one.next('paired');
    } });
    assert.ok(s.redirect.startsWith('http://127.0.0.1:5555/cb?'), 'loopback redirects may use any port');
    const code = new URL(s.redirect).searchParams.get('code');
    const tok = await (await fetch(base + '/token', form({ grant_type: 'authorization_code', code, client_id: clientId, code_verifier: v }))).json();
    assert.match(tok.access_token, /^nva_/);

    // The approving Nova goes offline; another Nova of the same account is asked on the next call.
    one.close(); await one.closed;
    const two = device(base, { token: 'supa-u1', device: { id: 'device-two' } });
    await two.next('welcome');
    const call = rpc(base, tok.access_token, { id: 1, method: 'tools/call', params: { name: 'list_tabs', arguments: {} } });
    const pair = await two.next('pair');
    two.send({ type: 'pair-result', id: pair.id, allow: true });
    const r = await (await call).json();
    assert.equal(r.result.content[0].text, 'device device-two ran list_tabs');

    // Another account's Nova never receives this app's calls.
    const stranger = device(base, { token: 'supa-u2', device: { id: 'device-three' } });
    await stranger.next('welcome');
    two.close(); await two.closed;
    const r2 = await (await rpc(base, tok.access_token, { id: 2, method: 'tools/call', params: { name: 'list_tabs', arguments: {} } })).json();
    assert.match(r2.result.content[0].text, /Nova is offline/);
    stranger.close();
  } finally { await relay.close(); meta.close(); }

  // Kill switches
  const later = await start({ validAfter: Math.floor(Date.now() / 1000) + 60 });
  try {
    const reg = await (await later.relay.signer.sign('access', { u: 'u1', g: 'g_x', c: 'c' }, 3600));
    assert.equal((await rpc(later.base, reg, { id: 1, method: 'tools/list' })).status, 401, 'tokens issued before TOKENS_VALID_AFTER are refused');
  } finally { await later.relay.close(); }
  const off = await start({ disabled: () => true });
  try { assert.equal((await rpc(off.base, 'x', { id: 1, method: 'tools/list' })).status, 503); } finally { await off.relay.close(); }
});
