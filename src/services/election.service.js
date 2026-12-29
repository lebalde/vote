// Logique métier des scrutins : phases, candidatures et vote
//
// Déroulement d'un scrutin :
//   candidacy  →  upcoming  →  open  →  closed
//   (appel à      (campagne,   (vote)   (résultats
//   candidatures) examen par            visibles des
//                 le bureau)           comptes validés)

const crypto = require('node:crypto');
const { db, transaction, compact } = require('../database/connection');
const { HttpError } = require('../utils/http');
const { t } = require('../i18n');
const { organisation: org, localize } = require('../config/organisation');
const { SOURCE_LANG } = require('../i18n/languages');
/** Textes enregistrés en base (titre d'un second tour…) : dans la langue par défaut de l'organisme. */
const T = (key, vars) => t(org.langue_par_defaut, key, vars);

// ---------- Phases ----------

/** Phase du scrutin à l'instant `now`, calculée à partir des dates (aucune action manuelle nécessaire). */
function phaseOf(election, now = new Date()) {
  if (election.candidacy_ends_at && now < new Date(election.candidacy_ends_at)) return 'candidacy';
  if (now < new Date(election.starts_at)) return 'upcoming';
  if (now >= new Date(election.ends_at)) return 'closed';
  return 'open';
}

/** Départage : liste figée dès la création. Autres scrutins : dès l'ouverture. */
const candidatesLocked = (election) => election.runoff_of_position_id != null || ['open', 'closed'].includes(phaseOf(election));

function requireEditableCandidates(election) {
  if (election.runoff_of_position_id != null) throw new HttpError(409, 'Seuls les candidats à égalité participent à ce tour. La liste est figée.');
  if (candidatesLocked(election)) {
    throw new HttpError(400, 'Le vote a commencé : la liste des candidats ne peut plus être modifiée.');
  }
}

const runoffId = (positionId) =>
  db.prepare('SELECT id FROM elections WHERE runoff_of_position_id = ?').get(positionId)?.id ?? null;

// ---------- Lecture ----------

const findById = (id) => db.prepare('SELECT * FROM elections WHERE id = ?').get(id);
const listAll = () => db.prepare('SELECT * FROM elections ORDER BY starts_at DESC').all();

function getOrFail(id) {
  const election = findById(id);
  if (!election) throw new HttpError(404, 'Élection introuvable.');
  return election;
}

/** Postes à pourvoir du scrutin, dans l'ordre choisi par le bureau. */
const positionsOf = (electionId) =>
  db.prepare('SELECT id, title, seats FROM positions WHERE election_id = ? ORDER BY sort_order, id').all(electionId);

/** Candidats acceptés (ceux qui figurent sur le bulletin). */
const approvedCandidates = (electionId) =>
  db.prepare(`SELECT c.id, c.position_id, c.name, c.program, u.university, u.city, u.country
              FROM candidates c LEFT JOIN users u ON u.id = c.user_id
              WHERE c.election_id = ? AND c.status = 'approved' ORDER BY c.name`).all(electionId);

/** Toutes les candidatures, avec les informations du membre (vue administrateur). */
const allCandidacies = (electionId) =>
  db.prepare(`SELECT c.id, c.user_id, c.position_id, p.title AS position_title, c.name, c.program, c.status, c.review_note,
                     c.created_at, u.email, u.university, u.city, u.country, u.member_since, u.proof_file IS NOT NULL AS has_proof, u.proof_uploaded_at,
                     u.status AS member_status
              FROM candidates c LEFT JOIN users u ON u.id = c.user_id LEFT JOIN positions p ON p.id = c.position_id
              WHERE c.election_id = ? ORDER BY c.status = 'pending' DESC, p.sort_order, c.created_at`).all(electionId);

const candidacyOf = (userId, electionId) =>
  db.prepare(`SELECT c.id, c.position_id, p.title AS position_title, c.program, c.status, c.review_note, c.created_at
              FROM candidates c LEFT JOIN positions p ON p.id = c.position_id
              WHERE c.user_id = ? AND c.election_id = ?`).get(userId, electionId) || null;

