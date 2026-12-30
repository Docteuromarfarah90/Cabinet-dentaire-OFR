'use strict';
const {getDb} = require('../db');
const {nowIso, zonedLocalToUtcIso, toDateInput, addDays, formatDateTime, formatPhone, patientName, APPOINTMENT_TYPES, APPOINTMENT_STATUSES} = require('../utils/helpers');
const {pushAppointment} = require('./calendarSync');
const TYPES = Object.keys(APPOINTMENT_TYPES);
const STATUSES = Object.keys(APPOINTMENT_STATUSES);
function dayBounds(timezone, dateStr) {
  const day = dateStr || toDateInput(new Date().toISOString(), timezone);
  const [year, month, dayNum] = day.split('-').map(Number);
  const nextDay = new Date(Date.UTC(year, month - 1, dayNum + 1)).toISOString().slice(0, 10);
  return {
    day,
    start: zonedLocalToUtcIso(`${day}T00:00`, timezone),
    end: zonedLocalToUtcIso(`${nextDay}T00:00`, timezone)
  };
}
function serializeAppointment(row, timezone) {
  const type = APPOINTMENT_TYPES[row.type] || ({
    label: row.type
  });
  const patient = {
    id: row.patient_id,
    file_number: row.file_number,
    full_name: patientName(row),
    first_name: row.first_name,
    last_name: row.last_name,
    phone: formatPhone(row.phone_country_code, row.phone_number),
    email: row.email
  };
  return {
    id: row.id,
    patient,
    start_at: row.start_at,
    end_at: row.end_at,
    start_local: formatDateTime(row.start_at, timezone),
    end_local: formatDateTime(row.end_at, timezone),
    type: row.type,
    type_label: type.label,
    status: row.status,
    status_label: APPOINTMENT_STATUSES[row.status] || row.status,
    title: row.title || '',
    motif: row.title || row.notes || type.label,
    notes: row.notes || '',
    spoken_summary: `${formatDateTime(row.start_at, timezone)}, ${patient.full_name}, ${type.label}${row.title ? `, ${row.title}` : ''}`
  };
}
async function listAppointmentsBetween(startIso, endIso) {
  return await getDb().prepare(`SELECT a.*, p.file_number, p.last_name, p.first_name, p.profession AS display_patient_profession, p.phone_country_code, p.phone_number, p.email
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       WHERE a.deleted_at IS NULL AND a.start_at >= ? AND a.start_at < ?
       ORDER BY a.start_at`).all(startIso, endIso);
}
async function findConflicts(start, end, excludeId) {
  const rows = await getDb().prepare(`SELECT a.id, a.start_at, a.end_at, a.type, p.last_name, p.first_name, p.profession AS display_patient_profession
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE a.deleted_at IS NULL AND a.status NOT IN ('annule')
         AND a.start_at < ? AND a.end_at > ?`).all(end, start);
  return rows.filter(row => String(row.id) !== String(excludeId || ''));
}
function parseDateTime(value, timezone) {
  if (!value) return null;
  const raw = String(value).trim();
  if ((/Z$|[+-]\d{2}:\d{2}$/).test(raw)) {
    const date = new Date(raw);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return zonedLocalToUtcIso(raw, timezone);
}
function validateAppointmentInput(body, timezone) {
  const errors = [];
  const patientId = Number(body.patient_id);
  if (!patientId) errors.push('patient_id est obligatoire.');
  const start = parseDateTime(body.start_at, timezone);
  const end = parseDateTime(body.end_at, timezone);
  if (!start) errors.push('start_at est obligatoire et doit être une date/heure valide.');
  if (!end) errors.push('end_at est obligatoire et doit être une date/heure valide.');
  if (start && end && end <= start) errors.push('end_at doit être postérieur à start_at.');
  const type = body.type || 'consultation';
  if (!TYPES.includes(type)) errors.push(`type doit être l’un de : ${TYPES.join(', ')}.`);
  const status = body.status || 'planifie';
  if (!STATUSES.includes(status)) errors.push(`status doit être l’un de : ${STATUSES.join(', ')}.`);
  return {
    errors,
    patientId,
    start,
    end,
    type,
    status
  };
}
async function createAppointment(body, timezone, {force = false} = {}) {
  const parsed = await validateAppointmentInput(body, timezone);
  if (parsed.errors.length) {
    const error = new Error(parsed.errors.join(' '));
    error.status = 400;
    error.details = parsed.errors;
    throw error;
  }
  const patient = await getDb().prepare('SELECT * FROM patients WHERE id = ?').get(parsed.patientId);
  if (!patient) {
    const error = new Error('Patient introuvable.');
    error.status = 404;
    throw error;
  }
  const conflicts = await findConflicts(parsed.start, parsed.end);
  if (conflicts.length && !force && body.force !== true && body.force !== '1') {
    const error = new Error('Ce créneau chevauche un autre rendez-vous.');
    error.status = 409;
    error.conflicts = conflicts.map(row => ({
      id: row.id,
      start_at: row.start_at,
      end_at: row.end_at,
      patient: patientName(row),
      type: row.type
    }));
    throw error;
  }
  const stamp = nowIso();
  const result = await getDb().prepare(`INSERT INTO appointments (
        patient_id, title, type, status, start_at, end_at, notes, sync_source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'internal', ?, ?)`).run(parsed.patientId, body.title || body.motif || null, parsed.type, parsed.status, parsed.start, parsed.end, body.notes || null, stamp, stamp);
  await pushAppointment(result.lastInsertRowid);
  const row = await getDb().prepare(`SELECT a.*, p.file_number, p.last_name, p.first_name, p.profession AS display_patient_profession, p.phone_country_code, p.phone_number, p.email
       FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?`).get(result.lastInsertRowid);
  return await serializeAppointment(row, timezone);
}
async function todayAppointments(timezone) {
  const bounds = await dayBounds(timezone);
  return {
    date: bounds.day,
    timezone,
    appointments: await Promise.all((await listAppointmentsBetween(bounds.start, bounds.end)).map(row => serializeAppointment(row, timezone)))
  };
}
async function upcomingAppointments(timezone, {days = 7, limit = 20} = {}) {
  const safeDays = Math.min(90, Math.max(1, Number(days) || 7));
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const start = new Date().toISOString();
  const end = addDays(new Date(), safeDays).toISOString();
  const rows = (await listAppointmentsBetween(start, end)).filter(row => !['annule'].includes(row.status)).slice(0, safeLimit);
  return {
    timezone,
    days: safeDays,
    limit: safeLimit,
    appointments: await Promise.all(rows.map(row => serializeAppointment(row, timezone)))
  };
}
async function searchPatients(query) {
  const q = `%${String(query || '').trim()}%`;
  return (await getDb().prepare(`SELECT id, file_number, last_name, first_name, profession AS display_patient_profession, phone_country_code, phone_number, email, city, country
       FROM patients
       WHERE file_number != 'EXT-SYNC' AND (
         last_name LIKE ? OR first_name LIKE ? OR email LIKE ? OR phone_number LIKE ?
         OR file_number LIKE ? OR (last_name || ' ' || first_name) LIKE ?
         OR (first_name || ' ' || last_name) LIKE ?
       )
       ORDER BY last_name, first_name
       LIMIT 25`).all(q, q, q, q, q, q, q)).map(row => ({
    id: row.id,
    file_number: row.file_number,
    full_name: patientName(row),
    first_name: row.first_name,
    last_name: row.last_name,
    phone: formatPhone(row.phone_country_code, row.phone_number),
    email: row.email,
    city: row.city,
    country: row.country
  }));
}
async function todayStats(timezone) {
  const bounds = await dayBounds(timezone);
  const appointments = await listAppointmentsBetween(bounds.start, bounds.end);
  const now = new Date().toISOString();
  const counts = {
    total: appointments.length,
    honore: appointments.filter(row => row.status === 'honore').length,
    annule: appointments.filter(row => row.status === 'annule').length,
    absent: appointments.filter(row => row.status === 'absent').length,
    a_venir: appointments.filter(row => ['planifie', 'confirme'].includes(row.status) && row.start_at >= now).length
  };
  const newPatients = (await getDb().prepare("SELECT COUNT(*) AS n FROM patients WHERE created_at >= ? AND created_at < ? AND file_number != 'EXT-SYNC'").get(bounds.start, bounds.end)).n;
  const cash = (await getDb().prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE paid_at >= ? AND paid_at < ?').get(bounds.start, bounds.end)).total;
  return {
    date: bounds.day,
    timezone,
    appointments: counts,
    new_patients: newPatients,
    cash_total: cash,
    spoken_summary: `Aujourd’hui : ${counts.total} rendez-vous, dont ${counts.honore} tenus, ${counts.annule} annulés et ${counts.a_venir} à venir. ${newPatients} nouveau(x) patient(s). Encaissements : ${cash}.`
  };
}
module.exports = {
  dayBounds,
  serializeAppointment,
  findConflicts,
  createAppointment,
  todayAppointments,
  upcomingAppointments,
  searchPatients,
  todayStats,
  validateAppointmentInput
};

