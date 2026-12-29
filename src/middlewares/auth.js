// Authentification : chargement de l'utilisateur connecté et contrôle des droits
const { readSession } = require('../utils/session');
const { HttpError } = require('../utils/http');
const users = require('../services/user.service');

/**
 * Charge l'utilisateur depuis la base à chaque requête (statut et rôle toujours à jour).
 * Une session ouverte avant le dernier changement de mot de passe n'est plus valable.
 */
function loadUser(req, res, next) {
  const s = readSession(req);
  const user = s && users.findById(s.uid);
  const changedAt = user?.password_changed_at ? Date.parse(user.password_changed_at) : 0;
  if (user && s.issuedAt >= changedAt) req.user = user;
  next();
}


function requireAuth(req, res, next) {
  if (!req.user) return next(new HttpError(401, 'Veuillez vous connecter.'));
  next();
}

/**
 * Scrutins (candidats, participation, résultats, procès-verbal) : réservés aux comptes validés par le bureau. L'inscription en
 * ligne est ouverte à tous : une adresse e-mail confirmée ne prouve pas que la personne est membre.
 */
function requireApproved(req, res, next) {
  if (req.user?.status === 'approved') return next();
  if (req.user?.status === 'rejected') return next(new HttpError(403, "Votre compte a été refusé par le bureau de l'association."));
  next(new HttpError(403, "Votre compte n'a pas encore été validé par le bureau de l'association."));
}

function requireAdmin(req, res, next) {
  // Un compte administrateur désactivé (npm run admin -- disable) perd aussitôt ses droits
  if (req.user?.role !== 'admin' || req.user.status !== 'approved') return next(new HttpError(403, 'Accès réservé aux administrateurs.'));
  next();
}

// Routes encore permises avec un mot de passe provisoire (le reste attend son remplacement)
const ALLOWED_WITH_TEMPORARY_PASSWORD = ['/auth/me', '/auth/password', '/auth/logout', '/auth/language', '/auth/link', '/auth/link/use', '/organisation'];

/** Première connexion : tant que le mot de passe provisoire n'est pas changé, tout le reste est bloqué. */
function requirePasswordChange(req, res, next) {
  if (req.user?.must_change_password && !ALLOWED_WITH_TEMPORARY_PASSWORD.includes(req.path)) {
    return next(new HttpError(403, 'Choisissez votre mot de passe personnel avant de continuer.'));
  }
  next();
}

module.exports = { loadUser, requireAuth, requireAdmin, requirePasswordChange, requireApproved };
