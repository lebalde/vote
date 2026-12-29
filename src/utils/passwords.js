// Mots de passe trop faciles à deviner, refusés au moment du choix (recommandation NIST SP 800-63B, § mots de passe courants)
const { organisation, localize } = require('../config/organisation');
const { HttpError } = require('./http');

const simplify = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const COMMON = new Set([
  'password', 'passw0rd', 'p@ssword', 'p@ssw0rd', 'motdepasse', 'mot-de-passe', 'azerty', 'azertyuiop', 'qwerty', 'qwertyuiop', 'qwertz',
  'iloveyou', 'jetaime', 'bonjour', 'salut', 'welcome', 'bienvenue', 'admin', 'administrateur', 'administrator', 'soleil', 'sunshine',
  'football', 'princesse', 'princess', 'doudou', 'loulou', 'chouchou', 'dragon', 'monkey', 'letmein', 'superman', 'basketball',
  'abc', 'abcd', 'abcdef', 'abcdefgh', 'woaini', 'vote', 'election', 'bureau',
  'un-mot-de-passe-long-et-unique', // ancien exemple du guide de déploiement
  // Mots propres à l'organisme (organisation.json) : sigle, instance, ville, pays des numéros, et la liste de l'organisme
  ...[organisation.sigle, organisation.instance, ...organisation.pays_telephone.map((p) => p.pays)]
    .flatMap((v) => (v && typeof v === 'object' ? Object.values(v) : [v])),
  organisation.ville_par_defaut,
  ...organisation.mots_de_passe_interdits,
].map(simplify).filter(Boolean));

/**
 * Raison du refus, ou null. Un mot courant, le nom ou l'e-mail du membre restent faciles à deviner avec quelques chiffres
 * autour (« Password1 », « Diallo1998 ») ; des chiffres seuls sont souvent une date ou un numéro de téléphone.
 */
function isGuessable(password, user = {}) {
  const word = simplify(password).replace(/^[\d\W_]+|[\d\W_]+$/g, ''); // sans les chiffres et signes du début et de la fin
  if (!word || /^(.)\1*$/.test(word)) return true;
  const name = simplify(user.full_name);
  const personal = [...name.split(/\s+/), name.replace(/\s+/g, ''), simplify(user.email).split('@')[0]];
  return COMMON.has(word) || COMMON.has(simplify(password)) || personal.includes(word);
}

function rejectGuessable(password, user) {
  if (isGuessable(password, user)) {
    throw new HttpError(400, 'Mot de passe trop facile à deviner : évitez un mot courant, votre nom ou des chiffres seuls. Trois mots sans rapport font un bon mot de passe.');
  }
}

module.exports = { isGuessable, rejectGuessable };
