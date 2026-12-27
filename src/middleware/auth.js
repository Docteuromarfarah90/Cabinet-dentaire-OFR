'use strict';

function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'Authentification requise' });
  }
  return res.redirect('/connexion');
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session || !req.session.user) return res.redirect('/connexion');
    if (!roles.includes(req.session.user.role)) {
      req.session.flash = { type: 'error', message: "Vous n'avez pas les droits pour cette action." };
      return res.redirect('/');
    }
    return next();
  };
}

function attachUser(req, res, next) {
  res.locals.currentUser = req.session && req.session.user ? req.session.user : null;
  next();
}

module.exports = { requireAuth, requireRole, attachUser };
