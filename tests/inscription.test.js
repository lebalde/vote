// Inscription des membres avec la configuration réelle de l'organisme (organisation.json) : formulaire en ligne rempli par
// chaque membre, sans aucun fichier ; adresse confirmée par e-mail ; document officiel exigé de tous, envoyé ensuite depuis
// « Mon compte » ; validation finale par le bureau.
// L'import Excel et la création par le bureau restent possibles : ces comptes attendent aussi leur document.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inscription-test-'));
Object.assign(process.env, { DATA_DIR: tmp, ADMIN_EMAIL: 'admin@inscription.test', ADMIN_PASSWORD: 'AdminTest123', MAIL_TRANSPORT: 'memory', APP_URL: 'https://vote.test' });

// Plafonds abaissés pour les vérifier sans des centaines d'envois, et durées changées : tout doit suivre la configuration
// (liens, e-mails, pages, nettoyage), rien n'est écrit en dur ailleurs
const config = require('../src/config');
Object.assign(config.security, { registrationsPerIp: 4, maxUnconfirmedRegistrations: 30 });
Object.assign(config.links, { activationDays: 5, resetMinutes: 20 });

const { organisation } = require('../src/config/organisation');
const { db } = require('../src/database/connection');
const users = require('../src/services/user.service');
const elections = require('../src/services/election.service');
const documents = require('../src/services/document.service');
const upkeep = require('../src/services/upkeep.service');
const { outbox, getTransporter } = require('../src/services/mail.service');
const ExcelJS = require('exceljs');

let server;
let base;
before(async () => {
  require('../src/database/seed').ensureAdmin();
  server = require('../src/app').createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await admin('POST', '/api/auth/login', { email: 'admin@inscription.test', password: 'AdminTest123' })).status, 200);
});
after(() => server.close());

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

/** Petit client HTTP qui garde son cookie ; `headers` : adresse IP simulée (derrière le proxy), langue… */
function client(headers = {}) {
  let cookie = '';
  const send = async (method, url, body) => {
    const form = body instanceof FormData;
    const res = await fetch(base + url, {
      method,
      headers: { cookie, ...headers, ...(form ? {} : { 'Content-Type': 'application/json' }) },
      body: form ? body : body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}',
    });
    const c = res.headers.get('set-cookie');
    if (c) cookie = c.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
  return send;
}
const admin = client();

let ipCount = 0;
/** Un visiteur, depuis sa propre adresse IP : les limites par réseau ne se mélangent pas entre les tests. */
const visitor = (headers = {}) => client({ 'X-Forwarded-For': `10.1.0.${++ipCount}`, ...headers });

const FIELDS = { member_type: 'student', university: 'Peking University', city: 'Beijing', phone_code: '+224', phone: '621 00 00 00', consent: 'on' };
const register = (who, fields) => who('POST', '/api/auth/register', { ...FIELDS, ...fields });
/** Document officiel envoyé depuis « Mon compte », par un membre connecté. */
function sendDocument(member, content = PDF) {
  const form = new FormData();
  form.append('proof', new Blob([content]), 'admission.pdf');
  return member('POST', '/api/auth/proof', form);
}

