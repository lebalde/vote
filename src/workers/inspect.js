// Contrôle d'un fichier envoyé, dans un processus séparé (lancé par services/inspect.service.js).
// Un fichier piégé qui ferait planter ou tourner sans fin une bibliothèque n'arrête que ce processus, jamais le site.
// Ce processus ne reçoit aucun secret (ni base, ni mots de passe, ni clé) et n'a pas le droit d'écrire sur le disque.
const zlib = require('node:zlib');

/** Refus attendu : `code` est traduit en message par inspect.service.js. */
class Refusal extends Error { constructor(code) { super(code); this.code = code; } }
const refuse = (code) => { throw new Refusal(code); };

/** Charge une bibliothèque. Son absence est une panne du serveur, pas un défaut du fichier envoyé. */
async function library(load) {
  try { return await load(); } catch (err) {
    const failure = new Refusal('unavailable');
    failure.detail = err.message;
    throw failure;
  }
}

// ---------- Excel ----------

// `unzipped` : le double du plus gros fichier accepté. Les photos collées dans un classeur ne se compressent pas, le texte si.
const EXCEL = { entries: 500, unzipped: 30 * 1024 * 1024, rows: 5000, columns: 100, cell: 5000 };

/**
 * Un .xlsx est une archive zip. Quelques Mo peuvent s'y décompresser en plusieurs Go (« bombe zip »), et les tailles
 * annoncées peuvent mentir : chaque partie est donc réellement décompressée ici, avec un plafond commun, avant la lecture.
 * Toute archive inhabituelle (commentaire, zip64, parties cachées ou superposées) est refusée : la bibliothèque qui la lira
 * ensuite doit y voir exactement les mêmes parties que ce contrôle.
 */
function checkZip(buffer) {
  const end = buffer.length - 22;
  if (end < 0 || buffer.readUInt32LE(end) !== 0x06054b50) refuse('unreadable');
  const count = buffer.readUInt16LE(end + 10);
  const start = buffer.readUInt32LE(end + 16);
  if (buffer.readUInt32LE(end + 4) !== 0 || buffer.readUInt16LE(end + 8) !== count || buffer.readUInt16LE(end + 20) !== 0
    || start + buffer.readUInt32LE(end + 12) !== end) refuse('unreadable');
  if (count > EXCEL.entries) refuse('too_big');
  let at = start;
  let compressedTotal = 0;
  let left = EXCEL.unzipped;
  for (let n = 0; n < count; n++) {
    if (at + 46 > end || buffer.readUInt32LE(at) !== 0x02014b50) refuse('unreadable');
    const method = buffer.readUInt16LE(at + 10);
    const size = buffer.readUInt32LE(at + 20);
    const local = buffer.readUInt32LE(at + 42);
    if ([size, local, buffer.readUInt32LE(at + 24)].includes(0xffffffff)) refuse('unreadable'); // zip64
    compressedTotal += size;
    if (local + 30 > start || buffer.readUInt32LE(local) !== 0x04034b50 || compressedTotal > buffer.length) refuse('unreadable');
    const from = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    if (from + size > start) refuse('unreadable');
    if (method === 0) left -= size;
    else if (method === 8) {
      try { left -= zlib.inflateRawSync(buffer.subarray(from, from + size), { maxOutputLength: Math.max(left, 1) }).length; }
      catch (err) { refuse(err.code === 'ERR_BUFFER_TOO_LARGE' ? 'too_big' : 'unreadable'); }
    } else refuse('unreadable');
    if (left < 0) refuse('too_big');
    at += 46 + buffer.readUInt16LE(at + 28) + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  if (at !== end) refuse('unreadable');
}

/** Texte d'une cellule Excel, quel que soit son type (lien, texte enrichi, formule, nombre). */
function cellText(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    if (value.text != null) return cellText(value.text);               // lien hypertexte (e-mail)
    if (value.richText) return value.richText.map((r) => r.text).join('');
    if (value.result != null) return cellText(value.result);           // formule
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
    return '';
  }
  return String(value).trim();
}

/** Feuilles du classeur, en texte simple : [{ name, rows: [{ number, cells: { 1: '…' } }] }]. */
async function excel(buffer) {
  checkZip(buffer);
  const ExcelJS = await library(() => require('exceljs'));
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer, { ignoreNodes: ['dataValidations', 'conditionalFormatting'] }); // inutiles à la lecture
  } catch { refuse('unreadable'); }
  return workbook.worksheets.map((sheet) => {
    const rows = [];
    sheet.eachRow((row, number) => {
      const cells = {};
      row.eachCell((cell, column) => {
        if (column > EXCEL.columns) return;
        const text = cellText(cell.value).slice(0, EXCEL.cell);
        if (text) cells[column] = text;
      });
      if (!Object.keys(cells).length) return;
      if (rows.length > EXCEL.rows) refuse('too_many_rows');
      rows.push({ number, cells });
    });
    return { name: sheet.name, rows };
  });
}

// ---------- Documents ----------

