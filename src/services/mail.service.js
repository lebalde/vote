// E-mails aux membres (si un serveur SMTP est configuré) : lien d'activation, lien de réinitialisation, avis, rappels de vote ;
// et, quand un e-mail ne peut pas partir, texte prêt à copier dans WeChat / WhatsApp / SMS pour le bureau.
const nodemailer = require('nodemailer');
const { mail, appUrl, links } = require('../config');
const { organisation: org } = require('../config/organisation');
const { t, langsFor, o } = require('../i18n');
const { dateTime } = require('../utils/dates');
const users = require('./user.service');

/** Même message dans plusieurs langues (destinataire dont on ne connaît pas encore la langue). */
const SEPARATOR = '\n\n— — — — —\n\n';
const inLangs = (langs, build) => langs.map(build).join(SEPARATOR);
const sender = () => mail.from || `${o(org.sigle, org.langue_par_defaut)} <no-reply@example.org>`;

let transporter = null;
const outbox = []; // messages « envoyés » en mode memory (tests)

const isEnabled = () => mail.transport === 'memory' || !!mail.host;

function getTransporter() {
  if (!transporter) {
    transporter = mail.transport === 'memory'
      ? nodemailer.createTransport({ jsonTransport: true })
      : nodemailer.createTransport({
        host: mail.host, port: mail.port, secure: mail.secure,
        // Port 587 : chiffrement exigé, jamais d'envoi en clair (les messages contiennent des liens d'accès), sauf vers la même machine
        requireTLS: !mail.secure && !['localhost', '127.0.0.1', '::1'].includes(mail.host),
        auth: mail.user ? { user: mail.user, pass: mail.pass } : undefined,
        connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
      });
  }
  return transporter;
}

/** Adresse du site à indiquer au membre : APP_URL, sinon l'adresse de la requête du bureau. */
const siteUrl = (req) => appUrl || (req ? `${req.protocol}://${req.get('host')}` : '');

const firstName = (fullName) => String(fullName || '').trim().split(/\s+/)[0] || '';

/**
 * Message d'accueil avec le lien d'activation (identique pour l'e-mail, WeChat, WhatsApp ou SMS), dans la langue
 * du membre, ou dans toutes les langues de l'organisme tant qu'il n'en a pas choisi. Inscription en ligne pas encore
 * confirmée : toujours le message neutre de registrationText, même pour un lien renvoyé ou « mot de passe oublié ».
 */
function welcomeText(user, link) {
  if (users.isUnconfirmed(user)) return registrationText(user, link);
  return inLangs(langsFor(user), (lang) => {
    const T = (key, vars) => t(lang, key, vars);
    return [
      T('Bonjour {name},', { name: firstName(user.full_name) }),
      '',
      T('Ton compte de vote {sigle} ({nom}) est créé.', { sigle: o(org.sigle, lang), nom: o(org.nom, lang) }),
      T('Pour l’activer, ouvre ce lien et choisis toi-même ton mot de passe (lien valable {days} jours, une seule fois) :', { days: links.activationDays }),
      link,
      '',
      T('Identifiant (e-mail) : {email}', { email: user.email }),
      T('Ne transmets ce lien à personne : il donne accès à ton compte.'),
      '',
      signature(lang),
    ].join('\n');
  });
}

/** Message de réinitialisation (mot de passe oublié). */
function resetText(user, link) {
  return inLangs(langsFor(user), (lang) => {
    const T = (key, vars) => t(lang, key, vars);
    return [
      T('Bonjour {name},', { name: firstName(user.full_name) }),
      '',
      T('Tu as demandé à réinitialiser ton mot de passe {sigle}.', { sigle: o(org.sigle, lang) }),
      T('Pour choisir un nouveau mot de passe, ouvre ce lien (valable {minutes} minutes, une seule fois) :', { minutes: links.resetMinutes }),
      link,
      '',
      T('Si tu n’as rien demandé, ignore ce message : ton mot de passe actuel reste valable.'),
      '',
      signature(lang),
    ].join('\n');
  });
}

const signature = (lang) => t(lang, 'Le {instance} — {sigle}', { instance: o(org.instance, lang), sigle: o(org.sigle, lang) });

/**
 * Lien WhatsApp avec le message pré-rempli, vers le premier numéro où WhatsApp fonctionne
 * (organisation.json, « whatsapp_exclus » : ex. +86, WhatsApp étant bloqué en Chine).
 */
