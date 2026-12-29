// Création des comptes par le bureau : un par un, ou en masse depuis un fichier Excel rempli par les membres.
// Aucun mot de passe n'est créé : chaque membre reçoit un lien d'activation et choisit lui-même le sien.
const ExcelJS = require('exceljs');
const { transaction } = require('../database/connection');
const users = require('./user.service');
const { HttpError } = require('../utils/http');
const { inspect } = require('./inspect.service');
const { validateMember } = require('../utils/memberData');
const mailer = require('./mail.service');
const { organisation: org } = require('../config/organisation');
const { links } = require('../config');
const { t, o, translate } = require('../i18n');
const { countryName } = require('../utils/countries');

/** Libellés des profils dans une langue (ex. [« Étudiant », « Stagiaire »]). */
const profiles = (lang) => Object.values(org.profils).map((l) => o(l, lang));

/** Profils à préciser (ex. « Autre »), pour les en-têtes et le mode d'emploi. */
const toSpecify = (lang) => org.profils_a_preciser.map((k) => o(org.profils[k], lang)).join(' / ');

/**
 * Statut d'un compte créé par le bureau : validé d'office, ou « en attente » si chaque membre doit d'abord envoyer un
 * document (organisation.json : « document_membre ») ; le bureau le valide après l'avoir vu.
 */
const initialStatus = () => (org.document_membre ? 'pending' : 'approved');

/** Crée un membre pas encore activé (aucun mot de passe : il recevra un lien d'activation). */
function createOne(raw) {
  const data = validateMember(raw);
  if (users.findByEmail(data.email)) throw new HttpError(409, `Un compte existe déjà avec l'adresse ${data.email}.`);
  return { user: users.create({ ...data, status: initialStatus() }) };
}

// ---------- Fichier Excel ----------

/** Colonnes du fichier : clé interne, en-tête affiché (selon la langue), largeur, obligatoire. */
const COLUMN_DEFS = [
  ['full_name', () => 'Nom complet', 28, true],
  ['email', () => 'E-mail', 30, true],
  ['member_type', (lang) => t(lang, 'Profil ({list})', { list: profiles(lang).join(' / ') }), 24, true, true],
  // Seulement si un profil demande une précision (organisation.json) ; l'obligation dépend du profil choisi sur la ligne
  ...(org.profils_a_preciser.length ? [['member_type_detail', (lang) => t(lang, 'Précisez (obligatoire si « {list} »)', { list: toSpecify(lang) }), 26, false, true]] : []),
  ['university', (lang) => o(org.etablissement, lang), 40, true, true],
  ['city', () => 'Ville', 14, false],
  // Seulement si l'organisme demande le pays de résidence (organisation.json)
  ...(org.pays_demande ? [['country', () => 'Pays', 18, false]] : []),
  ['phone', () => 'Téléphone principal', 22, true],
  ['phone2', () => 'Téléphone secondaire', 22, false],
  ['wechat', () => 'Identifiant WeChat', 20, false],
  ['student_id', (lang) => o(org.matricule, lang), 24, false, true],
  // Seulement si l'organisme exige une ancienneté pour être candidat (organisation.json)
  ...(org.anciennete_candidat.mois ? [['member_since', (lang) => o(org.anciennete_candidat.depuis, lang), 24, false, true]] : []),
];
/** [clé, en-tête, largeur, obligatoire] dans une langue. */
const columns = (lang) => COLUMN_DEFS.map(([key, label, width, required, translated]) =>
  [key, translated ? label(lang) : t(lang, label(lang)), width, required]);
const COLUMNS = columns(org.langue_par_defaut);

/** Ramène un en-tête à une forme simple pour reconnaître les colonnes même légèrement modifiées. */
const headerKey = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

