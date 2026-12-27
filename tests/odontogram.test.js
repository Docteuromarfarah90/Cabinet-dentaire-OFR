'use strict';

const path = require('path');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepareEnv, loadApp, extractCsrf, login } = require('./helpers');

describe('Schéma dentaire 3D FDI', () => {
  let app;
  let db;
  let agent;
  let dir;
  let csrf;

  before(async () => {
    dir = prepareEnv();
    process.env.TURSO_DATABASE_URL = `file:${path.join(dir, 'turso-odonto.sqlite')}`;
    process.env.TURSO_AUTH_TOKEN = '';
    ({ app, db } = await loadApp());
    agent = request.agent(app);
    await login(request, agent);
    csrf = extractCsrf((await agent.get('/odontogramme')).text);
  });

  after(async () => {
    const { closeDb } = require('../src/db');
    await closeDb();
    delete process.env.TURSO_DATABASE_URL;
    delete process.env.TURSO_AUTH_TOKEN;
  });

  it('crée la table tooth_records au démarrage (client Turso)', async () => {
    assert.equal(db.dialect, 'turso');
    const table = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tooth_records'").get();
    assert.equal(table.name, 'tooth_records');
  });

  it('redirige vers la connexion sans authentification', async () => {
    const anon = request.agent(app);
    for (const url of ['/odontogramme', '/radiologie']) {
      const res = await anon.get(url);
      assert.equal(res.status, 302);
      assert.match(res.headers.location, /connexion/);
    }
    const save = await anon.post('/odontogramme/1/dents/16').send({ status: 'carie' });
    assert.ok([302, 403].includes(save.status));
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM tooth_records').get()).n, 0);
  });

  it('affiche le schéma 3D et sélectionne automatiquement le seul patient', async () => {
    const page = await agent.get('/odontogramme');
    assert.equal(page.status, 200);
    assert.match(page.text, /odontogram-canvas/);
    assert.match(page.text, /\/public\/odontogram3d\.js/);
    assert.match(page.text, /Hassan Ahmed/);
    assert.match(page.text, /"patientId":1/);
    assert.match(page.text, /Schéma 3D FDI/);
    for (const n of [11, 18, 21, 28, 31, 38, 41, 48]) assert.match(page.text, new RegExp(`data-tooth="${n}"`));
    const chosen = await agent.get('/odontogramme?patient_id=1');
    assert.equal(chosen.status, 200);
    assert.match(chosen.text, /"patientId":1/);
  });

  it('intègre le schéma 3D FDI dans la page Radiologie', async () => {
    const page = await agent.get('/radiologie?patient_id=1');
    assert.equal(page.status, 200);
    assert.match(page.text, /id="schema-3d-fdi"/);
    assert.match(page.text, /Schéma 3D FDI — Dents 11 à 48/);
    assert.match(page.text, /odontogram-canvas/);
    assert.match(page.text, /Radiographies/);
  });

  it('enregistre une dent en JSON (état + note)', async () => {
    const res = await agent
      .post('/odontogramme/1/dents/16')
      .set('Accept', 'application/json')
      .set('X-CSRF-Token', csrf)
      .send({ status: 'carie', note: 'Carie occlusale', _csrf: csrf });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.record.status, 'carie');
    const row = await db.prepare('SELECT * FROM tooth_records WHERE patient_id = 1 AND tooth_number = 16').get();
    assert.equal(row.status, 'carie');
    assert.equal(row.note, 'Carie occlusale');
  });

  it('met à jour la même dent sans doublon (UNIQUE patient/dent)', async () => {
    const res = await agent
      .post('/odontogramme/1/dents/16')
      .set('Accept', 'application/json')
      .send({ status: 'soignee', note: 'Composite', _csrf: csrf });
    assert.equal(res.status, 200);
    const rows = await db.prepare('SELECT * FROM tooth_records WHERE patient_id = 1 AND tooth_number = 16').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'soignee');
  });

  it('enregistre une dent via formulaire classique avec redirection', async () => {
    const res = await agent
      .post('/odontogramme/1/dents/36')
      .type('form')
      .send({ status: 'couronne', note: 'Couronne céramique', _csrf: csrf });
    assert.equal(res.status, 302);
    assert.match(res.headers.location, /\/odontogramme\?patient_id=1/);
    const row = await db.prepare('SELECT * FROM tooth_records WHERE patient_id = 1 AND tooth_number = 36').get();
    assert.equal(row.status, 'couronne');
  });

  it('refuse un jeton CSRF invalide', async () => {
    const res = await agent
      .post('/odontogramme/1/dents/11')
      .set('Accept', 'application/json')
      .send({ status: 'carie', _csrf: 'mauvais' });
    assert.equal(res.status, 403);
    const form = await agent.post('/odontogramme/1/dents/11').type('form').send({ status: 'carie', _csrf: 'mauvais' });
    assert.equal(form.status, 403);
    assert.equal(await db.prepare('SELECT id FROM tooth_records WHERE tooth_number = 11').get(), undefined);
  });

  it('refuse les numéros de dent FDI invalides et les états inconnus', async () => {
    for (const bad of ['19', '99', '10', '49', 'abc']) {
      const res = await agent
        .post(`/odontogramme/1/dents/${bad}`)
        .set('Accept', 'application/json')
        .send({ status: 'carie', _csrf: csrf });
      assert.equal(res.status, 400, `dent ${bad}`);
    }
    const badStatus = await agent
      .post('/odontogramme/1/dents/21')
      .set('Accept', 'application/json')
      .send({ status: 'cassee', _csrf: csrf });
    assert.equal(badStatus.status, 400);
    const missing = await agent
      .post('/odontogramme/999/dents/21')
      .set('Accept', 'application/json')
      .send({ status: 'carie', _csrf: csrf });
    assert.equal(missing.status, 404);
    const count = await db.prepare('SELECT COUNT(*) AS n FROM tooth_records WHERE tooth_number IN (19, 99, 21)').get();
    assert.equal(count.n, 0);
  });

  it('conserve les annotations au rechargement et les affiche sur la fiche patient', async () => {
    const page = await agent.get('/odontogramme?patient_id=1');
    assert.equal(page.status, 200);
    assert.match(page.text, /"tooth_number":16,"status":"soignee","note":"Composite"/);
    assert.match(page.text, /"tooth_number":36,"status":"couronne"/);
    const radio = await agent.get('/radiologie?patient_id=1');
    assert.match(radio.text, /"tooth_number":36,"status":"couronne"/);
    const patient = await agent.get('/patients/1');
    assert.equal(patient.status, 200);
    assert.match(patient.text, /Schéma dentaire 3D \(FDI\)/);
    assert.match(patient.text, /\/radiologie\?patient_id=1#schema-3d-fdi/);
    assert.match(patient.text, /Dent 36/);
    assert.match(patient.text, /Couronne céramique/);
  });
});
