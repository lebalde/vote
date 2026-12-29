// Identité de l'organisme qui utilise l'application (nom, couleurs, profils des membres, postes…).
// Tout est dans organisation.json, à la racine du projet : pour un autre organisme, il suffit de modifier
// ce fichier (ou d'en indiquer un autre avec la variable ORGANISATION_FILE), sans toucher au code.
const fs = require('node:fs');
const path = require('node:path');

const { LANGUAGES, SOURCE_LANG } = require('../i18n/languages');
const { CODES: COUNTRY_CODES } = require('../utils/countries');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const IMG_DIR = path.join(ROOT_DIR, 'public', 'assets', 'img');
const file = path.resolve(ROOT_DIR, process.env.ORGANISATION_FILE || 'organisation.json');

const DEFAULTS = {
  langues: ['fr', 'en'],          // langues proposées aux membres (chacun choisit la sienne)
  langue_par_defaut: 'fr',        // si le navigateur du visiteur ne demande aucune de ces langues
  sigle: 'Vote',
  nom: { fr: 'Vote en ligne', en: 'Online voting' },
  instance: { fr: 'bureau', en: 'board' },
  logo: '',                       // image (.png ou .jpg) dans public/assets/img/ (vide = aucun logo)
  contact: { email: '', wechat: '' }, // coordonnées publiques : bouton « Contacter le bureau » (vides = pas de bouton)
  couleurs: { principale: '#009460', bandeau: ['#009460'] },
  ville_par_defaut: '',
  pays_demande: false,          // true : chaque fiche indique le pays de résidence du membre (liste des pays, noms dans la langue de chacun)
  pays_par_defaut: '',          // code à deux lettres présélectionné (ex. « CN », « FR ») ; pris aussi quand la case Excel est vide
  fuseau_horaire: 'UTC',         // heure des e-mails, du procès-verbal et du journal ; jour d'ouverture du vote (ancienneté)
  profils: { student: { fr: 'Étudiant', en: 'Student' }, trainee: { fr: 'Stagiaire', en: 'Trainee' } },
  profils_a_preciser: [],        // profils trop généraux (ex. « Autre ») pour lesquels une précision est obligatoire
  etablissement: { fr: 'Établissement', en: 'Institution' },
  etablissements_suggeres: '',   // fichier de suggestions dans public/assets/data/ (vide = aucune)
  aide_etablissement: '',
  aide_nom: '',                 // texte grisé dans le champ « Nom complet » : comment l'écrire (vide = aucun)
  whatsapp_exclus: [],          // indicatifs où WhatsApp ne fonctionne pas (ex. +86 : bloqué en Chine)
  pays_telephone: [],
  postes_proposes: [],
  anciennete_candidat: { mois: 0, depuis: '' }, // ancienneté exigée pour être candidat (0 = aucune condition)
  document_candidat: false,     // true : un document officiel (PDF ou image) est exigé pour être candidat
  document_membre: false,       // true : aucun compte n'est validé sans document officiel (lettre d'admission, carte…), même pour voter
  // Documents officiels acceptés, cités dans les formulaires et les messages
  documents_acceptes: { fr: 'carte de membre, attestation ou tout document officiel prouvant votre qualité de membre', en: 'membership card, certificate or any official document proving your membership' },
  // Nom du numéro d'identification d'un membre (matricule, n° d'adhérent…) dans les formulaires et le fichier Excel
  matricule: { fr: 'Numéro de membre ou matricule', en: 'Membership or student number' },
  mots_de_passe_interdits: [],  // mots propres à l'organisme, refusés comme mot de passe (ville, pays… ; le sigle l'est toujours)
  inscription_en_ligne: false,  // true : page « S'inscrire », dont le bureau partage le lien ; il valide ensuite chaque compte
  suppression_documents_jours: 0, // documents des membres supprimés ce nombre de jours après le dernier scrutin (0 = jamais, à la main)
};

/**
 * Les textes peuvent être écrits dans une seule langue (« Bureau ») ou dans plusieurs :
 * { "fr": "Bureau", "en": "Board" }. Renvoie le texte dans la langue demandée.
 */
function localize(value, lang) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value ?? '';
  return value[lang] ?? value[SOURCE_LANG] ?? Object.values(value)[0] ?? '';
}

const COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;

