/* =====================================================================
   SERVEUR : accès, sessions, routes
   Réglages attendus dans Cloudflare :
     DB            liaison D1 (base de données)
     MOT_DE_PASSE  secret, pour toi : espace client + volet ERP
     CODE_CLIENT   secret facultatif, pour le prospect : espace client seul
   ===================================================================== */
const JOURS_SESSION = 7, ESSAIS_MAX = 10, FENETRE = 15 * 60;
const SECURITE = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-store',
  'strict-transport-security': 'max-age=31536000',
};
const rep = (corps, type, statut = 200, plus = {}) => new Response(corps, { status: statut, headers: { ...SECURITE, 'content-type': type + '; charset=utf-8', ...plus } });
const json = (o, statut) => rep(JSON.stringify(o), 'application/json', statut);
const html = (t, statut, plus) => rep(t, 'text/html', statut, plus);
const versPage = (ou, plus = {}) => new Response(null, { status: 303, headers: { ...SECURITE, location: ou, ...plus } });

const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const empreinte = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const pareil = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const memeCode = async (a, b) => pareil(await empreinte(a), await empreinte(b));

let baseprete = false, cleBase;
async function preparer(db) {
  if (baseprete) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS etat (id INTEGER PRIMARY KEY, version INTEGER NOT NULL, donnees TEXT NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS reglages (nom TEXT PRIMARY KEY, valeur TEXT NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS essais (ip TEXT PRIMARY KEY, nb INTEGER NOT NULL, debut INTEGER NOT NULL)'),
    db.prepare("INSERT OR IGNORE INTO reglages VALUES ('cle', ?)").bind(hex(crypto.getRandomValues(new Uint8Array(32)))),
  ]);
  cleBase = (await db.prepare("SELECT valeur FROM reglages WHERE nom = 'cle'").first()).valeur;
  baseprete = true;
}

// La signature dépend aussi des mots de passe : les changer ferme toutes les sessions
async function signer(env, texte) {
  const cle = await crypto.subtle.importKey('raw', enc.encode([cleBase, env.MOT_DE_PASSE, env.CODE_CLIENT || ''].join('\n')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', cle, enc.encode(texte)));
}
async function roleDe(req, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)session=(erp|client)\.(\d+)\.([0-9a-f]{64})/);
  if (!m || +m[2] < Date.now() / 1000) return null;
  return pareil(m[3], await signer(env, m[1] + '.' + m[2])) ? m[1] : null;
}
async function connexion(req, env) {
  const db = env.DB, ip = req.headers.get('cf-connecting-ip') || 'inconnue', t = Math.floor(Date.now() / 1000);
  // Compte l'essai avant de vérifier, pour que des essais simultanés comptent tous
  const e = await db.prepare(`INSERT INTO essais (ip, nb, debut) VALUES (?1, 1, ?2)
    ON CONFLICT(ip) DO UPDATE SET nb = CASE WHEN debut < ?3 THEN 1 ELSE nb + 1 END, debut = CASE WHEN debut < ?3 THEN ?2 ELSE debut END
    RETURNING nb`).bind(ip, t, t - FENETRE).first();
  if (e.nb > ESSAIS_MAX) return html(pageConnexion('Trop d’essais. Réessayez dans 15 minutes.'), 429);
  const saisi = String((await req.formData()).get('code') || '').trim();
  const role = await memeCode(saisi, env.MOT_DE_PASSE) ? 'erp' : env.CODE_CLIENT && await memeCode(saisi, env.CODE_CLIENT) ? 'client' : null;
  if (!role) return html(pageConnexion('Ce code n’est pas le bon.'), 401);
  await db.prepare('DELETE FROM essais WHERE ip = ?').bind(ip).run();
  const duree = JOURS_SESSION * 86400, corps = role + '.' + (t + duree);
  return versPage('/', { 'set-cookie': `session=${corps}.${await signer(env, corps)}; Path=/; Max-Age=${duree}; HttpOnly; Secure; SameSite=Lax` });
}

