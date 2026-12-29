// Point d'entrée de l'API : /api/...
// Chaque groupe de routes impose le format JSON (requireJson), sauf les envois de fichiers.
const { Router } = require('express');

const { organisation, publicOrganisation } = require('../config/organisation');
const { countryList } = require('../utils/countries');
const { uploads, links } = require('../config');

const router = Router();

// Identité de l'organisme (nom, couleurs, profils, postes proposés), liste des pays et plafonds du serveur : publics, lus au chargement de
// l'interface, qui n'en garde aucune copie
const limits = {
  maxFileMb: uploads.maxFileSizeMb, maxExcelMb: uploads.maxExcelSizeMb, activationDays: links.activationDays, resetMinutes: links.resetMinutes,
};
// Liste des pays (code et nom dans chaque langue) seulement si les fiches demandent le pays de résidence
const countries = organisation.pays_demande ? countryList(organisation.langues) : [];
router.get('/organisation', (req, res) => res.json({ organisation: publicOrganisation(), limits, countries }));

router.use('/auth', require('./auth.routes'));
router.use('/elections', require('./election.routes'));
router.use('/admin', require('./admin.routes'));

module.exports = router;
