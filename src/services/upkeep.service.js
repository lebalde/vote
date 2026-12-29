// Entretien automatique, sans action du bureau : effectif figé à l'ouverture des votes, contrôles et sauvegarde finale
// après la clôture, suppression des documents après le délai choisi (organisation.json : « suppression_documents_jours »).
// Chaque opération est inscrite au journal (auteur : « Système »). Un échec est signalé au bureau et réessayé.
const { db, compact, compactPending } = require('../database/connection');
const { security, links } = require('../config');
const { organisation: org } = require('../config/organisation');
const { t } = require('../i18n');
const antivirus = require('./antivirus.service');
const mailer = require('./mail.service');
const audit = require('./audit.service');
const { backup, copiesDuringVote } = require('./backup.service');
const documents = require('./document.service');
const elections = require('./election.service');
const users = require('./user.service');

const A = audit.msg;
const EVERY = 15_000;
const failures = new Map(); // opération → erreur : l'échec n'est inscrit au journal qu'une fois, pas à chaque essai

/**
 * Exécute une opération sans jamais arrêter le serveur ; renvoie true si elle a changé quelque chose. Un premier échec est
 * inscrit au journal ; les suivants ne le sont plus jusqu'à la prochaine réussite. Une opération qui doit attendre renvoie
 * null : une alerte déjà affichée reste affichée.
 */
function attempt(name, failure, work) {
  try {
    const changed = work();
    if (changed !== null) failures.delete(name);
    return changed === true;
  } catch (err) {
    console.error(`Entretien (${name}) : ${err.message}`);
    if (!failures.has(name)) {
      failures.set(name, err.message);
      try { audit.log(null, 'system.alert', A(failure)); } catch { /* base illisible : déjà dans la console */ }
    }
    return false;
  }
}

/** Scrutins clos dont une des opérations d'après clôture reste à faire. */
const closedWithout = (column) => db.prepare(`SELECT id, title FROM elections WHERE ends_at <= ? AND ${column} IS NULL`).all(new Date().toISOString());

function mark(list, column, action, message) {
  audit.record(null, (log) => {
    for (const e of list) {
      db.prepare(`UPDATE elections SET ${column} = ? WHERE id = ?`).run(new Date().toISOString(), e.id);
      log(action, message(e));
    }
  });
}

function seal() {
  const list = closedWithout('sealed_at');
  if (!list.length) return false;
  if (!compact()) throw new Error('réécriture différée');
  mark(list, 'sealed_at', 'system.sealed', (e) => A('Après la clôture de « {title} » : base réécrite et journal temporaire vidé (vérifié)', { title: e.title }));
  return true;
}

function finalBackup() {
  if (elections.listAll().some((e) => elections.phaseOf(e) === 'open')) return null; // la copie datée attend la fin du dernier vote
  const list = closedWithout('final_backup_at');
  // Copie d'un vote encore là après sa clôture (sauvegarde lancée au même instant) : une nouvelle sauvegarde la supprime
  if (!list.length && !copiesDuringVote().length) return false;
  if (!backup({ keep: Infinity }).final) return null; // n'en supprime aucune autre : « npm run backup » s'en charge, avec le nombre choisi
  mark(list, 'final_backup_at', 'system.backup', (e) => A('Sauvegarde finale de « {title} » créée et vérifiée ; plus aucune copie faite pendant le vote dans les sauvegardes', { title: e.title }));
  return true;
}

/**
 * Documents des membres : supprimés N jours après la clôture du dernier scrutin (délai de recours), s'ils ont été envoyés
 * avant cette clôture, et seulement si aucun autre scrutin n'est en préparation ou en cours. Un fichier qui ne peut pas être
 * supprimé n'empêche pas de supprimer les autres.
 */
function deleteOldDocuments() {
  const days = org.suppression_documents_jours;
  if (!days) return false;
  const all = elections.listAll();
  if (!all.length || all.some((e) => elections.phaseOf(e) !== 'closed')) return false;
  const closing = all.map((e) => e.ends_at).sort().at(-1);
  if (Date.parse(closing) + days * 24 * 3600e3 > Date.now()) return false;
  let failed = null;
  const each = (list, work) => { for (const x of list) try { audit.record(null, (log) => work(x, log)); } catch (err) { failed = err; } };

  const owners = db.prepare('SELECT * FROM users WHERE proof_file IS NOT NULL').all();
  const old = owners.filter((u) => new Date(u.proof_uploaded_at || 0) <= new Date(closing));
  each(old, (u, log) => {
    users.clearProof(u.id);
    log('system.proof_delete', A('Document officiel supprimé automatiquement, {n} jours après le dernier scrutin : {who}', { n: days, who: `${u.full_name} (${u.email})` }));
    documents.remove(u.proof_file); // en dernier : le fichier n'est supprimé que si la ligne est au journal
  });
  // Fichiers restés sans propriétaire (serveur arrêté au milieu d'un envoi)
  const lost = documents.withoutOwner(owners.map((u) => u.proof_file), new Date(closing));
  each(lost, (file, log) => {
    log('system.proof_delete', A('Document sans propriétaire supprimé automatiquement (envoi interrompu)'));
    documents.remove(file);
  });
  if (failed) throw failed;
  return old.length + lost.length > 0;
}

