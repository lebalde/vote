// Points relevés par les relectures internes avant publication : chacun est vérifié ici pour ne jamais revenir.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-test-'));
Object.assign(process.env, { DATA_DIR: tmp, ADMIN_PASSWORD: 'AdminTest123', ADMIN_EMAIL: 'admin@audit.test', MAIL_TRANSPORT: 'memory' });
// Variante sans document exigé de chaque membre (organisation.json : « document_membre ») ; la configuration réelle de
// l'organisme est vérifiée par tests/inscription.test.js
require('./organisation-variante')({ document_membre: false });

const { db } = require('../src/database/connection');
const users = require('../src/services/user.service');
const h = (n) => new Date(Date.now() + n * 3600e3).toISOString();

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
  return async (method, url, json) => {
    const res = await fetch(base + url, {
      method, headers: { cookie, 'Content-Type': 'application/json' },
      body: json ? JSON.stringify(json) : method === 'GET' ? undefined : '{}',
    });
    const c = res.headers.get('set-cookie');
    if (c) cookie = c.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}

const admin = client();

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

const N = 24;
const members = [];
let electionId;
let positionId;
let candidates;

/** N membres validés, un scrutin ouvert, trois candidats ; chacun vote dans un ordre aléatoire. */
test('mise en place : un scrutin ouvert et des votes dans un ordre aléatoire', async () => {
  assert.equal((await admin('POST', '/api/auth/login', { email: 'admin@audit.test', password: 'AdminTest123' })).status, 200);
  for (let i = 0; i < N; i++) {
    members.push(users.create({ full_name: `Membre ${i}`, email: `m${i}@audit.test`, university: 'U', city: 'C',
      phone: '+224 621000000', password: 'tortue-verte-1', mustChangePassword: false }));
  }
  const created = await admin('POST', '/api/admin/elections', { title: 'Audit', starts_at: h(1), ends_at: h(48), positions: [{ title: 'Président', seats: 1 }] });
  assert.equal(created.status, 201);
  electionId = created.body.id;
  positionId = db.prepare('SELECT id FROM positions WHERE election_id = ?').get(electionId).id;
  candidates = ['A', 'B', 'C'].map((name) => Number(db.prepare(
    "INSERT INTO candidates (election_id, position_id, name, status) VALUES (?, ?, ?, 'approved')").run(electionId, positionId, name).lastInsertRowid));
  db.prepare("UPDATE users SET approved_at = ? WHERE role = 'member'").run(h(-3));
  db.prepare('UPDATE elections SET starts_at = ? WHERE id = ?').run(h(-1), electionId);

  for (const m of [...members].sort(() => Math.random() - 0.5)) {
    const voter = client();
    await voter('POST', '/api/auth/login', { email: m.email, password: 'tortue-verte-1' });
    const res = await voter('POST', `/api/elections/${electionId}/vote`, { choices: { [positionId]: [candidates[m.id % 3]] } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
});

// Petit scrutin (une page par table) ; secret.test.js vérifie le fichier entier sur plusieurs pages
test("secret du vote, petit scrutin : bulletins et participations sont rangés par clé, pas par ordre d'arrivée", () => {
  // Lecture brute du fichier, comme le ferait quelqu'un qui en obtient une copie
  const buf = fs.readFileSync(path.join(tmp, 'vote.db'));
  const pageSize = buf.readUInt16BE(16);
  const offsets = (table) => {
    const page = db.prepare('SELECT rootpage FROM sqlite_master WHERE name = ?').get(table).rootpage;
    const at = (page - 1) * pageSize;
    assert.equal(buf[at], 10, `${table} : une seule page feuille attendue pour ce test`);
    const n = buf.readUInt16BE(at + 3);
    return Array.from({ length: n }, (_, i) => buf.readUInt16BE(at + 8 + 2 * i));
  };
  // Lignes écrites dans l'ordre de leur clé (identifiant aléatoire, numéro de membre) : positions strictement décroissantes
  for (const table of ['ballots', 'participations']) {
    const pos = offsets(table);
    assert.equal(pos.length, N);
    assert.ok(pos.every((p, i) => i === 0 || p < pos[i - 1]), `${table} : ordre physique différent de l'ordre des clés`);
  }
  // Journal WAL vidé : il ne conserve pas les transactions de vote dans l'ordre
  const wal = path.join(tmp, 'vote.db-wal');
  assert.ok(!fs.existsSync(wal) || fs.statSync(wal).size === 0);
});

test("le nombre d'inscrits et l'empreinte des résultats ne changent plus après l'ouverture", async () => {
  const read = async () => (await admin('GET', `/api/elections/${electionId}`)).body.election;
  await closeVote(electionId);
  const before = await read();
  assert.equal(before.results.registered, N);
  assert.equal(before.results.voters, N);
  // Le bureau refuse un membre, puis le valide de nouveau : les résultats publiés restent identiques
  assert.equal((await admin('POST', `/api/admin/users/${members[0].id}/status`, { status: 'rejected' })).status, 200);
  assert.equal((await admin('POST', `/api/admin/users/${members[0].id}/status`, { status: 'approved' })).status, 200);
  const afterChange = await read();
  assert.deepEqual(afterChange.results, before.results);
  assert.equal(afterChange.results_hash ?? null, before.results_hash ?? null);
});

test('un scrutin qui a reçu des votes ne peut pas être supprimé', async () => {
  const res = await admin('DELETE', `/api/admin/elections/${electionId}`);
  assert.equal(res.status, 400);
  assert.ok(db.prepare('SELECT 1 FROM elections WHERE id = ?').get(electionId));
});

test("dates d'un scrutin : ni dans le passé, ni dans un futur absurde", async () => {
  const create = (starts_at, ends_at) => admin('POST', '/api/admin/elections', { title: 'Dates', starts_at, ends_at, positions: [{ title: 'P', seats: 1 }] });
  assert.equal((await create('1970-01-01T00:00:00Z', h(48))).status, 400);
  assert.equal((await create(h(1), '+010000-01-01T00:00:00Z')).status, 400);
  assert.equal((await create(h(-0.05), h(-0.01))).status, 400);
  assert.equal((await create(h(-0.01), h(1))).status, 400);
  assert.equal((await create(h(1), h(48))).status, 201);
});

test('indicatif mal formé : erreur 400, jamais de plantage', async () => {
  const res = await admin('POST', '/api/admin/members', { full_name: 'X', email: 'x@audit.test', university: 'U', phone_code: {}, phone: '621000000' });
  assert.equal(res.status, 400);
});

test("compte d'avant les liens (mot de passe provisoire) : l'identité de l'organisme reste lisible", async () => {
  const created = await admin('POST', '/api/admin/members', { full_name: 'Nouveau', email: 'nouveau@audit.test', university: 'U', phone_code: '+224', phone: '621000001' });
  // Comme un compte créé avec l'ancienne version : mot de passe provisoire, à changer à la connexion
  const users = require('../src/services/user.service');
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(users.hashPassword('provisoire-1'), created.body.user.id);
  const fresh = client();
  await fresh('POST', '/api/auth/login', { email: 'nouveau@audit.test', password: 'provisoire-1' });
  assert.equal((await fresh('GET', '/api/organisation')).status, 200);
  assert.equal((await fresh('GET', '/api/elections')).status, 403);
});

// ---------- Second passage de l'audit ----------

test("un autre programme qui lit la base retarde sa réécriture, qui reprend seule dès qu'il la libère", async () => {
  const { DatabaseSync } = require('node:sqlite');
  const { compact } = require('../src/database/connection');
  const wal = path.join(tmp, 'vote.db-wal');
  const reader = new DatabaseSync(path.join(tmp, 'vote.db'), { readOnly: true });
  reader.exec('BEGIN');
  reader.prepare('SELECT COUNT(*) FROM users').get(); // lecture en cours, comme une sauvegarde ou un outil SQLite
  const warn = console.warn;
  console.warn = () => {};
  db.prepare("INSERT INTO audit_log (actor_name, action, details) VALUES ('Test', 'test.wal', 'x')").run();
  assert.equal(compact(), false); // journal encore lu : réécriture différée, sans erreur
  console.warn = warn;
  assert.ok(fs.statSync(wal).size > 0);
  reader.exec('COMMIT');
  reader.close();
  await new Promise((r) => setTimeout(r, 2600)); // nouvel essai automatique toutes les 2 secondes
  assert.equal(fs.statSync(wal).size, 0);
});

test("des échecs de connexion depuis une adresse ne bloquent pas le membre ailleurs", async () => {
  const from = (ip) => (json) => fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(json) });
  const attacker = from('203.0.113.7');
  const statuses = [];
  for (let i = 0; i < 15; i++) statuses.push((await attacker({ email: 'm1@audit.test', password: 'mauvais-mot' })).status);
  assert.equal(statuses.filter((s) => s === 401).length, 10);
  assert.equal(statuses.at(-1), 429);
  assert.equal((await from('198.51.100.9')({ email: 'm1@audit.test', password: 'tortue-verte-1' })).status, 200);
});

test('se déconnecter rend la session inutilisable, même avec une copie du cookie', async () => {
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'm2@audit.test', password: 'tortue-verte-1' }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const me = async () => (await (await fetch(`${base}/api/auth/me`, { headers: { cookie } })).json()).user;
  assert.equal((await me()).email, 'm2@audit.test');
  await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(await me(), null);
});

