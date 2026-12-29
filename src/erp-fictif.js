/* =====================================================================
   CONNECTEUR ERP
   C'est la seule partie qui parle à l'ERP. Aujourd'hui : données fictives
   gardées dans la base D1. Pour brancher le vrai ERP, écrire un second
   connecteur avec les mêmes fonctions et le choisir dans connecteur().

   Côté client      lire, creerCommande, creerChiffrage, accepterChiffrage,
                    ajouterDocuments
   Côté ERP (démo)  avancer, changerDate, chiffrer, renommer, remettreAZero
                    (inutiles avec un vrai ERP : on agit dans l'ERP même)
   ===================================================================== */
const ETATS = ['Saisie', 'En production', 'Livrée', 'Facturée'];
const CATALOGUE = [
  ['CR-1502', 'Carter de réducteur', 318],
  ['AX-2210', 'Axe de pivot inox', 48.6],
  ['BR-0874', 'Bride de palier aluminium', 72.4],
  ['ET-0331', 'Entretoise acier traité', 12.9],
  ['SP-4405', 'Support de capteur', 36.5],
];
const article = ref => CATALOGUE.find(c => c[0] === ref);

class Refus extends Error {
  constructor(message, statut = 400) { super(message); this.statut = statut; }
}

/* ---------- Dates (heure de Paris) ---------- */
const FERIES = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'];
const aujourdhui = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
const heure = () => new Date().toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris' });
const jourUTC = s => new Date(s + 'T00:00:00Z');
const isoUTC = d => d.toISOString().slice(0, 10);
const plus = (s, n) => { const d = jourUTC(s); d.setUTCDate(d.getUTCDate() + n); return isoUTC(d); };
const ouvres = (s, n) => {
  const d = jourUTC(s), pas = n < 0 ? -1 : 1;
  while (n) {
    d.setUTCDate(d.getUTCDate() + pas);
    if (d.getUTCDay() % 6 && !FERIES.includes(isoUTC(d).slice(5))) n -= pas;
  }
  return isoUTC(d);
};

/* ---------- Contrôle des saisies ---------- */
const texte = (v, max, nom, requis = true) => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (requis && !t) throw new Refus(`Indiquez ${nom}.`);
  if (t.length > max) throw new Refus(`Trop long : ${nom} (${max} caractères au plus).`);
  return t;
};
const quantite = v => {
  if (!Number.isInteger(v) || v < 1 || v > 1e6) throw new Refus('La quantité doit être un nombre entier entre 1 et 1 000 000.');
  return v;
};
const dateFuture = v => {
  if (typeof v !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(v) || isNaN(jourUTC(v)) || isoUTC(jourUTC(v)) !== v) throw new Refus('La date n’est pas valide.');
  if (v < aujourdhui()) throw new Refus('La date doit être aujourd’hui ou plus tard.');
  return v;
};
const nomsFichiers = (l, requis) => {
  if (!Array.isArray(l) || l.length > 10 || (requis && !l.length)) throw new Refus('Déposez entre 1 et 10 fichiers.');
  return l.map(n => texte(n, 150, 'le nom du fichier'));
};

/* ---------- Données de départ ---------- */
const facture = (o, id, date, paid) => ({ id, oid: o.id, po: o.po, ref: o.ref, des: o.des, qty: o.qty, price: o.price, date, due: plus(date, 30), paid });
function depart(noms) {
  const t = aujourdhui();
  const o = (id, po, ref, qty, st, due, docs = []) => ({ id, po, ref, des: article(ref)[1], price: article(ref)[2], qty, st, due: ouvres(t, due), docs });
  const S = {
    day: t, names: noms || { co: 'Atelier Corvenne', erp: 'ERP', cl: 'Valtéor' },
    orders: [
      o(24126, '4500871498', 'BR-0874', 120, 0, 15),
      o(24117, '4500871203', 'CR-1502', 40, 1, 6, [['Plan CR-1502 indice C.pdf', 'client']]),
      o(24121, '4500871340', 'AX-2210', 250, 1, 3, [['Certificat matière 316L.pdf', 'atelier']]),
      o(24130, '4500871562', 'ET-0331', 2000, 1, 8),
      o(24104, '4500871015', 'AX-2210', 60, 2, -1, [['Bon de livraison 24104.pdf', 'atelier']]),
      o(24098, '4500870911', 'SP-4405', 300, 3, -5, [['Bon de livraison 24098.pdf', 'atelier']]),
      o(24085, '4500870644', 'AX-2210', 200, 3, -20),
      o(24071, '4500870102', 'BR-0874', 150, 3, -46),
    ],
    invoices: [],
    quotes: [
      { id: 7043, title: 'Arbre cannelé Ø 42', qty: 80, mat: 'Acier 42CrMo4', wish: ouvres(t, 35), price: null, st: 'etude', docs: ['Arbre-cannele-42.step'] },
      { id: 7038, title: 'Platine de fixation', qty: 500, mat: 'Aluminium 6082', wish: ouvres(t, 25), price: 21.8, st: 'chiffre', docs: ['Platine-fixation.pdf'] },
    ],
    nid: { o: 24134, f: 30873, q: 7044, l: 1 }, log: [], sc: {},
  };
  for (const [oid, fid, paid] of [[24098, 30872, false], [24085, 30851, false], [24071, 30816, true]]) {
    const x = S.orders.find(y => y.id === oid);
    S.invoices.push(facture(x, fid, x.due, paid));
  }
  return S;
}

