// Tests de l'API (lancer avec : npm test)
// Utilise une base temporaire, jamais la base réelle.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aesgb-test-'));
process.env.DATA_DIR = tmp;
process.env.ADMIN_EMAIL = 'admin@test.org';
process.env.ADMIN_PASSWORD = 'AdminTest123';
process.env.MAIL_TRANSPORT = 'memory'; // aucun e-mail réellement envoyé
process.env.APP_URL = 'https://vote.test';
// Variante sans document exigé de chaque membre (organisation.json : « document_membre ») ; la configuration réelle de
// l'organisme est vérifiée par tests/inscription.test.js
require('./organisation-variante')({ document_membre: false });

const { ensureAdmin } = require('../src/database/seed');
const { createApp } = require('../src/app');
const { db } = require('../src/database/connection');
const { normalizePhone } = require('../src/utils/phone');
const ExcelJS = require('exceljs');
const { outbox } = require('../src/services/mail.service');

let server, base;

// Un vrai PDF d'une page, et un faux
const PDF = Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
xref
0 4
0000000000 65535 f 
0000000009 00000 n 
0000000052 00000 n 
0000000101 00000 n 
trailer<</Size 4/Root 1 0 R>>
startxref
164
%%EOF`);
const FAKE_PDF = Buffer.from('ceci est un simple texte renommé en .pdf');

// Chaque décision du bureau réussie doit laisser au moins une ligne au journal : vérifié sur TOUTES les requêtes de ce fichier
const journalSize = () => require('../src/database/connection').db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n;
const journaled = new Set();
function checkJournal(method, url, status, before) {
  if (method === 'GET' || !url.startsWith('/api/admin/') || status >= 300) return;
  assert.ok(journalSize() > before, `${method} ${url} : décision réussie, mais rien au journal`);
  journaled.add(`${method} ${url.slice('/api/admin'.length).replace(/\/\d+/g, '/:id')}`);
}

/** Petit client HTTP qui conserve son cookie de session (un « navigateur » par utilisateur). */
function client() {
  let cookie = '';
  const send = async (method, url, { json, form, extra } = {}) => {
    const headers = { cookie, ...extra };
    let body;
    if (form) body = form;
    else { headers['Content-Type'] = 'application/json'; body = json ? JSON.stringify(json) : method === 'GET' ? undefined : '{}'; }
    const before = journalSize();
    const res = await fetch(base + url, { method, headers, body });
    checkJournal(method, url, res.status, before);
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, type, csp: res.headers.get('content-security-policy'), body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
  const call = (method, url, json, extra) => send(method, url, { json, extra });
  call.form = (method, url, form) => send(method, url, { form });
  return call;
}

// Valeurs par défaut d'un membre créé par le bureau
const MEMBER = { full_name: 'Étudiant Test', member_type: 'student', university: 'Peking University · 北京大学',
                 phone_code: '+224', phone: '621 00 00 00', member_since: '2020-09-01' };

/** Clôture anticipée : demandée par un administrateur, confirmée par un autre. */
async function closeVote(id) {
  await secondAdmin(); // il faut un second administrateur actif pour pouvoir demander
  assert.equal((await admin('POST', `/api/admin/elections/${id}/close`, { reason: 'Test' })).status, 202);
  await confirmLast();
}
async function confirmLast() {
  const second = await secondAdmin();
  const { approvals } = (await second('GET', '/api/admin/approvals')).body;
  const res = await second('POST', `/api/admin/approvals/${approvals.at(-1).id}/confirm`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
}
let second = null;
async function secondAdmin() {
  if (second) return second;
  require('../src/services/user.service').create({ full_name: 'Second Admin', email: 'second@admin.test', university: '-', city: '-',
    password: 'SecondAdmin123', mustChangePassword: false, role: 'admin' });
  const browser = client();
  assert.equal((await browser('POST', '/api/auth/login', { email: 'second@admin.test', password: 'SecondAdmin123' })).status, 200);
  return (second = browser);
}

/** Jeton du dernier lien (activation ou réinitialisation) envoyé à cette adresse. */
function lastLink(email) {
  const mail = outbox.filter((m) => m.to === email).at(-1);
  return mail?.text.match(/\/#\/lien\/([A-Za-z0-9_-]+)/)?.[1];
}

/** Les e-mails de « mot de passe oublié » partent juste après la réponse : on attend leur arrivée. */
async function waitMail(email, count) {
  for (let i = 0; i < 100 && outbox.filter((m) => m.to === email).length < count; i++) await new Promise((r) => setTimeout(r, 10));
  return outbox.filter((m) => m.to === email).at(-1);
}

/**
 * Le bureau crée le compte, puis le membre ouvre le lien reçu par e-mail et choisit « tortue-verte-1 »
 * (comme à une vraie activation). Le navigateur est alors connecté. Sauf demande contraire, il envoie aussi
 * le document officiel exigé des candidats.
 */
async function newMember(fields, browser = client(), withDocument = true) {
  const res = await admin('POST', '/api/admin/members', { ...MEMBER, ...fields });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const activated = await browser('POST', '/api/auth/link/use', { token: lastLink(res.body.user.email), password: 'tortue-verte-1' });
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  if (withDocument) assert.equal((await sendDocument(browser)).status, 200);
  return { user: activated.body.user, password: 'tortue-verte-1' };
}

/** Envoi du document officiel depuis « Mon compte ». */
function sendDocument(browser, content = PDF, fields = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (content) form.append('proof', new Blob([content]), 'admission.pdf');
  return browser.form('POST', '/api/auth/proof', form);
}

const admin = client();
const mamadou = client();   // compte créé par le bureau (formulaire)
const kadiatou = client();
const ids = {};

/** Fait avancer un scrutin dans le temps (les phases dépendent des dates). */
function setPhase(electionId, phase) {
  const h = (n) => new Date(Date.now() + n * 3600e3).toISOString();
  const dates = {
    candidacy: [h(1), h(2), h(48)],
    upcoming: [h(-1), h(1), h(48)],
    open: [h(-2), h(-1), h(48)],
  }[phase];
  db.prepare('UPDATE elections SET candidacy_ends_at = ?, starts_at = ?, ends_at = ? WHERE id = ?').run(...dates, electionId);
  // Les membres validés jusqu'ici l'ont été « avant l'ouverture » : ils figurent sur la liste des votants
  if (phase === 'open') db.prepare("UPDATE users SET approved_at = ? WHERE status = 'approved'").run(h(-3));
}

before(async () => {
  ensureAdmin();
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await admin('POST', '/api/auth/login', { email: 'admin@test.org', password: 'AdminTest123' });
});

after(async () => {
  await new Promise((r) => server.close(r));
  db.close(); // sous Windows, un fichier ouvert ne peut pas être supprimé
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ---------- Authentification ----------

test("refuse l'accès aux scrutins sans connexion", async () => {
  assert.equal((await client()('GET', '/api/elections')).status, 401);
});

test('refuse un mauvais mot de passe', async () => {
  const res = await client()('POST', '/api/auth/login', { email: 'admin@test.org', password: 'faux' });
  assert.equal(res.status, 401);
});

// ---------- Création des comptes par le bureau (formulaire) ----------

test("seul le bureau crée des comptes validés ; une inscription en ligne attend sa confirmation, et le bureau peut la supprimer", async () => {
  assert.equal((await client()('POST', '/api/admin/members', { full_name: 'X' })).status, 403);
  assert.equal((await client()('POST', '/api/auth/register', { ...MEMBER, full_name: 'Inconnu Pressé', email: 'presse@test.org', consent: 'on' })).status, 200);
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get('presse@test.org');
  assert.equal(user.status, 'pending');
  assert.equal(user.proof_file, null); // le document ne vient qu'après la confirmation de l'adresse
  assert.equal((await admin('POST', `/api/admin/users/${user.id}/status`, { status: 'approved' })).status, 409); // adresse pas confirmée
  assert.equal((await admin('DELETE', `/api/admin/users/${user.id}/registration`)).status, 200);
  assert.equal(db.prepare('SELECT 1 FROM users WHERE email = ?').get('presse@test.org'), undefined);
  const adminId = db.prepare('SELECT id FROM users WHERE email = ?').get('admin@test.org').id;
  assert.equal((await admin('DELETE', `/api/admin/users/${adminId}/registration`)).status, 409); // seulement une inscription non confirmée
});

test("le bureau crée un compte : validé, sans aucun mot de passe, et le lien d'activation part par e-mail", async () => {
  const res = await admin('POST', '/api/admin/members',
    { ...MEMBER, full_name: 'Mamadou Diallo', email: 'Mamadou@test.org', student_id: 'WHU2024001' });
  assert.equal(res.status, 201);
  assert.equal(res.body.user.status, 'approved');
  assert.equal(res.body.user.email, 'mamadou@test.org');
  assert.equal(res.body.user.city, 'Beijing'); // ville par défaut
  assert.equal(res.body.user.must_change_password, true); // pas encore activé
  ids.mamadou = res.body.user.id;
  // E-mail parti : le bureau ne voit ni lien ni mot de passe
  assert.equal(res.body.email_sent, true);
  for (const k of ['temporary_password', 'activation_link', 'message', 'whatsapp_url']) assert.equal(res.body[k], undefined, k);
  const mail = outbox.at(-1);
  assert.equal(mail.to, 'mamadou@test.org');
  assert.match(mail.text, /https:\/\/vote\.test\/#\/lien\/[A-Za-z0-9_-]{43}/);
  // Le lien n'est conservé que sous forme d'empreinte
  const token = lastLink('mamadou@test.org');
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM account_links').all()).includes(token));
  assert.equal((await admin('POST', '/api/admin/members', { ...MEMBER, email: 'mamadou@test.org' })).status, 409);
});

test("compte non activé : aucun mot de passe n'ouvre le compte ; le lien l'active et ne sert qu'une fois", async () => {
  const user = db.prepare("SELECT password_hash FROM users WHERE email = 'mamadou@test.org'").get();
  assert.ok(!user.password_hash.startsWith('$2')); // aucun mot de passe enregistré
  for (const password of ['', user.password_hash, '!non-active']) {
    assert.equal((await client()('POST', '/api/auth/login', { email: 'mamadou@test.org', password })).status, 401);
  }
  const token = lastLink('mamadou@test.org');
  const info = await client()('POST', '/api/auth/link', { token });
  assert.deepEqual(info.body, { purpose: 'activation', email: 'mamadou@test.org' });
  assert.equal((await mamadou('POST', '/api/auth/link/use', { token, password: 'court' })).status, 400);
  assert.equal((await mamadou('POST', '/api/auth/link/use', { token, password: 'x'.repeat(73) })).status, 400);

  const activated = await mamadou('POST', '/api/auth/link/use', { token, password: 'tortue-verte-1' });
  assert.equal(activated.status, 200);
  assert.equal(activated.body.purpose, 'activation');
  assert.equal(activated.body.user.must_change_password, false);
  assert.equal((await mamadou('GET', '/api/elections')).status, 200); // connecté
  // Usage unique
  const again = await client()('POST', '/api/auth/link/use', { token, password: 'piratage2027' });
  assert.equal(again.status, 400);
  assert.match(again.body.error, /plus valable/);
  assert.equal((await client()('POST', '/api/auth/link', { token })).status, 400);
  assert.equal((await client()('POST', '/api/auth/link', { token: 'n-importe-quoi-de-assez-long' })).status, 400);
  assert.equal((await client()('POST', '/api/auth/login', { email: 'mamadou@test.org', password: 'tortue-verte-1' })).status, 200);
});

test('deux membres activent chacun leur compte avec leur propre lien', async () => {
  const k = await newMember({ full_name: 'Kadiatou Condé', email: 'kadiatou@test.org' }, kadiatou);
  ids.kadiatou = k.user.id;
  const o = await newMember({ member_type: 'Stagiaire', full_name: 'Ousmane Bah', email: 'ousmane@test.org',
                              university: 'Hôpital de Beijing' });
  assert.equal(o.user.member_type, 'trainee');
  assert.notEqual(lastLink('kadiatou@test.org'), lastLink('ousmane@test.org'));
});

test('refuse un profil inconnu, un e-mail invalide ou un téléphone manquant, avec un message clair', async () => {
  const cases = [
    [{ member_type: 'touriste', email: 'p@test.org' }, /Profil invalide/],
    [{ email: 'pas-un-email' }, /e-mail invalide/i],
    [{ email: 'sanstel@test.org', phone: '' }, /téléphone principal/i],
    [{ email: 'maltel@test.org', phone_code: '+86', phone: '12345' }, /chinois invalide/],
    [{ email: 'wechat@test.org', wechat: 'avec des espaces' }, /WeChat/],
    [{ email: 'univ@test.org', university: '' }, /établissement/i],
  ];
  for (const [fields, message] of cases) {
    const res = await admin('POST', '/api/admin/members', { ...MEMBER, ...fields });
    assert.equal(res.status, 400, JSON.stringify(fields));
    assert.match(res.body.error, message);
  }
});

// ---------- Téléphones ----------

test("accepte comme numéro principal tout numéro valide, quel que soit le pays", async () => {
  const cases = [
    [{ phone_code: '+224', phone: '+33 6 12 34 56 78' }, '+33612345678'],   // indicatif tapé : prioritaire
    [{ phone_code: 'other', phone: '0033 6 12 34 56 78' }, '+33612345678'], // préfixe 00
    [{ phone_code: 'other', phone: '+1 (415) 555-2671' }, '+14155552671'],
    [{ phone_code: '+86', phone: '010 1234 5678' }, '+86 1012345678'],      // fixe chinois (Pékin)
    [{ phone_code: '+86', phone: '0755-1234-5678' }, '+86 75512345678'],    // fixe chinois (Shenzhen)
    [{ phone_code: '+86', phone: '+224 621 00 00 00' }, '+224 621000000'],  // numéro guinéen, Chine choisi
  ];
  for (const [{ phone_code, phone }, expected] of cases) {
    assert.equal(normalizePhone(phone_code, phone, 'Téléphone principal'), expected, phone);
  }
});

test('refuse un numéro principal sans indicatif pour « Autre pays » ou avec des lettres', () => {
  assert.throws(() => normalizePhone('other', '06 12 34 56 78', 'Téléphone principal'), /indicatif/);
  assert.throws(() => normalizePhone('+224', '62a 00 00 00', 'Téléphone principal'), /chiffres/);
  assert.throws(() => normalizePhone('other', '+12', 'Téléphone principal'), /international invalide/);
});

test('enregistre deux téléphones, un WeChat et un établissement en chinois sans les altérer', async () => {
  const { user } = await newMember({ email: 'complet@test.org', phone: '621-00-00-00', phone2_code: '+86',
    phone2: '138 0013 8000', wechat: 'kadi_conde-2026', university: 'Peking University · 北京大学', city: '北京' });
  assert.equal(user.phone, '+224 621000000');
  assert.equal(user.phone2, '+86 13800138000');
  assert.equal(user.wechat, 'kadi_conde-2026');
  assert.equal(user.university, 'Peking University · 北京大学');
  assert.equal(user.city, '北京');
});

test('la liste des universités suggérées est complète et sans doublon', () => {
  const file = require('../src/config/organisation').organisation.etablissements_suggeres;
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'data', file), 'utf8'));
  assert.ok(list.length >= 100);
  const names = new Set();
  for (const { nom, autre_nom: zh, ville } of list) {
    assert.match(nom, /^[A-Za-z][A-Za-z '&().-]+$/, `nom anglais : ${nom}`);
    assert.match(zh, /^[一-鿿（）]+$/, `nom chinois : ${zh}`);
    assert.ok(ville, `ville manquante : ${nom}`);
    assert.ok(!names.has(nom) && !names.has(zh), `doublon : ${nom}`);
    names.add(nom).add(zh);
  }
});

// ---------- Import du fichier Excel ----------

/** Télécharge le modèle, le remplit comme le ferait le bureau, et renvoie le fichier. */
async function filledTemplate(rows) {
  const template = await admin('GET', '/api/admin/members/template');
  assert.equal(template.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(template.body);
  const sheet = wb.getWorksheet('Membres');
  // Colonne D (« Précisez si Autre ») : le profil s'écrit « Autre » ou ['Autre', 'chercheur'] dans les tests
  rows.forEach(([name, email, type, ...rest], i) => { sheet.getRow(i + 2).values = [name, email, ...(Array.isArray(type) ? type : [type, '']), ...rest]; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function importForm(buffer) {
  const form = new FormData();
  form.append('file', new Blob([buffer]), 'membres.xlsx');
  return form;
}

test('le modèle Excel contient les colonnes attendues et un mode d\'emploi', async () => {
  const res = await admin('GET', '/api/admin/members/template');
  assert.match(res.type, /spreadsheetml/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.body);
  const headers = wb.getWorksheet('Membres').getRow(1).values.filter(Boolean);
  assert.deepEqual(headers.slice(0, 4), ['Nom complet *', 'E-mail *', 'Profil (Étudiant / Stagiaire / Autre) *', 'Précisez (obligatoire si « Autre »)']);
  // « Autre » sans précision : Excel bloque la suite de la ligne
  assert.equal(wb.getWorksheet('Membres').getCell('E3').dataValidation.formulae[0], 'NOT(AND(OR(TRIM($C3)="Autre"),LEN(TRIM($D3))=0))');
  assert.equal(wb.getWorksheet('Membres').conditionalFormattings[0].ref, 'D2:D500');
  for (const col of [7, 8, 9, 10, 11]) assert.equal(wb.getWorksheet('Membres').getColumn(col).numFmt, '@', headers[col - 1]); // téléphones… en texte
  assert.ok(wb.worksheets.length === 2);
  assert.equal((await mamadou('GET', '/api/admin/members/template')).status, 403);
});

test("un fichier avec des erreurs n'importe rien et indique chaque ligne à corriger", async () => {
  const file = await filledTemplate([
    ['Fanta Camara', 'fanta@test.org', 'Étudiant', 'Tsinghua University · 清华大学', '', '+224 622 11 22 33'],
    ['Sans Email', '', 'Étudiant', 'Peking University', '', '621000000'],
    ['Alpha Sow', 'fanta@test.org', 'Stagiaire', 'Hôpital', '', '13912345678'],
  ]);
  const res = await admin.form('POST', '/api/admin/members/import', importForm(file));
  assert.equal(res.status, 422);
  assert.deepEqual(res.body.errors.map((e) => e.line), [3, 4]);
  assert.match(res.body.errors[0].message, /e-mail/i);
  assert.match(res.body.errors[1].message, /ligne 2/);
  assert.equal((await client()('POST', '/api/auth/login', { email: 'fanta@test.org', password: 'x' })).status, 401);
});

test('un fichier correct crée les comptes validés et envoie à chacun son lien d’activation', async () => {
  const file = await filledTemplate([
    ['Fanta Camara', { text: 'Fanta@test.org', hyperlink: 'mailto:fanta@test.org' }, 'Étudiant', 'Tsinghua University · 清华大学', '', '+224 622 11 22 33', '', 'fanta_c', '2023012345', new Date(Date.UTC(2023, 8, 1))],
    ['Alpha Sow', 'alpha@test.org', 'stagiaire', 'Hôpital de Beijing', 'Beijing', 13912345678, '', '', '', '01/09/2021'], // numéro saisi comme nombre
    ['Mamadou Diallo', 'mamadou@test.org', 'Étudiant', 'Wuhan University', '', '621000000'],    // déjà inscrit
  ]);
  const res = await admin.form('POST', '/api/admin/members/import', importForm(file));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.deepEqual(res.body.created.map((c) => c.email), ['fanta@test.org', 'alpha@test.org']);
  assert.deepEqual(res.body.skipped.map((s) => s.email), ['mamadou@test.org']);

  // Tous les e-mails sont partis : aucun fichier de liens, le bureau ne voit aucun lien
  assert.equal(res.body.emails_sent, 2);
  assert.equal(res.body.links_file, null);
  assert.ok(outbox.some((m) => m.to === 'alpha@test.org'));

  const fantaClient = client();
  const login = await fantaClient('POST', '/api/auth/link/use', { token: lastLink('fanta@test.org'), password: 'fantaMdp2027' });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.status, 'approved');
  assert.equal(login.body.user.phone, '+224 622112233');
  assert.equal(login.body.user.student_id, '2023012345');
  assert.equal(login.body.user.member_since, '2023-09-01'); // cellule au format date d'Excel
  const alpha = (await admin('GET', '/api/admin/users')).body.users.find((u) => u.email === 'alpha@test.org');
  assert.equal(alpha.member_type, 'trainee');
  assert.equal(alpha.phone, '+86 13912345678');
});

test("e-mail impossible : le fichier contient le lien d'activation à transmettre soi-même", async () => {
  const real = require('../src/services/mail.service').getTransporter();
  const send = real.sendMail;
  real.sendMail = async () => { throw new Error('serveur indisponible'); };
  try {
    const file = await filledTemplate([['Binta Failed', 'binta@test.org', 'Étudiant', 'Wuhan University', '', '621000077']]);
    const res = await admin.form('POST', '/api/admin/members/import', importForm(file));
    assert.equal(res.status, 201);
    assert.equal(res.body.emails_sent, 0);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(res.body.links_file, 'base64'));
    const row = wb.worksheets[0].getRow(2).values;
    assert.equal(row[2], 'binta@test.org');
    assert.match(row[6], /https:\/\/vote\.test\/#\/lien\/[A-Za-z0-9_-]{43}/);
    assert.match(row[7].hyperlink, /^https:\/\/wa\.me\/224621000077\?text=/);
  } finally {
    real.sendMail = send;
  }
});

test("nouveau lien d'activation pour un membre qui n'a pas activé son compte ; jamais pour un compte activé", async () => {
  const alpha = (await admin('GET', '/api/admin/users')).body.users.find((u) => u.email === 'alpha@test.org');
  const old = lastLink('alpha@test.org');
  const res = await admin('POST', `/api/admin/users/${alpha.id}/activation-link`, {});
  assert.equal(res.status, 200);
  assert.equal(res.body.email_sent, true);
  assert.equal(res.body.activation_link, undefined);
  const fresh = lastLink('alpha@test.org');
  assert.notEqual(fresh, old);
  assert.equal((await client()('POST', '/api/auth/link', { token: old })).status, 400); // l'ancien lien est annulé
  assert.equal((await client()('POST', '/api/auth/link', { token: fresh })).status, 200);
  // Compte déjà activé : le bureau n'a aucun moyen d'agir sur son mot de passe
  const refused = await admin('POST', `/api/admin/users/${ids.mamadou}/activation-link`, {});
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /Mot de passe oublié/);
  assert.equal((await admin('POST', `/api/admin/users/${ids.mamadou}/temporary-password`, {})).status, 404);
  assert.equal((await client()('POST', `/api/admin/users/${alpha.id}/activation-link`, {})).status, 403);
});

test("refuse un fichier qui n'est pas un Excel .xlsx", async () => {
  const res = await admin.form('POST', '/api/admin/members/import', importForm(Buffer.from('nom;email\nA;a@b.c')));
  assert.equal(res.status, 400);
  assert.match(res.body.error, /xlsx/);
});

test('taille des fichiers : 15 Mo pour l’Excel des membres, 5 Mo pour un document, et la même limite partout', async () => {
  const { uploads } = require('../src/config');
  const MB = 1024 * 1024;
  // Vrai classeur de presque 15 Mo (une photo collée dans la feuille) : lu jusqu'au bout, la ligne fautive est trouvée
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await filledTemplate([['Sans Email', '', 'Étudiant', 'Peking University', '', '621000000']]));
  wb.worksheets[0].addImage(wb.addImage({ buffer: crypto.randomBytes(14.9 * MB), extension: 'jpeg' }), 'N2:P10');
  const big = Buffer.from(await wb.xlsx.writeBuffer());
  assert.ok(big.length > 14.9 * MB && big.length <= 15 * MB);
  const read = await admin.form('POST', '/api/admin/members/import', importForm(big));
  assert.equal(read.status, 422, JSON.stringify(read.body));
  assert.deepEqual(read.body.errors.map((e) => e.line), [2]);
  // À l'octet près
  const zeros = (size) => { const b = Buffer.alloc(size); b.write('PK'); return b; };
  const exact = await admin.form('POST', '/api/admin/members/import', importForm(zeros(15 * MB)));
  assert.equal(exact.status, 400);
  assert.match(exact.body.error, /illisible/);
  const over = await admin.form('POST', '/api/admin/members/import', importForm(zeros(15 * MB + 1)));
  assert.equal(over.status, 400);
  assert.match(over.body.error, /dépasse 15 Mo/);
  const form = new FormData();
  form.append('proof', new Blob([Buffer.concat([PDF, Buffer.alloc(5 * MB)])]), 'admission.pdf');
  const proof = await mamadou.form('POST', '/api/auth/proof', form);
  assert.equal(proof.status, 400);
  assert.match(proof.body.error, /dépasse 5 Mo/);
  // L'interface reçoit les limites du serveur (aucune copie dans ses fichiers), et le réglage de nginx conseillé les laisse passer
  const file = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');
  const { limits } = (await client()('GET', '/api/organisation')).body;
  assert.equal(limits.maxExcelMb, uploads.maxExcelSizeMb);
  assert.equal(limits.maxFileMb, uploads.maxFileSizeMb);
  assert.doesNotMatch(file('public', 'assets', 'js', 'utils.js'), /MAX_(FILE|EXCEL)_MB/);
  assert.ok(Number(/client_max_body_size (\d+)m/.exec(file('docs', 'DEPLOIEMENT.md'))[1]) > uploads.maxExcelSizeMb);
});

// ---------- Justificatif (membre suspendu qui renvoie une preuve) ----------

test("seul l'administrateur peut consulter un justificatif", async () => {
  await admin('POST', `/api/admin/users/${ids.kadiatou}/status`, { status: 'rejected' });
  const form = new FormData();
  form.append('proof', new Blob([PDF]), 'admission.pdf');
  assert.equal((await kadiatou.form('POST', '/api/auth/proof', form)).status, 200);
  const fake = new FormData();
  fake.append('proof', new Blob([FAKE_PDF]), 'faux.pdf');
  assert.equal((await kadiatou.form('POST', '/api/auth/proof', fake)).status, 400);

  const asAdmin = await admin('GET', `/api/admin/users/${ids.kadiatou}/proof`);
  assert.equal(asAdmin.status, 200);
  assert.equal(asAdmin.type, 'application/pdf');
  assert.match((await admin('GET', '/api/admin/audit?limit=1')).body.entries[0].details, /^Document officiel consulté : Kadiatou/);
  assert.equal((await kadiatou('GET', `/api/admin/users/${ids.kadiatou}/proof`)).status, 403);
});


// ---------- Candidatures ----------

test("l'administrateur crée un scrutin avec appel à candidatures", async () => {
  const h = (n) => new Date(Date.now() + n * 3600e3).toISOString();
  const res = await admin('POST', '/api/admin/elections', {
    title: 'Président 2027', candidacy_ends_at: h(1), starts_at: h(2), ends_at: h(48),
    positions: [{ title: 'Président', seats: 1 }],
  });
  assert.equal(res.status, 201);
  ids.election = res.body.id;
  const { body } = await admin('GET', `/api/elections/${ids.election}`);
  ids.president = body.election.positions[0].id;
});

test('un membre non validé ne peut pas se porter candidat', async () => {
  await admin('POST', `/api/admin/users/${ids.mamadou}/status`, { status: 'pending' });
  const res = await mamadou('POST', `/api/elections/${ids.election}/candidacy`, { program: 'x'.repeat(40) });
  assert.equal(res.status, 403);
});

test('un membre validé dépose sa candidature, une seule fois', async () => {
  assert.equal((await sendDocument(mamadou)).status, 200); // document officiel, exigé des candidats
  for (const id of [ids.mamadou, ids.kadiatou]) await admin('POST', `/api/admin/users/${id}/status`, { status: 'approved' });

  const program = 'Renforcer la solidarité entre étudiants guinéens de toutes les villes.';
  assert.equal((await mamadou('POST', `/api/elections/${ids.election}/candidacy`, { program })).status, 201);
  assert.equal((await mamadou('POST', `/api/elections/${ids.election}/candidacy`, { program })).status, 409);
  assert.equal((await kadiatou('POST', `/api/elections/${ids.election}/candidacy`, { program })).status, 201);

  const res = await mamadou('GET', `/api/elections/${ids.election}`);
  assert.equal(res.body.election.my_candidacy.status, 'pending');
  assert.equal(res.body.election.candidates.length, 0); // pas encore acceptée => pas publique
});

test('le bureau accepte les candidatures, qui deviennent publiques', async () => {
  const { body } = await admin('GET', `/api/elections/${ids.election}`);
  assert.equal(body.election.candidacies.length, 2);
  for (const c of body.election.candidacies) {
    assert.equal((await admin('POST', `/api/admin/candidates/${c.id}/status`, { status: 'approved' })).status, 200);
  }
  const res = await mamadou('GET', `/api/elections/${ids.election}`);
  assert.equal(res.body.election.candidates.length, 2);
});

test("on ne vote pas pendant l'appel à candidatures", async () => {
  const { body } = await mamadou('GET', `/api/elections/${ids.election}`);
  const res = await mamadou('POST', `/api/elections/${ids.election}/vote`, { choices: { [ids.president]: [body.election.candidates[0].id] } });
  assert.equal(res.status, 400);
});

test("on ne dépose plus de candidature après la date limite", async () => {
  setPhase(ids.election, 'upcoming');
  const outsider = client();
  await newMember({ email: 'tard@test.org' }, outsider);
  const res = await outsider('POST', `/api/elections/${ids.election}/candidacy`, { program: 'x'.repeat(40) });
  assert.equal(res.status, 400);
});

// ---------- Vote ----------

test('un membre validé vote une seule fois', async () => {
  setPhase(ids.election, 'open');
  const { body } = await mamadou('GET', `/api/elections/${ids.election}`);
  ids.kadiatouCandidate = body.election.candidates.find((c) => c.name === 'Kadiatou Condé').id;
  assert.equal((await mamadou('POST', `/api/elections/${ids.election}/vote`, { choices: { [ids.president]: [ids.kadiatouCandidate] } })).status, 200);
  assert.equal((await mamadou('POST', `/api/elections/${ids.election}/vote`, { choices: { [ids.president]: [ids.kadiatouCandidate] } })).status, 409);
});

test('la liste des candidats est figée pendant le vote', async () => {
  const res = await admin('POST', `/api/admin/candidates/${ids.kadiatouCandidate}/status`, { status: 'rejected' });
  assert.equal(res.status, 400);
});

test('les résultats sont cachés aux membres tant que le vote est ouvert', async () => {
  const res = await mamadou('GET', `/api/elections/${ids.election}`);
  assert.equal(res.body.election.has_voted, true);
  assert.equal(res.body.election.results, undefined);
});

test("pendant le vote, même le bureau ne voit aucun résultat partiel, et ne peut pas supprimer le scrutin", async () => {
  const res = await admin('GET', `/api/elections/${ids.election}`);
  assert.equal(res.body.election.phase, 'open');
  assert.equal(res.body.election.results, undefined);
  assert.equal(res.body.election.participants, 1); // la participation reste visible
  const del = await admin('DELETE', `/api/admin/elections/${ids.election}`);
  assert.equal(del.status, 400);
  assert.match(del.body.error, /clôturez/);
});

test("l'ordre des votes n'est conservé nulle part (tables sans rowid)", () => {
  for (const table of ['ballots', 'participations']) {
    const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(table);
    assert.match(sql, /WITHOUT ROWID/i, table);
  }
});

test('après clôture, les résultats sont visibles des membres validés, et exacts', async () => {
  await closeVote(ids.election);
  const res = await mamadou('GET', `/api/elections/${ids.election}`);
  assert.equal(res.body.election.phase, 'closed');
  const president = res.body.election.results.positions[0];
  assert.equal(res.body.election.results.voters, 1);
  assert.equal(president.candidates[0].name, 'Kadiatou Condé');
  assert.equal(president.candidates[0].elected, true);
  assert.equal(president.blank, 0);
});

test('un membre ne voit des autres membres que ce que présente le bulletin ; un visiteur ne voit rien', async () => {
  const me = (await mamadou('GET', '/api/auth/me')).body.user;
  const pages = [];
  const { body: { elections } } = await mamadou('GET', '/api/elections');
  pages.push(elections);
  for (const e of elections) {
    const { body: { election } } = await mamadou('GET', `/api/elections/${e.id}`);
    pages.push(election);
    // Candidats acceptés : ce qu'ils présentent aux votants (nom, programme, établissement, lieu), rien d'autre
    for (const c of election.candidates) assert.deepEqual(Object.keys(c).sort(), ['city', 'country', 'id', 'name', 'position_id', 'program', 'university']);
    for (const p of election.results?.positions || []) for (const c of p.candidates) assert.deepEqual(Object.keys(c).sort(), ['elected', 'id', 'name', 'percent', 'tied', 'votes']);
    assert.equal(election.candidacies, undefined); // liste détaillée des candidatures : bureau seulement
  }
  assert.ok(pages.length > 1);
  const text = JSON.stringify(pages);
  assert.doesNotMatch(text, /"(email|phone2?|wechat|student_id|member_since|proof_file|user_id|status_note)"/);
  // Aucune coordonnée d'un autre membre, où que ce soit
  const others = db.prepare("SELECT email, phone, phone2, wechat, student_id FROM users WHERE id != ?").all(me.id);
  assert.ok(others.length > 3);
  for (const value of others.flatMap(Object.values).filter((v) => v && String(v).length >= 5)) {
    assert.ok(!text.includes(value), `donnée d'un autre compte visible par un membre : ${value}`);
  }
  // Pages du bureau (liste des membres, documents, journal) : refusées au membre ; tout est refusé au visiteur
  const other = db.prepare("SELECT id FROM users WHERE id != ? AND role = 'member' AND proof_file IS NOT NULL").get(me.id)
    || db.prepare("SELECT id FROM users WHERE id != ? AND role = 'member'").get(me.id);
  for (const url of ['/api/admin/users', `/api/admin/users/${other.id}/proof`, '/api/admin/audit', '/api/admin/approvals']) {
    assert.deepEqual([(await mamadou('GET', url)).status, (await client()('GET', url)).status], [403, 403], url);
  }
  for (const url of ['/api/elections', `/api/elections/${ids.election}`, `/api/elections/${ids.election}/proces-verbal.pdf`]) {
    assert.equal((await client()('GET', url)).status, 401, url);
  }
});

