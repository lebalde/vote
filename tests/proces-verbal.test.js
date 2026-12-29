// Procès-verbal : un document officiel, signé. Le nom de chaque candidat doit y être lisible, quel que soit son alphabet ; sinon le
// bureau est prévenu, et peut corriger le nom jusqu'à l'ouverture du vote.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-test-'));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_TRANSPORT: 'memory' });
const { db } = require('../src/database/connection');
const users = require('../src/services/user.service');
const elections = require('../src/services/election.service');
const { buildMinutes, fingerprint } = require('../src/services/report.service');

const PASSWORD = 'tortue-verte-1';
const passwordHash = users.hashPassword(PASSWORD);
const days = (n) => new Date(Date.now() + n * 24 * 3600e3);
const person = (full_name, email, extra) => users.create({ full_name, email, university: 'Peking University', city: 'Beijing', phone: '+8613800138000',
  passwordHash, mustChangePassword: false, member_since: '2020-01-01', ...extra });

let base;
let server;
before(async () => {
  server = require('../src/app').createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function signIn(email) {
  const headers = { 'Content-Type': 'application/json' };
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers, body: JSON.stringify({ email, password: PASSWORD }) });
  assert.equal(res.status, 200);
  headers.cookie = res.headers.get('set-cookie').split(';')[0];
  return async (method, url, body) => {
    const r = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
}

/** Textes du PDF, relus par un autre programme que celui qui l'a écrit : une ligne par hauteur, ses bords gauche et droit, et la largeur de chaque morceau. */
async function read(buffer) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(buffer), verbosity: 0 }).promise;
  const lines = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent({ disableNormalization: true });
    for (const { str, transform: [, , , , x, y], width } of items.filter((i) => i.str.trim())) {
      const line = lines.find((l) => l.page === n && Math.abs(l.y - y) < 1) || lines[lines.push({ page: n, y, text: '', left: x, right: x, widths: [] }) - 1];
      line.text += `${line.text && x - line.right > 1.5 ? ' ' : ''}${str}`;
      line.right = x + width;
      line.widths.push(width);
    }
  }
  return lines;
}

const election = { id: 1, title: 'Bureau 2027 — 几内亚学生会', starts_at: days(-2).toISOString(), ends_at: days(-1).toISOString() };
const minutes = (candidates, title = 'Président') => ({ registered: 9, voters: 9, abstentions: 0, positions: [{ title, seats: 1, seats_filled: 1, blank: 0, null: 0, expressed: 9, tie: false,
  candidates: candidates.map((name, i) => ({ name, votes: 9 - i, elected: i === 0, tied: false })) }] });

test('noms chinois, pular, vietnamiens… : imprimés en entier, sur la ligne de leurs voix et dans leur colonne', async () => {
  const names = ['李明 Ɓoubacar (Pékin)', 'Mamadou Saïdou DIALLO', '王小红', 'Ɗemba ŊAARI ɲ ƴ ɛ ɔ', 'Nguyễn Văn Đức', 'Łukasz Žižka', 'Иван Петров', '劉國華'];
  const lines = (await read(await buildMinutes(election, minutes(names, '主席 — Présidence'), 'fr'))).map((l) => l.text);
  names.forEach((name, i) => assert.ok(lines.some((l) => l.startsWith(`${name} ${9 - i} voix`)), `${name} : absent de\n${lines.join('\n')}`));
  assert.ok(lines.includes(election.title) && lines.includes('主席 — Présidence — 1 siège à pourvoir'));
  assert.ok(!lines.join().includes('□') && lines.join().includes(fingerprint(election, minutes(names, '主席 — Présidence'))));

  // Les noms les plus longs passent à la ligne, sans déborder sur les voix ni perdre une lettre
  const long = ['王'.repeat(100), 'Ɓ'.repeat(100), `${'Aïssatou Ɓinta '.repeat(6)}BARRY`];
  const wrapped = await read(await buildMinutes(election, minutes(long), 'fr'));
  for (const name of long) {
    const parts = wrapped.filter((l) => l.left < 60 && l.text.length > 2 && name.replaceAll(' ', '').includes(l.text.replace(/ \d voix.*/, '').replaceAll(' ', '')));
    assert.equal(parts.map((l) => l.text.replace(/ \d voix.*/, '')).join('').replaceAll(' ', ''), name.replaceAll(' ', ''));
    assert.ok(parts.length > 1 && parts.slice(1).every((l) => l.right < 320));
  }
});