test('limite de 72 octets appliquée aussi à la connexion', async () => {
  const password = 'é'.repeat(36);
  const user = { password_hash: users.hashPassword(password) };
  assert.equal(await users.checkPassword(user, password), true);
  assert.equal(await users.checkPassword(user, password + 'X'), false);
});

test('mot de passe de plus de 72 octets refusé (bcrypt ne lirait pas la fin)', async () => {
  const m = client();
  await m('POST', '/api/auth/login', { email: 'm3@audit.test', password: 'tortue-verte-1' });
  assert.equal((await m('POST', '/api/auth/password', { current: 'tortue-verte-1', next: `${'a'.repeat(72)}X` })).status, 400);
});

test('un compte refusé par le bureau ne consulte plus les scrutins', async () => {
  const m = client();
  await m('POST', '/api/auth/login', { email: 'm4@audit.test', password: 'tortue-verte-1' });
  assert.equal((await m('GET', '/api/elections')).status, 200);
  await admin('POST', `/api/admin/users/${members[4].id}/status`, { status: 'rejected' });
  assert.equal((await m('GET', '/api/elections')).status, 403);
});

test('pendant un vote, le bureau ne peut retirer personne de la liste des votants', async () => {
  const add = (email) => users.create({ full_name: 'Liste Test', email, university: 'U', city: 'C', phone: '+224 621000000', password: 'tortue-verte-1', mustChangePassword: false });
  const voter = add('liste@audit.test');
  const late = add('tardif@audit.test');
  const { id } = (await admin('POST', '/api/admin/elections', { title: 'Liste', starts_at: h(1), ends_at: h(48), positions: [{ title: 'Président', seats: 1 }] })).body;
  db.prepare('UPDATE users SET approved_at = ? WHERE id = ?').run(h(-3), voter.id);
  const status = async (user, value) => (await admin('POST', `/api/admin/users/${user.id}/status`, { status: value })).status;
  assert.equal(await status(voter, 'approved'), 200); // déjà validé : la date de validation ne bouge pas
  db.prepare('UPDATE elections SET starts_at = ? WHERE id = ?').run(h(-1), id);

  assert.equal(await status(voter, 'rejected'), 409);
  assert.equal(await status(voter, 'pending'), 409);
  const m = client();
  await m('POST', '/api/auth/login', { email: 'liste@audit.test', password: 'tortue-verte-1' });
  assert.equal((await m('POST', `/api/elections/${id}/vote`, { choices: { [db.prepare('SELECT id FROM positions WHERE election_id = ?').get(id).id]: [] } })).status, 200);
  assert.equal(await status(late, 'rejected'), 200); // validé après l'ouverture : il n'était pas sur la liste

  await closeVote(id);
  assert.equal(await status(voter, 'rejected'), 200);
});

