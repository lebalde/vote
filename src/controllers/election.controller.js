// Consultation des scrutins, candidatures et vote (membres)
const elections = require('../services/election.service');
const approvals = require('../services/approval.service');
const users = require('../services/user.service');
const { PDF_CSP } = require('../middlewares/security');
const { HttpError, cleanString } = require('../utils/http');
const report = require('../services/report.service');
const { translate } = require('../i18n');

const PROGRAM_MIN = 30;
const PROGRAM_MAX = 3000;

const summary = (election, user) => ({
  ...election,
  phase: elections.phaseOf(election),
  has_voted: elections.hasVoted(user.id, election.id),
});

function list(req, res) {
  res.json({ elections: elections.listAll().map((e) => summary(e, req.user)) });
}

function detail(req, res) {
  const election = elections.getOrFail(Number(req.params.id));
  const isAdmin = req.user.role === 'admin';

  const view = summary(election, req.user);
  view.positions = elections.positionsOf(election.id);
  view.candidates = elections.approvedCandidates(election.id);
  view.my_candidacy = elections.candidacyOf(req.user.id, election.id);
  view.candidates_locked = elections.candidatesLocked(election);
  // Liste des votants arrêtée à l'ouverture du vote
  view.voters_frozen = !!elections.votersFrozenAt(election);
  view.eligible_voters = elections.registeredCount(election);
  if (req.user.role === 'member') {
    view.vote_refusal = translate(req.lang, elections.voteRefusal(req.user, election));
    const refusal = elections.candidacyRefusal(req.user, election);
    view.candidacy_refusal = translate(req.lang, refusal);
    view.document_needed = !!refusal && refusal === elections.documentRefusal(req.user); // seul le document manque
  }
  view.participants = elections.countParticipants(election.id);
  if (isAdmin) {
    view.candidacies = elections.allCandidacies(election.id);
    const named = view.candidacies.filter((c) => (view.candidates_locked ? c.status === 'approved' : c.status !== 'rejected')).map((c) => c.name);
    view.unprintable = report.unprintable([election.title, ...view.positions.map((p) => p.title), ...named]);
    const closing = approvals.closeRequestOf(election.id); // clôture anticipée demandée, pas encore confirmée
    view.close_request = closing && { requested_by_name: closing.requested_by_name, reason: closing.reason };
  }
  // Résultats : personne ne les voit avant la clôture, pas même le bureau (aucun résultat partiel ne peut
  // fuiter ni influencer les votants). Pendant le vote, seule la participation est affichée.
  if (view.phase === 'closed') {
    view.results = elections.results(election.id, view.eligible_voters);
    view.results.fingerprint = report.fingerprint(election, view.results);
  }
  res.json({ election: view });
}

function apply(req, res) {
  const program = cleanString(req.body?.program, PROGRAM_MAX);
  if (program.length < PROGRAM_MIN) {
    throw new HttpError(400, `Présentez votre programme en au moins ${PROGRAM_MIN} caractères.`);
  }
  elections.apply(req.user, Number(req.params.id), program, req.body?.position_id);
  res.status(201).json({ ok: true });
}

function withdraw(req, res) {
  elections.withdraw(req.user, Number(req.params.id));
  res.json({ ok: true });
}

function vote(req, res) {
  // Les onglets partagent le cookie. Seul le compte authentifié décide des droits.
  const expected = req.get('X-Expected-Account');
  if (expected !== undefined && expected !== String(req.user.id)) {
    throw new HttpError(412, 'Le compte connecté a changé. Aucun vote transmis pour ce compte. Rechargez la page et vérifiez votre identité.');
  }
  elections.castVote(req.user, Number(req.params.id), req.body?.choices);
  res.json({ ok: true });
}

/** Procès-verbal en PDF, une fois le vote clos (public pour les membres, comme les résultats). */
async function minutes(req, res) {
  const election = elections.getOrFail(Number(req.params.id));
  if (elections.phaseOf(election) !== 'closed') throw new HttpError(400, 'Le procès-verbal est disponible après la clôture du vote.');
  const registered = elections.registeredCount(election);
  const pdf = await report.buildMinutes(election, elections.results(election.id, registered), req.lang);
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="proces-verbal-scrutin-${election.id}.pdf"`,
    'Content-Security-Policy': PDF_CSP,
    'Cache-Control': 'private, no-store',
  });
  res.send(pdf);
}

module.exports = { minutes, list, detail, apply, withdraw, vote };
