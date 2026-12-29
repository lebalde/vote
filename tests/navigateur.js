// Textes piégés dans un vrai navigateur : chaque champ libre contient des chevrons, guillemets et esperluettes.
// On ouvre toutes les pages, en membre et en administrateur, en français et en anglais, et on vérifie que ces textes
// s'affichent tels quels : aucune balise créée, aucun attribut ajouté, aucun script exécuté.
// Ensuite, les documents (PDF, photo, procès-verbal) s'affichent-ils vraiment, avec les protections de l'application ?
// Puis l'inscription en ligne (fiche sans fichier, activation, puis document depuis « Mon compte » : photo trop lourde réduite
// par la page) et le réseau qui se coupe au mauvais moment (inscription,
// connexion, vote, mot de passe) : le membre doit savoir où il en est, et ne voter qu'une fois.
//
// Lancer : npm run test:navigateur   (Chrome, Chromium ou Edge ; autre emplacement : variable CHROME_PATH)
// Une seule partie : npm run test:navigateur -- pages (ou documents, ou reseau). Chaque résultat indique le temps écoulé : moins d'une
// minute sur un ordinateur de bureau, plus sur une machine lente, et deux cœurs au moins. Options du navigateur : variable CHROME_OPTIONS.
// Séparé de « npm test », qui ne demande aucun navigateur. Base temporaire, aucun e-mail envoyé.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navigateur-test-'));
Object.assign(process.env, { DATA_DIR: path.join(tmp, 'data'), ADMIN_EMAIL: 'admin@nav.test', ADMIN_PASSWORD: 'Navigateur123', MAIL_TRANSPORT: 'smtp', SMTP_HOST: '', NODE_ENV: 'development' });
const { db } = require('../src/database/connection');
const users = require('../src/services/user.service');
const elections = require('../src/services/election.service');
const approvals = require('../src/services/approval.service');
const audit = require('../src/services/audit.service');
const documents = require('../src/services/document.service');
const config = require('../src/config');
const { organisation } = require('../src/config/organisation');
const PDFDocument = require('pdfkit');
const sharp = require('sharp');

const BROWSERS = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
// Sans fenêtre, sans les services du navigateur (synchronisation, mises à jour, statistiques…), qui n'ont rien à faire dans un essai
const OPTIONS = ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--disable-component-update',
  '--disable-sync', '--disable-default-apps', '--disable-breakpad', '--disable-dev-shm-usage', '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--metrics-recording-only', '--edge-skip-compat-layer-relaunch',
  ...(process.env.CHROME_OPTIONS || '').split(' ').filter(Boolean)];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PATIENCE = 120_000; // au-delà, une machine même lente ne répond plus : l'essai s'arrête et dit pourquoi
const PARTS = ['pages', 'documents', 'reseau'];
const parts = process.argv[2] ? [process.argv[2]] : PARTS;
const report = (text) => console.log(`${text} [${Math.round(process.uptime())} s]`);
const days = (n) => new Date(Date.now() + n * 24 * 3600e3);

/** Texte piégé : sort d'un attribut, crée une balise, puis tente d'exécuter un script. `name` le rend reconnaissable. */
const fields = [];
const trap = (name) => {
  const text = `${name}"'><img src=x onerror="window.piege=1" data-piege>&amp;<b data-piege>`;
  fields.push({ name, text });
  return text;
};

