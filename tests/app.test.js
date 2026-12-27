'use strict';
const {describe, it, before, after} = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {prepareEnv, loadApp, extractCsrf, login} = require('./helpers');
prepareEnv();
describe('Application cabinet dentaire', async () => {
  let app;
  let db;
  let agent;
  before(async () => {
    ({app, db} = await loadApp());
    agent = request.agent(app);
  });
  after(async () => {
    const {closeDb} = require('../src/db');
    await closeDb();
  });
  it('répond au contrôle de santé Render', async () => {
    const response = await request(app).get('/health');
    assert.equal(response.status, 200);
    assert.equal(response.text, 'OK');
  });

  it('refuse l’accès anonyme au tableau de bord', async () => {
    const response = await request(app).get('/');
    assert.equal(response.status, 302);
    assert.equal(response.headers.location, '/connexion');
  });
  it('connecte le praticien avec identifiant et mot de passe', async () => {
    const {response} = await login(request, agent);
    assert.equal(response.status, 302);
    const home = await agent.get('/');
    assert.equal(home.status, 200);
    assert.match(home.text, /Tableau de bord/);
  });
  it('crée un patient avec téléphone et e-mail visibles', async () => {
    const page = await agent.get('/patients/nouveau');
    const csrf = await extractCsrf(page.text);
    const created = await agent.post('/patients').type('form').send({
      _csrf: csrf,
      last_name: 'Osman',
      first_name: 'Amina',
      phone_country_code: '+253',
      phone_number: '77811223',
      email: 'amina.osman@example.com',
      street: 'Cité Hodan',
      city: 'Djibouti',
      country: 'Djibouti'
    });
    assert.equal(created.status, 302);
    const list = await agent.get('/patients?q=amina');
    assert.match(list.text, /amina.osman@example.com/);
    assert.match(list.text, /\+253/);
  });
  it('recherche un patient par téléphone', async () => {
    const list = await agent.get('/patients?q=77810001');
    assert.match(list.text, /Hassan/);
  });
  it('crée un rendez-vous et détecte un conflit', async () => {
    const page = await agent.get('/agenda/nouveau');
    const csrf = await extractCsrf(page.text);
    const first = await agent.post('/agenda').type('form').send({
      _csrf: csrf,
      patient_id: 1,
      start_at: '2026-12-26T09:00',
      end_at: '2026-12-26T09:30',
      type: 'consultation',
      status: 'planifie',
      title: 'Contrôle'
    });
    assert.equal(first.status, 302);
    const conflict = await agent.post('/agenda').type('form').send({
      _csrf: csrf,
      patient_id: 1,
      start_at: '2026-12-26T09:15',
      end_at: '2026-12-26T09:45',
      type: 'urgence',
      status: 'planifie'
    });
    assert.equal(conflict.status, 302);
    const agenda = await agent.get('/agenda?vue=jour&date=2026-12-26');
    assert.match(agenda.text, /Hassan/);
  });
  it('recherche CIM-10 et CCAM', async () => {
    const icd = await agent.get('/api/cim10?q=K02.1');
    assert.equal(icd.status, 200);
    assert.ok(icd.body.some(row => row.code === 'K02.1'));
    const ccam = await agent.get('/api/ccam?q=détartrage');
    assert.ok(ccam.body.length >= 1);
  });
  it('enregistre un diagnostic lié à un acte', async () => {
    const icd = await db.prepare("SELECT id FROM icd10_codes WHERE code = 'K04.0'").get();
    const ccam = await db.prepare("SELECT id FROM ccam_acts WHERE code = 'HBFD008'").get();
    const page = await agent.get('/patients/1/diagnostics/nouveau');
    const csrf = await extractCsrf(page.text);
    const response = await agent.post('/patients/1/diagnostics').type('form').send({
      _csrf: csrf,
      icd10_id: icd.id,
      teeth: '36',
      diagnosed_at: '2026-12-20',
      observations: 'Pulpite',
      ccam_ids: String(ccam.id)
    });
    assert.equal(response.status, 302);
    const show = await agent.get('/patients/1');
    assert.match(show.text, /K04.0/);
  });
  it('crée un plan de traitement et une séance', async () => {
    const page = await agent.get('/patients/1/traitements/nouveau');
    const csrf = await extractCsrf(page.text);
    const created = await agent.post('/patients/1/traitements').type('form').send({
      _csrf: csrf,
      title: 'Soin 36',
      category: 'soin_carieux',
      status: 'planifie'
    });
    assert.equal(created.status, 302);
    const planId = created.headers.location.split('/').pop();
    const ccam = await db.prepare("SELECT id FROM ccam_acts WHERE code = 'HBMD042'").get();
    await agent.post(`/traitements/${planId}/seances`).type('form').send({
      _csrf: csrf,
      title: 'Séance 1',
      planned_date: '2026-12-28',
      ccam_id: ccam.id,
      quantity: 1,
      unit_price: 900,
      cost: 900,
      status: 'planifie'
    });
    const show = await agent.get(`/traitements/${planId}`);
    assert.match(show.text, /Soin 36/);
    const print = await agent.get(`/traitements/${planId}/imprimer`);
    assert.equal(print.status, 200);
    assert.match(print.text, /Marseille|Plateau|Hassan/);
  });
  it('téléverse une radiographie', async () => {
    const page = await agent.get('/patients/1/radiologie/nouveau');
    const csrf = await extractCsrf(page.text);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const response = await agent.post('/patients/1/radiologie').field('_csrf', csrf).field('type', 'panoramique').field('taken_at', '2026-12-21').field('teeth', '36').attach('image', png, {
      filename: 'radio.png',
      contentType: 'image/png'
    });
    assert.equal(response.status, 302);
    const list = await agent.get('/radiologie');
    assert.match(list.text, /Panoramique/);
    const stored = await db.prepare('SELECT id, mime_type, file_size, image_data, original_filename FROM radiographs WHERE patient_id = 1 ORDER BY id DESC LIMIT 1').get();
    assert.equal(stored.mime_type, 'image/png');
    assert.equal(stored.original_filename, 'radio.png');
    assert.equal(stored.file_size, png.length);
    assert.ok(stored.image_data);
    assert.equal(Buffer.from(stored.image_data).equals(png), true);
    const image = await agent.get(`/radiologie/${stored.id}/image`);
    assert.equal(image.status, 200);
    assert.equal(image.headers['content-type'], 'image/png');
    assert.equal(image.headers['cache-control'], 'private');
    assert.equal(Buffer.from(image.body).equals(png), true);
    const alias = await agent.get(`/radiology/${stored.id}/image`);
    assert.equal(alias.status, 200);
    const anonymous = await request(app).get(`/radiologie/${stored.id}/image`);
    assert.equal(anonymous.status, 302);
    const patient = await agent.get('/patients/1');
    assert.match(patient.text, /Panoramique/);
    const viewer = await agent.get(`/radiologie/${stored.id}`);
    assert.equal(viewer.status, 200);
    assert.match(viewer.text, new RegExp(`/radiologie/${stored.id}/image`));
    assert.match(viewer.text, /Historique radiologique/);
    const saved = await agent.post(`/radiologie/${stored.id}/annotations`).set('Accept', 'application/json').send({
      _csrf: csrf,
      annotations: [{
        type: 'text',
        text: 'Carie',
        x: 1,
        y: 1,
        color: '#e74c3c'
      }],
      imageData: `data:image/png;base64,${png.toString('base64')}`
    });
    assert.equal(saved.status, 200);
    const annotation = await db.prepare('SELECT annotations_json, annotated_image_data, annotated_file_size FROM radiograph_annotations WHERE radiograph_id = ?').get(stored.id);
    assert.match(annotation.annotations_json, /Carie/);
    assert.equal(annotation.annotated_file_size, png.length);
    assert.equal(Buffer.from(annotation.annotated_image_data).equals(png), true);
    const again = await agent.get(`/radiologie/${stored.id}`);
    assert.match(again.text, /Carie/);
  });
  it('crée, duplique et imprime une ordonnance avec adresse patient', async () => {
    const page = await agent.get('/patients/1/ordonnances/nouveau');
    const csrf = await extractCsrf(page.text);
    const created = await agent.post('/patients/1/ordonnances').type('form').send({
      _csrf: csrf,
      prescribed_at: '2026-12-22',
      medication: 'Amoxicilline 1 g',
      dosage: '2 fois par jour',
      duration: '6 jours',
      instructions: 'Pendant les repas'
    });
    assert.equal(created.status, 302);
    const id = created.headers.location.split('/').pop();
    const print = await agent.get(`/ordonnances/${id}/imprimer`);
    assert.match(print.text, /Rue de Marseille/);
    assert.match(print.text, /Amoxicilline/);
    const dup = await agent.post(`/ordonnances/${id}/dupliquer`).type('form').send({
      _csrf: csrf
    });
    assert.equal(dup.status, 302);
  });
  it('facture, encaisse et génère un reçu', async () => {
    const page = await agent.get('/patients/1/factures/nouveau');
    const csrf = await extractCsrf(page.text);
    const created = await agent.post('/patients/1/factures').type('form').send({
      _csrf: csrf,
      issue_date: '2026-12-22',
      description: 'Consultation bucco-dentaire',
      quantity: 1,
      unit_price: 400,
      line_discount: 0,
      discount: 0
    });
    assert.equal(created.status, 302);
    const id = created.headers.location.split('/').pop();
    await agent.post(`/factures/${id}/paiements`).type('form').send({
      _csrf: csrf,
      amount: 400,
      method: 'especes'
    });
    const show = await agent.get(`/factures/${id}`);
    assert.match(show.text, /Payée/);
    const print = await agent.get(`/factures/${id}/imprimer`);
    assert.match(print.text, /Rue de Marseille/);
  });
  it('affiche les statistiques semaine, mois et année', async () => {
    for (const period of ['semaine', 'mois', 'annee']) {
      const response = await agent.get(`/statistiques?periode=${period}`);
      assert.equal(response.status, 200);
      assert.match(response.text, /Nouveaux patients/);
    }
  });
  it('exporte le flux ICS sécurisé', async () => {
    const {getSetting} = require('../src/services/settings');
    const token = await getSetting('ics_feed_token');
    const denied = await request(app).get('/calendrier/mauvais-jeton.ics');
    assert.equal(denied.status, 404);
    const feed = await request(app).get(`/calendrier/${token}.ics`);
    assert.equal(feed.status, 200);
    assert.match(feed.text, /BEGIN:VCALENDAR/);
    assert.match(feed.text, /BEGIN:VEVENT/);
  });
});

