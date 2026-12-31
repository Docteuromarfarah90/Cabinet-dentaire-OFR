'use strict';
// Module Orthopédie — espace séparé pour Docteur Barkat, chirurgien et spécialiste orthopédique.
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const { getDb } = require('../db');
const { flash, nowIso } = require('../utils/helpers');

const router = express.Router();
const DOCTOR = 'Docteur Barkat';
const DOCTOR_TITLE = 'Chirurgien et spécialiste orthopédique';
const APPT_TYPES = { consultation: 'Consultation', chirurgie: 'Chirurgie', controle: 'Contrôle' };
const APPT_STATUSES = { planifie: 'Planifié', confirme: 'Confirmé', honore: 'Honoré', annule: 'Annulé', absent: 'Absent' };
const METHODS = { especes: 'Espèces', carte: 'Carte bancaire', virement: 'Virement', mobile_money: 'Mobile money' };

function db() { return getDb(); }
function str(v) { return String(v == null ? '' : v).trim(); }
function intAmount(v) {
  const n = Math.round(Number(String(v == null ? '' : v).replace(/\s/g, '').replace(',', '.')));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Djibouti', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function orthoName(p) {
  return [p.first_name || '', p.last_name || ''].join(' ').trim();
}
function normalizePhone(v) {
  let s = str(v).replace(/[^\d]/g, '');
  if (s.startsWith('00253')) s = s.slice(5);
  else if (s.startsWith('253') && s.length > 8) s = s.slice(3);
  return s.replace(/(\d{2})(?=\d)/g, '$1 ').trim();
}
function djf(v) {
  return new Intl.NumberFormat('fr-FR').format(Number(v || 0)) + ' DJF';
}
function localLabel(v) {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? m[3] + '/' + m[2] + '/' + m[1] + ' à ' + m[4] + ' h ' + m[5] : String(v || '');
}
function notFound(res, what) {
  return res.status(404).render('error', { title: 'Introuvable', message: what + ' introuvable.' });
}
async function nextNumber(table, column, prefix, width) {
  const row = await db().prepare('SELECT ' + column + ' AS n FROM ' + table + ' ORDER BY id DESC LIMIT 1').get();
  const last = row && row.n ? parseInt(String(row.n).split('-').pop(), 10) || 0 : 0;
  return prefix + '-' + String(last + 1).padStart(width, '0');
}
async function loadPatient(id) {
  return db().prepare('SELECT * FROM ortho_patients WHERE id = ?').get(id);
}
async function allPatients() {
  return db().prepare('SELECT * FROM ortho_patients ORDER BY first_name COLLATE NOCASE, last_name COLLATE NOCASE').all();
}

router.use('/orthopedie', (req, res, next) => {
  Object.assign(res.locals, {
    ORTHO_DOCTOR: DOCTOR,
    ORTHO_DOCTOR_TITLE: DOCTOR_TITLE,
    ORTHO_APPT_TYPES: APPT_TYPES,
    ORTHO_APPT_STATUSES: APPT_STATUSES,
    ORTHO_METHODS: METHODS,
    orthoName, djf, localLabel, orthoToday: today(),
  });
  next();
});

// ---------- Accueil / liste des patients ----------
router.get('/orthopedie', async (req, res) => {
  const q = str(req.query.q);
  let patients = await allPatients();
  if (q) {
    const needle = q.toLocaleLowerCase('fr');
    const digits = q.replace(/\D/g, '');
    patients = patients.filter((p) => orthoName(p).toLocaleLowerCase('fr').includes(needle)
      || String(p.file_number).toLowerCase().includes(needle)
      || (digits && String(p.phone_number || '').replace(/\D/g, '').includes(digits)));
  }
  const counts = {};
  for (const t of ['ortho_patients', 'ortho_consultations', 'ortho_appointments', 'ortho_prescriptions', 'ortho_invoices']) {
    counts[t] = (await db().prepare('SELECT COUNT(*) AS n FROM ' + t).get()).n;
  }
  const upcoming = await db().prepare(`SELECT a.*, p.first_name, p.last_name FROM ortho_appointments a
    JOIN ortho_patients p ON p.id = a.patient_id WHERE a.start_at >= ? AND a.status NOT IN ('annule')
    ORDER BY a.start_at LIMIT 8`).all(today() + 'T00:00');
  const totals = await db().prepare(`SELECT COALESCE(SUM(amount_djf), 0) AS billed FROM ortho_invoices`).get();
  const paid = await db().prepare('SELECT COALESCE(SUM(amount_djf), 0) AS paid FROM ortho_payments').get();
  res.render('orthopedie/index', { title: 'Orthopédie — ' + DOCTOR, patients, q, counts, upcoming, billed: totals.billed, paid: paid.paid });
});

