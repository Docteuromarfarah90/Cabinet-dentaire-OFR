'use strict';

const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const { getDb } = require('../db');
const { flash } = require('../utils/helpers');
const ledger = require('../services/receiptLedger');
const { SECTIONS, getSection } = require('../services/receiptSections');

const router = express.Router();

function basePath(category) {
  const section = getSection(category);
  return section ? section.path : '/recus';
}

function backUrl(req, category) {
  const params = new URLSearchParams();
  for (const key of ['q', 'mois', 'statut']) {
    const value = req.body && req.body[key] != null ? req.body[key] : req.query[key];
    if (value) params.set(key, String(value));
  }
  const qs = params.toString();
  if (!getSection(category)) {
    const posted = req.body && req.body.page_category;
    category = getSection(posted) ? posted : 'nouveau';
  }
  return basePath(category) + (qs ? '?' + qs : '');
}

router.get('/recus/comparaison', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const comparison = await ledger.compareYears(getDb(), q);
  res.render('receipts/compare', {
    title: 'Privé Garde-Côtes — Recherche et comparaison',
    comparison,
    sections: SECTIONS,
    getSection,
  });
});

router.get('/recus/statistiques', async (req, res) => {
  const statistics = await require('../services/receiptStatistics').getStatistics(getDb(), req.query);
  res.setHeader('Cache-Control', 'no-store');
  res.status(statistics.f.errors.length ? 400 : 200).render('receipts/statistics', {
    title: 'Statistiques facturation',
    statistics,
    charts: require('../services/receiptCharts'),
  });
});

// Pages autonomes par année, séparées des patients et de la facturation.
for (const section of SECTIONS) {
  const category = section.key;
  const base = section.path;
  const title = section.title;
  router.get(base, async (req, res) => {
    const { rows, months, summary, filters } = await ledger.listReceipts(getDb(), req.query, category);
    res.render('receipts/index', {
      title,
      receipts: rows,
      months,
      summary,
      filters,
      category,
      section,
      basePath: base,
      today: ledger.todayDjibouti(),
      statusLabel: ledger.statusLabel,
    });
  });

  router.get(base + '/export.csv', async (req, res) => {
    const { rows } = await ledger.listReceipts(getDb(), req.query, category);
    const stamp = ledger.todayDjibouti();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    const prefix = section.exportPrefix;
    res.setHeader('Content-Disposition', 'attachment; filename="' + prefix + stamp + '.csv"');
    res.send(ledger.toCsv(rows));
  });

  router.post(base, async (req, res) => {
    const v = ledger.validateReceipt({ ...(req.body || {}), category });
    if (!v.ok) {
      flash(req, 'error', 'Reçu non enregistré : ' + v.errors.join(' '));
      return res.redirect(base);
    }
    const result = await ledger.insertReceipt(getDb(), v.data);
    if (result.inserted) {
      flash(req, 'success', 'Reçu n° ' + v.data.receipt_number + ' enregistré pour ' + v.data.patient_name + '.');
    } else {
      flash(req, 'error', 'Ce reçu existe déjà (même N°, même nom, même date).');
    }
    return res.redirect(base);
  });
}

// Les actions 2026 gardent leurs adresses ; les autres années ont des identifiants distincts.
const actionScopes = [
  { prefix: '/recus', table: 'receipt_ledger', category: null },
  ...SECTIONS.filter((s) => s.table === 'receipt_ledger_years').map((s) => ({
    prefix: s.path, table: s.table, category: s.key,
  })),
];
for (const scope of actionScopes) {
  const findRow = async (id) => scope.category
    ? getDb().prepare('SELECT * FROM ' + scope.table + ' WHERE id = ? AND category = ?').get(id, scope.category)
    : getDb().prepare('SELECT * FROM ' + scope.table + ' WHERE id = ?').get(id);
router.post(scope.prefix + '/:id(\\d+)/statut', async (req, res) => {
  const db = getDb();
  const row = await findRow(req.params.id);
  if (!row) {
    flash(req, 'error', 'Reçu introuvable.');
    return res.redirect(backUrl(req, scope.category));
  }
  const next = row.status === ledger.STATUS_A_ENCAISSER ? ledger.STATUS_REGLE : ledger.STATUS_A_ENCAISSER;
  await db.prepare("UPDATE " + scope.table + " SET status = ?, updated_at = datetime('now') WHERE id = ?").run(next, row.id);
  flash(req, 'success', 'Reçu n° ' + row.receipt_number + ' : statut « ' + ledger.statusLabel(next) + ' ».');
  return res.redirect(backUrl(req, row.category));
});

router.post(scope.prefix + '/:id(\\d+)/supprimer', async (req, res) => {
  const db = getDb();
  const row = await findRow(req.params.id);
  if (row) {
    await db.prepare('DELETE FROM ' + scope.table + ' WHERE id = ?').run(row.id);
    flash(req, 'success', 'Reçu n° ' + row.receipt_number + ' supprimé du registre.');
  }
  return res.redirect(backUrl(req, row ? row.category : scope.category));
});

}

module.exports = wrapRouter(router);
