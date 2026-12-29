// Essai de charge : des membres fictifs se connectent tous à la même seconde, puis envoient chacun DEUX fois leur vote.
//
// Lancer : npm run test:charge -- [membres] [partage|distinct] [activation|rechargement|coupure]      (par défaut : 300 partage)
//   partage    : tout le monde derrière une seule adresse IP, comme sur le Wi-Fi d'un campus
//   distinct   : une adresse IP par membre
//   activation : première activation (compte sans mot de passe, lien reçu du bureau) au lieu d'une connexion
//   rechargement : chaque membre recharge deux fois sa page pendant l'attente de sa connexion
//   coupure    : aucun navigateur n'attend plus d'une minute ; la page redemande alors seule (public/assets/js/utils.js)
// Serveur dans un processus séparé, base temporaire, limites et coût de bcrypt de la configuration livrée.
// Les durées dépendent de l'ordinateur : refaire l'essai sur le serveur prévu, en dehors d'un vote.
const { fork } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PASSWORD = 'tortue-verte-1';
const days = (n) => new Date(Date.now() + n * 24 * 3600e3);

function serve(count, activation) {
  const { db } = require('../src/database/connection');
  const users = require('../src/services/user.service');
  const elections = require('../src/services/election.service');
  const links = require('../src/services/link.service');
  const account = activation ? {} : { passwordHash: users.hashPassword(PASSWORD), mustChangePassword: false };
  const members = Array.from({ length: count }, (_, i) => users.create({ full_name: `Membre ${i}`, email: `c${i}@charge.test`, university: 'U', city: 'C', ...account }));
  const tokens = activation ? members.map((m) => links.issue(m.id, 'activation')) : [];
  db.prepare('UPDATE users SET approved_at = ?').run(days(-3).toISOString());
  const id = elections.create({ title: 'Essai', description: '', candidacyEndsAt: null, startsAt: days(-1), endsAt: days(1), positions: [{ title: 'A', seats: 1 }, { title: 'B', seats: 1 }] });
  for (const p of db.prepare('SELECT id FROM positions').all()) {
    for (const name of ['Un', 'Deux', 'Trois']) db.prepare("INSERT INTO candidates (election_id, position_id, name, status) VALUES (?, ?, ?, 'approved')").run(id, p.id, name);
  }
  const server = require('../src/app').createApp().listen(0, '127.0.0.1', () => process.send({ port: server.address().port, id, tokens }));
  process.on('message', () => process.send({
    participations: db.prepare('SELECT COUNT(*) AS n FROM participations').get().n,
    bulletins: db.prepare('SELECT COUNT(*) AS n FROM ballots').get().n,
  }));
}

