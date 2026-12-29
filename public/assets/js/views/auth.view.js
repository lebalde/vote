// Pages « Connexion », « Créer mon compte » (inscription en ligne), « Mot de passe oublié » et lien reçu par e-mail
// (activation, réinitialisation)
import { api, syncUserLang } from '../api.js';
import { session, org, limits, governingBody, instance } from '../state.js';
import { t, L } from '../i18n.js';
import { esc, formData, toast, waiting, passwordLost } from '../utils.js';
import { contactBlock, bindContact } from '../components/contact.js';
import { memberFields, universitiesList, bindUniversityCity, bindProfileDetail } from './admin.members.js';
import { bindPhoneFields } from '../components/phoneField.js';
import { fillInstitutions } from '../universities.js';

export function renderLogin(root) {
  root.innerHTML = `
    <div class="card narrow login-panel">
      <h1>${t('Connexion')}</h1>
      <p class="sub">${t('Accédez à l\'espace de vote {sigle}.', { sigle: esc(L(org.sigle)) })}</p>
      <form id="login-form">
        <label for="login-email">${t('Adresse e-mail')}</label>
        <input id="login-email" name="email" type="email" required autocomplete="email">
        <label for="login-password">${t('Mot de passe')}</label>
        <input id="login-password" name="password" type="password" required autocomplete="current-password">
        <button class="btn block">${t('Se connecter')}</button>
      </form>
      <p class="center forgot"><a href="#/mot-de-passe-oublie">${t('Mot de passe oublié ?')}</a></p>
      ${org.inscription_en_ligne
    ? `<p class="center muted small">${t('Pas encore de compte ?')}</p><a class="btn ghost block" href="#/inscription">${t('Créer mon compte')}</a>`
    : `<p class="center muted small">${t('Pas encore de compte ? Les comptes sont créés par {body} : demandez-lui le vôtre, vous recevrez un lien d’activation par e-mail.', { body: esc(governingBody()) })}</p>`}
      ${contactBlock()}
    </div>`;
  bindContact(root);

  root.querySelector('#login-form').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const reply = await waiting(form, t('Connexion en cours… Gardez cette page ouverte.'), async () => {
      const login = await api('POST', '/api/auth/login', formData(form));
      const current = await api('GET', '/api/auth/me');
      if (current.user?.id !== login.user.id) {
        throw Object.assign(new Error(t('Connexion non conservée. Ouvrez le site dans un nouvel onglet et autorisez les cookies de ce site.')), { status: 401 });
      }
      return current;
    });
    if (!reply) return;
    session.user = reply.user;
    await syncUserLang(session.user);
    // Première connexion : le mot de passe provisoire doit d'abord être remplacé
    location.hash = session.user.must_change_password ? '#/compte' : '#/';
  };
}

/**
 * Mot de passe oublié : le membre saisit l'adresse e-mail de son compte et reçoit un lien pour choisir un nouveau
 * mot de passe. Son mot de passe actuel reste valable tant qu'il n'a pas utilisé ce lien.
 */
export function renderForgotPassword(root) {
  root.innerHTML = `
    <div class="card narrow">
      <h1>${t('Mot de passe oublié')}</h1>
      <p class="sub">${t('Saisissez l’adresse e-mail avec laquelle votre compte a été créé (celle où vous avez reçu le lien d’activation). Vous recevrez un lien pour choisir un nouveau mot de passe.')}</p>
      <form id="forgot-form">
        <label>${t('Adresse e-mail de votre compte')}</label>
        <input name="email" type="email" required autocomplete="email">
        <button class="btn block">${t('Recevoir le lien')}</button>
      </form>
      <p class="center muted"><a href="#/connexion">${t('← Retour à la connexion')}</a></p>
    </div>`;

  root.querySelector('#forgot-form').onsubmit = async (e) => {
    e.preventDefault();
    const { email } = formData(e.target);
    try {
      await api('POST', '/api/auth/forgot', { email });
      root.innerHTML = `
        <div class="card narrow">
          <h1>${t('Vérifiez votre boîte e-mail')}</h1>
          <p>${t('Si un compte est inscrit avec <strong>{email}</strong>, un message vient d’y être envoyé avec un lien pour choisir un nouveau mot de passe, valable {minutes} minutes.', { email: esc(email.trim().toLowerCase()), minutes: limits.resetMinutes })}</p>
          <ul class="small">
            <li>${t('Rien reçu après quelques minutes ? Regardez dans les courriers indésirables.')}</li>
            <li>${t('Toujours rien : vérifiez que c’est bien l’adresse utilisée pour créer votre compte (celle où vous avez reçu le lien d’activation) et recommencez, ou contactez {body}.', { body: esc(governingBody()) })}</li>
          </ul>
          <div class="alert ok small">${t('Votre mot de passe actuel reste valable tant que vous n’avez pas choisi le nouveau : si vous vous en souvenez, connectez-vous normalement.')}</div>
          <a class="btn block" href="#/connexion">${t('Retour à la connexion')}</a>
        </div>`;
    } catch (err) {
      toast(err.message, true);
    }
  };
}

