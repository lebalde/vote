// En-têtes de sécurité HTTP et protection CSRF
const { HttpError } = require('../utils/http');
const { IS_PROD, appUrl } = require('../config');

const CSP = [
  "default-src 'self'", "img-src 'self' data:", "style-src 'self' 'unsafe-inline'", "script-src 'self'",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

/**
 * PDF ouvert dans un onglet (procès-verbal, document d'un membre) : aucun script, aucun autre contenu. Selon sa version, Safari
 * n'affiche rien, ou seulement une vignette, si l'une de ces permissions manque ou si « sandbox » est ajouté (bugs WebKit 284594,
 * 223576, 166630 et 277416). Le navigateur isole déjà sa visionneuse de PDF.
 */
const PDF_CSP = "default-src 'none'; object-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/** Image envoyée par un membre : page isolée. */
const IMAGE_CSP = "default-src 'none'; img-src 'self'; sandbox";

function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': CSP,
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  // Les requêtes de production passent par le proxy HTTPS configuré.
  if (IS_PROD && (!req.secure || req.get('host')?.toLowerCase() !== new URL(appUrl).host)) {
    return res.status(403).set('Cache-Control', 'no-store').end();
  }
  // HTTPS obligatoire pendant 1 an, une fois le site servi en HTTPS (production uniquement)
  if (IS_PROD && req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  // Les réponses de l'API contiennent des données personnelles : jamais en cache
  if (/^\/api(?:\/|$)/i.test(req.path) || req.path === '/' || req.path === '/index.html') res.set('Cache-Control', 'no-store');
  next();
}

/** Les requêtes qui modifient des données doivent être en JSON (bloque les formulaires d'autres sites). */
function requireJson(req, res, next) {
  const isJson = (req.get('content-type') || '').startsWith('application/json');
  if (req.method !== 'GET' && !isJson) return next(new HttpError(415, 'Format JSON requis.'));
  next();
}

/**
 * Protection CSRF supplémentaire (en plus des cookies SameSite=Strict) : une requête qui modifie des données
 * et qui vient d'un autre site (en-tête Origin d'un autre domaine) est refusée, envois de fichiers compris.
 */
function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next(); // outils sans navigateur (tests, scripts) : aucun cookie d'un visiteur en jeu
  let expected;
  try { expected = new URL(`${req.protocol}://${req.get('host')}`).origin; } catch { /* adresse invalide */ }
  if (!expected || origin !== expected) return next(new HttpError(403, 'Requête refusée : origine inconnue.'));
  next();
}

module.exports = { securityHeaders, requireJson, sameOrigin, PDF_CSP, IMAGE_CSP };
