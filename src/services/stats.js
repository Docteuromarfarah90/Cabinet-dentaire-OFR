'use strict';
const {getDb} = require('../db');
const {percentChange, toDateInput, addDays} = require('../utils/helpers');
const sites = require('../utils/sites');
const PSC = sites.PATIENT_SITE_COLUMNS;

function keepPatient(row, siteFilter) {
  return sites.matchesSiteFilter(sites.resolvePatientSite(row), siteFilter);
}
function keepAppointment(row, siteFilter) {
  return sites.matchesSiteFilter(sites.resolveAppointmentSite(row), siteFilter);
}
function rangeFor(period, timezone, reference = new Date()) {
  const today = toDateInput(reference.toISOString(), timezone);
  const [year, month, day] = today.split('-').map(Number);
  if (period === 'semaine') {
    const local = new Date(`${today}T12:00:00Z`);
    const weekday = (local.getUTCDay() + 6) % 7;
    const monday = addDays(new Date(`${today}T00:00:00Z`), -weekday);
    const start = monday.toISOString().slice(0, 10);
    const end = addDays(monday, 7).toISOString().slice(0, 10);
    const prevStart = addDays(monday, -7).toISOString().slice(0, 10);
    return {
      start,
      end,
      prevStart,
      prevEnd: start,
      label: 'Semaine'
    };
  }
  if (period === 'annee') {
    return {
      start: `${year}-01-01`,
      end: `${year + 1}-01-01`,
      prevStart: `${year - 1}-01-01`,
      prevEnd: `${year}-01-01`,
      label: 'Année'
    };
  }
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const nextMonth = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  const prevMonthDate = month === 1 ? {
    y: year - 1,
    m: 12
  } : {
    y: year,
    m: month - 1
  };
  const prevStart = `${prevMonthDate.y}-${String(prevMonthDate.m).padStart(2, '0')}-01`;
  return {
    start,
    end: nextMonth,
    prevStart,
    prevEnd: start,
    label: 'Mois',
    day
  };
}
async function countPatients(start, end, siteFilter = 'tous') {
  const rows = await getDb().prepare('SELECT id, site, notes, dental_history FROM patients WHERE created_at >= ? AND created_at < ? AND file_number != ?').all(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`, 'EXT-SYNC');
  return rows.filter((row) => keepPatient(row, siteFilter)).length;
}
async function appointmentCounts(start, end, siteFilter = 'tous') {
  const all = await getDb().prepare(`SELECT a.status, a.site, a.title, a.notes, ${PSC} FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       WHERE a.deleted_at IS NULL AND a.start_at >= ? AND a.start_at < ?`).all(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`);
  const rows = [];
  const counts = {};
  for (const row of all) {
    if (!keepAppointment(row, siteFilter)) continue;
    counts[row.status] = (counts[row.status] || 0) + 1;
  }
  for (const [status, n] of Object.entries(counts)) rows.push({ status, n });
  const map = {
    honore: 0,
    annule: 0,
    absent: 0,
    planifie: 0,
    confirme: 0
  };
  for (const row of rows) map[row.status] = row.n;
  return map;
}
async function revenue(start, end, siteFilter = 'tous') {
  if (sites.normalizeSiteFilter(siteFilter) === 'tous') {
    return (await getDb().prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE paid_at >= ? AND paid_at < ?').get(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`)).total || 0;
  }
  const rows = await getDb().prepare(`SELECT pay.amount, ${PSC} FROM payments pay
       JOIN invoices i ON i.id = pay.invoice_id JOIN patients p ON p.id = i.patient_id
       WHERE pay.paid_at >= ? AND pay.paid_at < ?`).all(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`);
  return rows.filter((row) => keepPatient(row, siteFilter)).reduce((sum, row) => sum + Number(row.amount || 0), 0);
}
async function topActs(start, end, limit = 5, siteFilter = 'tous') {
  if (sites.normalizeSiteFilter(siteFilter) === 'tous') {
    return await getDb().prepare(`SELECT ii.description AS label, SUM(ii.quantity) AS qty, SUM(ii.line_total) AS total
       FROM invoice_items ii
       JOIN invoices i ON i.id = ii.invoice_id
       WHERE i.issue_date >= ? AND i.issue_date < ?
       GROUP BY ii.description
       ORDER BY qty DESC
       LIMIT ?`).all(start, end, limit);
  }
  const items = await getDb().prepare(`SELECT ii.description AS label, ii.quantity, ii.line_total, ${PSC}
       FROM invoice_items ii
       JOIN invoices i ON i.id = ii.invoice_id
       JOIN patients p ON p.id = i.patient_id
       WHERE i.issue_date >= ? AND i.issue_date < ?`).all(start, end);
  const grouped = new Map();
  for (const item of items) {
    if (!keepPatient(item, siteFilter)) continue;
    const entry = grouped.get(item.label) || { label: item.label, qty: 0, total: 0 };
    entry.qty += Number(item.quantity || 0);
    entry.total += Number(item.line_total || 0);
    grouped.set(item.label, entry);
  }
  return [...grouped.values()].sort((a, b) => b.qty - a.qty).slice(0, limit);
}
function groupByDay(rows, valueKey, valueField) {
  const map = new Map();
  for (const row of rows) {
    const day = String(row.day_source || '').slice(0, 10);
    map.set(day, (map.get(day) || 0) + (valueField ? Number(row[valueField] || 0) : 1));
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, value]) => ({ day, [valueKey]: value }));
}
async function dailySeries(start, end, siteFilter = 'tous') {
  if (sites.normalizeSiteFilter(siteFilter) === 'tous') {
    const appointments = await getDb().prepare(`SELECT substr(start_at, 1, 10) AS day, COUNT(*) AS n
       FROM appointments
       WHERE deleted_at IS NULL AND start_at >= ? AND start_at < ?
       GROUP BY day ORDER BY day`).all(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`);
    const payments = await getDb().prepare(`SELECT substr(paid_at, 1, 10) AS day, SUM(amount) AS total
       FROM payments WHERE paid_at >= ? AND paid_at < ?
       GROUP BY day ORDER BY day`).all(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`);
    return { appointments, payments };
  }
  const appts = await getDb().prepare(`SELECT a.start_at AS day_source, a.site, a.title, a.notes, ${PSC} FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       WHERE a.deleted_at IS NULL AND a.start_at >= ? AND a.start_at < ?`).all(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`);
  const pays = await getDb().prepare(`SELECT pay.paid_at AS day_source, pay.amount, ${PSC} FROM payments pay
       JOIN invoices i ON i.id = pay.invoice_id JOIN patients p ON p.id = i.patient_id
       WHERE pay.paid_at >= ? AND pay.paid_at < ?`).all(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`);
  return {
    appointments: groupByDay(appts.filter((row) => keepAppointment(row, siteFilter)), 'n'),
    payments: groupByDay(pays.filter((row) => keepPatient(row, siteFilter)), 'total', 'amount')
  };
}
async function monthlySeries(year, siteFilter = 'tous') {
  const rows = [];
  for (let month = 1; month <= 12; month += 1) {
    const start = `${year}-${String(month).padStart(2, '0')}-01`;
    const end = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    rows.push({
      month,
      patients: await countPatients(start, end, siteFilter),
      revenue: await revenue(start, end, siteFilter),
      honored: (await appointmentCounts(start, end, siteFilter)).honore
    });
  }
  return rows;
}
async function loyalPatients(limit = 8, siteFilter = 'tous') {
  const rows = await getDb().prepare(`SELECT p.id, p.file_number, p.last_name, p.first_name, p.profession AS display_patient_profession, p.site, p.notes, p.dental_history, COUNT(a.id) AS visits
       FROM patients p
       JOIN appointments a ON a.patient_id = p.id
       WHERE a.status = 'honore' AND a.deleted_at IS NULL AND p.file_number != 'EXT-SYNC'
       GROUP BY p.id
       ORDER BY visits DESC`).all();
  return rows.filter((row) => keepPatient(row, siteFilter)).slice(0, limit).map((row) => ({ ...row, site_key: sites.resolvePatientSite(row) }));
}
async function revenueByActType(start, end, siteFilter = 'tous') {
  if (sites.normalizeSiteFilter(siteFilter) === 'tous') {
    return await getDb().prepare(`SELECT COALESCE(c.category, 'autre') AS category, SUM(ii.line_total) AS total
       FROM invoice_items ii
       JOIN invoices i ON i.id = ii.invoice_id
       LEFT JOIN ccam_acts c ON c.id = ii.ccam_id
       WHERE i.issue_date >= ? AND i.issue_date < ?
       GROUP BY category
       ORDER BY total DESC`).all(start, end);
  }
  const items = await getDb().prepare(`SELECT COALESCE(c.category, 'autre') AS category, ii.line_total, ${PSC}
       FROM invoice_items ii
       JOIN invoices i ON i.id = ii.invoice_id
       JOIN patients p ON p.id = i.patient_id
       LEFT JOIN ccam_acts c ON c.id = ii.ccam_id
       WHERE i.issue_date >= ? AND i.issue_date < ?`).all(start, end);
  const grouped = new Map();
  for (const item of items) {
    if (!keepPatient(item, siteFilter)) continue;
    grouped.set(item.category, (grouped.get(item.category) || 0) + Number(item.line_total || 0));
  }
  return [...grouped.entries()].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total);
}
async function buildStats(period, timezone, siteFilter = 'tous') {
  const range = await rangeFor(period, timezone);
  const currentAppointments = await appointmentCounts(range.start, range.end, siteFilter);
  const previousAppointments = await appointmentCounts(range.prevStart, range.prevEnd, siteFilter);
  const current = {
    patients: await countPatients(range.start, range.end, siteFilter),
    honored: currentAppointments.honore,
    cancelled: currentAppointments.annule,
    revenue: await revenue(range.start, range.end, siteFilter)
  };
  const previous = {
    patients: await countPatients(range.prevStart, range.prevEnd, siteFilter),
    honored: previousAppointments.honore,
    cancelled: previousAppointments.annule,
    revenue: await revenue(range.prevStart, range.prevEnd, siteFilter)
  };
  return {
    period,
    range,
    current,
    previous,
    comparison: {
      patients: percentChange(current.patients, previous.patients),
      honored: percentChange(current.honored, previous.honored),
      cancelled: percentChange(current.cancelled, previous.cancelled),
      revenue: percentChange(current.revenue, previous.revenue)
    },
    topActs: await topActs(range.start, range.end, 5, siteFilter),
    series: await dailySeries(range.start, range.end, siteFilter),
    monthly: period === 'annee' ? await monthlySeries(Number(range.start.slice(0, 4)), siteFilter) : [],
    loyalPatients: period === 'annee' ? await loyalPatients(8, siteFilter) : [],
    revenueByActType: period === 'annee' ? await revenueByActType(range.start, range.end, siteFilter) : []
  };
}
async function dashboardToday(timezone, siteFilter = 'tous') {
  const today = toDateInput(new Date().toISOString(), timezone);
  const start = `${today}T00:00:00.000Z`;
  const endDate = addDays(new Date(`${today}T00:00:00Z`), 1).toISOString().slice(0, 10);
  const end = `${endDate}T00:00:00.000Z`;
  let appointments = await getDb().prepare(`SELECT a.*, p.last_name, p.first_name, p.profession AS display_patient_profession, p.file_number, p.phone_country_code, p.phone_number, ${PSC}
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE a.deleted_at IS NULL AND a.start_at >= ? AND a.start_at < ?
       ORDER BY a.start_at`).all(start, end);
  appointments.forEach((a) => { a.site_key = sites.resolveAppointmentSite(a); a.patient_site_key = sites.appointmentPatientSite(a); });
  appointments = sites.filterBySite(appointments, siteFilter);
  let newPatients = await getDb().prepare('SELECT * FROM patients WHERE created_at >= ? AND created_at < ? AND file_number != ? ORDER BY created_at DESC').all(start, end, 'EXT-SYNC');
  newPatients.forEach((p) => { p.site_key = sites.resolvePatientSite(p); });
  newPatients = sites.filterBySite(newPatients, siteFilter);
  const cash = await revenue(today, endDate, siteFilter);
  return {
    today,
    appointments,
    newPatients,
    cash
  };
}
module.exports = {
  buildStats,
  dashboardToday,
  rangeFor
};

