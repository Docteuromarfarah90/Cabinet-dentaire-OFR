'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const bcrypt = require('bcryptjs');
const {getDb} = require('../db');
const {flash, nowIso, randomToken} = require('../utils/helpers');
const {requireRole} = require('../middleware/auth');
const {getAllSettings, saveSettings, setSetting} = require('../services/settings');
const caldav = require('../services/caldav');
const googleCalendar = require('../services/googleCalendar');
const {syncAll} = require('../services/calendarSync');
const router = express.Router();
router.get('/parametres', async (req, res) => {
  const settings = await getAllSettings();
  const users = await getDb().prepare('SELECT id, username, email, full_name, role, is_active FROM users ORDER BY role, username').all();
  const logs = await getDb().prepare('SELECT * FROM calendar_sync_log ORDER BY created_at DESC LIMIT 40').all();
  res.render('settings/index', {
    title: 'Paramètres',
    settings,
    users,
    logs
  });
});
router.post('/parametres', requireRole('praticien'), async (req, res) => {
  await saveSettings(req.body);
  flash(req, 'success', 'Paramètres enregistrés.');
  return res.redirect('/parametres');
});
router.post('/parametres/utilisateurs', requireRole('praticien'), async (req, res) => {
  if (!req.body.username || !req.body.email || !req.body.password) {
    flash(req, 'error', 'Identifiant, e-mail et mot de passe sont obligatoires.');
    return res.redirect('/parametres');
  }
  const stamp = nowIso();
  try {
    await getDb().prepare(`INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`).run(req.body.username, req.body.email, bcrypt.hashSync(req.body.password, 10), req.body.full_name || req.body.username, req.body.role === 'secretaire' ? 'secretaire' : 'praticien', stamp, stamp);
    flash(req, 'success', 'Utilisateur créé.');
  } catch (error) {
    flash(req, 'error', 'Impossible de créer cet utilisateur (identifiant ou e-mail déjà utilisé).');
  }
  return res.redirect('/parametres');
});
router.post('/parametres/caldav/test', requireRole('praticien'), async (req, res) => {
  await saveSettings(req.body);
  try {
    const discovered = await caldav.testConnection();
    await setSetting('caldav_enabled', 'true');
    flash(req, 'success', `Connexion iCloud réussie. ${discovered.calendars.length} calendrier(s) trouvé(s).`);
  } catch (error) {
    await setSetting('caldav_last_status', error.message);
    flash(req, 'error', error.message);
  }
  return res.redirect('/parametres');
});
router.post('/parametres/sync', requireRole('praticien'), async (req, res) => {
  try {
    const result = await syncAll();
    flash(req, 'success', `Synchronisation terminée. ${result.pushed} rendez-vous poussé(s).`);
  } catch (error) {
    flash(req, 'error', error.message);
  }
  return res.redirect('/parametres');
});
router.get('/parametres/google/connect', requireRole('praticien'), async (req, res) => {
  try {
    const state = randomToken(12);
    req.session.googleOauthState = state;
    return res.redirect(await googleCalendar.authUrl(state));
  } catch (error) {
    flash(req, 'error', error.message);
    return res.redirect('/parametres');
  }
});
router.get('/parametres/google/callback', requireRole('praticien'), async (req, res) => {
  if (!req.query.code || req.query.state !== req.session.googleOauthState) {
    flash(req, 'error', 'Retour OAuth Google invalide.');
    return res.redirect('/parametres');
  }
  try {
    await googleCalendar.exchangeCode(req.query.code);
    flash(req, 'success', 'Compte Google connecté. Choisissez le calendrier puis lancez une synchronisation.');
  } catch (error) {
    flash(req, 'error', error.message);
  }
  return res.redirect('/parametres');
});
router.post('/parametres/google/disconnect', requireRole('praticien'), async (req, res) => {
  await googleCalendar.disconnect();
  flash(req, 'success', 'Compte Google déconnecté.');
  return res.redirect('/parametres');
});
router.get('/parametres/google/calendriers', requireRole('praticien'), async (req, res) => {
  try {
    const calendars = await googleCalendar.listCalendars();
    res.json({
      calendars
    });
  } catch (error) {
    res.status(400).json({
      error: error.message
    });
  }
});
router.post('/parametres/ics/regenerer', requireRole('praticien'), async (req, res) => {
  await setSetting('ics_feed_token', randomToken(16));
  flash(req, 'success', 'Nouveau jeton de flux iCalendar généré.');
  return res.redirect('/parametres');
});
module.exports = wrapRouter(router);

