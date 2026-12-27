'use strict';
const {describe, it, before, after} = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {prepareEnv, loadApp} = require('./helpers');
prepareEnv({
  apiToken: 'test-api-token',
  rateMax: 1000
});
describe('API REST Siri / OpenAPI', async () => {
  let app;
  let db;
  before(async () => {
    ({app, db} = await loadApp());
    const start = new Date();
    start.setMinutes(0, 0, 0);
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    await db.prepare(`INSERT INTO appointments (patient_id, title, type, status, start_at, end_at, notes, sync_source, created_at, updated_at)
       VALUES (1, 'Contrôle du jour', 'controle', 'confirme', ?, ?, 'Motif API', 'internal', ?, ?)`).run(start.toISOString(), end.toISOString(), start.toISOString(), start.toISOString());
  });
  after(async () => {
    const {closeDb} = require('../src/db');
    await closeDb();
  });
  it('expose la spécification OpenAPI et Swagger UI', async () => {
    const spec = await request(app).get('/api/openapi.json');
    assert.equal(spec.status, 200);
    assert.equal(spec.body.openapi, '3.0.3');
    assert.ok(spec.body.paths['/api/agenda/today']);
    assert.ok(spec.body.paths['/api/appointments']);
    const docs = await request(app).get('/api/docs');
    assert.equal(docs.status, 200);
    assert.match(docs.text, /swagger-ui/);
  });
  it('refuse les endpoints protégés sans jeton ou avec un mauvais jeton', async () => {
    const missing = await request(app).get('/api/agenda/today');
    assert.equal(missing.status, 401);
    const wrong = await request(app).get('/api/agenda/today').set('Authorization', 'Bearer mauvais');
    assert.equal(wrong.status, 401);
    const wrongKey = await request(app).get('/api/stats/today').set('X-API-Key', 'invalide');
    assert.equal(wrongKey.status, 401);
  });
  it('liste les rendez-vous du jour avec le bon jeton Bearer', async () => {
    const response = await request(app).get('/api/agenda/today').set('Authorization', 'Bearer test-api-token');
    assert.equal(response.status, 200);
    assert.ok(Array.isArray(response.body.appointments));
    assert.ok(response.headers['ratelimit-limit'] || response.headers['x-ratelimit-limit']);
    if (response.body.appointments.length) {
      const item = response.body.appointments[0];
      assert.ok(item.patient.full_name);
      assert.ok(item.patient.phone);
      assert.ok(item.patient.email);
      assert.ok(item.start_at);
      assert.ok(item.spoken_summary);
    }
  });
  it('liste les prochains rendez-vous avec days et limit', async () => {
    const response = await request(app).get('/api/agenda/upcoming?days=7&limit=5').set('X-API-Key', 'test-api-token');
    assert.equal(response.status, 200);
    assert.equal(response.body.limit, 5);
    assert.ok(Array.isArray(response.body.appointments));
  });
  it('recherche un patient par nom, téléphone ou e-mail', async () => {
    const byName = await request(app).get('/api/patients/search?q=Hassan').set('Authorization', 'Bearer test-api-token');
    assert.equal(byName.status, 200);
    assert.ok(byName.body.patients.some(row => row.last_name === 'Hassan'));
    const byPhone = await request(app).get('/api/patients/search?q=77810001').set('X-API-Key', 'test-api-token');
    assert.ok(byPhone.body.patients.length >= 1);
    const byEmail = await request(app).get('/api/patients/search?q=ahmed.hassan@example.com').set('X-API-Key', 'test-api-token');
    assert.ok(byEmail.body.patients.length >= 1);
  });
  it('retourne les statistiques du jour', async () => {
    const response = await request(app).get('/api/stats/today').set('Authorization', 'Bearer test-api-token');
    assert.equal(response.status, 200);
    assert.ok(response.body.appointments);
    assert.equal(typeof response.body.new_patients, 'number');
    assert.equal(typeof response.body.cash_total, 'number');
    assert.ok(response.body.spoken_summary);
  });
  it('crée un rendez-vous, refuse un conflit et accepte X-API-Key', async () => {
    const created = await request(app).post('/api/appointments').set('X-API-Key', 'test-api-token').send({
      patient_id: 1,
      start_at: '2026-12-27T11:00',
      end_at: '2026-12-27T11:30',
      type: 'consultation',
      title: 'Créé par Siri'
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.ok, true);
    assert.equal(created.body.appointment.patient.full_name.includes('Hassan'), true);
    const conflict = await request(app).post('/api/appointments').set('Authorization', 'Bearer test-api-token').send({
      patient_id: 1,
      start_at: '2026-12-27T11:15',
      end_at: '2026-12-27T11:45',
      type: 'urgence'
    });
    assert.equal(conflict.status, 409);
    const invalid = await request(app).post('/api/appointments').set('Authorization', 'Bearer test-api-token').send({
      patient_id: 1
    });
    assert.equal(invalid.status, 400);
  });
});

