// Starts the Nova relay. Configuration comes from the environment (Railway variables):
//   PUBLIC_URL                 https origin people and AI apps reach, e.g. https://relay.novabrowser.app
//   RELAY_SECRET               at least 32 random characters; signs every token (keep it secret)
//   SUPABASE_URL               the Nova Supabase project
//   SUPABASE_PUBLISHABLE_KEY   its publishable (public) key
//   PORT                       set by Railway
//   GOOGLE_SIGN_IN=1           offer "Continue with Google" (needs <PUBLIC_URL>/auth/callback in Supabase's Redirect URLs)
//   RELAY_DISABLED=1           kill switch: refuse all traffic
//   TOKENS_VALID_AFTER         kill switch: unix seconds; every token issued before is refused
const { createRelay } = require('./relay');
const { createSupabaseAuth } = require('./supabase');
const tools = require('./tools.json');
const { version } = require('./package.json');

const env = process.env;
const supabase = createSupabaseAuth({ url: env.SUPABASE_URL, key: env.SUPABASE_PUBLISHABLE_KEY });
const relay = createRelay({
  publicUrl: env.PUBLIC_URL,
  secret: env.RELAY_SECRET,
  auth: {
    verifyAccessToken: supabase.verifyAccessToken,
    signInPassword: supabase.signInPassword,
    ...(env.GOOGLE_SIGN_IN === '1' ? { googleUrl: supabase.googleUrl, googleFinish: supabase.googleFinish } : {}),
  },
  tools,
  version,
  disabled: () => env.RELAY_DISABLED === '1',
  validAfter: Number(env.TOKENS_VALID_AFTER) || 0,
  // Logs carry ids only: never page content, tokens or email addresses.
  log: (event, data) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data })),
});
relay.listen(Number(env.PORT) || 8080, '0.0.0.0').then(port => console.log(`Nova relay ${version} on port ${port}, public URL ${env.PUBLIC_URL}`));
const stop = () => relay.close().then(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