const mailsTo = (email) => outbox.filter((m) => m.to === email);
/** Les e-mails de l'inscription partent juste après la réponse : on attend leur arrivée. */
async function waitMail(email, count) {
  for (let i = 0; i < 200 && mailsTo(email).length < count; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(mailsTo(email).length, count, `e-mails à ${email}`);
  return mailsTo(email).at(-1);
}
const linkIn = (mail) => mail.text.match(/https:\/\/vote\.test\/#\/lien\/([A-Za-z0-9_-]{43})/)?.[1];
const storedFiles = () => fs.readdirSync(documents.UPLOAD_DIR).length;
const row = (email) => db.prepare('SELECT * FROM users WHERE email = ?').get(email);

test('la configuration de l’organisme ouvre l’inscription en ligne et exige un document de chaque membre', async () => {
  assert.equal(organisation.inscription_en_ligne, true);
  assert.equal(organisation.document_membre, true);
  const { body } = await client()('GET', '/api/organisation');
  assert.equal(body.organisation.inscription_en_ligne, true);
  // Pays de résidence non demandé : aucune liste envoyée aux pages
  assert.equal(body.organisation.pays_demande, false);
  assert.deepEqual(body.countries, []);
  // Les pages reçoivent les plafonds et durées du serveur, sans les recopier
  assert.deepEqual(body.limits, { maxFileMb: config.uploads.maxFileSizeMb, maxExcelMb: config.uploads.maxExcelSizeMb, activationDays: 5, resetMinutes: 20 });
});

test('formulaire incomplet : refusé avec un message clair, sans rien créer ni compter dans les limites', async () => {
  const net = visitor();
  const cases = [
    [{ email: 'incomplet@test.org', full_name: '' }, /nom complet/],
    [{ email: 'incomplet@test.org', full_name: 'Sans Accord', consent: undefined }, /Cochez la case/],
    [{ email: 'pas-une-adresse', full_name: 'Adresse Fausse' }, /Adresse e-mail invalide/],
  ];
  for (const [fields, message] of cases) {
    const res = await register(net, fields);
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.match(res.body.error, message);
  }
  assert.equal(row('incomplet@test.org'), undefined);
  // Ces erreurs ne comptaient pas : le même réseau peut encore envoyer jusqu'à la limite
  for (let i = 1; i <= config.security.registrationsPerIp; i++) {
    assert.equal((await register(net, { email: `reseau${i}@test.org`, full_name: `Réseau ${i}` })).status, 200);
  }
  const blocked = await register(net, { email: 'reseau-de-trop@test.org', full_name: 'Réseau De Trop' });
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.error, /depuis ce réseau/);
  assert.equal(row('reseau-de-trop@test.org'), undefined);
});

test('le formulaire public n’accepte aucun fichier : seul un compte confirmé envoie un document', async () => {
  const before = storedFiles();
  const form = new FormData();
  for (const [k, v] of Object.entries({ ...FIELDS, email: 'fichier@test.org', full_name: 'Avec Fichier' })) form.append(k, v);
  form.append('proof', new Blob([PDF]), 'admission.pdf');
  assert.equal((await visitor()('POST', '/api/auth/register', form)).status, 415);
  assert.equal(row('fichier@test.org'), undefined);
  assert.equal((await sendDocument(visitor())).status, 401); // sans compte connecté
  assert.equal(storedFiles(), before);
});

test('limite par adresse e-mail : seules les fiches valables comptent', async () => {
  for (let i = 0; i < config.security.registrationsPerEmail; i++) {
    assert.equal((await register(visitor(), { email: 'limite@test.org', full_name: 'Limite Adresse' })).status, 200);
  }
  const blocked = await register(visitor(), { email: 'limite@test.org', full_name: 'Limite Adresse' });
  assert.equal(blocked.status, 429, 'limite par adresse e-mail');
  assert.match(blocked.body.error, /avec cette adresse/);
});

test('inscription : compte en attente, sans document ni mot de passe, lien de confirmation par e-mail, sans reprendre ce que le visiteur a écrit', async () => {
  const before = storedFiles();
  const res = await register(visitor(), { email: 'Aissatou@Test.org', full_name: 'Aïssatou Gagnez1000Euros', student_id: '2024301234', country: 'FR' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body, { ok: true, email: true });
  const user = row('aissatou@test.org');
  assert.equal(user.status, 'pending');
  assert.equal(user.self_registered, 1);
  assert.equal(user.country, null); // pays non demandé par l'organisme : ce qui est envoyé est ignoré
  assert.equal(user.must_change_password, 1);
  assert.equal(user.approved_at, null);
  assert.equal(user.student_id, '2024301234');
  assert.equal(user.proof_file, null);
  assert.equal(storedFiles(), before);
  const line = db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 1').get();
  assert.equal(line.action, 'member.register');
  assert.equal(line.actor_id, null); // aucun administrateur : « Système »

  const mail = await waitMail('aissatou@test.org', 1);
  assert.ok(linkIn(mail), 'lien de confirmation');
  assert.match(mail.subject, /Confirme ton inscription au vote/);
  assert.match(mail.text, /valable 5 jours/);
  assert.ok(mail.text.includes(`envoie ton document officiel depuis « Mon compte » (${organisation.documents_acceptes.fr})`), mail.text);
  const link = db.prepare('SELECT * FROM account_links WHERE user_id = ?').get(user.id);
  assert.equal(Date.parse(link.expires_at) - Date.parse(link.created_at), 5 * 24 * 3600e3, 'durée de config « links »');
  // N'importe qui peut saisir l'adresse d'un autre : le message ne reprend ni le nom ni rien de ce qui a été écrit
  assert.doesNotMatch(mail.text, /Gagnez|Aïssatou|2024301234/);
});

test('lien redemandé par « Mot de passe oublié » ou renvoyé par le bureau : toujours sans rien de ce que l’inconnu a écrit', async () => {
  // Un inconnu inscrit l'adresse d'un autre, avec un lien piégé à la place du nom, puis demande un nouveau lien pour elle
  const email = 'victime@test.org';
  await register(visitor(), { email, full_name: 'https://piege.example/cadeau Clique', university: 'https://piege.example' });
  await waitMail(email, 1);
  assert.equal((await visitor()('POST', '/api/auth/forgot', { email })).status, 200);
  await waitMail(email, 2);
  assert.equal((await admin('POST', `/api/admin/users/${row(email).id}/activation-link`, {})).status, 200);
  await waitMail(email, 3);
  const links = mailsTo(email).map((mail) => {
    assert.match(mail.subject, /Confirme ton inscription au vote/);
    assert.doesNotMatch(JSON.stringify(mail), /piege|cadeau/);
    return linkIn(mail);
  });
  assert.equal(new Set(links).size, 3, 'un nouveau lien à chaque fois');
  users.removeUnconfirmed(row(email).id);
});

test('messagerie en panne ou limite d’envoi atteinte : le bureau est alerté, et les messages utiles repartent seuls', async () => {
  const transporter = getTransporter();
  const { sendMail } = transporter;
  const { retryMinutes } = config.mail;
  const { error } = console;
  const alerted = () => upkeep.alerts('fr').some((a) => a.includes('e-mails n’ont pas pu partir'));
  const decided = ['refus@test.org', 'hesitation@test.org'].map((email) => users.create({ ...FIELDS, phone: '+224 621000000', full_name: email, email, status: 'pending', password: 'tortue-verte-1', mustChangePassword: false }));
  let refused = 0;
  try {
    console.error = () => {};
    config.mail.retryMinutes = Array(50).fill(0.002); // 0,1 à 0,2 seconde
    transporter.sendMail = async () => { refused++; throw new Error('451 trop de messages cette heure-ci'); };
    assert.equal(alerted(), false);
    for (const n of [1, 2]) assert.equal((await register(visitor(), { email: `quota${n}@test.org`, full_name: `Quota ${n}` })).status, 200);
    for (const u of decided) await admin('POST', `/api/admin/users/${u.id}/status`, { status: 'rejected' });
    while (refused < 4) await new Promise((r) => setTimeout(r, 10));
    assert.equal(alerted(), true);
    // Entre-temps, l'une a déjà un autre lien, et le bureau est revenu sur une décision : ces deux messages ne servent plus
    require('../src/services/link.service').issue(row('quota2@test.org').id, 'activation');
    await admin('POST', `/api/admin/users/${decided[1].id}/status`, { status: 'pending' });
  } finally {
    transporter.sendMail = sendMail;
    console.error = error;
  }
  const mail = await waitMail('quota1@test.org', 1);
  assert.equal((await visitor()('POST', '/api/auth/link', { token: linkIn(mail) })).status, 200, 'le lien reçu en retard fonctionne');
  assert.match((await waitMail('refus@test.org', 1)).text, /n’a pas été validée/);
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(['quota1', 'refus', 'quota2', 'hesitation'].map((n) => mailsTo(`${n}@test.org`).length), [1, 1, 0, 0]);
  assert.equal(alerted(), false, 'un e-mail est reparti : plus d’alerte');
  config.mail.retryMinutes = retryMinutes;
  for (const n of [1, 2]) users.removeUnconfirmed(row(`quota${n}@test.org`).id);
  for (const u of decided) db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
});

test('une adresse déjà inscrite reçoit la même réponse ; rien ne change, seul son titulaire est prévenu', async () => {
  const existing = row('aissatou@test.org');
  const res = await register(visitor(), { email: 'aissatou@test.org', full_name: 'Usurpateur Quelconque' });
  assert.deepEqual([res.status, res.body], [200, { ok: true, email: true }]);
  assert.deepEqual(row('aissatou@test.org'), existing);
  const mail = await waitMail('aissatou@test.org', 2);
  assert.match(mail.text, /tu as déjà un compte/);
  assert.match(mail.text, /pas encore activé/); // adresse pas encore confirmée : le premier lien, ou « Mot de passe oublié ? »
  assert.doesNotMatch(mail.text, /Usurpateur/);
  assert.equal(linkIn(mail), undefined, 'aucun lien qui donnerait accès au compte');
});

test('adresse confirmée, puis document envoyé depuis « Mon compte » : le bureau valide seulement alors, et le membre est prévenu', async () => {
  const user = row('aissatou@test.org');
  const early = await admin('POST', `/api/admin/users/${user.id}/status`, { status: 'approved' });
  assert.equal(early.status, 409);
  assert.match(early.body.error, /pas encore confirmée/);

  const aissatou = client();
  const token = linkIn(mailsTo('aissatou@test.org')[0]);
  const confirmed = await aissatou('POST', '/api/auth/link/use', { token, password: 'tortue-verte-1' });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  assert.equal(confirmed.body.user.status, 'pending');
  assert.equal(confirmed.body.user.has_proof, false);
  const noDocument = await admin('POST', `/api/admin/users/${user.id}/status`, { status: 'approved' });
  assert.equal(noDocument.status, 409);
  assert.match(noDocument.body.error, /Aucun document officiel/);

  const before = storedFiles();
  const sent = await sendDocument(aissatou);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.user.has_proof, true);
  assert.equal(storedFiles(), before + 1);
  const { users: list } = (await admin('GET', '/api/admin/users?status=pending')).body;
  assert.equal(list.find((u) => u.id === user.id).self_registered, 1);
  assert.equal((await admin('POST', `/api/admin/users/${user.id}/status`, { status: 'approved' })).status, 200);
  assert.ok(row('aissatou@test.org').approved_at);
  const mail = await waitMail('aissatou@test.org', 3);
  assert.match(mail.subject, /est validé/);
  assert.equal((await aissatou('GET', '/api/auth/me')).body.user.status, 'approved');
});

test('scrutins, candidats, résultats et procès-verbal : seulement une fois le compte validé par le bureau', async () => {
  const day = (n) => new Date(Date.now() + n * 24 * 3600e3);
  const move = (id, start, end) => db.prepare('UPDATE elections SET starts_at = ?, ends_at = ? WHERE id = ?').run(day(start).toISOString(), day(end).toISOString(), id);
  const create = (title) => elections.create({ title, description: '', candidacyEndsAt: null, startsAt: day(1), endsAt: day(2), positions: [{ title: 'Président', seats: 1 }] });
  const [open, closed] = [create('Vote ouvert'), create('Vote clos')];
  move(open, -1, 1);
  move(closed, -3, -1);
  const pages = ['/api/elections', `/api/elections/${open}`, `/api/elections/${closed}`, `/api/elections/${closed}/proces-verbal.pdf`];
  const statuses = async (who) => Promise.all(pages.map(async (url) => (await who('GET', url)).status));
  const refused = async (who, message) => {
    assert.deepEqual(await statuses(who), [403, 403, 403, 403]);
    for (const [method, url, body] of [['GET', pages[1]], ['POST', `${pages[1]}/vote`, { choices: {} }], ['POST', `${pages[1]}/candidacy`, { program: 'x'.repeat(40) }]]) {
      const res = await who(method, url, body);
      assert.equal(res.status, 403, url);
      assert.deepEqual(Object.keys(res.body), ['error'], 'le refus ne donne rien du scrutin');
      assert.match(res.body.error, message);
    }
  };

  // N'importe qui peut s'inscrire et confirmer une adresse : cela n'ouvre que « Mon compte »
  await register(visitor(), { email: 'curieux@test.org', full_name: 'Curieux Inconnu' });
  const curious = client();
  const token = linkIn(await waitMail('curieux@test.org', 1));
  assert.equal((await curious('POST', '/api/auth/link/use', { token, password: 'tortue-verte-1' })).status, 200);
  const { id } = row('curieux@test.org');
  await refused(curious, /pas encore été validé/);
  // Demande de document : ni droit de vote promis, ni liste de documents écrite dans le code
  assert.equal((await admin('POST', `/api/admin/users/${id}/proof-request`, { reason: 'Carte illisible' })).status, 200);
  const request = mailsTo('curieux@test.org').at(-1).text;
  assert.ok(request.includes(organisation.documents_acceptes.fr), request);
  assert.match(request, /ne peut être validé qu’après la vérification/);
  assert.doesNotMatch(request, /droit de vote/);
  assert.equal((await sendDocument(curious)).status, 200);
  await refused(curious, /pas encore été validé/); // document envoyé, décision pas encore prise

  const decide = async (status) => assert.equal((await admin('POST', `/api/admin/users/${id}/status`, { status })).status, 200);
  await decide('approved');
  assert.deepEqual(await statuses(curious), [200, 200, 200, 200]);
  await decide('rejected');
  await refused(curious, /a été refusé/);
  assert.deepEqual(await statuses(admin), [200, 200, 200, 200]);
  for (const election of [open, closed]) db.prepare('DELETE FROM elections WHERE id = ?').run(election);
});

test('un refus est annoncé au membre qui a confirmé son adresse, jamais à une adresse non vérifiée', async () => {
  await register(visitor(), { email: 'jamais@test.org', full_name: 'Jamais Confirmé' });
  await waitMail('jamais@test.org', 1);
  assert.equal((await admin('POST', `/api/admin/users/${row('jamais@test.org').id}/status`, { status: 'rejected' })).status, 200);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(mailsTo('jamais@test.org').length, 1);
  // Compte refusé : une nouvelle inscription avec cette adresse ne lui écrit pas non plus
  await register(visitor(), { email: 'jamais@test.org', full_name: 'Jamais Confirmé' });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(mailsTo('jamais@test.org').length, 1);
});

test('le bureau crée ou importe des comptes : en attente du document, validés seulement avec lui', async () => {
  const created = await admin('POST', '/api/admin/members', { ...FIELDS, full_name: 'Boubacar Créé', email: 'cree@test.org' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.user.status, 'pending');
  const id = created.body.user.id;
  const refused = await admin('POST', `/api/admin/users/${id}/status`, { status: 'approved' });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Aucun document officiel/);

  const member = client();
  assert.equal((await member('POST', '/api/auth/link/use', { token: linkIn(mailsTo('cree@test.org').at(-1)), password: 'tortue-verte-1' })).status, 200);
  const onlyNumber = new FormData();
  onlyNumber.append('student_id', 'WHU2024');
  const res = await member('POST', '/api/auth/proof', onlyNumber);
  assert.equal(res.status, 400, 'le numéro seul ne suffit plus');
  assert.match(res.body.error, /document officiel/);
  const withDocument = new FormData();
  withDocument.append('proof', new Blob([PDF]), 'badge.pdf');
  assert.equal((await member('POST', '/api/auth/proof', withDocument)).status, 200);
  assert.equal((await admin('POST', `/api/admin/users/${id}/status`, { status: 'approved' })).status, 200);

  // Import Excel : même règle
  const template = await admin('GET', '/api/admin/members/template');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(template.body);
  wb.getWorksheet('Membres').getRow(2).values = ['Mariama Importée', 'importee@test.org', 'Étudiant', '', 'Peking University', '', '+224 621000001'];
  const form = new FormData();
  form.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'membres.xlsx');
  const imported = await admin('POST', '/api/admin/members/import', form);
  assert.equal(imported.status, 201, JSON.stringify(imported.body));
  assert.equal(row('importee@test.org').status, 'pending');
  // Le modèle Excel nomme le numéro comme organisation.json
  assert.ok(wb.getWorksheet('Membres').getRow(1).values.includes(organisation.matricule.fr));
  assert.ok(!wb.getWorksheet('Membres').getRow(1).values.some((h) => /^Pays/.test(h)), 'colonne Pays alors que le pays n’est pas demandé');
  // Son mode d'emploi dit comment écrire le nom, et que chaque membre enverra son document après l'activation
  const help = [];
  wb.worksheets[1].eachRow((r) => help.push(String(r.getCell(1).value)));
  assert.ok(help.includes(`• Nom complet : ${organisation.aide_nom.fr}.`), help.join('\n'));
  assert.ok(help.some((l) => l.includes('chaque membre envoie un document officiel') && l.includes(organisation.documents_acceptes.fr)));
  assert.ok(!help.some((l) => l.startsWith('• Pays')), 'consigne sur le pays alors qu’il n’est pas demandé');
});