test('le bulletin ne contient aucune information sur le votant', () => {
  const columns = db.prepare('PRAGMA table_info(ballots)').all().map((c) => c.name);
  assert.deepEqual(columns.sort(), ['candidate_id', 'election_id', 'id', 'position_id']);
});

// ---------- Scrutin à plusieurs postes, vote blanc, liste des votants arrêtée ----------

test('le bureau choisit les postes du scrutin et leur nombre de sièges', async () => {
  const h = (n) => new Date(Date.now() + n * 3600e3).toISOString();
  const bad = await admin('POST', '/api/admin/elections', { title: 'X', starts_at: h(1), ends_at: h(2),
    positions: [{ title: 'Trésorier', seats: 1 }, { title: 'trésorier', seats: 1 }] });
  assert.equal(bad.status, 400);
  assert.equal((await admin('POST', '/api/admin/elections', { title: 'X', starts_at: h(1), ends_at: h(2),
    positions: [{ title: 'Conseillers', seats: 0 }] })).status, 400);

  const res = await admin('POST', '/api/admin/elections', {
    title: 'Bureau exécutif 2027', candidacy_ends_at: h(1), starts_at: h(2), ends_at: h(48),
    positions: [{ title: 'Secrétaire général', seats: 1 }, { title: 'Commissaires aux comptes', seats: 2 }],
  });
  assert.equal(res.status, 201);
  ids.bureau = res.body.id;
  const { body } = await admin('GET', `/api/elections/${ids.bureau}`);
  assert.deepEqual(body.election.positions.map((p) => [p.title, p.seats]), [['Secrétaire général', 1], ['Commissaires aux comptes', 2]]);
  [ids.sg, ids.cac] = body.election.positions.map((p) => p.id);
});

