'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {dashboardToday} = require('../services/stats');
const {upcomingReminders} = require('../services/reminders');
const {getDb} = require('../db');
const router = express.Router();
router.get('/', async (req, res) => {
  const today = await dashboardToday(res.locals.timezone);
  const reminders = await upcomingReminders();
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

