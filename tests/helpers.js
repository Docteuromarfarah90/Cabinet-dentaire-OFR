'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');
function prepareEnv(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabinet-test-'));
  process.env.NODE_ENV = 'test';
  process.env.ENABLE_SCHEDULER = 'false';
  process.env.SESSION_SECRET = 'test-session-secret';
  process.env.DATABASE_PATH = path.join(dir, 'test.sqlite');
  process.env.UPLOAD_DIR = path.join(dir, 'uploads');
  process.env.API_TOKEN = overrides.apiToken || 'test-api-token';
  process.env.API_RATE_LIMIT_MAX = String(overrides.rateMax || 1000);
  process.env.API_RATE_LIMIT_WINDOW_MS = String(overrides.rateWindow || 60000);
  process.env.APP_URL = 'http://localhost:3000';
  if (overrides.tursoUrl) {
    process.env.TURSO_DATABASE_URL = overrides.tursoUrl;
    process.env.TURSO_AUTH_TOKEN = overrides.tursoToken || '';
  } else {
    delete process.env.TURSO_DATABASE_URL;
    delete process.env.TURSO_AUTH_TOKEN;
  }
  fs.mkdirSync(process.env.UPLOAD_DIR, {
    recursive: true
  });
  return dir;
}
async function loadApp() {
  Object.keys(require.cache).forEach(key => {
    if (key.includes(`${path.sep}src${path.sep}`) || key.includes(`${path.sep}scripts${path.sep}`)) {
      delete require.cache[key];
    }
  });
  const {createApp} = require('../src/app');
  const {getDb} = require('../src/db');
  const {seedLibraries} = require('../scripts/seed-libraries');
  const app = await createApp();
  await seedLibraries();
  const db = getDb();
  const stamp = new Date().toISOString();
  await db.prepare(`INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'praticien', 1, ?, ?)`).run('omar', 'omar@example.com', bcrypt.hashSync('Cabinet2026!', 10), 'Dr Omar Farah Robleh', stamp, stamp);
  await db.prepare(`INSERT INTO patients (
      file_number, last_name, first_name, birth_date, sex, phone_country_code, phone_number, email,
      street, district, city, postal_code, country, allergies, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('DOS-00001', 'Hassan', 'Ahmed', '1984-03-12', 'M', '+253', '77810001', 'ahmed.hassan@example.com', 'Rue de Marseille', 'Plateau', 'Djibouti', 'BP 100', 'Djibouti', 'Pénicilline', stamp, stamp);
  return {
    app,
    db
  };
}
function extractCsrf(html) {
  const match = String(html).match(/name="_csrf" value="([^"]+)"/);
  return match ? match[1] : '';
}
async function login(request, agent) {
  const page = await agent.get('/connexion');
  const csrf = await extractCsrf(page.text);
  const response = await agent.post('/connexion').type('form').send({
    identifier: 'omar',
    password: 'Cabinet2026!',
    _csrf: csrf
  });
  return {
    csrf,
    response
  };
}
module.exports = {
  prepareEnv,
  loadApp,
  extractCsrf,
  login
};

