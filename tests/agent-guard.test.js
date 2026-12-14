const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isRiskyLabel, confirmStep } = require('../agent-guard');

test('risky buttons are recognised in all six interface languages', () => {
  const risky = [
    'Buy now', 'Place order', 'Delete account', 'Send', 'Sign up', 'Proceed to checkout',
    'Acheter maintenant', 'Passer la commande', 'Supprimer', 'Envoyer', "S'inscrire", 'Valider le paiement',
    'Comprar ahora', 'Realizar pedido', 'Eliminar', 'Enviar', 'Darse de baja',
    'Jetzt kaufen', 'Zahlungspflichtig bestellen', 'Löschen', 'Absenden', 'Zur Kasse',
    'Finalizar compra', 'Excluir', 'Apagar conta', 'Inscrever-se',
    '購入する', '注文を確定する', '削除', '送信', 'レジに進む',
  ];
  for (const label of risky) assert.equal(isRiskyLabel(label), true, label);
});

test('ordinary buttons are not treated as risky', () => {
  for (const label of ['Search', 'Next page', 'Ordinateur portable', 'Sender details', 'Payment methods help center',
                       'Rechercher', 'Buscar', 'Suchen', 'Pesquisar', '検索', 'Postal code', ''])
    assert.equal(isRiskyLabel(label), false, label);
});

test('the user, not the caller, answers the confirmation', async () => {
  const shown = [];
  const ask = response => (win, options) => { shown.push(options); return Promise.resolve({ response }); };
  assert.equal(await confirmStep({ showMessageBox: ask(0), window: {}, lang: 'en', kind: 'click', label: 'Delete', url: 'https://shop.example/cart' }), false);
  assert.equal(await confirmStep({ showMessageBox: ask(1), window: {}, lang: 'fr', kind: 'enter', url: 'https://shop.example/' }), true);
  assert.match(shown[0].detail, /click “Delete” on shop\.example/);
  assert.equal(shown[0].defaultId, 0, 'the safe answer is the default');
  assert.equal(shown[0].cancelId, 0, 'closing the dialog declines');
  assert.match(shown[1].message, /Autoriser/);
  assert.match(shown[1].detail, /Entrée/);
  await confirmStep({ showMessageBox: ask(0), window: {}, lang: 'xx', kind: 'click', label: 'Pay', url: 'not a url' });
  assert.match(shown[2].detail, /this page/, 'unknown languages and addresses fall back safely');
});
