const { Router } = require('express');
const ctrl = require('../controllers/election.controller');
const { requireAuth, requireApproved } = require('../middlewares/auth');
const { requireJson } = require('../middlewares/security');

const router = Router();

router.use(requireAuth, requireApproved, requireJson);
router.get('/', ctrl.list);
router.get('/:id', ctrl.detail);
router.get('/:id/proces-verbal.pdf', ctrl.minutes);
router.post('/:id/candidacy', ctrl.apply);      // déposer sa candidature
router.delete('/:id/candidacy', ctrl.withdraw); // retirer sa candidature
router.post('/:id/vote', ctrl.vote);

module.exports = router;