const IMAGE_PIXELS = 50e6; // 50 mégapixels : au-delà de toute photo de document
const PDF_PAGES = 100;

/**
 * Image entièrement décodée puis réécrite : seuls les points de l'image sont gardés. Disparaissent les données ajoutées
 * après l'image et les informations cachées (position GPS, appareil).
 */
async function image(buffer, format) {
  const sharp = await library(() => require('sharp'));
  sharp.concurrency(1);
  try {
    const picture = sharp(buffer, { limitInputPixels: IMAGE_PIXELS, failOn: 'error', pages: 1 });
    if ((await picture.metadata()).format !== format) refuse('broken');
    const upright = picture.rotate(); // applique l'orientation de la photo avant d'effacer l'information
    return await (format === 'png' ? upright.png() : upright.jpeg({ quality: 90 })).toBuffer();
  } catch (err) {
    if (err instanceof Refusal) throw err;
    return refuse(/pixel limit/i.test(err.message) ? 'too_big' : 'broken');
  }
}

/** Ce qu'un justificatif n'a aucune raison de contenir : script, programme à lancer, envoi ou lecture de données, animation. */
const ACTIVE = /\/(?:JavaScript|Launch|SubmitForm|ImportData|RichMedia)(?![A-Za-z0-9])/;
/** Chaque lettre d'un nom peut aussi s'écrire « #xx » (« /J#61vaScript »). */
const plain = (text) => text.replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

/**
 * Le lecteur de PDF ne signale pas l'action d'un lien, du sommaire, ou enchaînée à une autre : le fichier est donc aussi parcouru
 * en entier, avec ses blocs d'objets compressés (pas ceux du texte des pages, qui a le droit de parler de JavaScript).
 * Un PDF chiffré, qui s'ouvre sans mot de passe, n'est contrôlé que par le lecteur : ses blocs sont illisibles ici.
 */
function hasAction(buffer, encrypted) {
  const text = buffer.toString('latin1');
  if (ACTIVE.test(plain(text))) return true;
  let previous = 0;
  let objects = false; // un bloc d'objets est annoncé, et pas encore lu
  for (const { index, 0: keyword } of text.matchAll(/(?<!end)stream[^\r\n]{0,99}(?:\r\n?|\n)/g)) {
    const header = plain(text.slice(previous, index));
    previous = index;
    objects ||= /\/(?:ObjStm|First)(?![A-Za-z0-9])/.test(header);
    if (!objects) continue;
    try {
      const content = zlib.inflateSync(buffer.subarray(index + keyword.length), { maxOutputLength: EXCEL.unzipped });
      if (ACTIVE.test(plain(content.toString('latin1')))) return true;
      objects = false;
    } catch (err) {
      const isBlock = /\/ObjStm(?![A-Za-z0-9])/.test(header);
      if (isBlock && err.code === 'ERR_BUFFER_TOO_LARGE') refuse('too_big');
      // Bloc d'objets compressé autrement que par tous les logiciels : illisible ici, donc refusé
      if (isBlock && header.includes('/Filter') && !encrypted) return true;
    }
  }
  return false;
}

/** PDF lu en entier, page par page. Refusés : fichier abîmé, mot de passe, script ou autre action, fichier joint. */
async function pdf(buffer) {
  const { getDocument, VerbosityLevel } = await library(() => import('pdfjs-dist/legacy/build/pdf.mjs'));
  let document;
  try {
    document = await getDocument({ data: new Uint8Array(buffer), stopAtErrors: true, isEvalSupported: false, useWorkerFetch: false,
      disableFontFace: true, useSystemFonts: false, maxImageSize: IMAGE_PIXELS, verbosity: VerbosityLevel.ERRORS }).promise;
  } catch (err) { refuse(err.name === 'PasswordException' ? 'locked' : 'broken'); }
  if (document.numPages > PDF_PAGES) refuse('too_big');
  const { info } = await document.getMetadata();
  if (hasAction(buffer, !!info.EncryptFilterName) || info.IsXFAPresent
    || await document.hasJSActions() || (await document.getJSActions()) || (await document.getAttachments())) refuse('active');
  try {
    for (let n = 1; n <= document.numPages; n++) {
      const page = await document.getPage(n);
      if (await page.getJSActions()) refuse('active');
      for (const note of await page.getAnnotations()) if (note.actions || note.attachment || note.file) refuse('active');
      await page.getOperatorList();
      page.cleanup();
    }
  } catch (err) {
    if (err instanceof Refusal) throw err;
    refuse('broken');
  }
  return null;
}

const KINDS = { excel, pdf, png: (b) => image(b, 'png'), jpg: (b) => image(b, 'jpeg') };

process.once('message', async ({ kind, buffer }) => {
  let reply;
  try { reply = { result: await KINDS[kind](Buffer.from(buffer)) }; }
  catch (err) { reply = { code: err instanceof Refusal ? err.code : 'broken', detail: err instanceof Refusal ? err.detail : String(err.message) }; }
  process.send(reply, () => process.exit(0));
});
