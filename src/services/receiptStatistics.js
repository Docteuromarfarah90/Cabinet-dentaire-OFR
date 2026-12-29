'use strict';

const { SECTIONS, YEARS, getSection } = require('./receiptSections');
const { todayDjibouti } = require('./receiptLedger');

// Lecture seule : uniquement les reçus privés, jamais les fiches patients.
const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const COLORS = ['#6d28d9', '#0e7490', '#d97706', '#15803d', '#be123c', '#2563eb', '#a21caf', '#64748b'];

function norm(value) {
  return String(value == null ? '' : value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

const RANK = /^(?:sous[\s-]*lieutenant|premier[\s-]*maitre|caporal[\s-]*chef|caporal|cap|cpl|c\s*\/\s*c|c\s*\/\s*p|cc|sergent[\s-]*chef|sergent|s\s*\/\s*c|sgt|serg|adjudant[\s-]*chef|adjudant|adj|lieutenant|lt|capitaine|capit|commandant|cdt|colonel|col|general|soldat|sd|matelot|quartier[\s-]*maitre|maitre|docteur|dr|mme|mlle|mr|m)(?:$|[\s.:-]+)/;

// Travaille sur une version sans accents, caractère par caractère, pour conserver les positions.
function stripRank(value) {
  let s = String(value == null ? '' : value).normalize('NFC');
  let previous;
  do {
    previous = s;
    s = s.replace(/\([^()]*\)|\[[^\[\]]*\]/g, ' ');
  } while (s !== previous);
  s = s.replace(/[([].*$/, ' ').replace(/\s+/g, ' ').trim();

  let chars = '';
  const positions = [];
  for (let i = 0; i < s.length; i += 1) {
    const folded = s[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    for (const c of folded) { chars += c; positions.push(i); }
  }
  positions.push(s.length);
  let offset = 0;
  let ranked = false;
  while (offset < chars.length) {
    const rest = chars.slice(offset);
    const m = rest.match(RANK);
    if (!m || !m[0]) break;
    // "cc" seul n'est pas une abréviation reconnue ; conserver le mot.
    if (/^cc(?:$|[\s.:-])/.test(m[0])) break;
    if (m[0].length >= rest.length) break;
    offset += m[0].length;
    ranked = true;
  }
  const name = s.slice(positions[offset] || 0).trim();
  return { name: offset ? name : s, ranked };
}

function personKey(value) {
  return norm(stripRank(value).name).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

function careType(r) {
  const text = norm([r.consultation, r.examen, r.imagerie].filter(Boolean).join(' + '));
  if (!text || /^(?:non precise|non renseigne|n\/?a|-+)$/.test(text)) return 'Non précisé';
  if (/\brct\b|endo|devital|traitement\s+(?:de\s+)?canal|canalaire/.test(text)) return 'RCT (endodontie)';
  if (/ortho|appareil|bague|aligneur|contention/.test(text)) return 'Orthodontie / appareils';
  if (/restau|restor|composite|plombage|obturation|amalgame|carie/.test(text)) return 'Restauration';
  if (/\bexo\b|extract|avuls|اكسو|خلع/.test(text)) return 'Extraction';
  if (/radio|panoram|imagerie|retro[\s-]*alve|radiograph/.test(text)) return 'Radio';
  if (/consult|\bc\s*\/\s*s\b|\bcontrole\b|\bexamen\b/.test(text)) return 'Consultation';
  if (text.replace(/\+/g, ' ').replace(/service\s+dentaire|[\s+]/g, '') === '') return 'Non précisé';
  return 'Autre';
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  if (year < 1900 || year > 9998) return false;
  const d = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
function iso(d) { return d.toISOString().slice(0, 10); }
function addDays(value, n) {
  const d = new Date(value + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
function daysBetween(a, b) {
  return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
}
function pad(n) { return String(n).padStart(2, '0'); }
function endOfMonth(y, m) { return iso(new Date(Date.UTC(y, m, 0))); }
function fr(value) { return value ? value.split('-').reverse().join('/') : ''; }

function periodRange(type, ref) {
  const y = Number(ref.slice(0, 4));
  const m = Number(ref.slice(5, 7));
  if (type === 'jour') return { du: ref, au: ref };
  if (type === 'semaine') {
    const day = new Date(ref + 'T00:00:00Z').getUTCDay();
    const du = addDays(ref, -((day + 6) % 7));
    return { du, au: addDays(du, 6) };
  }
  if (type === 'mois') return { du: ref.slice(0, 7) + '-01', au: endOfMonth(y, m) };
  if (type === 'annee') return { du: y + '-01-01', au: y + '-12-31' };
  throw new Error('Période inconnue.');
}

function inferPeriod(du, au) {
  if (!du || !au) return '';
  for (const type of ['jour', 'annee', 'mois', 'semaine']) {
    const p = periodRange(type, du);
    if (p.du === du && p.au === au) return type;
  }
  return '';
}

function adjacent(du, au, type, direction) {
  if (!du || !au) return null;
  let ref;
  if (direction < 0) ref = addDays(du, -1);
  else ref = addDays(au, 1);
  let result;
  if (type) result = periodRange(type, ref);
  else {
    const length = daysBetween(du, au) + 1;
    result = direction < 0
      ? { du: addDays(du, -length), au: addDays(du, -1) }
      : { du: addDays(au, 1), au: addDays(au, length) };
  }
  return validDate(result.du) && validDate(result.au) ? result : null;
}

function scalar(q, key) {
  const v = q[key];
  if (v == null) return '';
  if (typeof v !== 'string') return null;
  return v.trim();
}

function resolveFilters(q = {}, today = todayDjibouti()) {
  const error = [];
  const values = {};
  for (const k of ['annee', 'rubrique', 'du', 'au', 'periode', 'ref']) {
    values[k] = scalar(q, k);
    if (values[k] === null) error.push('Paramètre de filtre invalide.');
  }
  const rubrique = ['violet', 'jaune'].includes(values.rubrique) ? values.rubrique : 'toutes';
  let f = { mode: 'annee', annee: '2026', du: '2026-01-01', au: '2026-12-31', periode: 'annee', rubrique, errors: error };
  if (error.length) return f;

  if (values.periode) {
    if (!['jour', 'semaine', 'mois', 'annee'].includes(values.periode)) {
      error.push('Période invalide.');
      return f;
    }
    const ref = values.ref || today;
    if (!validDate(ref)) {
      error.push('Date de référence invalide.');
      return { ...f, mode: 'dates', du: '', au: '', periode: '' };
    }
    const p = periodRange(values.periode, ref);
    f = { ...f, mode: 'dates', annee: '', ...p, periode: values.periode };
  } else if (values.du || values.au) {
    f = { ...f, mode: 'dates', annee: '', du: values.du, au: values.au, periode: '' };
    if ((f.du && !validDate(f.du)) || (f.au && !validDate(f.au))) {
      error.push('Date invalide. Choisissez une date valide.');
    } else if (f.du && f.au && f.du > f.au) {
      error.push('La date de début doit être antérieure ou égale à la date de fin.');
    } else {
      // Une période calendaire complète se compare à la période calendaire précédente.
      f.periode = inferPeriod(f.du, f.au);
    }
  } else if (values.annee) {
    if (values.annee === 'toutes') {
      f = { ...f, mode: 'toutes', annee: 'toutes', du: '', au: '', periode: '' };
    } else if (YEARS.map(String).includes(values.annee)) {
      f = { ...f, annee: values.annee, ...periodRange('annee', values.annee + '-01-01') };
    } else {
      error.push('Année invalide.');
    }
  }
  return f;
}

function url(params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return '/recus/statistiques' + (s ? '?' + s : '');
}

function filterParams(f) {
  const rubrique = f.rubrique !== 'toutes' ? f.rubrique : '';
  if (f.mode === 'annee' || f.mode === 'toutes') return { annee: f.annee, rubrique };
  return { du: f.du, au: f.au, rubrique };
}

function sums(rows) {
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return { count: rows.length, total };
}
function change(current, previous) {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}
function bucket(map, key, r, extra = {}) {
  if (!map.has(key)) map.set(key, { key, label: String(key), count: 0, total: 0, people: new Set(), ...extra });
  const b = map.get(key);
  b.count += 1;
  b.total += r.amount;
  if (r.person) b.people.add(r.person);
  return b;
}
function finish(list, total) {
  return list.map((b) => ({ ...b, peopleCount: b.people ? b.people.size : 0, percent: total ? (b.total / total) * 100 : 0 }));
}

function monthLabel(m) { return MONTHS[Number(m.slice(5, 7)) - 1] + ' ' + m.slice(0, 4); }
function nextMonth(m) {
  const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
  return mo === 12 ? (y + 1) + '-01' : y + '-' + pad(mo + 1);
}

function timeline(rows, f) {
  const dated = rows.map((r) => r.date).filter(Boolean).sort();
  let start = f.du || dated[0] || '';
  let end = f.au || dated[dated.length - 1] || '';
  if (!start || !end) return { unit: 'jour', points: [] };
  if (f.mode === 'annee' || (f.mode === 'toutes')) {
    // Conserver les dates réelles de la section.
    for (const d of dated) { if (d < start) start = d; if (d > end) end = d; }
  }
  if (end < start) return { unit: 'jour', points: [] };
  const span = daysBetween(start, end) + 1;
  let unit = 'jour';
  if (span > 62) unit = 'mois';
  if (span > 366 * 8) unit = 'annee';
  const map = new Map();
  const keyOf = (d) => unit === 'jour' ? d : unit === 'mois' ? d.slice(0, 7) : d.slice(0, 4);
  for (let k = keyOf(start), guard = 0; k <= keyOf(end) && guard < 10000; guard += 1) {
    let range;
    if (unit === 'jour') range = { du: k, au: k };
    else if (unit === 'mois') range = periodRange('mois', k + '-01');
    else range = periodRange('annee', k + '-01-01');
    const label = unit === 'jour' ? fr(k) : unit === 'mois' ? monthLabel(k) : k;
    const short = unit === 'jour' ? k.slice(8, 10) + '/' + k.slice(5, 7)
      : unit === 'mois' ? (start.slice(0, 4) === end.slice(0, 4) ? SHORT[Number(k.slice(5, 7)) - 1] : k.slice(5, 7) + '/' + k.slice(2, 4))
        : k;
    map.set(k, {
      key: k, label, short,
      du: f.du && range.du < f.du ? f.du : range.du,
      au: f.au && range.au > f.au ? f.au : range.au,
      count: 0, total: 0,
    });
    k = unit === 'jour' ? addDays(k, 1) : unit === 'mois' ? nextMonth(k) : String(Number(k) + 1);
  }
  for (const r of rows) {
    if (!r.date) continue;
    const p = map.get(keyOf(r.date));
    if (p) { p.count += 1; p.total += r.amount; }
  }
  return { unit, points: [...map.values()] };
}

const AMOUNT_GROUPS = [
  { key: '1000', label: '1 000 DJF' },
  { key: '5000', label: '5 000 DJF' },
  { key: '10000', label: '10 000 DJF' },
];
function amountGroup(n) {
  if ([1000, 5000, 10000].includes(n)) return { key: String(n), label: new Intl.NumberFormat('fr-FR').format(n) + ' DJF', order: n };
  if (n < 1000) return { key: 'a', label: 'Moins de 1 000 DJF', order: 0 };
  if (n < 5000) return { key: 'b', label: 'Autres montants entre 1 000 et 5 000 DJF', order: 2000 };
  if (n < 10000) return { key: 'c', label: 'Autres montants entre 5 000 et 10 000 DJF', order: 6000 };
  return { key: 'd', label: 'Plus de 10 000 DJF', order: 20000 };
}

async function getStatistics(db, query = {}, today = todayDjibouti()) {
  const f = resolveFilters(query, today);
  const all = [];
  for (const table of ['receipt_ledger', 'receipt_ledger_years']) {
    const rows = await db.prepare(
      'SELECT receipt_date, patient_name, consultation, examen, imagerie, amount_djf, status, category FROM ' + table
    ).all();
    for (const r of rows) {
      const section = getSection(r.category);
      if (!section || section.table !== table) continue;
      const date = String(r.receipt_date || '').slice(0, 10);
      all.push({
        ...r, section, date: validDate(date) ? date : '',
        amount: Number(r.amount_djf || 0), person: personKey(r.patient_name),
      });
    }
  }

  const categoryOk = (r) => {
    if (r.section.year !== 2026) return true;
    if (f.rubrique === 'violet') return r.category === 'nouveau';
    if (f.rubrique === 'jaune') return r.category === 'ancien';
    return true;
  };
  const inRange = (r, du, au) => Boolean(r.date) && (!du || r.date >= du) && (!au || r.date <= au);
  const rows = f.errors.length ? [] : all.filter((r) => {
    if (!categoryOk(r)) return false;
    if (f.mode === 'toutes') return true;
    if (f.mode === 'annee') {
      if (String(r.section.year) === f.annee && (!r.date || r.date.startsWith(f.annee + '-'))) return true;
      return inRange(r, f.du, f.au);
    }
    return inRange(r, f.du, f.au);
  });

  const summary = sums(rows);
  const personMap = new Map();
  for (const r of rows) {
    if (!r.person) continue;
    const p = bucket(personMap, r.person, r, { names: new Map(), bold: false });
    const parsed = stripRank(r.patient_name);
    p.names.set(parsed.name, (p.names.get(parsed.name) || 0) + 1);
    if (parsed.ranked || /(?:^|\s)(?:garde[\s-]*cotes|gc)(?:$|\s)/.test(norm(r.patient_name).replace(/[^a-z0-9]+/g, ' '))) p.bold = true;
  }
  const people = [...personMap.values()].map((p) => {
    const names = [...p.names.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'));
    return { name: names[0][0], count: p.count, total: p.total, bold: p.bold };
  }).sort((a, b) => b.total - a.total || b.count - a.count || a.name.localeCompare(b.name, 'fr'));

  summary.average = summary.count ? Math.round(summary.total / summary.count) : 0;
  summary.people = people.length;
  summary.due = rows.filter((r) => r.status === 'a_encaisser').reduce((s, r) => s + r.amount, 0);
  summary.paid = summary.total - summary.due;

  const daily = new Map(), monthly = new Map(), care = new Map(), amounts = new Map(), sections = new Map();
  for (const r of rows) {
    bucket(daily, r.date, r);
    bucket(monthly, r.date ? r.date.slice(0, 7) : '', r);
    bucket(care, careType(r), r);
    const a = amountGroup(r.amount);
    bucket(amounts, a.key, r, { label: a.label, order: a.order });
    bucket(sections, r.category, r, {
      label: r.section.menu,
      color: r.category === 'ancien' ? '#eab308' : r.section.color,
    });
  }
  const chronological = (map) => finish([...map.values()].sort((a, b) => {
    if (!a.key) return 1;
    if (!b.key) return -1;
    return a.key.localeCompare(b.key);
  }), summary.total);
  const dayRows = chronological(daily);
  const monthRows = chronological(monthly).map((m) => ({
    ...m, label: m.key ? monthLabel(m.key) : 'Sans date',
  }));
  const careRows = finish([...care.values()].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, 'fr')), summary.total);
  const amountRows = finish([...amounts.values()].sort((a, b) => a.order - b.order), summary.total);
  const sectionRows = finish(SECTIONS.map((s) => sections.get(s.key)).filter(Boolean), summary.total);
  [careRows, amountRows].forEach((list) => list.forEach((r, i) => { r.color = COLORS[i % COLORS.length]; }));

  let previous = null;
  if (!f.errors.length && f.mode !== 'toutes') {
    const p = adjacent(f.du, f.au, f.periode, -1);
    if (p) {
      const prevRows = all.filter((r) => {
        if (!categoryOk(r)) return false;
        if (f.mode === 'annee') {
          const year = p.du.slice(0, 4);
          if (String(r.section.year) === year && (!r.date || r.date.startsWith(year + '-'))) return true;
        }
        return inRange(r, p.du, p.au);
      });
      previous = { ...p, ...sums(prevRows) };
      previous.totalChange = change(summary.total, previous.total);
      previous.countChange = change(summary.count, previous.count);
    }
  }

  const next = !f.errors.length && f.mode !== 'toutes' ? adjacent(f.du, f.au, f.periode, 1) : null;
  const rubrique = f.rubrique !== 'toutes' ? f.rubrique : '';
  const currentParams = filterParams(f);
  const link = (params) => url({ ...params, rubrique });
  const yearLinks = [
    ...YEARS.map((y) => ({ label: String(y), active: f.mode === 'annee' && f.annee === String(y), href: link({ annee: String(y) }) })),
    { label: 'Toutes les années', active: f.mode === 'toutes', href: link({ annee: 'toutes' }) },
  ];
  const show2026 = f.mode === 'toutes' || f.mode === 'annee' && f.annee === '2026'
    || f.mode === 'dates' && (!f.du || f.du <= '2026-12-31') && (!f.au || f.au >= '2026-01-01')
    || f.rubrique !== 'toutes';
  const categoryLinks = [
    ['toutes', 'Violet et jaune'],
    ['violet', '2026 — Violet (nouveaux)'],
    ['jaune', '2026 — Jaune (anciens)'],
  ].map(([key, label]) => ({
    key, label, active: f.rubrique === key,
    href: url({ ...currentParams, rubrique: key === 'toutes' ? '' : key }),
  }));

  let label;
  if (f.mode === 'toutes') label = 'Toutes les années';
  else if (f.mode === 'annee') label = 'Année ' + f.annee + ' — du ' + fr(f.du) + ' au ' + fr(f.au);
  else if (f.du && f.au) label = f.du === f.au ? 'Le ' + fr(f.du) : 'Du ' + fr(f.du) + ' au ' + fr(f.au);
  else if (f.du) label = 'Depuis le ' + fr(f.du);
  else label = 'Jusqu’au ' + fr(f.au);

  const allDated = all.map((r) => r.date).filter(Boolean).sort();
  const undatedExcluded = !f.errors.length && f.mode === 'dates'
    ? all.filter((r) => !r.date && categoryOk(r)).length : 0;

  return {
    f, label, summary, previous, today,
    dayRows, monthRows, careRows, amountRows, sectionRows, people,
    timeline: timeline(rows, f),
    yearLinks, categoryLinks, show2026,
    previousHref: previous ? link({ du: previous.du, au: previous.au }) : '',
    nextHref: next ? link({ du: next.du, au: next.au }) : '',
    dayLinks: Object.fromEntries(dayRows.filter((d) => d.key).map((d) => [d.key, link({ du: d.key, au: d.key })])),
    undatedExcluded,
    lastDate: allDated[allDated.length - 1] || '',
    years: YEARS,
  };
}

module.exports = { getStatistics, personKey, stripRank, careType, resolveFilters, periodRange };
