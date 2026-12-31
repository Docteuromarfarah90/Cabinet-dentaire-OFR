'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepareEnv, loadApp, login, extractCsrf } = require('./helpers');

test('module Orthopédie : patients, consultations, agenda, ordonnances, factures', async () => {
  prepareEnv();
  const { app, db } = await loadApp();
  const agent = request.agent(app);
  await login(request, agent);
  const csrfOf = async (url) => extractCsrf((await agent.get(url)).text);

  const home = await agent.get('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /href="\/orthopedie"[^>]*>Orthopédie</);

  for (const url of ['/orthopedie', '/orthopedie/patients/nouveau', '/orthopedie/consultations', '/orthopedie/agenda', '/orthopedie/agenda/nouveau', '/orthopedie/ordonnances', '/orthopedie/factures']) {
    const r = await agent.get(url);
    assert.equal(r.status, 200, url);
    assert.match(r.text, /Docteur Barkat/);
  }

  let csrf = await csrfOf('/orthopedie/patients/nouveau');
  let r = await agent.post('/orthopedie/patients').type('form').send({ _csrf: csrf, first_name: 'Test', last_name: 'Ortho', birth_date: '1990-01-02', phone_number: '+253 77 11 22 33', address: 'Balbala', profession: 'Enseignant', history: 'Chute', diagnosis: 'Entorse', notes: 'RAS' });
  assert.equal(r.status, 302);
  const patient = await db.prepare('SELECT * FROM ortho_patients').get();
  assert.equal(patient.phone_number, '77 11 22 33');
  assert.equal(patient.file_number, 'ORTHO-00001');
  const purl = '/orthopedie/patients/' + patient.id;
  r = await agent.get(purl);
  assert.equal(r.status, 200);
  assert.match(r.text, /Test Ortho/);
  assert.match(r.text, /\+253 77 11 22 33/);

  csrf = await csrfOf(purl);
  r = await agent.post(purl + '/consultations').type('form').send({ _csrf: csrf, consulted_at: '2026-12-31', motif: 'Douleur genou', examen: 'Gonflement', diagnostic: 'Entorse', traitement: 'Attelle' });
  assert.equal(r.status, 302);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM ortho_consultations').get()).n, 1);

  r = await agent.post('/orthopedie/agenda').type('form').send({ _csrf: csrf, patient_id: patient.id, start_at: '2027-01-05T10:00', type: 'chirurgie', duration_min: 45 });
  assert.equal(r.status, 302);
  assert.equal((await db.prepare('SELECT type FROM ortho_appointments').get()).type, 'chirurgie');
  r = await agent.get('/orthopedie/agenda');
  assert.match(r.text, /Chirurgie/);

  r = await agent.post(purl + '/ordonnances').type('form').send({ _csrf: csrf, prescribed_at: '2026-12-31', medication: ['Paracétamol', ''], dosage: ['1 g x3', ''], duration: ['5 jours', ''], instructions: ['', ''] });
  assert.equal(r.status, 302);
  const pr = await db.prepare('SELECT * FROM ortho_prescriptions').get();
  r = await agent.get('/orthopedie/ordonnances/' + pr.id + '/imprimer');
  assert.equal(r.status, 200);
  assert.match(r.text, /Docteur Barkat/);
  assert.match(r.text, /Chirurgien et spécialiste orthopédique/);
  assert.match(r.text, /Paracétamol/);
  assert.doesNotMatch(r.text, /Garde-Côtes|Omar/);

  r = await agent.post(purl + '/factures').type('form').send({ _csrf: csrf, invoice_date: '2026-12-31', description: 'Consultation', amount_djf: '10000', paid_djf: '4000' });
  assert.equal(r.status, 302);
  const inv = await db.prepare('SELECT * FROM ortho_invoices').get();
  r = await agent.post('/orthopedie/factures/' + inv.id + '/paiements').type('form').send({ _csrf: csrf, paid_at: '2026-12-31', amount_djf: '1000' });
  assert.equal(r.status, 302);
  r = await agent.get('/orthopedie/factures/' + inv.id);
  assert.match(r.text, /Reste à payer : <strong>5\s000 DJF/);
  r = await agent.get('/orthopedie/factures/' + inv.id + '/imprimer');
  assert.equal(r.status, 200);

  // Les dossiers dentaires ne sont pas touchés.
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM patients').get()).n, 1);

  r = await agent.post(purl + '/supprimer').type('form').send({ _csrf: csrf });
  assert.equal(r.status, 302);
  for (const t of ['ortho_patients', 'ortho_consultations', 'ortho_appointments', 'ortho_prescriptions', 'ortho_prescription_items', 'ortho_invoices', 'ortho_payments']) {
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM ' + t).get()).n, 0, t);
  }
});
