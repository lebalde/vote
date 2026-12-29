// Messages aux membres : compte pas encore validé, justificatif demandé par le bureau
import { session, governingBody, instance } from '../state.js';
import { t } from '../i18n.js';
import { esc } from '../utils.js';

/** Le bureau a demandé un justificatif à ce membre (en cas de doute) : visible jusqu'à l'envoi du document. */
export function proofRequestAlert(withLink = true) {
  const me = session.user;
  if (!me.proof_requested_at) return '';
  return `<div class="alert warn"><strong>${t('Le {instance} vous demande un justificatif.', { instance: esc(instance()) })}</strong><br>
    ${t('Motif : {reason}', { reason: esc(me.proof_request_reason) })}
    ${me.status === 'approved' ? `<br>${t('Votre droit de vote n’est pas suspendu.')}` : ''}
    ${withLink ? `<br><a class="btn small mt-8" href="#/compte">${t('Envoyer mon document')}</a>` : ''}</div>`;
}

/** État du compte, dans « Mon compte » : la seule page ouverte à un membre tant que le bureau ne l'a pas validé. */
export function statusAlert() {
  const me = session.user;
  if (me.role === 'admin' || me.status === 'approved') return '';
  if (me.status === 'pending') {
    return `<div class="alert warn">${t('Votre compte est <strong>en attente de validation</strong> : {body} vérifie votre inscription. Vous pourrez voir les scrutins, voter et vous porter candidat dès sa validation.', { body: esc(governingBody()) })}</div>`;
  }
  return `<div class="alert err">${t('Votre inscription a été refusée. Vous pouvez envoyer un nouveau justificatif ci-dessous, ou contacter {body}.', { body: esc(governingBody()) })}</div>`;
}