function whatsappUrl(user, text) {
  const phone = [user.phone, user.phone2].find((p) => p && !org.whatsapp_exclus.some((code) => p.startsWith(code)));
  if (!phone) return null;
  return `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let failures = 0; // envois refusés depuis le dernier e-mail parti
/** Plusieurs refus de suite : messagerie en panne, ou limite d'envoi atteinte. Le bureau est alerté (upkeep.service.js). */
const isFailing = () => failures >= 3;

/**
 * Envoie un message ; ne lève jamais d'erreur : renvoie { sent, error }. `stillUseful` : pour un message dont personne ne voit
 * l'échec (inscription en ligne, décision du bureau). Il est alors renvoyé plus tard, tant que cette fonction répond oui sans
 * erreur, après les délais de config « mail.retryMinutes ».
 */
async function send(message, stillUseful = null, [minutes, ...later] = mail.retryMinutes) {
  try {
    await getTransporter().sendMail({ from: sender(), ...message });
    if (mail.transport === 'memory') outbox.push(message);
    failures = 0;
    return { sent: true, error: null };
  } catch (err) {
    failures++;
    console.error(`[mail] Échec de l'envoi à ${message.to} :`, err.message);
    // Délai allongé au hasard, jusqu'au double : cent messages refusés ensemble ne repartent pas ensemble
    if (stillUseful && minutes) setTimeout(() => {
      try { if (stillUseful()) send(message, stillUseful, later); } catch { /* lien déjà utilisé ou remplacé : plus rien à envoyer */ }
    }, minutes * 60_000 * (1 + Math.random())).unref();
    return { sent: false, error: 'échec de l’envoi (adresse ou serveur e-mail)' };
  }
}

const subject = (user, key) => langsFor(user).map((lang) => t(lang, key, { sigle: o(org.sigle, lang) })).join(' / ');
const asHtml = (text, link) => `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5">${escapeHtml(text)
  .split(escapeHtml(link)).join(`<a href="${escapeHtml(link)}" style="font-weight:bold">${escapeHtml(link)}</a>`)
  .replace(/\n/g, '<br>')}</div>`;

/**
 * Lien d'activation envoyé au membre. Renvoie { sent, error } pour que le bureau sache à qui le transmettre autrement.
 */
async function sendWelcome(user, link, stillUseful) {
  if (!isEnabled()) return { sent: false, error: 'envoi d’e-mails non configuré' }; // traduit par le contrôleur
  const text = welcomeText(user, link);
  const title = subject(user, users.isUnconfirmed(user) ? 'Confirme ton inscription au vote {sigle}' : 'Active ton compte de vote {sigle}');
  return send({ to: user.email, subject: title, text, html: asHtml(text, link) }, stillUseful);
}

/** Lien de réinitialisation (mot de passe oublié). */
async function sendReset(user, link) {
  if (!isEnabled()) return { sent: false, error: 'envoi d’e-mails non configuré' };
  const text = resetText(user, link);
  return send({ to: user.email, subject: subject(user, 'Réinitialise ton mot de passe {sigle}'), text, html: asHtml(text, link) });
}

/** Demande de justificatif par le bureau (aussi affichée au bureau, à transmettre lui-même si l'e-mail ne part pas). */
function proofRequestText(user, url) {
  return inLangs(langsFor(user), (lang) => {
    const T = (key, vars) => t(lang, key, vars);
    const vars = { instance: o(org.instance, lang), sigle: o(org.sigle, lang) };
    return [
      T('Bonjour {name},', { name: firstName(user.full_name) }), '',
      T('Le {instance} {sigle} te demande un justificatif pour vérifier ton inscription.', vars),
      T('Motif : {reason}', { reason: user.proof_request_reason }), '',
      T('Documents acceptés (PDF ou photo) : {list}. N’envoie pas ton passeport.', { list: o(org.documents_acceptes, lang) }),
      T('Connecte-toi, puis ouvre « Mon compte » : {link}', { link: `${url}/#/compte` }),
      T('N’envoie pas ton document en réponse à ce message : seul le site le garde à l’abri.'), '',
      user.status === 'approved'
        ? T('Cette demande ne suspend pas ton droit de vote. Une question ? Contacte le {instance}.', vars)
        : T('Ton compte ne peut être validé qu’après la vérification de ce document. Une question ? Contacte le {instance}.', vars), '',
      signature(lang)].join('\n');
  });
}

async function sendProofRequest(user, url) {
  if (!isEnabled()) return { sent: false, error: 'envoi d’e-mails non configuré' };
  return send({ to: user.email, subject: subject(user, 'Un justificatif t’est demandé — vote {sigle}'), text: proofRequestText(user, url) });
}

