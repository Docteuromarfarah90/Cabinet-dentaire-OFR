'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {getDb} = require('../db');
const {flash, nowIso, nextNumber, resolvePatientSite, filterBySite, PATIENT_SITE_COLUMNS} = require('../utils/helpers');
const router = express.Router();
async function refreshInvoice(invoiceId) {
  const items = await getDb().prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(invoiceId);
  const subtotal = items.reduce((sum, item) => sum + Number(item.line_total), 0);
  const invoice = await getDb().prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  const total = Math.max(0, subtotal - Number(invoice.discount || 0));
  const paid = (await getDb().prepare('SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE invoice_id = ?').get(invoiceId)).total;
  let status = 'impayee';
  if (paid >= total && total > 0) status = 'payee'; else if (paid > 0) status = 'partielle';
  await getDb().prepare('UPDATE invoices SET subtotal=?, total=?, paid_amount=?, status=?, updated_at=? WHERE id=?').run(subtotal, total, paid, status, nowIso(), invoiceId);
}
async function loadInvoice(id) {
  const invoice = await getDb().prepare(`SELECT i.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, p.street, p.district, p.city, p.postal_code, p.country,
              p.phone_country_code, p.phone_number, p.email, ${PATIENT_SITE_COLUMNS}
       FROM invoices i JOIN patients p ON p.id = i.patient_id WHERE i.id = ?`).get(id);
  if (!invoice) return null;
  invoice.site_key = resolvePatientSite(invoice);
  invoice.items = await getDb().prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(id);
  invoice.payments = await getDb().prepare('SELECT * FROM payments WHERE invoice_id = ? ORDER BY paid_at').all(id);
  invoice.receipts = await getDb().prepare('SELECT * FROM receipts WHERE invoice_id = ? ORDER BY issued_at').all(id);
  return invoice;
}
router.get('/factures', async (req, res) => {
  const status = req.query.statut;
  let invoices = status ? await getDb().prepare(`SELECT i.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, ${PATIENT_SITE_COLUMNS} FROM invoices i
           JOIN patients p ON p.id = i.patient_id WHERE i.status = ? ORDER BY i.issue_date DESC`).all(status) : await getDb().prepare(`SELECT i.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, ${PATIENT_SITE_COLUMNS} FROM invoices i
           JOIN patients p ON p.id = i.patient_id ORDER BY i.issue_date DESC`).all();
  invoices.forEach((inv) => { inv.site_key = resolvePatientSite(inv); });
  invoices = filterBySite(invoices, res.locals.siteFilter);
  res.render('invoices/index', {
    title: 'Facturation',
    invoices,
    status
  });
});
router.get('/patients/:id/factures/nouveau', async (req, res) => {
  const patient = await getDb().prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
  if (patient) patient.site_key = resolvePatientSite(patient);
  if (!patient) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Patient introuvable.'
  });
  const acts = await getDb().prepare('SELECT * FROM ccam_acts ORDER BY label_fr').all();
  const plans = await getDb().prepare('SELECT * FROM treatment_plans WHERE patient_id = ?').all(patient.id);
  res.render('invoices/form', {
    title: 'Nouvelle facture',
    patient,
    acts,
    plans,
    planId: req.query.plan_id || ''
  });
});
router.post('/patients/:id/factures', async (req, res) => {
  const last = await getDb().prepare('SELECT number FROM invoices ORDER BY id DESC LIMIT 1').get();
  const stamp = nowIso();
  const result = await getDb().prepare(`INSERT INTO invoices (number, patient_id, treatment_plan_id, issue_date, status, discount, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'impayee', ?, ?, ?, ?)`).run(nextNumber('FAC', last && last.number), req.params.id, req.body.treatment_plan_id || null, req.body.issue_date || stamp.slice(0, 10), Number(req.body.discount || 0), req.body.notes || null, stamp, stamp);
  const invoiceId = result.lastInsertRowid;
  const descriptions = [].concat(req.body.description || []);
  const quantities = [].concat(req.body.quantity || []);
  const prices = [].concat(req.body.unit_price || []);
  const discounts = [].concat(req.body.line_discount || []);
  const ccamIds = [].concat(req.body.ccam_id || []);
  const insert = getDb().prepare(`INSERT INTO invoice_items (invoice_id, ccam_id, description, quantity, unit_price, discount, line_total)
     VALUES (?, ?, ?, ?, ?, ?, ?)`);
  for (let index = 0; index < descriptions.length; index++) {
    const description = descriptions[index];
    if (!description) continue;
    const quantity = Number(quantities[index] || 1);
    const unit = Number(prices[index] || 0);
    const discount = Number(discounts[index] || 0);
    await insert.run(invoiceId, ccamIds[index] || null, description, quantity, unit, discount, quantity * unit - discount);
  }
  if (req.body.treatment_plan_id && descriptions.filter(Boolean).length === 0) {
    const sessions = await getDb().prepare(`SELECT sa.*, c.label_fr, c.id AS act_id FROM treatment_sessions s
         JOIN session_acts sa ON sa.session_id = s.id
         LEFT JOIN ccam_acts c ON c.id = sa.ccam_id
         WHERE s.plan_id = ?`).all(req.body.treatment_plan_id);
    for (const session of sessions) {
      await insert.run(invoiceId, session.act_id, session.label_fr || 'Acte', session.quantity, session.unit_price, 0, session.quantity * session.unit_price);
    }
  }
  await refreshInvoice(invoiceId);
  flash(req, 'success', 'Facture créée.');
  return res.redirect(`/factures/${invoiceId}`);
});
router.get('/factures/:id', async (req, res) => {
  const invoice = await loadInvoice(req.params.id);
  if (!invoice) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Facture introuvable.'
  });
  res.render('invoices/show', {
    title: invoice.number,
    invoice
  });
});
router.post('/factures/:id/paiements', async (req, res) => {
  const invoice = await getDb().prepare('SELECT * FROM invoices WHERE id = ?').get(req.params.id);
  const amount = Number(req.body.amount || 0);
  if (amount <= 0) {
    flash(req, 'error', 'Montant de paiement invalide.');
    return res.redirect(`/factures/${invoice.id}`);
  }
  const stamp = nowIso();
  const payment = await getDb().prepare(`INSERT INTO payments (invoice_id, amount, method, paid_at, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`).run(invoice.id, amount, req.body.method || 'especes', req.body.paid_at || stamp, req.body.notes || null, req.session.user.id);
  const last = await getDb().prepare('SELECT number FROM receipts ORDER BY id DESC LIMIT 1').get();
  await getDb().prepare('INSERT INTO receipts (number, payment_id, invoice_id, patient_id, issued_at) VALUES (?, ?, ?, ?, ?)').run(nextNumber('REC', last && last.number), payment.lastInsertRowid, invoice.id, invoice.patient_id, stamp);
  await refreshInvoice(invoice.id);
  flash(req, 'success', 'Paiement enregistré et reçu généré.');
  return res.redirect(`/factures/${invoice.id}`);
});
router.get('/factures/:id/imprimer', async (req, res) => {
  const invoice = await loadInvoice(req.params.id);
  if (!invoice) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Facture introuvable.'
  });
  res.render('invoices/print', {
    title: invoice.number,
    invoice
  });
});
router.get('/recus/:id/imprimer', async (req, res) => {
  const receipt = await getDb().prepare(`SELECT r.*, p.amount, p.method, p.paid_at, i.number AS invoice_number, i.total, i.paid_amount,
              pt.last_name, pt.first_name, pt.profession AS display_patient_profession, pt.file_number, pt.street, pt.district, pt.city, pt.postal_code, pt.country,
              pt.phone_country_code, pt.phone_number, pt.email,
              pt.site AS patient_site, pt.notes AS patient_notes, pt.dental_history AS patient_dental_history
       FROM receipts r
       JOIN payments p ON p.id = r.payment_id
       JOIN invoices i ON i.id = r.invoice_id
       JOIN patients pt ON pt.id = r.patient_id
       WHERE r.id = ?`).get(req.params.id);
  if (!receipt) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Reçu introuvable.'
  });
  receipt.site_key = resolvePatientSite(receipt);
  res.render('invoices/receipt', {
    title: receipt.number,
    receipt
  });
});
module.exports = wrapRouter(router);

