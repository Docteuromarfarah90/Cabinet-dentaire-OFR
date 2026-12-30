'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {getDb} = require('../db');
const {flash, nowIso, parseTeeth, resolvePatientSite, PATIENT_SITE_COLUMNS} = require('../utils/helpers');
const router = express.Router();
router.get('/soins', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const like = `%${q}%`;
  const icd10 = q ? await getDb().prepare('SELECT * FROM icd10_codes WHERE code LIKE ? OR label_fr LIKE ? ORDER BY code').all(like, like) : await getDb().prepare('SELECT * FROM icd10_codes ORDER BY code').all();
  const ccam = q ? await getDb().prepare('SELECT * FROM ccam_acts WHERE code LIKE ? OR label_fr LIKE ? ORDER BY code').all(like, like) : await getDb().prepare('SELECT * FROM ccam_acts ORDER BY code').all();
  res.render('care/index', {
    title: 'Bibliothèques CIM-10 et CCAM',
    icd10,
    ccam,
    q
  });
});
router.get('/patients/:id/diagnostics/nouveau', async (req, res) => {
  const patient = await getDb().prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
  if (patient) patient.site_key = resolvePatientSite(patient);
  if (!patient) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Patient introuvable.'
  });
  res.render('care/diagnosis-form', {
    title: 'Nouveau diagnostic',
    patient,
    diagnosis: {
      diagnosed_at: new Date().toISOString().slice(0, 10),
      teeth: ''
    },
    selectedActs: []
  });
});
router.post('/patients/:id/diagnostics', async (req, res) => {
  const icd = await getDb().prepare('SELECT * FROM icd10_codes WHERE id = ? OR code = ?').get(req.body.icd10_id || null, req.body.icd10_code || null);
  if (!icd) {
    flash(req, 'error', 'Sélectionnez un diagnostic CIM-10.');
    return res.redirect(`/patients/${req.params.id}/diagnostics/nouveau`);
  }
  const stamp = nowIso();
  const result = await getDb().prepare(`INSERT INTO patient_diagnoses (patient_id, icd10_id, teeth, diagnosed_at, observations, evolution, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(req.params.id, icd.id, parseTeeth(req.body.teeth).join(','), req.body.diagnosed_at || stamp.slice(0, 10), req.body.observations || null, req.body.evolution || null, req.session.user.id, stamp, stamp);
  const actIds = [].concat(req.body.ccam_ids || []).filter(Boolean);
  const link = getDb().prepare('INSERT OR IGNORE INTO diagnosis_acts (diagnosis_id, ccam_id) VALUES (?, ?)');
  for (const actId of actIds) await link.run(result.lastInsertRowid, actId);
  flash(req, 'success', 'Diagnostic enregistré.');
  return res.redirect(`/patients/${req.params.id}`);
});
router.get('/diagnostics/:id/modifier', async (req, res) => {
  const diagnosis = await getDb().prepare(`SELECT d.*, c.code, c.label_fr, p.last_name, p.first_name, p.profession AS display_patient_profession, p.id AS patient_id, ${PATIENT_SITE_COLUMNS}
       FROM patient_diagnoses d
       JOIN icd10_codes c ON c.id = d.icd10_id
       JOIN patients p ON p.id = d.patient_id
       WHERE d.id = ?`).get(req.params.id);
  if (!diagnosis) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Diagnostic introuvable.'
  });
  const selectedActs = (await getDb().prepare('SELECT ccam_id FROM diagnosis_acts WHERE diagnosis_id = ?').all(diagnosis.id)).map(row => row.ccam_id);
  res.render('care/diagnosis-form', {
    title: 'Modifier le diagnostic',
    patient: {
      id: diagnosis.patient_id,
      last_name: diagnosis.last_name,
      first_name: diagnosis.first_name,
      display_patient_profession: diagnosis.display_patient_profession,
      site_key: resolvePatientSite(diagnosis)
    },
    diagnosis,
    selectedActs
  });
});
router.post('/diagnostics/:id', async (req, res) => {
  const diagnosis = await getDb().prepare('SELECT * FROM patient_diagnoses WHERE id = ?').get(req.params.id);
  if (!diagnosis) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Diagnostic introuvable.'
  });
  const icd = await getDb().prepare('SELECT * FROM icd10_codes WHERE id = ? OR code = ?').get(req.body.icd10_id || null, req.body.icd10_code || null);
  await getDb().prepare(`UPDATE patient_diagnoses SET icd10_id=?, teeth=?, diagnosed_at=?, observations=?, evolution=?, updated_at=? WHERE id=?`).run(icd ? icd.id : diagnosis.icd10_id, parseTeeth(req.body.teeth).join(','), req.body.diagnosed_at, req.body.observations || null, req.body.evolution || null, nowIso(), diagnosis.id);
  await getDb().prepare('DELETE FROM diagnosis_acts WHERE diagnosis_id = ?').run(diagnosis.id);
  const actIds = [].concat(req.body.ccam_ids || []).filter(Boolean);
  const link = getDb().prepare('INSERT OR IGNORE INTO diagnosis_acts (diagnosis_id, ccam_id) VALUES (?, ?)');
  for (const actId of actIds) await link.run(diagnosis.id, actId);
  flash(req, 'success', 'Diagnostic mis à jour.');
  return res.redirect(`/patients/${diagnosis.patient_id}`);
});
router.post('/ccam/:id/tarif', async (req, res) => {
  await getDb().prepare('UPDATE ccam_acts SET default_price = ? WHERE id = ?').run(Number(req.body.default_price || 0), req.params.id);
  flash(req, 'success', 'Tarif de référence mis à jour.');
  return res.redirect('/soins');
});
module.exports = wrapRouter(router);

