// Journal du bureau : chaque décision et sa ligne au journal sont enregistrées ensemble, ou pas du tout.
// Pour CHAQUE route qui modifie quelque chose : on empêche d'abord l'écriture au journal (la décision doit être annulée en
// entier, sans e-mail envoyé), puis on recommence normalement et on contrôle la ligne : auteur, action, cible et motif.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-test-'));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_TRANSPORT: 'memory' });
const { db, transaction } = require('../src/database/connection');
const users = require('../src/services/user.service');
const members = require('../src/services/member.service');
const documents = require('../src/services/document.service');
const { outbox } = require('../src/services/mail.service');

const iso = (hours) => new Date(Date.now() + hours * 3600e3).toISOString();
const PASSWORD = 'tortue-verte-1';
let base;
let server;
let admin;
let second;

async function signIn(email) {
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return async (method, url, body) => {
    const form = body instanceof FormData;
    const r = await fetch(base + url, { method, headers: { cookie, ...(form ? {} : { 'Content-Type': 'application/json' }) }, body: form ? body : JSON.stringify(body || {}) });
    return { status: r.status, body: await r.json() };
  };
}

const passwordHash = users.hashPassword(PASSWORD);
const person = (full_name, email, extra) => users.create({ full_name, email, university: 'Peking University', city: 'Beijing', phone: '+86 13800138000',
  passwordHash, mustChangePassword: false, member_since: '2020-01-01', ...extra });

before(async () => {
  server = require('../src/app').createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const n of ['Première', 'Seconde']) person(`${n} Admin`, `${n[0].toLowerCase()}@journal.test`, { role: 'admin' });
  admin = { name: 'Première Admin', call: await signIn('p@journal.test') };
  second = { name: 'Seconde Admin', call: await signIn('s@journal.test') };
});
after(() => server.close());

/** Tout le contenu de la base (les documents sont contrôlés à part). */
const snapshot = () => JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
  .map(({ name }) => [name, db.prepare(`SELECT * FROM ${name}`).all()]));
const journal = () => db.prepare('SELECT * FROM audit_log ORDER BY id').all();
const last = (table) => db.prepare(`SELECT MAX(id) AS id FROM ${table}`).get().id;
const files = () => fs.readdirSync(documents.UPLOAD_DIR).sort().join();

const done = new Set();
/**
 * Une décision, d'abord sans journal possible, puis normalement. `expected` : textes attendus dans la première ligne (cible,
 * motif) ; `count` : nombre de lignes attendues.
 */
async function decision(who, method, url, body, action, expected, count = 1) {
  const [state, mails, uploads] = [snapshot(), outbox.length, files()];
  db.exec("CREATE TEMP TRIGGER panne BEFORE INSERT ON main.audit_log BEGIN SELECT RAISE(ABORT, 'journal indisponible'); END");
  const { error } = console;
  console.error = () => {}; // l'erreur 500 provoquée ici est attendue
  let refused;
  try { refused = await who.call(method, url, body); } finally { console.error = error; db.exec('DROP TRIGGER panne'); }
  assert.equal(refused.status, 500, `${action} : accepté sans journal`);
  assert.equal(snapshot(), state, `${action} : la décision est restée sans ligne au journal`);
  assert.equal(outbox.length, mails, `${action} : e-mail envoyé pour une décision annulée`);
  assert.equal(files(), uploads, `${action} : document touché par une décision annulée`);

  const start = journal().length;
  const res = await who.call(method, url, body);
  assert.ok(res.status < 300, `${action} : ${res.status} ${JSON.stringify(res.body)}`);
  const lines = journal().slice(start);
  assert.deepEqual(lines.map((l) => l.action), Array(count).fill(action));
  assert.equal(lines[0].actor_name, who.name);
  assert.equal(lines[0].actor_id, users.findByEmail(`${who.name[0].toLowerCase()}@journal.test`).id);
  for (const text of expected) assert.ok(lines[0].details.includes(text), `${action} : « ${text} » absent de « ${lines[0].details} »`);
  done.add(`${method} ${url.replace('/api/admin', '').replace(/\/\d+/g, '/:id')}`);
  return res.body;
}

