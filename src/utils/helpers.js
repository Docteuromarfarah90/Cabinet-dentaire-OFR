'use strict';

const crypto = require('crypto');

const COUNTRY_CODES = [
  { code: '+253', country: 'Djibouti', flag: 'DJ' },
  { code: '+33', country: 'France', flag: 'FR' },
  { code: '+32', country: 'Belgique', flag: 'BE' },
  { code: '+41', country: 'Suisse', flag: 'CH' },
  { code: '+1', country: 'États-Unis / Canada', flag: 'US' },
  { code: '+44', country: 'Royaume-Uni', flag: 'GB' },
  { code: '+49', country: 'Allemagne', flag: 'DE' },
  { code: '+39', country: 'Italie', flag: 'IT' },
  { code: '+34', country: 'Espagne', flag: 'ES' },
  { code: '+212', country: 'Maroc', flag: 'MA' },
  { code: '+216', country: 'Tunisie', flag: 'TN' },
  { code: '+213', country: 'Algérie', flag: 'DZ' },
  { code: '+966', country: 'Arabie saoudite', flag: 'SA' },
  { code: '+971', country: 'Émirats arabes unis', flag: 'AE' },
  { code: '+974', country: 'Qatar', flag: 'QA' },
  { code: '+965', country: 'Koweït', flag: 'KW' },
  { code: '+973', country: 'Bahreïn', flag: 'BH' },
  { code: '+968', country: 'Oman', flag: 'OM' },
  { code: '+962', country: 'Jordanie', flag: 'JO' },
  { code: '+961', country: 'Liban', flag: 'LB' },
  { code: '+249', country: 'Soudan', flag: 'SD' },
  { code: '+251', country: 'Éthiopie', flag: 'ET' },
  { code: '+252', country: 'Somalie', flag: 'SO' },
  { code: '+254', country: 'Kenya', flag: 'KE' },
  { code: '+255', country: 'Tanzanie', flag: 'TZ' },
  { code: '+256', country: 'Ouganda', flag: 'UG' },
  { code: '+90', country: 'Turquie', flag: 'TR' },
  { code: '+91', country: 'Inde', flag: 'IN' },
  { code: '+86', country: 'Chine', flag: 'CN' },
];

const APPOINTMENT_TYPES = {
  consultation: { label: 'Consultation', color: '#2f6f8f' },
  urgence: { label: 'Urgence', color: '#c0392b' },
  controle: { label: 'Contrôle', color: '#2e8b6a' },
  chirurgie: { label: 'Chirurgie', color: '#7d5ba6' },
};

const APPOINTMENT_STATUSES = {
  planifie: 'Planifié',
  confirme: 'Confirmé',
  honore: 'Honoré',
  annule: 'Annulé',
  absent: 'Absent',
};

const PLAN_CATEGORIES = {
  detartrage: 'Détartrage',
  soin_carieux: 'Soin carieux',
  endodontie: 'Endodontie',
  prothese: 'Prothèse',
  implant: 'Implant',
  parodontologie: 'Parodontologie',
  orthodontie: 'Orthodontie',
  chirurgie: 'Chirurgie',
};

const PLAN_STATUSES = {
  planifie: 'Planifié',
  en_cours: 'En cours',
  termine: 'Terminé',
  annule: 'Annulé',
};

const RADIO_TYPES = {
  panoramique: 'Panoramique',
  retro_alveolaire: 'Rétro-alvéolaire',
  bite_wing: 'Bite-wing',
  cbct: 'Cone beam (CBCT)',
  teleradiographie: 'Téléradiographie',
};

const PAYMENT_METHODS = {
  especes: 'Espèces',
  carte: 'Carte bancaire',
  virement: 'Virement',
  mobile_money: 'Mobile money',
};

const INVOICE_STATUSES = {
  impayee: 'Impayée',
  partielle: 'Partielle',
  payee: 'Payée',
};

const CURRENCIES = ['DJF', 'EUR', 'USD'];
const TIMEZONES = ['Africa/Djibouti', 'Europe/Paris', 'UTC'];

function nowIso() {
  return new Date().toISOString();
}

function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

function formatPhone(countryCode, number) {
  const code = String(countryCode || '').trim();
  const local = String(number || '').trim();
  if (!code && !local) return '';
  return `${code} ${local}`.trim();
}

function fullAddress(patient) {
  if (!patient) return '';
  return [patient.street, patient.district, patient.postal_code, patient.city, patient.country]
    .filter(Boolean)
    .join(', ');
}

