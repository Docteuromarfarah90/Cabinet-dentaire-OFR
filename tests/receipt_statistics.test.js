'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepareEnv, loadApp, login } = require('./helpers');
prepareEnv();
const ledger = require('../src/services/receiptLedger');
const stats = require('../src/services/receiptStatistics');

describe('Statistiques facturation', () => {
  let app, db, agent, seq = 0;
  const add = async (receipt_date, category, patient_name, amount_djf, consultation = 'Consultation', imagerie = '') => {
    const v = ledger.validateReceipt({
      receipt_date, category, patient_name, amount_djf, consultation, imagerie,
      receipt_number: String(++seq),
    });
    assert.equal(v.ok, true, v.errors.join(' '));
    await ledger.insertReceipt(db, v.data);
  };
  const get = (q = {}) => stats.getStatistics(db, q, '2026-03-04');

  before(async () => {
    ({ app, db } = await loadApp());
    agent = request.agent(app);
    await login(request, agent);
    await db.exec('DELETE FROM receipt_ledger; DELETE FROM receipt_ledger_years;');
    await add('2024-02-29', '2024', 'Alice Exemple', 2000);
    await add('2025-03-01', '2025', 'Alice Exemple', 10000, 'RCT');
    await add('2026-01-01', 'nouveau', 'Caporal Élise Test (note)', 5000, 'Changement d’appareil');
    await add('2026-02-28', 'ancien', 'ELISE TEST', 1000, '', 'Radio');
    await add('2026-03-01', 'nouveau', 'Bob Test', 10000, 'Restauration');
    await add('2026-03-02', 'nouveau', 'Bob Test', 5000, 'Service dentaire');
    await add('2026-03-04', 'ancien', 'S/c Bob Test', 3000, 'Lavage');
    await add('', 'ancien', 'Sans Date', 1000, '');
  });
  after(async () => { await require('../src/db').closeDb(); });

  it('affiche 2026 par défaut et filtre les années et les rubriques', async () => {
    const d = await get();
    assert.equal(d.f.annee, '2026');
    assert.deepEqual([d.summary.count, d.summary.total, d.summary.people, d.summary.average], [6, 25000, 3, 4167]);
    assert.equal(d.previous.total, 10000);
    assert.equal(d.previous.totalChange, 150);
    assert.deepEqual(d.dayRows.map((r) => r.key), ['2026-01-01', '2026-02-28', '2026-03-01', '2026-03-02', '2026-03-04', '']);
    assert.equal((await get({ annee: '2026', rubrique: 'violet' })).summary.total, 20000);
    assert.equal((await get({ annee: '2026', rubrique: 'jaune' })).summary.total, 5000);
    assert.equal((await get({ annee: '2024' })).summary.total, 2000);
    assert.equal((await get({ annee: '2025' })).summary.total, 10000);
    const all = await get({ annee: 'toutes' });
    assert.equal(all.summary.total, 37000);
    assert.equal(all.previous, null);
    assert.equal(all.sectionRows.length, 4);
    assert.equal(d.people[0].name, 'Bob Test');
  });

  it('applique les dates incluses à tous les indicateurs et gère les raccourcis', async () => {
    const d = await get({ du: '2026-02-28', au: '2026-03-02' });
    assert.equal(d.summary.total, 16000);
    assert.equal(d.summary.count, 3);
    for (const list of [d.dayRows, d.monthRows, d.careRows, d.amountRows, d.sectionRows, d.timeline.points]) {
      assert.equal(list.reduce((s, r) => s + r.total, 0), 16000);
      assert.equal(list.reduce((s, r) => s + r.count, 0), 3);
    }
    assert.deepEqual([d.previous.du, d.previous.au], ['2026-02-25', '2026-02-27']);
    assert.equal(d.previous.totalChange, null);
    const cross = await get({ du: '2025-03-01', au: '2026-01-01' });
    assert.equal(cross.summary.total, 15000);

    const expected = {
      jour: ['2026-03-04', '2026-03-04'],
      semaine: ['2026-03-02', '2026-03-08'],
      mois: ['2026-03-01', '2026-03-31'],
      annee: ['2026-01-01', '2026-12-31'],
    };
    for (const [periode, range] of Object.entries(expected)) {
      const s = await get({ periode });
      assert.deepEqual([s.f.du, s.f.au], range);
    }
    const march = await get({ periode: 'mois' });
    assert.deepEqual([march.previous.du, march.previous.au, march.previous.total], ['2026-02-01', '2026-02-28', 1000]);
    assert.equal(march.previous.totalChange, 1700);
    const day = await get({ periode: 'jour' });
    assert.equal(day.timeline.points.length, 1);
  });

  it('normalise les personnes et regroupe les soins', () => {
    assert.equal(stats.personKey('CAP.Élise Test (épouse de Bob)'), stats.personKey('elise  test'));
    for (const rank of ['Caporal-chef ', 'C/C ', 'Sergent-chef ', 'Sgt.', 'Sous-lieutenant ', 'Adjudant ']) {
      assert.equal(stats.personKey(rank + 'Élise Test'), 'elise test', rank);
    }
    assert.equal(stats.personKey('Capucine Test'), 'capucine test');
    assert.equal(stats.stripRank('Caporal Élise Test').name, 'Élise Test');
    assert.equal(stats.careType({ consultation: 'Consultation — changement d’appareil' }), 'Orthodontie / appareils');
    assert.equal(stats.careType({ consultation: '', imagerie: 'RADIO' }), 'Radio');
    assert.equal(stats.careType({ consultation: 'C/S +radio' }), 'Radio');
    assert.equal(stats.careType({ consultation: '' }), 'Non précisé');
  });

  it('affiche la page et ses liens sans modifier les données', async () => {
    const snapshot = async () => JSON.stringify([
      await db.prepare('SELECT * FROM receipt_ledger ORDER BY id').all(),
      await db.prepare('SELECT * FROM receipt_ledger_years ORDER BY id').all(),
      await db.prepare('SELECT * FROM patients ORDER BY id').all(),
    ]);
    const beforeData = await snapshot();
    for (const path of [
      '/recus/statistiques', '/recus/statistiques?annee=2024', '/recus/statistiques?annee=toutes',
      '/recus/statistiques?periode=jour&ref=2026-01-02', '/recus/statistiques?du=2030-01-01',
    ]) {
      const page = await agent.get(path);
      assert.equal(page.status, 200, path);
      assert.ok(page.text.includes('<h1>Statistiques facturation</h1>'));
      assert.ok(page.text.includes('href="/statistiques"'));
      assert.ok(page.text.includes('href="/recus/comparaison"'));
      for (const id of ['rs-revenue', 'rs-counts', 'rs-care', 'rs-amounts', 'rs-sections', 'rs-days']) {
        assert.ok(page.text.includes('id="' + id + '"'), id);
      }
      assert.doesNotMatch(page.text, /NaN|Infinity/);
    }
    for (const path of ['/recus', '/recus/anciens', '/recus/2025', '/recus/2024', '/recus/comparaison']) {
      const page = await agent.get(path);
      assert.equal(page.status, 200);
      assert.ok(page.text.includes('href="/recus/statistiques'));
    }
    for (const q of ['du=2026-02-30', 'du=2026-03-02&au=2026-03-01', 'du[]=2026-01-01', 'annee=abc']) {
      const page = await agent.get('/recus/statistiques?' + q);
      assert.equal(page.status, 400, q);
      assert.ok(page.text.includes('role="alert"'));
    }
    assert.equal((await request(app).get('/recus/statistiques')).status, 302);
    assert.equal(await snapshot(), beforeData);
  });

  it('reflète immédiatement les nouveaux reçus', async () => {
    await add('2026-03-05', 'nouveau', 'Nouvelle Personne', 5000);
    assert.equal((await get()).summary.total, 30000);
  });
});
