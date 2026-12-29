// Accès aux données des membres
const bcrypt = require('bcryptjs');
const { db, transaction } = require('../database/connection');
const { security, links } = require('../config');
const { organisation: org } = require('../config/organisation');

const STATUSES = ['pending', 'approved', 'rejected'];

const findById = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
const count = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
const findByEmail = (email) => db.prepare('SELECT * FROM users WHERE email = ?').get(email);

/** Calcul lent, demandé par un visiteur : à faire à son tour (voir utils/queue.js). */
const hashPasswordAsync = (password) => bcrypt.hash(password, security.bcryptRounds);
/** Version immédiate, pour les scripts et la création de comptes. */
const hashPassword = (password) => bcrypt.hashSync(password, security.bcryptRounds);
/** Compte pas encore activé : aucun mot de passe ne correspond (le membre choisira le sien avec son lien d'activation). */
const NOT_ACTIVATED = '!non-active';
const DUMMY_HASH = hashPassword('mot-de-passe-factice');
/**
 * Le mot de passe est-il le bon ? Calcul lent, à faire à son tour lui aussi. Il est fait dans tous les cas, même sans compte ou
 * avec un compte pas encore activé : la durée de la réponse ne révèle pas quelles adresses sont inscrites.
 */
async function checkPassword(user, password) {
  const hash = user?.password_hash?.startsWith('$2') ? user.password_hash : null;
  const matches = await bcrypt.compare(typeof password === 'string' ? password : '', hash || DUMMY_HASH);
  return matches && !!hash && typeof password === 'string' && Buffer.byteLength(password) <= 72;
}

/**
 * Crée un compte, pas encore activé, sans aucun mot de passe : le membre choisira le sien avec le lien d'activation envoyé
 * par e-mail. Validé d'office par défaut (scripts, organismes sans document exigé) ; « en attente » quand le bureau doit
 * d'abord voir un document (organisation.json : « document_membre »), ou pour une inscription en ligne (selfRegistered) :
 * le membre envoie son document après avoir confirmé son adresse.
 */
