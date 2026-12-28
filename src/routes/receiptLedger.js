'use strict';

const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const { getDb } = require('../db');
const { flash } = require('../utils/helpers');
const ledger = require('../services/receiptLedger');

const router = express.Router();

function backUrl(req) {
  const params = new URLSearchParams();
  for (const key of ['q', 'mois', 'statut']) {
    const value = req.body && req.body[key] != null ? req.body[key] : req.query[key];
    if (value) params.set(key, String(value));
  }
  const qs = params.toString();
  return '/recus' + (qs ? '?' + qs : '');
}

// Page autonome « Registre des reçus » (séparée des patients et de la facturation).
router.get('/recus', async (req, res) => {
  const db = getDb();
  const { rows, months, summary, filters } = await ledger.listReceipts(db, req.query);
  res.render('receipts/index', {
    title: 'Registre des reçus',
    receipts: rows,
    months,
    summary,
    filters,
    today: ledger.todayDjibouti(),
    statusLabel: ledger.statusLabel,
  });
});

router.get('/recus/export.csv', async (req, res) => {
  const { rows } = await ledger.listReceipts(getDb(), req.query);
  const stamp = ledger.todayDjibouti();
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="registre-des-recus-' + stamp + '.csv"');
  res.send(ledger.toCsv(rows));
});

router.post('/recus', async (req, res) => {
  const v = ledger.validateReceipt(req.body || {});
  if (!v.ok) {
    flash(req, 'error', 'Reçu non enregistré : ' + v.errors.join(' '));
    return res.redirect('/recus');
  }
  const result = await ledger.insertReceipt(getDb(), v.data);
  if (result.inserted) {
    flash(req, 'success', 'Reçu n° ' + v.data.receipt_number + ' enregistré pour ' + v.data.patient_name + '.');
  } else {
    flash(req, 'error', 'Ce reçu existe déjà (même N°, même nom, même date).');
  }
  return res.redirect('/recus');
});

router.post('/recus/:id(\\d+)/statut', async (req, res) => {
  const db = getDb();
  const row = await db.prepare('SELECT * FROM receipt_ledger WHERE id = ?').get(req.params.id);
  if (!row) {
    flash(req, 'error', 'Reçu introuvable.');
    return res.redirect(backUrl(req));
  }
  const next = row.status === ledger.STATUS_A_ENCAISSER ? ledger.STATUS_REGLE : ledger.STATUS_A_ENCAISSER;
  await db.prepare("UPDATE receipt_ledger SET status = ?, updated_at = datetime('now') WHERE id = ?").run(next, row.id);
  flash(req, 'success', 'Reçu n° ' + row.receipt_number + ' : statut « ' + ledger.statusLabel(next) + ' ».');
  return res.redirect(backUrl(req));
});

router.post('/recus/:id(\\d+)/supprimer', async (req, res) => {
  const db = getDb();
  const row = await db.prepare('SELECT * FROM receipt_ledger WHERE id = ?').get(req.params.id);
  if (row) {
    await db.prepare('DELETE FROM receipt_ledger WHERE id = ?').run(row.id);
    flash(req, 'success', 'Reçu n° ' + row.receipt_number + ' supprimé du registre.');
  }
  return res.redirect(backUrl(req));
});

module.exports = wrapRouter(router);
