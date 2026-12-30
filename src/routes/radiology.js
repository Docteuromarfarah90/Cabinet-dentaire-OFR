'use strict';

const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const multer = require('multer');
const { getDb } = require('../db');
const { flash, nowIso, parseTeeth, resolvePatientSite, filterBySite, PATIENT_SITE_COLUMNS } = require('../utils/helpers');
const {
  MAX_RADIOGRAPH_BYTES,
  ALLOWED_MIME_TYPES,
  RADIOGRAPH_LIST_COLUMNS,
  decodeDataUrl,
  loadRadiographImage,
} = require('../services/radiographs');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_RADIOGRAPH_BYTES,
  },
  fileFilter: (_req, file, cb) => {
    const ok = ALLOWED_MIME_TYPES.has(file.mimetype);
    cb(ok ? null : new Error('Formats acceptés : JPG, PNG, WebP.'), ok);
  },
});

function uploadErrorMessage(error) {
  if (error && error.code === 'LIMIT_FILE_SIZE') {
    return 'Image trop volumineuse (maximum 10 Mo).';
  }
  return error.message;
}

async function sendRadiographImage(req, res) {
  const image = await loadRadiographImage(req.params.id);
  if (!image) {
    return res.status(404).render('error', {
      title: 'Introuvable',
      message: 'Image radiologique introuvable.',
    });
  }
  res.setHeader('Content-Type', image.mimeType);
  res.setHeader('Cache-Control', 'private');
  res.setHeader('Content-Length', String(image.buffer.length));
  return res.send(image.buffer);
}

router.get('/radiologie', async (req, res) => {
  const radiographs = await getDb()
    .prepare(
      `SELECT ${RADIOGRAPH_LIST_COLUMNS}, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, ${PATIENT_SITE_COLUMNS}
       FROM radiographs r JOIN patients p ON p.id = r.patient_id
       ORDER BY r.taken_at DESC`
    )
    .all();
  radiographs.forEach((r) => { r.site_key = resolvePatientSite(r); });
  const visibleRadiographs = filterBySite(radiographs, res.locals.siteFilter);
  const odontogram = await require('./odontogram').buildOdontogramContext(req.query, res.locals.siteFilter);
  res.render('radiology/index', {
    title: 'Radiologie',
    radiographs: visibleRadiographs,
    ...odontogram,
    extraScripts: ['/public/odontogram3d.js'],
  });
});

router.get('/patients/:id/radiologie/nouveau', async (req, res) => {
  const patient = await getDb().prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
  if (!patient) {
    return res.status(404).render('error', {
      title: 'Introuvable',
      message: 'Patient introuvable.',
    });
  }
  const diagnoses = await getDb()
    .prepare(
      `SELECT d.id, c.code, c.label_fr FROM patient_diagnoses d JOIN icd10_codes c ON c.id = d.icd10_id WHERE d.patient_id = ?`
    )
    .all(patient.id);
  const plans = await getDb().prepare('SELECT id, title FROM treatment_plans WHERE patient_id = ?').all(patient.id);
  const acts = await getDb().prepare("SELECT * FROM ccam_acts WHERE category = 'radiologie' ORDER BY label_fr").all();
  res.render('radiology/form', {
    title: 'Nouvelle radiographie',
    patient,
    diagnoses,
    plans,
    acts,
  });
});

router.post('/patients/:id/radiologie', (req, res, next) => {
  upload.single('image')(req, res, (error) => {
    Promise.resolve(handleRadiographUpload(req, res, error)).catch(next);
  });
});

