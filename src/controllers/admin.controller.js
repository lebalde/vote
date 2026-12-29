// Administration : validation des membres, justificatifs, scrutins et candidatures
const users = require('../services/user.service');
const elections = require('../services/election.service');
const documents = require('../services/document.service');
const antivirus = require('../services/antivirus.service');
const links = require('../services/link.service');
const approvals = require('../services/approval.service');
const members = require('../services/member.service');
const mailer = require('../services/mail.service');
const audit = require('../services/audit.service');
const upkeep = require('../services/upkeep.service');
const { compact: compactDatabase } = require('../database/connection');
const { PDF_CSP, IMAGE_CSP } = require('../middlewares/security');
const { HttpError, cleanString, cleanLine, publicUser } = require('../utils/http');
const { organisation } = require('../config/organisation');
const { validateMember } = require('../utils/memberData');
const { t, translate, o } = require('../i18n');
const { compact } = require('../utils/dates');

/** Message du journal : enregistré sous forme traduisible, affiché dans la langue de chaque lecteur. */
const A = (key, vars) => audit.msg(key, vars);

const REVIEW_STATUSES = ['approved', 'rejected'];
const STATUS_LABEL = { approved: 'validé', rejected: 'refusé', pending: 'en attente' }; // traduits à l'affichage
const who = (u) => (u ? `${u.full_name} (${u.email})` : A('membre inconnu'));

// ---------- Membres ----------

function listUsers(req, res) {
  const list = users.list(req.query.status);
  for (const u of list) for (const d of u.duplicates || []) d.reasons = d.reasons.map((r) => translate(req.lang, r));
  res.json({ users: list, mail_enabled: mailer.isEnabled(), antivirus: antivirus.isEnabled() });
}

