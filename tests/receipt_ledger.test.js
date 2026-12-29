'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepareEnv, loadApp, extractCsrf, login } = require('./helpers');

prepareEnv();

const ledger = require('../src/services/receiptLedger');

describe('Privé Garde-Côtes (/recus)', () => {
  let app;
  let db;
  let agent;
  let csrf;
  let patientsBefore;

  async function snapshotPatients() {
    const rows = await db.prepare('SELECT * FROM patients ORDER BY id').all();
    return JSON.stringify(rows);
  }

  before(async () => {
    ({ app, db } = await loadApp());
    agent = request.agent(app);
    await login(request, agent);
    const page = await agent.get('/recus');
    csrf = extractCsrf(page.text);
    patientsBefore = await snapshotPatients();
  });

  after(async () => {
    const { closeDb } = require('../src/db');
    await closeDb();
  });

  it('crée la table receipt_ledger indépendante des patients', async () => {
    const cols = await db.prepare('PRAGMA table_info(receipt_ledger)').all();
    const names = cols.map((c) => c.name);
    for (const expected of ['id', 'receipt_date', 'receipt_number', 'patient_name', 'consultation', 'examen', 'imagerie',
      'amount_djf', 'practitioner', 'status', 'notes', 'created_at', 'updated_at']) {
      assert.ok(names.includes(expected), 'colonne manquante : ' + expected);
    }
    const fks = await db.prepare('PRAGMA foreign_key_list(receipt_ledger)').all();
    assert.equal(fks.length, 0);
  });

  it('affiche la page avec le menu, les colonnes et le formulaire', async () => {
    const page = await agent.get('/recus');
    assert.equal(page.status, 200);
    assert.match(page.text, /href="\/recus"[^>]*>Privé Garde-Côtes</);
    assert.match(page.text, /<title>[^<]*Privé Garde-Côtes[^<]*<\/title>/);
    assert.match(page.text, /<h2>Privé Garde-Côtes<\/h2>/);
    assert.match(page.text, /<h2 class="ledger-print-title">Privé Garde-Côtes<\/h2>/);
    assert.doesNotMatch(page.text, /Registre des reçus/);
    assert.match(page.text, /Nombre de reçus/);
    assert.match(page.text, /Total réglé \(DJF\)/);
    assert.match(page.text, /Total à encaisser \(DJF\)/);
    assert.match(page.text, /Total général \(DJF\)/);
    for (const col of ['Date', 'N° de reçu', 'Nom', 'Consultation', 'Examen', 'Imagerie', 'Montant (DJF)', 'Praticien', 'Statut', 'Actions']) {
      assert.ok(page.text.includes('<th' ) && page.text.includes('>' + col + '</th>'), 'colonne ' + col);
    }
    assert.match(page.text, /action="\/recus"/);
    assert.match(page.text, /window\.print\(\)/);
    assert.match(page.text, /\/recus\/export\.csv/);
  });

  it('exige une connexion', async () => {
    const res = await request(app).get('/recus');
    assert.equal(res.status, 302);
  });

  let id0836;
  it('ajoute un reçu via le formulaire', async () => {
    const res = await agent.post('/recus').type('form').send({
      _csrf: csrf,
      receipt_date: '2026-12-05',
      receipt_number: '0836',
      patient_name: 'Idil Rayale Ibrahim',
      consultation: "Changement d'appareil",
      examen: '',
      imagerie: '',
      amount_djf: '5000',
      practitioner: 'Dr Omar',
      status: 'regle',
    });
    assert.equal(res.status, 302);
    const row = await db.prepare("SELECT * FROM receipt_ledger WHERE receipt_number = '0836'").get();
    assert.ok(row);
    id0836 = row.id;
    assert.equal(row.patient_name, 'Idil Rayale Ibrahim');
    assert.equal(row.consultation, "Changement d'appareil");
    assert.equal(row.amount_djf, 5000);
    assert.equal(row.practitioner, 'Dr Omar');
    assert.equal(row.status, 'regle');

    const page = await agent.get('/recus');
    assert.match(page.text, /Idil Rayale Ibrahim/);
    assert.match(page.text, /05\/12\/2026/);
    assert.match(page.text, /ledger-badge-paid/);
  });

  it('refuse un doublon (même N°, même nom, même date)', async () => {
    await agent.post('/recus').type('form').send({
      _csrf: csrf, receipt_date: '05/12/2026', receipt_number: '0836', patient_name: 'Idil Rayale Ibrahim', amount_djf: '5000',
    });
    const count = await db.prepare("SELECT COUNT(*) AS n FROM receipt_ledger WHERE receipt_number = '0836'").get();
    assert.equal(count.n, 1);
  });

  it('refuse un reçu sans nom', async () => {
    await agent.post('/recus').type('form').send({ _csrf: csrf, receipt_date: '2026-12-06', receipt_number: '0837', patient_name: '' });
    const count = await db.prepare("SELECT COUNT(*) AS n FROM receipt_ledger WHERE receipt_number = '0837'").get();
    assert.equal(count.n, 0);
  });

  it('bascule le statut Réglé / À encaisser', async () => {
    await agent.post('/recus').type('form').send({
      _csrf: csrf, receipt_date: '2026-12-10', receipt_number: '0840', patient_name: 'Test Patient',
      consultation: 'Consultation', examen: 'Panoramique', imagerie: '', amount_djf: '3000', status: 'a_encaisser',
    });
    let row = await db.prepare("SELECT * FROM receipt_ledger WHERE receipt_number = '0840'").get();
    assert.equal(row.status, 'a_encaisser');
    assert.equal(row.examen, 'Panoramique');
    let page = await agent.get('/recus');
    assert.match(page.text, /ledger-badge-due/);
    assert.match(page.text, /À encaisser/);

    await agent.post('/recus/' + row.id + '/statut').type('form').send({ _csrf: csrf });
    row = await db.prepare('SELECT * FROM receipt_ledger WHERE id = ?').get(row.id);
    assert.equal(row.status, 'regle');
    await agent.post('/recus/' + row.id + '/statut').type('form').send({ _csrf: csrf });
    row = await db.prepare('SELECT * FROM receipt_ledger WHERE id = ?').get(row.id);
    assert.equal(row.status, 'a_encaisser');
  });

  it('filtre par recherche et par mois, et calcule les totaux', async () => {
    const all = await ledger.listReceipts(db, {});
    assert.equal(all.summary.count, 2);
    assert.equal(all.summary.totalRegle, 5000);
    assert.equal(all.summary.totalAEncaisser, 3000);
    assert.equal(all.summary.totalGeneral, 8000);
    const search = await agent.get('/recus?q=Idil');
    assert.match(search.text, /Idil Rayale Ibrahim/);
    assert.doesNotMatch(search.text, /Test Patient/);
    const byMonth = await ledger.listReceipts(db, { mois: '2026-11' });
    assert.equal(byMonth.rows.length, 0);
  });

  it('exporte un CSV Excel français (BOM UTF-8, séparateur ;)', async () => {
    const res = await agent.get('/recus/export.csv');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/csv/);
    assert.match(res.headers['content-disposition'], /attachment/);
    const body = res.text;
    assert.equal(body.charCodeAt(0), 0xfeff);
    const lines = body.slice(1).trim().split('\r\n');
    assert.equal(lines[0], 'Date;N° de reçu;Nom;Consultation;Examen;Imagerie;Montant (DJF);Praticien;Statut;Notes;Catégorie');
    assert.ok(lines.some((l) => l.startsWith("05/12/2026;0836;Idil Rayale Ibrahim;Changement d'appareil;;;5000;Dr Omar;Réglé;")));
  });

  it('importe un CSV en évitant les doublons', async () => {
    const csv = "date,numero_recu,nom,consultation,examen,imagerie,montant_djf,praticien,statut\n"
      + "2026-12-05,0836,Idil Rayale Ibrahim,Changement d'appareil,,,5000,Dr Omar,Réglé\n"
      + "2026-12-12,0841,Autre Nom,Consultation,Examen clinique,,7000,Dr Omar,À encaisser\n";
    const report = await ledger.importCsvText(db, csv);
    assert.equal(report.inserted, 1);
    assert.equal(report.skipped, 1);
    const again = await ledger.importCsvText(db, csv);
    assert.equal(again.inserted, 0);
    const row = await db.prepare("SELECT * FROM receipt_ledger WHERE receipt_number = '0841'").get();
    assert.equal(row.status, 'a_encaisser');
    assert.equal(row.examen, 'Examen clinique');
  });

  it('trie par date croissante puis par N° de reçu croissant (page et export CSV)', async () => {
    // Insertion volontairement dans le désordre : date plus récente d'abord, N° plus grand avant plus petit.
    const extra = [
      ['2026-12-23', '0846', 'Tri Wahib Hussein Hassan'],
      ['2026-12-14', '0845', 'Tri Nema Mohamed Batal'],
      ['2026-12-08', '0839', 'Tri Huit Decembre'],
      ['2026-12-14', '0844', 'Tri Mustafa Mahmoud Ragueh'],
      ['', '0850', 'Tri Sans Date'],
    ];
    for (const [d, n, name] of extra) {
      await db.prepare('INSERT INTO receipt_ledger (receipt_date, receipt_number, patient_name, amount_djf) VALUES (?, ?, ?, 1000)')
        .run(d, n, name);
    }
    // Reçus présents : 0836 (05/12), 0840 (10/12), 0841 (12/12) + ceux ci-dessus.
    const expected = ['0836', '0839', '0840', '0841', '0844', '0845', '0846', '0850'];

    const listed = await ledger.listReceipts(db, {});
    assert.deepEqual(listed.rows.map((r) => r.receipt_number), expected);
    const dates = listed.rows.filter((r) => r.receipt_date).map((r) => r.receipt_date);
    assert.deepEqual(dates, [...dates].sort());
    assert.equal(listed.rows[listed.rows.length - 1].patient_name, 'Tri Sans Date');

    const page = await agent.get('/recus');
    assert.equal(page.status, 200);
    const pageOrder = [...page.text.matchAll(/Tri [A-Za-z ]+|Idil Rayale Ibrahim|Test Patient|Autre Nom/g)].map((m) => m[0]);
    const pageIdx = expected.map((n) => {
      const row = listed.rows.find((r) => r.receipt_number === n);
      return pageOrder.indexOf(row.patient_name);
    });
    assert.ok(pageIdx.every((v) => v >= 0), 'tous les reçus affichés : ' + JSON.stringify(pageOrder));
    assert.deepEqual(pageIdx, [...pageIdx].sort((a, b) => a - b), 'ordre de la page');

    const csv = await agent.get('/recus/export.csv');
    const csvNumbers = csv.text.slice(1).trim().split('\r\n').slice(1).map((l) => l.split(';')[1]);
    assert.deepEqual(csvNumbers, expected);

    await db.prepare("DELETE FROM receipt_ledger WHERE patient_name LIKE 'Tri %'").run();
  });

  it('supprime un reçu', async () => {
    const row = await db.prepare("SELECT * FROM receipt_ledger WHERE receipt_number = '0840'").get();
    const res = await agent.post('/recus/' + row.id + '/supprimer').type('form').send({ _csrf: csrf });
    assert.equal(res.status, 302);
    const gone = await db.prepare('SELECT * FROM receipt_ledger WHERE id = ?').get(row.id);
    assert.equal(gone, undefined);
  });

  it('ne touche jamais la table patients', async () => {
    assert.equal(await snapshotPatients(), patientsBefore);
  });

  it('garde l’impression des reçus de facturation /recus/:id/imprimer', async () => {
    const res = await agent.get('/recus/999999/imprimer');
    assert.equal(res.status, 404);
    assert.match(res.text, /Reçu introuvable/);
  });
});
