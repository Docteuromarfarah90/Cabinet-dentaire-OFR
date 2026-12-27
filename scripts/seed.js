'use strict';
const bcrypt = require('bcryptjs');
const {migrate, getDb, closeDb} = require('../src/db');
const {ensureDefaults, setSetting} = require('../src/services/settings');
const {seedLibraries} = require('./seed-libraries');
const {createRadiographPng} = require('./png');
const config = require('../src/config');
const {nowIso} = require('../src/utils/helpers');
function isoDaysAgo(days, hour = 9, minute = 0) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  date.setUTCHours(hour, minute, 0, 0);
  return date.toISOString();
}
function dateDaysAgo(days) {
  return isoDaysAgo(days).slice(0, 10);
}
async function seed() {
  await migrate();
  await ensureDefaults();
  await seedLibraries();
  const db = getDb();
  const existing = (await db.prepare('SELECT COUNT(*) AS n FROM users').get()).n;
  if (existing) {
    console.log('Des données existent déjà. Seed ignoré.');
    return;
  }
  const stamp = nowIso();
  const production = config.env === 'production';
  const practitionerPassword = config.adminPassword || process.env.DEMO_PRACTITIONER_PASSWORD || (production ? '' : 'Cabinet2026!');
  const secretaryPassword = config.secretaryPassword || process.env.DEMO_SECRETARY_PASSWORD || (production ? '' : 'Accueil2026!');
  if (!practitionerPassword || !secretaryPassword) {
    throw new Error('Définissez ADMIN_PASSWORD et SECRETARY_PASSWORD avant le seed en production.');
  }
  await db.prepare(`INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`).run('omar', 'omar.farah@cabinet.local', bcrypt.hashSync(practitionerPassword, 10), 'Dr Omar Farah Robleh', 'praticien', stamp, stamp);
  await db.prepare(`INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`).run('secretaire', 'accueil@cabinet.local', bcrypt.hashSync(secretaryPassword, 10), 'Amina Assistante', 'secretaire', stamp, stamp);
  await setSetting('practitioner_name', 'Dr Omar Farah Robleh');
  await setSetting('specialty', 'Chirurgien-dentiste');
  await setSetting('clinic_address', 'Djibouti');
  await setSetting('clinic_phone', '+253 21 35 00 00');
  await setSetting('clinic_email', 'cabinet.omar.farah@example.com');
  await setSetting('timezone', 'Africa/Djibouti');
  await setSetting('currency', 'DJF');
  await setSetting('print_header', 'Cabinet dentaire — Dr Omar Farah Robleh\nChirurgien-dentiste\nDjibouti');
  const patients = [
    ['Hassan', 'Ahmed', '1984-03-12', 'M', 'Ingénieur', '+253', '77810001', 'ahmed.hassan@example.com', 'Rue de Marseille', 'Plateau', 'Djibouti', 'BP 100', 'Djibouti', 'Pénicilline', 2],
    ['Elmi', 'Fatima', '1991-07-22', 'F', 'Enseignante', '+253', '77810002', 'fatima.elmi@example.com', 'Rue de Bender', 'Plateau', 'Djibouti', 'BP 12', 'Djibouti', '', 8],
    ['Abdillahi', 'Mohamed', '1976-11-02', 'M', 'Commerçant', '+253', '77810003', 'mohamed.abdillahi@example.com', 'Boulevard de Gaulle', 'Boulaos', 'Djibouti', 'BP 21', 'Djibouti', '', 20],
    ['Ibrahim', 'Nour', '2001-01-18', 'F', 'Étudiante', '+253', '77810004', 'nour.ibrahim@example.com', 'Cité Hodan', 'Hodan', 'Djibouti', 'BP 88', 'Djibouti', 'Latex', 35],
    ['Mahmoud', 'Youssef', '1968-09-09', 'M', 'Retraité', '+253', '77810005', 'youssef.mahmoud@example.com', 'Quartier 7', 'Boulaos', 'Djibouti', 'BP 70', 'Djibouti', '', 50],
    ['Farouk', 'Salma', '1995-05-30', 'F', 'Pharmacienne', '+253', '77810006', 'salma.farouk@example.com', 'Héron', 'Héron', 'Djibouti', 'BP 33', 'Djibouti', '', 70],
    ['Nasser', 'Karim', '1988-12-14', 'M', 'Chauffeur', '+253', '77810007', 'karim.nasser@example.com', 'Balbala 4', 'Balbala', 'Djibouti', 'BP 45', 'Djibouti', '', 90],
    ['Osman', 'Amina', '1993-04-04', 'F', 'Infirmière', '+253', '77811223', 'amina.osman@example.com', 'Cité Hodan', 'Hodan', 'Djibouti', 'BP 88', 'Djibouti', '', 5],
    ['Ali', 'Hassan', '1980-08-19', 'M', 'Fonctionnaire', '+253', '77822334', 'hassan.ali.dj@example.com', 'Rue de Bender', 'Plateau', 'Djibouti', 'BP 12', 'Djibouti', 'AINS', 15],
    ['Mohamed', 'Hodan', '1998-02-27', 'F', 'Commerçante', '+253', '77833445', 'hodan.mohamed@example.com', 'Balbala 4', 'Balbala', 'Djibouti', 'BP 45', 'Djibouti', '', 28],
    ['Farah', 'Ibrahim', '1972-06-11', 'M', 'Pêcheur', '+253', '77844556', 'ibrahim.farah@example.com', 'Quartier 7', 'Boulaos', 'Djibouti', 'BP 70', 'Djibouti', '', 42],
    ['Ahmed', 'Khadra', '1986-10-01', 'F', 'Enseignante', '+253', '77855667', 'khadra.ahmed@example.com', 'Héron', 'Héron', 'Djibouti', 'BP 33', 'Djibouti', '', 63],
    ['Said', 'Omar', '2008-03-03', 'M', 'Élève', '+253', '77866778', 'omar.said@example.com', 'Ambouli', 'Ambouli', 'Djibouti', 'BP 19', 'Djibouti', '', 110],
    ['Kamal', 'Layla', '1990-12-25', 'F', 'Architecte', '+253', '77810008', 'layla.kamal@example.com', 'Gabode', 'Gabode', 'Djibouti', 'BP 54', 'Djibouti', '', 140],
    ['Mostafa', 'Hany', '1965-01-07', 'M', 'Médecin', '+253', '77810009', 'hany.mostafa@example.com', 'PK12', 'Balbala', 'Djibouti', 'BP 91', 'Djibouti', 'Anticoagulants', 180],
    ['Yasin', 'Mariam', '1997-07-07', 'F', 'Juriste', '+253', '77810010', 'mariam.yasin@example.com', 'Ambouli', 'Ambouli', 'Djibouti', 'BP 19', 'Djibouti', '', 210],
    ['Robleh', 'Sahra', '1982-09-16', 'F', 'Comptable', '+253', '77877889', 'sahra.robleh@example.com', 'Gabode', 'Gabode', 'Djibouti', 'BP 54', 'Djibouti', '', 250],
    ['Guelleh', 'Aden', '1979-04-21', 'M', 'Logisticien', '+253', '77888990', 'aden.guelleh@example.com', 'PK12', 'Balbala', 'Djibouti', 'BP 91', 'Djibouti', '', 300]
  ];
  const insertPatient = db.prepare(`INSERT INTO patients (
      file_number, last_name, first_name, birth_date, sex, profession, notes,
      phone_country_code, phone_number, email,
      emergency_name, emergency_relationship, emergency_phone_country_code, emergency_phone_number,
      street, district, city, postal_code, country,
      allergies, chronic_diseases, current_treatments, anesthetic_notes, dental_history,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (let index = 0; index < patients.length; index++) {
    const row = patients[index];
    const created = isoDaysAgo(row[14], 8, 0);
    await insertPatient.run(`DOS-${String(index + 1).padStart(5, '0')}`, row[0], row[1], row[2], row[3], row[4], 'Dossier de démonstration', row[5], row[6], row[7], `${row[1]} Contact`, 'Conjoint', row[5], row[6].replace(/\d$/, '9'), row[8], row[9], row[10], row[11], row[12], row[13], row[13] ? 'Suivi médical associé' : '', '', '', 'Contrôles réguliers', created, created);
  }
  const patientRows = await db.prepare("SELECT * FROM patients WHERE file_number != 'EXT-SYNC' ORDER BY id").all();
  const types = ['consultation', 'urgence', 'controle', 'chirurgie'];
  const statuses = ['honore', 'honore', 'honore', 'annule', 'absent', 'confirme', 'planifie'];
  const insertAppt = db.prepare(`INSERT INTO appointments (patient_id, title, type, status, start_at, end_at, notes, sync_source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'internal', ?, ?)`);
  for (let day = 0; day < 360; day += 2) {
    const patient = patientRows[day % patientRows.length];
    const start = isoDaysAgo(day, 8 + day % 7, day % 2 === 0 ? 0 : 30);
    const endDate = new Date(start);
    endDate.setUTCMinutes(endDate.getUTCMinutes() + 30);
    const status = day === 0 ? 'planifie' : statuses[day % statuses.length];
    await insertAppt.run(patient.id, types[day % types.length] === 'urgence' ? 'Douleur aiguë' : 'Suivi dentaire', types[day % types.length], day < 1 ? 'confirme' : status, start, endDate.toISOString(), 'Rendez-vous de démonstration', start, start);
  }
  const todayPatient = patientRows[0];
  await insertAppt.run(todayPatient.id, 'Consultation du jour', 'consultation', 'confirme', isoDaysAgo(0, 10, 0), isoDaysAgo(0, 10, 30), 'Démonstration tableau de bord', isoDaysAgo(0, 7), isoDaysAgo(0, 7));
  await insertAppt.run(patientRows[7].id, 'Urgence du jour', 'urgence', 'planifie', isoDaysAgo(0, 14, 0), isoDaysAgo(0, 14, 45), 'Douleur', isoDaysAgo(0, 7), isoDaysAgo(0, 7));
  const icd = await db.prepare("SELECT id FROM icd10_codes WHERE code = 'K02.1'").get();
  const pulp = await db.prepare("SELECT id FROM icd10_codes WHERE code = 'K04.0'").get();
  const filling = await db.prepare("SELECT id FROM ccam_acts WHERE code = 'HBMD042'").get();
  const endo = await db.prepare("SELECT id FROM ccam_acts WHERE code = 'HBFD008'").get();
  const scaling = await db.prepare("SELECT id FROM ccam_acts WHERE code = 'HBJD001'").get();
  const consult = await db.prepare("SELECT id FROM ccam_acts WHERE code = 'HBQD001'").get();
  for (let index = 0; index < patientRows.slice(0, 10).length; index++) {
    const patient = patientRows.slice(0, 10)[index];
    const diagnosed = dateDaysAgo(20 + index * 7);
    const result = await db.prepare(`INSERT INTO patient_diagnoses (patient_id, icd10_id, teeth, diagnosed_at, observations, evolution, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(patient.id, index % 2 === 0 ? icd.id : pulp.id, index % 2 === 0 ? '36' : '46', diagnosed, 'Lésion observée', 'Stable', stamp, stamp);
    await db.prepare('INSERT INTO diagnosis_acts (diagnosis_id, ccam_id) VALUES (?, ?)').run(result.lastInsertRowid, index % 2 === 0 ? filling.id : endo.id);
  }
  for (let index = 0; index < patientRows.slice(0, 8).length; index++) {
    const patient = patientRows.slice(0, 8)[index];
    const created = isoDaysAgo(40 + index * 10);
    const plan = await db.prepare(`INSERT INTO treatment_plans (patient_id, title, category, status, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`).run(patient.id, index % 2 === 0 ? 'Soin carieux 36' : 'Traitement endodontique', index % 2 === 0 ? 'soin_carieux' : 'endodontie', index % 3 === 0 ? 'termine' : 'en_cours', 'Plan de démonstration', created, created);
    const session1 = await db.prepare(`INSERT INTO treatment_sessions (plan_id, session_number, title, planned_date, completed_date, status, cost, notes)
       VALUES (?, 1, 'Séance 1', ?, ?, 'termine', ?, '')`).run(plan.lastInsertRowid, dateDaysAgo(35 + index * 10), dateDaysAgo(35 + index * 10), 900);
    await db.prepare('INSERT INTO session_acts (session_id, ccam_id, teeth, quantity, unit_price) VALUES (?, ?, ?, 1, ?)').run(session1.lastInsertRowid, filling.id, '36', 900);
    const session2 = await db.prepare(`INSERT INTO treatment_sessions (plan_id, session_number, title, planned_date, completed_date, status, cost, notes)
       VALUES (?, 2, 'Séance 2', ?, ?, ?, ?, '')`).run(plan.lastInsertRowid, dateDaysAgo(20 + index * 5), index % 3 === 0 ? dateDaysAgo(20 + index * 5) : null, index % 3 === 0 ? 'termine' : 'planifie', 600);
    await db.prepare('INSERT INTO session_acts (session_id, ccam_id, teeth, quantity, unit_price) VALUES (?, ?, ?, 1, ?)').run(session2.lastInsertRowid, scaling.id, '', 600);
  }
  for (let index = 0; index < patientRows.slice(0, 6).length; index++) {
    const patient = patientRows.slice(0, 6)[index];
    const filename = `demo-radio-${index + 1}.png`;
    const image = createRadiographPng(640, 420, index + 3);
    const inserted = await db.prepare(`INSERT INTO radiographs (patient_id, type, taken_at, teeth, icd10_id, ccam_id, treatment_plan_id, original_path, original_filename, mime_type, file_size, image_data, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, '', ?, 'image/png', ?, ?, 'Cliché de démonstration', ?)`).run(patient.id, index % 2 === 0 ? 'panoramique' : 'retro_alveolaire', dateDaysAgo(12 + index * 8), '36', icd.id, filling.id, filename, image.length, image, stamp);
    await db.prepare('UPDATE radiographs SET original_path = ? WHERE id = ?').run(`/radiologie/${inserted.lastInsertRowid}/image`, inserted.lastInsertRowid);
  }
  const templates = await db.prepare('SELECT * FROM prescription_templates').all();
  for (let index = 0; index < patientRows.slice(0, 8).length; index++) {
    const patient = patientRows.slice(0, 8)[index];
    const prescribed = dateDaysAgo(index * 9);
    const rx = await db.prepare(`INSERT INTO prescriptions (patient_id, prescribed_at, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)`).run(patient.id, prescribed, 'Ordonnance de démonstration', stamp, stamp);
    const items = JSON.parse(templates[index % templates.length].items_json);
    for (let order = 0; order < items.length; order++) {
      const item = items[order];
      await db.prepare(`INSERT INTO prescription_items (prescription_id, medication, dosage, duration, instructions, sort_order)
         VALUES (?, ?, ?, ?, ?, ?)`).run(rx.lastInsertRowid, item.medication, item.dosage, item.duration, item.instructions, order);
    }
  }
  for (let month = 0; month < 12; month += 1) {
    for (let index = 0; index < patientRows.slice(0, 6).length; index++) {
      const patient = patientRows.slice(0, 6)[index];
      const issue = dateDaysAgo(month * 28 + index);
      const number = `FAC-2026-${String(month * 6 + index + 1).padStart(4, '0')}`;
      const invoice = await db.prepare(`INSERT INTO invoices (number, patient_id, issue_date, status, subtotal, discount, total, paid_amount, notes, created_at, updated_at)
         VALUES (?, ?, ?, 'impayee', 0, 0, 0, 0, 'Facture de démonstration', ?, ?)`).run(number, patient.id, issue, stamp, stamp);
      const act = index % 2 === 0 ? consult : filling;
      const price = index % 2 === 0 ? 400 : 900;
      await db.prepare(`INSERT INTO invoice_items (invoice_id, ccam_id, description, quantity, unit_price, discount, line_total)
         VALUES (?, ?, ?, 1, ?, 0, ?)`).run(invoice.lastInsertRowid, act.id, index % 2 === 0 ? 'Consultation bucco-dentaire' : 'Restauration d’une dent sur 2 faces', price, price);
      const paid = month === 0 && index === 0 ? price : index % 3 === 0 ? price : index % 3 === 1 ? price / 2 : 0;
      if (paid > 0) {
        const payment = await db.prepare(`INSERT INTO payments (invoice_id, amount, method, paid_at, notes, created_by)
           VALUES (?, ?, ?, ?, '', 1)`).run(invoice.lastInsertRowid, paid, ['especes', 'carte', 'virement', 'mobile_money'][index % 4], `${issue}T12:00:00.000Z`);
        await db.prepare(`INSERT INTO receipts (number, payment_id, invoice_id, patient_id, issued_at) VALUES (?, ?, ?, ?, ?)`).run(`REC-2026-${String(month * 6 + index + 1).padStart(4, '0')}`, payment.lastInsertRowid, invoice.lastInsertRowid, patient.id, `${issue}T12:00:00.000Z`);
      }
      const status = paid >= price ? 'payee' : paid > 0 ? 'partielle' : 'impayee';
      await db.prepare('UPDATE invoices SET subtotal=?, total=?, paid_amount=?, status=? WHERE id=?').run(price, price, paid, status, invoice.lastInsertRowid);
    }
  }
  await db.prepare(`INSERT INTO payments (invoice_id, amount, method, paid_at, notes, created_by)
     VALUES (1, 200, 'especes', ?, 'Encaissement du jour', 1)`).run(isoDaysAgo(0, 11, 0));
  console.log('Données de démonstration créées.');
  if (!production) {
    console.log('Praticien : omar / mot de passe de démonstration ou ADMIN_PASSWORD');
    console.log('Secrétaire : secretaire / mot de passe de démonstration ou SECRETARY_PASSWORD');
  }
}
module.exports = {
  seed
};
if (require.main === module) {
  seed().then(() => closeDb()).catch(async error => {
    console.error(error);
    await closeDb();
    process.exit(1);
  });
}

