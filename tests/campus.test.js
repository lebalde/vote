// Un campus entier derrière une seule adresse IP : personne n'est refusé, et les essais en masse restent arrêtés.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-test-'));
process.env.MAIL_TRANSPORT = 'memory';
const bcrypt = require('bcryptjs');
const users = require('../src/services/user.service');
const { db } = require('../src/database/connection');
const links = require('../src/services/link.service');
const { security } = require('../src/config');

const N = 300; // plus que l'ancienne limite fixe de 200 connexions par adresse IP
const members = [];
let base;
let server;
let received = 0; // requêtes arrivées au serveur
let closed = 0; // requêtes terminées, ou dont la connexion est coupée
let last; // dernière réponse en préparation
before(async () => {
  security.bcryptRounds = 4; // le calcul normal (coût 12) rendrait ce test très long ; les limites ne changent pas
  const passwordHash = bcrypt.hashSync('tortue-verte-1', 8); // assez lent pour que toutes les connexions soient en cours ensemble
  for (let i = 0; i < N; i++) members.push(users.create({ full_name: `Membre ${i}`, email: `c${i}@campus.test`, university: 'U', city: 'C', passwordHash, mustChangePassword: false }));
  server = require('../src/app').createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  server.on('request', (req, res) => { received++; last = res; res.once('close', () => closed++); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); server.closeAllConnections(); });

const send = async (url, body, ip, signal) => {
  const res = await fetch(base + url, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const post = async (...args) => (await send(...args)).status;
/** Une requête par membre, sans attendre les réponses. Par groupes de 50 : Windows refuse 300 connexions d'un seul coup. */
async function everyone(send, people = members) {
  const replies = [];
  for (let i = 0; i < N; i += 50) {
    const expected = received + 50;
    replies.push(...people.slice(i, i + 50).map(send));
    while (received < expected) await new Promise((r) => setTimeout(r, 2));
  }
  return Promise.all(replies);
}
const tally = (statuses) => statuses.reduce((all, s) => ({ ...all, [s]: (all[s] || 0) + 1 }), {});

test('campus : tous les membres se connectent en même temps depuis une seule adresse IP', async () => {
  const statuses = await everyone((m) => post('/api/auth/login', { email: m.email, password: 'tortue-verte-1' }, '10.1.0.1'));
  assert.deepEqual(tally(statuses), { 200: N });
});

/** Chaque membre vérifie son lien, puis choisit son mot de passe. Contrôle les codes, l'usage du lien et l'identité. */
async function useLinks(people, purpose, ip) {
  const replies = await everyone(async (m) => {
    const token = links.issue(m.id, purpose);
    const [check, use] = [await send('/api/auth/link', { token }, ip), await send('/api/auth/link/use', { token, password: 'tortue-verte-2' }, ip)];
    const again = await post('/api/auth/link/use', { token, password: 'tortue-verte-3' }, ip);
    return { email: m.email, check, use, again };
  }, people);
  for (const r of replies) {
    assert.deepEqual([r.check.status, r.check.body.purpose, r.check.body.email], [200, purpose, r.email]);
    assert.deepEqual([r.use.status, r.use.body.user.email], [200, r.email]);
    assert.equal(r.again, 400); // à usage unique
  }
}
const count = (sql) => db.prepare(sql).get().n;

test('campus : 300 premières activations depuis une seule adresse IP (comptes sans mot de passe, liens d’activation)', async () => {
  const newcomers = Array.from({ length: N }, (_, i) => users.create({ full_name: `Nouveau ${i}`, email: `n${i}@campus.test`, university: 'U', city: 'C' }));
  const inactive = `SELECT COUNT(*) AS n FROM users WHERE must_change_password = 1 AND password_hash NOT LIKE '$2%'`;
  assert.equal(count(inactive), N);
  await useLinks(newcomers, 'activation', '10.1.0.2');
  assert.equal(count(inactive), 0); // tous activés
  assert.equal(count('SELECT COUNT(*) AS n FROM account_links'), 0); // aucun lien encore utilisable
  assert.equal(await post('/api/auth/login', { email: newcomers[0].email, password: 'tortue-verte-2' }, '10.1.0.2'), 200);
});

test('campus : 300 réinitialisations de mot de passe depuis une seule adresse IP', async () => {
  await useLinks(members, 'reset', '10.1.0.5');
  assert.equal(count('SELECT COUNT(*) AS n FROM account_links'), 0);
  assert.equal(await post('/api/auth/login', { email: members[0].email, password: 'tortue-verte-1' }, '10.1.0.6'), 401); // l'ancien ne sert plus
});

test('campus : des essais en masse sur de nombreux comptes sont arrêtés, sans gêner un autre réseau', async () => {
  const limit = security.failuresPerIpPerMember * users.count();
  const statuses = [];
  for (let round = 0; round < 7; round++) { // 7 mots de passe essayés sur chaque compte
    statuses.push(...await everyone((m) => post('/api/auth/login', { email: m.email, password: `essai-${round}` }, '10.1.0.3')));
  }
  assert.deepEqual(tally(statuses), { 401: limit, 429: 7 * N - limit });
  assert.equal(await post('/api/auth/login', { email: members[0].email, password: 'tortue-verte-2' }, '10.1.0.4'), 200);
});

test('page rechargée ou téléphone verrouillé pendant l’attente : la file ne s’allonge pas, et personne n’est bloqué', async (t) => {
  const { compare } = bcrypt;
  t.after(() => { bcrypt.compare = compare; });
  let started = 0; // calculs de mot de passe commencés ; chacun attend que le test le laisse finir
  let finish;
  bcrypt.compare = async (...args) => { started++; await new Promise((r) => { finish = r; }); return compare(...args); };
  const until = async (ready) => {
    for (const limit = Date.now() + 5000; !ready(); await new Promise((r) => setTimeout(r, 2))) assert.ok(Date.now() < limit, `attendu en vain : ${ready}`);
  };
  /** Requête abandonnée dès que `ready` est vrai, une fois le serveur prévenu. */
  const leave = async (url, body, ready) => {
    const [controller, before] = [new AbortController(), closed];
    const reply = send(url, body, '10.1.0.7', controller.signal).then(() => 'répondue', () => 'abandonnée');
    await until(ready);
    controller.abort();
    await until(() => closed > before);
    assert.equal(await reply, 'abandonnée');
  };
  const good = 'tortue-verte-5';
  const passwordHash = bcrypt.hashSync(good, 4);
  const [busy, reloads, guesser] = ['occupe', 'recharge', 'devine'].map((name) => users.create({ full_name: name, email: `${name}@campus.test`, university: 'U', city: 'C', passwordHash, mustChangePassword: false }));
  const login = (m, password) => post('/api/auth/login', { email: m.email, password }, '10.1.0.7');

  /** Abandonnée pendant l'attente : la demande quitte la file aussitôt (499), sans attendre son tour. */
  const leaveWaiting = async (url, body) => {
    const before = received;
    await leave(url, body, () => received > before);
    await until(() => last.statusCode === 499);
  };

  // Un premier visiteur occupe la file ; un membre recharge douze fois sa page, et un nouveau abandonne son activation
  const first = login(busy, good);
  await until(() => started === 1);
  for (let i = 0; i < 12; i++) await leaveWaiting('/api/auth/login', { email: reloads.email, password: good });
  const newcomer = users.create({ full_name: 'Lien abandonné', email: 'abandon@campus.test', university: 'U', city: 'C' });
  const token = links.issue(newcomer.id, 'activation');
  await leaveWaiting('/api/auth/link/use', { token, password: 'tortue-verte-4' });
  finish();
  assert.equal(await first, 200);
  assert.equal(started, 1); // aucun calcul pour les pages rechargées
  const next = login(reloads, good);
  await until(() => started === 2);
  finish();
  assert.equal(await next, 200); // ni refusé (429) pour des échecs qui n'en sont pas
  assert.equal(await post('/api/auth/link/use', { token, password: 'tortue-verte-4' }, '10.1.0.7'), 200); // son lien était encore bon

  // Connexion coupée une fois le calcul commencé : l'essai compte, la limite ne se contourne pas
  for (let i = 0; i < security.loginFailuresPerAccount; i++) {
    const before = started;
    await leave('/api/auth/login', { email: guesser.email, password: `essai-${i}` }, () => started > before);
    finish();
  }
  bcrypt.compare = compare;
  assert.equal(await login(guesser, good), 429);
});
