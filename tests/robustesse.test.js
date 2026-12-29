// Relecture complète avant l'audit : comportements qu'un expert essaierait en premier.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'robustesse-test-'));
// Adresse écrite avec des majuscules dans .env, comme on le ferait sans y penser
Object.assign(process.env, { DATA_DIR: dir, MAIL_TRANSPORT: 'memory', ADMIN_EMAIL: ' Bureau@Robuste.test ', ADMIN_PASSWORD: 'Tortue-Verte-42' });
const { db } = require('../src/database/connection');
const users = require('../src/services/user.service');
const links = require('../src/services/link.service');
const elections = require('../src/services/election.service');
const { validateMember } = require('../src/utils/memberData');
const { cleanLine, cleanString } = require('../src/utils/http');

const FICHE = { full_name: 'Aïssatou Diallo', member_type: 'student', university: 'U', city: 'C', phone_code: '+224', phone: '621000000' };
const PASSWORD = 'tortue-verte-1';
const days = (n) => new Date(Date.now() + n * 24 * 3600e3);
let base;
let server;
let member;
before(async () => {
  require('../src/database/seed').ensureAdmin();
  member = users.create({ full_name: 'Aïssatou Diallo', email: 'aissatou@robuste.test', university: 'U', city: 'C', password: PASSWORD, mustChangePassword: false });
  db.prepare('UPDATE users SET approved_at = ?').run(days(-3).toISOString());
  server = require('../src/app').createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = async (url, body, cookie = '', headers = {}) => {
  const res = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0], body: await res.json().catch(() => null) };
};
const login = (email, password, ip = '10.9.0.1') => post('/api/auth/login', { email, password }, '', { 'X-Forwarded-For': ip });

test('ADMIN_EMAIL avec majuscules ou espaces : l’administrateur peut se connecter', async () => {
  assert.equal((await login('bureau@robuste.test', 'Tortue-Verte-42')).status, 200);
});

test('la durée de réponse ne révèle pas qu’un compte existe mais n’est pas activé', async () => {
  users.create({ full_name: 'Pas Activé', email: 'inactif@robuste.test', university: 'U', city: 'C' });
  const time = async (email) => { const t = performance.now(); assert.equal((await login(email, 'un-essai-quelconque', '10.9.0.2')).status, 401); return performance.now() - t; };
  await time('chauffe@robuste.test');
  const unknown = Math.min(await time('inconnu1@robuste.test'), await time('inconnu2@robuste.test'));
  const inactive = Math.min(await time('inactif@robuste.test'), await time('inactif@robuste.test'));
  assert.ok(inactive > unknown / 2, `compte inconnu ${unknown.toFixed(0)} ms, compte non activé ${inactive.toFixed(0)} ms`);
});

test('mot de passe actuel : pas d’essais illimités avec une session volée', async () => {
  const { cookie } = await login(member.email, PASSWORD);
  const statuses = [];
  for (let i = 0; i < 12; i++) statuses.push((await post('/api/auth/password', { current: `essai-${i}`, next: 'nouvelle-tortue-9' }, cookie)).status);
  assert.deepEqual(statuses, [...Array(10).fill(400), 429, 429]);
});

test('limite par compte : la même adresse écrite autrement compte pour le même compte', async () => {
  const email = 'rené@robuste.test';
  users.create({ full_name: 'René', email, university: 'U', city: 'C', password: PASSWORD, mustChangePassword: false });
  const statuses = [];
  for (let i = 0; i < 12; i++) statuses.push((await login(i % 2 ? email.normalize('NFD') : email, `essai-${i}`, '10.9.0.3')).status);
  assert.deepEqual(statuses.slice(-2), [429, 429]);
});

test('adresse e-mail : ni nom, ni commentaire, ni écriture détournée d’une même adresse ; tous les alphabets acceptés', async () => {
  // Sans cette règle, chacune serait un autre compte, mais tous les messages arriveraient à la même personne
  for (const email of ['x<cible@a.test>', '<cible@a.test', 'cible@a.test>', 'cible@a.test;', 'cible@a.test,', 'y,cible@a.test', 'y:cible@a.test', '"cible"@a.test',
    '(note)cible@a.test', 'cible\\@a.test', '.cible@a.test', 'cible.@a.test', 'ci..ble@a.test', 'cible@a..test', 'cible@-a.test', 'cible@a-.test', 'cible@test', 'cible@127.1', 'ci ble@a.test', 'cible@a.test\r\nBcc: b@a.test']) {
    assert.throws(() => validateMember({ ...FICHE, email }), { status: 400 }, email);
    assert.equal((await post('/api/auth/forgot', { email }, '', { 'X-Forwarded-For': '10.9.0.7' })).status, 400, email);
  }
  for (const email of ['prenom.nom+vote@a.test', "o'neil@a.test", 'élève@université.test', '学生@大学.test', 'a_b-c@sous.domaine.a.test', '123@qq.test']) {
    assert.equal(validateMember({ ...FICHE, email }).email, email);
  }
  assert.equal(validateMember({ ...FICHE, email: ' Cible\u200b@A.test\0' }).email, 'cible@a.test', 'caractères invisibles : retirés avant toute comparaison');
  // Lettres « jumelles » dans le domaine : la messagerie écrirait à a.test, c'est donc le même compte
  for (const email of ['cible@ａ.test', 'cible@a\ufe0f.test', 'cible@𝐚.test']) assert.equal(validateMember({ ...FICHE, email }).email, 'cible@a.test', email);
  assert.equal(validateMember({ ...FICHE, email: 'a@xn--fiqs8s.test' }).email, 'a@中国.test');
});

