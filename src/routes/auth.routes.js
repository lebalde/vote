const { Router } = require('express');
const ctrl = require('../controllers/auth.controller');
const { requireAuth } = require('../middlewares/auth');
const { loginLimiters, linkLimiter, currentPasswordLimiter, uploadLimiter, passwordRequestLimiters, registrationLimiters } = require('../middlewares/rateLimiter');
const { requireJson } = require('../middlewares/security');
const { uploadProof } = require('../middlewares/upload');

const router = Router();

// Routes avec envoi de fichier (formulaire multipart)
router.post('/proof', requireAuth, uploadLimiter, uploadProof, ctrl.updateProof);

// Routes JSON
router.use(requireJson);
router.post('/login', ...loginLimiters, ctrl.login);
router.post('/logout', ctrl.logout);
// Inscription en ligne, si l'organisme l'a choisie (organisation.json) : fiche seule, le document vient après la confirmation
router.post('/register', ...registrationLimiters, ctrl.register);
router.get('/me', ctrl.me);
router.post('/password', requireAuth, currentPasswordLimiter, ctrl.changePassword);
router.post('/language', requireAuth, ctrl.setLanguage);      // langue préférée
router.post('/contact', requireAuth, ctrl.updateContact);       // téléphones, WeChat
router.post('/forgot', ...passwordRequestLimiters, ctrl.forgotPassword);     // mot de passe oublié : lien par e-mail
router.post('/link', linkLimiter, ctrl.checkLink);             // lien d'activation ou de réinitialisation valable ?
router.post('/link/use', linkLimiter, ctrl.useLink);           // choisir son mot de passe avec le lien

module.exports = router;
