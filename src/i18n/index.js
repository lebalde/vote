// Traductions côté serveur : messages d'erreur, e-mails, procès-verbal PDF, fichiers Excel, journal.
// Le français est la langue source (comme gettext) : le texte français sert de clé et le dictionnaire
// de chaque langue (ex. en.js) donne sa traduction. Une variable s'écrit {nom} dans la clé et la traduction.
const { LANGUAGES, SOURCE_LANG } = require('./languages');
const { organisation: org, localize } = require('../config/organisation');

const DICTS = { en: require('./en') };

const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));

/** Texte dans la langue demandée (français si la traduction manque). */
function t(lang, key, vars) {
  const translated = lang !== SOURCE_LANG ? DICTS[lang]?.[key] : null;
  return fill(translated || key, vars);
}

// Clés à variables, transformées en expressions régulières pour traduire des textes déjà composés
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PATTERNS = Object.fromEntries(Object.entries(DICTS).map(([lang, dict]) => [lang,
  Object.keys(dict).filter((k) => /\{\w+\}/.test(k)).map((key) => {
    const names = [];
    const source = key.split(/(\{\w+\})/).map((part) => {
      const m = part.match(/^\{(\w+)\}$/);
      if (!m) return escapeRe(part);
      names.push(m[1]);
      return '([\\s\\S]+?)';
    }).join('');
    return { re: new RegExp(`^${source}$`), names, target: dict[key], weight: key.replace(/\{\w+\}/g, '').length };
  }).sort((a, b) => b.weight - a.weight)]));

// Textes de organisation.json écrits en plusieurs langues : { "fr": "Bureau", "en": "Board" }
const ORG_TEXTS = {};
(function collect(value) {
  if (Array.isArray(value)) return value.forEach(collect);
  if (!value || typeof value !== 'object') return;
  const keys = Object.keys(value);
  if (keys.length && keys.every((k) => k in LANGUAGES) && typeof value[SOURCE_LANG] === 'string') {
    for (const k of keys) (ORG_TEXTS[k] ||= new Map()).set(value[SOURCE_LANG], value[k]);
    return;
  }
  Object.values(value).forEach(collect);
})(org);

/**
 * Traduit un texte français déjà composé (message d'erreur levé par un service), y compris ses parties
 * variables quand elles sont connues (ex. libellé d'un champ). Texte inconnu : renvoyé tel quel.
 */
function translate(lang, text) {
  if (!text || typeof text !== 'string' || lang === SOURCE_LANG || !DICTS[lang]) return text;
  const direct = DICTS[lang][text] || ORG_TEXTS[lang]?.get(text);
  if (direct) return direct;
  for (const p of PATTERNS[lang]) {
    const m = text.match(p.re);
    if (m) return fill(p.target, Object.fromEntries(p.names.map((n, i) => [n, translate(lang, m[i + 1])])));
  }
  return text;
}

/** Langue d'une requête : ?lang=, en-tête X-Lang (interface), choix enregistré du membre, navigateur, défaut. */
function requestLang(req) {
  const ok = (l) => (org.langues.includes(l) ? l : null);
  return ok(req.query?.lang) || ok(req.get('x-lang')) || ok(req.user?.lang)
    || req.acceptsLanguages(...org.langues) || org.langue_par_defaut;
}

/** Langues d'un destinataire : la sienne si on la connaît, sinon toutes celles de l'organisme (défaut en premier). */
const langsFor = (user) => (user?.lang && org.langues.includes(user.lang) ? [user.lang] : org.langues);

const LOCALES = { fr: 'fr-FR', en: 'en-GB' };
const locale = (lang) => LOCALES[lang] || lang;

/** Texte de organisation.json dans une langue. */
const o = (value, lang) => localize(value, lang);

module.exports = { t, translate, requestLang, langsFor, locale, o, DICTS };
