{
/* ---------- Outils ---------- */
const $=i=>document.getElementById(i);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const iso=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const day=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Paris'});
const ouvres=(s,n)=>{const d=day(s),p=n<0?-1:1;while(n){d.setDate(d.getDate()+p);if(d.getDay()%6)n-=p}return iso(d)};
const fd=s=>day(s).toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'});
const fc=s=>day(s).toLocaleDateString('fr-FR');
const eur=n=>n.toLocaleString('fr-FR',{style:'currency',currency:'EUR'});
const nb=n=>n.toLocaleString('fr-FR');
const cents=n=>Math.round(n*100)/100;

const ht=f=>cents(f.qty*f.price),tva=f=>cents(ht(f)*.2),ttc=f=>cents(ht(f)+tva(f));

const STEPS=['Saisie','En production','Livrée','Facturée'];
const DE={client:'Déposé par vous',atelier:'Envoyé par l’atelier',chiffrage:'Repris du chiffrage'};
const art=r=>S.catalogue.find(c=>c[0]===r);

/* ---------- État ----------
   S réunit ce que le serveur envoie (commandes, factures, chiffrages, noms, journal)
   et les réglages propres à cet écran (LOCAL), gardés dans le navigateur. */
const KEY='espace-client-ecran-1',LOCAL=['draft','tab','open','filt','erpo','vus'];
let S={draft:{},tab:'sc',open:null,filt:{o:'toutes',f:'toutes'},erpo:24117,vus:{},fresh:null,log:[],lus:[],jlog:[],sc:{},version:0};
try{const l=JSON.parse(localStorage.getItem(KEY));if(l)for(const k of LOCAL)if(k in l)S[k]=l[k]}catch{}
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(Object.fromEntries(LOCAL.map(k=>[k,S[k]]))))}catch{}};
const wide=()=>innerWidth>1040;
let tt;const toast=m=>{$('toast').textContent=m;clearTimeout(tt);tt=setTimeout(()=>$('toast').textContent='',5000)};
const journal=()=>{S.log=[...S.lus,...S.jlog].sort((a,b)=>b.t-a.t).slice(0,40);S.sc={...S.jsc,...S.vus}};
// Les lectures sont notées sur cet écran, les écritures et mises à jour par le serveur
function lu(txt,req,data){if(S.role!=='erp')return;S.lus.unshift({t:Date.now(),h:new Date().toLocaleTimeString('fr-FR'),sens:'lit',txt,req,data});S.lus.length=Math.min(S.lus.length,40);journal();if(S.tab==='log')panel()}

/* ---------- Liaison avec le serveur ---------- */
async function appel(chemin,corps){let r,d;
 try{r=await fetch('/api/'+chemin,corps?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(corps)}:{});if(r.status===401){location.reload();return new Promise(()=>{})}d=await r.json()}
 catch{throw new Error('Pas de connexion. Vérifiez le réseau, puis réessayez.')}
 if(!r.ok)throw new Error(d.erreur||'Une erreur est survenue.');return d}
// Range une réponse, sauf si elle est plus ancienne que ce qui est affiché
function recevoir(d){S.role=d.role;if(!d.S||d.version<=S.version)return false;const {log,sc,...v}=d.S;Object.assign(S,v,{version:d.version,jlog:log||[],jsc:sc||{}});journal();return true}
async function envoyer(chemin,corps={}){const d=await appel(chemin,corps);recevoir(d);return d.resultat}
// Ce qui a changé ailleurs, pour le signaler sur cet écran
function nouveau(av){const f=S.invoices.find(x=>!av.invoices.some(y=>y.id===x.id));if(f)return['f'+f.id,`Facture ${f.id} disponible.`];
 for(const o of S.orders){const a=av.orders.find(x=>x.id===o.id);if(!a)return['o'+o.id,`Nouvelle commande ${o.id} reçue.`];if(a.st!==o.st)return['o'+o.id,`Commande ${o.id} : ${etat(o).toLowerCase()}.`];if(a.due!==o.due)return['o'+o.id,`Commande ${o.id} : livraison prévue le ${fc(o.due)}.`];if(a.docs.length<o.docs.length)return['o'+o.id,`Nouveau document sur la commande ${o.id}.`]}
 for(const q of S.quotes){const a=av.quotes.find(x=>x.id===q.id);if(!a)return['q'+q.id,`Nouvelle demande de chiffrage ${q.id}.`];if(a.price!==q.price)return['q'+q.id,`Prix de la demande ${q.id} disponible.`]}}
