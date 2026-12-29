'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { prepareEnv, loadApp, extractCsrf, login } = require('./helpers');

prepareEnv();
const ledger = require('../src/services/receiptLedger');

describe('Catégories nouveaux et anciens reçus', () => {
  let db, agent, csrf;

  function section(html, key) {
    const start = html.indexOf('id="ledger-' + key + '"');
    assert.ok(start >= 0, 'tableau ' + key);
    return html.slice(start, html.indexOf('</section>', start));
  }
  function numbers(html) {
    const body = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
    return [...body.matchAll(/<tr>\s*<td>([^<]*)<\/td>\s*<td>([^<]*)<\/td>/g)].map((m) => m[1]);
  }

  before(async () => {
    let app;
    ({ app, db } = await loadApp());
    agent = request.agent(app);
    await login(request, agent);
    csrf = extractCsrf((await agent.get('/recus')).text);
  });
  after(async () => { await require('../src/db').closeDb(); });

  it('migre une ancienne table sans perdre les reçus et classe tout en nouveau', async () => {
    await db.exec('ALTER TABLE receipt_ledger DROP COLUMN category');
    await db.prepare("INSERT INTO receipt_ledger (receipt_date, receipt_number, patient_name, amount_djf) VALUES ('2026-06-04', '1001', 'Exemple Existant', 10000)").run();
    const beforeRow = await db.prepare("SELECT * FROM receipt_ledger WHERE receipt_number = '1001'").get();
    const { migrate, ensureReceiptLedger } = require('../src/db');
    await migrate(db);
    await ensureReceiptLedger(db);
    const col = (await db.prepare('PRAGMA table_info(receipt_ledger)').all()).find((c) => c.name === 'category');
    assert.equal(col.type, 'TEXT');
    assert.equal(col.notnull, 1);
    assert.equal(col.dflt_value, "'nouveau'");
    const afterRow = { ...await db.prepare("SELECT * FROM receipt_ledger WHERE receipt_number = '1001'").get() };
    assert.equal(afterRow.category, 'nouveau');
    delete afterRow.category;
    assert.deepEqual(afterRow, { ...beforeRow });
  });

  it('affiche le tableau ancien même vide et propose les nouveaux reçus par défaut', async () => {
    const page = await agent.get('/recus');
    const old = await agent.get('/recus/anciens');
    assert.equal(page.status, 200);
    assert.equal(old.status, 200);
    assert.ok(page.text.includes('Nouveaux reçus enregistrés'));
    assert.doesNotMatch(page.text, /id="ledger-ancien"/);
    assert.doesNotMatch(old.text, /id="ledger-nouveau"/);
    assert.match(section(old.text, 'ancien'), /Aucun reçu enregistré/);
    assert.match(section(old.text, 'ancien'), /0 reçu/);
    assert.match(page.text, /<input type="hidden" name="category" value="nouveau">/);
    assert.match(old.text, /<input type="hidden" name="category" value="ancien">/);
    assert.match(page.text, /href="\/recus" class="nav-billing-purple active"/);
    assert.match(page.text, /href="\/recus\/anciens" class="nav-billing-old ">Privé Garde-Côtes 2026 \(anciens\)</);
    assert.match(old.text, /href="\/recus" class="nav-billing-purple "/);
    assert.match(old.text, /href="\/recus\/anciens" class="nav-billing-old active"/);
    assert.match(old.text, /<h1>Privé Garde-Côtes 2026 — Anciens reçus enregistrés<\/h1>/);
    assert.match(old.text, /<body class="old-ledger-page">/);
    assert.doesNotMatch(old.text, /class="[^"]*billing-garde/);
  });

  it('enregistre la catégorie choisie dans le formulaire', async () => {
    await agent.post('/recus/anciens').type('form').send({
      _csrf: csrf, receipt_date: '2026-03-10', receipt_number: '58', patient_name: 'Exemple Ancien',
      consultation: 'Commun', amount_djf: '2000', status: 'regle', category: 'ancien',
    });
    await agent.post('/recus').type('form').send({
      _csrf: csrf, receipt_date: '2026-03-11', receipt_number: '200', patient_name: 'Exemple Nouveau',
      consultation: 'Commun', amount_djf: '3000', status: 'regle',
    });
    const rows = await db.prepare("SELECT receipt_number, category FROM receipt_ledger WHERE receipt_number IN ('58','200') ORDER BY receipt_number").all();
    assert.deepEqual(rows.map((r) => [r.receipt_number, r.category]), [['200', 'nouveau'], ['58', 'ancien']]);
    assert.equal(ledger.validateReceipt({ receipt_date: '2026-03-10', receipt_number: 'X', patient_name: 'Exemple', category: 'autre' }).ok, false);
  });

  it('importe la catégorie, accepte un ancien reçu sans date et évite les doublons', async () => {
    const csv = [
      'Date;N° de reçu;Nom;Consultation;Montant (DJF);Statut;Catégorie',
      ';1138;Exemple Sans Date;;5000;Réglé;Anciens reçus',
      '31.03.26;1012;Exemple Mars;Commun;1000;Réglé;ancien',
      '2026-03-10;8;Exemple Meme Jour;Commun;4000;À encaisser;ancien',
      '2026-03-12;9;Exemple Import Nouveau;Commun;500;Réglé;',
    ].join('\n');
    const report = await ledger.importCsvText(db, csv);
    assert.equal(report.invalid.length, 0);
    assert.equal(report.inserted, 4);
    const again = await ledger.importCsvText(db, csv);
    assert.equal(again.inserted, 0);
    assert.equal(again.skipped, 4);
    const undated = await db.prepare("SELECT * FROM receipt_ledger WHERE receipt_number = '1138'").get();
    assert.equal(undated.receipt_date, '');
    assert.equal(undated.category, 'ancien');
    assert.equal((await db.prepare("SELECT receipt_date FROM receipt_ledger WHERE receipt_number = '1012'").get()).receipt_date, '2026-03-31');

    const exported = await agent.get('/recus/anciens/export.csv');
    const freshExport = await agent.get('/recus/export.csv');
    assert.equal(exported.status, 200);
    assert.equal(freshExport.status, 200);
    const parsed = ledger.parseCsv(exported.text);
    const parsedFresh = ledger.parseCsv(freshExport.text);
    assert.equal(parsed.find((r) => r.n_de_recu === '1138').date, '');
    assert.ok(parsed.every((r) => r.categorie === 'Anciens reçus'));
    assert.ok(parsedFresh.every((r) => r.categorie === 'Nouveaux reçus'));
    assert.deepEqual(parsed.map((r) => r.n_de_recu), ['8', '58', '1012', '1138']);
    assert.deepEqual(parsedFresh.map((r) => r.n_de_recu), ['9', '200', '1001']);
    assert.equal(ledger.receiptFromCsvRow(parsed.find((r) => r.n_de_recu === '1138')).data.category, 'ancien');
  });

  it('trie chaque tableau par numéro puis date et applique les filtres aux deux', async () => {
    const page = await agent.get('/recus');
    const oldPage = await agent.get('/recus/anciens');
    assert.equal(page.status, 200);
    assert.equal(oldPage.status, 200);
    assert.match(page.text, /<section class="card ledger-table-card billing-garde" id="ledger-nouveau">/);
    assert.match(oldPage.text, /<section class="card ledger-table-card ledger-old" id="ledger-ancien">/);
    const fresh = section(page.text, 'nouveau');
    const old = section(oldPage.text, 'ancien');
    assert.deepEqual(numbers(fresh), ['9', '200', '1001']);
    assert.deepEqual(numbers(old), ['8', '58', '1012', '1138']);
    assert.equal(fresh.slice(fresh.indexOf('<thead>'), fresh.indexOf('</thead>')), old.slice(old.indexOf('<thead>'), old.indexOf('</thead>')));
    assert.match(old, /4 reçus/);
    assert.match(old, /12.?000 DJF/);
    assert.match(fresh, /13.?500 DJF/);
    assert.doesNotMatch(page.text, /Invalid Date/);

    for (const [base, key] of [['/recus', 'nouveau'], ['/recus/anciens', 'ancien']]) {
      for (const query of ['q=Commun', 'mois=2026-03']) {
        const res = await agent.get(base + '?' + query);
        assert.equal(res.status, 200);
        section(res.text, key);
      }
    }
    const search = await agent.get('/recus?q=Commun');
    const oldSearch = await agent.get('/recus/anciens?q=Commun');
    assert.deepEqual(numbers(section(search.text, 'nouveau')), ['9', '200']);
    assert.deepEqual(numbers(section(oldSearch.text, 'ancien')), ['8', '58', '1012']);
    const month = await agent.get('/recus?mois=2026-03');
    assert.deepEqual(numbers(section(month.text, 'nouveau')), ['9', '200']);
    const due = await agent.get('/recus?statut=a_encaisser');
    const oldDue = await agent.get('/recus/anciens?statut=a_encaisser');
    assert.deepEqual(numbers(section(due.text, 'nouveau')), []);
    assert.deepEqual(numbers(section(oldDue.text, 'ancien')), ['8']);

    const freshData = await ledger.listReceipts(db, {}, 'nouveau');
    const oldData = await ledger.listReceipts(db, {}, 'ancien');
    assert.deepEqual(freshData.months, ['2026-06', '2026-03']);
    assert.deepEqual(oldData.months, ['2026-03']);
    assert.equal(freshData.summary.totalGeneral, 13500);
    assert.equal(oldData.summary.totalGeneral, 12000);
    assert.equal(oldData.summary.totalAEncaisser, 4000);
    assert.equal(oldData.summary.totalRegle, 8000);

    const exported = await agent.get('/recus/export.csv?q=Commun');
    const oldExported = await agent.get('/recus/anciens/export.csv?q=Commun');
    assert.deepEqual(ledger.parseCsv(exported.text).map((r) => r.n_de_recu), ['9', '200']);
    assert.deepEqual(ledger.parseCsv(oldExported.text).map((r) => r.n_de_recu), ['8', '58', '1012']);

    const invalid = await agent.post('/recus/anciens').type('form').send({ _csrf: csrf, receipt_number: '777', patient_name: '' });
    assert.equal(invalid.headers.location, '/recus/anciens');
    const fixedCategory = await agent.post('/recus').type('form').send({
      _csrf: csrf, receipt_date: '2026-03-10', receipt_number: '778', patient_name: 'Exemple Fixe', category: 'ancien',
    });
    assert.equal(fixedCategory.headers.location, '/recus');
    assert.equal((await db.prepare("SELECT category FROM receipt_ledger WHERE receipt_number='778'").get()).category, 'nouveau');

    const oldRow = await db.prepare("SELECT id FROM receipt_ledger WHERE receipt_number='1138'").get();
    const status = await agent.post('/recus/' + oldRow.id + '/statut').type('form').send({ _csrf: csrf, q: 'Exemple' });
    assert.equal(status.headers.location, '/recus/anciens?q=Exemple');
    const removed = await agent.post('/recus/' + oldRow.id + '/supprimer').type('form').send({ _csrf: csrf, page_category: 'ancien' });
    assert.equal(removed.headers.location, '/recus/anciens');
    const newRow = await db.prepare("SELECT id FROM receipt_ledger WHERE receipt_number='778'").get();
    assert.equal((await agent.post('/recus/' + newRow.id + '/statut').type('form').send({ _csrf: csrf })).headers.location, '/recus');
    assert.equal((await agent.post('/recus/' + newRow.id + '/supprimer').type('form').send({ _csrf: csrf })).headers.location, '/recus');

    const { ensureReceiptLedger } = require('../src/db');
    await ensureReceiptLedger(db);
    assert.equal((await db.prepare("SELECT category FROM receipt_ledger WHERE receipt_number='58'").get()).category, 'ancien');
    const css = fs.readFileSync(path.join(__dirname, '../public/css/app.css'), 'utf8');
    assert.match(css, /\.ledger-old table thead th \{\s*background: #facc15;/);
    assert.match(css, /\.ledger-old table tbody td \{ background: #fef9c3;/);
  });
});
