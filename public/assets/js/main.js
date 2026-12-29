// Point d'entrée de l'interface : routeur (navigation par #/...)
import { api, syncUserLang } from './api.js';
import { session, org, limits, countries } from './state.js';
import { t, L, initLang } from './i18n.js';
import { esc } from './utils.js';
import { renderNav } from './components/nav.js';
import { renderLogin, renderForgotPassword, renderLinkPage, renderRegister } from './views/auth.view.js';
import { renderElections } from './views/elections.view.js';
import { renderElection } from './views/election.view.js';
import { renderAdmin } from './views/admin.view.js';
import { renderAccount } from './views/account.view.js';

const root = document.getElementById('app');
const PUBLIC_ROUTES = ['#/connexion', '#/mot-de-passe-oublie', '#/inscription'];

export async function router() {
  const route = location.hash || '#/';
  // Lien reçu par e-mail : accessible connecté ou non (le jeton reste dans le fragment, jamais envoyé au serveur dans l'URL)
  const link = route.match(/^#\/lien\/([A-Za-z0-9_-]{20,100})$/);
  if (!link && !session.user && !PUBLIC_ROUTES.includes(route)) { location.hash = '#/connexion'; return; }
  if (session.user && PUBLIC_ROUTES.includes(route)) { location.hash = '#/'; return; }

  try {
    if (link) { applyStaticTexts(); renderNav(); return await renderLinkPage(root, link[1]); }
    if (session.user) session.user = (await api('GET', '/api/auth/me')).user; // statut toujours à jour
    if (!session.user && !PUBLIC_ROUTES.includes(route)) { location.hash = '#/connexion'; return; }
    // Mot de passe provisoire (compte créé par le bureau) : il faut d'abord le remplacer
    if (session.user?.must_change_password && route !== '#/compte') { location.hash = '#/compte'; return; }
    // Compte pas encore validé, ou refusé : seulement « Mon compte » (le serveur refuse aussi les scrutins)
    if (session.user && session.user.status !== 'approved' && route !== '#/compte') { location.hash = '#/compte'; return; }
    applyStaticTexts();
    renderNav();

    if (route === '#/connexion') return renderLogin(root);
    if (route === '#/mot-de-passe-oublie') return renderForgotPassword(root);
    if (route === '#/inscription') return renderRegister(root);
    if (route === '#/compte') return renderAccount(root);
    if (route === '#/admin' && session.user.role === 'admin') return await renderAdmin(root);
    const match = route.match(/^#\/election\/(\d+)$/);
    if (match) return await renderElection(root, match[1]);
    return await renderElections(root);
  } catch (err) {
    if (err.status === 401) { session.user = null; location.hash = '#/connexion'; return; }
    root.innerHTML = `<div class="alert err">${esc(err.message)}</div>
      <p><button class="btn small" id="retry">${t('Réessayer')}</button> <a href="#/">${t('← Retour')}</a></p>`;
    root.querySelector('#retry').onclick = () => router();
  }
}

/** Identité de l'organisme : couleurs (une fois), puis textes de l'en-tête (à chaque changement de langue). */
function applyBranding() {
  const css = document.documentElement.style;
  css.setProperty('--green', org.couleurs.principale);
  const bar = document.querySelector('.flag-bar');
  bar.innerHTML = org.couleurs.bandeau.map((c) => `<span style="background:${c}"></span>`).join('');
  if (org.logo) {
    const src = `/assets/img/${encodeURIComponent(org.logo)}`;
    const logo = document.querySelector('.brand-logo');
    logo.src = src;
    logo.hidden = false;
    document.head.append(Object.assign(document.createElement('link'), { rel: 'icon', href: src }));
  }
}

function applyStaticTexts() {
  document.title = t('{sigle} — Vote en ligne', { sigle: L(org.sigle) });
  document.querySelector('.brand strong').textContent = L(org.sigle);
  // Nom officiel : toujours dans la langue de l'organisme (comme sur son logo), quelle que soit la langue du site
  const name = document.querySelector('.brand small');
  name.textContent = org.nom?.[org.langue_par_defaut] || L(org.nom);
  name.lang = org.langue_par_defaut;
  document.querySelector('.footer').textContent = t('Vote électronique à bulletin secret');
}

// Sur un appareil partagé, ne pas restaurer un bulletin ou une fiche depuis l'historique.
window.addEventListener('pagehide', () => {
  root.replaceChildren();
  document.getElementById('nav').replaceChildren();
});
window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
window.addEventListener('hashchange', router);
window.addEventListener('langchange', router); // menu de langue : on réaffiche la page
api('GET', '/api/organisation')
  // Copie clé par clé, sans « __proto__ » (le prototype de l'objet ne doit jamais venir du fichier)
  .then((d) => {
    for (const [k, v] of Object.entries(d.organisation || {})) if (k !== '__proto__') org[k] = v;
    for (const k of Object.keys(limits)) if (Number.isFinite(d.limits?.[k])) limits[k] = d.limits[k];
    if (Array.isArray(d.countries)) countries.push(...d.countries.filter((c) => typeof c?.code === 'string' && c.name && typeof c.name === 'object'));
    applyBranding();
  })
  .catch(() => {})
  .then(() => initLang(org.langues, org.langue_par_defaut))
  .then(() => api('GET', '/api/auth/me'))
  .then(async (d) => { session.user = d.user; await syncUserLang(d.user); })
  .catch(() => {})
  .finally(router);
