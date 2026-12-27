'use strict';
const {getAllSettings} = require('./settings');
const {logOutbound} = require('./mail');
const config = require('../config');
async function sendSms({to, text}) {
  const settings = await getAllSettings();
  const provider = settings.sms_provider || config.sms.provider || 'simulation';
  if (provider === 'simulation' || !settings.sms_http_url && !settings.twilio_sid && !config.sms.twilioSid) {
    await logOutbound('sms', to, 'SMS', text, 'simule', null);
    return {
      ok: true,
      simulated: true
    };
  }
  try {
    if (provider === 'twilio' || settings.twilio_sid || config.sms.twilioSid) {
      const sid = settings.twilio_sid || config.sms.twilioSid;
      const token = settings.twilio_token || config.sms.twilioToken;
      const from = settings.twilio_from || config.sms.twilioFrom;
      const auth = Buffer.from(`${sid}:${token}`).toString('base64');
      const body = new URLSearchParams({
        To: to,
        From: from,
        Body: text
      });
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body
      });
      if (!response.ok) {
        const detail = await response.text();
        throw new Error(`Twilio ${response.status}: ${detail}`);
      }
    } else {
      const url = settings.sms_http_url || config.sms.httpUrl;
      const response = await fetch(url, {
        method: config.sms.httpMethod || 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          to,
          from: settings.sms_from || config.sms.from,
          text
        })
      });
      if (!response.ok) {
        throw new Error(`Passerelle SMS ${response.status}`);
      }
    }
    await logOutbound('sms', to, 'SMS', text, 'envoye', null);
    return {
      ok: true,
      simulated: false
    };
  } catch (error) {
    await logOutbound('sms', to, 'SMS', text, 'erreur', error.message);
    return {
      ok: false,
      error: error.message
    };
  }
}
module.exports = {
  sendSms
};