test('double validation : une demande ne peut être confirmée que par un autre administrateur', async () => {
  const { id } = (await admin('POST', '/api/admin/elections', { title: 'Double', starts_at: h(1), ends_at: h(48), positions: [{ title: 'Président', seats: 1 }] })).body;
  const voter = users.create({ full_name: 'Votant Double', email: 'double@audit.test', university: 'U', city: 'C', phone: '+224 621000000' }); // jamais activé
  db.prepare('UPDATE users SET approved_at = ? WHERE id = ?').run(h(-3), voter.id);
  const close = (reason) => admin('POST', `/api/admin/elections/${id}/close`, { reason });
  assert.equal((await close('x')).status, 400); // vote pas encore ouvert
  db.prepare('UPDATE elections SET starts_at = ? WHERE id = ?').run(h(-1), id);
  const phase = async () => (await admin('GET', `/api/elections/${id}`)).body.election.phase;
  const other = await secondAdmin();
  const pending = async () => (await other('GET', '/api/admin/approvals')).body.approvals;

  assert.equal((await close(' ')).status, 400); // motif obligatoire
  assert.equal((await close('Panne générale')).status, 202);
  assert.equal((await close('Encore')).status, 409); // une seule demande à la fois
  const [request] = await pending();
  assert.deepEqual([request.kind, request.reason, request.mine], ['election.close', 'Panne générale', false]);
  assert.equal((await admin('POST', `/api/admin/approvals/${request.id}/confirm`)).status, 403); // pas l'auteur
  const member = client();
  await member('POST', '/api/auth/login', { email: 'm6@audit.test', password: 'tortue-verte-1' });
  assert.equal((await member('POST', `/api/admin/approvals/${request.id}/confirm`)).status, 403); // ni un membre
  assert.equal(await phase(), 'open');

  assert.equal((await other('DELETE', `/api/admin/approvals/${request.id}`)).status, 200); // refusée
  assert.match((await admin('GET', '/api/admin/audit?limit=1')).body.entries[0].details, /^Demande refusée : clôture anticipée de « Double » \(demandée par /);
  assert.equal((await other('POST', `/api/admin/approvals/${request.id}/confirm`)).status, 404);
  assert.equal(await phase(), 'open');

  // Votant pendant un vote, même jamais activé : son e-mail ne change pas sur la décision d'un seul
  const fiche = { full_name: 'Votant Double', email: 'detourne@audit.test', member_type: 'student', university: 'U', city: 'C', phone_code: '+224', phone: '621000000', email_reason: 'Erreur de saisie' };
  assert.equal((await admin('POST', `/api/admin/users/${voter.id}`, fiche)).body.approval_needed, true);
  assert.equal(users.findById(voter.id).email, 'double@audit.test');

  // Demande expirée : plus confirmable
  const [email] = await pending();
  db.prepare('UPDATE approvals SET expires_at = ? WHERE id = ?').run(h(-1), email.id);
  assert.equal((await other('POST', `/api/admin/approvals/${email.id}/confirm`)).status, 404);

  // Deux confirmations simultanées : une seule est appliquée
  assert.equal((await close('Accord du bureau')).status, 202);
  const [last] = await pending();
  const both = await Promise.all([1, 2].map(() => other('POST', `/api/admin/approvals/${last.id}/confirm`)));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 404]);
  assert.equal(await phase(), 'closed');

  // Un seul administrateur actif : la demande est impossible, et le message dit quoi faire
  db.prepare("UPDATE users SET status = 'rejected' WHERE email = 'second@admin.test'").run();
  const alone = await admin('POST', `/api/admin/users/${voter.id}`, { ...fiche, email: 'seul@audit.test' });
  assert.equal(alone.status, 200); // vote clos, compte jamais activé : simple correction
  const activated = members[7];
  assert.equal((await admin('POST', `/api/admin/users/${activated.id}`, { ...fiche, full_name: 'Membre 7', email: 'autre7@audit.test' })).status, 409);
  db.prepare("UPDATE users SET status = 'approved' WHERE email = 'second@admin.test'").run();
});

