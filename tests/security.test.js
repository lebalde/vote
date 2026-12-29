// Mesures de sécurité indispensables avant une publication : pas de mot de passe par défaut connu,
// en-têtes de protection, requêtes venues d'un autre site refusées.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'security-test-'));
process.env.DATA_DIR = tmp;
delete process.env.ADMIN_PASSWORD;
delete process.env.ADMIN_EMAIL;
const ADMIN = require('../src/config/organisation').organisation.contact.email;

let base;
let server;
let generated;
before(async () => {
  const warn = console.warn;
  const lines = [];
  console.warn = (...a) => lines.push(a.join(' '));
  require('../src/database/seed').ensureAdmin();
  console.warn = warn;
  generated = lines.join('\n').match(/une seule fois\) : (\S+)/)?.[1];
  server = require('../src/app').createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (url, json, headers = {}) => fetch(base + url, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(json),
});

test("sans ADMIN_PASSWORD, le mot de passe de l'administrateur est aléatoire et à changer ; sans ADMIN_EMAIL, l'adresse de contact", async () => {
  assert.ok(ADMIN, 'organisation.json : « contact.email » renseigné');
  assert.ok(generated && generated.length >= 16, 'mot de passe affiché une fois dans la console');
  assert.equal((await post('/api/auth/login', { email: ADMIN, password: 'ChangezMoi123!' })).status, 401);
  const res = await post('/api/auth/login', { email: ADMIN, password: generated });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).user.must_change_password, true);
});

test('en-têtes de protection sur les pages et sur l’API', async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(base + '/API/organisation')).headers.get('cache-control'), 'no-store');
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(page.headers.get('permissions-policy'));
  assert.equal(page.headers.get('x-powered-by'), null);
  const api = await fetch(`${base}/api/organisation`);
  assert.equal(api.headers.get('cache-control'), 'no-store');
});

test("une requête envoyée depuis un autre site est refusée", async () => {
  const res = await post('/api/auth/login', { email: ADMIN, password: 'x' }, { Origin: 'https://site-malveillant.example' });
  assert.equal(res.status, 403);
  assert.equal((await post('/api/auth/login', {}, { Origin: base.replace('http:', 'https:') })).status, 403);
  const same = await post('/api/auth/login', { email: ADMIN, password: 'x' }, { Origin: base });
  assert.equal(same.status, 401);
});

test('les fichiers internes ne sont jamais servis', async () => {
  for (const url of ['/../data/vote.db', '/.env', '/organisation.json', '/package.json', '/src/config/index.js']) {
    const res = await fetch(base + url);
    assert.notEqual(res.status, 200, url);
  }
});

test('le dossier des données ne peut pas être créé dans les fichiers publics', () => {
  const { spawnSync } = require('node:child_process');
  const run = spawnSync(process.execPath, ['-e', 'require("./src/config")'], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: 'public/uploads/new' }, encoding: 'utf8',
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /DATA_DIR doit être en dehors/);
});
