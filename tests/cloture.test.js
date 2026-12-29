// Après la clôture : réécriture de la base vérifiée, sauvegarde finale vérifiée qui remplace la copie faite pendant le vote,
// suppression des documents après le délai, et alertes au bureau quand une de ces opérations échoue.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cloture-test-'));
const identity = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'organisation.json'), 'utf8'));
const identityFile = path.join(tmp, 'organisation.json');
const DAYS = identity.suppression_documents_jours || 90; // le réglage livré ; 90 jours si l'organisme a désactivé la suppression
fs.writeFileSync(identityFile, JSON.stringify({ ...identity, suppression_documents_jours: DAYS }));
Object.assign(process.env, { DATA_DIR: path.join(tmp, 'data'), MAIL_TRANSPORT: 'memory', ORGANISATION_FILE: identityFile });

// Données laissées par une installation ancienne, avec des droits trop larges (Linux, macOS)
for (const folder of ['uploads', 'backups']) fs.mkdirSync(path.join(tmp, 'data', folder), { recursive: true, mode: 0o755 });
const OLD = ['.jwt_secret', 'uploads/ancien.pdf', 'backups/vote-20200101-0000.db'].map((f) => path.join(tmp, 'data', f));
for (const f of OLD) { fs.writeFileSync(f, 'x'.repeat(96)); fs.chmodSync(f, 0o644); }

const { db } = require('../src/database/connection');
const modesAtStart = OLD.map((f) => fs.statSync(f).mode & 0o777);
// Sauvegardes gardées par un serveur réglé sur plus de 30 copies (npm run backup -- 60)
for (let d = 1; d <= 40; d++) fs.writeFileSync(path.join(tmp, 'data', 'backups', `vote-202002${String(d).padStart(2, '0')}-0000.db`), '');
const users = require('../src/services/user.service');
const elections = require('../src/services/election.service');
const documents = require('../src/services/document.service');
const upkeep = require('../src/services/upkeep.service');
const { DIR, PARTIAL, backup, copiesDuringVote } = require('../src/services/backup.service');
const UNFINISHED = `${PARTIAL}.${process.pid}.tmp`; // sauvegarde interrompue pendant le vote

const iso = (days) => new Date(Date.now() + days * 24 * 3600e3).toISOString();
const WAL = path.join(tmp, 'data', 'vote.db-wal');
const actions = () => db.prepare('SELECT action, actor_name FROM audit_log ORDER BY id').all().map((l) => `${l.actor_name} ${l.action}`);
const dated = () => fs.readdirSync(DIR).filter((f) => /^vote-\d{8}-\d{4}\.db$/.test(f) && !f.startsWith('vote-2020')).sort();
const setElection = (id, values) => { for (const [k, v] of Object.entries(values)) db.prepare(`UPDATE elections SET ${k} = ? WHERE id = ?`).run(v, id); };
const { error } = console;
before(() => { console.error = () => {}; console.warn = () => {}; }); // les échecs provoqués ici sont attendus
after(() => { console.error = error; });

const passwordHash = users.hashPassword('tortue-verte-1');
const voters = Array.from({ length: 12 }, (_, i) => users.create({ full_name: `Membre ${i}`, email: `m${i}@cloture.test`, university: 'U', city: 'C', passwordHash, mustChangePassword: false }));
db.prepare('UPDATE users SET approved_at = ?').run(iso(-20));
const open = (title) => {
  const id = elections.create({ title, description: '', candidacyEndsAt: null, startsAt: new Date(iso(-1)), endsAt: new Date(iso(1)), positions: [{ title: 'P', seats: 1 }] });
  for (const u of voters) elections.castVote(users.findById(u.id), id, { [elections.positionsOf(id)[0].id]: [] });
  return id;
};
let first;

test('droits : fichiers anciens trop ouverts, corrigés au démarrage', { skip: process.platform === 'win32' && 'droits Unix' }, () => {
  assert.deepEqual(modesAtStart, OLD.map(() => 0o600));
  for (const d of ['', 'uploads', 'backups']) assert.equal(fs.statSync(path.join(tmp, 'data', d)).mode & 0o777, 0o700, d);
});

