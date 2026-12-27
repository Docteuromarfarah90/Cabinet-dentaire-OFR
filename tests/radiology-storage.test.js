'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepareEnv, loadApp, extractCsrf, login } = require('./helpers');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

describe('Stockage des radiographies', () => {
  describe('Turso / libsql', () => {
    let app;
    let db;
    let agent;
    let dir;

    before(async () => {
      dir = prepareEnv();
      process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'turso.sqlite')}`;
      process.env.TURSO_AUTH_TOKEN = '';
      ({ app, db } = await loadApp());
      agent = request.agent(app);
      await login(request, agent);
    });

    after(async () => {
      const { closeDb } = require('../src/db');
      await closeDb();
      delete process.env.TURSO_DATABASE_URL;
      delete process.env.TURSO_AUTH_TOKEN;
    });

    it('enregistre et relit une radiographie via le client Turso', async () => {
      assert.equal(db.dialect, 'turso');
      const page = await agent.get('/patients/1/radiologie/nouveau');
      const csrf = extractCsrf(page.text);
      const uploaded = await agent
        .post('/patients/1/radiologie')
        .field('_csrf', csrf)
        .field('type', 'bite_wing')
        .field('taken_at', '2026-12-22')
        .field('teeth', '16')
        .attach('image', PNG, { filename: 'turso-radio.png', contentType: 'image/png' });
      assert.equal(uploaded.status, 302);
      const stored = await db
        .prepare('SELECT id, file_size, image_data FROM radiographs WHERE original_filename = ?')
        .get('turso-radio.png');
      assert.equal(stored.file_size, PNG.length);
      assert.equal(Buffer.from(stored.image_data).equals(PNG), true);
      const image = await agent.get(`/radiologie/${stored.id}/image`);
      assert.equal(image.status, 200);
      assert.equal(image.headers['content-type'], 'image/png');
      assert.equal(image.headers['cache-control'], 'private');
      assert.equal(Buffer.from(image.body).equals(PNG), true);
      const viewer = await agent.get(`/radiologie/${stored.id}`);
      assert.match(viewer.text, /Bite-wing/);
      assert.match(viewer.text, /Historique radiologique/);
    });
  });

  describe('Rétrocompatibilité disque', () => {
    let app;
    let db;
    let agent;

    before(async () => {
      prepareEnv();
      ({ app, db } = await loadApp());
      agent = request.agent(app);
      await login(request, agent);
    });

    after(async () => {
      const { closeDb } = require('../src/db');
      await closeDb();
    });

    it('sert un ancien fichier local si la base ne contient pas encore le BLOB', async () => {
      const filename = 'legacy-radio.png';
      fs.writeFileSync(path.join(process.env.UPLOAD_DIR, filename), PNG);
      const inserted = await db
        .prepare(
          `INSERT INTO radiographs (
            patient_id, type, taken_at, teeth, original_path, original_filename, mime_type, notes, created_at
          ) VALUES (1, 'panoramique', '2026-12-01', '36', ?, ?, 'image/png', 'Ancien cliché', ?)`
        )
        .run(`/public/uploads/radiographs/${filename}`, filename, new Date().toISOString());
      const image = await agent.get(`/radiologie/${inserted.lastInsertRowid}/image`);
      assert.equal(image.status, 200);
      assert.equal(image.headers['content-type'], 'image/png');
      assert.equal(Buffer.from(image.body).equals(PNG), true);
    });
  });
});
