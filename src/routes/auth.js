'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const bcrypt = require('bcryptjs');
const {getDb} = require('../db');
const {flash} = require('../utils/helpers');
const router = express.Router();
const attempts = new Map();
router.get('/connexion', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('login', {
    title: 'Connexion'
  });
});
router.post('/connexion', async (req, res) => {
  const identifier = String(req.body.identifier || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const key = `${req.ip}:${identifier}`;
  const record = attempts.get(key) || ({
    count: 0,
    until: 0
  });
  if (record.until > Date.now()) {
    flash(req, 'error', 'Trop de tentatives. Réessayez dans quelques minutes.');
    return res.redirect('/connexion');
  }
  const user = await getDb().prepare('SELECT * FROM users WHERE (lower(username) = ? OR lower(email) = ?) AND is_active = 1').get(identifier, identifier);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    record.count += 1;
    if (record.count >= 8) record.until = Date.now() + 10 * 60 * 1000;
    attempts.set(key, record);
    flash(req, 'error', 'Identifiant ou mot de passe incorrect.');
    return res.redirect('/connexion');
  }
  attempts.delete(key);
  req.session.user = {
    id: user.id,
    username: user.username,
    email: user.email,
    full_name: user.full_name,
    role: user.role
  };
  flash(req, 'success', `Bienvenue, ${user.full_name}.`);
  return res.redirect('/');
});
router.post('/deconnexion', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/connexion');
  });
});
module.exports = wrapRouter(router);