function columnOf(header) {
  const h = headerKey(header);
  if (!h) return null;
  for (const lang of org.langues) {
    const found = columns(lang).find(([, label]) => headerKey(label) === h);
    if (found) return found[0];
  }
  // Tolérance : en-têtes raccourcis
  if (h.startsWith('nom') || h.startsWith('fullname') || h === 'name') return 'full_name';
  if (h.startsWith('email') || h.startsWith('mail') || h.startsWith('courriel')) return 'email';
  if (h.startsWith('profil') || h.startsWith('statut') || h.startsWith('status')) return 'member_type';
  if (org.profils_a_preciser.length && (h.startsWith('precis') || h.startsWith('specify'))) return 'member_type_detail';
  if (h.startsWith('etablissement') || h.startsWith('universit') || h.startsWith('institution')) return 'university';
  if (h.startsWith('ville') || h.startsWith('city')) return 'city';
  if (org.pays_demande && (h.startsWith('pays') || h.startsWith('country'))) return 'country';
  if (h.includes('secondaire') || h.includes('secondary') || h.includes('telephone2') || h.includes('phone2')) return 'phone2';
  if (h.startsWith('telephone') || h.startsWith('tel') || h.includes('phone')) return 'phone';
  if (h.startsWith('wechat')) return 'wechat';
  if (h.startsWith('matricule') || h.includes('stagiaire') || h.includes('studentid') || h.includes('trainee')) return 'student_id';
  if (org.anciennete_candidat.mois && (h.includes('arrivee') || h.includes('arrival'))) return 'member_since';
  return null;
}

/**
 * Rend la précision obligatoire dès la saisie : tant qu'elle manque pour un profil à préciser (ex. « Autre »), sa case
 * est rouge et Excel refuse de remplir la suite de la ligne. L'import refait le contrôle (un copier-coller contourne Excel).
 */
