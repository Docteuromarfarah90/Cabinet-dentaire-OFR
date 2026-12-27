'use strict';

const crypto = require('crypto');
const config = require('../config');

function extractToken(req) {
  const header = req.get('authorization') || '';
  if (header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  return String(req.get('x-api-key') || '').trim();
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''), 'utf8');
  const b = Buffer.from(String(right || ''), 'utf8');
  if (a.length !== b.length) {
    const dummy = Buffer.alloc(a.length || 1);
    crypto.timingSafeEqual(dummy, dummy);
    return false;
  }
  if (a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function requireApiToken(req, res, next) {
  const expected = config.apiToken;
  if (!expected) {
    return res.status(503).json({
      error: 'api_non_configuree',
      message: 'Définissez API_TOKEN dans le fichier .env pour activer l’API REST.',
    });
  }
  const provided = extractToken(req);
  if (!provided || !safeEqual(provided, expected)) {
    return res.status(401).json({
      error: 'non_autorise',
      message: 'Jeton API manquant ou invalide. Utilisez Authorization: Bearer <token> ou X-API-Key.',
    });
  }
  req.apiAuth = true;
  return next();
}

module.exports = { requireApiToken, extractToken, safeEqual };
