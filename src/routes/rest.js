'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {requireApiToken} = require('../middleware/apiAuth');
const {clinicContext} = require('../services/settings');
const {buildOpenApiSpec} = require('../openapi/spec');
const {todayAppointments, upcomingAppointments, createAppointment, searchPatients, todayStats} = require('../services/appointments');
const router = express.Router();
router.get('/api/openapi.json', (_req, res) => {
  res.json(buildOpenApiSpec());
});
router.get('/api/docs', (_req, res) => {
  res.type('html').send(`<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Documentation API — Cabinet dentaire</title>
  <link rel="stylesheet" href="/public/vendor/swagger-ui/swagger-ui.css">
  <style>body { margin: 0; background: #f7faf9; } .topbar { display: none; }</style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="/public/vendor/swagger-ui/swagger-ui-bundle.js"></script>
  <script src="/public/vendor/swagger-ui/swagger-ui-standalone-preset.js"></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: '/api/openapi.json',
      dom_id: '#swagger-ui',
      presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
      layout: 'StandaloneLayout',
      persistAuthorization: true
    });
  </script>
</body>
</html>`);
});
router.use('/api/agenda/today', requireApiToken);
router.use('/api/agenda/upcoming', requireApiToken);
router.use('/api/appointments', requireApiToken);
router.use('/api/patients/search', requireApiToken);
router.use('/api/stats/today', requireApiToken);
router.get('/api/agenda/today', async (req, res) => {
  const {timezone} = await clinicContext();
  res.json(await todayAppointments(timezone));
});
router.get('/api/agenda/upcoming', async (req, res) => {
  const {timezone} = await clinicContext();
  res.json(await upcomingAppointments(timezone, {
    days: req.query.days,
    limit: req.query.limit
  }));
});
router.post('/api/appointments', async (req, res) => {
  const {timezone} = await clinicContext();
  try {
    const appointment = await createAppointment(req.body || ({}), timezone, {
      force: req.body && req.body.force
    });
    res.status(201).json({
      ok: true,
      appointment
    });
  } catch (error) {
    res.status(error.status || 500).json({
      error: error.status === 409 ? 'conflit' : error.status === 404 ? 'introuvable' : 'requete_invalide',
      message: error.message,
      details: error.details || undefined,
      conflicts: error.conflicts || undefined
    });
  }
});
router.get('/api/patients/search', async (req, res) => {
  const query = String(req.query.q || '').trim();
  res.json({
    query,
    patients: await searchPatients(query)
  });
});
router.get('/api/stats/today', async (_req, res) => {
  const {timezone} = await clinicContext();
  res.json(await todayStats(timezone));
});
module.exports = wrapRouter(router);