const hasVoted = (userId, electionId) =>
  !!db.prepare('SELECT 1 FROM participations WHERE user_id = ? AND election_id = ?').get(userId, electionId);
const countParticipants = (electionId) =>
  db.prepare('SELECT COUNT(*) AS n FROM participations WHERE election_id = ?').get(electionId).n;

/** La liste des votants est arrêtée à l'ouverture du vote : date à partir de laquelle elle est figée (ou null). */
const votersFrozenAt = (election) => (['open', 'closed'].includes(phaseOf(election)) ? election.starts_at : null);

const countRegistered = (frozenAt) => (frozenAt
  ? db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'approved' AND role = 'member' AND approved_at <= ?").get(frozenAt).n
  : db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'approved' AND role = 'member'").get().n);

/**
 * Nombre d'inscrits. Avant le vote : les membres validés aujourd'hui. Dès l'ouverture : la liste est arrêtée
 * et son effectif enregistré une fois pour toutes (un refus ou une validation ultérieurs n'y changent rien).
 */
function registeredCount(election) {
  if (election.registered_count != null) return election.registered_count;
  const frozenAt = votersFrozenAt(election);
  const n = countRegistered(frozenAt);
  if (frozenAt) db.prepare('UPDATE elections SET registered_count = ? WHERE id = ? AND registered_count IS NULL').run(n, election.id);
  return n;
}

/** Fige l'effectif des scrutins qui viennent d'ouvrir (appelé régulièrement et avant tout changement de statut). */
function freezeOpenedElections() {
  const now = new Date().toISOString();
  for (const e of db.prepare('SELECT * FROM elections WHERE registered_count IS NULL AND starts_at <= ?').all(now)) registeredCount(e);
}

/** Le membre peut-il voter à ce scrutin ? Renvoie null si oui, sinon la raison. */
function voteRefusal(user, election) {
  if (user.role !== 'member') return "L'administration ne vote pas.";
  if (user.status !== 'approved') return "Votre compte n'a pas encore été validé par le bureau de l'association.";
  if (!user.approved_at || user.approved_at > election.starts_at) {
    return "Votre compte a été validé après l'ouverture de ce vote : la liste des votants était déjà arrêtée.";
  }
  return null;
}

/** Ce membre est-il sur la liste des votants d'un scrutin ouvert en ce moment ? Le bureau ne peut alors plus l'en retirer. */
function onOpenVoterList(user) {
  if (user.role !== 'member' || user.status !== 'approved' || !user.approved_at) return false;
  const now = new Date().toISOString();
  return !!db.prepare('SELECT 1 FROM elections WHERE starts_at <= ? AND ends_at > ? AND starts_at >= ?').get(now, now, user.approved_at);
}

/**
 * Résultats par poste. Pour un poste à N sièges, sont élus les N candidats qui ont le plus de voix.
 * Si l'égalité empêche de départager le dernier siège, les candidats à égalité sont signalés :
 * le bureau applique alors la règle des statuts (second tour…).
 */
function results(electionId, registered) {
  const voters = countParticipants(electionId);
  // Un seul dépouillement par scrutin, même si le bulletin comporte vingt postes.
  const counts = db.prepare(`SELECT position_id, candidate_id, COUNT(*) AS n FROM ballots
                             WHERE election_id = ? GROUP BY position_id, candidate_id`).all(electionId);
  const totals = new Map(counts.map((r) => [`${r.position_id}:${r.candidate_id}`, r.n]));
  const byPosition = new Map();
  const approved = db.prepare(`SELECT id, name, position_id FROM candidates WHERE election_id = ?
                               AND status = 'approved' ORDER BY name, id`).all(electionId);
  for (const { id, name, position_id } of approved) {
    if (!byPosition.has(position_id)) byPosition.set(position_id, []);
    byPosition.get(position_id).push({ id, name, votes: totals.get(`${position_id}:${id}`) ?? 0 });
  }
  const positions = positionsOf(electionId).map((position) => {
    const candidates = (byPosition.get(position.id) || []).sort((a, b) => b.votes - a.votes);
    const blank = totals.get(`${position.id}:null`) ?? 0;
    const withVotes = candidates.filter((c) => c.votes > 0);
    let elected = withVotes.slice(0, position.seats);
    let tied = [];
    const last = elected.at(-1);
    const next = withVotes[position.seats];
    if (last && next && last.votes === next.votes) {
      tied = withVotes.filter((c) => c.votes === last.votes);
      elected = elected.filter((c) => c.votes > last.votes);
    }
    for (const c of candidates) {
      c.elected = elected.includes(c);
      c.tied = tied.includes(c);
    }
    // Procès-verbal du poste, comme pour une élection sur papier. Le vote en ligne n'accepte que des
    // bulletins valides : il ne peut pas y avoir de bulletin nul (plus de choix que de sièges, etc.).
    const expressed = voters - blank;
    for (const c of candidates) c.percent = expressed ? Math.round((c.votes / expressed) * 1000) / 10 : 0;
    return { ...position, candidates, blank, null: 0, expressed, seats_filled: elected.length, tie: tied.length > 0,
      runoff_id: tied.length ? runoffId(position.id) : null };
  });
  // Inscrits : membres sur la liste des votants arrêtée à l'ouverture
  return { registered, voters, abstentions: Math.max(0, registered - voters), positions };
}

// ---------- Administration des scrutins ----------

/** Crée un scrutin et ses postes : [{ title, seats }]. */
function create({ title, description, candidacyEndsAt, startsAt, endsAt, positions }) {
  return transaction(() => {
    const info = db.prepare(`INSERT INTO elections (title, description, candidacy_ends_at, starts_at, ends_at, fingerprint_version)
                             VALUES (?, ?, ?, ?, ?, 2)`)
      .run(title, description, candidacyEndsAt ? candidacyEndsAt.toISOString() : null,
           startsAt.toISOString(), endsAt.toISOString());
    const id = Number(info.lastInsertRowid);
    const insert = db.prepare('INSERT INTO positions (election_id, title, seats, sort_order) VALUES (?, ?, ?, ?)');
    positions.forEach((p, i) => insert.run(id, p.title, p.seats, i));
    return id;
  });
}

/** Clôture immédiatement un vote en cours ; renvoie false s'il n'est pas en cours. */
function closeNow(electionId) {
  const now = new Date().toISOString();
  return db.prepare('UPDATE elections SET ends_at = ? WHERE id = ? AND starts_at <= ? AND ends_at > ?')
    .run(now, electionId, now, now).changes > 0;
}

const remove = (electionId) => db.prepare('DELETE FROM elections WHERE id = ?').run(electionId).changes > 0;

// ---------- Candidatures ----------

/**
 * Ce membre peut-il être candidat à ce scrutin (organisation.json : « anciennete_candidat », « document_candidat ») ?
 * Renvoie null si oui, sinon la raison. Ne concerne que les candidats, jamais les votants.
 */
const candidacyRefusal = (member, election) => seniorityRefusal(member, election) || documentRefusal(member);

/** Document officiel (lettre d'admission, carte d'étudiant…) : le bureau s'en sert pour vérifier la date déclarée. */
const documentRefusal = (member) => (org.document_candidat && !member.proof_file
  ? "Document officiel manquant : le membre doit l'envoyer depuis « Mon compte » avant d'être candidat." : null);

/**
 * Le document est verrouillé tant qu'une candidature est à l'examen ou acceptée dans un scrutin non clos :
 * celui que le bureau a vérifié ne peut être ni remplacé ni supprimé. Une candidature refusée le libère.
 */
const documentLocked = (userId) =>
  db.prepare(`SELECT e.* FROM candidates c JOIN elections e ON e.id = c.election_id
              WHERE c.user_id = ? AND c.status IN ('pending', 'approved')`).all(userId).some((e) => phaseOf(e) !== 'closed');

/** Ancienneté exigée au jour de l'ouverture du vote. */
function seniorityRefusal(member, election) {
  const { mois, depuis } = org.anciennete_candidat;
  if (!mois) return null;
  const label = localize(depuis, SOURCE_LANG);
  if (!member.member_since) return `${label} : absente de la fiche du membre. Le bureau doit l'y ajouter avant toute candidature.`;
  const [y, m, d] = member.member_since.split('-').map(Number);
  // Comparaison de jours, dans le fuseau de l'organisme : un an jour pour jour suffit, quelle que soit l'heure d'ouverture
  const required = new Date(Date.UTC(y, m - 1 + mois, d)).toISOString().slice(0, 10);
  const opening = new Date(election.starts_at).toLocaleDateString('sv-SE', { timeZone: org.fuseau_horaire }); // AAAA-MM-JJ
  if (required <= opening) return null;
  return `${label} : trop récente pour être candidat (au moins ${mois} mois exigés à l'ouverture du vote).`;
}

function requireEligible(member, election) {
  const refusal = candidacyRefusal(member, election);
  if (refusal) throw new HttpError(400, refusal);
}

/** Poste visé par une candidature : obligatoire s'il y a plusieurs postes, implicite s'il n'y en a qu'un. */
function resolvePosition(electionId, positionId) {
  const positions = positionsOf(electionId);
  if (!positionId) {
    if (positions.length === 1) return positions[0];
    throw new HttpError(400, 'Choisissez le poste auquel vous êtes candidat.');
  }
  const position = positions.find((p) => p.id === Number(positionId));
  if (!position) throw new HttpError(400, "Ce poste n'existe pas dans ce scrutin.");
  return position;
}

/**
 * Un membre validé dépose sa candidature pendant l'appel à candidatures, pour un poste.
 * Une seule candidature par membre et par scrutin.
 */
function apply(user, electionId, program, positionId) {
  const election = getOrFail(electionId);
  if (user.role !== 'member') throw new HttpError(403, "L'administration ne peut pas se porter candidate.");
  if (user.status !== 'approved') {
    throw new HttpError(403, 'Seuls les membres dont le compte est validé peuvent se porter candidats.');
  }
  if (phaseOf(election) !== 'candidacy') throw new HttpError(400, "L'appel à candidatures n'est pas ouvert.");
  if (candidacyOf(user.id, electionId)) throw new HttpError(409, 'Vous avez déjà déposé une candidature pour ce scrutin.');
  requireEligible(user, election);
  const position = resolvePosition(electionId, positionId);

  db.prepare('INSERT INTO candidates (election_id, position_id, user_id, name, program) VALUES (?, ?, ?, ?, ?)')
    .run(electionId, position.id, user.id, user.full_name, program);
}

/** Un membre retire sa candidature, tant que l'appel à candidatures est ouvert. */
function withdraw(user, electionId) {
  const election = getOrFail(electionId);
  if (phaseOf(election) !== 'candidacy') {
    throw new HttpError(400, "L'appel à candidatures est terminé : contactez le bureau pour retirer votre candidature.");
  }
  const r = db.prepare('DELETE FROM candidates WHERE user_id = ? AND election_id = ?').run(user.id, electionId);
  if (!r.changes) throw new HttpError(404, 'Aucune candidature à retirer.');
}

/** Candidature avec son poste et son scrutin (pour le journal du bureau). */
const describeCandidate = (id) => db.prepare(`SELECT c.id, c.name, p.title AS position_title, e.title AS election_title
  FROM candidates c JOIN positions p ON p.id = c.position_id JOIN elections e ON e.id = c.election_id WHERE c.id = ?`).get(id);

/** Le bureau accepte ou refuse une candidature (jusqu'à l'ouverture du vote). */
function review(candidateId, status, note) {
  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(candidateId);
  if (!candidate) throw new HttpError(404, 'Candidature introuvable.');
  const election = findById(candidate.election_id);
  requireEditableCandidates(election);
  // La fiche a pu être corrigée depuis le dépôt : la condition est vérifiée de nouveau à l'acceptation
  const member = status === 'approved' && db.prepare('SELECT * FROM users WHERE id = ?').get(candidate.user_id);
  if (member) requireEligible(member, election);
  db.prepare('UPDATE candidates SET status = ?, review_note = ? WHERE id = ?').run(status, note || null, candidateId);
  return describeCandidate(candidateId);
}

/** Le bureau inscrit directement un membre validé comme candidat (candidature acceptée d'office). */
function addByAdmin(electionId, userId, program, positionId) {
  const election = getOrFail(electionId);
  requireEditableCandidates(election);
  const member = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'member'").get(userId);
  if (!member) throw new HttpError(404, 'Membre introuvable.');
  if (member.status !== 'approved') throw new HttpError(400, "Ce membre n'est pas validé.");
  if (candidacyOf(userId, electionId)) throw new HttpError(409, 'Ce membre est déjà candidat à ce scrutin.');
  requireEligible(member, election);
  const position = resolvePosition(electionId, positionId);

  const info = db.prepare(`INSERT INTO candidates (election_id, position_id, user_id, name, program, status) VALUES (?, ?, ?, ?, ?, 'approved')`)
    .run(electionId, position.id, userId, member.full_name, program);
  return describeCandidate(Number(info.lastInsertRowid));
}

// ---------- Vote ----------

/**
 * Enregistre un vote. `choices` : { [id du poste]: [ids des candidats choisis] }.
 * Pour chaque poste, le membre choisit jusqu'à autant de candidats que de sièges, ou vote blanc
 * (liste vide explicite). La participation (qui) et les bulletins (pour qui) sont écrits dans
 * des tables sans lien, au sein d'une même transaction.
 */
function castVote(user, electionId, choices) {
  const election = getOrFail(electionId);
  if (phaseOf(election) !== 'open') throw new HttpError(400, "Ce scrutin n'est pas ouvert au vote.");
  registeredCount(election);
  const refusal = voteRefusal(user, election);
  if (refusal) throw new HttpError(403, refusal);
  if (!choices || typeof choices !== 'object' || Array.isArray(choices)) throw new HttpError(400, 'Bulletin invalide.');

  const positions = positionsOf(electionId);
  // Les réponses incomplètes ne doivent jamais valoir consentement à un vote blanc.
  if (hasVoted(user.id, electionId)) throw new HttpError(409, 'Vous avez déjà voté pour ce scrutin.');
  if (!positions.length || positions.some((p) => !Object.hasOwn(choices, p.id) || choices[p.id] == null)) {
    throw new HttpError(400, 'Choisissez un candidat ou votez blanc pour chaque poste.');
  }
  const unknown = Object.keys(choices).filter((pid) => !positions.some((p) => String(p.id) === pid));
  if (unknown.length) throw new HttpError(400, 'Bulletin invalide : poste inconnu.');

  const rows = [];
  const accepted = db.prepare("SELECT 1 FROM candidates WHERE id = ? AND position_id = ? AND election_id = ? AND status = 'approved'");
  for (const position of positions) {
    const ids = choices[position.id];
    // Une liste, sans aucune conversion : « true » deviendrait le candidat n° 1
    if (!Array.isArray(ids) || !ids.every(Number.isSafeInteger)) throw new HttpError(400, `${position.title} : candidat invalide.`);
    if (new Set(ids).size !== ids.length) throw new HttpError(400, `${position.title} : un même candidat est choisi deux fois.`);
    if (ids.length > position.seats) {
      throw new HttpError(400, `${position.title} : ${position.seats} choix au maximum.`);
    }
    for (const id of ids) {
      const ok = accepted.get(id, position.id, electionId);
      if (!ok) throw new HttpError(400, `${position.title} : candidat invalide.`);
    }
    if (ids.length) ids.forEach((id) => rows.push([position.id, id]));
    else rows.push([position.id, null]); // vote blanc pour ce poste
  }

  try {
    transaction(() => {
      // Une attente du verrou SQLite peut avoir franchi l'heure de clôture.
      if (phaseOf(getOrFail(electionId)) !== 'open') throw new HttpError(400, "Ce scrutin n'est pas ouvert au vote.");
      db.prepare('INSERT INTO participations (user_id, election_id) VALUES (?, ?)').run(user.id, electionId);
      const insert = db.prepare('INSERT INTO ballots (id, election_id, position_id, candidate_id) VALUES (?, ?, ?, ?)');
      for (const [positionId, candidateId] of rows) insert.run(crypto.randomUUID(), electionId, positionId, candidateId);
    });
  } catch (err) {
    if (/UNIQUE|PRIMARY KEY/.test(String(err.message))) throw new HttpError(409, 'Vous avez déjà voté pour ce scrutin.');
    throw err;
  }
  compact(); // efface l'ordre d'arrivée de ce bulletin (voir database/connection.js)
}

/**
 * Destinataires d'un rappel. Avant l'ouverture : tous les membres validés.
 * Pendant le vote : les membres de la liste des votants qui n'ont pas encore voté (la participation n'est pas secrète,
 * le choix l'est).
 */
function reminderRecipients(election) {
  if (phaseOf(election) === 'open') {
    return db.prepare(`SELECT id, full_name, email FROM users
                        WHERE role = 'member' AND status = 'approved' AND approved_at <= ?
                          AND id NOT IN (SELECT user_id FROM participations WHERE election_id = ?)`).all(election.starts_at, election.id);
  }
  return db.prepare("SELECT id, full_name, email FROM users WHERE role = 'member' AND status = 'approved'").all();
}

/**
 * Second tour pour un poste où une égalité empêche de pourvoir les derniers sièges : nouveau scrutin avec
 * les seuls candidats à égalité (acceptés d'office), pour les sièges restants. Renvoie l'id du nouveau scrutin.
 */
function createRunoff(electionId, positionId, startsAt, endsAt) {
  const election = getOrFail(electionId);
  if (phaseOf(election) !== 'closed') throw new HttpError(400, 'Le second tour se prépare après la clôture du vote.');
  const position = results(electionId, 0).positions.find((p) => p.id === Number(positionId));
  if (!position) throw new HttpError(404, 'Poste introuvable dans ce scrutin.');
  if (!position.tie) throw new HttpError(400, "Il n'y a pas d'égalité à départager pour ce poste.");
  const tied = position.candidates.filter((c) => c.tied);
  const seats = position.seats - position.seats_filled;
  return transaction(() => {
    // BEGIN IMMEDIATE sérialise la vérification et la création entre les connexions.
    const existing = runoffId(position.id);
    if (existing != null) throw new HttpError(409, 'Un départage existe déjà pour ce poste.', { runoff_id: existing });
    const id = create({
      title: (election.runoff_of_position_id
        ? T('Départage du scrutin n° {id} — {position}', { id: election.id, position: position.title })
        : T('Second tour — {position} ({title})', { position: position.title, title: election.title })).slice(0, 150),
      description: T(seats > 1
        ? 'Départage des candidats à égalité au tour précédent ({votes} voix chacun), pour {seats} sièges.'
        : 'Départage des candidats à égalité au tour précédent ({votes} voix chacun), pour 1 siège.', { votes: tied[0].votes, seats }),
      candidacyEndsAt: null, startsAt, endsAt, positions: [{ title: position.title, seats }],
    });
    const [newPosition] = positionsOf(id);
    const copy = db.prepare(`INSERT INTO candidates (election_id, position_id, user_id, name, program, status)
                             SELECT ?, ?, user_id, name, program, 'approved' FROM candidates WHERE id = ?`);
    for (const c of tied) copy.run(id, newPosition.id, c.id);
    db.prepare('UPDATE elections SET runoff_of_position_id = ? WHERE id = ?').run(position.id, id);
    return { id, position, tied, seats };
  });
}

module.exports = {
  reminderRecipients, createRunoff,
  phaseOf, candidatesLocked, findById, getOrFail, listAll, positionsOf, approvedCandidates, allCandidacies, candidacyOf,
  hasVoted, countParticipants, votersFrozenAt, registeredCount, freezeOpenedElections, voteRefusal, onOpenVoterList, candidacyRefusal, documentRefusal, documentLocked, results, create, closeNow, remove, apply, withdraw, review, addByAdmin, castVote,
};
