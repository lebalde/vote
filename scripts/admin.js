// Comptes administrateurs nommés : chaque membre du bureau a le sien, le journal dit qui a fait quoi.
// À lancer sur le serveur (accès à la machine requis : aucune page web ne permet de créer un administrateur).
//
//   npm run admin -- list
//   npm run admin -- create prenom.nom@exemple.org "Prénom Nom"   (mot de passe provisoire affiché une fois)
//   npm run admin -- disable prenom.nom@exemple.org                (fin de mandat ; le journal garde son nom)
//   npm run admin -- enable prenom.nom@exemple.org
const crypto = require('node:crypto');
const { db, transaction } = require('../src/database/connection');
const users = require('../src/services/user.service');
const { normalizeEmail, isEmail, cleanLine } = require('../src/utils/http');

const [command, email = '', ...nameParts] = process.argv.slice(2);
const address = normalizeEmail(email);
const fail = (message) => { console.error(message); process.exit(1); };
const admins = () => db.prepare("SELECT id, full_name, email, status FROM users WHERE role = 'admin' ORDER BY id").all();
const activeAdmins = () => admins().filter((a) => a.status === 'approved');

switch (command) {
  case 'list':
    for (const a of admins()) console.log(`${a.status === 'approved' ? 'actif     ' : 'désactivé '} ${a.email}  (${a.full_name})`);
    break;
  case 'create': {
    const name = cleanLine(nameParts.join(' '), 100);
    if (!isEmail(address) || !name) fail('Usage : npm run admin -- create adresse@exemple.org "Prénom Nom"');
    if (users.findByEmail(address)) fail(`Un compte utilise déjà l'adresse ${address}.`);
    const password = crypto.randomBytes(12).toString('base64url');
    transaction(() => {
      users.create({ full_name: name, email: address, university: '-', city: '-', password, role: 'admin', mustChangePassword: true });
      db.prepare("INSERT INTO audit_log (actor_name, action, details) VALUES ('Système', 'admin.create', ?)").run(`Administrateur créé : ${name} (${address})`);
    });
    console.log(`Administrateur créé : ${name} <${address}>`);
    console.log(`Mot de passe provisoire (affiché une seule fois, à changer à la première connexion) : ${password}`);
    break;
  }
  case 'disable':
  case 'enable': {
    const a = admins().find((x) => x.email === address);
    if (!a) fail(`Aucun administrateur avec l'adresse ${address}.`);
    if (command === 'disable' && a.status === 'approved' && activeAdmins().length === 1) fail('Impossible : c\'est le dernier administrateur actif.');
    transaction(() => {
      db.prepare('UPDATE users SET status = ? WHERE id = ?').run(command === 'disable' ? 'rejected' : 'approved', a.id);
      db.prepare("INSERT INTO audit_log (actor_name, action, details) VALUES ('Système', ?, ?)")
        .run(`admin.${command}`, `Administrateur ${command === 'disable' ? 'désactivé' : 'réactivé'} : ${a.full_name} (${a.email})`);
    });
    console.log(`${a.email} : ${command === 'disable' ? 'désactivé' : 'réactivé'}.`);
    break;
  }
  default:
    fail('Commandes : list · create <e-mail> "<Prénom Nom>" · disable <e-mail> · enable <e-mail>');
}