// ---------- Données : écrites directement par les services, sans les contrôles des formulaires ----------
function seed() {
  require('../src/database/seed').ensureAdmin();
  const passwordHash = users.hashPassword('Navigateur123');
  const account = (email, data) => users.create({ email, university: 'U', city: 'C', phone: '+224 621000000', member_since: '2020-01-01', passwordHash, mustChangePassword: false, ...data });
  const admin = users.findByEmail('admin@nav.test');
  const second = account('second@nav.test', { full_name: trap('administrateur'), role: 'admin' });
  const member = account('membre@nav.test', { full_name: trap('nom'), member_type: 'other', member_type_detail: trap('precision'), student_id: trap('matricule'),
    university: trap('etablissement'), city: trap('ville'), wechat: trap('wechat') });
  const rival = account('rival@nav.test', { full_name: trap('rival') });
  // Inscription en ligne pas encore confirmée : ligne du bureau avec « Supprimer l’inscription »
  account('inscrit@nav.test', { full_name: trap('inscrit'), status: 'pending', selfRegistered: true, mustChangePassword: true });
  db.prepare("UPDATE users SET approved_at = ? WHERE role = 'member'").run(days(-9).toISOString());
  db.prepare("UPDATE users SET proof_file = 'x' WHERE role = 'member'").run();
  users.setProofRequest(member.id, trap('motif-justificatif'));

  const ids = {};
  for (const [phase, candidacyEnd, start, end] of [['candidacy', 1, 2, 3], ['upcoming', null, 1, 2], ['open', null, -1, 1], ['closed', null, -3, 1]]) {
    const id = ids[phase] = elections.create({ title: trap(`titre-${phase}`), description: trap(`description-${phase}`), candidacyEndsAt: candidacyEnd && days(candidacyEnd),
      startsAt: days(start), endsAt: days(end), positions: [{ title: trap(`poste-${phase}`), seats: 1 }] });
    const position = db.prepare('SELECT id FROM positions WHERE election_id = ?').get(id).id;
    for (const m of [member, rival]) {
      db.prepare('INSERT INTO candidates (election_id, position_id, user_id, name, program, status, review_note) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, position, m.id, m.full_name, trap(`programme-${phase}-${m.id}`), phase === 'candidacy' ? 'rejected' : 'approved', phase === 'candidacy' ? trap(`refus-${m.id}`) : null);
    }
  }
  // Deux voix différentes pour un seul siège, puis un départage programmé.
  const [a, b] = elections.approvedCandidates(ids.closed);
  elections.castVote(users.findById(member.id), ids.closed, { [a.position_id]: [a.id] });
  elections.castVote(users.findById(rival.id), ids.closed, { [b.position_id]: [b.id] });
  elections.closeNow(ids.closed);
  ids.runoff = elections.createRunoff(ids.closed, a.position_id, days(1), days(2)).id;
  approvals.request(second, 'election.close', { electionId: ids.open, reason: trap('motif-cloture') });
  approvals.request(second, 'member.email', { member, emailAfter: 'autre@nav.test', reason: trap('motif-email') });
  audit.log(admin, 'test', audit.msg('Motif : {reason}', { reason: trap('journal') }));
  return ids;
}

// ---------- Navigateur, piloté par son protocole de débogage (CDP) ----------
async function openBrowser() {
  const exe = BROWSERS.find((p) => p && fs.existsSync(p));
  if (!exe) throw new Error('Aucun navigateur trouvé : indiquez son emplacement avec la variable CHROME_PATH.');
  const profile = path.join(tmp, 'profil');
  const child = spawn(exe, [...OPTIONS, `--user-data-dir=${profile}`, 'about:blank'], { detached: true, stdio: 'ignore' });
  child.unref();
  // Essai interrompu (Ctrl+C, délai dépassé) : sans cela, le navigateur continuerait de tourner et ralentirait l'essai suivant
  process.once('exit', () => { try { process.kill(process.platform === 'win32' ? child.pid : -child.pid); } catch { /* déjà fermé */ } });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => process.exit(1));
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (const end = Date.now() + PATIENCE; !fs.existsSync(portFile); await wait(200)) {
    if (Date.now() > end) throw new Error(`Le navigateur n'a pas démarré (${exe}). Dans un conteneur, Chromium demande souvent CHROME_OPTIONS=--no-sandbox.`);
  }
  await wait(300);
  const [port, wsPath] = fs.readFileSync(portFile, 'utf8').split(/\r?\n/);
  const socket = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let next = 0;
  const waiting = new Map();
  const loading = new Map(); // demandes de la page au serveur, encore sans réponse
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Network.requestWillBeSent') loading.set(m.params.requestId, m.params.request.url);
    if (m.method === 'Network.loadingFinished' || m.method === 'Network.loadingFailed') loading.delete(m.params.requestId);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  };
  const send = async (method, params = {}, sessionId) => {
    const id = ++next;
    const reply = new Promise((resolve, reject) => {
      const late = setTimeout(() => reject(new Error(`Le navigateur ne répond plus (${method}).`)), PATIENCE);
      waiting.set(id, (m) => { clearTimeout(late); resolve(m); });
    });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
    const m = await reply;
    if (m.error) throw new Error(`${method} : ${m.error.message}`);
    return m.result;
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Network.enable', {}, sessionId);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return {
    evaluate,
    /** Ouvre une adresse ; pour une page du site, attend qu'elle soit prête : plus aucune demande en cours, et un contenu qui ne change plus. */
    go: async (url, { page = true } = {}) => {
      // D'abord une page blanche, sinon changer la fin de l'adresse (#/…) ne recharge rien. Il faut attendre qu'elle soit en place : sur une
      // machine lente, elle remplacerait la page demandée juste après, et l'essai attendrait pour rien
      await send('Page.navigate', { url: 'about:blank' }, sessionId);
      for (const end = Date.now() + PATIENCE; Date.now() < end; await wait(20)) {
        if (await evaluate("location.href === 'about:blank' && document.readyState === 'complete'").catch(() => false)) break;
      }
      loading.clear();
      await send('Page.navigate', { url }, sessionId);
      let before = null;
      for (let same = 0, end = Date.now() + PATIENCE; page && same < 3; await wait(100)) {
        if (Date.now() > end) throw new Error(`Page jamais prête : ${url} ; demandes sans réponse : ${[...loading.values()].join(', ') || 'aucune'} ; contenu : ${before ? 'change sans cesse' : 'absent'}`);
        const now = await evaluate("document.readyState === 'complete' && !document.body.innerText.includes('Si la page reste ainsi') ? document.body.innerHTML : null").catch(() => null);
        same = now && now === before && !loading.size ? same + 1 : 0;
        before = now;
      }
    },
    screenshot: async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, sessionId)).data, 'base64'),
    close: () => send('Browser.close').catch(() => {}),
  };
}