test('journal : chaque décision et sa ligne sont enregistrées ensemble, avec auteur, cible et motif', async () => {
  const D = (...args) => decision(admin, ...args);
  const form = { member_type: 'student', university: 'Peking University', city: 'Beijing', phone: '+86 13800138000', member_since: '2020-01-01' };

  // Comptes
  const { user } = await D('POST', '/api/admin/members', { ...form, full_name: 'Aïcha Bah', email: 'aicha@journal.test' }, 'member.create', ['Aïcha Bah', 'aicha@journal.test']);
  await D('POST', `/api/admin/users/${user.id}/activation-link`, {}, 'member.activation_link', ['Aïcha Bah']);
  await D('POST', `/api/admin/users/${user.id}`, { ...form, full_name: 'Aïcha Barry', email: 'aicha@journal.test' }, 'member.update', ['Aïcha Bah', 'Aïcha Barry']);
  await D('POST', `/api/admin/users/${user.id}/status`, { status: 'rejected' }, 'member.status', ['Aïcha Barry', 'refusé']);
  const visitor = users.create({ ...form, full_name: 'Visiteur Pressé', email: 'presse@journal.test', status: 'pending', selfRegistered: true,
    proof: documents.store({ buffer: Buffer.from('essai'), mime: 'application/pdf', ext: 'pdf' }) });
  await D('DELETE', `/api/admin/users/${visitor.id}/registration`, {}, 'member.register_delete', ['Visiteur Pressé', 'presse@journal.test']);
  assert.ok(!fs.existsSync(documents.pathOf(visitor.proof_file)));
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await members.buildTemplate('fr'));
  const head = members.COLUMNS.map(([key]) => key);
  const line = { ...form, full_name: 'Ibrahima Sow', email: 'ibrahima@journal.test', member_type: 'Étudiant' };
  head.forEach((key, i) => { wb.worksheets[0].getCell(2, i + 1).value = line[key] || ''; });
  const upload = new FormData();
  upload.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'membres.xlsx');
  await D('POST', '/api/admin/members/import', upload, 'member.import', ['1 compte', 'Ibrahima Sow']);

  // Documents
  const [mamadou, fanta] = [person('Mamadou Diallo', 'mamadou@journal.test'), person('Fanta Camara', 'fanta@journal.test')];
  db.prepare('UPDATE users SET approved_at = ?').run(iso(-48));
  await D('POST', `/api/admin/users/${mamadou.id}/proof-request`, { reason: 'Photo illisible' }, 'member.proof_request', ['Mamadou Diallo', 'Photo illisible']);
  await D('DELETE', `/api/admin/users/${mamadou.id}/proof-request`, {}, 'member.proof_request_cancel', ['Mamadou Diallo']);
  const giveProof = (u) => users.updateProof(u.id, { proof: documents.store({ buffer: Buffer.from('essai'), mime: 'application/pdf', ext: 'pdf' }) });
  giveProof(mamadou);
  const stored = documents.pathOf(users.findById(mamadou.id).proof_file);
  await D('DELETE', `/api/admin/users/${mamadou.id}/proof`, {}, 'member.proof_delete', ['Mamadou Diallo']);
  assert.ok(!fs.existsSync(stored));
  [mamadou, fanta].forEach(giveProof);

  // Scrutins et candidatures
  const plan = (title) => ({ title, starts_at: iso(2), ends_at: iso(4), positions: [{ title: 'Trésorier', seats: 1 }] });
  await D('POST', '/api/admin/elections', plan('À supprimer'), 'election.create', ['À supprimer', 'Trésorier']);
  await D('DELETE', `/api/admin/elections/${last('elections')}`, {}, 'election.delete', ['À supprimer']);
  const { id } = (await admin.call('POST', '/api/admin/elections', plan('Bureau 2027'))).body;
  const position = last('positions');
  await D('POST', `/api/admin/elections/${id}/candidates`, { user_id: mamadou.id, position_id: position }, 'candidate.add', ['Mamadou Diallo', 'Trésorier', 'Bureau 2027']);
  db.prepare("INSERT INTO candidates (election_id, position_id, user_id, name, program) VALUES (?, ?, ?, 'Fanta Camara', '')").run(id, position, fanta.id);
  await D('POST', `/api/admin/candidates/${last('candidates')}/status`, { status: 'approved', note: 'Dossier complet' }, 'candidacy.review', ['Fanta Camara', 'Bureau 2027', 'Dossier complet']);

  // Rappel : inscrit avant l'envoi des e-mails, puis une seconde ligne avec leur nombre
  const mails = outbox.length;
  await D('POST', `/api/admin/elections/${id}/reminder`, {}, 'election.reminder', ['Bureau 2027', 'membre(s) validé(s)'], 2);
  assert.ok(outbox.length > mails);
  assert.match(journal().at(-1).details, new RegExp(`${outbox.length - mails} e-mail`));

  // Double validation : la demande par une personne, la confirmation ou le refus par une autre
  db.prepare('UPDATE elections SET starts_at = ? WHERE id = ?').run(iso(-1), id);
  require('../src/services/election.service').freezeOpenedElections();
  const close = `/api/admin/elections/${id}/close`;
  await D('POST', close, { reason: 'Panne annoncée' }, 'election.close_request', ['Bureau 2027', 'Panne annoncée']);
  await decision(second, 'DELETE', `/api/admin/approvals/${last('approvals')}`, {}, 'approval.dismiss', ['Bureau 2027', 'Première Admin']);
  await D('POST', `/api/admin/users/${mamadou.id}`, { ...form, full_name: 'Mamadou Diallo', email: 'nouveau@journal.test', email_reason: 'Boîte perdue' }, 'member.email_request', ['Mamadou Diallo', 'nouveau@journal.test', 'Boîte perdue']);
  await decision(second, 'POST', `/api/admin/approvals/${last('approvals')}/confirm`, {}, 'member.email', ['Mamadou Diallo', 'nouveau@journal.test', 'Première Admin', 'Boîte perdue']);
  for (const [voter, candidate] of [[mamadou, 'Mamadou Diallo'], [fanta, 'Fanta Camara']]) {
    const chosen = db.prepare('SELECT id FROM candidates WHERE election_id = ? AND name = ?').get(id, candidate).id;
    require('../src/services/election.service').castVote(users.findById(voter.id), id, { [position]: [chosen] });
  }
  assert.equal((await admin.call('POST', close, { reason: 'Tous ont voté' })).status, 202);
  await decision(second, 'POST', `/api/admin/approvals/${last('approvals')}/confirm`, {}, 'election.close', ['Bureau 2027', 'Première Admin', 'Tous ont voté']);
  await D('POST', `/api/admin/elections/${id}/runoff`, { position_id: position, starts_at: iso(24), ends_at: iso(48) }, 'election.runoff', ['Trésorier', 'Mamadou Diallo', 'Fanta Camara']);

  // Toutes les routes qui modifient quelque chose sont passées par ce contrôle
  const routes = require('../src/routes/admin.routes').stack.filter((l) => l.route)
    .flatMap((l) => Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route.path}`)).filter((r) => !r.startsWith('GET'));
  assert.equal(routes.length, 18);
  assert.deepEqual(routes.filter((r) => !done.has(r)), []);
});

test('décision impossible à valider, ou disque plein : tout est annulé, et la suivante est enregistrée', () => {
  const state = snapshot();
  const write = (details) => db.prepare("INSERT INTO audit_log (actor_name, action, details) VALUES ('Essai', 'essai', ?)").run(details);
  // L'erreur n'arrive qu'au dernier instant, à la validation (clé étrangère contrôlée à ce moment-là)
  assert.throws(() => transaction(() => {
    write('avant');
    db.exec('PRAGMA defer_foreign_keys = ON');
    db.prepare('INSERT INTO participations (user_id, election_id) VALUES (0, 0)').run();
  }), /FOREIGN KEY/);
  assert.equal(snapshot(), state);
  // Plus aucune place pour agrandir la base
  db.exec(`PRAGMA max_page_count = ${db.prepare('PRAGMA page_count').get().page_count}`);
  try { assert.throws(() => transaction(() => write('x'.repeat(1e6))), /full/); } finally { db.exec('PRAGMA max_page_count = 1073741823'); }
  assert.equal(snapshot(), state);
  transaction(() => write('après'));
  assert.equal(journal().at(-1).details, 'après');
});
