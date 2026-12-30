'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { prepareEnv, loadApp, extractCsrf, login } = require('./helpers');

prepareEnv();

const sites = require('../src/utils/sites');

describe('Sites Cabinet OFR (rouge) / Garde-Côtes (noir)', () => {
  let app;
  let db;
  let agent;
  const ids = {};

  before(async () => {
    ({ app, db } = await loadApp());
    agent = request.agent(app);
    await login(request, agent);
    const stamp = new Date().toISOString();
    const insert = db.prepare(`INSERT INTO patients (file_number, last_name, first_name, phone_country_code, phone_number, email, notes, profession, created_at, updated_at)
      VALUES (?, ?, ?, '+253', '77000000', ?, ?, ?, ?, ?)`);
    ids.garde = (await insert.run('DOS-00019', 'Ambassa', 'Mohamed', 'm19@example.com', 'Service des garages de la Garde-Côtes.', null, stamp, stamp)).lastInsertRowid;
    ids.ofr = (await insert.run('DOS-00021', 'Abdi Mohamed', 'Omar Khair', 'o23@example.com', 'Site : Cabinet OFR. Envoyé par Mokhtar.', null, stamp, stamp)).lastInsertRowid;
    ids.kadar = (await insert.run('DOS-00030', 'Abdellahi', 'Kadar Ali', 'k30@example.com', 'Site : Polyclinique de la Garde-Côtes — Service de Stomatologie.', 'Sous-lieutenant — Service du port de la Garde-Côtes', stamp, stamp)).lastInsertRowid;
    const appt = db.prepare(`INSERT INTO appointments (patient_id, title, type, status, start_at, end_at, notes, created_at, updated_at)
      VALUES (?, ?, 'consultation', 'planifie', ?, ?, ?, ?, ?)`);
    ids.apptGarde = (await appt.run(ids.garde, '[Garde-Côtes] Suivi orthodontie', '2026-12-28T05:00:00.000Z', '2026-12-28T05:30:00.000Z', 'Cabinet de la Garde-Côtes', stamp, stamp)).lastInsertRowid;
    ids.apptOfr = (await appt.run(ids.ofr, '[Cabinet OFR] Consultation', '2026-12-28T13:00:00.000Z', '2026-12-28T13:30:00.000Z', 'Lundi après-midi', stamp, stamp)).lastInsertRowid;
    // Anciennes lignes sans colonne site : la migration doit les remplir.
    await db.prepare('UPDATE patients SET site = NULL').run();
    await db.prepare('UPDATE appointments SET site = NULL').run();
    const { ensureSiteColumns } = require('../src/db');
    await ensureSiteColumns(db);
    ids.rxGarde = (await db.prepare(`INSERT INTO prescriptions (patient_id, prescribed_at, notes, created_at, updated_at) VALUES (?, '2026-12-28', NULL, ?, ?)`).run(ids.garde, stamp, stamp)).lastInsertRowid;
    ids.rxOfr = (await db.prepare(`INSERT INTO prescriptions (patient_id, prescribed_at, notes, created_at, updated_at) VALUES (?, '2026-12-28', NULL, ?, ?)`).run(ids.ofr, stamp, stamp)).lastInsertRowid;
  });

  after(async () => {
    const { closeDb } = require('../src/db');
    await closeDb();
  });

  it('détecte le site à partir des notes et motifs existants', () => {
    assert.equal(sites.detectSiteFromText('Site : Cabinet OFR. Envoyé par Mokhtar.'), 'ofr');
    assert.equal(sites.detectSiteFromText('[Cabinet OFR] Consultation'), 'ofr');
    assert.equal(sites.detectSiteFromText('Service des garages de la Garde-Côtes.'), 'garde_cotes');
    assert.equal(sites.detectSiteFromText('[Garde-Côtes] Suivi orthodontie — Cabinet Garde-Côtes'), 'garde_cotes');
    assert.equal(sites.detectSiteFromText('Site : Polyclinique de la Garde-Côtes — Service de Stomatologie.'),
      'garde_cotes');
    assert.equal(sites.detectSiteFromText('RAS'), null);
    assert.equal(sites.resolvePatientSite({ site: 'ofr', notes: 'Garde-Côtes' }), 'ofr');
    assert.equal(sites.resolvePatientSite({ site: null, notes: null, profession: 'Port de la Garde-Côtes' }), 'garde_cotes');
  });

  it('remplit la colonne site des anciennes fiches et rendez-vous', async () => {
    const rows = await db.prepare('SELECT id, site FROM patients WHERE id IN (?, ?, ?)').all(ids.garde, ids.ofr, ids.kadar);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r.site]));
    assert.equal(byId[ids.garde], 'garde_cotes');
    assert.equal(byId[ids.kadar], 'garde_cotes');
    assert.equal(byId[ids.ofr], 'ofr');
    const appts = await db.prepare('SELECT id, site FROM appointments WHERE id IN (?, ?)').all(ids.apptGarde, ids.apptOfr);
    const apptById = Object.fromEntries(appts.map((r) => [r.id, r.site]));
    assert.equal(apptById[ids.apptGarde], 'garde_cotes');
    assert.equal(apptById[ids.apptOfr], 'ofr');
  });

  it('affiche les patients en Prénom Nom avec badge rouge ou noir', async () => {
    const page = await agent.get('/patients?site=tous');
    assert.equal(page.status, 200);
    assert.match(page.text, /site-switcher/);
    assert.match(page.text, /Tous les sites/);
    assert.match(page.text, /Rouge = Cabinet OFR/);
    assert.match(page.text, /Noir = Garde-Côtes/);
    assert.match(page.text, /Mohamed Ambassa/);
    assert.doesNotMatch(page.text, /Ambassa Mohamed/);
    assert.match(page.text, /Kadar Ali Abdellahi/);
    assert.doesNotMatch(page.text, /Abdellahi Kadar Ali/);
    assert.match(page.text, /Omar Khair Abdi Mohamed/);
    assert.match(page.text, /site-badge site-badge-ofr/);
    assert.match(page.text, /site-badge site-badge-garde/);
    assert.match(page.text, /site-row-ofr/);
    assert.match(page.text, /site-row-garde/);
    assert.match(page.text, /<span class="patient-name patient-name-garde">Mohamed Ambassa<\/span>/);
    assert.match(page.text, /<span class="patient-name patient-name-garde">Sous-lieutenant Kadar Ali Abdellahi<\/span>/);
    assert.match(page.text, /<span class="patient-name">Omar Khair Abdi Mohamed<\/span>/);
  });

  it('filtre globalement par site et mémorise le choix en session', async () => {
    const ofr = await agent.get('/patients?site=ofr');
    assert.match(ofr.text, /Omar Khair Abdi Mohamed/);
    assert.doesNotMatch(ofr.text, /Mohamed Ambassa/);
    assert.match(ofr.text, /site-switcher-ofr/);
    // Le filtre reste actif sans paramètre ?site=
    const again = await agent.get('/agenda?vue=jour&date=2026-12-28');
    assert.match(again.text, /site-switcher-ofr/);
    assert.match(again.text, /Omar Khair Abdi Mohamed/);
    assert.doesNotMatch(again.text, /Mohamed Ambassa/);
    assert.match(again.text, /site-event-ofr|site-row-ofr/);

    const garde = await agent.get('/agenda?vue=semaine&date=2026-12-28&site=garde_cotes');
    assert.match(garde.text, /site-switcher-garde_cotes/);
    assert.match(garde.text, /Mohamed Ambassa/);
    assert.doesNotMatch(garde.text, /Omar Khair Abdi Mohamed/);
    assert.match(garde.text, /site-event-garde/);
    assert.match(garde.text, /patient-name-garde">Mohamed Ambassa/);
    const detail = await agent.get(`/patients/${ids.garde}`);
    assert.match(detail.text, /patient-name-garde">Mohamed Ambassa/);
    const detailOfr = await agent.get(`/patients/${ids.ofr}`);
    assert.match(detailOfr.text, /class="patient-name">Omar Khair Abdi Mohamed/);
    const rxList = await agent.get('/ordonnances');
    assert.match(rxList.text, /patient-name-garde">Mohamed Ambassa/);
    const dashAll = await agent.get('/?');
    assert.equal(dashAll.status, 200);

    const month = await agent.get('/agenda?vue=mois&date=2026-12-28');
    assert.doesNotMatch(month.text, /Omar Khair/);

    const dash = await agent.get('/');
    assert.match(dash.text, /site-switcher-garde_cotes/);

    await agent.get('/patients?site=tous');
    const all = await agent.get('/agenda?vue=jour&date=2026-12-28');
    assert.match(all.text, /Mohamed Ambassa/);
    assert.match(all.text, /Omar Khair Abdi Mohamed/);
  });

  it('propose le sélecteur de site sur les formulaires patient et rendez-vous', async () => {
    const pf = await agent.get('/patients/nouveau');
    assert.match(pf.text, /name="site"/);
    assert.match(pf.text, /Cabinet OFR \(Rouge\)/);
    assert.match(pf.text, /Garde-Côtes \(Noir\)/);
    const af = await agent.get('/agenda/nouveau');
    assert.match(af.text, /name="site"/);
    assert.match(af.text, /Cabinet OFR \(Rouge\)/);

    const csrf = extractCsrf(pf.text);
    const created = await agent.post('/patients').type('form').send({
      _csrf: csrf,
      first_name: 'Test',
      last_name: 'Site',
      phone_country_code: '+253',
      phone_number: '77123456',
      email: 'test.site@example.com',
      site: 'ofr',
    });
    assert.equal(created.status, 302);
    const row = await db.prepare("SELECT id, site FROM patients WHERE email = 'test.site@example.com'").get();
    assert.equal(row.site, 'ofr');
    const show = await agent.get(`/patients/${row.id}`);
    assert.match(show.text, /site-card-ofr/);
    assert.match(show.text, /site-badge-ofr/);
    assert.match(show.text, /Test Site/);
  });

  it('imprime l’en-tête selon le site du patient', async () => {
    const garde = await agent.get(`/ordonnances/${ids.rxGarde}/imprimer`);
    assert.equal(garde.status, 200);
    assert.match(garde.text, /POLYCLINIQUE DE LA GARDE-CÔTES DE DJIBOUTI/);
    assert.match(garde.text, /Service de Stomatologie de la Garde-Côtes/);
    assert.doesNotMatch(garde.text, /CABINET DENTAIRE OFR/);
    assert.match(garde.text, /site-print-garde/);
    assert.match(garde.text, /Mohamed Ambassa/);

    const ofr = await agent.get(`/ordonnances/${ids.rxOfr}/imprimer`);
    assert.equal(ofr.status, 200);
    assert.match(ofr.text, /CABINET DENTAIRE OFR/);
    assert.match(ofr.text, /Dr Omar Farah Robleh — Chirurgien-Dentiste · Djibouti/);
    assert.doesNotMatch(ofr.text, /POLYCLINIQUE DE LA GARDE-CÔTES/);
    assert.match(ofr.text, /site-print-ofr/);
  });

  it('colore les autres modules et les filtre par site', async () => {
    for (const url of ['/ordonnances', '/factures', '/traitements', '/radiologie', '/photos', '/statistiques', '/']) {
      const page = await agent.get(`${url}${url.includes('?') ? '&' : '?'}site=tous`);
      assert.equal(page.status, 200, url);
      assert.match(page.text, /site-switcher/, url);
    }
    const rx = await agent.get('/ordonnances?site=ofr');
    assert.match(rx.text, /Omar Khair Abdi Mohamed/);
    assert.doesNotMatch(rx.text, /Mohamed Ambassa/);
    assert.match(rx.text, /site-badge-ofr/);
  });
  it('applique le violet à la facturation Garde-Côtes sans changer les factures OFR, les patients ou l’agenda', async () => {
    const fs = require('fs');
    const path = require('path');
    const stamp = new Date().toISOString();
    const created = {};
    for (const key of ['garde', 'ofr']) {
      const inv = await db.prepare("INSERT INTO invoices (number, patient_id, issue_date, status, subtotal, total, created_at, updated_at) VALUES (?, ?, '2026-12-29', 'impayee', 5000, 5000, ?, ?)").run('FAC-COLOR-' + key, ids[key], stamp, stamp);
      const id = inv.lastInsertRowid;
      const pay = await db.prepare("INSERT INTO payments (invoice_id, amount, method, paid_at) VALUES (?, 1000, 'especes', ?)").run(id, stamp);
      const rec = await db.prepare('INSERT INTO receipts (number, payment_id, invoice_id, patient_id, issued_at) VALUES (?, ?, ?, ?, ?)').run('REC-COLOR-' + key, pay.lastInsertRowid, id, ids[key], stamp);
      created[key] = { id, receipt: rec.lastInsertRowid };
    }
    const list = await agent.get('/factures?site=tous');
    assert.equal(list.status, 200);
    const rows = list.text.match(/<tr class="site-row-(?:garde|ofr)[^"]*">[\s\S]*?<\/tr>/g) || [];
    const gardeRow = rows.find((row) => row.includes('FAC-COLOR-garde'));
    const ofrRow = rows.find((row) => row.includes('FAC-COLOR-ofr'));
    assert.ok(gardeRow && ofrRow);
    assert.ok(gardeRow.startsWith('<tr class="site-row-garde billing-garde billing-garde-row">'));
    assert.match(gardeRow, /<span class="patient-name patient-name-garde">Mohamed Ambassa<\/span>/);
    assert.ok(ofrRow.startsWith('<tr class="site-row-ofr">'));
    assert.doesNotMatch(ofrRow, /billing-garde/);
    for (const key of ['garde', 'ofr']) {
      const c = created[key];
      const urls = ['/factures/' + c.id, '/factures/' + c.id + '/imprimer', '/recus/' + c.receipt + '/imprimer', '/patients/' + ids[key] + '/factures/nouveau'];
      for (const url of urls) {
        const page = await agent.get(url);
        assert.equal(page.status, 200, url);
        if (key === 'garde') assert.match(page.text, /class="[^"]*\bbilling-garde\b/, url);
        else assert.doesNotMatch(page.text, /class="[^"]*billing-(?:garde|purple-topbar)/, url);
      }
    }
    const patient = await agent.get('/patients/' + ids.garde);
    assert.match(patient.text, /site-card-garde/);
    assert.match(patient.text, /site-badge site-badge-garde/);
    const agenda = await agent.get('/agenda?vue=jour&date=2026-12-28&site=tous');
    assert.equal(agenda.status, 200);
    assert.doesNotMatch(agenda.text, /class="[^"]*billing-garde/);
    const ledger = await agent.get('/recus');
    assert.match(ledger.text, /topbar billing-purple-topbar/);
    assert.match(ledger.text, /<section class="card ledger-intro no-print billing-garde">/);
    assert.match(patient.text, /href="\/recus" class="nav-billing-purple [^"]*">Privé Garde-Côtes 2026</);
    const css = fs.readFileSync(path.join(__dirname, '../public/css/app.css'), 'utf8');
    assert.match(css, /--billing-purple: #6d28d9;/);
    assert.match(css, /--site-ofr: #c62828; --site-garde: #111827;/);
    assert.match(css, /tr\.site-row-garde > td:first-child \{ border-left: 6px solid var\(--site-garde\); \}/);
  });

});
