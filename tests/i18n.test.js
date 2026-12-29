// Interface et serveur bilingues : aucun texte oublié dans les dictionnaires, langue choisie par chaque membre.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-test-'));
Object.assign(process.env, { DATA_DIR: tmp, ADMIN_PASSWORD: 'AdminTest123', ADMIN_EMAIL: 'admin@i18n.test', MAIL_TRANSPORT: 'memory', APP_URL: 'https://vote.test' });
// Variante sans document exigé de chaque membre (organisation.json : « document_membre ») ; la configuration réelle de
// l'organisme est vérifiée par tests/inscription.test.js
require('./organisation-variante')({ document_membre: false });

const ROOT = path.join(__dirname, '..');
const LIT = String.raw`'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"`;
const unq = (m) => (m[1] ?? m[2]).replace(/\\(.)/g, (x, c) => (c === 'n' ? '\n' : c));

/** Textes passés à une fonction de traduction (y compris les deux branches d'un « a ? 'x' : 'y' »). */
function keysIn(files, callee) {
  const keys = new Set();
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(new RegExp(`${callee}\\(\\s*(?:${LIT})`, 'g'))) keys.add(unq(m));
    for (const m of src.matchAll(new RegExp(`${callee}\\([\\s\\S]{0,80}?\\?\\s*(?:${LIT})\\s*:\\s*(?:${LIT})`, 'g'))) {
      keys.add((m[1] ?? m[2]).replace(/\\(.)/g, (x, c) => (c === 'n' ? '\n' : c)));
      keys.add((m[3] ?? m[4]).replace(/\\(.)/g, (x, c) => (c === 'n' ? '\n' : c)));
    }
  }
  return keys;
}

function jsFiles(dir, skip = []) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (skip.includes(e.name)) return [];
    return e.isDirectory() ? jsFiles(p, skip) : e.name.endsWith('.js') ? [p] : [];
  });
}

test("chaque texte de l'interface a sa traduction anglaise", async () => {
  const { default: en } = await import(require('node:url').pathToFileURL(path.join(ROOT, 'public/assets/js/locales/en.js')));
  const keys = keysIn(jsFiles(path.join(ROOT, 'public/assets/js'), ['locales', 'i18n.js']), String.raw`\bt`);
  assert.ok(keys.size > 250, `${keys.size} textes trouvés`);
  const missing = [...keys].filter((k) => !(k in en));
  assert.deepEqual(missing, []);
});

test('chaque texte du serveur a sa traduction anglaise', () => {
  const en = require('../src/i18n/en');
  const files = jsFiles(path.join(ROOT, 'src'), ['i18n']);
  const keys = new Set([
    ...keysIn(files, String.raw`\bt\(\s*\w+,`).values(),
    ...keysIn(files, String.raw`\b[TA]`),
  ]);
  // t(lang, 'x'), new HttpError(400, 'x') et msg('x') (limites de tentatives) : le premier argument n'est pas le texte
  const calls = [String.raw`\bt\(\s*[\w.]+,`, String.raw`\bHttpError\(\s*\d+,`, String.raw`\bmsg\(`];
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const call of calls) for (const m of src.matchAll(new RegExp(String.raw`${call}\s*(?:${LIT})`, 'g'))) keys.add(unq(m));
  }
  assert.ok([...keys].some((k) => k.startsWith('Mot de passe trop facile')), 'messages d’erreur du serveur contrôlés aussi');
  const missing = [...keys].filter((k) => !(k in en));
  assert.deepEqual(missing, []);
});

test('les messages composés sont traduits, parties variables comprises', () => {
  const { translate } = require('../src/i18n');
  assert.equal(translate('en', 'Téléphone principal : numéro guinéen invalide (9 chiffres, ex. 621 00 00 00).'),
    'Main phone: invalid Guinean number (9 digits, e.g. 621 00 00 00).');
  assert.equal(translate('en', 'Établissement (université ou lieu de stage) : champ obligatoire.'),
    'Institution (university or internship host): required field.');
  assert.equal(translate('en', 'Commissaires : 2 choix au maximum.'), 'Commissaires: at most 2 choices.');
  // Intitulé prévu dans organisation.json en plusieurs langues : traduit lui aussi
  assert.equal(translate('en', 'Trésorier : 2 choix au maximum.'), 'Treasurer: at most 2 choices.');
  assert.equal(translate('en', 'Texte inconnu'), 'Texte inconnu');
  assert.equal(translate('fr', 'Bulletin invalide.'), 'Bulletin invalide.');
});

// ---------- Par l'API ----------

