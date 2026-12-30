'use strict';

const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const { getDb } = require('../db');
const { flash, nowIso } = require('../utils/helpers');

const router = express.Router();

const TOOTH_STATUSES = {
  saine: { label: 'Saine', color: '#f4efe6' },
  carie: { label: 'Carie', color: '#d6453d' },
  soignee: { label: 'Soignée / Obturation', color: '#3b82c4' },
  couronne: { label: 'Couronne', color: '#d4a72c' },
  implant: { label: 'Implant', color: '#7a8694' },
  endodontie: { label: 'Endodontie / Dévitalisée', color: '#8e5bb5' },
  orthodontie: { label: 'Orthodontie / Appareil', color: '#2aa7a1' },
  bridge: { label: 'Bridge', color: '#c77b30' },
  fracture: { label: 'Fracture', color: '#e8743b' },
  a_extraire: { label: 'À extraire', color: '#8b1e3f' },
  absente: { label: 'Absente', color: '#c9ced6' },
};

const FDI_TEETH = [];
for (const quadrant of [1, 2, 3, 4]) {
  for (let position = 1; position <= 8; position += 1) FDI_TEETH.push(quadrant * 10 + position);
}

const POSITION_NAMES = {
  1: 'Incisive centrale',
  2: 'Incisive latérale',
  3: 'Canine',
  4: 'Première prémolaire',
  5: 'Deuxième prémolaire',
  6: 'Première molaire',
  7: 'Deuxième molaire',
  8: 'Troisième molaire',
};

const QUADRANT_NAMES = {
  1: 'supérieure droite',
  2: 'supérieure gauche',
  3: 'inférieure gauche',
  4: 'inférieure droite',
};

function isValidTooth(value) {
  return /^\d{2}$/.test(String(value)) && FDI_TEETH.includes(Number(value));
}

function toothName(number) {
  const n = Number(number);
  return `${POSITION_NAMES[n % 10]} ${QUADRANT_NAMES[Math.floor(n / 10)]}`;
}

const TOOTH_NAMES = {};
for (const n of FDI_TEETH) TOOTH_NAMES[n] = toothName(n);

