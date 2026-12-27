'use strict';

const config = require('../config');

const hits = new Map();

function resetRateLimit() {
  hits.clear();
}

function rateLimit(options = {}) {
  return (req, res, next) => {
    const windowMs = Number(options.windowMs || config.apiRateLimitWindowMs || 60000);
    const max = Number(options.max || config.apiRateLimitMax || 60);
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    const resetSec = Math.ceil(entry.reset / 1000);
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSec));
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(resetSec));
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.reset - now) / 1000))));
      return res.status(429).json({
        error: 'trop_de_requetes',
        message: 'Limite de débit atteinte. Réessayez plus tard.',
      });
    }
    return next();
  };
}

module.exports = { rateLimit, resetRateLimit };