let base;
let server;
before(async () => {
  require('../src/database/seed').ensureAdmin();
  server = require('../src/app').createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function client() {
  let cookie = '';
  return async (method, url, json, headers = {}) => {
    const res = await fetch(base + url, {
      method, headers: { cookie, 'Content-Type': 'application/json', ...headers },
      body: json ? JSON.stringify(json) : method === 'GET' ? undefined : '{}',
    });
    const c = res.headers.get('set-cookie');
    if (c) cookie = c.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}

test("les erreurs suivent la langue de l'interface, puis celle du navigateur", async () => {
  const anon = client();
  const bad = { email: 'nobody@test.org', password: 'nope' };
  assert.equal((await anon('POST', '/api/auth/login', bad, { 'X-Lang': 'en' })).body.error, 'Incorrect email or password.');
  assert.equal((await anon('POST', '/api/auth/login', bad, { 'Accept-Language': 'en-GB,en;q=0.9' })).body.error, 'Incorrect email or password.');
  assert.equal((await anon('POST', '/api/auth/login', bad, { 'X-Lang': 'fr' })).body.error, 'E-mail ou mot de passe incorrect.');
  assert.equal((await anon('POST', '/api/auth/login', bad, { 'X-Lang': 'zz', 'Accept-Language': 'de' })).body.error, 'E-mail ou mot de passe incorrect.');
});

test('le membre choisit sa langue ; ses e-mails suivent, bilingues tant qu’il n’a pas choisi', async () => {
  const admin = client();
  await admin('POST', '/api/auth/login', { email: 'admin@i18n.test', password: 'AdminTest123' });
  const { outbox } = require('../src/services/mail.service');
  const created = await admin('POST', '/api/admin/members', {
    full_name: 'Sarah Lang', email: 'sarah@test.org', university: 'Peking University', phone_code: '+224', phone: '621000099',
  }, { 'X-Lang': 'en' });
  assert.equal(created.status, 201);
  assert.match(outbox.at(-1).text, /Bonjour Sarah,[\s\S]*Hello Sarah,/); // langue inconnue : les deux
  assert.equal(outbox.at(-1).subject, 'Active ton compte de vote AESGB / Activate your AESGB voting account');

  const sarah = client();
  const token = outbox.at(-1).text.match(/#\/lien\/([A-Za-z0-9_-]+)/)[1];
  assert.equal((await sarah('POST', '/api/auth/link/use', { token, password: 'x' }, { 'X-Lang': 'en' })).body.error, 'The password must be at least 8 characters long.');
  await sarah('POST', '/api/auth/link/use', { token, password: 'sarahMdp2027' });
  assert.equal((await sarah('POST', '/api/auth/language', { lang: 'xx' })).status, 400);
  const res = await sarah('POST', '/api/auth/language', { lang: 'en' });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.lang, 'en');
  // Sans en-tête : la langue enregistrée du membre
  assert.equal((await sarah('POST', '/api/auth/password', { current: 'x', next: 'y' })).body.error, 'Current password is incorrect.');

  await sarah('POST', '/api/auth/logout');
  await client()('POST', '/api/auth/forgot', { email: 'sarah@test.org' });
  for (let n = 0; n < 100 && !/^Hello Sarah,/.test(outbox.at(-1).text); n++) await new Promise((r) => setTimeout(r, 10));
  assert.match(outbox.at(-1).text, /^Hello Sarah,/);
  assert.doesNotMatch(outbox.at(-1).text, /Bonjour/);
});

test('le journal du bureau se lit dans la langue de chaque lecteur, sans modifier ce qui est enregistré', async () => {
  const admin = client();
  await admin('POST', '/api/auth/login', { email: 'admin@i18n.test', password: 'AdminTest123' });
  const created = await admin('POST', '/api/admin/members', {
    full_name: 'Ibrahima Journal', email: 'journal@test.org', university: 'Tsinghua University', phone_code: '+224', phone: '621000098',
  });
  const id = created.body.user.id;
  await admin('POST', `/api/admin/users/${id}`, { ...created.body.user, phone_code: '+224', phone: '621000098', city: 'Shanghai' });
  const read = async (lang) => (await admin('GET', '/api/admin/audit?limit=5', undefined, { 'X-Lang': lang })).body.entries;
  const [frUpdate, frCreate] = await read('fr');
  const [enUpdate, enCreate] = await read('en');
  assert.equal(frCreate.details, 'Compte créé : Ibrahima Journal (journal@test.org)');
  assert.equal(enCreate.details, 'Account created: Ibrahima Journal (journal@test.org)');
  assert.match(frUpdate.details, /^Fiche modifiée : Ibrahima Journal .* — ville : « Beijing » → « Shanghai »$/);
  assert.match(enUpdate.details, /^Record updated: Ibrahima Journal .* — city: “Beijing” → “Shanghai”$/);
  assert.equal(enUpdate.id, frUpdate.id); // même entrée, seule la lecture change
  // Ancienne entrée (texte seul, avant la migration 010) : traduite elle aussi
  const { db } = require('../src/database/connection');
  db.prepare("INSERT INTO audit_log (actor_name, action, details) VALUES ('Système', 'test.old', 'Scrutin supprimé : « Ancien »')").run();
  const [old] = await read('en');
  assert.equal(old.details, 'Election deleted: “Ancien”');
  assert.equal(old.actor_name, 'System');
});

test('organisation.json peut écrire ses textes dans chaque langue', async () => {
  const res = await fetch(`${base}/api/organisation`);
  const { organisation } = await res.json();
  assert.deepEqual(organisation.langues, ['fr', 'en']);
  assert.equal(organisation.instance.en, 'executive board');
});
