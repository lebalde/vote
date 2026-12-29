// Validation des informations d'un membre, communes au fichier Excel et au formulaire du bureau
const { HttpError, cleanLine, normalizeEmail, isEmail } = require('./http');
const { normalizePhone, hasNationalRules } = require('./phone');
const { organisation: org, localize } = require('../config/organisation');
const { SOURCE_LANG } = require('../i18n/languages');
const { parseCountry } = require('./countries');

/** Libellés d'un profil dans toutes les langues de l'organisme. */
const labelsOf = (label) => (typeof label === 'object' ? Object.values(label) : [label]);

const WECHAT_RE = /^[A-Za-z0-9_+-]{3,40}$/; // identifiant WeChat (ou numéro utilisé comme identifiant)

const simplify = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/**
 * Profil du membre, d'après les libellés de organisation.json (ex. « Étudiant(e) », « stagiaire »)
 * ou les clés internes (ex. student). Vide = premier profil. Renvoie null si inconnu.
 */
function parseMemberType(value) {
  const raw = simplify(value);
  if (!raw) return Object.keys(org.profils)[0];
  if (Object.hasOwn(org.profils, raw)) return raw; // clé interne
  const stem = (s) => s.replace(/\(e\)$|e?s?$/, ''); // « Étudiante », « Autres »…
  const v = stem(raw);
  for (const [key, label] of Object.entries(org.profils)) {
    for (const text of labelsOf(label)) {
      const l = stem(simplify(text));
      if (v === key || v === l || (v.length >= 4 && l.startsWith(v))) return key;
    }
  }
  return null;
}

const profileList = () => Object.values(org.profils).map((l) => `« ${localize(l, SOURCE_LANG)} »`).join(' ou ');
const phoneExamples = () => org.pays_telephone.map((p) => `${p.indicatif} ${p.exemple}`).join(', ') || '+33 6 12 34 56 78';

/**
 * Téléphone : avec un indicatif choisi (formulaire), ou deviné (Excel) : un numéro commençant par « + »
 * ou « 00 » est international ; sinon on essaie, dans l'ordre, les pays de organisation.json (« pays_telephone »).
 */
function parsePhone(code, value, label) {
  if (code) return normalizePhone(code, value, label);
  // Sans indicatif : numéro complet (+ ou 00), sinon on essaie les pays de organisation.json dont on connaît le format
  if (/^\s*(\+|00)/.test(value)) return normalizePhone('other', value, label);
  if (!value.trim()) return null;
  for (const { indicatif } of org.pays_telephone.filter((p) => hasNationalRules(p.indicatif))) {
    try {
      return normalizePhone(indicatif, value, label);
    } catch { /* pays suivant */ }
  }
  throw new HttpError(400, `${label} : numéro non reconnu. Écrivez-le avec son indicatif (ex. ${phoneExamples()}).`);
}

/**
 * Date d'ancienneté (ex. arrivée en Chine) : AAAA-MM-JJ, ou JJ/MM/AAAA. Vide = inconnue (null) : le membre peut voter,
 * mais pas se porter candidat si l'organisme exige une ancienneté.
 */
function parseMemberSince(value) {
  let raw = String(value ?? '').trim();
  if (!raw) return null;
  // Excel range parfois une date comme un nombre de jours depuis le 30/12/1899 (ex. 45170 = 2023-09-01)
  if (/^[2-6]\d{4}$/.test(raw)) raw = new Date(Date.UTC(1899, 11, 30 + Number(raw))).toISOString().slice(0, 10);
  const label = localize(org.anciennete_candidat.depuis, SOURCE_LANG) || 'Date';
  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const french = raw.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
  const [y, m, d] = (iso ? iso.slice(1) : french ? french.slice(1).reverse() : []).map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  // Avant 1920, ce n'est pas une ancienneté : Excel change une année tapée seule dans une case de date (« 2024 ») en 16/07/1905
  if (!y || y < 1920 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    throw new HttpError(400, `${label} : date invalide. Écrivez-la sous la forme AAAA-MM-JJ, ex. 2024-09-01.`);
  }
  if (date > new Date(Date.now() + 24 * 3600e3)) throw new HttpError(400, `${label} : cette date est dans le futur.`);
  return date.toISOString().slice(0, 10);
}

