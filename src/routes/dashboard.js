'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {dashboardToday} = require('../services/stats');
const {upcomingReminders} = require('../services/reminders');
const {getDb} = require('../db');
const {resolveAppointmentSite, appointmentPatientSite, resolvePatientSite, filterBySite, PATIENT_SITE_COLUMNS} = require('../utils/helpers');
const router = express.Router();
router.get('/', async (req, res) => {
  const today = await dashboardToday(res.locals.timezone, res.locals.siteFilter);
  let reminders = await upcomingReminders();
  reminders.forEach((r) => { r.site_key = resolveAppointmentSite(r); r.patient_site_key = appointmentPatientSite(r); });
  reminders = filterBySite(reminders, res.locals.siteFilter);
  const unread = (await getDb().prepare('SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL').get()).n;
  res.render('dashboard', {
    title: 'Tableau de bord',
    today,
    reminders,
    unread
  });
});
router.get('/notifications', async (req, res) => {
  const notifications = await getDb().prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100').all();
  await getDb().prepare('UPDATE notifications SET read_at = ? WHERE read_at IS NULL').run(new Date().toISOString());
  res.render('notifications', {
    title: 'Notifications',
    notifications
  });
});
module.exports = wrapRouter(router);

