// Secret du vote sur le fichier entier, avec assez de votants pour remplir plusieurs pages SQLite.
// Principe : on prend le fichier laissé par l'application, on efface les votes et on remet LES MÊMES dans un autre ordre.
// Si le contenu obtenu est identique, il ne dépend pas de ces ordres d'arrivée. La comparaison porte sur tout le fichier, sauf
// trois champs de l'en-tête SQLite (12 octets : compteurs d'écritures). Les ordres essayés sont tirés au hasard : pas tous.
// La clôture est celle du site (deux administrateurs), et le test ne vide jamais lui-même le journal WAL de l'application.
// Hors de portée de ce test : traces sur le disque physique, copie prise pendant l'écriture d'un vote, comparaison de
// plusieurs copies du même vote (docs/AUDIT.md, « Limites connues »).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-test-'));
process.env.DATA_DIR = dir;
process.env.MAIL_TRANSPORT = 'memory';
const { db } = require('../src/database/connection');
const users = require('../src/services/user.service');
const elections = require('../src/services/election.service');

const N = 900; // assez pour que les participations, elles aussi, occupent plusieurs pages
const days = (n) => new Date(Date.now() + n * 24 * 3600e3);
const shuffle = (list) => list.map((v) => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v);

/** Octets du fichier, sans les compteurs d'écritures de l'en-tête (ils comptent les écritures, sans dire lesquelles). */
function content(file) {
  const bytes = fs.readFileSync(file);
  for (const [from, to] of [[24, 28], [40, 44], [92, 96]]) bytes.fill(0, from, to);
  return bytes;
}

/** Copie du fichier où les mêmes votes sont remis dans un autre ordre ; `rewrite` : avec la réécriture faite après chaque vote. */
function replay(file, rewrite) {
  const copy = path.join(dir, `copie-${Math.random()}.db`);
  fs.copyFileSync(file, copy);
  const other = new DatabaseSync(copy);
  other.exec('PRAGMA secure_delete = ON');
  for (const table of ['participations', 'ballots']) {
    const rows = other.prepare(`SELECT * FROM ${table}`).all();
    const columns = Object.keys(rows[0]);
    const insert = other.prepare(`INSERT INTO ${table} (${columns}) VALUES (${columns.map(() => '?')})`);
    other.exec(`BEGIN; DELETE FROM ${table}`);
    for (const row of shuffle(rows)) insert.run(...Object.values(row));
    other.exec('COMMIT');
  }
  if (rewrite) other.exec('VACUUM');
  other.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  other.close();
  return content(copy);
}

test('secret du vote : sur plusieurs pages et après une vraie clôture, le contenu du fichier ne dépend pas de l’ordre des votes', async (t) => {
  const passwordHash = users.hashPassword('tortue-verte-1');
  for (let i = 0; i < N; i++) users.create({ full_name: `Membre ${i}`, email: `s${i}@secret.test`, university: 'U', city: 'C', passwordHash, mustChangePassword: false });
  db.prepare('UPDATE users SET approved_at = ?').run(days(-3).toISOString());
  const id = elections.create({ title: 'Secret', description: '', candidacyEndsAt: null, startsAt: days(-1), endsAt: days(1), positions: [{ title: 'A', seats: 1 }, { title: 'B', seats: 1 }] });
  const candidates = db.prepare('SELECT id FROM positions ORDER BY id').all().map((p) => ({ position: p.id, ids: ['Un', 'Deux', 'Trois'].map((name) =>
    Number(db.prepare("INSERT INTO candidates (election_id, position_id, name, status) VALUES (?, ?, ?, 'approved')").run(id, p.id, name).lastInsertRowid)) }));

  const file = path.join(dir, 'vote.db');
  const wal = `${file}-wal`;
  const check = (label) => {
    assert.ok(!fs.existsSync(wal) || fs.statSync(wal).size === 0, `${label} : journal WAL non vidé`);
    const real = content(file);
    assert.ok(real.equals(replay(file, true)), `${label} : le fichier dépend de l'ordre d'arrivée des votes`);
    // Le test sait détecter une trace : sans la réécriture faite après chaque vote, les fichiers diffèrent
    assert.ok(!real.equals(replay(file, false)), `${label} : le contrôle ne détecte rien`);
  };
  const voters = shuffle(db.prepare('SELECT * FROM users ORDER BY id').all());
  voters.forEach((user, i) => {
    elections.castVote(user, id, Object.fromEntries(candidates.map((c) => [c.position, [c.ids[Math.floor(Math.random() * 3)]]])));
    if (i + 1 === N / 2) check('moitié des votes');
  });
  const pages = fs.readFileSync(file);
  for (const table of ['ballots', 'participations']) {
    const root = (db.prepare('SELECT rootpage FROM sqlite_master WHERE name = ?').get(table).rootpage - 1) * pages.readUInt16BE(16);
    assert.notEqual(pages[root], 10, `${table} doit occuper plusieurs pages`); // 10 = page unique
  }
  check('scrutin ouvert');

  // Clôture par le site : demandée par un administrateur, confirmée par un autre. Contrôle dès la réponse, sans rien vider ici
  const server = require('../src/app').createApp().listen(0);
  t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const admins = [];
  for (const email of ['a@secret.test', 'b@secret.test']) {
    users.create({ full_name: email, email, university: '-', city: '-', passwordHash, mustChangePassword: false, role: 'admin' });
    let cookie = '';
    const call = async (method, url, body) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
      cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
      return { status: res.status, body: await res.json() };
    };
    assert.equal((await call('POST', '/api/auth/login', { email, password: 'tortue-verte-1' })).status, 200);
    admins.push(call);
  }
  assert.equal((await admins[0]('POST', `/api/admin/elections/${id}/close`, { reason: 'Test' })).status, 202);
  const { approvals } = (await admins[1]('GET', '/api/admin/approvals')).body;
  assert.equal((await admins[1]('POST', `/api/admin/approvals/${approvals[0].id}/confirm`)).status, 200);
  assert.equal(elections.phaseOf(elections.findById(id)), 'closed');
  check('scrutin clos');
  // 2 = en mémoire : la réécriture ne laisse jamais de copie de la base dans le dossier temporaire du système
  assert.equal(db.prepare('PRAGMA temp_store').get().temp_store, 2);
});
