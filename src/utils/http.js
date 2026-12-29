// Petits utilitaires HTTP partagés par les contrôleurs
const { domainToASCII, domainToUnicode } = require('node:url');

/** Erreur métier avec un code HTTP, interceptée par le gestionnaire d'erreurs. */
class HttpError extends Error {
  constructor(status, message, data = {}) {
    super(message);
    this.status = status;
    this.data = data; // détails lus par l'interface (ex. reason_required)
  }
}

/** Caractères invisibles : commandes, et ceux qui inversent le sens d'écriture (« gnp.exe » s'afficherait « exe.png »). */
const INVISIBLE = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** Nettoie une chaîne reçue du client (caractères invisibles, espaces aux deux bouts, longueur maximale). */
const cleanString = (value, max = 200) => (typeof value === 'string' ? value.replace(INVISIBLE, '').trim().slice(0, max) : '');

/** Texte d'une seule ligne (nom, titre, motif…) : un retour à la ligne ou plusieurs espaces deviennent une espace. */
const cleanLine = (value, max = 200) => cleanString(value, Infinity).replace(/\s+/g, ' ').slice(0, max).trim();

const ATOM = "[\\p{L}\\p{M}\\p{N}!#$%&'*+/=?^_`{|}~-]+";
const LABEL = '[\\p{L}\\p{N}](?:[\\p{L}\\p{M}\\p{N}-]*[\\p{L}\\p{M}\\p{N}])?';
const EMAIL_RE = new RegExp(`^(${ATOM}(?:\\.${ATOM})*)@((?:${LABEL}\\.)+(?!\\p{N}+$)${LABEL})$`, 'u');
/**
 * Une seule adresse, dans tous les alphabets, sans nom ni commentaire autour. « x<a@b.org> », « a@b.org; » ou « y,a@b.org »
 * seraient sinon des comptes différents, dont tous les e-mails arriveraient à a@b.org.
 */
const isEmail = (email) => EMAIL_RE.test(email);

/**
 * Adresse e-mail sous sa forme unique : celle qui est enregistrée, recherchée et comptée par les limites de tentatives.
 * Le nom de domaine est réécrit comme le fera la messagerie : « ｇmail.com » (lettre pleine chasse) mène à gmail.com.
 */
function normalizeEmail(value) {
  const email = cleanString(value, 120).normalize('NFC').toLowerCase();
  const [, name, domain] = email.match(EMAIL_RE) || [];
  const real = domain && domainToUnicode(domainToASCII(domain));
  return real ? `${name}@${real}` : email;
}

/** Données d'un utilisateur que l'on peut renvoyer au navigateur (jamais le hash du mot de passe). */
const publicUser = (u) => ({
  id: u.id, member_type: u.member_type, member_type_detail: u.member_type_detail || null, full_name: u.full_name, email: u.email, university: u.university,
  city: u.city, country: u.country || null, phone: u.phone, phone2: u.phone2, wechat: u.wechat, role: u.role, status: u.status,
  lang: u.lang || null, student_id: u.student_id, member_since: u.member_since || null, has_proof: !!u.proof_file,
  proof_requested_at: u.proof_requested_at || null, proof_request_reason: u.proof_request_reason || null, must_change_password: !!u.must_change_password,
});

module.exports = { HttpError, cleanString, cleanLine, normalizeEmail, isEmail, publicUser };