test('avec plusieurs postes, le candidat choisit son poste (une candidature par scrutin)', async () => {
  const program = 'Une gestion transparente des comptes de l’association, publiée chaque trimestre.';
  const res = await mamadou('POST', `/api/elections/${ids.bureau}/candidacy`, { program });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /poste/);
  assert.equal((await mamadou('POST', `/api/elections/${ids.bureau}/candidacy`, { program, position_id: ids.cac })).status, 201);
  const mine = (await mamadou('GET', `/api/elections/${ids.bureau}`)).body.election.my_candidacy;
  assert.equal(mine.position_title, 'Commissaires aux comptes');

  // Le bureau inscrit les autres candidats directement, sur le poste voulu
  const members = (await admin('GET', '/api/admin/users?status=approved')).body.users.filter((u) => u.role === 'member');
  const byEmail = (e) => members.find((m) => m.email === e).id;
  // Membres importés par Excel : on suppose leur document officiel déjà envoyé
  db.prepare("UPDATE users SET proof_file = 'test' WHERE proof_file IS NULL AND email IN ('fanta@test.org', 'alpha@test.org', 'tard@test.org')").run();
  for (const [email, position] of [['kadiatou@test.org', ids.sg], ['fanta@test.org', ids.sg], ['alpha@test.org', ids.cac], ['tard@test.org', ids.cac]]) {
    const r = await admin('POST', `/api/admin/elections/${ids.bureau}/candidates`, { user_id: byEmail(email), position_id: position, program: '' });
    assert.equal(r.status, 201, email);
  }
  const candidacy = (await admin('GET', `/api/elections/${ids.bureau}`)).body.election.candidacies.find((c) => c.name === 'Mamadou Diallo');
  await admin('POST', `/api/admin/candidates/${candidacy.id}/status`, { status: 'approved' });
});

