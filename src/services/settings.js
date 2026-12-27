'use strict';

const { getDb } = require('../db');
const { nowIso, randomToken } = require('../utils/helpers');
const config = require('../config');

const DEFAULTS = {
  practitioner_name: 'Dr Omar Farah Robleh',
  specialty: 'Chirurgien-dentiste',
  clinic_address: 'Djibouti',
  clinic_phone: '+253 21 35 00 00',
  clinic_email: 'cabinet.omar.farah@example.com',
  currency: 'DJF',
  timezone: 'Africa/Djibouti',
  print_header: 'Cabinet dentaire — Dr Omar Farah Robleh\nChirurgien-dentiste\nDjibouti',
  smtp_host: '',
  smtp_port: '587',
  smtp_secure: 'false',
  smtp_user: '',
  smtp_pass: '',
  smtp_from: '',
  sms_provider: 'simulation',
  sms_http_url: '',
  sms_from: 'CabinetDentaire',
  twilio_sid: '',
  twilio_token: '',
  twilio_from: '',
  caldav_url: 'https://caldav.icloud.com',
  caldav_username: '',
  caldav_password: '',
  caldav_calendar_url: '',
  caldav_enabled: 'false',
  caldav_last_sync: '',
  caldav_last_status: '',
  google_client_id: '',
  google_client_secret: '',
  google_redirect_uri: '',
  google_refresh_token: '',
  google_access_token: '',
  google_token_expiry: '',
  google_calendar_id: 'primary',
  google_enabled: 'false',
  google_last_sync: '',
  google_last_status: '',
  ics_feed_token: '',
  last_full_sync: '',
};

async function getSetting(key, fallback = '') {
  const row = await getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row || row.value === null || row.value === undefined) {
    return DEFAULTS[key] !== undefined ? DEFAULTS[key] : fallback;
  }
  return row.value;
}

async function setSetting(key, value) {
  await getDb()
    .prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run(key, value == null ? '' : String(value));
}

async function getAllSettings() {
  const rows = await getDb().prepare('SELECT key, value FROM settings').all();
  const data = { ...DEFAULTS };
  for (const row of rows) data[row.key] = row.value;
  if (!data.ics_feed_token) {
    data.ics_feed_token = config.icsFeedToken || randomToken(16);
    await setSetting('ics_feed_token', data.ics_feed_token);
  }
  if (!data.google_client_id && config.google.clientId) data.google_client_id = config.google.clientId;
  if (!data.google_client_secret && config.google.clientSecret) data.google_client_secret = config.google.clientSecret;
  if (!data.google_redirect_uri) {
    data.google_redirect_uri = config.google.redirectUri || `${config.appUrl}/parametres/google/callback`;
  }
  if (!data.smtp_host && config.smtp.host) data.smtp_host = config.smtp.host;
  if (!data.smtp_from && config.smtp.from) data.smtp_from = config.smtp.from;
  return data;
}

async function saveSettings(payload) {
  const allowed = Object.keys(DEFAULTS);
  await getDb().transaction(async () => {
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(payload, key)) {
        await setSetting(key, payload[key]);
      }
    }
  });
}

async function ensureDefaults() {
  await getDb().transaction(async () => {
    for (const [key, value] of Object.entries(DEFAULTS)) {
      const existing = await getDb().prepare('SELECT key FROM settings WHERE key = ?').get(key);
      if (!existing) await setSetting(key, value);
    }
    if (!(await getSetting('ics_feed_token'))) {
      await setSetting('ics_feed_token', config.icsFeedToken || randomToken(16));
    }
  });
}

async function clinicContext() {
  const settings = await getAllSettings();
  return {
    settings,
    timezone: settings.timezone || 'Africa/Djibouti',
    currency: settings.currency || 'DJF',
    nowIso: nowIso(),
  };
}

module.exports = {
  DEFAULTS,
  getSetting,
  setSetting,
  getAllSettings,
  saveSettings,
  ensureDefaults,
  clinicContext,
};
