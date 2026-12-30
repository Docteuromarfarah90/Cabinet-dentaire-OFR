'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {getDb} = require('../db');
const {flash, nowIso, resolvePatientSite, filterBySite, prescriptionHeaderForSite, PATIENT_SITE_COLUMNS} = require('../utils/helpers');
const router = express.Router();
async function loadPrescription(id) {
  const prescription = await getDb().prepare(`SELECT pr.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, p.birth_date, p.street, p.district, p.city,
              p.postal_code, p.country, p.phone_country_code, p.phone_number, p.email, p.allergies, ${PATIENT_SITE_COLUMNS}
       FROM prescriptions pr JOIN patients p ON p.id = pr.patient_id WHERE pr.id = ?`).get(id);
  if (!prescription) return null;
  prescription.site_key = resolvePatientSite(prescription);
  prescription.items = await getDb().prepare('SELECT * FROM prescription_items WHERE prescription_id = ? ORDER BY sort_order, id').all(id);
  return prescription;
}
async function saveItems(prescriptionId, body) {
  await getDb().prepare('DELETE FROM prescription_items WHERE prescription_id = ?').run(prescriptionId);
  const medications = [].concat(body.medication || []);
  const dosages = [].concat(body.dosage || []);
  const durations = [].concat(body.duration || []);
  const instructions = [].concat(body.instructions || []);
  const insert = getDb().prepare(`INSERT INTO prescription_items (prescription_id, medication, dosage, duration, instructions, sort_order)
     VALUES (?, ?, ?, ?, ?, ?)`);
  for (let index = 0; index < medications.length; index++) {
    const medication = medications[index];
    if (!String(medication || '').trim()) continue;
    await insert.run(prescriptionId, medication, dosages[index] || '', durations[index] || '', instructions[index] || '', index);
  }
}
router.get('/ordonnances', async (req, res) => {
  let prescriptions = await getDb().prepare(`SELECT pr.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, ${PATIENT_SITE_COLUMNS}
       FROM prescriptions pr JOIN patients p ON p.id = pr.patient_id
       ORDER BY pr.prescribed_at DESC`).all();
  prescriptions.forEach((pr) => { pr.site_key = resolvePatientSite(pr); });
  prescriptions = filterBySite(prescriptions, res.locals.siteFilter);
  const templates = await getDb().prepare('SELECT * FROM prescription_templates ORDER BY category, name').all();
  res.render('prescriptions/index', {
    title: 'Ordonnances',
    prescriptions,
    templates
  });
});
router.get('/patients/:id/ordonnances/nouveau', async (req, res) => {
  const patient = await getDb().prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
  if (patient) patient.site_key = resolvePatientSite(patient);
  if (!patient) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Patient introuvable.'
  });
  const templates = await getDb().prepare('SELECT * FROM prescription_templates WHERE is_active = 1 ORDER BY name').all();
  let items = [{
    medication: '',
    dosage: '',
    duration: '',
    instructions: ''
  }];
  if (req.query.template) {
    const tpl = await getDb().prepare('SELECT * FROM prescription_templates WHERE id = ?').get(req.query.template);
    if (tpl) items = JSON.parse(tpl.items_json);
  }
  res.render('prescriptions/form', {
    title: 'Nouvelle ordonnance',
    patient,
    prescription: {
      prescribed_at: new Date().toISOString().slice(0, 10),
      notes: '',
      items
    },
    templates,
    action: `/patients/${patient.id}/ordonnances`
  });
});
router.post('/patients/:id/ordonnances', async (req, res) => {
  const stamp = nowIso();
  const result = await getDb().prepare(`INSERT INTO prescriptions (patient_id, prescribed_at, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`).run(req.params.id, req.body.prescribed_at || stamp.slice(0, 10), req.body.notes || null, req.session.user.id, stamp, stamp);
  await saveItems(result.lastInsertRowid, req.body);
  flash(req, 'success', 'Ordonnance créée.');
  return res.redirect(`/ordonnances/${result.lastInsertRowid}`);
});
router.get('/ordonnances/:id', async (req, res) => {
  const prescription = await loadPrescription(req.params.id);
  if (!prescription) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Ordonnance introuvable.'
  });
  res.render('prescriptions/show', {
    title: 'Ordonnance',
    prescription
  });
});
router.get('/ordonnances/:id/modifier', async (req, res) => {
  const prescription = await loadPrescription(req.params.id);
  if (!prescription) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Ordonnance introuvable.'
  });
  const templates = await getDb().prepare('SELECT * FROM prescription_templates WHERE is_active = 1').all();
  res.render('prescriptions/form', {
    title: 'Modifier l’ordonnance',
    patient: prescription,
    prescription,
    templates,
    action: `/ordonnances/${prescription.id}`
  });
});
router.post('/ordonnances/:id', async (req, res) => {
  await getDb().prepare('UPDATE prescriptions SET prescribed_at=?, notes=?, updated_at=? WHERE id=?').run(req.body.prescribed_at, req.body.notes || null, nowIso(), req.params.id);
  await saveItems(req.params.id, req.body);
  flash(req, 'success', 'Ordonnance mise à jour.');
  return res.redirect(`/ordonnances/${req.params.id}`);
});
router.post('/ordonnances/:id/dupliquer', async (req, res) => {
  const prescription = await loadPrescription(req.params.id);
  const stamp = nowIso();
  const result = await getDb().prepare(`INSERT INTO prescriptions (patient_id, prescribed_at, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`).run(prescription.patient_id, stamp.slice(0, 10), prescription.notes, req.session.user.id, stamp, stamp);
  const insert = getDb().prepare(`INSERT INTO prescription_items (prescription_id, medication, dosage, duration, instructions, sort_order)
     VALUES (?, ?, ?, ?, ?, ?)`);
  for (let index = 0; index < prescription.items.length; index++) {
    const item = prescription.items[index];
    await insert.run(result.lastInsertRowid, item.medication, item.dosage, item.duration, item.instructions, index);
  }
  flash(req, 'success', 'Ordonnance dupliquée.');
  return res.redirect(`/ordonnances/${result.lastInsertRowid}/modifier`);
});
router.get('/ordonnances/:id/imprimer', async (req, res) => {
  const prescription = await loadPrescription(req.params.id);
  if (!prescription) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Ordonnance introuvable.'
  });
  res.render('prescriptions/print', {
    title: 'Ordonnance',
    prescription,
    printHeader: prescriptionHeaderForSite(prescription.site_key, res.locals.settings.print_header),
    format: req.query.format === 'a5' ? 'a5' : 'a4'
  });
});
router.post('/modeles/:id', async (req, res) => {
  const items = [];
  const medications = [].concat(req.body.medication || []);
  medications.forEach((medication, index) => {
    if (!medication) return;
    items.push({
      medication,
      dosage: [].concat(req.body.dosage || [])[index] || '',
      duration: [].concat(req.body.duration || [])[index] || '',
      instructions: [].concat(req.body.instructions || [])[index] || ''
    });
  });
  await getDb().prepare('UPDATE prescription_templates SET name=?, category=?, items_json=?, updated_at=? WHERE id=?').run(req.body.name, req.body.category, JSON.stringify(items), nowIso(), req.params.id);
  flash(req, 'success', 'Modèle mis à jour.');
  return res.redirect('/ordonnances');
});
module.exports = wrapRouter(router);