test('une inscription jamais confirmée disparaît ; le bureau peut aussi la supprimer', async () => {
  await register(visitor(), { email: 'oubli@test.org', full_name: 'Oubli Total' });
  await register(visitor(), { email: 'relance@test.org', full_name: 'Lien Renvoyé' });
  await waitMail('oubli@test.org', 1); // le lien est créé juste après la réponse
  await waitMail('relance@test.org', 1);
  const [oubli, relance] = [row('oubli@test.org'), row('relance@test.org')];
  // Huit jours plus tard : le lien de l'une a expiré ; l'autre a reçu un nouveau lien du bureau, encore valable
  db.prepare("UPDATE users SET created_at = datetime('now', '-8 days') WHERE id IN (?, ?)").run(oubli.id, relance.id);
  db.prepare("UPDATE account_links SET expires_at = '2000-01-01T00:00:00.000Z' WHERE user_id IN (?, ?)").run(oubli.id, relance.id);
  assert.equal((await admin('POST', `/api/admin/users/${relance.id}/activation-link`, {})).status, 200);
  upkeep.run();
  assert.equal(row('oubli@test.org'), undefined);
  assert.ok(row('relance@test.org'), 'lien encore valable : gardée');
  const line = db.prepare("SELECT * FROM audit_log WHERE action = 'system.register_delete' ORDER BY id DESC").get();
  assert.match(line.details, /oubli@test\.org/);
  // Un compte confirmé, même ancien, n'est jamais supprimé
  db.prepare("UPDATE users SET created_at = datetime('now', '-30 days') WHERE email = 'aissatou@test.org'").run();
  upkeep.run();
  assert.ok(row('aissatou@test.org'));

  // Le bureau supprime une inscription fantaisiste sans attendre ; jamais un compte confirmé
  assert.equal((await admin('DELETE', `/api/admin/users/${relance.id}/registration`)).status, 200);
  assert.equal(row('relance@test.org'), undefined);
  assert.equal((await admin('DELETE', `/api/admin/users/${row('aissatou@test.org').id}/registration`)).status, 409);
  assert.equal(users.removeUnconfirmed(row('aissatou@test.org').id), false, 'la base refuse aussi');
  assert.ok(row('aissatou@test.org'));
});

