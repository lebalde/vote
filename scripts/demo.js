// Démonstration locale pour un auditeur ou un nouveau développeur : membres fictifs, inscriptions en ligne à valider
// (si organisation.json les prévoit) et trois scrutins (appel à candidatures, vote ouvert, vote clos avec ses résultats).
// Usage : npm run demo            (port 3100 ; autre port : npm run demo -- 3200)
//
// Rien ne touche la vraie base : tout est écrit dans un nouveau dossier temporaire. Le site n'écoute que sur cette
// machine, aucun e-mail n'est envoyé, et les mots de passe sont tirés au hasard à chaque lancement.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const port = Number(process.argv[2]) || 3100;
const adminPassword = crypto.randomBytes(9).toString('base64url');
const memberPassword = crypto.randomBytes(9).toString('base64url');
Object.assign(process.env, {
  DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'vote-demo-')), ADMIN_EMAIL: 'admin@demo.test', ADMIN_PASSWORD: adminPassword,
  NODE_ENV: 'development', SMTP_HOST: '', MAIL_TRANSPORT: 'smtp', APP_URL: '', JWT_SECRET: '',
});

const { db } = require('../src/database/connection');
const { organisation: org } = require('../src/config/organisation');
const users = require('../src/services/user.service');
const elections = require('../src/services/election.service');
const documents = require('../src/services/document.service');

const days = (n) => new Date(Date.now() + n * 24 * 3600e3);
require('../src/database/seed').ensureAdmin();

// Second administrateur : la double validation (clôture anticipée, changement d'e-mail) demande deux personnes
users.create({ full_name: 'Second administrateur', email: 'admin2@demo.test', university: '-', city: '-', password: adminPassword, mustChangePassword: false, role: 'admin' });

const passwordHash = users.hashPassword(memberPassword);
const NAMES = ['Aïssatou Diallo', 'Mamadou Bah', 'Fatoumata Camara', 'Ibrahima Sylla', 'Mariama Barry',
  'Alpha Sow', 'Kadiatou Condé', 'Ousmane Keita', 'Hawa Touré', 'Sékou Traoré'];
// Coordonnées fictives au format de l'organisme (organisation.json) : ville et pays par défaut, premier indicatif proposé
const place = { university: 'Établissement fictif', city: org.ville_par_defaut || 'Ville fictive', country: org.pays_demande ? org.pays_par_defaut || null : null };
const phone = (i, start = '620') => `${org.pays_telephone[0]?.indicatif || '+33'} ${start}00000${i}`;
const members = NAMES.map((full_name, i) => users.create({
  full_name, email: `membre${i + 1}@demo.test`, ...place, phone: phone(i), member_since: '2024-09-01', passwordHash, mustChangePassword: false,
}));
db.prepare("UPDATE users SET approved_at = ? WHERE role = 'member'").run(days(-20).toISOString());

// Document fictif : de chaque membre si l'organisme l'exige (« document_membre »), sinon des quatre premiers (candidats)
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const fakeDocument = () => documents.store({ buffer: pixel, mime: 'image/png', ext: 'png' });
for (const m of org.document_membre ? members : members.slice(0, 4)) users.updateProof(m.id, { proof: fakeDocument() });

// Inscriptions en ligne (la fiche seule ; le document vient après la confirmation de l'adresse) : l'une confirmée avec son
// document (à valider), une jamais confirmée, et, si l'organisme exige un document, une confirmée qui ne l'a pas encore envoyé
if (org.inscription_en_ligne) {
  users.create({ full_name: 'Thierno Inscrit', email: 'inscription1@demo.test', ...place, phone: phone(1, '621'), status: 'pending', selfRegistered: true,
    passwordHash, mustChangePassword: false, proof: org.document_membre ? fakeDocument() : undefined });
  users.create({ full_name: 'Nènè Pas-Confirmée', email: 'inscription2@demo.test', ...place, phone: phone(2, '621'), status: 'pending', selfRegistered: true });
  if (org.document_membre) {
    users.create({ full_name: 'Binta Sans-Document', email: 'inscription3@demo.test', ...place, phone: phone(3, '621'), status: 'pending', selfRegistered: true,
      passwordHash, mustChangePassword: false });
  }
}

/** Scrutin dont les candidats sont déjà acceptés ; ses dates sont ensuite déplacées pour l'ouvrir ou le clore. */
function electionWithCandidates(title) {
  const id = elections.create({ title, description: 'Données fictives.', candidacyEndsAt: null, startsAt: days(1), endsAt: days(5),
    positions: [{ title: 'Président', seats: 1 }, { title: 'Commissaires aux comptes', seats: 2 }] });
  const [president, auditors] = db.prepare('SELECT id FROM positions WHERE election_id = ? ORDER BY sort_order').all(id);
  members.slice(0, 4).forEach((m, i) => elections.addByAdmin(id, m.id, 'Programme fictif.', i < 2 ? president.id : auditors.id));
  const candidates = db.prepare('SELECT id FROM candidates WHERE election_id = ? ORDER BY id').all(id).map((c) => c.id);
  return { id, president: president.id, auditors: auditors.id, candidates };
}
const move = (id, start, end) => db.prepare('UPDATE elections SET starts_at = ?, ends_at = ? WHERE id = ?')
  .run(days(start).toISOString(), days(end).toISOString(), id);

const closed = electionWithCandidates('Démo — vote clos');
move(closed.id, -5, 1);
for (const [i, m] of members.slice(0, 7).entries()) {
  elections.castVote(users.findById(m.id), closed.id, {
    [closed.president]: i === 6 ? [] : [closed.candidates[i % 3 === 0 ? 1 : 0]], // le septième vote blanc
    [closed.auditors]: [closed.candidates[2 + (i % 2)]],
  });
}
move(closed.id, -5, -1);

const open = electionWithCandidates('Démo — vote ouvert');
move(open.id, -1, 5);
elections.create({ title: 'Démo — appel à candidatures', description: 'Données fictives.', candidacyEndsAt: days(3), startsAt: days(5),
  endsAt: days(7), positions: [{ title: 'Président', seats: 1 }] });

require('../src/services/upkeep.service').start(); // contrôles et sauvegarde après chaque clôture, comme en service
require('../src/app').createApp().listen(port, '127.0.0.1', () => {
  console.log(`
Démonstration : http://127.0.0.1:${port}   (Ctrl+C pour arrêter)

  Bureau    admin@demo.test, admin2@demo.test        ${adminPassword}
  Membres   membre1@demo.test … membre10@demo.test   ${memberPassword}
            ${org.document_membre ? '(document déjà envoyé par chacun)' : '(membres 1 à 4 : document déjà envoyé ; membres 5 à 10 : sans document)'}
${org.inscription_en_ligne ? `
  Inscription en ligne : http://127.0.0.1:${port}/#/inscription
            inscription1@demo.test (même mot de passe que les membres) attend la validation du bureau ;${org.document_membre ? `
            inscription3@demo.test (même mot de passe) a confirmé son adresse : « Mon compte » lui demande son document ;` : ''}
            inscription2@demo.test n'a jamais confirmé son adresse. Aucun e-mail ne part ici : pour confirmer une
            inscription, le bureau ouvre « Renvoyer le lien d’activation » et copie le lien affiché.
` : ''}
Base et documents de cette démonstration : ${process.env.DATA_DIR}
`);
}).on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Le port ${port} est déjà utilisé : npm run demo -- ${port + 1}` : err.message);
  process.exit(1);
});