test('administrateurs nommés : créés et désactivés depuis le serveur, chacun signe ses actions au journal', async () => {
  const { execFileSync } = require('node:child_process');
  const run = (...args) => execFileSync(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'scripts', 'admin.js'), ...args],
    { env: { ...process.env, DATA_DIR: tmp }, encoding: 'utf8' });
  const out = run('create', 'aissatou@audit.test', 'Aïssatou Bah');
  const password = out.match(/une seule fois.*: (\S+)$/m)[1];
  const aissatou = client();
  assert.equal((await aissatou('POST', '/api/auth/login', { email: 'aissatou@audit.test', password })).body.user.must_change_password, true);
  await aissatou('POST', '/api/auth/password', { current: password, next: 'MotDePasseAissatou1' });
  assert.equal((await aissatou('POST', `/api/admin/users/${members[5].id}/status`, { status: 'rejected' })).status, 200);
  const entry = (await admin('GET', '/api/admin/audit?limit=1')).body.entries[0];
  assert.equal(entry.actor_name, 'Aïssatou Bah');
  run('disable', 'aissatou@audit.test');
  assert.equal((await aissatou('GET', '/api/admin/users')).status, 403);
  assert.match(run('list'), /désactivé\s+aissatou@audit\.test/);
});

// ---------- Contre-revue de décembre 2026 ----------