test('trop d’inscriptions non confirmées : le formulaire attend, et le bureau est alerté', async () => {
  const filler = [];
  while (users.unconfirmedCount() < config.security.maxUnconfirmedRegistrations) {
    const n = filler.length;
    filler.push(users.create({ ...FIELDS, phone: '+224 621000000', full_name: `Remplissage ${n}`, email: `plein${n}@test.org`, status: 'pending', selfRegistered: true }));
  }
  const res = await register(visitor(), { email: 'en-trop@test.org', full_name: 'En Trop' });
  assert.equal(res.status, 503);
  assert.equal(row('en-trop@test.org'), undefined);
  assert.ok(upkeep.alerts('fr').some((a) => a.includes('formulaire d’inscription est suspendu')));
  for (const u of filler) users.removeUnconfirmed(u.id);
  assert.ok(!upkeep.alerts('fr').some((a) => a.includes('formulaire d’inscription est suspendu')));
});

test('le message de confirmation suit la langue choisie sur le site', async () => {
  await register(visitor({ 'X-Lang': 'en' }), { email: 'english@test.org', full_name: 'English Speaker' });
  const mail = await waitMail('english@test.org', 1);
  assert.equal(row('english@test.org').lang, 'en');
  assert.match(mail.text, /^Hello,/);
  assert.doesNotMatch(mail.text, /Bonjour/);
});

test('un incident pendant l’enregistrement ne crée rien et n’envoie aucun e-mail', async () => {
  const realCreate = users.create;
  const { error } = console;
  try {
    console.error = () => {}; // l'erreur 500 provoquée ici est attendue
    users.create = () => { throw new Error('disque plein'); };
    assert.equal((await register(visitor(), { email: 'incident@test.org', full_name: 'Incident Disque' })).status, 500);
  } finally {
    users.create = realCreate;
    console.error = error;
  }
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(row('incident@test.org'), undefined);
  assert.equal(mailsTo('incident@test.org').length, 0);
});
