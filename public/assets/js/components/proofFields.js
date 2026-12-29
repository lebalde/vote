// Champs « justificatif » d'un membre : numéro (matricule…) et document officiel. Textes et règles : organisation.json
// (« matricule », « documents_acceptes », « document_membre », « suppression_documents_jours »), plafond : serveur.
// Utilisés dans « Mon compte » et dans le formulaire d'inscription en ligne.
import { ACCEPTED_FILES, esc } from '../utils.js';
import { org, limits, instance } from '../state.js';
import { t, L } from '../i18n.js';

/** Qui voit le document, et jusqu'à quand. */
export const documentPrivacy = () => (org.suppression_documents_jours
  ? t('Seul le {instance} peut le consulter. Il est supprimé automatiquement {n} jours après la clôture du dernier scrutin.', { instance: esc(instance()), n: org.suppression_documents_jours })
  : t('Seul le {instance} peut le consulter. Il le supprime quand l’élection ne peut plus être contestée.', { instance: esc(instance()) }));

/** Champ « document officiel » : documents acceptés, formats, taille maximale. */
export function documentInput(required) {
  const mark = required ? ' *' : '';
  return `
      <p class="muted small no-margin">${t('Documents acceptés : {list}. N’envoyez pas votre passeport.', { list: esc(L(org.documents_acceptes)) })}</p>
      <label>${t('Fichier PDF, JPG ou PNG ({n} Mo max.)', { n: limits.maxFileMb })}${mark}</label>
      <p class="muted small no-margin">${t('Une photo plus lourde est réduite automatiquement avant l’envoi.')}</p>
      <input name="proof" type="file" accept="${ACCEPTED_FILES}"${required ? ' required' : ''}>`;
}

/** « Mon compte », compte en attente : numéro et document ; le document seul compte si l'organisme l'exige de chaque membre. */
export function proofFields() {
  return `
    <fieldset class="proof">
      <legend>${org.document_membre ? t('Document officiel *') : t('Preuve d’appartenance *')}</legend>
      <p class="muted small no-margin">${org.document_membre
    ? t('Le {instance} le vérifiera avant de valider votre compte : sans lui, votre compte ne peut pas être validé.', { instance: esc(instance()) })
    : t('Fournissez <strong>au moins l’un des deux</strong>. Le {instance} la vérifiera avant de valider votre compte.', { instance: esc(instance()) })}</p>
      <label>${esc(L(org.matricule))}</label>
      <input name="student_id" maxlength="50">
      ${documentInput(false)}
      <p class="muted small no-margin">${documentPrivacy()}</p>
    </fieldset>`;
}

/** Vrai si ce qui est exigé est fourni : le document (organisme qui l'exige, sauf s'il est déjà envoyé), sinon un numéro ou un document. */
export function hasProof(form, alreadySent = false) {
  const file = form.proof.files.length > 0;
  if (org.document_membre) return file || alreadySent;
  return form.student_id.value.trim() !== '' || file;
}
