'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {getDb} = require('../db');
const {flash, nowIso, resolvePatientSite, filterBySite, PATIENT_SITE_COLUMNS} = require('../utils/helpers');
const router = express.Router();
async function planTotal(planId) {
  return (await getDb().prepare('SELECT COALESCE(SUM(cost), 0) AS total FROM treatment_sessions WHERE plan_id = ?').get(planId)).total;
}
async function loadPlan(id) {
  const plan = await getDb().prepare(`SELECT t.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, p.street, p.district, p.city, p.postal_code, p.country,
              p.phone_country_code, p.phone_number, p.email, ${PATIENT_SITE_COLUMNS}
       FROM treatment_plans t JOIN patients p ON p.id = t.patient_id WHERE t.id = ?`).get(id);
  if (!plan) return null;
  plan.site_key = resolvePatientSite(plan);
  const sessions = await getDb().prepare('SELECT * FROM treatment_sessions WHERE plan_id = ? ORDER BY session_number').all(id);
  for (const session of sessions) {
    session.acts = await getDb().prepare(`SELECT sa.*, c.code, c.label_fr FROM session_acts sa
         LEFT JOIN ccam_acts c ON c.id = sa.ccam_id WHERE sa.session_id = ?`).all(session.id);
  }
  plan.sessions = sessions;
  plan.total = await planTotal(id);
  const done = sessions.filter(session => session.status === 'termine').length;
  plan.progress = sessions.length ? Math.round(done / sessions.length * 100) : 0;
  return plan;
}
router.get('/traitements', async (req, res) => {
  let plans = await getDb().prepare(`SELECT t.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, ${PATIENT_SITE_COLUMNS},
              (SELECT COALESCE(SUM(cost),0) FROM treatment_sessions s WHERE s.plan_id = t.id) AS total
       FROM treatment_plans t JOIN patients p ON p.id = t.patient_id
       ORDER BY t.updated_at DESC`).all();
  plans.forEach((plan) => { plan.site_key = resolvePatientSite(plan); });
  plans = filterBySite(plans, res.locals.siteFilter);
  res.render('treatments/index', {
    title: 'Plans de traitement',
    plans
  });
});
router.get('/patients/:id/traitements/nouveau', async (req, res) => {
  const patient = await getDb().prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
  if (!patient) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Patient introuvable.'
  });
  res.render('treatments/form', {
    title: 'Nouveau plan de traitement',
    patient,
    plan: {
      status: 'planifie',
      category: 'soin_carieux'
    }
  });
});
router.post('/patients/:id/traitements', async (req, res) => {
  const stamp = nowIso();
  const result = await getDb().prepare(`INSERT INTO treatment_plans (patient_id, title, category, status, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`).run(req.params.id, req.body.title, req.body.category, req.body.status || 'planifie', req.body.notes || null, stamp, stamp);
  flash(req, 'success', 'Plan de traitement créé.');
  return res.redirect(`/traitements/${result.lastInsertRowid}`);
});
router.get('/traitements/:id', async (req, res) => {
  const plan = await loadPlan(req.params.id);
  if (!plan) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Plan introuvable.'
  });
  const acts = await getDb().prepare('SELECT * FROM ccam_acts ORDER BY label_fr').all();
  res.render('treatments/show', {
    title: plan.title,
    plan,
    acts
  });
});
router.post('/traitements/:id', async (req, res) => {
  await getDb().prepare('UPDATE treatment_plans SET title=?, category=?, status=?, notes=?, updated_at=? WHERE id=?').run(req.body.title, req.body.category, req.body.status, req.body.notes || null, nowIso(), req.params.id);
  flash(req, 'success', 'Plan mis à jour.');
  return res.redirect(`/traitements/${req.params.id}`);
});
router.post('/traitements/:id/seances', async (req, res) => {
  const count = (await getDb().prepare('SELECT COUNT(*) AS n FROM treatment_sessions WHERE plan_id = ?').get(req.params.id)).n;
  const result = await getDb().prepare(`INSERT INTO treatment_sessions (plan_id, session_number, title, planned_date, completed_date, status, cost, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(req.params.id, count + 1, req.body.title || `Séance ${count + 1}`, req.body.planned_date || null, req.body.completed_date || null, req.body.status || 'planifie', Number(req.body.cost || 0), req.body.notes || null);
  if (req.body.ccam_id) {
    const act = await getDb().prepare('SELECT * FROM ccam_acts WHERE id = ?').get(req.body.ccam_id);
    await getDb().prepare('INSERT INTO session_acts (session_id, ccam_id, teeth, quantity, unit_price) VALUES (?, ?, ?, ?, ?)').run(result.lastInsertRowid, act.id, req.body.teeth || null, Number(req.body.quantity || 1), Number(req.body.unit_price || act.default_price));
    const cost = Number(req.body.quantity || 1) * Number(req.body.unit_price || act.default_price);
    await getDb().prepare('UPDATE treatment_sessions SET cost = ? WHERE id = ?').run(cost, result.lastInsertRowid);
  }
  await getDb().prepare('UPDATE treatment_plans SET updated_at = ? WHERE id = ?').run(nowIso(), req.params.id);
  flash(req, 'success', 'Séance ajoutée.');
  return res.redirect(`/traitements/${req.params.id}`);
});
router.post('/seances/:id', async (req, res) => {
  const session = await getDb().prepare('SELECT * FROM treatment_sessions WHERE id = ?').get(req.params.id);
  await getDb().prepare(`UPDATE treatment_sessions SET title=?, planned_date=?, completed_date=?, status=?, cost=?, notes=? WHERE id=?`).run(req.body.title, req.body.planned_date || null, req.body.completed_date || null, req.body.status, Number(req.body.cost || 0), req.body.notes || null, req.params.id);
  flash(req, 'success', 'Séance mise à jour.');
  return res.redirect(`/traitements/${session.plan_id}`);
});
router.get('/traitements/:id/imprimer', async (req, res) => {
  const plan = await loadPlan(req.params.id);
  if (!plan) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Plan introuvable.'
  });
  res.render('treatments/print', {
    title: 'Devis / plan de traitement',
    plan,
    layout: false
  });
});
module.exports = wrapRouter(router);

