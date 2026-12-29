// « Contacter le bureau » : coordonnées publiques de l'organisme (organisation.json, « contact »)
import { org, instance } from '../state.js';
import { t } from '../i18n.js';
import { esc, toast } from '../utils.js';

/** Bouton qui déplie l'e-mail et l'identifiant WeChat. Rien ne s'affiche tant que les deux sont vides. */
export function contactBlock() {
  const { email, wechat } = org.contact;
  if (!email && !wechat) return '';
  const row = (label, value, shown) => `
    <p class="contact-row"><span>${label} : ${shown}</span>
      <button type="button" class="btn small ghost" data-copy-contact="${esc(value)}">${t('Copier')}</button></p>`;
  return `
    <details class="contact">
      <summary class="btn ghost block">${t('Contacter le {instance}', { instance: esc(instance()) })}</summary>
      ${email ? row(t('E-mail'), email, `<a href="mailto:${esc(email)}">${esc(email)}</a>`) : ''}
      ${wechat ? row('WeChat', wechat, `<strong>${esc(wechat)}</strong>`) : ''}
      <p class="muted small no-margin">${t('N’envoyez jamais votre mot de passe : le {instance} ne vous le demandera pas.', { instance: esc(instance()) })}</p>
    </details>`;
}

export function bindContact(root) {
  root.querySelectorAll('[data-copy-contact]').forEach((b) => (b.onclick = async () => {
    try {
      await navigator.clipboard.writeText(b.dataset.copyContact);
      toast(t('Copié.'));
    } catch {
      toast(b.dataset.copyContact); // copie interdite par le navigateur : au moins lisible
    }
  }));
}
