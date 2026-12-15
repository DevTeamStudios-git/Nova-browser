// Signed tokens for the relay. The relay keeps no database: every client id,
// authorization code, access token, refresh token, device key and pairing
// proof is a payload signed with RELAY_SECRET (HMAC-SHA256, one derived key per
// purpose, so a token of one kind can never pass as another).
//
// Format: <prefix><base64url(JSON payload)>.<base64url(MAC)>
// Kill switch: tokens issued before `validAfter` (seconds) are refused, so
// raising TOKENS_VALID_AFTER logs every AI app and every Nova out at once.
const crypto = require('crypto');

const PREFIX = {
  client: 'nvc_',  // a client registered through /register
  request: 'nvq_', // an authorization request, carried through the sign-in page
  code: 'nvo_',    // an authorization code
  access: 'nva_',  // an access token for /mcp
  refresh: 'nvr_', // a refresh token
  device: 'nvd_',  // a Nova device key (replaces the Supabase token after the first link)
  proof: 'nvp_',   // proof that a Nova device approved an AI app (a grant)
  cookie: 'nvk_',  // short-lived browser state during Google sign-in
};

const b64 = s => Buffer.from(s).toString('base64url');

function createSigner(secret, { validAfter = 0, now = () => Date.now() } = {}) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('RELAY_SECRET must be at least 32 characters');
  const keys = new Map();
  const keyFor = purpose => {
    if (!keys.has(purpose)) keys.set(purpose, crypto.createHmac('sha256', secret).update('nova-relay:' + purpose).digest());
    return keys.get(purpose);
  };
  const mac = (purpose, data) => crypto.createHmac('sha256', keyFor(purpose)).update(data).digest('base64url');
  const seconds = () => Math.floor(now() / 1000);

  return {
    sign(purpose, payload, ttlSeconds) {
      if (!PREFIX[purpose]) throw new Error('Unknown token purpose');
      const body = { ...payload, iat: seconds() };
      if (ttlSeconds) body.exp = body.iat + ttlSeconds;
      const data = b64(JSON.stringify(body));
      return PREFIX[purpose] + data + '.' + mac(purpose, data);
    },
    // The payload, or null when the token is forged, of another kind, expired or revoked by the kill switch.
    verify(purpose, token) {
      const prefix = PREFIX[purpose];
      if (!prefix || typeof token !== 'string' || token.length > 8192 || !token.startsWith(prefix)) return null;
      const [data, sig, extra] = token.slice(prefix.length).split('.');
      if (!data || !sig || extra !== undefined) return null;
      const want = Buffer.from(mac(purpose, data));
      const got = Buffer.from(sig);
      if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
      let body;
      try { body = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); } catch { return null; }
      if (!body || typeof body !== 'object') return null;
      if (body.exp && body.exp < seconds()) return null;
      if (validAfter && !(body.iat >= validAfter)) return null;
      return body;
    },
    // A secret derived from a value (client secrets for registered confidential clients).
    derive(purpose, value) { return 'nvs_' + mac('derive:' + purpose, String(value)); },
  };
}

// RFC 7636 S256
const pkceChallenge = verifier => crypto.createHash('sha256').update(String(verifier)).digest('base64url');
const randomId = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

module.exports = { createSigner, pkceChallenge, randomId, safeEqual, PREFIX };
