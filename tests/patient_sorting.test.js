'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepareEnv, loadApp, login } = require('./helpers');
prepareEnv();

test('la liste des patients affiche les plus récents en premier, avec recherche et filtre de site', async () => {
  const { app, db } = await loadApp();
  try {
    const agent = request.agent(app);
    await login(request, agent);
    await db.prepare('DELETE FROM patients').run();
    const add = async (file, last, site) => {
      await db.prepare("INSERT INTO patients (file_number, last_name, first_name, site, phone_country_code, phone_number, email, created_at, updated_at) VALUES (?, ?, 'Commun', ?, '+253', '77000000', '', ?, ?)").run(file, last, site, new Date().toISOString(), new Date().toISOString());
    };
    await add('DOS-TEST-1', 'Alpha', 'garde_cotes');
    await add('DOS-TEST-2', 'Zoulou', 'garde_cotes');
    await add('DOS-TEST-3', 'Écho', 'garde_cotes');
    const order = async (url) => {
      const res = await agent.get(url);
      assert.equal(res.status, 200);
      return Array.from(res.text.matchAll(/<td>(DOS-TEST-\d+)<\/td>/g)).map(m => m[1]);
    };
    assert.deepEqual(await order('/patients?site=tous'), ['DOS-TEST-3','DOS-TEST-2','DOS-TEST-1']);
    await add('DOS-TEST-4', 'Beta', 'ofr');
    assert.deepEqual(await order('/patients?site=tous'), ['DOS-TEST-4','DOS-TEST-3','DOS-TEST-2','DOS-TEST-1']);
    assert.deepEqual(await order('/patients?site=garde_cotes'), ['DOS-TEST-3','DOS-TEST-2','DOS-TEST-1']);
    assert.deepEqual(await order('/patients?site=garde_cotes&q=Commun'), ['DOS-TEST-3','DOS-TEST-2','DOS-TEST-1']);
    assert.deepEqual(await order('/patients?site=ofr&q=Commun'), ['DOS-TEST-4']);
    assert.deepEqual(await order('/patients?site=tous&q=Alpha'), ['DOS-TEST-1']);
  } finally {
    await require('../src/db').closeDb();
  }
});