let minuteur,occupe=0,actif=Date.now();
async function suivre(){clearTimeout(minuteur);
 if(!document.hidden&&!occupe)try{const av={day:S.day,orders:S.orders,invoices:S.invoices,quotes:S.quotes},d=await appel('etat?v='+S.version);
   if(!occupe&&recevoir(d)){const n=S.day===av.day&&S.orders.length>=av.orders.length?nouveau(av):null;if(n){S.fresh=n[0];toast(n[1])}rafraichir()}
   $('hors').hidden=true}catch{$('hors').hidden=false}
 // Un écran laissé sans surveillance interroge moins souvent
 clearTimeout(minuteur);minuteur=setTimeout(suivre,Date.now()-actif>6e5?15000:3000)}
// Redessine sans perdre une saisie en cours
function rafraichir(){const a=document.activeElement,[n]=lieu();
 if(!['nouveau-chiffrage','nouvelle-commande'].includes(n)){const id=$('main').contains(a)&&a.id,p=id==='q'?a.selectionStart:null;vue();if(id&&$(id)){$(id).focus({preventScroll:true});if(p!==null)$(id).setSelectionRange(p,p)}}
 if(!($('pb').contains(a)&&/^(INPUT|SELECT)$/.test(a.tagName)))panel()}
// Une action : bouton bloqué pendant l'envoi, message clair en cas de refus
async function action(b,fn){const t=b?.textContent;if(b){b.disabled=true;b.textContent='Envoi…'}occupe++;
 try{await fn()}catch(e){toast(e.message)}finally{occupe--;if(b){b.disabled=false;b.textContent=t}}}