/**
 * Avis à l'ancienne adresse quand le bureau remplace l'adresse e-mail d'un compte : si ce n'est pas voulu,
 * le membre le sait aussitôt.
 */
async function sendEmailChangedNotice(oldEmail, user) {
  if (!isEnabled()) return false;
  const text = inLangs(langsFor(user), (lang) => [
    t(lang, 'Bonjour {name},', { name: firstName(user.full_name) }), '',
    t(lang, 'L’adresse e-mail de ton compte {sigle} a été remplacée par {email} par le {instance}.', { sigle: o(org.sigle, lang), email: user.email, instance: o(org.instance, lang) }),
    t(lang, 'Si tu n’es pas au courant, contacte le {instance} sans attendre.', { instance: o(org.instance, lang) }),
    '', signature(lang)].join('\n'));
  return (await send({ to: oldEmail, subject: subject(user, 'Adresse e-mail de ton compte {sigle} modifiée'), text })).sent;
}

/**
 * Inscription en ligne : lien pour confirmer l'adresse et choisir son mot de passe. Le message ne reprend rien de ce que
 * le visiteur a écrit (pas même son nom) : n'importe qui peut saisir l'adresse d'un autre, qui ne doit recevoir que ce texte.
 */
function registrationText(user, link) {
  return inLangs(langsFor(user), (lang) => {
    const T = (key, vars) => t(lang, key, vars);
    return [
      T('Bonjour,'), '',
      T('Une inscription au vote {sigle} ({nom}) a été envoyée avec cette adresse e-mail.', { sigle: o(org.sigle, lang), nom: o(org.nom, lang) }),
      T('Pour la confirmer, ouvre ce lien et choisis ton mot de passe (lien valable {days} jours, une seule fois) :', { days: links.activationDays }),
      link, '',
      org.document_membre
        ? T('Ensuite, envoie ton document officiel depuis « Mon compte » ({list}) : le {instance} le vérifie et valide ton compte, puis tu reçois un e-mail.', { list: o(org.documents_acceptes, lang), instance: o(org.instance, lang) })
        : T('Ensuite, le {instance} valide ton compte : tu recevras un e-mail.', { instance: o(org.instance, lang) }),
      T('Si tu n’as rien demandé, ignore ce message : sans confirmation, l’inscription sera supprimée.'),
      '', signature(lang),
    ].join('\n');
  });
}

/** Inscription envoyée avec l'adresse d'un compte qui existe déjà : son titulaire est prévenu, rien ne change. */
async function sendAlreadyRegistered(user, url) {
  if (!isEnabled()) return false;
  const text = inLangs(langsFor(user), (lang) => [
    t(lang, 'Bonjour,'), '',
    t(lang, 'Une inscription au vote {sigle} vient d’être envoyée avec cette adresse, mais tu as déjà un compte.', { sigle: o(org.sigle, lang) }),
    user.must_change_password
      ? t(lang, 'Il n’est pas encore activé : ouvre le lien reçu dans le premier e-mail, ou demande un nouveau lien avec « Mot de passe oublié ? » sur la page de connexion.')
      : t(lang, 'Connecte-toi sur le site. Mot de passe perdu : choisis « Mot de passe oublié ? » sur la page de connexion.'),
    url, '',
    t(lang, 'Si tu n’as rien demandé, ignore ce message : rien n’a changé sur ton compte.'),
    '', signature(lang)].join('\n'));
  return (await send({ to: user.email, subject: subject(user, 'Tu as déjà un compte de vote {sigle}'), text })).sent;
}