/** Exécuté dans la page : ce que les textes piégés y ont produit. */
const INSPECT = `(() => {
  const all = [...document.querySelectorAll('*')];
  const shown = document.body.innerText + ' ' + all.flatMap((e) => [...e.attributes].map((a) => a.value)).join(' ') + ' '
    + [...document.querySelectorAll('input, textarea')].map((e) => e.value).join(' ');
  return { executed: 'piege' in window, injected: document.querySelectorAll('[data-piege], img[src="x"]').length,
    handlers: all.filter((e) => [...e.attributes].some((a) => a.name.startsWith('on'))).length, shown };
})()`;

/**
 * Un document s'affiche-t-il pour de bon ? On cherche sa couleur à l'écran, pendant 20 secondes au plus : celle du bandeau en haut
 * du procès-verbal. Renvoie les documents restés invisibles, ou null si ce navigateur n'affiche aucun PDF, même sans protection.
 */
async function hiddenDocuments(browser, base, electionId) {
  const color = organisation.couleurs.bandeau[0];
  const rgb = color.match(/[0-9a-f]{2}/gi).map((v) => parseInt(v, 16));
  const pdf = await new Promise((resolve) => {
    const doc = new PDFDocument();
    const parts = [];
    doc.on('data', (d) => parts.push(d)).on('end', () => resolve(Buffer.concat(parts)));
    doc.rect(50, 50, 400, 300).fill(color);
    doc.end();
  });
  const photo = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: color } }).jpeg().toBuffer();
  const appears = async (url) => {
    await browser.go(url, { page: false });
    let trouble;
    for (const end = Date.now() + 20_000; Date.now() < end; await wait(250)) {
      const image = await browser.screenshot().catch((err) => { trouble = err; }); // refusée pendant qu'une page en remplace une autre
      if (!image) continue;
      trouble = null;
      const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
      let points = 0;
      for (let p = 0; p < data.length; p += info.channels) if (rgb.every((v, c) => Math.abs(data[p + c] - v) < 16)) points++;
      if (points > 300) return true;
    }
    if (trouble) throw trouble;
    return false;
  };

  const plain = http.createServer((req, res) => res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(pdf)).listen(0, '127.0.0.1');
  await new Promise((r) => plain.once('listening', r));
  const able = await appears(`http://127.0.0.1:${plain.address().port}/`);
  plain.close();
  if (!able) return null;

  const { id } = users.findByEmail('rival@nav.test');
  const hidden = [];
  for (const [name, buffer, mime, ext] of [['PDF', pdf, 'application/pdf', 'pdf'], ['photo', photo, 'image/jpeg', 'jpg']]) {
    users.updateProof(id, { proof: documents.store({ buffer, mime, ext }) });
    if (!(await appears(`${base}/api/admin/users/${id}/proof`))) hidden.push(name);
  }
  if (!(await appears(`${base}/api/elections/${electionId}/proces-verbal.pdf`))) hidden.push('procès-verbal');
  return hidden;
}