test('même nom écrit autrement (accent séparé, espace fine, signe invisible) : imprimé exactement comme l’écriture ordinaire', async () => {
  const page = async (names) => (await read(await buildMinutes(election, minutes(names), 'fr'))).filter((l) => !l.text.startsWith('Empreinte'));
  const usual = await page(['\u00c9lodie BAH', 'Saran\xa0KABA', 'Ali SOW']);
  assert.ok(usual.some((l) => l.text.startsWith('\u00c9lodie BAH 9 voix')));
  assert.deepEqual(await page(['E\u0301lodie BAH', 'Saran\u202fKABA', 'Ali\t \u2066SOW\u2069\u200b']), usual);
});

test('alphabet que le document ne connaît pas : signalé par « □ » et une phrase, jamais par d’autres lettres', async () => {
  const lines = (await read(await buildMinutes(election, minutes(['محمد (Mohamed)', 'ߡߊߡߊߘߎ', 'Fatou']), 'fr'))).map((l) => l.text);
  assert.ok(lines.some((l) => l.startsWith('□□□□ (Mohamed) 9 voix')) && lines.some((l) => l.startsWith('□□□□□□ 8 voix')), lines.join('\n'));
  assert.ok(lines.some((l) => l.startsWith('□ : caractère que ce document ne sait pas imprimer.')));
});

test('le bureau est prévenu avant l’ouverture, et le nom corrigé dans la fiche l’est aussi sur le bulletin', async () => {
  const admin = person('Admin', 'admin@pv.test', { role: 'admin' }) && await signIn('admin@pv.test');
  const candidate = person('محمد', 'candidat@pv.test');
  const voter = person('李明', 'votant@pv.test') && await signIn('votant@pv.test');
  db.prepare("UPDATE users SET proof_file = 'x' WHERE id = ?").run(candidate.id);
  const create = (title, startsAt) => {
    const id = elections.create({ title, description: '', candidacyEndsAt: null, startsAt, endsAt: days(3), positions: [{ title: 'Président', seats: 1 }] });
    elections.addByAdmin(id, candidate.id, 'Programme', null);
    return id;
  };
  const [coming, open] = [create('Scrutin 学生会', days(1)), create('Déjà ouvert', days(2))];
  db.prepare('UPDATE elections SET starts_at = ? WHERE id = ?').run(days(-1).toISOString(), open);
  const page = async (id, who = admin) => (await who('GET', `/api/elections/${id}`)).body.election;
  assert.deepEqual((await page(coming)).unprintable, ['محمد']);
  assert.ok(!('unprintable' in await page(coming, voter)));

  const { status } = await admin('POST', `/api/admin/users/${candidate.id}`, { full_name: 'Mohamed ɓA', email: 'candidat@pv.test', member_type: 'student', university: 'Peking University', city: 'Beijing',
    phone_code: '+224', phone: '621 00 00 00', member_since: '2020-01-01' });
  assert.equal(status, 200);
  assert.deepEqual((await page(coming)).unprintable, []);
  assert.deepEqual((await page(coming, voter)).candidates.map((c) => c.name), ['Mohamed ɓA']);
  // Vote commencé : le bulletin et les résultats ne changent plus
  assert.deepEqual((await page(open, voter)).candidates.map((c) => c.name), ['محمد']);
  assert.deepEqual((await page(open)).unprintable, ['محمد']);
});

test('homonymes : numéro de chaque candidature dans le PDF et dans les nouvelles empreintes', async () => {
  const r = minutes(['Alpha Bah', 'Alpha Bah']);
  const [a, b] = r.positions[0].candidates;
  a.id = 41;
  b.id = 73;
  const v2 = { ...election, fingerprint_version: 2 };
  const lines = (await read(await buildMinutes(v2, r, 'fr'))).map((l) => l.text);
  assert.ok(lines.some((l) => l.includes('#41 · Alpha Bah 9 voix')), lines.join('\n'));
  assert.ok(lines.some((l) => l.includes('#73 · Alpha Bah 8 voix')));
  const archived = fingerprint(election, r);
  const current = fingerprint(v2, r);
  [a.id, b.id] = [b.id, a.id];
  assert.equal(fingerprint(election, r), archived);
  assert.notEqual(fingerprint(v2, r), current);
});
