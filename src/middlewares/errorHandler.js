// Gestion centralisée des erreurs et des routes inconnues (messages dans la langue du visiteur)
const { HttpError } = require('../utils/http');
const { translate, requestLang } = require('../i18n');

function notFound(req, res, next) {
  next(new HttpError(404, 'Route inconnue.'));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const lang = req.lang || requestLang(req);
  // Page ouverte directement dans le navigateur (document d'un membre, PDF) : le message seul, lisible
  if (err instanceof HttpError && req.accepts(['json', 'html']) === 'html') return res.status(err.status).type('text/plain').send(translate(lang, err.message));
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: translate(lang, 'JSON invalide.') });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: translate(lang, 'Requête trop volumineuse.') });
  if (err instanceof HttpError) return res.status(err.status).json({ ...err.data, error: translate(lang, err.message) });
  // Autres erreurs de la requête elle-même (adresse ou encodage illisible, envoi interrompu) : 400, rien à corriger ici
  if (err.status >= 400 && err.status < 500) return res.status(400).json({ error: translate(lang, 'Requête invalide.') });
  console.error(err);
  res.status(500).json({ error: translate(lang, 'Erreur interne du serveur.') });
}

/** Langue de la requête, disponible pour toute la suite (req.lang). */
function detectLang(req, res, next) {
  req.lang = requestLang(req);
  next();
}

module.exports = { notFound, errorHandler, detectLang };
