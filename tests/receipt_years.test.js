'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepareEnv, loadApp, extractCsrf, login } = require('./helpers');

prepareEnv();
const ledger = require('../src/services/receiptLedger');

describe('Reçus Privé Garde-Côtes par année', () => {
  let app, db, agent, csrf;
  const add = async (base, data) => agent.post(base).type('form').send({
    _csrf: csrf, patient_name: 'Exemple Commun', consultation: 'Consultation',
    amount_djf: '5000', status: 'regle', ...data,
  });
  const csvNums = (res) => ledger.parseCsv(res.text).map((r) => r.n_de_recu);

  before(async () => {
    ({ app, db } = await loadApp());
    agent = request.agent(app);
    await login(request, agent);
    csrf = extractCsrf((await agent.get('/recus')).text);
  });
  after(async () => { await require('../src/db').closeDb(); });

  it('permet les mêmes numéros dans des années différentes et refuse les doublons de la même année', async () => {
    const data = (date, category) => ledger.validateReceipt({
      receipt_date: date, receipt_number: '165', patient_name: 'Exemple Identique', amount_djf: 1000, category,
    }).data;
    // Même les trois autres champs identiques ne bloquent pas une autre année.
    assert.equal((await ledger.insertReceipt(db, data('2024-05-01', '2024'))).inserted, true);
    const same = { ...data('2024-05-01', '2024'), category: 'nouveau' };
    assert.equal((await ledger.insertReceipt(db, same)).inserted, true);
    assert.equal((await ledger.insertReceipt(db, data('2025-05-01', '2025'))).inserted, true);
    assert.equal((await ledger.insertReceipt(db, data('2024-05-01', '2024'))).inserted, false);
    await assert.rejects(async () => db.prepare(
      "INSERT INTO receipt_ledger_years (receipt_date, receipt_number, patient_name, category) VALUES ('2024-05-01','165','Exemple Identique','2024')"
    ).run());
    await db.exec('DELETE FROM receipt_ledger; DELETE FROM receipt_ledger_years;');
    await assert.rejects(async () => ledger.insertReceipt(db, { ...data('2024-05-01','2024'), category: 'inconnue' }));
    await assert.rejects(async () => ledger.listReceipts(db, {}, 'inconnue'));
  });

  it('affiche et exporte chaque année séparément, avec ses couleurs et son ordre numérique', async () => {
    await add('/recus', { receipt_date: '2026-02-01', receipt_number: '165', amount_djf: '7000' });
    await add('/recus/anciens', { receipt_date: '2026-01-01', receipt_number: '471', amount_djf: '3000' });
    await add('/recus/2024', { receipt_date: '2024-12-24', receipt_number: '239+115', amount_djf: '14000' });
    await add('/recus/2024', { receipt_date: '2024-06-05', receipt_number: '1000', amount_djf: '1000' });
    await add('/recus/2024', { receipt_date: '05/06/2024', receipt_number: '58', amount_djf: '2000' });
    await add('/recus/2025', { receipt_date: '2025-02-01', receipt_number: '165', amount_djf: '4000', patient_name: 'Autre Exemple' });
    await add('/recus/2025', { receipt_date: '2024-02-01', receipt_number: '999', amount_djf: '4000' });

    for (const [year, color, expected, total] of [
      ['2025', '#166534', ['165'], 4000],
      ['2024', '#1d4ed8', ['58', '239+115', '1000'], 17000],
    ]) {
      const page = await agent.get('/recus/' + year);
      assert.equal(page.status, 200);
      assert.ok(page.text.includes('<h1>Privé Garde-Côtes ' + year + '</h1>'));
      assert.match(page.text, new RegExp('href="/recus/' + year + '" class="nav-ledger-year active" style="--year-color: ' + color));
      assert.ok(page.text.includes('<body class="year-ledger-page"'));
      assert.match(page.text, /<th>N° de reçu<\/th>\s*<th>Date<\/th>/);
      assert.ok(page.text.includes('href="/recus/comparaison"'));
      const exp = await agent.get('/recus/' + year + '/export.csv');
      assert.equal(exp.status, 200);
      assert.deepEqual(csvNums(exp), expected);
      assert.ok(ledger.parseCsv(exp.text).every((r) => r.categorie === 'Privé Garde-Côtes ' + year));
      const data = await ledger.listReceipts(db, {}, year);
      assert.equal(data.summary.totalGeneral, total);
      assert.ok(data.months.every((m) => m.startsWith(year)));
      const again = await ledger.importCsvText(db, exp.text);
      assert.equal(again.inserted, 0);
      assert.equal(again.skipped, expected.length);
    }
    assert.deepEqual(csvNums(await agent.get('/recus/2024/export.csv?mois=2024-06')), ['58', '1000']);
    assert.deepEqual(csvNums(await agent.get('/recus/2025/export.csv?q=Autre')), ['165']);
    assert.deepEqual(csvNums(await agent.get('/recus/export.csv')), ['165']);
    assert.deepEqual(csvNums(await agent.get('/recus/anciens/export.csv')), ['471']);
    assert.equal((await ledger.listReceipts(db, {}, 'nouveau')).summary.totalGeneral, 7000);
    assert.equal((await ledger.listReceipts(db, {}, 'ancien')).summary.totalGeneral, 3000);
    const current = await agent.get('/recus');
    assert.doesNotMatch(current.text, /Autre Exemple/);
    assert.ok(current.text.includes('/recus/2025') && current.text.includes('/recus/2024'));
  });

  it('recherche et compare toutes les années et affiche les liens sur le tableau de bord', async () => {
    const res = await agent.get('/recus/comparaison?q=65');
    assert.equal(res.status, 200);
    const byNumber = await ledger.compareYears(db, '165');
    assert.deepEqual(byNumber.years.map((y) => [y.year, y.count, y.total]), [[2026,1,7000],[2025,1,4000],[2024,0,0]]);
    const byName = await ledger.compareYears(db, 'exemple commun');
    assert.deepEqual(byName.years.map((y) => [y.year, y.count, y.total]), [[2026,2,10000],[2025,0,0],[2024,3,17000]]);
    assert.deepEqual(byName.years[2].months[5], { count: 2, total: 3000 });
    const all = await agent.get('/recus/comparaison');
    assert.equal(all.status, 200);
    assert.ok(all.text.includes('id="compare-months"'));
    assert.equal((await request(app).get('/recus/comparaison')).status, 302);
    const dash = await agent.get('/');
    assert.equal(dash.status, 200);
    const start = dash.text.indexOf('ledger-dashboard-links');
    assert.ok(start >= 0);
    const links = dash.text.slice(start, dash.text.indexOf('</section>', start));
    for (const url of ['/recus/2025','/recus/2024','/recus/comparaison']) assert.ok(links.includes('href="' + url + '"'));
  });

  it('modifie et supprime uniquement le reçu de l’année choisie', async () => {
    const beforeRows = await db.prepare('SELECT * FROM receipt_ledger ORDER BY id').all();
    const row = await db.prepare("SELECT * FROM receipt_ledger_years WHERE category='2025'").get();
    const wrong = await agent.post('/recus/2024/' + row.id + '/supprimer').type('form').send({ _csrf: csrf });
    assert.equal(wrong.headers.location, '/recus/2024');
    const status = await agent.post('/recus/2025/' + row.id + '/statut').type('form').send({ _csrf: csrf, q: '165' });
    assert.equal(status.headers.location, '/recus/2025?q=165');
    const del = await agent.post('/recus/2025/' + row.id + '/supprimer').type('form').send({ _csrf: csrf });
    assert.equal(del.headers.location, '/recus/2025');
    await require('../src/db').ensureReceiptLedger(db);
    assert.deepEqual(await db.prepare('SELECT * FROM receipt_ledger ORDER BY id').all(), beforeRows);
  });
});
