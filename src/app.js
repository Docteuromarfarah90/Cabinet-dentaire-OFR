'use strict';

const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const config = require('./config');
const { migrate } = require('./db');
const { ensureDefaults, clinicContext } = require('./services/settings');
const { seedLibraries } = require('../scripts/seed-libraries');
const { seed } = require('../scripts/seed');
const { applyEnvCredentials } = require('./services/accounts');
const SqliteSessionStore = require('./middleware/sessionStore');
const { attachUser } = require('./middleware/auth');
const csrf = require('./middleware/csrf');
const { rateLimit } = require('./middleware/rateLimit');
const { asyncHandler } = require('./utils/asyncHandler');
const helpers = require('./utils/helpers');
const { takeFlash } = helpers;

async function bootstrapDatabase() {
  await migrate();
  await ensureDefaults();
  await seedLibraries();
  if (config.env !== 'test') {
    await seed();
  }
  await applyEnvCredentials();
}

async function createApp() {
  await bootstrapDatabase();

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  app.set('trust proxy', 1);

  app.get('/health', (_req, res) => {
    res.status(200).type('text').send('OK');
  });

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(express.json({ limit: '20mb' }));
  app.use(require('./routes/pwa'));
  app.use('/public', express.static(path.join(config.root, 'public')));
  app.use('/api', rateLimit());
  app.use(require('./routes/rest'));
  app.use(
    session({
      name: 'cabinet.sid',
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      store: new SqliteSessionStore(),
      rolling: true,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.env === 'production',
        maxAge: 30 * 24 * 60 * 60 * 1000,
      },
    })
  );
  // Prolonge les sessions authentifiées créées avant ce changement.
  app.use((req, _res, next) => {
    const duration = 30 * 24 * 60 * 60 * 1000;
    if (req.session && req.session.user && req.session.cookie && req.session.cookie.originalMaxAge !== duration) {
      req.session.cookie.maxAge = duration;
      req.session.cookie.originalMaxAge = duration;
    }
    next();
  });
  app.use(attachUser);
  // Sélecteur global de site : ?site=tous|ofr|garde_cotes mémorisé dans la session.
  app.use((req, res, next) => {
    if (req.session) {
      if (req.query && typeof req.query.site === 'string') {
        req.session.siteFilter = helpers.normalizeSiteFilter(req.query.site);
      }
      req.siteFilter = helpers.normalizeSiteFilter(req.session.siteFilter);
    } else {
      req.siteFilter = 'tous';
    }
    next();
  });
  app.use(
    asyncHandler(async (req, res, next) => {
      const clinic = await clinicContext();
      Object.assign(res.locals, helpers, clinic, {
        flash: takeFlash(req),
        currentPath: req.path,
        receiptSections: require('./services/receiptSections').SECTIONS,
        query: req.query,
        siteFilter: req.siteFilter || 'tous',
        appUrl: config.appUrl,
        isProduction: config.env === 'production',
      });
      next();
    })
  );
  app.use(csrf);

  app.use(require('./routes/public'));
  app.use(require('./routes/auth'));
  app.use(require('./middleware/auth').requireAuth);
  app.use(require('./routes/dashboard'));
  app.use(require('./routes/patients'));
  app.use(require('./routes/agenda'));
  app.use(require('./routes/care'));
  app.use(require('./routes/treatments'));
  app.use(require('./routes/radiology'));
  app.use(require('./routes/photos'));
  app.use(require('./routes/odontogram'));
  app.use(require('./routes/prescriptions'));
  app.use(require('./routes/receiptLedger'));
  app.use(require('./routes/invoices'));
  app.use(require('./routes/orthopedie'));
  app.use(require('./routes/stats'));
  app.use(require('./routes/settings'));
  app.use(require('./routes/api'));

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'introuvable', message: 'Endpoint API introuvable.' });
    }
    res.status(404).render('error', { title: 'Page introuvable', message: 'Cette page n’existe pas.' });
  });

  app.use((error, req, res, _next) => {
    console.error(error);
    if (req.path.startsWith('/api/')) {
      return res.status(500).json({ error: 'erreur_interne', message: error.message });
    }
    res.status(500).render('error', {
      title: 'Erreur',
      message: config.env === 'production' ? 'Une erreur interne est survenue.' : error.message,
    });
  });

  return app;
}

module.exports = { createApp, bootstrapDatabase };
