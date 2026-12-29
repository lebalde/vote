// Barre de navigation (en-tête), avec le choix de la langue
import { api } from '../api.js';
import { session } from '../state.js';
import { t, lang, languages, applyLang, LANGUAGES } from '../i18n.js';
import { esc } from '../utils.js';

/** Menu de langue (masqué si l'organisme n'en propose qu'une). */
function languageMenu() {
  if (languages().length < 2) return '';
  return `<select id="lang-select" class="lang-select" aria-label="Langue / Language">
    ${languages().map((l) => `<option value="${l}"${l === lang() ? ' selected' : ''}>${LANGUAGES[l]}</option>`).join('')}
  </select>`;
}

export function renderNav() {
  const nav = document.getElementById('nav');
  const route = location.hash || '#/';
  const link = (href, label) => `<a href="${href}" class="${route === href ? 'active' : ''}">${label}</a>`;
  const me = session.user;

  nav.innerHTML = me
    ? `<span class="who">${esc(me.full_name)}</span>`
      + (me.status === 'approved' ? link('#/', t('Scrutins')) : '')
      + (me.role === 'admin' ? link('#/admin', t('Administration')) : '')
      + link('#/compte', t('Mon compte'))
      + `<a href="#" id="logout">${t('Déconnexion')}</a>` + languageMenu()
    : link('#/connexion', t('Connexion')) + languageMenu();

  const select = document.getElementById('lang-select');
  if (select) select.onchange = async () => {
    applyLang(select.value, true);
    if (session.user) await api('POST', '/api/auth/language', { lang: select.value }).catch(() => {});
    window.dispatchEvent(new Event('langchange'));
  };

  const logout = document.getElementById('logout');
  if (logout) logout.onclick = async (e) => {
    e.preventDefault();
    await api('POST', '/api/auth/logout');
    session.user = null;
    document.getElementById('app').replaceChildren();
    nav.replaceChildren();
    location.hash = '#/connexion';
  };
}
