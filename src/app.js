// Construction de l'application Express (sans démarrer le serveur : utile pour les tests)
const express = require('express');
const cookieParser = require('cookie-parser');
const { PUBLIC_DIR, trustProxy } = require('./config');
const { securityHeaders, sameOrigin } = require('./middlewares/security');
const { loadUser, requirePasswordChange } = require('./middlewares/auth');
const { notFound, errorHandler, detectLang } = require('./middlewares/errorHandler');
const apiRoutes = require('./routes');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy); // vraie adresse IP des visiteurs derrière le proxy HTTPS

  app.use(securityHeaders);
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(express.static(PUBLIC_DIR));

  app.use('/api', sameOrigin, loadUser, detectLang, requirePasswordChange, apiRoutes);
  app.use('/api', notFound);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
