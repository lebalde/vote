// Numéros de téléphone : tout numéro valide est accepté, quel que soit le pays.
// L'indicatif choisi (Guinée +224 / Chine +86 / autre) n'est qu'une aide à la saisie :
// un numéro tapé avec son indicatif (« +33 … » ou « 0033 … ») est toujours pris tel quel.
const { HttpError } = require('./http');

// Contrôles précis pour les deux pays principaux (numéro national, sans indicatif)
const COUNTRIES = {
  '+224': {
    name: 'guinéen',
    hint: '9 chiffres, ex. 621 00 00 00',
    normalize: (d) => (/^\d{9}$/.test(d) ? d : null),
  },
  '+86': {
    name: 'chinois',
    hint: 'portable de 11 chiffres commençant par 1, ou fixe avec indicatif de ville, ex. 010 1234 5678',
    normalize: (d) => {
      if (/^1\d{10}$/.test(d)) return d;                                  // portable : 1XX XXXX XXXX
      const fixed = d.replace(/^0/, '');                                   // fixe : 0 + indicatif de ville + numéro
      if (/^10\d{8}$/.test(fixed) || /^[2-9]\d{8,10}$/.test(fixed)) return fixed; // Pékin (10) ou autres villes
      return null;
    },
  },
};

/** Numéro international : + puis 7 à 15 chiffres (norme E.164), avec contrôle précis pour +224 et +86. */
function normalizeInternational(international, label) {
  for (const [code, country] of Object.entries(COUNTRIES)) {
    if (international.startsWith(code)) {
      const local = country.normalize(international.slice(code.length));
      if (!local) throw new HttpError(400, `${label} : numéro ${country.name} invalide (${country.hint}).`);
      return `${code} ${local}`;
    }
  }
  if (!/^\+[1-9]\d{6,14}$/.test(international)) {
    throw new HttpError(400, `${label} : numéro international invalide (ex. +33 6 12 34 56 78).`);
  }
  return international;
}

/**
 * Valide et normalise un numéro. Renvoie ex. « +224 621000000 », « +33612345678 », ou null si vide.
 * `code` : indicatif choisi ('+224', '+86' ou 'other'). `label` sert aux messages d'erreur.
 */
function normalizePhone(code, number, label) {
  if (typeof code !== 'string') code = '';
  const raw = typeof number === 'string' ? number.trim() : '';
  if (!raw) return null;
  if (!/^[+\d\s.\-()]+$/.test(raw)) throw new HttpError(400, `${label} : seuls les chiffres sont acceptés.`);
  const digits = raw.replace(/[\s.\-()]/g, '');

  // Numéro tapé avec son indicatif : on le prend tel quel, quel que soit l'indicatif choisi
  if (digits.startsWith('+')) return normalizeInternational(digits, label);
  if (digits.startsWith('00')) return normalizeInternational(`+${digits.slice(2)}`, label);

  if (code === 'other') {
    throw new HttpError(400, `${label} : ajoutez l'indicatif du pays devant le numéro, ex. +33 6 12 34 56 78.`);
  }
  if (!COUNTRIES[code] && !/^\+\d{1,4}$/.test(code)) throw new HttpError(400, `${label} : indicatif invalide.`);
  return normalizeInternational(`${code}${digits}`, label);
}

/** Indicatifs pour lesquels on sait reconnaître un numéro national (utilisé pour deviner le pays). */
const hasNationalRules = (code) => !!COUNTRIES[code];

module.exports = { normalizePhone, hasNationalRules };
