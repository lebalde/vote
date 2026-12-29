// Création des comptes : lien d'inscription en ligne à partager (si l'organisme l'a choisie), import du fichier Excel
// rempli par les membres, ou ajout un par un par le bureau.
// Chaque membre reçoit par e-mail un lien d'activation et choisit lui-même son mot de passe : le bureau ne le connaît jamais.
import { api, upload, withLang } from '../api.js';
import { esc, formData, toast, checkFile } from '../utils.js';
import { phoneField, bindPhoneFields, defaultCode } from '../components/phoneField.js';
import { org, limits } from '../state.js';
import { t, L } from '../i18n.js';
import { fillInstitutions, cityOf } from '../universities.js';
import { countryField } from '../components/countryField.js';

/** Champs de la fiche d'un membre : vides (ajout) ou pré-remplis (modification par le bureau). */
export function memberFields(u = {}) {
  const v = (k) => esc(u[k] || '');
  return `
    <div><label>${t('Nom complet')} *</label><input name="full_name" required maxlength="100" value="${v('full_name')}" placeholder="${esc(L(org.aide_nom))}"></div>
    <div><label>${t('E-mail')} *</label><input name="email" type="email" required maxlength="120" value="${v('email')}"></div>
    <div><label>${t('Profil')} *</label>
      <select name="member_type">${Object.entries(org.profils).map(([k, l]) =>
        `<option value="${k}"${u.member_type === k ? ' selected' : ''}>${esc(L(l))}</option>`).join('')}</select></div>
    ${org.profils_a_preciser.length ? `<div data-profile-detail hidden><label>${t('Précisez le profil')} *</label>
      <input name="member_type_detail" maxlength="60" disabled value="${v('member_type_detail')}" placeholder="${t('Ex. : chercheur, professionnel')}"></div>` : ''}
    <div><label>${esc(L(org.matricule))}</label><input name="student_id" maxlength="50" value="${v('student_id')}"></div>
    <div class="full"><label>${esc(L(org.etablissement))} *</label>
      <input name="university" required maxlength="120" list="universities" autocomplete="off" value="${v('university')}"
        placeholder="${esc(L(org.aide_etablissement))}"></div>
    <div><label>${t('Ville')} *</label><input name="city" maxlength="60" required value="${u.id ? v('city') : esc(org.ville_par_defaut)}"></div>
    ${countryField(u.country || org.pays_par_defaut)}
    <div><label>${t('Identifiant WeChat (facultatif)')}</label><input name="wechat" maxlength="40" value="${v('wechat')}"></div>
    <div>${phoneField('phone', t('Téléphone principal'), true, defaultCode(0), u.phone)}</div>
    <div>${phoneField('phone2', t('Téléphone secondaire'), false, defaultCode(1), u.phone2)}</div>
    ${org.anciennete_candidat.mois ? `<div class="full"><label>${esc(L(org.anciennete_candidat.depuis))}</label>
      <input name="member_since" type="date" value="${v('member_since')}">
      <p class="muted small no-margin">${t('Facultatif pour voter, indispensable pour être candidat (au moins {n} mois à l’ouverture du vote).', { n: org.anciennete_candidat.mois })}</p></div>` : ''}`;
}

/** Liste de suggestions d'établissements (une seule fois dans la page). */
export const universitiesList = () => '<datalist id="universities"></datalist>';

/** « Précisez » : affiché et obligatoire seulement pour les profils à préciser (ex. « Autre »). */
export function bindProfileDetail(form) {
  const box = form.querySelector('[data-profile-detail]');
  if (!box) return;
  const input = box.querySelector('input');
  const update = () => {
    const needed = org.profils_a_preciser.includes(form.member_type.value);
    box.hidden = !needed;
    input.required = needed;
    input.disabled = !needed; // champ masqué : rien n'est envoyé
  };
  form.member_type.addEventListener('change', update);
  form.addEventListener('reset', () => setTimeout(update)); // après la remise à zéro du formulaire
  update();
}

/** Ville proposée automatiquement quand on choisit un établissement connu. */
export function bindUniversityCity(form) {
  form.university.addEventListener('input', async () => {
    const city = await cityOf(form.university.value);
    if (city) form.city.value = city;
  });
}

/** Adresse de la page d'inscription, à partager aux membres. */
const registerUrl = () => `${location.origin}/#/inscription`;

/** Inscription en ligne (organisation.json : « inscription_en_ligne ») : le lien à partager, et ce qui se passe ensuite. */
const registrationSection = () => (org.inscription_en_ligne ? `
    <h2>${t('Inscription en ligne')}</h2>
    <div class="card">
      <p class="no-margin">${org.document_membre
        ? t('Partagez ce lien aux membres (groupe WeChat…) : le même pour tous. Chacun remplit lui-même sa fiche, confirme son adresse avec le lien personnel reçu par e-mail, puis envoie son document officiel depuis « Mon compte ». Vous validez ensuite chaque compte dans l’onglet « En attente », après avoir vu son document.')
        : t('Partagez ce lien aux membres (groupe WeChat…) : le même pour tous. Chacun remplit lui-même sa fiche, puis confirme son adresse avec le lien personnel reçu par e-mail. Vous validez ensuite chaque compte dans l’onglet « En attente ».')}</p>
      <div class="import-row mt-8">
        <input id="register-link" readonly value="${esc(registerUrl())}">
        <button type="button" class="btn small" id="copy-register-link">${t('Copier le lien')}</button>
      </div>
      <p class="muted small no-margin">${t('Une inscription jamais confirmée est supprimée automatiquement, document compris, au bout de {days} jours.', { days: limits.activationDays })}</p>
    </div>` : '');