test('sauvegardes : une rétention incorrecte laisse toutes les copies intactes', () => {
  const before = dated();
  for (const keep of [0, -1, 0.5, NaN]) assert.throws(() => backup({ keep }), /entier positif/);
  assert.deepEqual(dated(), before);
});

test('sauvegardes : ouverture pendant la copie, aucune sauvegarde datée ni temporaire conservée', (t) => {
  const original = DatabaseSync.prototype.exec;
  const before = fs.readdirSync(DIR).sort();
  let id;
  t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    if (sql.startsWith('VACUUM INTO')) {
      id = elections.create({ title: 'Ouverture', description: '', startsAt: new Date(), endsAt: new Date(iso(1)), positions: [{ title: 'P', seats: 1 }] });
    }
    return original.call(this, sql);
  });
  try {
    assert.deepEqual(backup(), { postponed: true });
    assert.deepEqual(fs.readdirSync(DIR).sort(), before);
  } finally {
    if (id) db.prepare('DELETE FROM elections WHERE id = ?').run(id);
  }
});

test('clôture : la sauvegarde finale remplace seule la copie faite pendant le vote, et elle est vérifiée', () => {
  first = open('Premier vote');
  backup({ keep: 60 });
  upkeep.run();
  assert.ok(fs.existsSync(PARTIAL));
  assert.deepEqual(dated(), []); // vote ouvert : aucune copie datée, aucune opération d'après clôture
  assert.deepEqual(actions(), []);

  fs.writeFileSync(UNFINISHED, 'copie interrompue');
  setElection(first, { ends_at: iso(-0.001) }); // fin à l'heure prévue, sans action du bureau
  upkeep.run();
  assert.deepEqual(copiesDuringVote(), []);
  assert.equal(dated().length, 1);
  assert.equal(fs.readdirSync(DIR).filter((f) => f.startsWith('vote-2020')).length, 41, 'sauvegardes plus anciennes supprimées sans que personne l’ait demandé');
  assert.deepEqual(actions(), ['Système system.sealed', 'Système system.backup']);
  assert.ok(!fs.existsSync(WAL) || fs.statSync(WAL).size === 0);
  const copy = new DatabaseSync(path.join(DIR, dated()[0]), { readOnly: true });
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM participations').get().n, voters.length);
  copy.close();
  const state = elections.findById(first);
  assert.ok(state.sealed_at && state.final_backup_at);
  upkeep.run();
  assert.equal(actions().length, 2); // une seule fois par scrutin
});

test('deux votes qui se chevauchent : la copie datée attend la fin du dernier, et le vote ouvert n’est pas recopié', () => {
  const [a, b] = [open('A'), open('B')];
  backup();
  const old = new Date('2026-01-01T00:00:00Z');
  fs.utimesSync(PARTIAL, old, old);
  setElection(a, { ends_at: iso(-0.001) });
  const before = dated();
  upkeep.run();
  upkeep.run();
  assert.ok(elections.findById(a).sealed_at);
  assert.equal(elections.findById(a).final_backup_at, null);
  assert.deepEqual(dated(), before);
  assert.equal(fs.statSync(PARTIAL).mtimeMs, old.getTime(), 'copie refaite toutes les 15 secondes pendant un vote');
  assert.deepEqual(upkeep.alerts('fr'), []); // attente normale, pas une panne
  setElection(b, { ends_at: iso(-0.001) });
  upkeep.run();
  assert.ok(elections.findById(a).final_backup_at && elections.findById(b).final_backup_at);
  assert.ok(!fs.existsSync(PARTIAL));
  // Sauvegarde nocturne lancée à l'instant même de la clôture : sa copie, achevée ou non, arrive après la sauvegarde finale
  for (const late of [PARTIAL, UNFINISHED]) {
    fs.writeFileSync(late, 'copie tardive');
    upkeep.run();
    assert.deepEqual(copiesDuringVote(), []);
  }
});

