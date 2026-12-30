'use strict';

const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const multer = require('multer');
const path = require('path');
const { getDb } = require('../db');
const { flash, nowIso, parseTeeth, resolvePatientSite, filterBySite, PATIENT_SITE_COLUMNS } = require('../utils/helpers');
const { toBuffer } = require('../services/radiographs');

const router = express.Router();

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const PHOTO_CATEGORIES = {
  intraorale: 'Intraorale',
  sourire: 'Sourire',
  occlusion: 'Occlusion',
  arcade_sup: 'Arcade supérieure',
  arcade_inf: 'Arcade inférieure',
  profil: 'Profil',
  autre: 'Autre',
};

const PHOTO_STAGES = {
  avant: 'Avant',
  pendant: 'Pendant',
  apres: 'Après',
};

const EXT_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES },
  fileFilter: (_req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    // « image/* » : accepte JPEG, PNG, WebP, GIF et HEIC/HEIF (iPhone / iPad).
    const ok =
      mime.startsWith('image/') ||
      ((mime === 'application/octet-stream' || mime === '') && Boolean(EXT_MIME[ext]));
    cb(ok ? null : new Error('Formats acceptés : photos JPG, PNG, WebP ou HEIC.'), ok);
  },
});

function resolveMime(file) {
  const mime = String(file.mimetype || '').toLowerCase();
  if (mime.startsWith('image/')) return mime === 'image/jpg' ? 'image/jpeg' : mime;
  const ext = path.extname(String(file.originalname || '')).toLowerCase();
  return EXT_MIME[ext] || 'application/octet-stream';
}

function uploadErrorMessage(error) {
  if (error && error.code === 'LIMIT_FILE_SIZE') return 'Photo trop volumineuse (maximum 10 Mo).';
  if (error && error.code === 'LIMIT_UNEXPECTED_FILE') return 'Un seul fichier photo est attendu.';
  return (error && error.message) || 'Envoi de la photo impossible.';
}

function todayDjibouti() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Djibouti',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function normalizeDate(value) {
  const raw = String(value || '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : todayDjibouti();
}

function normalizeTeeth(value) {
  const teeth = parseTeeth(value)
    .map((t) => String(t).replace(/[^0-9]/g, ''))
    .filter((t) => t.length > 0 && t.length <= 2);
  return teeth.length ? teeth.join(', ') : null;
}

const LIST_COLUMNS = `c.id, c.patient_id, c.category, c.stage, c.taken_at, c.teeth, c.notes,
  c.mime_type, c.original_name, c.size_bytes, c.created_by, c.created_at`;

async function listPatients() {
  return getDb()
    .prepare('SELECT id, file_number, last_name, first_name, profession AS display_patient_profession, site, notes, dental_history FROM patients ORDER BY last_name, first_name')
    .all();
}

router.get('/photos', async (req, res) => {
  const filters = {
    patient_id: /^\d+$/.test(String(req.query.patient_id || '')) ? String(req.query.patient_id) : '',
    category: Object.prototype.hasOwnProperty.call(PHOTO_CATEGORIES, req.query.category) ? req.query.category : '',
    stage: Object.prototype.hasOwnProperty.call(PHOTO_STAGES, req.query.stage) ? req.query.stage : '',
  };
  const where = [];
  const params = [];
  if (filters.patient_id) {
    where.push('c.patient_id = ?');
    params.push(Number(filters.patient_id));
  }
  if (filters.category) {
    where.push('c.category = ?');
    params.push(filters.category);
  }
  if (filters.stage) {
    where.push('c.stage = ?');
    params.push(filters.stage);
  }
  const photos = await getDb()
    .prepare(
      `SELECT ${LIST_COLUMNS}, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, ${PATIENT_SITE_COLUMNS}
       FROM clinical_photos c JOIN patients p ON p.id = c.patient_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY c.taken_at DESC, c.id DESC`
    )
    .all(...params);
  photos.forEach((ph) => { ph.site_key = resolvePatientSite(ph); });
  const visiblePhotos = filterBySite(photos, res.locals.siteFilter);
  let patients = await listPatients();
  patients.forEach((p) => { p.site_key = resolvePatientSite(p); });
  patients = filterBySite(patients, res.locals.siteFilter);
  res.render('photos/index', {
    photos: visiblePhotos,
    title: 'Photos buccales',
    patients,
    filters,
    PHOTO_CATEGORIES,
    PHOTO_STAGES,
    today: todayDjibouti(),
  });
});

