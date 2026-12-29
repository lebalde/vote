// Connexion, déconnexion, mot de passe (activation et réinitialisation par lien envoyé par e-mail), justificatif
const users = require('../services/user.service');
const documents = require('../services/document.service');
const { openSession, closeSession } = require('../utils/session');
const { inTurn } = require('../utils/queue');
const { HttpError, cleanLine, normalizeEmail, isEmail, publicUser } = require('../utils/http');
const elections = require('../services/election.service');
const links = require('../services/link.service');
const mailer = require('../services/mail.service');
const { security, appUrl, IS_PROD } = require('../config');
const { rejectGuessable } = require('../utils/passwords');
const { validateContact, validateMember } = require('../utils/memberData');
const audit = require('../services/audit.service');
const { organisation } = require('../config/organisation');

const A = audit.msg;
const passwordOk = (p) => typeof p === 'string' && p.length >= security.passwordMinLength;
/** bcrypt n'utilise que les 72 premiers octets : au-delà, deux mots de passe différents seraient acceptés l'un pour l'autre. */
const rejectTooLong = (p) => {
  if (typeof p === 'string' && Buffer.byteLength(p) > 72) throw new HttpError(400, 'Mot de passe trop long : 72 octets UTF-8 au maximum.');
};

const uploading = new Set(); // membres dont un fichier est en cours de contrôle

/**
 * Le membre complète ou remplace son justificatif (un dossier refusé est réexaminé). Un membre déjà validé
 * n'envoie que le document officiel exigé des candidats, ou celui que le bureau lui a demandé : son numéro ne se corrige plus que par le bureau.
 */
async function updateProof(req, res) {
  if (req.user.role !== 'member') throw new HttpError(400, 'Non applicable à un administrateur.');
  const approved = req.user.status === 'approved';
  if (approved && !organisation.document_candidat && !req.user.proof_requested_at) throw new HttpError(400, 'Votre compte est déjà validé.');
  if (approved && !req.file) throw new HttpError(400, 'Choisissez un document (PDF, JPG ou PNG).');
  const refuseIfLocked = (user) => {
    if (user.proof_file && elections.documentLocked(user.id)) {
      throw new HttpError(409, 'Votre candidature est à l’examen ou acceptée : ce document ne peut plus être remplacé. Retirez d’abord votre candidature, ou contactez le bureau.');
    }
  };
  refuseIfLocked(req.user);
  const student_id = approved ? '' : cleanLine(req.body?.student_id, 50);
  if (!student_id && !req.file) throw new HttpError(400, 'Indiquez votre numéro de membre ou joignez un justificatif.');
  // Document exigé de chaque membre (organisation.json : « document_membre ») : le numéro seul ne suffit pas
  if (organisation.document_membre && !approved && !req.file && !req.user.proof_file) {
    throw new HttpError(400, 'Joignez votre document officiel (PDF, JPG ou PNG).');
  }

  // Les fichiers sont contrôlés un par un : un même membre n'en a jamais deux dans la file, pour ne pas faire attendre les autres
  if (uploading.has(req.user.id)) throw new HttpError(429, 'Un envoi est déjà en cours : attendez qu’il se termine.');
  uploading.add(req.user.id);
  let checked;
  try { checked = req.file ? await documents.check(req.file.buffer) : null; } finally { uploading.delete(req.user.id); }
  // Relu maintenant : une candidature ou un autre envoi ont pu aboutir pendant le contrôle de ce fichier
  const current = users.findById(req.user.id);
  refuseIfLocked(current);
  const previousFile = current.proof_file;
  const proof = checked && documents.store(checked);
  let user;
  try {
    user = users.updateProof(req.user.id, { student_id, proof });
  } catch (err) {
    if (proof) documents.remove(proof.file); // aucun document sans propriétaire sur le disque
    throw err;
  }
  if (proof && previousFile) documents.remove(previousFile);
  res.json({ user: publicUser(user) });
}