async function main(count, shared, activation, cuts) {
  const child = fork(__filename, ['serveur', String(count), activation ? 'activation' : ''], {
    execArgv: ['--no-warnings'],
    env: { ...process.env, DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'charge-test-')), MAIL_TRANSPORT: 'memory', NODE_ENV: 'development', TRUST_PROXY: '' },
  });
  child.on('exit', (code) => { if (code) process.exit(1); });
  const message = () => new Promise((resolve) => child.once('message', resolve));
  const { port, id, tokens } = await message();
  const base = `http://127.0.0.1:${port}`;
  const codes = { entrées: {}, votes: {} }; // entrée : connexion ou activation
  const add = (kind, status) => { codes[kind][status] = (codes[kind][status] || 0) + 1; };
  const waits = [];
  const probes = [];
  const started = Date.now();
  let lastSent = 0;
  let retries = 0;
  let cut = 0;
  // Windows refuse les connexions quand trop arrivent d'un seul coup (Linux les fait patienter) : on réessaie, et on les compte.
  // Une connexion refusée n'a rien transmis : réessayer ne peut pas doubler un vote.
  const request = async (url, options) => {
    for (;;) {
      try {
        return await fetch(base + url, options);
      } catch (err) {
        if (err.cause?.code !== 'ECONNREFUSED') throw err;
        retries++;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  };

  /** Attente coupée (page rechargée, navigateur impatient) après chacune des durées de `cuts`, puis demande renvoyée. */
  const enter = async (send) => {
    for (const patience of cuts) {
      const reply = await send(AbortSignal.timeout(patience)).catch((err) => { if (err.name !== 'TimeoutError') throw err; });
      if (reply) return reply;
      cut++;
    }
    return send();
  };

  const voter = async (i) => {
    lastSent = Math.max(lastSent, Date.now() - started);
    const sent = Date.now();
    const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': shared ? '10.0.0.1' : `10.1.${i >> 8}.${i & 255}` };
    const login = await (activation ? request('/api/auth/link/use', { method: 'POST', headers, body: JSON.stringify({ token: tokens[i], password: PASSWORD }) })
      : enter((signal) => request('/api/auth/login', { method: 'POST', signal, headers, body: JSON.stringify({ email: `c${i}@charge.test`, password: PASSWORD }) })));
    add('entrées', login.status);
    if (login.status !== 200) return;
    waits.push(Date.now() - sent);
    headers.cookie = login.headers.get('set-cookie').split(';')[0];
    const { election } = await (await request(`/api/elections/${id}`, { headers })).json();
    const choices = Object.fromEntries(election.positions.map((p) => [p.id, [election.candidates.filter((c) => c.position_id === p.id)[i % 3].id]]));
    const votes = await Promise.all([1, 2].map(() => request(`/api/elections/${id}/vote`, { method: 'POST', headers, body: JSON.stringify({ choices }) })));
    votes.forEach((r) => add('votes', r.status));
  };
  let running = true;
  const probing = (async () => { // le site répond-il aux autres visiteurs pendant ce temps ?
    while (running) {
      const t = Date.now();
      await request('/api/auth/me');
      probes.push(Date.now() - t);
      await new Promise((r) => setTimeout(r, 500));
    }
  })();
  await Promise.all(Array.from({ length: count }, (_, i) => voter(i)));
  const total = Date.now() - started;
  running = false;
  await probing;
  const counted = message();
  child.send('compter');
  const { participations, bulletins } = await counted;
  child.kill();

  waits.sort((a, b) => a - b);
  const s = (ms) => `${(ms / 1000).toFixed(1)} s`;
  console.log([
    `Conditions : ${count} membres, ${shared ? 'UNE SEULE adresse IP' : 'une adresse IP par membre'}, ${activation ? 'PREMIÈRE ACTIVATION, ' : ''}tous lancés en ${lastSent} ms, 2 envois du vote chacun`,
    `Machine    : Node ${process.version}, ${os.platform()}, ${os.cpus()[0]?.model.trim()} (${os.cpus().length} cœurs)`,
    `${activation ? 'Activations' : 'Connexions '}: ${JSON.stringify(codes.entrées)}`,
    `Reprises   : ${retries} connexions réessayées (file d'attente du système pleine)${cuts.length ? `, ${cut} attentes coupées puis redemandées` : ''}`,
    `Attente    : médiane ${s(waits[waits.length >> 1] || 0)}, maximum ${s(waits.at(-1) || 0)} ; durée totale ${s(total)}`,
    `Votes      : ${JSON.stringify(codes.votes)} (200 = accepté, 409 = doublon refusé)`,
    `Base       : ${participations} participations, ${bulletins} bulletins (2 postes)`,
    `Autres visiteurs pendant ce temps : ${probes.length} pages demandées, réponse la plus lente ${Math.max(...probes)} ms`,
  ].join('\n'));
  const ok = codes.entrées[200] === count && codes.votes[200] === count && codes.votes[409] === count && participations === count && bulletins === 2 * count;
  console.log(ok ? 'RÉSULTAT   : chaque membre a pu voter, exactement une fois.' : 'RÉSULTAT   : ÉCHEC, des membres n\'ont pas pu voter exactement une fois.');
  process.exit(ok ? 0 : 1);
}

const options = process.argv.slice(2);
if (options[0] === 'serveur') serve(Number(options[1]), options[2] === 'activation');
else {
  const cuts = options.includes('rechargement') ? [5_000, 10_000] : options.includes('coupure') ? Array(10).fill(60_000) : [];
  main(Number(options[0]) || 300, !options.includes('distinct'), options.includes('activation'), cuts).catch((err) => { console.error(err); process.exit(1); });
}
