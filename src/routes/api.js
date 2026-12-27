'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {getDb} = require('../db');
const router = express.Router();
router.get('/api/cim10', async (req, res) => {
  const q = `%${String(req.query.q || '').trim()}%`;
  const rows = await getDb().prepare('SELECT id, code, label_fr, category FROM icd10_codes WHERE code LIKE ? OR label_fr LIKE ? ORDER BY code LIMIT 20').all(q, q);
  res.json(rows);
});
router.get('/api/ccam', async (req, res) => {
  const q = `%${String(req.query.q || '').trim()}%`;
  const rows = await getDb().prepare('SELECT id, code, label_fr, category, default_price FROM ccam_acts WHERE code LIKE ? OR label_fr LIKE ? ORDER BY code LIMIT 20').all(q, q);
  res.json(rows);
});
router.get('/api/patients', async (req, res) => {
  const q = `%${String(req.query.q || '').trim()}%`;
  const rows = await getDb().prepare(`SELECT id, file_number, last_name, first_name, phone_country_code, phone_number, email
       FROM patients WHERE file_number != 'EXT-SYNC' AND (
         last_name LIKE ? OR first_name LIKE ? OR email LIKE ? OR phone_number LIKE ? OR file_number LIKE ?
       ) ORDER BY last_name LIMIT 20`).all(q, q, q, q, q);
  res.json(rows);
});
router.get('/api/agenda', async (req, res) => {
  const start = req.query.start || '1970-01-01';
  const end = req.query.end || '2999-01-01';
  const rows = await getDb().prepare(`SELECT a.*, p.last_name, p.first_name FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       WHERE a.deleted_at IS NULL AND a.start_at >= ? AND a.start_at < ?
       ORDER BY a.start_at`).all(start, end);
  res.json(rows);
});
module.exports = wrapRouter(router);

