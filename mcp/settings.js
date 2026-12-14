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
  };
}
const publicClient = c => ({ id: c.id, name: c.name, hint: c.hint || '', created: c.created, lastUsed: c.lastUsed });

module.exports = { createSettings, ACTION_TYPES, DEFAULT_PORT, hashToken };
