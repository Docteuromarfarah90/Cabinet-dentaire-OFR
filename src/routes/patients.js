'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {getDb} = require('../db');
const {flash, isEmail, digitsOnly, nowIso, normalizeSite, resolvePatientSite, resolveAppointmentSite, filterBySite, PATIENT_SITE_COLUMNS} = require('../utils/helpers');
const router = express.Router();
async function nextFileNumber() {
  const row = await getDb().prepare("SELECT file_number FROM patients WHERE file_number LIKE 'DOS-%' ORDER BY id DESC LIMIT 1").get();
  let seq = 1;
  if (row) {
    const match = row.file_number.match(/(\d+)$/);
    if (match) seq = Number(match[1]) + 1;
  }
  return `DOS-${String(seq).padStart(5, '0')}`;
}
function validatePatient(body) {
  const errors = [];
  if (!body.last_name || !body.first_name) errors.push('Le nom et le prénom sont obligatoires.');
  if (!body.phone_country_code || !digitsOnly(body.phone_number)) errors.push('Le téléphone avec indicatif est obligatoire.');
  if (!isEmail(body.email)) errors.push('Une adresse e-mail valide est obligatoire.');
  return errors;
}
function patientPayload(body) {
  return {
    last_name: String(body.last_name || '').trim(),
    first_name: String(body.first_name || '').trim(),
    birth_date: body.birth_date || null,
    sex: body.sex || null,
    profession: body.profession || null,
    notes: body.notes || null,
    phone_country_code: body.phone_country_code || '+253',
    phone_number: String(body.phone_number || '').trim(),
    email: String(body.email || '').trim(),
    emergency_name: body.emergency_name || null,
    emergency_relationship: body.emergency_relationship || null,
    emergency_phone_country_code: body.emergency_phone_country_code || null,
    emergency_phone_number: body.emergency_phone_number || null,
    street: body.street || null,
    district: body.district || null,
    city: body.city || null,
    postal_code: body.postal_code || null,
    country: body.country || null,
    allergies: body.allergies || null,
    chronic_diseases: body.chronic_diseases || null,
    current_treatments: body.current_treatments || null,
    anesthetic_notes: body.anesthetic_notes || null,
    dental_history: body.dental_history || null,
    site: normalizeSite(body.site)
  };
}
router.get('/patients', async (req, res) => {
  const q = String(req.query.q || '').trim();
  let patients;
  if (q) {
    const like = `%${q}%`;
    patients = await getDb().prepare(`SELECT * FROM patients
         WHERE file_number != 'EXT-SYNC' AND (
           last_name LIKE ? OR first_name LIKE ? OR email LIKE ? OR phone_number LIKE ?
           OR file_number LIKE ? OR (phone_country_code || phone_number) LIKE ?
         )
         ORDER BY last_name, first_name`).all(like, like, like, like, like, like);
  } else {
    patients = await getDb().prepare("SELECT * FROM patients WHERE file_number != 'EXT-SYNC' ORDER BY last_name, first_name").all();
  }
  patients.forEach((patient) => {
    patient.site_key = resolvePatientSite(patient);
  });
  patients = filterBySite(patients, res.locals.siteFilter);
  res.render('patients/index', {
    title: 'Patients',
    patients,
    q
  });
});
router.get('/patients/nouveau', (req, res) => {
  res.render('patients/form', {
    title: 'Nouveau patient',
    patient: {
      site: res.locals.siteFilter !== 'tous' ? res.locals.siteFilter : '',
      phone_country_code: '+253',
      emergency_phone_country_code: '+253',
      country: 'Djibouti'
    },
    action: '/patients'
  });
});
router.post('/patients', async (req, res) => {
  const errors = validatePatient(req.body);
  if (errors.length) {
    flash(req, 'error', errors.join(' '));
    return res.redirect('/patients/nouveau');
  }
  const data = patientPayload(req.body);
  const stamp = nowIso();
  const result = await getDb().prepare(`INSERT INTO patients (
        file_number, last_name, first_name, birth_date, sex, profession, notes,
        phone_country_code, phone_number, email,
        emergency_name, emergency_relationship, emergency_phone_country_code, emergency_phone_number,
        street, district, city, postal_code, country,
        allergies, chronic_diseases, current_treatments, anesthetic_notes, dental_history, site,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(await nextFileNumber(), data.last_name, data.first_name, data.birth_date, data.sex, data.profession, data.notes, data.phone_country_code, data.phone_number, data.email, data.emergency_name, data.emergency_relationship, data.emergency_phone_country_code, data.emergency_phone_number, data.street, data.district, data.city, data.postal_code, data.country, data.allergies, data.chronic_diseases, data.current_treatments, data.anesthetic_notes, data.dental_history, data.site || resolvePatientSite(data), stamp, stamp);
  flash(req, 'success', 'Patient créé.');
  return res.redirect(`/patients/${result.lastInsertRowid}`);
});
router.get('/patients/:id', async (req, res) => {
  const patient = await getDb().prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
  if (!patient) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Patient introuvable.'
  });
  const diagnoses = await getDb().prepare(`SELECT d.*, c.code, c.label_fr FROM patient_diagnoses d
       JOIN icd10_codes c ON c.id = d.icd10_id
       WHERE d.patient_id = ? ORDER BY d.diagnosed_at DESC`).all(patient.id);
  const plans = await getDb().prepare('SELECT * FROM treatment_plans WHERE patient_id = ? ORDER BY created_at DESC').all(patient.id);
  const radiographs = await getDb().prepare('SELECT id, patient_id, type, taken_at, teeth, notes FROM radiographs WHERE patient_id = ? ORDER BY taken_at DESC, id DESC').all(patient.id);
  const photos = await getDb().prepare('SELECT id, patient_id, category, stage, taken_at, teeth, notes, mime_type, original_name, size_bytes, created_at FROM clinical_photos WHERE patient_id = ? ORDER BY taken_at DESC, id DESC').all(patient.id);
  const { PHOTO_CATEGORIES, PHOTO_STAGES } = require('./photos');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Djibouti', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const toothRecords = await getDb().prepare("SELECT tooth_number, status, note, updated_at FROM tooth_records WHERE patient_id = ? AND (status <> 'saine' OR (note IS NOT NULL AND note <> '')) ORDER BY tooth_number").all(patient.id);
  const { TOOTH_STATUSES } = require('./odontogram');
  const prescriptions = await getDb().prepare('SELECT * FROM prescriptions WHERE patient_id = ? ORDER BY prescribed_at DESC').all(patient.id);
  const invoices = await getDb().prepare('SELECT * FROM invoices WHERE patient_id = ? ORDER BY issue_date DESC').all(patient.id);
  const appointments = await getDb().prepare(`SELECT a.*, ${PATIENT_SITE_COLUMNS} FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.patient_id = ? AND a.deleted_at IS NULL ORDER BY a.start_at DESC LIMIT 20`).all(patient.id);
  patient.site_key = resolvePatientSite(patient);
  appointments.forEach((a) => {
    a.site_key = resolveAppointmentSite(a);
  });
  photos.forEach((ph) => { ph.site_key = patient.site_key; });
  res.render('patients/show', {
    title: `${patient.first_name} ${patient.last_name}`,
    patient,
    diagnoses,
    plans,
    radiographs,
    photos,
    PHOTO_CATEGORIES,
    PHOTO_STAGES,
    today,
    toothRecords,
    TOOTH_STATUSES,
    prescriptions,
    invoices,
    appointments
  });
});
router.get('/patients/:id/modifier', async (req, res) => {
  const patient = await getDb().prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
  if (!patient) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Patient introuvable.'
  });
  patient.site_key = resolvePatientSite(patient);
  if (!patient.site && patient.site_key) patient.site = patient.site_key;
  res.render('patients/form', {
    title: 'Modifier le patient',
    patient,
    action: `/patients/${patient.id}`
  });
});
router.post('/patients/:id', async (req, res) => {
  const errors = validatePatient(req.body);
  if (errors.length) {
    flash(req, 'error', errors.join(' '));
    return res.redirect(`/patients/${req.params.id}/modifier`);
  }
  const data = patientPayload(req.body);
  await getDb().prepare(`UPDATE patients SET
        last_name=?, first_name=?, birth_date=?, sex=?, profession=?, notes=?,
        phone_country_code=?, phone_number=?, email=?,
        emergency_name=?, emergency_relationship=?, emergency_phone_country_code=?, emergency_phone_number=?,
        street=?, district=?, city=?, postal_code=?, country=?,
        allergies=?, chronic_diseases=?, current_treatments=?, anesthetic_notes=?, dental_history=?, site=?,
        updated_at=?
       WHERE id=?`).run(data.last_name, data.first_name, data.birth_date, data.sex, data.profession, data.notes, data.phone_country_code, data.phone_number, data.email, data.emergency_name, data.emergency_relationship, data.emergency_phone_country_code, data.emergency_phone_number, data.street, data.district, data.city, data.postal_code, data.country, data.allergies, data.chronic_diseases, data.current_treatments, data.anesthetic_notes, data.dental_history, data.site, nowIso(), req.params.id);
  flash(req, 'success', 'Fiche patient mise à jour.');
  return res.redirect(`/patients/${req.params.id}`);
});
module.exports = wrapRouter(router);

