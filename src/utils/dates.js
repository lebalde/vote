// Dates des documents, e-mails et journal : à l'heure de l'organisme (organisation.json : « fuseau_horaire »)
const { organisation: org } = require('../config/organisation');
const { locale } = require('../i18n');

const timeZone = org.fuseau_horaire;

/** Décalage affiché après l'heure : « UTC+8 », « UTC » (il suit l'heure d'été du jour concerné). */
const offset = (date) => new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'shortOffset' })
  .formatToParts(date).find((p) => p.type === 'timeZoneName').value.replace('GMT', 'UTC');

/** « 14 décembre 2026 à 20:04 (UTC+8) » ; dateStyle « full » ajoute le jour de la semaine. */
const dateTime = (value, lang, dateStyle = 'long') => {
  const date = new Date(value);
  return `${date.toLocaleString(locale(lang), { dateStyle, timeStyle: 'short', timeZone })} (${offset(date)})`;
};
const day = (value, lang) => new Date(value).toLocaleDateString(locale(lang), { dateStyle: 'long', timeZone });
/** Forme courte, identique dans toutes les langues (journal) : « 2026-12-14 20:04 UTC+8 ». */
const compact = (date) => `${date.toLocaleString('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' })} ${offset(date)}`;

module.exports = { dateTime, day, compact };
