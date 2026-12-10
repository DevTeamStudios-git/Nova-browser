/**
 * password-vault.js — Nova's encrypted password vault (main process only).
 *
 * Design (nothing secret ever leaves the main process except one password at a
 * time, on explicit request, to the page/UI that asked for it):
 *
 *   master password ──KDF──▶ KEK (256-bit)            KDF = Argon2id (RFC 9106: m=64 MiB, t=3, p=4)
 *                                                           or scrypt (N=2^17, r=8, p=1) as a fallback
 *   KEK ──AES-256-GCM──▶ wraps a random 256-bit vault key (DEK)
 *   DEK ──HKDF-SHA256──▶ entry key (AES-256-GCM, fresh 96-bit IV per write, AAD = vault id + entry id)
 *                      ▶ MAC key  (HMAC-SHA256 over the whole vault: detects deleted / swapped /
 *                                  rolled-back entries and tampered KDF parameters)
 *
 *   Every field of an entry (site, username, password, notes) is encrypted — the file
 *   reveals only how many entries exist.
 *   On top of that, the file is sealed with the OS keystore (Windows DPAPI / macOS Keychain /
 *   libsecret) through Electron's safeStorage when available, so a copied vault file is useless
 *   on another machine/account even with the master password.
 *
 *   Changing the master password only re-wraps the DEK. The KDF parameters are stored in the
 *   file and authenticated, so they can be strengthened later (scrypt → Argon2id upgrade happens
 *   automatically on unlock when Argon2id is available).
 */
'use strict';
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');

const FORMAT  = 'nova-vault';
const VERSION = 1;
const MIN_MASTER_LEN = 10;

// ── KDFs ──────────────────────────────────────────────────────────────────────
let _argon2id = null;
try { _argon2id = require('hash-wasm').argon2id; } catch { /* optional dependency */ }

const KDF_DEFAULTS = {
  argon2id: { alg: 'argon2id', m: 65536, t: 3, p: 4 },          // RFC 9106 §4, 2nd recommended option
  scrypt:   { alg: 'scrypt',   N: 131072, r: 8, p: 1 },         // OWASP minimum (2^17)
};
const bestKdf = () => (_argon2id ? 'argon2id' : 'scrypt');

function deriveKek(password, kdf) {
  const salt = Buffer.from(kdf.salt, 'base64');
  const pw = Buffer.from(String(password).normalize('NFKC'), 'utf8');
  if (kdf.alg === 'argon2id') {
    if (!_argon2id) return Promise.reject(new Error('This vault uses Argon2id, but the hash-wasm module is missing.'));
    return _argon2id({ password: pw, salt, parallelism: kdf.p, iterations: kdf.t, memorySize: kdf.m,
                       hashLength: 32, outputType: 'binary' }).then(b => Buffer.from(b))
      .finally(() => pw.fill(0));
  }
  if (kdf.alg === 'scrypt') {
    return new Promise((resolve, reject) => {
      crypto.scrypt(pw, salt, 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 512 * 1024 * 1024 }, (err, key) => {
        pw.fill(0);
        err ? reject(err) : resolve(key);
      });
    });
  }
  return Promise.reject(new Error('Unknown KDF: ' + kdf.alg));
}
const newKdf = (alg = bestKdf()) => ({ ...KDF_DEFAULTS[alg], salt: crypto.randomBytes(16).toString('base64') });
// Canonical, order-stable description of the KDF (bound into the key-wrap AAD and the MAC)
const kdfString = k => k.alg === 'argon2id'
  ? `argon2id$m=${k.m},t=${k.t},p=${k.p}$${k.salt}`
  : `scrypt$N=${k.N},r=${k.r},p=${k.p}$${k.salt}`;

// ── AES-256-GCM helpers ──────────────────────────────────────────────────────
function seal(key, plaintext, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return { iv: iv.toString('base64'), ct: ct.toString('base64'), tag: c.getAuthTag().toString('base64') };
}
function open(key, box, aad) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  d.setAAD(Buffer.from(aad, 'utf8'));
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(box.ct, 'base64')), d.final()]); // throws if tampered
}
const hkdf = (dek, vaultId, info) => Buffer.from(crypto.hkdfSync('sha256', dek, Buffer.from(vaultId, 'utf8'), info, 32));

// ── Origins ──────────────────────────────────────────────────────────────────
function normalizeOrigin(url) {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : 'https://' + url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin.toLowerCase();
  } catch { return null; }
}
// Same scheme and port, host equal ignoring a leading "www."
function originsMatch(a, b) {
  if (a === b) return true;
  try {
    const x = new URL(a), y = new URL(b);
    return x.protocol === y.protocol && x.port === y.port &&
      x.hostname.replace(/^www\./, '') === y.hostname.replace(/^www\./, '');
  } catch { return false; }
}

