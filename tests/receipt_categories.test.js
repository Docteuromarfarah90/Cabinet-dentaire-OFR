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
    return [...body.matchAll(/<tr>\s*<td>([^<]*)<\/td>\s*<td>([^<]*)<\/td>/g)].map((m) => m[2]);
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
    await db.prepare("INSERT INTO receipt_ledger (receipt_date, receipt_number, patient_name, amount_djf) VALUES ('2026-06-04', 'T001', 'Exemple Existant', 10000)").run();
    const beforeRow = await db.prepare("SELECT * FROM receipt_ledger WHERE receipt_number = 'T001'").get();
    const { migrate, ensureReceiptLedger } = require('../src/db');
    await migrate(db);
    await ensureReceiptLedger(db);
    const col = (await db.prepare('PRAGMA table_info(receipt_ledger)').all()).find((c) => c.name === 'category');
    assert.equal(col.type, 'TEXT');
    assert.equal(col.notnull, 1);
    assert.equal(col.dflt_value, "'nouveau'");
    const afterRow = { ...await db.prepare("SELECT * FROM receipt_ledger WHERE receipt_number = 'T001'").get() };
    assert.equal(afterRow.category, 'nouveau');
    delete afterRow.category;
    assert.deepEqual(afterRow, { ...beforeRow });
  });

  it('affiche le tableau ancien même vide et propose les nouveaux reçus par défaut', async () => {
    const page = await agent.get('/recus');
    assert.equal(page.status, 200);
    assert.ok(page.text.indexOf('Nouveaux reçus enregistrés') < page.text.indexOf('Anciens reçus enregistrés'));
    assert.ok(page.text.includes('Anciens reçus enregistrés'));
    assert.match(section(page.text, 'ancien'), /Aucun reçu enregistré/);
    assert.match(section(page.text, 'ancien'), /0 reçu/);
    assert.match(page.text, /<option value="nouveau" selected>Nouveaux reçus<\/option>/);
    assert.match(page.text, /<option value="ancien">Anciens reçus<\/option>/);
  });

  it('enregistre la catégorie choisie dans le formulaire', async () => {
    await agent.post('/recus').type('form').send({
      _csrf: csrf, receipt_date: '2026-03-10', receipt_number: 'T010', patient_name: 'Exemple Ancien',
      consultation: 'Commun', amount_djf: '2000', status: 'regle', category: 'ancien',
    });
    await agent.post('/recus').type('form').send({
      _csrf: csrf, receipt_date: '2026-03-11', receipt_number: 'T011', patient_name: 'Exemple Nouveau',
      consultation: 'Commun', amount_djf: '3000', status: 'regle',
    });
    const rows = await db.prepare("SELECT receipt_number, category FROM receipt_ledger WHERE receipt_number IN ('T010','T011') ORDER BY receipt_number").all();
    assert.deepEqual(rows.map((r) => [r.receipt_number, r.category]), [['T010', 'ancien'], ['T011', 'nouveau']]);
    assert.equal(ledger.validateReceipt({ receipt_date: '2026-03-10', receipt_number: 'X', patient_name: 'Exemple', category: 'autre' }).ok, false);
  });

  it('importe la catégorie, accepte un ancien reçu sans date et évite les doublons', async () => {
    const csv = [
      'Date;N° de reçu;Nom;Consultation;Montant (DJF);Statut;Catégorie',
      ';T002;Exemple Sans Date;;5000;Réglé;Anciens reçus',
      '31.03.26;T009;Exemple Mars;Commun;1000;Réglé;ancien',
      '2026-03-10;T008;Exemple Meme Jour;Commun;4000;À encaisser;ancien',
      '2026-03-12;T012;Exemple Import Nouveau;Commun;500;Réglé;',
    ].join('\n');
    const report = await ledger.importCsvText(db, csv);
    assert.equal(report.invalid.length, 0);
    assert.equal(report.inserted, 4);
    const again = await ledger.importCsvText(db, csv);
    assert.equal(again.inserted, 0);
    assert.equal(again.skipped, 4);
    const undated = await db.prepare("SELECT * FROM receipt_ledger WHERE receipt_number = 'T002'").get();
    assert.equal(undated.receipt_date, '');
    assert.equal(undated.category, 'ancien');
    assert.equal((await db.prepare("SELECT receipt_date FROM receipt_ledger WHERE receipt_number = 'T009'").get()).receipt_date, '2026-03-31');

    const exported = await agent.get('/recus/export.csv');
    assert.equal(exported.status, 200);
    const parsed = ledger.parseCsv(exported.text);
    assert.equal(parsed.find((r) => r.n_de_recu === 'T002').date, '');
    assert.equal(parsed.find((r) => r.n_de_recu === 'T002').categorie, 'Anciens reçus');
    assert.equal(parsed.find((r) => r.n_de_recu === 'T001').categorie, 'Nouveaux reçus');
    assert.equal(parsed[parsed.length - 1].n_de_recu, 'T002');
    assert.equal(ledger.receiptFromCsvRow(parsed.find((r) => r.n_de_recu === 'T002')).data.category, 'ancien');
  });

  it('trie chaque tableau par date puis numéro et applique les filtres aux deux', async () => {
    const page = await agent.get('/recus');
    assert.equal(page.status, 200);
    assert.match(page.text, /<section class="card ledger-table-card billing-garde" id="ledger-nouveau">/);
    assert.match(page.text, /<section class="card ledger-table-card ledger-old" id="ledger-ancien">/);
    const fresh = section(page.text, 'nouveau');
    const old = section(page.text, 'ancien');
    assert.deepEqual(numbers(fresh), ['T011', 'T012', 'T001']);
    assert.deepEqual(numbers(old), ['T008', 'T010', 'T009', 'T002']);
    assert.equal(fresh.slice(fresh.indexOf('<thead>'), fresh.indexOf('</thead>')), old.slice(old.indexOf('<thead>'), old.indexOf('</thead>')));
    assert.match(old, /4 reçus/);
    assert.match(old, /12.?000 DJF/);
    assert.match(fresh, /13.?500 DJF/);
    assert.doesNotMatch(page.text, /Invalid Date/);

    for (const query of ['q=Commun', 'mois=2026-03']) {
      const res = await agent.get('/recus?' + query);
      assert.equal(res.status, 200);
    }
    const search = await agent.get('/recus?q=Commun');
    assert.deepEqual(numbers(section(search.text, 'nouveau')), ['T011', 'T012']);
    assert.deepEqual(numbers(section(search.text, 'ancien')), ['T008', 'T010', 'T009']);
    const month = await agent.get('/recus?mois=2026-03');
    assert.deepEqual(numbers(section(month.text, 'nouveau')), ['T011', 'T012']);
    const due = await agent.get('/recus?statut=a_encaisser');
    assert.deepEqual(numbers(section(due.text, 'nouveau')), []);
    assert.deepEqual(numbers(section(due.text, 'ancien')), ['T008']);

    const exported = await agent.get('/recus/export.csv?q=Commun');
    assert.deepEqual(ledger.parseCsv(exported.text).map((r) => r.n_de_recu), ['T008', 'T010', 'T011', 'T012', 'T009']);

    const { ensureReceiptLedger } = require('../src/db');
    await ensureReceiptLedger(db);
    assert.equal((await db.prepare("SELECT category FROM receipt_ledger WHERE receipt_number='T002'").get()).category, 'ancien');
    const css = fs.readFileSync(path.join(__dirname, '../public/css/app.css'), 'utf8');
    assert.match(css, /\.ledger-old table thead th \{\s*background: #facc15;/);
    assert.match(css, /\.ledger-old table tbody td \{ background: #fef9c3;/);
  });
});
