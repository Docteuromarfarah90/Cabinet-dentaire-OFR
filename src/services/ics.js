'use strict';
const {getDb} = require('../db');
const {getAllSettings} = require('./settings');
const {APPOINTMENT_TYPES, patientName} = require('../utils/helpers');
function foldLine(line) {
  if (line.length <= 75) return line;
  const parts = [];
  let remaining = line;
  parts.push(remaining.slice(0, 75));
  remaining = remaining.slice(75);
  while (remaining.length) {
    parts.push(` ${remaining.slice(0, 74)}`);
    remaining = remaining.slice(74);
  }
  return parts.join('\r\n');
}
function escapeText(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}
function toIcsDate(iso) {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}
function appointmentUid(appointment) {
  return appointment.icloud_uid || `rdv-${appointment.id}@cabinet-omar-farah`;
}
function eventStatus(status) {
  if (status === 'annule') return 'CANCELLED';
  if (status === 'confirme' || status === 'honore') return 'CONFIRMED';
  return 'TENTATIVE';
}
async function buildEvent(appointment, patient, settings) {
  const type = APPOINTMENT_TYPES[appointment.type] || ({
    label: appointment.type
  });
  const summary = `${type.label} — ${patientName(patient)}`;
  const description = [`Dossier ${patient.file_number}`, `Téléphone ${patient.phone_country_code} ${patient.phone_number}`, `E-mail ${patient.email}`, appointment.notes || ''].filter(Boolean).join('\\n');
  const lines = ['BEGIN:VEVENT', `UID:${await appointmentUid(appointment)}`, `DTSTAMP:${toIcsDate(appointment.updated_at || appointment.created_at)}`, `DTSTART:${toIcsDate(appointment.start_at)}`, `DTEND:${toIcsDate(appointment.end_at)}`, `SUMMARY:${escapeText(summary)}`, `DESCRIPTION:${escapeText(description.replace(/\\n/g, '\n'))}`, `LOCATION:${escapeText(settings.clinic_address || '')}`, `STATUS:${eventStatus(appointment.status)}`, `LAST-MODIFIED:${toIcsDate(appointment.updated_at || appointment.created_at)}`, 'END:VEVENT'];
  return lines.map(foldLine).join('\r\n');
}
async function buildCalendar(appointments, settings) {
  const events = (await Promise.all(appointments.map(row => buildEvent(row, row, settings)))).join('\r\n');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cabinet Dr Omar Farah Robleh//Agenda//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${escapeText(settings.practitioner_name || 'Agenda cabinet')}`, `X-WR-TIMEZONE:${settings.timezone || 'Africa/Djibouti'}`, events, 'END:VCALENDAR'];
  return `${lines.filter(Boolean).join('\r\n')}\r\n`;
}
async function listAppointmentsForFeed() {
  return await getDb().prepare(`SELECT a.*, p.file_number, p.last_name, p.first_name, p.profession AS display_patient_profession, p.phone_country_code, p.phone_number, p.email
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       WHERE a.deleted_at IS NULL
       ORDER BY a.start_at`).all();
}
async function generateFeed() {
  const settings = await getAllSettings();
  return await buildCalendar(await listAppointmentsForFeed(), settings);
}
function parseIcsEvents(icsText) {
  const unfolded = String(icsText || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const blocks = unfolded.split('BEGIN:VEVENT').slice(1);
  return blocks.map(block => {
    const body = block.split('END:VEVENT')[0];
    const read = key => {
      const match = body.match(new RegExp(`^${key}[^:]*:(.*)$`, 'm'));
      return match ? match[1].trim() : '';
    };
    const parseDate = value => {
      if (!value) return null;
      if ((/^\d{8}T\d{6}Z$/).test(value)) {
        return new Date(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(9, 11)}:${value.slice(11, 13)}:${value.slice(13, 15)}Z`).toISOString();
      }
      if ((/^\d{8}T\d{6}$/).test(value)) {
        return new Date(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(9, 11)}:${value.slice(11, 13)}:${value.slice(13, 15)}`).toISOString();
      }
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? null : date.toISOString();
    };
    return {
      uid: read('UID'),
      summary: read('SUMMARY').replace(/\\,/g, ',').replace(/\\n/g, '\n'),
      description: read('DESCRIPTION').replace(/\\,/g, ',').replace(/\\n/g, '\n'),
      start: parseDate(read('DTSTART')),
      end: parseDate(read('DTEND')),
      status: read('STATUS'),
      lastModified: parseDate(read('LAST-MODIFIED') || read('DTSTAMP'))
    };
  });
}
module.exports = {
  generateFeed,
  buildEvent,
  buildCalendar,
  parseIcsEvents,
  appointmentUid,
  listAppointmentsForFeed
};

