import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHarness } from 'wrangler';

const ouvrir = secrets => createTestHarness({ workers: [{ configPath: new URL('../wrangler.jsonc', import.meta.url), secrets }] });
const mf = ouvrir({ MOT_DE_PASSE: 'code-de-test-1', CODE_CLIENT: 'invite-1' });
const nu = ouvrir({});
await Promise.all([mf.listen(), nu.listen()]);
after(() => Promise.all([mf.close(), nu.close()]));

async function entrer(code) {
  const r = await mf.fetch('/connexion', { method: 'POST', body: new URLSearchParams({ code }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { statut: r.status, api: async (p, corps) => { const x = await mf.fetch('/api/' + p, { method: corps ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json' }, body: corps && JSON.stringify(corps) }); return { statut: x.status, ...await x.json() }; } };
}

test('sans mot de passe réglé, l’application reste fermée', async () => {
  const r = await nu.fetch('/');
  assert.equal(r.status, 503);
  assert.match(await r.text(), /MOT_DE_PASSE/);
});
test('accès : mauvais code et absence de session refusés', async () => {
  assert.equal((await entrer('faux')).statut, 401);
  assert.equal((await mf.fetch('/api/etat')).status, 401);
});
test('commande : saisie, en production, livrée, facturée', async () => {
  const { api } = await entrer('code-de-test-1');
  const c = await api('commandes', { ref: 'SP-4405', qty: 75, due: '2090-01-02', po: 'PO-1' });
  assert.equal(c.statut, 200);
  for (const de of [0, 1, 2]) assert.equal((await api(`erp/commandes/${c.resultat}/avancer`, { de })).statut, 200);
  const { S } = await api('etat');
  assert.equal(S.orders.find(o => o.id === c.resultat).st, 3);
  assert.equal(S.invoices.find(f => f.oid === c.resultat).price, 36.5);
  assert.equal((await api(`erp/commandes/${c.resultat}/avancer`, { de: 2 })).statut, 409);
  assert.equal((await api('commandes', { ref: 'SP-4405', qty: 0, due: '2090-01-02', po: 'x' })).statut, 400);
});
test('chiffrage : demande, prix, commande', async () => {
  const { api } = await entrer('code-de-test-1');
  const q = await api('chiffrages', { title: 'Flasque', qty: 10, mat: '', wish: '2090-01-02', docs: [] });
  assert.equal((await api(`erp/chiffrages/${q.resultat}/prix`, { prix: 12.5 })).statut, 200);
  assert.equal((await api(`chiffrages/${q.resultat}/accepter`, {})).statut, 200);
});
test('invité : espace client seul', async () => {
  const { api } = await entrer('invite-1');
  assert.ok(!('log' in (await api('etat')).S));
  assert.equal((await api('erp/zero', {})).statut, 403);
});
