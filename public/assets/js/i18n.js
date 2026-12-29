// Langue de l'interface. Chaque membre choisit la sienne (menu en haut de page) : elle est gardée sur
// l'appareil et enregistrée sur son compte (e-mails et documents dans cette langue).
// Le français est la langue source : t('Texte français') renvoie sa traduction, ou le texte tel quel.
import en from './locales/en.js';

export const LANGUAGES = { fr: 'Français', en: 'English' };
const DICTS = { en };
const LOCALES = { fr: 'fr-FR', en: 'en-GB' };

let current = 'fr';
let available = ['fr', 'en'];

export const lang = () => current;
export const languages = () => available;
export const locale = () => LOCALES[current] || current;

/** Première langue : choix enregistré sur l'appareil, sinon celle du navigateur, sinon celle de l'organisme. */
export function initLang(allowed, fallback) {
  available = allowed?.length ? allowed.filter((l) => l in LANGUAGES) : available;
  const saved = localStorage.getItem('lang');
  const browser = (navigator.languages || [navigator.language]).map((l) => String(l).slice(0, 2)).find((l) => available.includes(l));
  applyLang(available.includes(saved) ? saved : browser || fallback || available[0]);
}

export function applyLang(l, remember = false) {
  if (!available.includes(l)) return false;
  current = l;
  document.documentElement.lang = l;
  if (remember) localStorage.setItem('lang', l);
  return true;
}

/** Traduction, avec variables : t('Bonjour {name}', { name }). Les valeurs ne sont PAS échappées. */
export function t(text, vars) {
  const s = (current !== 'fr' && DICTS[current]?.[text]) || text;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : s;
}

/** Texte de organisation.json, écrit dans une langue (« Bureau ») ou plusieurs ({ fr: …, en: … }). */
export const L = (value) => (value && typeof value === 'object' && !Array.isArray(value)
  ? value[current] ?? value.fr ?? Object.values(value)[0] ?? ''
  : value ?? '');
