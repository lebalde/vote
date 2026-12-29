const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deploymentChecks } = require('../src/config/deployment');
const config = { ...require('../src/config'), IS_PROD: true, HOST: '127.0.0.1', appUrl: 'https://vote.example.org',
  trustProxy: 'loopback', mail: { transport: 'smtp', host: 'smtp.example.org', from: 'a@example.org' },
  antivirus: { address: '/run/clamd' }, session: {} };

test('production : origine HTTPS, proxy limité, messagerie réelle et clé de session', () => {
  assert.deepEqual(deploymentChecks(config).errors, []);
  for (const bad of [{ appUrl: '' }, { appUrl: 'http://vote.example.org' }, { appUrl: 'https://vote.example.org/lien' },
    { trustProxy: true }, { admin: { password: 'é'.repeat(37) } }, { mail: { transport: 'memory' } }, { session: { jwtSecret: 'trop court' } }]) {
    assert.ok(deploymentChecks({ ...config, ...bad }).errors.length);
  }
});

test('production : le serveur ne sert que le domaine configuré via le proxy HTTPS', async (t) => {
  const express = require('express');
  const settings = require('../src/config');
  const original = { IS_PROD: settings.IS_PROD, appUrl: settings.appUrl };
  Object.assign(settings, { IS_PROD: true, appUrl: config.appUrl });
  const { securityHeaders } = require('../src/middlewares/security');
  Object.assign(settings, original);
  const app = express();
  app.set('trust proxy', 'loopback');
  app.use(securityHeaders);
  app.get('/', (req, res) => res.send('OK'));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((ready) => server.once('listening', ready));
  const get = (host, proto) => new Promise((resolve, reject) => {
    require('node:http').get({ host: '127.0.0.1', port: server.address().port, headers: { host, 'X-Forwarded-Proto': proto } },
      (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject);
  });
  assert.equal(await get('vote.example.org', 'https'), 200);
  assert.equal(await get('vote.example.org', 'http'), 403);
  assert.equal(await get('autre.example.org', 'https'), 403);
});