/**
 * Inscriptions en ligne jamais confirmées (lien d'activation expiré) : supprimées (avec leur document s'il y en avait un). Une adresse saisie par
 * erreur, ou par quelqu'un d'autre, ne reste pas dans la base.
 */
function deleteExpiredRegistrations() {
  const list = users.expiredRegistrations();
  for (const u of list) {
    audit.record(null, (log) => {
      if (!users.removeUnconfirmed(u.id)) return;
      log('system.register_delete', A('Inscription en ligne jamais confirmée supprimée automatiquement, document compris : {who}', { who: `${u.full_name} (${u.email})` }));
      if (u.proof_file) documents.remove(u.proof_file); // en dernier : le fichier n'est supprimé que si la ligne est au journal
    });
  }
  return list.length > 0;
}

function run() {
  attempt('effectif', 'Alerte : le nombre d’inscrits n’a pas pu être enregistré. Nouvel essai automatique.', elections.freezeOpenedElections);
  const changed = [
    attempt('compactage', 'Alerte : après la clôture, la base n’a pas pu être réécrite. Nouvel essai automatique.', seal),
    attempt('sauvegarde', 'Alerte : la sauvegarde finale a échoué. Nouvel essai automatique ; vérifiez l’espace disque du serveur.', finalBackup),
    attempt('documents', 'Alerte : des documents de membres n’ont pas pu être supprimés. Nouvel essai automatique.', deleteOldDocuments),
    attempt('inscriptions', 'Alerte : des inscriptions non confirmées n’ont pas pu être supprimées. Nouvel essai automatique.', deleteExpiredRegistrations),
  ];
  if (changed.some(Boolean)) compact(); // les lignes écrites ici quittent elles aussi le journal temporaire
  if (antivirus.isSilent()) antivirus.ping(); // répond-il de nouveau ?
}

/** Ce que le bureau doit savoir maintenant (affiché en haut de « Administration »). */
function alerts(lang) {
  const list = [];
  if (compactPending() || failures.has('compactage')) {
    list.push(t(lang, 'Secret du vote : la base n’a pas encore pu être réécrite (un autre programme la lit, ou le disque est plein). Prévenez la personne qui gère le serveur. Nouvel essai automatique.'));
  }
  if (failures.has('sauvegarde')) list.push(t(lang, 'La sauvegarde finale a échoué. Prévenez la personne qui gère le serveur (espace disque ?). Nouvel essai automatique.'));
  if (failures.has('documents')) list.push(t(lang, 'Des documents de membres n’ont pas pu être supprimés. Prévenez la personne qui gère le serveur.'));
  if (antivirus.isSilent()) list.push(t(lang, 'L’antivirus du serveur ne répond pas : aucun document ne peut être envoyé ni ouvert. Prévenez la personne qui gère le serveur.'));
  if (failures.has('inscriptions')) list.push(t(lang, 'Des inscriptions non confirmées n’ont pas pu être supprimées. Prévenez la personne qui gère le serveur.'));
  if (mailer.isFailing()) list.push(t(lang, 'Les derniers e-mails n’ont pas pu partir (limite d’envoi de la messagerie, ou panne). Les liens d’inscription et les décisions sont renvoyés automatiquement pendant un jour environ ; le reste est à refaire. Prévenez la personne qui gère le serveur.'));
  if (users.unconfirmedCount() >= security.maxUnconfirmedRegistrations) {
    list.push(t(lang, 'Trop d’inscriptions en ligne non confirmées : le formulaire d’inscription est suspendu. Supprimez celles qui sont fantaisistes (onglet « En attente »), ou attendez leur suppression automatique au bout de {days} jours.', { days: links.activationDays }));
  }
  if (failures.has('effectif')) list.push(t(lang, 'Le nombre d’inscrits n’a pas pu être enregistré. Prévenez la personne qui gère le serveur.'));
  return list;
}

/** Lance l'entretien, puis le répète tant que le serveur tourne. */
function start() {
  if (antivirus.isEnabled()) antivirus.ping().then((ok) => ok && console.log('Antivirus : prêt'));
  run();
  setInterval(run, EVERY).unref();
}

module.exports = { run, start, alerts };
