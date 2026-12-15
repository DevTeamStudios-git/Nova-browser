// Nova's link to the Nova relay, for AI apps on the web (Claude web and mobile).
// Nova opens the connection itself (outbound WebSocket): nothing on the internet
// can connect to this computer. Requests from an AI app run through the same
// tools, gate and Allow / Ask / Block settings as local apps.
//
// Linking: the first time, Nova proves the account with the signed-in Supabase
// session; the relay answers with a device key, used from then on, so the
// Supabase token is not sent again. Signing out of Nova unlinks it.
// Pairing: an AI app must be approved here, in Nova's bubble, before it can do
// anything; Nova keeps the relay's signed proof and refuses unknown apps itself.
const os = require('os');

// The production relay. NOVA_RELAY_URL overrides it for development and tests.
const DEFAULT_RELAY_URL = 'https://relay-production-b6b3070c.up.railway.app';

function relayUrl() {
  const raw = process.env.NOVA_RELAY_URL || DEFAULT_RELAY_URL;
  try {
    const u = new URL(raw);
    // Plain http only to this computer (development); the account token must never travel in clear text.
    if (u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))) return u.origin;
  } catch {}
  return '';
}

function createRelayClient({ settings, version, onRpc, pair, onChange }) {
  const url = relayUrl();
  let ws = null, state = 'off', error = '', retry = 0, retryTimer = null, stopped = true;
  let session = null; // { token, userId, email } from the signed-in UI
  const running = new Map(); // rpc id → AbortController
  const pairs = new Map();   // pair id → AbortController
  const blocked = new Map(); // grant id → until (an app the user refused is not asked again for 10 minutes)

  const set = (s, e = '') => { if (s !== state || e !== error) { state = s; error = e; onChange?.(); } };
  const sendMsg = m => { try { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); } catch {} };

  function connect() {
    clearTimeout(retryTimer);
    if (stopped) return;
    if (!url) return set('error', 'No relay address is set for this version of Nova.');
    const link = settings.relayLink();
    const sameUser = !session?.userId || !link.userId || session.userId === link.userId;
    if (!(link.deviceKey && sameUser) && !session?.token) return set('signin');
    set('connecting');
    const socket = new WebSocket(url.replace(/^http/, 'ws') + '/device');
    ws = socket;
    socket.addEventListener('open', () => {
      const hello = { type: 'hello', device: { id: settings.deviceId, name: os.hostname().slice(0, 60), version }, grants: settings.grantProofs() };
      if (link.deviceKey && sameUser) hello.device_key = link.deviceKey; else hello.token = session.token;
      socket.send(JSON.stringify(hello));
    });
    socket.addEventListener('message', ev => { if (ws === socket) onMessage(ev.data).catch(() => {}); });
    socket.addEventListener('close', ev => {
      if (ws !== socket) return;
      ws = null;
      for (const ac of running.values()) ac.abort();
      for (const ac of pairs.values()) ac.abort();
      running.clear(); pairs.clear();
      if (stopped) return set('off');
      if (ev.code === 4001) {
        // The device key or account token was refused: link again with the current sign-in.
        settings.clearRelayLink({ keepGrants: true });
        if (!session?.token) return set('signin');
      }
      const wait = Math.min(60000, 1500 * 2 ** retry++);
      set('connecting', ev.code === 4003 ? String(ev.reason || '') : '');
      retryTimer = setTimeout(connect, wait);
    });
    socket.addEventListener('error', () => {});
  }

  async function onMessage(raw) {
    let m; try { m = JSON.parse(String(raw)); } catch { return; }
    if (m.type === 'welcome') {
      retry = 0;
      if (m.device_key) settings.setRelayLink({ deviceKey: m.device_key, userId: m.user, email: m.email });
      set('online');
      return;
    }
    if (m.type === 'error' && m.code === 'signin') { settings.clearRelayLink({ keepGrants: true }); return; }
    if (m.type === 'rpc') {
      const g = settings.grant(m.grant?.id);
      if (!g) return sendMsg({ type: 'rpc-result', id: m.id, status: 200, body: { jsonrpc: '2.0', id: m.body?.id ?? null, error: { code: -32001, message: 'This AI app is not approved in Nova. Connect it again.' } } });
      settings.touchGrant(g.id);
      const ac = new AbortController();
      running.set(m.id, ac);
      try {
        const r = await onRpc({ id: 'relay:' + g.id, name: g.name, kind: 'relay' }, m.body, ac.signal);
        sendMsg({ type: 'rpc-result', id: m.id, status: r.status, body: r.body });
      } catch (e) {
        sendMsg({ type: 'rpc-result', id: m.id, status: 200, body: { jsonrpc: '2.0', id: m.body?.id ?? null, error: { code: -32603, message: 'Nova could not handle this request' } } });
      } finally { running.delete(m.id); }
      return;
    }
    if (m.type === 'cancel') { running.get(m.id)?.abort(); return; }
    if (m.type === 'pair') {
      const g = m.grant || {};
      if ((blocked.get(g.id) || 0) > Date.now()) return sendMsg({ type: 'pair-result', id: m.id, allow: false });
      const ac = new AbortController();
      pairs.set(m.id, ac);
      let allow = false;
      try { allow = await pair({ name: String(g.name || 'AI app').slice(0, 40), host: String(g.host || '').slice(0, 120), email: settings.relayLink().email }, ac.signal); }
      finally { pairs.delete(m.id); }
      if (ac.signal.aborted) return;
      if (!allow) blocked.set(g.id, Date.now() + 10 * 60000);
      sendMsg({ type: 'pair-result', id: m.id, allow });
      return;
    }
    if (m.type === 'pair-cancel') { pairs.get(m.id)?.abort(); return; }
    if (m.type === 'paired') { settings.addGrant(m.grant || {}); onChange?.(); return; }
  }

  function disconnect() {
    clearTimeout(retryTimer);
    const s = ws; ws = null;
    try { s?.close(1000, 'Turned off'); } catch {}
    for (const ac of running.values()) ac.abort();
    for (const ac of pairs.values()) ac.abort();
  }

  return {
    url,
    connectorUrl: url ? url + '/mcp' : '',
    status: () => ({ state, error, email: settings.relayLink().email, account: session?.email || '' }),
    start() { stopped = false; retry = 0; if (!ws) connect(); },
    stop() { stopped = true; disconnect(); set('off'); },
    // The UI reports the Nova account's session whenever it changes.
    setSession(next, event) {
      const before = session;
      session = next?.token ? { token: String(next.token), userId: String(next.userId || ''), email: String(next.email || '') } : null;
      if (event === 'SIGNED_OUT') { settings.clearRelayLink(); disconnect(); if (!stopped) set('signin'); return; }
      const link = settings.relayLink();
      if (session && link.userId && session.userId !== link.userId) { settings.clearRelayLink(); disconnect(); }
      if (!stopped && !ws && (!before || before.userId !== session?.userId || state === 'signin')) connect();
    },
    // A removed app: tell the relay at once (it stops routing to this Nova).
    grantsChanged() { sendMsg({ type: 'grants', grants: settings.grantProofs() }); onChange?.(); },
    busy: () => running.size > 0,
  };
}

module.exports = { createRelayClient, relayUrl, DEFAULT_RELAY_URL };
