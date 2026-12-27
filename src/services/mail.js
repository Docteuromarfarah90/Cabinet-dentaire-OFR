'use strict';
const nodemailer = require('nodemailer');
const {getDb} = require('../db');
const {nowIso} = require('../utils/helpers');
const {getAllSettings} = require('./settings');
const config = require('../config');
async function logOutbound(channel, recipient, subject, body, status, error) {
  await getDb().prepare(`INSERT INTO outbound_log (channel, recipient, subject, body, status, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`).run(channel, recipient, subject, body, status, error || null, nowIso());
}
async function smtpConfig() {
  const settings = await getAllSettings();
  return {
    host: settings.smtp_host || config.smtp.host,
    port: Number(settings.smtp_port || config.smtp.port || 587),
    secure: String(settings.smtp_secure || config.smtp.secure) === 'true',
    user: settings.smtp_user || config.smtp.user,
    pass: settings.smtp_pass || config.smtp.pass,
    from: settings.smtp_from || config.smtp.from
  };
}
async function sendMail({to, subject, text}) {
  const smtp = await smtpConfig();
  if (!smtp.host) {
    await logOutbound('email', to, subject, text, 'simule', null);
    return {
      ok: true,
      simulated: true
    };
  }
  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: smtp.user ? {
        user: smtp.user,
        pass: smtp.pass
      } : undefined
    });
    await transporter.sendMail({
      from: smtp.from,
      to,
      subject,
      text
    });
    await logOutbound('email', to, subject, text, 'envoye', null);
    return {
      ok: true,
      simulated: false
    };
  } catch (error) {
    await logOutbound('email', to, subject, text, 'erreur', error.message);
    return {
      ok: false,
      error: error.message
    };
  }
}
module.exports = {
  sendMail,
  logOutbound,
  smtpConfig
};

