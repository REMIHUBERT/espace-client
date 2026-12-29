// Réunit les fichiers de src/ en un seul worker.js : node assembler.mjs
import { readFileSync as lire, writeFileSync } from 'node:fs';
const { version } = JSON.parse(lire(new URL('package.json', import.meta.url), 'utf8'));
const f = n => lire(new URL('src/' + n, import.meta.url), 'utf8');
writeFileSync(new URL('worker.js', import.meta.url), `// Fichier assemblé : modifier src/, jamais ce fichier.
${f('erp-fictif.js')}
${f('serveur.js')}
/* ---------- Pages ---------- */
const APP_HTML = ${JSON.stringify(f('app.html').replace('{{VERSION}}', version))};
const APP_CSS = ${JSON.stringify(f('app.css'))};
const APP_JS = ${JSON.stringify(f('app.js'))};
`);