/* ---------- Connecteur fictif ---------- */
function erpFictif(db) {
  async function charger() {
    for (let i = 0; i < 5; i++) {
      const l = await db.prepare('SELECT version, donnees FROM etat WHERE id = 1').first();
      const S = l && JSON.parse(l.donnees);
      if (S && S.day === aujourdhui()) return { version: l.version, S };
      // Première ouverture, ou nouveau jour : données neuves, noms conservés
      const neuf = JSON.stringify(depart(S?.names));
      if (l) await db.prepare('UPDATE etat SET donnees = ?, version = version + 1 WHERE id = 1 AND version = ?').bind(neuf, l.version).run();
      else await db.prepare('INSERT OR IGNORE INTO etat (id, version, donnees) VALUES (1, 1, ?)').bind(neuf).run();
    }
    throw new Refus('La base est occupée. Réessayez.', 503);
  }
  // Si deux appareils écrivent en même temps, le second recommence sur la version à jour
  async function modifier(fn) {
    for (let i = 0; i < 8; i++) {
      const { version, S } = await charger();
      const resultat = fn(S);
      const r = await db.prepare('UPDATE etat SET donnees = ?, version = version + 1 WHERE id = 1 AND version = ?').bind(JSON.stringify(S), version).run();
      if (r.meta.changes === 1) return { version: version + 1, S, resultat };
    }
    throw new Refus('La base est occupée. Réessayez.', 503);
  }
  const noter = (S, sens, txt, req, data) => {
    S.log.unshift({ id: S.nid.l++, t: Date.now(), h: heure(), sens, txt, req, data });
    S.log.length = Math.min(S.log.length, 40);
  };
  const commande = (S, id) => S.orders.find(o => o.id === id) || (() => { throw new Refus('Commande introuvable.', 404); })();
  const demande = (S, id) => S.quotes.find(q => q.id === id) || (() => { throw new Refus('Demande introuvable.', 404); })();
  const creer = (S, c) => {
    if (S.orders.length >= 200) throw new Refus('La démo contient déjà 200 commandes. Remettez-la à zéro.');
    const o = { id: S.nid.o++, st: 0, docs: [], ...c };
    S.orders.unshift(o);
    noter(S, 'ecrit', `Le portail crée la commande ${o.id} dans l’ERP.`, 'POST /commandes', { client: S.names.cl, reference_achat: o.po, article: o.ref, quantite: o.qty, date_souhaitee: o.due });
    return o;
  };

  return {
    lire: charger,

    creerCommande(b) {
      const a = article(b.ref);
      if (!a) throw new Refus('Article inconnu.');
      // Le prix vient toujours du catalogue, jamais du navigateur
      const c = { ref: a[0], des: a[1], price: a[2], qty: quantite(b.qty), due: dateFuture(b.due), po: texte(b.po, 40, 'votre référence d’achat') };
      return modifier(S => creer(S, c).id);
    },
    creerChiffrage(b) {
      const v = { title: texte(b.title, 80, 'la pièce à chiffrer'), qty: quantite(b.qty), mat: texte(b.mat, 60, 'la matière', false), wish: dateFuture(b.wish), docs: nomsFichiers(b.docs ?? [], false) };
      return modifier(S => {
        if (S.quotes.length >= 100) throw new Refus('La démo contient déjà 100 demandes. Remettez-la à zéro.');
        const id = S.nid.q++;
        S.quotes.unshift({ id, price: null, st: 'etude', ...v });
        noter(S, 'ecrit', `Le portail crée la demande de chiffrage ${id} dans l’ERP.`, 'POST /chiffrages', { client: S.names.cl, piece: v.title, quantite: v.qty, matiere: v.mat, date_souhaitee: v.wish, documents: v.docs });
        return id;
      });
    },
    accepterChiffrage(id) {
      return modifier(S => {
        const q = demande(S, id);
        if (q.st !== 'chiffre') throw new Refus('Cette demande n’est plus à accepter.', 409);
        const o = creer(S, { po: 'Chiffrage ' + q.id, ref: 'Sur plan', des: q.title, price: q.price, qty: q.qty, due: q.wish, docs: q.docs.map(n => [n, 'chiffrage']) });
        q.st = 'commande'; q.oid = o.id; S.sc[6] = 1;
        return o.id;
      });
    },
    ajouterDocuments(id, b) {
      const noms = nomsFichiers(b.noms, true);
      return modifier(S => {
        const o = commande(S, id);
        if (o.docs.length + noms.length > 40) throw new Refus('Cette commande contient déjà beaucoup de documents.');
        for (const nom of noms) {
          o.docs.push([nom, 'client']);
          noter(S, 'ecrit', `Le portail rattache « ${nom} » à la commande ${id}.`, `POST /commandes/${id}/documents`, { nom });
        }
        S.sc[4] = 1;
      });
    },

    avancer(id, b) {
      return modifier(S => {
        const o = commande(S, id);
        // « de » évite qu'un double clic fasse avancer la commande deux fois
        if (o.st !== b.de || o.st >= 3) throw new Refus('Cette commande a déjà changé d’état.', 409);
        o.st++;
        if (o.id === 24117 && o.st === 2) S.sc[3] = 1;
        if (o.id >= 24134 && o.st === 1) S.sc[7] = 1;
        if (o.st === 2) o.due = aujourdhui();
        noter(S, 'recoit', `L’ERP passe la commande ${id} à l’état « ${ETATS[o.st]} ».`, 'commande.etat_modifie', { numero: id, etat: ETATS[o.st], date_livraison: o.due });
        if (o.st === 3) {
          const f = facture(o, S.nid.f++, aujourdhui(), false);
          S.invoices.unshift(f);
          noter(S, 'recoit', `L’ERP publie la facture ${f.id}.`, 'facture.creee', { numero: f.id, commande: id });
        }
      });
    },
    changerDate(id, b) {
      const due = dateFuture(b.due);
      return modifier(S => {
        const o = commande(S, id);
        if (o.st > 1) throw new Refus('Cette commande est déjà livrée.', 409);
        o.due = due;
        noter(S, 'recoit', `L’ERP change la date de livraison de la commande ${id}.`, 'commande.date_modifiee', { numero: id, date_livraison: due });
      });
    },
    chiffrer(id, b) {
      const prix = Math.round(b.prix * 100) / 100;
      if (typeof b.prix !== 'number' || !(prix >= 0.01 && prix <= 1e6)) throw new Refus('Le prix n’est pas valide.');
      return modifier(S => {
        const q = demande(S, id);
        if (q.st !== 'etude') throw new Refus('Cette demande est déjà chiffrée.', 409);
        q.price = prix; q.st = 'chiffre';
        noter(S, 'recoit', `L’ERP envoie le prix de la demande ${id}.`, 'chiffrage.termine', { numero: id, prix_unitaire_ht: prix });
      });
    },
    renommer(b) {
      const n = { co: texte(b.co, 40, 'l’entreprise', false) || 'Atelier Corvenne', cl: texte(b.cl, 40, 'son client', false) || 'Valtéor', erp: texte(b.erp, 30, 'le nom de l’ERP', false) || 'ERP' };
      return modifier(S => { S.names = n; });
    },
    remettreAZero() {
      return modifier(S => { const n = depart(S.names); for (const k in S) delete S[k]; Object.assign(S, n); });
    },
  };
}

// Point de bascule : c'est ici qu'on choisira le connecteur du vrai ERP
const connecteur = env => erpFictif(env.DB);
