// Gestion du cookie de session (jeton JWT signé, httpOnly)
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { IS_PROD, session } = require('../config');
const { JWT_SECRET } = require('./secret');
const { db } = require('../database/connection');

const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: IS_PROD };

function openSession(res, user) {
  // t = date d'ouverture en millisecondes (iat du JWT n'est précis qu'à la seconde) ; sid = identifiant de la session
  const token = jwt.sign({ uid: user.id, t: Date.now(), sid: crypto.randomUUID() }, JWT_SECRET,
    { expiresIn: Math.floor(session.maxAgeMs / 1000), algorithm: 'HS256' });
  res.cookie(session.cookieName, token, { ...cookieOptions, maxAge: session.maxAgeMs });
}

/** Ferme la session : cookie effacé ET jeton révoqué (une copie du cookie ne sert plus à rien). */
function closeSession(req, res) {
  const s = readSession(req);
  if (s?.sid) {
    const now = new Date().toISOString();
    db.prepare('DELETE FROM revoked_sessions WHERE expires_at < ?').run(now);
    db.prepare('INSERT OR IGNORE INTO revoked_sessions (sid, expires_at) VALUES (?, ?)').run(s.sid, new Date(s.expiresAt).toISOString());
  }
  res.clearCookie(session.cookieName, cookieOptions);
}

const isRevoked = (sid) => !!db.prepare('SELECT 1 FROM revoked_sessions WHERE sid = ?').get(sid);

/** Renvoie { uid, issuedAt, sid, expiresAt } contenus dans le jeton, ou null s'il est invalide, expiré ou révoqué. */
function readSession(req) {
  const token = req.cookies?.[session.cookieName];
  if (!token) return null;
  try {
    const { uid, t, iat, sid, exp } = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (!sid || isRevoked(sid)) return null; // jetons antérieurs sans identifiant : reconnexion demandée
    return { uid, issuedAt: t ?? iat * 1000, sid, expiresAt: exp * 1000 };
  } catch {
    return null;
  }
}

module.exports = { openSession, closeSession, readSession };