test("un compte validé après l'ouverture du vote ne vote pas : la liste des votants est arrêtée", async () => {
  setPhase(ids.bureau, 'open');
  const late = client();
  await newMember({ email: 'apres-ouverture@test.org', full_name: 'Ibrahima Tardif' }, late);
  const { body } = await late('GET', `/api/elections/${ids.bureau}`);
  assert.match(body.election.vote_refusal, /liste des votants/);
  assert.equal(body.election.voters_frozen, true);
  const before = body.election.eligible_voters;
  const res = await late('POST', `/api/elections/${ids.bureau}/vote`, { choices: {} });
  assert.equal(res.status, 403);
  // Le nombre de votants inscrits ne bouge pas quand un membre est validé pendant le vote
  await newMember({ email: 'encore-apres@test.org', full_name: 'Sékou Tardif' });
  assert.equal((await mamadou('GET', `/api/elections/${ids.bureau}`)).body.election.eligible_voters, before);
});

test('bulletin à plusieurs postes : nombre de choix limité aux sièges, vote blanc possible', async () => {
  const { body } = await mamadou('GET', `/api/elections/${ids.bureau}`);
  const c = Object.fromEntries(body.election.candidates.map((x) => [x.name, x.id]));
  const kadiatouSg = c['Kadiatou Condé'];
  for (const choices of [{}, { [ids.sg]: [kadiatouSg] }, { [ids.sg]: [], [ids.cac]: null }]) {
    assert.equal((await mamadou('POST', `/api/elections/${ids.bureau}/vote`, { choices })).status, 400);
  }
  assert.equal((await mamadou('GET', `/api/elections/${ids.bureau}`)).body.election.has_voted, false);
  // Trop de choix, candidat d'un autre poste, poste inconnu
  assert.equal((await mamadou('POST', `/api/elections/${ids.bureau}/vote`,
    { choices: { [ids.sg]: [], [ids.cac]: body.election.candidates.filter((x) => x.position_id === ids.cac).map((x) => x.id) } })).status, 400);
  assert.equal((await mamadou('POST', `/api/elections/${ids.bureau}/vote`, { choices: { [ids.sg]: [], [ids.cac]: [kadiatouSg] } })).status, 400);
  assert.equal((await mamadou('POST', `/api/elections/${ids.bureau}/vote`, { choices: { [ids.sg]: [], [ids.cac]: [], 99999: [] } })).status, 400);

  const cac = body.election.candidates.filter((x) => x.position_id === ids.cac);
  const tard = client();
  assert.equal((await tard('POST', '/api/auth/login', { email: 'tard@test.org', password: 'tortue-verte-1' })).status, 200);
  const stale = await mamadou('POST', `/api/elections/${ids.bureau}/vote`,
    { choices: { [ids.sg]: [], [ids.cac]: [] } }, { 'X-Expected-Account': String(ids.kadiatou) });
  assert.equal(stale.status, 412);
  assert.equal((await mamadou('GET', `/api/elections/${ids.bureau}`)).body.election.has_voted, false);
  const votes = [
    [mamadou, { [ids.sg]: [kadiatouSg], [ids.cac]: [cac[0].id, cac[1].id] }],
    [kadiatou, { [ids.sg]: [kadiatouSg], [ids.cac]: [] }],             // blanc pour les commissaires
    [tard, { [ids.sg]: [c['Fanta Camara']], [ids.cac]: [cac[0].id] }],
  ];
  for (const [who, choices] of votes) assert.equal((await who('POST', `/api/elections/${ids.bureau}/vote`, { choices })).status, 200);
  assert.equal((await mamadou('POST', `/api/elections/${ids.bureau}/vote`, { choices: {} })).status, 409);

  await closeVote(ids.bureau);
  const { results } = (await mamadou('GET', `/api/elections/${ids.bureau}`)).body.election;
  assert.equal(results.voters, 3);
  // Procès-verbal : inscrits (liste arrêtée), abstentions, blancs, nuls, exprimés
  assert.equal(results.registered, body.election.eligible_voters);
  assert.equal(results.abstentions, results.registered - 3);
  const [sg, commissaires] = results.positions;
  assert.equal(sg.candidates[0].name, 'Kadiatou Condé');
  assert.deepEqual(sg.candidates.map((x) => [x.votes, x.elected]), [[2, true], [1, false]]);
  assert.equal(sg.blank, 0);
  assert.equal(commissaires.blank, 1);
  assert.equal(commissaires.null, 0);
  assert.equal(commissaires.expressed, 2);
  assert.equal(sg.candidates[0].percent, 66.7);
  assert.equal(commissaires.seats, 2);
  // cac[0] : 2 voix (élu) ; cac[1] : 1 voix (élu au 2e siège) ; le 3e : 0 voix
  assert.deepEqual(commissaires.candidates.map((x) => x.elected), [true, true, false]);
  assert.equal(commissaires.seats_filled, 2);
});

