'use strict';

const path = require('path');
require('dotenv').config();

const root = path.resolve(__dirname, '..');

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

module.exports = {
  root,
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  appUrl: process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000',
  sessionSecret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  databasePath: path.resolve(root, process.env.DATABASE_PATH || './data/cabinet.sqlite'),
  uploadDir: path.resolve(root, process.env.UPLOAD_DIR || './public/uploads/radiographs'),
  enableScheduler: bool(process.env.ENABLE_SCHEDULER, true),
  syncIntervalMinutes: Number(process.env.SYNC_INTERVAL_MINUTES || 15),
  reminderIntervalMinutes: Number(process.env.REMINDER_INTERVAL_MINUTES || 5),
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    secure: bool(process.env.SMTP_SECURE, false),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || 'Cabinet dentaire <cabinet@localhost>',
  },
  sms: {
    provider: process.env.SMS_PROVIDER || 'simulation',
    httpUrl: process.env.SMS_HTTP_URL || '',
    httpMethod: process.env.SMS_HTTP_METHOD || 'POST',
    httpHeaders: process.env.SMS_HTTP_HEADERS || '',
    from: process.env.SMS_FROM || 'CabinetDentaire',
    twilioSid: process.env.TWILIO_ACCOUNT_SID || '',
    twilioToken: process.env.TWILIO_AUTH_TOKEN || '',
    twilioFrom: process.env.TWILIO_FROM || '',
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    redirectUri: process.env.GOOGLE_REDIRECT_URI || '',
  },
  caldavUrl: process.env.CALDAV_URL || 'https://caldav.icloud.com',
  icsFeedToken: process.env.ICS_FEED_TOKEN || '',
  apiToken: process.env.API_TOKEN || '',
  apiRateLimitWindowMs: Number(process.env.API_RATE_LIMIT_WINDOW_MS || 60_000),
  apiRateLimitMax: Number(process.env.API_RATE_LIMIT_MAX || 60),
  tursoUrl: process.env.TURSO_DATABASE_URL || '',
  tursoAuthToken: process.env.TURSO_AUTH_TOKEN || '',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  secretaryPassword: process.env.SECRETARY_PASSWORD || '',
  host: process.env.HOST || '0.0.0.0',
};