export function addMembersSection() {
  return `
    ${registrationSection()}
    <h2>${t('Ajouter des membres')}</h2>
    <div class="card">
      <ol class="steps">
        <li><a class="btn small ghost" href="${withLang('/api/admin/members/template')}" download>${t('⬇ Télécharger le modèle Excel')}</a>
          ${t('et partagez-le aux membres (groupe WeChat…) : une ligne par membre.')}</li>
        <li>${t('Importez le fichier rempli ({n} Mo max.). Les adresses déjà inscrites sont ignorées : vous pouvez réimporter un fichier complété.', { n: limits.maxExcelMb })}</li>
        <li>${t('Chaque membre reçoit <strong>par e-mail</strong> un lien d’activation (valable {days} jours) et choisit lui-même son mot de passe : le bureau ne le connaît jamais. Si un e-mail ne peut pas partir, un fichier se télécharge avec le lien de ce membre, un message prêt à copier dans WeChat ou un SMS, et un lien WhatsApp.', { days: limits.activationDays })}</li>
        ${org.document_membre ? `<li>${t('Une fois son compte activé, chaque membre envoie son document officiel depuis « Mon compte » ; vous validez ensuite son compte dans l’onglet « En attente ».')}</li>` : ''}
      </ol>
      <form id="import-form" class="import-row">
        <input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required>
        <button class="btn">${t('Importer le fichier')}</button>
      </form>
      <div id="import-result"></div>

      <details class="mt-8">
        <summary>${t('Ajouter un membre à la main')}</summary>
        <form id="member-form" class="grid-2">
          ${memberFields()}
          <div class="full"><button class="btn">${t('Créer le compte')}</button></div>
        </form>
        <div id="member-result"></div>
      </details>
      ${universitiesList()}
    </div>`;
}

