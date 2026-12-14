// Local audit log of every MCP call: what was asked, by which app, and the outcome.
// Typed text, keys and anything that looks like a token is masked; page content
// is never written. One JSON object per line in userData/mcp-log.jsonl.
const fs = require('fs');

const SECRET_KEYS = /^(text|value|token|password|secret|key|keys|code|authorization)$/i;
const TOKENISH = /\b(nova_[\w-]{20,}|sk-[\w-]{16,}|gh[pousr]_[\w]{20,}|eyJ[\w-]+\.[\w-]+\.[\w-]+|[A-Za-z0-9+/_-]{40,})\b/g;

function mask(value, key = '') {
  if (value == null) return value;
  if (SECRET_KEYS.test(key)) return typeof value === 'string' ? `«${value.length} characters hidden»` : '«hidden»';
  if (typeof value === 'string') return value.replace(TOKENISH, '«hidden»').slice(0, 300);
  if (Array.isArray(value)) return value.slice(0, 20).map(v => mask(v));
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).slice(0, 30).map(([k, v]) => [k, mask(v, k)]));
  return value;
}

function createLog(file, { max = 500 } = {}) {
  const recent = [];
  let stream = null;
  try { stream = fs.createWriteStream(file, { flags: 'a' }); stream.on('error', () => { stream = null; }); } catch {}
  return {
    add(entry) {
      const e = { at: new Date().toISOString(), ...entry, args: mask(entry.args || {}) };
      recent.push(e);
      if (recent.length > max) recent.shift();
      try { stream?.write(JSON.stringify(e) + '\n'); } catch {}
      return e;
    },
    recent({ clientId, limit = 50 } = {}) {
      return recent.filter(e => !clientId || e.clientId === clientId).slice(-Math.max(1, Math.min(200, limit)));
    },
    close() { try { stream?.end(); } catch {} },
  };
}

module.exports = { createLog, mask };
