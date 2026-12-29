// Pays de résidence d'un membre (organisation.json : « pays_demande ») : la liste vient du serveur, avec le nom de chaque pays
// dans chaque langue (aucun nom écrit ici). Le code est envoyé et enregistré ; le nom s'affiche dans la langue de la page.
import { org, countries } from '../state.js';
import { t, L, locale } from '../i18n.js';
import { esc } from '../utils.js';

/** Nom d'un pays dans la langue de la page (« Guinée », « Guinea ») ; rien si l'organisme ne demande pas le pays. */
export const countryName = (code) => (org.pays_demande && code ? L(countries.find((c) => c.code === code)?.name) || code : '');

/** « Ville, Pays » à afficher (le pays seulement si l'organisme le demande). */
export const place = (city, country) => [city, countryName(country)].filter(Boolean).join(', ');

/** Liste déroulante des pays, triée dans la langue de la page ; rien si l'organisme ne demande pas le pays. */
export function countryField(selected = '') {
  if (!org.pays_demande) return '';
  const sorted = countries.map((c) => [c.code, L(c.name) || c.code]).sort((a, b) => a[1].localeCompare(b[1], locale()));
  return `<div><label>${t('Pays')} *</label><select name="country" required>
      <option value="">${t('Choisissez un pays')}</option>
      ${sorted.map(([code, name]) => `<option value="${esc(code)}"${code === selected ? ' selected' : ''}>${esc(name)}</option>`).join('')}
    </select></div>`;
}
