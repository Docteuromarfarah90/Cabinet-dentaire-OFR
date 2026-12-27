'use strict';

const path = require('path');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepareEnv, loadApp, extractCsrf, login } = require('./helpers');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

describe('Photos buccales', () => {
  let app;
  let db;
  let agent;
  let dir;

  before(async () => {
    dir = prepareEnv();
    process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'turso-photos.sqlite')}`;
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

  it('crée la table clinical_photos au démarrage (client Turso)', async () => {
    assert.equal(db.dialect, 'turso');
    const table = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'clinical_photos'").get();
    assert.equal(table.name, 'clinical_photos');
  });

  it('exige une authentification', async () => {
    const anon = request.agent(app);
    const page = await anon.get('/photos');
    assert.equal(page.status, 302);
    assert.match(page.headers.location, /connexion/);
    const image = await anon.get('/photos/1/image');
    assert.equal(image.status, 302);
  });

  it('affiche la galerie et le lien de navigation', async () => {
    const page = await agent.get('/photos');
    assert.equal(page.status, 200);
    assert.match(page.text, /Photos buccales/);
    assert.match(page.text, /accept="image\/\*"/);
    assert.match(page.text, /Hassan Ahmed/);
  });

  let photoId;

  it('enregistre une photo depuis la fiche patient dans la base', async () => {
    const page = await agent.get('/patients/1');
    const csrf = extractCsrf(page.text);
    const uploaded = await agent
      .post('/patients/1/photos')
      .field('_csrf', csrf)
      .field('category', 'sourire')
      .field('stage', 'avant')
      .field('taken_at', '2026-12-26')
      .field('teeth', '11, 21')
      .field('notes', 'Sourire avant traitement')
      .attach('image', PNG, { filename: 'sourire.png', contentType: 'image/png' });
    assert.equal(uploaded.status, 302);
    assert.equal(uploaded.headers.location, '/patients/1#photos-buccales');
    const stored = await db
      .prepare('SELECT * FROM clinical_photos WHERE original_name = ?')
      .get('sourire.png');
    assert.ok(stored);
    photoId = stored.id;
    assert.equal(stored.patient_id, 1);
    assert.equal(stored.category, 'sourire');
    assert.equal(stored.stage, 'avant');
    assert.equal(stored.taken_at, '2026-12-26');
    assert.equal(stored.teeth, '11, 21');
    assert.equal(stored.mime_type, 'image/png');
    assert.equal(stored.size_bytes, PNG.length);
    assert.equal(Buffer.from(stored.image_data).equals(PNG), true);
    assert.ok(stored.created_by);
  });

  it('enregistre une photo depuis la galerie (POST /photos) et accepte le HEIC', async () => {
    const page = await agent.get('/photos');
    const csrf = extractCsrf(page.text);
    const uploaded = await agent
      .post('/photos')
      .field('_csrf', csrf)
      .field('patient_id', '1')
      .field('category', 'profil')
      .field('stage', 'apres')
      .attach('image', PNG, { filename: 'IMG_0001.HEIC', contentType: 'image/heic' });
    assert.equal(uploaded.status, 302);
    assert.equal(uploaded.headers.location, '/photos');
    const stored = await db.prepare('SELECT * FROM clinical_photos WHERE original_name = ?').get('IMG_0001.HEIC');
    assert.equal(stored.mime_type, 'image/heic');
    assert.equal(stored.stage, 'apres');
  });

  it('refuse un envoi sans jeton CSRF valide', async () => {
    const before = (await db.prepare('SELECT COUNT(*) AS n FROM clinical_photos').get()).n;
    const uploaded = await agent
      .post('/patients/1/photos')
      .field('_csrf', 'mauvais-jeton')
      .attach('image', PNG, { filename: 'csrf.png', contentType: 'image/png' });
    assert.equal(uploaded.status, 302);
    const afterCount = (await db.prepare('SELECT COUNT(*) AS n FROM clinical_photos').get()).n;
    assert.equal(afterCount, before);
  });

  it('refuse un fichier qui n’est pas une image', async () => {
    const page = await agent.get('/photos');
    const csrf = extractCsrf(page.text);
    const uploaded = await agent
      .post('/photos')
      .field('_csrf', csrf)
      .field('patient_id', '1')
      .attach('image', Buffer.from('pas une image'), { filename: 'notes.txt', contentType: 'text/plain' });
    assert.equal(uploaded.status, 302);
    const stored = await db.prepare('SELECT id FROM clinical_photos WHERE original_name = ?').get('notes.txt');
    assert.equal(stored, undefined);
  });

  it('sert l’image aux utilisateurs connectés avec les bons en-têtes', async () => {
    const image = await agent.get(`/photos/${photoId}/image`);
    assert.equal(image.status, 200);
    assert.equal(image.headers['content-type'], 'image/png');
    assert.equal(image.headers['cache-control'], 'private, max-age=3600');
    assert.equal(image.headers['x-content-type-options'], 'nosniff');
    assert.equal(Buffer.from(image.body).equals(PNG), true);
    const missing = await agent.get('/photos/99999/image');
    assert.equal(missing.status, 404);
  });

  it('affiche les photos sur la fiche patient et filtre la galerie', async () => {
    const patient = await agent.get('/patients/1');
    assert.equal(patient.status, 200);
    assert.match(patient.text, /Photos buccales/);
    assert.match(patient.text, new RegExp(`/photos/${photoId}/image`));
    assert.match(patient.text, /Sourire avant traitement/);
    const filtered = await agent.get('/photos?patient_id=1&category=sourire&stage=avant');
    assert.equal(filtered.status, 200);
    assert.match(filtered.text, new RegExp(`/photos/${photoId}/image`));
    const other = await agent.get('/photos?stage=pendant');
    assert.equal(other.status, 200);
    assert.doesNotMatch(other.text, new RegExp(`/photos/${photoId}/image`));
  });

  it('supprime une photo avec protection CSRF', async () => {
    const page = await agent.get('/photos');
    const csrf = extractCsrf(page.text);
    const refused = await agent.post(`/photos/${photoId}/supprimer`).type('form').send({ _csrf: 'mauvais' });
    assert.equal(refused.status, 403);
    assert.ok(await db.prepare('SELECT id FROM clinical_photos WHERE id = ?').get(photoId));
    const deleted = await agent
      .post(`/photos/${photoId}/supprimer`)
      .type('form')
      .send({ _csrf: csrf, return_to: 'patient' });
    assert.equal(deleted.status, 302);
    assert.equal(deleted.headers.location, '/patients/1#photos-buccales');
    assert.equal(await db.prepare('SELECT id FROM clinical_photos WHERE id = ?').get(photoId), undefined);
    const image = await agent.get(`/photos/${photoId}/image`);
    assert.equal(image.status, 404);
  });
});