test('une égalité pour le dernier siège est signalée, sans désigner de gagnant', async () => {
  const h = (n) => new Date(Date.now() + n * 3600e3).toISOString();
  const { body: created } = await admin('POST', '/api/admin/elections', {
    title: 'Trésorier 2027', starts_at: h(1), ends_at: h(48), positions: [{ title: 'Trésorier', seats: 1 }],
  });
  const id = created.id;
  ids.tie = id;
  const members = (await admin('GET', '/api/admin/users?status=approved')).body.users.filter((u) => u.role === 'member');
  for (const email of ['alpha@test.org', 'tard@test.org']) {
    await admin('POST', `/api/admin/elections/${id}/candidates`, { user_id: members.find((m) => m.email === email).id, program: '' });
  }
  setPhase(id, 'open');
  const { body } = await mamadou('GET', `/api/elections/${id}`);
  const [pos] = body.election.positions;
  const [a, b] = body.election.candidates.map((x) => x.id);
  await mamadou('POST', `/api/elections/${id}/vote`, { choices: { [pos.id]: [a] } });
  await kadiatou('POST', `/api/elections/${id}/vote`, { choices: { [pos.id]: [b] } });
  await closeVote(id);
  const [tresorier] = (await mamadou('GET', `/api/elections/${id}`)).body.election.results.positions;
  assert.equal(tresorier.tie, true);
  assert.equal(tresorier.seats_filled, 0);
  assert.deepEqual(tresorier.candidates.map((x) => [x.tied, x.elected]), [[true, false], [true, false]]);
});

// ---------- Procès-verbal PDF, rappels, second tour ----------

test('procès-verbal PDF après la clôture uniquement, avec empreinte des résultats', async () => {
  const closed = await mamadou('GET', `/api/elections/${ids.bureau}`);
  assert.match(closed.body.election.results.fingerprint, /^[0-9a-f]{64}$/);
  const res = await mamadou('GET', `/api/elections/${ids.bureau}/proces-verbal.pdf`);
  assert.equal(res.status, 200);
  assert.equal(res.type, 'application/pdf');
  assert.equal(res.csp, require('../src/middlewares/security').PDF_CSP);
  assert.equal(res.body.subarray(0, 5).toString(), '%PDF-');
  fs.writeFileSync(path.join(tmp, 'pv.pdf'), res.body);
  const h = (n) => new Date(Date.now() + n * 3600e3).toISOString();
  const { body } = await admin('POST', '/api/admin/elections', { title: 'Pas encore clos', starts_at: h(1), ends_at: h(2) });
  const early = await mamadou('GET', `/api/elections/${body.id}/proces-verbal.pdf`);
  assert.equal(early.status, 400);
  ids.upcoming = body.id;
});

