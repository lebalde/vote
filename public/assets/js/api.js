// Client de l'API du serveur. La langue de l'interface accompagne chaque requête (messages d'erreur traduits).
import { t, lang, applyLang } from './i18n.js';

/**
 * Réponse du site, ou erreur avec un message à afficher. Erreur sans `status` : l'application n'a pas répondu (réseau coupé,
 * téléphone verrouillé, serveur arrêté…), et l'on ne sait pas si la demande est arrivée.
 */
async function request(url, options) {
  let res;
  let data;
  try {
    res = await fetch(url, { credentials: 'same-origin', ...options });
    data = await res.json();
  } catch { /* aucune réponse, réponse coupée en route, ou page d'erreur du proxy à la place de la réponse */ }
  if (data && res.ok) return data;
  const err = new Error(data?.error || t('Le site ne répond pas. Vérifiez votre connexion à Internet, puis réessayez.'));
  if (data) Object.assign(err, { status: res.status, data }); // data : détails éventuels (erreurs ligne par ligne de l'import Excel…)
  throw err;
}

/** Requête JSON classique. */
export const api = (method, url, body, expectedAccount) => request(url, {
  method,
  headers: { 'Content-Type': 'application/json', 'X-Lang': lang(),
    ...(expectedAccount != null && { 'X-Expected-Account': String(expectedAccount) }) },
  body: body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}',
});

/** Envoi d'un formulaire contenant un fichier (multipart/form-data). */
export const upload = (url, formData) => request(url, { method: 'POST', headers: { 'X-Lang': lang() }, body: formData });

/**
 * Le membre retrouve sa langue sur tous ses appareils ; une langue jamais choisie est enregistrée
 * (e-mails et documents dans la bonne langue).
 */
export async function syncUserLang(user) {
  if (!user) return;
  if (user.lang && user.lang !== lang()) applyLang(user.lang, true);
  else if (!user.lang) await api('POST', '/api/auth/language', { lang: lang() }).catch(() => {});
}

/** Lien vers un document produit par le serveur (PDF, Excel), dans la langue de l'interface. */
export const withLang = (url) => `${url}${url.includes('?') ? '&' : '?'}lang=${lang()}`;