/**
 * Inscription en ligne (organisation.json : « inscription_en_ligne ») : le visiteur remplit sa fiche, sans aucun fichier.
 * Il confirme ensuite son adresse avec le lien reçu par e-mail, envoie son document depuis « Mon compte » (si l'organisme
 * l'exige), puis le bureau valide son compte. Aucun fichier n'est envoyé avec ce formulaire public. La réponse est la même
 * qu'une adresse soit nouvelle ou déjà inscrite : la page ne révèle pas qui a un compte.
 */
export function renderRegister(root) {
  if (!org.inscription_en_ligne) { location.hash = '#/connexion'; return; }
  root.innerHTML = `
    <div class="card">
      <h1>${t('Créer mon compte')}</h1>
      <p class="sub">${org.document_membre
    ? t('Inscription au vote {sigle} : remplissez votre fiche. Vous recevrez un e-mail pour confirmer votre adresse et choisir votre mot de passe, puis vous enverrez votre document officiel depuis « Mon compte » ; {body} validera ensuite votre compte.', { sigle: esc(L(org.sigle)), body: esc(governingBody()) })
    : t('Inscription au vote {sigle} : remplissez votre fiche. Vous recevrez un e-mail pour confirmer votre adresse et choisir votre mot de passe, puis {body} validera votre compte.', { sigle: esc(L(org.sigle)), body: esc(governingBody()) })}</p>
      ${org.document_membre ? `<p class="muted small">${t('Documents acceptés : {list}. N’envoyez pas votre passeport.', { list: esc(L(org.documents_acceptes)) })}</p>` : ''}
      <form id="register-form" class="grid-2">
        ${memberFields()}
        <label class="checkbox full"><input type="checkbox" name="consent" required>
          ${org.document_membre
    ? t('J’accepte que le {instance} consulte mes coordonnées, puis le document que j’enverrai, pour vérifier mon inscription.', { instance: esc(instance()) })
    : t('J’accepte que le {instance} consulte mes coordonnées pour vérifier mon inscription.', { instance: esc(instance()) })}</label>
        <div class="full"><button class="btn block" aria-describedby="register-missing">${t('Envoyer mon inscription')}</button>
          <p class="muted small center no-margin mt-4" id="register-missing" aria-live="polite"></p></div>
      </form>
      ${universitiesList()}
      <p class="center muted small">${t('Déjà un compte ?')} <a href="#/connexion">${t('Se connecter')}</a></p>
      ${contactBlock()}
    </div>`;
  bindContact(root);
  fillInstitutions(root);
  const form = root.querySelector('#register-form');
  bindPhoneFields(form);
  bindUniversityCity(form);
  bindProfileDetail(form);
  const button = form.querySelector('button:not([type="button"])');
  const label = button.textContent;
  const missingBox = form.querySelector('#register-missing');
  let sending = false;

  // « Envoyer » ne s'active qu'une fois remplis tous les champs marqués *, et la case cochée ; la page dit ce qui manque.
  // Le navigateur, puis le serveur, refont ces contrôles.
  const nameOf = (field) => {
    if (field.name === 'consent') return t('case d’accord');
    for (let box = field.parentElement; box && box !== form; box = box.parentElement) {
      if (box.tagName === 'FIELDSET') return box.querySelector('legend')?.textContent || '';
      const text = box.querySelector(':scope > label')?.textContent;
      if (text) return text;
    }
    return field.name;
  };
  const update = () => queueMicrotask(() => { // après les autres contrôles du champ (indicatif, précision du profil)
    if (sending) return;
    const missing = [...new Set([...form.elements].filter((f) => f.willValidate && !f.validity.valid)
      .map((f) => nameOf(f).replace(/\*/g, '').trim()))];
    button.disabled = missing.length > 0;
    missingBox.hidden = !missing.length;
    missingBox.textContent = missing.length ? t('À remplir avant l’envoi : {list}.', { list: missing.join(', ') }) : '';
  });
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  update();
  const ready = () => {
    sending = false;
    button.textContent = label;
    update();
  };

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (sending) return;
    sending = true; // un seul envoi à la fois
    form.querySelector('.form-error')?.remove();
    button.disabled = true;
    button.textContent = t('Envoi en cours… Gardez cette page ouverte.');
    try {
      const reply = await api('POST', '/api/auth/register', formData(form));
      registered(root, form.email.value.trim().toLowerCase(), reply.email);
    } catch (err) {
      ready();
      // Sans réponse du site, l'inscription est peut-être enregistrée : ne pas la renvoyer à l'aveugle
      const text = err.status ? err.message : t('Le site n’a pas répondu : votre inscription est peut-être enregistrée. Regardez votre boîte e-mail avant de recommencer.');
      const box = Object.assign(document.createElement('div'), { className: 'alert err form-error', textContent: text });
      box.setAttribute('role', 'alert');
      button.before(box);
    }
  };
}

