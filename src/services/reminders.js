'use strict';
const {getDb} = require('../db');
const {nowIso, formatDateTime, formatPhone, patientName} = require('../utils/helpers');
const {getAllSettings} = require('./settings');
const {sendMail} = require('./mail');
const {sendSms} = require('./sms');
async function reminderExists(appointmentId, channel, offsetHours) {
  return await getDb().prepare(`SELECT id FROM reminders
       WHERE appointment_id = ? AND channel = ? AND offset_hours = ? AND status IN ('envoye', 'simule')`).get(appointmentId, channel, offsetHours);
}
async function dueAppointments(offsetHours, windowMinutes = 20) {
  const now = Date.now();
  const target = now + offsetHours * 60 * 60 * 1000;
  const from = new Date(target - windowMinutes * 60 * 1000).toISOString();
  const to = new Date(target + windowMinutes * 60 * 1000).toISOString();
  return await getDb().prepare(`SELECT a.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.email, p.phone_country_code, p.phone_number, p.file_number
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       WHERE a.deleted_at IS NULL
         AND a.status IN ('planifie', 'confirme')
         AND a.start_at >= ? AND a.start_at <= ?`).all(from, to);
}
async function sendReminder(appointment, channel, offsetHours, {manual = false} = {}) {
  if (!manual && await reminderExists(appointment.id, channel, offsetHours)) {
    return {
      skipped: true
    };
  }
  const settings = await getAllSettings();
  const when = formatDateTime(appointment.start_at, settings.timezone);
  const name = patientName(appointment);
  const text = `Bonjour ${appointment.first_name}, rappel : rendez-vous au cabinet du ${settings.practitioner_name} le ${when}. En cas d’empêchement, merci de nous prévenir.`;
  let result = {
    ok: true,
    simulated: true
  };
  if (channel === 'email') {
    result = await sendMail({
      to: appointment.email,
      subject: `Rappel de rendez-vous — ${settings.practitioner_name}`,
      text
    });
  } else if (channel === 'sms') {
    result = await sendSms({
      to: formatPhone(appointment.phone_country_code, appointment.phone_number).replace(/\s/g, ''),
      text
    });
  } else {
    await getDb().prepare(`INSERT INTO notifications (user_id, title, body, link, created_at)
         VALUES (NULL, ?, ?, ?, ?)`).run(`Rappel ${offsetHours}h — ${name}`, text, `/agenda?date=${appointment.start_at.slice(0, 10)}`, nowIso());
  }
  const status = result.ok ? result.simulated ? 'simule' : 'envoye' : 'erreur';
  await getDb().prepare(`INSERT INTO reminders (
        appointment_id, patient_id, channel, offset_hours, status, scheduled_for, sent_at, error, payload, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(appointment.id, appointment.patient_id, channel, offsetHours, status, appointment.start_at, nowIso(), result.error || null, text, nowIso());
  return {
    status,
    result
  };
}
async function processDueReminders() {
  const sent = [];
  for (const offset of [24, 2]) {
    const appointments = await dueAppointments(offset);
    for (const appointment of appointments) {
      for (const channel of ['in_app', 'email', 'sms']) {
        const outcome = await sendReminder(appointment, channel, offset);
        if (!outcome.skipped) sent.push({
          appointmentId: appointment.id,
          channel,
          offset,
          status: outcome.status
        });
      }
    }
  }
  return sent;
}
async function sendManual(appointmentId) {
  const appointment = await getDb().prepare(`SELECT a.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.email, p.phone_country_code, p.phone_number, p.file_number
       FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?`).get(appointmentId);
  if (!appointment) throw new Error('Rendez-vous introuvable');
  const results = [];
  for (const channel of ['in_app', 'email', 'sms']) {
    results.push(await sendReminder(appointment, channel, 0, {
      manual: true
    }));
  }
  return results;
}
async function upcomingReminders() {
  const now = new Date().toISOString();
  const limit = new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString();
  return await getDb().prepare(`SELECT a.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.phone_country_code, p.phone_number, p.email,
              p.site AS patient_site, p.notes AS patient_notes, p.dental_history AS patient_dental_history
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE a.deleted_at IS NULL AND a.status IN ('planifie', 'confirme')
         AND a.start_at >= ? AND a.start_at <= ?
       ORDER BY a.start_at`).all(now, limit);
}
module.exports = {
  processDueReminders,
  sendManual,
  sendReminder,
  upcomingReminders,
  dueAppointments
};