/** Décision du bureau sur un compte : validé (le membre pourra voter), ou refusé (il peut envoyer un autre document). */
async function sendAccountDecision(user, status, url, stillUseful) {
  if (!isEnabled()) return false;
  const approved = status === 'approved';
  const text = inLangs(langsFor(user), (lang) => [
    t(lang, 'Bonjour {name},', { name: firstName(user.full_name) }), '',
    approved
      ? t(lang, 'Ton compte de vote {sigle} est validé par le {instance} : tu pourras voter aux prochains scrutins.', { sigle: o(org.sigle, lang), instance: o(org.instance, lang) })
      : t(lang, 'Ton inscription au vote {sigle} n’a pas été validée par le {instance}.', { sigle: o(org.sigle, lang), instance: o(org.instance, lang) }),
    approved ? '' : t(lang, 'Si c’est une erreur, connecte-toi pour envoyer un autre document, ou contacte le {instance}.', { instance: o(org.instance, lang) }),
    url, '', signature(lang)].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n'));
  return (await send({ to: user.email, subject: subject(user, approved ? 'Ton compte de vote {sigle} est validé' : 'Ton inscription au vote {sigle} n’a pas été validée'), text }, stillUseful)).sent;
}

/** Avis au membre : son mot de passe vient d'être changé. S'il n'y est pour rien, il le sait aussitôt. */
async function sendPasswordChangedNotice(user, url) {
  if (!isEnabled()) return false;
  const text = inLangs(langsFor(user), (lang) => [
    t(lang, 'Bonjour {name},', { name: firstName(user.full_name) }), '',
    t(lang, 'Ton mot de passe {sigle} vient d’être changé.', { sigle: o(org.sigle, lang) }),
    t(lang, 'Si ce n’est pas toi, utilise tout de suite « Mot de passe oublié » sur le site, puis préviens le {instance}.', { instance: o(org.instance, lang) }),
    '', url, '', signature(lang)].join('\n'));
  return (await send({ to: user.email, subject: subject(user, 'Ton mot de passe {sigle} a été changé'), text })).sent;
}


/**
 * Texte du rappel de vote. Avec `user` : personnel, dans sa langue (e-mail) ; sans : message collectif
 * (groupe WeChat…) dans toutes les langues de l'organisme.
 * Avant l'ouverture : annonce ; pendant le vote : invitation à voter avant la clôture.
 */
function reminderText(election, phase, url, user = null) {
  const link = `${url}/#/election/${election.id}`;
  return inLangs(user ? langsFor(user) : org.langues, (lang) => {
    const T = (key, vars) => t(lang, key, vars);
    const vars = { title: election.title, start: dateTime(election.starts_at, lang, 'full'), end: dateTime(election.ends_at, lang, 'full') };
    const body = phase === 'open'
      ? [T("Le vote « {title} » est ouvert jusqu'au {end}.", vars),
        user ? T("Tu n'as pas encore voté : ça ne prend qu'une minute, depuis ton téléphone.") : T("Si vous n'avez pas encore voté, ça ne prend qu'une minute, depuis votre téléphone."),
        user ? T("N'attends pas les dernières minutes : la connexion peut être lente, et après l'heure de clôture aucun vote n'est accepté.") : T("N'attendez pas les dernières minutes : la connexion peut être lente, et après l'heure de clôture aucun vote n'est accepté.")]
      : [T("Le vote « {title} » ouvrira le {start}, jusqu'au {end}.", vars),
        user ? T('Pense à vérifier dès maintenant que tu peux te connecter.') : T('Vérifiez dès maintenant que vous pouvez vous connecter.')];
    return [user ? T('Bonjour {name},', { name: firstName(user.full_name) }) : T('Bonjour à toutes et à tous,'), '', ...body, '',
      T('Pour voter : {link}', { link }),
      user ? T('Mot de passe oublié ? Utilise le lien « Mot de passe oublié » sur la page de connexion.') : T('Mot de passe oublié ? Lien « Mot de passe oublié » sur la page de connexion.'),
      T('Le vote est secret : les bulletins sont enregistrés sans le nom des votants.'), '', signature(lang)].join('\n');
  });
}

/** Envoie un rappel de vote à chaque membre ; renvoie le nombre d'envois réussis et échoués. */
async function sendReminders(members, election, phase, url) {
  if (!isEnabled()) return { sent: 0, failed: 0 };
  let sent = 0;
  let failed = 0;
  let next = 0;
  async function worker() {
    while (next < members.length) {
      const user = members[next++];
      const { sent: ok } = await send({
        to: user.email,
        subject: langsFor(user).map((lang) => t(lang, phase === 'open' ? 'Rappel : votez pour « {title} »' : 'Bientôt : vote « {title} »', { title: election.title })).join(' / '),
        text: reminderText(election, phase, url, user),
      });
      if (ok) sent++;
      else failed++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, members.length) }, worker));
  return { sent, failed };
}

/** Envoie les e-mails par petits groupes pour ménager le serveur SMTP (QQ, 163… limitent le débit). */
async function sendWelcomeMany(items, concurrency = 3) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await sendWelcome(items[i].user, items[i].link);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

module.exports = { isFailing, sendAlreadyRegistered, sendAccountDecision, getTransporter, sendPasswordChangedNotice, sendEmailChangedNotice, sendReset, sendProofRequest, proofRequestText, resetText, reminderText, sendReminders, isEnabled, siteUrl, welcomeText, whatsappUrl, sendWelcome, sendWelcomeMany, outbox };
