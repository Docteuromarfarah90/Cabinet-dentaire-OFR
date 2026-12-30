'use strict';
const express = require('express');
const { wrapRouter } = require('../utils/asyncHandler');
const {getDb} = require('../db');
const {flash, nowIso, zonedLocalToUtcIso, toDateInput, addDays, normalizeSite, appointmentPatientSite, resolvePatientSite, resolveAppointmentSite, filterBySite, PATIENT_SITE_COLUMNS} = require('../utils/helpers');

async function siteForAppointment(patientId, requested, title, notes) {
  const chosen = normalizeSite(requested);
  if (chosen) return chosen;
  const detected = resolveAppointmentSite({ title, notes });
  if (detected) return detected;
  const patient = await getDb().prepare('SELECT site, notes, dental_history, profession FROM patients WHERE id = ?').get(patientId);
  return resolvePatientSite(patient);
}

const PATIENT_CHOICES = "SELECT id, file_number, last_name, first_name, profession AS display_patient_profession, site, notes, dental_history FROM patients WHERE file_number != 'EXT-SYNC' ORDER BY last_name";
function decoratePatients(patients) {
  patients.forEach((p) => { p.site_key = resolvePatientSite(p); });
  return patients;
}
const {pushAppointment} = require('../services/calendarSync');
const {sendManual} = require('../services/reminders');
const router = express.Router();
async function overlaps(start, end, excludeId) {
  const rows = await getDb().prepare(`SELECT id, start_at, end_at FROM appointments
       WHERE deleted_at IS NULL AND status NOT IN ('annule')
         AND start_at < ? AND end_at > ?`).all(end, start);
  return rows.filter(row => String(row.id) !== String(excludeId || ''));
}
async function loadRange(startIso, endIso) {
  return await getDb().prepare(`SELECT a.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, p.phone_country_code, p.phone_number, ${PATIENT_SITE_COLUMNS}
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE a.deleted_at IS NULL AND a.start_at < ? AND a.end_at > ?
       ORDER BY a.start_at`).all(endIso, startIso);
}
router.get('/agenda', async (req, res) => {
  const view = ['jour', 'semaine', 'mois'].includes(req.query.vue) ? req.query.vue : 'semaine';
  const timezone = res.locals.timezone;
  const date = req.query.date || toDateInput(new Date().toISOString(), timezone);
  let startLocal = date;
  let days = 1;
  if (view === 'semaine') {
    const local = new Date(`${date}T12:00:00Z`);
    const weekday = (local.getUTCDay() + 6) % 7;
    startLocal = addDays(new Date(`${date}T00:00:00Z`), -weekday).toISOString().slice(0, 10);
    days = 7;
  } else if (view === 'mois') {
    startLocal = `${date.slice(0, 7)}-01`;
    const startDate = new Date(`${startLocal}T00:00:00Z`);
    const next = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + 1, 1));
    days = Math.round((next - startDate) / 86400000);
  }
  const startIso = zonedLocalToUtcIso(`${startLocal}T00:00`, timezone);
  const endLocal = addDays(new Date(`${startLocal}T00:00:00Z`), days).toISOString().slice(0, 10);
  const endIso = zonedLocalToUtcIso(`${endLocal}T00:00`, timezone);
  let appointments = await loadRange(startIso, endIso);
  appointments.forEach((a) => { a.site_key = resolveAppointmentSite(a); a.patient_site_key = appointmentPatientSite(a); });
  appointments = filterBySite(appointments, res.locals.siteFilter);
  const patients = decoratePatients(await getDb().prepare(PATIENT_CHOICES).all());
  res.render('agenda/index', {
    title: 'Agenda',
    view,
    date,
    startLocal,
    days,
    appointments,
    patients
  });
});
router.get('/agenda/nouveau', async (req, res) => {
  const patients = decoratePatients(await getDb().prepare(PATIENT_CHOICES).all());
  const chosenPatient = patients.find((p) => String(p.id) === String(req.query.patient_id || ''));
  res.render('agenda/form', {
    title: 'Nouveau rendez-vous',
    appointment: {
      patient_id: req.query.patient_id || '',
      site: chosenPatient ? chosenPatient.site_key : (res.locals.siteFilter !== 'tous' ? res.locals.siteFilter : ''),
      type: 'consultation',
      status: 'planifie',
      start_at: req.query.start || '',
      end_at: ''
    },
    patients,
    action: '/agenda'
  });
});
router.post('/agenda', async (req, res) => {
  const timezone = res.locals.timezone;
  const start = zonedLocalToUtcIso(req.body.start_at, timezone);
  const end = zonedLocalToUtcIso(req.body.end_at, timezone);
  if (!req.body.patient_id || !start || !end || end <= start) {
    flash(req, 'error', 'Patient, début et fin valides sont obligatoires.');
    return res.redirect('/agenda/nouveau');
  }
  const conflicts = await overlaps(start, end);
  if (conflicts.length && req.body.force !== '1') {
    flash(req, 'error', 'Ce créneau chevauche un autre rendez-vous. Cochez « forcer » pour confirmer.');
    return res.redirect('/agenda/nouveau');
  }
  const stamp = nowIso();
  const result = await getDb().prepare(`INSERT INTO appointments (
        patient_id, title, type, status, start_at, end_at, notes, sync_source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'internal', ?, ?)`).run(req.body.patient_id, req.body.title || null, req.body.type || 'consultation', req.body.status || 'planifie', start, end, req.body.notes || null, stamp, stamp);
  const site = await siteForAppointment(req.body.patient_id, req.body.site, req.body.title, req.body.notes);
  if (site) await getDb().prepare('UPDATE appointments SET site = ? WHERE id = ?').run(site, result.lastInsertRowid);
  await pushAppointment(result.lastInsertRowid);
  flash(req, 'success', 'Rendez-vous créé.');
  return res.redirect(`/agenda?date=${req.body.start_at.slice(0, 10)}`);
});
router.get('/agenda/:id/modifier', async (req, res) => {
  const appointment = await getDb().prepare(`SELECT a.*, ${PATIENT_SITE_COLUMNS} FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?`).get(req.params.id);
  if (!appointment) return res.status(404).render('error', {
    title: 'Introuvable',
    message: 'Rendez-vous introuvable.'
  });
  appointment.site_key = resolveAppointmentSite(appointment);
  if (!appointment.site && appointment.site_key) appointment.site = appointment.site_key;
  const patients = decoratePatients(await getDb().prepare(PATIENT_CHOICES).all());
  res.render('agenda/form', {
    title: 'Modifier le rendez-vous',
    appointment,
    patients,
    action: `/agenda/${appointment.id}`
  });
});
router.post('/agenda/:id', async (req, res) => {
  const timezone = res.locals.timezone;
  const start = zonedLocalToUtcIso(req.body.start_at, timezone);
  const end = zonedLocalToUtcIso(req.body.end_at, timezone);
  const conflicts = await overlaps(start, end, req.params.id);
  if (conflicts.length && req.body.force !== '1') {
    flash(req, 'error', 'Ce créneau chevauche un autre rendez-vous.');
    return res.redirect(`/agenda/${req.params.id}/modifier`);
  }
  await getDb().prepare(`UPDATE appointments SET patient_id=?, title=?, type=?, status=?, start_at=?, end_at=?, notes=?, updated_at=?, sync_source='internal'
       WHERE id=?`).run(req.body.patient_id, req.body.title || null, req.body.type, req.body.status, start, end, req.body.notes || null, nowIso(), req.params.id);
  const site = await siteForAppointment(req.body.patient_id, req.body.site, req.body.title, req.body.notes);
  await getDb().prepare('UPDATE appointments SET site = ? WHERE id = ?').run(site, req.params.id);
  await pushAppointment(req.params.id);
  flash(req, 'success', 'Rendez-vous mis à jour.');
  return res.redirect('/agenda');
});
router.post('/agenda/:id/supprimer', async (req, res) => {
  await getDb().prepare("UPDATE appointments SET deleted_at = ?, status = 'annule', updated_at = ? WHERE id = ?").run(nowIso(), nowIso(), req.params.id);
  await pushAppointment(req.params.id);
  flash(req, 'success', 'Rendez-vous annulé et synchronisé.');
  return res.redirect('/agenda');
});
router.post('/agenda/:id/rappel', async (req, res) => {
  try {
    await sendManual(req.params.id);
    flash(req, 'success', 'Rappel manuel envoyé (notification, e-mail et SMS).');
  } catch (error) {
    flash(req, 'error', error.message);
  }
  return res.redirect(req.get('referer') || '/agenda');
});
router.get('/rappels', async (req, res) => {
  let reminders = await getDb().prepare(`SELECT r.*, p.last_name, p.first_name, p.profession AS display_patient_profession, a.start_at, a.patient_id, a.site, a.title, a.notes AS appointment_notes, ${PATIENT_SITE_COLUMNS}
       FROM reminders r
       JOIN patients p ON p.id = r.patient_id
       JOIN appointments a ON a.id = r.appointment_id
       ORDER BY r.created_at DESC LIMIT 200`).all();
  reminders.forEach((r) => {
    r.site_key = resolveAppointmentSite({ site: r.site, title: r.title, notes: r.appointment_notes, patient_site: r.patient_site, patient_notes: r.patient_notes, patient_dental_history: r.patient_dental_history, patient_profession: r.patient_profession });
    r.patient_site_key = appointmentPatientSite(r);
  });
  reminders = filterBySite(reminders, res.locals.siteFilter);
  res.render('agenda/reminders', {
    title: 'Historique des rappels',
    reminders
  });
});
module.exports = wrapRouter(router);

