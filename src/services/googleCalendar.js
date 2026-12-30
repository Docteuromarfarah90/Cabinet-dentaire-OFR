'use strict';
const {getAllSettings, setSetting} = require('./settings');
const {patientName} = require('../utils/helpers');
const config = require('../config');
const SCOPES = ['https://www.googleapis.com/auth/calendar', 'https://www.googleapis.com/auth/calendar.events'].join(' ');
async function credentials() {
  const settings = await getAllSettings();
  return {
    clientId: settings.google_client_id || config.google.clientId,
    clientSecret: settings.google_client_secret || config.google.clientSecret,
    redirectUri: settings.google_redirect_uri || config.google.redirectUri || `${config.appUrl}/parametres/google/callback`,
    refreshToken: settings.google_refresh_token,
    accessToken: settings.google_access_token,
    expiry: settings.google_token_expiry,
    calendarId: settings.google_calendar_id || 'primary'
  };
}
async function authUrl(state) {
  const creds = await credentials();
  if (!creds.clientId || !creds.redirectUri) {
    throw new Error('Configurez le Client ID et l’URI de redirection Google.');
  }
  const params = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: creds.redirectUri,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}
async function exchangeCode(code) {
  const creds = await credentials();
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({
      code,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      redirect_uri: creds.redirectUri,
      grant_type: 'authorization_code'
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || data.error || 'Échange OAuth impossible');
  await persistTokens(data);
  return data;
}
async function persistTokens(data) {
  if (data.access_token) await setSetting('google_access_token', data.access_token);
  if (data.refresh_token) await setSetting('google_refresh_token', data.refresh_token);
  if (data.expires_in) {
    await setSetting('google_token_expiry', String(Date.now() + Number(data.expires_in) * 1000 - 30000));
  }
  await setSetting('google_enabled', 'true');
}
async function refreshAccessToken() {
  const creds = await credentials();
  if (!creds.refreshToken) throw new Error('Compte Google non connecté.');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
      grant_type: 'refresh_token'
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || 'Rafraîchissement du jeton Google impossible');
  await persistTokens(data);
  return data.access_token;
}
async function getAccessToken() {
  const creds = await credentials();
  if (creds.accessToken && Number(creds.expiry || 0) > Date.now()) return creds.accessToken;
  return await refreshAccessToken();
}
async function googleFetch(path, options = {}) {
  const token = await getAccessToken();
  const response = await fetch(`https://www.googleapis.com/calendar/v3${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...options.headers || ({})
    }
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error?.message || `Google Calendar ${response.status}`);
  }
  return data;
}
async function listCalendars() {
  const data = await googleFetch('/users/me/calendarList');
  return (data.items || []).map(item => ({
    id: item.id,
    name: item.summary
  }));
}
async function listEvents() {
  const creds = await credentials();
  const events = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      singleEvents: 'true',
      maxResults: '250',
      showDeleted: 'true'
    });
    if (pageToken) params.set('pageToken', pageToken);
    const data = await googleFetch(`/calendars/${encodeURIComponent(creds.calendarId)}/events?${params}`);
    events.push(...data.items || []);
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return events;
}
function toGoogleEvent(appointment, patient, settings) {
  return {
    summary: `${appointment.title || appointment.type} — ${patientName(patient)}`,
    description: [`Dossier ${patient.file_number}`, `Tél. ${patient.phone_country_code} ${patient.phone_number}`, patient.email, appointment.notes || '', `cabinetAppointmentId=${appointment.id}`].filter(Boolean).join('\n'),
    location: settings.clinic_address || '',
    start: {
      dateTime: appointment.start_at,
      timeZone: settings.timezone || 'Africa/Djibouti'
    },
    end: {
      dateTime: appointment.end_at,
      timeZone: settings.timezone || 'Africa/Djibouti'
    },
    status: appointment.status === 'annule' ? 'cancelled' : 'confirmed',
    extendedProperties: {
      private: {
        cabinetAppointmentId: String(appointment.id),
        icloudUid: appointment.icloud_uid || ''
      }
    }
  };
}
async function upsertEvent(appointment, patient, settings) {
  const creds = await credentials();
  const body = toGoogleEvent(appointment, patient, settings);
  if (appointment.google_event_id) {
    return await googleFetch(`/calendars/${encodeURIComponent(creds.calendarId)}/events/${encodeURIComponent(appointment.google_event_id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body)
    });
  }
  return await googleFetch(`/calendars/${encodeURIComponent(creds.calendarId)}/events`, {
    method: 'POST',
    body: JSON.stringify(body)
  });
}
async function deleteEvent(eventId) {
  if (!eventId) return;
  const creds = await credentials();
  try {
    await googleFetch(`/calendars/${encodeURIComponent(creds.calendarId)}/events/${encodeURIComponent(eventId)}`, {
      method: 'DELETE'
    });
  } catch (error) {
    if (!(/404|Resource has been deleted/i).test(error.message)) throw error;
  }
}
async function disconnect() {
  await setSetting('google_refresh_token', '');
  await setSetting('google_access_token', '');
  await setSetting('google_token_expiry', '');
  await setSetting('google_enabled', 'false');
}
module.exports = {
  authUrl,
  exchangeCode,
  listCalendars,
  listEvents,
  upsertEvent,
  deleteEvent,
  disconnect,
  credentials,
  getAccessToken
};

