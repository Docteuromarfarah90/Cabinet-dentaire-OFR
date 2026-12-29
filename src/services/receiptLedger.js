'use strict';

// Registre des reçus : tableau autonome, totalement séparé des fiches patients.
// Aucune écriture ni lecture obligatoire dans la table patients.

const STATUS_REGLE = 'regle';
const STATUS_A_ENCAISSER = 'a_encaisser';

function stripAccents(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeStatus(value) {
  const v = stripAccents(value).toLowerCase().replace(/[^a-z]/g, '');
  if (!v) return STATUS_REGLE;
  if (v.includes('encaisser') || v.includes('impaye') || v.includes('attente') || v === 'nonregle' || v === 'nonpaye') {
    return STATUS_A_ENCAISSER;
  }
  return STATUS_REGLE;
}

function statusLabel(status) {
  return status === STATUS_A_ENCAISSER ? 'À encaisser' : 'Réglé';
}

function normalizeDate(value) {
  const raw = String(value || '').trim();
  let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  m = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  m = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2})$/);
  if (m) return '20' + m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  return '';
}

function normalizeAmount(value) {
  if (typeof value === 'number') return Math.max(0, Math.round(value));
  const cleaned = String(value || '').replace(/[^\d,.-]/g, '').replace(/[\s\u00a0\u202f]/g, '');
  if (!cleaned) return 0;
  const n = Number(cleaned.replace(/,/g, '.'));
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

function cleanText(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function todayDjibouti() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Djibouti', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function parseCategory(value) {
  const v = stripAccents(cleanText(value)).toLowerCase();
  if (!v || ['nouveau', 'nouveaux', 'nouveaux recus', 'nouveaux recus enregistres'].includes(v)) return 'nouveau';
  if (['ancien', 'anciens', 'anciens recus', 'anciens recus enregistres'].includes(v)) return 'ancien';
  return null;
}

function categoryLabel(value) {
  return value === 'ancien' ? 'Anciens reçus' : 'Nouveaux reçus';
}

/** Valide les champs d'un reçu. Retourne { ok, errors, data }. */
function validateReceipt(input) {
  const category = parseCategory(input.category != null ? input.category : input.categorie);
  const rawDate = cleanText(input.receipt_date || input.date);
  const data = {
    receipt_date: normalizeDate(input.receipt_date || input.date),
    receipt_number: cleanText(input.receipt_number || input.numero_recu),
    patient_name: cleanText(input.patient_name || input.nom),
    consultation: cleanText(input.consultation),
    examen: cleanText(input.examen),
    imagerie: cleanText(input.imagerie),
    amount_djf: normalizeAmount(input.amount_djf != null ? input.amount_djf : input.montant_djf),
    practitioner: cleanText(input.practitioner || input.praticien) || 'Dr Omar',
    status: normalizeStatus(input.status || input.statut),
    notes: cleanText(input.notes),
    category: category || 'nouveau',
  };
  const errors = [];
  if (!category) errors.push('Catégorie invalide.');
  // Certains anciens reçus n'ont pas de date : une date absente reste vide.
  if (!data.receipt_date && !(category === 'ancien' && !rawDate)) errors.push('Date invalide.');
  if (!data.receipt_number) errors.push('N° de reçu obligatoire.');
  if (!data.patient_name) errors.push('Nom obligatoire.');
  return { ok: errors.length === 0, errors, data };
}

async function findDuplicate(db, data) {
  return db.prepare('SELECT id FROM receipt_ledger WHERE receipt_number = ? AND patient_name = ? AND receipt_date = ?')
    .get(data.receipt_number, data.patient_name, data.receipt_date);
}

/** Insère un reçu s'il n'existe pas déjà (même N°, même nom, même date). */
async function insertReceipt(db, data) {
  const existing = await findDuplicate(db, data);
  if (existing) return { inserted: false, id: existing.id };
  const result = await db.prepare(`INSERT INTO receipt_ledger
      (receipt_date, receipt_number, patient_name, consultation, examen, imagerie, amount_djf, practitioner, status, notes, category)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(data.receipt_date, data.receipt_number, data.patient_name, data.consultation, data.examen, data.imagerie,
      data.amount_djf, data.practitioner, data.status, data.notes, data.category === 'ancien' ? 'ancien' : 'nouveau');
  return { inserted: true, id: result.lastInsertRowid };
}

function buildFilters(query = {}) {
  const q = cleanText(query.q);
  const mois = /^\d{4}-\d{2}$/.test(String(query.mois || '')) ? String(query.mois) : '';
  const statut = [STATUS_REGLE, STATUS_A_ENCAISSER].includes(query.statut) ? query.statut : '';
  const where = [];
  const params = [];
  if (q) {
    where.push('(patient_name LIKE ? OR receipt_number LIKE ? OR consultation LIKE ? OR examen LIKE ? OR imagerie LIKE ? OR notes LIKE ?)');
    const like = '%' + q + '%';
    params.push(like, like, like, like, like, like);
  }
  if (mois) {
    where.push('substr(receipt_date, 1, 7) = ?');
    params.push(mois);
  }
  if (statut) {
    where.push('status = ?');
    params.push(statut);
  }
  return { q, mois, statut, whereSql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

async function listReceipts(db, query = {}, category = null) {
  const filters = buildFilters(query);
  const scoped = category === 'ancien' || category === 'nouveau';
  const categorySql = category === 'ancien' ? "category = 'ancien'" : "category = 'nouveau'";
  const whereSql = scoped
    ? (filters.whereSql ? filters.whereSql + ' AND ' + categorySql : 'WHERE ' + categorySql)
    : filters.whereSql;
  const rows = await db.prepare(`SELECT * FROM receipt_ledger ${whereSql} ORDER BY CAST(receipt_number AS INTEGER) ASC, receipt_number ASC, CASE WHEN receipt_date IS NULL OR receipt_date = '' THEN 1 ELSE 0 END ASC, receipt_date ASC, id ASC`)
    .all(...filters.params);
  const months = (await db.prepare("SELECT DISTINCT substr(receipt_date, 1, 7) AS mois FROM receipt_ledger" + (scoped ? " WHERE " + categorySql : "") + " ORDER BY mois DESC").all())
    .map((r) => r.mois).filter(Boolean);
  const summary = {
    count: rows.length,
    totalRegle: rows.filter((r) => r.status !== STATUS_A_ENCAISSER).reduce((s, r) => s + Number(r.amount_djf || 0), 0),
    totalAEncaisser: rows.filter((r) => r.status === STATUS_A_ENCAISSER).reduce((s, r) => s + Number(r.amount_djf || 0), 0),
  };
  summary.totalGeneral = summary.totalRegle + summary.totalAEncaisser;
  return { rows, months, summary, filters };
}

function csvCell(value) {
  const s = String(value == null ? '' : value);
  return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function formatFrDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso || '');
}

/** Export CSV compatible Excel français : BOM UTF-8 + séparateur « ; ». */
function toCsv(rows) {
  const header = ['N° de reçu', 'Date', 'Nom', 'Consultation', 'Examen', 'Imagerie', 'Montant (DJF)', 'Praticien', 'Statut', 'Notes', 'Catégorie'];
  const lines = [header.map(csvCell).join(';')];
  for (const r of rows) {
    lines.push([
      r.receipt_number, formatFrDate(r.receipt_date), r.patient_name, r.consultation, r.examen, r.imagerie,
      Number(r.amount_djf || 0), r.practitioner, statusLabel(r.status), r.notes, categoryLabel(r.category),
    ].map(csvCell).join(';'));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** Lecture CSV simple (virgule ou point-virgule, guillemets gérés). */
function parseCsv(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const records = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) records.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) records.push(row);
  if (!records.length) return [];
  const headers = records[0].map((h) => stripAccents(h).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'));
  return records.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = cells[idx] == null ? '' : cells[idx]; });
    return obj;
  });
}

/** Convertit une ligne CSV (ancien ou nouveau format) en reçu validé. */
function receiptFromCsvRow(row) {
  const input = {
    date: row.date || row.receipt_date,
    numero_recu: row.numero_recu || row.receipt_number || row.n_de_recu,
    nom: row.nom || row.patient || row.patient_name || row.nom_du_patient,
    consultation: row.consultation || row.acte || row.service || row.motif || '',
    examen: row.examen || '',
    imagerie: row.imagerie || '',
    montant_djf: row.montant_djf || row.montant_djf_ || row.montant || row.amount_djf,
    praticien: row.praticien || row.practitioner,
    statut: row.statut || row.status,
    notes: row.notes || '',
    category: row.categorie || row.category || row.cat_gorie || '',
  };
  return validateReceipt(input);
}

async function importCsvText(db, text) {
  const rows = parseCsv(text);
  const report = { total: rows.length, inserted: 0, skipped: 0, invalid: [] };
  for (const row of rows) {
    const v = receiptFromCsvRow(row);
    if (!v.ok) { report.invalid.push({ row, errors: v.errors }); continue; }
    const res = await insertReceipt(db, v.data);
    if (res.inserted) report.inserted += 1; else report.skipped += 1;
  }
  return report;
}

module.exports = {
  STATUS_REGLE,
  STATUS_A_ENCAISSER,
  categoryLabel,
  normalizeStatus,
  statusLabel,
  normalizeDate,
  normalizeAmount,
  todayDjibouti,
  validateReceipt,
  insertReceipt,
  listReceipts,
  toCsv,
  parseCsv,
  receiptFromCsvRow,
  importCsvText,
};
