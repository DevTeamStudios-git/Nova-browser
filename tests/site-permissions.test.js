const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPermissionManager, promptOptions, promptText, settingIds } = require('../site-permissions');

function setup({ answer = { allow: false, remember: true }, canRemember = true } = {}) {
  const saved = {};
  const asked = [];
  const store = { get: h => saved[h] || null, set: (h, id, s) => { (saved[h] ||= {})[id] = s; } };
  const manager = createPermissionManager({ store, canRemember, ask: async q => { asked.push(q); return typeof answer === 'function' ? answer(q) : answer; } });
  const wc = { getURL: () => 'https://site.example/page', isDestroyed: () => false };
  return { manager, saved, asked, wc };
}

test('sensitive permissions are asked, never granted silently', async () => {
  const { manager, saved, asked, wc } = setup();
  assert.equal(await manager.request(wc, 'media', { mediaTypes: ['video', 'audio'], requestingUrl: 'https://site.example/' }), false);
  assert.deepEqual(asked[0].ids, ['camera', 'microphone']);
  assert.equal(asked[0].host, 'site.example');
  assert.deepEqual(saved['site.example'], { camera: 'denied', microphone: 'denied' });
  assert.equal(await manager.request(wc, 'media', { mediaTypes: ['video'], requestingUrl: 'https://site.example/' }), false);
  assert.equal(asked.length, 1, 'a remembered block is not asked again');
});

test('allowed and remembered, or allowed once', async () => {
  const s = setup({ answer: { allow: true, remember: true } });
  assert.equal(await s.manager.request(s.wc, 'geolocation', { requestingUrl: 'https://maps.example/' }), true);
  assert.equal(s.manager.check(s.wc, 'geolocation', 'https://maps.example'), true);
  assert.equal(s.manager.check(s.wc, 'geolocation', 'https://other.example'), false);
  const once = setup({ answer: { allow: true, remember: false } });
  assert.equal(await once.manager.request(once.wc, 'notifications', { requestingUrl: 'https://news.example/' }), true);
  assert.equal(once.saved['news.example'], undefined);
  assert.equal(once.manager.check(once.wc, 'notifications', 'https://news.example'), false);
});

test('private sessions never save a decision', async () => {
  const { manager, saved } = setup({ answer: { allow: true, remember: true }, canRemember: false });
  assert.equal(await manager.request({ getURL: () => '', isDestroyed: () => false }, 'geolocation', { requestingUrl: 'https://a.example/' }), true);
  assert.deepEqual(saved, {});
});

test('low-risk features pass, unknown ones and non-web pages are refused', async () => {
  const { manager, asked, wc } = setup();
  assert.equal(await manager.request(wc, 'fullscreen', {}), true);
  assert.equal(await manager.request(wc, 'clipboard-sanitized-write', {}), true);
  assert.equal(await manager.request(wc, 'hid', { requestingUrl: 'https://site.example/' }), false);
  assert.equal(await manager.request(wc, 'geolocation', { requestingUrl: 'file:///C:/x.html' }), false);
  assert.equal(asked.length, 0);
});

test('simultaneous requests share one prompt', async () => {
  let release;
  const { manager, asked, wc } = setup({ answer: () => new Promise(r => { release = () => r({ allow: true, remember: true }); }) });
  const a = manager.request(wc, 'geolocation', { requestingUrl: 'https://site.example/' });
  const b = manager.request(wc, 'geolocation', { requestingUrl: 'https://site.example/' });
  await new Promise(r => setImmediate(r));
  release();
  assert.deepEqual(await Promise.all([a, b]), [true, true]);
  assert.equal(asked.length, 1);
});

test('the prompt defaults to Block and speaks the interface language', () => {
  const o = promptOptions({ host: 'site.example', ids: settingIds('media', { mediaTypes: ['audio'] }), lang: 'de', canRemember: true });
  assert.equal(o.message, 'site.example möchte');
  assert.match(o.detail, /Mikrofon/);
  assert.deepEqual([o.defaultId, o.cancelId, o.buttons[1]], [0, 0, 'Erlauben']);
  assert.equal(promptOptions({ host: 'x', ids: ['geolocation'], lang: 'en', canRemember: false }).checkboxLabel, undefined);
});

test('the bubble text splits around the site name and capitalises each feature', () => {
  const fr = promptText({ ids: ['camera', 'geolocation'], lang: 'fr' });
  assert.deepEqual([fr.before, fr.after, fr.allow, fr.block], ['', ' souhaite', 'Autoriser', 'Bloquer']);
  assert.deepEqual(fr.items.map(i => i.label), ['Utiliser votre caméra', 'Connaître votre position']);
  const ja = promptText({ ids: ['notifications'], lang: 'ja' });
  assert.equal(ja.before, '');
  assert.match(ja.after, /^ が/);
  assert.equal(promptText({ ids: ['mystery'], lang: 'zz' }).items[0].id, 'external', 'unknown features fall back safely');
});
