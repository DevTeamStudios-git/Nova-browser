// Safety rules for AI-driven actions, enforced in the main process.
// The caller (Nova's own agent today, MCP clients later) never decides whether a
// risky step is allowed: main asks the user itself, and a `confirmed` flag sent
// by the caller is ignored.

// Words on buttons and links that buy, pay, send, post, delete or sign up.
// Latin-script words match whole words; Japanese matches anywhere in the label.
const RISKY_WORDS = {
  en: ['buy', 'buy now', 'pay', 'checkout', 'check out', 'purchase', 'order', 'place order', 'delete', 'remove', 'send',
       'post', 'publish', 'submit', 'confirm', 'transfer', 'subscribe', 'sign up', 'unsubscribe', 'donate'],
  fr: ['acheter', 'payer', 'paiement', 'commander', 'passer la commande', 'supprimer', 'effacer', 'retirer', 'envoyer',
       'publier', 'poster', 'valider', 'confirmer', 'virement', 'transférer', "s'abonner", 'abonner', "s'inscrire",
       'inscrire', 'se désabonner', 'désabonner', 'faire un don'],
  es: ['comprar', 'pagar', 'pago', 'tramitar pedido', 'realizar pedido', 'pedir', 'eliminar', 'borrar', 'quitar',
       'enviar', 'publicar', 'confirmar', 'transferir', 'suscribirse', 'suscribir', 'registrarse', 'darse de baja', 'donar'],
  de: ['kaufen', 'jetzt kaufen', 'bezahlen', 'zahlen', 'zur kasse', 'kasse', 'bestellen', 'zahlungspflichtig bestellen',
       'löschen', 'entfernen', 'senden', 'absenden', 'veröffentlichen', 'posten', 'bestätigen', 'überweisen',
       'abonnieren', 'registrieren', 'abmelden', 'spenden'],
  pt: ['comprar', 'pagar', 'pagamento', 'finalizar compra', 'encomendar', 'fazer pedido', 'excluir', 'eliminar',
       'apagar', 'remover', 'enviar', 'publicar', 'confirmar', 'transferir', 'assinar', 'subscrever', 'inscrever',
       'inscrever-se', 'cancelar inscrição', 'doar'],
  ja: ['購入', '買う', '支払', 'お支払い', '注文', 'レジに進む', '削除', '送信', '投稿', '公開', '確定', '確認', '送金',
       '振込', '振り込み', '登録', '購読', '解約', '寄付'],
};

const escape = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
const latin = [...new Set(Object.entries(RISKY_WORDS).filter(([l]) => l !== 'ja').flatMap(([, w]) => w))];
const LATIN_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${latin.map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'iu');
const CJK_RE = new RegExp(RISKY_WORDS.ja.map(escape).join('|'), 'u');

function isRiskyLabel(label) {
  const s = String(label || '').normalize('NFC');
  return LATIN_RE.test(s) || CJK_RE.test(s);
}

// Dialog text, in the six interface languages.
const LANGS = ['en', 'fr', 'es', 'de', 'ja', 'pt'];
const TEXT = {
  title: ['Allow this step?', 'Autoriser cette étape ?', '¿Permitir este paso?', 'Diesen Schritt erlauben?', 'このステップを許可しますか？', 'Permitir esta etapa?'],
  detail: [
    'Nova AI wants to {what} on {site}. This may submit, buy, send or delete something.',
    'Nova IA veut {what} sur {site}. Cela peut envoyer, acheter, publier ou supprimer quelque chose.',
    'Nova IA quiere {what} en {site}. Esto puede enviar, comprar, publicar o eliminar algo.',
    'Nova KI möchte auf {site} {what}. Dadurch kann etwas gesendet, gekauft, veröffentlicht oder gelöscht werden.',
    'Nova AI が {site} で「{what}」を実行しようとしています。送信、購入、投稿、削除が行われる可能性があります。',
    'A Nova IA quer {what} em {site}. Isto pode enviar, comprar, publicar ou eliminar algo.',
  ],
  click: ['click “{label}”', 'cliquer sur « {label} »', 'hacer clic en «{label}»', 'auf „{label}“ klicken', '「{label}」をクリック', 'clicar em «{label}»'],
  enter: ['submit a form with Enter', 'envoyer un formulaire avec Entrée', 'enviar un formulario con Intro', 'ein Formular mit der Eingabetaste absenden', 'Enter キーでフォームを送信', 'enviar um formulário com Enter'],
  allow: ['Allow', 'Autoriser', 'Permitir', 'Erlauben', '許可', 'Permitir'],
  deny: ['Don’t allow', 'Ne pas autoriser', 'No permitir', 'Nicht erlauben', '許可しない', 'Não permitir'],
};
function text(key, lang, values = {}) {
  const i = Math.max(0, LANGS.indexOf(lang));
  return TEXT[key][i].replace(/\{(\w+)\}/g, (m, k) => values[k] ?? m);
}

// Asks the user in a native dialog owned by the main process, so neither a web
// page nor the caller can answer it. Resolves true only if the user clicks Allow.
async function confirmStep({ showMessageBox, window, lang, kind, label, url }) {
  let site = 'this page';
  try { site = new URL(url).hostname || site; } catch {}
  const what = kind === 'enter' ? text('enter', lang) : text('click', lang, { label: String(label || '').slice(0, 60) });
  const options = {
    type: 'warning', title: 'Nova AI', noLink: true,
    message: text('title', lang),
    detail: text('detail', lang, { what, site }),
    buttons: [text('deny', lang), text('allow', lang)],
    defaultId: 0, cancelId: 0,
  };
  const { response } = window ? await showMessageBox(window, options) : await showMessageBox(options);
  return response === 1;
}

module.exports = { isRiskyLabel, confirmStep, RISKY_WORDS, LANGS };