async function handleRadiographUpload(req, res, error) {
    const token = (req.body && req.body._csrf) || req.headers['x-csrf-token'];
    if (!token || token !== req.session.csrfToken) {
      flash(req, 'error', 'Jeton de sécurité invalide. Rechargez la page et réessayez.');
      return res.redirect(`/patients/${req.params.id}/radiologie/nouveau`);
    }
    if (error) {
      flash(req, 'error', uploadErrorMessage(error));
      return res.redirect(`/patients/${req.params.id}/radiologie/nouveau`);
    }
    if (!req.file || !req.file.buffer || !req.file.buffer.length) {
      flash(req, 'error', 'Ajoutez une image radiologique.');
      return res.redirect(`/patients/${req.params.id}/radiologie/nouveau`);
    }
    if (req.file.size > MAX_RADIOGRAPH_BYTES || req.file.buffer.length > MAX_RADIOGRAPH_BYTES) {
      flash(req, 'error', 'Image trop volumineuse (maximum 10 Mo).');
      return res.redirect(`/patients/${req.params.id}/radiologie/nouveau`);
    }
    const diagnosis = req.body.diagnosis_id
      ? await getDb().prepare('SELECT * FROM patient_diagnoses WHERE id = ?').get(req.body.diagnosis_id)
      : null;
    const result = await getDb()
      .prepare(
        `INSERT INTO radiographs (
          patient_id, type, taken_at, teeth, icd10_id, ccam_id, treatment_plan_id,
          original_path, original_filename, mime_type, file_size, image_data, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.params.id,
        req.body.type,
        req.body.taken_at || nowIso().slice(0, 10),
        parseTeeth(req.body.teeth).join(','),
        diagnosis ? diagnosis.icd10_id : null,
        req.body.ccam_id || null,
        req.body.treatment_plan_id || null,
        '',
        req.file.originalname,
        req.file.mimetype,
        req.file.buffer.length,
        req.file.buffer,
        req.body.notes || null,
        nowIso()
      );
    await getDb()
      .prepare('UPDATE radiographs SET original_path = ? WHERE id = ?')
      .run(`/radiologie/${result.lastInsertRowid}/image`, result.lastInsertRowid);
    flash(req, 'success', 'Radiographie enregistrée.');
    return res.redirect(`/patients/${req.params.id}`);
}

router.get('/radiologie/:id/image', sendRadiographImage);
router.get('/radiology/:id/image', sendRadiographImage);

router.get('/radiologie/:id', async (req, res) => {
  const radio = await getDb()
    .prepare(
      `SELECT ${RADIOGRAPH_LIST_COLUMNS}, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, ${PATIENT_SITE_COLUMNS}, c.code AS icd_code, c.label_fr AS icd_label,
              a.code AS ccam_code, a.label_fr AS ccam_label, t.title AS plan_title
       FROM radiographs r
       JOIN patients p ON p.id = r.patient_id
       LEFT JOIN icd10_codes c ON c.id = r.icd10_id
       LEFT JOIN ccam_acts a ON a.id = r.ccam_id
       LEFT JOIN treatment_plans t ON t.id = r.treatment_plan_id
       WHERE r.id = ?`
    )
    .get(req.params.id);
  if (!radio) {
    return res.status(404).render('error', {
      title: 'Introuvable',
      message: 'Cliché introuvable.',
    });
  }
  const annotation = await getDb()
    .prepare('SELECT annotations_json FROM radiograph_annotations WHERE radiograph_id = ?')
    .get(radio.id);
  const history = await getDb()
    .prepare(
      `SELECT id, type, taken_at FROM radiographs WHERE patient_id = ? ORDER BY taken_at DESC, id DESC`
    )
    .all(radio.patient_id);
  radio.site_key = resolvePatientSite(radio);
  res.render('radiology/viewer', {
    title: 'Visualiseur radiologique',
    radio,
    annotation: annotation ? annotation.annotations_json : '[]',
    history,
  });
});

router.post('/radiologie/:id/annotations', async (req, res) => {
  const radio = await getDb().prepare('SELECT id FROM radiographs WHERE id = ?').get(req.params.id);
  if (!radio) {
    return res.status(404).json({
      error: 'Cliché introuvable',
    });
  }
  const json = typeof req.body.annotations === 'string' ? req.body.annotations : JSON.stringify(req.body.annotations || []);
  let annotatedBuffer = null;
  let annotatedMime = null;
  if (req.body.imageData) {
    const decoded = decodeDataUrl(req.body.imageData);
    if (!decoded) {
      return res.status(400).json({
        error: 'Image annotée invalide.',
      });
    }
    if (decoded.buffer.length > MAX_RADIOGRAPH_BYTES) {
      return res.status(413).json({
        error: 'Image annotée trop volumineuse (maximum 10 Mo).',
      });
    }
    annotatedBuffer = decoded.buffer;
    annotatedMime = decoded.mimeType;
  }
  await getDb()
    .prepare(
      `INSERT INTO radiograph_annotations (
         radiograph_id, annotations_json, annotated_image_path, annotated_image_data, annotated_mime_type, annotated_file_size, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(radiograph_id) DO UPDATE SET
         annotations_json = excluded.annotations_json,
         annotated_image_path = COALESCE(excluded.annotated_image_path, radiograph_annotations.annotated_image_path),
         annotated_image_data = COALESCE(excluded.annotated_image_data, radiograph_annotations.annotated_image_data),
         annotated_mime_type = COALESCE(excluded.annotated_mime_type, radiograph_annotations.annotated_mime_type),
         annotated_file_size = COALESCE(excluded.annotated_file_size, radiograph_annotations.annotated_file_size),
         updated_at = excluded.updated_at`
    )
    .run(
      radio.id,
      json,
      annotatedBuffer ? `/radiologie/${radio.id}/image` : null,
      annotatedBuffer,
      annotatedMime,
      annotatedBuffer ? annotatedBuffer.length : null,
      nowIso()
    );
  if (req.headers.accept && req.headers.accept.includes('application/json')) {
    return res.json({
      ok: true,
    });
  }
  flash(req, 'success', 'Annotations enregistrées sans modifier le cliché original.');
  return res.redirect(`/radiologie/${radio.id}`);
});

module.exports = wrapRouter(router);
