'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {buildStats} = require('../services/stats');
const router = express.Router();
router.get('/statistiques', async (req, res) => {
  const period = ['semaine', 'mois', 'annee'].includes(req.query.periode) ? req.query.periode : 'mois';
  const stats = await buildStats(period, res.locals.timezone, res.locals.siteFilter);
  res.render('stats/index', {
    title: 'Statistiques',
    stats,
    period
  });
});
module.exports = wrapRouter(router);