/** Propose le fichier des liens à transmettre (reçu en base64) au téléchargement. */
function downloadLinks(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const name = `${L(org.sigle)}-${t('liens-activation')}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Résultat d'une création ou d'un nouveau lien d'activation. E-mail parti : le bureau ne voit pas le lien.
 * Sinon : le lien, un message prêt à copier et WhatsApp, pour le transmettre lui-même en privé.
 */
export function deliveryPanel(r, renewed = false) {
  const name = esc(r.user.full_name);
  const intro = renewed ? t('Nouveau lien d’activation pour <strong>{name}</strong>.', { name })
    : t('Compte créé pour <strong>{name}</strong>.', { name });
  if (r.email_sent) {
    return `
    <div class="alert ok delivery">
      ${intro}<br>
      <span class="badge approved">${t('E-mail envoyé')}</span> ${t('à {email} (à vérifier aussi dans les courriers indésirables).', { email: esc(r.user.email) })}
      <p class="small no-margin">${t('Le membre ouvre le lien reçu (valable {days} jours) et choisit lui-même son mot de passe.', { days: limits.activationDays })}</p>
    </div>`;
  }
  return `
    <div class="alert warn delivery">
      ${intro}<br>
      <span class="badge rejected">${t('E-mail non envoyé')}</span> <span class="small">(${esc(r.email_error || '')})</span> ${t(': transmettez le message ci-dessous vous-même.')}
      <label class="mt-8">${t('Message prêt à envoyer en privé (WeChat, SMS…)')}</label>
      <textarea class="delivery-text" rows="13" readonly>${esc(r.message)}</textarea>
      <div class="actions">
        <button type="button" class="btn small" data-copy>${t('Copier le message')}</button>
        ${r.whatsapp_url ? `<a class="btn small ghost" href="${esc(r.whatsapp_url)}" target="_blank" rel="noopener noreferrer">${t('Envoyer sur WhatsApp')}</a>` : ''}
      </div>
      <p class="small no-margin">${t('Ce lien ne sera plus affiché. Il ne sert qu’une fois et donne accès au compte : envoyez-le uniquement au membre.')}</p>
    </div>`;
}

/** Demande de justificatif enregistrée, mais e-mail non parti : message à transmettre soi-même. */
export const proofRequestPanel = (r) => `
    <div class="alert warn delivery">
      ${t('Demande enregistrée pour <strong>{name}</strong>.', { name: esc(r.user.full_name) })}<br>
      <span class="badge rejected">${t('E-mail non envoyé')}</span> <span class="small">(${esc(r.email_error || '')})</span> ${t(': transmettez le message ci-dessous vous-même.')}
      <label class="mt-8">${t('Message prêt à envoyer en privé (WeChat, SMS…)')}</label>
      <textarea class="delivery-text" rows="11" readonly>${esc(r.message)}</textarea>
      <div class="actions">
        <button type="button" class="btn small" data-copy>${t('Copier le message')}</button>
        ${r.whatsapp_url ? `<a class="btn small ghost" href="${esc(r.whatsapp_url)}" target="_blank" rel="noopener noreferrer">${t('Envoyer sur WhatsApp')}</a>` : ''}
      </div>
    </div>`;

export function bindDeliveryPanel(box) {
  const button = box.querySelector('[data-copy]');
  if (!button) return;
  button.onclick = async () => {
    const text = box.querySelector('.delivery-text');
    try {
      await navigator.clipboard.writeText(text.value);
    } catch {
      text.select();
      document.execCommand('copy');
    }
    toast(t('Message copié : collez-le dans une conversation privée.'));
  };
}

function importReport({ created, skipped, links_file: file, mail_enabled: mailEnabled, emails_sent: sent }) {
  const skippedList = skipped.length
    ? `<p class="small no-margin">${t('{n} déjà inscrit(s), ignoré(s) :', { n: skipped.length })} ${skipped.map((s) => esc(s.email)).join(', ')}</p>` : '';
  if (!created.length) return `<div class="alert warn">${t('Aucun nouveau compte : tous les membres du fichier sont déjà inscrits.')}${skippedList}</div>`;
  const notSent = created.filter((c) => !c.email_sent).map((c) => esc(c.email)).join(', ');
  return `
    <div class="alert ok">
      ${org.document_membre ? t('<strong>{n} compte(s) créé(s)</strong>, en attente du document de chaque membre.', { n: created.length })
    : t('<strong>{n} compte(s) créé(s)</strong> et validé(s).', { n: created.length })}
      ${mailEnabled
        ? `<br>📧 ${t('{n} lien(s) d’activation envoyé(s) par e-mail', { n: sent })}${sent < created.length
          ? ` — ${t('<strong>{n} à transmettre vous-même</strong> (voir le fichier) :', { n: created.length - sent })} ${notSent}` : '.'}`
        : `<br>${t('L’envoi d’e-mails n’est pas configuré : transmettez les liens d’activation avec le fichier ci-dessous (messages prêts à copier).')}`}
      ${file ? `<div class="actions"><button type="button" class="btn small" id="download-links">${t('⬇ Télécharger les liens à transmettre')}</button></div>
      <p class="small no-margin">${t('Ce fichier n’est disponible <strong>qu’une fois</strong> : téléchargez-le maintenant, envoyez à chaque membre son lien en privé, puis supprimez-le.')}</p>` : ''}
      ${skippedList}
    </div>`;
}

function errorReport(err) {
  const lines = err.data?.errors || [];
  return `
    <div class="alert err">
      <strong>${esc(err.message)}</strong>
      ${lines.length ? `<ul class="small">${lines.map((l) => `<li>${t('Ligne {n} :', { n: l.line })} ${esc(l.message)}</li>`).join('')}</ul>
        <p class="small no-margin">${t('Corrigez ces lignes dans le fichier, enregistrez-le, puis importez-le à nouveau.')}</p>` : ''}
      ${!err.status ? `<p class="small no-margin">${t('L’import a peut-être abouti quand même : rechargez la page pour voir les membres créés. Réimporter le même fichier est sans risque, les adresses déjà inscrites sont ignorées.')}</p>` : ''}
    </div>`;
}

export function bindAddMembers(root, refresh) {
  fillInstitutions(root);
  const copyLink = root.querySelector('#copy-register-link');
  if (copyLink) copyLink.onclick = async () => {
    const input = root.querySelector('#register-link');
    try {
      await navigator.clipboard.writeText(input.value);
    } catch {
      input.select();
      document.execCommand('copy');
    }
    toast(t('Lien copié : collez-le dans le groupe des membres.'));
  };
  const box = root.querySelector('#import-result');
  root.querySelector('#import-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!checkFile(e.target.file, limits.maxExcelMb)) return;
    const button = e.target.querySelector('button');
    button.disabled = true;
    box.innerHTML = `<p class="muted">${t('Import en cours…')}</p>`;
    try {
      const result = await upload('/api/admin/members/import', new FormData(e.target));
      box.innerHTML = importReport(result);
      if (result.links_file) {
        const file = result.links_file;
        box.querySelector('#download-links').onclick = () => downloadLinks(file);
        downloadLinks(file);
      }
      if (result.created.length) refresh();
    } catch (err) {
      box.innerHTML = errorReport(err);
    } finally {
      button.disabled = false;
    }
  };

  const form = root.querySelector('#member-form');
  bindPhoneFields(form);
  bindUniversityCity(form);
  bindProfileDetail(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const result = await api('POST', '/api/admin/members', formData(form));
      const box2 = root.querySelector('#member-result');
      box2.innerHTML = deliveryPanel(result);
      bindDeliveryPanel(box2);
      form.reset();
      form.city.value = org.ville_par_defaut;
      refresh();
    } catch (err) {
      toast(err.message, true);
    }
  };
}