/** Après l'envoi : la suite, identique que l'adresse ait déjà un compte ou non. */
function registered(root, email, byEmail) {
  root.innerHTML = `
    <div class="card narrow">
      <h1>${byEmail ? t('Vérifiez votre boîte e-mail') : t('Inscription envoyée')}</h1>
      ${byEmail
    ? `<p>${t('Un message vient d’être envoyé à <strong>{email}</strong>. Ouvrez le lien qu’il contient pour confirmer votre inscription et choisir votre mot de passe (lien valable {days} jours).', { email: esc(email), days: limits.activationDays })}</p>
      <ul class="small">
        <li>${t('Rien reçu après quelques minutes ? Regardez dans les courriers indésirables.')}</li>
        <li>${org.document_membre
    ? t('Après la confirmation, envoyez votre document officiel depuis « Mon compte » : {body} le vérifie et valide votre compte, puis vous recevez un e-mail.', { body: esc(governingBody()) })
    : t('Ensuite, {body} valide votre compte : vous recevrez un e-mail.', { body: esc(governingBody()) })}</li>
        <li>${t('Sans confirmation dans les {days} jours, l’inscription est supprimée.', { days: limits.activationDays })}</li>
      </ul>`
    : `<p>${org.document_membre
      ? t('Ce site n’envoie pas encore d’e-mails : {body} vous transmettra le lien pour confirmer votre inscription et choisir votre mot de passe. Vous enverrez ensuite votre document depuis « Mon compte », puis {body} validera votre compte.', { body: esc(governingBody()) })
      : t('Ce site n’envoie pas encore d’e-mails : {body} vous transmettra le lien pour confirmer votre inscription et choisir votre mot de passe, puis validera votre compte.', { body: esc(governingBody()) })}</p>`}
      <a class="btn block" href="#/connexion">${t('Retour à la connexion')}</a>
      ${contactBlock()}
    </div>`;
  bindContact(root);
}

/** Lien reçu par e-mail : le membre choisit son mot de passe (activation du compte ou réinitialisation). */
export async function renderLinkPage(root, token) {
  let info;
  try {
    info = await api('POST', '/api/auth/link', { token });
  } catch (err) {
    if (err.status !== 400) throw err; // le site n'a pas répondu… : le lien est peut-être encore bon
    root.innerHTML = `
      <div class="card narrow">
        <h1>${t('Lien expiré')}</h1>
        <div class="alert err">${esc(err.message)}</div>
        <p class="small">${t('Mot de passe oublié : demandez un nouveau lien. Compte jamais activé : demandez aussi un nouveau lien ci-dessous, ou contactez {body}.', { body: esc(governingBody()) })}</p>
        <a class="btn block" href="#/mot-de-passe-oublie">${t('Recevoir un nouveau lien')}</a>
        ${contactBlock()}
      </div>`;
    bindContact(root);
    return;
  }
  const activation = info.purpose === 'activation';
  root.innerHTML = `
    <div class="card narrow">
      <h1>${activation ? t('Activer mon compte') : t('Nouveau mot de passe')}</h1>
      <p class="sub">${activation
        ? t('Bienvenue ! Choisissez votre mot de passe : vous seul le connaîtrez, le bureau n’y a jamais accès.')
        : t('Choisissez votre nouveau mot de passe. Dès qu’il sera enregistré, l’ancien ne fonctionnera plus et vos autres appareils seront déconnectés.')}</p>
      <p>${t('Compte : <strong>{email}</strong>', { email: esc(info.email) })}</p>
      <form id="link-form">
        <input type="email" name="username" value="${esc(info.email)}" autocomplete="username" hidden>
        <label>${t('Mot de passe (8 caractères minimum)')}</label>
        <input name="password" type="password" minlength="8" required autocomplete="new-password">
        <label>${t('Confirmer le mot de passe')}</label>
        <input name="password2" type="password" minlength="8" required autocomplete="new-password">
        <button class="btn block">${activation ? t('Activer mon compte') : t('Enregistrer le nouveau mot de passe')}</button>
      </form>
    </div>`;
  root.querySelector('#link-form').onsubmit = async (e) => {
    e.preventDefault();
    const { password, password2 } = formData(e.target);
    if (password !== password2) return toast(t('Les mots de passe ne correspondent pas.'), true);
    const reply = await waiting(e.target, t('Enregistrement en cours… Gardez cette page ouverte.'),
      () => api('POST', '/api/auth/link/use', { token, password }), passwordLost());
    if (!reply) return;
    session.user = reply.user;
    await syncUserLang(session.user);
    toast(activation ? t('Compte activé. Bienvenue !') : t('Mot de passe enregistré.'));
    history.replaceState(null, '', '#/'); // le lien ne reste pas dans l'historique ; compte pas encore validé : le routeur ouvre « Mon compte »
    location.hash = '#/';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };
}