test('base illisible : l’entretien n’arrête jamais le serveur', () => {
  db.exec('ALTER TABLE elections RENAME TO ailleurs');
  try { assert.doesNotThrow(upkeep.run); } finally { db.exec('ALTER TABLE ailleurs RENAME TO elections'); }
  assert.ok(upkeep.alerts('fr').length);
  upkeep.run();
  assert.deepEqual(upkeep.alerts('fr'), []);
});

test('base lue par un autre programme à la clôture : alerte au bureau, puis réussite vérifiée dès qu’il la libère', () => {
  const id = open('Base occupée');
  const reader = new DatabaseSync(path.join(tmp, 'data', 'vote.db'), { readOnly: true });
  reader.exec('BEGIN');
  reader.prepare('SELECT COUNT(*) FROM users').get();
  setElection(id, { ends_at: iso(-0.001) });
  const start = actions().length;
  const startedAt = performance.now();
  upkeep.run();
  upkeep.run();
  assert.ok(performance.now() - startedAt < 2000, 'le site attend le programme qui lit la base');
  assert.equal(elections.findById(id).sealed_at, null, 'jamais déclaré fait sans l’être');
  assert.equal(actions().slice(start).filter((a) => a === 'Système system.alert').length, 1); // un échec, une ligne
  assert.match(upkeep.alerts('fr')[0], /Secret du vote/);
  assert.match(upkeep.alerts('en')[0], /Ballot secrecy/);
  reader.exec('COMMIT');
  reader.close();
  upkeep.run();
  assert.ok(elections.findById(id).sealed_at);
  assert.equal(fs.statSync(WAL).size, 0);
  assert.deepEqual(upkeep.alerts('fr'), []);
});

