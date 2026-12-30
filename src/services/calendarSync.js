'use strict';
const {getDb} = require('../db');
const {nowIso} = require('../utils/helpers');
const {getAllSettings, setSetting} = require('./settings');
const {buildEvent, appointmentUid} = require('./ics');
const caldav = require('./caldav');
const googleCalendar = require('./googleCalendar');
async function logSync(provider, direction, action, appointmentId, status, message) {
  await getDb().prepare(`INSERT INTO calendar_sync_log (provider, direction, action, appointment_id, status, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`).run(provider, direction, action, appointmentId || null, status, message || null, nowIso());
}
async function loadAppointment(id) {
  return await getDb().prepare(`SELECT a.*, p.file_number, p.last_name, p.first_name, p.profession AS display_patient_profession, p.phone_country_code, p.phone_number, p.email
       FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?`).get(id);
}
async function findOrCreateExternalPatient() {
  const existing = await getDb().prepare("SELECT * FROM patients WHERE file_number = 'EXT-SYNC'").get();
  if (existing) return existing;
  const stamp = nowIso();
  const result = await getDb().prepare(`INSERT INTO patients (
        file_number, last_name, first_name, phone_country_code, phone_number, email,
        notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('EXT-SYNC', 'Synchronisation', 'Externe', '+253', '0000000000', 'sync@cabinet.local', 'Fiche technique pour les événements importés depuis iCloud ou Google.', stamp, stamp);
  return await getDb().prepare('SELECT * FROM patients WHERE id = ?').get(result.lastInsertRowid);
}
async function pushAppointment(appointmentId) {
  const appointment = await loadAppointment(appointmentId);
  if (!appointment) return;
  const settings = await getAllSettings();
  const uid = appointment.icloud_uid || await appointmentUid(appointment);
  if (!appointment.icloud_uid) {
    await getDb().prepare('UPDATE appointments SET icloud_uid = ? WHERE id = ?').run(uid, appointment.id);
    appointment.icloud_uid = uid;
  }
  if (settings.caldav_enabled === 'true' && settings.caldav_username && settings.caldav_calendar_url) {
    try {
      if (appointment.deleted_at || appointment.status === 'annule') {
        await caldav.deleteEvent(appointment);
        await logSync('icloud', 'push', 'delete', appointment.id, 'ok', 'Événement retiré d’iCloud');
      } else {
        const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Cabinet Dr Omar Farah Robleh//FR\r\n${await buildEvent(appointment, appointment, settings)}\r\nEND:VCALENDAR\r\n`;
        const saved = await caldav.putEvent(appointment, ics);
        await getDb().prepare('UPDATE appointments SET icloud_etag = ?, icloud_href = ?, last_synced_at = ? WHERE id = ?').run(saved.etag || appointment.icloud_etag, saved.href, nowIso(), appointment.id);
        await logSync('icloud', 'push', 'upsert', appointment.id, 'ok', 'Événement poussé vers iCloud');
      }
    } catch (error) {
      await logSync('icloud', 'push', 'upsert', appointment.id, 'erreur', error.message);
    }
  }
  if (settings.google_enabled === 'true' && settings.google_refresh_token) {
    try {
      if (appointment.deleted_at || appointment.status === 'annule') {
        await googleCalendar.deleteEvent(appointment.google_event_id);
        await logSync('google', 'push', 'delete', appointment.id, 'ok', 'Événement retiré de Google');
      } else {
        const saved = await googleCalendar.upsertEvent(appointment, appointment, settings);
        if (saved && saved.id) {
          await getDb().prepare('UPDATE appointments SET google_event_id = ?, last_synced_at = ? WHERE id = ?').run(saved.id, nowIso(), appointment.id);
        }
        await logSync('google', 'push', 'upsert', appointment.id, 'ok', 'Événement poussé vers Google');
      }
    } catch (error) {
      await logSync('google', 'push', 'upsert', appointment.id, 'erreur', error.message);
    }
  }
}
function remoteWins(localUpdated, remoteUpdated) {
  if (!remoteUpdated) return false;
  if (!localUpdated) return true;
  return new Date(remoteUpdated).getTime() > new Date(localUpdated).getTime();
}
async function pullIcloud() {
  const settings = await getAllSettings();
  if (settings.caldav_enabled !== 'true') return {
    pulled: 0
  };
  const events = await caldav.listEvents();
  let pulled = 0;
  const seen = new Set();
  for (const event of events) {
    if (!event.uid || !event.start) continue;
    seen.add(event.uid);
    const local = await getDb().prepare('SELECT * FROM appointments WHERE icloud_uid = ?').get(event.uid);
    if (!local) {
      const patient = await findOrCreateExternalPatient();
      const stamp = nowIso();
      const result = await getDb().prepare(`INSERT INTO appointments (
            patient_id, title, type, status, start_at, end_at, notes,
            icloud_uid, icloud_etag, icloud_href, sync_source, created_at, updated_at
          ) VALUES (?, ?, 'consultation', 'planifie', ?, ?, ?, ?, ?, ?, 'icloud', ?, ?)`).run(patient.id, event.summary || 'Rendez-vous iCloud', event.start, event.end || event.start, event.description || '', event.uid, event.etag || '', event.href || '', stamp, event.lastModified || stamp);
      pulled += 1;
      await logSync('icloud', 'pull', 'create', result.lastInsertRowid, 'ok', event.summary);
      await pushAppointment(result.lastInsertRowid);
      continue;
    }
    if (remoteWins(local.updated_at, event.lastModified) && (event.etag !== local.icloud_etag || event.start !== local.start_at)) {
      await getDb().prepare(`UPDATE appointments SET start_at = ?, end_at = ?, title = ?, notes = ?, icloud_etag = ?, icloud_href = ?,
           status = ?, updated_at = ?, sync_source = 'icloud' WHERE id = ?`).run(event.start, event.end || event.start, event.summary || local.title, event.description || local.notes, event.etag || local.icloud_etag, event.href || local.icloud_href, event.status === 'CANCELLED' ? 'annule' : local.status, event.lastModified || nowIso(), local.id);
      pulled += 1;
      await logSync('icloud', 'pull', 'update', local.id, 'ok', 'Mise à jour last-write-wins');
      await pushAppointment(local.id);
    }
  }
  const locals = await getDb().prepare("SELECT * FROM appointments WHERE icloud_uid IS NOT NULL AND deleted_at IS NULL AND status != 'annule'").all();
  for (const local of locals) {
    if (local.sync_source === 'icloud' && !seen.has(local.icloud_uid)) {
      await getDb().prepare("UPDATE appointments SET status = 'annule', updated_at = ?, sync_source = 'icloud' WHERE id = ?").run(nowIso(), local.id);
      await logSync('icloud', 'pull', 'delete', local.id, 'ok', 'Supprimé côté iCloud');
      await pushAppointment(local.id);
    }
  }
  await setSetting('caldav_last_sync', nowIso());
  await setSetting('caldav_last_status', `OK — ${pulled} changement(s)`);
  return {
    pulled
  };
}
async function pullGoogle() {
  const settings = await getAllSettings();
  if (settings.google_enabled !== 'true') return {
    pulled: 0
  };
  const events = await googleCalendar.listEvents();
  let pulled = 0;
  const seen = new Set();
  for (const event of events) {
    if (!event.id) continue;
    seen.add(event.id);
    const localId = event.extendedProperties?.private?.cabinetAppointmentId;
    let local = await getDb().prepare('SELECT * FROM appointments WHERE google_event_id = ?').get(event.id);
    if (!local && localId) local = await getDb().prepare('SELECT * FROM appointments WHERE id = ?').get(Number(localId));
    const start = event.start?.dateTime || (event.start?.date ? `${event.start.date}T00:00:00.000Z` : null);
    const end = event.end?.dateTime || (event.end?.date ? `${event.end.date}T00:00:00.000Z` : start);
    if (event.status === 'cancelled') {
      if (local && local.status !== 'annule') {
        await getDb().prepare("UPDATE appointments SET status = 'annule', updated_at = ?, sync_source = 'google' WHERE id = ?").run(event.updated || nowIso(), local.id);
        pulled += 1;
        await logSync('google', 'pull', 'delete', local.id, 'ok', 'Annulé côté Google');
        await pushAppointment(local.id);
      }
      continue;
    }
    if (!start) continue;
    if (!local) {
      const patient = await findOrCreateExternalPatient();
      const stamp = nowIso();
      const result = await getDb().prepare(`INSERT INTO appointments (
            patient_id, title, type, status, start_at, end_at, notes,
            google_event_id, sync_source, created_at, updated_at
          ) VALUES (?, ?, 'consultation', 'planifie', ?, ?, ?, ?, 'google', ?, ?)`).run(patient.id, event.summary || 'Rendez-vous Google', start, end, event.description || '', event.id, stamp, event.updated || stamp);
      pulled += 1;
      await logSync('google', 'pull', 'create', result.lastInsertRowid, 'ok', event.summary);
      await pushAppointment(result.lastInsertRowid);
      continue;
    }
    if (!local.google_event_id) {
      await getDb().prepare('UPDATE appointments SET google_event_id = ? WHERE id = ?').run(event.id, local.id);
    }
    if (remoteWins(local.updated_at, event.updated)) {
      await getDb().prepare(`UPDATE appointments SET start_at = ?, end_at = ?, title = ?, notes = ?, google_event_id = ?,
           updated_at = ?, sync_source = 'google' WHERE id = ?`).run(start, end, event.summary || local.title, event.description || local.notes, event.id, event.updated || nowIso(), local.id);
      pulled += 1;
      await logSync('google', 'pull', 'update', local.id, 'ok', 'Mise à jour last-write-wins');
      await pushAppointment(local.id);
    }
  }
  await setSetting('google_last_sync', nowIso());
  await setSetting('google_last_status', `OK — ${pulled} changement(s)`);
  return {
    pulled
  };
}
async function syncAll() {
  const settings = await getAllSettings();
  const result = {
    icloud: null,
    google: null,
    pushed: 0
  };
  const pending = await getDb().prepare(`SELECT id FROM appointments
       WHERE last_synced_at IS NULL OR updated_at > last_synced_at
       ORDER BY updated_at`).all();
  for (const row of pending) {
    await pushAppointment(row.id);
    result.pushed += 1;
  }
  if (settings.caldav_enabled === 'true') {
    try {
      result.icloud = await pullIcloud();
    } catch (error) {
      await setSetting('caldav_last_status', error.message);
      await logSync('icloud', 'pull', 'sync', null, 'erreur', error.message);
      result.icloud = {
        error: error.message
      };
    }
  }
  if (settings.google_enabled === 'true') {
    try {
      result.google = await pullGoogle();
    } catch (error) {
      await setSetting('google_last_status', error.message);
      await logSync('google', 'pull', 'sync', null, 'erreur', error.message);
      result.google = {
        error: error.message
      };
    }
  }
  await setSetting('last_full_sync', nowIso());
  return result;
}
module.exports = {
  pushAppointment,
  pullIcloud,
  pullGoogle,
  syncAll,
  logSync
};