test('noms et titres : une seule ligne, sans caractère invisible ni inversion du sens d’écriture', () => {
  const data = validateMember({ ...FICHE, email: 'a@a.test', full_name: ' Aya\u202Egnp.exe\0\r\n  Bah\u0007 ', university: 'U\u2066\nSuite', student_id: '1\t2' });
  assert.deepEqual([data.full_name, data.university, data.student_id], ['Ayagnp.exe Bah', 'U Suite', '1 2']);
  assert.equal(cleanLine('محمد علي'), 'محمد علي', 'les écritures de droite à gauche sont gardées');
  assert.equal(cleanString('Une ligne\nDeux\u0000 lignes\n'), 'Une ligne\nDeux lignes', 'un programme garde ses lignes');
});

test('aucun compteur de tentatives dans les en-têtes : il dirait qu’une adresse vient de servir', async () => {
  const res = await fetch(`${base}/api/auth/forgot`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.0.8' }, body: '{"email":"a@a.test"}' });
  assert.deepEqual([...res.headers.keys()].filter((name) => /ratelimit|retry/.test(name)), []);
});

test('mots de passe trop faciles à deviner : refusés, au premier choix comme au changement', async () => {
  for (const password of ['12345678', '20012001', 'password', 'Password1', 'motdepasse1', 'azerty123', 'aaaaaaaa', 'aissatou', 'Aissatou2026', 'Diallo1998']) {
    const res = await post('/api/auth/link/use', { token: links.issue(member.id, 'reset'), password });
    assert.equal(res.status, 400, password);
    assert.match(res.body.error, /facile à deviner/, password);
  }
  const { cookie } = await login(member.email, PASSWORD, '10.9.0.4');
  assert.ok(cookie);
  const ok = await post('/api/auth/link/use', { token: links.issue(member.id, 'reset'), password: 'trois chats bleus' });
  assert.equal(ok.status, 200);
  users.updatePassword(member.id, users.hashPassword(PASSWORD));
});

test('bulletin mal formé : refusé, jamais enregistré comme un vote blanc', () => {
  const id = elections.create({ title: 'E', description: '', candidacyEndsAt: null, startsAt: days(-1), endsAt: days(1), positions: [{ title: 'P', seats: 1 }] });
  const position = db.prepare('SELECT id FROM positions WHERE election_id = ?').get(id).id;
  const candidate = Number(db.prepare("INSERT INTO candidates (election_id, position_id, name, status) VALUES (?, ?, 'A', 'approved')").run(id, position).lastInsertRowid);
  const voter = users.findById(member.id);
  for (const key of [`0${position}`, `${position}.0`, ` ${position}`, '__proto__x']) {
    assert.throws(() => elections.castVote(voter, id, { [key]: [candidate] }), { status: 400 }, key);
  }
  for (const value of [[null], [{}], [[candidate, candidate]], ['x'], ['1'], [[candidate]], { a: 1 }, true, '1', candidate]) {
    assert.throws(() => elections.castVote(voter, id, { [position]: value }), { status: 400 }, JSON.stringify(value));
  }
  assert.equal(elections.countParticipants(id), 0);
  elections.castVote(voter, id, { [position]: [candidate] });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ballots WHERE candidate_id = ?').get(candidate).n, 1);
});

test('clôture : à l’instant exact de la fin, le vote est fermé', () => {
  const at = new Date();
  assert.equal(elections.phaseOf({ starts_at: days(-1).toISOString(), ends_at: at.toISOString() }, at), 'closed');
});

test('requêtes mal formées : erreur 400 claire, jamais une erreur interne', async () => {
  const error = console.error;
  console.error = () => {};
  const { cookie } = await login(member.email, PASSWORD, '10.9.0.5');
  const get = async (url) => (await fetch(base + url, { headers: { cookie } })).status;
  assert.equal(await get('/api/elections/%E0%A4%A'), 400);
  assert.equal(await get('/api/elections/abc'), 404);
  assert.equal(await get('/api/elections/1e400'), 404);
  assert.equal((await post('/api/auth/login', '{', '')).status, 400);
  assert.equal((await post('/api/auth/login', '[]', '', { 'X-Forwarded-For': '10.9.0.6' })).status, 401);
  assert.equal((await post('/api/auth/login', { email: {}, password: [] }, '', { 'X-Forwarded-For': '10.9.0.6' })).status, 401);
  assert.equal((await post('/api/auth/login', '{}', '', { 'Content-Type': 'application/json; charset=inconnu' })).status, 400);
  assert.equal((await post('/api/auth/login', { email: 'a'.repeat(200000) })).status, 413);
  console.error = error;
});

test('clé des sessions : jamais courte, et un fichier resté vide est refait', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cle-test-'));
  const start = (JWT_SECRET = '') => spawnSync(process.execPath, ['-p', "require('./src/utils/secret').JWT_SECRET"],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: data, JWT_SECRET }, encoding: 'utf8' });
  const short = start('aesgb2026');
  assert.notEqual(short.status, 0);
  assert.match(short.stderr, /JWT_SECRET trop court/);
  assert.equal(start('k'.repeat(32)).stdout.trim(), 'k'.repeat(32));
  fs.writeFileSync(path.join(data, '.jwt_secret'), ''); // disque plein au premier démarrage
  const key = start().stdout.trim();
  assert.match(key, /^[0-9a-f]{96}$/);
  assert.equal(start().stdout.trim(), key); // même clé au redémarrage : personne n'est déconnecté
});

test('fichiers de données : lisibles par le seul compte du serveur', { skip: process.platform === 'win32' && 'droits Unix' }, () => {
  for (const file of ['vote.db', '.jwt_secret']) assert.equal(fs.statSync(path.join(dir, file)).mode & 0o077, 0, file);
});