test('sauvegardes : jamais deux copies du même vote en cours, dont la comparaison révélerait un choix', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-test-'));
  const copy = path.join(dir, 'vote.db');
  db.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`);
  const edit = (sql, ...args) => { const d = new DatabaseSync(copy); d.prepare(sql).run(...args); d.close(); };
  const backup = () => execFileSync(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'scripts', 'backup.js')],
    { env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });
  const files = () => fs.readdirSync(path.join(dir, 'backups')).sort();
  const partial = 'vote-pendant-scrutin.db';

  edit('UPDATE elections SET starts_at = ?, ends_at = ?', h(-2), h(-1)); // tout est clos
  edit('UPDATE elections SET ends_at = ? WHERE id = ?', h(1), electionId); // sauf ce vote, avec N votants
  backup();
  assert.deepEqual(files(), [partial]);
  edit('DELETE FROM participations WHERE election_id = ? AND user_id = ?', electionId, members[0].id);
  backup();
  assert.deepEqual(files(), [partial]); // remplacée, pas ajoutée
  const saved = new DatabaseSync(path.join(dir, 'backups', partial), { readOnly: true });
  assert.equal(saved.prepare('SELECT COUNT(*) AS n FROM participations WHERE election_id = ?').get(electionId).n, N - 1);
  saved.close();

  // Sauvegarde interrompue, puis relancée aussitôt : la copie inachevée disparaît, sauf si son programme y travaille encore
  const unfinished = (pid) => `${partial}.${pid}.tmp`;
  for (const pid of [spawnSync(process.execPath, ['--version']).pid, process.pid]) fs.writeFileSync(path.join(dir, 'backups', unfinished(pid)), '');
  backup();
  assert.deepEqual(files(), [partial, unfinished(process.pid)]);

  // Très peu de votants : une seule copie suffirait à deviner, on n'en fait pas
  edit('DELETE FROM participations WHERE election_id = ? AND user_id <> ?', electionId, members[1].id);
  const before = fs.statSync(path.join(dir, 'backups', partial)).mtimeMs;
  assert.match(backup(), /sauvegarde reportée/);
  assert.equal(fs.statSync(path.join(dir, 'backups', partial)).mtimeMs, before);

  edit('UPDATE elections SET ends_at = ? WHERE id = ?', h(-1), electionId); // clôture : la copie partielle disparaît, même inachevée
  backup();
  assert.equal(files().length, 1);
  assert.match(files()[0], /^vote-\d{8}-\d{4}\.db$/);
});

test('droits du bureau : toutes ses routes sont fermées aux visiteurs et aux membres', async () => {
  const routes = require('../src/routes/admin.routes').stack.filter((l) => l.route)
    .flatMap((l) => Object.keys(l.route.methods).map((method) => ({ method: method.toUpperCase(), path: l.route.path })));
  assert.ok(routes.length >= 20);
  const member = client();
  assert.equal((await member('POST', '/api/auth/login', { email: 'm8@audit.test', password: 'tortue-verte-1' })).status, 200);
  for (const r of routes) {
    const url = `/api/admin${r.path.replace(/:\w+/g, '1')}`;
    for (const [who, send] of [['visiteur', client()], ['membre', member]]) {
      assert.equal((await send(r.method, url)).status, 403, `${who} : ${r.method} ${url}`);
    }
  }
});

test('connexions simultanées : le site répond toujours, et un lien ne sert qu’une fois', async () => {
  const links = require('../src/services/link.service');
  const started = Date.now();
  const logins = Promise.all(Array.from({ length: 12 }, (_, i) => client()('POST', '/api/auth/login', { email: `m${i + 9}@audit.test`, password: i % 2 ? 'faux-mot-de-passe' : 'tortue-verte-1' })));
  let finished = false;
  logins.then(() => { finished = true; });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await client()('GET', '/api/auth/me')).status, 200);
  assert.equal(finished, false, `réponse reçue seulement après les connexions (${Date.now() - started} ms)`);
  assert.deepEqual((await logins).map((r) => r.status), Array.from({ length: 12 }, (_, i) => (i % 2 ? 401 : 200)));

  const token = links.issue(members[9].id, 'reset');
  const both = await Promise.all(['premierchoix1', 'secondchoix2'].map((password) => client()('POST', '/api/auth/link/use', { token, password })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);

  // Mot de passe remplacé pendant la vérification de l'ancien : pas de session
  const old = client()('POST', '/api/auth/login', { email: 'm10@audit.test', password: 'tortue-verte-1' });
  await new Promise((r) => setTimeout(r, 30));
  users.updatePassword(members[10].id, users.hashPassword('nouveaumotdepasse'));
  assert.equal((await old).status, 401);
});
