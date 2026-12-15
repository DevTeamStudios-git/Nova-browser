// Nova accounts live in Supabase Auth. The relay only uses Supabase's public
// API with the publishable key: it signs people in (email and password, or
// Google through PKCE) and checks the access token a Nova presents when it
// first links. It never stores Supabase tokens or passwords.

function createSupabaseAuth({ url, key, fetchImpl = fetch }) {
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are required');
  const base = url.replace(/\/+$/, '') + '/auth/v1';
  const headers = extra => ({ apikey: key, 'Content-Type': 'application/json', ...extra });

  async function call(path, init) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 10000);
    try {
      const res = await fetchImpl(base + path, { ...init, signal: ctl.signal, redirect: 'error' });
      const body = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, body };
    } finally { clearTimeout(timer); }
  }
  const person = u => (u && typeof u.id === 'string' ? { id: u.id, email: String(u.email || '') } : null);
  // exp of a JWT, read without checking it: Supabase already checked the token in /user.
  const expOf = jwt => {
    try { return JSON.parse(Buffer.from(String(jwt).split('.')[1], 'base64url').toString('utf8')).exp || 0; } catch { return 0; }
  };

  return {
    // The person behind a Supabase access token, or null.
    async verifyAccessToken(token) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 8192) return null;
      const r = await call('/user', { headers: headers({ Authorization: `Bearer ${token}` }) });
      const p = r.ok ? person(r.body) : null;
      return p && { ...p, exp: expOf(token) };
    },
    async signInPassword(email, password) {
      const r = await call('/token?grant_type=password', { method: 'POST', headers: headers(), body: JSON.stringify({ email, password }) });
      if (!r.ok) return { error: r.status === 400 ? 'Wrong email or password, or the email is not confirmed yet.' : 'Nova accounts are unavailable right now. Try again in a moment.' };
      return person(r.body.user) || { error: 'Sign-in failed.' };
    },
    // Where to send the browser for Google sign-in. Supabase returns to redirectTo with ?code=.
    // redirectTo must be listed in Supabase → Authentication → URL Configuration → Redirect URLs.
    googleUrl(redirectTo, challenge) {
      const q = new URLSearchParams({ provider: 'google', redirect_to: redirectTo, code_challenge: challenge, code_challenge_method: 's256' });
      return `${base}/authorize?${q}`;
    },
    async googleFinish(code, verifier) {
      const r = await call('/token?grant_type=pkce', { method: 'POST', headers: headers(), body: JSON.stringify({ auth_code: code, code_verifier: verifier }) });
      if (!r.ok) return { error: 'Google sign-in did not finish. Try again.' };
      return person(r.body.user) || { error: 'Sign-in failed.' };
    },
  };
}

module.exports = { createSupabaseAuth };
