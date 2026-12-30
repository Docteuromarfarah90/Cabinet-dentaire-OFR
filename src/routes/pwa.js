'use strict';
const path = require('path');
const express = require('express');
const config = require('../config');
const router = express.Router();
const manifest = {
  "id": "/",
  "name": "Cabinet dentaire OFR",
  "short_name": "OFR",
  "lang": "fr",
  "dir": "ltr",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "theme_color": "#23485c",
  "background_color": "#f4f7f8",
  "icons": [
    {
      "src": "/public/icons/icon-192.png",
      "sizes": "192x192",
      "type": "image/png",
      "purpose": "any"
    },
    {
      "src": "/public/icons/icon-512.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "any"
    },
    {
      "src": "/public/icons/icon-512-maskable.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "maskable"
    }
  ]
};

// Ressources publiques d'installation, servies avant les sessions utilisateur.
router.get('/manifest.webmanifest', (_req, res) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(JSON.stringify(manifest));
});
router.get('/sw.js', (_req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Service-Worker-Allowed', '/');
  res.sendFile(path.join(config.root, 'src', 'pwa', 'sw.js'), { cacheControl: false });
});
router.get('/hors-ligne', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').sendFile(path.join(config.root, 'src', 'pwa', 'offline.html'), { cacheControl: false });
});
router.get('/installer', (_req, res) => {
  res.type('html').sendFile(path.join(config.root, 'src', 'pwa', 'install.html'));
});
router.get('/apple-touch-icon.png', (_req, res) => {
  res.sendFile(path.join(config.root, 'public', 'icons', 'apple-touch-icon.png'));
});
router.get('/apple-touch-icon-precomposed.png', (_req, res) => {
  res.sendFile(path.join(config.root, 'public', 'icons', 'apple-touch-icon.png'));
});
module.exports = router;
