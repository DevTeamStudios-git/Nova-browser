// Per-site permissions, decided in the main process.
// Sites must ask before using the camera, microphone, location, notifications,
// clipboard reading, screen capture or external apps. The user answers in a
// prompt Nova shows itself, and the answer is remembered per site unless the
// window is private. USB, HID, serial and Bluetooth devices are refused: Nova has
// no device chooser yet.

// Low-risk features Chrome also grants without asking.
const AUTO_ALLOW = new Set(['fullscreen', 'pointerLock', 'keyboardLock', 'clipboard-sanitized-write', 'background-sync',
  'persistent-storage', 'speaker-selection', 'storage-access', 'top-level-storage-access', 'midi']);

// Electron permission → the Nova setting IDs shown in Site settings.
const ASK = {
  geolocation: ['geolocation'],
  notifications: ['notifications'],
  midiSysex: ['midi'],
  'clipboard-read': ['clipboard'],
  'display-capture': ['screen'],
  'idle-detection': ['idle'],
  'window-management': ['windows'],
  openExternal: ['external'],
};

function settingIds(permission, details = {}) {
  if (permission === 'media') {
    const types = details.mediaTypes || (details.mediaType ? [details.mediaType] : []);
    const ids = [];
    if (types.includes('video')) ids.push('camera');
    if (types.includes('audio')) ids.push('microphone');
    return ids.length ? ids : ['camera', 'microphone'];
  }
  return ASK[permission] || null;
}

function siteOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname : null;
  } catch { return null; }
}

// store: { get(host) → { id: 'granted'|'denied'|'ask' }, set(host, id, state) }
// ask:   async ({ webContents, host, ids, permission, canRemember }) → { allow, remember }
function createPermissionManager({ store, ask, canRemember = true }) {
  const pending = new Map();
  let queue = Promise.resolve();

  function stored(host, ids) {
    const saved = store.get(host) || {};
    const states = ids.map(id => saved[id] || 'ask');
    if (states.includes('denied')) return false;
    if (states.every(s => s === 'granted')) return true;
    return null;
  }

  async function request(webContents, permission, details = {}) {
    if (AUTO_ALLOW.has(permission)) return true;
    const ids = settingIds(permission, details);
    const host = siteOf(details.requestingUrl || webContents?.getURL?.());
    if (!ids || !host) return false;
    const known = stored(host, ids);
    if (known !== null) return known;
    // One prompt per site and feature at a time, and one prompt on screen at a time.
    const key = `${host}|${ids.join(',')}`;
    if (pending.has(key)) return pending.get(key);
    const answer = queue.then(async () => {
      const again = stored(host, ids); // answered while this one waited
      if (again !== null) return again;
      if (!webContents || webContents.isDestroyed?.()) return false;
      const { allow, remember } = await ask({ webContents, host, ids, permission, canRemember });
      if (remember && canRemember) for (const id of ids) store.set(host, id, allow ? 'granted' : 'denied');
      return !!allow;
    }).catch(() => false);
    queue = answer.then(() => {}, () => {});
    pending.set(key, answer);
    answer.finally(() => pending.delete(key));
    return answer;
  }

  // Synchronous checks (Notification.permission, device labels) never prompt.
  function check(webContents, permission, requestingOrigin, details = {}) {
    if (AUTO_ALLOW.has(permission)) return true;
    const host = siteOf(requestingOrigin || details.requestingUrl);
    if (!host) return false;
    if (permission === 'media' && (!details.mediaType || details.mediaType === 'unknown'))
      return stored(host, ['camera']) === true || stored(host, ['microphone']) === true;
    const ids = settingIds(permission, details);
    return !!ids && stored(host, ids) === true;
  }

  return { request, check };
}

