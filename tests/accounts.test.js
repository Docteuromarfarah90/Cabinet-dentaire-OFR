'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { prepareEnv, loadApp } = require('./helpers');
prepareEnv();

test('les identifiants de démarrage créent les comptes absents sans modifier les comptes existants', async () => {
  const { db } = await loadApp();
  const config = require('../src/config');
  const { applyEnvCredentials, assertProductionConfig } = require('../src/services/accounts');
  const original = { ...config };
  const originalSecret = process.env.SESSION_SECRET;
  try {
    config.adminPassword = 'Initial-admin-test-password';
    config.secretaryPassword = 'Initial-secretary-test-password';

    const before = await db.prepare("SELECT * FROM users WHERE username = 'omar'").get();
    await applyEnvCredentials();
    assert.deepEqual(await db.prepare("SELECT * FROM users WHERE username = 'omar'").get(), before);
    const secretary = await db.prepare("SELECT * FROM users WHERE username = 'secretaire'").get();
    assert.equal(secretary.role, 'secretaire');
    assert.ok(bcrypt.compareSync(config.secretaryPassword, secretary.password_hash));

    await db.prepare("DELETE FROM users WHERE username = 'omar'").run();
    await applyEnvCredentials();
    const admin = await db.prepare("SELECT * FROM users WHERE username = 'omar'").get();
    assert.equal(admin.role, 'praticien');
    assert.ok(bcrypt.compareSync(config.adminPassword, admin.password_hash));

    const changed = bcrypt.hashSync('Changed-user-test-password', 4);
    await db.prepare("UPDATE users SET password_hash = ? WHERE username = 'omar'").run(changed);
    await db.prepare("UPDATE users SET is_active = 0 WHERE username = 'secretaire'").run();
    const snapshot = await db.prepare('SELECT * FROM users ORDER BY id').all();
    config.adminPassword = 'Different-admin-test-password';
    config.secretaryPassword = 'Different-secretary-test-password';
    await applyEnvCredentials();
    assert.deepEqual(await db.prepare('SELECT * FROM users ORDER BY id').all(), snapshot);

    config.env = 'production';
    config.sessionSecret = 'test-production-session-secret';
    process.env.SESSION_SECRET = config.sessionSecret;
    config.apiToken = 'test-production-token';
    assert.doesNotThrow(() => assertProductionConfig());
    config.adminPassword = '';
    assert.throws(() => assertProductionConfig(), /ADMIN_PASSWORD/);
    config.adminPassword = 'Cabinet2026!';
    assert.throws(() => assertProductionConfig(), /démonstration/);
    config.adminPassword = 'Different-admin-test-password';
    config.secretaryPassword = '';
    assert.throws(() => assertProductionConfig(), /SECRETARY_PASSWORD/);
    config.secretaryPassword = 'Accueil2026!';
    assert.throws(() => assertProductionConfig(), /démonstration/);
  } finally {
    Object.assign(config, original);
    if (originalSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSecret;
    await require('../src/db').closeDb();
  }
});
