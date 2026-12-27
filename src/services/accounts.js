'use strict';

const bcrypt = require('bcryptjs');
const { getDb } = require('../db');
const { nowIso } = require('../utils/helpers');
const config = require('../config');

const DEMO_PASSWORDS = new Set(['Cabinet2026!', 'Accueil2026!']);

async function upsertUser({ username, email, fullName, role, password }) {
  const stamp = nowIso();
  const hash = bcrypt.hashSync(password, 10);
  const existing = await getDb().prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) {
    await getDb()
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(hash, stamp, existing.id);
    return;
  }
  await getDb()
    .prepare(
      `INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
    )
    .run(username, email, hash, fullName, role, stamp, stamp);
}

async function applyEnvCredentials() {
  if (config.adminPassword) {
    await upsertUser({
      username: 'omar',
      email: 'omar.farah@cabinet.local',
      fullName: 'Dr Omar Farah Robleh',
      role: 'praticien',
      password: config.adminPassword,
    });
  }
  if (config.secretaryPassword) {
    await upsertUser({
      username: 'secretaire',
      email: 'accueil@cabinet.local',
      fullName: 'Amina Assistante',
      role: 'secretaire',
      password: config.secretaryPassword,
    });
  }
}

function assertProductionConfig() {
  if (config.env !== 'production') return;
  const missing = [];
  if (!process.env.SESSION_SECRET || config.sessionSecret === 'dev-secret-change-me') missing.push('SESSION_SECRET');
  if (!config.apiToken) missing.push('API_TOKEN');
  if (!config.adminPassword) missing.push('ADMIN_PASSWORD');
  if (!config.secretaryPassword) missing.push('SECRETARY_PASSWORD');
  if (missing.length) {
    throw new Error(`Variables de production manquantes : ${missing.join(', ')}`);
  }
  if (DEMO_PASSWORDS.has(config.adminPassword) || DEMO_PASSWORDS.has(config.secretaryPassword)) {
    throw new Error('Les mots de passe de démonstration sont interdits en production.');
  }
}

module.exports = {
  applyEnvCredentials,
  assertProductionConfig,
};