// ---------- Création des comptes par le bureau ----------

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function downloadTemplate(req, res) {
  const file = await members.buildTemplate(req.lang);
  const name = `${o(organisation.sigle, req.lang)}-${t(req.lang, 'membres')}.xlsx`;
  res.set({ 'Content-Type': XLSX, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` });
  res.send(file);
}

/** Adresse du lien à usage unique (le jeton est après « # » : il n'apparaît ni dans les journaux du serveur, ni dans le Referer). */
const linkUrl = (req, token) => `${mailer.siteUrl(req)}/#/lien/${token}`;

/**
 * Import du fichier rempli. En cas d'erreur : rien n'est créé, la liste des erreurs (par ligne) est renvoyée.
 * Sinon : les comptes sont créés et chaque membre reçoit son lien d'activation par e-mail. Pour ceux dont l'e-mail
 * n'a pas pu partir, un fichier avec leur lien et un message prêt à copier est renvoyé (une seule fois).
 */
async function importMembers(req, res) {
  let imported;
  try {
    imported = await members.importWorkbook(req.file.buffer, (created, skipped) => {
      audit.log(req.user, 'member.import', [
        A('Import Excel : {n} compte(s) créé(s)', { n: created.length }),
        skipped.length ? A(', {n} déjà inscrit(s) ignoré(s)', { n: skipped.length }) : '',
        created.length ? ` — ${created.map((c) => c.user.full_name).join(', ')}` : '',
      ]);
      for (const c of created) c.link = linkUrl(req, links.issue(c.user.id, 'activation'));
    });
  } catch (err) {
    // Une même adresse créée entre-temps par une autre requête : rien n'a été créé, on peut réimporter
    if (/UNIQUE/.test(String(err.message))) throw new HttpError(409, 'Une adresse du fichier vient d’être inscrite par ailleurs : réimportez le fichier.');
    throw err;
  }
  const { errors, created, skipped } = imported;
  if (errors.length) {
    return res.status(422).json({
      error: t(req.lang, "{n} erreur(s) dans le fichier : aucun compte n'a été créé.", { n: errors.length }),
      errors: errors.map((e) => ({ ...e, message: translate(req.lang, e.message) })), skipped,
    });
  }
  const results = await mailer.sendWelcomeMany(created);
  created.forEach((c, i) => { c.mail = results[i]; });
  const notSent = created.filter((c) => !c.mail.sent);
  res.status(201).json({
    created: created.map(({ line, user, mail }) => ({ line, full_name: user.full_name, email: user.email, email_sent: mail.sent })),
    skipped,
    mail_enabled: mailer.isEnabled(),
    emails_sent: created.length - notSent.length,
    links_file: notSent.length ? (await members.buildLinksFile(notSent, req.lang)).toString('base64') : null,
  });
}

/**
 * Lien d'activation : envoyé par e-mail au membre. Le bureau ne le voit que si l'e-mail n'a pas pu partir,
 * pour le transmettre lui-même (message prêt à copier, WhatsApp).
 */
async function sendActivation(req, res, status, { user, link }) {
  const mail = await mailer.sendWelcome(user, link);
  const body = { user: publicUser(user), email_sent: mail.sent, email_error: translate(req.lang, mail.error) };
  if (!mail.sent) {
    const message = mailer.welcomeText(user, link);
    Object.assign(body, { activation_link: link, message, whatsapp_url: mailer.whatsappUrl(user, message) });
  }
  res.status(status).json(body);
}

/** Un membre ajouté à la main. */
async function createMember(req, res) {
  await sendActivation(req, res, 201, audit.record(req.user, (log) => {
    const { user } = members.createOne(req.body || {});
    log('member.create', A('Compte créé : {who}', { who: who(user) }));
    return { user, link: linkUrl(req, links.issue(user.id, 'activation')) };
  }));
}

/**
 * Nouveau lien d'activation (e-mail non reçu, lien expiré). L'ancien ne fonctionne plus.
 * Refusé pour un compte déjà activé : le bureau n'a aucun pouvoir sur le mot de passe d'un membre.
 */
async function resendActivation(req, res) {
  const user = users.findById(Number(req.params.id));
  if (!user || user.role !== 'member') throw new HttpError(404, 'Membre introuvable.');
  if (!user.must_change_password) {
    throw new HttpError(400, 'Ce membre a déjà activé son compte : s’il a perdu son mot de passe, il utilise « Mot de passe oublié ».');
  }
  await sendActivation(req, res, 200, audit.record(req.user, (log) => {
    log('member.activation_link', A('Nouveau lien d’activation : {who}', { who: who(user) }));
    return { user, link: linkUrl(req, links.issue(user.id, 'activation')) };
  }));
}

const FIELD_LABEL = {
  full_name: 'nom', email: 'e-mail', member_type: 'profil', member_type_detail: 'précision du profil', student_id: 'matricule', university: 'établissement',
  city: 'ville', country: 'pays', phone: 'téléphone', phone2: 'téléphone secondaire', wechat: 'WeChat',
  member_since: 'date d’ancienneté',
};

/**
 * Le bureau corrige la fiche d'un membre (erreur de saisie, changement d'adresse…). L'adresse e-mail d'un compte activé,
 * ou d'un votant pendant un vote, ne change qu'après la confirmation d'un autre administrateur ; le reste change aussitôt.
 */
async function updateMember(req, res) {
  const before = users.findById(Number(req.params.id));
  if (!before || before.role !== 'member') throw new HttpError(404, 'Membre introuvable.');
  const data = validateMember(req.body || {});
  const other = users.findByEmail(data.email);
  if (other && other.id !== before.id) throw new HttpError(409, `Un autre compte utilise déjà l'adresse ${data.email}.`);
  const { user, changed, approval } = audit.record(req.user, (log) => {
    let approval = null;
    if (data.email !== before.email && approvals.emailNeedsApproval(before)) {
      approval = approvals.request(req.user, 'member.email', { member: before, emailAfter: data.email, reason: req.body?.email_reason });
      log('member.email_request', A('Changement d’e-mail demandé — {name} : « {before} » → « {after} » — motif : {note}',
        { name: before.full_name, before: before.email, after: data.email, note: approval.reason }));
      data.email = before.email;
    }
    const changed = Object.keys(FIELD_LABEL).filter((k) => (before[k] || '') !== (data[k] || ''));
    const user = users.updateProfile(before.id, data);
    if (changed.length) {
      log('member.update', [
        A('Fiche modifiée : {who}', { who: who(before) }), ' — ',
        ...changed.flatMap((k, i) => [i ? ' ; ' : '', A('{field} : « {before} » → « {after} »', { field: A(FIELD_LABEL[k]), before: before[k] || '—', after: data[k] || '—' })]),
      ]);
    }
    if (changed.includes('email')) links.revokeAll(user.id); // les liens envoyés à l'ancienne adresse ne servent plus
    return { user, changed, approval };
  });
  if (changed.includes('email')) await mailer.sendEmailChangedNotice(before.email, user); // l'ancienne adresse est prévenue
  res.json({ user: publicUser(user), changed, approval_needed: !!approval });
}

async function setUserStatus(req, res) {
  const { status } = req.body || {};
  const id = Number(req.params.id);
  if (!users.STATUSES.includes(status)) throw new HttpError(400, 'Statut invalide.');
  if (id === req.user.id) throw new HttpError(400, 'Vous ne pouvez pas modifier votre propre statut.');
  // Liste des votants arrêtée à l'ouverture : ni ajout, ni retrait jusqu'à la clôture
  const member = users.findById(id);
  if (member && status !== 'approved' && elections.onOpenVoterList(member)) {
    throw new HttpError(409, 'Un vote est ouvert et ce membre est sur la liste des votants : son compte ne peut être refusé qu’après la clôture.');
  }
  if (member && status === 'approved' && member.status !== 'approved') approvalRefusal(member);
  elections.freezeOpenedElections(); // un vote qui vient d'ouvrir garde la liste telle qu'elle était
  audit.record(req.user, (log) => {
    if (!users.setStatus(id, status)) throw new HttpError(404, 'Membre introuvable.');
    log('member.status', A('{who} : compte {status}', { who: who(users.findById(id)), status: A(STATUS_LABEL[status]) }));
  });
  res.json({ ok: true });
  // Le membre apprend la décision par e-mail, s'il a confirmé son adresse (jamais à une adresse non vérifiée)
  if (member?.role === 'member' && !member.must_change_password && status !== member.status && REVIEW_STATUSES.includes(status)) {
    const stillTrue = () => users.findById(id)?.status === status;
    try { await mailer.sendAccountDecision(users.findById(id), status, mailer.siteUrl(req), stillTrue); } catch (err) { console.error('[décision]', err.message); }
  }
}

/**
 * Validation finale par le bureau : une inscription en ligne ne se valide qu'une fois l'adresse confirmée par son titulaire ;
 * et, si l'organisme l'exige (organisation.json : « document_membre »), jamais sans document officiel vu par le bureau.
 */
function approvalRefusal(member) {
  if (users.isUnconfirmed(member)) {
    throw new HttpError(409, 'Adresse e-mail pas encore confirmée : ce compte ne peut être validé qu’après la confirmation par son titulaire (lien reçu par e-mail).');
  }
  if (member.role === 'member' && organisation.document_membre && !member.proof_file) {
    throw new HttpError(409, 'Aucun document officiel : ce compte ne peut pas être validé. Le membre l’envoie depuis « Mon compte » après l’activation.');
  }
}

/** Le bureau supprime une inscription en ligne jamais confirmée (adresse erronée, inscription fantaisiste…), document compris. */
function deleteRegistration(req, res) {
  const user = users.findById(Number(req.params.id));
  if (!users.isUnconfirmed(user)) throw new HttpError(409, 'Seule une inscription en ligne dont l’adresse n’est pas confirmée peut être supprimée.');
  audit.record(req.user, (log) => {
    if (!users.removeUnconfirmed(user.id)) throw new HttpError(404, 'Membre introuvable.');
    log('member.register_delete', A('Inscription en ligne non confirmée supprimée, document compris : {who}', { who: who(user) }));
    if (user.proof_file) documents.remove(user.proof_file); // en dernier : si l'écriture au journal échoue, rien n'est supprimé
  });
  res.json({ ok: true });
}

/** Affiche le justificatif d'inscription d'un membre (administrateurs uniquement). Chaque consultation est au journal. */
async function downloadProof(req, res) {
  const user = users.findById(Number(req.params.id));
  let content;
  try {
    content = user && await documents.read(user.proof_file);
  } catch (err) {
    if (err.data?.infected) audit.log(req.user, 'member.proof_blocked', A('Document bloqué par l’antivirus : {who}', { who: who(user) }));
    throw err;
  }
  if (!content) throw new HttpError(404, 'Aucun justificatif pour ce membre.');
  audit.log(req.user, 'member.proof_view', A('Document officiel consulté : {who}', { who: who(user) }));
  const ext = user.proof_file.split('.').pop();
  res.set({
    'Content-Type': user.proof_mime,
    'Content-Disposition': `inline; filename="justificatif-membre-${user.id}.${ext}"`,
    'Content-Security-Policy': ext === 'pdf' ? PDF_CSP : IMAGE_CSP,
    'Cache-Control': 'private, no-store',
  });
  res.end(content); // envoyé d'un bloc : une consultation = une ligne au journal
}

/**
 * Le bureau a un doute : il demande un justificatif à un membre précis, avec un motif que le membre voit et que le
 * journal garde. Le droit de vote n'est pas suspendu : seule une décision du bureau (« Refuser ») peut le retirer.
 */
async function requestProof(req, res) {
  const member = users.findById(Number(req.params.id));
  if (!member || member.role !== 'member') throw new HttpError(404, 'Membre introuvable.');
  if (member.must_change_password) throw new HttpError(400, 'Ce membre n’a pas encore activé son compte : il ne pourrait pas envoyer de document.');
  if (member.status === 'rejected') throw new HttpError(400, 'Ce compte est refusé : le membre peut déjà envoyer un nouveau justificatif.');
  if (member.proof_file && elections.documentLocked(member.id)) {
    throw new HttpError(409, 'Ce membre est candidat et a déjà envoyé son document : s’il ne convient pas, refusez sa candidature avec un motif.');
  }
  const reason = cleanLine(req.body?.reason, 200);
  if (!reason) throw new HttpError(400, 'Indiquez le motif de la demande : le membre le verra.');
  const user = audit.record(req.user, (log) => {
    log('member.proof_request', A('Justificatif demandé à {who} — motif : {note}', { who: who(member), note: reason }));
    return users.setProofRequest(member.id, reason);
  });
  const url = mailer.siteUrl(req);
  const mail = await mailer.sendProofRequest(user, url);
  const body = { user: publicUser(user), email_sent: mail.sent, email_error: translate(req.lang, mail.error) };
  if (!mail.sent) {
    const message = mailer.proofRequestText(user, url);
    Object.assign(body, { message, whatsapp_url: mailer.whatsappUrl(user, message) });
  }
  res.json(body);
}

/** Le doute est levé autrement : la demande disparaît de « Mon compte ». */
function cancelProofRequest(req, res) {
  const user = users.findById(Number(req.params.id));
  if (!user?.proof_requested_at) throw new HttpError(404, 'Aucune demande en cours pour ce membre.');
  audit.record(req.user, (log) => {
    users.setProofRequest(user.id, null);
    log('member.proof_request_cancel', A('Demande de justificatif annulée : {who}', { who: who(user) }));
  });
  res.json({ ok: true });
}

/** Efface définitivement le justificatif d'un membre, une fois l'élection terminée (données personnelles). */
function deleteProof(req, res) {
  const user = users.findById(Number(req.params.id));
  if (!user || !user.proof_file) throw new HttpError(404, 'Aucun justificatif pour ce membre.');
  if (elections.documentLocked(user.id)) {
    throw new HttpError(409, 'Ce membre est candidat à un scrutin en cours : son document se supprime après la clôture du vote.');
  }
  audit.record(req.user, (log) => {
    users.clearProof(user.id);
    log('member.proof_delete', A('Document officiel supprimé : {who}', { who: who(user) }));
    documents.remove(user.proof_file); // en dernier : si l'écriture au journal échoue, le document est encore là
  });
  res.json({ ok: true });
}

// ---------- Scrutins ----------

const MAX_POSITIONS = 20;

/**
 * Postes du scrutin : [{ title, seats }]. Le bureau choisit librement : un seul poste (« Président »),
 * tout le bureau à la fois, ou un poste à plusieurs sièges. Sans postes : un poste unique au nom du scrutin.
 */
function parsePositions(raw, electionTitle) {
  if (raw == null || (Array.isArray(raw) && raw.length === 0)) return [{ title: electionTitle, seats: 1 }];
  if (!Array.isArray(raw)) throw new HttpError(400, 'Postes invalides.');
  if (raw.length > MAX_POSITIONS) throw new HttpError(400, `${MAX_POSITIONS} postes au maximum par scrutin.`);
  const seen = new Set();
  return raw.map((p, i) => {
    const title = cleanLine(p?.title, 100);
    const seats = Number(p?.seats ?? 1);
    if (!title) throw new HttpError(400, `Poste n° ${i + 1} : l'intitulé est obligatoire.`);
    if (!Number.isInteger(seats) || seats < 1 || seats > 50) {
      throw new HttpError(400, `${title} : le nombre de sièges doit être un entier entre 1 et 50.`);
    }
    const key = title.toLowerCase();
    if (seen.has(key)) throw new HttpError(400, `Le poste « ${title} » apparaît deux fois.`);
    seen.add(key);
    return { title, seats };
  });
}

/** Une erreur d'année ou de fuseau horaire ne doit pas ouvrir un vote par accident (ni le fixer en l'an 10000). */
function checkVoteDates(startsAt, endsAt) {
  if (startsAt <= Date.now()) throw new HttpError(400, "L'ouverture du vote doit être dans le futur.");
  if (endsAt > Date.now() + 2 * 365 * 24 * 3600 * 1000) throw new HttpError(400, 'Dates invalides : vote prévu à plus de deux ans.');
}

function createElection(req, res) {
  const b = req.body || {};
  const title = cleanLine(b.title, 150);
  const description = cleanString(b.description, 2000);
  const candidacyEndsAt = b.candidacy_ends_at ? new Date(b.candidacy_ends_at) : null;
  const startsAt = new Date(b.starts_at);
  const endsAt = new Date(b.ends_at);

  if (!title) throw new HttpError(400, 'Le titre est obligatoire.');
  if (isNaN(startsAt) || isNaN(endsAt) || endsAt <= startsAt) {
    throw new HttpError(400, 'Dates invalides : la clôture du vote doit suivre son ouverture.');
  }
  checkVoteDates(startsAt, endsAt);
  if (candidacyEndsAt) {
    if (isNaN(candidacyEndsAt) || candidacyEndsAt <= new Date()) {
      throw new HttpError(400, "La fin de l'appel à candidatures doit être dans le futur.");
    }
    if (candidacyEndsAt > startsAt) {
      throw new HttpError(400, "L'appel à candidatures doit se terminer avant l'ouverture du vote.");
    }
  }
  const positions = parsePositions(b.positions, title);
  const id = audit.record(req.user, (log) => {
    log('election.create', A('Scrutin créé : « {title} » — postes : {positions} — vote du {start} au {end}', {
      title, positions: positions.map((p) => `${p.title} (${p.seats})`).join(', '), start: compact(startsAt), end: compact(endsAt) }));
    return elections.create({ title, description, candidacyEndsAt, startsAt, endsAt, positions });
  });
  res.status(201).json({ id });
}

const sendingReminders = new Set(); // scrutins dont le rappel est en train de partir

/** Rappel de vote par e-mail, et message collectif prêt à copier (groupe WeChat, WhatsApp…). */
async function sendReminder(req, res) {
  const election = elections.getOrFail(Number(req.params.id));
  const phase = elections.phaseOf(election);
  if (!['upcoming', 'candidacy', 'open'].includes(phase)) throw new HttpError(400, 'Ce scrutin est terminé.');
  // L'envoi à des centaines de membres dure plusieurs minutes : ni un deuxième clic ni un collègue ne doit le doubler
  if (sendingReminders.has(election.id)) throw new HttpError(409, "Un rappel est déjà en cours d'envoi pour ce scrutin. Le journal dira combien d'e-mails sont partis.");
  const kind = phase === 'open' ? 'open' : 'upcoming';
  const url = mailer.siteUrl(req);
  const recipients = elections.reminderRecipients(election);
  const total = A(kind === 'open' ? " sur {n} membre(s) n'ayant pas encore voté" : ' sur {n} membre(s) validé(s)', { n: recipients.length });
  // Inscrit avant l'envoi (aucun e-mail ne part sans trace), puis une seconde ligne dit combien sont partis
  audit.log(req.user, 'election.reminder', [A('Rappel « {title} » : envoi commencé', { title: election.title }), total]);
  sendingReminders.add(election.id);
  const { sent, failed } = await mailer.sendReminders(recipients, election, kind, url).finally(() => sendingReminders.delete(election.id));
  audit.log(req.user, 'election.reminder', [
    A('Rappel « {title} » : {sent} e-mail(s) envoyé(s)', { title: election.title, sent }),
    failed ? A(', {n} échec(s)', { n: failed }) : '', total,
  ]);
  res.json({ recipients: recipients.length, sent, failed, mail_enabled: mailer.isEnabled(), message: mailer.reminderText(election, kind, url) });
}

/** Second tour en un clic pour un poste à égalité. */
function createRunoff(req, res) {
  const startsAt = new Date(req.body?.starts_at);
  const endsAt = new Date(req.body?.ends_at);
  if (isNaN(startsAt) || isNaN(endsAt) || endsAt <= startsAt) {
    throw new HttpError(400, 'Dates invalides : la clôture du vote doit suivre son ouverture.');
  }
  checkVoteDates(startsAt, endsAt);
  const id = audit.record(req.user, (log) => {
    const r = elections.createRunoff(Number(req.params.id), req.body?.position_id, startsAt, endsAt);
    log('election.runoff', A('Départage créé — {position} : {names} ({seats} siège(s)) — vote du {start} au {end}', {
      position: r.position.title, names: r.tied.map((c) => `#${c.id} · ${c.name}`).join(', '), seats: r.seats, start: compact(startsAt), end: compact(endsAt) }));
    return r.id;
  });
  res.status(201).json({ id });
}

/** Clôture anticipée : demandée ici avec un motif, appliquée seulement quand un autre administrateur la confirme. */
function closeElection(req, res) {
  const election = elections.getOrFail(Number(req.params.id));
  if (elections.phaseOf(election) !== 'open') throw new HttpError(400, "Ce scrutin n'est pas en cours de vote.");
  audit.record(req.user, (log) => {
    const approval = approvals.request(req.user, 'election.close', { electionId: election.id, reason: req.body?.reason });
    log('election.close_request', A('Clôture anticipée demandée : « {title} » — motif : {note}', { title: election.title, note: approval.reason }));
  });
  res.status(202).json({ approval_needed: true });
}

// ---------- Double validation ----------

/** Demandes en attente, avec ce que l'administrateur connecté peut en faire. */
function listApprovals(req, res) {
  res.json({ alerts: upkeep.alerts(req.lang), approvals: approvals.list().map((a) => ({
    id: a.id, kind: a.kind, election_id: a.election_id, election_title: a.election_title, member_name: a.member_name,
    email_before: a.email_before, email_after: a.email_after, reason: a.reason, requested_by_name: a.requested_by_name,
    created_at: a.created_at, expires_at: a.expires_at, mine: a.requested_by === req.user.id,
  })) });
}

async function confirmApproval(req, res) {
  const a = audit.record(req.user, (log) => {
    const done = approvals.confirm(req.params.id, req.user);
    if (done.kind === 'election.close') {
      log('election.close', A('Vote clôturé avant la date prévue : « {title} » — demandé par {by}, motif : {note}',
        { title: done.election_title, by: done.requested_by_name, note: done.reason }));
    } else {
      log('member.email', A('Changement d’e-mail confirmé — {name} : « {before} » → « {after} » — demandé par {by}, motif : {note}',
        { name: done.member_name, before: done.email_before, after: done.email_after, by: done.requested_by_name, note: done.reason }));
    }
    return done;
  });
  if (a.kind === 'election.close') compactDatabase(); // journal SQLite (WAL) vide dès la clôture, comme après chaque vote
  else await mailer.sendEmailChangedNotice(a.email_before, users.findById(a.user_id)); // l'ancienne adresse est prévenue
  res.json({ ok: true });
}

function dismissApproval(req, res) {
  audit.record(req.user, (log) => {
    const { approval: a, status } = approvals.dismiss(req.params.id, req.user);
    const what = a.kind === 'election.close' ? A('clôture anticipée de « {title} »', { title: a.election_title })
      : A('changement d’e-mail de {name}', { name: a.member_name });
    log('approval.dismiss', A(status === 'refused' ? 'Demande refusée : {what} (demandée par {by})' : 'Demande annulée par son auteur : {what}',
      { what, by: a.requested_by_name }));
  });
  res.json({ ok: true });
}

function deleteElection(req, res) {
  const election = elections.getOrFail(Number(req.params.id));
  if (elections.phaseOf(election) === 'open') {
    throw new HttpError(400, 'Le vote est en cours : clôturez-le avant de pouvoir supprimer ce scrutin.');
  }
  if (elections.countParticipants(election.id) > 0) {
    throw new HttpError(400, 'Ce scrutin a reçu des votes : ses résultats font partie des archives et ne peuvent pas être supprimés.');
  }
  audit.record(req.user, (log) => {
    if (!elections.remove(election.id)) throw new HttpError(404, 'Élection introuvable.');
    log('election.delete', A('Scrutin supprimé : « {title} »', { title: election.title }));
  });
  res.json({ ok: true });
}

// ---------- Candidatures ----------

function reviewCandidacy(req, res) {
  const { status } = req.body || {};
  if (!REVIEW_STATUSES.includes(status)) throw new HttpError(400, 'Décision invalide.');
  const note = cleanString(req.body?.note, 500);
  audit.record(req.user, (log) => {
    const c = elections.review(Number(req.params.id), status, note);
    log('candidacy.review', [A(status === 'approved' ? 'Candidature de {name} ({position}, « {title} ») acceptée' : 'Candidature de {name} ({position}, « {title} ») refusée',
      { name: `#${c.id} · ${c.name}`, position: c.position_title, title: c.election_title }), note ? A(' — motif : {note}', { note }) : '']);
  });
  res.json({ ok: true });
}

function addCandidate(req, res) {
  const program = cleanString(req.body?.program, 3000);
  audit.record(req.user, (log) => {
    const c = elections.addByAdmin(Number(req.params.id), Number(req.body?.user_id), program, req.body?.position_id);
    log('candidate.add', A("Candidat inscrit d'office : {name} ({position}, « {title} »)", { name: `#${c.id} · ${c.name}`, position: c.position_title, title: c.election_title }));
  });
  res.status(201).json({ ok: true });
}

/** Journal des actions du bureau (lecture seule). */
function auditLog(req, res) {
  res.json(audit.list({ limit: req.query.limit, before: req.query.before, lang: req.lang }));
}

module.exports = {
  deleteRegistration, auditLog, updateMember, sendReminder, createRunoff, downloadTemplate, importMembers, createMember, resendActivation, listUsers, setUserStatus, downloadProof, deleteProof, requestProof, cancelProofRequest,
  createElection, closeElection, deleteElection, listApprovals, confirmApproval, dismissApproval,
  reviewCandidacy, addCandidate,
};
