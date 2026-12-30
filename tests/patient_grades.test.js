'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepareEnv, loadApp, login } = require('./helpers');
prepareEnv();

test('affiche le grade militaire du patient avant son prénom et son nom', async () => {
  const { app, db } = await loadApp();
  try {
    const { patientName } = require('../src/utils/helpers');
    const p = { first_name: 'Hassan', last_name: 'Exemple', profession: 'Sergent — Service naval', notes: 'Sergent' };
    assert.equal(patientName(p), 'Sergent Hassan Exemple');
    assert.equal(patientName({ ...p, profession: 'SERGENT-CHEF, port' }), 'SERGENT-CHEF Hassan Exemple');
    assert.equal(patientName({ ...p, profession: 'Capitaine de frégate' }), 'Capitaine de frégate Hassan Exemple');
    assert.equal(patientName({ ...p, first_name: 'Sergent Hassan' }), 'Sergent Hassan Exemple');
    assert.equal(patientName({ ...p, profession: 'Enseignante, Sergent' }), 'Hassan Exemple');
    assert.equal(patientName({ ...p, profession: 'Épouse de Sergent — port' }), 'Hassan Exemple');
    assert.equal(patientName({ ...p, profession: null, notes: 'Épouse du Sergent Exemple' }), 'Hassan Exemple');
    assert.equal(patientName({ ...p, profession: 'Port — Sergent' }), 'Hassan Exemple');

    await db.prepare("UPDATE patients SET first_name='Hassan', last_name='Exemple', profession='Sergent — port', site='garde_cotes' WHERE id=1").run();
    const now = new Date();
    const stamp = now.toISOString();
    const end = new Date(now.getTime()+30*60000).toISOString();
    await db.prepare("INSERT INTO appointments (patient_id, start_at, end_at, type, status, site, created_at, updated_at) VALUES (1, ?, ?, 'consultation', 'planifie', 'garde_cotes', ?, ?)").run(stamp,end,stamp,stamp);
    const agent=request.agent(app);
    await login(request,agent);
    for(const url of ['/patients?site=garde_cotes','/patients/1','/agenda']) {
      const res=await agent.get(url);
      assert.equal(res.status,200,url);
      assert.match(res.text, /class="patient-name patient-name-garde">Sergent Hassan Exemple<\/span>/,url);
    }
    for(const url of ['/','/ordonnances','/factures','/statistiques','/rappels','/traitements','/radiologie','/photos','/odontogramme']) {
      const res=await agent.get(url);
      assert.equal(res.status,200,url);
    }
  } finally {
    await require('../src/db').closeDb();
  }
});
