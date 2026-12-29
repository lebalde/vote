// Clé de signature des sessions : variable JWT_SECRET, sinon générée une fois et conservée dans data/
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR, session } = require('../config');

const MIN_LENGTH = 32; // une clé plus courte se devine : n'importe qui pourrait alors se connecter à la place d'un membre

function loadJwtSecret() {
  if (session.jwtSecret) {
    if (session.jwtSecret.length < MIN_LENGTH) {
      throw new Error(`JWT_SECRET trop court (${MIN_LENGTH} caractères au moins). Laissez-le vide dans .env : une clé sûre est alors créée dans ${DATA_DIR}.`);
    }
    return session.jwtSecret;
  }
  const file = path.join(DATA_DIR, '.jwt_secret');
  const saved = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
  if (saved.length >= MIN_LENGTH) return saved;
  // Premier démarrage, ou fichier resté vide (disque plein ce jour-là) : nouvelle clé, chacun se reconnecte
  const key = crypto.randomBytes(48).toString('hex');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(file, key, { mode: 0o600 });
  return key;
}

module.exports = { JWT_SECRET: loadJwtSecret() };
