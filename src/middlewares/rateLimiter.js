// Limite les tentatives de connexion / inscription (protection contre le « brute force »)
// En Chine, tout un campus sort souvent par la même adresse IP : on protège donc chaque COMPTE
// (échecs de connexion par e-mail) et on garde des limites larges par adresse IP.
const { rateLimit, ipKeyGenerator, MemoryStore } = require('express-rate-limit');
const { security } = require('../config');
const { t } = require('../i18n');
const { normalizeEmail } = require('../utils/http');
const users = require('../services/user.service');

/** Message d'erreur dans la langue du visiteur ; {minutes} : durée de la tranche de comptage (config « security »). */
const msg = (text) => (req) => ({ error: t(req.lang, text, { minutes: Math.round(security.rateWindowMs / 60000) }) });

const common = {
  windowMs: security.rateWindowMs,
  // Aucun compteur dans les en-têtes : celui d'une adresse e-mail dirait qu'elle vient de servir à une inscription
  standardHeaders: false,
  legacyHeaders: false,
  message: msg('Trop de tentatives. Réessayez dans {minutes} minutes.'),
};

/**
 * Limite qui ne compte que les échecs : une requête compte dès son arrivée, puis est décomptée si elle n'a pas échoué.
 * Décomptée aussi si le visiteur est parti pendant l'attente (page rechargée, téléphone verrouillé) : sinon, dix pages
 * rechargées bloqueraient un membre malgré son bon mot de passe. Mais si son calcul avait commencé, elle reste comptée :
 * couper la connexion juste avant la réponse ne permet pas de contourner la limite.
 */
function failureLimit({ failed, keyGenerator, ...options }) {
  const store = new MemoryStore();
  const limiter = rateLimit({ ...common, ...options, store, keyGenerator });
  return (req, res, next) => {
    const key = keyGenerator(req); // dès l'arrivée : l'adresse IP n'est plus connue une fois la connexion coupée
    res.once('close', async () => {
      if (res.writableFinished ? failed(req, res) : res.locals.computing) return;
      await store.decrement(key);
      if (!(await store.get(key))?.totalHits) store.resetKey(key); // plus rien à retenir : pas d'accumulation en mémoire
    });
    limiter(req, res, next);
  };
}

const accountOf = (req) => normalizeEmail(req.body?.email);
const accountLimit = (limit, keyGenerator) => failureLimit({
  limit,
  // Seul un mauvais mot de passe (401) compte : une requête déjà refusée par une autre limite (429) ne compte pas
  failed: (req, res) => res.statusCode === 401,
  keyGenerator,
  message: msg('Trop de tentatives sur ce compte. Réessayez dans {minutes} minutes, ou utilisez « Mot de passe oublié ? ».'),
});

/**
 * Échecs de connexion sur un même compte (les connexions réussies ne comptent pas). Compté par compte ET par adresse IP :
 * quelqu'un qui connaît l'e-mail d'un électeur ne peut pas le bloquer depuis chez lui le jour du vote.
 * Un plafond plus large, toutes adresses confondues, arrête les essais répartis sur de nombreuses adresses.
 */
const loginAccountLimiter = accountLimit(security.loginFailuresPerAccount, (req) => `compte:${accountOf(req)}:${ipKeyGenerator(req.ip)}`);
const loginAccountTotalLimiter = accountLimit(security.loginFailuresPerAccountTotal, (req) => `compte:${accountOf(req)}`);

/**
 * Échecs depuis une même adresse IP, tous comptes confondus. Les réussites ne comptent pas. Une requête en cours compte
 * jusqu'à sa réponse : la limite suit donc le nombre de membres, qui peuvent tous arriver en même temps du même campus.
 */
const networkLimit = (failure) => failureLimit({
  limit: () => Math.max(security.failuresPerIp, security.failuresPerIpPerMember * users.count()),
  failed: (req, res) => res.statusCode === failure,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
});
const loginIpLimiter = networkLimit(401);
/** Liens d'activation et de réinitialisation : seuls les liens non valables (400) comptent. */
const linkLimiter = networkLimit(400);

/** Membre connecté qui change son mot de passe : une session volée ne permet pas de deviner l'actuel. */
const currentPasswordLimiter = failureLimit({
  limit: security.currentPasswordFailures,
  failed: (req, res) => res.locals.wrongPassword,
  keyGenerator: (req) => `membre:${req.user.id}`,
});

/** Documents envoyés par un membre : chacun est analysé en entier, un à la fois. */
const uploadLimiter = rateLimit({
  ...common,
  limit: security.uploadsPerMember,
  keyGenerator: (req) => `envoi:${req.user.id}`,
  message: msg('Trop d’envois. Réessayez dans {minutes} minutes.'),
});

/** Demandes de nouveau mot de passe : quelques-unes par compte, plus largement par adresse IP. */
const passwordRequestLimiters = [
  rateLimit({ ...common, limit: security.passwordRequestsPerIp }),
  rateLimit({ ...common, limit: 5, keyGenerator: (req) => `demande:${accountOf(req)}` }),
];

/**
 * Inscriptions en ligne (chacune peut envoyer un e-mail) : par adresse IP, et par adresse e-mail saisie. Seules comptent les
 * fiches valables (res.locals.computing), même si le visiteur part avant la réponse. Une erreur dans le formulaire ou un
 * serveur trop occupé ne comptent pas : le visiteur corrige et renvoie.
 */
const registrationLimit = (limit, keyGenerator, message) => failureLimit({
  limit, keyGenerator, message,
  failed: (req, res) => !!res.locals.computing,
});
const registrationLimiters = [
  registrationLimit(security.registrationsPerIp, (req) => `inscription:${ipKeyGenerator(req.ip)}`, msg('Trop d’inscriptions depuis ce réseau. Réessayez dans {minutes} minutes.')),
  registrationLimit(security.registrationsPerEmail, (req) => `inscription:${accountOf(req)}`, msg('Trop d’inscriptions avec cette adresse. Réessayez dans {minutes} minutes.')),
];

// Ordre : la limite par compte ET adresse IP s'applique avant le plafond global du compte
module.exports = { loginLimiters: [loginIpLimiter, loginAccountLimiter, loginAccountTotalLimiter], linkLimiter, currentPasswordLimiter, uploadLimiter, passwordRequestLimiters, registrationLimiters };
