'use strict';
const {describe, it, before, after} = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {prepareEnv, loadApp} = require('./helpers');
prepareEnv({
  apiToken: 'test-api-token',
  rateMax: 3,
  rateWindow: 60000
});
describe('Rate limiting API', async () => {
  let app;
  before(async () => {
    ({app} = await loadApp());
    const {resetRateLimit} = require('../src/middleware/rateLimit');
    resetRateLimit();
  });
  after(async () => {
    const {closeDb} = require('../src/db');
    await closeDb();
  });
  it('renvoie 429 et les en-têtes standards après dépassement', async () => {
    const headers = {
      Authorization: 'Bearer test-api-token'
    };
    const first = await request(app).get('/api/stats/today').set(headers);
    const second = await request(app).get('/api/stats/today').set(headers);
    const third = await request(app).get('/api/stats/today').set(headers);
    const fourth = await request(app).get('/api/stats/today').set(headers);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 200);
    assert.equal(fourth.status, 429);
    assert.equal(fourth.body.error, 'trop_de_requetes');
    assert.ok(fourth.headers['retry-after']);
    assert.equal(fourth.headers['ratelimit-limit'] || fourth.headers['x-ratelimit-limit'], '3');
  });
});