test('rappel de vote : annonce à tous avant le vote, relance des seuls non-votants pendant le vote', async () => {
  const before = outbox.length;
  const announce = await admin('POST', `/api/admin/elections/${ids.upcoming}/reminder`, {});
  assert.equal(announce.status, 200);
  const approved = (await admin('GET', '/api/admin/users?status=approved')).body.users.filter((u) => u.role === 'member').length;
  assert.equal(announce.body.recipients, approved);
  assert.equal(announce.body.sent, approved);
  assert.equal(outbox.length - before, approved);
  assert.match(announce.body.message, /ouvrira le/);
  assert.match(announce.body.message, new RegExp(`/#/election/${ids.upcoming}`));

  // Deuxième clic, ou deuxième administrateur, pendant l'envoi : refusé, personne ne reçoit le rappel deux fois
  const transporter = require('../src/services/mail.service').getTransporter();
  const { sendMail } = transporter;
  let release;
  const gate = new Promise((r) => { release = r; });
  const started = new Promise((r) => { transporter.sendMail = async (m) => { r(); await gate; return sendMail.call(transporter, m); }; });
  const first = admin('POST', `/api/admin/elections/${ids.upcoming}/reminder`, {});
  await Promise.race([started, first]);
  const second = admin('POST', `/api/admin/elections/${ids.upcoming}/reminder`, {});
  await Promise.race([second, new Promise((r) => { setTimeout(r, 2000).unref(); })]); // refusé tout de suite, sans attendre la fin du premier
  release();
  assert.equal((await first).body.sent, approved);
  transporter.sendMail = sendMail;
  assert.equal((await second).status, 409);
  assert.match((await second).body.error, /déjà en cours d'envoi/);
  assert.equal(outbox.length - before, 2 * approved); // l'annonce, puis un seul des deux rappels

  // Pendant le vote : seuls ceux de la liste des votants qui n'ont pas voté
  setPhase(ids.upcoming, 'open');
  const { body: d } = await admin('GET', `/api/elections/${ids.upcoming}`);
  await mamadou('POST', `/api/elections/${ids.upcoming}/vote`, { choices: Object.fromEntries(d.election.positions.map((p) => [p.id, []])) }); // vote blanc
  const relance = await admin('POST', `/api/admin/elections/${ids.upcoming}/reminder`, {});
  assert.equal(relance.body.recipients, d.election.eligible_voters - 1);
  assert.ok(!outbox.slice(-relance.body.sent).some((m) => m.to === 'mamadou@test.org'));
  assert.match(relance.body.message, /est ouvert jusqu/);
  assert.equal((await mamadou('POST', `/api/admin/elections/${ids.upcoming}/reminder`, {})).status, 403);
});

test('second tour en un clic : seuls les candidats à égalité, pour les sièges restants', async () => {
  const h = (n) => new Date(Date.now() + n * 3600e3).toISOString();
  const { body: e } = await admin('GET', `/api/elections/${ids.tie}`);
  const position = e.election.results.positions[0];
  const create = () => admin('POST', `/api/admin/elections/${ids.tie}/runoff`, { position_id: position.id, starts_at: h(1), ends_at: h(24) });
  const responses = await Promise.all([create(), create()]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
  const res = responses.find((r) => r.status === 201);
  assert.equal(responses.find((r) => r.status === 409).body.runoff_id, res.body.id);
  const source = (await admin('GET', `/api/elections/${ids.tie}`)).body.election;
  assert.equal(source.results.positions[0].runoff_id, res.body.id);
  assert.equal(source.results.fingerprint, e.election.results.fingerprint);
  assert.equal(db.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'election.runoff'").get().n, 1);
  const { body: r } = await admin('GET', `/api/elections/${res.body.id}`);
  assert.match(r.election.title, /^Second tour — Trésorier/);
  assert.deepEqual(r.election.positions.map((p) => p.seats), [1]);
  assert.deepEqual(r.election.candidates.map((c) => c.name).sort(), position.candidates.filter((c) => c.tied).map((c) => c.name).sort());
  assert.equal(r.election.runoff_of_position_id, position.id);
  assert.equal(r.election.candidates_locked, true);
  const url = `/api/admin/elections/${res.body.id}/candidates`;
  assert.equal((await admin('POST', url, { user_id: ids.mamadou })).status, 409);
  const review = `/api/admin/candidates/${r.election.candidates[0].id}/status`;
  assert.equal((await admin('POST', review, { status: 'rejected' })).status, 409);
  const refreshed = (await admin('GET', `/api/elections/${res.body.id}`)).body.election;
  assert.deepEqual(refreshed.candidates, r.election.candidates);
  // Pas d'égalité : refusé
  const { body: b } = await admin('GET', `/api/elections/${ids.bureau}`);
  const noTie = await admin('POST', `/api/admin/elections/${ids.bureau}/runoff`, { position_id: b.election.results.positions[0].id, starts_at: h(1), ends_at: h(24) });
  assert.equal(noTie.status, 400);
});

// ---------- Fiches des membres ----------

test('le membre corrige ses coordonnées, pas son nom ni son e-mail', async () => {
  const res = await mamadou('POST', '/api/auth/contact', { phone_code: '+86', phone: '13800138000', phone2: '', wechat: 'mamadou_d', full_name: 'Pirate', email: 'x@x.org' });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.phone, '+86 13800138000');
  assert.equal(res.body.user.phone2, null);
  assert.equal(res.body.user.wechat, 'mamadou_d');
  assert.equal(res.body.user.full_name, 'Mamadou Diallo');
  assert.equal(res.body.user.email, 'mamadou@test.org');
  assert.equal((await mamadou('POST', '/api/auth/contact', { phone: '' })).status, 400);
  // Remise en l'état pour les tests suivants
  await mamadou('POST', '/api/auth/contact', { phone_code: '+224', phone: '621000000' });
});

test('le bureau corrige la fiche complète d\'un membre, et la modification est journalisée', async () => {
  const original = (await admin('GET', '/api/admin/users')).body.users.find((u) => u.id === ids.kadiatou);
  const fiche = { full_name: 'Kadiatou Condé', email: 'kadiatou.conde@test.org', member_type: 'trainee', university: 'Hôpital de Beijing',
    city: 'Beijing', phone_code: '+224', phone: '622000000', wechat: '' };
  await secondAdmin();
  const url = `/api/admin/users/${ids.kadiatou}`;
  // Compte activé : le changement d'e-mail exige un motif ; sans lui, rien n'est modifié
  const refused = await admin('POST', url, fiche);
  assert.deepEqual([refused.status, refused.body.reason_required], [400, true]);
  const find = async () => (await admin('GET', '/api/admin/users')).body.users.find((u) => u.id === ids.kadiatou);
  assert.equal((await find()).member_type, original.member_type);
  const res = await admin('POST', url, { ...fiche, email_reason: 'Nouvelle boîte e-mail' });
  assert.equal(res.status, 200);
  assert.equal(res.body.approval_needed, true);
  assert.ok(!res.body.changed.includes('email'));
  assert.equal(res.body.user.member_type, 'trainee'); // le reste de la fiche change aussitôt
  assert.equal((await find()).email, original.email); // l'e-mail, lui, attend
  await confirmLast();
  assert.match(outbox.filter((m) => m.to === original.email).at(-1).text, /a été remplacée par kadiatou\.conde@test\.org/);
  assert.equal((await admin('POST', `/api/admin/users/${ids.kadiatou}`, { ...fiche, email: 'mamadou@test.org' })).status, 409);
  const { body } = await admin('GET', '/api/admin/audit?limit=5');
  assert.match(body.entries.find((e) => e.action === 'member.email').details, /« .+ » → « kadiatou.conde@test.org » — demandé par .+, motif : Nouvelle boîte e-mail/);
  // Nouvelle adresse de connexion
  assert.equal((await client()('POST', '/api/auth/login', { email: 'kadiatou.conde@test.org', password: 'tortue-verte-1' })).status, 200);
  assert.equal((await mamadou('POST', `/api/admin/users/${ids.kadiatou}`, fiche)).status, 403);
  await admin('POST', url, { ...fiche, ...original, email_reason: 'Remise en l’état' });
  await confirmLast();
  assert.equal((await find()).email, original.email);
});

// ---------- Journal du bureau ----------

test("le journal trace les décisions du bureau, jamais les votes, et seul le bureau le consulte", async () => {
  const { body } = await admin('GET', '/api/admin/audit?limit=500');
  const actions = new Set(body.entries.map((e) => e.action));
  for (const a of ['member.create', 'member.import', 'member.status', 'member.activation_link', 'election.create',
    'election.close', 'candidacy.review', 'candidate.add']) assert.ok(actions.has(a), a);
  assert.ok(![...actions].some((a) => /vote|ballot/.test(a)));
  const review = body.entries.find((e) => e.action === 'candidacy.review');
  assert.match(review.details, /Candidature de .+ \(.+, « .+ »\) (acceptée|refusée)/);
  assert.equal(review.actor_name, `Administrateur ${require('../src/config/organisation').organisation.sigle}`);
  // Pagination
  const page = await admin('GET', `/api/admin/audit?limit=2&before=${body.entries[0].id}`);
  assert.equal(page.body.entries.length, 2);
  assert.equal(page.body.has_more, true);
  assert.equal((await mamadou('GET', '/api/admin/audit')).status, 403);
});

test("l'identité de l'organisme est publique (lue par l'interface)", async () => {
  const res = await client()('GET', '/api/organisation');
  assert.equal(res.status, 200);
  assert.equal(res.body.organisation.sigle, 'AESGB');
});

// ---------- Mot de passe oublié : lien envoyé par e-mail ----------

test("mot de passe oublié : l'ancien mot de passe reste valable jusqu'à ce que le membre choisisse le nouveau avec son lien", async () => {
  const member = client();
  await newMember({ full_name: 'Aïssatou Barry', email: 'oubli@test.org', student_id: 'O1', wechat: 'aissatou_b' }, member);
  const before = outbox.filter((m) => m.to === 'oubli@test.org').length;

  const res = await client()('POST', '/api/auth/forgot', { email: ' Oubli@test.org ' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
  const mail = await waitMail('oubli@test.org', before + 1);
  assert.match(mail.subject, /Réinitialise ton mot de passe/);
  const token = lastLink('oubli@test.org');

  // Le membre s'en souvient entre-temps : l'ancien mot de passe marche toujours, sa session reste ouverte
  assert.equal((await client()('POST', '/api/auth/login', { email: 'oubli@test.org', password: 'tortue-verte-1' })).status, 200);
  assert.equal((await member('GET', '/api/elections')).status, 200);
  assert.equal((await client()('POST', '/api/auth/link', { token })).body.purpose, 'reset');

  // Il utilise le lien : seul le nouveau mot de passe fonctionne, les sessions ouvertes sont déconnectées, il est prévenu
  const used = await client()('POST', '/api/auth/link/use', { token, password: 'nouveauMdp2027' });
  assert.equal(used.status, 200);
  assert.equal((await member('GET', '/api/elections')).status, 401);
  assert.equal((await client()('POST', '/api/auth/login', { email: 'oubli@test.org', password: 'tortue-verte-1' })).status, 401);
  assert.equal((await client()('POST', '/api/auth/login', { email: 'oubli@test.org', password: 'nouveauMdp2027' })).status, 200);
  const notice = await waitMail('oubli@test.org', before + 2);
  assert.match(notice.text, /vient d’être changé/);
  assert.equal((await client()('POST', '/api/auth/link/use', { token, password: 'encoreUnMdp27' })).status, 400); // usage unique
});

test('adresse sans compte : même réponse du site, et aucun e-mail envoyé', async () => {
  const before = outbox.filter((m) => m.to === 'kadiatou@test.org').length;
  const unknown = await client()('POST', '/api/auth/forgot', { email: 'inconnu@test.org' });
  const known = await client()('POST', '/api/auth/forgot', { email: 'kadiatou@test.org' });
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.body, known.body); // rien ne révèle qui est inscrit
  await waitMail('kadiatou@test.org', before + 1); // l'envoi pour l'adresse connue est fait : celui de l'inconnue l'aurait été aussi
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(outbox.filter((m) => m.to === 'inconnu@test.org').length, 0);
  assert.equal((await client()('POST', '/api/auth/forgot', { email: 'pas-une-adresse' })).status, 400);
});

test('ancienneté des candidats : un an exigé à l’ouverture du vote, jamais pour voter', async () => {
  const day = 24 * 3600e3;
  const starts = Date.now() + 30 * day;
  const since = (n) => new Date(starts - n * day).toISOString().slice(0, 10);
  const { body: { id } } = await admin('POST', '/api/admin/elections', { title: 'Ancienneté', candidacy_ends_at: new Date(Date.now() + day).toISOString(),
    starts_at: new Date(starts).toISOString(), ends_at: new Date(starts + day).toISOString() });
  const program = { program: 'Un programme assez long pour être accepté.' };
  const recent = client(), unknown = client(), old = client();
  const r = await newMember({ full_name: 'Arrivé Récemment', email: 'recent@test.org', member_since: since(300) }, recent);
  const u = await newMember({ full_name: 'Sans Date', email: 'sansdate@test.org', member_since: '' }, unknown);
  await newMember({ full_name: 'Ancien Membre', email: 'ancien@test.org', member_since: since(380) }, old); // moins d'un an aujourd'hui, plus d'un an à l'ouverture
  assert.equal(r.user.member_since, since(300));
  assert.equal(u.user.member_since, null);

  let res = await recent('POST', `/api/elections/${id}/candidacy`, program);
  assert.equal(res.status, 400);
  assert.match(res.body.error, /Date d'arrivée en Chine \(première admission\) : trop récente.*12 mois/);
  assert.match((await unknown('POST', `/api/elections/${id}/candidacy`, program)).body.error, /absente de la fiche/);
  assert.equal((await old('POST', `/api/elections/${id}/candidacy`, program)).status, 201);
  const view = (await recent('GET', `/api/elections/${id}?lang=en`)).body.election;
  assert.match(view.candidacy_refusal, /^Date of arrival in China \(first admission\): too recent to stand/);
  assert.equal(view.vote_refusal, null); // il peut voter
  // Le bureau ne contourne pas la règle, ni par l'inscription directe ni en acceptant une fiche corrigée depuis
  assert.equal((await admin('POST', `/api/admin/elections/${id}/candidates`, { user_id: r.user.id })).status, 400);
  const c = (await admin('GET', `/api/elections/${id}`)).body.election.candidacies[0];
  db.prepare('UPDATE users SET member_since = ? WHERE email = ?').run(since(10), 'ancien@test.org');
  assert.equal((await admin('POST', `/api/admin/candidates/${c.id}/status`, { status: 'approved' })).status, 400);
  assert.equal((await admin('POST', `/api/admin/candidates/${c.id}/status`, { status: 'rejected' })).status, 200);
});

test('ancienneté : un an jour pour jour suffit, à l’heure de Beijing', () => {
  const { candidacyRefusal } = require('../src/services/election.service');
  const refusal = (member_since, starts_at) => candidacyRefusal({ member_since, proof_file: 'x' }, { starts_at });
  // Vote ouvert le 1er septembre 2026 à 00 h 00, heure de Beijing (encore le 31 août en UTC)
  const opening = '2026-08-31T16:00:00.000Z';
  assert.equal(refusal('2025-08-31', opening), null);
  assert.equal(refusal('2025-09-01', opening), null); // exactement un an
  assert.match(refusal('2025-09-02', opening), /trop récente/); // il manque un jour
  assert.match(refusal('2025-09-01', '2026-08-31T15:59:00.000Z'), /trop récente/); // une minute avant minuit : encore le 31 août
});

test('profil : « Autre » et ses variantes sont reconnus', () => {
  const { parseMemberType } = require('../src/utils/memberData');
  for (const v of ['Autre', 'autres', 'Other', 'others', 'other']) assert.equal(parseMemberType(v), 'other');
  for (const v of ['Étudiante', 'étudiants', 'Student', '']) assert.equal(parseMemberType(v), 'student');
  assert.equal(parseMemberType('Stagiaires'), 'trainee');
  assert.equal(parseMemberType('professeur'), null);
});

test('profil « Autre » : précision obligatoire, dans le formulaire comme dans le fichier Excel', async () => {
  const fiche = { ...MEMBER, full_name: 'Sékou Touré', email: 'sekou@test.org', phone: '621 00 00 55', member_type: 'other' };
  const missing = await admin('POST', '/api/admin/members?lang=en', fiche);
  assert.equal(missing.status, 400);
  assert.match(missing.body.error, /^Profile “Other”: specify/);
  const made = await admin('POST', '/api/admin/members', { ...fiche, member_type_detail: '  Chercheur   invité ' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.user.member_type_detail, 'Chercheur invité');
  const listed = async () => (await admin('GET', '/api/admin/users')).body.users.find((u) => u.email === 'sekou@test.org');
  assert.equal((await listed()).member_type_detail, 'Chercheur invité');
  // Il devient étudiant : la précision disparaît, et le journal en garde la trace
  const edited = await admin('POST', `/api/admin/users/${made.body.user.id}`, { ...fiche, member_type: 'student', member_type_detail: 'reste' });
  assert.deepEqual(edited.body.changed, ['member_type', 'member_type_detail']);
  assert.equal((await listed()).member_type_detail, null);

  const bad = await admin.form('POST', '/api/admin/members/import', importForm(await filledTemplate([
    ['Un Autre', 'autre1@test.org', 'Autre', 'Peking University', '', '621000061'],
    ['Deux Autre', 'autre2@test.org', ['', 'Médecin'], 'Peking University', '', '621000062'],
  ])));
  assert.equal(bad.status, 422);
  assert.match(bad.body.errors[0].message, /« Autre » : précisez/);
  assert.match(bad.body.errors[1].message, /Profil invalide/); // précision sans profil : on ne devine pas
  const good = await admin.form('POST', '/api/admin/members/import', importForm(await filledTemplate([
    ['Un Autre', 'autre1@test.org', ['Autre', 'Médecin'], 'Peking University', '', '621000061'],
  ])));
  assert.equal(good.status, 201, JSON.stringify(good.body));
  const imported = (await admin('GET', '/api/admin/users')).body.users.find((u) => u.email === 'autre1@test.org');
  assert.deepEqual([imported.member_type, imported.member_type_detail], ['other', 'Médecin']);
});

test('document officiel : exigé des candidats, jamais des votants, et verrouillé pendant l’examen', async () => {
  const h = (n) => new Date(Date.now() + n * 3600e3).toISOString();
  const { body: { id } } = await admin('POST', '/api/admin/elections', { title: 'Document', candidacy_ends_at: h(1), starts_at: h(2), ends_at: h(48) });
  const browser = client();
  const { user } = await newMember({ full_name: 'Sans Document', email: 'document@test.org', student_id: 'A1' }, browser, false);
  const program = { program: 'Un programme assez long pour être accepté.' };
  const view = async (lang = 'fr') => (await browser('GET', `/api/elections/${id}?lang=${lang}`)).body.election;

  // Sans document : ni candidature, ni inscription directe par le bureau ; le droit de vote n'est pas touché
  assert.match((await browser('POST', `/api/elections/${id}/candidacy`, program)).body.error, /Document officiel manquant/);
  assert.equal((await admin('POST', `/api/admin/elections/${id}/candidates`, { user_id: user.id })).status, 400);
  const before = await view('en');
  assert.match(before.candidacy_refusal, /^Official document missing/);
  assert.equal(before.document_needed, true);
  assert.equal(before.vote_refusal, null);

  // Envoi par un membre validé : un vrai fichier est exigé, et rien d'autre ne change sur sa fiche
  assert.equal((await sendDocument(browser, null, { student_id: 'B2' })).status, 400);
  assert.equal((await sendDocument(browser, FAKE_PDF)).status, 400);
  const sent = await sendDocument(browser, PDF, { student_id: 'B2' });
  assert.equal(sent.status, 200);
  assert.deepEqual([sent.body.user.has_proof, sent.body.user.status, sent.body.user.student_id], [true, 'approved', 'A1']);
  const file = () => db.prepare('SELECT proof_file FROM users WHERE id = ?').get(user.id).proof_file;
  const onDisk = (f) => fs.existsSync(path.join(tmp, 'uploads', f));
  const first = file();
  assert.equal((await sendDocument(browser)).status, 200); // remplacé : l'ancien fichier disparaît
  assert.ok(!onDisk(first) && onDisk(file()));

  // Candidature déposée : le document est verrouillé, pour le membre comme pour le bureau
  assert.equal((await view()).candidacy_refusal, null);
  assert.equal((await browser('POST', `/api/elections/${id}/candidacy`, program)).status, 201);
  assert.equal((await sendDocument(browser)).status, 409);
  assert.equal((await admin('POST', `/api/admin/users/${user.id}/proof-request`, { reason: 'x' })).status, 409); // déjà fourni et verrouillé
  assert.equal((await admin('DELETE', `/api/admin/users/${user.id}/proof`)).status, 409);
  const c = (await admin('GET', `/api/elections/${id}`)).body.election.candidacies[0];
  assert.equal(c.has_proof, 1);
  assert.ok(c.proof_uploaded_at);
  // Refusée (mauvais document) : il peut en envoyer un autre, puis le bureau accepte
  await admin('POST', `/api/admin/candidates/${c.id}/status`, { status: 'rejected', note: 'Document illisible' });
  assert.equal((await sendDocument(browser)).status, 200);
  assert.equal((await admin('POST', `/api/admin/candidates/${c.id}/status`, { status: 'approved' })).status, 200);
  assert.equal((await sendDocument(browser)).status, 409);

  // Scrutin clos : le bureau efface le document, et le journal le note. Un membre ne le peut pas.
  db.prepare('UPDATE elections SET candidacy_ends_at = ?, starts_at = ?, ends_at = ? WHERE id = ?').run(h(-9), h(-8), h(-1), id);
  const last = file();
  assert.equal((await browser('DELETE', `/api/admin/users/${user.id}/proof`)).status, 403);
  assert.equal((await admin('DELETE', `/api/admin/users/${user.id}/proof`)).status, 200);
  assert.equal(file(), null);
  assert.ok(!onDisk(last));
  assert.equal((await admin('GET', `/api/admin/users/${user.id}/proof`)).status, 404);
  assert.match((await admin('GET', '/api/admin/audit?limit=1')).body.entries[0].details, /^Document officiel supprimé : Sans Document/);
});

test('demande de justificatif : en cas de doute, avec un motif, sans toucher au droit de vote', async () => {
  const browser = client();
  const { user } = await newMember({ full_name: 'Doute Test', email: 'doute@test.org' }, browser, false);
  const url = `/api/admin/users/${user.id}/proof-request`;
  assert.equal((await browser('POST', url, { reason: 'x' })).status, 403);
  assert.equal((await admin('POST', url, { reason: '  ' })).status, 400); // motif obligatoire
  const sent = await admin('POST', url, { reason: 'Nom absent de la liste de l’université' });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.email_sent, true);
  const mail = outbox.filter((m) => m.to === 'doute@test.org').at(-1);
  assert.match(mail.text, /Motif : Nom absent de la liste[\s\S]*https:\/\/vote\.test\/#\/compte[\s\S]*N’envoie pas ton document en réponse[\s\S]*ne suspend pas ton droit de vote/);
  assert.match(mail.text, /asks you for a supporting document/);
  assert.match((await admin('GET', '/api/admin/audit?limit=1')).body.entries[0].details, /^Justificatif demandé à Doute Test.* — motif : Nom absent/);

  const me = async () => (await browser('GET', '/api/auth/me')).body.user;
  assert.equal((await me()).status, 'approved'); // toujours votant
  assert.equal((await me()).proof_request_reason, 'Nom absent de la liste de l’université');
  // Demande annulée, puis refaite ; l'envoi du document la lève
  assert.equal((await admin('DELETE', url)).status, 200);
  assert.equal((await me()).proof_requested_at, null);
  assert.equal((await admin('DELETE', url)).status, 404);
  await admin('POST', url, { reason: 'Second contrôle' });
  assert.ok((await me()).proof_requested_at);
  assert.equal((await sendDocument(browser)).status, 200);
  const after = await me();
  assert.deepEqual([after.proof_requested_at, after.proof_request_reason, after.has_proof, after.status], [null, null, true, 'approved']);

  // Compte pas encore activé, ou refusé : la demande n'a pas de sens
  const idle = await admin('POST', '/api/admin/members', { ...MEMBER, full_name: 'Pas Activé', email: 'pasactive@test.org' });
  assert.equal((await admin('POST', `/api/admin/users/${idle.body.user.id}/proof-request`, { reason: 'x' })).status, 400);
  await admin('POST', `/api/admin/users/${user.id}/status`, { status: 'rejected' });
  assert.equal((await admin('POST', url, { reason: 'x' })).status, 400);
});

test('date d’ancienneté : formats acceptés, dates impossibles refusées', () => {
  const { validateMember } = require('../src/utils/memberData');
  const at = (member_since) => validateMember({ ...MEMBER, email: 'd@test.org', member_since }).member_since;
  assert.equal(at('2024-09-01'), '2024-09-01');
  assert.equal(at('1/9/2024'), '2024-09-01');
  for (const bad of ['2024-02-30', 'septembre 2024', '2999-01-01', '0024-01-01']) assert.throws(() => at(bad), /date/);
  // « 2024 » seul : texte, ou case de date d'Excel (16 juillet 1905). Jamais un membre présent depuis plus d'un siècle
  for (const year of ['2024', '1905-07-16']) assert.throws(() => at(year), /date invalide/);
});

test('un nouveau lien annule le précédent ; un lien expiré ne sert plus', async () => {
  const count = outbox.filter((m) => m.to === 'oubli@test.org').length;
  await client()('POST', '/api/auth/forgot', { email: 'oubli@test.org' });
  await waitMail('oubli@test.org', count + 1);
  const first = lastLink('oubli@test.org');
  await client()('POST', '/api/auth/forgot', { email: 'oubli@test.org' });
  await waitMail('oubli@test.org', count + 2);
  const second = lastLink('oubli@test.org');
  assert.equal((await client()('POST', '/api/auth/link', { token: first })).status, 400);
  assert.equal((await client()('POST', '/api/auth/link', { token: second })).status, 200);
  // 30 minutes plus tard
  db.prepare("UPDATE account_links SET expires_at = ? WHERE purpose = 'reset'").run(new Date(Date.now() - 1000).toISOString());
  assert.equal((await client()('POST', '/api/auth/link/use', { token: second, password: 'expireMdp2027' })).status, 400);
  assert.equal((await client()('POST', '/api/auth/login', { email: 'oubli@test.org', password: 'nouveauMdp2027' })).status, 200);
});

test("compte jamais activé : « mot de passe oublié » renvoie un lien d'activation ; compte refusé : rien", async () => {
  const count = outbox.filter((m) => m.to === 'alpha@test.org').length;
  await client()('POST', '/api/auth/forgot', { email: 'alpha@test.org' });
  const mail = await waitMail('alpha@test.org', count + 1);
  assert.match(mail.subject, /Active ton compte/);
  assert.equal((await client()('POST', '/api/auth/link', { token: lastLink('alpha@test.org') })).body.purpose, 'activation');
});

test("le bureau change l'adresse d'un membre : l'ancienne adresse est prévenue et ses liens ne servent plus", async () => {
  const created = await admin('POST', '/api/admin/members', { ...MEMBER, full_name: 'Adresse Changée', email: 'ancienne@test.org' });
  const token = lastLink('ancienne@test.org');
  const fiche = { ...MEMBER, full_name: 'Adresse Changée', email: 'nouvelle@test.org', city: 'Beijing', phone: '+224 621000000' };
  const res = await admin('POST', `/api/admin/users/${created.body.user.id}`, fiche);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.match(outbox.filter((m) => m.to === 'ancienne@test.org').at(-1).text, /a été remplacée par nouvelle@test\.org/);
  assert.equal((await client()('POST', '/api/auth/link', { token })).status, 400);
});

test('les anciennes routes de mot de passe provisoire et de demandes validées par le bureau ont disparu', async () => {
  assert.equal((await client()('POST', '/api/auth/password-request', { email: 'oubli@test.org', password: 'x'.repeat(10) })).status, 404);
  assert.equal((await admin('GET', '/api/admin/password-requests')).status, 404);
});

test('changer son mot de passe déconnecte ses autres appareils, pas celui utilisé', async () => {
  const phone = client();
  const laptop = client();
  await phone('POST', '/api/auth/login', { email: 'oubli@test.org', password: 'nouveauMdp2027' });
  await laptop('POST', '/api/auth/login', { email: 'oubli@test.org', password: 'nouveauMdp2027' });
  assert.equal((await laptop('POST', '/api/auth/password', { current: 'nouveauMdp2027', next: 'encoreMdp2027' })).status, 200);
  assert.equal((await laptop('GET', '/api/elections')).status, 200);
  assert.equal((await phone('GET', '/api/elections')).status, 401);
});

// ---------- Doublons ----------

test('un second compte de la même personne est signalé au bureau comme doublon possible (nom écrit dans un autre ordre compris)', async () => {
  await newMember({ full_name: 'BARRY  aissatou', email: 'aissatou.nouveau@test.org', student_id: 'X99', wechat: 'Aissatou_B' });
  const { body } = await admin('GET', '/api/admin/users?status=approved');
  const fresh = body.users.find((u) => u.email === 'aissatou.nouveau@test.org');
  const dup = fresh.duplicates.find((d) => d.email === 'oubli@test.org');
  assert.ok(dup, 'doublon non détecté');
  assert.deepEqual(dup.reasons.sort(), ['même WeChat', 'même nom', 'même téléphone'].sort());
  const other = (await admin('GET', '/api/admin/users')).body.users.find((u) => u.email === 'kadiatou@test.org');
  assert.ok(!other.duplicates.some((d) => d.email === 'aissatou.nouveau@test.org' && d.reasons.includes('même nom')));
});

// ---------- Limite de tentatives ----------

test("les échecs de connexion bloquent le compte visé, pas les autres membres du même réseau", async () => {
  const attacker = client();
  for (let i = 0; i < 10; i++) {
    assert.equal((await attacker('POST', '/api/auth/login', { email: 'cible@test.org', password: 'faux' })).status, 401);
  }
  const blocked = await attacker('POST', '/api/auth/login', { email: 'Cible@test.org', password: 'faux' });
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.error, /ce compte/);
  // Même adresse IP, autre compte : la connexion fonctionne
  const other = await client()('POST', '/api/auth/login', { email: 'kadiatou@test.org', password: 'tortue-verte-1' });
  assert.equal(other.status, 200);
});

test('dates des documents et des e-mails : à l’heure de l’organisme, pas en UTC', () => {
  const { dateTime, day, compact } = require('../src/utils/dates');
  const at = '2026-12-19T20:04:00Z'; // déjà le 20 à Beijing
  assert.match(dateTime(at, 'fr'), /^20 décembre 2026 à 04:04 \(UTC\+8\)$/);
  assert.match(dateTime(at, 'en', 'full'), /Sunday.*20 December 2026.*04:04 \(UTC\+8\)$/);
  assert.equal(day(at, 'fr'), '20 décembre 2026');
  assert.equal(compact(new Date(at)), '2026-12-20 04:04 UTC+8');
});

test('journal : chaque décision du bureau a été exécutée dans ces tests et a réellement écrit au journal', async () => {
  // Les deux décisions que les autres tests ne mènent pas à terme : supprimer un scrutin sans vote, refuser une demande
  const { db } = require('../src/database/connection');
  const create = async (title) => (await admin('POST', '/api/admin/elections', { title, starts_at: new Date(Date.now() + 3600e3).toISOString(),
    ends_at: new Date(Date.now() + 7200e3).toISOString(), positions: [{ title: 'P', seats: 1 }] })).body.id;
  assert.equal((await admin('DELETE', `/api/admin/elections/${await create('À supprimer')}`)).status, 200);
  const open = await create('À clore');
  db.prepare('UPDATE elections SET starts_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), open);
  await secondAdmin();
  assert.equal((await admin('POST', `/api/admin/elections/${open}/close`, { reason: 'Test' })).status, 202);
  const { approvals } = (await admin('GET', '/api/admin/approvals')).body;
  assert.equal((await admin('DELETE', `/api/admin/approvals/${approvals.at(-1).id}`)).status, 200);

  const expected = require('../src/routes/admin.routes').stack.filter((l) => l.route)
    .flatMap((l) => Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route.path}`)).filter((r) => !r.startsWith('GET'));
  assert.deepEqual([...journaled].sort(), expected.sort());
});