// ── Password generator (unbiased: crypto.randomInt) ──────────────────────────
function generatePassword({ length = 20, lower = true, upper = true, digits = true, symbols = true } = {}) {
  length = Math.max(8, Math.min(128, length | 0));
  const sets = [];
  if (lower)   sets.push('abcdefghijkmnopqrstuvwxyz');   // no l
  if (upper)   sets.push('ABCDEFGHJKLMNPQRSTUVWXYZ');    // no I, O
  if (digits)  sets.push('23456789');                    // no 0, 1
  if (symbols) sets.push('!@#$%^&*()-_=+[]{};:,.?');
  if (!sets.length) sets.push('abcdefghijkmnopqrstuvwxyz');
  const all = sets.join('');
  const out = sets.map(s => s[crypto.randomInt(s.length)]);  // at least one of each class
  while (out.length < length) out.push(all[crypto.randomInt(all.length)]);
  for (let i = out.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join('');
}

// ── Vault ────────────────────────────────────────────────────────────────────
class PasswordVault {
  /** @param {string} file  @param {{safeStorage?: Electron.SafeStorage}} opts */
  constructor(file, { safeStorage } = {}) {
    this.file = file;
    this.safeStorage = safeStorage;
    this._dek = null; this._entryKey = null; this._macKey = null;
    this._doc = null;          // parsed vault document
    this._meta = new Map();    // id → { id, origin, username, created, updated } (no passwords)
    this._fails = 0; this._lockedUntil = 0;
  }

  exists()     { return fs.existsSync(this.file); }
  isUnlocked() { return !!this._dek; }
  status() {
    return { exists: this.exists(), unlocked: this.isUnlocked(), count: this._meta.size,
             kdf: this._doc?.kdf?.alg || null, argon2Available: !!_argon2id,
             osProtected: this._osAvailable() };
  }

  // ---- file I/O (atomic write + one backup) ----
  _osAvailable() { try { return !!this.safeStorage?.isEncryptionAvailable(); } catch { return false; } }
  _read() {
    const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    if (raw.format !== FORMAT) throw new Error('Not a Nova vault');
    if (raw.osSealed) {
      if (!this._osAvailable()) throw new Error('The OS keystore needed to open this vault is unavailable.');
      return JSON.parse(this.safeStorage.decryptString(Buffer.from(raw.blob, 'base64')));
    }
    return raw.vault;
  }
  _write() {
    const vault = this._doc;
    const wrapped = this._osAvailable()
      ? { format: FORMAT, osSealed: true, blob: this.safeStorage.encryptString(JSON.stringify(vault)).toString('base64') }
      : { format: FORMAT, osSealed: false, vault };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(wrapped), { mode: 0o600 });
    if (fs.existsSync(this.file)) { try { fs.copyFileSync(this.file, this.file + '.bak'); } catch {} }
    fs.renameSync(tmp, this.file);
  }

  // ---- integrity MAC over everything that is not itself an AEAD with bound AAD ----
  _mac(doc) {
    const h = crypto.createHmac('sha256', this._macKey);
    h.update(`${FORMAT}|${doc.version}|${doc.id}|${kdfString(doc.kdf)}|${doc.key.iv}.${doc.key.tag}`);
    for (const e of doc.entries) h.update(`|${e.id}:${e.iv}.${e.tag}`);
    return h.digest('base64');
  }
  _setKeys(dek) {
    this._dek = dek;
    this._entryKey = hkdf(dek, this._doc.id, 'nova-vault/v1/entries');
    this._macKey   = hkdf(dek, this._doc.id, 'nova-vault/v1/mac');
  }
  _keyAad(doc) { return `${FORMAT}/v${doc.version}/key|${doc.id}|${kdfString(doc.kdf)}`; }
  _entryAad(id) { return `${FORMAT}/v1/entry|${this._doc.id}|${id}`; }
  _commit() { this._doc.mac = this._mac(this._doc); this._write(); }

  _checkMaster(pw) {
    if (typeof pw !== 'string' || pw.length < MIN_MASTER_LEN)
      throw new Error(`The master password must be at least ${MIN_MASTER_LEN} characters.`);
  }

  async create(master) {
    if (this.exists()) throw new Error('A vault already exists.');
    this._checkMaster(master);
    const doc = { version: VERSION, id: crypto.randomUUID(), kdf: newKdf(), entries: [] };
    const kek = await deriveKek(master, doc.kdf);
    const dek = crypto.randomBytes(32);
    doc.key = seal(kek, dek, this._keyAad(doc));
    kek.fill(0);
    this._doc = doc; this._setKeys(dek); this._meta.clear();
    this._commit();
  }

  /** @returns {Promise<{ok:boolean, error?:string, retryIn?:number}>} */
  async unlock(master) {
    if (this.isUnlocked()) return { ok: true };
    const wait = this._lockedUntil - Date.now();
    if (wait > 0) return { ok: false, error: 'Too many attempts', retryIn: Math.ceil(wait / 1000) };
    const doc = this._read();
    let kek, dek;
    try {
      kek = await deriveKek(master || '', doc.kdf);
      dek = open(kek, doc.key, this._keyAad(doc));
    } catch (err) {
      if (/hash-wasm|keystore/.test(err.message)) return { ok: false, error: err.message };
      this._fails++;
      // Exponential back-off after 3 failures (on top of the deliberately slow KDF)
      if (this._fails >= 3) this._lockedUntil = Date.now() + Math.min(60000, 1000 * 2 ** (this._fails - 3));
      return { ok: false, error: 'Wrong master password' };
    } finally { kek?.fill(0); }

    this._doc = doc; this._setKeys(dek);
    if (doc.mac !== this._mac(doc)) { this.lock(); return { ok: false, error: 'Vault integrity check failed — the file was modified.' }; }
    try {
      this._meta.clear();
      for (const e of doc.entries) {
        const p = JSON.parse(open(this._entryKey, e, this._entryAad(e.id)).toString('utf8'));
        this._meta.set(e.id, { id: e.id, origin: p.origin, username: p.username, created: p.created, updated: p.updated });
      }
    } catch { this.lock(); return { ok: false, error: 'Vault integrity check failed — an entry was modified.' }; }
    this._fails = 0; this._lockedUntil = 0;

    // Transparent upgrade: scrypt → Argon2id (or stronger defaults) without changing the master password
    if (doc.kdf.alg !== bestKdf()) { try { await this._rewrap(master, newKdf()); } catch {} }
    return { ok: true };
  }

  lock() {
    for (const k of [this._dek, this._entryKey, this._macKey]) k?.fill(0);
    this._dek = this._entryKey = this._macKey = null;
    this._doc = null; this._meta.clear();
  }

  async _rewrap(master, kdf) {
    const doc = this._doc;
    const kek = await deriveKek(master, kdf);
    doc.kdf = kdf;
    doc.key = seal(kek, this._dek, this._keyAad(doc));
    kek.fill(0);
    this._commit();
  }
  async changeMaster(oldPw, newPw) {
    this._requireUnlocked();
    this._checkMaster(newPw);
    // Re-verify the current password before allowing the change
    const kek = await deriveKek(oldPw || '', this._doc.kdf);
    try { open(kek, this._doc.key, this._keyAad(this._doc)).fill(0); }
    catch { throw new Error('Current master password is wrong.'); }
    finally { kek.fill(0); }
    await this._rewrap(newPw, newKdf());
  }

  _requireUnlocked() { if (!this.isUnlocked()) throw new Error('Vault is locked'); }
  _decrypt(id) {
    const e = this._doc.entries.find(x => x.id === id);
    if (!e) return null;
    return JSON.parse(open(this._entryKey, e, this._entryAad(id)).toString('utf8'));
  }
  _encryptInto(id, data) {
    const box = { id, ...seal(this._entryKey, Buffer.from(JSON.stringify(data), 'utf8'), this._entryAad(id)) };
    const i = this._doc.entries.findIndex(x => x.id === id);
    if (i >= 0) this._doc.entries[i] = box; else this._doc.entries.push(box);
    this._meta.set(id, { id, origin: data.origin, username: data.username, created: data.created, updated: data.updated });
  }

  list() {
    this._requireUnlocked();
    return [...this._meta.values()].sort((a, b) => a.origin.localeCompare(b.origin) || a.username.localeCompare(b.username));
  }
  findForOrigin(origin) {
    if (!this.isUnlocked()) return [];
    return [...this._meta.values()].filter(m => originsMatch(m.origin, origin));
  }
  get(id) { this._requireUnlocked(); return this._decrypt(id); }

  add({ origin, username = '', password, notes = '' }) {
    this._requireUnlocked();
    const o = normalizeOrigin(origin);
    if (!o) throw new Error('Invalid website address');
    if (typeof password !== 'string' || !password) throw new Error('Password is empty');
    const now = Date.now(), id = crypto.randomUUID();
    this._encryptInto(id, { origin: o, username: String(username), password, notes: String(notes), created: now, updated: now });
    this._commit();
    return id;
  }
  update(id, patch = {}) {
    this._requireUnlocked();
    const cur = this._decrypt(id); if (!cur) throw new Error('Entry not found');
    const next = { ...cur, updated: Date.now() };
    if (patch.origin !== undefined) { const o = normalizeOrigin(patch.origin); if (!o) throw new Error('Invalid website address'); next.origin = o; }
    if (patch.username !== undefined) next.username = String(patch.username);
    if (patch.password !== undefined) { if (!patch.password) throw new Error('Password is empty'); next.password = String(patch.password); }
    if (patch.notes !== undefined) next.notes = String(patch.notes);
    this._encryptInto(id, next);
    this._commit();
  }
  remove(id) {
    this._requireUnlocked();
    this._doc.entries = this._doc.entries.filter(e => e.id !== id);
    this._meta.delete(id);
    this._commit();
  }
  /** Deletes the vault file (and its backup) — irreversible. */
  destroy() {
    this.lock();
    for (const f of [this.file, this.file + '.bak', this.file + '.tmp']) { try { fs.unlinkSync(f); } catch {} }
  }
}

module.exports = { PasswordVault, generatePassword, normalizeOrigin, originsMatch, MIN_MASTER_LEN };