// Prompt text in the six interface languages.
const LANGS = ['en', 'fr', 'es', 'de', 'ja', 'pt'];
const TEXT = {
  message: ['{site} wants to', '{site} souhaite', '{site} quiere', '{site} möchte', '{site} が次の許可を求めています', '{site} quer'],
  camera: ['use your camera', 'utiliser votre caméra', 'usar tu cámara', 'Ihre Kamera verwenden', 'カメラの使用', 'usar a sua câmara'],
  microphone: ['use your microphone', 'utiliser votre micro', 'usar tu micrófono', 'Ihr Mikrofon verwenden', 'マイクの使用', 'usar o seu microfone'],
  geolocation: ['know your location', 'connaître votre position', 'conocer tu ubicación', 'Ihren Standort kennen', '現在地の取得', 'saber a sua localização'],
  notifications: ['show notifications', 'afficher des notifications', 'mostrar notificaciones', 'Benachrichtigungen anzeigen', '通知の表示', 'mostrar notificações'],
  midi: ['control your MIDI devices', 'contrôler vos appareils MIDI', 'controlar tus dispositivos MIDI', 'Ihre MIDI-Geräte steuern', 'MIDI デバイスの制御', 'controlar os seus dispositivos MIDI'],
  clipboard: ['see text and images you copy', 'voir le texte et les images copiés', 'ver el texto y las imágenes que copias', 'kopierte Texte und Bilder sehen', 'コピーしたテキストと画像の参照', 'ver o texto e as imagens que copia'],
  screen: ['see your screen', 'voir votre écran', 'ver tu pantalla', 'Ihren Bildschirm sehen', '画面の共有', 'ver o seu ecrã'],
  idle: ['know when you are using your device', 'savoir quand vous utilisez votre appareil', 'saber cuándo usas tu dispositivo', 'erkennen, wann Sie Ihr Gerät verwenden', 'デバイスの使用状況の把握', 'saber quando está a usar o dispositivo'],
  windows: ['manage windows on all your screens', 'gérer les fenêtres sur tous vos écrans', 'gestionar ventanas en todas tus pantallas', 'Fenster auf allen Bildschirmen verwalten', 'すべての画面でのウィンドウ管理', 'gerir janelas em todos os ecrãs'],
  external: ['open an app on your computer', 'ouvrir une application sur votre ordinateur', 'abrir una aplicación en tu equipo', 'eine App auf Ihrem Computer öffnen', 'コンピューター上のアプリを開く', 'abrir uma aplicação no seu computador'],
  allow: ['Allow', 'Autoriser', 'Permitir', 'Erlauben', '許可', 'Permitir'],
  block: ['Block', 'Bloquer', 'Bloquear', 'Blockieren', 'ブロック', 'Bloquear'],
  close: ['Close', 'Fermer', 'Cerrar', 'Schließen', '閉じる', 'Fechar'],
  remember: ['Remember for this site', 'Mémoriser pour ce site', 'Recordar para este sitio', 'Für diese Website merken', 'このサイトで記憶する', 'Memorizar para este site'],
};
function promptOptions({ host, ids, lang, canRemember }) {
  const i = Math.max(0, LANGS.indexOf(lang));
  const options = {
    type: 'question', title: 'Nova', noLink: true,
    message: TEXT.message[i].replace('{site}', host),
    detail: ids.map(id => '• ' + (TEXT[id] || TEXT.external)[i]).join('\n'),
    buttons: [TEXT.block[i], TEXT.allow[i]],
    defaultId: 0, cancelId: 0,
  };
  if (canRemember) Object.assign(options, { checkboxLabel: TEXT.remember[i], checkboxChecked: true });
  return options;
}

// Text for Nova's permission bubble: "{site} wants to" split around the site
// name (so it can be bold), one line per feature, and the button labels.
function promptText({ ids, lang }) {
  const i = Math.max(0, LANGS.indexOf(lang));
  const [before, after = ''] = TEXT.message[i].split('{site}');
  const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
  return {
    lang: LANGS[i], before, after,
    items: ids.map(id => ({ id: TEXT[id] ? id : 'external', label: cap((TEXT[id] || TEXT.external)[i]) })),
    allow: TEXT.allow[i], block: TEXT.block[i], close: TEXT.close[i],
  };
}

module.exports = { createPermissionManager, promptOptions, promptText, settingIds, AUTO_ALLOW };
