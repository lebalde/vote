// Répétition automatique d'un scrutin complet, avec le vrai serveur (src/server.js), ses scripts et la configuration réelle de
// l'organisme (organisation.json) : second administrateur, import Excel, inscription en ligne, activation par lien, documents,
// validation des comptes par le bureau, candidats, votes, sauvegardes, clôture demandée par un administrateur et
// confirmée par un autre, opérations automatiques, puis restauration complète (base ET documents) dans un dossier vide.
//
// Lancer : npm run test:repetition       (moins d'une minute ; dossiers temporaires, aucun e-mail envoyé)
// Avec l'antivirus du serveur : CLAMAV=/var/run/clamav/clamd.ctl npm run test:repetition
// Ne remplace pas la répétition avec de vraies personnes, le nom de domaine, HTTPS et la messagerie (docs/DEPLOIEMENT.md).
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { isDeepStrictEqual } = require('node:util');

const ROOT = path.join(__dirname, '..');
const folders = []; // supprimés à la fin si tout a réussi
const folder = (name) => folders[folders.push(fs.mkdtempSync(path.join(os.tmpdir(), `repetition-${name}-`))) - 1];
const DATA = folder('vote');
const VOTERS = 12;
const secret = () => crypto.randomBytes(9).toString('base64url');
const adminPassword = secret();
const memberPassword = secret();
const ENV = { ...process.env, HOST: '127.0.0.1', NODE_ENV: 'development', SMTP_HOST: '', MAIL_TRANSPORT: 'smtp', APP_URL: '', JWT_SECRET: '',
  ADMIN_EMAIL: 'premier@repetition.test', ADMIN_PASSWORD: adminPassword, CLAMAV: process.env.CLAMAV || '', DATA_DIR: DATA };
Object.assign(process.env, { DATA_DIR: folder('modele') }); // le modèle Excel est produit ici, loin des données de l'essai
const { organisation: org } = require('../src/config/organisation');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(ok, text) {
  if (!ok) failures++;
  console.log(`${ok ? '✔' : '✖ ÉCHEC :'} ${text}`);
}
const title = (text) => console.log(`\n${text}`);

