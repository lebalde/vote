// Liens à usage unique envoyés par e-mail : activation du compte (le membre choisit son premier mot de passe)
// et réinitialisation (mot de passe oublié). Personne d'autre que le membre ne connaît jamais son mot de passe.
//
// Bonnes pratiques appliquées : jeton aléatoire de 256 bits, conservé en base sous forme d'empreinte (SHA-256)
// pour qu'une copie de la base ne permette pas de l'utiliser, à usage unique, durée de validité courte,
// un seul lien valable à la fois par membre et par usage.
const crypto = require('node:crypto');
const { db, transaction } = require('../database/connection');
const { HttpError } = require('../utils/http');
const users = require('./user.service');
const { links: durations } = require('../config');

// Durées de validité : src/config/index.js (« links »)
const VALIDITY = {
  activation: durations.activationDays * 24 * 3600e3,
  reset: durations.resetMinutes * 60e3,
};

const digest = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/** Nouveau lien pour un membre : les liens précédents de même usage ne fonctionnent plus. Renvoie le jeton (à mettre dans le lien). */
function issue(userId, purpose) {
  if (!VALIDITY[purpose]) throw new Error(`Usage inconnu : ${purpose}`);
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  transaction(() => {
    db.prepare('DELETE FROM account_links WHERE (user_id = ? AND purpose = ?) OR expires_at < ?')
      .run(userId, purpose, new Date(now).toISOString());
    db.prepare('INSERT INTO account_links (token_hash, user_id, purpose, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(digest(token), userId, purpose, new Date(now).toISOString(), new Date(now + VALIDITY[purpose]).toISOString());
  });
  return token;
}

/** Lien valable (non utilisé, non expiré) et son compte, sinon erreur 400. */
function find(token) {
  const link = typeof token === 'string' && token.length >= 20 && token.length <= 100
    ? db.prepare('SELECT * FROM account_links WHERE token_hash = ?').get(digest(token)) : null;
  const user = link && users.findById(link.user_id);
  if (!link || !user || link.used_at || link.expires_at < new Date().toISOString() || user.status === 'rejected') {
    throw new HttpError(400, 'Ce lien n’est plus valable (déjà utilisé ou expiré). Demandez-en un nouveau.');
  }
  return { link, user };
}

/**
 * Utilise le lien : le mot de passe choisi devient le seul valable, les sessions ouvertes sont déconnectées,
 * tous les autres liens du membre sont annulés. Renvoie { user, purpose }.
 */
async function use(token, password) {
  find(token); // lien non valable : refusé avant tout calcul
  const passwordHash = await users.hashPasswordAsync(password);
  return transaction(() => {
    const { link, user } = find(token); // vérifié de nouveau : il a pu servir pendant le calcul
    users.updatePassword(user.id, passwordHash);
    db.prepare('DELETE FROM account_links WHERE user_id = ?').run(user.id);
    return { user: users.findById(user.id), purpose: link.purpose };
  });
}

/** Annule tous les liens d'un membre (adresse e-mail remplacée…). */
const revokeAll = (userId) => db.prepare('DELETE FROM account_links WHERE user_id = ?').run(userId);

module.exports = { VALIDITY, issue, find, use, revokeAll };
