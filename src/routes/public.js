'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {getSetting} = require('../services/settings');
const {generateFeed} = require('../services/ics');
const router = express.Router();
router.get('/calendrier/:token.ics', async (req, res) => {
  const token = await getSetting('ics_feed_token');
  if (!token || req.params.token !== token) {
    return res.status(404).send('Flux introuvable');
  }
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="agenda-cabinet.ics"');
  return res.send(await generateFeed());
});
router.get('/health', (_req, res) => {
  res.status(200).type('text').send('OK');
});
router.get('/sante', (_req, res) => {
  res.json({
    ok: true,
    service: 'cabinet-dentaire'
  });
});
module.exports = wrapRouter(router);

