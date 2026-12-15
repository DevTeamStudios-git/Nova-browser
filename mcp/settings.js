// Settings for the Nova MCP connector, kept in the main process.
// Only Nova's own Settings page can change them: no MCP tool can.
//  - enabled: the connector is off until the user turns it on
//  - port: the localhost port (127.0.0.1 only)
//  - policy: Allow / Ask / Block for each action type
//  - clients: AI apps the user connected, each with its own token (only a hash is stored)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ACTION_TYPES = {
  read:     { default: 'allow', choices: ['allow', 'ask', 'block'] }, // read pages and tabs
  interact: { default: 'allow', choices: ['allow', 'ask', 'block'] }, // click, type, navigate
  risky:    { default: 'ask',   choices: ['allow', 'ask', 'block'] }, // buy, send, post, delete
  upload:   { default: 'ask',   choices: ['allow', 'ask', 'block'] }, // upload files, grant site permissions
  private:  { default: 'ask',   choices: ['allow', 'ask', 'block'] }, // cookies, storage, history
  scripts:  { default: 'block', choices: ['allow', 'ask', 'block'] }, // run scripts, change settings
};
const DEFAULT_PORT = 47532;

const hashToken = token => crypto.createHash('sha256').update(String(token)).digest('hex');

function createSettings(file) {
  let data = { enabled: false, port: DEFAULT_PORT, policy: {}, clients: [] };
  try { data = { ...data, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch {}
  if (!Array.isArray(data.clients)) data.clients = [];
  const save = () => {
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, 2)); } catch {}
  };
  const policyOf = type => {
    const t = ACTION_TYPES[type];
    if (!t) return 'block';
    const v = data.policy?.[type];
    return t.choices.includes(v) ? v : t.default;
  };
  return {
    get enabled() { return !!data.enabled; },
    get port() { return Number.isInteger(data.port) && data.port > 1024 && data.port < 65536 ? data.port : DEFAULT_PORT; },
    setEnabled(on) { data.enabled = !!on; save(); },
    setPort(port) {
      const p = Number(port);
      if (!Number.isInteger(p) || p <= 1024 || p >= 65536) throw new Error('Choose a port between 1025 and 65535');
      data.port = p; save();
    },
    policyOf,
    policy() { return Object.fromEntries(Object.keys(ACTION_TYPES).map(k => [k, policyOf(k)])); },
    setPolicy(type, value) {
      const t = ACTION_TYPES[type];
      if (!t || !t.choices.includes(value)) throw new Error('Unknown action type or choice');
      data.policy = { ...data.policy, [type]: value }; save();
    },
    // A new client gets a random token, shown once; Nova keeps only its hash.
    addClient(name) {
      const clean = String(name || '').trim().slice(0, 40) || 'AI app';
      const token = 'nova_' + crypto.randomBytes(32).toString('base64url');
      // The first characters of the key are kept so the user can tell which app config uses which key.
      const client = { id: crypto.randomUUID(), name: clean, tokenHash: hashToken(token), hint: token.slice(0, 9), created: Date.now(), lastUsed: null };
      data.clients.push(client); save();
      return { client: publicClient(client), token };
    },
    removeClient(id) { data.clients = data.clients.filter(c => c.id !== id); save(); },
    clients() { return data.clients.map(publicClient); },
    // Constant-time comparison of the presented token's hash with each client's.
    clientForToken(token) {
      if (!token) return null;
      const h = Buffer.from(hashToken(token), 'hex');
      let found = null;
      for (const c of data.clients) {
        const ch = Buffer.from(c.tokenHash || '', 'hex');
        if (ch.length === h.length && crypto.timingSafeEqual(ch, h)) found = c;
      }
      return found;
    },
    touchClient(client) {
      const now = Date.now();
      if (!client.lastUsed || now - client.lastUsed > 60000) { client.lastUsed = now; save(); }
    },

    // ── Relay (AI apps on the web) ──────────────────────────────────────────
    // deviceKey: issued by the relay when this Nova first linked with the
    // signed-in account; grants: AI apps the user approved here, each with the
    // relay's signed proof of that approval.
    get relayEnabled() { return !!relay().enabled; },
    setRelayEnabled(on) { data.relay = { ...relay(), enabled: !!on }; save(); },
    get deviceId() {
      const r = relay();
      if (!r.deviceId) { data.relay = { ...r, deviceId: crypto.randomUUID() }; save(); }
      return data.relay.deviceId;
    },
    relayLink() { const r = relay(); return { deviceKey: r.deviceKey || '', userId: r.userId || '', email: r.email || '' }; },
    setRelayLink({ deviceKey, userId, email }) {
      const r = relay();
      // Another account: the apps approved for the previous one no longer apply.
      const grants = r.userId && userId && r.userId !== userId ? [] : r.grants;
      data.relay = { ...r, deviceKey: String(deviceKey || ''), userId: String(userId || ''), email: String(email || '').slice(0, 200), grants }; save();
    },
    clearRelayLink({ keepGrants = false } = {}) {
      const r = relay();
      data.relay = { ...r, deviceKey: '', ...(keepGrants ? {} : { userId: '', email: '', grants: [] }) }; save();
    },
    grants() { return relay().grants.map(g => ({ id: g.id, name: g.name, host: g.host, approved: g.approved, lastUsed: g.lastUsed || null })); },
    grantProofs() { return relay().grants.map(g => ({ id: g.id, proof: g.proof })); },
    grant(id) { return relay().grants.find(g => g.id === id) || null; },
    addGrant({ id, name, host, proof }) {
      if (!/^g_[\w-]{4,40}$/.test(String(id)) || typeof proof !== 'string') return;
      const r = relay();
      const g = { id, name: String(name || 'AI app').slice(0, 40), host: String(host || '').slice(0, 120), proof, approved: Date.now(), lastUsed: null };
      data.relay = { ...r, grants: [...r.grants.filter(x => x.id !== id), g] }; save();
    },
    removeGrant(id) { const r = relay(); data.relay = { ...r, grants: r.grants.filter(g => g.id !== id) }; save(); },
    touchGrant(id) {
      const g = relay().grants.find(x => x.id === id);
      if (g && (!g.lastUsed || Date.now() - g.lastUsed > 60000)) { g.lastUsed = Date.now(); save(); }
    },
  };
  function relay() {
    const r = data.relay && typeof data.relay === 'object' ? data.relay : {};
    return { ...r, grants: Array.isArray(r.grants) ? r.grants : [] };
  }
}
const publicClient = c => ({ id: c.id, name: c.name, hint: c.hint || '', created: c.created, lastUsed: c.lastUsed });

module.exports = { createSettings, ACTION_TYPES, DEFAULT_PORT, hashToken };