function requireDetail(sheet, lang) {
  const T = (key, vars) => t(lang, key, vars);
  const letter = (key) => sheet.getColumn(COLUMN_DEFS.findIndex(([k]) => k === key) + 1).letter;
  const [type, detail] = [letter('member_type'), letter('member_type_detail')];
  const isGeneral = org.profils_a_preciser.map((k) => `TRIM($${type}2)="${o(org.profils[k], lang).replace(/"/g, '""')}"`).join(',');
  const missing = (row) => `AND(OR(${isGeneral}),LEN(TRIM($${detail}2))=0)`.replace(/(\$[A-Z]+)2\b/g, `$1${row}`);
  sheet.addConditionalFormatting({
    ref: `${detail}2:${detail}500`,
    rules: [{ type: 'expression', priority: 1, formulae: [missing(2)], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFF9999' } } } }],
  });
  const first = COLUMN_DEFS.findIndex(([k]) => k === 'member_type_detail') + 2;
  for (let row = 2; row <= 500; row++) {
    for (let col = first; col <= COLUMN_DEFS.length; col++) {
      sheet.getCell(row, col).dataValidation = {
        type: 'custom', allowBlank: false, formulae: [`NOT(${missing(row)})`],
        showErrorMessage: true, errorTitle: T('Précision obligatoire'),
        error: T('Profil « {list} » : remplissez d’abord la case rouge (ex. chercheur, professionnel).', { list: toSpecify(lang) }),
      };
    }
  }
}

/** Modèle vierge à partager aux membres (groupe WeChat, e-mail), dans la langue du bureau. */
async function buildTemplate(lang = org.langue_par_defaut) {
  const T = (key, vars) => t(lang, key, vars);
  const PROFILES = profiles(lang);
  const wb = new ExcelJS.Workbook();
  wb.creator = o(org.sigle, lang);
  const sheet = wb.addWorksheet(T('Membres'), { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns(lang).map(([key, label, width, required]) => ({ key, header: required ? `${label} *` : label, width }));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF009460' } };
  header.alignment = { vertical: 'middle', wrapText: true };
  header.height = 32;
  // Liste déroulante pour le profil, téléphones et matricules en texte (pas de « 1,39E+10 »)
  for (let row = 2; row <= 500; row++) {
    sheet.getCell(row, 3).dataValidation = {
      type: 'list', allowBlank: true, formulae: [`"${PROFILES.join(',')}"`],
      showErrorMessage: true, errorTitle: T('Profil'), error: T('Choisissez : {list}.', { list: PROFILES.join(T(' ou ')) }),
    };
  }
  if (org.profils_a_preciser.length) requireDetail(sheet, lang);
  for (const key of ['phone', 'phone2', 'wechat', 'student_id', 'member_since']) {
    const index = COLUMN_DEFS.findIndex(([k]) => k === key);
    if (index >= 0) sheet.getColumn(index + 1).numFmt = '@';
  }

  const help = wb.addWorksheet(T('Mode d’emploi'));
  help.getColumn(1).width = 110;
  const examples = org.pays_telephone.map((p) => `${p.indicatif} ${p.exemple}`).join(T(' ou ')) || '+33 6 12 34 56 78';
  [
    `${o(org.sigle, lang)} — ${o(org.nom, lang)}`,
    '',
    T("Remplissez une ligne par membre dans l'onglet « Membres ». Les colonnes marquées * sont obligatoires."),
    ...(org.aide_nom ? [`• ${T('Nom complet')} : ${o(org.aide_nom, lang)}.`] : []),
    T('• E-mail : celui que le membre utilisera pour se connecter (une adresse par membre).'),
    T('• Profil : {list} (liste déroulante).', { list: PROFILES.join(T(' ou ')) }),
    ...(org.profils_a_preciser.length ? [T('• Précision : obligatoire si le profil est « {list} » (ex. chercheur, professionnel), sinon laissez vide.', { list: toSpecify(lang) })] : []),
    `• ${o(org.etablissement, lang)}.`,
    org.ville_par_defaut ? T('• Ville : {city} par défaut si la case est vide.', { city: org.ville_par_defaut }) : T('• Ville : obligatoire.'),
    ...(!org.pays_demande ? [] : org.pays_par_defaut
      ? [T('• Pays : {country} par défaut si la case est vide ; sinon son nom ou son code à deux lettres (ex. {code}).', { country: countryName(org.pays_par_defaut, lang), code: org.pays_par_defaut })]
      : [T('• Pays : obligatoire, son nom ou son code à deux lettres (ex. FR).')]),
    T('• Téléphones : de préférence avec l’indicatif, ex. {examples}.', { examples }),
    T('• Téléphone secondaire, WeChat et matricule sont facultatifs.'),
    ...(org.anciennete_candidat.mois ? [T('• {label} : sous la forme AAAA-MM-JJ, ex. 2024-09-01. Facultatif pour voter, indispensable pour être candidat (au moins {n} mois).',
      { label: o(org.anciennete_candidat.depuis, lang), n: org.anciennete_candidat.mois })] : []),
    ...(org.document_membre
      ? [T('• Après l’activation, chaque membre envoie un document officiel depuis « Mon compte » ({list}) : son compte n’est validé qu’ensuite (rien à joindre ici).', { list: o(org.documents_acceptes, lang) })]
      : org.document_candidat ? [T('• Pour être candidat, le membre enverra aussi un document officiel depuis « Mon compte », après l’activation (rien à joindre ici).')] : []),
    '',
    T('Le {instance} importe ensuite ce fichier dans l’application : chaque membre reçoit par e-mail un lien', { instance: o(org.instance, lang) }),
    T('pour activer son compte et choisir lui-même son mot de passe (le bureau ne le connaît jamais).'),
  ].forEach((line, i) => {
    const cell = help.getCell(i + 1, 1);
    cell.value = line;
    if (i === 0) cell.font = { bold: true, size: 14 };
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Lit le fichier rempli, dans un processus séparé : renvoie les lignes non vides avec leur numéro de ligne Excel. */
async function readWorkbook(buffer) {
  const sheets = await inspect('excel', buffer);
  const sheet = org.langues.map((l) => sheets.find((s) => s.name === t(l, 'Membres'))).find(Boolean) || sheets[0];
  if (!sheet) throw new HttpError(400, "Ce fichier n'est pas un fichier Excel .xlsx. Dans Excel : Fichier › Enregistrer sous › Classeur Excel (.xlsx).");

  const mapping = {};
  const header = sheet.rows.find((r) => r.number === 1)?.cells || {};
  for (const [col, text] of Object.entries(header)) {
    const key = columnOf(text.replace(/\*/g, ''));
    if (key && !Object.values(mapping).includes(key)) mapping[col] = key;
  }
  const missing = COLUMNS.filter(([key, , , required]) => required && !Object.values(mapping).includes(key))
    .map(([, label]) => label);
  if (missing.length) throw new HttpError(400, `Colonnes introuvables : ${missing.join(', ')}. Utilisez le modèle fourni.`);

  const rows = [];
  for (const { number, cells } of sheet.rows) {
    if (number === 1) continue;
    const raw = {};
    for (const [col, key] of Object.entries(mapping)) raw[key] = cells[col] || '';
    if (Object.values(raw).some((v) => v)) rows.push({ line: number, raw });
  }
  return rows;
}

/**
 * Importe le fichier. Tout ou rien : s'il y a la moindre erreur, aucun compte n'est créé et chaque
 * erreur est indiquée avec son numéro de ligne. Les adresses déjà inscrites sont ignorées
 * (on peut réimporter un fichier complété). `onCreated(created, skipped)` s'exécute dans la même transaction (journal, liens).
 */
async function importWorkbook(buffer, onCreated = () => {}) {
  const rows = await readWorkbook(buffer);
  if (!rows.length) throw new HttpError(400, 'Aucun membre dans le fichier : remplissez au moins une ligne.');

  const errors = [];
  const skipped = [];
  const toCreate = [];
  const seen = new Map();
  for (const { line, raw } of rows) {
    try {
      const data = validateMember(raw);
      if (seen.has(data.email)) {
        errors.push({ line, message: `E-mail ${data.email} déjà utilisé à la ligne ${seen.get(data.email)}.` });
        continue;
      }
      seen.set(data.email, line);
      if (users.findByEmail(data.email)) skipped.push({ line, email: data.email, full_name: data.full_name });
      else toCreate.push({ line, data });
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      errors.push({ line, message: err.message });
    }
  }
  if (errors.length) return { errors, created: [], skipped };

  // Aucun mot de passe à calculer : chaque membre choisira le sien avec son lien d'activation
  const created = transaction(() => {
    const list = toCreate.map(({ line, data }) => ({ line, user: users.create({ ...data, status: initialStatus() }) }));
    onCreated(list, skipped);
    return list;
  });
  return { errors, created, skipped };
}

/**
 * Fichier « à transmettre » : uniquement les membres dont l'e-mail n'a pas pu partir, avec leur lien d'activation,
 * un message prêt à copier (WeChat, SMS) et un lien WhatsApp. Les liens envoyés par e-mail n'y figurent pas :
 * le bureau ne les voit jamais. items : [{ user, link, mail: { sent, error } }]
 */
async function buildLinksFile(items, lang = org.langue_par_defaut) {
  const T = (key, vars) => t(lang, key, vars);
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(T('Liens d’activation'), { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: T('Nom complet'), key: 'name', width: 26 },
    { header: T('E-mail (identifiant)'), key: 'email', width: 30 },
    { header: T('Pourquoi pas par e-mail ?'), key: 'mail', width: 26 },
    { header: 'WeChat', key: 'wechat', width: 18 },
    { header: T('Téléphones'), key: 'phones', width: 22 },
    { header: T('Message à copier (WeChat, SMS…)'), key: 'message', width: 70 },
    { header: 'WhatsApp', key: 'whatsapp', width: 26 },
  ];
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF009460' } };
  for (const { user, link, mail: m } of items) {
    const message = mailer.welcomeText(user, link);
    const wa = mailer.whatsappUrl(user, message);
    const row = sheet.addRow({
      name: user.full_name, email: user.email, mail: translate(lang, m?.error || 'non envoyé'),
      wechat: user.wechat || '', phones: [user.phone, user.phone2].filter(Boolean).join('\n'),
      message, whatsapp: wa ? { text: T('Ouvrir WhatsApp'), hyperlink: wa } : '',
    });
    row.alignment = { vertical: 'top', wrapText: true };
    if (wa) row.getCell('whatsapp').font = { color: { argb: 'FF0563C1' }, underline: true };
  }
  sheet.addRow([]);
  for (const line of [
    T('Copiez la colonne « Message » dans un message PRIVÉ (WeChat, SMS) ou cliquez sur « Ouvrir WhatsApp ».'),
    T('Chaque lien ne sert qu’une fois et expire au bout de {days} jours. Supprimez ce fichier une fois les liens transmis.', { days: links.activationDays }),
  ]) sheet.addRow([line]).font = { italic: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { createOne, buildTemplate, importWorkbook, buildLinksFile, COLUMNS };