test('un autre programme écrit dans la base (npm run admin…) : le vote attend son tour, il n’est pas refusé', async () => {
  const id = elections.create({ title: 'Verrou', description: '', candidacyEndsAt: null, startsAt: new Date(iso(-1)), endsAt: new Date(iso(1)), positions: [{ title: 'P', seats: 1 }] });
  const file = path.join(tmp, 'data', 'vote.db');
  const other = spawn(process.execPath, ['--no-warnings', '-e', `const db = new (require('node:sqlite').DatabaseSync)(${JSON.stringify(file)});
    db.exec('BEGIN IMMEDIATE'); console.log('verrou'); setTimeout(() => db.exec('COMMIT'), 500);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => other.stdout.once('data', r));
  const impatient = new DatabaseSync(file);
  assert.throws(() => impatient.exec('BEGIN IMMEDIATE'), /locked/); // la base est bien occupée
  impatient.close();
  elections.castVote(users.findById(voters[0].id), id, { [elections.positionsOf(id)[0].id]: [] });
  assert.ok(elections.hasVoted(voters[0].id, id));
  if (other.exitCode === null) await new Promise((r) => other.once('exit', r));
  setElection(id, { ends_at: iso(-0.001) });
  upkeep.run();
  assert.deepEqual(upkeep.alerts('fr'), []);
});

test('sauvegarde abîmée ou impossible : l’ancienne copie est gardée, alerte au bureau, puis nouvel essai', () => {
  const id = open('Disque');
  backup();
  // Copie coupée en route (disque défaillant) : refusée à la relecture, même pendant le vote
  const good = fs.readFileSync(PARTIAL);
  const { exec } = DatabaseSync.prototype;
  DatabaseSync.prototype.exec = function (sql) {
    exec.call(this, sql);
    const copy = sql.match(/^VACUUM INTO '(.+)'$/);
    if (copy) fs.truncateSync(copy[1], 8192);
  };
  try { assert.throws(() => backup(), /abîmée|malformed/); } finally { DatabaseSync.prototype.exec = exec; }
  assert.ok(fs.readFileSync(PARTIAL).equals(good));
  setElection(id, { ends_at: iso(-0.001) });
  const { renameSync } = fs;
  fs.renameSync = () => { throw new Error('disque plein'); };
  try { upkeep.run(); } finally { fs.renameSync = renameSync; }
  assert.equal(elections.findById(id).final_backup_at, null);
  assert.ok(fs.existsSync(PARTIAL));
  assert.match(upkeep.alerts('fr')[0], /sauvegarde finale a échoué/);
  // Un autre vote s'ouvre avant que ce soit réparé : l'alerte reste, rien n'a encore été sauvegardé
  const other = open('Suivant');
  upkeep.run();
  assert.match(upkeep.alerts('fr')[0], /sauvegarde finale a échoué/);
  setElection(other, { ends_at: iso(-0.001) });
  upkeep.run();
  assert.ok(elections.findById(id).final_backup_at && !fs.existsSync(PARTIAL));
  assert.deepEqual(upkeep.alerts('fr'), []);
  assert.deepEqual(fs.readdirSync(DIR).filter((f) => f.endsWith('.tmp')), []);
});

test(`documents : supprimés ${DAYS} jours après le dernier scrutin, jamais avant, ni pendant la préparation d’un autre`, () => {
  const give = (user, at) => {
    users.updateProof(user.id, { proof: documents.store({ buffer: Buffer.from('essai'), mime: 'application/pdf', ext: 'pdf' }) });
    db.prepare('UPDATE users SET proof_uploaded_at = ? WHERE id = ?').run(at, user.id);
    return documents.pathOf(users.findById(user.id).proof_file);
  };
  const longAgo = iso(-DAYS - 30);
  const [old, recent, stuck] = [give(voters[0], longAgo), give(voters[1], iso(-2)), give(voters[2], longAgo)];
  const lost = path.join(documents.UPLOAD_DIR, `${'a'.repeat(32)}.pdf`); // envoi interrompu par un arrêt du serveur : sans propriétaire
  fs.writeFileSync(lost, 'essai');
  fs.utimesSync(lost, new Date(longAgo), new Date(longAgo));
  const close = (days) => db.prepare('UPDATE elections SET starts_at = ?, ends_at = ?').run(iso(days - 1), iso(days));
  close(1 - DAYS);
  upkeep.run();
  assert.ok(fs.existsSync(old), 'avant le délai');
  close(-1 - DAYS);
  const next = elections.create({ title: 'Suivant', description: '', candidacyEndsAt: null, startsAt: new Date(iso(5)), endsAt: new Date(iso(6)), positions: [{ title: 'P', seats: 1 }] });
  upkeep.run();
  assert.ok(fs.existsSync(old), 'un autre scrutin se prépare');
  elections.remove(next);
  // Un fichier impossible à supprimer n'empêche pas de supprimer les autres, et rien n'est déclaré supprimé à tort
  const { rmSync } = fs;
  fs.rmSync = (file, ...rest) => { if (file === stuck) throw new Error('fichier occupé'); return rmSync(file, ...rest); };
  try { upkeep.run(); } finally { fs.rmSync = rmSync; }
  assert.ok(!fs.existsSync(old));
  assert.equal(users.findById(voters[0].id).proof_file, null);
  assert.ok(users.findById(voters[2].id).proof_file && fs.existsSync(stuck));
  assert.match(upkeep.alerts('fr')[0], /documents de membres/);
  upkeep.run();
  assert.ok(!fs.existsSync(stuck) && !fs.existsSync(lost));
  assert.deepEqual(upkeep.alerts('fr'), []);
  assert.ok(fs.existsSync(recent), 'envoyé après la clôture : gardé pour le prochain scrutin');
  const lines = db.prepare("SELECT details FROM audit_log WHERE action = 'system.proof_delete' ORDER BY id").all().map((l) => l.details);
  assert.equal(lines.length, 3);
  assert.match(lines[0], new RegExp(`${DAYS} jours.*Membre 0`));
  assert.match(lines.join(), /Membre 2/);
  assert.match(lines.join(), /sans propriétaire/);
});
