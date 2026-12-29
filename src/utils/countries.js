// Pays de résidence des membres (organisation.json : « pays_demande ») : codes ISO 3166-1 alpha-2, la norme internationale.
// Aucun nom n'est écrit ici : ils viennent des données de langue de Node (Intl.DisplayNames, CLDR), dans chaque langue de
// l'interface. Le code est enregistré, le nom est affiché : la liste reste la même quelle que soit la langue du membre.
const CODES = Object.freeze(`
  AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
  CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
  GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP
  KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT
  MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW
  SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ
  UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.trim().split(/\s+/));

const namers = new Map();
const namer = (lang, style = 'long') => {
  const id = `${lang}:${style}`;
  if (!namers.has(id)) namers.set(id, new Intl.DisplayNames([lang], { type: 'region', style, fallback: 'none' }));
  return namers.get(id);
};

/** Nom d'un pays dans une langue (« Guinée », « Guinea ») ; le code lui-même si Node n'a pas cette langue. */
const countryName = (code, lang) => namer(lang).of(code) || code;

/**
 * Écriture simplifiée pour comparer : sans majuscule, sans espace ni ponctuation, et sans accent (la forme NFD sépare chaque
 * accent de sa lettre, puis il est retiré avec le reste) : « Côte d’Ivoire » = « cotedivoire ».
 */
const simple = (s) => String(s ?? '').normalize('NFD').toLowerCase().replace(/[^a-z]/g, '');

const lookups = new Map();
/**
 * Table « écriture simplifiée → code » : code, nom complet et nom court (« UK », « Hong Kong ») dans chaque langue.
 * Un code désigne toujours son pays : « RU » est la Russie, même si « R.-U. » est le nom court du Royaume-Uni en français.
 */
function lookup(langs) {
  const id = langs.join(',');
  if (lookups.has(id)) return lookups.get(id);
  const found = new Map();
  const ambiguous = new Set();
  for (const code of CODES) found.set(simple(code), code);
  const add = (text, code) => {
    const k = simple(text);
    if (!k || (k.length === 2 && CODES.includes(k.toUpperCase()))) return; // un code reste à son pays
    if (found.has(k) && found.get(k) !== code) ambiguous.add(k);
    else found.set(k, code);
  };
  for (const code of CODES) {
    for (const lang of langs) for (const style of ['long', 'short']) add(namer(lang, style).of(code), code);
  }
  for (const k of ambiguous) found.delete(k); // un nom porté par deux pays ne désigne aucun des deux
  lookups.set(id, found);
  return found;
}

/** Code d'un pays écrit par un membre : code (« gn ») ou nom dans une des langues de l'interface (« Guinée », « guinea »). Sinon null. */
const parseCountry = (text, langs) => lookup(langs).get(simple(text)) || null;

/** Liste envoyée aux pages : [{ code, name: { fr, en… } }], dans l'ordre des codes (chaque page trie dans sa langue). */
const countryList = (langs) => CODES.map((code) => ({ code, name: Object.fromEntries(langs.map((l) => [l, countryName(code, l)])) }));

module.exports = { CODES, countryName, parseCountry, countryList };