// ---------- Patients ----------
function patientFromBody(b) {
  return {
    first_name: str(b.first_name), last_name: str(b.last_name), birth_date: str(b.birth_date) || null,
    sex: ['M', 'F', 'A'].includes(b.sex) ? b.sex : null, phone_number: normalizePhone(b.phone_number),
    address: str(b.address), profession: str(b.profession), history: str(b.history),
    diagnosis: str(b.diagnosis), notes: str(b.notes),
  };
}

router.get('/orthopedie/patients/nouveau', (req, res) => {
  res.render('orthopedie/patient-form', { title: 'Nouveau patient — Orthopédie', patient: {}, action: '/orthopedie/patients' });
});

router.post('/orthopedie/patients', async (req, res) => {
  const p = patientFromBody(req.body);
  if (!p.first_name || !p.last_name) {
    flash(req, 'error', 'Le prénom et le nom sont obligatoires.');
    return res.redirect('/orthopedie/patients/nouveau');
  }
  const stamp = nowIso();
  const fileNumber = await nextNumber('ortho_patients', 'file_number', 'ORTHO', 5);
  const r = await db().prepare(`INSERT INTO ortho_patients (file_number, first_name, last_name, birth_date, sex, phone_country_code, phone_number,
    address, profession, history, diagnosis, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '+253', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(fileNumber, p.first_name, p.last_name, p.birth_date, p.sex, p.phone_number, p.address, p.profession, p.history, p.diagnosis, p.notes, stamp, stamp);
  flash(req, 'success', 'Patient enregistré en orthopédie (' + fileNumber + ').');
  res.redirect('/orthopedie/patients/' + r.lastInsertRowid);
});

router.get('/orthopedie/patients/:id', async (req, res) => {
  const patient = await loadPatient(req.params.id);
  if (!patient) return notFound(res, 'Patient');
  const consultations = await db().prepare('SELECT * FROM ortho_consultations WHERE patient_id = ? ORDER BY consulted_at DESC, id DESC').all(patient.id);
  const appointments = await db().prepare('SELECT * FROM ortho_appointments WHERE patient_id = ? ORDER BY start_at DESC').all(patient.id);
  const prescriptions = await db().prepare('SELECT * FROM ortho_prescriptions WHERE patient_id = ? ORDER BY prescribed_at DESC, id DESC').all(patient.id);
  const invoices = await db().prepare(`SELECT i.*, COALESCE((SELECT SUM(amount_djf) FROM ortho_payments WHERE invoice_id = i.id), 0) AS paid
    FROM ortho_invoices i WHERE i.patient_id = ? ORDER BY i.invoice_date DESC, i.id DESC`).all(patient.id);
  res.render('orthopedie/patient', { title: orthoName(patient) + ' — Orthopédie', patient, consultations, appointments, prescriptions, invoices });
});

router.get('/orthopedie/patients/:id/modifier', async (req, res) => {
  const patient = await loadPatient(req.params.id);
  if (!patient) return notFound(res, 'Patient');
  res.render('orthopedie/patient-form', { title: 'Modifier ' + orthoName(patient), patient, action: '/orthopedie/patients/' + patient.id });
});

router.post('/orthopedie/patients/:id', async (req, res) => {
  const patient = await loadPatient(req.params.id);
  if (!patient) return notFound(res, 'Patient');
  const p = patientFromBody(req.body);
  if (!p.first_name || !p.last_name) {
    flash(req, 'error', 'Le prénom et le nom sont obligatoires.');
    return res.redirect('/orthopedie/patients/' + patient.id + '/modifier');
  }
  await db().prepare(`UPDATE ortho_patients SET first_name = ?, last_name = ?, birth_date = ?, sex = ?, phone_number = ?, address = ?,
    profession = ?, history = ?, diagnosis = ?, notes = ?, updated_at = ? WHERE id = ?`)
    .run(p.first_name, p.last_name, p.birth_date, p.sex, p.phone_number, p.address, p.profession, p.history, p.diagnosis, p.notes, nowIso(), patient.id);
  flash(req, 'success', 'Fiche mise à jour.');
  res.redirect('/orthopedie/patients/' + patient.id);
});

router.post('/orthopedie/patients/:id/supprimer', async (req, res) => {
  const patient = await loadPatient(req.params.id);
  if (!patient) return notFound(res, 'Patient');
  await db().prepare('DELETE FROM ortho_payments WHERE invoice_id IN (SELECT id FROM ortho_invoices WHERE patient_id = ?)').run(patient.id);
  await db().prepare('DELETE FROM ortho_prescription_items WHERE prescription_id IN (SELECT id FROM ortho_prescriptions WHERE patient_id = ?)').run(patient.id);
  for (const t of ['ortho_invoices', 'ortho_prescriptions', 'ortho_appointments', 'ortho_consultations']) {
    await db().prepare('DELETE FROM ' + t + ' WHERE patient_id = ?').run(patient.id);
  }
  await db().prepare('DELETE FROM ortho_patients WHERE id = ?').run(patient.id);
  flash(req, 'success', 'Patient d’orthopédie supprimé avec ses consultations, rendez-vous, ordonnances et factures.');
  res.redirect('/orthopedie');
});

// ---------- Consultations ----------
router.get('/orthopedie/consultations', async (req, res) => {
  const consultations = await db().prepare(`SELECT c.*, p.first_name, p.last_name FROM ortho_consultations c
    JOIN ortho_patients p ON p.id = c.patient_id ORDER BY c.consulted_at DESC, c.id DESC`).all();
  res.render('orthopedie/consultations', { title: 'Consultations — Orthopédie', consultations });
});

function consultationFromBody(b) {
  return { consulted_at: str(b.consulted_at) || today(), motif: str(b.motif), examen: str(b.examen),
    diagnostic: str(b.diagnostic), traitement: str(b.traitement), notes: str(b.notes) };
}

router.get('/orthopedie/patients/:id/consultations/nouveau', async (req, res) => {
  const patient = await loadPatient(req.params.id);
  if (!patient) return notFound(res, 'Patient');
  res.render('orthopedie/consultation-form', { title: 'Nouvelle consultation — Orthopédie', patient,
    consultation: { consulted_at: today() }, action: '/orthopedie/patients/' + patient.id + '/consultations' });
});

router.post('/orthopedie/patients/:id/consultations', async (req, res) => {
  const patient = await loadPatient(req.params.id);
  if (!patient) return notFound(res, 'Patient');
  const c = consultationFromBody(req.body);
  const stamp = nowIso();
  await db().prepare(`INSERT INTO ortho_consultations (patient_id, consulted_at, motif, examen, diagnostic, traitement, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(patient.id, c.consulted_at, c.motif, c.examen, c.diagnostic, c.traitement, c.notes, stamp, stamp);
  flash(req, 'success', 'Consultation enregistrée.');
  res.redirect('/orthopedie/patients/' + patient.id);
});

async function loadConsultation(id) {
  return db().prepare(`SELECT c.*, p.first_name, p.last_name FROM ortho_consultations c JOIN ortho_patients p ON p.id = c.patient_id WHERE c.id = ?`).get(id);
}

router.get('/orthopedie/consultations/:id/modifier', async (req, res) => {
  const c = await loadConsultation(req.params.id);
  if (!c) return notFound(res, 'Consultation');
  res.render('orthopedie/consultation-form', { title: 'Modifier la consultation — Orthopédie', patient: { id: c.patient_id, first_name: c.first_name, last_name: c.last_name },
    consultation: c, action: '/orthopedie/consultations/' + c.id });
});

router.post('/orthopedie/consultations/:id', async (req, res) => {
  const existing = await loadConsultation(req.params.id);
  if (!existing) return notFound(res, 'Consultation');
  const c = consultationFromBody(req.body);
  await db().prepare(`UPDATE ortho_consultations SET consulted_at = ?, motif = ?, examen = ?, diagnostic = ?, traitement = ?, notes = ?, updated_at = ? WHERE id = ?`)
    .run(c.consulted_at, c.motif, c.examen, c.diagnostic, c.traitement, c.notes, nowIso(), existing.id);
  flash(req, 'success', 'Consultation mise à jour.');
  res.redirect('/orthopedie/patients/' + existing.patient_id);
});

router.post('/orthopedie/consultations/:id/supprimer', async (req, res) => {
  const existing = await loadConsultation(req.params.id);
  if (!existing) return notFound(res, 'Consultation');
  await db().prepare('DELETE FROM ortho_consultations WHERE id = ?').run(existing.id);
  flash(req, 'success', 'Consultation supprimée.');
  res.redirect('/orthopedie/patients/' + existing.patient_id);
});

// ---------- Agenda ----------
router.get('/orthopedie/agenda', async (req, res) => {
  const appointments = await db().prepare(`SELECT a.*, p.first_name, p.last_name, p.phone_number FROM ortho_appointments a
    JOIN ortho_patients p ON p.id = a.patient_id ORDER BY a.start_at DESC`).all();
  const start = today() + 'T00:00';
  res.render('orthopedie/agenda', { title: 'Agenda — Orthopédie',
    upcoming: appointments.filter((a) => a.start_at >= start).reverse(), past: appointments.filter((a) => a.start_at < start) });
});

function appointmentFromBody(b) {
  const type = APPT_TYPES[b.type] ? b.type : 'consultation';
  const status = APPT_STATUSES[b.status] ? b.status : 'planifie';
  const duration = parseInt(b.duration_min, 10);
  return { patient_id: parseInt(b.patient_id, 10), start_at: str(b.start_at).slice(0, 16), type, status,
    duration_min: Number.isFinite(duration) && duration > 0 ? duration : 30, notes: str(b.notes) };
}

router.get('/orthopedie/agenda/nouveau', async (req, res) => {
  const patients = await allPatients();
  res.render('orthopedie/appointment-form', { title: 'Nouveau rendez-vous — Orthopédie', patients,
    appointment: { patient_id: parseInt(req.query.patient, 10) || null, start_at: today() + 'T09:00', type: 'consultation', status: 'planifie', duration_min: 30 },
    action: '/orthopedie/agenda' });
});

router.post('/orthopedie/agenda', async (req, res) => {
  const a = appointmentFromBody(req.body);
  if (!a.patient_id || !(await loadPatient(a.patient_id)) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a.start_at)) {
    flash(req, 'error', 'Choisissez un patient et une date avec une heure.');
    return res.redirect('/orthopedie/agenda/nouveau');
  }
  const stamp = nowIso();
  await db().prepare(`INSERT INTO ortho_appointments (patient_id, start_at, duration_min, type, status, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(a.patient_id, a.start_at, a.duration_min, a.type, a.status, a.notes, stamp, stamp);
  flash(req, 'success', 'Rendez-vous ajouté à l’agenda d’orthopédie.');
  res.redirect('/orthopedie/agenda');
});

router.get('/orthopedie/agenda/:id/modifier', async (req, res) => {
  const appointment = await db().prepare('SELECT * FROM ortho_appointments WHERE id = ?').get(req.params.id);
  if (!appointment) return notFound(res, 'Rendez-vous');
  res.render('orthopedie/appointment-form', { title: 'Modifier le rendez-vous — Orthopédie', patients: await allPatients(),
    appointment, action: '/orthopedie/agenda/' + appointment.id });
});

router.post('/orthopedie/agenda/:id', async (req, res) => {
  const existing = await db().prepare('SELECT * FROM ortho_appointments WHERE id = ?').get(req.params.id);
  if (!existing) return notFound(res, 'Rendez-vous');
  const a = appointmentFromBody(req.body);
  if (!a.patient_id || !(await loadPatient(a.patient_id)) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a.start_at)) {
    flash(req, 'error', 'Choisissez un patient et une date avec une heure.');
    return res.redirect('/orthopedie/agenda/' + existing.id + '/modifier');
  }
  await db().prepare(`UPDATE ortho_appointments SET patient_id = ?, start_at = ?, duration_min = ?, type = ?, status = ?, notes = ?, updated_at = ? WHERE id = ?`)
    .run(a.patient_id, a.start_at, a.duration_min, a.type, a.status, a.notes, nowIso(), existing.id);
  flash(req, 'success', 'Rendez-vous mis à jour.');
  res.redirect('/orthopedie/agenda');
});

router.post('/orthopedie/agenda/:id/supprimer', async (req, res) => {
  await db().prepare('DELETE FROM ortho_appointments WHERE id = ?').run(req.params.id);
  flash(req, 'success', 'Rendez-vous supprimé.');
  res.redirect('/orthopedie/agenda');
});

// ---------- Ordonnances ----------
async function loadPrescription(id) {
  const pr = await db().prepare(`SELECT pr.*, p.first_name, p.last_name, p.birth_date, p.phone_number, p.address, p.file_number
    FROM ortho_prescriptions pr JOIN ortho_patients p ON p.id = pr.patient_id WHERE pr.id = ?`).get(id);
  if (pr) pr.items = await db().prepare('SELECT * FROM ortho_prescription_items WHERE prescription_id = ? ORDER BY sort_order, id').all(id);
  return pr;
}
async function saveItems(prescriptionId, b) {
  await db().prepare('DELETE FROM ortho_prescription_items WHERE prescription_id = ?').run(prescriptionId);
  const meds = [].concat(b.medication || []);
  const dosages = [].concat(b.dosage || []);
  const durations = [].concat(b.duration || []);
  const instructions = [].concat(b.instructions || []);
  const insert = db().prepare(`INSERT INTO ortho_prescription_items (prescription_id, medication, dosage, duration, instructions, sort_order) VALUES (?, ?, ?, ?, ?, ?)`);
  let order = 0;
  for (let i = 0; i < meds.length; i++) {
    if (!str(meds[i])) continue;
    await insert.run(prescriptionId, str(meds[i]), str(dosages[i]), str(durations[i]), str(instructions[i]), order++);
  }
}

router.get('/orthopedie/ordonnances', async (req, res) => {
  const prescriptions = await db().prepare(`SELECT pr.*, p.first_name, p.last_name FROM ortho_prescriptions pr
    JOIN ortho_patients p ON p.id = pr.patient_id ORDER BY pr.prescribed_at DESC, pr.id DESC`).all();
  res.render('orthopedie/prescriptions', { title: 'Ordonnances — Orthopédie', prescriptions, patients: await allPatients() });
});

router.get('/orthopedie/patients/:id/ordonnances/nouveau', async (req, res) => {
  const patient = await loadPatient(req.params.id);
  if (!patient) return notFound(res, 'Patient');
  res.render('orthopedie/prescription-form', { title: 'Nouvelle ordonnance — Orthopédie', patient,
    prescription: { prescribed_at: today(), notes: '', items: [{ medication: '', dosage: '', duration: '', instructions: '' }] },
    action: '/orthopedie/patients/' + patient.id + '/ordonnances' });
});

router.post('/orthopedie/patients/:id/ordonnances', async (req, res) => {
  const patient = await loadPatient(req.params.id);
  if (!patient) return notFound(res, 'Patient');
  const stamp = nowIso();
  const r = await db().prepare('INSERT INTO ortho_prescriptions (patient_id, prescribed_at, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(patient.id, str(req.body.prescribed_at) || today(), str(req.body.notes), stamp, stamp);
  await saveItems(r.lastInsertRowid, req.body);
  flash(req, 'success', 'Ordonnance créée.');
  res.redirect('/orthopedie/ordonnances/' + r.lastInsertRowid);
});

router.get('/orthopedie/ordonnances/:id', async (req, res) => {
  const prescription = await loadPrescription(req.params.id);
  if (!prescription) return notFound(res, 'Ordonnance');
  res.render('orthopedie/prescription', { title: 'Ordonnance — Orthopédie', prescription });
});

router.get('/orthopedie/ordonnances/:id/imprimer', async (req, res) => {
  const prescription = await loadPrescription(req.params.id);
  if (!prescription) return notFound(res, 'Ordonnance');
  res.render('orthopedie/prescription-print', { prescription });
});

router.get('/orthopedie/ordonnances/:id/modifier', async (req, res) => {
  const prescription = await loadPrescription(req.params.id);
  if (!prescription) return notFound(res, 'Ordonnance');
  if (!prescription.items.length) prescription.items = [{ medication: '', dosage: '', duration: '', instructions: '' }];
  res.render('orthopedie/prescription-form', { title: 'Modifier l’ordonnance — Orthopédie', prescription,
    patient: { id: prescription.patient_id, first_name: prescription.first_name, last_name: prescription.last_name },
    action: '/orthopedie/ordonnances/' + prescription.id });
});

router.post('/orthopedie/ordonnances/:id', async (req, res) => {
  const existing = await loadPrescription(req.params.id);
  if (!existing) return notFound(res, 'Ordonnance');
  await db().prepare('UPDATE ortho_prescriptions SET prescribed_at = ?, notes = ?, updated_at = ? WHERE id = ?')
    .run(str(req.body.prescribed_at) || existing.prescribed_at, str(req.body.notes), nowIso(), existing.id);
  await saveItems(existing.id, req.body);
  flash(req, 'success', 'Ordonnance mise à jour.');
  res.redirect('/orthopedie/ordonnances/' + existing.id);
});

router.post('/orthopedie/ordonnances/:id/supprimer', async (req, res) => {
  const existing = await loadPrescription(req.params.id);
  if (!existing) return notFound(res, 'Ordonnance');
  await db().prepare('DELETE FROM ortho_prescription_items WHERE prescription_id = ?').run(existing.id);
  await db().prepare('DELETE FROM ortho_prescriptions WHERE id = ?').run(existing.id);
  flash(req, 'success', 'Ordonnance supprimée.');
  res.redirect('/orthopedie/patients/' + existing.patient_id);
});

// ---------- Facturation ----------
async function loadInvoice(id) {
  const inv = await db().prepare(`SELECT i.*, p.first_name, p.last_name, p.phone_number, p.address, p.file_number
    FROM ortho_invoices i JOIN ortho_patients p ON p.id = i.patient_id WHERE i.id = ?`).get(id);
  if (!inv) return null;
  inv.payments = await db().prepare('SELECT * FROM ortho_payments WHERE invoice_id = ? ORDER BY paid_at, id').all(id);
  inv.paid = inv.payments.reduce((s, p) => s + Number(p.amount_djf || 0), 0);
  inv.remaining = Number(inv.amount_djf || 0) - inv.paid;
  return inv;
}

router.get('/orthopedie/factures', async (req, res) => {
  const invoices = await db().prepare(`SELECT i.*, p.first_name, p.last_name,
    COALESCE((SELECT SUM(amount_djf) FROM ortho_payments WHERE invoice_id = i.id), 0) AS paid
    FROM ortho_invoices i JOIN ortho_patients p ON p.id = i.patient_id ORDER BY i.invoice_date DESC, i.id DESC`).all();
  const billed = invoices.reduce((s, i) => s + Number(i.amount_djf || 0), 0);
  const paid = invoices.reduce((s, i) => s + Number(i.paid || 0), 0);
  res.render('orthopedie/invoices', { title: 'Facturation — Orthopédie', invoices, billed, paid, patients: await allPatients() });
});

router.get('/orthopedie/patients/:id/factures/nouveau', async (req, res) => {
  const patient = await loadPatient(req.params.id);
  if (!patient) return notFound(res, 'Patient');
  res.render('orthopedie/invoice-form', { title: 'Nouvelle facture — Orthopédie', patient,
    invoice: { invoice_date: today(), description: '', amount_djf: '', notes: '' }, action: '/orthopedie/patients/' + patient.id + '/factures' });
});

router.post('/orthopedie/patients/:id/factures', async (req, res) => {
  const patient = await loadPatient(req.params.id);
  if (!patient) return notFound(res, 'Patient');
  const stamp = nowIso();
  const number = await nextNumber('ortho_invoices', 'number', 'ORTHO-F', 4);
  const r = await db().prepare(`INSERT INTO ortho_invoices (patient_id, number, invoice_date, description, amount_djf, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(patient.id, number, str(req.body.invoice_date) || today(), str(req.body.description), intAmount(req.body.amount_djf), str(req.body.notes), stamp, stamp);
  const paid = intAmount(req.body.paid_djf);
  if (paid) {
    await db().prepare('INSERT INTO ortho_payments (invoice_id, paid_at, amount_djf, method, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(r.lastInsertRowid, str(req.body.invoice_date) || today(), paid, METHODS[req.body.method] ? req.body.method : 'especes', '', stamp);
  }
  flash(req, 'success', 'Facture ' + number + ' créée.');
  res.redirect('/orthopedie/factures/' + r.lastInsertRowid);
});

router.get('/orthopedie/factures/:id', async (req, res) => {
  const invoice = await loadInvoice(req.params.id);
  if (!invoice) return notFound(res, 'Facture');
  res.render('orthopedie/invoice', { title: 'Facture ' + invoice.number + ' — Orthopédie', invoice });
});

router.get('/orthopedie/factures/:id/imprimer', async (req, res) => {
  const invoice = await loadInvoice(req.params.id);
  if (!invoice) return notFound(res, 'Facture');
  res.render('orthopedie/invoice-print', { invoice });
});

router.get('/orthopedie/factures/:id/modifier', async (req, res) => {
  const invoice = await loadInvoice(req.params.id);
  if (!invoice) return notFound(res, 'Facture');
  res.render('orthopedie/invoice-form', { title: 'Modifier la facture ' + invoice.number, invoice, editing: true,
    patient: { id: invoice.patient_id, first_name: invoice.first_name, last_name: invoice.last_name }, action: '/orthopedie/factures/' + invoice.id });
});

router.post('/orthopedie/factures/:id', async (req, res) => {
  const invoice = await loadInvoice(req.params.id);
  if (!invoice) return notFound(res, 'Facture');
  await db().prepare('UPDATE ortho_invoices SET invoice_date = ?, description = ?, amount_djf = ?, notes = ?, updated_at = ? WHERE id = ?')
    .run(str(req.body.invoice_date) || invoice.invoice_date, str(req.body.description), intAmount(req.body.amount_djf), str(req.body.notes), nowIso(), invoice.id);
  flash(req, 'success', 'Facture mise à jour.');
  res.redirect('/orthopedie/factures/' + invoice.id);
});

router.post('/orthopedie/factures/:id/paiements', async (req, res) => {
  const invoice = await loadInvoice(req.params.id);
  if (!invoice) return notFound(res, 'Facture');
  const amount = intAmount(req.body.amount_djf);
  if (!amount) {
    flash(req, 'error', 'Indiquez un montant payé supérieur à zéro.');
    return res.redirect('/orthopedie/factures/' + invoice.id);
  }
  await db().prepare('INSERT INTO ortho_payments (invoice_id, paid_at, amount_djf, method, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(invoice.id, str(req.body.paid_at) || today(), amount, METHODS[req.body.method] ? req.body.method : 'especes', str(req.body.notes), nowIso());
  flash(req, 'success', 'Paiement enregistré.');
  res.redirect('/orthopedie/factures/' + invoice.id);
});

router.post('/orthopedie/paiements/:id/supprimer', async (req, res) => {
  const p = await db().prepare('SELECT * FROM ortho_payments WHERE id = ?').get(req.params.id);
  if (!p) return notFound(res, 'Paiement');
  await db().prepare('DELETE FROM ortho_payments WHERE id = ?').run(p.id);
  flash(req, 'success', 'Paiement supprimé.');
  res.redirect('/orthopedie/factures/' + p.invoice_id);
});

router.post('/orthopedie/factures/:id/supprimer', async (req, res) => {
  const invoice = await loadInvoice(req.params.id);
  if (!invoice) return notFound(res, 'Facture');
  await db().prepare('DELETE FROM ortho_payments WHERE invoice_id = ?').run(invoice.id);
  await db().prepare('DELETE FROM ortho_invoices WHERE id = ?').run(invoice.id);
  flash(req, 'success', 'Facture supprimée.');
  res.redirect('/orthopedie/patients/' + invoice.patient_id);
});

module.exports = wrapRouter(router);