/** Le réseau se coupe après l'envoi : la demande arrive au serveur ou non, mais sa réponse se perd. */
async function lostAnswers({ evaluate, go }, base, electionId) {
  const until = async (expression) => {
    for (const end = Date.now() + PATIENCE; Date.now() < end; await wait(50)) if (await evaluate(expression)) return;
    throw new Error(`attendu en vain : ${expression} ; page affichée : ${await evaluate('document.body.innerText')}`);
  };
  const message = () => evaluate("document.querySelector('.form-error')?.textContent || ''");
  const submit = async (form) => { await evaluate(`document.querySelector('${form}').requestSubmit()`); await until(`!document.querySelector('${form} .btn')?.disabled`); };
  const cut = (arrives) => evaluate(`window.network ??= window.fetch; window.fetch = async (...request) => { ${arrives ? 'await network(...request);' : ''} throw new TypeError('Failed to fetch'); }; 0`);
  /** Une seule coupure, après une minute d'attente (l'horloge de la page est avancée, le test n'attend pas). */
  const cutLater = (arrives) => evaluate(`window.network ??= window.fetch; window.clock ??= Date.now; window.fetch = async (...request) => {
    window.fetch = network; ${arrives ? 'await network(...request);' : ''} const late = Date.now() - clock() + 60_000; Date.now = () => clock() + late; throw new TypeError('Load failed'); }; 0`);
  const back = () => evaluate('window.fetch = network; 0');
  const votes = () => db.prepare('SELECT (SELECT COUNT(*) FROM participations) AS people, (SELECT COUNT(*) FROM ballots) AS ballots').get();

  db.prepare("UPDATE users SET lang = 'fr'").run();
  await go(`${base}/#/connexion`);
  await evaluate("fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(() => localStorage.setItem('lang', 'fr'))");

  // Inscription en ligne : la fiche part du vrai formulaire, sans aucun fichier ; sans réponse du site, le visiteur est prévenu
  const registerAs = (email) => evaluate(`(() => { const f = document.querySelector('#register-form');
    f.full_name.value = 'Visiteur Navigateur'; f.email.value = '${email}'; f.university.value = 'Peking University'; f.phone.value = '621000001';
    f.consent.checked = true; f.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`);
  const sendState = () => evaluate("[document.querySelector('#register-form .btn.block').disabled, document.querySelector('#register-missing').textContent]");
  await go(`${base}/#/inscription`);
  assert.equal(await evaluate(`(() => { const f = document.querySelector('#register-form'); const pick = (code) => { f.phone_code.value = code; f.phone_code.dispatchEvent(new Event('change')); };
    pick('other'); f.phone.value = '621000001'; f.phone.dispatchEvent(new Event('input'));
    const blocked = !f.phone.checkValidity() && !f.querySelector('.phone-other').hidden;
    f.phone.value = '+33 6 12 34 56 78'; f.phone.dispatchEvent(new Event('input'));
    const accepted = f.phone.checkValidity();
    pick(f.phone_code.options[0].value);
    return blocked && accepted && f.querySelector('.phone-other').hidden; })()`), true, '« Autre pays » : consigne affichée, numéro sans indicatif bloqué avant l’envoi');
  assert.equal(await evaluate(`[!!document.querySelector('#register-form [name=country]'), document.querySelector('#register-form [name=full_name]').placeholder]`).then(JSON.stringify),
    JSON.stringify([organisation.pays_demande, organisation.aide_nom.fr]),
    'champ « Pays » seulement si l’organisme le demande ; consigne du nom (organisation.json) grisée dans la case');
  assert.equal(await evaluate("document.querySelectorAll('#register-form input[type=file]').length"), 0, 'aucun fichier dans le formulaire public');
  const [blocked, missing] = await sendState();
  assert.ok(blocked && /Nom complet.*case d’accord/.test(missing) && !/Document/.test(missing), `formulaire vide : envoi impossible, champs manquants indiqués (${missing})`);
  await registerAs('perdu@nav.test');
  assert.deepEqual(await sendState(), [false, ''], 'formulaire complet : envoi possible');
  await cut(true); // l'inscription arrive, la réponse se perd
  await submit('#register-form');
  assert.match(await message(), /peut-être enregistrée/);
  await back();
  await registerAs('visiteur@nav.test');
  await submit('#register-form');
  await until("document.body.innerText.includes('Inscription envoyée')");
  for (const email of ['perdu@nav.test', 'visiteur@nav.test']) {
    const row = users.findByEmail(email);
    assert.ok(row && row.status === 'pending' && row.self_registered === 1 && !row.proof_file, `inscription de ${email} enregistrée, sans document`);
  }

  // Lien de confirmation (ici sans e-mail : créé directement) : le visiteur choisit son mot de passe et arrive dans « Mon compte »,
  // où la dernière étape l'attend : son document officiel
  const visitorId = users.findByEmail('visiteur@nav.test').id;
  await go(`${base}/#/lien/${require('../src/services/link.service').issue(visitorId, 'activation')}`);
  await until("!!document.querySelector('#link-form')");
  await evaluate("document.querySelector('#link-form [name=password]').value = document.querySelector('#link-form [name=password2]').value = 'tortue-verte-1'; 0");
  await evaluate("document.querySelector('#link-form').requestSubmit(); 0");
  await until("location.hash === '#/compte' && !!document.querySelector('#proof-form')");
  assert.match(await evaluate("document.querySelector('#proof-form h2').textContent"), /Dernière étape/);
  // Compte pas encore validé : aucun lien vers les scrutins, et une adresse tapée à la main ramène à « Mon compte »
  const electionLink = "!!document.querySelector('#nav a[href=\"#/\"]')";
  assert.equal(await evaluate(electionLink), false, 'menu « Scrutins » montré avant la validation');
  for (const hash of [`#/election/${electionId}`, '#/']) {
    await evaluate(`document.querySelector('#app').innerHTML = ''; location.hash = '${hash}'; 0`);
    await until("location.hash === '#/compte' && !!document.querySelector('#proof-form')");
  }
  // Photo de téléphone plus lourde que le plafond : réduite par la page avant l'envoi, puis acceptée par le serveur
  const heavy = await evaluate(`(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 4000, height: 3000 });
    const c = canvas.getContext('2d');
    c.fillStyle = '#ddd8c8'; c.fillRect(0, 0, 4000, 3000); c.fillStyle = '#222'; c.font = '90px serif';
    for (let y = 200; y < 2900; y += 160) c.fillText('Lettre d’admission fictive ' + y, 150, y);
    const img = c.getImageData(0, 0, 4000, 3000);
    for (let i = 0; i < img.data.length; i += 4) { const n = (Math.random() * 24 - 12) | 0; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
    c.putImageData(img, 0, 0);
    const photo = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.97));
    const files = new DataTransfer();
    files.items.add(new File([photo], 'photo.jpeg', { type: 'image/jpeg' }));
    document.querySelector('#proof-form').proof.files = files.files;
    return photo.size; })()`);
  assert.ok(heavy > config.uploads.maxFileSizeMb * 1024 * 1024, 'photo d’essai plus lourde que le plafond');
  await evaluate("document.querySelector('#proof-form').requestSubmit(); 0");
  await until("!document.querySelector('#proof-form h2')?.textContent.includes('Dernière étape')");
  const visitor = users.findById(visitorId);
  assert.ok(visitor.proof_file && visitor.proof_mime === 'image/jpeg' && visitor.status === 'pending', 'document reçu : le compte attend la décision du bureau');
  assert.equal(await evaluate(electionLink), false);
  users.setStatus(visitorId, 'approved'); // validé par le bureau : les scrutins s'ouvrent dès la page suivante, sans se reconnecter
  await evaluate("location.hash = '#/'; 0");
  await until(`location.hash === '#/' && ${electionLink} && !!document.querySelector('.card-link')`);
  await evaluate("fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })");
  await go(`${base}/#/connexion`);
  await evaluate(`window.confirm = () => true; window.screens = [0, 0]; // écran gardé allumé : demandé, puis rendu
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { screens[0]++; return { release: async () => screens[1]++ }; } } }); 0`);
  const fill = (password, email = 'membre@nav.test') => evaluate(`document.querySelector('[name=email]').value = '${email}'; document.querySelector('[name=password]').value = '${password}'; 0`);
  await fill('mauvais-mot-de-passe');
  await submit('#login-form');
  assert.equal(await message(), 'E-mail ou mot de passe incorrect.');
  await fill('Navigateur123');
  await cut(false);
  await submit('#login-form');
  assert.match(await message(), /^Le site ne répond pas/);
  await back();
  await submit('#login-form');
  await until("location.hash === '#/' && !document.querySelector('#login-form')");

  await evaluate(`location.hash = '#/election/${electionId}'; 0`);
  await until("!!document.querySelector('#vote-form')");
  await evaluate("document.querySelector('#vote-form input').click()");
  assert.equal(await evaluate("document.querySelector('#vote-form progress').value"), 1);
  assert.match(await evaluate("document.querySelector('#vote-form .candidate strong').textContent"), /^#\d+ · /);
  const before = votes();
  await cut(false); // la demande ne part même pas
  await submit('#vote-form');
  assert.match(await message(), /peut-être déjà enregistré/);
  assert.deepEqual({ ...votes() }, { ...before });
  await cut(true); // le bulletin arrive, la réponse se perd
  await submit('#vote-form');
  assert.match(await message(), /peut-être déjà enregistré/);
  assert.equal(await evaluate("document.querySelector('#vote-form input').checked"), true); // choix toujours là
  const after = { people: before.people + 1, ballots: before.ballots + 1 };
  assert.deepEqual({ ...votes() }, after);
  await back();
  await evaluate("document.querySelector('#vote-form').requestSubmit()"); // le membre valide de nouveau, comme le message le dit
  await until("!document.querySelector('#vote-form') && document.body.innerText.includes('Votre vote a bien été enregistré')");
  assert.deepEqual({ ...votes() }, after); // un seul bulletin

  await cut(false);
  await evaluate("location.hash = '#/compte'; 0");
  await until("!!document.querySelector('#retry')");
  await back();
  await evaluate("document.querySelector('#retry').click()");
  await until("!!document.querySelector('#password-form')");
  const [asked, released] = await evaluate('screens');
  assert.deepEqual([asked, released], [6, 6]); // trois connexions, trois envois du vote

  // Attente coupée au bout d'une minute : la page redemande seule, sans message d'erreur ni second bulletin
  await evaluate("fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })");
  await go(`${base}/#/connexion`);
  await evaluate('window.confirm = () => true; 0');
  await fill('Navigateur123', 'rival@nav.test');
  await cutLater(false);
  await evaluate("document.querySelector('#login-form').requestSubmit()");
  await until("location.hash === '#/' && !document.querySelector('#login-form')");
  await evaluate(`location.hash = '#/election/${electionId}'; 0`);
  await until("!!document.querySelector('#vote-form')");
  await cutLater(true);
  await evaluate("document.querySelector('#vote-form input').click(); document.querySelector('#vote-form').requestSubmit()");
  await until("!document.querySelector('#vote-form') && document.body.innerText.includes('Votre vote a bien été enregistré')");
  assert.deepEqual({ ...votes() }, { people: after.people + 1, ballots: after.ballots + 1 });

  // Mot de passe changé, réponse perdue, nouvel envoi refusé (« mot de passe actuel incorrect ») : le message dit ce qui a pu se passer
  await evaluate("location.hash = '#/compte'; 0");
  await until("!!document.querySelector('#password-form')");
  await evaluate("document.querySelector('#password-form [name=current]').value = 'Navigateur123'; document.querySelector('#password-form [name=next]').value = 'tortue-verte-9'; 0");
  await cutLater(true);
  await submit('#password-form');
  assert.match(await message(), /nouveau mot de passe est peut-être déjà enregistré/);
}

async function main() {
  if (!parts.every((part) => PARTS.includes(part))) throw new Error(`Partie inconnue : ${parts}. Choix : ${PARTS.join(', ')}.`);
  const ids = seed();
  const server = require('../src/app').createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await openBrowser();
  const seen = new Set();
  let pages = 0;
  const check = async (label) => {
    const r = await browser.evaluate(INSPECT);
    assert.deepEqual([r.executed, r.injected, r.handlers], [false, 0, 0], `${label} : un texte piégé a été interprété`);
    for (const f of fields) if (r.shown.includes(f.text)) seen.add(f.name);
    if (++pages % 12 === 0) report(`  ${pages} pages…`); // l'essai avance
  };
  const signIn = (email) => browser.evaluate(`fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: '${email}', password: 'Navigateur123' }) }).then((r) => r.status)`);
  const pagesPart = async () => {
    for (const lang of ['fr', 'en']) {
      await browser.go(`${base}/#/connexion`);
      await browser.evaluate(`fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(() => localStorage.setItem('lang', '${lang}'))`);
      await browser.go(`${base}/#/mot-de-passe-oublie`);
      await browser.go(`${base}/#/inscription`);
      await check(`${lang} inscription`);
      for (const email of ['membre@nav.test', 'second@nav.test', 'admin@nav.test']) {
        assert.equal(await signIn(email), 200);
        await browser.evaluate(`fetch('/api/auth/language', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"lang":"${lang}"}' }).then(() => 0)`);
        const routes = ['#/', '#/compte', ...Object.values(ids).map((id) => `#/election/${id}`), ...(email === 'membre@nav.test' ? [] : ['#/admin'])];
        for (const route of routes) {
          await browser.go(`${base}/${route}`);
          await check(`${lang} ${email} ${route}`);
          if (email === 'admin@nav.test') {
            if (route === `#/election/${ids.closed}`) {
              assert.ok(await browser.evaluate(`!!document.querySelector('a[href="#/election/${ids.runoff}"]')`));
              assert.equal(await browser.evaluate("!!document.querySelector('.runoff-form')"), false);
            }
            if (route === `#/election/${ids.runoff}` || route === `#/election/${ids.upcoming}`) {
              const editable = route === `#/election/${ids.upcoming}`;
              assert.equal(await browser.evaluate("!!document.querySelector('#add-candidate-form')"), editable);
              assert.equal(await browser.evaluate("!!document.querySelector('[data-review]')"), editable);
            }
          }
        }
        if (email !== 'membre@nav.test') { // fiche de chaque membre ouverte dans le formulaire « Modifier »
          const n = await browser.evaluate("document.querySelectorAll('[data-edit]').length");
          assert.ok(n >= 2);
          for (let i = 0; i < n; i++) {
            await browser.evaluate(`document.querySelectorAll('[data-edit]')[${i}].click()`);
            await check(`${lang} ${email} fiche ${i + 1}`);
          }
        }
      }
    }
    const missing = fields.map((f) => f.name).filter((name) => !seen.has(name));
    assert.deepEqual(missing, [], 'champs jamais affichés tels quels');
    report(`${pages} pages vérifiées, ${fields.length} textes piégés, tous affichés tels quels : aucun script exécuté, aucune balise créée.`);
  };
  const documentsPart = async () => {
    await browser.go(`${base}/#/connexion`);
    assert.equal(await signIn('admin@nav.test'), 200);
    const hidden = await hiddenDocuments(browser, base, ids.closed);
    if (hidden) assert.deepEqual(hidden, [], 'documents que le navigateur n’affiche pas');
    report(hidden ? 'Documents : un PDF et une photo ouverts par le bureau, et le procès-verbal, s’affichent avec les protections de l’application.'
      : 'Documents : non vérifiés, ce navigateur n’affiche aucun PDF.');
  };
  const networkPart = async () => {
    await lostAnswers(browser, base, ids.open);
    report('Inscription en ligne : fiche sans aucun fichier, envoi impossible tant qu’un champ obligatoire manque, réponse perdue signalée ; après l’activation, seul « Mon compte » s’ouvre et demande le document (scrutins visibles après la validation), photo trop lourde réduite par la page puis acceptée. Réseau coupé pendant la connexion et le vote : message clair, choix conservé, un seul bulletin enregistré ; longue attente coupée : la page redemande seule.');
  };
  try {
    if (parts.includes('pages')) await pagesPart();
    if (parts.includes('documents')) await documentsPart();
    if (parts.includes('reseau')) await networkPart();
  } finally {
    await browser.close();
    server.close();
  }
}

main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
