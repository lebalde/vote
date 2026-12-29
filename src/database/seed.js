// Création du compte administrateur initial (au premier démarrage uniquement)
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { db } = require('./connection');
const { admin, security } = require('../config');
const { organisation, localize } = require('../config/organisation');
const { isGuessable } = require('../utils/passwords');

function ensureAdmin() {
  if (db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) return;
  const email = admin.email || organisation.contact.email.trim().normalize('NFC').toLowerCase();
  if (!email) throw new Error('Indiquez l’adresse du premier administrateur : ADMIN_EMAIL dans .env, ou « contact.email » dans organisation.json.');
  // Le code est public : aucun mot de passe par défaut. Sans ADMIN_PASSWORD, on en tire un au hasard,
  // affiché une seule fois dans la console, et à remplacer dès la première connexion.
  const generated = !admin.password;
  if (!generated && Buffer.byteLength(admin.password) > 72) throw new Error('ADMIN_PASSWORD dépasse 72 octets UTF-8.');
  if (!generated && (admin.password.length < security.passwordMinLength || isGuessable(admin.password, { email }))) {
    throw new Error(`ADMIN_PASSWORD trop court ou trop facile à deviner (au moins ${security.passwordMinLength} caractères). Laissez-le vide pour un mot de passe aléatoire.`);
  }
  const password = admin.password || crypto.randomBytes(12).toString('base64url');
  db.prepare(`INSERT INTO users (full_name, email, university, city, password_hash, role, status, must_change_password)
              VALUES (?, ?, '-', '-', ?, 'admin', 'approved', ?)`)
    .run(`Administrateur ${localize(organisation.sigle)}`, email, bcrypt.hashSync(password, security.bcryptRounds), generated ? 1 : 0);
  console.log(`Compte administrateur créé : ${email}`);
  if (generated) {
    console.warn(`⚠  Mot de passe provisoire de l'administrateur (affiché une seule fois) : ${password}`);
    console.warn('   À remplacer à la première connexion. Pour le choisir vous-même : variable ADMIN_PASSWORD.');
  }
}

module.exports = { ensureAdmin };
