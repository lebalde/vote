// Page « Mon compte » : informations, preuve d'inscription et changement de mot de passe
import { api, upload } from '../api.js';
import { session, instance, org, governingBody } from '../state.js';
import { t, L } from '../i18n.js';
import { esc, formData, toast, waiting, passwordLost, documentReady, userStatus, memberType } from '../utils.js';
import { proofFields, hasProof, documentInput, documentPrivacy } from '../components/proofFields.js';
import { statusAlert, proofRequestAlert } from '../components/statusAlert.js';
import { phoneField, bindPhoneFields, defaultCode } from '../components/phoneField.js';
import { place } from '../components/countryField.js';

function proofSummary(me) {
  const items = [];
  if (me.student_id) items.push(`${esc(L(org.matricule))} : <strong>${esc(me.student_id)}</strong>`);
  if (me.has_proof) items.push(t('Justificatif envoyé ✓'));
  return items.length ? items.join(' · ') : t('Aucune preuve fournie');
}

/** Première connexion avec le mot de passe provisoire reçu du bureau : seul son remplacement est proposé. */
function renderFirstLogin(root, me) {
  root.innerHTML = `
    <div class="card narrow">
      <h1>${t('Bienvenue, {name}', { name: esc(me.full_name) })}</h1>
      <p class="sub">${t('Votre compte a été créé par le {instance}. Pour protéger votre vote, remplacez maintenant le <strong>mot de passe provisoire</strong> par un mot de passe personnel, que vous seul connaissez.', { instance: esc(instance()) })}</p>
      <form id="password-form">
        <label>${t('Mot de passe provisoire (reçu du bureau)')}</label>
        <input name="current" type="password" required autocomplete="current-password">
        <label>${t('Nouveau mot de passe (8 caractères minimum)')}</label>
        <input name="next" type="password" minlength="8" required autocomplete="new-password">
        <label>${t('Confirmer le nouveau mot de passe')}</label>
        <input name="next2" type="password" minlength="8" required autocomplete="new-password">
        <button class="btn block">${t('Enregistrer mon mot de passe')}</button>
      </form>
    </div>`;

  root.querySelector('#password-form').onsubmit = async (e) => {
    e.preventDefault();
    const { current, next, next2 } = formData(e.target);
    if (next !== next2) return toast(t('Les mots de passe ne correspondent pas.'), true);
    const reply = await waiting(e.target, t('Enregistrement en cours… Gardez cette page ouverte.'), () => api('POST', '/api/auth/password', { current, next }), passwordLost());
    if (!reply) return;
    session.user = reply.user;
    toast(t('Mot de passe enregistré. Bienvenue !'));
    location.hash = '#/';
  };
}

