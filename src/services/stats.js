'use strict';
const {getDb} = require('../db');
const {percentChange, toDateInput, addDays} = require('../utils/helpers');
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
async function countPatients(start, end) {
  return (await getDb().prepare('SELECT COUNT(*) AS n FROM patients WHERE created_at >= ? AND created_at < ? AND file_number != ?').get(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`, 'EXT-SYNC')).n;
}
async function appointmentCounts(start, end) {
  const rows = await getDb().prepare(`SELECT status, COUNT(*) AS n FROM appointments
       WHERE deleted_at IS NULL AND start_at >= ? AND start_at < ?
       GROUP BY status`).all(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`);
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
async function revenue(start, end) {
  return (await getDb().prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE paid_at >= ? AND paid_at < ?').get(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`)).total || 0;
}
async function topActs(start, end, limit = 5) {
  return await getDb().prepare(`SELECT ii.description AS label, SUM(ii.quantity) AS qty, SUM(ii.line_total) AS total
       FROM invoice_items ii
       JOIN invoices i ON i.id = ii.invoice_id
       WHERE i.issue_date >= ? AND i.issue_date < ?
       GROUP BY ii.description
       ORDER BY qty DESC
       LIMIT ?`).all(start, end, limit);
}
async function dailySeries(start, end) {
  const appointments = await getDb().prepare(`SELECT substr(start_at, 1, 10) AS day, COUNT(*) AS n
       FROM appointments
       WHERE deleted_at IS NULL AND start_at >= ? AND start_at < ?
       GROUP BY day ORDER BY day`).all(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`);
  const payments = await getDb().prepare(`SELECT substr(paid_at, 1, 10) AS day, SUM(amount) AS total
       FROM payments WHERE paid_at >= ? AND paid_at < ?
       GROUP BY day ORDER BY day`).all(`${start}T00:00:00.000Z`, `${end}T00:00:00.000Z`);
  return {
    appointments,
    payments
  };
}
async function monthlySeries(year) {
  const rows = [];
  for (let month = 1; month <= 12; month += 1) {
    const start = `${year}-${String(month).padStart(2, '0')}-01`;
    const end = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    rows.push({
      month,
      patients: await countPatients(start, end),
      revenue: await revenue(start, end),
      honored: (await appointmentCounts(start, end)).honore
    });
  }
  return rows;
}
async function loyalPatients(limit = 8) {
  return await getDb().prepare(`SELECT p.id, p.file_number, p.last_name, p.first_name, COUNT(a.id) AS visits
       FROM patients p
       JOIN appointments a ON a.patient_id = p.id
       WHERE a.status = 'honore' AND a.deleted_at IS NULL AND p.file_number != 'EXT-SYNC'
       GROUP BY p.id
       ORDER BY visits DESC
       LIMIT ?`).all(limit);
}
async function revenueByActType(start, end) {
  return await getDb().prepare(`SELECT COALESCE(c.category, 'autre') AS category, SUM(ii.line_total) AS total
       FROM invoice_items ii
       JOIN invoices i ON i.id = ii.invoice_id
       LEFT JOIN ccam_acts c ON c.id = ii.ccam_id
       WHERE i.issue_date >= ? AND i.issue_date < ?
       GROUP BY category
       ORDER BY total DESC`).all(start, end);
}
async function buildStats(period, timezone) {
  const range = await rangeFor(period, timezone);
  const currentAppointments = await appointmentCounts(range.start, range.end);
  const previousAppointments = await appointmentCounts(range.prevStart, range.prevEnd);
  const current = {
    patients: await countPatients(range.start, range.end),
    honored: currentAppointments.honore,
    cancelled: currentAppointments.annule,
    revenue: await revenue(range.start, range.end)
  };
  const previous = {
    patients: await countPatients(range.prevStart, range.prevEnd),
    honored: previousAppointments.honore,
    cancelled: previousAppointments.annule,
    revenue: await revenue(range.prevStart, range.prevEnd)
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
    topActs: await topActs(range.start, range.end),
    series: await dailySeries(range.start, range.end),
    monthly: period === 'annee' ? await monthlySeries(Number(range.start.slice(0, 4))) : [],
    loyalPatients: period === 'annee' ? await loyalPatients() : [],
    revenueByActType: period === 'annee' ? await revenueByActType(range.start, range.end) : []
  };
}
async function dashboardToday(timezone) {
  const today = toDateInput(new Date().toISOString(), timezone);
  const start = `${today}T00:00:00.000Z`;
  const endDate = addDays(new Date(`${today}T00:00:00Z`), 1).toISOString().slice(0, 10);
  const end = `${endDate}T00:00:00.000Z`;
  const appointments = await getDb().prepare(`SELECT a.*, p.last_name, p.first_name, p.file_number, p.phone_country_code, p.phone_number
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE a.deleted_at IS NULL AND a.start_at >= ? AND a.start_at < ?
       ORDER BY a.start_at`).all(start, end);
  const newPatients = await getDb().prepare('SELECT * FROM patients WHERE created_at >= ? AND created_at < ? AND file_number != ? ORDER BY created_at DESC').all(start, end, 'EXT-SYNC');
  const cash = await revenue(today, endDate);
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