async function login(req, res) {
  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const user = users.findByEmail(email);
  const matches = await inTurn(res, () => users.checkPassword(user, password));
  // Relu après le calcul : un mot de passe remplacé entre-temps n'ouvre plus de session
  const current = user && users.findById(user.id);
  if (!matches || !current || current.password_hash !== user.password_hash || current.email !== user.email) throw new HttpError(401, 'E-mail ou mot de passe incorrect.');
  openSession(res, current);
  res.json({ user: publicUser(current) });
}

function logout(req, res) {
  closeSession(req, res);
  res.json({ ok: true });
}

function me(req, res) {
  res.json({ user: req.user ? publicUser(req.user) : null });
}

async function changePassword(req, res) {
  const { current, next: newPassword } = req.body || {};
  if (typeof current !== 'string' || !await inTurn(res, () => users.checkPassword(req.user, current))) {
    res.locals.wrongPassword = true; // seul cas compté par la limite de tentatives
    throw new HttpError(400, 'Mot de passe actuel incorrect.');
  }
  rejectTooLong(newPassword);
  if (!passwordOk(newPassword)) {
    throw new HttpError(400, `Le nouveau mot de passe doit contenir au moins ${security.passwordMinLength} caractères.`);
  }
  rejectGuessable(newPassword, req.user);
  if (newPassword === current) throw new HttpError(400, "Choisissez un mot de passe différent de l'actuel.");
  const passwordHash = await inTurn(res, () => users.hashPasswordAsync(newPassword));
  // Changé ailleurs pendant le calcul (lien de réinitialisation…) : l'ancien mot de passe ne donne plus ce droit
  if (users.findById(req.user.id).password_hash !== req.user.password_hash) throw new HttpError(400, 'Mot de passe actuel incorrect.');
  users.updatePassword(req.user.id, passwordHash);
  // Les anciennes sessions sont déconnectées : on en ouvre une nouvelle pour cet appareil
  const user = users.findById(req.user.id);
  openSession(res, user);
  res.json({ ok: true, user: publicUser(user) });
  mailer.sendPasswordChangedNotice(user, publicSiteUrl(req)).catch(() => {});
}

/** Nouveau mot de passe valable : longueur minimale, et 72 octets au plus (limite de bcrypt). */
function checkNewPassword(password) {
  rejectTooLong(password);
  if (!passwordOk(password)) {
    throw new HttpError(400, `Le mot de passe doit contenir au moins ${security.passwordMinLength} caractères.`);
  }
}

/**
 * Adresse du site dans les liens envoyés aux visiteurs anonymes. En production, toujours APP_URL : jamais l'en-tête
 * Host de la requête, qu'un attaquant pourrait falsifier pour faire envoyer un lien vers son propre site.
 */
const publicSiteUrl = (req) => appUrl || (IS_PROD ? '' : mailer.siteUrl(req));

/**
 * Mot de passe oublié : un lien de réinitialisation est envoyé à l'adresse du compte (un lien d'activation si le compte
 * n'a jamais été activé). Une adresse sans compte ne reçoit rien. La réponse du site est la même dans tous les cas, et
 * l'envoi se fait après la réponse : ni le message ni la durée ne révèlent qui est inscrit.
 */
function forgotPassword(req, res) {
  const email = normalizeEmail(req.body?.email);
  if (!isEmail(email)) throw new HttpError(400, 'Adresse e-mail invalide.');
  const site = publicSiteUrl(req);
  if (!mailer.isEnabled() || !site) {
    throw new HttpError(503, "La réinitialisation par e-mail n'est pas disponible : contactez le bureau de l'association.");
  }
  res.json({ ok: true });
  setImmediate(async () => {
    try {
      const user = users.findByEmail(email);
      if (!user || user.status === 'rejected') return;
      const purpose = user.must_change_password ? 'activation' : 'reset';
      const token = links.issue(user.id, purpose);
      const link = `${site}/#/lien/${token}`;
      await (purpose === 'activation' ? mailer.sendWelcome(user, link, () => links.find(token)) : mailer.sendReset(user, link));
    } catch (err) {
      console.error('[mot de passe oublié]', err.message);
    }
  });
}