export function renderAccount(root) {
  const me = session.user;
  if (me.must_change_password) return renderFirstLogin(root, me);
  const isMember = me.role === 'member';
  const canUpdateProof = isMember && me.status !== 'approved';
  // Adresse confirmée, document pas encore envoyé : c'est la dernière étape, montrée en premier
  const lastStep = canUpdateProof && me.status === 'pending' && org.document_membre && !me.has_proof;
  const proofCard = (first) => `
      <form id="proof-form" class="card">
        <h2 class="no-margin-top">${first ? t('Dernière étape : votre document officiel') : t('Compléter mon justificatif')}</h2>
        ${first ? `<p class="no-margin">${t('Votre adresse est confirmée. Il ne manque plus que votre document officiel. Vous verrez les scrutins dès que {body} aura validé votre compte.', { body: esc(governingBody()) })}</p>` : ''}
        ${proofFields()}
        <button class="btn block">${t('Envoyer')}</button>
      </form>`;

  root.innerHTML = `
    <h1>${t('Mon compte')}</h1>
    ${lastStep ? proofCard(true) : statusAlert()}
    ${proofRequestAlert(false)}
    <div class="card">
      <p><strong>${esc(me.full_name)}</strong> <span class="badge ${me.status}">${userStatus(me.status)}</span></p>
      <p class="muted no-margin">${esc(me.email)}${isMember ? `<br>${esc(me.university)} — ${esc(place(me.city, me.country))}` : ''}${[me.phone, me.phone2].filter(Boolean).map((p) => `<br>📞 ${esc(p)}`).join('')}${me.wechat ? `<br>WeChat : ${esc(me.wechat)}` : ''}</p>
      ${isMember ? `<p class="small no-margin mt-8">${esc(memberType(me))} · ${t('Justificatif')} : ${proofSummary(me)}</p>
      ${org.anciennete_candidat.mois ? `<p class="small no-margin">${esc(L(org.anciennete_candidat.depuis))} : ${esc(me.member_since || t('non renseignée'))}</p>` : ''}` : ''}
    </div>
    ${isMember ? `
      <form id="contact-form" class="card">
        <h2 class="no-margin-top">${t('Mes coordonnées')}</h2>
        <p class="muted small no-margin">${t('Pour corriger votre nom, votre e-mail ou toute autre information, contactez le {instance}.', { instance: esc(instance()) })}</p>
        ${phoneField('phone', t('Téléphone principal'), true, defaultCode(0), me.phone)}
        ${phoneField('phone2', t('Téléphone secondaire'), false, defaultCode(1), me.phone2)}
        <label>${t('Identifiant WeChat (facultatif)')}</label>
        <input name="wechat" maxlength="40" value="${esc(me.wechat || '')}">
        <button class="btn block">${t('Enregistrer mes coordonnées')}</button>
      </form>` : ''}
    ${canUpdateProof && !lastStep ? proofCard(false) : ''}
    ${isMember && me.status === 'approved' && (org.document_candidat || me.proof_requested_at) ? `
      <form id="document-form" class="card">
        <h2 class="no-margin-top">${t('Document officiel')}</h2>
        <p class="muted small no-margin">${me.proof_requested_at
    ? t('Demandé par le {instance}.', { instance: esc(instance()) })
    : org.document_membre ? t('Exigé de chaque membre, et pour être <strong>candidat</strong>.') : t('Obligatoire pour être <strong>candidat</strong>, inutile pour voter.')}</p>
        <p class="muted small no-margin">${documentPrivacy()}</p>
        ${me.has_proof ? `<div class="alert ok">${t('Document envoyé ✓ Un nouvel envoi le remplace.')}</div>` : ''}
        ${documentInput(true)}
        <button class="btn block">${me.has_proof ? t('Remplacer le document') : t('Envoyer le document')}</button>
      </form>` : ''}
    <form id="password-form" class="card">
      <h2 class="no-margin-top">${t('Changer de mot de passe')}</h2>
      <label>${t('Mot de passe actuel')}</label>
      <input name="current" type="password" required autocomplete="current-password">
      <label>${t('Nouveau mot de passe (8 caractères minimum)')}</label>
      <input name="next" type="password" minlength="8" required autocomplete="new-password">
      <button class="btn block">${t('Mettre à jour')}</button>
    </form>`;

  const contactForm = root.querySelector('#contact-form');
  if (contactForm) {
    bindPhoneFields(contactForm);
    contactForm.onsubmit = async (e) => {
      e.preventDefault();
      try {
        session.user = (await api('POST', '/api/auth/contact', formData(contactForm))).user;
        toast(t('Coordonnées enregistrées.'));
        renderAccount(root);
      } catch (err) {
        toast(err.message, true);
      }
    };
  }

  const proofForm = root.querySelector('#proof-form');
  if (proofForm) proofForm.onsubmit = async (e) => {
    e.preventDefault();
    if (!hasProof(proofForm, me.has_proof)) {
      return toast(org.document_membre ? t('Joignez votre document officiel (PDF, JPG ou PNG).') : t('Indiquez votre numéro de membre ou joignez un justificatif.'), true);
    }
    const button = proofForm.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    if (!(await documentReady(proofForm.proof))) {
      button.disabled = false;
      return;
    }
    const data = new FormData(proofForm);
    if (!proofForm.proof.files.length) data.delete('proof');
    try {
      session.user = (await upload('/api/auth/proof', data)).user;
      toast(t('Preuve envoyée. Le bureau va l\'examiner.'));
      renderAccount(root);
    } catch (err) {
      button.disabled = false;
      toast(err.message, true);
    }
  };

  const documentForm = root.querySelector('#document-form');
  if (documentForm) documentForm.onsubmit = async (e) => {
    e.preventDefault();
    const button = documentForm.querySelector('button');
    if (button.disabled) return;
    button.disabled = true; // un seul envoi à la fois
    if (!(await documentReady(documentForm.proof))) {
      button.disabled = false;
      return;
    }
    try {
      session.user = (await upload('/api/auth/proof', new FormData(documentForm))).user;
      toast(t('Document envoyé. Le bureau va le vérifier.'));
      renderAccount(root);
    } catch (err) {
      button.disabled = false;
      toast(err.message, true);
    }
  };

  root.querySelector('#password-form').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const reply = await waiting(form, t('Enregistrement en cours… Gardez cette page ouverte.'), () => api('POST', '/api/auth/password', formData(form)), passwordLost());
    if (!reply) return;
    session.user = reply.user;
    toast(t('Mot de passe modifié. Vos autres appareils ont été déconnectés.'));
    renderAccount(root);
  };
}