/** Précision du profil (ex. « Autre » → « chercheur ») : obligatoire pour les profils à préciser, ignorée pour les autres. */
function parseTypeDetail(memberType, value) {
  if (!org.profils_a_preciser.includes(memberType)) return null;
  const detail = cleanLine(String(value ?? ''), 60);
  if (!detail) throw new HttpError(400, `Profil « ${localize(org.profils[memberType], SOURCE_LANG)} » : précisez la situation du membre (ex. chercheur, professionnel).`);
  return detail;
}

/** Renvoie les données nettoyées d'un membre, ou lève une erreur 400 avec un message clair. */
function validateMember(raw) {
  const countryText = cleanLine(String(raw.country ?? ''), 60);
  const memberType = parseMemberType(raw.member_type);
  // Une précision sans profil choisi : on ne devine pas (le premier profil serait attribué à tort)
  const detailAlone = !String(raw.member_type ?? '').trim() && String(raw.member_type_detail ?? '').trim();
  if (!memberType || detailAlone) throw new HttpError(400, `Profil invalide : écrivez ${profileList()}.`);
  const data = {
    member_type: memberType,
    member_type_detail: parseTypeDetail(memberType, raw.member_type_detail),
    full_name: cleanLine(String(raw.full_name ?? ''), 100),
    email: normalizeEmail(String(raw.email ?? '')),
    university: cleanLine(String(raw.university ?? ''), 120),
    city: cleanLine(String(raw.city ?? ''), 60) || org.ville_par_defaut,
    // Pays de résidence : seulement si l'organisme le demande (code ou nom écrit dans une langue de l'interface)
    country: !org.pays_demande ? null : countryText ? parseCountry(countryText, org.langues) : org.pays_par_defaut || null,
    student_id: cleanLine(String(raw.student_id ?? ''), 50),
    phone: parsePhone(raw.phone_code, String(raw.phone ?? ''), 'Téléphone principal'),
    phone2: parsePhone(raw.phone2_code, String(raw.phone2 ?? ''), 'Téléphone secondaire'),
    wechat: cleanLine(String(raw.wechat ?? ''), 40),
    member_since: parseMemberSince(raw.member_since),
  };
  if (!data.full_name) throw new HttpError(400, 'Le nom complet est obligatoire.');
  if (!isEmail(data.email)) throw new HttpError(400, `Adresse e-mail invalide${data.email ? ` : ${data.email}` : ' ou manquante'}.`);
  if (!data.university) throw new HttpError(400, `${localize(org.etablissement, SOURCE_LANG)} : champ obligatoire.`);
  if (!data.city) throw new HttpError(400, 'La ville est obligatoire.');
  if (org.pays_demande && !data.country) {
    if (!countryText) throw new HttpError(400, 'Le pays est obligatoire.');
    throw new HttpError(400, `Pays inconnu : « ${countryText} ». Écrivez son nom ou son code à deux lettres (ex. FR pour la France).`);
  }
  if (!data.phone) throw new HttpError(400, 'Le téléphone principal est obligatoire.');
  if (data.wechat && !WECHAT_RE.test(data.wechat)) {
    throw new HttpError(400, 'Identifiant WeChat invalide : lettres, chiffres, « _ » ou « - », sans espace.');
  }
  return data;
}

/** Coordonnées modifiables par le membre lui-même : téléphones et WeChat. */
function validateContact(raw) {
  const data = {
    phone: parsePhone(raw.phone_code, String(raw.phone ?? ''), 'Téléphone principal'),
    phone2: parsePhone(raw.phone2_code, String(raw.phone2 ?? ''), 'Téléphone secondaire'),
    wechat: cleanLine(String(raw.wechat ?? ''), 40),
  };
  if (!data.phone) throw new HttpError(400, 'Le téléphone principal est obligatoire.');
  if (data.wechat && !WECHAT_RE.test(data.wechat)) {
    throw new HttpError(400, 'Identifiant WeChat invalide : lettres, chiffres, « _ » ou « - », sans espace.');
  }
  return data;
}

module.exports = { validateMember, validateContact, parseMemberType };