function load() {
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error(`organisation.json invalide (${file}) : ${err.message}`);
    console.warn(`⚠  ${file} introuvable : identité par défaut utilisée.`);
  }
  const org = { ...DEFAULTS, ...data, couleurs: { ...DEFAULTS.couleurs, ...data.couleurs } };
  org.contact = { ...DEFAULTS.contact, ...data.contact };
  org.profils = data.profils ?? DEFAULTS.profils; // liste libre : un ou plusieurs profils, au choix de l'organisme
  org.anciennete_candidat = { ...DEFAULTS.anciennete_candidat, ...data.anciennete_candidat };

  // Contrôles : une erreur ici doit empêcher le démarrage plutôt que donner un site cassé
  const profiles = Object.entries(org.profils);
  if (!profiles.length) throw new Error('organisation.json : « profils » doit contenir au moins un profil.');
  for (const [key, label] of profiles) {
    if (!/^[a-z][a-z0-9_]{0,30}$/.test(key) || !localize(label)) {
      throw new Error(`organisation.json : profil « ${key} » invalide (clé en minuscules sans accent ni espace, avec un libellé).`);
    }
  }
  if (!Array.isArray(org.profils_a_preciser) || !org.profils_a_preciser.every((k) => Object.hasOwn(org.profils, k))) {
    throw new Error('organisation.json : « profils_a_preciser » doit être une liste de clés présentes dans « profils ».');
  }
  const { mois, depuis } = org.anciennete_candidat;
  if (!Number.isInteger(mois) || mois < 0 || mois > 600) throw new Error('organisation.json : « anciennete_candidat.mois » doit être un nombre entier de mois (0 = aucune condition).');
  for (const key of ['document_candidat', 'document_membre', 'inscription_en_ligne', 'pays_demande']) {
    if (typeof org[key] !== 'boolean') throw new Error(`organisation.json : « ${key} » doit être true ou false.`);
  }
  const days = org.suppression_documents_jours;
  if (!Number.isInteger(days) || days < 0 || days > 3650) throw new Error('organisation.json : « suppression_documents_jours » doit être un nombre entier de jours (0 = pas de suppression automatique).');
  for (const key of ['documents_acceptes', 'matricule']) {
    if (!localize(org[key])) throw new Error(`organisation.json : « ${key} » ne doit pas être vide.`);
  }
  if (!Array.isArray(org.mots_de_passe_interdits) || !org.mots_de_passe_interdits.every((w) => typeof w === 'string' && w.trim())) {
    throw new Error('organisation.json : « mots_de_passe_interdits » doit être une liste de mots.');
  }
  if (org.pays_par_defaut && !COUNTRY_CODES.includes(org.pays_par_defaut)) {
    throw new Error(`organisation.json : « pays_par_defaut » doit être vide ou un code de pays à deux lettres en majuscules (ex. CN, FR, GN), pas « ${org.pays_par_defaut} ».`);
  }
  if (mois && !localize(depuis)) throw new Error('organisation.json : « anciennete_candidat.depuis » doit nommer la date prise en compte (ex. « Date d\'adhésion »).');
  try {
    new Intl.DateTimeFormat('fr', { timeZone: org.fuseau_horaire });
  } catch {
    throw new Error(`organisation.json : « fuseau_horaire » inconnu (${org.fuseau_horaire}). Exemples : Asia/Shanghai, Africa/Conakry, Europe/Paris.`);
  }
  const { email, wechat } = org.contact;
  if (email && !/^[^\s@<>"'?&]+@[^\s@<>"'?&]+\.[^\s@<>"'?&]+$/.test(email)) throw new Error('organisation.json : « contact.email » n\'est pas une adresse valide.');
  if (wechat && !/^[A-Za-z0-9_+-]{3,40}$/.test(wechat)) throw new Error('organisation.json : « contact.wechat » n\'est pas un identifiant WeChat valide.');
  if (org.logo) {
    if (!/^[\w-]+\.(png|jpe?g)$/i.test(org.logo)) throw new Error('organisation.json : « logo » doit être un nom de fichier .png ou .jpg.');
    if (!fs.existsSync(path.join(IMG_DIR, org.logo))) throw new Error(`organisation.json : logo introuvable (${path.join(IMG_DIR, org.logo)}).`);
  }
  if (!Array.isArray(org.langues) || !org.langues.length || !org.langues.every((l) => l in LANGUAGES)) {
    throw new Error(`organisation.json : « langues » doit être une liste parmi ${Object.keys(LANGUAGES).join(', ')}.`);
  }
  if (!org.langues.includes(org.langue_par_defaut)) throw new Error('organisation.json : « langue_par_defaut » doit faire partie de « langues ».');
  if (!localize(org.sigle) || !localize(org.nom)) throw new Error('organisation.json : « sigle » et « nom » sont obligatoires.');
  const colors = [org.couleurs.principale, ...org.couleurs.bandeau];
  if (!colors.every((c) => COLOR_RE.test(c))) throw new Error('organisation.json : couleurs au format #RRGGBB attendues.');
  for (const p of org.pays_telephone) {
    if (!/^\+\d{1,4}$/.test(p.indicatif) || !localize(p.pays)) throw new Error(`organisation.json : pays_telephone invalide (${JSON.stringify(p)}).`);
  }
  if (org.etablissements_suggeres) {
    if (!/^[\w.-]+\.json$/.test(org.etablissements_suggeres)) throw new Error('organisation.json : etablissements_suggeres doit être un nom de fichier .json.');
    const data = path.join(ROOT_DIR, 'public', 'assets', 'data', org.etablissements_suggeres);
    if (!fs.existsSync(data)) throw new Error(`organisation.json : fichier de suggestions introuvable (${data}).`);
  }
  return Object.freeze(org);
}

const organisation = load();

/** Ce que l'interface a besoin de connaître (rien de secret). */
const publicOrganisation = () => organisation;

/** Chemin du logo sur le disque (pour le PDF), ou null. */
const logoPath = organisation.logo ? path.join(IMG_DIR, organisation.logo) : null;

module.exports = { organisation, publicOrganisation, localize, logoPath };
