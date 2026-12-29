// Double validation : un administrateur demande, un AUTRE confirme. Sert aux décisions qui peuvent priver un membre
// de son vote : clôture anticipée, changement de l'adresse e-mail d'un votant. Rien ne change avant la confirmation.
const { db, transaction } = require('../database/connection');
const { HttpError, cleanLine } = require('../utils/http');
const elections = require('./election.service');
const links = require('./link.service');
const users = require('./user.service');

const VALIDITY = 7 * 24 * 3600e3; // au plus : une demande oubliée ne peut pas être confirmée des semaines plus tard
const REASON_MAX = 200;

// Administrateur en état de confirmer : compte actif, dont le mot de passe personnel a été choisi
const ACTIVE_ADMIN = "role = 'admin' AND status = 'approved' AND must_change_password = 0";

/** Demandes encore valables : ni expirées, ni devenues sans objet (vote terminé, adresse déjà changée). */
const PENDING = `
  SELECT a.*, r.full_name AS requested_by_name, e.title AS election_title, u.full_name AS member_name
    FROM approvals a
    JOIN users r ON r.id = a.requested_by AND r.${ACTIVE_ADMIN.replaceAll(' AND ', ' AND r.')}
    LEFT JOIN elections e ON e.id = a.election_id
    LEFT JOIN users u ON u.id = a.user_id
   WHERE a.status = 'pending' AND a.expires_at > :now
     AND (a.kind <> 'election.close' OR (e.starts_at <= :now AND e.ends_at > :now))
     AND (a.kind <> 'member.email' OR u.email = a.email_before)`;

const list = () => db.prepare(`${PENDING} ORDER BY a.id`).all({ now: new Date().toISOString() });
const find = (id) => db.prepare(`${PENDING} AND a.id = :id`).get({ now: new Date().toISOString(), id });
const closeRequestOf = (electionId) => list().find((a) => a.kind === 'election.close' && a.election_id === electionId) || null;

/** Changer l'adresse d'un compte activé, ou d'un votant pendant un vote, permettrait d'agir à sa place. */
const emailNeedsApproval = (member) => !member.must_change_password || elections.onOpenVoterList(member);

/** Enregistre une demande, après avoir vérifié qu'elle a un motif et qu'un autre administrateur pourra la confirmer. */
function request(admin, kind, { reason, electionId = null, member = null, emailAfter = null }) {
  const other = db.prepare(`SELECT 1 FROM users WHERE ${ACTIVE_ADMIN} AND id <> ?`).get(admin.id);
  if (!other) {
    throw new HttpError(409, 'Cette décision demande deux administrateurs, et vous êtes le seul actif. Un second compte se crée sur le serveur (npm run admin).');
  }
  const text = cleanLine(reason, REASON_MAX);
  if (!text) throw new HttpError(400, 'Indiquez le motif : l’autre administrateur le verra, et il est inscrit au journal.', { reason_required: true });
  const now = Date.now();
  const limit = new Date(now + VALIDITY).toISOString();
  const end = electionId && elections.getOrFail(electionId).ends_at; // une clôture anticipée n'a plus d'objet après la fin du vote
  const expiry = end && end < limit ? end : limit;
  return transaction(() => {
    const target = kind === 'election.close' ? ['election_id', electionId] : ['user_id', member.id];
    if (list().some((a) => a.kind === kind && a[target[0]] === target[1])) {
      throw new HttpError(409, 'Une demande est déjà en attente : confirmez-la ou annulez-la dans « Administration ».');
    }
    // Une demande expirée ou sans objet laisse la place à la nouvelle
    db.prepare(`UPDATE approvals SET status = 'cancelled', decided_at = ? WHERE status = 'pending' AND kind = ? AND ${target[0]} = ?`)
      .run(new Date(now).toISOString(), kind, target[1]);
    const { lastInsertRowid } = db.prepare(`INSERT INTO approvals
      (kind, election_id, user_id, email_before, email_after, reason, requested_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(kind, electionId, member?.id ?? null, member?.email ?? null, emailAfter, text, admin.id,
        new Date(now).toISOString(), expiry);
    return find(Number(lastInsertRowid));
  });
}

function getOrFail(id) {
  const approval = find(Number(id) || 0);
  if (!approval) throw new HttpError(404, 'Cette demande n’est plus en attente.');
  return approval;
}

const decide = (approval, admin, status) => db.prepare('UPDATE approvals SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?')
  .run(status, admin.id, new Date().toISOString(), approval.id);

/** Confirme et applique la demande (tout ou rien). L'auteur de la demande ne peut pas la confirmer lui-même. */
function confirm(id, admin) {
  return transaction(() => {
    const approval = getOrFail(id);
    if (approval.requested_by === admin.id) throw new HttpError(403, 'Un autre administrateur doit confirmer votre demande.');
    if (approval.kind === 'election.close') {
      if (!elections.closeNow(approval.election_id)) throw new HttpError(400, "Ce scrutin n'est pas en cours de vote.");
    } else {
      if (users.findByEmail(approval.email_after)) throw new HttpError(409, `Un autre compte utilise déjà l'adresse ${approval.email_after}.`);
      users.updateEmail(approval.user_id, approval.email_after);
      links.revokeAll(approval.user_id); // les liens envoyés à l'ancienne adresse ne servent plus
    }
    decide(approval, admin, 'confirmed');
    return approval;
  });
}

/** Annulée par son auteur, ou refusée par un autre administrateur. */
function dismiss(id, admin) {
  const approval = getOrFail(id);
  const status = approval.requested_by === admin.id ? 'cancelled' : 'refused';
  decide(approval, admin, status);
  return { approval, status };
}

module.exports = { list, closeRequestOf, emailNeedsApproval, request, confirm, dismiss };
