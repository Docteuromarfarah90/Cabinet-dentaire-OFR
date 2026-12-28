'use strict';

/**
 * Sites de consultation du Dr Omar Farah Robleh.
 *  - 'ofr'         : Cabinet OFR (clinique privée / bureau du Dr Omar)  -> ROUGE
 *  - 'garde_cotes' : Polyclinique de la Garde-Côtes (Stomatologie)      -> NOIR
 * Les anciennes fiches n'ont pas de colonne « site » renseignée : on détecte
 * alors le site à partir des notes / du motif (« Site : Cabinet OFR », « [Garde-Côtes] »…).
 */

const SITE_OFR = 'ofr';
const SITE_GARDE = 'garde_cotes';

const SITES = {
  ofr: {
    key: SITE_OFR,
    label: 'Cabinet OFR',
    longLabel: 'Cabinet OFR (clinique privée)',
    color: '#c62828',
    cssClass: 'site-ofr',
  },
  garde_cotes: {
    key: SITE_GARDE,
    label: 'Garde-Côtes',
    longLabel: 'Polyclinique de la Garde-Côtes (Stomatologie)',
    color: '#111827',
    cssClass: 'site-garde',
  },
};

const SITE_FILTERS = ['tous', SITE_OFR, SITE_GARDE];

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function isSite(value) {
  return value === SITE_OFR || value === SITE_GARDE;
}

function normalizeSite(value) {
  const v = String(value || '').trim().toLowerCase();
  if (isSite(v)) return v;
  return null;
}

/** Détecte le site mentionné dans un texte libre (notes, motif…). Renvoie null si indéterminé. */
function detectSiteFromText(...parts) {
  const text = normalizeText(parts.filter((p) => p !== null && p !== undefined).join('\n'));
  if (!text.trim()) return null;
  const explicitOfr = /\[\s*cabinet (dentaire )?ofr\s*\]|site\s*:\s*cabinet (dentaire )?ofr/.test(text);
  const explicitGarde = /\[\s*garde[- ]?cotes\s*\]|site\s*:\s*(la )?(polyclinique |cabinet )?(de la )?garde[- ]?cotes/.test(text);
  if (explicitOfr && !explicitGarde) return SITE_OFR;
  if (explicitGarde && !explicitOfr) return SITE_GARDE;
  const ofr = /cabinet (dentaire )?ofr|clinique ofr/.test(text);
  const garde = /garde[- ]?cotes/.test(text);
  if (ofr && !garde) return SITE_OFR;
  if (garde && !ofr) return SITE_GARDE;
  if (ofr && garde) {
    const iOfr = text.search(/cabinet (dentaire )?ofr|clinique ofr/);
    const iGarde = text.search(/garde[- ]?cotes/);
    return iOfr <= iGarde ? SITE_OFR : SITE_GARDE;
  }
  return null;
}

/** Site d'un patient (colonne site, sinon détection dans notes / historique dentaire). */
function resolvePatientSite(patient) {
  if (!patient) return null;
  if (isSite(patient.site)) return patient.site;
  if (isSite(patient.patient_site)) return patient.patient_site;
  const notes = patient.patient_notes !== undefined ? patient.patient_notes : patient.notes;
  const history = patient.patient_dental_history !== undefined ? patient.patient_dental_history : patient.dental_history;
  const profession = patient.patient_profession !== undefined ? patient.patient_profession : patient.profession;
  return detectSiteFromText(notes, history, profession);
}

/**
 * Site d'un rendez-vous : colonne site du RDV, sinon détection dans le motif / notes du RDV,
 * sinon site du patient (colonnes patient aliasées en patient_*).
 */
function resolveAppointmentSite(appointment) {
  if (!appointment) return null;
  if (isSite(appointment.site)) return appointment.site;
  const detected = detectSiteFromText(appointment.title, appointment.notes);
  if (detected) return detected;
  return resolvePatientSite({
    site: appointment.patient_site,
    notes: appointment.patient_notes,
    dental_history: appointment.patient_dental_history,
  });
}

function siteInfo(key) {
  return isSite(key) ? SITES[key] : null;
}

function siteLabel(key) {
  return isSite(key) ? SITES[key].label : 'Site non précisé';
}

function siteClass(key, prefix = 'site-row') {
  if (key === SITE_OFR) return `${prefix}-ofr`;
  if (key === SITE_GARDE) return `${prefix}-garde`;
  return '';
}

/** Nom en gras (font-weight 800) pour les patients de la Garde-Côtes Djiboutienne. */
function patientNameClass(siteKey) {
  return siteKey === SITE_GARDE ? 'patient-name patient-name-garde' : 'patient-name';
}

/** Appartenance du patient d'un rendez-vous (indépendante du site du rendez-vous). */
function appointmentPatientSite(appointment) {
  if (!appointment) return null;
  return resolvePatientSite({
    site: appointment.patient_site,
    notes: appointment.patient_notes,
    dental_history: appointment.patient_dental_history,
    profession: appointment.patient_profession,
  });
}

function normalizeSiteFilter(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === SITE_OFR || v === SITE_GARDE) return v;
  return 'tous';
}

function matchesSiteFilter(siteKey, filter) {
  const f = normalizeSiteFilter(filter);
  if (f === 'tous') return true;
  return siteKey === f;
}

function filterBySite(rows, filter, getter = (row) => row.site_key) {
  const f = normalizeSiteFilter(filter);
  if (f === 'tous') return rows;
  return rows.filter((row) => getter(row) === f);
}

function siteFilterLabel(filter) {
  const f = normalizeSiteFilter(filter);
  if (f === SITE_OFR) return 'Cabinet OFR';
  if (f === SITE_GARDE) return 'Polyclinique Garde-Côtes — Stomatologie';
  return 'Tous les sites';
}

/** URL de la page courante avec le paramètre ?site=… (conserve les autres paramètres). */
function siteSwitchUrl(currentPath, query, site) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query || {})) {
    if (key === 'site') continue;
    if (Array.isArray(value)) value.forEach((v) => params.append(key, String(v)));
    else if (value !== undefined && value !== null && typeof value !== 'object') params.set(key, String(value));
  }
  params.set('site', normalizeSiteFilter(site));
  return `${currentPath || '/'}?${params.toString()}`;
}

/** En-tête d'ordonnance imprimée selon le site du patient. */
function prescriptionHeaderForSite(siteKey, fallback) {
  if (siteKey === SITE_GARDE) {
    return 'POLYCLINIQUE DE LA GARDE-CÔTES DE DJIBOUTI\nService de Stomatologie de la Garde-Côtes';
  }
  if (siteKey === SITE_OFR) {
    return 'CABINET DENTAIRE OFR\nDr Omar Farah Robleh — Chirurgien-Dentiste · Djibouti';
  }
  return fallback;
}

/** Colonnes patient à joindre pour résoudre le site d'un enregistrement lié. */
const PATIENT_SITE_COLUMNS = 'p.site AS patient_site, p.notes AS patient_notes, p.dental_history AS patient_dental_history, p.profession AS patient_profession';

module.exports = {
  SITE_OFR,
  SITE_GARDE,
  SITES,
  SITE_FILTERS,
  PATIENT_SITE_COLUMNS,
  isSite,
  normalizeSite,
  detectSiteFromText,
  resolvePatientSite,
  resolveAppointmentSite,
  siteInfo,
  siteLabel,
  siteClass,
  normalizeSiteFilter,
  matchesSiteFilter,
  filterBySite,
  siteFilterLabel,
  siteSwitchUrl,
  patientNameClass,
  appointmentPatientSite,
  prescriptionHeaderForSite,
};