const page = (titre, corps) => `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${titre}</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow:wght@400;600&family=Barlow+Semi+Condensed:wght@700&display=swap"><link rel="stylesheet" href="/app.css"></head><body><main class="porte">${corps}</main></body></html>`;
const pageConnexion = err => page('Connexion', `<h1>Espace client</h1><form method="post" action="/connexion"><label>Code d’accès<input name="code" type="password" required autofocus autocomplete="current-password"${err ? ' aria-describedby="err" aria-invalid="true"' : ''}></label>${err ? `<p class="late" id="err" role="alert">${err}</p>` : ''}<button class="go">Entrer</button></form><p class="note">Démonstration : entreprises, commandes et montants sont fictifs.</p>`);
const pageReglage = manque => page('Réglages à terminer', `<h1>Réglages à terminer</h1><p>L’application est en ligne. Il manque encore, dans Cloudflare :</p><ul>${manque.map(m => `<li>${m}</li>`).join('')}</ul><p>Rechargez ensuite cette page.</p>`);
function manques(env) {
  const l = [];
  if (!env.DB?.prepare) l.push('la liaison D1 nommée <b>DB</b>');
  if (!env.MOT_DE_PASSE) l.push('le secret <b>MOT_DE_PASSE</b>');
  else if (env.MOT_DE_PASSE.trim() !== env.MOT_DE_PASSE || env.MOT_DE_PASSE.length < 10) l.push('un <b>MOT_DE_PASSE</b> d’au moins 10 caractères, sans espace au début ni à la fin');
  if (env.CODE_CLIENT && (env.CODE_CLIENT.trim() !== env.CODE_CLIENT || env.CODE_CLIENT.length < 6 || env.CODE_CLIENT === env.MOT_DE_PASSE)) l.push('un <b>CODE_CLIENT</b> d’au moins 6 caractères, différent du mot de passe, sans espace au début ni à la fin');
  return l;
}

// Le prospect ne reçoit ni le journal des échanges ni le scénario
const vuePour = (role, S) => { const { nid, ...v } = S; if (role !== 'erp') { delete v.log; delete v.sc; } return { ...v, catalogue: CATALOGUE }; };

async function api(req, env, url, role) {
  const erp = connecteur(env), p = url.pathname.slice(5);
  if (req.method === 'GET' && p === 'etat') {
    const { version, S } = await erp.lire();
    return json(url.searchParams.get('v') === String(version) ? { version, role } : { version, role, S: vuePour(role, S) });
  }
  if (req.method !== 'POST') throw new Refus('Adresse inconnue.', 404);
  // Un autre site ne peut pas envoyer ce type de contenu à la place de l'utilisateur
  if (!(req.headers.get('content-type') || '').startsWith('application/json')) throw new Refus('Format refusé.', 415);
  const brut = await req.text();
  if (brut.length > 20000) throw new Refus('Envoi trop volumineux.', 413);
  let b; try { b = JSON.parse(brut); } catch { throw new Refus('Format refusé.'); }
  if (!b || typeof b !== 'object') throw new Refus('Format refusé.');
  if (p.startsWith('erp/') && role !== 'erp') throw new Refus('Réservé au côté ERP.', 403);

  let m, r;
  if (p === 'commandes') r = erp.creerCommande(b);
  else if (p === 'chiffrages') r = erp.creerChiffrage(b);
  else if ((m = p.match(/^chiffrages\/(\d+)\/accepter$/))) r = erp.accepterChiffrage(+m[1]);
  else if ((m = p.match(/^commandes\/(\d+)\/documents$/))) r = erp.ajouterDocuments(+m[1], b);
  else if ((m = p.match(/^erp\/commandes\/(\d+)\/avancer$/))) r = erp.avancer(+m[1], b);
  else if ((m = p.match(/^erp\/commandes\/(\d+)\/date$/))) r = erp.changerDate(+m[1], b);
  else if ((m = p.match(/^erp\/chiffrages\/(\d+)\/prix$/))) r = erp.chiffrer(+m[1], b);
  else if (p === 'erp/noms') r = erp.renommer(b);
  else if (p === 'erp/zero') r = erp.remettreAZero();
  else throw new Refus('Adresse inconnue.', 404);
  const { version, S, resultat } = await r;
  return json({ version, role, S: vuePour(role, S), resultat });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), estApi = url.pathname.startsWith('/api/');
    try {
      if (url.pathname === '/app.css') return rep(APP_CSS, 'text/css');
      if (url.pathname === '/app.js') return rep(APP_JS, 'text/javascript');
      const m = manques(env);
      if (m.length) return estApi ? json({ erreur: 'Réglages à terminer.' }, 503) : html(pageReglage(m), 503);
      await preparer(env.DB);
      if (url.pathname === '/connexion' && req.method === 'POST') return await connexion(req, env);
      if (url.pathname === '/sortie') return versPage('/', { 'set-cookie': 'session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax' });
      const role = await roleDe(req, env);
      if (estApi) return role ? await api(req, env, url, role) : json({ erreur: 'Session terminée.' }, 401);
      if (url.pathname !== '/') return versPage('/');
      return html(role ? APP_HTML : pageConnexion());
    } catch (e) {
      if (e instanceof Refus) return json({ erreur: e.message }, e.statut);
      console.error(e);
      const t = 'Une erreur est survenue. Réessayez dans un instant.';
      return estApi ? json({ erreur: t }, 500) : html(page('Erreur', `<h1>Erreur</h1><p>${t}</p>`), 500);
    }
  },
};
