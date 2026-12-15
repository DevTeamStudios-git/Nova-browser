// Bubble text for the MCP connector in the six interface languages.
const LANGS = ['en', 'fr', 'es', 'de', 'ja', 'pt'];
const T = {
  wants: ['{app} wants to', '{app} souhaite', '{app} quiere', '{app} möchte', '{app} が次の操作を求めています', '{app} quer'],
  needs: ['{app} needs you', '{app} a besoin de vous', '{app} te necesita', '{app} braucht Sie', '{app} があなたの操作を待っています', '{app} precisa de si'],
  read: ['Read your tabs and pages', 'Lire vos onglets et vos pages', 'Leer tus pestañas y páginas', 'Ihre Tabs und Seiten lesen', 'タブとページの読み取り', 'Ler os seus separadores e páginas'],
  interact: ['Control this tab: click, type and open pages', 'Contrôler cet onglet : cliquer, saisir et ouvrir des pages', 'Controlar esta pestaña: hacer clic, escribir y abrir páginas', 'Diesen Tab steuern: klicken, tippen und Seiten öffnen', 'このタブの操作（クリック、入力、ページを開く）', 'Controlar este separador: clicar, escrever e abrir páginas'],
  risky: ['Do something that may buy, send, post or delete', 'Faire une action qui peut acheter, envoyer, publier ou supprimer', 'Hacer algo que puede comprar, enviar, publicar o eliminar', 'Etwas tun, das kaufen, senden, veröffentlichen oder löschen kann', '購入・送信・投稿・削除につながる操作', 'Fazer algo que pode comprar, enviar, publicar ou eliminar'],
  upload: ['Upload files or grant site permissions', 'Envoyer des fichiers ou accorder des autorisations', 'Subir archivos o conceder permisos', 'Dateien hochladen oder Berechtigungen erteilen', 'ファイルのアップロードやサイトへの許可', 'Carregar ficheiros ou conceder permissões'],
  private: ['Read cookies, site storage or history', 'Lire les cookies, le stockage des sites ou l’historique', 'Leer cookies, almacenamiento o historial', 'Cookies, Website-Speicher oder Verlauf lesen', 'Cookie、サイトのデータ、履歴の読み取り', 'Ler cookies, armazenamento ou histórico'],
  scripts: ['Run a script or change settings', 'Exécuter un script ou modifier les paramètres', 'Ejecutar un script o cambiar la configuración', 'Ein Skript ausführen oder Einstellungen ändern', 'スクリプトの実行や設定の変更', 'Executar um script ou alterar definições'],
  pair: ['Use Nova on this computer from the web, through your Nova account', 'Utiliser Nova sur cet ordinateur depuis le web, via votre compte Nova', 'Usar Nova en este ordenador desde la web, con tu cuenta de Nova', 'Nova auf diesem Computer über das Web nutzen, mit Ihrem Nova-Konto', 'Nova アカウント経由で、ウェブからこのコンピューターの Nova を使用', 'Usar o Nova neste computador a partir da web, através da sua conta Nova'],
  says: ['{app} says', '{app} indique', '{app} dice', '{app} meldet', '{app} からのメッセージ', '{app} diz'],
  ok: ['OK', 'OK', 'Aceptar', 'OK', 'OK', 'OK'],
  allow: ['Allow', 'Autoriser', 'Permitir', 'Erlauben', '許可', 'Permitir'],
  block: ['Block', 'Bloquer', 'Bloquear', 'Blockieren', 'ブロック', 'Bloquear'],
  done: ['Done', 'Terminé', 'Listo', 'Fertig', '完了', 'Concluído'],
  cancel: ['Cancel', 'Annuler', 'Cancelar', 'Abbrechen', 'キャンセル', 'Cancelar'],
  close: ['Close', 'Fermer', 'Cerrar', 'Schließen', '閉じる', 'Fechar'],
};
const ICON = { read: 'page', interact: 'ai', risky: 'ai', upload: 'external', private: 'page', scripts: 'ai' };

function split(template, i) {
  const [before, after = ''] = T[template][i].split('{app}');
  return { before, after };
}
// "{app} wants to · <action type> · <what exactly>"
function askText({ type, detail, lang }) {
  const i = Math.max(0, LANGS.indexOf(lang));
  const items = [{ id: ICON[type] || 'ai', label: (T[type] || T.interact)[i] }];
  if (detail) items.push({ id: 'detail', label: String(detail).slice(0, 160) });
  return { lang: LANGS[i], ...split('wants', i), items, allow: T.allow[i], block: T.block[i], close: T.close[i] };
}
// "{app} needs you · <reason>" with Done / Cancel
function takeoverText({ reason, lang }) {
  const i = Math.max(0, LANGS.indexOf(lang));
  return { lang: LANGS[i], ...split('needs', i), items: [{ id: 'hand', label: String(reason || '').slice(0, 200) }],
           allow: T.done[i], block: T.cancel[i], close: T.close[i] };
}

// "{app} wants to · use Nova on this computer from the web · claude.ai · account"
function pairText({ host, email, lang }) {
  const i = Math.max(0, LANGS.indexOf(lang));
  const items = [{ id: 'external', label: T.pair[i] }];
  const detail = [host, email].filter(Boolean).join(' · ');
  if (detail) items.push({ id: 'detail', label: detail.slice(0, 160) });
  return { lang: LANGS[i], ...split('wants', i), items, allow: T.allow[i], block: T.block[i], close: T.close[i] };
}

// A page's alert / confirm / prompt: "<site> says", the message, OK / Cancel and a field for prompt.
function dialogText({ type, message, defaultVal, lang }) {
  const i = Math.max(0, LANGS.indexOf(lang));
  return { lang: LANGS[i], ...split('says', i), items: [], message: String(message || ''), ...(type === 'prompt' ? { input: String(defaultVal || '') } : {}),
           single: type === 'alert', allow: T.ok[i], block: T.cancel[i], close: T.close[i] };
}

module.exports = { askText, takeoverText, pairText, dialogText };