function handleUpload(patientIdFromRoute) {
  return (req, res, next) => {
    upload.single('image')(req, res, (error) => {
      Promise.resolve(savePhoto(req, res, error, patientIdFromRoute)).catch(next);
    });
  };
}

async function savePhoto(req, res, error, patientIdFromRoute) {
  const body = req.body || {};
  const patientId = Number(patientIdFromRoute ? req.params.id : body.patient_id);
  const backTo = patientIdFromRoute
    ? `/patients/${req.params.id}#photos-buccales`
    : body.return_to === 'patient' && patientId
      ? `/patients/${patientId}#photos-buccales`
      : '/photos';
  const fail = (message) => {
    flash(req, 'error', message);
    return res.redirect(backTo);
  };

  const token = body._csrf || req.headers['x-csrf-token'];
  if (!token || token !== req.session.csrfToken) {
    return fail('Jeton de sécurité invalide. Rechargez la page et réessayez.');
  }
  if (error) return fail(uploadErrorMessage(error));
  if (!Number.isInteger(patientId) || patientId <= 0) return fail('Sélectionnez un patient.');
  const patient = await getDb().prepare('SELECT id FROM patients WHERE id = ?').get(patientId);
  if (!patient) return fail('Patient introuvable.');
  if (!req.file || !req.file.buffer || !req.file.buffer.length) return fail('Ajoutez une photo (appareil photo ou photothèque).');
  if (req.file.size > MAX_PHOTO_BYTES || req.file.buffer.length > MAX_PHOTO_BYTES) {
    return fail('Photo trop volumineuse (maximum 10 Mo).');
  }

  const category = Object.prototype.hasOwnProperty.call(PHOTO_CATEGORIES, body.category) ? body.category : 'intraorale';
  const stage = Object.prototype.hasOwnProperty.call(PHOTO_STAGES, body.stage) ? body.stage : 'avant';
  const notes = String(body.notes || '').trim().slice(0, 2000) || null;
  const createdBy = req.session.user && req.session.user.id ? req.session.user.id : null;

  await getDb()
    .prepare(
      `INSERT INTO clinical_photos (
         patient_id, category, stage, taken_at, teeth, notes,
         mime_type, original_name, size_bytes, image_data, created_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      patientId,
      category,
      stage,
      normalizeDate(body.taken_at),
      normalizeTeeth(body.teeth),
      notes,
      resolveMime(req.file),
      String(req.file.originalname || '').slice(0, 255) || null,
      req.file.buffer.length,
      req.file.buffer,
      createdBy,
      nowIso()
    );
  flash(req, 'success', 'Photo buccale enregistrée.');
  return res.redirect(backTo);
}

router.post('/patients/:id/photos', handleUpload(true));
router.post('/photos', handleUpload(false));

router.get('/photos/:id/image', async (req, res) => {
  if (!/^\d+$/.test(String(req.params.id))) {
    return res.status(404).render('error', { title: 'Introuvable', message: 'Photo buccale introuvable.' });
  }
  const row = await getDb()
    .prepare('SELECT id, mime_type, image_data FROM clinical_photos WHERE id = ?')
    .get(Number(req.params.id));
  const buffer = row ? toBuffer(row.image_data) : null;
  if (!row || !buffer || !buffer.length) {
    return res.status(404).render('error', { title: 'Introuvable', message: 'Photo buccale introuvable.' });
  }
  res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Length', String(buffer.length));
  return res.send(buffer);
});

router.post('/photos/:id/supprimer', async (req, res) => {
  const photo = /^\d+$/.test(String(req.params.id))
    ? await getDb().prepare('SELECT id, patient_id FROM clinical_photos WHERE id = ?').get(Number(req.params.id))
    : null;
  const returnTo = req.body && req.body.return_to === 'patient' && photo
    ? `/patients/${photo.patient_id}#photos-buccales`
    : '/photos';
  if (!photo) {
    flash(req, 'error', 'Photo buccale introuvable.');
    return res.redirect('/photos');
  }
  await getDb().prepare('DELETE FROM clinical_photos WHERE id = ?').run(photo.id);
  flash(req, 'success', 'Photo buccale supprimée.');
  return res.redirect(returnTo);
});

module.exports = wrapRouter(router);
module.exports.PHOTO_CATEGORIES = PHOTO_CATEGORIES;
module.exports.PHOTO_STAGES = PHOTO_STAGES;
