// Réception d'un fichier envoyé par formulaire (multipart/form-data), gardé en mémoire le temps de le vérifier
const multer = require('multer');
const { uploads } = require('../config');
const { HttpError } = require('../utils/http');

const parser = (maxMb) => multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxMb * 1024 * 1024, files: 1, fields: 20 },
});
const proof = parser(uploads.maxFileSizeMb).single('proof');
const excel = parser(uploads.maxExcelSizeMb).single('file');

/** Accepte un seul fichier, dans le champ `proof`, et traduit les erreurs en messages clairs. */
function uploadProof(req, res, next) {
  proof(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return next(new HttpError(400, `Le fichier dépasse ${uploads.maxFileSizeMb} Mo.`));
    }
    next(new HttpError(400, "Envoi du fichier impossible. Vérifiez qu'il s'agit d'un seul document."));
  });
}

/** Fichier Excel des membres (champ `file`) : un .xlsx est une archive zip, qui commence par « PK ». */
function uploadExcel(req, res, next) {
  excel(req, res, (err) => {
    if (err) {
      return next(new HttpError(400, err.code === 'LIMIT_FILE_SIZE'
        ? `Le fichier dépasse ${uploads.maxExcelSizeMb} Mo.` : "Envoi du fichier impossible."));
    }
    if (!req.file) return next(new HttpError(400, 'Choisissez le fichier Excel (.xlsx) à importer.'));
    if (req.file.buffer.subarray(0, 2).toString() !== 'PK') {
      return next(new HttpError(400, 'Ce fichier n\'est pas un fichier Excel .xlsx. Dans Excel : Fichier › Enregistrer sous › Classeur Excel (.xlsx).'));
    }
    next();
  });
}

module.exports = { uploadProof, uploadExcel };
