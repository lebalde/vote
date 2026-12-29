// Journal des actions du bureau : qui a fait quoi, et quand. Jamais de vote ici (secret du vote).
//
// Chaque entrée est enregistrée sous deux formes : un texte lisible (langue par défaut de l'organisme)
// et une forme structurée (texte source + valeurs) qui permet de l'afficher dans la langue de chaque lecteur.
// Un message est soit un texte brut (nom, titre… jamais traduit), soit { k: texte source, v: valeurs },
// soit une liste de messages mis bout à bout. Les valeurs peuvent elles-mêmes être des messages.
const { db, transaction } = require('../database/connection');
const { organisation } = require('../config/organisation');
const { t, translate } = require('../i18n');

/** Message traduisible du journal. */
const msg = (key, vars = {}) => ({ k: key, v: vars });

/** Texte d'un message dans une langue. */
function render(lang, part) {
  if (Array.isArray(part)) return part.map((p) => render(lang, p)).join('');
  if (part && typeof part === 'object' && typeof part.k === 'string') {
    const vars = Object.fromEntries(Object.entries(part.v || {}).map(([n, x]) => [n, render(lang, x)]));
    return t(lang, part.k, vars);
  }
  return part == null ? '' : String(part);
}

/** Inscrit une action. `actor` : l'administrateur connecté (req.user) ; `message` : voir plus haut. */
function log(actor, action, message = '') {
  const text = render(organisation.langue_par_defaut, message).slice(0, 1000);
  const structured = JSON.stringify(message);
  db.prepare('INSERT INTO audit_log (actor_id, actor_name, action, details, details_i18n) VALUES (?, ?, ?, ?, ?)')
    .run(actor?.id ?? null, actor?.full_name || 'Système', action, text, structured.length <= 20000 ? structured : null);
}

/**
 * Exécute une décision du bureau et l'inscrit au journal dans une même transaction : jamais l'une sans l'autre, même si
 * le serveur s'arrête au milieu. `decide` reçoit la fonction `log(action, message)` et renvoie le résultat de la décision.
 * Rien d'irréversible ici (e-mail) : cela se fait après.
 */
const record = (actor, decide) => transaction(() => decide((action, message) => log(actor, action, message)));

/** Texte d'une entrée dans la langue du lecteur (entrées antérieures à la migration 010 : traduction du texte). */
function detailsIn(row, lang) {
  if (row.details_i18n) {
    try { return render(lang, JSON.parse(row.details_i18n)).slice(0, 1000); } catch { /* texte enregistré */ }
  }
  return translate(lang, row.details);
}

/** Entrées les plus récentes d'abord ; `before` : id de la dernière entrée déjà affichée (pagination). */
function list({ limit = 100, before = null, lang = organisation.langue_par_defaut } = {}) {
  const n = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const rows = before
    ? db.prepare('SELECT * FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT ?').all(Number(before), n + 1)
    : db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(n + 1);
  const entries = rows.slice(0, n).map(({ details_i18n: structured, ...row }) => ({
    ...row,
    actor_name: row.actor_id ? row.actor_name : translate(lang, row.actor_name),
    details: detailsIn({ ...row, details_i18n: structured }, lang),
  }));
  return { entries, has_more: rows.length > n };
}

module.exports = { msg, log, record, list, render };