function teethList(value) {
  return String(value || '')
    .split(/[,\s;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

async function listPatients() {
  return getDb()
    .prepare('SELECT id, file_number, last_name, first_name, profession AS display_patient_profession, site, notes, dental_history FROM patients ORDER BY last_name, first_name')
    .all();
}

async function loadPatientChart(patientId) {
  const db = getDb();
  const records = await db
    .prepare('SELECT tooth_number, status, note, updated_at FROM tooth_records WHERE patient_id = ? ORDER BY tooth_number')
    .all(patientId);
  const diagnoses = await db
    .prepare(
      `SELECT d.id, d.teeth, d.diagnosed_at, d.observations, d.evolution, c.code, c.label_fr
       FROM patient_diagnoses d JOIN icd10_codes c ON c.id = d.icd10_id
       WHERE d.patient_id = ? AND d.teeth IS NOT NULL AND d.teeth <> ''
       ORDER BY d.diagnosed_at DESC`
    )
    .all(patientId);
  const acts = await db
    .prepare(
      `SELECT sa.id, sa.teeth, a.code, a.label_fr, s.completed_date, s.planned_date, s.status, tp.title AS plan_title
       FROM session_acts sa
       JOIN treatment_sessions s ON s.id = sa.session_id
       JOIN treatment_plans tp ON tp.id = s.plan_id
       LEFT JOIN ccam_acts a ON a.id = sa.ccam_id
       WHERE tp.patient_id = ? AND sa.teeth IS NOT NULL AND sa.teeth <> ''`
    )
    .all(patientId);
  const radiographs = await db
    .prepare("SELECT id, type, taken_at, teeth FROM radiographs WHERE patient_id = ? AND teeth IS NOT NULL AND teeth <> ''")
    .all(patientId);

  const history = {};
  for (const n of FDI_TEETH) history[n] = [];
  const add = (teeth, entry) => {
    for (const t of teethList(teeth)) {
      if (history[t]) history[t].push(entry);
    }
  };
  for (const d of diagnoses) {
    add(d.teeth, {
      kind: 'Diagnostic',
      date: d.diagnosed_at,
      label: `${d.code} — ${d.label_fr}`,
      detail: [d.observations, d.evolution].filter(Boolean).join(' · '),
    });
  }
  for (const a of acts) {
    add(a.teeth, {
      kind: 'Acte',
      date: a.completed_date || a.planned_date || '',
      label: [a.code, a.label_fr].filter(Boolean).join(' — ') || a.plan_title,
      detail: a.plan_title || '',
    });
  }
  for (const r of radiographs) {
    add(r.teeth, { kind: 'Radiographie', date: r.taken_at, label: r.type, detail: '', href: `/radiologie/${r.id}` });
  }
  return { records, history };
}

async function buildOdontogramContext(query, siteFilter = 'tous') {
  const sites = require('../utils/sites');
  let patients = await listPatients();
  patients.forEach((p) => { p.site_key = sites.resolvePatientSite(p); });
  patients = sites.filterBySite(patients, siteFilter);
  const requested = /^\d+$/.test(String(query.patient_id || '')) ? Number(query.patient_id) : null;
  let patient = requested ? patients.find((p) => p.id === requested) || null : null;
  if (!patient && patients.length) patient = patients[0];
  const chart = patient ? await loadPatientChart(patient.id) : { records: [], history: {} };
  return {
    patients,
    patient,
    records: chart.records,
    history: chart.history,
    TOOTH_STATUSES,
    TOOTH_NAMES,
    FDI_TEETH,
  };
}

async function renderChart(req, res, view, title) {
  const ctx = await buildOdontogramContext(req.query, res.locals.siteFilter);
  res.render(view, { title, ...ctx, extraScripts: ['/public/odontogram3d.js'] });
}

router.get('/odontogramme', (req, res) => renderChart(req, res, 'odontogram/index', 'Schéma dentaire 3D (FDI)'));

function wantsJson(req) {
  const accept = String(req.headers.accept || '');
  return accept.includes('application/json') || req.is('application/json');
}

router.post('/odontogramme/:patientId/dents/:toothNumber', async (req, res) => {
  const json = wantsJson(req);
  const body = req.body || {};
  const patientId = Number(req.params.patientId);
  const toothNumber = String(req.params.toothNumber);
  const redirectTo = `/odontogramme?patient_id=${patientId}#schema-3d-fdi`;
  const fail = (status, message) => {
    if (json) return res.status(status).json({ ok: false, error: message });
    flash(req, 'error', message);
    return res.redirect(redirectTo);
  };

  const token = body._csrf || req.headers['x-csrf-token'];
  if (!token || token !== req.session.csrfToken) {
    return fail(403, 'Jeton de sécurité invalide. Rechargez la page et réessayez.');
  }
  if (!Number.isInteger(patientId) || patientId <= 0) return fail(400, 'Patient invalide.');
  const patient = await getDb().prepare('SELECT id FROM patients WHERE id = ?').get(patientId);
  if (!patient) return fail(404, 'Patient introuvable.');
  if (!isValidTooth(toothNumber)) {
    return fail(400, 'Numéro de dent FDI invalide (dents adultes 11–18, 21–28, 31–38, 41–48).');
  }
  const status = String(body.status || 'saine').trim();
  if (!Object.prototype.hasOwnProperty.call(TOOTH_STATUSES, status)) {
    return fail(400, 'État de dent invalide.');
  }
  const note = String(body.note || '').trim().slice(0, 2000);
  const stamp = nowIso();
  await getDb()
    .prepare(
      `INSERT INTO tooth_records (patient_id, tooth_number, status, note, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(patient_id, tooth_number) DO UPDATE SET
         status = excluded.status, note = excluded.note, updated_at = excluded.updated_at`
    )
    .run(patientId, Number(toothNumber), status, note, stamp);

  if (json) {
    return res.json({
      ok: true,
      record: { tooth_number: Number(toothNumber), status, note, updated_at: stamp },
      message: `Dent ${toothNumber} enregistrée.`,
    });
  }
  flash(req, 'success', `Dent ${toothNumber} enregistrée.`);
  return res.redirect(redirectTo);
});

module.exports = wrapRouter(router);
module.exports.TOOTH_STATUSES = TOOTH_STATUSES;
module.exports.TOOTH_NAMES = TOOTH_NAMES;
module.exports.FDI_TEETH = FDI_TEETH;
module.exports.buildOdontogramContext = buildOdontogramContext;
module.exports.isValidTooth = isValidTooth;
