'use strict';
const {getAllSettings, setSetting} = require('./settings');
const {parseIcsEvents} = require('./ics');
function authHeader(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
}
function extractHref(xml, tag) {
  const regex = new RegExp(`<(?:[A-Za-z0-9]+:)?${tag}[^>]*>[\\s\\S]*?<(?:[A-Za-z0-9]+:)?href[^>]*>([^<]+)`, 'i');
  const match = String(xml || '').match(regex);
  return match ? match[1].trim() : '';
}
function extractAllHrefs(xml) {
  return [...String(xml || '').matchAll(/<(?:[A-Za-z0-9]+:)?href[^>]*>([^<]+)/gi)].map(match => match[1].trim());
}
function resolveUrl(base, href) {
  if (!href) return '';
  if ((/^https?:\/\//i).test(href)) return href;
  return new URL(href, base).toString();
}
async function davRequest(url, {method, username, password, headers = {}, body}) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: authHeader(username, password),
      ...headers
    },
    body,
    redirect: 'follow'
  });
  const text = await response.text();
  return {
    response,
    text,
    url: response.url || url
  };
}
async function discoverCalendars({url, username, password}) {
  const base = url || 'https://caldav.icloud.com';
  const principalRes = await davRequest(base, {
    method: 'PROPFIND',
    username,
    password,
    headers: {
      Depth: '0',
      'Content-Type': 'application/xml; charset=utf-8'
    },
    body: `<?xml version="1.0" encoding="UTF-8"?>
<D:propfind xmlns:D="DAV:"><D:prop><D:current-user-principal/></D:prop></D:propfind>`
  });
  if (principalRes.response.status === 401) {
    throw new Error("Identifiants iCloud refusés. Utilisez un mot de passe spécifique à l'application.");
  }
  if (!principalRes.response.ok && principalRes.response.status !== 207) {
    throw new Error(`Découverte CalDAV impossible (${principalRes.response.status})`);
  }
  const principalHref = extractHref(principalRes.text, 'current-user-principal') || extractAllHrefs(principalRes.text)[0];
  const principalUrl = resolveUrl(principalRes.url, principalHref);
  const homeRes = await davRequest(principalUrl, {
    method: 'PROPFIND',
    username,
    password,
    headers: {
      Depth: '0',
      'Content-Type': 'application/xml; charset=utf-8'
    },
    body: `<?xml version="1.0" encoding="UTF-8"?>
<D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop><C:calendar-home-set/></D:prop>
</D:propfind>`
  });
  const homeHref = extractHref(homeRes.text, 'calendar-home-set') || extractAllHrefs(homeRes.text).find(href => href.includes('calendar'));
  const homeUrl = resolveUrl(homeRes.url || principalUrl, homeHref);
  const listRes = await davRequest(homeUrl.endsWith('/') ? homeUrl : `${homeUrl}/`, {
    method: 'PROPFIND',
    username,
    password,
    headers: {
      Depth: '1',
      'Content-Type': 'application/xml; charset=utf-8'
    },
    body: `<?xml version="1.0" encoding="UTF-8"?>
<D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop><D:displayname/><D:resourcetype/><C:supported-calendar-component-set/></D:prop>
</D:propfind>`
  });
  const calendars = [];
  const responses = String(listRes.text).split(/<(?:[A-Za-z0-9]+:)?response[\s>]/i).slice(1);
  for (const chunk of responses) {
    if (!(/calendar/i).test(chunk)) continue;
    const href = (chunk.match(/<(?:[A-Za-z0-9]+:)?href[^>]*>([^<]+)/i) || [])[1];
    const name = (chunk.match(/<(?:[A-Za-z0-9]+:)?displayname[^>]*>([^<]*)/i) || [])[1] || 'Calendrier';
    if (href) calendars.push({
      name,
      url: resolveUrl(homeUrl, href)
    });
  }
  return {
    principalUrl,
    homeUrl,
    calendars
  };
}
async function testConnection() {
  const settings = await getAllSettings();
  if (!settings.caldav_username || !settings.caldav_password) {
    throw new Error('Renseignez l’identifiant Apple et le mot de passe spécifique à l’application.');
  }
  const discovered = await discoverCalendars({
    url: settings.caldav_url,
    username: settings.caldav_username,
    password: settings.caldav_password
  });
  if (!settings.caldav_calendar_url && discovered.calendars[0]) {
    await setSetting('caldav_calendar_url', discovered.calendars[0].url);
  }
  return discovered;
}
async function listEvents() {
  const settings = await getAllSettings();
  const calendarUrl = settings.caldav_calendar_url;
  if (!calendarUrl) throw new Error('Aucune URL de calendrier iCloud configurée.');
  const result = await davRequest(calendarUrl, {
    method: 'REPORT',
    username: settings.caldav_username,
    password: settings.caldav_password,
    headers: {
      Depth: '1',
      'Content-Type': 'application/xml; charset=utf-8'
    },
    body: `<?xml version="1.0" encoding="UTF-8"?>
<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop><D:getetag/><C:calendar-data/></D:prop>
  <C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT"/></C:comp-filter></C:filter>
</C:calendar-query>`
  });
  if (!result.response.ok && result.response.status !== 207) {
    throw new Error(`Lecture CalDAV impossible (${result.response.status})`);
  }
  const events = [];
  const responses = String(result.text).split(/<(?:[A-Za-z0-9]+:)?response[\s>]/i).slice(1);
  for (const chunk of responses) {
    const href = (chunk.match(/<(?:[A-Za-z0-9]+:)?href[^>]*>([^<]+)/i) || [])[1];
    const etag = ((chunk.match(/<(?:[A-Za-z0-9]+:)?getetag[^>]*>([^<]+)/i) || [])[1] || '').replace(/"/g, '');
    const dataMatch = chunk.match(/<(?:[A-Za-z0-9]+:)?calendar-data[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?calendar-data>/i);
    if (!dataMatch) continue;
    const ics = dataMatch[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    for (const event of await parseIcsEvents(ics)) {
      events.push({
        ...event,
        etag,
        href: resolveUrl(calendarUrl, href)
      });
    }
  }
  return events;
}
async function putEvent(appointment, icsBody) {
  const settings = await getAllSettings();
  const calendarUrl = settings.caldav_calendar_url;
  const uid = appointment.icloud_uid;
  const href = appointment.icloud_href || `${calendarUrl.replace(/\/$/, '')}/${encodeURIComponent(uid)}.ics`;
  const headers = {
    'Content-Type': 'text/calendar; charset=utf-8'
  };
  if (appointment.icloud_etag) headers['If-Match'] = `"${appointment.icloud_etag.replace(/"/g, '')}"`;
  const result = await davRequest(href, {
    method: 'PUT',
    username: settings.caldav_username,
    password: settings.caldav_password,
    headers,
    body: icsBody
  });
  if (![200, 201, 204].includes(result.response.status)) {
    throw new Error(`Écriture CalDAV impossible (${result.response.status})`);
  }
  const etag = (result.response.headers.get('etag') || '').replace(/"/g, '');
  return {
    href,
    etag
  };
}
async function deleteEvent(appointment) {
  if (!appointment.icloud_href && !appointment.icloud_uid) return;
  const settings = await getAllSettings();
  const href = appointment.icloud_href || `${settings.caldav_calendar_url.replace(/\/$/, '')}/${encodeURIComponent(appointment.icloud_uid)}.ics`;
  const result = await davRequest(href, {
    method: 'DELETE',
    username: settings.caldav_username,
    password: settings.caldav_password
  });
  if (![200, 204, 404].includes(result.response.status)) {
    throw new Error(`Suppression CalDAV impossible (${result.response.status})`);
  }
}
module.exports = {
  discoverCalendars,
  testConnection,
  listEvents,
  putEvent,
  deleteEvent
};