const MILITARY_GRADES = new Set([
  'Soldat', 'Soldat de 1re classe', 'Caporal', 'Caporal-chef', 'Sergent',
  'Sergent-chef', 'Adjudant', 'Adjudant-chef', 'Major', 'Aspirant',
  'Sous-lieutenant', 'Lieutenant', 'Capitaine', 'Commandant',
  'Lieutenant-colonel', 'Colonel', 'Général',
  'Matelot', 'Quartier-maître', 'Second-maître', 'Maître', 'Premier maître',
  'Maître principal', 'Enseigne de vaisseau', 'Lieutenant de vaisseau',
  'Capitaine de corvette', 'Capitaine de frégate', 'Capitaine de vaisseau',
].map((grade) => grade.toLocaleLowerCase('fr').normalize('NFC')));

function patientMilitaryGrade(patient) {
  if (!patient) return '';
  // Seule la profession du patient lui-même compte ; jamais les notes ni les proches.
  const profession = patient.display_patient_profession !== undefined
    ? patient.display_patient_profession
    : patient.patient_profession !== undefined ? patient.patient_profession : patient.profession;
  const prefix = String(profession || '').split(/—|,/)[0].trim();
  return MILITARY_GRADES.has(prefix.toLocaleLowerCase('fr').normalize('NFC')) ? prefix : '';
}

function patientName(patient) {
  if (!patient) return '';
  const name = [patient.first_name || '', patient.last_name || ''].join(' ').trim();
  const grade = patientMilitaryGrade(patient);
  if (!grade || !name) return name;
  const lowerName = name.toLocaleLowerCase('fr');
  const lowerGrade = grade.toLocaleLowerCase('fr');
  if (lowerName === lowerGrade || lowerName.startsWith(lowerGrade + ' ')) return name;
  return grade + ' ' + name;
}

function money(amount, currency = 'DJF') {
  const value = Number(amount || 0);
  try {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(value);
  } catch (_error) {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function formatDay(value) {
  if (!value) return '';
  const raw = String(value).slice(0, 10);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return formatDate(value);
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function formatPercent(value) {
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(Number(value || 0))} %`;
}

function formatDate(value, timeZone = 'Africa/Djibouti') {
  if (!value) return '';
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return formatDay(raw);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return raw.slice(0, 10);
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

function formatDateTime(value, timeZone = 'Africa/Djibouti') {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function formatTime(value, timeZone = 'Africa/Djibouti') {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function toDateInput(value, timeZone = 'Africa/Djibouti') {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function toDateTimeLocal(value, timeZone = 'Africa/Djibouti') {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}`;
}

function zonedLocalToUtcIso(localValue, timeZone = 'Africa/Djibouti') {
  if (!localValue) return null;
  const match = String(localValue).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!match) return new Date(localValue).toISOString();
  const [, year, month, day, hour = '00', minute = '00'] = match;
  const utcGuess = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), 0);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(formatter.formatToParts(new Date(utcGuess)).map((part) => [part.type, part.value]));
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );
  const offset = asUtc - utcGuess;
  return new Date(utcGuess - offset).toISOString();
}

function startOfDay(date, timeZone) {
  const local = toDateInput(date.toISOString(), timeZone);
  return new Date(zonedLocalToUtcIso(`${local}T00:00`, timeZone));
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function parseTeeth(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map(String);
  return String(value)
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function percentChange(current, previous) {
  const curr = Number(current || 0);
  const prev = Number(previous || 0);
  if (prev === 0) return curr === 0 ? 0 : 100;
  return Math.round(((curr - prev) / prev) * 1000) / 10;
}

function nextNumber(prefix, lastNumber) {
  const year = new Date().getFullYear();
  let seq = 1;
  if (lastNumber) {
    const match = String(lastNumber).match(/(\d+)$/);
    if (match) seq = Number(match[1]) + 1;
  }
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

function flash(req, type, message) {
  req.session.flash = { type, message };
}

function takeFlash(req) {
  const value = req.session.flash || null;
  delete req.session.flash;
  return value;
}

function roleLabel(role) {
  return role === 'praticien' ? 'Praticien / Administrateur' : 'Secrétaire / Assistante';
}

module.exports = {
  ...require('./sites'),
  COUNTRY_CODES,
  APPOINTMENT_TYPES,
  APPOINTMENT_STATUSES,
  PLAN_CATEGORIES,
  PLAN_STATUSES,
  RADIO_TYPES,
  PAYMENT_METHODS,
  INVOICE_STATUSES,
  CURRENCIES,
  TIMEZONES,
  nowIso,
  randomToken,
  escapeHtml,
  isEmail,
  digitsOnly,
  formatPhone,
  fullAddress,
  patientName,
  money,
  formatDate,
  formatDay,
  formatPercent,
  formatDateTime,
  formatTime,
  toDateInput,
  toDateTimeLocal,
  zonedLocalToUtcIso,
  startOfDay,
  addDays,
  parseTeeth,
  percentChange,
  nextNumber,
  flash,
  takeFlash,
  roleLabel,
};