/**
 * Inscription en ligne (organisation.json : « inscription_en_ligne ») : le visiteur remplit sa fiche, sans aucun fichier.
 * Le compte est créé « en attente », sans mot de passe ; un lien envoyé à l'adresse saisie permet de la confirmer et de
 * choisir son mot de passe. Seul un compte confirmé envoie ensuite son document (POST /proof, « Mon compte ») : aucun
 * inconnu ne dépose de fichier sur le serveur. Le bureau valide le compte après avoir vu le document.
 * Une adresse déjà inscrite reçoit la même réponse, et rien ne change sur son compte : seul son titulaire est prévenu par
 * e-mail. Le site ne révèle donc pas qui est inscrit.
 */
function register(req, res) {
  if (!organisation.inscription_en_ligne) throw new HttpError(404, 'Route inconnue.'); // comme si la page n'existait pas
  const site = publicSiteUrl(req);
  const data = validateMember(req.body || {});
  if (!['on', 'true', '1'].includes(String(req.body?.consent))) {
    throw new HttpError(400, 'Cochez la case pour accepter que le bureau consulte vos informations.');
  }
  const lang = organisation.langues.includes(req.body?.lang) ? req.body.lang : req.lang;
  if (users.unconfirmedCount() >= security.maxUnconfirmedRegistrations) {
    throw new HttpError(503, 'Beaucoup d’inscriptions en ce moment : réessayez dans quelques minutes. Si cela dure, contactez le bureau.');
  }
  res.locals.computing = true; // formulaire valable : cette inscription compte dans les limites (un e-mail peut partir)

  const existing = users.findByEmail(data.email);
  const user = existing ? null : audit.record(null, (log) => {
    const created = users.create({ ...data, status: 'pending', selfRegistered: true, lang });
    log('member.register', A('Inscription en ligne reçue (adresse pas encore confirmée) : {who}', { who: `${created.full_name} (${created.email})` }));
    return created;
  });
  res.json({ ok: true, email: mailer.isEnabled() && !!site });
  // Envoi après la réponse : sa durée ne révèle pas si l'adresse avait déjà un compte
  setImmediate(async () => {
    try {
      if (!mailer.isEnabled() || !site) return;
      if (user) {
        const token = links.issue(user.id, 'activation');
        await mailer.sendWelcome(user, `${site}/#/lien/${token}`, () => links.find(token));
      } else if (existing && existing.status !== 'rejected') await mailer.sendAlreadyRegistered(existing, site);
    } catch (err) {
      console.error('[inscription]', err.message);
    }
  });
}

/** Avant d'afficher le formulaire : le lien est-il encore valable, et pour quel compte ? */
function checkLink(req, res) {
  const { link, user } = links.find(req.body?.token);
  res.json({ purpose: link.purpose, email: user.email });
}

/** Le membre choisit son mot de passe avec son lien (activation ou réinitialisation) : il est connecté. */
async function useLink(req, res) {
  const password = req.body?.password;
  checkNewPassword(password);
  rejectGuessable(password, links.find(req.body?.token).user);
  const { user, purpose } = await inTurn(res, () => links.use(req.body?.token, password)); // parti avant son tour : le lien reste bon
  openSession(res, user);
  res.json({ user: publicUser(user), purpose });
  if (purpose === 'reset') await mailer.sendPasswordChangedNotice(user, publicSiteUrl(req));
}

/** Le membre met à jour ses coordonnées (téléphones, WeChat). Nom, e-mail et établissement : via le bureau. */
function updateContact(req, res) {
  if (req.user.role !== 'member') throw new HttpError(400, 'Non applicable à un administrateur.');
  const user = users.updateContact(req.user.id, validateContact(req.body || {}));
  res.json({ user: publicUser(user) });
}

/** Langue choisie par le membre : interface, e-mails et documents. */
function setLanguage(req, res) {
  const { lang } = req.body || {};
  if (!organisation.langues.includes(lang)) throw new HttpError(400, 'Langue non disponible.');
  res.json({ user: publicUser(users.setLanguage(req.user.id, lang)) });
}

module.exports = { register, setLanguage, updateContact, updateProof, login, logout, me, changePassword, forgotPassword, checkLink, useLink };
