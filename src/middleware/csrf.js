'use strict';

const { randomToken } = require('../utils/helpers');

function csrf(req, res, next) {
  if (!req.session) return next();
  if (!req.session.csrfToken) req.session.csrfToken = randomToken(24);
  res.locals.csrfToken = req.session.csrfToken;

  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.path.startsWith('/calendrier/') && req.path.endsWith('.ics')) return next();
  if (req.is('multipart/form-data')) return next();

  const token = (req.body && req.body._csrf) || req.headers['x-csrf-token'] || req.query._csrf;
  if (!token || token !== req.session.csrfToken) {
    if (req.path.startsWith('/api/')) {
      return res.status(403).json({ error: 'Jeton CSRF invalide' });
    }
    return res.status(403).render('error', {
      title: 'Session expirée',
      message: 'Jeton de sécurité invalide. Rechargez la page et réessayez.',
    });
  }
  return next();
}

module.exports = csrf;