/* ---------- Écrans ---------- */
const etat=o=>STEPS[o.st];
const route=o=>`<ol class="route">${STEPS.map((s,i)=>`<li class="${i<o.st?'done':i===o.st?'now':''}" ${i===o.st?'aria-current="step"':''}><span>${s}</span></li>`).join('')}</ol>`;
const quand=o=>`<b>${o.st>1?'Livrée':'Livraison prévue'} le ${fd(o.due)}</b>`;
const V={
 commandes(){const n=i=>S.orders.filter(o=>o.st===i).length;
  return`<div class="top"><div><h1 tabindex="-1">Vos commandes</h1><p>${n(0)} saisie${n(0)>1?'s':''}, ${n(1)} en production, ${n(2)} livrée${n(2)>1?'s':''} à facturer</p></div><a class="go" href="#nouvelle-commande">Passer une commande</a></div>
  <div class="tools"><input id="q" type="search" aria-label="Rechercher une commande" placeholder="Numéro, référence ou pièce" value="${esc(S.draft.q)}"><select id="fo" aria-label="Filtrer les commandes">${[['toutes','Tous les états'],...STEPS.map((s,i)=>[String(i),s])].map(([v,t])=>`<option value="${v}" ${S.filt.o===v?'selected':''}>${t}</option>`).join('')}</select></div><div id="list">${liste()}</div>`},
 commande(id){const o=S.orders.find(x=>x.id===+id);if(!o)return V.commandes();const f=S.invoices.find(x=>x.oid===o.id);
  return`<p><a href="#commandes">Toutes les commandes</a></p><div class="top" style="margin-top:10px"><div><h1 tabindex="-1">${esc(o.des)}</h1><p>Commande ${o.id}, ${nb(o.qty)} pièces, ${etat(o).toLowerCase()}</p></div></div>
  <div class="big">${route(o)}</div>
  <div class="cols"><section><h2>Détails</h2><dl class="num">${[['Votre référence d’achat',esc(o.po)],['Article',o.ref],['Quantité',nb(o.qty)],['Prix unitaire HT',eur(o.price)],['Total HT',eur(cents(o.qty*o.price))],[o.st>1?'Livrée le':'Livraison prévue',fc(o.due)]].map(([a,b])=>`<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>${f?`<p style="margin-top:16px"><button data-inv="${f.id}">Voir la facture ${f.id}</button></p>`:''}</section>
  <section><h2>Documents</h2><ul class="docs">${o.docs.map(d=>`<li>${esc(d[0])}<span>${DE[d[1]]||''}</span></li>`).join('')||'<li>Aucun document pour le moment.</li>'}</ul>
  <label class="drop" id="drop"><input type="file" id="file" multiple data-oid="${o.id}">Déposer un document<small>Plan, certificat, cahier des charges. Dans cette démo, seul le nom du fichier est transmis.</small></label></section></div>`},
 factures(){const d=S.invoices.filter(f=>!f.paid),l=S.invoices.filter(f=>S.filt.f==='toutes'||(S.filt.f==='payees')===f.paid);
  return`<div class="top"><div><h1 tabindex="-1">Vos factures</h1><p>${d.length?`${eur(cents(d.reduce((a,f)=>a+ttc(f),0)))} TTC à régler sur ${d.length} facture${d.length>1?'s':''}`:'Tout est réglé'}</p></div><select id="ff" aria-label="Filtrer les factures" style="width:auto">${[['toutes','Toutes'],['du','À régler'],['payees','Payées']].map(([v,t])=>`<option value="${v}" ${S.filt.f===v?'selected':''}>${t}</option>`).join('')}</select></div>
  <table class="stack num"><thead><tr><th>Facture</th><th>Commande</th><th>Date</th><th>Échéance</th><th class="r">Total TTC</th><th>État</th><th></th></tr></thead><tbody>${l.map(f=>`<tr class="${S.fresh==='f'+f.id?'fresh':''}"><td data-l="Facture"><b>${f.id}</b></td><td data-l="Commande"><a href="#commande-${f.oid}">${f.oid}</a></td><td data-l="Date">${fc(f.date)}</td><td data-l="Échéance">${fc(f.due)}</td><td data-l="Total TTC" class="r"><b>${eur(ttc(f))}</b></td><td data-l="État">${f.paid?'Payée':f.due<today()?'<span class="late">Échue</span>':'À régler'}</td><td class="r"><button data-inv="${f.id}" aria-label="Ouvrir la facture ${f.id}">Ouvrir</button></td></tr>`).join('')}</tbody></table>`},
 chiffrages(){return`<div class="top"><div><h1 tabindex="-1">Vos chiffrages</h1><p>Envoyez un plan, recevez un prix, commandez d’un clic.</p></div><a class="go" href="#nouveau-chiffrage">Demander un prix</a></div>${S.quotes.map(q=>`<div class="quote ${S.fresh==='q'+q.id?'fresh':''}"><div><h3>${esc(q.title)}</h3><p class="sub">Demande ${q.id}, ${nb(q.qty)} pièces${q.mat?', '+esc(q.mat):''}. Souhaitée le ${fd(q.wish)}.</p>${q.docs.length?`<p class="sub">Joint : ${q.docs.map(esc).join(', ')}</p>`:''}</div><div class="num">${q.st==='etude'?'<b>À l’étude chez l’atelier</b>':`<div class="p">${eur(q.price)} HT la pièce</div><div class="sub">${eur(cents(q.price*q.qty))} HT au total</div>`}</div>${q.st==='chiffre'?`<button class="go" data-accept="${q.id}">Accepter et commander</button>`:q.st==='commande'?`<a href="#commande-${q.oid}">Voir la commande ${q.oid}</a>`:''}</div>`).join('')}`},
 'nouveau-chiffrage'(){const d=S.draft;return`<p><a href="#chiffrages">Tous les chiffrages</a></p><div class="top" style="margin-top:10px"><h1 tabindex="-1">Demander un prix</h1></div>
  <form class="f" id="fq"><label class="wide">Pièce à chiffrer<input id="cq-title" required maxlength="80" value="${esc(d['cq-title'])}" placeholder="Par exemple : flasque moteur"></label><label>Quantité<input id="cq-qty" type="number" min="1" max="1000000" step="1" required value="${esc(d['cq-qty'])}"></label><label>Matière<input id="cq-mat" maxlength="60" value="${esc(d['cq-mat'])}" placeholder="Par exemple : inox 316L"></label><label>Livraison souhaitée<input id="cq-wish" type="date" required min="${today()}" value="${esc(d['cq-wish']||ouvres(today(),30))}"></label><label>Plan ou modèle 3D<input id="cq-file" type="file" multiple><small>Dans cette démo, seul le nom du fichier est transmis.</small></label><div class="wide"><button class="go">Envoyer la demande</button></div></form>`},
 'nouvelle-commande'(){const d=S.draft;return`<div class="top"><div><h1 tabindex="-1">Passer une commande</h1><p>Vos articles habituels, aux prix convenus.</p></div></div>
  <form class="f" id="fc"><label class="wide">Article<select id="cc-ref">${S.catalogue.map(c=>`<option value="${c[0]}" ${d['cc-ref']===c[0]?'selected':''}>${c[1]} (${c[0]}), ${eur(c[2])} HT</option>`).join('')}</select></label><label>Quantité<input id="cc-qty" type="number" min="1" max="1000000" step="1" required value="${esc(d['cc-qty']??50)}"></label><label>Livraison souhaitée<input id="cc-wish" type="date" required min="${today()}" value="${esc(d['cc-wish']||ouvres(today(),20))}"></label><label class="wide">Votre référence d’achat<input id="cc-po" required maxlength="40" value="${esc(d['cc-po'])}" placeholder="Par exemple : 4500872010"></label><div class="wide total"><span>Total HT</span><b id="tot" class="num"></b></div><div class="wide"><button class="go">Envoyer la commande</button></div></form>`}
};
function liste(){const q=(S.draft.q||'').toLowerCase().trim();
 const l=S.orders.filter(o=>S.filt.o==='toutes'||S.filt.o===String(o.st)).filter(o=>!q||[o.id,o.po,o.ref,o.des].join(' ').toLowerCase().includes(q));
 return l.map(o=>`<a class="order ${S.fresh==='o'+o.id?'fresh':''}" href="#commande-${o.id}"><div class="ohead"><div><h3>${esc(o.des)}</h3><span class="sub num">Commande ${o.id}, ${nb(o.qty)} pièces, achat ${esc(o.po)}</span></div><div class="d num">${quand(o)}</div></div>${route(o)}<div class="step">${etat(o)}</div></a>`).join('')||'<p class="empty">Aucune commande ne correspond. Essayez un autre mot ou le filtre « Tous les états ».</p>'}
const total=()=>{if($('tot')){const n=+$('cc-qty').value||0;$('tot').textContent=eur(cents(n*art($('cc-ref').value)[2]))}};
const lieu=()=>{const h=location.hash.slice(1),m=h.match(/^commande-(\d+)$/);return m&&S.orders.some(o=>o.id===+m[1])?['commande',m[1]]:V[h]&&h!=='commande'?[h]:['commandes']};
function vue(){const [n,a]=lieu();$('main').innerHTML=V[n](a)+'<footer>Démonstration. Entreprises, commandes et montants sont fictifs.</footer>';
 const cur={commande:'commandes','nouveau-chiffrage':'chiffrages'}[n]||n;document.querySelectorAll('nav a').forEach(x=>x.hash==='#'+cur?x.setAttribute('aria-current','page'):x.removeAttribute('aria-current'));
 $('brand').textContent=S.names.co;$('who').textContent='Claire Dumont, achats '+S.names.cl;$('erpname').textContent='Côté '+S.names.erp;total();save()}
const LIT={commandes:()=>['Le portail lit la liste des commandes du client.','GET /commandes?client='+encodeURIComponent(S.names.cl),{nombre:S.orders.length}],
 commande:a=>{const o=S.orders.find(x=>x.id===+a);return[`Le portail lit l’état de la commande ${a}.`,'GET /commandes/'+a,{numero:o.id,etat:etat(o),date_livraison:o.due}]},
 factures:()=>['Le portail lit les factures du client.','GET /factures?client='+encodeURIComponent(S.names.cl),{nombre:S.invoices.length}],
 chiffrages:()=>['Le portail lit les demandes de chiffrage.','GET /chiffrages?client='+encodeURIComponent(S.names.cl),{nombre:S.quotes.length}],
 'nouvelle-commande':()=>['Le portail lit les articles et les prix convenus.','GET /articles?client='+encodeURIComponent(S.names.cl),{nombre:S.catalogue.length}]};
function aller(){const [n,a]=lieu();if(LIT[n])lu(...LIT[n](a));if(n==='commandes'&&S.lus.length>1||n==='commande')S.vus[1]=1;if(n==='commande'&&a==='24117')S.vus[2]=1;journal();S.fresh=null;vue();if(S.tab==='sc')panel();scrollTo(0,0);document.querySelector('main h1').focus({preventScroll:true})}
const go=h=>{if(location.hash==='#'+h)aller();else location.hash=h};

/* ---------- Volet ERP ---------- */
const SENS={lit:'Lecture',ecrit:'Écriture',recoit:'Mise à jour reçue'},FL={lit:'ERP vers portail',ecrit:'Portail vers ERP',recoit:'ERP vers portail'};
const SC=[
 [1,'Où en est ma commande ?','Montrer la liste : saisie, en production, livrée ou facturée.','« Votre client n’appelle plus : il voit l’état de sa commande, tel qu’il est dans l’ERP. »','Ouvrir les commandes','commandes'],
 [2,'Tout le dossier au même endroit','Ouvrir la commande 24117 : état, date, prix et documents.','« Tout vient de l’ERP. Personne ne l’a ressaisi. »','Ouvrir la 24117','commande-24117'],
 [3,'L’ERP avance, le client le voit','Dans « Agir », déclarer la 24117 livrée.','« Un changement d’état dans l’ERP, et l’écran du client suit. » Montrez-le sur un téléphone.','Agir dans l’ERP','@act'],
 [4,'Un plan déposé au bon endroit','Sur la commande, déposer un fichier.','« Le document est rattaché à la commande, pas perdu dans une boîte mail. »','Ouvrir la 24117','commande-24117'],
 [5,'La facture en libre-service','Facturer la 24117 dans « Agir », puis télécharger le PDF.','« Combien de duplicatas envoyez-vous chaque mois ? »','Ouvrir les factures','factures'],
 [6,'Du plan au prix, du prix à la commande','Demander un prix, le chiffrer dans « Agir », puis l’accepter côté client.','« Trois échanges, aucune ressaisie. »','Demander un prix','nouveau-chiffrage'],
 [7,'Une commande qui arrive seule','Passer une commande, puis la lancer en production dans « Agir ».','« Elle est déjà dans votre ERP, il reste à la lancer. »','Passer une commande','nouvelle-commande']];
function panel(){if(S.role!=='erp')return;const on=S.open??wide();$('toggle').hidden=false;$('app').classList.toggle('open',on);$('toggle').textContent=on?'Masquer l’ERP':'Voir l’ERP';$('toggle').setAttribute('aria-expanded',on);
 document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.tab===S.tab));
 if(S.tab==='log')$('pb').innerHTML=S.log.length?`<ul class="log">${S.log.map(l=>`<li><div class="h"><b>${SENS[l.sens]}</b><span class="num">${l.h}</span></div><div>${esc(l.txt)}</div><details><summary>${FL[l.sens]}, exemple technique</summary><pre>${esc(l.req+'\n'+JSON.stringify(l.data,null,2))}</pre></details></li>`).join('')}</ul>`:'<p>Naviguez dans le portail : chaque échange s’affiche ici.</p>';
 if(S.tab==='sc')$('pb').innerHTML=`<ol class="sc">${SC.map(s=>`<li class="${S.sc[s[0]]?'ok':''}"><h3>${s[1]}</h3><p>${s[2]}</p><p class="say">À dire : ${s[3]}</p><button data-go="${s[5]}">${s[4]}</button></li>`).join('')}</ol>
  <form id="fn"><h3>Adapter à votre prospect</h3><label>Entreprise<input id="n-co" maxlength="40" value="${esc(S.names.co)}"></label><label>Son client<input id="n-cl" maxlength="40" value="${esc(S.names.cl)}"></label><label>Nom de l’ERP<input id="n-erp" maxlength="30" value="${esc(S.names.erp)}"></label><button class="go">Appliquer</button><button type="button" id="reset">Remettre la démo à zéro</button><p class="sim">La remise à zéro vaut pour tous les appareils. Les données repartent aussi à neuf chaque jour, avec des dates à jour. Les noms sont conservés.</p></form>`;
 if(S.tab==='act'){const l=S.orders.filter(o=>o.st<3);let o=l.find(x=>x.id===S.erpo)||l[0];const w=S.quotes.filter(q=>q.st==='etude');if(o)S.erpo=o.id;
  $('pb').innerHTML=`<p class="sim" style="margin:0 0 14px">Jouez le rôle de l’entreprise. Le portail se met à jour aussitôt, sur tous les appareils ouverts.</p>${o?`<label>Commande<select id="e-o">${l.map(x=>`<option value="${x.id}" ${x===o?'selected':''}>${x.id}, ${esc(x.des)}</option>`).join('')}</select></label><p style="margin:12px 0">${etat(o)}, ${o.st>1?'livrée le':'livraison prévue le'} ${fc(o.due)}</p>
  <button class="go" id="e-next">${['Lancer en production','Déclarer livrée','Facturer'][o.st]}</button>
  ${o.st<2?`<form id="fd"><h3>Changer la date de livraison</h3><label>Nouvelle date<input id="e-d" type="date" required min="${today()}" value="${esc(S.draft['e-d']||o.due)}"></label><button>Enregistrer la date</button></form>`:''}`:'<p>Toutes les commandes sont facturées.</p>'}
  ${w.map(q=>`<form data-price="${q.id}"><h3>Chiffrer la demande ${q.id}</h3><p>${esc(q.title)}, ${nb(q.qty)} pièces</p><label>Prix unitaire HT, en euros<input id="p-${q.id}" type="number" min="0.01" max="1000000" step="0.01" required value="${esc(S.draft['p-'+q.id])}"></label><button>Envoyer le prix au client</button></form>`).join('')}`}
 save()}
// Après une action côté ERP, montre l'effet côté client
function montrer(fresh,msg,cible){S.fresh=fresh;if(!wide())S.open=false;const [n]=lieu();
 if(n!==cible&&n!=='commande'){location.hash=cible;setTimeout(()=>{S.fresh=fresh;vue()},60)}else vue();
 panel();toast(msg)}

/* ---------- Facture ---------- */
const lignes=f=>[['Total HT',ht(f)],['TVA 20 %',tva(f)],['Total TTC',ttc(f)]];
function ouvrir(id){const f=S.invoices.find(x=>x.id===+id);lu(`Le portail lit la facture ${f.id}.`,'GET /factures/'+f.id,{numero:f.id,total_ttc:ttc(f),devise:'EUR'});
 $('dlg').innerHTML=`<div class="inv"><div class="ohead"><div><h2>Facture ${f.id}</h2><p class="sub">${esc(S.names.co)} pour ${esc(S.names.cl)}</p></div><div class="d num">Émise le ${fc(f.date)}<br>Échéance le ${fc(f.due)}</div></div><p><b>${esc(f.des)}</b> (${f.ref})</p><p class="sub num">${nb(f.qty)} pièces à ${eur(f.price)} HT. Commande ${f.oid}, achat ${esc(f.po)}.</p><dl class="num">${lignes(f).map(([a,b])=>`<div><dt>${a}</dt><dd>${eur(b)}</dd></div>`).join('')}</dl><div class="acts"><button class="go" data-pdf="${f.id}">Télécharger le PDF</button><button data-close>Fermer</button></div></div>`;if(!$('dlg').open)$('dlg').showModal()}
function pdf(f){// PDF d'une page, écrit à la main pour ne dépendre d'aucune bibliothèque
 const T=s=>String(s).replace(/[\u202f\u00a0]/g,' ').replace(/’/g,"'").replace(/€/g,'\x80').replace(/[^\x00-\xff]/g,'?').replace(/[\\()]/g,'\\$&');
 const w=(s,z)=>[...T(s)].reduce((a,c)=>a+(/[ ,.]/.test(c)?.278:.556),0)*z,o=[];
 const t=(x,y,s,z=11,b=0)=>o.push(`BT /F${b?2:1} ${z} Tf ${x} ${y} Td (${T(s)}) Tj ET`),r=(x,y,s,z=11,b=0)=>t((x-w(s,z)).toFixed(1),y,s,z,b),l=y=>o.push(`0.7 G 50 ${y} m 545 ${y} l S`);
 t(50,780,S.names.co,20,1);t(50,740,'Facture '+f.id,16,1);t(50,718,'Client : '+S.names.cl);t(50,702,'Commande '+f.oid+', référence d’achat '+f.po);t(50,686,'Émise le '+fc(f.date)+', échéance le '+fc(f.due));
 l(655);t(50,638,'Désignation',10,1);t(300,638,'Quantité',10,1);t(385,638,'Prix HT',10,1);t(490,638,'Total HT',10,1);l(628);
 t(50,608,f.des+' ('+f.ref+')');r(345,608,nb(f.qty));r(425,608,eur(f.price));r(545,608,eur(ht(f)));l(592);
 lignes(f).forEach(([a,b],i)=>{t(385,568-i*20,a,11,i>1);r(545,568-i*20,eur(b),11,i>1)});t(50,60,'Document de démonstration, sans valeur comptable. Données fictives.',9);
 const c=o.join('\n'),ob=['<</Type/Catalog/Pages 2 0 R>>','<</Type/Pages/Kids[3 0 R]/Count 1>>','<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R/F2 6 0 R>>>>>>',`<</Length ${c.length}>>\nstream\n${c}\nendstream`,...['Helvetica','Helvetica-Bold'].map(n=>`<</Type/Font/Subtype/Type1/BaseFont/${n}/Encoding/WinAnsiEncoding>>`)];
 let s='%'+'PDF-1.4\n';const at=ob.map((b,i)=>{const p=s.length;s+=`${i+1} 0 obj\n${b}\nendobj\n`;return p}),x=s.length;
 s+=`xref\n0 7\n0000000000 65535 f \n${at.map(a=>String(a).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<</Size 7/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
 return new Blob([Uint8Array.from(s,c=>c.charCodeAt(0))],{type:'application/pdf'})}
function telecharger(id){const f=S.invoices.find(x=>x.id===+id),a=document.createElement('a');a.href=URL.createObjectURL(pdf(f));a.download=`facture-${f.id}.pdf`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);S.vus[5]=1;journal();save();panel()}

/* ---------- Actions ---------- */
const deposer=(files,oid)=>{const noms=[...files].map(f=>f.name);if(noms.length)action(null,async()=>{await envoyer(`commandes/${oid}/documents`,{noms});vue();panel();toast(noms.length>1?'Documents ajoutés à la commande.':'Document ajouté à la commande.')})};
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;
 if(b.id==='toggle'||b.id==='close'){S.open=!(S.open??wide());panel();if(b.id==='close')$('toggle').focus()}
 if(d.tab){S.tab=d.tab;panel();$('pb').scrollTop=0}
 if(d.go){if(d.go==='@act'){S.tab='act';S.erpo=24117;panel();$('pb').scrollTop=0}else{if(!wide()){S.open=false;panel()}go(d.go)}}
 if(d.inv)ouvrir(d.inv);if(d.pdf)telecharger(d.pdf);if('close' in d)$('dlg').close();
 if(d.accept)action(b,async()=>{const id=await envoyer(`chiffrages/${d.accept}/accepter`);S.erpo=id;panel();go('commande-'+id);toast(`Commande ${id} créée dans l’ERP.`)});
 if(b.id==='e-next')action(b,async()=>{const id=S.erpo,de=S.orders.find(x=>x.id===id).st;delete S.draft['e-d'];S.filt={o:'toutes',f:'toutes'};await envoyer(`erp/commandes/${id}/avancer`,{de});
  const o=S.orders.find(x=>x.id===id),f=S.invoices.find(x=>x.oid===id);
  if(f)montrer('f'+f.id,`Facture ${f.id} disponible pour le client.`,'factures');else montrer('o'+id,`Commande ${id} : ${etat(o).toLowerCase()}.`,'commandes')});
 if(b.id==='reset')action(b,async()=>{await envoyer('erp/zero');S.vus={};S.lus=[];S.draft={};S.erpo=24117;aller();panel();toast('La démo est revenue à son point de départ.')});
});
document.addEventListener('submit',e=>{e.preventDefault();const f=e.target,b=e.submitter||f.querySelector('button');
 if(f.id==='fc'||f.id==='fq'){const c=f.id==='fc',g=k=>$((c?'cc-':'cq-')+k).value.trim();
  const v=c?{ref:g('ref'),qty:+g('qty'),due:g('wish'),po:g('po')}:{title:g('title'),qty:+g('qty'),mat:g('mat'),wish:g('wish'),docs:[...$('cq-file').files].map(x=>x.name)};
  action(b,async()=>{const id=await envoyer(c?'commandes':'chiffrages',v);Object.keys(S.draft).forEach(k=>k.startsWith(c?'cc-':'cq-')&&delete S.draft[k]);if(c)S.erpo=id;
   panel();go(c?'commande-'+id:'chiffrages');toast(c?`Commande ${id} créée dans l’ERP.`:`Demande ${id} envoyée à l’atelier.`)})}
 if(f.id==='fd')action(b,async()=>{const id=S.erpo,due=$('e-d').value;await envoyer(`erp/commandes/${id}/date`,{due});delete S.draft['e-d'];montrer('o'+id,`Commande ${id} : livraison prévue le ${fc(due)}.`,'commandes')});
 if(f.dataset.price)action(b,async()=>{const id=f.dataset.price;await envoyer(`erp/chiffrages/${id}/prix`,{prix:+$('p-'+id).value});delete S.draft['p-'+id];montrer('q'+id,`Prix de la demande ${id} envoyé au client.`,'chiffrages')});
 if(f.id==='fn')action(b,async()=>{await envoyer('erp/noms',{co:$('n-co').value,cl:$('n-cl').value,erp:$('n-erp').value});vue();panel();toast('Noms appliqués.')});
});
document.addEventListener('input',e=>{const i=e.target.id;if(/^(cc|cq|p)-|^q$|^e-d$/.test(i)&&e.target.type!=='file'){S.draft[i]=e.target.value;save()}if(i==='q')$('list').innerHTML=liste();total()});
document.addEventListener('change',e=>{const t=e.target;if(t.id==='fo'){S.filt.o=t.value;$('list').innerHTML=liste();save()}if(t.id==='ff'){S.filt.f=t.value;vue();$('ff').focus()}if(t.id==='e-o'){S.erpo=+t.value;delete S.draft['e-d'];panel();$('e-o').focus()}if(t.id==='file')deposer(t.files,t.dataset.oid)});
for(const n of['dragover','dragleave','drop'])document.addEventListener(n,e=>{const z=e.target.closest?.('#drop');if(n!=='dragleave')e.preventDefault();$('drop')?.classList.toggle('on',!!z&&n==='dragover');if(z&&n==='drop')deposer(e.dataTransfer.files,$('file').dataset.oid)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!wide()&&S.open&&!$('dlg').open){S.open=false;panel();$('toggle').focus()}});

for(const n of['pointerdown','keydown'])document.addEventListener(n,()=>{actif=Date.now()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){actif=Date.now();suivre()}});

/* ---------- Démarrage ---------- */
async function demarrer(){try{recevoir(await appel('etat'))}catch(e){$('main').innerHTML=`<h1 tabindex="-1">Connexion impossible</h1><p>${esc(e.message)}</p>`;return setTimeout(demarrer,4000)}
 addEventListener('hashchange',aller);let w=wide();addEventListener('resize',()=>{if(w!==wide()){w=wide();S.open=null;panel()}});
 aller();panel();suivre()}
demarrer();
}
