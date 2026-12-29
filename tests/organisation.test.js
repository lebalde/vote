// L'application se réutilise pour un autre organisme en changeant seulement organisation.json.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'org-test-'));
const file = path.join(tmp, 'organisation.json');
fs.writeFileSync(file, JSON.stringify({
  sigle: 'CJE',
  nom: 'Conseil des Jeunes de l’Exemple',
  instance: 'conseil',
  couleurs: { principale: '#1d4ed8', bandeau: ['#1d4ed8', '#ffffff'] },
  contact: { email: 'contact@cje.example' },
  ville_par_defaut: 'Lyon',
  pays_demande: true, // chaque fiche indique le pays de résidence ; France si rien n'est indiqué
  pays_par_defaut: 'FR',
  profils: { student: 'Membre actif', trainee: 'Membre associé', honneur: 'Membre d’honneur' }, // autant de profils qu'on veut
  etablissement: 'Quartier',
  pays_telephone: [{ indicatif: '+33', pays: 'France', exemple: '6 12 34 56 78' }],
  postes_proposes: ['Président', 'Trésorier'],
}));
process.env.ORGANISATION_FILE = file;
process.env.DATA_DIR = tmp;

const { validateMember } = require('../src/utils/memberData');
const members = require('../src/services/member.service');
const { welcomeText } = require('../src/services/mail.service');
const ExcelJS = require('exceljs');

test("l'identité de l'organisme vient de organisation.json", async () => {
  const { createApp } = require('../src/app');
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/organisation`);
  const { organisation } = await res.json();
  server.close();
  assert.equal(organisation.sigle, 'CJE');
  assert.deepEqual(organisation.contact, { email: 'contact@cje.example', wechat: '' });
  assert.deepEqual(organisation.postes_proposes, ['Président', 'Trésorier']);
});

test('profils, ville et téléphones suivent la configuration', () => {
  const data = validateMember({ full_name: 'Léa Martin', email: 'lea@example.org', university: 'Croix-Rousse',
    member_type: 'membre associé', phone: '+33 6 12 34 56 78' });
  assert.equal(data.member_type, 'trainee');
  assert.equal(data.city, 'Lyon');
  assert.equal(data.phone, '+33612345678');
  assert.throws(() => validateMember({ full_name: 'X', email: 'x@example.org', university: 'Q', member_type: 'Étudiant', phone: '+33612345678' }),
    /Membre actif.*Membre associé/);
  assert.equal(validateMember({ full_name: 'X', email: 'x@example.org', university: 'Q', member_type: 'Membre d’honneur', phone: '+33612345678' }).member_type, 'honneur');
  // Indicatif choisi dans le formulaire : un pays sans règle nationale est accepté (norme internationale)
  assert.equal(validateMember({ full_name: 'X', email: 'x@example.org', university: 'Q', phone_code: '+33', phone: '612345678' }).phone, '+33612345678');
});

test('modèle Excel et message de bienvenue au nom de l’organisme', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await members.buildTemplate());
  const headers = wb.getWorksheet('Membres').getRow(1).values.join('|');
  assert.match(headers, /Profil \(Membre actif \/ Membre associé \/ Membre d’honneur\)/);
  assert.match(headers, /Quartier/);
  assert.doesNotMatch(headers, /Précisez/); // aucun profil à préciser : pas de colonne
  assert.doesNotMatch(headers, /Chine/); // aucune ancienneté exigée : pas de colonne de date
  const text = welcomeText({ full_name: 'Léa Martin', email: 'lea@example.org' }, 'abcd-efgh', 'https://vote.example.org');
  assert.match(text, /CJE \(Conseil des Jeunes/);
  assert.match(text, /Le conseil — CJE/);
});

test('un profil libre s’enregistre en base', () => {
  const { user } = members.createOne({ full_name: 'Ana Roy', email: 'ana@example.org', university: 'Q', member_type: 'honneur', phone: '+33612345678' });
  assert.equal(user.member_type, 'honneur');
});

test('sans inscription en ligne ni document exigé : le bureau crée des comptes validés, la page d’inscription n’existe pas', async () => {
  const { organisation } = require('../src/config/organisation');
  assert.equal(organisation.inscription_en_ligne, false);
  assert.equal(organisation.document_membre, false);
  const { user } = members.createOne({ full_name: 'Paul Roy', email: 'paul@example.org', university: 'Q', phone: '+33612345678' });
  assert.equal(user.status, 'approved');
  const { createApp } = require('../src/app');
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'visiteur@example.org' }),
  });
  server.close();
  assert.equal(res.status, 404);
});

test('libellés par défaut et mots de passe propres à l’organisme, sans rien de l’AESGB dans le code', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await members.buildTemplate());
  assert.ok(wb.getWorksheet('Membres').getRow(1).values.includes('Numéro de membre ou matricule'));
  const { isGuessable } = require('../src/utils/passwords');
  assert.equal(isGuessable('Lyon2024'), true);    // ville de l'organisme
  assert.equal(isGuessable('France1958'), true);  // pays des numéros de téléphone
  assert.equal(isGuessable('cje-cje'), false);    // « cje » seul serait refusé, pas une phrase qui le contient
  assert.equal(isGuessable('Beijing2024'), false); // propre à un autre organisme : rien dans le code
  assert.equal(isGuessable('Conakry2024'), false);
});


// ---------- Pays de résidence (organisation.json : « pays_demande ») ----------

test('pays de résidence : liste ISO complète, noms dans chaque langue, nom ou code accepté, code enregistré', async () => {
  const { createApp } = require('../src/app');
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const { organisation, countries } = await (await fetch(`http://127.0.0.1:${server.address().port}/api/organisation`)).json();
  server.close();
  assert.equal(organisation.pays_demande, true);
  assert.equal(countries.length, 249); // ISO 3166-1 : pays et territoires
  assert.deepEqual(countries.find((c) => c.code === 'GN').name, { fr: 'Guinée', en: 'Guinea' });
  const base = { full_name: 'Léa Martin', email: 'lea@example.org', university: 'Q', phone: '+33612345678' };
  assert.equal(validateMember(base).country, 'FR'); // rien d'indiqué : pays par défaut
  for (const [text, code] of [['gn', 'GN'], ['Guinée', 'GN'], ['GUINEE', 'GN'], ['china', 'CN'], ['Chine', 'CN'], ['Côte d\'Ivoire', 'CI'], ['Royaume-Uni', 'GB'], ['UK', 'GB'], ['RU', 'RU'], ['ru', 'RU'], ['Russie', 'RU']]) {
    assert.equal(validateMember({ ...base, country: text }).country, code, text);
  }
  assert.throws(() => validateMember({ ...base, country: 'Atlantide' }), /Pays inconnu : « Atlantide »/);
  assert.throws(() => validateMember({ ...base, country: 'XK' }), /Pays inconnu/); // pas un code ISO 3166-1
  assert.throws(() => validateMember({ ...base, country: 'Congo' }), /Pays inconnu/); // deux pays portent ce nom : on ne devine pas
});

