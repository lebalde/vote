// Fonctions utilitaires de l'interface
import { t, locale, L } from './i18n.js';
import { org, limits } from './state.js';

/** Échappe le texte avant de l'insérer dans le HTML (protection XSS). */
export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Heure locale de l'appareil, avec son fuseau (« UTC+8 »…) : les e-mails et le procès-verbal donnent celle de l'organisme
export const formatDate = (iso) => new Date(iso).toLocaleString(locale(), {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});

/** Valeur pour un champ <input type="datetime-local"> à partir d'une date. */
export const toLocalInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/**
 * Fait `send`. Si l'attente est coupée en route (navigateur ou réseau qui n'attend pas plus d'une minute, membre passé un instant
 * dans une autre application), redemande sans rien afficher, pendant 5 minutes au plus. Une coupure en moins de 5 secondes est
 * une vraie panne de réseau. Dans l'erreur, `resent` : un envoi précédent est peut-être arrivé.
 */
async function insist(send) {
  const start = Date.now();
  for (let sent = start; ; sent = Date.now()) {
    try {
      return await send();
    } catch (err) {
      const now = Date.now();
      if (err.status || now - sent < 5000 || now - start > 5 * 60_000) throw Object.assign(err, { resent: sent > start });
    }
  }
}

/**
 * Envoi d'un formulaire important, dont la réponse peut tarder quand beaucoup de membres arrivent ensemble : bouton bloqué avec
 * un texte d'attente, et écran gardé allumé (un téléphone qui se verrouille coupe la connexion). Renvoie la réponse, ou null
 * après avoir affiché l'erreur au-dessus du bouton, où elle reste. `lost` : message si le site n'a pas répondu alors que
 * l'envoi est peut-être arrivé.
 */
export async function waiting(form, text, action, lost) {
  const button = form.querySelector('button:not([type="button"])');
  const label = button.textContent;
  form.querySelector('.form-error')?.remove();
  button.disabled = true;
  button.textContent = text;
  const awake = navigator.wakeLock?.request('screen').catch(() => null); // absent ou refusé : sans conséquence
  try {
    return await insist(action);
  } catch (err) {
    button.disabled = false;
    button.textContent = label;
    const box = Object.assign(document.createElement('div'), { className: 'alert err form-error', textContent: lost && (err.resent || !err.status) ? lost : err.message });
    box.setAttribute('role', 'alert');
    button.before(box);
    return null;
  } finally {
    awake?.then((lock) => lock?.release());
  }
}

/** Le nouveau mot de passe a pu être enregistré même si la réponse s'est perdue. */
export const passwordLost = () => t('Le site n’a pas répondu : votre nouveau mot de passe est peut-être déjà enregistré. Essayez de vous connecter avec ; s’il ne marche pas, recommencez.');

export const formData = (form) => Object.fromEntries(new FormData(form).entries());

// Libellés traduits au moment de l'affichage (la langue peut changer pendant la visite)
export const electionPhase = (phase) => ({
  candidacy: t('Candidatures ouvertes'), upcoming: t('Vote à venir'), open: t('Vote en cours'), closed: t('Terminé'),
}[phase]);
export const candidacyStatus = (s) => ({ pending: t('En cours d\'examen'), approved: t('Acceptée'), rejected: t('Refusée') }[s]);
export const userStatus = (s) => ({ pending: t('En attente'), approved: t('Validé'), rejected: t('Refusé') }[s]);
/** Profil du membre (libellé de organisation.json, dans la langue courante), avec sa précision : « Autre (chercheur) ». */
export const memberType = (u) => (L(org.profils[u.member_type]) || '') + (u.member_type_detail ? ` (${u.member_type_detail})` : '');

let toastTimer;
export function toast(message, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = 'toast' + (isError ? ' err' : '');
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3500);
}

export const ACCEPTED_FILES = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

/** Vérifie côté navigateur la taille du fichier choisi (plafond du serveur ; le serveur vérifie aussi la taille et le format). */
export function checkFile(input, maxMb = limits.maxFileMb) {
  const file = input.files[0];
  if (file && maxMb && file.size > maxMb * 1024 * 1024) {
    toast(t('Le fichier dépasse {n} Mo.', { n: maxMb }), true);
    return false;
  }
  return true;
}

/** Plus grand côté d'une photo réduite : un document reste lisible, et le fichier pèse le plus souvent moins de 1 Mo. */
const PHOTO_SIDE = 2400;

/**
 * Photo trop lourde (prise avec un téléphone récent) : réduite dans le navigateur, en JPEG, avant l'envoi. Le serveur la contrôle
 * ensuite comme tout autre document. Rien ne change pour un PDF, ni dans un navigateur trop ancien : checkFile signale alors la taille.
 */
async function shrinkPhoto(input, maxMb) {
  const file = input.files[0];
  if (!file || !maxMb || file.size <= maxMb * 1024 * 1024 || !/^image\/(jpeg|png)$/.test(file.type)) return;
  if (typeof createImageBitmap !== 'function' || typeof DataTransfer !== 'function') return;
  try {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); // photo remise à l'endroit
    } catch {
      bitmap = await createImageBitmap(file); // navigateur qui ne connaît pas cette option
    }
    const scale = Math.min(1, PHOTO_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff'; // fond blanc sous les parties transparentes d'un PNG
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.size > maxMb * 1024 * 1024) return;
    const files = new DataTransfer();
    files.items.add(new File([blob], `${file.name.replace(/\.[^.]*$/, '') || 'photo'}.jpg`, { type: 'image/jpeg' }));
    input.files = files.files;
  } catch {
    // image illisible dans ce navigateur : checkFile signale la taille
  }
}

/** Document prêt à partir : photo trop lourde réduite, puis taille vérifiée. Faux, avec un message, s'il reste trop gros. */
export async function documentReady(input, maxMb = limits.maxFileMb) {
  await shrinkPhoto(input, maxMb);
  return checkFile(input, maxMb);
}