/** Le vrai serveur, dans son propre processus, sur un port libre. */
const running = new Set();
async function start(dataDir) {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => probe.once('listening', r));
  const { port } = probe.address();
  await new Promise((r) => probe.close(r));
  const child = spawn(process.execPath, ['--no-warnings', 'src/server.js'], { cwd: ROOT, env: { ...ENV, DATA_DIR: dataDir, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  running.add(child);
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { output += d; });
  for (let i = 0; !output.includes(`localhost:${port}`); i++) {
    if (child.exitCode !== null || i > 300) throw new Error(`Le serveur n'a pas démarré :\n${output}`);
    await wait(100);
  }
  const stop = () => new Promise((r) => { child.once('exit', r); child.kill(); running.delete(child); });
  return { base: `http://127.0.0.1:${port}`, output: () => output, stop };
}
process.on('exit', () => { for (const child of running) child.kill(); });

/** Avertissements et erreurs que le serveur a écrits dans sa console. */
function checkConsole(server) {
  const troubles = server.output().split('\n').filter((l) => /⚠|error|erreur|entretien/i.test(l));
  check(!troubles.length, `aucune erreur dans la console du serveur${troubles.length ? ` :\n${troubles.join('\n')}` : ''}`);
}

/** Un visiteur et sa session. */
function visitor({ base }) {
  let cookie = '';
  return async (method, url, body) => {
    const form = body instanceof FormData;
    const res = await fetch(base + url, { method, headers: { cookie, ...(form ? {} : { 'Content-Type': 'application/json' }) }, body: form ? body : body && JSON.stringify(body) });
    cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
    const json = res.headers.get('content-type')?.includes('json');
    return { status: res.status, body: json ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
}
async function signIn(server, email, password) {
  const call = visitor(server);
  const { status } = await call('POST', '/api/auth/login', { email, password });
  if (status !== 200) throw new Error(`Connexion de ${email} refusée (${status})`);
  return call;
}

const script = (name, ...args) => spawnSync(process.execPath, ['--no-warnings', `scripts/${name}.js`, ...args], { cwd: ROOT, env: ENV, encoding: 'utf8' }).stdout;
const walSize = () => fs.statSync(path.join(DATA, 'vote.db-wal'), { throwIfNoEntry: false })?.size || 0;
const backups = () => fs.readdirSync(path.join(DATA, 'backups')).filter((f) => f.endsWith('.db'));
const PARTIAL = 'vote-pendant-scrutin.db';

const makePdf = (text) => new Promise((resolve) => {
  const doc = new (require('pdfkit'))();
  const parts = [];
  doc.on('data', (d) => parts.push(d));
  doc.on('end', () => resolve(Buffer.concat(parts)));
  doc.text(text).end();
});

async function main() {
  console.log(`Machine : Node ${process.version}, ${os.platform()} ${os.release()} ; antivirus : ${ENV.CLAMAV || 'aucun'}`);
  const server = await start(DATA);
  for (let i = 0; i < 100 && !/Excel\) : prêt|en panne/.test(server.output()); i++) await wait(100);
  check(/Excel\) : prêt/.test(server.output()), 'contrôle des fichiers (images, PDF, Excel) : il fonctionne sur cette machine');
  if (ENV.CLAMAV) check(/Antivirus : prêt/.test(server.output()), 'antivirus : il répond');

  title('1. Comptes');
  const second = script('admin', 'create', 'second@repetition.test', 'Seconde', 'Personne').match(/connexion\) : (\S+)/)?.[1];
  const admin = await signIn(server, 'premier@repetition.test', adminPassword);
  const admin2 = await signIn(server, 'second@repetition.test', second);
  const before = (await admin2('GET', '/api/admin/users')).status;
  await admin2('POST', '/api/auth/password', { current: second, next: secret() });
  check(before === 403 && (await admin2('GET', '/api/admin/users')).status === 200, 'second administrateur : aucun droit avant d’avoir remplacé son mot de passe provisoire');

  const ExcelJS = require('exceljs');
  const { log } = console;
  console.log = () => {}; // ce module prépare une base vide, inutile ici
  const { COLUMNS } = require('../src/services/member.service');
  console.log = log;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await admin('GET', '/api/admin/members/template?lang=fr')).body);
  const profile = Object.values(org.profils)[0];
  // Inscription en ligne ouverte (organisation.json) : un des votants s'inscrit lui-même, les autres viennent du fichier Excel
  const IMPORTED = org.inscription_en_ligne ? VOTERS - 1 : VOTERS;
  for (let i = 0; i < IMPORTED; i++) {
    const row = { full_name: `Membre ${i + 1}`, email: `membre${i + 1}@repetition.test`, member_type: profile.fr || profile, university: 'Peking University', city: 'Beijing', phone: `+224 6200000${10 + i}`, member_since: '2020-01-01' };
    COLUMNS.forEach(([key], column) => { workbook.worksheets[0].getCell(i + 2, column + 1).value = row[key] || ''; });
  }
  const upload = (field, content, name) => { const form = new FormData(); form.append(field, new Blob([content]), name); return form; };
  const imported = (await admin('POST', '/api/admin/members/import', upload('file', await workbook.xlsx.writeBuffer(), 'membres.xlsx'))).body;
  check(imported.created?.length === IMPORTED, `import Excel : ${imported.created?.length ?? 0} comptes créés`);
  const waiting = (await admin('GET', '/api/admin/users?status=pending')).body.users.length;
  check(waiting === (org.document_membre ? IMPORTED : 0), org.document_membre ? `comptes importés en attente de leur document : ${waiting}` : 'comptes importés validés d’office');
  if (!imported.links_file) throw new Error(`Import impossible : ${JSON.stringify(imported)}`);

  // Messagerie absente : les liens d'activation sont dans le fichier remis une seule fois au bureau
  const links = new ExcelJS.Workbook();
  await links.xlsx.load(Buffer.from(imported.links_file, 'base64'));
  const tokens = [];
  links.worksheets[0].eachRow((row) => { const token = JSON.stringify(row.values).match(/#\/lien\/([\w-]+)/)?.[1]; if (token) tokens.push(token); });
  const members = [];
  for (const token of tokens) {
    const call = visitor(server);
    const { status, body } = await call('POST', '/api/auth/link/use', { token, password: memberPassword });
    if (status === 200 && body.purpose === 'activation') members.push({ call, id: body.user.id, email: body.user.email });
  }
  const letter = await makePdf('Lettre d’admission fictive');
  if (org.inscription_en_ligne) {
    // Sans messagerie, le bureau transmet lui-même le lien de confirmation (« Renvoyer le lien d’activation »)
    const fields = { full_name: `Membre ${VOTERS}`, email: `membre${VOTERS}@repetition.test`, member_type: Object.keys(org.profils)[0], university: 'Peking University',
      city: 'Beijing', phone: '+224 620000099', member_since: '2020-01-01', consent: 'on' };
    const sent = await visitor(server)('POST', '/api/auth/register', fields); // fiche seule : aucun fichier avant la confirmation
    const { users: pending } = (await admin('GET', '/api/admin/users?status=pending')).body;
    const online = pending.find((u) => u.email === fields.email);
    const resent = online && (await admin('POST', `/api/admin/users/${online.id}/activation-link`, {})).body;
    const token = resent?.message?.match(/#\/lien\/([\w-]+)/)?.[1];
    const call = visitor(server);
    const { status, body } = await call('POST', '/api/auth/link/use', { token, password: memberPassword });
    if (status === 200) members.push({ call, id: body.user.id, email: body.user.email });
    check(sent.status === 200 && online?.self_registered === 1 && online.has_proof === 0 && status === 200,
      'inscription en ligne (fiche seule, sans fichier), puis adresse confirmée avec le lien transmis par le bureau ; le document suit');
  }
  check(members.length === VOTERS, `activation : ${members.length} membres ont choisi leur mot de passe avec leur lien`);

  title('2. Documents, validation des comptes et candidats');
  // Document de chaque membre si l'organisme l'exige (organisation.json : « document_membre »), sinon des seuls candidats
  const withDocument = org.document_membre ? members : members.slice(0, 5);
  for (const m of withDocument.filter((x) => !x.sent)) {
    if (!org.document_membre && !org.document_candidat) await admin('POST', `/api/admin/users/${m.id}/proof-request`, { reason: 'Répétition' });
    m.sent = (await m.call('POST', '/api/auth/proof', upload('proof', letter, 'lettre.pdf'))).status;
  }
  const seen = await admin('GET', `/api/admin/users/${members[0].id}/proof`);
  check(withDocument.every((m) => m.sent === 200) && letter.equals(seen.body), `${withDocument.length} documents envoyés ; celui que le bureau ouvre est identique`);
  if (org.document_membre) {
    const decisions = [];
    for (const m of members) decisions.push((await admin('POST', `/api/admin/users/${m.id}/status`, { status: 'approved' })).status);
    const approved = (await admin('GET', '/api/admin/users?status=approved')).body.users.filter((u) => u.role === 'member');
    check(decisions.every((s) => s === 200) && approved.length === VOTERS, `validation finale par le bureau : ${approved.length} comptes validés après examen de leur document`);
  }
  const opening = Date.now() + 6000;
  const { body: { id } } = await admin('POST', '/api/admin/elections', { title: 'Répétition', starts_at: new Date(opening).toISOString(), ends_at: new Date(opening + 86400e3).toISOString(),
    positions: [{ title: 'Président', seats: 1 }, { title: 'Commissaires aux comptes', seats: 2 }] });
  const page = async (who = admin) => (await who('GET', `/api/elections/${id}`)).body.election;
  const [president, auditors] = (await page()).positions;
  for (const [i, m] of members.slice(0, 5).entries()) await admin('POST', `/api/admin/elections/${id}/candidates`, { user_id: m.id, position_id: i < 2 ? president.id : auditors.id });
  const candidates = (await page()).candidates;
  const of = (position) => candidates.filter((c) => c.position_id === position.id).map((c) => c.id);
  check(of(president).length === 2 && of(auditors).length === 3, 'deux postes, cinq candidats');

  title('3. Vote et sauvegardes (npm run backup lancé à chaque étape)');
  await wait(opening - Date.now() + 200);
  const expected = {};
  const count = (key) => { expected[key] = (expected[key] || 0) + 1; };
  const backupAt = (voters, text) => {
    const file = path.join(DATA, 'backups', PARTIAL);
    const old = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;
    const postponed = script('backup').includes('reportée');
    const now = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;
    const right = voters > 0 && voters < 10 ? postponed && now === old : !postponed && now !== old;
    check(right && backups().join() === PARTIAL, `${voters} votant(s) : ${text}`);
  };
  backupAt(0, 'une copie créée');
  for (const [i, m] of members.entries()) {
    // Un vote blanc à chaque poste (membres 11 et 12), deux choix sur trois candidats au second poste
    const choices = { [president.id]: i === 11 ? [] : [of(president)[i % 3 ? 0 : 1]], [auditors.id]: i === 10 ? [] : [of(auditors)[i % 3], of(auditors)[(i + 1) % 3]] };
    const { status } = await m.call('POST', `/api/elections/${id}/vote`, { choices });
    if (status !== 200) check(false, `vote refusé (${status})`);
    for (const [position, picked] of Object.entries(choices)) if (!picked.length) count(`blanc-${position}`);
    Object.values(choices).flat().forEach(count);
    if ([0, 8].includes(i)) backupAt(i + 1, 'sauvegarde reportée, copie précédente inchangée');
    if (i === 9) backupAt(10, 'copie remplacée, toujours une seule');
  }
  check((await members[0].call('POST', `/api/elections/${id}/vote`, { choices: {} })).status === 409, 'second vote du même membre refusé');
  check(!(await page()).results, 'aucun résultat visible par le bureau avant la clôture');

  title('4. Clôture par deux administrateurs');
  console.log(`  journal temporaire (WAL), après le dernier vote : ${walSize()} octet(s)`);
  const request = await admin('POST', `/api/admin/elections/${id}/close`, { reason: 'Fin de la répétition' });
  console.log(`  journal temporaire (WAL), dès la réponse à la demande : ${walSize()} octet(s)`);
  const { approvals } = (await admin2('GET', '/api/admin/approvals')).body;
  const self = await admin('POST', `/api/admin/approvals/${approvals[0].id}/confirm`);
  const confirmed = await admin2('POST', `/api/admin/approvals/${approvals[0].id}/confirm`);
  const closedAt = Date.now();
  const size = walSize();
  check(request.status === 202 && self.status === 403 && confirmed.status === 200, 'demande acceptée, confirmée par l’autre personne seulement');
  check(size === 0, `journal temporaire (WAL), dès la réponse à la confirmation : ${size} octet(s)`);
  check((await members[1].call('POST', `/api/elections/${id}/vote`, { choices: {} })).status === 400, 'vote refusé après la clôture');

  const journal = async (who = admin) => (await who('GET', '/api/admin/audit?limit=500')).body.entries;
  let entries = [];
  while (Date.now() - closedAt < 60e3 && !(entries = await journal()).some((e) => e.action === 'system.backup')) await wait(500);
  const delay = ((Date.now() - closedAt) / 1000).toFixed(0);
  check(entries.some((e) => e.action === 'system.sealed') && entries.some((e) => e.action === 'system.backup'), `contrôle du vidage et sauvegarde finale faits par le serveur seul, ${delay} s après la clôture`);
  const final = backups();
  check(final.length === 1 && final[0] !== PARTIAL, `la copie faite pendant le vote a disparu, une copie datée la remplace (${final.join()})`);
  check(walSize() === 0, `journal temporaire (WAL), après ces opérations : ${walSize()} octet(s)`);
  check((await admin('GET', '/api/admin/approvals')).body.alerts.length === 0, 'aucune alerte pour le bureau');

  const tally = (results) => Object.fromEntries(results.positions.flatMap((p) => [...p.candidates.map((c) => [c.id, c.votes]), [`blanc-${p.id}`, p.blank]]).filter(([, n]) => n));
  // Chiffres du procès-verbal cohérents entre eux, poste par poste ; pourcentage = voix du candidat / suffrages exprimés à ce poste
  // (avec plusieurs sièges, chaque votant choisit plusieurs candidats : la somme dépasse alors 100 %)
  const coherent = (r) => r.registered === r.voters + r.abstentions && r.positions.every((p) => p.blank + p.expressed === r.voters
    && p.candidates.every((c) => c.percent === (p.expressed ? Math.round((c.votes / p.expressed) * 1000) / 10 : 0)));
  const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
  const { results } = await page(members[0].call);
  check(results.voters === VOTERS && same(tally(results), expected), `résultats exacts : ${results.voters} votants sur ${results.registered}, chaque voix et chaque vote blanc retrouvés, poste par poste`);
  check(coherent(results), 'pour chaque poste : inscrits = votants + abstentions, blancs + exprimés = votants, pourcentages exacts');
  checkConsole(server);
  await server.stop();

  title('5. Restauration complète dans un dossier vide');
  const copy = folder('restauration');
  fs.copyFileSync(path.join(DATA, 'backups', final[0]), path.join(copy, 'vote.db'));
  fs.cpSync(path.join(DATA, 'uploads'), path.join(copy, 'uploads'), { recursive: true });
  if (process.platform !== 'win32') for (const f of fs.readdirSync(copy, { recursive: true })) fs.chmodSync(path.join(copy, f), fs.statSync(path.join(copy, f)).isDirectory() ? 0o755 : 0o644);
  const restored = await start(copy);
  const again = await signIn(restored, 'premier@repetition.test', adminPassword);
  const after = await page(await signIn(restored, members[3].email, memberPassword));
  check(after.phase === 'closed' && after.results.fingerprint === results.fingerprint && same(tally(after.results), expected) && coherent(after.results), 'mêmes résultats, même empreinte');
  let identical = 0;
  for (const m of members.slice(0, 5)) if (letter.equals((await again('GET', `/api/admin/users/${m.id}/proof`)).body)) identical++;
  check(identical === 5, `${identical} documents sur 5 relus, identiques`);
  // La sauvegarde finale précède de quelques instants la ligne qui l'annonce : elle est la seule absente du journal restauré
  const known = entries.filter((e) => e.action !== 'system.backup');
  const found = (await journal(again)).filter((e) => e.id <= known[0].id); // les plus récentes d'abord
  check(isDeepStrictEqual(found, known), `journal du bureau : ${found.length} lignes sur ${known.length}, identiques (date, auteur, action et détail)`);
  if (process.platform !== 'win32') {
    const open = ['', ...fs.readdirSync(copy, { recursive: true })].filter((f) => fs.statSync(path.join(copy, f)).mode & 0o077);
    check(!open.length, `fichiers restaurés avec des droits trop larges : corrigés au démarrage${open.length ? ` (restent : ${open.join(', ')})` : ''}`);
  }
  checkConsole(restored);
  await restored.stop();
  const db = new DatabaseSync(path.join(copy, 'vote.db'));
  check(db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' && !db.prepare('PRAGMA foreign_key_check').all().length, 'base restaurée : contrôle d’intégrité SQLite et clés étrangères corrects');
  db.close();

  if (!failures) {
    require('../src/database/connection').db.close();
    for (const dir of folders) fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(failures ? `\nRÉSULTAT : ${failures} contrôle(s) en échec. Données de l'essai : ${DATA}` : '\nRÉSULTAT : répétition réussie, du premier compte à la restauration.');
  process.exit(failures ? 1 : 0);
}
main().catch((err) => { console.error(err); process.exit(1); });