function create({ member_type, member_type_detail, full_name, email, student_id, university, city, country, phone, phone2, wechat, member_since, password, passwordHash,
                  status = 'approved', mustChangePassword = true, role = 'member', selfRegistered = false, lang = null, proof = null }) {
  const info = db.prepare(`INSERT INTO users (member_type, member_type_detail, full_name, email, student_id, university, city, country, phone, phone2, wechat,
                                              member_since, password_hash, status, must_change_password, approved_at, role, self_registered, lang,
                                              proof_file, proof_mime, proof_uploaded_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(member_type || Object.keys(org.profils)[0], member_type_detail || null, full_name, email, student_id || null, university, city, country || null, phone || null, phone2 || null,
         wechat || null, member_since || null, passwordHash || (password ? hashPassword(password) : NOT_ACTIVATED), status, mustChangePassword ? 1 : 0,
         status === 'approved' ? new Date().toISOString() : null, role === 'admin' ? 'admin' : 'member', selfRegistered ? 1 : 0, lang || null,
         proof?.file || null, proof?.mime || null, proof ? new Date().toISOString() : null);
  return findById(info.lastInsertRowid);
}

/** Inscriptions en ligne dont l'adresse n'a pas encore été confirmée (lien d'activation pas encore utilisé). */
const isUnconfirmed = (u) => !!(u && u.self_registered && u.must_change_password && u.role === 'member');

/**
 * Inscriptions en ligne jamais confirmées, sans lien encore valable (durée de config « links », davantage si le bureau en a renvoyé un,
 * ou si le visiteur a demandé « Mot de passe oublié ») : supprimées par l'entretien automatique, document compris.
 */
const expiredRegistrations = () => db.prepare(`SELECT * FROM users u WHERE self_registered = 1 AND must_change_password = 1 AND role = 'member'
  AND created_at <= datetime('now', ?)
  AND NOT EXISTS (SELECT 1 FROM account_links l WHERE l.user_id = u.id AND l.used_at IS NULL AND l.expires_at > ?)`)
  .all(`-${links.activationDays} days`, new Date().toISOString());

/** Supprime une inscription en ligne jamais confirmée (aucun vote, aucune candidature possibles sans mot de passe). */
function removeUnconfirmed(id) {
  return db.prepare('DELETE FROM users WHERE id = ? AND self_registered = 1 AND must_change_password = 1 AND role = \'member\'').run(id).changes > 0;
}

const unconfirmedCount = () => db.prepare('SELECT COUNT(*) AS n FROM users WHERE self_registered = 1 AND must_change_password = 1').get().n;

/** Nouveau mot de passe choisi par le membre : les autres sessions ouvertes sont déconnectées. */
function updatePassword(userId, passwordHash) {
  db.prepare('UPDATE users SET password_hash = ?, password_changed_at = ?, must_change_password = 0 WHERE id = ?')
    .run(passwordHash, new Date().toISOString(), userId);
}

/** Coordonnées modifiées par le membre (téléphones, WeChat). */
function updateContact(userId, { phone, phone2, wechat }) {
  db.prepare('UPDATE users SET phone = ?, phone2 = ?, wechat = ? WHERE id = ?').run(phone, phone2 || null, wechat || null, userId);
  return findById(userId);
}

/** Fiche complète corrigée par le bureau. Un nom corrigé l'est aussi sur ses candidatures avant le vote, sauf en départage. */
function updateProfile(userId, d) {
  db.prepare(`UPDATE users SET member_type = ?, member_type_detail = ?, full_name = ?, email = ?, student_id = ?, university = ?, city = ?,
                               country = ?, phone = ?, phone2 = ?, wechat = ?, member_since = ? WHERE id = ?`)
    .run(d.member_type, d.member_type_detail || null, d.full_name, d.email, d.student_id || null, d.university, d.city, d.country || null, d.phone, d.phone2 || null, d.wechat || null,
         d.member_since || null, userId);
  db.prepare('UPDATE candidates SET name = ? WHERE user_id = ? AND election_id IN (SELECT id FROM elections WHERE runoff_of_position_id IS NULL AND starts_at > ?)')
    .run(d.full_name, userId, new Date().toISOString());
  return findById(userId);
}

const updateEmail = (userId, email) => db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, userId);

/**
 * Met à jour la preuve d'inscription d'un membre (tout ou rien). Un dossier refusé repasse « en attente »
 * pour être réexaminé par le bureau.
 */
const updateProof = (userId, { student_id, proof }) => transaction(() => {
  if (proof) setProofRequest(userId, null); // document reçu : la demande du bureau est satisfaite
  db.prepare(`UPDATE users SET
                student_id        = COALESCE(?, student_id),
                proof_file        = COALESCE(?, proof_file),
                proof_mime        = COALESCE(?, proof_mime),
                proof_uploaded_at = COALESCE(?, proof_uploaded_at),
                status            = CASE WHEN status = 'rejected' THEN 'pending' ELSE status END
              WHERE id = ?`)
    .run(student_id || null, proof?.file || null, proof?.mime || null,
         proof ? new Date().toISOString() : null, userId);
  return findById(userId);
});

/** Justificatif demandé par le bureau (motif), ou demande levée (null). Ne touche jamais au droit de vote. */
function setProofRequest(userId, reason) {
  db.prepare('UPDATE users SET proof_requested_at = ?, proof_request_reason = ? WHERE id = ?')
    .run(reason ? new Date().toISOString() : null, reason || null, userId);
  return findById(userId);
}

/** Supprime la trace du justificatif (le fichier est effacé par document.service). */
function clearProof(userId) {
  db.prepare('UPDATE users SET proof_file = NULL, proof_mime = NULL, proof_uploaded_at = NULL WHERE id = ?').run(userId);
}

/** Clé de comparaison : minuscules, sans accents ni espaces superflus. */
const normalizeKey = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Nom comparé sans tenir compte de l'ordre des mots : « BALDE Boubacar » et « Boubacar Baldé » sont le même nom. */
const nameKey = (s) => normalizeKey(s).split(' ').sort().join(' ');

/**
 * Doublons possibles : comptes de membres qui partagent un matricule, un téléphone, un WeChat ou un nom.
 * Une même personne avec deux comptes validés pourrait voter deux fois : le bureau doit le voir.
 */
function attachDuplicates(rows, everyone) {
  const keysOf = (u) => [
    ['même matricule', normalizeKey(u.student_id)],
    ['même téléphone', u.phone], ['même téléphone', u.phone2],
    ['même WeChat', normalizeKey(u.wechat)],
    ['même nom', nameKey(u.full_name)],
  ].filter(([, v]) => v);
  const index = new Map();
  for (const u of everyone) {
    for (const [, v] of keysOf(u)) {
      if (!index.has(v)) index.set(v, new Set());
      index.get(v).add(u);
    }
  }
  for (const u of rows) {
    const found = new Map();
    for (const [reason, v] of keysOf(u)) {
      for (const other of index.get(v) || []) {
        if (other.id === u.id) continue;
        if (!found.has(other.id)) found.set(other.id, { id: other.id, full_name: other.full_name, email: other.email, status: other.status, reasons: [] });
        const reasons = found.get(other.id).reasons;
        if (!reasons.includes(reason)) reasons.push(reason);
      }
    }
    u.duplicates = [...found.values()];
  }
  return rows;
}

function list(status) {
  const all = db.prepare(`SELECT id, member_type, member_type_detail, full_name, email, student_id, university, city, country, phone, phone2, wechat, member_since, role, status, created_at,
                                 must_change_password, self_registered, proof_file IS NOT NULL AS has_proof, proof_uploaded_at, proof_requested_at, proof_request_reason
                          FROM users ORDER BY created_at DESC`).all();
  const members = all.filter((u) => u.role === 'member');
  const rows = STATUSES.includes(status) ? all.filter((u) => u.status === status) : all;
  return attachDuplicates(rows.filter((u) => u.role === 'member'), members).concat(rows.filter((u) => u.role !== 'member'));
}

/** Change le statut d'un membre ; renvoie false si le membre n'existe pas. */
function setStatus(userId, status) {
  // La date de validation compte pour la liste des votants : un compte validé après l'ouverture d'un vote n'y participe pas
  return db.prepare(`UPDATE users SET approved_at = CASE WHEN ? = 'approved' AND status <> 'approved' THEN ? ELSE approved_at END,
                                      status = ?
                     WHERE id = ? AND role = 'member'`).run(status, new Date().toISOString(), status, userId).changes > 0;
}

/** Langue préférée du membre (interface, e-mails, documents). */
function setLanguage(userId, lang) {
  db.prepare('UPDATE users SET lang = ? WHERE id = ?').run(lang, userId);
  return findById(userId);
}

module.exports = { setLanguage,
  STATUSES, count, unconfirmedCount, isUnconfirmed, expiredRegistrations, removeUnconfirmed, findById, findByEmail, create, hashPassword, hashPasswordAsync, checkPassword, updatePassword, updateContact, updateProfile, updateEmail, updateProof, setProofRequest, clearProof, list, setStatus,
};
