const { Router } = require('express');
const ctrl = require('../controllers/admin.controller');
const { requireAdmin } = require('../middlewares/auth');
const { requireJson } = require('../middlewares/security');
const { uploadExcel } = require('../middlewares/upload');

const router = Router();

router.use(requireAdmin);

// Création des comptes : modèle Excel, import du fichier rempli (multipart), ou un par un
router.get('/members/template', ctrl.downloadTemplate);
router.post('/members/import', uploadExcel, ctrl.importMembers);

router.use(requireJson);
router.post('/members', ctrl.createMember);

// Membres
router.get('/users', ctrl.listUsers);
router.get('/users/:id/proof', ctrl.downloadProof);
router.delete('/users/:id/proof', ctrl.deleteProof);
router.post('/users/:id/proof-request', ctrl.requestProof);       // en cas de doute : demander un justificatif
router.delete('/users/:id/proof-request', ctrl.cancelProofRequest);
router.post('/users/:id', ctrl.updateMember);
router.post('/users/:id/status', ctrl.setUserStatus);
router.delete('/users/:id/registration', ctrl.deleteRegistration); // inscription en ligne jamais confirmée
router.post('/users/:id/activation-link', ctrl.resendActivation); // nouveau lien d'activation (compte pas encore activé)

// Double validation : clôture anticipée, changement d'adresse e-mail d'un votant
router.get('/approvals', ctrl.listApprovals);
router.post('/approvals/:id/confirm', ctrl.confirmApproval); // par un autre administrateur
router.delete('/approvals/:id', ctrl.dismissApproval);       // refus, ou annulation par son auteur

// Journal des actions du bureau (lecture seule)
router.get('/audit', ctrl.auditLog);

// Scrutins
router.post('/elections', ctrl.createElection);
router.post('/elections/:id/close', ctrl.closeElection);
router.post('/elections/:id/reminder', ctrl.sendReminder);
router.post('/elections/:id/runoff', ctrl.createRunoff);
router.delete('/elections/:id', ctrl.deleteElection);

// Candidatures
router.post('/elections/:id/candidates', ctrl.addCandidate);
router.post('/candidates/:id/status', ctrl.reviewCandidacy);

module.exports = router;