test('pays dans le fichier Excel (nom ou code, case vide = défaut) et au journal du bureau, dans chaque langue', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await members.buildTemplate());
  const sheet = wb.getWorksheet('Membres');
  const headers = Array.from(sheet.getRow(1).values, (h) => String(h ?? '')); // la case 0 n'existe pas (colonnes numérotées à partir de 1)
  const col = (start) => headers.findIndex((h) => h.startsWith(start));
  assert.ok(col('Pays') > 0, headers.join('|'));
  const help = [];
  wb.worksheets[1].eachRow((r) => help.push(String(r.getCell(1).value)));
  assert.ok(help.includes('• Pays : France par défaut si la case est vide ; sinon son nom ou son code à deux lettres (ex. FR).'), help.join('\n'));
  const lines = [['Awa Chine', 'Chine'], ['Bob Vide', ''], ['Céline Code', 'de'], ['Dan Atlantide', 'Atlantide']];
  lines.forEach(([name, country], i) => {
    const row = sheet.getRow(i + 2);
    row.getCell(col('Nom')).value = name;
    row.getCell(col('E-mail')).value = `${name.split(' ')[0].toLowerCase()}@pays.example`;
    row.getCell(col('Profil')).value = 'Membre actif';
    row.getCell(col('Quartier')).value = 'Q';
    row.getCell(col('Pays')).value = country;
    row.getCell(col('Téléphone principal')).value = `+33 6123456${10 + i}`;
  });
  const refused = await members.importWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.deepEqual(refused.errors.map((e) => e.line), [5]);
  assert.match(refused.errors[0].message, /Pays inconnu : « Atlantide »/);
  sheet.getRow(5).getCell(col('Pays')).value = 'Sénégal';
  sheet.getRow(1).getCell(col('Pays')).value = 'Pays de résidence'; // en-tête retouché : la colonne est quand même reconnue
  const { created } = await members.importWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.deepEqual(created.map(({ user }) => user.country), ['CN', 'FR', 'DE', 'SN']);

  // Le bureau corrige le pays : la liste des membres le montre, le journal le dit dans la langue de chaque lecteur
  require('../src/services/user.service').create({ full_name: 'Admin Pays', email: 'admin@pays.example', university: '-', city: '-',
    password: 'conseil-admin-2027', mustChangePassword: false, role: 'admin' });
  const { createApp } = require('../src/app');
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  let cookie = '';
  const call = async (method, url, json, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method, headers: { cookie, 'Content-Type': 'application/json', ...headers }, body: json ? JSON.stringify(json) : method === 'GET' ? undefined : '{}' });
    const c = res.headers.get('set-cookie');
    if (c) cookie = c.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  try {
    assert.equal((await call('POST', '/api/auth/login', { email: 'admin@pays.example', password: 'conseil-admin-2027' })).status, 200);
    const awa = (await call('GET', '/api/admin/users')).body.users.find((u) => u.email === 'awa@pays.example');
    assert.equal(awa.country, 'CN');
    const saved = await call('POST', `/api/admin/users/${awa.id}`, { ...awa, phone_code: '+33', phone: '612345610', country: 'Guinée' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.user.country, 'GN');
    const [fr] = (await call('GET', '/api/admin/audit?limit=1', undefined, { 'X-Lang': 'fr' })).body.entries;
    const [en] = (await call('GET', '/api/admin/audit?limit=1', undefined, { 'X-Lang': 'en' })).body.entries;
    assert.match(fr.details, /— pays : « CN » → « GN »$/);
    assert.match(en.details, /— country: “CN” → “GN”$/);
    const wrong = await call('POST', `/api/admin/users/${awa.id}`, { ...awa, phone_code: '+33', phone: '612345610', country: 'Atlantide' }, { 'X-Lang': 'en' });
    assert.equal(wrong.status, 400);
    assert.match(wrong.body.error, /^Unknown country: “Atlantide”/);
  } finally {
    server.close();
  }
});

test('pays par défaut inconnu dans organisation.json : le serveur refuse de démarrer, avec un message clair', () => {
  const { spawnSync } = require('node:child_process');
  const bad = path.join(tmp, 'organisation-pays.json');
  fs.writeFileSync(bad, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), pays_par_defaut: 'France' }));
  const run = spawnSync(process.execPath, ['-e', "require('./src/config/organisation')"], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, ORGANISATION_FILE: bad }, encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /« pays_par_defaut » doit être vide ou un code de pays à deux lettres en majuscules/);
});
