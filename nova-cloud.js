// Nova cloud: Supabase auth + profile sync.
// The publishable key is meant to ship in clients; row-level security on every
// table limits each user to their own profile and the Live sessions they joined.
(function () {
  'use strict';
  const SUPABASE_URL = 'https://rcwomdhphtlfjayxgpas.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_ee7ur0-zG2UHlBK8wX_oIg_nsMrAbh8';
  // Must be listed under Authentication → URL Configuration → Redirect URLs.
  const AUTH_REDIRECT = (location.protocol === 'http:' ? location.origin : 'http://localhost:47531') + '/auth/callback';

  // The confirmation email links here; the address is confirmed by Supabase before redirecting.
  const EMAIL_CONFIRMED = AUTH_REDIRECT.replace('/auth/callback', '/auth/confirmed');

  let client = null;
  try {
    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true,
              detectSessionInUrl: false, storageKey: 'nova-auth' },
      realtime: { params: { eventsPerSecond: 40 } },
    });
  } catch (e) { console.warn('[Nova] Supabase unavailable:', e.message); }

  // Firebase-shaped user object, so existing account UI keeps working.
  function adaptUser(u) {
    if (!u) return null;
    const m = u.user_metadata || {};
    return {
      uid: u.id,
      email: u.email || '',
      displayName: m.display_name || m.full_name || m.name || '',
      photoURL: m.avatar_url || m.picture || null,
      createdAt: u.created_at,
      async updateProfile({ displayName }) {
        const { error } = await client.auth.updateUser({ data: { display_name: displayName } });
        if (error) throw error;
        this.displayName = displayName;
        await saveProfile(u.id, { displayName });
      },
    };
  }

  // camelCase app fields -> profile columns. Unknown fields go into settings.
  const COLUMN = { displayName: 'display_name', avatar: 'avatar', accentColor: 'accent_color',
                   bookmarks: 'bookmarks', lastSeen: 'last_seen' };

  async function loadProfile(uid) {
    if (!client || !uid) return null;
    const { data, error } = await client.from('profiles').select('*').eq('id', uid).maybeSingle();
    if (error) { console.warn('[Nova] Profile load:', error.message); return null; }
    if (!data) return null;
    return { displayName: data.display_name, avatar: data.avatar, accentColor: data.accent_color,
             bookmarks: data.bookmarks, lastSeen: data.last_seen, ...(data.settings || {}) };
  }

  async function saveProfile(uid, patch) {
    if (!client || !uid) return;
    const row = { id: uid };
    const extra = {};
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      if (COLUMN[k]) row[COLUMN[k]] = v; else extra[k] = v;
    }
    if (row.accent_color && !/^#[0-9a-f]{6}$/i.test(row.accent_color)) delete row.accent_color;
    if (Object.keys(extra).length) {
      const current = await client.from('profiles').select('settings').eq('id', uid).maybeSingle();
      row.settings = { ...(current.data?.settings || {}), ...extra };
    }
    const { error } = await client.from('profiles').upsert(row);
    if (error) console.warn('[Nova] Profile save:', error.message);
  }

  async function signInPassword(email, password) {
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }

  // Returns true when the project requires email confirmation before sign-in.
  async function signUp(email, password, name) {
    const { data, error } = await client.auth.signUp({
      email, password, options: { data: { display_name: name || '' }, emailRedirectTo: EMAIL_CONFIRMED },
    });
    if (error) throw error;
    return !data.session;
  }

  async function verifyEmailCode(email, token) {
    const { error } = await client.auth.verifyOtp({ email, token, type: 'signup' });
    if (error) throw error;
  }

  async function signInGoogle() {
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: AUTH_REDIRECT, skipBrowserRedirect: true,
                 queryParams: { prompt: 'select_account' } },
    });
    if (error) throw error;
    const result = await window.novaBridge?.oauthWindow(data.url);
    if (!result) throw Object.assign(new Error('Google sign-in was cancelled. You can try again.'), { code: 'cancelled' });
    if (result.error) throw new Error(result.error);
    const { error: exErr } = await client.auth.exchangeCodeForSession(result.code);
    if (exErr) throw exErr;
  }

  function onUser(cb) {
    if (!client) return;
    client.auth.onAuthStateChange((event, session) => {
      // Run outside the auth lock: callbacks query the database.
      setTimeout(() => cb(adaptUser(session?.user || null), event), 0);
    });
  }

  async function signOut() { await client?.auth.signOut(); }

  window.NovaCloud = { client, adaptUser, loadProfile, saveProfile, signInPassword, signUp,
                       verifyEmailCode, signInGoogle, onUser, signOut, SUPABASE_URL };
})();
