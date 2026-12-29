// Deux postes à départager dans le même scrutin et nouvelle égalité au tour suivant.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aesgb-tour-'));
process.env.DATA_DIR = tmp;
const { db } = require('../src/database/connection');
const elections = require('../src/services/election.service');
const users = require('../src/services/user.service');
after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const hour = (n) => new Date(Date.now() + n * 3600_000);

test('départages indépendants par poste, noms figés et nouvelle égalité au tour suivant', () => {
  const id = elections.create({ title: 'Bureau', description: '', startsAt: hour(-1), endsAt: hour(1),
    positions: [{ title: 'A', seats: 2 }, { title: 'B', seats: 1 }] });
  const [a, b] = elections.positionsOf(id);
  const members = [1, 2, 3, 4, 5].map((n) => {
    const m = users.create({ full_name: 'Membre ' + n, email: n + '@example.org', city: 'Ville', university: 'U' });
    db.prepare('UPDATE users SET approved_at = ? WHERE id = ?').run(hour(-2).toISOString(), m.id);
    db.prepare(`INSERT INTO candidates (election_id, position_id, user_id, name, program, status)
                VALUES (?, ?, ?, ?, '', 'approved')`).run(id, n <= 3 ? a.id : b.id, m.id, m.full_name);
    return users.findById(m.id);
  });
  const [winner, x, y, z, w] = elections.approvedCandidates(id);
  elections.castVote(members[0], id, { [a.id]: [winner.id, x.id], [b.id]: [z.id] });
  elections.castVote(members[1], id, { [a.id]: [winner.id, y.id], [b.id]: [w.id] });
  elections.closeNow(id);
  const next = (source, position) => elections.createRunoff(source, position, hour(1), hour(2)).id;
  const first = next(id, a.id);
  const other = next(id, b.id);
  assert.notEqual(first, other);
  assert.deepEqual(elections.results(id, 5).positions.map((p) => p.runoff_id), [first, other]);
  assert.throws(() => db.prepare('UPDATE elections SET runoff_of_position_id = ? WHERE id = ?').run(a.id, other), /UNIQUE/);
  assert.equal(elections.positionsOf(first)[0].seats, 1);
  users.updateProfile(members[1].id, { ...members[1], full_name: 'Nom corrigé' });
  const tied = elections.approvedCandidates(first);
  assert.deepEqual(tied.map((c) => c.name), [x.name, y.name]);
  assert.throws(() => elections.withdraw(members[1], first), { status: 400 });
  assert.throws(() => elections.apply(members[0], first, 'Programme'), { status: 400 });

  // Le tour sans vote peut être annulé et reprogrammé sans toucher au poste A.
  assert.equal(elections.remove(other), true);
  assert.notEqual(next(id, b.id), other);
  db.prepare('UPDATE elections SET starts_at = ? WHERE id = ?').run(hour(-1).toISOString(), first);
  const pos = tied[0].position_id;
  tied.forEach((c, i) => elections.castVote(members[i], first, { [pos]: [c.id] }));
  elections.closeNow(first);
  assert.throws(() => next(id, a.id), { status: 409 });
  const third = next(first, pos);
  assert.equal(elections.getOrFail(third).runoff_of_position_id, pos);
  assert.ok(elections.getOrFail(third).title.includes(String(first)));
  assert.deepEqual(elections.approvedCandidates(third).map((c) => c.name), [x.name, y.name]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('migration depuis la version 20 sans altérer les archives ni deviner un lien par le titre', (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const { migrate } = require('../src/database/migrate');
  const old = new DatabaseSync(':memory:');
  t.after(() => old.close());
  old.exec('PRAGMA foreign_keys = ON');
  const dir = path.join(__dirname, '../src/database/migrations');
  for (const file of fs.readdirSync(dir).filter((name) => /^\d+_.*\.sql$/.test(name) && parseInt(name, 10) <= 20).sort()) {
    old.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
  }
  old.exec(`PRAGMA user_version = 20;
    INSERT INTO elections (title, starts_at, ends_at) VALUES ('Second tour — A', '2020-01-01', '2020-01-02');
    INSERT INTO positions (election_id, title) VALUES (1, 'A');
    INSERT INTO candidates (election_id, position_id, name, status) VALUES (1, 1, 'Nom', 'approved');
    INSERT INTO ballots (id, election_id, position_id, candidate_id) VALUES ('test', 1, 1, 1);`);
  migrate(old);
  migrate(old);
  assert.equal(old.prepare('SELECT runoff_of_position_id FROM elections WHERE id = 1').get().runoff_of_position_id, null);
  assert.equal(old.prepare("SELECT candidate_id FROM ballots WHERE id = 'test'").get().candidate_id, 1);
  assert.deepEqual(old.prepare('PRAGMA foreign_key_check').all(), []);
});
