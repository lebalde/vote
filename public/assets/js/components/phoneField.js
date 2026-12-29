// Champ téléphone : indicatif (pays de organisation.json, ou autre) + numéro
import { org } from '../state.js';
import { t, L } from '../i18n.js';
import { esc } from '../utils.js';

const codes = () => [
  ...org.pays_telephone.map((p) => [p.indicatif, `${esc(L(p.pays))} ${p.indicatif}`, t('ex. {example}', { example: esc(p.exemple) })]),
  ['other', t('Autre pays'), t('ex. {example}', { example: '+33 6 12 34 56 78' })],
];

/** Indicatif proposé par défaut : 1er pays pour le téléphone principal, 2e pour le secondaire. */
export const defaultCode = (index) => (org.pays_telephone[index] || org.pays_telephone[0])?.indicatif || 'other';

/**
 * @param {string} name        nom du champ numéro (phone / phone2) ; l'indicatif s'appelle `${name}_code`
 * @param {string} label       libellé affiché
 * @param {boolean} required   numéro obligatoire ?
 * @param {string} defaultCode indicatif présélectionné
 * @param {string} value       numéro enregistré (ex. « +224 621000000 »), pour une modification
 */
export function phoneField(name, label, required, defaultCode, value = '') {
  const CODES = codes();
  // Numéro existant : on présélectionne son indicatif s'il est connu, sinon « Autre pays » avec le numéro complet
  let local = '';
  if (value) {
    const known = CODES.find(([code]) => code !== 'other' && value.startsWith(code));
    defaultCode = known ? known[0] : 'other';
    local = known ? value.slice(known[0].length).trim() : value;
  }
  const placeholder = (CODES.find(([code]) => code === defaultCode) || CODES[CODES.length - 1])[2];
  return `
    <label>${label}${required ? ' *' : ` ${t('(facultatif)')}`}</label>
    <div class="phone-input">
      <select name="${name}_code" aria-label="${t('Indicatif')}">
        ${CODES.map(([code, text]) => `<option value="${code}"${code === defaultCode ? ' selected' : ''}>${text}</option>`).join('')}
      </select>
      <input name="${name}" type="tel" maxlength="30" placeholder="${placeholder}" value="${local.replace(/"/g, '&quot;')}"${required ? ' required' : ''} autocomplete="tel">
    </div>
    <p class="small no-margin phone-other"${defaultCode === 'other' ? '' : ' hidden'}>${otherHint()}</p>
    ${required ? `<p class="muted small no-margin">${t('Numéro de n\'importe quel pays : choisissez l\'indicatif, ou tapez le numéro complet avec « + ».')}</p>` : ''}`;
}

/** « Autre pays » : l'indicatif fait partie du numéro, tapé avec « + » (ou 00). */
const otherHint = () => t('Autre pays : tapez l’indicatif avec « + » devant le numéro, ex. +33 6 12 34 56 78.');
const hasCountryCode = (value) => !value.trim() || /^\s*(\+|00)/.test(value);

/**
 * Quand l'indicatif change : exemple affiché dans le champ et, pour « Autre pays », consigne visible. Un numéro sans indicatif
 * est alors signalé par le navigateur avant l'envoi (le serveur le refuse aussi).
 */
export function bindPhoneFields(form) {
  for (const select of form.querySelectorAll('.phone-input select')) {
    const input = select.nextElementSibling;
    const hint = select.parentElement.nextElementSibling;
    const check = () => input.setCustomValidity(select.value === 'other' && !hasCountryCode(input.value) ? otherHint() : '');
    select.onchange = () => {
      input.placeholder = codes().find(([code]) => code === select.value)[2];
      if (hint?.classList.contains('phone-other')) hint.hidden = select.value !== 'other';
      check();
    };
    input.addEventListener('input', check);
    check();
  }
}
